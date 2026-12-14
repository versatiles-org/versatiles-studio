//! Whether what versatiles-rs leaves out of a file reaches the session's problems.
//!
//! Its own binary: a process has one logger, and every test beside this one would write to it.

use studio_core::{diagnostics::Diagnostics, preview, vpl::Document, warnings};

#[tokio::test]
async fn rows_and_features_left_out_are_problems_of_the_session() {
	let diagnostics = Diagnostics::new();
	warnings::listen(&diagnostics).unwrap();
	assert!(
		warnings::listen(&diagnostics).is_err(),
		"one logger, and a second is refused"
	);

	let dir = std::env::temp_dir().join(format!("studio-warnings-{}", std::process::id()));
	std::fs::create_dir_all(&dir).unwrap();
	let files = [
		("rows.csv", "name,lon,lat\nhere,13.4,52.5\nnowhere,?,52.6\n"),
		(
			"features.geojson",
			r#"{"type":"FeatureCollection","features":[
				{"type":"Feature","properties":{},"geometry":null},
				{"type":"Feature","properties":{},"geometry":{"type":"Point","coordinates":[13.4,52.5]}}]}"#,
		),
	];
	for (name, text) in files {
		std::fs::write(dir.join(name), text).unwrap();
	}

	let runtime = versatiles::runtime::create_runtime_builder()
		.silent_progress(true)
		.build();
	for vpl in [
		"from_csv filename=rows.csv lon_column=lon lat_column=lat",
		"from_geo filename=features.geojson",
	] {
		let document = Document::parse(vpl).unwrap();
		preview::build(&runtime, document.to_pipeline(), &dir).await.unwrap();
	}

	let said: Vec<String> = diagnostics.list().into_iter().map(|problem| problem.message).collect();
	assert_eq!(said.len(), 2, "{said:?}");
	assert!(said[0].contains("rows.csv had 1 unreadable row(s)"), "{said:?}");
	assert!(said[0].contains("row 3"), "{said:?}");
	assert!(said[1].contains("skipped 1 GeoJSON feature(s)"), "{said:?}");

	for (name, _) in files {
		std::fs::remove_file(dir.join(name)).unwrap();
	}
	std::fs::remove_dir(&dir).unwrap();
}
