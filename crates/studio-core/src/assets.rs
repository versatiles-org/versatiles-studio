//! Asset manager - install, pin, verify and remove font families (G7, S4.1, [Q9]).
//!
//! Studio ships a small tier and installs the rest on demand: sprites and Latin glyphs are bundled
//! so the first launch renders offline (S0.6), and a font family that covers Cyrillic or CJK is
//! 8-48 MB that most projects never need.
//!
//! **Pinned, never `latest`.** The manifest names a release version and a digest for every archive,
//! and it is compiled in rather than read from disk - a pinned version that a file beside the
//! binary could change is not pinned. Moving one is `npm run upgrade:assets`, deliberately.
//!
//! **Never unpacked.** An archive is served as it arrives: the embedded server reads `.tar.gz`
//! directly ([`ServerManager::mount_static`](crate::server::ServerManager::mount_static)), so
//! installing is a download and a rename, and removing is deleting one file. Unpacking 48 MB of
//! glyphs into tens of thousands of small files would be slower, larger on disk, and would make
//! "is this installed?" a question about a directory tree rather than about a file.
//!
//! [Q9]: ../../docs/decisions.md

use anyhow::{Context, Result};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The pinned manifest, compiled in.
const MANIFEST: &str = include_str!("../../../assets/manifest.json");

/// A family someone can install, and whether they have.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct Family {
	/// What the archive is called, and what it is removed by - `noto_sans`.
	pub id: String,
	/// What it is called in a list: the id, without what marks a converted font.
	pub name: String,
	/// Download size, so a 48 MB decision is made before it starts rather than during.
	#[cfg_attr(feature = "bindings", specta(type = specta_typescript::Number))]
	pub bytes: u64,
	pub installed: bool,
	/// Converted from someone's own font file (D9), rather than offered by the manifest.
	pub own: bool,
}

/// One archive as the manifest pins it.
#[derive(Debug, Clone)]
pub struct Pinned {
	pub id: String,
	pub url: String,
	/// `sha256:…`, verbatim from the release.
	pub digest: String,
	pub bytes: u64,
}

#[derive(Deserialize)]
struct Manifest {
	sources: std::collections::BTreeMap<String, Source>,
}

#[derive(Deserialize)]
struct Source {
	repo: String,
	version: String,
	#[serde(default)]
	assets: std::collections::BTreeMap<String, Asset>,
}

#[derive(Deserialize)]
struct Asset {
	file: String,
	digest: String,
	bytes: u64,
}

/// Every font family the manifest offers, in a stable order, and then the fonts converted here (D9).
///
/// Only `fonts`: the sprites and the Latin glyphs are the bundled tier, and offering to install what
/// is already inside the binary would be a list with two rows nobody can act on.
pub fn families(dir: &Path) -> Result<Vec<Family>> {
	let own = installed(dir).into_iter().filter_map(|path| {
		let id = path.file_name()?.to_str()?.strip_suffix(ARCHIVE)?.to_string();
		Some(Family {
			name: id.strip_prefix(OWN)?.to_string(),
			id,
			bytes: std::fs::metadata(&path).map_or(0, |file| file.len()),
			installed: true,
			own: true,
		})
	});
	Ok(pinned()?
		.into_iter()
		.map(|asset| Family {
			// From the compiled-in manifest, so it cannot fail; `false` if it somehow did.
			installed: archive_path(dir, &asset.id).is_ok_and(|path| path.exists()),
			name: asset.id.clone(),
			id: asset.id,
			bytes: asset.bytes,
			own: false,
		})
		.chain(own)
		.collect())
}

/// The manifest's font archives, with the URL each is downloaded from.
pub fn pinned() -> Result<Vec<Pinned>> {
	let manifest: Manifest = serde_json::from_str(MANIFEST).context("reading the pinned asset manifest")?;
	let source = manifest
		.sources
		.get("fonts")
		.context("the manifest names no font source")?;

	Ok(source
		.assets
		.iter()
		.map(|(id, asset)| Pinned {
			id: id.clone(),
			url: format!(
				"https://github.com/{}/releases/download/{}/{}",
				source.repo, source.version, asset.file
			),
			digest: asset.digest.clone(),
			bytes: asset.bytes,
		})
		.collect())
}

/// What every archive's name ends with.
const ARCHIVE: &str = ".tar.gz";

/// What the archive of a converted font begins with. No family in the manifest has a `-` in its id, so
/// a font of one's own can never take the place of a downloaded one.
const OWN: &str = "own-";

/// The archive id of a face converted from someone's own font file (D9).
#[must_use]
pub fn own_id(face: &str) -> String {
	format!("{OWN}{face}")
}

pub(crate) fn is_own(archive: &Path) -> bool {
	archive
		.file_name()
		.is_some_and(|name| name.to_string_lossy().starts_with(OWN))
}

/// Where an installed family's archive lives.
///
/// **The name is checked here, and it did not used to be.** The doc said it was; nothing did it.
/// `remove` reached this with an id straight from the webview, so `../../../x` named `x.tar.gz`
/// outside the asset directory - and `remove` deletes what it finds. A path built from data is the
/// shape [architecture.md](../../docs/architecture.md) names as the one to be careful with, and this
/// was the counter-example sitting inside the sentence claiming otherwise.
pub fn archive_path(dir: &Path, id: &str) -> Result<PathBuf> {
	crate::paths::segment(id)?;
	Ok(dir.join(format!("{id}{ARCHIVE}")))
}

/// Writes a downloaded archive, refusing one whose contents are not what was pinned.
///
/// **Verified before it is installed, not after.** A truncated download and a substituted file look
/// the same to a reader that has already mounted them, and a glyph archive is a file the map serves
/// to itself - so the check is the point of the digest being in the manifest at all.
/// A byte string's digest, in the spelling the manifest pins.
///
/// **One function, because the prefix is part of the format.** `sha256:…` is what the manifest
/// carries verbatim from the GitHub release and what `scripts/fetch-assets.ts` writes when it
/// refreshes the pins; spelling it out at each call site is four places for the two ends to drift.
///
/// `hex::encode` rather than `{:x}`: `sha2` 0.11 answers with a `hybrid_array::Array`, and unlike
/// the `GenericArray` it replaced that implements no `LowerHex` - so the old spelling stopped
/// compiling rather than stopping being correct.
fn sha256(bytes: &[u8]) -> String {
	format!("sha256:{}", hex::encode(Sha256::digest(bytes)))
}

pub fn accept(dir: &Path, id: &str, bytes: &[u8], digest: &str) -> Result<PathBuf> {
	let found = sha256(bytes);
	anyhow::ensure!(
		found == digest,
		"{id} does not match what the manifest pins - expected {digest}, got {found}"
	);

	let path = archive_path(dir, id)?;
	std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
	// The same temporary-then-rename as every other write here: a half-downloaded archive that the
	// server picks up serves half a font.
	let temp = path.with_extension("part");
	std::fs::write(&temp, bytes).with_context(|| format!("writing {}", temp.display()))?;
	std::fs::rename(&temp, &path).with_context(|| format!("installing {}", path.display()))?;
	Ok(path)
}

/// Downloads a family and installs it, reporting to the job that asked for it.
///
/// **Through `versatiles_core`'s HTTP reader rather than a client of its own.** Every other request
/// Studio makes goes that way, so this one carries the same `User-Agent` - including the product
/// token that [vt#248](https://github.com/versatiles-org/versatiles-rs/issues/248) will add. A
/// second client would be a second thing to remember when that lands.
///
/// The whole archive is read before anything is written, because the digest is about the whole of
/// it: a check that verified as it streamed would still have written the bytes it was checking.
pub async fn install(handle: &crate::jobs::JobHandle, id: &str, dir: &Path) -> Result<PathBuf> {
	use versatiles_core::io::{DataReaderHttp, DataReaderTrait};

	let asset = pinned()?
		.into_iter()
		.find(|asset| asset.id == id)
		.with_context(|| format!("{id} is not a family this build knows about"))?;

	handle.log(format!("{} - {:.0} MB", asset.url, asset.bytes as f64 / 1_000_000.0));
	handle.working(format!("downloading {id}"));

	let url = url::Url::parse(&asset.url).with_context(|| format!("parsing {}", asset.url))?;
	let reader = DataReaderHttp::try_from(&url).with_context(|| format!("opening {}", asset.url))?;
	let blob = reader
		.read_all()
		.await
		.with_context(|| format!("downloading {}", asset.url))?;

	handle.working(format!("checking {id}"));
	accept(dir, id, blob.as_slice(), &asset.digest)
}

/// Removes a family, and says whether one was there.
pub fn remove(dir: &Path, id: &str) -> Result<bool> {
	let path = archive_path(dir, id)?;
	if !path.exists() {
		return Ok(false);
	}
	std::fs::remove_file(&path).with_context(|| format!("removing {}", path.display()))?;
	Ok(true)
}

/// Every installed archive, for mounting beside the bundled tier.
///
/// Sorted, so the order the server tries them in does not depend on the filesystem - and converted fonts
/// after downloaded ones, so where both have a face, the downloaded one is drawn.
pub fn installed(dir: &Path) -> Vec<PathBuf> {
	let Ok(entries) = std::fs::read_dir(dir) else {
		return Vec::new();
	};
	let mut found: Vec<PathBuf> = entries
		.filter_map(Result::ok)
		.map(|entry| entry.path())
		.filter(|path| path.to_string_lossy().ends_with(ARCHIVE))
		.collect();
	found.sort_by_key(|path| (is_own(path), path.clone()));
	found
}

/// Every archive glyphs are read from, in the order to look in: installed families, then `bundled`.
///
/// **The bundled tier last, because it answers for everything.** It holds Latin and, for every range
/// beyond, a valid file with no glyphs in it - so looked in first, it hid the Cyrillic of an installed
/// Noto Sans behind an empty range ([#56]). One function, so the map and an exported style cannot
/// disagree about which font wins.
///
/// [#56]: https://github.com/versatiles-org/versatiles-studio/issues/56
pub fn glyph_archives(dir: &Path, bundled: PathBuf) -> Vec<PathBuf> {
	let mut archives = installed(dir);
	archives.push(bundled);
	archives
}

/// One face a label can be drawn in: what `text-font` names, and what a person calls it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct Face {
	/// The font stack's name - `noto_sans_bold_italic`.
	pub id: String,
	/// `Noto Sans`.
	pub family: String,
	/// The CSS weight, 100 to 900.
	pub weight: u16,
	/// The CSS width: `normal`, `condensed`, …
	pub width: String,
	pub italic: bool,
	/// Converted from someone's own font file (D9), so nobody else serves it.
	pub own: bool,
}

/// `font_families.json`, as `versatiles_glyphs` writes it into every archive.
#[derive(Deserialize)]
struct ListedFamily {
	name: String,
	faces: Vec<ListedFace>,
}

#[derive(Deserialize)]
struct ListedFace {
	id: String,
	style: String,
	weight: u16,
	width: String,
	#[serde(default)]
	codeblocks: String,
}

/// A face, and which characters it has.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "bindings", derive(specta::Type))]
pub struct Coverage {
	pub face: Face,
	/// The blocks of 16 code points it has something in, in hexadecimal: `0,2-7,A-51`.
	pub blocks: String,
}

/// The faces of one installed font, for a closer look at it (#62). Unlike [`faces`], this says what is
/// wrong with an archive that cannot be read: it is the one somebody asked about.
pub fn coverage(dir: &Path, id: &str) -> Result<Vec<Coverage>> {
	let archive = archive_path(dir, id)?;
	let own = is_own(&archive);
	Ok(listed(&archive)?
		.into_iter()
		.flat_map(|family| {
			let name = family.name;
			family.faces.into_iter().map(move |mut listed| Coverage {
				blocks: std::mem::take(&mut listed.codeblocks),
				face: listed.face(&name, own),
			})
		})
		.collect())
}

impl ListedFace {
	fn face(self, family: &str, own: bool) -> Face {
		Face {
			id: self.id,
			family: family.to_string(),
			weight: self.weight,
			width: self.width,
			italic: self.style != "normal",
			own,
		}
	}
}

/// Every face in `archives`, each once ([#58]).
///
/// **Read from the archives, not asked of the server.** Each archive has a `font_families.json` of its
/// own, all at one URL, and the server answers with the first - one family out of ten.
///
/// An archive that cannot be read, or lists nothing, is passed over: mounting it has already said what
/// is wrong with it, and the others still have fonts to offer.
///
/// [#58]: https://github.com/versatiles-org/versatiles-studio/issues/58
#[must_use]
pub fn faces(archives: &[PathBuf]) -> Vec<Face> {
	let mut seen = std::collections::HashSet::new();
	archives
		.iter()
		.filter_map(|archive| Some((is_own(archive), listed(archive).ok()?)))
		.flat_map(|(own, families)| families.into_iter().map(move |family| (own, family)))
		.flat_map(|(own, family)| {
			let name = family.name;
			family.faces.into_iter().map(move |face| face.face(&name, own))
		})
		.filter(|face| seen.insert(face.id.clone()))
		.collect()
}

fn listed(archive: &Path) -> Result<Vec<ListedFamily>> {
	let file = std::fs::File::open(archive).with_context(|| format!("reading {}", archive.display()))?;
	let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(std::io::BufReader::new(file)));
	for entry in tar.entries().context("reading the archive")? {
		let entry = entry.context("reading an archive entry")?;
		// Some packers write `./` before a name and others do not.
		let name = entry.path().context("reading an entry's name")?.into_owned();
		if name.strip_prefix(".").unwrap_or(&name) == Path::new("font_families.json") {
			return serde_json::from_reader(entry).context("reading font_families.json");
		}
	}
	anyhow::bail!("{} lists no fonts", archive.display())
}

#[cfg(test)]
mod tests {
	use super::*;

	/// A digest is spelled the one way the pins are written.
	///
	/// **Every other test here computes both sides with [`sha256`]**, so all of them would keep
	/// passing if it started answering in upper case, with separators, or in base64 - and every real
	/// download would then be refused as "not what the manifest pins", which is the sort of thing that
	/// only shows up on somebody else's machine after a release.
	///
	/// That is not hypothetical: `sha2` 0.11 replaced `GenericArray` with `hybrid_array::Array`, which
	/// implements no `LowerHex`, so `{:x}` stopped compiling. It stopping *compiling* is the lucky
	/// case. A known vector is what covers the unlucky one.
	#[test]
	fn a_digest_is_written_the_way_the_manifest_pins_it() {
		assert_eq!(
			sha256(b""),
			"sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
		);
		assert_eq!(
			sha256(b"the real thing"),
			"sha256:049b18f5905f610be851d256caccd655de1032800abfe8e8edb0721301f04377"
		);
	}

	/// The manifest is compiled in, so a mistake in it is a mistake in the binary - this is the only
	/// place that would notice.
	#[test]
	fn every_pinned_family_has_a_version_and_a_digest() {
		let families = pinned().expect("the manifest should parse");
		assert!(families.len() >= 3, "expected several families: {families:?}");
		for family in &families {
			assert!(family.url.starts_with("https://github.com/"), "{family:?}");
			// Never `latest`: a URL that resolves differently next month is not a pin.
			assert!(!family.url.contains("/latest/"), "{family:?}");
			assert!(family.digest.starts_with("sha256:"), "{family:?}");
			assert!(family.bytes > 0, "{family:?}");
		}
	}

	#[test]
	fn a_family_is_installed_when_its_archive_is_there() {
		let dir = crate::testing::dir("assets-installed");
		let before = families(&dir).unwrap();
		assert!(before.iter().all(|f| !f.installed), "nothing is installed yet");

		let id = &before[0].id;
		std::fs::write(archive_path(&dir, id).unwrap(), b"x").unwrap();
		let after = families(&dir).unwrap();
		assert!(after.iter().find(|f| &f.id == id).unwrap().installed);
	}

	/// A truncated download and a substituted file look the same once mounted, which is what the
	/// digest is in the manifest for.
	#[test]
	fn an_archive_that_is_not_what_was_pinned_is_refused() {
		let dir = crate::testing::dir("assets-digest");
		let right = sha256(b"the real thing");

		let error = accept(&dir, "noto_sans", b"something else", &right).unwrap_err();
		assert!(format!("{error:#}").contains("does not match"), "{error:#}");
		assert!(
			!archive_path(&dir, "noto_sans").unwrap().exists(),
			"a refused archive must not be left behind"
		);

		accept(&dir, "noto_sans", b"the real thing", &right).expect("the right bytes should install");
		assert!(archive_path(&dir, "noto_sans").unwrap().exists());
	}

	#[test]
	fn removing_says_whether_there_was_anything_to_remove() {
		let dir = crate::testing::dir("assets-remove");
		let digest = sha256(b"font");
		accept(&dir, "lato", b"font", &digest).unwrap();

		assert!(remove(&dir, "lato").unwrap());
		assert!(!remove(&dir, "lato").unwrap(), "the second removal has nothing to do");
		assert!(!archive_path(&dir, "lato").unwrap().exists());
	}

	/// The server mounts these in the order given, so it must not be the order the filesystem
	/// happens to return them in.
	#[test]
	fn installed_archives_come_back_in_a_stable_order() {
		let dir = crate::testing::dir("assets-order");
		let digest = |b: &[u8]| sha256(b);
		for id in ["own-acme_bold", "noto_sans", "lato", "fira_sans"] {
			accept(&dir, id, id.as_bytes(), &digest(id.as_bytes())).unwrap();
		}
		// Something that is not an archive is not offered as one.
		std::fs::write(dir.join("notes.txt"), b"ignore me").unwrap();

		let found: Vec<String> = installed(&dir)
			.iter()
			.map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
			.collect();
		// A converted font last, whatever it is called.
		assert_eq!(
			found,
			[
				"fira_sans.tar.gz",
				"lato.tar.gz",
				"noto_sans.tar.gz",
				"own-acme_bold.tar.gz"
			]
		);
	}

	/// The bundled tier has an empty file for every range it does not cover, so it has to be asked last.
	#[test]
	fn the_bundled_glyphs_come_after_every_installed_family() {
		let dir = crate::testing::dir("assets-tiers");
		std::fs::write(archive_path(&dir, "noto_sans").unwrap(), b"x").unwrap();

		let bundled = PathBuf::from("/resources/glyphs.tar.gz");
		assert_eq!(
			glyph_archives(&dir, bundled.clone()),
			[archive_path(&dir, "noto_sans").unwrap(), bundled]
		);
	}

	/// An archive that lists `families`, as `(family, [(id, weight, style)])`.
	fn listing(name: &str, entry: &str, family: &str, faces: &[(&str, u16, &str)]) -> PathBuf {
		let faces: Vec<_> = faces
			.iter()
			.map(|(id, weight, style)| {
				serde_json::json!({ "id": id, "weight": weight, "style": style, "width": "normal", "codeblocks": "0-7" })
			})
			.collect();
		let json = serde_json::json!([{ "name": family, "faces": faces }]).to_string();

		let path = crate::testing::path(name);
		let file = std::fs::File::create(&path).unwrap();
		let mut tar = tar::Builder::new(flate2::write::GzEncoder::new(file, flate2::Compression::fast()));
		let mut header = tar::Header::new_gnu();
		header.set_size(json.len() as u64);
		header.set_mode(0o644);
		tar.append_data(&mut header, entry, json.as_bytes()).unwrap();
		tar.into_inner().unwrap().finish().unwrap();
		path
	}

	/// Every archive's list, not the first one's - and a face two of them have, once.
	#[test]
	fn the_faces_of_every_archive_are_listed_each_once() {
		let lato = listing(
			"lato.tar.gz",
			"font_families.json",
			"Lato",
			&[("lato_bold_italic", 700, "italic")],
		);
		let noto = [("noto_sans_regular", 400, "normal")];
		let installed = listing("noto_sans.tar.gz", "font_families.json", "Noto Sans", &noto);
		let bundled = listing("glyphs.tar.gz", "./font_families.json", "Noto Sans", &noto);
		let broken = crate::testing::file("broken.tar.gz", "not an archive");

		let found = faces(&[broken, lato, installed, bundled]);
		assert_eq!(
			found,
			[
				Face {
					id: "lato_bold_italic".into(),
					family: "Lato".into(),
					weight: 700,
					width: "normal".into(),
					italic: true,
					own: false
				},
				Face {
					id: "noto_sans_regular".into(),
					family: "Noto Sans".into(),
					weight: 400,
					width: "normal".into(),
					italic: false,
					own: false
				}
			]
		);
	}

	#[test]
	fn one_font_is_described_with_the_characters_it_has() {
		let dir = crate::testing::dir("assets-coverage");
		let archive = listing(
			"acme.tar.gz",
			"font_families.json",
			"Acme",
			&[("acme_bold", 700, "italic")],
		);
		std::fs::copy(archive, archive_path(&dir, &own_id("acme_bold")).unwrap()).unwrap();
		std::fs::write(archive_path(&dir, "broken").unwrap(), b"not an archive").unwrap();

		let found = coverage(&dir, "own-acme_bold").unwrap();
		assert_eq!(found.len(), 1);
		assert_eq!(found[0].blocks, "0-7");
		let face = &found[0].face;
		assert_eq!(
			(face.family.as_str(), face.weight, face.italic, face.own),
			("Acme", 700, true, true)
		);

		for id in ["broken", "lato", "../acme"] {
			assert!(coverage(&dir, id).is_err(), "{id}");
		}
	}

	/// The archive as it ships, so a change of the list's format upstream is noticed here.
	#[test]
	fn the_bundled_tier_lists_its_two_faces() {
		let bundled = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/resources/glyphs.tar.gz");
		if !bundled.exists() {
			eprintln!("skipping: run `npm run assets:fetch` first");
			return;
		}
		let ids: Vec<String> = faces(&[bundled]).into_iter().map(|face| face.id).collect();
		assert_eq!(ids, ["noto_sans_bold", "noto_sans_regular"]);
	}

	#[test]
	fn nothing_installed_is_an_empty_list_rather_than_an_error() {
		assert!(installed(Path::new("/nonexistent/asset/dir")).is_empty());
	}
}

#[cfg(test)]
mod traversal_tests {
	use super::*;

	/// **The bug this guard was added for.** `remove` takes an id straight from the webview, and
	/// `archive_path` used to join it unchecked - so `../…` named, and `remove` deleted, a
	/// `.tar.gz` outside the asset directory.
	///
	/// The core is Tauri-free precisely so it can be exercised like this ([Q3]): no window, no IPC,
	/// just the call the command layer makes.
	///
	/// [Q3]: ../../../docs/decisions.md
	#[test]
	fn a_family_id_cannot_name_a_file_outside_the_asset_directory() {
		let root = crate::testing::dir("assets-traversal");
		let assets = root.join("fonts");
		std::fs::create_dir_all(&assets).unwrap();

		// A file a caller should not be able to reach, one level above the asset directory.
		let outside = root.join("precious.tar.gz");
		std::fs::write(&outside, b"do not delete").unwrap();

		let error = remove(&assets, "../precious").unwrap_err();
		assert!(format!("{error:#}").contains("path separator"), "{error:#}");
		assert!(outside.exists(), "the file above the asset directory was deleted");

		// And the ordinary case still works.
		std::fs::write(assets.join("noto_sans.tar.gz"), b"x").unwrap();
		assert!(remove(&assets, "noto_sans").unwrap());
	}
}
