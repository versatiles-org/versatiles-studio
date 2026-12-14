//! Values a node's fields could take, worked out from what the node points at (S3.4, E2).
//!
//! The generated form ([C2](../../docs/features.md)) knows a field's *type* - this is where it
//! learns the field's *domain*. `from_csv`'s `lon_column` is a `String` as far as `field_meta` is
//! concerned, and one of a specific handful of strings as far as the file is concerned; only the
//! second is useful to fill in.
//!
//! **Separate from [`analysis::probe_layers`](crate::analysis::probe_layers)**, which answers the
//! same question for vector data by looking at what the pipeline produces ([Q29]). That cannot work
//! for a CSV: the pipeline will not build until `lon_column` and `lat_column` are set, so the file
//! has to be read directly. The two meet in the form, which does not care which end an answer came
//! from.
//!
//! **Which fields name a column is upstream's answer, not a list here.** `VPLFieldMeta::refers_to`
//! records it as `FieldOf { argument }` - including which sibling argument holds the file - and the
//! `VPLDecode` derive checks that argument exists, so renaming `filename` upstream stops the
//! operation compiling rather than silently emptying a picker here.
//!
//! It was a curated table in `semantics.rs` before [vt#260], and it drifted exactly as a second list
//! does: `vector_update_properties.id_field_data` was a column of `data_source_path` in that table
//! and absent from the list this file used to keep, so the field offered nothing while the identical
//! fields on `from_csv` offered everything.
//!
//! [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
//!
//! Suggestions, never constraints. A file too large to have been read, a column that only appears
//! further down, a name Studio has no opinion about - all of those leave the field exactly as
//! usable as it was.
//!
//! [Q29]: ../../docs/decisions.md

use crate::vpl::{Node, Pipeline, registry};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use versatiles_pipeline::{OperationMeta, vpl::FieldReference};

/// What one field could be set to.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct FieldSuggestion {
	pub field: String,
	pub values: Vec<String>,
}

/// Suggestions for a node's fields. Empty when there is nothing to say, which is most nodes.
///
/// `dir` is what a relative `filename` resolves against - the same directory the pipeline itself
/// resolves against, so a node that runs and a node that suggests are looking at the same file.
#[must_use]
pub fn for_node(node: &Node, dir: &Path) -> Vec<FieldSuggestion> {
	let Some(meta) = registry().get(&node.name) else {
		return Vec::new();
	};
	if !reads_delimited(meta) {
		return Vec::new();
	}

	// One read per file, not per field: `from_csv` has five fields naming a column of the same
	// `filename`, and the header is the same header for all of them.
	let mut read: HashMap<&'static str, Option<Vec<String>>> = HashMap::new();
	let mut out = Vec::new();

	for field in &meta.fields {
		// **Upstream says which argument holds the file.** This was a curated table here until [vt#260]
		// gave the metadata `refers_to` - the one fact on the argument surface no newtype could carry,
		// because it is a relationship between two arguments rather than a property of one.
		//
		// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
		let Some(FieldReference::FieldOf { argument: sibling }) = field.refers_to else {
			continue;
		};
		let columns = read.entry(sibling).or_insert_with(|| columns_of(node, sibling, dir));
		if let Some(names) = columns {
			out.push(FieldSuggestion {
				field: field.name.clone(),
				values: names.clone(),
			});
		}
	}
	out
}

/// Whether an operation's file is a table, whose header names its columns.
///
/// `from_geo` names the properties of its file the same way `from_csv` names columns, and its file is
/// GeoJSON or a shapefile: read as a table, the first line of a GeoJSON is a list of "columns" like
/// `features:[{"type":"Feature"`. Without an answer from here the form offers the properties found in
/// the tiles, which are the right ones.
///
/// Told by the separator: an operation takes one exactly when it reads a delimited file.
fn reads_delimited(meta: &OperationMeta) -> bool {
	meta.fields.iter().any(|field| {
		["SeparatorChar", "CsvDelimiter"]
			.iter()
			.any(|name| field.rust_type.contains(name))
	})
}

/// The header of the delimited file a sibling field points at, or `None` when there is not one.
///
/// Relative paths resolve against the directory the *pipeline* resolves against, so a node that runs
/// and a node that suggests are looking at the same file.
fn columns_of(node: &Node, sibling: &str, dir: &Path) -> Option<Vec<String>> {
	let filename = node.property(sibling).first().cloned()?;
	let path = Path::new(&filename);
	let resolved = if path.is_absolute() {
		path.to_path_buf()
	} else {
		dir.join(path)
	};
	Some(crate::tabular::columns(&resolved).ok()?.names)
}

/// Suggestions for every node in a pipeline, by the path that names it.
///
/// **One answer for the whole graph, rather than one per selection.** Every node in the chain shows
/// its own form, so every node needs its own suggestions - and a `filename` on one node has nothing
/// to say about the field of another. Asking per node would be a round trip each; asking once is
/// cheap because [`for_node`] refuses everything that is not a `from_csv` before it touches a disk,
/// so a chain costs one header read per CSV node and a string comparison for the rest.
///
/// The path is the one [`Pipeline::at_path`](crate::vpl::Pipeline::at_path) follows, rendered as
/// `0.1.2` so it can key a map on either side of the boundary.
#[must_use]
pub fn for_pipeline(pipeline: &Pipeline, dir: &Path) -> Vec<NodeSuggestions> {
	let mut out = Vec::new();
	collect(pipeline, dir, &mut Vec::new(), &mut out);
	out
}

/// What one node's fields could take.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct NodeSuggestions {
	/// The node's path, as `0.1.2`.
	pub path: String,
	pub fields: Vec<FieldSuggestion>,
}

/// What a node's fields could be set to from the tiles *arriving* at it (S3.4).
///
/// **The other half of `for_pipeline`, and deliberately not part of it.** That one answers from
/// files on disk and needs no runtime, no server and no build; this one has to build the pipeline up
/// to each node it answers for. Keeping them apart means the cheap question stays cheap - a form
/// asking about CSV columns does not pay for a tile fetch it has no use for.
///
/// Three fields name a layer of what reaches them and one names a property of its features
/// ([vt#260] states which), and none of them could be answered before: a layer exists only once the
/// operations before it have run, so no amount of reading the document finds it.
///
/// **One probe per node, and only for nodes that ask.** Most graphs have none. The prefix is folded
/// onto the read node the preview already built ([`crate::preview::source_before`]), so the cost is a tile
/// fetch rather than a rebuild.
///
/// **The top-level chain only.** A node nested inside `from_stacked [ … ]` has its own sub-pipeline
/// and is left alone rather than answered wrongly; it takes the same free-text field it takes today.
///
/// Never an error, like the probe it wraps: a graph that will not build should cost its author
/// suggestions, not a red pane.
///
/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
pub async fn from_upstream(
	runtime: &versatiles_container::TilesRuntime,
	pipeline: versatiles_pipeline::VPLPipeline,
	ast: &Pipeline,
	dir: &Path,
	head: Option<&crate::preview::BuiltHead>,
) -> Vec<NodeSuggestions> {
	let mut out = Vec::new();
	let mut carried = head.cloned();

	for (index, node) in ast.nodes.iter().enumerate() {
		let wanted = wanted_from_source(node);
		if wanted.is_empty() {
			continue;
		}

		let built = crate::preview::source_before(runtime, pipeline.clone(), dir, index, carried.as_ref()).await;
		let Ok(Some((source, used))) = built else {
			continue;
		};
		carried = Some(used);

		let Ok(info) = crate::analysis::describe(&source, "suggest").await else {
			continue;
		};
		let layers = crate::analysis::probe_layers(&source, &info).await;

		let fields: Vec<FieldSuggestion> = wanted
			.into_iter()
			.map(|(field, reference)| FieldSuggestion {
				field,
				values: match reference {
					FieldReference::LayerOfSource => layers.iter().map(|layer| layer.name.clone()).collect(),
					_ => {
						let mut keys: Vec<String> = layers.iter().flat_map(|layer| layer.property_keys.clone()).collect();
						keys.sort_unstable();
						keys.dedup();
						keys
					}
				},
			})
			.filter(|suggestion| !suggestion.values.is_empty())
			.collect();

		if !fields.is_empty() {
			out.push(NodeSuggestions {
				path: index.to_string(),
				fields,
			});
		}
	}
	out
}

/// The fields on `node` that name something in the tiles reaching it, with which thing they name.
fn wanted_from_source(node: &Node) -> Vec<(String, FieldReference)> {
	let Some(meta) = registry().get(&node.name) else {
		return Vec::new();
	};
	meta
		.fields
		.iter()
		.filter_map(|field| match field.refers_to {
			Some(reference @ (FieldReference::LayerOfSource | FieldReference::FieldOfSource)) => {
				Some((field.name.clone(), reference))
			}
			_ => None,
		})
		.collect()
}

fn collect(pipeline: &Pipeline, dir: &Path, path: &mut Vec<usize>, out: &mut Vec<NodeSuggestions>) {
	for (index, node) in pipeline.nodes.iter().enumerate() {
		path.push(index);

		let fields = for_node(node, dir);
		if !fields.is_empty() {
			out.push(NodeSuggestions {
				path: path.iter().map(usize::to_string).collect::<Vec<_>>().join("."),
				fields,
			});
		}

		for (source, nested) in node.sources.iter().enumerate() {
			path.push(source);
			collect(nested, dir, path, out);
			path.pop();
		}

		path.pop();
	}
}

#[cfg(test)]
mod upstream_tests {
	use super::*;
	use crate::vpl::Document;

	fn rs_testdata() -> Option<std::path::PathBuf> {
		let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../versatiles-rs/testdata");
		dir.exists().then_some(dir)
	}

	/// **A layer field is offered the layers that reach it.**
	///
	/// The one thing no amount of reading the document finds: `berlin.versatiles` names its layers
	/// nowhere in the VPL, and a person filling in `vector_filter_layers` had to know them already or
	/// open the file in something else.
	#[tokio::test]
	async fn a_layer_field_is_offered_the_layers_arriving_at_it() {
		let Some(dir) = rs_testdata() else { return };
		let runtime = versatiles::runtime::create_runtime();
		let vpl = r#"from_container filename="berlin.versatiles" | vector_filter_layers filter=["streets"]"#;
		let document = Document::parse(vpl).unwrap();

		let found = from_upstream(&runtime, document.to_pipeline(), document.pipeline(), &dir, None).await;

		let filter = found
			.iter()
			.flat_map(|node| &node.fields)
			.find(|field| field.field == "filter")
			.expect("the filter field should be offered its layers");
		// Named rather than counted: the point is that these are the container's own layers, which
		// appear nowhere in the VPL and could not be known by reading the document.
		for expected in ["streets", "buildings", "water_polygons"] {
			assert!(
				filter.values.iter().any(|name| name == expected),
				"{expected} missing from {:?}",
				filter.values
			);
		}
	}

	/// **The read node is offered nothing**, because nothing reaches it - and asking would mean
	/// building a source to describe its own input, which does not exist.
	#[tokio::test]
	async fn the_read_node_has_no_upstream_to_describe() {
		let Some(dir) = rs_testdata() else { return };
		let runtime = versatiles::runtime::create_runtime();
		let document = Document::parse(r#"from_container filename="berlin.versatiles""#).unwrap();

		let found = from_upstream(&runtime, document.to_pipeline(), document.pipeline(), &dir, None).await;

		assert!(found.is_empty(), "{found:?}");
	}

	/// A graph that will not build costs its author suggestions, not an error.
	#[tokio::test]
	async fn a_pipeline_that_cannot_build_is_answered_with_silence() {
		let Some(dir) = rs_testdata() else { return };
		let runtime = versatiles::runtime::create_runtime();
		let document =
			Document::parse(r#"from_container filename="nothing.versatiles" | vector_filter_layers filter=["x"]"#)
				.unwrap();

		let found = from_upstream(&runtime, document.to_pipeline(), document.pipeline(), &dir, None).await;

		assert!(found.is_empty(), "{found:?}");
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::vpl::Document;

	fn node_of(vpl: &str) -> Node {
		Document::parse(vpl).unwrap().pipeline().nodes[0].clone()
	}

	fn testdata() -> Option<std::path::PathBuf> {
		let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../versatiles-rs/testdata");
		if !dir.exists() {
			eprintln!("skipping: set STUDIO_TESTDATA to a directory of sample containers");
		}
		dir.exists().then_some(dir)
	}

	/// The case the guess cannot cover: a table whose coordinate columns are not obviously named.
	/// The form still gets the real names to offer, which is the difference between choosing and
	/// remembering.
	#[test]
	fn a_csv_offers_its_own_columns_for_the_fields_that_name_one() {
		let Some(dir) = testdata() else { return };
		let node = node_of("from_csv filename=cities.csv");

		let suggestions = for_node(&node, &dir);
		let lon = suggestions.iter().find(|s| s.field == "lon_column").unwrap();
		assert_eq!(lon.values, ["city_id", "city_name", "city_population"]);
		// The same names serve the property filters, which are also column names.
		assert!(suggestions.iter().any(|s| s.field == "properties_include"));
	}

	/// A relative filename means *beside the pipeline*, the same as it does when the node runs -
	/// so a suggestion and a build are never looking at two different files.
	#[test]
	fn a_relative_filename_resolves_the_way_the_pipeline_resolves_it() {
		let Some(dir) = testdata() else { return };
		let node = node_of("from_csv filename=quakes.csv");

		assert!(!for_node(&node, &dir).is_empty(), "resolved against the directory");
		assert!(
			for_node(&node, std::path::Path::new("/nowhere")).is_empty(),
			"and not against anywhere else"
		);
	}

	#[test]
	fn an_absolute_filename_ignores_the_directory() {
		let Some(dir) = testdata() else { return };
		let vpl = format!("from_csv filename='{}'", dir.join("quakes.csv").display());
		let node = node_of(&vpl);

		let suggestions = for_node(&node, std::path::Path::new("/nowhere"));
		assert!(suggestions[0].values.contains(&"magnitude".to_string()));
	}

	/// Nothing to say is the common answer, and it is not an error.
	/// **Every field the role table calls a column is offered its file's columns.**
	///
	/// The tripwire for the drift this module was built out of: `semantics.rs` and a list here both
	/// said which fields name a column, and only one of them learned about
	/// `vector_update_properties.id_field_data`. There is one list now, and this holds the derivation
	/// against the registry so an operation upstream adds is covered without anyone remembering to.
	#[test]
	fn every_column_field_in_the_registry_is_offered_its_columns() {
		let dir = crate::testing::dir("column-roles");
		let mut unoffered = Vec::new();

		for meta in crate::vpl::registry().values().filter(|meta| reads_delimited(meta)) {
			// The sibling fields naming a file, filled in with a real one so a suggestion is possible.
			let mut vpl = meta.tag_name.clone();
			let mut wanted = Vec::new();
			for field in &meta.fields {
				if let Some(FieldReference::FieldOf { argument: sibling }) = field.refers_to {
					wanted.push(field.name.clone());
					let file = format!("{}-{sibling}.csv", meta.tag_name);
					std::fs::write(dir.join(&file), "lon,lat,name\n1,2,here\n").expect("writing a test csv");
					if !vpl.contains(&format!("{sibling}=")) {
						vpl.push_str(&format!(" {sibling}=\"{file}\""));
					}
				}
			}
			if wanted.is_empty() {
				continue;
			}

			let offered: Vec<String> = super::for_node(&node_of(&vpl), &dir)
				.into_iter()
				.map(|s| s.field)
				.collect();
			for field in wanted {
				if !offered.contains(&field) {
					unoffered.push(format!("{}.{field}", meta.tag_name));
				}
			}
		}

		assert!(
			unoffered.is_empty(),
			"the role table calls these a column of a sibling file, and nothing offers their values: \
			 {unoffered:?}"
		);
	}

	/// The properties of a GeoJSON are not in its first line, so none are made up from it.
	#[test]
	fn a_file_that_is_no_table_is_not_read_as_one() {
		let dir = crate::testing::dir("geojson-columns");
		let text = r#"{"type":"Feature","properties":{"name":"here"},"geometry":{"type":"Point","coordinates":[1,2]}}"#;
		std::fs::write(dir.join("a.geojson"), text).unwrap();
		assert_eq!(for_node(&node_of("from_geo filename=a.geojson"), &dir), []);

		let tables: Vec<&str> = ["from_csv", "from_geo", "vector_update_properties"]
			.into_iter()
			.filter(|name| reads_delimited(&registry()[*name]))
			.collect();
		assert_eq!(tables, ["from_csv", "vector_update_properties"]);
	}

	#[test]
	fn a_node_with_no_file_behind_it_suggests_nothing() {
		assert!(for_node(&node_of("from_debug format=png"), Path::new(".")).is_empty());
		assert!(for_node(&node_of("from_csv"), Path::new(".")).is_empty());
		assert!(
			for_node(&node_of("from_csv filename=absent.csv"), Path::new("/nowhere")).is_empty(),
			"an unreadable file costs suggestions, not the form"
		);
	}
}

#[cfg(test)]
mod pipeline_tests {
	use super::*;
	use crate::vpl::Document;

	fn csv(dir: &Path, name: &str) -> String {
		std::fs::write(dir.join(name), "lon,lat,name\n1,2,here\n").expect("writing a test csv");
		name.to_string()
	}

	/// **The reason this exists.** Every node shows its own form, so two `from_csv` nodes reading
	/// different files must offer different columns - which is exactly what asking once per
	/// selection could not do.
	#[test]
	fn each_node_gets_its_own_file_s_columns() {
		let dir = crate::testing::dir("suggest-pipeline");
		std::fs::write(dir.join("a.csv"), "lon,lat,alpha\n1,2,3\n").unwrap();
		std::fs::write(dir.join("b.csv"), "x,y,beta\n1,2,3\n").unwrap();

		let document = Document::parse("from_stacked [ from_csv filename='a.csv', from_csv filename='b.csv' ]").unwrap();
		let found = for_pipeline(document.pipeline(), &dir);

		assert_eq!(found.len(), 2, "both CSV nodes should be described: {found:?}");
		let columns = |path: &str| {
			found
				.iter()
				.find(|entry| entry.path == path)
				.map(|entry| entry.fields[0].values.clone())
				.unwrap_or_default()
		};
		assert!(columns("0.0.0").contains(&"alpha".to_string()), "{found:?}");
		assert!(columns("0.1.0").contains(&"beta".to_string()), "{found:?}");
	}

	/// A path here has to be the path `at_path` follows, or the webview keys its map on one thing
	/// and looks it up with another.
	#[test]
	fn the_path_is_the_one_that_finds_the_node() {
		let dir = crate::testing::dir("suggest-paths");
		let name = csv(&dir, "points.csv");
		let document = Document::parse(format!("from_csv filename='{name}' | filter level_max=3")).unwrap();

		let found = for_pipeline(document.pipeline(), &dir);
		assert_eq!(found.len(), 1);
		let path: Vec<usize> = found[0].path.split('.').map(|p| p.parse().unwrap()).collect();
		assert_eq!(document.pipeline().at_path(&path).unwrap().name, "from_csv");
	}

	/// Most nodes have nothing to suggest, and saying so with an empty entry per node would make
	/// the answer mostly padding.
	#[test]
	fn nodes_with_nothing_to_say_are_left_out() {
		let dir = crate::testing::dir("suggest-quiet");
		let document = Document::parse("from_debug format=png | filter level_max=3").unwrap();
		assert!(for_pipeline(document.pipeline(), &dir).is_empty());
	}
}
