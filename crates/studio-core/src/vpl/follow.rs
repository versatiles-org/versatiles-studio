//! Where the operations of a pipeline went when its text was changed.
//!
//! A path says where an operation is, not which one it is: put another before it and the path names the
//! newcomer. Whatever is kept *about* an operation outside the text - that it is switched off ([Q49]) -
//! has to be moved along with it, or it ends up on a neighbour.
//!
//! **Worked out from the two trees, not reported by the edit.** The text is changed by forms, by the
//! graph, by typing, by formatting and by undo, and all that reaches the core is the text. One rule here
//! holds for every way there is, and for the ones to come.
//!
//! In this order, since the first that fits is the most certain:
//!
//! 1. What is the same, in the same chain, around what was added and removed.
//! 2. What has the same name there: an operation whose parameters were changed.
//! 3. What is the same somewhere else: moved to another source, or put into a new one.
//! 4. What is in the same gap, one for one: an operation whose name is being typed.
//!
//! Two neighbours that are alike in everything cannot be told apart afterwards; the first is taken.
//!
//! [Q49]: ../../../../docs/decisions.md

use super::ast::{Node, Pipeline};
use std::collections::BTreeMap;

type Path = Vec<usize>;

/// The new path of every operation of `old` that is still in `new`, by its old path.
#[must_use]
pub fn follow(old: &Pipeline, new: &Pipeline) -> BTreeMap<Path, Path> {
	let mut matching = Matching::default();
	matching.chains((&[], old), (&[], new));
	matching.elsewhere(old, new);
	matching.gaps();
	matching.found
}

/// Something in a pipeline, and where it is.
type Place<'a, T> = (Path, &'a T);

/// What is left between two matched neighbours, before and after.
type Gap<'a> = (Vec<Place<'a, Node>>, Vec<Place<'a, Node>>);

#[derive(Default)]
struct Matching<'a> {
	/// Old path to new.
	found: BTreeMap<Path, Path>,
	gaps: Vec<Gap<'a>>,
}

impl<'a> Matching<'a> {
	/// Two chains that are the same one, before and after.
	fn chains(&mut self, (old_at, old): (&[usize], &'a Pipeline), (new_at, new): (&[usize], &'a Pipeline)) {
		let (old, new) = (places(old_at, &old.nodes), places(new_at, &new.nodes));
		for (old, new) in self.aligned(old, new, same, Self::identical) {
			let rest = self.aligned(old, new, renewed, |matching, old, new| matching.changed(old, new));
			self.gaps.extend(rest);
		}
	}

	/// Pairs what `alike` says goes together without crossing over, and gives back what is left between.
	fn aligned(
		&mut self,
		old: Vec<Place<'a, Node>>,
		new: Vec<Place<'a, Node>>,
		alike: impl Fn(&Node, &Node) -> bool,
		pair: impl Fn(&mut Self, &Place<'a, Node>, &Place<'a, Node>),
	) -> Vec<Gap<'a>> {
		let pairs = longest_common(&old, &new, |(_, a), (_, b)| alike(a, b));
		let (mut gaps, mut from) = (Vec::new(), (0, 0));
		for &(i, j) in pairs.iter().chain([&(old.len(), new.len())]) {
			if from.0 < i && from.1 < j {
				gaps.push((old[from.0..i].to_vec(), new[from.1..j].to_vec()));
			}
			if i < old.len() {
				pair(self, &old[i], &new[j]);
			}
			from = (i + 1, j + 1);
		}
		gaps
	}

	/// The same operation with the same in it, so everything inside is where it was.
	fn identical(&mut self, (old_at, old): &Place<'a, Node>, (new_at, _): &Place<'a, Node>) {
		for (inside, _) in all(old) {
			let at = |path: &Path| path.iter().chain(&inside).copied().collect::<Path>();
			self.found.insert(at(old_at), at(new_at));
		}
	}

	/// The same operation, changed: its sources are looked at in turn.
	fn changed(&mut self, (old_at, old): &Place<'a, Node>, (new_at, new): &Place<'a, Node>) {
		self.found.insert(old_at.clone(), new_at.clone());
		let (mut old, mut new) = (places(old_at, &old.sources), places(new_at, &new.sources));

		// Sources have no order to keep: one that is the same is the same one, wherever it was moved.
		let mut pairs = Vec::new();
		old.retain(|source| {
			let Some(at) = new.iter().position(|(_, other)| same_chain(source.1, other)) else {
				return true;
			};
			pairs.push((source.clone(), new.remove(at)));
			false
		});
		// Then the one that reads the same, and then whichever is left, if it is clear which that is.
		old.retain(|source| {
			let reads = |chain: &Pipeline| chain.nodes.first().cloned();
			let same_read = |other: &Pipeline| match (reads(source.1), reads(other)) {
				(Some(a), Some(b)) => same(&a, &b),
				_ => false,
			};
			let Some(at) = new.iter().position(|(_, other)| same_read(other)) else {
				return true;
			};
			pairs.push((source.clone(), new.remove(at)));
			false
		});
		if old.len() == new.len() {
			pairs.extend(old.into_iter().zip(new));
		}
		for ((old_at, old), (new_at, new)) in pairs {
			self.chains((&old_at, old), (&new_at, new));
		}
	}

	/// What is nowhere in its own chain, and is the same in a place that is new.
	fn elsewhere(&mut self, old: &'a Pipeline, new: &'a Pipeline) {
		let mut free: Vec<_> = all_in(new)
			.into_iter()
			.filter(|(path, _)| !self.found.values().any(|taken| taken == path))
			.collect();
		for place in all_in(old) {
			if self.found.contains_key(&place.0) {
				continue;
			}
			if let Some(at) = free.iter().position(|(_, other)| same(place.1, other)) {
				let there = free[at].clone();
				free.retain(|(path, _)| !path.starts_with(&there.0));
				self.identical(&place, &there);
			}
		}
	}

	/// What is left on both sides of a gap, when it is as many: changed beyond its name.
	fn gaps(&mut self) {
		while let Some((mut old, mut new)) = self.gaps.pop() {
			old.retain(|(path, _)| !self.found.contains_key(path));
			new.retain(|(path, _)| !self.found.values().any(|taken| taken.starts_with(path)));
			if old.len() == new.len() {
				for (old, new) in old.iter().zip(&new) {
					self.changed(old, new);
				}
			}
		}
	}
}

/// An operation with other parameters or sources than it had.
///
/// **Not one that holds the other whole**, which is what combining a `from_stacked` with another source
/// makes: the new one has the name, and the old one is a source of it.
fn renewed(old: &Node, new: &Node) -> bool {
	let holds = |outer: &Node, inner: &Node| all(outer).iter().skip(1).any(|(_, node)| same(node, inner));
	old.name == new.name && !holds(new, old) && !holds(old, new)
}

/// Alike in what they say, however it is laid out.
fn same(a: &Node, b: &Node) -> bool {
	a.name == b.name
		&& a.properties.len() == b.properties.len()
		&& (a.properties.iter().zip(&b.properties)).all(|(a, b)| a.key == b.key && a.value.strings() == b.value.strings())
		&& a.sources.len() == b.sources.len()
		&& a.sources.iter().zip(&b.sources).all(|(a, b)| same_chain(a, b))
}

fn same_chain(a: &Pipeline, b: &Pipeline) -> bool {
	a.nodes.len() == b.nodes.len() && a.nodes.iter().zip(&b.nodes).all(|(a, b)| same(a, b))
}

fn places<'a, T>(at: &[usize], items: &'a [T]) -> Vec<Place<'a, T>> {
	let path = |index| at.iter().copied().chain([index]).collect();
	items
		.iter()
		.enumerate()
		.map(|(index, item)| (path(index), item))
		.collect()
}

/// A node and every node inside it, by their paths below it.
fn all(node: &Node) -> Vec<Place<'_, Node>> {
	let inside = places(&[], &node.sources).into_iter().flat_map(|(source, chain)| {
		all_in(chain)
			.into_iter()
			.map(move |(path, node)| ([source.clone(), path].concat(), node))
	});
	[(Vec::new(), node)].into_iter().chain(inside).collect()
}

/// Every node of a pipeline, an outer one before those inside it.
pub(crate) fn all_in(pipeline: &Pipeline) -> Vec<Place<'_, Node>> {
	places(&[], &pipeline.nodes)
		.into_iter()
		.flat_map(|(at, node)| {
			all(node)
				.into_iter()
				.map(move |(path, node)| ([at.clone(), path].concat(), node))
		})
		.collect()
}

/// The longest run of pairs that go together in the same order on both sides, as indices.
/// Of several as long, the one that takes the earliest.
fn longest_common<T>(a: &[T], b: &[T], alike: impl Fn(&T, &T) -> bool) -> Vec<(usize, usize)> {
	let mut longest = vec![vec![0usize; b.len() + 1]; a.len() + 1];
	for i in (0..a.len()).rev() {
		for j in (0..b.len()).rev() {
			longest[i][j] = if alike(&a[i], &b[j]) {
				longest[i + 1][j + 1] + 1
			} else {
				longest[i + 1][j].max(longest[i][j + 1])
			};
		}
	}
	let (mut i, mut j, mut pairs) = (0, 0, Vec::new());
	while i < a.len() && j < b.len() {
		if alike(&a[i], &b[j]) {
			pairs.push((i, j));
			(i, j) = (i + 1, j + 1);
		} else if longest[i + 1][j] >= longest[i][j + 1] {
			i += 1;
		} else {
			j += 1;
		}
	}
	pairs
}

#[cfg(test)]
mod tests {
	use super::super::Document;
	use super::follow;

	/// Where the operation with `mark` in its text went, as that operation's text in the new pipeline.
	///
	/// Operations are told apart by a parameter `n`, so a test reads as the two pipelines it is about.
	fn went(old: &str, new: &str, mark: &str) -> Option<String> {
		let (old, new) = (Document::parse(old).unwrap(), Document::parse(new).unwrap());
		let (path, _) = old.pipeline().node_at(old.text().find(mark).unwrap()).unwrap();
		let there = follow(old.pipeline(), new.pipeline()).remove(&path)?;
		Some(
			new.slice(new.pipeline().at_path(&there).unwrap().span)
				.unwrap()
				.to_string(),
		)
	}

	#[test]
	fn an_operation_is_followed_past_what_is_added_and_removed() {
		let old = "from_debug | filter n=1 | filter n=2 | raster_flatten";
		for new in [
			"from_debug | raster_levels | filter n=1 | filter n=2 | raster_flatten",
			"from_debug | filter n=1 | raster_levels | filter n=2 | raster_flatten",
			"from_debug | filter n=2 | raster_flatten",
			"from_debug | filter n=1 | filter n=2",
			"from_debug\n# a comment\n| filter  n = 1\n| filter n=2\n| raster_flatten",
		] {
			let there = went(old, new, "filter n=2").unwrap();
			assert!(there.ends_with('2'), "{new}: {there}");
		}
		assert_eq!(
			went(old, "from_debug | filter n=1 | raster_flatten", "filter n=2"),
			None
		);
	}

	#[test]
	fn an_operation_is_followed_through_a_change_of_its_parameters_and_its_name() {
		let old = "from_debug | filter n=1 | filter n=2";
		assert_eq!(
			went(old, "from_debug | filter n=1 | filter n=3 x=1", "filter n=2").unwrap(),
			"filter n=3 x=1"
		);
		assert_eq!(
			went(old, "from_debug | filter n=1 | filte n=2", "filter n=2").unwrap(),
			"filte n=2"
		);
		assert_eq!(
			went(old, "from_color | filter n=1 | filter n=2", "filter n=2").unwrap(),
			"filter n=2"
		);
	}

	/// The same operation in two sources, which is how it is written to treat them alike.
	#[test]
	fn an_operation_stays_in_its_source() {
		let old = "from_stacked [ from_debug n=1, from_debug n=2 | raster_flatten ]";
		let new = "from_stacked [ from_debug n=1 | raster_flatten, from_debug n=2 | raster_flatten ]";
		let (old, new) = (Document::parse(old).unwrap(), Document::parse(new).unwrap());
		let found = follow(old.pipeline(), new.pipeline());
		assert_eq!(found[&vec![0, 1, 1]], [0, 1, 1]);
	}

	#[test]
	fn a_source_is_followed_when_the_sources_change_places() {
		let old =
			"from_stacked [ from_debug n=1 | filter n=1, from_debug n=2 | filter n=2, from_color ] | raster_flatten";
		for new in [
			"from_stacked [ from_debug n=2 | filter n=2, from_debug n=1 | filter n=1, from_color ] | raster_flatten",
			"from_stacked [ from_debug n=2 | filter n=2, from_color ] | raster_flatten",
			"from_stacked [ from_color, from_debug n=1 | filter n=1, from_debug n=2 | filter n=2 ] | raster_flatten",
			"from_stacked [ from_color, from_debug n=2 | filter n=2 x=1 ] | raster_flatten",
		] {
			let there = went(old, new, "filter n=2").unwrap();
			assert!(there.starts_with("filter n=2"), "{new}: {there}");
		}
	}

	/// What combining a pipeline with another one will do, and taking it apart again.
	#[test]
	fn a_chain_is_followed_into_a_source_and_out_again() {
		let alone = "from_debug | filter n=1 | filter n=2 | raster_flatten";
		let inside = "from_stacked [ from_debug | filter n=1 | filter n=2, from_color ] | raster_flatten";
		for mark in ["filter n=1", "filter n=2", "raster_flatten"] {
			assert_eq!(went(alone, inside, mark).unwrap(), mark);
			assert_eq!(went(inside, alone, mark).unwrap(), mark);
		}
	}

	#[test]
	fn a_composite_put_into_another_of_its_name_is_the_inner_one() {
		let one = "from_stacked [ from_debug n=1, from_debug n=2 | filter n=2 ]";
		let two = format!("from_stacked [ {one}, from_color ]");
		assert_eq!(went(one, &two, "from_stacked").unwrap(), one);
		assert_eq!(went(one, &two, "filter n=2").unwrap(), "filter n=2");
		assert_eq!(went(&two, one, "filter n=2").unwrap(), "filter n=2");
	}

	/// Nothing is left out and nothing taken twice when nothing changed at all.
	#[test]
	fn a_pipeline_is_where_it_was() {
		let text = "from_stacked [ from_debug | filter | filter, from_debug | filter | filter ] | filter | filter";
		let document = Document::parse(text).unwrap();
		let found = follow(document.pipeline(), document.pipeline());
		assert_eq!(found.len(), document.pipeline().count());
		assert!(found.iter().all(|(old, new)| old == new), "{found:?}");
	}
}
