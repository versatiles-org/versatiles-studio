//! The sources of an operation: making a chain into one, putting them in order, and taking one out.
//!
//! **Textual, like the other structural edits** (see [`Document::insert_after`]): the block is written
//! again from the pieces the author wrote, so a list laid out over lines stays laid out that way. What is
//! moved is a source with its comments; the commas and the line breaks are the places', and stay.
//!
//! A comment above a source describes it, as one above an operation does. So does one behind it on the
//! same line, whichever side of the comma it is on - and that one is *after* the comma in the text, so a
//! plain exchange of what is between the commas would hand it to the next source.

use super::{Document, ParseError, Span, sources_are_branches};

/// A source in the text, and the place it is in.
struct Source {
	/// The comments above it, and the source.
	body: String,
	/// The comment behind it on its last line, `#` included.
	note: Option<String>,
	/// From the end of this place to the next source's `body`: comma, line break, indent - or, for the last,
	/// whatever is before the `]`.
	after: String,
}

impl Document {
	/// Makes the chain up to and including the node whose name occupies `span` the first source of a new
	/// `operation`. What comes after the node comes after the operation.
	///
	/// The second source is added next ([`add_source`](Self::add_source)); until then the one there is runs
	/// alone, so nothing about the tiles has changed yet (see `to_pipeline_without`).
	///
	/// Refused in a branch, which does not read and so is nothing a source could be.
	pub fn combine(&mut self, span: Span, operation: &str) -> Result<(), ParseError> {
		let missing = || ParseError::at("no operation at that position".to_string(), span);
		let pipeline = self.pipeline();
		let (path, node) = pipeline.node_at(span.start).ok_or_else(missing)?;
		if let [above @ .., _, _] = path.as_slice()
			&& let Some(holder) = pipeline.at_path(above)
			&& sources_are_branches(&holder.name)
		{
			return Err(ParseError::at(
				format!("a branch of '{}' does not read tiles of its own", holder.name),
				span,
			));
		}
		let (chain, _) = pipeline.parent_of(&path).ok_or_else(missing)?;
		let all = Span {
			start: chain.nodes[0].span.start,
			end: node.span.end,
		};
		let source = self.text()[all.start..all.end].to_string();
		self.replace(all, &format!("{operation} [ {source} ]"))
	}

	/// Gives the node whose name occupies `span` another source that says what `pipeline` says, comments
	/// and all. A copy: nothing connects the two afterwards.
	pub fn insert_pipeline(&mut self, span: Span, pipeline: &Document) -> Result<(), ParseError> {
		let (_, node) = (self.pipeline().node_at(span.start))
			.ok_or_else(|| ParseError::at("no operation at that position".to_string(), span))?;
		if sources_are_branches(&node.name) {
			return Err(ParseError::at(
				format!("a branch of '{}' does not read tiles of its own", node.name),
				span,
			));
		}
		let text = pipeline.text().trim();
		// A comment it begins with would read as the one behind the source before, on that one's line; one it
		// ends with would take the bracket along.
		let before = if text.starts_with('#') { "\n" } else { "" };
		let commented = (pipeline.comments().iter()).any(|comment| pipeline.text()[comment.span.end..].trim().is_empty());
		let after = if commented { "\n" } else { "" };
		self.add_source(span, &format!("{before}{text}{after}"))
	}

	/// Puts the only source of the node whose name occupies `span` in the place of the node: the way back
	/// from [`combine`](Self::combine). What the operation was told about its sources goes with it.
	pub fn keep_source(&mut self, span: Span) -> Result<(), ParseError> {
		let (name, count, block) = self.sources_of(span)?;
		if sources_are_branches(&name) {
			return Err(ParseError::at(
				format!("a branch of '{name}' does not read tiles of its own"),
				span,
			));
		}
		if count != 1 {
			return Err(ParseError::at(format!("'{name}' does not have just one source"), span));
		}
		let whole = self.pipeline().node_at(span.start).map_or(span, |(_, node)| node.span);
		let inside = self.text()[block.start + 1..block.end - 1].trim();
		let end = self.text()[..block.end - 1].trim_end().len();
		let commented = (self.comments().iter()).any(|comment| comment.span.start < end && comment.span.end >= end);
		// A comment at the end would take what follows the operation along.
		let source = format!("{inside}{}", if commented { "\n" } else { "" });
		self.replace(whole, &source)
	}

	/// Moves the source at `from` of the node whose name occupies `span` to `to`, and the ones between
	/// them up or down by one.
	///
	/// **Not a branch's** ([`sources_are_branches`]): `[ then, else ]` is told apart by position, so moving
	/// one is turning the condition round, not putting things in order.
	pub fn move_source(&mut self, span: Span, from: usize, to: usize) -> Result<(), ParseError> {
		let (name, count, _) = self.sources_of(span)?;
		if sources_are_branches(&name) {
			return Err(ParseError::at(
				format!("the branches of '{name}' have a fixed order"),
				span,
			));
		}
		if from >= count || to >= count {
			return Err(ParseError::at("no source at that position".to_string(), span));
		}
		let mut order: Vec<usize> = (0..count).collect();
		let moved = order.remove(from);
		order.insert(to, moved);
		self.arrange(span, &order)
	}

	/// Takes the source at `index` out of the node whose name occupies `span`, whatever is in it. The last
	/// one takes the `[ … ]` with it.
	///
	/// Fewer than the operation needs is `validate`'s to mark, as everywhere: on the way to another source
	/// there is one too few. A branch with another after it is refused, since that one would slide into
	/// its place and be applied to the features this one was for.
	pub fn remove_source(&mut self, span: Span, index: usize) -> Result<(), ParseError> {
		let (name, count, block) = self.sources_of(span)?;
		if index >= count {
			return Err(ParseError::at("no source at that position".to_string(), span));
		}
		if sources_are_branches(&name) && index + 1 < count {
			return Err(ParseError::at(
				"this branch cannot be empty while there is another after it".to_string(),
				span,
			));
		}
		if count == 1 {
			let before = self.text()[..block.start].trim_end_matches([' ', '\t']).len();
			return self.replace(
				Span {
					start: before,
					end: block.end,
				},
				"",
			);
		}
		let order: Vec<usize> = (0..count).filter(|other| *other != index).collect();
		self.arrange(span, &order)
	}

	/// The name of the node at `span`, how many sources it has, and its `[ … ]`.
	fn sources_of(&self, span: Span) -> Result<(String, usize, Span), ParseError> {
		let (_, node) = self
			.pipeline()
			.node_at(span.start)
			.ok_or_else(|| ParseError::at("no operation at that position".to_string(), span))?;
		let block = node
			.sources_span
			.ok_or_else(|| ParseError::at(format!("'{}' has no sources", node.name), span))?;
		Ok((node.name.clone(), node.sources.len(), block))
	}

	/// Writes the block again with the sources `order` names, in that order.
	fn arrange(&mut self, span: Span, order: &[usize]) -> Result<(), ParseError> {
		let (_, _, block) = self.sources_of(span)?;
		let (opening, sources) = self.pieces(span, block);
		let mut text = opening;
		for (place, &index) in order.iter().enumerate() {
			let last = place + 1 == order.len();
			// The place after the last one is gone when a source is, so what closes the list is always what
			// closed it before.
			let after = &sources[if last { sources.len() - 1 } else { place }].after;
			let (comma, rest) = if last {
				("", after.as_str())
			} else {
				after.split_at(after.find(',').map_or(0, |at| at + 1))
			};
			text.push_str(&sources[index].body);
			text.push_str(comma);
			if let Some(note) = &sources[index].note {
				text.push(' ');
				text.push_str(note);
				// A comment runs to the end of its line, and would take the next source or the bracket along.
				if !rest.trim_start_matches([' ', '\t', '\r']).starts_with('\n') {
					text.push('\n');
				}
			}
			text.push_str(rest);
		}
		self.replace(block, &text)
	}

	/// The block taken apart: what is before the first source, and the sources.
	fn pieces(&self, span: Span, block: Span) -> (String, Vec<Source>) {
		let text = self.text();
		let spans: Vec<Span> = self
			.pipeline()
			.node_at(span.start)
			.map(|(_, node)| node.sources.iter().map(|source| source.span).collect())
			.unwrap_or_default();
		let comments = |from: usize, to: usize| {
			let inside = move |span: &Span| span.start >= from && span.end <= to;
			self.comments().iter().map(|comment| comment.span).filter(inside)
		};
		let same_line = |from: usize, to: usize| !text[from..to].contains('\n');

		// Where each source begins with its comments, and the note behind the one before it.
		let mut starts = Vec::new();
		let mut notes = Vec::new();
		for (index, source) in spans.iter().enumerate() {
			let from = if index == 0 {
				block.start + 1
			} else {
				spans[index - 1].end
			};
			let note = comments(from, source.start).find(|note| index > 0 && same_line(from, note.start));
			let comma = if index == 0 {
				from
			} else {
				self.comma(from, source.start)
			};
			let above = comments(comma, source.start).find(|comment| Some(*comment) != note);
			starts.push(above.map_or(source.start, |comment| comment.start));
			if index > 0 {
				notes.push(note);
			}
		}
		if let Some(last) = spans.last() {
			notes.push(comments(last.end, block.end).find(|note| same_line(last.end, note.start)));
		}

		let sources = spans.iter().enumerate().map(|(index, source)| {
			let end = starts.get(index + 1).copied().unwrap_or(block.end);
			let note = notes[index];
			let after = match note {
				Some(note) => format!(
					"{}{}",
					text[source.end..note.start].trim_end_matches([' ', '\t']),
					&text[note.end..end]
				),
				None => text[source.end..end].to_string(),
			};
			Source {
				body: text[starts[index]..source.end].to_string(),
				note: note.map(|note| text[note.start..note.end].trim_end().to_string()),
				after,
			}
		});
		(
			text[block.start..starts.first().copied().unwrap_or(block.end)].to_string(),
			sources.collect(),
		)
	}

	/// Just behind the comma between two sources: the one that is not in a comment.
	fn comma(&self, from: usize, to: usize) -> usize {
		let commented = |at: usize| (self.comments().iter()).any(|comment| comment.span.contains(at));
		self.text()[from..to]
			.match_indices(',')
			.map(|(at, _)| from + at)
			.find(|at| !commented(*at))
			.map_or(from, |at| at + 1)
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	/// The text after `edit` on the first node that has sources.
	fn after(text: &str, edit: impl Fn(&mut Document, Span) -> Result<(), ParseError>) -> String {
		let mut document = Document::parse(text).unwrap();
		let span = (document.pipeline().nodes.iter())
			.find(|node| !node.sources.is_empty())
			.unwrap()
			.name_span;
		edit(&mut document, span).unwrap();
		document.text().to_string()
	}
	fn moved(text: &str, from: usize, to: usize) -> String {
		after(text, |document, span| document.move_source(span, from, to))
	}
	fn without(text: &str, index: usize) -> String {
		after(text, |document, span| document.remove_source(span, index))
	}

	#[test]
	fn a_source_moves_with_all_that_is_in_it() {
		let text =
			"from_stacked auto=true [ from_debug | filter x=',', from_color,from_stacked [ a, b ] ] | raster_flatten";
		assert_eq!(
			moved(text, 0, 1),
			"from_stacked auto=true [ from_color, from_debug | filter x=',',from_stacked [ a, b ] ] | raster_flatten"
		);
		assert_eq!(
			moved(text, 2, 0),
			"from_stacked auto=true [ from_stacked [ a, b ], from_debug | filter x=',',from_color ] | raster_flatten"
		);
		assert_eq!(moved(text, 1, 1), text);
	}

	#[test]
	fn a_source_in_a_source_moves_among_its_own() {
		let mut document = Document::parse("from_stacked [ from_stacked [ a, b ], c ]").unwrap();
		let inner = document.pipeline().nodes[0].sources[0].nodes[0].name_span;
		document.move_source(inner, 0, 1).unwrap();
		assert_eq!(document.text(), "from_stacked [ from_stacked [ b, a ], c ]");
	}

	#[test]
	fn the_layout_stays_and_the_comments_go_along() {
		let text = "from_stacked [\n\t# sharp, but small\n\taerial, # 2024\n\t# everywhere\n\tsatellite\n]";
		assert_eq!(
			moved(text, 0, 1),
			"from_stacked [\n\t# everywhere\n\tsatellite,\n\t# sharp, but small\n\taerial # 2024\n]"
		);
		assert_eq!(moved(&moved(text, 0, 1), 0, 1), text, "and back");
		assert_eq!(without(text, 0), "from_stacked [\n\t# everywhere\n\tsatellite\n]");
		assert_eq!(
			without(text, 1),
			"from_stacked [\n\t# sharp, but small\n\taerial # 2024\n]"
		);
	}

	/// A comment before the comma, and one that has to end before a bracket on its line.
	#[test]
	fn a_comment_never_swallows_what_follows() {
		for text in [
			"x [ a # one\n, b ]",
			"x [ a, # one\n b ]",
			"x [ a, b # two\n]",
			"x [ # one\n a, b ]",
		] {
			for (from, to) in [(0, 1), (1, 0)] {
				let document = Document::parse(moved(text, from, to)).unwrap();
				let names: Vec<_> = (document.pipeline().nodes[0].sources.iter())
					.map(|source| source.nodes[0].name.as_str())
					.collect();
				assert_eq!(names, ["b", "a"], "{text}");
				assert_eq!(document.comments().len(), 1, "{text}");
			}
		}
	}

	#[test]
	fn a_source_is_taken_out_whole() {
		let text = "from_stacked [ from_debug | raster_flatten, b, c ] | raster_levels";
		assert_eq!(without(text, 0), "from_stacked [ b, c ] | raster_levels");
		assert_eq!(
			without(text, 1),
			"from_stacked [ from_debug | raster_flatten, c ] | raster_levels"
		);
		assert_eq!(
			without(text, 2),
			"from_stacked [ from_debug | raster_flatten, b ] | raster_levels"
		);
		assert_eq!(
			without("from_stacked auto=true [ b ] | raster_levels", 0),
			"from_stacked auto=true | raster_levels"
		);
	}

	/// A chain becomes a source, gets company, loses it again, and is what it was.
	#[test]
	fn a_chain_is_combined_and_kept_alone_again() {
		let text = "# the base\nfrom_debug # plain\n| raster_flatten | raster_levels";
		let mut document = Document::parse(text).unwrap();
		let name = |document: &Document, index: usize| document.pipeline().nodes[index].name_span;

		document.combine(name(&document, 1), "from_stacked").unwrap();
		let combined = "# the base\nfrom_stacked [ from_debug # plain\n| raster_flatten ] | raster_levels";
		assert_eq!(document.text(), combined);

		document.add_source(name(&document, 0), "from_color").unwrap();
		assert!(document.keep_source(name(&document, 0)).is_err(), "which of the two");
		document.remove_source(name(&document, 0), 1).unwrap();
		assert_eq!(document.text(), combined);
		document.keep_source(name(&document, 0)).unwrap();
		assert_eq!(document.text(), text);
	}

	#[test]
	fn a_pipeline_is_inserted_with_its_comments() {
		let inserted = |text: &str, pipeline: &str| {
			let pipeline = Document::parse(pipeline).unwrap();
			after(text, |document, span| document.insert_pipeline(span, &pipeline))
		};
		assert_eq!(
			inserted("from_stacked [ a ] | x", "b n=1 | c\n"),
			"from_stacked [ a, b n=1 | c ] | x"
		);
		let noted = inserted("from_stacked [ a ] | x", "# what it is\nb\n# and then\n| c # done\n");
		assert_eq!(
			noted,
			"from_stacked [ a, \n# what it is\nb\n# and then\n| c # done\n ] | x"
		);
		// Moved, it takes them along, and the other one is not given any.
		let up = Document::parse(moved(&noted, 1, 0)).unwrap();
		assert_eq!(up.comments().len(), 3);
		assert!(up.text().trim_end_matches(" ] | x").trim_end().ends_with('a'), "{up}");

		let mut branch = Document::parse("from_debug | vector_branch expr='$zoom > 3'").unwrap();
		let span = branch.pipeline().nodes[1].name_span;
		assert!(branch.insert_pipeline(span, &Document::parse("b").unwrap()).is_err());
	}

	#[test]
	fn a_chain_in_a_source_is_combined_where_it_is() {
		let mut document = Document::parse("from_stacked [ a | x, b | y ]").unwrap();
		let b = document.pipeline().nodes[0].sources[1].nodes[0].name_span;
		document.combine(b, "from_stacked_raster").unwrap();
		assert_eq!(document.text(), "from_stacked [ a | x, from_stacked_raster [ b ] | y ]");
	}

	#[test]
	fn keeping_a_source_never_hides_what_follows_in_its_comment() {
		let mut document = Document::parse("from_stacked auto=1 [ # one\n a # two\n] | raster_flatten").unwrap();
		let span = document.pipeline().nodes[0].name_span;
		document.keep_source(span).unwrap();
		assert_eq!(document.text(), "# one\n a # two\n | raster_flatten");
		assert_eq!(document.pipeline().nodes.len(), 2);
	}

	#[test]
	fn a_branch_is_not_a_source() {
		let text = "from_debug | vector_branch expr='$zoom > 3' [ vector_repair ]";
		let mut document = Document::parse(text).unwrap();
		let branch = document.pipeline().nodes[1].name_span;
		let inside = document.pipeline().nodes[1].sources[0].nodes[0].name_span;
		assert!(document.combine(inside, "from_stacked").is_err());
		assert!(document.keep_source(branch).is_err());
		document.combine(branch, "from_stacked").unwrap();
		assert_eq!(document.text(), format!("from_stacked [ {text} ]"));
	}

	#[test]
	fn a_branch_keeps_its_place() {
		let text = "from_debug | vector_branch expr='$zoom > 3' [ vector_repair, vector_overzoom ]";
		let mut document = Document::parse(text).unwrap();
		let span = document.pipeline().nodes[1].name_span;
		assert!(document.move_source(span, 0, 1).is_err());
		assert!(document.remove_source(span, 0).is_err(), "else would become then");
		assert_eq!(document.text(), text);

		// By the operation too, which is how a branch is emptied in the graph.
		let then = document.pipeline().nodes[1].sources[0].nodes[0].name_span;
		assert!(document.remove_node(then).is_err());
		let otherwise = document.pipeline().nodes[1].sources[1].nodes[0].name_span;
		document.remove_node(otherwise).unwrap();
		assert_eq!(
			document.text(),
			"from_debug | vector_branch expr='$zoom > 3' [ vector_repair ]"
		);
		document.remove_node(then).unwrap();
		assert_eq!(document.text(), "from_debug | vector_branch expr='$zoom > 3'");
	}

	#[test]
	fn what_is_not_there_is_refused() {
		let mut document = Document::parse("from_stacked [ a, b ] | raster_flatten").unwrap();
		let (stacked, flatten) = (
			document.pipeline().nodes[0].name_span,
			document.pipeline().nodes[1].name_span,
		);
		assert!(document.move_source(stacked, 0, 2).is_err());
		assert!(document.remove_source(stacked, 2).is_err());
		assert!(document.remove_source(flatten, 0).is_err());
		assert!(document.move_source(Span { start: 999, end: 1000 }, 0, 1).is_err());
	}
}
