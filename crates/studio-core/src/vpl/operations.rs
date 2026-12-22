//! What the operations are, in a shape a form can be built from (S2.6, C2).
//!
//! Upstream describes each parameter with a `rust_type` string - `Option<u8>`, `Option<[f64;4]>`,
//! `Vec<String>` - which is exactly right for a code generator and no use to a webview. Reading it
//! is a mapping decision, so it happens once here rather than in TypeScript: the browser receives a
//! control to render and never sees a Rust type.
//!
//! Everything else comes straight from the metadata, including each field's documentation, so a new
//! operation upstream appears in Studio's forms with no work here at all - which is the point of
//! generating them ([architecture](../../../docs/architecture.md)).

use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;
use versatiles_pipeline::vpl::VPLFieldMeta;
use versatiles_pipeline::{OperationMeta, all_operation_metadata, named_ramps, named_slope_ramps};

/// Operations by name, built once. `all_operation_metadata()` walks every factory on each call.
pub fn registry() -> &'static HashMap<String, OperationMeta> {
	static OPERATIONS: OnceLock<HashMap<String, OperationMeta>> = OnceLock::new();
	OPERATIONS.get_or_init(|| {
		all_operation_metadata()
			.into_iter()
			.map(|meta| (meta.tag_name.clone(), meta))
			.collect()
	})
}

/// How many sources an operation needs - `from_stacked` and `from_merged_vector` two, since
/// versatiles-rs 5.4 says so - or 1 for an operation this build does not know.
#[must_use]
pub fn min_sources(name: &str) -> usize {
	registry()
		.get(name)
		.and_then(|meta| meta.fields.iter().find(|field| field.is_sources))
		.map_or(1, |field| field.min_sources.max(1))
}

/// How many sources an operation takes at most - two for `vector_branch`, `then` and `else` - or
/// `None` when upstream sets no limit, or does not know the operation.
#[must_use]
pub fn max_sources(name: &str) -> Option<usize> {
	registry()
		.get(name)
		.and_then(|meta| meta.fields.iter().find(|field| field.is_sources))
		.and_then(|field| field.max_sources)
}

/// Whether an operation's sources are branches rather than chains that read (versatiles-rs 5.10).
///
/// `vector_branch [ then, else ]` is the one that has them: each source begins with a transform and
/// runs on the tiles arriving at the operation, so its first node is not a head the way
/// `from_stacked`'s are, and the position of a source is what it means. `false` for an operation
/// this build does not know.
#[must_use]
pub fn sources_are_branches(name: &str) -> bool {
	registry()
		.get(name)
		.and_then(|meta| meta.fields.iter().find(|field| field.is_sources))
		.is_some_and(|field| field.sources_are_branches)
}

/// The control a parameter should be edited with.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub enum Control {
	Text,
	/// Exactly one character.
	///
	/// `SeparatorChar` and `CsvDelimiter` refuse a second one where the value is decoded rather than
	/// when the file is read ([vt#257]), so a box that takes a word offers something the operation
	/// will reject. Studio called these fields `Char` in a table of its own since before upstream had
	/// a type for them; 4.11 is where the type caught up, the control became worth drawing, and the
	/// table stopped being needed ([vt#260]).
	///
	/// [vt#257]: https://github.com/versatiles-org/versatiles-rs/issues/257
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	Char,
	/// A file this machine has: edited as text, and with a file picker beside it.
	///
	/// **Decided by type, which it was not always.** Every one of these used to be `String`
	/// upstream - VPL stores a path as text and so does everything downstream of it - so Studio
	/// picked them out by parameter *name*, the one control it decided that way. [vt#260] gave them
	/// types (`FilePath`, `FileLocation`, `ContainerLocation`, and the two that refuse a wrong extension
	/// outright, `GeoDataLocation` and `TileFileLocation`), and the name list went with the guess.
	///
	/// Which files the picker offers is [`FieldInfo::accepts`], stated per argument rather than
	/// inferred from the node.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	Path,
	/// Bounds come from the type where it has them, and from the integer width otherwise.
	///
	/// **Exclusive ends are real, not a rounding of inclusive ones.** `raster_levels.contrast` and
	/// `gamma` are "above `0`" - zero itself is refused - and until [vt#260] nothing could say so:
	/// Studio's table dropped them rather than approximate, and upstream had no way to state them.
	/// `Bounds` carries the flags now, so a form can too.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	#[serde(rename_all = "camelCase")]
	Number {
		integer: bool,
		#[cfg_attr(feature = "bindings", specta(type = Option<specta_typescript::Number>))]
		min: Option<f64>,
		#[cfg_attr(feature = "bindings", specta(type = Option<specta_typescript::Number>))]
		max: Option<f64>,
		/// `min` is the first value *not* accepted.
		min_exclusive: bool,
		/// `max` is the first value *not* accepted.
		max_exclusive: bool,
		/// How far one press of an arrow key moves the value, or `None` for the browser's own, which
		/// is 1. Upstream's, from versatiles-rs 5.10, and set only where the useful range is small:
		/// `dem_hillshade.exaggeration` lives in `0..=1`, where a step of 1 goes from one end to the
		/// other.
		#[cfg_attr(feature = "bindings", specta(type = Option<specta_typescript::Number>))]
		step: Option<f64>,
	},
	Boolean,
	/// A value that changes with zoom: breakpoints, each holding until the next one.
	///
	/// **A curve, not a number, and it was offered as a line of text.** `raster_format`'s `quality`
	/// is written `80,70,14:50` and means "80 at zoom 0, 70 from zoom 1, 50 from zoom 14" - three
	/// rules in one string, none of them visible. A bare number is *positional*: the comma advances
	/// an invisible counter, so `80,70` is not two qualities but a step, and every entry fills
	/// forward to zoom 31. A box that accepts that is a box that only somebody who has read the
	/// parser can use.
	///
	/// The bounds travel with the control for the same reason [`Control::Number`]'s do: the form
	/// should refuse what the operation refuses, in the field rather than three steps later.
	///
	/// Since versatiles-rs 5.19 not only a quality: `dem_hillshade`'s `exaggeration` is a fraction, and
	/// `raster_mask`'s `buffer` a distance with no bounds that may be negative.
	#[serde(rename_all = "camelCase")]
	Steps {
		/// Whether a step's value is a whole number.
		integer: bool,
		/// The lowest a step's value may be, if there is one.
		min: Option<f64>,
		max: Option<f64>,
		/// How far one press of the spinner goes, as in [`Control::Number`].
		step: Option<f64>,
		/// The deepest zoom a breakpoint may name.
		#[cfg_attr(feature = "bindings", specta(type = u32))]
		max_zoom: u8,
	},
	/// Colours by elevation or by slope: `dem_colorize`'s `0:00a000,1000:c8b464`, any number of stops.
	///
	/// Text with a helper beside it, the shape [`Control::Steps`] has and for the same reason. The
	/// bounds that control carries have no counterpart: any finite number is a stop, and the only
	/// rule, that they ascend, is one the helper keeps by sorting.
	///
	/// **The names come from upstream** ([`named_ramps`], [`named_slope_ramps`]), with the stops each
	/// stands for, so the names the helper offers and the names `ramp=` parses cannot differ. Studio
	/// used to keep a copy of the one name 5.6 had, and a name added there was one the helper could
	/// not offer.
	Ramp {
		presets: Vec<NamedRamp>,
		quantity: RampQuantity,
	},
	/// The heights `dem_contour` draws lines at, by zoom level: `9:500/1000,12:100/500`.
	///
	/// Text with a helper beside it, as [`Control::Steps`] is, and not that control: an entry holds one
	/// distance or several, and below the first one there is nothing.
	#[serde(rename_all = "camelCase")]
	Intervals {
		/// The deepest zoom an entry may name.
		#[cfg_attr(feature = "bindings", specta(type = u32))]
		max_zoom: u8,
	},
	/// An enum, with every accepted spelling.
	Choice {
		options: Vec<String>,
	},
	/// `Vec<String>` - a list of values, written as a VPL array.
	List,
	/// A feature expression: `vector_branch`'s and `vector_filter_features`'s `expr`.
	///
	/// Text with a helper beside it, like [`Control::Ramp`]: the expression is what the VPL holds and
	/// what `check` reports on, and the helper is where it is written with the names it can use in
	/// front of you. `names` are the `$` names an expression reads besides a feature's properties;
	/// `operators` are the operators, functions and macros it can use on them.
	Expression {
		names: Vec<ExpressionName>,
		operators: Vec<ExpressionOperator>,
	},
	/// A fixed-size numeric array: a bbox is four, a colour or a centre three.
	Numbers {
		#[cfg_attr(feature = "bindings", specta(type = u32))]
		count: usize,
	},
	/// A colour, in whichever way the operation spells one.
	///
	/// **Two spellings, one control.** `from_color` takes `RRGGBB` or `RRGGBBAA` as a string, with no
	/// leading `#`; `raster_flatten` takes `[r, g, b]`. Both are a colour to the person picking one,
	/// and a swatch is the only control that says so - a hex field is a thing to get wrong, and three
	/// numbers do not look like a colour at all.
	Color {
		/// Written as hex digits rather than as three numbers. Alpha survives a pick either way: a
		/// native colour input has none, so an `AA` already there is kept.
		hex: bool,
	},
	/// `[west, south, east, north]` in WGS84 degrees - a rectangle the map can draw and a drag can
	/// fill in.
	///
	/// Four numbers by shape, like a colour is three, and a form that only knew the shape offered
	/// the same bare row of numbers for both. The map already draws rectangles - it is how a crop is
	/// set - so the one field where that machinery is the obvious answer had no way to reach it.
	Bbox,
}

/// A name an expression reads besides a feature's own properties, and what it holds.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct ExpressionName {
	/// As written, `$` included.
	pub name: String,
	pub doc: String,
}

/// An operator, function or macro an expression can use: upstream's `expression_operators()`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct ExpressionOperator {
	/// As inserted, without its operands: `>=`, `size`, `startsWith`. The conditional is `? :`.
	pub written: String,
	pub kind: ExpressionOperatorKind,
	/// What it does, in one sentence.
	pub doc: String,
	/// An expression using it that holds, such as `size('abc') == 3`.
	pub example: String,
}

/// Where an operator's operands go, which is what the helper needs to write one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub enum ExpressionOperatorKind {
	/// Between two values: `a == b`.
	Comparison,
	/// `a && b`, `!a`, `c ? a : b`.
	Logic,
	/// Between two values: `a + b`.
	Arithmetic,
	/// Arguments in brackets: `size(x)`.
	Function,
	/// Called on a value: `x.startsWith('a')`.
	Method,
	/// Called on a list, `list.all(x, x > 0)`, or testing a field, `has(m.f)`.
	Macro,
}

impl From<versatiles_pipeline::ExpressionOperatorKind> for ExpressionOperatorKind {
	/// **Matched, not passed through as a string**, so a kind upstream adds is a build error here
	/// rather than a chip the helper does not know how to write.
	fn from(kind: versatiles_pipeline::ExpressionOperatorKind) -> Self {
		use versatiles_pipeline::ExpressionOperatorKind as Upstream;
		match kind {
			Upstream::Comparison => Self::Comparison,
			Upstream::Logic => Self::Logic,
			Upstream::Arithmetic => Self::Arithmetic,
			Upstream::Function => Self::Function,
			Upstream::Method => Self::Method,
			Upstream::Macro => Self::Macro,
		}
	}
}

/// What the stops of a [`Control::Ramp`] measure, which decides how the helper labels them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub enum RampQuantity {
	/// Metres: upstream's `ColorRamp`.
	Elevation,
	/// Upstream's `SlopeRamp`. Written-out stops are in what the node's own `unit` says, `degree` or
	/// `percent`. A name's stops are in degrees whatever it says (#36).
	Slope,
}

/// A ramp upstream knows by name, and the stops it stands for - what `ramp=default` means.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct NamedRamp {
	pub name: String,
	/// As `ramp=` writes them: `elevation:colour` or `slope:colour`, comma-separated, ascending.
	pub stops: String,
}

/// The ramp control for `quantity`, offering the names upstream has for it.
fn ramp(names: &[(&str, &str)], quantity: RampQuantity) -> Control {
	Control::Ramp {
		presets: names
			.iter()
			.map(|(name, stops)| NamedRamp {
				name: (*name).to_string(),
				stops: (*stops).to_string(),
			})
			.collect(),
		quantity,
	}
}

/// What a field's type is once `Option<…>` is off it, which is what every rule below reads.
fn inner_type(rust_type: &str) -> &str {
	rust_type
		.strip_prefix("Option<")
		.and_then(|rest| rest.strip_suffix('>'))
		.unwrap_or(rust_type)
}

/// Reads a field's metadata into the control that fits it.
///
/// **Almost entirely upstream's answer now.** Every rule here reads something `VPLFieldMeta` states -
/// the type, the variants, the bounds - rather than a table of Studio's own. That table used to hold
/// 67 entries recovering meaning the metadata could not carry; [vt#260] moved the lot upstream, and
/// this is what is left of reading it.
///
/// Unknown types still fall back to text rather than failing. A parameter upstream adds in a shape we
/// do not recognise should still be editable, as the string VPL stores anyway -
/// `only_a_string_falls_back_to_text` is what stops that fallback going quiet.
///
/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
fn control_for(field: &VPLFieldMeta) -> Control {
	if !field.enum_variants.is_empty() {
		return Control::Choice {
			options: field.enum_variants.iter().map(|v| (*v).to_string()).collect(),
		};
	}

	let inner = inner_type(&field.rust_type);

	if inner == "bool" {
		return Control::Boolean;
	}
	if inner == "Vec<String>" {
		return Control::List;
	}

	// **The types upstream named.** Each of these was once inferred here from a shape, a field name or
	// a doc phrase; every one of those guesses is now a type that says it outright ([vt#257], #260).
	match inner {
		"GeoBBox" => return Control::Bbox,
		"HexColor" => return Control::Color { hex: true },
		"CelExpression" => {
			return Control::Expression {
				// Upstream's list (vt#326), read from the table its parser reads, so a name offered
				// here is a name that compiles.
				names: versatiles_pipeline::expression_names()
					.iter()
					.map(|(name, doc)| ExpressionName {
						name: (*name).to_string(),
						doc: (*doc).to_string(),
					})
					.collect(),
				// Upstream's too (vt#334), each with an example a test there evaluates, so an
				// operator offered here is one this build of the language has.
				operators: versatiles_pipeline::expression_operators()
					.iter()
					.map(|operator| ExpressionOperator {
						written: operator.written.to_string(),
						kind: operator.kind.into(),
						doc: operator.doc.to_string(),
						example: operator.example.to_string(),
					})
					.collect(),
			};
		}
		"SeparatorChar" | "CsvDelimiter" => return Control::Char,
		// `GeoDataLocation` and `TileFileLocation` are paths that refuse the wrong extension rather than
		// merely suggesting one - which is `accepts` saying `Only` rather than `Suggested`, not a
		// different control.
		//
		// 5.x renamed the ones that also take a URL to `…Location`; a picker is still the way to name
		// a local one, and the box beside it still takes the URL.
		"FilePath" | "FileLocation" | "ContainerLocation" | "GeoDataLocation" | "TileFileLocation" => {
			return Control::Path;
		}
		// `[lon, lat, zoom]`, which was `[f64;3]` until #260 named it. Three numbers is what it was
		// offered as then and what it is offered as now; a point picked off the map would be better,
		// and is a feature rather than a way of reading metadata.
		"GeoCenter" => return Control::Numbers { count: 3 },
		"ColorRamp" => return ramp(named_ramps(), RampQuantity::Elevation),
		"SlopeRamp" => return ramp(named_slope_ramps(), RampQuantity::Slope),
		// The two bounds are the parser's own, and neither is stated in `bounds`: the field's type is
		// the curve rather than a number, so upstream has nothing to put there. Taken from
		// `parse_quality`, which refuses a zoom above 31 and a value above 100.
		"QualityByZoom" => {
			return Control::Steps {
				integer: true,
				min: Some(0.0),
				max: Some(100.0),
				step: None,
				max_zoom: 31,
			};
		}
		// The bounds are those of each value, and the zooms are the ones `parse_by_zoom` takes.
		"DistanceByZoom" | "ExaggerationByZoom" => {
			let bounds = field.bounds.as_ref();
			return Control::Steps {
				integer: false,
				min: bounds.and_then(|bounds| bounds.min),
				max: bounds.and_then(|bounds| bounds.max),
				step: field.step,
				max_zoom: 31,
			};
		}
		"ContourIntervals" => {
			return Control::Intervals {
				max_zoom: versatiles_core::MAX_ZOOM_LEVEL,
			};
		}
		_ => {}
	}

	// **A range the type carries, in preference to the range the type merely permits.** A `ZoomLevel`
	// is `0..=30` and a `u8` is `0..=255`; before #260 only the second was knowable here, which is how
	// an EPSG code came to be offered as a box accepting four billion values. `bounds` is upstream
	// stating the real one, so it is read before the integer-width fallback below.
	if let Some(bounds) = &field.bounds {
		return Control::Number {
			integer: bounds.integer,
			min: bounds.min,
			max: bounds.max,
			min_exclusive: bounds.min.is_some() && !bounds.min_inclusive,
			max_exclusive: bounds.max.is_some() && !bounds.max_inclusive,
			// Only beside `bounds`: upstream refuses a step on a field without them.
			step: field.step,
		};
	}

	if let Some(count) = fixed_array_len(inner) {
		return Control::Numbers { count };
	}

	match inner {
		"u8" => number(true, Some(0.0), Some(f64::from(u8::MAX))),
		"u16" => number(true, Some(0.0), Some(f64::from(u16::MAX))),
		"u32" => number(true, Some(0.0), Some(f64::from(u32::MAX))),
		"u64" | "usize" => number(true, Some(0.0), None),
		"i8" | "i16" | "i32" | "i64" | "isize" => number(true, None, None),
		"f32" | "f64" => number(false, None, None),
		_ => Control::Text,
	}
}

fn number(integer: bool, min: Option<f64>, max: Option<f64>) -> Control {
	Control::Number {
		integer,
		min,
		max,
		min_exclusive: false,
		max_exclusive: false,
		step: None,
	}
}

/// `[f64;4]` → 4. Only numeric element types count; anything else is left as text.
fn fixed_array_len(inner: &str) -> Option<usize> {
	let body = inner.strip_prefix('[')?.strip_suffix(']')?;
	let (element, count) = body.split_once(';')?;
	matches!(element.trim(), "f32" | "f64" | "u8" | "u16" | "u32" | "i32").then_some(())?;
	count.trim().parse().ok()
}

/// One parameter of an operation, ready to render.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct FieldInfo {
	pub name: String,
	/// Upstream's own documentation for the parameter.
	pub doc: String,
	pub required: bool,
	/// Fed by a `[ … ]` block rather than by a `key=value` pair, so it has no control.
	pub sources: bool,
	/// The sources are branches ([`sources_are_branches`]): each begins with a transform and runs
	/// on the tiles arriving at the operation, so the editor offers transforms at its start too.
	/// `false` for every other field.
	pub branches: bool,
	/// For the sources field, how many sources the operation takes at most, when upstream says;
	/// the editor stops offering another source there.
	#[cfg_attr(feature = "bindings", specta(type = Option<u32>))]
	pub max_sources: Option<usize>,
	pub control: Control,
	/// Extensions to filter a file dialog by, or empty to offer everything.
	///
	/// **Upstream's answer, per field.** Studio used to pick the filter from the *node* - the import
	/// catalogue entry whose read operation matched - so every path row on a card got the same one.
	/// That was right for a node's own input and wrong beside it: `from_gdal_raster`'s `cutline` is a
	/// GeoJSON clip polygon and was offered raster extensions, `ssh_identity` is a private key and was
	/// offered container extensions, and the eight fields on operations with no catalogue entry got no
	/// filter at all. [vt#260] put it on the field, where the operation that reads the file states it.
	///
	/// **`Suggested` and `Only` arrive here as one list**, deliberately. The distinction is whether a
	/// value that is not in it still builds, and a dialog cannot express that: there is no "all files"
	/// entry to escape through (see `askForPath`), so both are a filter and the refusal belongs to
	/// `check`, which already reports a wrong extension where the type demands one.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	pub accepts: Vec<String>,
	/// What the operation does when this parameter is absent, spelled as VPL would write it
	/// ([vt#253]). `None` when there is no literal to show.
	///
	/// **Shown, never filled in.** An empty box for `from_color`'s `color` and an empty box for
	/// `from_csv`'s `lon_column` used to look identical, and one of them means `000000` while the
	/// other means the pipeline will not build. Writing the default into the document instead would
	/// turn every form into a wall of restated defaults and freeze today's value into a file that
	/// should follow whatever the operation does next.
	///
	/// `None` is not "required": an optional parameter with no default is one whose absence *does*
	/// something - `filter`'s `bbox` clips nothing at all when unset - and a form has nothing to
	/// say about those.
	///
	/// [vt#253]: https://github.com/versatiles-org/versatiles-rs/issues/253
	pub default: Option<String>,
}

/// One operation, ready to render.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct OperationInfo {
	pub name: String,
	/// `read` or `transform` - which end of a pipeline it belongs at.
	pub kind: String,
	/// What it does, in a sentence.
	pub summary: String,
	/// Everything else upstream has to say, minus the parameter list - that is `fields`, and
	/// sending it twice is what [vt#229] was about. Empty when the summary is the whole of it.
	///
	/// [vt#229]: https://github.com/versatiles-org/versatiles-rs/issues/229
	pub details: String,
	pub fields: Vec<FieldInfo>,
	/// The tiles it needs, or `None` when any will do - and for a read operation, which needs none.
	///
	/// What fits the tiles of a build is asked of the build (`analysis::fitting`). This answers for the
	/// places inside a chain, whose tiles can be of the other type since `dem_contour` draws lines from
	/// images.
	pub tiles: Option<Tiles>,
}

/// The two types of tiles there are to work on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub enum Tiles {
	Vector,
	Raster,
}

/// Every operation, sorted by name.
#[must_use]
pub fn operations() -> Vec<OperationInfo> {
	let mut all: Vec<OperationInfo> = registry()
		.values()
		.map(|meta| OperationInfo {
			name: meta.tag_name.clone(),
			kind: meta.kind.to_string(),
			summary: meta.summary.clone(),
			details: meta.details.clone(),
			fields: meta
				.fields
				.iter()
				.map(|field| FieldInfo {
					name: field.name.clone(),
					doc: field.doc.clone(),
					required: field.is_required,
					sources: field.is_sources,
					branches: field.is_sources && field.sources_are_branches,
					max_sources: field.max_sources.filter(|_| field.is_sources),
					control: control_for(field),
					accepts: field
						.accepts
						.map(|accepts| accepts.extensions().iter().map(|&e| e.to_string()).collect())
						.unwrap_or_default(),
					default: field.default.clone(),
				})
				.collect(),
			tiles: crate::analysis::needs(&meta.tag_name),
		})
		.collect();
	all.sort_by(|a, b| a.name.cmp(&b.name));
	all
}

#[cfg(test)]
mod tests {
	use super::*;

	fn field(operation: &str, name: &str) -> FieldInfo {
		operations()
			.into_iter()
			.find(|op| op.name == operation)
			.unwrap_or_else(|| panic!("no operation {operation}"))
			.fields
			.into_iter()
			.find(|f| f.name == name)
			.unwrap_or_else(|| panic!("{operation} has no field {name}"))
	}

	#[test]
	fn an_enum_becomes_a_choice_of_its_own_variants() {
		let Control::Choice { options } = field("from_debug", "format").control else {
			panic!("format should be a choice");
		};
		assert!(options.contains(&"png".to_string()), "{options:?}");
		assert!(options.contains(&"mvt".to_string()), "{options:?}");
	}

	/// Every path in the registry, as `operation.field`.
	fn paths() -> Vec<String> {
		operations()
			.into_iter()
			.flat_map(|op| {
				op.fields
					.into_iter()
					.filter(|f| f.control == Control::Path)
					.map(move |f| format!("{}.{}", op.name, f.name))
			})
			.collect()
	}

	/// **The list, held against the registry.** `is_path` decides by name, which is a guess that
	/// goes stale the moment upstream adds a parameter - and the failure is silent: a field that
	/// names a file, with no picker beside it, looks exactly like one that does not.
	///
	/// So the whole set is written out. An operation added upstream fails this and someone decides
	/// which it is, which is the only moment anyone can.
	#[test]
	fn path_fields_are_all_named() {
		let mut found = paths();
		found.sort();
		assert_eq!(
			found,
			[
				"filter.filename",
				"from_container.filename",
				"from_container.ssh_identity",
				"from_csv.filename",
				"from_gdal_dem.cutline",
				"from_gdal_dem.filename",
				"from_gdal_raster.cutline",
				"from_gdal_raster.filename",
				"from_geo.filename",
				"from_tile.filename",
				"meta_update.tilejson_file",
				"meta_update.tilejson_update_file",
				"meta_update.vector_layers_file",
				"raster_format.quality_map",
				"raster_mask.geojson",
				"vector_mask.geojson",
				"vector_reduce_to_style.style",
				"vector_update_properties.data_source_path",
			]
		);
	}

	/// The half of the list that says so out loud, checked against what upstream wrote rather than
	/// against a name: `raster_mask`'s `geojson` was missed exactly this way, and its documentation
	/// had said "Path to a GeoJSON file" all along.
	#[test]
	fn a_field_documented_as_a_path_is_one() {
		for operation in operations() {
			for field in operation.fields {
				if field.doc.starts_with("Path to") {
					assert_eq!(
						field.control,
						Control::Path,
						"{}.{} says {:?}",
						operation.name,
						field.name,
						field.doc
					);
				}
			}
		}
	}

	/// **Only a string may fall back to plain text**, because reaching the fallback means the type was
	/// not recognised.
	///
	/// `control_for` ends in `_ => Control::Text`, which is right for a name, a delimiter, a regex or
	/// a CEL expression - and is what a field of any *other* type gets when upstream introduces one
	/// this does not know. That is a byte count or a bounded number rendered as a free-text box, with
	/// nothing failing and nothing said: the same silent shape the rectangles, the colours and the
	/// documented sets each have a tripwire for, and the one they left uncovered.
	///
	/// Written without a list of the fields that *are* text - there are thirty-odd and they change
	/// with every upstream release - so what this holds is the rule rather than a copy of the answer.
	///
	/// One type is exempt, and it is a decision rather than an oversight. `MaxTileBytes` takes a byte
	/// count *or* the word `none`, so a number control could not express half of what it accepts, and
	/// a text box that says so beats a number box that quietly refuses half the input.
	///
	/// `QualityByZoom` used to be exempt too, on the argument that a per-zoom curve is a small
	/// language rather than a value and that an editor for it was a feature. It is [`Control::Steps`]
	/// now, so it has come off this list exactly as that note said it would.
	#[test]
	fn only_a_string_falls_back_to_text() {
		const KNOWN_TEXT_TYPES: &[&str] = &[
			"String",
			// A byte count *or* the word `none`, so a number control could not express half of it.
			"MaxTileBytes",
			"RegexPattern",
			"TileJSON",
			"VectorLayers",
			// A URL. Text is right - the picker beside a `FilePath` would be answering the wrong
			// question, which is why `from_tilejson.url` has always been kept away from one.
			"HttpUrl",
			// Numbers, but in the dataset's own CRS rather than in degrees: `bounds` is `west,south,
			// east,north` in the units of `crs`, and `geo_transform` is GDAL's six coefficients. The
			// map cannot draw either, and a fixed row of number boxes would imply it could.
			"CrsExtent",
			"RasterTransform",
			// Lists of numbers of no fixed length - which bands to read, what counts as nodata.
			"BandIndices",
			"NodataValues",
		];

		let unrecognised: Vec<String> = registry()
			.values()
			.flat_map(|meta| {
				meta.fields.iter().filter_map(move |field| {
					let inner = inner_type(&field.rust_type);
					let text = control_for(field) == Control::Text;
					(text && !field.is_sources && !KNOWN_TEXT_TYPES.contains(&inner))
						.then(|| format!("{}.{} :: {}", meta.tag_name, field.name, field.rust_type))
				})
			})
			.collect();

		assert!(
			unrecognised.is_empty(),
			"these reached the text fallback because `control_for` does not know their type - give \
			 them a control, or add the type to KNOWN_TEXT_TYPES with the reason text is right: \
			 {unrecognised:?}"
		);
	}

	/// **The filter belongs to the field, not to the node it sits on.**
	///
	/// Each of these was wrong when the dialog took its filter from the node's read operation, and
	/// each is wrong in a different way: a clip polygon offered raster extensions, a private key
	/// offered container extensions, and a file on a transform offered nothing because a transform has
	/// no catalogue entry to match. Spelled out so that a regression names which one it broke.
	#[test]
	fn a_file_field_is_filtered_by_what_it_reads() {
		assert_eq!(field("from_gdal_raster", "cutline").accepts, ["geojson", "json"]);
		assert_eq!(field("raster_mask", "geojson").accepts, ["geojson", "json"]);
		assert_eq!(field("vector_mask", "geojson").accepts, ["geojson", "json"]);
		assert_eq!(
			field("vector_update_properties", "data_source_path").accepts,
			["csv", "tsv"]
		);
		assert_eq!(field("meta_update", "tilejson_file").accepts, ["json"]);
		assert_eq!(
			field("from_container", "filename").accepts,
			["versatiles", "mbtiles", "pmtiles", "tar"]
		);

		// A key file has no conventional extension, and GDAL decides its own set - so both say so by
		// offering everything rather than by guessing a list.
		assert!(field("from_container", "ssh_identity").accepts.is_empty());
		assert!(field("from_gdal_raster", "filename").accepts.is_empty());
	}

	/// **A per-zoom curve is a control of its own**, and both fields that are one get it.
	///
	/// Pinned by name rather than by counting: `quality_translucent` was the one most likely to be
	/// missed, because nothing about the name says it is the same kind of thing as `quality`.
	#[test]
	fn a_per_zoom_curve_is_steps_rather_than_a_line_of_text() {
		for name in ["quality", "quality_translucent"] {
			assert_eq!(
				field("raster_format", name).control,
				Control::Steps {
					integer: true,
					min: Some(0.0),
					max: Some(100.0),
					step: None,
					max_zoom: 31,
				},
				"raster_format.{name}"
			);
		}
		assert_eq!(
			field("dem_hillshade", "exaggeration").control,
			Control::Steps {
				integer: false,
				min: Some(0.0),
				max: Some(1.0),
				step: Some(0.05),
				max_zoom: 31,
			}
		);
		for name in ["buffer", "blur"] {
			assert_eq!(
				field("raster_mask", name).control,
				Control::Steps {
					integer: false,
					min: None,
					max: None,
					step: None,
					max_zoom: 31,
				},
				"raster_mask.{name}"
			);
		}
		// Its neighbour is a plain bounded number and must stay one - the two are easy to confuse and
		// only one of them varies with zoom.
		assert!(matches!(
			field("raster_format", "effort").control,
			Control::Number { .. }
		));
	}

	/// The helper opens on what is drawn when nothing is set, which it takes from here.
	#[test]
	fn the_heights_of_contour_lines_have_a_control_and_a_default() {
		let intervals = field("dem_contour", "intervals");
		assert_eq!(intervals.control, Control::Intervals { max_zoom: 30 });
		assert!(intervals.default.is_some_and(|default| default.contains(":1000/")));
	}

	/// Every path offers a filter or deliberately offers none, and nothing else carries one.
	#[test]
	fn only_a_path_says_what_it_accepts() {
		for operation in operations() {
			for field in operation.fields {
				if field.control != Control::Path {
					assert!(
						field.accepts.is_empty(),
						"{}.{} is not a path and accepts {:?}",
						operation.name,
						field.name,
						field.accepts
					);
				}
			}
		}
	}

	/// A URL is somewhere else, and a picker offering the local disk for it answers the wrong
	/// question.
	#[test]
	fn a_url_is_not_a_path() {
		assert_eq!(field("from_tilejson", "url").control, Control::Text);
	}

	/// **The bound the type states, not the one its width permits.**
	///
	/// `min_zoom` was a `u8` and got `0..=255` here - a control that offered 300 zoom levels because
	/// nothing could say otherwise. [vt#260] gave it a `ZoomLevel` carrying `0..=30`, and `crs` an
	/// `EpsgCode` carrying `1024..=32766` where it used to offer four billion values.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	#[test]
	fn a_bounded_type_carries_its_own_range() {
		assert_eq!(
			field("from_csv", "min_zoom").control,
			Control::Number {
				integer: true,
				min: Some(0.0),
				max: Some(30.0),
				min_exclusive: false,
				max_exclusive: false,
				step: None
			}
		);
		assert_eq!(
			field("from_gdal_raster", "crs").control,
			Control::Number {
				integer: true,
				min: Some(1024.0),
				max: Some(32766.0),
				min_exclusive: false,
				max_exclusive: false,
				step: None
			}
		);
	}

	/// **An exclusive end is carried, not rounded to an inclusive one.**
	///
	/// `gamma` is "above `0`" - zero is refused, and so is every value below it, but there is no
	/// smallest accepted float to put in `min`. Studio's old table dropped these two rather than
	/// approximate them; upstream had no way to state them at all until [vt#260].
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	#[test]
	fn a_bound_that_excludes_its_own_end_says_so() {
		assert_eq!(
			field("raster_levels", "gamma").control,
			Control::Number {
				integer: false,
				min: Some(0.0),
				max: None,
				min_exclusive: true,
				max_exclusive: false,
				step: Some(0.1)
			}
		);
	}

	/// An expression has a helper of its own, and carries upstream's names and operators with their
	/// docs.
	#[test]
	fn an_expression_has_its_own_control() {
		for (operation, field_name) in [("vector_branch", "expr"), ("vector_filter_features", "expr")] {
			let Control::Expression { names, operators } = field(operation, field_name).control else {
				panic!("{operation}.{field_name} is an expression");
			};
			assert_eq!(names.len(), versatiles_pipeline::expression_names().len());
			assert_eq!(names[0].name, "$zoom");
			assert!(
				names
					.iter()
					.all(|name| name.name.starts_with('$') && !name.doc.is_empty())
			);

			assert_eq!(operators.len(), versatiles_pipeline::expression_operators().len());
			assert_eq!(operators[0].written, "==");
			assert_eq!(operators[0].kind, ExpressionOperatorKind::Comparison);
			assert!(
				operators
					.iter()
					.all(|operator| !operator.doc.is_empty() && !operator.example.is_empty())
			);
		}
	}

	#[test]
	fn a_colour_ramp_has_its_own_control() {
		assert!(matches!(field("dem_colorize", "ramp").control, Control::Ramp { .. }));
	}

	/// The names are upstream's, `default` first, each with the stops it parses to - so the helper
	/// can show a name's colours and start a custom ramp from them.
	#[test]
	fn a_colour_ramp_offers_upstreams_named_ramps() {
		let Control::Ramp { presets, quantity } = field("dem_hillshade", "ramp").control else {
			panic!("dem_hillshade.ramp is a ramp");
		};
		assert_eq!(quantity, RampQuantity::Elevation);
		let names: Vec<&str> = presets.iter().map(|preset| preset.name.as_str()).collect();
		assert_eq!(names.first(), Some(&"default"));
		for name in ["alpine", "bathymetry", "grayscale"] {
			assert!(names.contains(&name), "{name} is missing from {names:?}");
		}
		assert!(presets.iter().all(|preset| preset.stops.contains(':')), "{presets:?}");
	}

	/// **A slope ramp has names of its own** (#36): `alpine` is a ramp of elevations, and `dem_slope`
	/// refuses it.
	#[test]
	fn a_slope_ramp_offers_upstreams_slope_ramps() {
		let Control::Ramp { presets, quantity } = field("dem_slope", "ramp").control else {
			panic!("dem_slope.ramp is a ramp");
		};
		assert_eq!(quantity, RampQuantity::Slope);
		let offered: Vec<(&str, &str)> = presets.iter().map(|p| (p.name.as_str(), p.stops.as_str())).collect();
		assert_eq!(offered, named_slope_ramps());
	}

	/// The ramp helper reads the unit of a slope's stops from the parameter beside it, by this name
	/// and in these spellings. A rename upstream has to fail here: the helper would go on showing
	/// degrees over stops that are percent.
	#[test]
	fn a_slope_ramps_unit_is_the_parameter_beside_it() {
		let unit = field("dem_slope", "unit");
		assert_eq!(
			unit.control,
			Control::Choice {
				options: vec!["degree".to_string(), "percent".to_string()]
			}
		);
		assert_eq!(unit.default.as_deref(), Some("degree"));
	}

	/// **Upstream's step, where the range is small** (versatiles-rs 5.10). A float box steps by 1 unless
	/// told otherwise, which for `raster_levels`' `gamma` is most of what anyone would try.
	#[test]
	fn a_number_carries_upstreams_step() {
		let Control::Number { step, .. } = field("raster_levels", "gamma").control else {
			panic!("raster_levels.gamma is a number");
		};
		assert!(step.is_some_and(|step| step < 1.0), "{step:?}");
		let Control::Number { step, .. } = field("from_csv", "min_zoom").control else {
			panic!("from_csv.min_zoom is a number");
		};
		assert_eq!(step, None, "an integer steps by one without being told");
	}

	#[test]
	fn a_float_is_a_number_without_bounds() {
		assert_eq!(
			field("dem_quantize", "elevation_error").control,
			Control::Number {
				integer: false,
				min: None,
				max: None,
				min_exclusive: false,
				max_exclusive: false,
				step: Some(0.01)
			}
		);
	}

	/// **The tripwire for the table.** `role_of` is a curated list and the registry is not - a new
	/// operation arrives carrying a rectangle, nobody adds it, and the form quietly offers four bare
	/// numbers where every other rectangle offers the map. Held the same way
	/// `path_fields_are_all_named` holds the path list: against the whole registry rather than
	/// against a memory of it.
	///
	/// By name here, because a name is the only evidence available *before* somebody writes the
	/// table entry - which is the case being guarded against. `bounds` as well as `bbox`:
	/// `meta_update` spells it the other way, which this test is how we found out.
	#[test]
	fn every_rectangle_in_the_registry_can_be_drawn() {
		let missed: Vec<String> = operations()
			.iter()
			.flat_map(|operation| {
				operation
					.fields
					.iter()
					.filter(|field| {
						matches!(field.name.as_str(), "bbox" | "bounds")
							&& field.control != Control::Bbox
							// Not every rectangle is one this map can draw: `from_gdal_*`'s `bounds` is in
							// the units of its own `crs`, so a dataset in metres has bounds in metres.
							// Excluded by what upstream wrote, not by name, so a third one arriving without
							// that sentence is still caught here.
							&& !field.doc.contains("units of `crs`")
					})
					.map(|field| format!("{}.{}", operation.name, field.name))
			})
			.collect();
		assert!(
			missed.is_empty(),
			"named like a rectangle and not offered as one - upstream types these `GeoBBox`, so a \
			 field that is not one either changed shape or is measured in something else: {missed:?}"
		);
	}

	/// The one that exists today, spelled out - so a change to the set is a change to this line.
	#[test]
	fn a_tile_size_is_offered_as_two_sizes_rather_than_a_number() {
		for operation in ["raster_tile_resize", "dem_tile_resize"] {
			let control = field(operation, "tile_size").control;
			assert_eq!(
				control,
				Control::Choice {
					options: vec!["256".to_string(), "512".to_string()]
				},
				"{operation}"
			);
		}
		assert_eq!(
			field("from_color", "tile_size").control,
			Control::Choice {
				options: vec!["256".to_string(), "512".to_string()]
			}
		);
	}

	/// **Every colour the table names is offered as one**, whichever way the operation spells it. The
	/// tripwire is the same as the paths' and the rectangles': held against the registry, so an
	/// operation arriving with a colour nobody tabulated is caught rather than shown as a hex field or
	/// as three bare numbers.
	/// The two spellings, spelled out - so a change to either is a change to this line. One is a type
	/// upstream and one is an entry here, which is the whole of what [vt#260] asks to even out.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	#[test]
	fn both_colours_are_the_same_control_now() {
		// `raster_flatten` was `[u8;3]` and needed an entry in a table here to be recognised at all
		// ([vt#260]). Both are `HexColor`, so both are the same swatch, and nothing here has to know.
		//
		// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
		assert_eq!(field("from_color", "color").control, Control::Color { hex: true });
		assert_eq!(field("raster_flatten", "color").control, Control::Color { hex: true });
	}

	/// A swatch is offered only where upstream typed a colour. A field merely *named* `color` gets
	/// nothing, and neither does one that is three bytes: [vt#260] made both spellings `HexColor`, so
	/// there is one source for this now rather than a type and a table.
	///
	/// [vt#260]: https://github.com/versatiles-org/versatiles-rs/issues/260
	#[test]
	fn only_a_typed_colour_is_a_swatch() {
		let wrong: Vec<String> = registry()
			.values()
			.flat_map(|meta| {
				meta
					.fields
					.iter()
					.filter(|field| {
						matches!(control_for(field), Control::Color { .. }) && inner_type(&field.rust_type) != "HexColor"
					})
					.map(move |field| format!("{}.{} :: {}", meta.tag_name, field.name, field.rust_type))
			})
			.collect();
		assert!(wrong.is_empty(), "not colours: {wrong:?}");
	}

	/// And the other way: the map's rectangle is offered only where upstream typed one.
	///
	/// Held against the `rust_type` rather than against `ROLES`, which is where this guard used to
	/// look. 4.11 made the rectangles `GeoBBox`, so the table no longer names them and the type is
	/// the whole invariant - a field getting a map picker without being a `GeoBBox` is the bug.
	#[test]
	fn only_a_rectangle_is_drawn_on_the_map() {
		let wrong: Vec<String> = registry()
			.values()
			.flat_map(|meta| {
				meta
					.fields
					.iter()
					.filter(|field| control_for(field) == Control::Bbox && inner_type(&field.rust_type) != "GeoBBox")
					.map(move |field| format!("{}.{} :: {}", meta.tag_name, field.name, field.rust_type))
			})
			.collect();
		assert!(wrong.is_empty(), "not rectangles: {wrong:?}");
	}

	#[test]
	fn a_fixed_array_the_table_says_nothing_about_is_bare_numbers() {
		assert_eq!(field("from_csv", "bbox").control, Control::Bbox);
		// A three-array that is not a colour stays three numbers: a centre is `[lon, lat, zoom]`.
		assert_eq!(field("meta_update", "center").control, Control::Numbers { count: 3 });
	}

	#[test]
	fn a_string_list_is_a_list_and_a_plain_string_is_text() {
		assert_eq!(field("from_csv", "properties_include").control, Control::List);
		assert_eq!(field("from_csv", "layer_name").control, Control::Text);
	}

	/// The same Rust type as `layer_name` above, and a different control - which is the whole of
	/// why `is_path` reads the name.
	#[test]
	fn a_string_naming_a_file_is_a_path() {
		assert_eq!(field("from_container", "filename").control, Control::Path);
		assert_eq!(field("raster_mask", "geojson").control, Control::Path);
	}

	#[test]
	fn a_boolean_is_a_checkbox() {
		assert_eq!(field("from_csv", "has_header").control, Control::Boolean);
		// Keeping what lies outside the polygon (versatiles-rs#323): a switch beside the mask's
		// other fields, off unless set.
		for mask in ["vector_mask", "raster_mask"] {
			let invert = field(mask, "invert");
			assert_eq!(invert.control, Control::Boolean, "{mask}");
			assert_eq!(invert.default.as_deref(), Some("false"), "{mask}");
		}
	}

	/// `vector_branch` runs its sources on its own input, so they are branches; a composite's are not.
	#[test]
	fn a_branch_operation_says_its_sources_are_branches() {
		let branches = field("vector_branch", "sources");
		assert!(branches.sources && branches.branches);
		assert!(!field("from_stacked", "sources").branches);
		assert!(!field("vector_branch", "expr").branches);
		assert_eq!(branches.max_sources, Some(2), "then and else");
		assert_eq!(field("from_stacked", "sources").max_sources, None);
		assert!(sources_are_branches("vector_branch"));
		assert!(!sources_are_branches("from_stacked"));
		assert!(!sources_are_branches("no_such_operation"));
	}

	/// `sources` is fed by the `[ … ]` block, so it must not appear as a text field.
	#[test]
	fn a_sources_field_is_marked_rather_than_given_a_control() {
		let sources = field("from_stacked", "sources");
		assert!(sources.sources);
		assert!(sources.required);
	}

	#[test]
	fn required_and_documentation_come_through() {
		let filename = field("from_container", "filename");
		assert!(filename.required);
		assert!(
			!filename.doc.is_empty(),
			"upstream documents its parameters; pass it on"
		);
	}

	/// A field with nothing but a type name, for asking `control_for` about a shape the registry does
	/// not currently contain.
	fn synthetic(rust_type: &str) -> VPLFieldMeta {
		VPLFieldMeta {
			name: "whatever".to_string(),
			rust_type: rust_type.to_string(),
			is_required: false,
			is_sources: false,
			min_sources: 0,
			max_sources: None,
			sources_are_branches: false,
			step: None,
			doc: String::new(),
			enum_variants: Vec::new(),
			bounds: None,
			refers_to: None,
			accepts: None,
			validate: None,
			default: None,
		}
	}

	/// A type that varies by zoom has bounds, so without a rule of its own it would be a number box,
	/// which shows a list per zoom as empty and loses it.
	#[test]
	fn no_value_per_zoom_is_offered_as_a_plain_number() {
		let plain: Vec<String> = registry()
			.values()
			.flat_map(|meta| meta.fields.iter().map(move |field| (meta, field)))
			.filter(|(_, field)| inner_type(&field.rust_type).ends_with("ByZoom"))
			.filter(|(_, field)| !matches!(control_for(field), Control::Steps { .. }))
			.map(|(meta, field)| format!("{}.{} :: {}", meta.tag_name, field.name, field.rust_type))
			.collect();
		assert!(plain.is_empty(), "{plain:?}");
	}

	/// An unrecognised type is still editable, as the string VPL stores anyway.
	#[test]
	fn an_unknown_type_falls_back_to_text() {
		assert_eq!(control_for(&synthetic("Option<SomethingNew>")), Control::Text);
		assert_eq!(control_for(&synthetic("[String;2]")), Control::Text);
	}

	#[test]
	fn every_operation_reports_a_side_and_at_least_one_way_in() {
		for operation in operations() {
			assert!(
				operation.kind == "read" || operation.kind == "transform",
				"{} has kind {:?}",
				operation.name,
				operation.kind
			);
		}
	}
}

/// The first paragraph of an operation's documentation - what it does, in a sentence.
///
#[cfg(test)]
mod summary_tests {
	use super::*;

	/// What the picker rests on: every operation in this build has a summary short enough to sit
	/// in a list, and it is not the whole document.
	///
	/// Studio used to split this out of `doc` itself, because upstream only offered the full
	/// rustdoc. [vt#229](https://github.com/versatiles-org/versatiles-rs/issues/229) added
	/// `summary` and `details`, so the splitter is gone - but the claim it rested on is still a
	/// claim, and upstream's field can regress as easily as ours could.
	#[test]
	fn every_operation_has_a_short_usable_summary() {
		for operation in operations() {
			let summary = &operation.summary;
			assert!(!summary.is_empty(), "{} has no summary", operation.name);
			assert!(
				!summary.contains("###"),
				"{}'s summary swallowed a heading: {summary}",
				operation.name
			);
			assert!(
				summary.chars().count() <= 300,
				"{}'s summary is {} chars, which is not a sentence",
				operation.name,
				summary.chars().count()
			);
		}
	}

	/// The other half of vt#229: `details` must not carry the parameter list back in, or the
	/// duplication the issue removed returns by a different name.
	#[test]
	fn details_leave_the_parameter_list_to_fields() {
		for operation in operations() {
			assert!(
				!operation.details.contains("### Parameters"),
				"{}'s details still carry the generated parameter list",
				operation.name
			);
		}
	}
}

#[cfg(test)]
mod default_tests {
	use super::*;

	fn field(operation: &str, name: &str) -> FieldInfo {
		operations()
			.into_iter()
			.find(|op| op.name == operation)
			.unwrap_or_else(|| panic!("no operation {operation}"))
			.fields
			.into_iter()
			.find(|f| f.name == name)
			.unwrap_or_else(|| panic!("no field {operation}.{name}"))
	}

	/// The distinction the form rests on: an optional parameter with a literal default has something
	/// to show, and a required one has nothing - the two used to look identical (vt#253).
	#[test]
	fn a_default_is_carried_when_there_is_one() {
		let colour = field("from_color", "color");
		assert!(!colour.required);
		assert!(colour.default.is_some(), "from_color uses 000000 when color is absent");

		let column = field("from_csv", "lon_column");
		assert!(column.default.is_none(), "there is no value this could fall back to");
	}
}
