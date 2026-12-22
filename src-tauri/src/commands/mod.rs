//! Control plane - `#[tauri::command]` bindings over `studio-core`.
//!
//! These stay thin: no application logic, only translation. Tile bytes never travel here - they go
//! over the embedded server's HTTP, because Tauri serialises command returns as JSON and its own
//! docs warn that is slow for large payloads (Q3).

pub mod analysis;
pub mod assets;
pub mod browse;
pub mod diagnostics;
pub mod export;
pub mod jobs;
pub mod layout;
pub mod project;
pub mod sources;
pub mod style;
pub mod views;
pub mod vpl;

use crate::state::AppState;
use tauri::{AppHandle, Manager, State};

/// Smoke-test command proving the IPC boundary is wired.
#[tauri::command]
#[specta::specta]
pub fn app_version() -> &'static str {
	env!("CARGO_PKG_VERSION")
}

/// Base URL of the embedded server, for MapLibre to fetch tiles from.
///
/// The webview learns the port this way rather than assuming one, because the server binds an
/// ephemeral port (see `studio_core::server`).
#[tauri::command]
#[specta::specta]
pub async fn server_base_url(state: State<'_, AppState>) -> Result<String, String> {
	let server = state.server.lock().await;
	Ok(server.base_url())
}

/// Redraws the menu for this window (S7.8).
///
/// **Called when what the menu should offer changes** - the first graph appearing, the last one
/// going - because a menu is not reactive and the moment Save becomes possible is not a moment the
/// shell can see. What it *reads* is the core: this says "look again", not "here is the answer" - but
/// for `inspectable`, whether the selected source is drawn, which the core has no way to know.
///
/// A window that is not in front only has that noted: the menu is another window's then, and is redrawn
/// for this one when it comes to the front.
#[tauri::command]
#[specta::specta]
pub async fn refresh_menu(
	app: AppHandle,
	window: tauri::Window,
	state: State<'_, AppState>,
	inspectable: bool,
) -> Result<(), String> {
	{
		let mut windows = state.inspectable.lock().unwrap();
		if inspectable {
			windows.insert(window.label().to_string());
		} else {
			windows.remove(window.label());
		}
	}
	if !window.is_focused().unwrap_or(true) {
		return Ok(());
	}
	crate::menu::apply(&app, &state, window.label())
		.await
		.map_err(|error| format!("{error:#}"))
}

/// Opens a project window for `source`, hands it that path, and closes the window that asked.
///
/// **The launcher's whole gesture, as one command** ([S7.6](../../docs/history.md)). Three
/// steps that only make sense together: a launcher that opened a window and stayed would be a
/// launcher you have to dismiss, and one that closed before the window existed would be an
/// application with no windows for as long as a webview takes to boot.
///
/// **Queued before the window is built**, because a webview starts asynchronously and drains its
/// queue when it is ready - pushing afterwards would be racing the thing being handed to.
///
/// The path is not inspected here. A file, a directory holding a project, or a URL are all the same
/// to this: the window that receives it decides what it is, using the same code that already
/// answers that question for a double-clicked file.
#[tauri::command]
#[specta::specta]
pub fn open_in_new_window(app: AppHandle, window: tauri::Window, source: String) -> Result<(), String> {
	let label = crate::windows::next_label();
	app.state::<crate::opened::PendingOpen>().push_for(&label, [source]);

	if let Err(error) = crate::windows::open(&app, &label) {
		// Nothing will ever ask for it, and a queue that grew by one path per failed open would be
		// a leak nobody could see.
		app.state::<crate::opened::PendingOpen>().forget(&label);
		return Err(format!("{error:#}"));
	}

	// Last, and only once the window it hands off to exists.
	window.close().map_err(|error| format!("{error:#}"))
}

/// Opens a project window with nothing in it, and closes the one that asked.
///
/// **The fourth way in, and the only one that opens nothing** (S7.5). The other three hand a path
/// to the new window; this hands it no work, and the window it makes is the same window they make -
/// an empty workbench, where the Sources pane's own "new graph" is the next step.
///
/// Closing last, for the reason [`open_in_new_window`] gives: a launcher that opened a window and
/// stayed would be a launcher you have to dismiss.
#[tauri::command]
#[specta::specta]
pub fn open_empty_window(app: AppHandle, window: tauri::Window) -> Result<(), String> {
	crate::windows::open(&app, &crate::windows::next_label()).map_err(|error| format!("{error:#}"))?;
	window.close().map_err(|error| format!("{error:#}"))
}

/// Opens the launcher, or focuses the one already open (S7.5).
#[tauri::command]
#[specta::specta]
pub fn open_launcher(app: AppHandle) -> Result<(), String> {
	crate::windows::open_launcher(&app).map_err(|error| format!("{error:#}"))
}

/// Opens another window. One window per project ([Q16]) - this is what ⌘N does.
///
/// Each window gets its own webview process, so a crash takes one project down rather than all of
/// them. The label must be unique; the caller owns that.
///
/// [Q16]: ../../docs/decisions.md
#[tauri::command]
#[specta::specta]
pub fn open_window(app: AppHandle, label: String) -> Result<(), String> {
	crate::windows::open(&app, &label).map_err(|e| e.to_string())
}
