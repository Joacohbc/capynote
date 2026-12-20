//! Pure Rust glue over `capynote-core`: request validation and response assembly that can be
//! tested natively, without a JS engine.

use crate::WASM_MEMORY_BUDGET;
use capynote_core::{
    inspect, limits, needed_bytes_to_open, needed_memory_to_open, pack, threshold_warnings,
    Inspection, Limits, Opened, PackAsset, PackInput, ThresholdSnapshot, ThresholdWarning,
};
use serde::{Deserialize, Serialize};

const BUDGET_ERROR: &str = "la nota no entra en la memoria del navegador";

fn budget_error() -> String {
    BUDGET_ERROR.into()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackAssetRequest {
    export_name: String,
}

/// Only the small scalars and asset names travel as JSON; `markdown`, `docJson` and `meta` are
/// separate wasm-bindgen `String` arguments and the binaries are separate `Uint8Array`s.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackMetadata {
    #[serde(default)]
    title: String,
    #[serde(default)]
    source_version: Option<u64>,
    #[serde(default)]
    clock_ms: Option<u64>,
    #[serde(default)]
    assets: Vec<PackAssetRequest>,
}

pub(crate) fn ensure_archive_budget(bytes: &[u8], budget: u64) -> Result<(), String> {
    if bytes.is_empty() {
        return Ok(());
    }
    let needed = needed_bytes_to_open(bytes)?;
    if needed > budget {
        return Err(budget_error());
    }
    Ok(())
}

/// Rejects a synthetic zip whose honest declared size exceeds the budget before materializing it.
pub fn open_with_budget(bytes: &[u8], budget: u64) -> Result<Opened, String> {
    ensure_archive_budget(bytes, budget)?;
    capynote_core::open(bytes)
}

pub fn asset_bytes_with_budget(
    bytes: &[u8],
    entry_index: u32,
    budget: u64,
) -> Result<Vec<u8>, String> {
    ensure_archive_budget(bytes, budget)?;
    capynote_core::asset_bytes(bytes, entry_index as usize)
}

fn estimated_pack_total(
    markdown_len: u64,
    doc_json_len: u64,
    meta_len: u64,
    metadata_len: u64,
    assets: &[Vec<u8>],
    bundle: Option<&[u8]>,
) -> u64 {
    let assets_bytes = assets.iter().fold(0u64, |total, bytes| {
        total.saturating_add(bytes.len() as u64)
    });
    let bundle_bytes = bundle.map_or(0, |bytes| bytes.len() as u64);
    let text_bytes = markdown_len
        .saturating_add(doc_json_len)
        .saturating_add(meta_len);
    let inputs = text_bytes
        .saturating_add(assets_bytes)
        .saturating_add(bundle_bytes)
        .saturating_add(metadata_len);
    let entries = 3u64
        .saturating_add(assets.len() as u64)
        .saturating_add(u64::from(bundle.is_some()));
    let estimated_output = text_bytes
        .saturating_add(assets_bytes)
        .saturating_add(bundle_bytes)
        .saturating_add(metadata_len)
        .saturating_add(512)
        .saturating_add(entries.saturating_mul(128));
    inputs.saturating_add(estimated_output)
}

/// Assembles `PackInput` from the text arguments, the JSON metadata and the binary arguments.
/// Binary fields never cross as JSON, base64 or number arrays.
pub fn pack_from_parts(
    markdown: String,
    doc_json: String,
    meta: String,
    metadata_json: &str,
    assets: Vec<Vec<u8>>,
    bundle: Option<Vec<u8>>,
) -> Result<Vec<u8>, String> {
    pack_from_parts_with_budget(
        markdown,
        doc_json,
        meta,
        metadata_json,
        assets,
        bundle,
        WASM_MEMORY_BUDGET,
    )
}

pub fn pack_from_parts_with_budget(
    markdown: String,
    doc_json: String,
    meta: String,
    metadata_json: &str,
    assets: Vec<Vec<u8>>,
    bundle: Option<Vec<u8>>,
    budget: u64,
) -> Result<Vec<u8>, String> {
    let metadata: PackMetadata = serde_json::from_str(metadata_json)
        .map_err(|error| format!("datos de pack inválidos: {error}"))?;
    let source_version = metadata
        .source_version
        .ok_or_else(|| "falta sourceVersion en los datos de pack".to_string())?;
    let clock_ms = metadata
        .clock_ms
        .ok_or_else(|| "falta clockMs en los datos de pack".to_string())?;
    if metadata.assets.len() != assets.len() {
        return Err(format!(
            "se esperaban {} adjuntos y se recibieron {}",
            metadata.assets.len(),
            assets.len()
        ));
    }
    let estimated = estimated_pack_total(
        markdown.len() as u64,
        doc_json.len() as u64,
        meta.len() as u64,
        metadata_json.len() as u64,
        &assets,
        bundle.as_deref(),
    );
    if estimated > budget {
        return Err(budget_error());
    }
    let pack_assets = metadata
        .assets
        .into_iter()
        .zip(assets)
        .map(|(asset, bytes)| PackAsset {
            export_name: asset.export_name,
            bytes,
        })
        .collect();
    let input = PackInput {
        markdown,
        doc_json,
        meta,
        title: metadata.title,
        assets: pack_assets,
        bundle,
        source_version,
    };
    pack(input, clock_ms)
}

/// Parses both threshold snapshots from JSON text and delegates the crossing rules to the core.
pub fn threshold_warnings_from_json(
    before_json: &str,
    after_json: &str,
) -> Result<Vec<ThresholdWarning>, String> {
    let before: ThresholdSnapshot = serde_json::from_str(before_json)
        .map_err(|error| format!("umbrales anteriores inválidos: {error}"))?;
    let after: ThresholdSnapshot = serde_json::from_str(after_json)
        .map_err(|error| format!("umbrales siguientes inválidos: {error}"))?;
    Ok(threshold_warnings(&before, &after))
}

/// `inspect` result with the warning thresholds plus the host disk and memory estimates.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InspectResult {
    #[serde(flatten)]
    pub inspection: Inspection,
    pub needed_bytes: u64,
    pub needed_memory: u64,
}

pub fn inspect_from_bytes(bytes: &[u8]) -> Result<InspectResult, String> {
    let inspection = inspect(bytes)?;
    let needed_bytes = needed_bytes_to_open(bytes)?;
    let needed_memory = needed_memory_to_open(bytes)?;
    Ok(InspectResult {
        inspection,
        needed_bytes,
        needed_memory,
    })
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WasmLimits {
    #[serde(flatten)]
    pub limits: Limits,
    pub wasm_memory_budget: u64,
}

pub fn limits_with_budget(budget: u64) -> WasmLimits {
    WasmLimits {
        limits: limits(),
        wasm_memory_budget: budget,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{Cursor, Write};

    fn base_metadata() -> serde_json::Value {
        json!({
            "title": "T",
            "sourceVersion": 3,
            "clockMs": 1700000000000_u64,
            "assets": []
        })
    }

    fn stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        for (name, bytes) in entries {
            zip.start_file(*name, options).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap().into_inner()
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

    #[test]
    fn pack_from_parts_requires_source_version_and_clock() {
        let mut missing_version = base_metadata();
        missing_version
            .as_object_mut()
            .unwrap()
            .remove("sourceVersion");
        let error = pack_from_parts(
            "hola\n".into(),
            "{}".into(),
            "{}".into(),
            &missing_version.to_string(),
            vec![],
            None,
        )
        .unwrap_err();
        assert!(error.contains("sourceVersion"), "{error}");

        let mut missing_clock = base_metadata();
        missing_clock.as_object_mut().unwrap().remove("clockMs");
        let error = pack_from_parts(
            "hola\n".into(),
            "{}".into(),
            "{}".into(),
            &missing_clock.to_string(),
            vec![],
            None,
        )
        .unwrap_err();
        assert!(error.contains("clockMs"), "{error}");

        let error = pack_from_parts(
            "hola\n".into(),
            "{}".into(),
            "{}".into(),
            "not json",
            vec![],
            None,
        )
        .unwrap_err();
        assert!(error.contains("inválidos"), "{error}");
    }

    #[test]
    fn pack_from_parts_keeps_binary_arguments_separate_from_json() {
        let mut metadata = base_metadata();
        metadata["assets"] = json!([{ "exportName": "01-a.png" }]);
        let metadata_text = metadata.to_string();
        let bytes = pack_from_parts(
            "hola\n".into(),
            "{\"version\":3,\"title\":\"T\",\"blocks\":[]}".into(),
            "{\"version\":3,\"title\":\"T\"}".into(),
            &metadata_text,
            vec![b"image".to_vec()],
            Some(b"bundle".to_vec()),
        )
        .unwrap();
        let opened = capynote_core::open(&bytes).unwrap();
        assert_eq!(opened.assets.len(), 1);
        assert_eq!(
            capynote_core::asset_bytes(&bytes, opened.assets[0].entry_index).unwrap(),
            b"image"
        );
        let history = opened.history_bundle.unwrap();
        assert_eq!(
            capynote_core::bundle_bytes(&bytes, history.entry_index).unwrap(),
            b"bundle"
        );

        let error = pack_from_parts(
            "hola\n".into(),
            "{}".into(),
            "{}".into(),
            &metadata_text,
            vec![],
            None,
        )
        .unwrap_err();
        assert!(error.contains("adjuntos"), "{error}");
    }

    #[test]
    fn pack_from_parts_rejects_inputs_plus_output_over_budget() {
        let metadata = base_metadata().to_string();
        let markdown = "x".repeat(512);
        let error = pack_from_parts_with_budget(
            markdown,
            "{}".into(),
            "{}".into(),
            &metadata,
            vec![],
            None,
            1024,
        )
        .unwrap_err();
        assert_eq!(error, BUDGET_ERROR);

        let bytes = pack_from_parts(
            "hola\n".into(),
            "{\"version\":3,\"title\":\"T\",\"blocks\":[]}".into(),
            "{\"version\":3,\"title\":\"T\"}".into(),
            &metadata,
            vec![],
            None,
        )
        .unwrap();
        let error = asset_bytes_with_budget(&bytes, 0, bytes.len() as u64).unwrap_err();
        assert_eq!(error, BUDGET_ERROR);
    }

    #[test]
    fn archive_budget_checks_declared_sizes_without_materializing() {
        let body = vec![b'a'; 2048];
        let bytes = stored_zip(&[
            ("meta.json", br#"{"version":3,"title":"T"}"#),
            ("note.md", body.as_slice()),
        ]);
        let budget = (bytes.len() + 100) as u64;
        let error = open_with_budget(&bytes, budget).unwrap_err();
        assert_eq!(error, BUDGET_ERROR);

        let mut lying = stored_zip(&[("note.md", b"x")]);
        patch_zip_entry_sizes(&mut lying, "note.md", 1_000_000_000);
        let error = open_with_budget(&lying, 4096).unwrap_err();
        assert_eq!(error, BUDGET_ERROR);
    }

    #[test]
    fn threshold_warnings_from_json_matches_core_rules() {
        let before = json!({ "blocks": 80 });
        let after = json!({ "blocks": 81 });
        let warnings =
            threshold_warnings_from_json(&before.to_string(), &after.to_string()).unwrap();
        assert_eq!(warnings.len(), 1);
        assert_eq!(warnings[0].key, "blocks");
        assert_eq!(warnings[0].limit, Some(80));

        assert!(threshold_warnings_from_json("{}", "{}").unwrap().is_empty());
        assert!(threshold_warnings_from_json("not json", "{}")
            .unwrap_err()
            .contains("anteriores"));
        assert!(threshold_warnings_from_json("{}", "not json")
            .unwrap_err()
            .contains("siguientes"));
    }

    #[test]
    fn inspect_from_bytes_reports_estimates_and_errors() {
        let metadata = base_metadata().to_string();
        let bytes = pack_from_parts(
            "hola\n".into(),
            "{\"version\":3,\"title\":\"T\",\"blocks\":[]}".into(),
            "{\"version\":3,\"title\":\"T\"}".into(),
            &metadata,
            vec![],
            None,
        )
        .unwrap();
        let result = inspect_from_bytes(&bytes).unwrap();
        assert!(result.inspection.entries > 0);
        assert!(result.inspection.warnings.is_empty());
        assert!(result.needed_bytes >= bytes.len() as u64);
        assert!(result.needed_memory > 0);
        let value = serde_json::to_value(&result).unwrap();
        assert!(value.get("neededBytes").is_some());
        assert!(value.get("neededMemory").is_some());
        assert!(value.get("compressedBytes").is_some());

        assert!(inspect_from_bytes(b"not a zip")
            .unwrap_err()
            .contains("zip"));
    }

    #[test]
    fn limits_with_budget_exposes_core_limits_and_ceiling() {
        let value = serde_json::to_value(limits_with_budget(1234)).unwrap();
        assert_eq!(value["wasmMemoryBudget"], 1234);
        assert_eq!(value["maxDocVersion"], 4);
        assert_eq!(value["formatVersion"], 3);
        assert!(value["imageExts"].is_array());
    }
}
