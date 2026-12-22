//! Installing and removing font families (G7, S4.1).
//!
//! The bundled tier covers Latin and ships in the binary (S0.6); everything else is 8-48 MB that
//! most projects never need, so it is fetched when someone asks for it and can be removed again.

use crate::state::AppState;
use studio_core::assets::{Coverage, Face, Family};
use studio_core::jobs::{JobId, Lane};
use tauri::{AppHandle, State};

/// Every family this build offers, and whether it is installed.
#[tauri::command]
#[specta::specta]
pub async fn font_families(state: State<'_, AppState>) -> Result<Vec<Family>, String> {
	studio_core::assets::families(&state.asset_dir).map_err(|error| format!("{error:#}"))
}

/// Downloads a family and mounts it, as a job.
///
/// **`Queued`, like an export** ([Q27]): 48 MB is minutes on a slow line, it is something you start
/// and walk away from, and two at once would only make both slower. Returning the job rather than
/// the result is what lets the bar show progress and offer to cancel.
///
/// The mount happens here rather than at the next start, because a font someone just installed and
/// cannot use until they restart is a font they will think failed to install.
///
/// [Q27]: ../../../docs/decisions.md
#[tauri::command]
#[specta::specta]
pub async fn install_font(
	app: AppHandle,
	window: tauri::Window,
	state: State<'_, AppState>,
	id: String,
) -> Result<JobId, String> {
	let dir = state.asset_dir.clone();
	// **Reported in the window that asked**, even though a font is the application's rather than any
	// project's (S7.3): the bar that should say how the download is going is the one belonging to
	// the dialog it was started from.
	Ok(state.jobs.submit(
		format!("Installing {id}"),
		Lane::Queued,
		window.label(),
		move |handle| async move {
			studio_core::assets::install(&handle, &id, &dir).await?;
			crate::assets::fonts_changed(&app).await?;
			handle.log(format!("{id} is ready to use"));
			Ok(())
		},
	))
}

/// Converts someone's own font files, as a job (D9, #59). Answers with the variable fonts among them, of
/// which only the default instance is converted.
///
/// **Read before the job starts**, so a file that is no font, or one named like a family to download, is
/// refused in the dialog it was chosen in.
#[tauri::command]
#[specta::specta]
pub async fn add_fonts(
	app: AppHandle,
	window: tauri::Window,
	state: State<'_, AppState>,
	paths: Vec<std::path::PathBuf>,
) -> Result<Vec<String>, String> {
	let sources = tauri::async_runtime::spawn_blocking(move || studio_core::glyphs::read(&paths))
		.await
		.map_err(|error| format!("{error}"))?
		.map_err(|error| format!("{error:#}"))?;
	let variable = sources.variable.clone();
	let dir = state.asset_dir.clone();
	state.jobs.submit(
		sources.label(),
		Lane::Queued,
		window.label(),
		move |handle| async move {
			// In a task of its own, because cancelling drops this one - and the faces finished before that
			// are installed, and have to be served.
			tauri::async_runtime::spawn(async move {
				let converted =
					tauri::async_runtime::spawn_blocking(move || studio_core::glyphs::convert(&handle, &sources, &dir))
						.await;
				crate::assets::fonts_changed(&app).await?;
				converted?
			})
			.await?
		},
	);
	Ok(variable)
}

/// The faces of one installed font and the characters each has, for a closer look at it (#62).
#[tauri::command]
#[specta::specta]
pub async fn font_coverage(state: State<'_, AppState>, id: String) -> Result<Vec<Coverage>, String> {
	let dir = state.asset_dir.clone();
	tauri::async_runtime::spawn_blocking(move || studio_core::assets::coverage(&dir, &id))
		.await
		.map_err(|error| format!("{error}"))?
		.map_err(|error| format!("{error:#}"))
}

/// Writes installed fonts as one file, to be hosted elsewhere (#61): a `.tar.gz` or a `.zip`, whichever
/// `target` is named.
///
/// **On a blocking thread**: a family is up to 77 MB of glyphs to pack.
#[tauri::command]
#[specta::specta]
pub async fn export_fonts(
	state: State<'_, AppState>,
	ids: Vec<String>,
	target: std::path::PathBuf,
) -> Result<(), String> {
	let dir = state.asset_dir.clone();
	tauri::async_runtime::spawn_blocking(move || studio_core::font_export::export(&dir, &ids, &target))
		.await
		.map_err(|error| format!("{error}"))?
		.map_err(|error| format!("{error:#}"))
}

/// Removes a family, and stops serving it. Reports whether one was there.
#[tauri::command]
#[specta::specta]
pub async fn remove_font(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<bool, String> {
	let removed = studio_core::assets::remove(&state.asset_dir, &id).map_err(|error| format!("{error:#}"))?;
	if removed {
		crate::assets::fonts_changed(&app)
			.await
			.map_err(|error| format!("{error:#}"))?;
	}
	Ok(removed)
}

/// Every face a label can be drawn in: the installed families' and the bundled tier's (#58).
///
/// **On a blocking thread**: it reads through every archive to find the list in it.
#[tauri::command]
#[specta::specta]
pub async fn font_faces(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<Face>, String> {
	let bundled = crate::assets::resource_dir(&app)
		.map_err(|error| format!("{error:#}"))?
		.join("glyphs.tar.gz");
	let archives = studio_core::assets::glyph_archives(&state.asset_dir, bundled);
	tauri::async_runtime::spawn_blocking(move || studio_core::assets::faces(&archives))
		.await
		.map_err(|error| format!("{error}"))
}
