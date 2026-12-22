//! Locating the bundled asset tier (S0.6).
//!
//! Sprites and Latin glyphs ship as archives inside the installer and are mounted on the embedded
//! server, never unpacked ([Q9]). This module exists only because a bundled resource lives in a
//! different place in dev than in a packaged app.
//!
//! [Q9]: ../../docs/decisions.md

use anyhow::{Context, Result};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// Where `sprites.tar.gz` and `glyphs.tar.gz` are on this machine.
///
/// In a packaged app Tauri copies them next to the binary. In `tauri dev` there is no bundle, so
/// fall back to the source tree - which is also what makes a fresh clone work after
/// `npm run assets:fetch`.
pub fn resource_dir(app: &AppHandle) -> Result<PathBuf> {
	if let Ok(dir) = app.path().resource_dir() {
		let bundled = dir.join("resources");
		if bundled.join("glyphs.tar.gz").exists() {
			return Ok(bundled);
		}
		if dir.join("glyphs.tar.gz").exists() {
			return Ok(dir);
		}
	}

	let in_tree = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
	if in_tree.join("glyphs.tar.gz").exists() {
		return Ok(in_tree);
	}

	anyhow::bail!("bundled assets not found - run `npm run assets:fetch`")
}

/// The event that says another set of glyphs is served, so a map has to ask for its glyphs again.
pub const FONTS: &str = "studio://fonts";

/// Mounts the bundled tier on the embedded server.
///
/// Prefixes match what MapLibre asks for: `/assets/glyphs/{fontstack}/{range}.pbf` and
/// `/assets/sprites/base.json`.
pub async fn mount_bundled(app: &AppHandle, server: &mut studio_core::server::ServerManager) -> Result<()> {
	let dir = resource_dir(app)?;
	server
		.mount_glyphs(&[dir.join("glyphs.tar.gz")])
		.await
		.context("mounting bundled glyphs")?;
	server
		.mount_static(&dir.join("sprites.tar.gz"), "/assets/sprites")
		.await
		.context("mounting bundled sprites")?;
	Ok(())
}

/// Mounts every installed font family with the bundled tier behind them (G7, S4.1).
///
/// At start-up, and after every install or removal: a new family has to go before the bundled tier,
/// whose empty ranges would otherwise answer for it - see [`studio_core::assets::glyph_archives`].
pub async fn mount_fonts(
	app: &AppHandle,
	dir: &std::path::Path,
	server: &mut studio_core::server::ServerManager,
) -> Result<()> {
	let bundled = resource_dir(app)?.join("glyphs.tar.gz");
	server
		.mount_glyphs(&studio_core::assets::glyph_archives(dir, bundled))
		.await
}

/// Mounts the families again after one came or went, and tells every window.
///
/// To every window, since each map keeps the ranges it has - and whatever came of the mount, because a
/// map may have asked while there was nothing to answer.
pub async fn fonts_changed(app: &AppHandle) -> Result<()> {
	let state = tauri::Manager::state::<crate::state::AppState>(app);
	let mounted = mount_fonts(app, &state.asset_dir, &mut *state.server.lock().await).await;
	let _ = tauri::Emitter::emit(app, FONTS, ());
	mounted
}
