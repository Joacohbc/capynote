//! Thin `wasm-bindgen` bindings over `carpinote-core`.
//!
//! These exports only convert between JS and Rust types; every format rule lives in the core.
//! JavaScript wrappers in `packages/core-wasm/index.ts` check the memory ceilings before calling
//! into WASM, pass the pack text fields as separate strings and stringify only small metadata and
//! threshold snapshots. Binaries always cross as `Uint8Array`.

#![forbid(unsafe_code)]

use js_sys::{Array, Object, Reflect};
use serde::Serialize;
use wasm_bindgen::prelude::*;

mod glue;
mod history;

pub use carpinote_core as core;

/// wasm32 has a 4 GiB address space; keep headroom so a huge note fails with a Spanish error
/// instead of aborting the instance with `RuntimeError: unreachable`. Hosts read it via `limits()`.
pub const WASM_MEMORY_BUDGET: u64 = 3 * 1024 * 1024 * 1024;

/// wasm32 single allocations cannot exceed `isize::MAX` (2 GiB) and the output Vec doubles its
/// capacity; reserve a 1 GiB ceiling for any one archive, asset, bundle or output buffer.
pub const WASM_MAX_BUFFER_BYTES: u64 = 1024 * 1024 * 1024;

fn js_error(message: impl AsRef<str>) -> JsValue {
    js_sys::Error::new(message.as_ref()).into()
}

fn set_property(target: &JsValue, key: &str, value: JsValue) {
    let _ = Reflect::set(target, &JsValue::from_str(key), &value);
}

fn number(value: u64) -> JsValue {
    JsValue::from_f64(value as f64)
}

fn optional_string(value: Option<String>) -> JsValue {
    value
        .map(|text| JsValue::from_str(&text))
        .unwrap_or(JsValue::NULL)
}

fn json_to_js<T: Serialize>(value: &T) -> Result<JsValue, JsValue> {
    let text = serde_json::to_string(value)
        .map_err(|error| js_error(format!("no se pudo serializar la respuesta: {error}")))?;
    js_sys::JSON::parse(&text).map_err(|_| js_error("no se pudo convertir la respuesta a JS"))
}

#[wasm_bindgen(js_name = open)]
pub fn open_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let opened = glue::open_with_limits(bytes, glue::Ceilings::WASM).map_err(js_error)?;
    let response: JsValue = Object::new().into();
    set_property(&response, "markdown", JsValue::from_str(&opened.markdown));
    set_property(&response, "docJson", optional_string(opened.doc_json));
    set_property(&response, "title", JsValue::from_str(&opened.title));
    set_property(&response, "meta", JsValue::from_str(&opened.meta));
    set_property(&response, "sourceVersion", number(opened.source_version));
    set_property(
        &response,
        "readOnlyReason",
        optional_string(opened.read_only_reason),
    );

    let assets = Array::new();
    for asset in opened.assets {
        let item: JsValue = Object::new().into();
        set_property(&item, "path", JsValue::from_str(&asset.archive_path));
        set_property(&item, "name", JsValue::from_str(&asset.asset_name));
        set_property(&item, "sizeBytes", number(asset.size_bytes));
        set_property(&item, "index", number(asset.entry_index as u64));
        assets.push(&item);
    }
    set_property(&response, "assets", assets.into());

    let history = match opened.history_bundle {
        Some(entry) => {
            let item: JsValue = Object::new().into();
            set_property(&item, "index", number(entry.entry_index as u64));
            set_property(&item, "sizeBytes", number(entry.size_bytes));
            item
        }
        None => JsValue::NULL,
    };
    set_property(&response, "history", history);
    Ok(response)
}

#[wasm_bindgen(js_name = assetBytes)]
pub fn asset_bytes_js(bytes: &[u8], entry_index: u32) -> Result<Vec<u8>, JsValue> {
    glue::asset_bytes_with_limits(bytes, entry_index, glue::Ceilings::WASM).map_err(js_error)
}

#[wasm_bindgen(js_name = bundleBytes)]
pub fn bundle_bytes_js(bytes: &[u8], entry_index: u32) -> Result<Vec<u8>, JsValue> {
    history::bundle_at(bytes, entry_index, glue::Ceilings::WASM).map_err(js_error)
}

#[wasm_bindgen(js_name = inspect)]
pub fn inspect_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let result = glue::inspect_from_bytes(bytes).map_err(js_error)?;
    json_to_js(&result)
}

#[wasm_bindgen(js_name = sourceVersion)]
pub fn source_version_js(bytes: &[u8]) -> f64 {
    carpinote_core::source_version(bytes) as f64
}

#[wasm_bindgen(js_name = limits)]
pub fn limits_js() -> Result<JsValue, JsValue> {
    json_to_js(&glue::limits_with_ceilings(glue::Ceilings::WASM))
}

#[wasm_bindgen(js_name = thresholdWarnings)]
pub fn threshold_warnings_js(before_json: &str, after_json: &str) -> Result<JsValue, JsValue> {
    let warnings = glue::threshold_warnings_from_json(before_json, after_json).map_err(js_error)?;
    json_to_js(&warnings)
}

fn uint8_array(value: JsValue, message: &str) -> Result<Vec<u8>, JsValue> {
    let array = value
        .dyn_into::<js_sys::Uint8Array>()
        .map_err(|_| js_error(message))?;
    Ok(array.to_vec())
}

fn uint8_array_length(value: &JsValue, message: &str) -> Result<u64, JsValue> {
    value
        .dyn_ref::<js_sys::Uint8Array>()
        .map(|array| u64::from(array.length()))
        .ok_or_else(|| js_error(message))
}

#[wasm_bindgen(js_name = pack)]
pub fn pack_js(
    markdown: String,
    doc_json: String,
    meta: String,
    metadata_json: &str,
    assets: Array,
    bundle: JsValue,
) -> Result<Vec<u8>, JsValue> {
    let mut asset_lengths = Vec::with_capacity(assets.length() as usize);
    for index in 0..assets.length() {
        let value = assets.get(index);
        asset_lengths.push(uint8_array_length(
            &value,
            "cada adjunto de pack debe ser un Uint8Array",
        )?);
    }
    let bundle_length = if bundle.is_undefined() || bundle.is_null() {
        None
    } else {
        Some(uint8_array_length(
            &bundle,
            "el historial de pack debe ser un Uint8Array",
        )?)
    };
    glue::preflight_pack_sizes(
        markdown.len() as u64,
        doc_json.len() as u64,
        meta.len() as u64,
        metadata_json.len() as u64,
        &asset_lengths,
        bundle_length,
        glue::Ceilings::WASM,
    )
    .map_err(js_error)?;

    let mut asset_bytes = Vec::with_capacity(asset_lengths.len());
    for index in 0..assets.length() {
        asset_bytes.push(uint8_array(
            assets.get(index),
            "cada adjunto de pack debe ser un Uint8Array",
        )?);
    }
    let bundle_bytes = match bundle_length {
        Some(_) => Some(uint8_array(
            bundle,
            "el historial de pack debe ser un Uint8Array",
        )?),
        None => None,
    };
    glue::pack_from_parts_with_limits(
        markdown,
        doc_json,
        meta,
        metadata_json,
        asset_bytes,
        bundle_bytes,
        glue::Ceilings::WASM,
    )
    .map_err(js_error)
}

/// `names` has one export name for each entry of `assets`.
#[wasm_bindgen(js_name = exportZip)]
pub fn export_zip_js(
    markdown: &str,
    names: Vec<String>,
    assets: Array,
) -> Result<Vec<u8>, JsValue> {
    const EXPECTED: &str = "cada adjunto de pack debe ser un Uint8Array";
    let mut lengths = Vec::with_capacity(names.len());
    for index in 0..names.len() as u32 {
        lengths.push(uint8_array_length(&assets.get(index), EXPECTED)?);
    }
    glue::preflight_pack_sizes(
        markdown.len() as u64,
        0,
        0,
        0,
        &lengths,
        None,
        glue::Ceilings::WASM,
    )
    .map_err(js_error)?;
    let mut files = Vec::with_capacity(names.len());
    for (index, export_name) in names.into_iter().enumerate() {
        files.push(core::PackAsset {
            export_name,
            bytes: uint8_array(assets.get(index as u32), EXPECTED)?,
        });
    }
    core::export_zip(markdown, &files).map_err(js_error)
}
