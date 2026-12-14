//! Building an image's lower zoom levels from its detailed ones, for an export.
//!
//! **What an image's lower levels cost depends on what they are for.** An image has one level of its
//! own, the native one, and everything below it is scaled down. With `level_min=0` GDAL reads the
//! image again for every tile: right for a map, which asks for a dozen. `raster_overview` builds each
//! tile from the four above it: right for an export, which wants them all, and wrong for a map, where
//! the first tile at zoom 0 takes every other one with it. Measured on a 12000 px scan, an export was
//! two to six times faster with it and a zoomed-out view of a 24000 px one took over 15 seconds.
//!
//! So an import writes `level_min=0` ([`crate::import::read_node`]), and an export offers the other:
//! this is that pipeline. **It is a copy, for one export** - the document keeps what it says, as it
//! does for the crop - and the dialog shows it, because a file should not come from a pipeline nobody
//! has seen.

use crate::export::{Bounds, bounded};
use anyhow::Result;
use versatiles_pipeline::VPLPipeline;

/// The two pipelines an export of an image can run, as the dialog shows them: the crop included, one
/// operation a line.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct LowerLevels {
	/// Each level built from the one above it.
	pub built: String,
	/// Every level read from the image - the pipeline as it is.
	pub read: String,
}

/// The choice an export of `pipeline` has, or `None` when it has none.
pub fn lower_levels(pipeline: &VPLPipeline, bounds: Bounds) -> Result<Option<LowerLevels>> {
	let Some(built) = built(pipeline) else {
		return Ok(None);
	};
	Ok(Some(LowerLevels {
		built: lines(&bounded(built, bounds)?),
		read: lines(&bounded(pipeline.clone(), bounds)?),
	}))
}

/// `pipeline` with the lower levels of its image built rather than read, or `None` when that is not a
/// thing to do to it: it does not start at an image, does not ask for lower levels, or builds them
/// already.
///
/// **Only for an image at the head.** Images that are stacked would each need an overview of their
/// own, before they are.
#[must_use]
pub fn built(pipeline: &VPLPipeline) -> Option<VPLPipeline> {
	let head = pipeline.pipeline.first()?;
	// Elevation has its own: averaging the channels it is packed into corrupts the heights.
	let overview = match head.name.as_str() {
		"from_gdal_raster" => "raster_overview",
		"from_gdal_dem" => "dem_overview",
		_ => return None,
	};
	if pipeline.pipeline.iter().any(|node| node.name.ends_with("_overview")) {
		return None;
	}
	let level = |key: &str| head.properties.get(key)?.first()?.trim().parse::<u8>().ok();
	let lowest = level("level_min")?;
	if level("level_max").is_some_and(|highest| highest <= lowest) {
		return None;
	}

	let mut head = head.clone();
	head.properties.remove("level_min");
	// An overview goes down to zoom 0, and this pipeline may not have.
	let filter = if lowest > 0 {
		format!(" | filter level_min={lowest}")
	} else {
		String::new()
	};
	// Straight after the image, so that what follows still applies to every level.
	let start = format!("{head} | {overview}{filter}");
	let mut built = crate::vpl::Document::parse(start).ok()?.to_pipeline();
	built.pipeline.extend(pipeline.pipeline.iter().skip(1).cloned());
	Some(built)
}

/// A pipeline to read: one operation a line.
fn lines(pipeline: &VPLPipeline) -> String {
	let nodes: Vec<String> = pipeline.pipeline.iter().map(ToString::to_string).collect();
	nodes.join("\n| ")
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::export::{Compression, write};
	use crate::jobs::{CancelToken, JobHandle};
	use std::sync::Arc;

	fn parse(vpl: &str) -> VPLPipeline {
		let document = crate::vpl::Document::parse(vpl).unwrap();
		assert_eq!(crate::vpl::validate(&document), vec![], "{vpl}");
		document.to_pipeline()
	}

	#[test]
	fn an_image_has_its_lower_levels_built_before_anything_else_happens_to_them() {
		for (from, to) in [
			(
				"from_gdal_raster filename=a.tif level_min=0",
				"from_gdal_raster filename=a.tif | raster_overview",
			),
			(
				"from_gdal_raster filename=a.tif level_min=0 level_max=12 | raster_flatten",
				"from_gdal_raster filename=a.tif level_max=12 | raster_overview | raster_flatten",
			),
			// No level the pipeline did not have.
			(
				"from_gdal_raster filename=a.tif level_min=5",
				"from_gdal_raster filename=a.tif | raster_overview | filter level_min=5",
			),
			(
				"from_gdal_dem filename=a.tif level_min=0 | dem_hillshade",
				"from_gdal_dem filename=a.tif | dem_overview | dem_hillshade",
			),
		] {
			assert_eq!(built(&parse(from)), Some(parse(to)), "{from}");
		}
	}

	#[test]
	fn there_is_no_choice_where_nothing_would_change() {
		for vpl in [
			"from_container filename=a.versatiles",
			"from_gdal_raster filename=a.tif",
			"from_gdal_raster filename=a.tif level_min=9 level_max=9",
			"from_gdal_raster filename=a.tif level_min=0 | raster_overview",
			"from_stacked [ from_gdal_raster filename=a.tif level_min=0, from_gdal_raster filename=b.tif level_min=0 ]",
		] {
			assert_eq!(built(&parse(vpl)), None, "{vpl}");
		}
	}

	/// What the dialog shows is what is written, so the crop is in it.
	#[test]
	fn both_are_shown_with_the_crop() {
		let bounds = Bounds {
			max_zoom: Some(8),
			..Default::default()
		};
		let shown = lower_levels(&parse("from_gdal_raster filename=a.tif level_min=0"), bounds)
			.unwrap()
			.unwrap();
		assert_eq!(
			shown.built,
			"from_gdal_raster filename=a.tif\n| raster_overview\n| filter level_max=8"
		);
		assert_eq!(
			shown.read,
			"from_gdal_raster filename=a.tif level_min=0\n| filter level_max=8"
		);
	}

	/// The same tiles either way, which is what makes it a choice about time. From zoom 8, because the
	/// two do part where the whole image is about a pixel wide: reading it there can catch nothing, and
	/// no tile is written, while a level built from the one above keeps a faint dot.
	#[tokio::test]
	async fn both_write_the_same_zoom_levels() -> Result<()> {
		let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../testdata");
		let read = parse("from_gdal_raster filename=aerial.tif level_min=8");
		let runtime = versatiles::runtime::create_runtime();
		let mut written = Vec::new();
		for (name, pipeline) in [("read", read.clone()), ("built", built(&read).unwrap())] {
			let target = crate::testing::path(&format!("levels-{name}.versatiles"));
			let job = JobHandle::new(1, Arc::new(|_| {}), CancelToken::new());
			write(&job, pipeline, &dir, &target, Bounds::default(), Compression::Source).await?;
			let file = runtime.reader_from_str(&target.to_string_lossy()).await?;
			let info = crate::analysis::describe(&file, name).await?;
			let tiles = file.tile_pyramid().await?.count_tiles();
			written.push((info.min_zoom, info.max_zoom, tiles));
		}
		assert_eq!(written[0], written[1]);
		assert_eq!(written[0].0, 8);
		assert!(written[0].1 > 8, "there are lower levels to build: {written:?}");
		Ok(())
	}
}
