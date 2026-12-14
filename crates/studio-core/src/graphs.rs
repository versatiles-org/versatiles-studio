//! The set of VPL graphs a project holds (S2.12, [Q32]).
//!
//! [Q25] said one pipeline document per window, and answered "several sources" with a composite
//! node - `from_stacked [ a, b ]`. That merges inputs into **one** tile source. A map style needs
//! several *independently addressable* ones, because a style is vector tiles plus hillshade plus
//! terrain, each named separately in its `sources`. `from_stacked` stays; it answers a different
//! question.
//!
//! **A graph is a named VPL document producing one named tile source.** The name is the identity in
//! three places at once - the server mount, the source name in `style.json`, and the `.vpl`
//! filename - which is what makes renaming one a real operation rather than a label change.
//!
//! **Identity is the id, not the name.** A rename would otherwise invalidate every reference the
//! webview is holding mid-edit; the id survives it, and the name is what the outside world sees.
//!
//! [Q25]: ../../docs/decisions.md
//! [Q32]: ../../docs/decisions.md

use crate::export::Bounds;
use crate::vpl::{Document, ParseError, Span, follow};
use anyhow::{Context, Result, bail, ensure};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use versatiles_pipeline::vpl::VPLPipeline;

/// Identifies a graph for as long as the project is open.
// `u32` rather than `u64` for the reason `JobId` is: it crosses to the webview, and specta will not
// emit a 64-bit integer as a plain number.
pub type GraphId = u32;

/// How long a graph's name may be.
///
/// It becomes a filename and a URL path segment, so this is about the shortest limit either of
/// those imposes rather than about anything Studio cares about.
const MAX_NAME: usize = 64;

/// One graph: a VPL document, what it is called, and where it came from.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct GraphInfo {
	pub id: GraphId,
	pub name: String,
	/// The `.vpl` this came from, if any, so Save has somewhere to write without asking.
	pub path: Option<String>,
	/// Whether the document differs from what is on disk.
	pub dirty: bool,
	/// What an export of this graph is narrowed to (F2, S5.2) - empty until someone sets one.
	pub crop: Bounds,
	/// Whether the graph is drawn at all (Q49) - its row's eye in the sources list.
	///
	/// Off means it is not built: no job on open, no mount on the server, no source in the style.
	/// The `.vpl` and everything about it stay; this is a switch, not a deletion.
	pub enabled: bool,
	/// Nodes switched off inside it, as paths (Q49).
	///
	/// **In the project, beside the crop** - not in the `.vpl`, which stays the pipeline every tool
	/// runs. What Studio builds, draws and exports is this list applied to that file, so the three
	/// of them agree with each other and with what the manifest says.
	pub disabled: Vec<Vec<u32>>,
	/// How many nodes the document has.
	pub nodes: u32,
	/// How many of them actually run - what a row says as "3 of 5" (Q49).
	///
	/// **Counted from the effective pipeline, not from `disabled.len()`.** One switched-off path can
	/// take several nodes with it: the head of a `from_stacked` branch drops that whole branch, so
	/// subtracting the number of switched-off paths would claim four of five nodes run when two do.
	/// Zero when the graph is off.
	pub running: u32,
}

/// How many nodes a pipeline holds, nested ones included.
fn count(pipeline: &VPLPipeline) -> u32 {
	pipeline
		.pipeline
		.iter()
		.map(|node| 1 + node.sources.iter().map(count).sum::<u32>())
		.sum()
}

/// A graph and the parts of it only the core needs.
#[derive(Debug, Clone)]
pub struct Graph {
	pub id: GraphId,
	pub name: String,
	/// The VPL. **Changed through [`edit`](Self::edit), [`overwrite`](Self::overwrite) and
	/// [`restore`](Self::restore)**, never assigned: the switches name operations by where they are, so
	/// text put here without them switches off whatever is at that place in the new one.
	pub document: Document,
	/// Path and the text as last saved, so "is there anything to save" is answered by comparison
	/// rather than by a flag someone has to remember to set.
	pub file: Option<(PathBuf, String)>,
	/// Whether the graph is drawn at all (Q49). In `project.yaml`, because which sources a project
	/// draws is part of what the project is.
	pub enabled: bool,
	/// Nodes switched off inside it (Q49) - durable, see [`GraphInfo::disabled`].
	pub disabled: BTreeSet<Vec<usize>>,
	/// Switched-off operations an edit took out, by the text they were in and their place in it - for
	/// [`restore`](Self::restore). The undo stack holds texts, and a text does not say what was off.
	lost: HashMap<String, BTreeSet<Vec<usize>>>,
	/// The bbox and zoom range an export of this graph is narrowed to (F2, S5.2).
	///
	/// **On the graph, not on the export dialog.** A crop is something you arrive at by looking at
	/// the map and adjusting - the dialog is a modal that covers it - and it is worth keeping: a
	/// project reopened tomorrow should still be about the same city. It is saved in the manifest
	/// for that reason, and it is what the export and its estimate both narrow to, so the number
	/// shown and the tiles written cannot disagree.
	pub crop: Bounds,
}

impl Graph {
	/// Puts an edited document in place of the one there is, and moves the switches along with their
	/// operations ([`vpl::follow`](crate::vpl::follow)).
	pub fn edit(&mut self, document: Document) {
		let moved = if self.disabled.is_empty() {
			BTreeMap::new()
		} else {
			follow(self.document.pipeline(), document.pipeline())
		};
		self.put(document, &moved);
	}

	/// Puts another pipeline in place of the one there is, with everything in it switched on.
	///
	/// Not an edit: an operation of the same name in a file just opened is not the one switched off.
	pub fn overwrite(&mut self, document: Document) {
		self.put(document, &BTreeMap::new());
	}

	/// Gives the node whose name occupies `span` a copy of `pipeline` as another source, with what is
	/// switched off in it - `off` - switched off in the copy: it is to give the tiles the original does.
	pub fn insert_pipeline(
		&mut self,
		span: Span,
		pipeline: &Document,
		off: &BTreeSet<Vec<usize>>,
	) -> Result<(), ParseError> {
		let mut document = self.document.clone();
		document.insert_pipeline(span, pipeline)?;
		self.edit(document);
		if let Some((path, node)) = self.document.pipeline().node_at(span.start) {
			let source = [path, vec![node.sources.len() - 1]].concat();
			self
				.disabled
				.extend(off.iter().map(|inside| [source.as_slice(), inside].concat()));
		}
		Ok(())
	}

	/// Puts back a document this graph had before - undo, and redo.
	///
	/// The switches are not on the undo stack, so one changed since stays as it is now. An operation
	/// that comes back with the text has no state now, and takes the one it left with.
	pub fn restore(&mut self, document: Document) {
		let back = self.lost.get(document.text()).cloned().unwrap_or_default();
		self.edit(document);
		self.disabled.extend(back);
	}

	fn put(&mut self, document: Document, moved: &BTreeMap<Vec<usize>, Vec<usize>>) {
		// The first operation has no switch of its own (see `set_node_enabled`), so one that became the first
		// when those before it were taken out could not be switched on again by anybody.
		let (mut kept, mut lost): (BTreeSet<_>, BTreeSet<_>) = std::mem::take(&mut self.disabled)
			.into_iter()
			.partition(|path| moved.get(path).is_some_and(|there| there != &[0]));
		// And one of a composite's sources is on, which the last one that was may have been taken out of.
		for (path, node) in crate::vpl::all_in(document.pipeline()) {
			let head = |source: usize| [path.as_slice(), &[source, 0]].concat();
			let is_off = |source: usize| kept.iter().any(|old| moved[old] == head(source));
			if !node.sources.is_empty()
				&& !crate::vpl::sources_are_branches(&node.name)
				&& (0..node.sources.len()).all(is_off)
				&& let Some(first) = kept.iter().find(|old| moved[*old] == head(0)).cloned()
			{
				kept.remove(&first);
				lost.insert(first);
			}
		}
		if lost.is_empty() {
			self.lost.remove(self.document.text());
		} else {
			self.lost.insert(self.document.text().to_string(), lost);
		}
		self.disabled = kept.iter().map(|path| moved[path].clone()).collect();
		self.document = document;
	}

	#[must_use]
	pub fn info(&self) -> GraphInfo {
		let nodes = u32::try_from(self.document.pipeline().count()).unwrap_or(u32::MAX);
		GraphInfo {
			id: self.id,
			name: self.name.clone(),
			path: self.file.as_ref().map(|(path, _)| path.to_string_lossy().into_owned()),
			// A graph with no file behind it is dirty as soon as it has content: there is somewhere
			// it could be saved to, and nowhere it has been.
			dirty: self
				.file
				.as_ref()
				.is_none_or(|(_, saved)| saved != self.document.text()),
			crop: self.crop,
			enabled: self.enabled,
			disabled: self
				.disabled
				.iter()
				.map(|path| path.iter().map(|index| *index as u32).collect())
				.collect(),
			nodes,
			// The ordinary case is every node running, and it is on the path of every refresh - so
			// it answers without lowering the tree again.
			running: if self.enabled && self.disabled.is_empty() {
				nodes
			} else {
				self.drawn().as_ref().map_or(0, count)
			},
		}
	}

	/// **What this graph runs**: the document minus the nodes whose eyes are off (Q49).
	///
	/// `None` when nothing is left of it, which is what switching off the node a chain starts with
	/// means. Everything that runs a graph goes through here - the preview, an export and its
	/// estimate alike - so the tiles somebody looks at and the tiles they then write cannot come
	/// from different pipelines.
	///
	/// **The graph's own eye is not part of this.** That one answers "is this in the picture", which
	/// is a question about the map; an export names the graph it is about, so it has already been
	/// answered by hand. [`drawn`](Self::drawn) is the one that asks it.
	#[must_use]
	pub fn to_pipeline(&self) -> Option<VPLPipeline> {
		self.document.to_pipeline_without(&self.disabled)
	}

	/// What the map draws: [`to_pipeline`](Self::to_pipeline), unless the graph is switched off.
	///
	/// `None` means there is nothing to build, mount, draw or name in a style - which is how an eye
	/// that is off costs nothing when a project opens.
	#[must_use]
	pub fn drawn(&self) -> Option<VPLPipeline> {
		self.enabled.then(|| self.to_pipeline())?
	}
}

/// Every graph in the project, in the order they are shown.
#[derive(Debug, Clone, Default)]
pub struct Graphs {
	graphs: Vec<Graph>,
	next_id: GraphId,
}

impl Graphs {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	#[must_use]
	pub fn is_empty(&self) -> bool {
		self.graphs.is_empty()
	}

	#[must_use]
	pub fn list(&self) -> Vec<GraphInfo> {
		self.graphs.iter().map(Graph::info).collect()
	}

	#[must_use]
	pub fn get(&self, id: GraphId) -> Option<&Graph> {
		self.graphs.iter().find(|graph| graph.id == id)
	}

	#[must_use]
	pub fn get_mut(&mut self, id: GraphId) -> Option<&mut Graph> {
		self.graphs.iter_mut().find(|graph| graph.id == id)
	}

	#[must_use]
	pub fn by_name(&self, name: &str) -> Option<&Graph> {
		self.graphs.iter().find(|graph| graph.name == name)
	}

	pub fn iter(&self) -> impl Iterator<Item = &Graph> {
		self.graphs.iter()
	}

	/// Adds a graph, making its name unique against the ones already here.
	///
	/// The suggested name is a suggestion: two GeoJSONs called `places.geojson` in different folders
	/// both want to be `places`, and the second becoming `places-2` is better than a refusal or a
	/// silent overwrite of the first.
	pub fn add(&mut self, suggested: &str, document: Document, file: Option<(PathBuf, String)>) -> GraphId {
		self.next_id += 1;
		let id = self.next_id;
		let name = self.unique(&sanitise(suggested), None);
		self.graphs.push(Graph {
			id,
			name,
			document,
			file,
			enabled: true,
			disabled: BTreeSet::new(),
			lost: HashMap::new(),
			crop: Bounds::default(),
		});
		id
	}

	/// Narrows what an export of this graph writes. `false` when there is no such graph.
	///
	/// Checked here rather than at the write, so an inside-out box is refused while the field that
	/// caused it is still on screen - the reason [`Bounds::check`] exists.
	pub fn set_crop(&mut self, id: GraphId, crop: Bounds) -> Result<bool> {
		crop.check()?;
		let Some(graph) = self.get_mut(id) else {
			return Ok(false);
		};
		graph.crop = crop;
		Ok(true)
	}

	/// Switches a graph on or off (Q49). `false` when there is no such graph.
	///
	/// Off is not a deletion and not an edit: the document, its file and its style entry all stay
	/// exactly as they are, and switching it back on restores which of its nodes were off too.
	pub fn set_enabled(&mut self, id: GraphId, enabled: bool) -> bool {
		let Some(graph) = self.get_mut(id) else {
			return false;
		};
		graph.enabled = enabled;
		true
	}

	/// Switches one node on or off (Q49).
	///
	/// **Two nodes cannot be switched off**, and both refusals are the same rule one level apart: a
	/// chain has to read something.
	///
	/// * The node the whole graph starts with. Switching that off is switching the graph off, which
	///   [`set_enabled`](Self::set_enabled) is for - and an alias would be a second place for the
	///   same fact to be stored.
	/// * The last source of a composite that is on. `from_stacked [ a, b ]` without `b` is `a` - upstream
	///   refuses a `from_stacked` of one, so `Document::to_pipeline_without` runs the one alone - and
	///   without both it is nothing.
	///
	/// Switching one *on* is never refused: the set only ever shrinks, and a path that names
	/// nothing is a document that has moved on.
	pub fn set_node_enabled(&mut self, id: GraphId, path: &[usize], enabled: bool) -> Result<()> {
		let graph = self.get(id).context("no such graph")?;
		if enabled {
			self.get_mut(id).context("no such graph")?.disabled.remove(path);
			return Ok(());
		}

		ensure!(!path.is_empty(), "no operation at that position");
		let pipeline = graph.document.pipeline();
		ensure!(pipeline.at_path(path).is_some(), "no operation at that position");
		ensure!(
			path != [0],
			"the operation a graph starts with cannot be switched off on its own - switch off the graph"
		);

		// The head of a nested chain, so switching it off takes that source out of the composite
		// above it. A path is a node index then pairs of source and node index, so a head one level
		// down is `[ … , node, source, 0 ]`.
		//
		// **Not in a branch**, whose first node is a transform: switching it off bypasses it and
		// leaves the branch where it is (see `Document::to_pipeline_without`), so no source is lost
		// and there is nothing to count.
		if path.len() >= 3 && path[path.len() - 1] == 0 {
			let (parent_path, source) = (&path[..path.len() - 2], path[path.len() - 2]);
			let parent = pipeline.at_path(parent_path).context("no operation at that position")?;
			if !crate::vpl::sources_are_branches(&parent.name) {
				let left = (0..parent.sources.len())
					.filter(|other| *other != source)
					.filter(|other| {
						let mut head = parent_path.to_vec();
						head.extend_from_slice(&[*other, 0]);
						!graph.disabled.contains(&head)
					})
					.count();
				ensure!(
					left > 0,
					"'{}' needs at least one source that is switched on",
					parent.name
				);
			}
		}

		let path = path.to_vec();
		self.get_mut(id).context("no such graph")?.disabled.insert(path);
		Ok(())
	}

	/// Removes a graph. `false` when there was none with that id.
	pub fn remove(&mut self, id: GraphId) -> bool {
		let before = self.graphs.len();
		self.graphs.retain(|graph| graph.id != id);
		self.graphs.len() != before
	}

	/// Renames a graph, and reports the name it actually took.
	///
	/// **Rejected rather than adjusted.** Unlike [`add`](Self::add), where a suggestion comes from a
	/// filename nobody chose, a rename is something a person typed - silently turning `basemap` into
	/// `basemap-2` because the name is taken is a worse answer than saying so.
	///
	/// The style references this name (Q32); rewriting those references is the caller's other half
	/// of the operation, and it has to happen with this or not at all.
	pub fn rename(&mut self, id: GraphId, name: &str) -> Result<String> {
		let cleaned = sanitise(name);
		ensure!(!cleaned.is_empty(), "a graph needs a name");
		ensure!(
			cleaned.len() <= MAX_NAME,
			"a graph name may be at most {MAX_NAME} characters"
		);
		if self.graphs.iter().any(|graph| graph.id != id && graph.name == cleaned) {
			bail!("another graph is already called '{cleaned}'");
		}
		let Some(graph) = self.get_mut(id) else {
			bail!("no such graph");
		};
		graph.name.clone_from(&cleaned);
		Ok(cleaned)
	}

	/// A name not already taken, adding `-2`, `-3` … until it is free.
	fn unique(&self, wanted: &str, except: Option<GraphId>) -> String {
		let base = if wanted.is_empty() { "graph" } else { wanted };
		let taken = |name: &str| {
			self
				.graphs
				.iter()
				.any(|graph| Some(graph.id) != except && graph.name == name)
		};
		if !taken(base) {
			return base.to_string();
		}
		(2..)
			.map(|n| format!("{base}-{n}"))
			.find(|candidate| !taken(candidate))
			.unwrap_or_else(|| base.to_string())
	}
}

/// Reduces a name to what is safe as a URL path segment and a filename at once.
///
/// Lowercase ASCII, digits and `-`. That is stricter than either constraint alone, deliberately: a
/// name has to survive a mount URL, a `.vpl` filename on three filesystems and a JSON key in
/// `style.json`, and the intersection is small enough that guessing at it per platform is not worth
/// the bugs.
/// The name a source suggests: its filename, without directories or extension.
///
/// One rule for both ways a graph is created - opening a `.vpl`, and importing anything else - so
/// that `berlin.mbtiles` and `berlin.vpl` cannot disagree about what the graph is called. Q35
/// makes this the only moment the name is derived: saving to a different filename later does not
/// rename anything, so getting it right here is the whole of getting it right.
///
/// Falls back to `graph` when there is no usable stem - a bare directory, or a name that sanitises
/// away to nothing - which is what [`Graphs::add`] would have produced regardless.
#[must_use]
pub fn name_for_source(source: &str) -> String {
	std::path::Path::new(source)
		.file_stem()
		.map(|stem| stem.to_string_lossy().into_owned())
		.filter(|stem| !sanitise(stem).is_empty())
		.unwrap_or_else(|| "graph".to_string())
}

#[must_use]
pub fn sanitise(name: &str) -> String {
	let mut out = String::with_capacity(name.len());
	for ch in name.trim().chars() {
		if ch.is_ascii_alphanumeric() {
			out.push(ch.to_ascii_lowercase());
		} else if !out.ends_with('-') {
			out.push('-');
		}
	}
	out.trim_matches('-').chars().take(MAX_NAME).collect()
}

#[cfg(test)]
mod tests {
	use super::*;

	fn doc(text: &str) -> Document {
		Document::parse(text).unwrap()
	}

	fn graphs() -> Graphs {
		Graphs::new()
	}

	#[test]
	fn a_name_survives_a_url_a_filename_and_a_json_key() {
		assert_eq!(sanitise("Berlin Extract"), "berlin-extract");
		assert_eq!(sanitise("  spaced  out  "), "spaced-out");
		assert_eq!(sanitise("osm/2024"), "osm-2024");
		assert_eq!(sanitise("a...b"), "a-b", "a run of punctuation is one separator");
		assert_eq!(sanitise("--edges--"), "edges");
		assert_eq!(sanitise("Grüße"), "gr-e", "non-ASCII is not smuggled into a URL");
		assert_eq!(sanitise("!!!"), "");
		assert!(sanitise(&"x".repeat(200)).len() <= MAX_NAME);
	}

	// -- eyes ([Q49]) ---------------------------------------------------------------------------

	/// What the map draws for that graph, as VPL.
	fn runs(graphs: &Graphs, id: GraphId) -> Option<String> {
		graphs.get(id).unwrap().drawn().map(|pipeline| pipeline.to_string())
	}

	#[test]
	fn a_new_graph_is_drawn_in_full() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png | raster_flatten"), None);

		assert!(graphs.get(id).unwrap().enabled);
		assert_eq!(runs(&graphs, id).unwrap(), "from_debug format=png | raster_flatten");
	}

	/// The row's eye. Off is not a deletion: the document is still there, and switching it back on
	/// finds the nodes exactly as they were left.
	#[test]
	fn a_graph_switched_off_runs_nothing_and_keeps_everything() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png | raster_flatten"), None);
		graphs.set_node_enabled(id, &[1], false).unwrap();

		assert!(graphs.set_enabled(id, false));
		assert_eq!(runs(&graphs, id), None);

		assert!(graphs.set_enabled(id, true));
		assert_eq!(
			runs(&graphs, id).unwrap(),
			"from_debug format=png",
			"the node it had off is still off"
		);
	}

	#[test]
	fn a_node_switched_off_is_skipped_and_can_come_back() {
		let mut graphs = graphs();
		let id = graphs.add(
			"a",
			doc("from_debug format=png | filter level_max=5 | raster_flatten"),
			None,
		);

		graphs.set_node_enabled(id, &[1], false).unwrap();
		assert_eq!(runs(&graphs, id).unwrap(), "from_debug format=png | raster_flatten");

		graphs.set_node_enabled(id, &[1], true).unwrap();
		assert_eq!(
			runs(&graphs, id).unwrap(),
			"from_debug format=png | filter level_max=5 | raster_flatten"
		);
	}

	/// **The whole reason the eyes are per node.** A branch leaves the composite and everything
	/// after the composite carries on - which the pin, being a cut, could never say.
	#[test]
	fn one_branch_of_a_composite_can_go_without_taking_the_rest() {
		let mut graphs = graphs();
		let vpl = "from_stacked [ from_debug format=png, from_color color=ff0000, from_color ] | raster_overview level=2";
		let id = graphs.add("a", doc(vpl), None);

		graphs.set_node_enabled(id, &[0, 1, 0], false).unwrap();

		assert_eq!(
			runs(&graphs, id).unwrap(),
			"from_stacked [ from_debug format=png, from_color ] | raster_overview level=2"
		);
	}

	/// Either of two can go, to look at the other one, and not both.
	#[test]
	fn a_composite_keeps_one_source() {
		for (name, alone) in [
			("from_stacked", "from_color"),
			("from_stacked_raster", "from_stacked_raster [ from_color ]"),
		] {
			let mut graphs = graphs();
			let vpl = format!("{name} [ from_debug format=png, from_color ]");
			let id = graphs.add("a", doc(&vpl), None);
			graphs.set_node_enabled(id, &[0, 0, 0], false).unwrap();
			assert_eq!(runs(&graphs, id).unwrap(), alone);

			let refused = graphs.set_node_enabled(id, &[0, 1, 0], false).unwrap_err();
			assert!(format!("{refused:#}").contains("at least one source"), "{refused:#}");
			assert_eq!(runs(&graphs, id).unwrap(), alone);
		}
	}

	#[test]
	fn the_only_source_left_is_switched_on() {
		let mut graphs = graphs();
		let both = "from_stacked [ from_debug | raster_flatten, from_color ]";
		let id = graphs.add("a", doc(both), None);
		graphs.set_node_enabled(id, &[0, 1, 0], false).unwrap();
		let graph = graphs.get_mut(id).unwrap();

		graph.edit(doc("from_stacked [ from_color ]"));
		assert_eq!(graph.to_pipeline().unwrap().to_string(), "from_color");
		graph.restore(doc(both));
		assert_eq!(graph.to_pipeline().unwrap().to_string(), "from_debug | raster_flatten");
	}

	/// A branch is not a source a composite can run short of: switching off its first node bypasses
	/// it, so `vector_branch`'s only branch may be emptied - which would be refused of a source.
	#[test]
	fn the_first_node_of_a_vector_branch_can_be_switched_off() {
		let mut graphs = graphs();
		let vpl = "from_debug format=pbf | vector_branch expr=\"$layer == 'x'\" [ vector_filter_layers filter=a ]";
		let id = graphs.add("a", doc(vpl), None);

		graphs.set_node_enabled(id, &[1, 0, 0], false).unwrap();

		assert_eq!(
			runs(&graphs, id).unwrap(),
			"from_debug format=pbf | vector_branch expr=\"$layer == 'x'\" [  ]"
		);
	}

	/// Switching that one off is switching the graph off, and that is the row's eye - two places
	/// storing one fact is how they come to disagree.
	#[test]
	fn the_operation_a_graph_starts_with_cannot_be_switched_off() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png | raster_flatten"), None);

		let refused = graphs.set_node_enabled(id, &[0], false).unwrap_err();

		assert!(format!("{refused:#}").contains("switch off the graph"), "{refused:#}");
		assert!(graphs.get(id).unwrap().enabled, "and nothing happened to the graph");
	}

	#[test]
	fn a_path_naming_nothing_is_refused_rather_than_stored() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png"), None);

		assert!(graphs.set_node_enabled(id, &[9], false).is_err());
		assert!(graphs.set_node_enabled(id, &[], false).is_err());
		assert!(graphs.get(id).unwrap().disabled.is_empty());
	}

	/// Switching one back on is never refused: the set only shrinks, and a stale path is what an
	/// edit in the VPL tab leaves behind.
	#[test]
	fn switching_a_node_on_is_never_refused() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png"), None);

		assert!(graphs.set_node_enabled(id, &[9], true).is_ok());
		assert!(graphs.set_node_enabled(id, &[0], true).is_ok());
	}

	/// What a row says when some of a graph's nodes are off - nested ones counted, because they are
	/// nodes with eyes of their own.
	#[test]
	fn a_graph_reports_how_many_nodes_it_has() {
		let mut graphs = graphs();
		let id = graphs.add(
			"a",
			doc("from_stacked [ from_debug format=png, from_color ] | raster_flatten"),
			None,
		);

		let info = graphs.get(id).unwrap().info();

		assert_eq!(info.nodes, 4);
		assert_eq!(info.running, 4);
		assert!(info.disabled.is_empty());
	}

	/// **One switched-off path can take several nodes with it.** Subtracting the number of paths
	/// would say three of four run when two do - the branch head takes its whole branch.
	#[test]
	fn what_runs_is_counted_rather_than_subtracted() {
		let mut graphs = graphs();
		let vpl =
			"from_stacked [ from_debug format=png | raster_flatten, from_color, from_color ] | raster_overview level=2";
		let id = graphs.add("a", doc(vpl), None);

		graphs.set_node_enabled(id, &[0, 0, 0], false).unwrap();
		let info = graphs.get(id).unwrap().info();

		assert_eq!(info.nodes, 6);
		assert_eq!(info.disabled.len(), 1);
		assert_eq!(info.running, 4, "the branch's two nodes went with its head");
	}

	/// Off is off: no node of it is drawn, whatever its own eyes say.
	#[test]
	fn a_graph_that_is_off_draws_none_of_its_nodes() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug format=png | raster_flatten"), None);
		graphs.set_enabled(id, false);

		assert_eq!(graphs.get(id).unwrap().info().running, 0);
	}

	/// **An export names the graph it is about**, so the graph's own eye - which answers "is this in
	/// the picture" - is not a second refusal on top of that. The node eyes are a different
	/// question: they say what the graph *is*, and an export of it runs exactly that.
	#[test]
	fn what_a_graph_runs_keeps_its_switched_off_nodes_out_and_its_own_eye_out_of_it() {
		let mut graphs = graphs();
		let id = graphs.add(
			"a",
			doc("from_debug format=png | filter level_max=5 | raster_flatten"),
			None,
		);
		graphs.set_node_enabled(id, &[1], false).unwrap();
		graphs.set_enabled(id, false);

		let graph = graphs.get(id).unwrap();
		assert_eq!(graph.drawn(), None, "nothing is drawn while its eye is off");
		assert_eq!(
			graph.to_pipeline().map(|pipeline| pipeline.to_string()),
			Some("from_debug format=png | raster_flatten".to_string()),
			"and an export of it still runs the operations that are switched on"
		);
	}

	/// Two `places.geojson` files in different folders both want to be `places`.
	#[test]
	fn a_suggested_name_gives_way_to_one_already_taken() {
		let mut graphs = graphs();
		graphs.add("places", doc("from_debug format=png"), None);
		let second = graphs.add("places", doc("from_debug format=webp"), None);
		let third = graphs.add("Places", doc("from_debug format=jpg"), None);

		assert_eq!(graphs.get(second).unwrap().name, "places-2");
		assert_eq!(
			graphs.get(third).unwrap().name,
			"places-3",
			"and sanitising happens first"
		);
	}

	/// A rename is something a person typed, so a clash is reported rather than papered over.
	#[test]
	fn a_rename_onto_a_taken_name_is_refused() {
		let mut graphs = graphs();
		let a = graphs.add("basemap", doc("from_debug format=png"), None);
		let b = graphs.add("hillshade", doc("from_debug format=png"), None);

		let error = graphs.rename(b, "basemap").unwrap_err();
		assert!(format!("{error:#}").contains("already called"), "{error:#}");
		assert_eq!(graphs.get(b).unwrap().name, "hillshade", "and nothing changed");
		assert_eq!(graphs.get(a).unwrap().name, "basemap");
	}

	#[test]
	fn a_rename_cleans_what_it_accepts() {
		let mut graphs = graphs();
		let id = graphs.add("basemap", doc("from_debug format=png"), None);

		assert_eq!(graphs.rename(id, "Berlin Extract").unwrap(), "berlin-extract");
		assert_eq!(graphs.get(id).unwrap().name, "berlin-extract");
		// Renaming to what it already is must not collide with itself.
		assert_eq!(graphs.rename(id, "berlin-extract").unwrap(), "berlin-extract");
	}

	#[test]
	fn a_name_that_sanitises_to_nothing_is_refused() {
		let mut graphs = graphs();
		let id = graphs.add("basemap", doc("from_debug format=png"), None);

		assert!(graphs.rename(id, "!!!").is_err());
		assert!(graphs.rename(id, "   ").is_err());
		assert_eq!(graphs.get(id).unwrap().name, "basemap");
	}

	/// The reason identity is the id: a rename must not invalidate a reference held mid-edit.
	#[test]
	fn an_id_outlives_the_name_it_started_with() {
		let mut graphs = graphs();
		let id = graphs.add("basemap", doc("from_debug format=png"), None);

		graphs.rename(id, "osm").unwrap();
		assert_eq!(graphs.get(id).unwrap().name, "osm");
		assert!(graphs.by_name("basemap").is_none());
		assert_eq!(graphs.by_name("osm").map(|g| g.id), Some(id));
	}

	/// Ids are never reused, so a stale reference to a removed graph resolves to nothing rather
	/// than to whatever was created next.
	#[test]
	fn a_removed_graphs_id_is_not_handed_out_again() {
		let mut graphs = graphs();
		let first = graphs.add("a", doc("from_debug format=png"), None);
		assert!(graphs.remove(first));
		assert!(!graphs.remove(first), "removing twice is not an error, it is a no-op");

		let second = graphs.add("b", doc("from_debug format=png"), None);
		assert_ne!(first, second);
		assert!(graphs.get(first).is_none());
	}

	#[test]
	fn a_source_names_its_graph_after_the_file() {
		assert_eq!(name_for_source("berlin.mbtiles"), "berlin");
		assert_eq!(name_for_source("/data/tiles/berlin.mbtiles"), "berlin");
		assert_eq!(name_for_source("places.geojson"), "places");
		// A URL is a path as far as the stem is concerned.
		assert_eq!(name_for_source("https://example.org/tiles/osm.versatiles"), "osm");
	}

	/// The two ways a graph is created must not disagree: `open_vpl` derives the same name.
	#[test]
	fn a_vpl_and_the_container_it_reads_agree_on_the_stem() {
		assert_eq!(name_for_source("berlin.vpl"), name_for_source("berlin.mbtiles"));
	}

	#[test]
	fn a_source_with_no_usable_stem_falls_back() {
		assert_eq!(name_for_source("/data/tiles/"), "tiles");
		assert_eq!(name_for_source(""), "graph");
		// Sanitises away to nothing, so it is no better than the fallback.
		assert_eq!(name_for_source("///"), "graph");
	}

	/// The stem is a *suggestion*: `add` still makes it unique, which is the whole reason two
	/// `places.geojson` in different folders can both be opened.
	#[test]
	fn two_files_with_one_name_do_not_collide() {
		let mut graphs = graphs();
		let first = graphs.add(
			&name_for_source("/a/places.geojson"),
			doc("from_debug format=png"),
			None,
		);
		let second = graphs.add(
			&name_for_source("/b/places.geojson"),
			doc("from_debug format=png"),
			None,
		);

		assert_eq!(graphs.get(first).unwrap().name, "places");
		assert_eq!(graphs.get(second).unwrap().name, "places-2");
	}

	/// A freed name becomes available again - otherwise a project would accumulate `-2`s forever.
	#[test]
	fn removing_a_graph_frees_its_name() {
		let mut graphs = graphs();
		let first = graphs.add("places", doc("from_debug format=png"), None);
		graphs.remove(first);

		let second = graphs.add("places", doc("from_debug format=png"), None);
		assert_eq!(graphs.get(second).unwrap().name, "places");
	}

	#[test]
	fn dirty_is_a_comparison_not_a_flag() {
		let mut graphs = graphs();
		let saved = "from_debug format=png";
		let id = graphs.add("a", doc(saved), Some((PathBuf::from("/tmp/a.vpl"), saved.to_string())));
		assert!(!graphs.get(id).unwrap().info().dirty);

		graphs.get_mut(id).unwrap().edit(doc("from_debug format=webp"));
		assert!(graphs.get(id).unwrap().info().dirty);

		// A graph with no file is dirty from the start: somewhere to save, nowhere it has been.
		let unsaved = graphs.add("b", doc(saved), None);
		assert!(graphs.get(unsaved).unwrap().info().dirty);
	}

	const CHAIN: &str = "from_debug format=png | raster_flatten | raster_overview level=2";

	/// A graph of `CHAIN` with its `raster_overview` switched off.
	fn without_overview() -> (Graphs, GraphId) {
		let mut graphs = graphs();
		let id = graphs.add("a", doc(CHAIN), None);
		graphs.set_node_enabled(id, &[2], false).unwrap();
		(graphs, id)
	}

	fn running(graph: &Graph) -> Vec<String> {
		let pipeline = graph.to_pipeline().unwrap();
		pipeline.pipeline.iter().map(|node| node.name.clone()).collect()
	}

	/// **The switch was on a place, not on an operation.** With one more operation before it, the place was
	/// its neighbour's - which stopped running, while the one switched off ran again.
	#[test]
	fn a_switch_stays_with_its_operation() {
		let (mut graphs, id) = without_overview();
		let graph = graphs.get_mut(id).unwrap();

		let mut more = graph.document.clone();
		let head = more.pipeline().nodes[0].name_span;
		more.insert_after(head, "raster_levels").unwrap();
		graph.edit(more);
		assert_eq!(running(graph), ["from_debug", "raster_levels", "raster_flatten"]);

		let mut fewer = graph.document.clone();
		let flatten = fewer.pipeline().nodes[2].name_span;
		fewer.remove_node(flatten).unwrap();
		graph.edit(fewer);
		assert_eq!(running(graph), ["from_debug", "raster_levels"]);

		let mut laid_out = graph.document.clone();
		laid_out.format();
		graph.edit(laid_out);
		assert_eq!(running(graph), ["from_debug", "raster_levels"]);
	}

	#[test]
	fn a_switch_goes_with_its_operation_and_comes_back_with_it() {
		let (mut graphs, id) = without_overview();
		let graph = graphs.get_mut(id).unwrap();

		graph.edit(doc("from_debug format=png | raster_flatten"));
		assert!(graph.disabled.is_empty());
		graph.restore(doc(CHAIN));
		assert_eq!(running(graph), ["from_debug", "raster_flatten"]);
	}

	/// Flipping a switch is not an edit, so there is nothing about it to undo.
	#[test]
	fn undoing_an_edit_leaves_a_switch_as_it_is_now() {
		let (mut graphs, id) = without_overview();
		let graph = graphs.get_mut(id).unwrap();
		graph.edit(doc(
			"from_debug format=png | raster_levels | raster_flatten | raster_overview level=2",
		));

		graphs.set_node_enabled(id, &[3], true).unwrap();
		graphs.set_node_enabled(id, &[2], false).unwrap();
		let graph = graphs.get_mut(id).unwrap();
		graph.restore(doc(CHAIN));
		assert_eq!(running(graph), ["from_debug", "raster_overview"]);
	}

	#[test]
	fn a_copy_of_a_pipeline_has_the_same_switched_off() {
		let (mut graphs, id) = without_overview();
		let original = graphs.get(id).unwrap().clone();
		let into = graphs.add(
			"b",
			doc("from_stacked [ from_color, from_debug | raster_levels ]"),
			None,
		);
		graphs.set_node_enabled(into, &[0, 1, 1], false).unwrap();
		let graph = graphs.get_mut(into).unwrap();
		let before = graph.document.clone();
		let span = before.pipeline().nodes[0].name_span;

		let copied = "from_stacked [ from_color, from_debug, from_debug format=png | raster_flatten ]";
		graph
			.insert_pipeline(span, &original.document, &original.disabled)
			.unwrap();
		assert_eq!(graph.to_pipeline().unwrap().to_string(), copied);

		// Also when it is taken back and done again.
		let after = graph.document.clone();
		graph.restore(before);
		assert_eq!(graph.disabled.len(), 1);
		graph.restore(after);
		assert_eq!(graph.to_pipeline().unwrap().to_string(), copied);
	}

	/// Nobody could switch it on again: the first operation has no switch.
	#[test]
	fn an_operation_that_becomes_the_first_is_switched_on() {
		let mut graphs = graphs();
		let id = graphs.add("a", doc("from_debug | from_color | raster_flatten"), None);
		graphs.set_node_enabled(id, &[1], false).unwrap();
		let graph = graphs.get_mut(id).unwrap();

		graph.edit(doc("from_color | raster_flatten"));
		assert_eq!(running(graph), ["from_color", "raster_flatten"]);
	}

	#[test]
	fn another_pipeline_starts_with_everything_switched_on() {
		let (mut graphs, id) = without_overview();
		let graph = graphs.get_mut(id).unwrap();

		graph.overwrite(doc("from_color | raster_overview level=2"));
		assert_eq!(running(graph), ["from_color", "raster_overview"]);
		graph.restore(doc(CHAIN));
		assert_eq!(
			running(graph),
			["from_debug", "raster_flatten"],
			"undone, it is as it was"
		);
	}
}
