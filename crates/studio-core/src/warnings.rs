//! What versatiles-rs says while it works, kept with the session's problems (S6.8).
//!
//! The toolkit reads what it can and logs what it could not: rows of a CSV without a coordinate,
//! GeoJSON features without a location, a shapefile without a `.prj`. On the command line that is a
//! yellow line in the terminal. Studio had nothing listening, so a file came in with a part of it
//! missing and nothing anywhere said so.
//!
//! Read from the `log` crate rather than from a runtime's `EventBus`: the warnings are written with
//! `log::warn!`, and the bus carries them only to a runtime that was built to collect them.

use crate::diagnostics::{Diagnostics, Level, NewProblem, Origin};
use anyhow::Result;

/// Passes every warning and error of versatiles-rs on to `diagnostics`.
///
/// **Once per process**, which is all the `log` crate allows; a second call is an error.
pub fn listen(diagnostics: &Diagnostics) -> Result<()> {
	log::set_boxed_logger(Box::new(Listener {
		diagnostics: diagnostics.clone(),
	}))?;
	// The level is checked before a message is put together, so what is said below it costs nothing.
	log::set_max_level(log::LevelFilter::Warn);
	Ok(())
}

struct Listener {
	diagnostics: Diagnostics,
}

impl log::Log for Listener {
	/// The toolkit's own crates only. What a library under it has to say is about that library.
	fn enabled(&self, metadata: &log::Metadata) -> bool {
		metadata.level() <= log::Level::Warn && metadata.target().starts_with("versatiles")
	}

	fn log(&self, record: &log::Record) {
		if !self.enabled(record.metadata()) {
			return;
		}
		let text = record.args().to_string();
		if record.level() == log::Level::Warn && is_retry(&text) {
			return;
		}
		// Where in the toolkit it was said, for the issue this may end up in - and what tells one kind
		// of message from another.
		let place = format!("{}:{}", record.target(), record.line().unwrap_or_default());
		let (message, rest) = text.split_once('\n').unwrap_or((&text, ""));
		self.diagnostics.record_kind(
			NewProblem {
				level: if record.level() == log::Level::Error {
					Level::Error
				} else {
					Level::Warn
				},
				origin: Origin::Core,
				message: message.trim().to_string(),
				detail: Some(rest.trim_end().to_string()).filter(|rest| !rest.is_empty()),
			},
			&place,
		);
	}

	fn flush(&self) {}
}

/// Whether a warning announces another attempt.
///
/// Not a problem yet: the attempt may work, and one that is the last fails with an error of its own.
/// A slow connection would otherwise fill the list with requests that were answered in the end.
fn is_retry(text: &str) -> bool {
	["retrying", "will retry", "retryable", "retry attempt"]
		.iter()
		.any(|words| text.contains(words))
}

#[cfg(test)]
mod tests {
	use super::*;
	use log::Log;

	fn say(listener: &Listener, level: log::Level, target: &str, line: u32, text: &str) {
		listener.log(
			&log::Record::builder()
				.level(level)
				.target(target)
				.line(Some(line))
				.args(format_args!("{text}"))
				.build(),
		);
	}

	fn listener() -> Listener {
		Listener {
			diagnostics: Diagnostics::new(),
		}
	}

	#[test]
	fn a_warning_is_kept_with_where_it_was_said() {
		let listener = listener();
		let text = "send 500 for tile request: 1/2/3. Error:\nreading the tile\n  no such file\n";
		say(&listener, log::Level::Warn, "versatiles::server", 7, text);

		let held = listener.diagnostics.list();
		assert_eq!(held.len(), 1);
		assert_eq!(held[0].level, Level::Warn);
		assert_eq!(held[0].message, "send 500 for tile request: 1/2/3. Error:");
		assert_eq!(
			held[0].detail.as_deref(),
			Some("reading the tile\n  no such file\nversatiles::server:7")
		);
	}

	#[test]
	fn only_problems_of_the_toolkit_are_kept() {
		let listener = listener();
		say(&listener, log::Level::Info, "versatiles_core", 1, "opened it");
		say(&listener, log::Level::Warn, "html5ever", 1, "unexpected token");
		say(
			&listener,
			log::Level::Warn,
			"versatiles_core::io",
			1,
			"HTTP read from 'x': retrying (2/4)",
		);
		assert_eq!(listener.diagnostics.count(), 0);

		// The same words in an error are about attempts that are over.
		say(
			&listener,
			log::Level::Error,
			"versatiles_core::io",
			2,
			"stopped retrying",
		);
		assert_eq!(listener.diagnostics.list()[0].level, Level::Error);
	}
}
