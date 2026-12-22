//! Turning someone's own TTF and OTF files into glyphs a map can use (D9, [#59]).
//!
//! **The result is an archive like a downloaded one**, in the same directory, so serving, choosing,
//! removing and bundling a converted font are what they already were. Only its name differs:
//! [`assets::own_id`] marks it as someone's own.
//!
//! **One archive per face, not per family.** Adding a family's bold a week after its regular would
//! otherwise have to take the first archive apart, or lose what was in it.
//!
//! [#59]: https://github.com/versatiles-org/versatiles-studio/issues/59

use crate::assets;
use crate::jobs::JobHandle;
use anyhow::{Context, Result, bail, ensure};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use versatiles_glyphs::font::{FontManager, FontWrapper, build_font_families_json};
use versatiles_glyphs::render::Renderer;

/// How finely a glyph's distances are kept: what the `versatiles-fonts` releases are built with, so a
/// converted font is as sharp as a downloaded one, and compresses as well.
const SDF_STEP: u8 = 4;

/// Font files that have been read and may be converted.
pub struct Sources {
	faces: BTreeMap<String, FontWrapper>,
	/// The names of the variable fonts among them, of which only the default instance is converted.
	pub variable: Vec<String>,
}

impl Sources {
	/// What the job is called: the face, or how many there are.
	#[must_use]
	pub fn label(&self) -> String {
		match self.faces.keys().next() {
			Some(id) if self.faces.len() == 1 => format!("Converting {id}"),
			_ => format!("Converting {} fonts", self.faces.len()),
		}
	}
}

/// Reads font files, and refuses those that cannot be converted - before a job is started for them.
///
/// Files that name the same face are one font, as a family split by script is.
pub fn read(paths: &[PathBuf]) -> Result<Sources> {
	ensure!(!paths.is_empty(), "no font files were chosen");
	let mut manager = FontManager::new(true);
	for path in paths {
		let file = path.file_name().unwrap_or_default().to_string_lossy();
		manager
			.add_path(path)
			.with_context(|| format!("{file} cannot be read as a font"))?;
	}

	let pinned = assets::pinned()?;
	let mut variable = Vec::new();
	for (id, font) in &manager.fonts {
		let family = font.get_metadata()?.family.trim();
		ensure!(!family.is_empty(), "a font without a family name cannot be converted");
		ensure!(!font.get_codepoints().is_empty(), "{id} has no characters in it");
		// Two fonts of one name would be one name in `text-font`, and only one of them on the map.
		if pinned.iter().any(|asset| asset.id == slug(family)) {
			bail!("{family} is one of the families in this list - install it from there instead");
		}
		for path in font.files.iter().filter_map(|file| file.path.as_ref()) {
			if is_variable(&std::fs::read(path).with_context(|| format!("reading {}", path.display()))?) {
				variable.push(id.clone());
				break;
			}
		}
	}
	Ok(Sources {
		faces: manager.fonts,
		variable,
	})
}

/// Renders every face and installs it. **Blocks** - it is for a thread that may.
///
/// A face replaces an earlier conversion of itself, and nothing else.
pub fn convert(handle: &JobHandle, sources: &Sources, dir: &Path) -> Result<()> {
	convert_with(handle, sources, dir, &Renderer::new_precise().with_sdf_step(SDF_STEP)?)
}

fn convert_with(handle: &JobHandle, sources: &Sources, dir: &Path, renderer: &Renderer) -> Result<()> {
	std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
	let total = sources
		.faces
		.values()
		.map(|font| font.get_codepoints().len() as u64)
		.sum();
	let mut done = 0;

	for (id, font) in &sources.faces {
		if sources.variable.contains(id) {
			handle.log(format!(
				"{id} is a variable font: only its default instance is converted"
			));
		}
		let path = assets::archive_path(dir, &assets::own_id(id))?;
		let temp = path.with_extension("part");
		let written = write_face(&temp, id, font, renderer, |glyphs| {
			ensure!(!handle.is_cancelled(), "cancelled");
			done += glyphs;
			handle.counted(done, total, format!("converting {id}"));
			Ok(())
		})
		.and_then(|()| std::fs::rename(&temp, &path).with_context(|| format!("installing {}", path.display())));
		if written.is_err() {
			let _ = std::fs::remove_file(&temp);
		}
		written?;
	}
	Ok(())
}

/// Writes one face's archive, telling `rendered` about each range before it goes in.
fn write_face(
	path: &Path,
	id: &str,
	font: &FontWrapper,
	renderer: &Renderer,
	mut rendered: impl FnMut(u64) -> Result<()>,
) -> Result<()> {
	let file = std::fs::File::create(path).with_context(|| format!("writing {}", path.display()))?;
	let gzip = flate2::write::GzEncoder::new(std::io::BufWriter::new(file), flate2::Compression::default());
	let mut tar = tar::Builder::new(gzip);

	// First, because listing the faces reads an archive only as far as this.
	let list = build_font_families_json(std::iter::once((&id.to_string(), font)))?;
	append(&mut tar, "font_families.json", &list)?;
	for block in font.get_blocks() {
		let glyphs = block.render(renderer, true)?;
		rendered(block.len() as u64)?;
		append(&mut tar, &format!("{id}/{}", block.filename()), &glyphs)?;
	}

	tar.into_inner()
		.and_then(flate2::write::GzEncoder::finish)
		.and_then(|mut file| file.flush())
		.with_context(|| format!("writing {}", path.display()))
}

fn append(tar: &mut tar::Builder<impl Write>, name: &str, bytes: &[u8]) -> Result<()> {
	let mut header = tar::Header::new_gnu();
	header.set_size(bytes.len() as u64);
	header.set_mode(0o644);
	tar.append_data(&mut header, name, bytes)
		.with_context(|| format!("writing {name}"))
}

/// A family's name as `versatiles_glyphs` spells it in an id: `Noto Sans` is `noto_sans`.
fn slug(name: &str) -> String {
	name
		.to_lowercase()
		.split(|c: char| !c.is_alphanumeric())
		.filter(|part| !part.is_empty())
		.collect::<Vec<_>>()
		.join("_")
}

/// Whether a font has an `fvar` table, which is what makes it variable.
///
/// Read from the file's table directory: `versatiles_glyphs` knows, but only says so on stderr.
fn is_variable(font: &[u8]) -> bool {
	let Some(count) = font.get(4..6) else { return false };
	let count = usize::from(u16::from_be_bytes([count[0], count[1]]));
	font
		.get(12..)
		.unwrap_or_default()
		.as_chunks::<16>()
		.0
		.iter()
		.take(count)
		.any(|record| record.starts_with(b"fvar"))
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::jobs::CancelToken;
	use std::sync::Arc;

	/// A TrueType font with one glyph, a square, for `A` - built here, so no font's licence comes with
	/// the tests.
	fn font(family: &str, style: &str, variable: bool) -> Vec<u8> {
		let be = |values: &[i32]| -> Vec<u8> { values.iter().flat_map(|v| (*v as i16).to_be_bytes()).collect() };

		// One contour of four points on the curve, each a word delta from the last.
		let mut glyf = be(&[1, 100, 0, 600, 500, 3, 0]);
		glyf.extend([1, 1, 1, 1]);
		glyf.extend(be(&[100, 0, 500, 0, 0, 500, 0, -500]));
		let size = glyf.len() as i32;

		let mut head = be(&[1, 0, 1, 0, 0, 0, 0x5F0F, 0x3CF5, 0, 1000]);
		head.extend([0; 16]);
		head.extend(be(&[100, 0, 600, 500, 0, 8, 2, 0, 0]));
		let mut hhea = be(&[1, 0, 800, -200, 0, 700, 100, 100, 600, 1, 0, 0]);
		hhea.extend(be(&[0, 0, 0, 0, 0, 2]));
		let mut maxp = be(&[1, 0, 2, 4, 1]);
		maxp.extend([0; 22]);
		// Format 4: `A` to glyph 1, and the segment every such table ends with.
		let cmap = be(&[
			0, 1, 3, 1, 0, 12, 4, 32, 0, 4, 4, 1, 0, 0x41, -1, 0, 0x41, -1, -0x40, 1, 0, 0,
		]);

		let names = [
			(1, family.to_string()),
			(6, format!("{}-{style}", family.replace(' ', ""))),
		];
		let mut name = be(&[0, 2, 6 + 2 * 12]);
		let mut strings = Vec::new();
		for (id, text) in names {
			let text: Vec<u8> = text.encode_utf16().flat_map(u16::to_be_bytes).collect();
			name.extend(be(&[3, 1, 0x409, id, text.len() as i32, strings.len() as i32]));
			strings.extend(text);
		}
		name.extend(strings);

		let mut tables = vec![
			(b"cmap", cmap),
			(b"glyf", glyf),
			(b"head", head),
			(b"hhea", hhea),
			(b"hmtx", be(&[700, 0, 700, 100])),
			(b"loca", be(&[0, 0, size / 2])),
			(b"maxp", maxp),
			(b"name", name),
		];
		if variable {
			tables.insert(0, (b"fvar", be(&[1, 0, 16, 2, 0, 20, 0, 4])));
		}

		let mut out = be(&[1, 0, tables.len() as i32, 0, 0, 0]);
		let mut body = Vec::new();
		let start = 12 + 16 * tables.len();
		for (tag, mut data) in tables {
			out.extend(tag);
			out.extend([0; 4]);
			out.extend(((start + body.len()) as u32).to_be_bytes());
			out.extend((data.len() as u32).to_be_bytes());
			data.resize(data.len().next_multiple_of(4), 0);
			body.extend(data);
		}
		out.extend(body);
		out
	}

	fn file(family: &str, style: &str, variable: bool) -> PathBuf {
		let path = crate::testing::path(&format!("{family}-{style}.ttf"));
		std::fs::write(&path, font(family, style, variable)).unwrap();
		path
	}

	fn handle(cancel: CancelToken) -> JobHandle {
		JobHandle::new(1, Arc::new(|_| {}), cancel)
	}

	fn add(dir: &Path, path: PathBuf) {
		convert(&handle(CancelToken::new()), &read(&[path]).unwrap(), dir).unwrap();
	}

	fn refusal(paths: &[PathBuf]) -> String {
		format!("{:#}", read(paths).err().expect("it should be refused"))
	}

	/// What the issue asks of a converted font: chosen, served, bundled and removed like any other.
	#[tokio::test]
	async fn a_converted_font_is_listed_served_bundled_and_removed() {
		let dir = crate::testing::dir("glyphs-convert");
		add(&dir, file("Acme Sans", "Bold", false));

		let archives = assets::installed(&dir);
		let faces = assets::faces(&archives);
		assert_eq!(faces.len(), 1);
		assert_eq!(
			(faces[0].id.as_str(), faces[0].weight, faces[0].own),
			("acme_sans_bold", 700, true)
		);

		let mut server = crate::server::ServerManager::start().await.unwrap();
		server.mount_glyphs(&archives).await.unwrap();
		let url = format!("{}/assets/glyphs/acme_sans_bold/0-255.pbf", server.base_url());
		let answer = reqwest::get(url).await.unwrap();
		assert!(answer.status().is_success(), "{}", answer.status());
		assert!(
			answer.bytes().await.unwrap().len() > 200,
			"the range should have a glyph in it"
		);

		let sprites = dir.join("sprites.tar.gz");
		let gzip = flate2::write::GzEncoder::new(std::fs::File::create(&sprites).unwrap(), flate2::Compression::fast());
		tar::Builder::new(gzip).into_inner().unwrap().finish().unwrap();
		let bundle = crate::testing::path("bundle");
		let missing =
			crate::style::bundle::write(&bundle, false, "{}", &["acme_sans_bold".into()], &archives, &sprites).unwrap();
		assert!(missing.is_empty(), "{missing:?}");
		assert!(bundle.join("fonts/acme_sans_bold/0-255.pbf").exists());

		let row = assets::families(&dir)
			.unwrap()
			.into_iter()
			.find(|family| family.own)
			.unwrap();
		assert_eq!((row.name.as_str(), row.installed), ("acme_sans_bold", true));
		assert!(assets::remove(&dir, &row.id).unwrap());
		assert!(!assets::families(&dir).unwrap().iter().any(|family| family.own));
	}

	#[test]
	fn a_face_added_later_leaves_the_others_of_its_family() {
		let dir = crate::testing::dir("glyphs-later");
		add(&dir, file("Acme Sans", "Regular", false));
		add(&dir, file("Acme Sans", "Bold", false));
		let ids: Vec<_> = assets::faces(&assets::installed(&dir))
			.into_iter()
			.map(|face| face.id)
			.collect();
		assert_eq!(ids, ["acme_sans_bold", "acme_sans_regular"]);
	}

	#[test]
	fn a_family_that_can_be_downloaded_is_refused() {
		let error = refusal(&[file("Fira Sans", "Bold", false)]);
		assert!(error.contains("Fira Sans is one of the families"), "{error}");
	}

	#[test]
	fn a_variable_font_is_named() {
		assert!(read(&[file("Acme", "Regular", false)]).unwrap().variable.is_empty());
		assert_eq!(
			read(&[file("Acme", "Regular", true)]).unwrap().variable,
			["acme_regular"]
		);
	}

	#[test]
	fn a_file_that_is_no_font_is_refused_by_name() {
		let error = refusal(&[crate::testing::file("letter.ttf", "Dear Anna")]);
		assert!(error.starts_with("letter.ttf cannot be read as a font"), "{error}");
		assert!(!is_variable(b""));
	}

	#[test]
	fn a_cancelled_conversion_leaves_nothing_behind() {
		let dir = crate::testing::dir("glyphs-cancel");
		let cancel = CancelToken::new();
		cancel.cancel();
		let sources = read(&[file("Acme", "Regular", false)]).unwrap();
		assert!(convert(&handle(cancel), &sources, &dir).is_err());
		assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
	}
}
