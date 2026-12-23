use crate::archive::{
    self, PackAsset, PackInput, ThresholdFile, ThresholdSnapshot, VersionRead, ALREADY_COMPRESSED,
    AUDIO_EXTS, DOM_NODE_COST, FORMAT_VERSION, IMAGE_EXTS, JSON_BYTE_COST, JSON_VALUE_COST,
    MAX_ARCHIVE_BYTES, MAX_ASSET_BYTES, MAX_AUDIO_BYTES, MAX_BLOCKS, MAX_COMPRESSION_RATIO,
    MAX_DOC_VERSION, MAX_IMAGES, MAX_IMAGE_BYTES, MAX_TABLE_COLS, MAX_TABLE_ROWS, MAX_TEXT_CHARS,
    MAX_UNCOMPRESSED_BYTES, VIDEO_EXTS,
};
use crate::history::{validate_history_entry, HistoryEntry, TreeShape};
use serde_json::json;
use std::io::{Cursor, Read, Write};

fn zip_with(entries: &[(&str, &[u8], zip::CompressionMethod)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes, method) in entries {
        let options = zip::write::SimpleFileOptions::default().compression_method(*method);
        zip.start_file(*name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn zip_text(entries: &[(&str, &str)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, text) in entries {
        zip.start_file(*name, options).unwrap();
        zip.write_all(text.as_bytes()).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let converted: Vec<(&str, &[u8], zip::CompressionMethod)> = entries
        .iter()
        .map(|(name, bytes)| (*name, *bytes, zip::CompressionMethod::Stored))
        .collect();
    zip_with(&converted)
}

fn patch_zip_entry_sizes(bytes: &mut [u8], entry_name: &str, size: u32) {
    let target = entry_name.as_bytes();
    for i in 0..bytes.len().saturating_sub(46) {
        if bytes[i..i + 4] == [0x50, 0x4b, 0x03, 0x04] {
            let name_len = u16::from_le_bytes([bytes[i + 26], bytes[i + 27]]) as usize;
            let start = i + 30;
            if start + name_len <= bytes.len() && &bytes[start..start + name_len] == target {
                bytes[i + 18..i + 22].copy_from_slice(&size.to_le_bytes());
                bytes[i + 22..i + 26].copy_from_slice(&size.to_le_bytes());
            }
        } else if bytes[i..i + 4] == [0x50, 0x4b, 0x01, 0x02] {
            let name_len = u16::from_le_bytes([bytes[i + 28], bytes[i + 29]]) as usize;
            let start = i + 46;
            if start + name_len <= bytes.len() && &bytes[start..start + name_len] == target {
                bytes[i + 20..i + 24].copy_from_slice(&size.to_le_bytes());
                bytes[i + 24..i + 28].copy_from_slice(&size.to_le_bytes());
            }
        }
    }
}

fn base_input() -> PackInput {
    let doc = json!({
        "version": 3,
        "title": "Test",
        "blocks": [{ "id": "b1", "type": "paragraph", "children": [{ "type": "text", "text": "hola" }] }]
    });
    PackInput {
        markdown: "hola\n".into(),
        doc_json: doc.to_string(),
        meta: r#"{"version":3,"custom":1}"#.into(),
        title: "Test".into(),
        assets: vec![],
        bundle: None,
        source_version: FORMAT_VERSION,
    }
}

#[test]
fn pack_then_open_roundtrip_keeps_raw_text_assets_and_history() {
    let mut input = base_input();
    input.assets = vec![
        PackAsset {
            export_name: "01-shot.png".into(),
            bytes: b"\x89PNGfake".to_vec(),
        },
        PackAsset {
            export_name: "02-data.bin".into(),
            bytes: b"raw data".to_vec(),
        },
    ];
    input.bundle = Some(b"opaque bundle bytes".to_vec());
    let bytes = archive::pack(input.clone(), 1700000000000).unwrap();
    let opened = archive::open(&bytes).unwrap();

    assert_eq!(opened.title, "Test");
    assert_eq!(opened.markdown, "hola\n");
    assert_eq!(opened.doc_json.as_deref(), Some(input.doc_json.as_str()));
    assert_eq!(
        opened.meta,
        archive::merged_meta(&input.meta, &input.title, 1700000000000).unwrap()
    );
    let bundle = opened.history_bundle.as_ref().unwrap();
    assert_eq!(bundle.size_bytes, 19);
    assert_eq!(
        archive::bundle_bytes(&bytes, bundle.entry_index).unwrap(),
        b"opaque bundle bytes"
    );
    assert!(opened.has_history);
    assert_eq!(opened.source_version, 3);
    assert!(opened.read_only_reason.is_none());
    assert_eq!(opened.assets.len(), 2);
    assert_eq!(opened.assets[0].archive_path, "assets/01-shot.png");
    assert_eq!(opened.assets[0].asset_name, "01-shot.png");
    assert_eq!(opened.assets[0].size_bytes, 8);
    assert_eq!(
        archive::asset_bytes(&bytes, opened.assets[0].entry_index).unwrap(),
        b"\x89PNGfake"
    );
    assert_eq!(opened.assets[1].archive_path, "assets/02-data.bin");
    assert_eq!(
        archive::asset_bytes(&bytes, opened.assets[1].entry_index).unwrap(),
        b"raw data"
    );
}

#[test]
fn open_reports_asset_errors_and_missing_files() {
    let mut input = base_input();
    input.assets = vec![PackAsset {
        export_name: "01-a.png".into(),
        bytes: b"img".to_vec(),
    }];
    let bytes = archive::pack(input, 1).unwrap();
    let opened = archive::open(&bytes).unwrap();
    assert!(archive::asset_bytes(&bytes, 0).is_err());
    assert!(archive::asset_bytes(&bytes, 99).is_err());
    assert!(archive::asset_bytes(b"", opened.assets[0].entry_index).is_err());
    assert!(archive::bundle_bytes(&bytes, 0).is_err());
    assert!(archive::bundle_bytes(b"", 0).is_err());

    let empty_zip = zip_text(&[("meta.json", r#"{"version":3,"title":"Sin doc"}"#)]);
    let opened = archive::open(&empty_zip).unwrap();
    assert!(opened.doc_json.is_none());
    assert_eq!(opened.title, "Sin doc");
    assert_eq!(opened.source_version, 3);
    assert!(!opened.has_history);
    assert!(opened.history_bundle.is_none());
}

#[test]
fn pack_input_requires_source_version_and_skips_binary_fields() {
    let missing: Result<PackInput, _> =
        serde_json::from_str(r#"{"markdown":"x","docJson":"{}","title":"T"}"#);
    assert!(missing.is_err());
    let input: PackInput = serde_json::from_str(
        r#"{"markdown":"x","docJson":"{}","title":"T","sourceVersion":3,"assets":[{"bytes":[1,2]}],"bundle":[3,4]}"#,
    )
    .unwrap();
    assert_eq!(input.source_version, 3);
    assert!(input.assets.is_empty());
    assert!(input.bundle.is_none());
}

#[test]
fn pack_refuses_future_versions_and_invalid_meta() {
    let mut future_source = base_input();
    future_source.source_version = 5;
    let err = archive::pack(future_source, 1).unwrap_err();
    assert!(err.contains("versión"), "{err}");

    let mut future_doc = base_input();
    future_doc.doc_json = json!({ "version": 5, "blocks": [] }).to_string();
    let err = archive::pack(future_doc, 1).unwrap_err();
    assert!(err.contains("versión"), "{err}");

    let mut future_meta = base_input();
    future_meta.meta = r#"{"version":5}"#.into();
    let err = archive::pack(future_meta, 1).unwrap_err();
    assert!(err.contains("versión"), "{err}");

    let mut invalid_meta = base_input();
    invalid_meta.meta = "not json".into();
    let err = archive::pack(invalid_meta, 1).unwrap_err();
    assert!(err.contains("meta.json inválido"), "{err}");

    assert!(archive::check_version(MAX_DOC_VERSION).is_ok());
    assert!(archive::check_version(MAX_DOC_VERSION + 1).is_err());
}

#[test]
fn pack_rejects_invalid_and_duplicate_export_names() {
    let mut bad_name = base_input();
    bad_name.assets = vec![PackAsset {
        export_name: "../a.png".into(),
        bytes: b"x".to_vec(),
    }];
    let err = archive::pack(bad_name, 1).unwrap_err();
    assert!(err.contains("inválido"), "{err}");

    let mut hidden_name = base_input();
    hidden_name.assets = vec![PackAsset {
        export_name: ".a.png".into(),
        bytes: b"x".to_vec(),
    }];
    assert!(archive::pack(hidden_name, 1).is_err());

    let mut same_destination_same_bytes = base_input();
    let duplicate = PackAsset {
        export_name: "01-a.png".into(),
        bytes: b"same".to_vec(),
    };
    same_destination_same_bytes.assets = vec![duplicate.clone(), duplicate.clone()];
    let bytes = archive::pack(same_destination_same_bytes, 1).unwrap();
    assert_eq!(archive::open(&bytes).unwrap().assets.len(), 1);

    let mut same_destination_different_bytes = base_input();
    same_destination_different_bytes.assets = vec![
        PackAsset {
            export_name: "01-a.png".into(),
            bytes: b"one".to_vec(),
        },
        PackAsset {
            export_name: "01-a.png".into(),
            bytes: b"two".to_vec(),
        },
    ];
    let err = archive::pack(same_destination_different_bytes, 1).unwrap_err();
    assert!(err.contains("repetido") || err.contains("destino"), "{err}");
}

#[test]
fn pack_uses_capy_entry_order_and_compression() {
    let mut input = base_input();
    input.assets = vec![
        PackAsset {
            export_name: "01-shot.png".into(),
            bytes: vec![1; 32],
        },
        PackAsset {
            export_name: "02-data.bin".into(),
            bytes: vec![2; 32],
        },
    ];
    input.bundle = Some(vec![3; 16]);
    let bytes = archive::pack(input, 1700000000000).unwrap();
    let mut zip = zip::ZipArchive::new(Cursor::new(&bytes)).unwrap();
    let names: Vec<String> = (0..zip.len())
        .map(|i| zip.by_index_raw(i).unwrap().name().to_string())
        .collect();
    assert_eq!(
        names,
        vec![
            "note.md",
            "doc.json",
            "meta.json",
            "history.bundle",
            "assets/01-shot.png",
            "assets/02-data.bin"
        ]
    );
    let method = |zip: &mut zip::ZipArchive<Cursor<&Vec<u8>>>, name: &str| {
        zip.by_name(name).unwrap().compression()
    };
    assert_eq!(
        method(&mut zip, "note.md"),
        zip::CompressionMethod::Deflated
    );
    assert_eq!(
        method(&mut zip, "doc.json"),
        zip::CompressionMethod::Deflated
    );
    assert_eq!(
        method(&mut zip, "meta.json"),
        zip::CompressionMethod::Deflated
    );
    assert_eq!(
        method(&mut zip, "history.bundle"),
        zip::CompressionMethod::Stored
    );
    assert_eq!(
        method(&mut zip, "assets/01-shot.png"),
        zip::CompressionMethod::Stored
    );
    assert_eq!(
        method(&mut zip, "assets/02-data.bin"),
        zip::CompressionMethod::Deflated
    );
}

#[test]
fn pack_with_capacity_matches_pack_and_maps_reservation_failure() {
    let input = base_input();
    let expected = archive::pack(input.clone(), 1700000000000).unwrap();
    let hinted =
        archive::pack_with_capacity(input.clone(), 1700000000000, Some(expected.len())).unwrap();
    assert_eq!(hinted, expected);
    let err = archive::pack_with_capacity(input, 1, Some(usize::MAX)).unwrap_err();
    assert!(err.contains("memoria"), "{err}");
}

#[test]
fn pack_does_not_reject_content_over_warning_thresholds() {
    let mut input = base_input();
    let blocks: Vec<serde_json::Value> = (0..MAX_BLOCKS + 1)
        .map(|i| json!({ "id": format!("b{i}"), "type": "paragraph", "children": [] }))
        .collect();
    input.doc_json = json!({ "version": 3, "title": "Big", "blocks": blocks }).to_string();
    let big = vec![0u8; (MAX_IMAGE_BYTES + 1) as usize];
    input.assets = vec![PackAsset {
        export_name: "01-big.png".into(),
        bytes: big,
    }];
    let bytes = archive::pack(input, 1).unwrap();
    let opened = archive::open(&bytes).unwrap();
    assert_eq!(opened.assets[0].size_bytes, MAX_IMAGE_BYTES + 1);
}

#[test]
fn merged_meta_keeps_newer_version_unknown_fields_and_pretty_format() {
    let meta = archive::merged_meta(r#"{"version": 4, "x": true}"#, " T ", 5).unwrap();
    let expected = serde_json::to_string_pretty(&json!({
        "version": 4, "x": true, "title": "T", "updatedAt": 5, "app": "capy"
    }))
    .unwrap();
    assert_eq!(meta, expected);

    let previous =
        r#"{"version":3,"empty":{},"list":[],"obj":{"a":[true,false,null,"x"]},"n":1.5}"#;
    let got = archive::merged_meta(previous, "T", 7).unwrap();
    let mut old: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str::<serde_json::Value>(previous)
            .unwrap()
            .as_object()
            .unwrap()
            .clone();
    old.insert("version".into(), json!(3));
    old.insert("title".into(), json!("T"));
    old.insert("updatedAt".into(), json!(7));
    old.insert("app".into(), json!("capy"));
    let expected = serde_json::to_string_pretty(&serde_json::Value::Object(old)).unwrap();
    assert_eq!(got, expected);

    let meta = archive::merged_meta(
        r#"{"version": 4, "future": { "nested": [1, 2] }, "custom": "x"}"#,
        "T",
        7,
    )
    .unwrap();
    let expected = serde_json::to_string_pretty(&json!({
        "version": 4, "future": { "nested": [1, 2] }, "custom": "x", "title": "T", "updatedAt": 7, "app": "capy"
    }))
    .unwrap();
    assert_eq!(meta, expected);
    let parsed: serde_json::Value = serde_json::from_str(&meta).unwrap();
    assert_eq!(parsed["version"], 4);
    assert_eq!(parsed["future"], json!({ "nested": [1, 2] }));
    assert_eq!(parsed["custom"], "x");
    assert_eq!(parsed["title"], "T");
    assert_eq!(parsed["updatedAt"], 7);
    assert_eq!(parsed["app"], "capy");

    assert!(archive::merged_meta("not json", "T", 1)
        .unwrap_err()
        .contains("meta.json inválido"));
    let non_object = archive::merged_meta("[]", "T", 1).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&non_object).unwrap()["version"],
        3
    );
}

#[test]
fn json_header_and_version_parsing_follow_carpinote_rules() {
    let header =
        archive::JsonHeader::parse(r#"{"version":5,"version":3,"title":"A","title":"B"}"#).unwrap();
    assert!(header.version > MAX_DOC_VERSION);
    assert_eq!(header.title, "A");
    let header = archive::JsonHeader::parse("[1,2,3]").unwrap();
    assert_eq!(header.version, FORMAT_VERSION);
    assert_eq!(header.title, "");
    let header = archive::JsonHeader::parse(r#"{"title":"Sin","version":4}"#).unwrap();
    assert_eq!(header.version, 4);
    assert_eq!(header.title, "Sin");
    assert!(archive::JsonHeader::parse("not json").is_none());

    assert_eq!(archive::version_of(&json!({})), 3);
    assert_eq!(archive::version_of(&json!({ "version": 4 })), 4);
    assert_eq!(archive::version_of(&json!({ "version": 5 })), 5);
    for invalid in [
        json!({ "version": 4.5 }),
        json!({ "version": "v5" }),
        json!({ "version": "4" }),
        json!({ "version": -1 }),
        json!({ "version": null }),
    ] {
        assert!(archive::version_of(&invalid) > MAX_DOC_VERSION, "{invalid}");
    }

    assert_eq!(
        archive::payload_version(r#"{"version":3}"#, r#"{"version":4}"#),
        4
    );
    assert!(archive::payload_version(r#"{"blocks":[]}"#, "{}") == FORMAT_VERSION);
    assert!(archive::payload_version(r#"{"version":4.5}"#, "{}") > MAX_DOC_VERSION);
    assert!(archive::payload_version("not json", r#"{"version":3}"#) == FORMAT_VERSION);
}

#[test]
fn source_version_follows_fail_closed_rules() {
    assert_eq!(archive::source_version(b""), FORMAT_VERSION);
    assert_eq!(
        archive::source_version(&zip_text(&[("meta.json", r#"{"title":"Sin versión"}"#)])),
        FORMAT_VERSION
    );
    assert_eq!(
        archive::source_version(&zip_text(&[("doc.json", r#"{"blocks":[]}"#)])),
        FORMAT_VERSION
    );
    assert_eq!(
        archive::source_version(&zip_text(&[("meta.json", r#"{"version":4}"#)])),
        4
    );

    for (name, meta, doc) in [
        (
            "null",
            r#"{"version":3}"#,
            r#"{"version":null,"blocks":[]}"#,
        ),
        (
            "float",
            r#"{"version":3}"#,
            r#"{"version":4.5,"blocks":[]}"#,
        ),
        (
            "string",
            r#"{"version":3}"#,
            r#"{"version":"v5","blocks":[]}"#,
        ),
        (
            "negative",
            r#"{"version":3}"#,
            r#"{"version":-1,"blocks":[]}"#,
        ),
        (
            "duplicate-doc",
            r#"{"version":3}"#,
            r#"{"version":3,"version":3,"blocks":[]}"#,
        ),
        (
            "duplicate-meta",
            r#"{"version":3,"version":3}"#,
            r#"{"version":3,"blocks":[]}"#,
        ),
        ("corrupt", r#"{"version":4}"#, "not json"),
    ] {
        let bytes = zip_text(&[("meta.json", meta), ("doc.json", doc)]);
        assert!(archive::source_version(&bytes) > MAX_DOC_VERSION, "{name}");
        let opened = archive::open(&bytes).unwrap();
        assert!(opened.source_version > MAX_DOC_VERSION, "{name}");
        if name == "corrupt" {
            assert!(opened.doc_json.is_none(), "{name}");
        }
    }

    let corrupt = zip_text(&[("meta.json", r#"{"version":4}"#), ("doc.json", "not json")]);
    assert!(archive::open(&corrupt).unwrap().source_version > MAX_DOC_VERSION);
}

struct LazyDocReader<'a> {
    prefix: &'a [u8],
    byte: u8,
    remaining: u64,
    pos: usize,
}

impl<'a> LazyDocReader<'a> {
    fn new(prefix: &'a [u8], byte: u8, remaining: u64) -> Self {
        Self {
            prefix,
            byte,
            remaining,
            pos: 0,
        }
    }
}

impl Read for LazyDocReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pos < self.prefix.len() {
            let count = buf.len().min(self.prefix.len() - self.pos);
            buf[..count].copy_from_slice(&self.prefix[self.pos..self.pos + count]);
            self.pos += count;
            return Ok(count);
        }
        if self.remaining == 0 {
            return Ok(0);
        }
        let count = (buf.len() as u64).min(self.remaining) as usize;
        buf[..count].fill(self.byte);
        self.remaining -= count as u64;
        Ok(count)
    }
}

#[test]
fn version_probe_is_bounded_on_lazily_generated_huge_doc_json() {
    let declared = 400 * 1024 * 1024;
    let mut huge_key = LazyDocReader::new(br#"{"#, b'a', declared - 2);
    let started = std::time::Instant::now();
    assert_eq!(
        archive::read_version_from(&mut huge_key, declared, "doc.json"),
        VersionRead::Oversized
    );
    assert!(started.elapsed() < std::time::Duration::from_secs(5));

    let mut version_early = LazyDocReader::new(br#"{"version":3,"pad":""#, b'x', declared - 22);
    assert_eq!(
        archive::read_version_from(&mut version_early, declared, "doc.json"),
        VersionRead::Oversized
    );
}

#[test]
fn source_version_streams_a_large_doc_without_a_size_limit() {
    let mut doc = String::from(r#"{"version":3,"title":"Big","blocks":[],"pad":""#);
    doc.push_str(&"x".repeat(2 * 1024 * 1024));
    doc.push_str(r#""}"#);
    let bytes = zip_text(&[
        ("meta.json", r#"{"version":3,"title":"Big"}"#),
        ("doc.json", &doc),
    ]);
    assert_eq!(archive::source_version(&bytes), 3);
    let opened = archive::open(&bytes).unwrap();
    assert_eq!(opened.source_version, 3);
}

#[test]
fn source_version_rejects_truncated_doc_as_future() {
    let mut doc = String::from(r#"{"version":3,"pad":""#);
    doc.push_str(&"x".repeat(2 * 1024 * 1024));
    let bytes = zip_text(&[("doc.json", &doc)]);
    assert_eq!(archive::source_version(&bytes), MAX_DOC_VERSION + 1);
    assert_eq!(
        archive::open(&bytes).unwrap().source_version,
        MAX_DOC_VERSION + 1
    );
}

#[test]
fn open_rejects_unsafe_paths_lying_headers_and_handles_zero_bytes() {
    for (name, bad_path) in [
        ("zip-slip", "../evil.txt"),
        ("nested-slip", "assets/../evil.png"),
        ("absolute", "/abs.txt"),
        ("backslash", "assets\\evil.txt"),
    ] {
        let bytes = stored_zip(&[(bad_path, b"x")]);
        let err = archive::open(&bytes).unwrap_err();
        assert!(err.contains("insegura"), "{name}: {err}");
        assert!(archive::needed_bytes_to_open(&bytes).is_err(), "{name}");
    }

    // Names capy accepts are kept untouched when reading; hosts map them to safe staged names.
    let unusual = stored_zip(&[
        ("meta.json", br#"{"version":3,"title":"Unusual"}"#),
        ("assets/.DS_Store", b"junk"),
        ("assets/aux.png", b"aux"),
        ("assets/a:b.png", b"colon"),
    ]);
    let opened = archive::open(&unusual).unwrap();
    assert_eq!(opened.assets.len(), 3);
    assert_eq!(opened.assets[0].archive_path, "assets/.DS_Store");
    assert_eq!(opened.assets[1].asset_name, "aux.png");
    assert_eq!(opened.assets[2].archive_path, "assets/a:b.png");
    for asset in &opened.assets {
        let expected = match asset.asset_name.as_str() {
            ".DS_Store" => b"junk".as_slice(),
            "aux.png" => b"aux".as_slice(),
            _ => b"colon".as_slice(),
        };
        assert_eq!(
            archive::asset_bytes(&unusual, asset.entry_index).unwrap(),
            expected
        );
    }

    let nested = stored_zip(&[
        ("meta.json", br#"{"version":3,"title":"Nested"}"#),
        ("assets/.DS_Store", b"junk"),
        ("assets/sub/x.png", b"img"),
    ]);
    let opened = archive::open(&nested).unwrap();
    assert_eq!(opened.assets.len(), 2);
    assert_eq!(opened.assets[1].archive_path, "assets/sub/x.png");
    assert_eq!(opened.assets[1].asset_name, "x.png");
    assert_eq!(
        archive::asset_bytes(&nested, opened.assets[1].entry_index).unwrap(),
        b"img"
    );

    let empty = archive::open(b"").unwrap();
    assert_eq!(empty, archive::Opened::default());
    assert_eq!(empty.source_version, FORMAT_VERSION);
    assert_eq!(empty.meta, "{}");
    assert_eq!(archive::source_version(b""), FORMAT_VERSION);
    assert_eq!(
        archive::inspect(b"").unwrap(),
        archive::Inspection::default()
    );
    assert_eq!(archive::needed_bytes_to_open(b"").unwrap(), 0);
    assert_eq!(archive::needed_memory_to_open(b"").unwrap(), 0);

    let mut lying = stored_zip(&[("assets/01-evil.png", b"0123456789")]);
    patch_zip_entry_sizes(&mut lying, "assets/01-evil.png", 4);
    let err = archive::asset_bytes(&lying, 0).unwrap_err();
    assert!(err.contains("declarado") || err.contains("tamaño"), "{err}");
    let err = archive::open(&lying).unwrap_err();
    assert!(err.contains("declarado") || err.contains("tamaño"), "{err}");
}

#[test]
fn needed_bytes_and_memory_estimate_follow_archive_entries() {
    let doc = json!({
        "version": 3,
        "title": "Mem",
        "blocks": [{ "id": "b1", "type": "paragraph", "children": [{ "type": "text", "text": "hola" }] }]
    })
    .to_string();
    let meta = r#"{"version":3,"title":"Mem"}"#;
    let markdown = "# Mem\n";
    let asset = b"0123456789";
    let bytes = zip_with(&[
        (
            "note.md",
            markdown.as_bytes(),
            zip::CompressionMethod::Deflated,
        ),
        ("doc.json", doc.as_bytes(), zip::CompressionMethod::Deflated),
        (
            "meta.json",
            meta.as_bytes(),
            zip::CompressionMethod::Deflated,
        ),
        ("assets/01-a.bin", asset, zip::CompressionMethod::Stored),
    ]);
    let declared_total = (markdown.len() + doc.len() + meta.len() + asset.len()) as u64;
    assert_eq!(
        archive::needed_bytes_to_open(&bytes).unwrap(),
        bytes.len() as u64 + declared_total
    );

    let doc_stats = archive::scan_json_bytes(doc.as_bytes(), "doc.json").unwrap();
    let meta_stats = archive::scan_json_bytes(meta.as_bytes(), "meta.json").unwrap();
    let expected = archive::estimated_open_memory(&doc_stats, &meta_stats, markdown.len() as u64);
    assert_eq!(archive::needed_memory_to_open(&bytes).unwrap(), expected);
}

#[test]
fn media_limits_depend_on_the_kind() {
    assert_eq!(archive::media_limit("a.PNG"), Some(MAX_IMAGE_BYTES));
    assert_eq!(archive::media_limit("clip.mp4"), Some(MAX_ASSET_BYTES));
    assert_eq!(archive::media_limit("voz.opus"), Some(MAX_AUDIO_BYTES));
    assert_eq!(archive::media_limit("x.exe"), None);
    assert_eq!(archive::media_limit("noext"), None);
    assert_eq!(archive::asset_limit("a.PNG"), MAX_IMAGE_BYTES);
    assert_eq!(archive::asset_limit("clip.mp4"), MAX_ASSET_BYTES);
    assert_eq!(archive::asset_limit("voz.opus"), MAX_AUDIO_BYTES);
    assert_eq!(archive::asset_limit("data.bin"), MAX_ASSET_BYTES);
    assert_eq!(archive::asset_limit("noext"), MAX_ASSET_BYTES);
    assert_eq!(archive::media_limit_bytes("clip.mp4"), MAX_ASSET_BYTES);
    assert_eq!(archive::media_limit_bytes("png"), MAX_IMAGE_BYTES);
    assert_eq!(archive::media_limit_bytes("MP3"), MAX_AUDIO_BYTES);
    assert_eq!(archive::media_limit_bytes("noext"), MAX_ASSET_BYTES);
}

#[test]
fn inspect_reports_sizes_largest_ratio_and_warnings() {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("meta.json", stored).unwrap();
    zip.write_all(br#"{"version":4,"title":"Big"}"#).unwrap();
    let chips: Vec<serde_json::Value> = (0..25)
        .map(|i| json!({ "type": "chip", "id": format!("c{i}"), "archivePath": format!("assets/{:03}-x.png", i + 1), "assetName": "x.png", "sizeBytes": 1 }))
        .collect();
    let doc = json!({ "version": 4, "title": "Big", "blocks": [{ "id": "b1", "type": "paragraph", "children": chips }] });
    zip.start_file("doc.json", stored).unwrap();
    zip.write_all(doc.to_string().as_bytes()).unwrap();
    zip.start_file("assets/01-big.mp4", stored).unwrap();
    zip.write_all(b"small body").unwrap();
    for i in 1..10 {
        zip.start_file(format!("assets/{:02}-f{i}.bin", i + 1), stored)
            .unwrap();
        zip.write_all(b"x").unwrap();
    }
    let mut bytes = zip.finish().unwrap().into_inner();
    patch_zip_entry_sizes(&mut bytes, "assets/01-big.mp4", 60 * 1024 * 1024);

    let info = archive::inspect(&bytes).unwrap();
    assert!(info.entries >= 12);
    assert!(info.uncompressed_bytes >= 60 * 1024 * 1024);
    assert_eq!(info.largest.name, "assets/01-big.mp4");
    assert!(info.largest.bytes >= 60 * 1024 * 1024);
    assert!(info.ratio >= 1.0);
    assert!(
        info.warnings.iter().any(|w| w.contains("adjunto")),
        "{:?}",
        info.warnings
    );
    assert!(
        info.warnings.iter().any(|w| w.contains("01-big.mp4")),
        "{:?}",
        info.warnings
    );
    assert!(
        !info.warnings.iter().any(|w| w.contains("ratio")),
        "{:?}",
        info.warnings
    );
}

#[test]
fn inspect_warns_about_high_compression_ratio() {
    let doc = format!(r#""{}""#, "x".repeat(1024 * 1024));
    let bytes = zip_with(&[("doc.json", doc.as_bytes(), zip::CompressionMethod::Deflated)]);
    let info = archive::inspect(&bytes).unwrap();
    assert!(info.ratio > MAX_COMPRESSION_RATIO as f64, "{}", info.ratio);
    assert!(
        info.warnings.iter().any(|w| w.contains("ratio")),
        "{:?}",
        info.warnings
    );
}

#[test]
fn inspect_skips_a_huge_doc_json_and_warns_instead_of_reading_it() {
    let mut bytes = stored_zip(&[
        ("meta.json", br#"{"version":3,"title":"Huge"}"#),
        ("doc.json", b"{"),
    ]);
    patch_zip_entry_sizes(&mut bytes, "doc.json", 400 * 1024 * 1024);

    let info = archive::inspect(&bytes).unwrap();
    assert!(info.uncompressed_bytes >= 400 * 1024 * 1024);
    assert!(
        info.warnings
            .iter()
            .any(|w| w.contains("doc.json muy grande")),
        "{:?}",
        info.warnings
    );
    assert_eq!(archive::source_version(&bytes), FORMAT_VERSION);
}

#[test]
fn inspect_streams_a_large_doc_json_for_chips() {
    let chips: Vec<serde_json::Value> = (0..21)
        .map(|i| json!({ "type": "chip", "id": format!("c{i}"), "archivePath": "assets/01-a.png", "assetName": "a.png", "sizeBytes": 1 }))
        .collect();
    let mut doc = format!(
        r#"{{"version":3,"title":"Big","blocks":[{{"id":"b1","type":"paragraph","children":{}}}],"pad":""#,
        serde_json::Value::Array(chips)
    );
    doc.push_str(&"x".repeat(1024 * 1024));
    doc.push_str(r#""}"#);
    let bytes = stored_zip(&[("doc.json", doc.as_bytes())]);
    let info = archive::inspect(&bytes).unwrap();
    assert!(info.uncompressed_bytes > 1024 * 1024);
    assert!(
        info.warnings
            .iter()
            .any(|w| w.contains("21") && w.contains("adjunto")),
        "{:?}",
        info.warnings
    );
}

#[test]
fn inspect_counts_legacy_image_blocks_and_ignores_associated_files() {
    let blocks: Vec<serde_json::Value> = (0..21)
        .map(|i| json!({ "id": format!("b{i}"), "type": "image", "archivePath": "assets/01-a.png", "assetName": "a.png" }))
        .collect();
    let doc = json!({ "version": 3, "title": "Images", "blocks": blocks });
    let mut entries: Vec<(String, Vec<u8>)> =
        vec![("doc.json".into(), doc.to_string().into_bytes())];
    for i in 0..30 {
        entries.push((format!("assets/{:02}-f{}.bin", i + 1, i), vec![b'x']));
    }
    let borrowed: Vec<(&str, &[u8])> = entries
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.as_slice()))
        .collect();
    let bytes = stored_zip(&borrowed);
    let info = archive::inspect(&bytes).unwrap();
    assert!(
        info.warnings
            .iter()
            .any(|w| w.contains("21") && w.contains("adjunto")),
        "{:?}",
        info.warnings
    );

    let associated_doc = json!({
        "version": 3,
        "title": "One chip",
        "blocks": [{ "id": "b1", "type": "paragraph", "children": [
            { "type": "chip", "id": "c1", "archivePath": "assets/01-a.png", "assetName": "a.png", "sizeBytes": 1,
              "files": [{ "archivePath": "assets/01-data.json", "assetName": "data.json" }] }
        ] }]
    });
    let mut associated: Vec<(String, Vec<u8>)> =
        vec![("doc.json".into(), associated_doc.to_string().into_bytes())];
    for i in 0..30 {
        associated.push((format!("assets/{:02}-f{}.bin", i + 2, i), vec![b'x']));
    }
    let borrowed: Vec<(&str, &[u8])> = associated
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.as_slice()))
        .collect();
    let info = archive::inspect(&stored_zip(&borrowed)).unwrap();
    assert!(
        !info.warnings.iter().any(|w| w.contains("adjunto")),
        "{:?}",
        info.warnings
    );
}

#[test]
fn inspect_warns_when_needed_memory_exceeds_half_available() {
    let bytes = zip_text(&[
        ("meta.json", r#"{"version":3,"title":"Mem"}"#),
        ("doc.json", r#"{"version":3,"blocks":[]}"#),
        ("note.md", "# Mem\n"),
    ]);
    let tight =
        archive::inspect_with_memory(&bytes, || Ok((10 * 1024 * 1024 * 1024, 100))).unwrap();
    assert!(
        tight.warnings.iter().any(|w| w.contains("memoria")),
        "{:?}",
        tight.warnings
    );
    let generous = archive::inspect_with_memory(&bytes, || {
        Ok((10 * 1024 * 1024 * 1024, 10 * 1024 * 1024 * 1024))
    })
    .unwrap();
    assert!(
        !generous.warnings.iter().any(|w| w.contains("memoria")),
        "{:?}",
        generous.warnings
    );
    let plain = archive::inspect(&bytes).unwrap();
    assert!(
        !plain.warnings.iter().any(|w| w.contains("memoria")),
        "{:?}",
        plain.warnings
    );
}

#[test]
fn inspect_warns_about_a_large_history_bundle_without_blocking() {
    let mut bytes = stored_zip(&[("history.bundle", b"bundle")]);
    let below = archive::inspect(&bytes).unwrap();
    assert!(
        !below.warnings.iter().any(|w| w.contains("historial")),
        "{:?}",
        below.warnings
    );
    patch_zip_entry_sizes(&mut bytes, "history.bundle", 51 * 1024 * 1024);
    let info = archive::inspect(&bytes).unwrap();
    assert!(
        info.warnings.iter().any(|w| w.contains("historial")),
        "{:?}",
        info.warnings
    );
    assert_eq!(info.warnings.len(), 1, "{:?}", info.warnings);
}

#[test]
fn scanner_counts_values_blocks_table_cells_and_chips() {
    let doc = r#"{"version":3,"title":"T","blocks":[{"id":"b1","type":"paragraph","children":[{"type":"chip","id":"c1"}]},{"id":"b2","type":"table","rows":[[[],[],[]],[[],[]]]}]}"#;
    let stats = archive::scan_json_bytes(doc.as_bytes(), "doc.json").unwrap();
    assert_eq!(stats.raw_bytes, doc.len() as u64);
    assert!(stats.string_bytes > 0);
    assert!(stats.values > 0);
    assert_eq!(stats.blocks, 2);
    assert_eq!(stats.table_cells, 5);
    assert_eq!(stats.chips, 1);
}

#[test]
fn newlines_in_strings_cost_a_line_box_each() {
    let raw = format!(
        r#"{{"version":3,"blocks":[{{"id":"b1","type":"paragraph","children":[{{"type":"text","text":"{}"}}]}}]}}"#,
        "\\n".repeat(100_000)
    );
    let stats = archive::scan_json_bytes(raw.as_bytes(), "doc.json").unwrap();
    assert_eq!(stats.line_breaks, 100_000);
    let estimate = archive::estimated_doc_memory(&stats, 0);
    assert!(estimate >= 512 * 100_000, "{estimate}");
}

#[test]
fn structural_memory_estimate_scales_with_json_structure() {
    let cells = 10_000usize;
    let row = format!("[{}]", vec!["[]"; cells].join(","));
    let doc = format!(
        r#"{{"version":3,"title":"T","blocks":[{{"id":"b1","type":"table","rows":[{row}]}}]}}"#
    );
    let stats = archive::scan_json_bytes(doc.as_bytes(), "doc.json").unwrap();
    assert_eq!(stats.table_cells, cells as u64);
    let estimate = archive::estimated_doc_memory(&stats, 0);
    assert!(estimate >= cells as u64 * DOM_NODE_COST, "{estimate}");

    let arrays = format!("[{}]", vec!["[]"; 1000].join(","));
    let stats = archive::scan_json_bytes(arrays.as_bytes(), "doc.json").unwrap();
    let estimate = archive::estimated_json_memory(&stats);
    assert!(
        estimate >= 31 * arrays.len() as u64,
        "{estimate} vs {}",
        arrays.len()
    );

    let mut objects = String::from("[");
    for i in 0..1000 {
        if i > 0 {
            objects.push(',');
        }
        objects.push_str(&format!(r#"{{"k{i}":0}}"#));
    }
    objects.push(']');
    let stats = archive::scan_json_bytes(objects.as_bytes(), "doc.json").unwrap();
    let estimate = archive::estimated_json_memory(&stats);
    assert!(
        estimate >= 31 * objects.len() as u64,
        "{estimate} vs {}",
        objects.len()
    );

    let counter = archive::JsonStats {
        raw_bytes: 10,
        values: 2,
        string_bytes: 4,
        line_breaks: 1,
        blocks: 1,
        table_cells: 2,
        chips: 3,
    };
    assert_eq!(
        archive::estimated_json_memory(&counter),
        10 * JSON_BYTE_COST + 2 * JSON_VALUE_COST
    );
    assert_eq!(
        archive::estimated_draft_memory(&counter),
        10 * JSON_BYTE_COST + 2 * JSON_VALUE_COST + 6 * DOM_NODE_COST + 512
    );
}

#[test]
fn threshold_warnings_only_report_crossed_thresholds() {
    let snapshot =
        |value: serde_json::Value| serde_json::from_value::<ThresholdSnapshot>(value).unwrap();
    let keys = |before: &ThresholdSnapshot, after: &ThresholdSnapshot| -> Vec<String> {
        archive::threshold_warnings(before, after)
            .into_iter()
            .map(|warning| warning.key)
            .collect()
    };

    assert!(keys(
        &snapshot(json!({ "attachments": MAX_IMAGES })),
        &snapshot(json!({ "attachments": MAX_IMAGES + 1 }))
    )
    .contains(&"attachments".to_string()));
    assert!(keys(
        &snapshot(json!({ "attachments": MAX_IMAGES + 1 })),
        &snapshot(json!({ "attachments": MAX_IMAGES + 2 }))
    )
    .is_empty());
    assert!(keys(
        &snapshot(json!({ "totalBytes": MAX_ARCHIVE_BYTES })),
        &snapshot(json!({ "totalBytes": MAX_ARCHIVE_BYTES + 1 }))
    )
    .contains(&"noteSize".to_string()));
    assert!(keys(
        &snapshot(json!({ "blocks": MAX_BLOCKS })),
        &snapshot(json!({ "blocks": MAX_BLOCKS + 1 }))
    )
    .contains(&"blocks".to_string()));
    assert!(keys(
        &snapshot(json!({ "blocks": MAX_BLOCKS + 1 })),
        &snapshot(json!({ "blocks": MAX_BLOCKS + 2 }))
    )
    .is_empty());
    assert!(keys(
        &snapshot(json!({ "tableRows": MAX_TABLE_ROWS })),
        &snapshot(json!({ "tableRows": MAX_TABLE_ROWS + 1 }))
    )
    .contains(&"tableRows".to_string()));
    assert!(keys(
        &snapshot(json!({ "tableCols": MAX_TABLE_COLS })),
        &snapshot(json!({ "tableCols": MAX_TABLE_COLS + 1 }))
    )
    .contains(&"tableCols".to_string()));
    assert!(keys(
        &snapshot(json!({ "chars": MAX_TEXT_CHARS })),
        &snapshot(json!({ "chars": MAX_TEXT_CHARS + 1 }))
    )
    .contains(&"chars".to_string()));
    assert!(keys(
        &snapshot(json!({ "chars": MAX_TEXT_CHARS + 1 })),
        &snapshot(json!({ "chars": MAX_TEXT_CHARS + 2 }))
    )
    .is_empty());

    for (name, limit) in [
        ("clip.mp4", MAX_ASSET_BYTES),
        ("voz.mp3", MAX_AUDIO_BYTES),
        ("foto.png", MAX_IMAGE_BYTES),
        ("data.bin", MAX_ASSET_BYTES),
    ] {
        let crossed = snapshot(json!({}));
        let after = snapshot(json!({ "file": { "name": name, "bytes": limit + 1 } }));
        assert!(
            keys(&crossed, &after).contains(&"fileSize".to_string()),
            "{name}"
        );
        let after_at_limit = snapshot(json!({ "file": { "name": name, "bytes": limit } }));
        assert!(keys(&crossed, &after_at_limit).is_empty(), "{name}");
    }

    let before = snapshot(json!({
        "attachments": MAX_IMAGES, "blocks": MAX_BLOCKS, "tableRows": MAX_TABLE_ROWS, "tableCols": MAX_TABLE_COLS,
        "chars": MAX_TEXT_CHARS, "totalBytes": MAX_ARCHIVE_BYTES,
        "files": [{ "name": "clip.mp4", "bytes": MAX_ASSET_BYTES }]
    }));
    let after = before.clone();
    assert!(archive::threshold_warnings(&before, &after).is_empty());

    let before = snapshot(
        json!({ "files": [{ "key": "a", "name": "clip.mp4", "bytes": MAX_ASSET_BYTES }] }),
    );
    let after = snapshot(
        json!({ "file": { "key": "a", "name": "clip.mp4", "bytes": MAX_ASSET_BYTES + 1 } }),
    );
    let warnings = archive::threshold_warnings(&before, &after);
    assert_eq!(warnings.len(), 1);
    let value = serde_json::to_value(&warnings[0]).unwrap();
    assert_eq!(value["key"], "fileSize");
    assert_eq!(value["name"], "clip.mp4");
    assert_eq!(value["bytes"], MAX_ASSET_BYTES + 1);
    assert_eq!(value["limit"], MAX_ASSET_BYTES);
    assert!(value.get("n").is_none());
}

#[test]
fn limits_exposes_every_threshold_and_extension_list() {
    let limits = archive::limits();
    assert_eq!(limits.format_version, FORMAT_VERSION);
    assert_eq!(limits.max_doc_version, MAX_DOC_VERSION);
    assert_eq!(limits.max_doc_json_version, MAX_DOC_VERSION);
    assert_eq!(limits.max_blocks, MAX_BLOCKS);
    assert_eq!(limits.max_images, MAX_IMAGES);
    assert_eq!(limits.max_assets, archive::MAX_ASSETS);
    assert_eq!(limits.max_table_rows, MAX_TABLE_ROWS);
    assert_eq!(limits.max_table_cols, MAX_TABLE_COLS);
    assert_eq!(limits.max_text_chars, MAX_TEXT_CHARS);
    assert_eq!(limits.max_image_bytes, MAX_IMAGE_BYTES);
    assert_eq!(limits.max_audio_bytes, MAX_AUDIO_BYTES);
    assert_eq!(limits.max_asset_bytes, MAX_ASSET_BYTES);
    assert_eq!(limits.max_archive_bytes, MAX_ARCHIVE_BYTES);
    assert_eq!(limits.max_uncompressed_bytes, MAX_UNCOMPRESSED_BYTES);
    assert_eq!(limits.max_compression_ratio, MAX_COMPRESSION_RATIO);
    assert_eq!(
        limits.max_history_bundle_bytes,
        archive::MAX_HISTORY_BUNDLE_BYTES
    );
    assert_eq!(limits.image_exts, IMAGE_EXTS);
    assert_eq!(limits.video_exts, VIDEO_EXTS);
    assert_eq!(limits.audio_exts, AUDIO_EXTS);
    assert_eq!(limits.already_compressed_exts, ALREADY_COMPRESSED);

    let value = serde_json::to_value(&limits).unwrap();
    assert_eq!(value["maxImages"], MAX_IMAGES);
    assert_eq!(value["maxAssets"], archive::MAX_ASSETS);
    assert_eq!(value["maxDocVersion"], MAX_DOC_VERSION);
    assert_eq!(value["maxDocJsonVersion"], MAX_DOC_VERSION);
    assert_eq!(value["maxCompressionRatio"], MAX_COMPRESSION_RATIO);
    assert_eq!(
        value["maxHistoryBundleBytes"],
        archive::MAX_HISTORY_BUNDLE_BYTES
    );
    assert_eq!(value["imageExts"], json!(IMAGE_EXTS));
    assert_eq!(value["videoExts"], json!(VIDEO_EXTS));
    assert_eq!(value["audioExts"], json!(AUDIO_EXTS));
    assert_eq!(value["alreadyCompressedExts"], json!(ALREADY_COMPRESSED));
    assert_eq!(
        serde_json::from_value::<archive::Limits>(value).unwrap(),
        limits
    );
}

#[test]
fn history_shape_rule_accepts_only_regular_blobs_and_flat_assets() {
    for path in [b"note.md".as_slice(), b"doc.json", b"meta.json"] {
        for mode in ["100644", "100755"] {
            let entry = validate_history_entry(path, mode, "blob", Some(0)).unwrap();
            let expected = match path {
                b"note.md" => HistoryEntry::Note,
                b"doc.json" => HistoryEntry::Doc,
                _ => HistoryEntry::Meta,
            };
            assert_eq!(entry, expected);
            assert!(validate_history_entry(path, mode, "blob", None).is_err());
            assert!(validate_history_entry(path, mode, "tree", Some(0)).is_err());
            assert!(validate_history_entry(path, "040000", "tree", None).is_err());
            assert!(validate_history_entry(path, "120000", "blob", Some(0)).is_err());
            assert!(validate_history_entry(path, "160000", "commit", None).is_err());
        }
    }
    assert_eq!(
        validate_history_entry("assets", "040000", "tree", None).unwrap(),
        HistoryEntry::AssetsTree
    );
    assert_eq!(
        validate_history_entry("assets/01-a.png", "100644", "blob", Some(3)).unwrap(),
        HistoryEntry::Asset
    );
    assert_eq!(
        validate_history_entry("assets/01-a.png", "100755", "blob", Some(3)).unwrap(),
        HistoryEntry::Asset
    );
    // Names capy accepts stay valid in history trees; staging maps them to safe disk names.
    assert_eq!(
        validate_history_entry("assets/aux.png", "100644", "blob", Some(3)).unwrap(),
        HistoryEntry::Asset
    );
    assert_eq!(
        validate_history_entry("assets/a:b.png", "100644", "blob", Some(3)).unwrap(),
        HistoryEntry::Asset
    );
    assert_eq!(
        validate_history_entry("assets/.hidden.png", "100644", "blob", Some(1)).unwrap(),
        HistoryEntry::Asset
    );

    for (path, mode, kind, size) in [
        ("assets", "100644", "blob", Some(1)),
        ("assets", "040000", "commit", None),
        ("assets/01-a.png", "120000", "blob", Some(1)),
        ("assets/01-a.png", "100644", "blob", None),
        ("assets/01-a.png", "100644", "tree", None),
        ("assets/sub/a.png", "100644", "blob", Some(1)),
        ("assets/", "100644", "blob", Some(1)),
        (".gitattributes", "100644", "blob", Some(1)),
        (".gitmodules", "100644", "blob", Some(1)),
        (".gitignore", "100644", "blob", Some(1)),
        ("other.txt", "100644", "blob", Some(1)),
        ("assets", "100644", "blob", Some(1)),
    ] {
        let err = validate_history_entry(path, mode, kind, size).unwrap_err();
        assert!(err.contains("historial"), "{path}: {err}");
    }
    let err = validate_history_entry(b"assets/\xff.png".as_slice(), "100644", "blob", Some(1))
        .unwrap_err();
    assert!(err.contains("historial"), "{err}");
}

#[test]
fn tree_shape_requires_root_files_and_rejects_duplicate_assets() {
    let mut shape = TreeShape::default();
    assert!(shape.finish().unwrap_err().contains("faltan"));
    shape.accept("note.md", "100644", "blob", Some(1)).unwrap();
    shape.accept("doc.json", "100644", "blob", Some(2)).unwrap();
    assert!(shape.finish().unwrap_err().contains("faltan"));
    shape
        .accept("meta.json", "100644", "blob", Some(3))
        .unwrap();
    shape.accept("assets", "040000", "tree", None).unwrap();
    shape
        .accept("assets/01-a.png", "100644", "blob", Some(4))
        .unwrap();
    shape.finish().unwrap();

    let err = shape.accept("assets", "040000", "tree", None).unwrap_err();
    assert!(err.contains("duplicado"), "{err}");
    assert!(TreeShape::default()
        .accept("note.md", "100644", "blob", None)
        .is_err());
}

#[test]
fn is_plain_name_rejects_separators_and_hidden_names() {
    assert!(archive::is_plain_name("01-a.png"));
    assert!(archive::is_plain_name("console.png"));
    assert!(archive::is_plain_name("auxiliar.txt"));
    assert!(archive::is_plain_name("com10.txt"));
    assert!(archive::is_plain_name("lpt0.png"));
    assert!(archive::is_plain_name("file..name.png"));
    for bad in [
        "",
        ".hidden",
        "a/b",
        "a\\b",
        "a\0b",
        "a:b",
        "stream:ads",
        "a\nb",
        "a\rb",
        "a\tb",
        "a\x7fb",
        "a\u{85}b",
        "a<b",
        "a>b",
        "a\"b",
        "a|b",
        "a?b",
        "a*b",
        "trailing.",
        "trailing ",
    ] {
        assert!(!archive::is_plain_name(bad), "{bad:?}");
    }
}

#[test]
fn is_plain_name_rejects_windows_reserved_device_names_on_every_platform() {
    for bad in [
        "CON",
        "prn",
        "AUX",
        "nul",
        "con.txt",
        "Prn.tar.gz",
        "aux.png",
        "NUL.",
        "COM1",
        "com1.png",
        "COM9.txt",
        "LPT1",
        "lpt9.tar",
        "COM1.",
        "LPT9 ",
    ] {
        assert!(!archive::is_plain_name(bad), "{bad:?}");
    }
    for bad in ["CON ", "NUL..png"] {
        assert!(!archive::is_plain_name(bad), "{bad:?}");
    }
}

#[test]
fn deeply_nested_meta_and_doc_open_read_only_and_pack_rejects_meta() {
    let depth = 200_000usize;
    let deep_meta = format!(
        r#"{{"version":3,"title":"Deep","deep":{}{}}}"#,
        "[".repeat(depth),
        "]".repeat(depth)
    );
    let meta_bytes = zip_text(&[("meta.json", &deep_meta)]);

    let opened = archive::open(&meta_bytes).unwrap();
    assert_eq!(
        opened.read_only_reason.as_deref(),
        Some("meta.json demasiado anidado")
    );
    assert_eq!(opened.source_version, 3);
    assert_eq!(archive::source_version(&meta_bytes), 3);
    assert_eq!(opened.meta, deep_meta);

    let mut input = base_input();
    input.meta = deep_meta.clone();
    let err = archive::pack(input, 1).unwrap_err();
    assert_eq!(err, "meta.json demasiado anidado");
    assert!(archive::merged_meta(&deep_meta, "T", 1)
        .unwrap_err()
        .contains("meta.json demasiado anidado"));

    let deep_meta_late_version = format!(
        r#"{{"deep":{}{},"version":4}}"#,
        "[".repeat(depth),
        "]".repeat(depth)
    );
    let late_bytes = zip_text(&[("meta.json", &deep_meta_late_version)]);
    let opened = archive::open(&late_bytes).unwrap();
    assert_eq!(
        opened.read_only_reason.as_deref(),
        Some("meta.json demasiado anidado")
    );
    assert_eq!(opened.source_version, 4);
    assert_eq!(archive::source_version(&late_bytes), 4);

    let deep_doc = format!(
        r#"{{"version":3,"title":"Deep","blocks":[],"deep":{}{}}}"#,
        "[".repeat(depth),
        "]".repeat(depth)
    );
    let doc_bytes = zip_text(&[
        ("meta.json", r#"{"version":3,"title":"Deep"}"#),
        ("doc.json", &deep_doc),
    ]);
    let opened = archive::open(&doc_bytes).unwrap();
    assert_eq!(
        opened.read_only_reason.as_deref(),
        Some("doc.json demasiado anidado")
    );
    assert_eq!(opened.source_version, 3);
    assert_eq!(archive::source_version(&doc_bytes), 3);
    assert_eq!(opened.doc_json.as_deref(), Some(deep_doc.as_str()));
    let mut input = base_input();
    input.doc_json = deep_doc;
    let err = archive::pack(input, 1).unwrap_err();
    assert_eq!(err, "doc.json demasiado anidado");
}

#[test]
fn version_probe_skips_large_keys_and_strings_without_buffering() {
    let large_key = "k".repeat(2 * 1024 * 1024);
    let doc = format!(r#"{{"{large_key}":0,"version":3}}"#);
    let bytes = zip_text(&[("doc.json", &doc)]);
    let started = std::time::Instant::now();
    assert_eq!(archive::source_version(&bytes), 3);
    assert!(started.elapsed() < std::time::Duration::from_secs(5));

    let huge_version = format!(r#"{{"version":"{}"}}"#, "v".repeat(2 * 1024 * 1024));
    let bytes = zip_text(&[("doc.json", &huge_version)]);
    assert!(archive::source_version(&bytes) > MAX_DOC_VERSION);

    let mut lazy = LazyDocReader::new(br#"{"version":""#, b'x', 400 * 1024 * 1024);
    assert_eq!(
        archive::read_version_from(&mut lazy, 400 * 1024 * 1024, "doc.json"),
        VersionRead::Oversized
    );
}

fn version_probe_cases() -> Vec<(&'static str, Vec<u8>, u64)> {
    vec![
        (
            "version -0",
            br#"{"version":-0}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "version leading zero",
            br#"{"version":01}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "leading zero in blocks",
            br#"{"blocks":[01]}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "lone high surrogate key",
            br#"{"\ud800":1,"blocks":[]}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "raw invalid utf8 key",
            b"{\"\xff\":1,\"blocks\":[]}".to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "raw control key",
            b"{\"a\x01\":1}".to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        ("top-level array", b"[1]".to_vec(), MAX_DOC_VERSION + 1),
        ("nested array", b"[[1]]".to_vec(), MAX_DOC_VERSION + 1),
        ("empty array", b"[]".to_vec(), 3),
        ("spaced empty array", b"[ ]".to_vec(), 3),
        ("top-level string", b"\"x\"".to_vec(), 3),
        (
            "top-level string lone high surrogate",
            br#""\ud800""#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "top-level string lone low surrogate",
            br#""\udc00""#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "top-level string mismatched surrogate",
            br#""\ud800\u0041""#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "top-level string valid surrogate pair",
            br#""\ud83d\ude00""#.to_vec(),
            3,
        ),
        ("top-level number", b"123".to_vec(), 3),
        ("top-level true", b"true".to_vec(), 3),
        ("top-level null", b"null".to_vec(), 3),
        ("escaped version key", br#"{"\u0076ersion":4}"#.to_vec(), 4),
        (
            "nested version ignored",
            br#"{"a":{"version":5},"version":3}"#.to_vec(),
            3,
        ),
        ("only nested version", br#"{"a":{"version":5}}"#.to_vec(), 3),
        (
            "valid surrogate pair",
            br#"{"emoji":"\ud83d\ude00","version":3}"#.to_vec(),
            3,
        ),
        (
            "valid utf8 key",
            r#"{"ñ":1,"version":3}"#.as_bytes().to_vec(),
            3,
        ),
        (
            "lone low surrogate",
            br#"{"\udc00":1}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "high surrogate without low",
            br#"{"\ud800x":1}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "raw control value",
            b"{\"a\":\"x\x01\"}".to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "invalid utf8 value",
            b"{\"a\":\"\xc0\xaf\"}".to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "fraction without digit",
            br#"{"version":3.}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "exponent without digit",
            br#"{"version":3e}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "exponent missing digits",
            br#"{"a":1e+}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "invalid escape",
            br#"{"a":"\x"}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "trailing garbage after version",
            br#"{"version":3} x"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "truncated after version",
            br#"{"version":3"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "duplicate version",
            br#"{"version":3,"version":3}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "null version",
            br#"{"version":null}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "string version",
            br#"{"version":"v5"}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        (
            "float version",
            br#"{"version":4.5}"#.to_vec(),
            MAX_DOC_VERSION + 1,
        ),
        ("future version", br#"{"version":5}"#.to_vec(), 5),
        ("missing version", br#"{"blocks":[]}"#.to_vec(), 3),
    ]
}

fn zip_with_doc(meta: &str, doc: &[u8]) -> Vec<u8> {
    zip_with(&[
        ("meta.json", meta.as_bytes(), zip::CompressionMethod::Stored),
        ("doc.json", doc, zip::CompressionMethod::Stored),
    ])
}

#[test]
fn source_version_is_strict_and_matches_capy_on_fail_closed_rows() {
    for (name, doc, expected) in version_probe_cases() {
        let bytes = zip_with_doc(r#"{"version":3}"#, &doc);
        assert_eq!(archive::source_version(&bytes), expected, "{name}");
        let opened = archive::open(&bytes).unwrap();
        assert_eq!(opened.source_version, expected, "{name}: open");
        assert_eq!(
            opened.source_version,
            archive::source_version(&bytes),
            "{name}: open agreement"
        );
    }
}

#[test]
fn surrogate_escapes_in_values_and_nested_keys_stay_valid_v3() {
    let cases = [
        r#"{"version":3,"blocks":[{"text":"\ud800"}]}"#,
        r#"{"blocks":[{"text":"\ud800"}],"version":3}"#,
        r#"{"version":3,"t":"\udc00"}"#,
        r#"{"version":3,"t":"\ud800\u0041"}"#,
        r#"{"blocks":[{"\ud800":1}],"version":3}"#,
    ];
    for (index, text) in cases.iter().enumerate() {
        let doc_zip = zip_with_doc(r#"{"version":3}"#, text.as_bytes());
        assert_eq!(
            archive::source_version(&doc_zip),
            3,
            "doc case {index}: source_version"
        );
        let opened = archive::open(&doc_zip).unwrap();
        assert_eq!(
            opened.source_version, 3,
            "doc case {index}: open source_version"
        );
        assert!(
            opened.read_only_reason.is_none(),
            "doc case {index}: read_only_reason"
        );
        assert_eq!(
            opened.doc_json.as_deref(),
            Some(*text),
            "doc case {index}: raw doc"
        );

        let meta_zip = zip_text(&[("meta.json", text)]);
        assert_eq!(
            archive::source_version(&meta_zip),
            3,
            "meta case {index}: source_version"
        );
        let opened = archive::open(&meta_zip).unwrap();
        assert_eq!(
            opened.source_version, 3,
            "meta case {index}: open source_version"
        );
        assert!(
            opened.read_only_reason.is_none(),
            "meta case {index}: read_only_reason"
        );
        assert_eq!(opened.meta, *text, "meta case {index}: raw meta");
    }
}

#[test]
fn threshold_file_helper_is_serializable_in_js_shape() {
    let file = ThresholdFile {
        key: None,
        name: Some("a.png".into()),
        bytes: 3,
    };
    let value = serde_json::to_value(file).unwrap();
    assert_eq!(value, json!({ "key": null, "name": "a.png", "bytes": 3 }));
}

#[test]
fn source_version_from_reader_matches_bytes_and_reads_bounded() {
    use std::io::{Cursor, Read, Seek, SeekFrom};
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Counting<R> {
        inner: R,
        bytes: AtomicUsize,
    }
    impl<R: Read> Read for Counting<R> {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let count = self.inner.read(buf)?;
            self.bytes.fetch_add(count, Ordering::Relaxed);
            Ok(count)
        }
    }
    impl<R: Seek> Seek for Counting<R> {
        fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
            self.inner.seek(pos)
        }
    }

    let mut input = PackInput::from_json_fixture_placeholder();
    input.assets = vec![PackAsset {
        export_name: "01-big.png".into(),
        bytes: vec![b'x'; 512 * 1024],
    }];
    let bytes = archive::pack(input, 1_700_000_000_000).unwrap();
    let mut reader = Counting {
        inner: Cursor::new(bytes.as_slice()),
        bytes: AtomicUsize::new(0),
    };
    let version = archive::source_version_from_reader(&mut reader);
    assert_eq!(version, 3);
    assert_eq!(archive::source_version(&bytes), 3);
    // ZipArchive seeks to the central directory instead of loading the 512 KiB body.
    assert!(
        reader.bytes.load(Ordering::Relaxed) < 64 * 1024,
        "read {} of {} bytes",
        reader.bytes.load(Ordering::Relaxed),
        bytes.len()
    );
}

impl PackInput {
    fn from_json_fixture_placeholder() -> Self {
        PackInput {
            markdown: "# Lector\n".into(),
            doc_json: r#"{"version":3,"title":"Lector","blocks":[]}"#.into(),
            meta: "{}".into(),
            title: "Lector".into(),
            assets: vec![],
            bundle: None,
            source_version: 3,
        }
    }
}

#[test]
fn old_reader_ignores_unknown_entries_and_pack_drops_unreferenced_assets() {
    use std::io::Write as _;
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("meta.json", options).unwrap();
    zip.write_all(br#"{"version":3,"title":"Vieja"}"#).unwrap();
    zip.start_file("doc.json", options).unwrap();
    zip.write_all(br#"{"version":3,"title":"Vieja","blocks":[]}"#)
        .unwrap();
    zip.start_file("note.md", options).unwrap();
    zip.write_all(b"Vieja\n").unwrap();
    zip.start_file("assets/01-usada.png", options).unwrap();
    zip.write_all(b"usada").unwrap();
    zip.start_file("assets/02-suelta.png", options).unwrap();
    zip.write_all(b"suelta").unwrap();
    zip.start_file("unknown/entry.bin", options).unwrap();
    zip.write_all(b"desconocida").unwrap();
    let bytes = zip.finish().unwrap().into_inner();

    let opened = archive::open(&bytes).unwrap();
    assert_eq!(opened.assets.len(), 2);
    assert_eq!(opened.assets[0].archive_path, "assets/01-usada.png");

    let repacked = archive::pack(
        PackInput {
            markdown: "# Vieja\n".into(),
            doc_json: r#"{"version":3,"title":"Vieja","blocks":[]}"#.into(),
            meta: "{}".into(),
            title: "Vieja".into(),
            assets: vec![PackAsset {
                export_name: "01-usada.png".into(),
                bytes: b"usada".to_vec(),
            }],
            bundle: None,
            source_version: 3,
        },
        1_700_000_000_000,
    )
    .unwrap();
    let mut repacked_zip = zip::ZipArchive::new(std::io::Cursor::new(repacked)).unwrap();
    let names: Vec<String> = (0..repacked_zip.len())
        .map(|index| repacked_zip.by_index(index).unwrap().name().to_string())
        .collect();
    assert!(
        !names.iter().any(|name| name.contains("suelta")),
        "{names:?}"
    );
    assert!(
        !names.iter().any(|name| name.starts_with("unknown/")),
        "{names:?}"
    );
    assert!(
        names.iter().any(|name| name == "assets/01-usada.png"),
        "{names:?}"
    );
}

#[test]
fn export_zip_has_only_the_markdown_and_its_files() {
    let asset = |name: &str, bytes: &[u8]| PackAsset {
        export_name: name.into(),
        bytes: bytes.into(),
    };
    let bytes = archive::export_zip("hola", &[asset("01-a.png", b"png")]).unwrap();
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let names: Vec<String> = zip.file_names().map(String::from).collect();
    assert_eq!(names, ["nota.md", "assets/01-a.png"]);
    let mut text = String::new();
    zip.by_name("nota.md")
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert_eq!(text, "hola");
    assert!(archive::export_zip("", &[asset("../a.png", b"")]).is_err());
    assert!(archive::export_zip("", &[asset("a.png", b"1"), asset("a.png", b"2")]).is_err());
}
