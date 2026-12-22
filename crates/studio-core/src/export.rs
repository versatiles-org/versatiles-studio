//! Writing the pipeline's output to a container file (S3.6, F2).
//!
//! The point at which Studio stops being a viewer. Everything before this produces tiles on demand
//! for a map; this produces a file someone can publish, hand to a colleague, or feed to the CLI.
//!
//! **The first job in the runner's [`Queued`](crate::jobs::Lane::Queued) lane.** A preview is
//! superseded by the next edit; an export is not - it is the thing you started and walked away from,
//! and running two at once would only make both slower ([Q27](../../docs/decisions.md)). That is the
//! lane's whole reason for existing, and until now nothing used it.
//!
//! **Progress is versatiles-rs's own, not invented here.** `TilesRuntime` carries an
//! [`EventBus`](versatiles_container::EventBus) that its writers already emit progress, steps and
//! warnings to; this subscribes to it and forwards each one to a [`JobHandle`]. A percentage made up
//! by counting tiles ourselves would be a second opinion about work we are not doing.
//!
//! **An export is bounded before it starts.** A tile source may declare a pyramid far larger than
//! anything anyone means to write - `from_debug` says levels 0 to 30 and calls the pyramid complete,
//! which is 10^18 tiles. A preview never notices, because it serves only the tiles the map asks
//! for; an export walks the whole thing, and the writer's block index grows with it until the
//! machine dies. So the tile count is computed from the pyramid first and an absurd one is refused
//! with a number and a way forward, rather than started and left to be discovered.
//!
//! **What is not here yet.** The crop rectangle is [S5.4](../../docs/history.md).
//! `max_zoom` is here early because it is the way out of the refusal above - a bound is a safety
//! valve, not a convenience.
//!
//! **What it will cost is [`crate::estimate`]** (S3.7), which narrows the pipeline through this
//! module's own [`bounded`] so that the tiles it measures are the tiles this one writes.

use crate::jobs::JobHandle;
use anyhow::{Context, Result};
use std::path::{Path, PathBuf};
use versatiles_container::{
	Event, SharedTileSource, TileSource, TilesConvertReader, TilesConverterParameters, TilesRuntime,
};
use versatiles_pipeline::VPLPipeline;

/// Container formats that can be written, by extension.
///
/// Taken from `versatiles_container`'s own writer registry rather than declared here - except that
/// the registry is not enumerable, so this list mirrors the module documentation's write column and
/// a test checks each one by writing to it. `.tar` and directories are writable too and are left
/// out deliberately: they are ways of *serving* tiles rather than of handing someone a file, and the
/// save dialog is a file dialog.
pub const WRITABLE: [&str; 3] = ["versatiles", "mbtiles", "pmtiles"];

/// The most tiles Studio will write without being told a zoom range.
///
/// Not a performance limit - a sanity one. 100 million tiles is already an overnight job and tens of
/// gigabytes; the pyramids this catches are a million times larger than that and cannot be written
/// at any price, on any machine. The number only has to sit above every real export and below every
/// impossible one, and there are many orders of magnitude between the two.
pub const MAX_TILES: u64 = 100_000_000;

/// Whether Studio will offer to write this path.
///
/// Checked before the job starts so an unknown extension is a message rather than a job that fails
/// after opening every source.
#[must_use]
/// How the tiles are encoded in the file an export writes (S3.6).
///
/// **Studio's own enum rather than upstream's `TileCompression`**, for the reason every type that
/// crosses to the webview is: specta cannot derive `Type` for a foreign type, and the webview needs
/// the list to build a picker from. The mapping is `wanted` below, and is the only place the two
/// vocabularies meet.
///
/// **`Source` is a fifth state and not a fourth compression.** "Whatever the pipeline already
/// produces" is what every export did before this existed and is still the default, so choosing
/// nothing changes nothing - and it is the honest answer for a raster pipeline, where re-encoding a
/// PNG through gzip costs time to make the file very slightly larger.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub enum Compression {
	/// Keep whatever the pipeline produces.
	#[default]
	Source,
	Uncompressed,
	Gzip,
	Brotli,
	Zstd,
}

impl Compression {
	/// The upstream compression this asks for, or `None` for "leave it alone".
	fn wanted(self) -> Option<versatiles_core::TileCompression> {
		use versatiles_core::TileCompression as Upstream;
		match self {
			Compression::Source => None,
			Compression::Uncompressed => Some(Upstream::Uncompressed),
			Compression::Gzip => Some(Upstream::Gzip),
			Compression::Brotli => Some(Upstream::Brotli),
			Compression::Zstd => Some(Upstream::Zstd),
		}
	}
}

/// `source` re-encoded to `compression`, or `source` itself when nothing was asked for.
///
/// **Shared with [`crate::estimate`] for the reason [`bounded`] is** - the estimate samples tile
/// *sizes*, and a tile's size is a property of its encoding. Measuring gzip and writing brotli would
/// report a number about a file nobody is going to have, which is exactly the drift the two ways of
/// narrowing a pipeline were merged to prevent.
///
/// **Not every container obeys it, and that is upstream's call to make.** MBTiles stores one
/// encoding per format - gzip for `pbf`, uncompressed for the rest - so its writer re-encodes and
/// logs that it did; the job log is where that arrives. The picker in front of this should not offer
/// what the writer will overrule, but this is not the place to decide it: a library function that
/// silently dropped the caller's choice would be worse than one that passes it on to the thing that
/// knows.
pub async fn encoded(source: SharedTileSource, compression: Compression) -> Result<SharedTileSource> {
	let Some(wanted) = compression.wanted() else {
		return Ok(source);
	};
	// Only the compression is set: every other field of the default narrows or remaps something, and
	// the narrowing an export does is `bounded`'s, in the pipeline, where the estimate can see it.
	let parameters = TilesConverterParameters {
		tile_compression: Some(wanted),
		..Default::default()
	};
	Ok(TilesConvertReader::new_from_reader(source, parameters)
		.await
		.context("re-encoding the tiles")?
		.into_shared())
}

/// What an export narrows the pipeline to before writing it.
///
/// Every field is optional and `None` means "as far as the pipeline goes". They are applied as one
/// `filter` node appended to the pipeline ([S3.6](../../../docs/history.md)) rather than by
/// clamping numbers we then look at: `filter` is versatiles-rs's own operation for this, so the
/// source really does stop there and the tile count computed afterwards is the count that will be
/// written.
#[derive(Debug, Clone, Copy, Default, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct Bounds {
	/// West, south, east, north, in degrees - the four number fields Q32 asks for.
	#[cfg_attr(feature = "bindings", specta(type = Option<[specta_typescript::Number; 4]>))]
	pub bbox: Option<[f64; 4]>,
	pub min_zoom: Option<u8>,
	pub max_zoom: Option<u8>,
}

impl Bounds {
	/// Refuses bounds that cannot be written, without starting a job for them.
	///
	/// The same reasoning as [`is_writable`]: a form that can be told "the west edge must be left of
	/// the east edge" the moment it is submitted should not learn it from a failed job three seconds
	/// later, next to a progress bar that never moved.
	pub fn check(&self) -> Result<()> {
		self.clause().map(|_| ())
	}

	/// The `filter` parameters these bounds mean, or `None` when they narrow nothing.
	///
	/// Checked before it is written rather than after it is parsed: a `NaN` reaching the text would
	/// spell `bbox=[NaN,…]`, which fails as a *parse* error about VPL syntax - an answer about the
	/// wrong thing entirely for someone who typed a number in a form.
	fn clause(&self) -> Result<Option<String>> {
		let mut parts: Vec<String> = Vec::new();

		if let Some([west, south, east, north]) = self.bbox {
			anyhow::ensure!(
				[west, south, east, north].iter().all(|value| value.is_finite()),
				"a bounding box needs four numbers"
			);
			anyhow::ensure!(
				west < east,
				"the west edge ({west}) must be left of the east edge ({east})"
			);
			anyhow::ensure!(
				south < north,
				"the south edge ({south}) must be below the north edge ({north})"
			);
			parts.push(format!("bbox=[{west},{south},{east},{north}]"));
		}

		if let (Some(min), Some(max)) = (self.min_zoom, self.max_zoom) {
			anyhow::ensure!(
				min <= max,
				"zoom {min} to {max} is empty - the minimum is above the maximum"
			);
		}
		if let Some(min) = self.min_zoom {
			parts.push(format!("level_min={min}"));
		}
		if let Some(max) = self.max_zoom {
			parts.push(format!("level_max={max}"));
		}

		Ok((!parts.is_empty()).then(|| parts.join(" ")))
	}

	/// What these bounds narrow to, in words, for a message about them.
	///
	/// Prose rather than [`Self::clause`]'s VPL, because this is read by whoever filled the form in:
	/// `level_min=4 level_max=6` is the pipeline's spelling of it, and naming the fields they typed is
	/// what makes the refusal actionable.
	///
	/// `None` when the bounds narrow nothing, which is what tells "you asked for a range the source
	/// does not have" from "this pipeline produces nothing at all" - two different problems with two
	/// different fixes.
	fn narrowing(&self) -> Option<String> {
		let mut parts: Vec<String> = Vec::new();
		match (self.min_zoom, self.max_zoom) {
			(Some(min), Some(max)) => parts.push(format!("zoom {min} to {max}")),
			(Some(min), None) => parts.push(format!("zoom {min} and above")),
			(None, Some(max)) => parts.push(format!("zoom {max} and below")),
			(None, None) => {}
		}
		if self.bbox.is_some() {
			parts.push("the chosen area".to_string());
		}
		(!parts.is_empty()).then(|| parts.join(" and "))
	}
}

pub fn is_writable(path: &Path) -> bool {
	path
		.extension()
		.map(|extension| extension.to_string_lossy().to_lowercase())
		.is_some_and(|extension| WRITABLE.contains(&extension.as_str()))
}

/// The pipeline an export actually runs: `pipeline` narrowed to `bounds`.
///
/// **Shared with [`crate::estimate`], which is the point.** An estimate that measured a different
/// pipeline from the one the write walks would be a number about nothing - and the two would drift
/// apart silently, because both would keep working. There is one way to apply bounds and this is it.
///
/// The bounds go into the *pipeline*, not into a copy of its pyramid: clamping a number we only
/// look at afterwards would refuse an unbounded export and then write one anyway.
pub fn bounded(pipeline: VPLPipeline, bounds: Bounds) -> Result<VPLPipeline> {
	match bounds.clause()? {
		None => Ok(pipeline),
		Some(clause) => Ok(crate::vpl::Document::parse(format!("{pipeline} | filter {clause}"))
			.context("bounding the pipeline")?
			.to_pipeline()),
	}
}

/// How many tiles this pyramid holds, or the refusal explaining why it cannot be written.
///
/// Also shared with [`crate::estimate`]: the dialog asks for an estimate before it starts anything,
/// so this refusal should arrive there - beside the zoom field that fixes it - rather than in a job
/// log after the user has chosen a filename.
///
/// **A count of zero is allowed here**, and `writable_export` is where it is not. This one also
/// serves [`crate::estimate`], which recomputes as the crop is dragged and the zoom fields are typed
/// into: `0 tiles` is the readout that says the selection is wrong, and refusing it would fire on
/// the way from `4` to `14`.
pub fn writable_count(pyramid: &versatiles_core::TilePyramid) -> Result<u64> {
	let tiles = pyramid.count_tiles();
	anyhow::ensure!(
		tiles <= MAX_TILES,
		"this pipeline covers {tiles} tiles up to zoom {}, which cannot be written. \
		 Set a maximum zoom - {} tiles is the limit.",
		pyramid.level_max().unwrap_or(0),
		MAX_TILES
	);
	Ok(tiles)
}

/// The tiles a *write* will produce, refusing one that would produce none.
///
/// **The case [`writable_count`] lets through.** Bounds that do not overlap what the source covers -
/// zoom 0 to 3 over a GeoTIFF that exists only at zoom 5 - clip the pyramid away entirely, and
/// `count_tiles()` answers 0 rather than failing. That counted as writable, so the job started,
/// opened every source, and the versatiles writer refused it seconds later in its own vocabulary:
/// `Failed to create FileHeader: zoom_range[0] (5) must be <= zoom_range[1] (3)`. A container holding
/// no tiles is not something any of the three formats can represent.
///
/// **Only on the way to a write**, which is the whole reason this is not folded into the function
/// above. An estimate of zero is an answer - the dialog shows it while the crop is still being
/// dragged - and a write of zero is a mistake with nothing to show for it.
///
/// `bounds` is here for the message rather than for the check: the pyramid arrives already clipped,
/// so by this point the numbers someone typed are the only record of what was asked for.
fn writable_export(pyramid: &versatiles_core::TilePyramid, bounds: Bounds) -> Result<u64> {
	let tiles = writable_count(pyramid)?;

	// The two readings are different problems. One is a form to correct; the other is a pipeline
	// that produces nothing, which no zoom field can fix.
	if tiles == 0 {
		anyhow::bail!(match bounds.narrowing() {
			Some(narrowing) => format!(
				"this export would write no tiles: {narrowing} selects nothing this pipeline produces. \
				 Check it against the zoom levels and the area the source covers."
			),
			None => "this pipeline produces no tiles, so there is nothing to export.".to_string(),
		});
	}

	Ok(tiles)
}

/// Builds `pipeline` and writes everything it produces to `target`.
///
/// `dir` is what relative paths in the VPL resolve against, as everywhere else.
///
/// **Its own runtime**, not the server's. The events on a shared bus would arrive mixed with every
/// preview the window builds while this runs, and a job's log has to be that job's. The cost is
/// re-opening the sources, which a full write does anyway.
pub async fn write(
	handle: &JobHandle,
	pipeline: VPLPipeline,
	dir: &Path,
	target: &Path,
	bounds: Bounds,
	compression: Compression,
) -> Result<()> {
	anyhow::ensure!(
		is_writable(target),
		"cannot write {}: Studio writes {}",
		target.display(),
		WRITABLE.join(", ")
	);

	// `silent_progress`, because the default renders an ANSI progress bar to stdout - correct for
	// the CLI this library also serves, and in a desktop application it is escape codes written into
	// a log nobody is watching. The progress still arrives; it arrives on the event bus, which is
	// where `forward_events` is listening.
	let runtime = versatiles::runtime::create_runtime_builder()
		.silent_progress(true)
		.build();
	forward_events(&runtime, handle);

	let pipeline = bounded(pipeline, bounds)?;

	handle.working("building the pipeline");
	let source = crate::preview::build(&runtime, pipeline, dir)
		.await
		.context("building the pipeline")?;
	// Before the pyramid is read and before anything is written, so every number below and the bytes
	// on disk are all about the same tiles.
	let source = encoded(source, compression).await?;

	// Reading the pyramid is bounds arithmetic, not a traversal, so this costs nothing - and it
	// happens before anything is opened for writing, which is the whole point.
	let pyramid = source.tile_pyramid().await.context("reading the tile pyramid")?;
	let tiles = writable_export(&pyramid, bounds)?;
	handle.log(format!(
		"{tiles} tiles, zoom {}-{}",
		pyramid.level_min().unwrap_or(0),
		pyramid.level_max().unwrap_or(0)
	));

	// Written beside the target and renamed on success, so a cancelled or failed export never
	// leaves a half-written file where a whole one used to be. The same reasoning as `Recents::save`
	// - and the same bug is available here, so the temporary name stays inside the target's own
	// directory rather than being `with_extension`ed onto it.
	let scratch = scratch_path(target);
	handle.log(format!("writing {}", target.display()));

	let outcome = runtime.write_to_path(source, &scratch).await;
	if let Err(error) = outcome {
		let _ = std::fs::remove_file(&scratch);
		return Err(error).context("writing the container");
	}

	// A job aborted mid-write leaves the scratch file, which is what the check below is for: by the
	// time we get here the write finished, so cancellation means the *result* is unwanted rather
	// than incomplete.
	if handle.is_cancelled() {
		let _ = std::fs::remove_file(&scratch);
		return Ok(());
	}

	put_in_place(&scratch, target, runtime.error_count())?;
	handle.log(format!("wrote {}", describe_size(target)));
	Ok(())
}

/// Moves the written container to where it was asked for, if every tile made it into it.
///
/// **`Ok` from the writer does not mean complete.** versatiles-rs leaves out a tile it cannot read,
/// counts it and goes on, and only the count says so: a server that dropped out for a minute gave a
/// map with holes, reported as finished and put in place of the whole one it was to update.
///
/// What was written is kept beside the target instead: it can be hours of work, and with one bad tile
/// in a million it may well be good enough. Whether it is, is for the person to say.
fn put_in_place(scratch: &Path, target: &Path, errors: usize) -> Result<()> {
	if errors == 0 {
		return std::fs::rename(scratch, target)
			.with_context(|| format!("moving the finished container into {}", target.display()));
	}
	let incomplete = marked(target, ".incomplete");
	std::fs::rename(scratch, &incomplete)
		.with_context(|| format!("moving the incomplete container into {}", incomplete.display()))?;
	anyhow::bail!(
		"{errors} {} while reading the tiles, so some are missing. What could be written is in {}; {} was not touched. \
		 The errors are in this job's log.",
		if errors == 1 { "error" } else { "errors" },
		incomplete.display(),
		target.display()
	)
}

/// Where the container is assembled before it replaces the target.
///
/// Two constraints, and they pull in different directions:
///
/// * **In the target's own directory**, so the rename is on one filesystem. A cross-device rename
///   fails, and falling back to a copy would double the time on a file that can be tens of
///   gigabytes.
/// * **Keeping the target's extension last.** The writer chooses its format from the extension, so
///   `berlin.versatiles.writing` is not a `.versatiles` being written - it is an unknown format, and
///   the write fails before it starts. The marker goes in the middle instead.
fn scratch_path(target: &Path) -> PathBuf {
	marked(target, ".writing")
}

/// `target` with a marker before its extension: `berlin.writing.versatiles`.
fn marked(target: &Path, marker: &str) -> PathBuf {
	let stem = target.file_stem().unwrap_or_else(|| std::ffi::OsStr::new("export"));
	let mut scratch = stem.to_os_string();
	scratch.push(marker);
	if let Some(extension) = target.extension() {
		scratch.push(".");
		scratch.push(extension);
	}
	target.with_file_name(scratch)
}

/// Pipes the runtime's own events into the job's progress and log.
///
/// Progress arrives as a position and a total from whichever writer is running, which is the number
/// that means something - tiles written of tiles to write, counted by the thing writing them.
fn forward_events(runtime: &TilesRuntime, handle: &JobHandle) {
	// The handle's reporting half, so the listener does not need the job's cancellation state.
	let sink = handle.reporter();
	runtime.events().subscribe(move |event| match event {
		// Forwarded as counts, not as a fraction: the runner turns successive counts into a speed
		// and an ETA, and dividing here would throw away the only numbers that can say how fast
		// this is going. `counted` handles a total of zero as "cannot say".
		Event::Progress { data } => sink.counted(data.position, data.total, data.message.clone()),
		Event::Step { message } => sink.working(message.clone()),
		Event::Warning { message } => sink.log(format!("warning: {message}")),
		Event::Error { message } => sink.log(format!("error: {message}")),
		// Log events are the library's own tracing, at every level down to trace. Forwarding them
		// would bury the few lines a person needs in thousands they do not.
		Event::Log { .. } => {}
	});
}

/// The written file's size, for the log line that says it worked.
fn describe_size(path: &Path) -> String {
	let Ok(metadata) = std::fs::metadata(path) else {
		return path.display().to_string();
	};
	#[allow(clippy::cast_precision_loss)]
	let mb = metadata.len() as f64 / 1_048_576.0;
	format!("{} ({mb:.1} MB)", path.display())
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::jobs::{CancelToken, JobEvent};
	use crate::vpl::Document;
	use std::sync::{Arc, Mutex};

	fn job() -> (JobHandle, Arc<Mutex<Vec<JobEvent>>>) {
		let events = Arc::new(Mutex::new(Vec::new()));
		let sink_events = Arc::clone(&events);
		let handle = JobHandle::new(
			1,
			Arc::new(move |e| sink_events.lock().unwrap().push(e)),
			CancelToken::new(),
		);
		(handle, events)
	}

	/// Every test writes with an explicit zoom bound.
	///
	/// `from_debug` declares a *complete* pyramid to level 30 - 10^18 tiles - so an unbounded write
	/// of it does not finish, it exhausts the machine's memory. This is not caution; it is the bug
	/// that made this constant exist, found by running the tests without it.
	/// Every write in these tests is bounded, because an unbounded one is a complete pyramid: the
	/// first version of this file wrote `from_debug` to disk and took the machine with it.
	const TEST_BOUNDS: Bounds = Bounds {
		bbox: None,
		min_zoom: None,
		max_zoom: Some(3),
	};

	#[test]
	fn only_the_formats_studio_offers_are_writable() {
		assert!(is_writable(Path::new("out.versatiles")));
		assert!(is_writable(Path::new("out.mbtiles")));
		assert!(is_writable(Path::new("out.pmtiles")));
		// Case is the filesystem's business, not the user's.
		assert!(is_writable(Path::new("OUT.MBTiles")));

		assert!(!is_writable(Path::new("out.geojson")));
		assert!(!is_writable(Path::new("out")));
		assert!(
			!is_writable(Path::new("out.tar")),
			"a tar is a way to serve, not a file to hand over"
		);
	}

	/// Every format the save dialog offers has to actually be writable - a list naming one the
	/// registry does not know would fail after opening every source, which on a real export is
	/// minutes in.
	///
	/// A plain raster source, deliberately: **whether a write succeeds is a property of the pair,
	/// not of the extension.** `raster_overview` produces a depth-first traversal that PMTiles
	/// cannot consume, and MBTiles takes gzipped pbf where a pipeline emits uncompressed mvt. That
	/// is upstream's business to report and ours to report *well* - see
	/// `a_format_a_pipeline_cannot_produce_fails_with_a_reason`.
	#[tokio::test]
	async fn every_offered_format_can_be_written() -> Result<()> {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png")?;

		for extension in WRITABLE {
			let target = crate::testing::path(&format!("offered.{extension}"));
			write(
				&handle,
				document.to_pipeline(),
				Path::new("."),
				&target,
				TEST_BOUNDS,
				Compression::Source,
			)
			.await?;
			assert!(target.exists(), "{extension} was not written");
			assert!(std::fs::metadata(&target)?.len() > 0, "{extension} is empty");
		}
		Ok(())
	}

	/// What is written has to be readable, or "export" means "produce a file" rather than "produce
	/// tiles" - and the difference only shows up in someone else's hands.
	#[tokio::test]
	async fn what_is_written_reads_back_as_the_same_tiles() -> Result<()> {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png | raster_overview level=2")?;
		let target = crate::testing::path("roundtrip.versatiles");

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await?;

		let runtime = versatiles::runtime::create_runtime();
		let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
		let info = crate::analysis::describe(&written, "written").await?;
		assert_eq!(info.tile_format, "png");
		assert_eq!(info.container, "versatiles");
		assert!(info.max_zoom >= info.min_zoom);

		Ok(())
	}

	/// An unknown extension is refused before any work happens, rather than after the sources are
	/// open.
	#[tokio::test]
	async fn an_unwritable_extension_is_refused_immediately() {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png").unwrap();
		let target = crate::testing::path("nope.geojson");

		let error = write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await
		.unwrap_err();
		assert!(
			format!("{error:#}").contains("versatiles, mbtiles, pmtiles"),
			"{error:#}"
		);
		assert!(!target.exists());
	}

	/// A failed export must not destroy the file it was replacing. Writing in place would, and this
	/// is the case that proves it does not.
	#[tokio::test]
	async fn a_failed_write_leaves_the_previous_file_untouched() -> Result<()> {
		let (handle, _) = job();
		let target = crate::testing::path("previous.versatiles");
		std::fs::write(&target, b"the file that was already there")?;

		// A pipeline that fails on open: `from_container` pointed at nothing. Built through
		// `read_node` rather than written out, because a bare path with slashes in it is not valid
		// VPL - quoting is the core's job everywhere else and it is the core's job here too.
		let vpl = crate::vpl::read_node("from_container", "/nowhere/absent.versatiles");
		let document = Document::parse(&vpl)?;
		let result = write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await;

		assert!(result.is_err(), "this pipeline should not have written anything");
		assert_eq!(
			std::fs::read(&target)?,
			b"the file that was already there",
			"a failed export overwrote the file it was replacing"
		);
		assert!(!scratch_path(&target).exists(), "the half-written file was left behind");

		Ok(())
	}

	/// The scratch file has to be a sibling: a rename across filesystems fails, and the temporary
	/// directory is routinely on a different one.
	/// A container with holes never replaces a whole one, and is not thrown away either.
	#[test]
	fn an_export_that_lost_tiles_fails_and_leaves_the_old_file() {
		let dir = crate::testing::dir("written");
		let target = dir.join("berlin.versatiles");
		let scratch = scratch_path(&target);
		std::fs::write(&target, "old").unwrap();
		std::fs::write(&scratch, "holes").unwrap();

		let error = put_in_place(&scratch, &target, 3).unwrap_err().to_string();
		assert!(
			error.contains("3 errors") && error.contains("berlin.incomplete.versatiles"),
			"{error}"
		);
		assert_eq!(std::fs::read_to_string(&target).unwrap(), "old");
		assert_eq!(
			std::fs::read_to_string(dir.join("berlin.incomplete.versatiles")).unwrap(),
			"holes"
		);

		std::fs::write(&scratch, "new").unwrap();
		put_in_place(&scratch, &target, 0).unwrap();
		assert_eq!(std::fs::read_to_string(&target).unwrap(), "new");
	}

	#[test]
	fn the_scratch_file_is_beside_its_target() {
		let target = Path::new("/data/tiles/berlin.versatiles");
		let scratch = scratch_path(target);
		assert_eq!(scratch.parent(), target.parent());
		assert_ne!(scratch, target.to_path_buf());
		assert_eq!(
			scratch.file_name().unwrap(),
			"berlin.writing.versatiles",
			"the extension has to stay last - the writer picks its format from it"
		);
	}

	/// Not every pipeline can produce every format, and the reason has to survive to the caller -
	/// a job that says only "failed" leaves someone guessing at a container format.
	#[tokio::test]
	async fn a_format_a_pipeline_cannot_produce_fails_with_a_reason() {
		let (handle, _) = job();
		// AVIF is a format MBTiles has no column for. It used to be uncompressed `pbf` here, until
		// versatiles-rs 4.9 taught the writer to recompress vector tiles rather than refuse them -
		// so that pair stopped being a refusal, and the test moved to one that still is.
		let document = Document::parse("from_debug format=avif").unwrap();
		let target = crate::testing::path("mismatch.mbtiles");

		let error = write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await
		.unwrap_err();
		let message = format!("{error:#}");
		assert!(message.contains("MBTiles cannot store"), "{message}");
		assert!(!target.exists(), "a refused format left a file behind");
	}

	/// **The compression reaches the file**, which is the whole of the feature: read the container
	/// back and ask it what it holds.
	///
	/// `versatiles` rather than the other two, because it is the format that stores whatever it is
	/// given - MBTiles fixes its encoding per tile format, which is the next test.
	#[tokio::test]
	async fn the_chosen_compression_is_what_the_file_holds() -> Result<()> {
		let runtime = versatiles::runtime::create_runtime_builder()
			.silent_progress(true)
			.build();

		for (chosen, expected) in [
			// Upstream spells this one "none" when it names it.
			(Compression::Uncompressed, "none"),
			(Compression::Gzip, "gzip"),
			(Compression::Brotli, "brotli"),
			(Compression::Zstd, "zstd"),
		] {
			let (handle, _) = job();
			let document = Document::parse("from_debug format=pbf")?;
			let target = crate::testing::path(&format!("encoded-{expected}.versatiles"));

			write(
				&handle,
				document.to_pipeline(),
				Path::new("."),
				&target,
				TEST_BOUNDS,
				chosen,
			)
			.await?;

			let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
			let info = crate::analysis::describe(&written, "written").await?;
			assert_eq!(info.tile_compression, expected, "asked for {chosen:?}");
			assert_eq!(info.tile_format, "mvt", "re-encoding must not change the format");
		}
		Ok(())
	}

	/// `Source` is the default and has to stay a no-op, or every export that never asked for anything
	/// would quietly start re-encoding.
	#[tokio::test]
	async fn keeping_the_source_encoding_writes_what_the_pipeline_produced() -> Result<()> {
		let runtime = versatiles::runtime::create_runtime_builder()
			.silent_progress(true)
			.build();
		let (handle, _) = job();
		let document = Document::parse("from_debug format=pbf")?;
		let target = crate::testing::path("encoded-source.versatiles");

		let produced = crate::preview::build(&runtime, document.to_pipeline(), Path::new(".")).await?;
		let before = crate::analysis::describe(&produced, "pipeline").await?;

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await?;

		let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
		let after = crate::analysis::describe(&written, "written").await?;
		assert_eq!(after.tile_compression, before.tile_compression);
		Ok(())
	}

	/// **MBTiles stores one encoding per tile format** and re-encodes whatever it is handed, so a
	/// choice it will overrule must not be offered - which is what the dialog's disabled picker is
	/// for. Pinned here because the reason lives in upstream's writer, where a Studio test is the
	/// only thing that would notice it changing.
	#[tokio::test]
	async fn mbtiles_writes_its_own_encoding_whatever_was_asked_for() -> Result<()> {
		let runtime = versatiles::runtime::create_runtime_builder()
			.silent_progress(true)
			.build();
		let (handle, _) = job();
		let document = Document::parse("from_debug format=pbf")?;
		let target = crate::testing::path("encoded.mbtiles");

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Brotli,
		)
		.await?;

		let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
		let info = crate::analysis::describe(&written, "written").await?;
		assert_eq!(
			info.tile_compression, "gzip",
			"MBTiles stores mvt as gzipped pbf regardless of what was asked for"
		);
		Ok(())
	}

	/// The estimate measures sizes, and a size is a property of an encoding - so the two have to be
	/// looking at the same file. Brotli is smaller than uncompressed for the same tiles, and the
	/// estimate has to say so or it is describing a file nobody will have.
	#[tokio::test]
	async fn the_estimate_follows_the_chosen_compression() -> Result<()> {
		let document = Document::parse("from_debug format=pbf")?;
		let at = async |compression| {
			crate::estimate::estimate(document.to_pipeline(), Path::new("."), TEST_BOUNDS, compression).await
		};

		let plain = at(Compression::Uncompressed).await?;
		let squeezed = at(Compression::Brotli).await?;

		assert_eq!(plain.tiles, squeezed.tiles, "the same tiles either way");
		assert!(
			squeezed.bytes < plain.bytes,
			"brotli should estimate smaller than uncompressed: {} vs {}",
			squeezed.bytes,
			plain.bytes
		);
		Ok(())
	}

	/// The bug that cost a machine: `from_debug` declares a complete pyramid to level 30, and an
	/// unbounded write of it consumes every byte of memory the system has. Refused up front, with
	/// the count and the way out, rather than started and discovered.
	#[tokio::test]
	async fn an_unbounded_pyramid_is_refused_before_anything_is_written() {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png").unwrap();
		let target = crate::testing::path("unbounded.versatiles");

		let error = write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			Bounds::default(),
			Compression::Source,
		)
		.await
		.unwrap_err();
		let message = format!("{error:#}");
		assert!(message.contains("cannot be written"), "{message}");
		assert!(message.contains("Set a maximum zoom"), "{message}");
		assert!(!target.exists(), "nothing should have been written");
		assert!(!scratch_path(&target).exists());
	}

	/// **The other end of the same refusal**, and the bug it fixes: a source that exists only at one
	/// zoom, bounded to a range below it. The `filter` clips the pyramid to nothing, `count_tiles()`
	/// answers 0 rather than failing, and the write used to get all the way to the versatiles writer
	/// before dying on `zoom_range[0] (5) must be <= zoom_range[1] (3)` - a sentence about a file
	/// header, for someone who typed a number into a zoom field.
	///
	/// `from_debug` cannot produce this: it declares every level, so nothing bounds it away. The
	/// GeoTIFF is the fixture because it is genuinely one level deep, which is the shape that breaks.
	#[tokio::test]
	async fn a_zoom_range_the_source_does_not_reach_is_refused_before_anything_is_written() {
		let (handle, _) = job();
		let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../testdata");
		let document = Document::parse(r#"from_gdal_raster filename="bluemarble.png""#).unwrap();
		let target = crate::testing::path("out-of-range.versatiles");

		// The fixture is at zoom 5 and nowhere else, so zoom 0-3 selects none of it.
		let bounds = Bounds {
			bbox: None,
			min_zoom: None,
			max_zoom: Some(3),
		};
		let error = write(
			&handle,
			document.to_pipeline(),
			&dir,
			&target,
			bounds,
			Compression::Source,
		)
		.await
		.unwrap_err();

		let message = format!("{error:#}");
		assert!(message.contains("would write no tiles"), "{message}");
		assert!(
			message.contains("zoom 3 and below"),
			"the refusal names what was asked for: {message}"
		);
		assert!(
			!message.contains("zoom_range"),
			"the writer's own words should never reach the user: {message}"
		);
		assert!(!target.exists(), "nothing should have been written");
		assert!(!scratch_path(&target).exists(), "and no scratch file left behind");
	}

	/// A pipeline that produces nothing at all is a different problem with a different fix, so it
	/// does not get a message about bounds nobody set.
	///
	/// The emptiness is written into the VPL here rather than passed as bounds - the same zoom-5
	/// fixture clipped to zoom 3 by its own `filter`. So there is no form to correct, and the message
	/// must not invent one.
	#[tokio::test]
	async fn a_pipeline_that_produces_nothing_says_so_rather_than_blaming_the_bounds() {
		let (handle, _) = job();
		let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../testdata");
		let document = Document::parse(r#"from_gdal_raster filename="bluemarble.png" | filter level_max=3"#).unwrap();
		let target = crate::testing::path("empty-pipeline.versatiles");

		let error = write(
			&handle,
			document.to_pipeline(),
			&dir,
			&target,
			Bounds::default(),
			Compression::Source,
		)
		.await
		.unwrap_err();

		let message = format!("{error:#}");
		assert!(message.contains("produces no tiles"), "{message}");
		assert!(!target.exists());
	}

	/// The estimate keeps answering zero, which is what the dialog shows while the crop is still
	/// being dragged - the distinction that keeps this refusal off the live path.
	#[tokio::test]
	async fn the_same_bounds_still_estimate_as_zero_rather_than_failing() {
		let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../testdata");
		let document = Document::parse(r#"from_gdal_raster filename="bluemarble.png""#).unwrap();
		let bounds = Bounds {
			bbox: None,
			min_zoom: None,
			max_zoom: Some(3),
		};

		let estimate = crate::estimate::estimate(document.to_pipeline(), &dir, bounds, Compression::Source)
			.await
			.expect("an estimate of nothing is an answer, not a failure");
		assert_eq!(estimate.tiles, 0);
		assert_eq!(estimate.bytes, 0);
	}

	/// The words the refusal uses for each combination of fields, since they are what makes it
	/// actionable - and only the fields that were set are named.
	#[test]
	fn the_refusal_names_the_fields_that_were_set() {
		let at = |min, max, bbox| Bounds {
			bbox,
			min_zoom: min,
			max_zoom: max,
		};
		let area = Some([1.0, 2.0, 3.0, 4.0]);

		assert_eq!(at(Some(4), Some(6), None).narrowing().as_deref(), Some("zoom 4 to 6"));
		assert_eq!(at(Some(4), None, None).narrowing().as_deref(), Some("zoom 4 and above"));
		assert_eq!(at(None, Some(6), None).narrowing().as_deref(), Some("zoom 6 and below"));
		assert_eq!(at(None, None, area).narrowing().as_deref(), Some("the chosen area"));
		assert_eq!(
			at(Some(4), Some(6), area).narrowing().as_deref(),
			Some("zoom 4 to 6 and the chosen area")
		);
		assert_eq!(
			Bounds::default().narrowing(),
			None,
			"nothing was narrowed, so nothing is named"
		);
	}

	#[test]
	fn bounds_that_narrow_nothing_produce_no_filter() {
		assert_eq!(Bounds::default().clause().unwrap(), None);
	}

	#[test]
	fn each_bound_becomes_one_filter_parameter() {
		let clause = Bounds {
			bbox: Some([13.0, 52.3, 13.8, 52.7]),
			min_zoom: Some(2),
			max_zoom: Some(14),
		}
		.clause()
		.unwrap();

		assert_eq!(
			clause.as_deref(),
			Some("bbox=[13,52.3,13.8,52.7] level_min=2 level_max=14")
		);
	}

	/// The clause is appended to VPL text, so a value that cannot be written as a number would
	/// surface as a parse error about syntax - an answer about the wrong thing for someone who
	/// typed into a form.
	#[test]
	fn a_bounding_box_that_is_not_one_is_refused_with_its_own_words() {
		let nan = Bounds {
			bbox: Some([f64::NAN, 0.0, 1.0, 1.0]),
			..Bounds::default()
		};
		assert!(format!("{:#}", nan.clause().unwrap_err()).contains("four numbers"));

		let inside_out = Bounds {
			bbox: Some([10.0, 0.0, 5.0, 1.0]),
			..Bounds::default()
		};
		let message = format!("{:#}", inside_out.clause().unwrap_err());
		assert!(message.contains("west edge"), "{message}");

		let upside_down = Bounds {
			bbox: Some([0.0, 10.0, 1.0, 5.0]),
			..Bounds::default()
		};
		assert!(format!("{:#}", upside_down.clause().unwrap_err()).contains("south edge"));
	}

	#[test]
	fn an_empty_zoom_range_is_refused_rather_than_written_as_nothing() {
		let backwards = Bounds {
			min_zoom: Some(9),
			max_zoom: Some(3),
			..Bounds::default()
		};
		let message = format!("{:#}", backwards.clause().unwrap_err());
		assert!(message.contains("minimum is above the maximum"), "{message}");
	}

	/// The box has to reach the *file*, for the same reason the zoom bound does.
	///
	/// Asserted as "contains the request, and is far smaller than the world" rather than as exact
	/// numbers: a container's extent covers whole *tiles*, so the grid rounds the request outward -
	/// 13.0..13.8 comes back as 11.25..16.875 at zoom 6. Pinning the snapped figures would be
	/// pinning the tile grid, and would break on any change of zoom.
	#[tokio::test]
	async fn a_bounding_box_reaches_what_is_written() -> Result<()> {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png")?;
		let target = crate::testing::path("boxed.versatiles");

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			Bounds {
				bbox: Some([13.0, 52.3, 13.8, 52.7]),
				min_zoom: None,
				max_zoom: Some(6),
			},
			Compression::Source,
		)
		.await?;

		let runtime = versatiles::runtime::create_runtime();
		let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
		let info = crate::analysis::describe(&written, "written").await?;
		let [west, south, east, north] = info.bbox.expect("a written container knows its extent");

		assert!(
			west <= 13.0 && east >= 13.8,
			"the written extent must contain what was asked for: {west}..{east}"
		);
		assert!(
			south <= 52.3 && north >= 52.7,
			"the written extent must contain what was asked for: {south}..{north}"
		);
		assert!(
			east - west < 30.0,
			"longitude was not narrowed at all: {west}..{east} of a 360-degree world"
		);
		assert!(
			north - south < 30.0,
			"latitude was not narrowed at all: {south}..{north}"
		);
		Ok(())
	}

	/// And the way out works: the same pipeline, bounded, writes.
	#[tokio::test]
	async fn a_zoom_bound_makes_the_same_pipeline_writable() -> Result<()> {
		let (handle, _) = job();
		let document = Document::parse("from_debug format=png")?;
		let target = crate::testing::path("bounded.versatiles");

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			Bounds {
				max_zoom: Some(2),
				..Bounds::default()
			},
			Compression::Source,
		)
		.await?;

		// The bound has to reach the *file*, not just the check - a pyramid clamped only for
		// counting would refuse an unbounded export and then write one anyway.
		let runtime = versatiles::runtime::create_runtime();
		let written = runtime.reader_from_str(&target.to_string_lossy()).await?;
		let info = crate::analysis::describe(&written, "written").await?;
		assert_eq!(info.max_zoom, 2, "the written container ignored the zoom bound");

		Ok(())
	}

	/// Progress is the writer's own count, so the job says something a person can act on rather
	/// than a spinner.
	#[tokio::test]
	async fn the_writers_progress_reaches_the_job() -> Result<()> {
		let (handle, events) = job();
		let document = Document::parse("from_debug format=png | raster_overview level=2")?;
		let target = crate::testing::path("progress.versatiles");

		write(
			&handle,
			document.to_pipeline(),
			Path::new("."),
			&target,
			TEST_BOUNDS,
			Compression::Source,
		)
		.await?;

		let events = events.lock().unwrap();
		let measured = events
			.iter()
			.filter(|event| matches!(event, JobEvent::Progress { fraction: Some(_), .. }))
			.count();
		assert!(
			measured > 0,
			"no measured progress arrived from the writer: {:?}",
			events.iter().take(8).collect::<Vec<_>>()
		);
		Ok(())
	}
}
