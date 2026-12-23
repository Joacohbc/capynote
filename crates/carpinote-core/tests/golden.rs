use carpinote_core::{
    asset_bytes, bundle_bytes, merged_meta, open, pack, source_version, PackAsset, PackInput,
};
use serde::Deserialize;
use std::fs;
use std::path::PathBuf;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixtureAsset {
    export_name: String,
    file: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixtureInput {
    markdown: String,
    doc_json: String,
    meta: String,
    title: String,
    source_version: u64,
    clock_ms: u64,
    #[serde(default)]
    assets: Vec<FixtureAsset>,
    #[serde(default)]
    bundle_file: Option<String>,
}

const CASES: [&str; 5] = [
    "v3-text",
    "v3-images",
    "v4-media",
    "v4-associated",
    "v3-history",
];

fn fixtures_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

#[test]
fn capy_fixtures_pack_byte_identically_and_open_back_to_their_inputs() {
    let root = fixtures_root();
    for case in CASES {
        let dir = root.join(case);
        let input: FixtureInput =
            serde_json::from_slice(&fs::read(dir.join("input.json")).unwrap()).unwrap();
        let expected = fs::read(dir.join("expected.capynote")).unwrap();

        let mut assets = Vec::new();
        for asset in &input.assets {
            assets.push(PackAsset {
                export_name: asset.export_name.clone(),
                bytes: fs::read(dir.join(&asset.file)).unwrap(),
            });
        }
        let bundle = input
            .bundle_file
            .as_ref()
            .map(|file| fs::read(dir.join(file)).unwrap());
        let pack_input = PackInput {
            markdown: input.markdown.clone(),
            doc_json: input.doc_json.clone(),
            meta: input.meta.clone(),
            title: input.title.clone(),
            assets: assets.clone(),
            bundle: bundle.clone(),
            source_version: input.source_version,
        };

        let packed = pack(pack_input, input.clock_ms).unwrap();
        assert_eq!(packed, expected, "{case}: packed bytes must match capy");

        let opened = open(&expected).unwrap();
        assert_eq!(opened.markdown, input.markdown, "{case}: markdown");
        assert_eq!(
            opened.doc_json.as_deref(),
            Some(input.doc_json.as_str()),
            "{case}: doc.json"
        );
        assert_eq!(opened.title, input.title.trim(), "{case}: title");
        assert_eq!(
            opened.meta,
            merged_meta(&input.meta, &input.title, input.clock_ms).unwrap(),
            "{case}: meta"
        );
        assert_eq!(
            opened.source_version, input.source_version,
            "{case}: source version"
        );
        assert_eq!(
            source_version(&expected),
            input.source_version,
            "{case}: source_version()"
        );
        assert_eq!(opened.assets.len(), assets.len(), "{case}: asset count");
        for (asset, expected_asset) in opened.assets.iter().zip(&assets) {
            assert_eq!(
                asset.archive_path,
                format!("assets/{}", expected_asset.export_name),
                "{case}: archive path"
            );
            assert_eq!(
                asset.asset_name, expected_asset.export_name,
                "{case}: asset name"
            );
            assert_eq!(
                asset.size_bytes,
                expected_asset.bytes.len() as u64,
                "{case}: asset size"
            );
            assert_eq!(
                asset_bytes(&expected, asset.entry_index).unwrap(),
                expected_asset.bytes,
                "{case}: asset bytes"
            );
        }
        assert_eq!(opened.has_history, bundle.is_some(), "{case}: has_history");
        match (&opened.history_bundle, &bundle) {
            (Some(entry), Some(expected_bundle)) => {
                assert_eq!(
                    entry.size_bytes,
                    expected_bundle.len() as u64,
                    "{case}: history size"
                );
                assert_eq!(
                    bundle_bytes(&expected, entry.entry_index).unwrap(),
                    *expected_bundle,
                    "{case}: history bytes"
                );
            }
            (None, None) => {}
            _ => panic!("{case}: history bundle mismatch"),
        }
        assert!(
            carpinote_core::inspect(&expected).is_ok(),
            "{case}: inspect"
        );
        assert!(carpinote_core::needed_bytes_to_open(&expected).unwrap() >= expected.len() as u64);
    }
}
