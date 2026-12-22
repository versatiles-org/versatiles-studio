//! Writing installed fonts out, to be hosted somewhere else ([#61]).
//!
//! **Two forms, for two kinds of server.** A `.tar.gz` is what `versatiles serve` reads as it is; a
//! `.zip` is unpacked into any web root. Both hold one folder per face and the two lists beside them, as
//! the `versatiles-fonts` releases do, so what reads those reads these.
//!
//! [#61]: https://github.com/versatiles-org/versatiles-studio/issues/61

use crate::archive::{self, Content, Entry};
use crate::assets;
use crate::style::bundle::take;
use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};

const FAMILIES: &str = "font_families.json";
const INDEX: &str = "index.json";

/// Writes the installed fonts `ids` as one file, in the form its name asks for. **Blocks.**
///
/// Written beside the target and renamed, so a failure leaves neither half an archive nor the loss of
/// what was there - which could be the very archive being read.
pub fn export(dir: &Path, ids: &[String], target: &Path) -> Result<()> {
	ensure!(!ids.is_empty(), "no fonts were chosen");
	let archives = ids
		.iter()
		.map(|id| {
			let path = assets::archive_path(dir, id)?;
			ensure!(path.exists(), "{id} is not installed");
			Ok(path)
		})
		.collect::<Result<Vec<_>>>()?;

	let name = target.file_name().context("the file needs a name")?.to_string_lossy();
	let lower = name.to_lowercase();
	let zip = lower.ends_with(".zip");
	if !zip && !lower.ends_with(".tar.gz") {
		bail!("cannot write {name}: fonts are written as .tar.gz or .zip");
	}

	let temp = target.with_file_name(format!("{name}.part"));
	let written = if zip {
		collect(&archives).and_then(|entries| archive::write_zip(&temp, &entries))
	} else {
		match archives.as_slice() {
			// A downloaded family is already what this would write.
			[one] if !assets::is_own(one) => std::fs::copy(one, &temp)
				.map(|_| ())
				.with_context(|| format!("copying {}", one.display())),
			_ => collect(&archives).and_then(|entries| archive::write_tar_gz(&temp, &entries)),
		}
	}
	.and_then(|()| std::fs::rename(&temp, target).with_context(|| format!("writing {}", target.display())));
	if written.is_err() {
		let _ = std::fs::remove_file(&temp);
	}
	written
}

/// Every file of `archives` as one set: the lists first, each made one of them all.
///
/// Side by side the archives would each bring a list of their own, and a server answers with the first.
fn collect(archives: &[PathBuf]) -> Result<Vec<Entry>> {
	let mut files = BTreeMap::new();
	let mut families: Vec<Value> = Vec::new();
	for archive in archives {
		for entry in take(archive, "", "")? {
			match (entry.path.as_str(), &entry.content) {
				(INDEX, _) => {}
				(FAMILIES, Content::Bytes(bytes)) => {
					let listed: Vec<Value> = serde_json::from_slice(bytes)
						.with_context(|| format!("reading {FAMILIES} in {}", archive.display()))?;
					families.extend(listed);
				}
				_ => {
					files.entry(entry.path.clone()).or_insert(entry);
				}
			}
		}
	}

	let faces: BTreeSet<&str> = files.keys().filter_map(|path| Some(path.split_once('/')?.0)).collect();
	let mut entries = vec![
		Entry::bytes(FAMILIES, serde_json::to_vec_pretty(&merged(families))?),
		Entry::bytes(INDEX, serde_json::to_vec_pretty(&faces)?),
	];
	entries.extend(files.into_values());
	Ok(entries)
}

/// The families, each once with all its faces: a converted family is an archive per face.
fn merged(listed: Vec<Value>) -> Vec<Value> {
	let mut seen = HashSet::new();
	let mut families: Vec<Value> = Vec::new();
	for mut family in listed {
		let Some(faces) = family["faces"].as_array_mut() else {
			continue;
		};
		faces.retain(|face| seen.insert(face["id"].to_string()));
		let more = std::mem::take(faces);
		match families.iter_mut().find(|known| known["name"] == family["name"]) {
			Some(known) => {
				if let Some(faces) = known["faces"].as_array_mut() {
					faces.extend(more);
				}
			}
			None => {
				family["faces"] = more.into();
				families.push(family);
			}
		}
	}
	families
}

#[cfg(test)]
mod tests {
	use super::*;

	/// An installed font: an archive of `(path, contents)`, and of links to them.
	fn install(dir: &Path, id: &str, family: &str, face: &str, links: &[(&str, &str)]) {
		let list = serde_json::json!([{ "name": family, "faces": [
			{ "id": face, "style": "normal", "weight": 400, "width": "normal", "codeblocks": "4" }
		] }]);
		let gzip = flate2::write::GzEncoder::new(
			std::fs::File::create(assets::archive_path(dir, id).unwrap()).unwrap(),
			flate2::Compression::fast(),
		);
		let mut tar = tar::Builder::new(gzip);
		archive::append_bytes(&mut tar, FAMILIES, list.to_string().as_bytes()).unwrap();
		archive::append_bytes(&mut tar, &format!("{face}/0-255.pbf"), face.as_bytes()).unwrap();
		for (name, target) in links {
			let mut header = tar::Header::new_gnu();
			header.set_entry_type(tar::EntryType::Link);
			header.set_size(0);
			tar.append_link(&mut header, name, target).unwrap();
		}
		tar.into_inner().unwrap().finish().unwrap();
	}

	fn own(name: &str) -> PathBuf {
		let dir = crate::testing::dir(name);
		install(&dir, "own-acme_bold", "Acme", "acme_bold", &[]);
		install(&dir, "own-acme_regular", "Acme", "acme_regular", &[]);
		dir
	}

	const BOTH: [&str; 2] = ["own-acme_bold", "own-acme_regular"];

	fn ids(ids: &[&str]) -> Vec<String> {
		ids.iter().map(ToString::to_string).collect()
	}

	fn read(files: &[Entry], path: &str) -> Vec<u8> {
		match &files.iter().find(|entry| entry.path == path).expect(path).content {
			Content::Bytes(bytes) => bytes.clone(),
			Content::File(_) => panic!("{path} is not in memory"),
		}
	}

	/// Exported together, a family converted one face at a time is one family, in lists of them all -
	/// and `versatiles serve` answers for every face, as it does for the archives it came from.
	#[tokio::test]
	async fn several_fonts_are_one_archive_that_can_be_served() {
		let dir = own("font-export-serve");
		let target = crate::testing::path("fonts.tar.gz");
		export(&dir, &ids(&BOTH), &target).unwrap();

		let files = take(&target, "", "").unwrap();
		let index: Vec<String> = serde_json::from_slice(&read(&files, INDEX)).unwrap();
		assert_eq!(index, ["acme_bold", "acme_regular"]);
		let families: Value = serde_json::from_slice(&read(&files, FAMILIES)).unwrap();
		assert_eq!(families.as_array().unwrap().len(), 1, "{families}");
		assert_eq!(families[0]["faces"].as_array().unwrap().len(), 2, "{families}");
		assert_eq!(families[0]["faces"][0]["codeblocks"], "4", "nothing is lost of a face");
		assert!(files.iter().all(|entry| !entry.path.contains("own-")), "{files:?}");

		let mut server = crate::server::ServerManager::start().await.unwrap();
		server.mount_glyphs(&[target]).await.unwrap();
		for face in ["acme_bold", "acme_regular"] {
			let url = format!("{}/assets/glyphs/{face}/0-255.pbf", server.base_url());
			let answer = reqwest::get(url).await.unwrap();
			assert_eq!(answer.text().await.unwrap(), face);
		}
	}

	/// Unpacked into a web root, a link would be nothing at all.
	#[test]
	fn a_zip_has_a_file_for_every_range_links_included() {
		let dir = crate::testing::dir("font-export-zip");
		install(&dir, "acme", "Acme", "acme", &[("acme/256-511.pbf", "acme/0-255.pbf")]);
		let target = crate::testing::path("Acme.ZIP");
		export(&dir, &ids(&["acme"]), &target).unwrap();

		let mut zip = zip::ZipArchive::new(std::fs::File::open(&target).unwrap()).unwrap();
		for range in ["0-255", "256-511"] {
			let mut file = zip.by_name(&format!("acme/{range}.pbf")).unwrap();
			assert_eq!(std::io::read_to_string(&mut file).unwrap(), "acme", "{range}");
		}
		assert!(zip.by_name(INDEX).is_ok() && zip.by_name(FAMILIES).is_ok());
	}

	#[test]
	fn a_downloaded_family_is_exported_as_it_arrived() {
		let dir = crate::testing::dir("font-export-copy");
		std::fs::write(assets::archive_path(&dir, "lato").unwrap(), b"as it arrived").unwrap();
		let target = crate::testing::path("lato.tar.gz");
		export(&dir, &ids(&["lato"]), &target).unwrap();
		assert_eq!(std::fs::read(&target).unwrap(), b"as it arrived");
	}

	/// Exported over itself, in Studio's own folder, a font must still be there afterwards.
	#[test]
	fn an_archive_can_be_written_over_itself() {
		let dir = own("font-export-self");
		let target = assets::archive_path(&dir, BOTH[0]).unwrap();
		export(&dir, &ids(&BOTH[..1]), &target).unwrap();
		assert_eq!(
			read(&take(&target, "", "").unwrap(), "acme_bold/0-255.pbf"),
			b"acme_bold"
		);
	}

	#[test]
	fn what_cannot_be_written_is_refused_and_leaves_nothing() {
		let dir = own("font-export-refused");
		let out = crate::testing::dir("font-export-out");
		std::fs::write(assets::archive_path(&dir, "broken").unwrap(), b"not an archive").unwrap();
		for (wanted, name, says) in [
			(&["own-acme_bold"][..], "acme.gz", ".tar.gz or .zip"),
			(&["lato"][..], "lato.zip", "lato is not installed"),
			(&["../own-acme_bold"][..], "x.zip", "path separator"),
			(&["broken"][..], "broken.zip", "archive"),
			(&[][..], "none.zip", "no fonts"),
		] {
			let error = export(&dir, &ids(wanted), &out.join(name)).unwrap_err();
			assert!(format!("{error:#}").contains(says), "{error:#}");
		}
		assert_eq!(std::fs::read_dir(&out).unwrap().count(), 0);
	}
}
