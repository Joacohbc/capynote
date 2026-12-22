//! In-memory `.capynote` archive: `note.md`, `doc.json`, `meta.json`, `history.bundle` and
//! `assets/NN-name.ext` ([format.md](../../../.docs/format.md)).
//!
//! No filesystem, clock or OS access lives here: hosts pass bytes in and get bytes out.

use serde::de::{DeserializeSeed, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::value::RawValue;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read, Seek, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const FORMAT_VERSION: u64 = 3;
/// Highest document version this crate understands (v4 media chips).
pub const MAX_DOC_VERSION: u64 = 4;
pub const MAX_ARCHIVE_BYTES: u64 = 250 * 1024 * 1024;
pub const MAX_UNCOMPRESSED_BYTES: u64 = 300 * 1024 * 1024;
pub const MAX_ASSETS: usize = 20;
pub const MAX_BLOCKS: u64 = 80;
pub const MAX_IMAGES: usize = MAX_ASSETS;
pub const MAX_TABLE_ROWS: u64 = 25;
pub const MAX_TABLE_COLS: u64 = 10;
pub const MAX_TEXT_CHARS: u64 = 200_000;
/// The biggest single asset (a video); images and audio have lower limits, see [`media_limit`].
pub const MAX_ASSET_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_AUDIO_BYTES: u64 = 20 * 1024 * 1024;
pub const MAX_COMPRESSION_RATIO: u64 = 100;
/// Warning threshold for `history.bundle`; history never rejects or compacts a note because of it.
pub const MAX_HISTORY_BUNDLE_BYTES: u64 = 50 * 1024 * 1024;

pub const IMAGE_EXTS: [&str; 7] = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"];
/// Video and audio make a note format version 4 ([format.md §2](../../../.docs/format.md#2-versiones)).
pub const VIDEO_EXTS: [&str; 5] = ["mp4", "webm", "mov", "m4v", "ogv"];
pub const AUDIO_EXTS: [&str; 8] = ["mp3", "ogg", "oga", "opus", "wav", "m4a", "flac", "aac"];

pub const ALREADY_COMPRESSED: [&str; 18] = [
    "png", "jpg", "jpeg", "webp", "gif", "avif", "mp4", "webm", "mov", "m4v", "ogv", "ogg", "oga",
    "opus", "mp3", "m4a", "aac", "flac",
];

const MIB: u64 = 1024 * 1024;

/// Every warning threshold and extension list, shared with JS through `limits()`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub format_version: u64,
    pub max_doc_version: u64,
    pub max_doc_json_version: u64,
    pub max_blocks: u64,
    pub max_images: usize,
    pub max_assets: usize,
    pub max_table_rows: u64,
    pub max_table_cols: u64,
    pub max_text_chars: u64,
    pub max_image_bytes: u64,
    pub max_audio_bytes: u64,
    pub max_asset_bytes: u64,
    pub max_archive_bytes: u64,
    pub max_uncompressed_bytes: u64,
    pub max_compression_ratio: u64,
    pub max_history_bundle_bytes: u64,
    pub image_exts: Vec<String>,
    pub video_exts: Vec<String>,
    pub audio_exts: Vec<String>,
    pub already_compressed_exts: Vec<String>,
}

fn string_list(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_string()).collect()
}

/// The single owner of every warning threshold and extension list.
pub fn limits() -> Limits {
    Limits {
        format_version: FORMAT_VERSION,
        max_doc_version: MAX_DOC_VERSION,
        max_doc_json_version: MAX_DOC_VERSION,
        max_blocks: MAX_BLOCKS,
        max_images: MAX_IMAGES,
        max_assets: MAX_ASSETS,
        max_table_rows: MAX_TABLE_ROWS,
        max_table_cols: MAX_TABLE_COLS,
        max_text_chars: MAX_TEXT_CHARS,
        max_image_bytes: MAX_IMAGE_BYTES,
        max_audio_bytes: MAX_AUDIO_BYTES,
        max_asset_bytes: MAX_ASSET_BYTES,
        max_archive_bytes: MAX_ARCHIVE_BYTES,
        max_uncompressed_bytes: MAX_UNCOMPRESSED_BYTES,
        max_compression_ratio: MAX_COMPRESSION_RATIO,
        max_history_bundle_bytes: MAX_HISTORY_BUNDLE_BYTES,
        image_exts: string_list(&IMAGE_EXTS),
        video_exts: string_list(&VIDEO_EXTS),
        audio_exts: string_list(&AUDIO_EXTS),
        already_compressed_exts: string_list(&ALREADY_COMPRESSED),
    }
}

fn limit_for_extension(ext: &str) -> Option<u64> {
    if IMAGE_EXTS.contains(&ext) {
        Some(MAX_IMAGE_BYTES)
    } else if VIDEO_EXTS.contains(&ext) {
        Some(MAX_ASSET_BYTES)
    } else if AUDIO_EXTS.contains(&ext) {
        Some(MAX_AUDIO_BYTES)
    } else {
        None
    }
}

/// Size limit for an asset by its extension, or `None` when it is not an accepted medium.
pub fn media_limit(name: &str) -> Option<u64> {
    limit_for_extension(&extension(name))
}

/// Per-file warning threshold: media gets its own limit; unknown/associated extensions get 50 MB.
pub fn asset_limit(name: &str) -> u64 {
    media_limit(name).unwrap_or(MAX_ASSET_BYTES)
}

/// JS-facing alias matching `mediaLimitBytes` in `doc.js`: a name without a dot is its own extension.
pub fn media_limit_bytes(name: &str) -> u64 {
    let ext = name.rsplit('.').next().unwrap_or(name).to_ascii_lowercase();
    limit_for_extension(&ext).unwrap_or(MAX_ASSET_BYTES)
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let upper = stem.trim_end_matches([' ', '.']).to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || (upper.len() == 4
        && (upper.starts_with("COM") || upper.starts_with("LPT"))
        && matches!(upper.as_bytes()[3], b'1'..=b'9'))
}

/// A bare file name that is safe on every platform notes travel between: no separators, not
/// hidden, no Windows-forbidden or control characters, no reserved device names (with any
/// extension, case-insensitive) and no trailing dot or space.
pub fn is_plain_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('.') || name.ends_with([' ', '.']) {
        return false;
    }
    if name.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                '/' | '\\' | '\0' | ':' | '<' | '>' | '"' | '|' | '?' | '*'
            )
    }) {
        return false;
    }
    let stem = name.split('.').next().unwrap_or(name);
    !is_windows_reserved_stem(stem)
}

/// An asset name stored in a note archive or history tree. `is_plain_name` is stricter than
/// capy and is only enforced when writing files to disk; reading keeps names capy accepts (for
/// example `aux.png` or names with `:`) and hosts map them to safe staging file names.
pub fn is_archive_asset_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0'])
}

pub fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub archive_path: String,
    pub asset_name: String,
    pub size_bytes: u64,
    /// Central-directory index so hosts can read one asset with [`asset_bytes`] without copying the zip.
    pub entry_index: usize,
}

/// Entry info for the optional `history.bundle`, read on demand with [`bundle_bytes`].
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryBundle {
    pub entry_index: usize,
    pub size_bytes: u64,
}

/// Everything `open` returns: raw text for `doc.json` and `meta.json`, asset and history entry info.
/// Zero-byte input opens as an empty v3 note.
#[derive(Debug, Clone, PartialEq)]
pub struct Opened {
    pub title: String,
    pub doc_json: Option<String>,
    pub markdown: String,
    pub meta: String,
    pub history_bundle: Option<HistoryBundle>,
    pub assets: Vec<Asset>,
    pub source_version: u64,
    pub has_history: bool,
    /// Set when the note must stay read-only for a reason other than a newer version.
    pub read_only_reason: Option<String>,
}

impl Default for Opened {
    fn default() -> Self {
        Self {
            title: String::new(),
            doc_json: None,
            markdown: String::new(),
            meta: "{}".into(),
            history_bundle: None,
            assets: Vec::new(),
            source_version: FORMAT_VERSION,
            has_history: false,
            read_only_reason: None,
        }
    }
}

fn empty_meta_json() -> String {
    "{}".into()
}

/// What `pack` writes. `meta` is raw JSON text so unknown fields keep their exact bytes.
/// Binary fields are skipped by serde so they can never cross as JSON arrays.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PackInput {
    pub markdown: String,
    pub doc_json: String,
    #[serde(default = "empty_meta_json")]
    pub meta: String,
    #[serde(default)]
    pub title: String,
    #[serde(skip)]
    pub assets: Vec<PackAsset>,
    #[serde(skip)]
    pub bundle: Option<Vec<u8>>,
    pub source_version: u64,
}

#[derive(Debug, Clone)]
pub struct PackAsset {
    pub export_name: String,
    pub bytes: Vec<u8>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LargestAsset {
    pub name: String,
    pub bytes: u64,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    pub entries: usize,
    pub compressed_bytes: u64,
    pub uncompressed_bytes: u64,
    pub largest: LargestAsset,
    pub ratio: f64,
    pub warnings: Vec<String>,
}

fn put_indent(out: &mut Vec<u8>, depth: usize) {
    for _ in 0..depth {
        out.extend_from_slice(b"  ");
    }
}

fn copy_raw_string<R: Read>(reader: &mut ByteReader<R>, out: &mut Vec<u8>) -> Result<(), String> {
    out.push(b'"');
    loop {
        let Some(byte) = reader.next_byte()? else {
            return Err("cadena JSON incompleta".into());
        };
        out.push(byte);
        if byte == b'\\' {
            let Some(escape) = reader.next_byte()? else {
                return Err("cadena JSON incompleta".into());
            };
            out.push(escape);
            if escape == b'u' {
                for _ in 0..4 {
                    let Some(hex) = reader.next_byte()? else {
                        return Err("cadena JSON incompleta".into());
                    };
                    out.push(hex);
                }
            }
        } else if byte == b'"' {
            return Ok(());
        }
    }
}

fn pretty_raw_value<R: Read>(
    reader: &mut ByteReader<R>,
    depth: usize,
    out: &mut Vec<u8>,
) -> Result<(), String> {
    if depth >= MAX_JSON_SCAN_DEPTH as usize {
        return Err("meta.json demasiado anidado".into());
    }
    let Some(byte) = reader.next_non_ws()? else {
        return Err("valor JSON incompleto".into());
    };
    match byte {
        b'{' => {
            let Some(next) = reader.next_non_ws()? else {
                return Err("objeto JSON incompleto".into());
            };
            if next == b'}' {
                out.extend_from_slice(b"{}");
                return Ok(());
            }
            reader.put_back(next);
            out.extend_from_slice(b"{\n");
            loop {
                let Some(quote) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if quote != b'"' {
                    return Err("clave JSON inválida".into());
                }
                put_indent(out, depth + 1);
                copy_raw_string(reader, out)?;
                let Some(colon) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if colon != b':' {
                    return Err("falta ':' en meta.json".into());
                }
                out.extend_from_slice(b": ");
                pretty_raw_value(reader, depth + 1, out)?;
                let Some(sep) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if sep == b'}' {
                    out.push(b'\n');
                    put_indent(out, depth);
                    out.push(b'}');
                    return Ok(());
                }
                if sep != b',' {
                    return Err("separador JSON inválido".into());
                }
                out.extend_from_slice(b",\n");
            }
        }
        b'[' => {
            let Some(next) = reader.next_non_ws()? else {
                return Err("arreglo JSON incompleto".into());
            };
            if next == b']' {
                out.extend_from_slice(b"[]");
                return Ok(());
            }
            reader.put_back(next);
            out.extend_from_slice(b"[\n");
            loop {
                put_indent(out, depth + 1);
                pretty_raw_value(reader, depth + 1, out)?;
                let Some(sep) = reader.next_non_ws()? else {
                    return Err("arreglo JSON incompleto".into());
                };
                if sep == b']' {
                    out.push(b'\n');
                    put_indent(out, depth);
                    out.push(b']');
                    return Ok(());
                }
                if sep != b',' {
                    return Err("separador JSON inválido".into());
                }
                out.extend_from_slice(b",\n");
            }
        }
        b'"' => copy_raw_string(reader, out),
        _ => {
            let mut current = Some(byte);
            loop {
                let b = match current.take() {
                    Some(b) => b,
                    None => match reader.next_byte()? {
                        Some(b) => b,
                        None => break,
                    },
                };
                if matches!(b, b' ' | b'\n' | b'\r' | b'\t') {
                    break;
                }
                if matches!(b, b',' | b']' | b'}') {
                    reader.put_back(b);
                    break;
                }
                out.push(b);
            }
            Ok(())
        }
    }
}

fn insert_meta_value(
    map: &mut BTreeMap<String, Box<RawValue>>,
    key: &str,
    value: &Value,
) -> Result<(), String> {
    let encoded = serde_json::to_string(value).map_err(|e| e.to_string())?;
    let raw = RawValue::from_string(encoded).map_err(|e| e.to_string())?;
    map.insert(key.to_string(), raw);
    Ok(())
}

/// `meta.json` for a save: keeps unknown fields (v4 editors may add some) as raw slices and refreshes ours.
pub fn merged_meta(previous: &str, title: &str, now_ms: u64) -> Result<String, String> {
    let mut scan_reader = Cursor::new(previous.as_bytes());
    if let Err(error) = scan_json_stream(&mut scan_reader, previous.len() as u64, "meta.json") {
        if error.contains("demasiado anidado") {
            return Err("meta.json demasiado anidado".into());
        }
    }
    let mut meta: BTreeMap<String, Box<RawValue>> = match serde_json::from_str(previous) {
        Ok(map) => map,
        Err(_) if serde_json::from_str::<serde::de::IgnoredAny>(previous).is_ok() => {
            BTreeMap::new()
        }
        Err(e) => return Err(format!("meta.json inválido: {e}")),
    };
    let version = JsonHeader::parse(previous)
        .map(|header| header.version)
        .unwrap_or(FORMAT_VERSION)
        .max(FORMAT_VERSION);
    insert_meta_value(&mut meta, "version", &json!(version))?;
    let clean_title = if title.trim().is_empty() {
        "Untitled Note"
    } else {
        title.trim()
    };
    insert_meta_value(&mut meta, "title", &json!(clean_title))?;
    insert_meta_value(&mut meta, "updatedAt", &json!(now_ms))?;
    insert_meta_value(&mut meta, "app", &json!("capy"))?;
    let mut out = Vec::new();
    out.push(b'{');
    if !meta.is_empty() {
        out.push(b'\n');
        for (index, (key, raw)) in meta.iter().enumerate() {
            if index > 0 {
                out.extend_from_slice(b",\n");
            }
            out.extend_from_slice(b"  ");
            let key_json = serde_json::to_string(key).map_err(|e| e.to_string())?;
            out.extend_from_slice(key_json.as_bytes());
            out.extend_from_slice(b": ");
            let mut bytes = raw.get().as_bytes();
            let mut reader = ByteReader::new(&mut bytes);
            pretty_raw_value(&mut reader, 1, &mut out)?;
        }
        out.push(b'\n');
    }
    out.push(b'}');
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn version_value(version: Option<&Value>) -> u64 {
    match version {
        None => FORMAT_VERSION,
        Some(value) => value.as_u64().unwrap_or(MAX_DOC_VERSION + 1),
    }
}

/// Missing version is v3; any present value that is not a non-negative integer is an unknown future version.
pub fn version_of(value: &Value) -> u64 {
    let Some(obj) = value.as_object() else {
        return FORMAT_VERSION;
    };
    version_value(obj.get("version"))
}

#[derive(Default)]
enum VersionField {
    #[default]
    Missing,
    Valid(u64),
    Invalid,
}

impl VersionField {
    fn resolve(&self) -> u64 {
        match self {
            VersionField::Missing => FORMAT_VERSION,
            VersionField::Valid(version) => *version,
            VersionField::Invalid => MAX_DOC_VERSION + 1,
        }
    }
}

impl<'de> Deserialize<'de> for VersionField {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct FieldVisitor;
        impl<'de> Visitor<'de> for FieldVisitor {
            type Value = VersionField;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON field")
            }

            fn visit_u64<E>(self, value: u64) -> Result<VersionField, E> {
                Ok(VersionField::Valid(value))
            }

            fn visit_i64<E>(self, value: i64) -> Result<VersionField, E> {
                Ok(if value >= 0 {
                    VersionField::Valid(value as u64)
                } else {
                    VersionField::Invalid
                })
            }

            fn visit_bool<E>(self, _: bool) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_f64<E>(self, _: f64) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_str<E>(self, _: &str) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_string<E>(self, _: String) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_unit<E>(self) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_none<E>(self) -> Result<VersionField, E> {
                Ok(VersionField::Invalid)
            }

            fn visit_seq<A>(self, mut seq: A) -> Result<VersionField, A::Error>
            where
                A: SeqAccess<'de>,
            {
                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(VersionField::Invalid)
            }

            fn visit_map<A>(self, mut map: A) -> Result<VersionField, A::Error>
            where
                A: MapAccess<'de>,
            {
                while map.next_key::<serde::de::IgnoredAny>()?.is_some() {
                    let _: serde::de::IgnoredAny = map.next_value()?;
                }
                Ok(VersionField::Invalid)
            }
        }
        deserializer.deserialize_any(FieldVisitor)
    }
}

#[derive(Default)]
struct TitleField(Option<String>);

impl<'de> Deserialize<'de> for TitleField {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct FieldVisitor;
        impl<'de> Visitor<'de> for FieldVisitor {
            type Value = TitleField;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON field")
            }

            fn visit_str<E>(self, value: &str) -> Result<TitleField, E> {
                Ok(TitleField(Some(value.to_string())))
            }

            fn visit_string<E>(self, value: String) -> Result<TitleField, E> {
                Ok(TitleField(Some(value)))
            }

            fn visit_bool<E>(self, _: bool) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_i64<E>(self, _: i64) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_u64<E>(self, _: u64) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_f64<E>(self, _: f64) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_unit<E>(self) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_none<E>(self) -> Result<TitleField, E> {
                Ok(TitleField(None))
            }

            fn visit_seq<A>(self, mut seq: A) -> Result<TitleField, A::Error>
            where
                A: SeqAccess<'de>,
            {
                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(TitleField(None))
            }

            fn visit_map<A>(self, mut map: A) -> Result<TitleField, A::Error>
            where
                A: MapAccess<'de>,
            {
                while map.next_key::<serde::de::IgnoredAny>()?.is_some() {
                    let _: serde::de::IgnoredAny = map.next_value()?;
                }
                Ok(TitleField(None))
            }
        }
        deserializer.deserialize_any(FieldVisitor)
    }
}

enum HeaderKey {
    Version,
    Title,
    Other,
}

struct HeaderKeySeed;

impl<'de> DeserializeSeed<'de> for HeaderKeySeed {
    type Value = HeaderKey;

    fn deserialize<D>(self, deserializer: D) -> Result<HeaderKey, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct KeyVisitor;
        impl<'de> Visitor<'de> for KeyVisitor {
            type Value = HeaderKey;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON object key")
            }

            fn visit_str<E>(self, value: &str) -> Result<HeaderKey, E> {
                Ok(match value {
                    "version" => HeaderKey::Version,
                    "title" => HeaderKey::Title,
                    _ => HeaderKey::Other,
                })
            }

            fn visit_string<E>(self, value: String) -> Result<HeaderKey, E> {
                Ok(match value.as_str() {
                    "version" => HeaderKey::Version,
                    "title" => HeaderKey::Title,
                    _ => HeaderKey::Other,
                })
            }
        }
        deserializer.deserialize_str(KeyVisitor)
    }
}

/// Only the fields Rust needs from `doc.json` or `meta.json`; every other field is ignored without allocating.
#[derive(Debug, Clone)]
pub struct JsonHeader {
    pub version: u64,
    pub title: String,
}

impl JsonHeader {
    fn neutral() -> Self {
        Self {
            version: FORMAT_VERSION,
            title: String::new(),
        }
    }

    /// `None` means the text is not valid JSON. Valid non-object JSON behaves like version 3.
    pub fn parse(text: &str) -> Option<Self> {
        serde_json::from_str::<Self>(text).ok()
    }
}

impl<'de> Deserialize<'de> for JsonHeader {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct HeaderVisitor;
        impl<'de> Visitor<'de> for HeaderVisitor {
            type Value = JsonHeader;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON value")
            }

            fn visit_map<A>(self, mut map: A) -> Result<JsonHeader, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut version = VersionField::Missing;
                let mut title = TitleField(None);
                let mut seen_version = false;
                let mut seen_title = false;
                while let Some(key) = map.next_key_seed(HeaderKeySeed)? {
                    match key {
                        HeaderKey::Version if !seen_version => {
                            version = map.next_value()?;
                            seen_version = true;
                        }
                        HeaderKey::Version => {
                            let _: serde::de::IgnoredAny = map.next_value()?;
                            version = VersionField::Invalid;
                        }
                        HeaderKey::Title if !seen_title => {
                            title = map.next_value()?;
                            seen_title = true;
                        }
                        _ => {
                            let _: serde::de::IgnoredAny = map.next_value()?;
                        }
                    }
                }
                Ok(JsonHeader {
                    version: version.resolve(),
                    title: title.0.unwrap_or_default(),
                })
            }

            fn visit_bool<E>(self, _: bool) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_i64<E>(self, _: i64) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_u64<E>(self, _: u64) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_f64<E>(self, _: f64) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_str<E>(self, _: &str) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_string<E>(self, _: String) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_unit<E>(self) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_none<E>(self) -> Result<JsonHeader, E> {
                Ok(JsonHeader::neutral())
            }

            fn visit_seq<A>(self, mut seq: A) -> Result<JsonHeader, A::Error>
            where
                A: SeqAccess<'de>,
            {
                while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(JsonHeader::neutral())
            }
        }
        deserializer.deserialize_any(HeaderVisitor)
    }
}

fn future_version_error(version: u64) -> String {
    format!("la nota usa una versión más nueva ({version}) y esta versión de capynote no puede guardarla")
}

pub fn check_version(version: u64) -> Result<(), String> {
    if version > MAX_DOC_VERSION {
        return Err(future_version_error(version));
    }
    Ok(())
}

pub fn payload_version(doc_json: &str, meta: &str) -> u64 {
    let doc_version = JsonHeader::parse(doc_json)
        .map(|header| header.version)
        .unwrap_or(FORMAT_VERSION);
    let meta_version = JsonHeader::parse(meta)
        .map(|header| header.version)
        .unwrap_or(FORMAT_VERSION);
    doc_version.max(meta_version)
}

/// Refuses to rewrite a note saved by a newer editor, or an excessively nested one.
pub fn ensure_writable(input: &PackInput) -> Result<(), String> {
    if has_excessive_nesting(&input.doc_json, "doc.json") {
        return Err("doc.json demasiado anidado".into());
    }
    if has_excessive_nesting(&input.meta, "meta.json") {
        return Err("meta.json demasiado anidado".into());
    }
    check_version(payload_version(&input.doc_json, &input.meta))
}

struct CountingReader<'a, R: Read> {
    inner: &'a mut R,
    declared: u64,
    read: u64,
    name: &'a str,
}

impl<R: Read> Read for CountingReader<'_, R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let read = self.inner.read(buf)?;
        self.read = self.read.saturating_add(read as u64);
        if self.read > self.declared {
            return Err(std::io::Error::other(format!(
                "la entrada {} produce más bytes que el tamaño declarado en el zip",
                self.name
            )));
        }
        Ok(read)
    }
}

fn read_error(name: &str, error: std::io::Error) -> String {
    let message = error.to_string();
    if message.contains("declarado") {
        return message;
    }
    format!("la entrada {name} no coincide con el tamaño declarado en el zip ({message})")
}

fn read_entry_checked<R: Read>(
    entry: &mut R,
    declared: u64,
    name: &str,
) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut reader = CountingReader {
        inner: entry,
        declared,
        read: 0,
        name,
    };
    reader
        .read_to_end(&mut bytes)
        .map_err(|error| read_error(name, error))?;
    Ok(bytes)
}

fn count_entry_checked<R: Read>(entry: &mut R, declared: u64, name: &str) -> Result<u64, String> {
    let mut reader = CountingReader {
        inner: entry,
        declared,
        read: 0,
        name,
    };
    std::io::copy(&mut reader, &mut std::io::sink()).map_err(|error| read_error(name, error))
}

fn read_entry_string<R: Read>(
    entry: &mut R,
    declared: u64,
    name: &str,
) -> Result<Option<String>, String> {
    Ok(String::from_utf8(read_entry_checked(entry, declared, name)?).ok())
}

const VERSION_SCAN_BYTES: u64 = 1024 * 1024;

#[derive(Default)]
struct VersionInfo {
    seen: bool,
    version: Option<u64>,
    duplicate: bool,
}

enum VersionKey {
    Version,
    Other,
}

enum VersionValue {
    Valid(u64),
    Invalid,
}

/// Reads a JSON object key with a seven-byte buffer: longer keys are skipped without allocating.
fn read_version_key<R: Read>(reader: &mut ByteReader<R>) -> Result<VersionKey, String> {
    let mut buf = [0u8; 7];
    let mut stats = JsonStats::default();
    let (len, overflow) = read_strict_string(reader, &mut stats, &mut buf, true)?;
    if !overflow && len == buf.len() && buf == *b"version" {
        Ok(VersionKey::Version)
    } else {
        Ok(VersionKey::Other)
    }
}

fn read_version_value<R: Read>(reader: &mut ByteReader<R>) -> Result<VersionValue, String> {
    let Some(first) = reader.next_non_ws()? else {
        return Err("valor JSON incompleto".into());
    };
    match first {
        b'"' => {
            let mut stats = JsonStats::default();
            let mut scratch = [0u8; 0];
            let _ = read_strict_string(reader, &mut stats, &mut scratch, false)?;
            Ok(VersionValue::Invalid)
        }
        b't' => {
            scan_literal(reader, b"rue")?;
            Ok(VersionValue::Invalid)
        }
        b'f' => {
            scan_literal(reader, b"alse")?;
            Ok(VersionValue::Invalid)
        }
        b'n' => {
            scan_literal(reader, b"ull")?;
            Ok(VersionValue::Invalid)
        }
        b'-' | b'0'..=b'9' => match scan_number_strict(reader, first)? {
            NumberValue::Integer(value) => Ok(VersionValue::Valid(value)),
            NumberValue::Other => Ok(VersionValue::Invalid),
        },
        b'{' | b'[' => {
            reader.put_back(first);
            validate_value_iter(reader)?;
            Ok(VersionValue::Invalid)
        }
        _ => Err("versión JSON inválida".into()),
    }
}

fn probe_version_object<R: Read>(
    reader: &mut ByteReader<R>,
    info: &mut VersionInfo,
) -> Result<(), String> {
    let Some(mut token) = reader.next_non_ws()? else {
        return Err("objeto JSON incompleto".into());
    };
    if token == b'}' {
        return Ok(());
    }
    loop {
        if token != b'"' {
            return Err("clave JSON inválida".into());
        }
        let key = read_version_key(reader)?;
        let Some(colon) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if colon != b':' {
            return Err("falta ':' en objeto JSON".into());
        }
        match key {
            VersionKey::Version => {
                if info.seen {
                    info.duplicate = true;
                    return Err("versión duplicada".into());
                }
                info.seen = true;
                info.version = Some(match read_version_value(reader)? {
                    VersionValue::Valid(version) => version,
                    VersionValue::Invalid => MAX_DOC_VERSION + 1,
                });
            }
            VersionKey::Other => validate_value_iter(reader)?,
        }
        let Some(separator) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if separator == b'}' {
            return Ok(());
        }
        if separator != b',' {
            return Err("separador JSON inválido".into());
        }
        let Some(next) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if next == b'}' {
            return Err("coma final en objeto JSON".into());
        }
        token = next;
    }
}

fn probe_version<R: Read>(
    reader: &mut ByteReader<R>,
    info: &mut VersionInfo,
) -> Result<(), String> {
    let Some(first) = reader.next_non_ws()? else {
        return Err("JSON vacío".into());
    };
    if first == b'{' {
        probe_version_object(reader, info)?;
        return expect_end(reader);
    }
    if first == b'"' {
        let mut stats = JsonStats::default();
        let mut scratch = [0u8; 0];
        let _ = read_strict_string(reader, &mut stats, &mut scratch, true)?;
        return expect_end(reader);
    }
    let is_array = first == b'[';
    reader.put_back(first);
    let mut stats = JsonStats::default();
    scan_value(reader, &mut stats, 0)?;
    expect_end(reader)?;
    if is_array && stats.values > 1 {
        return Err("arreglo en la raíz no compatible con la sonda de versión".into());
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VersionRead {
    Found(u64),
    Missing,
    Oversized,
    Unknown,
}

fn read_version_probe<R: Read>(reader: &mut R, declared: u64, name: &str) -> VersionRead {
    let mut counting = CountingReader {
        inner: reader,
        declared,
        read: 0,
        name,
    };
    let mut bytes = ByteReader::new(&mut counting);
    let mut info = VersionInfo::default();
    let result = probe_version(&mut bytes, &mut info);
    if info.duplicate {
        return VersionRead::Found(MAX_DOC_VERSION + 1);
    }
    let nested = matches!(&result, Err(error) if error.contains("demasiado anidado"));
    match result {
        Ok(()) => info
            .version
            .map(VersionRead::Found)
            .unwrap_or(VersionRead::Missing),
        Err(_) if nested => info
            .version
            .map(VersionRead::Found)
            .unwrap_or(VersionRead::Unknown),
        Err(_) => VersionRead::Unknown,
    }
}

pub(crate) fn read_version_from<R: Read>(reader: &mut R, declared: u64, name: &str) -> VersionRead {
    if declared > MAX_UNCOMPRESSED_BYTES {
        let limit = declared.min(VERSION_SCAN_BYTES);
        let mut limited = (&mut *reader).take(VERSION_SCAN_BYTES);
        match read_version_probe(&mut limited, limit, name) {
            VersionRead::Found(version) => VersionRead::Found(version),
            _ => VersionRead::Oversized,
        }
    } else {
        read_version_probe(reader, declared, name)
    }
}

fn json_version_entry<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str) -> VersionRead {
    let mut entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(zip::result::ZipError::FileNotFound) => return VersionRead::Missing,
        Err(_) => return VersionRead::Unknown,
    };
    let declared = entry.size();
    read_version_from(&mut entry, declared, name)
}

fn source_version_from_zip<R: Read + Seek>(mut zip: ZipArchive<R>) -> u64 {
    let meta = json_version_entry(&mut zip, "meta.json");
    let doc = json_version_entry(&mut zip, "doc.json");
    let meta_version = match meta {
        VersionRead::Found(version) => version,
        VersionRead::Missing => FORMAT_VERSION,
        VersionRead::Oversized | VersionRead::Unknown => MAX_DOC_VERSION + 1,
    };
    let meta_allows_fallback =
        matches!(meta, VersionRead::Found(version) if version <= MAX_DOC_VERSION);
    let doc_version = match doc {
        VersionRead::Found(version) => version,
        VersionRead::Missing => FORMAT_VERSION,
        VersionRead::Unknown => MAX_DOC_VERSION + 1,
        VersionRead::Oversized => {
            if meta_allows_fallback {
                FORMAT_VERSION
            } else {
                MAX_DOC_VERSION + 1
            }
        }
    };
    meta_version.max(doc_version)
}

/// Source version of an archive read from a seekable reader (for example `std::fs::File`)
/// without loading the archive body into memory. Unreadable means future.
pub fn source_version_from_reader<R: Read + Seek>(reader: R) -> u64 {
    let Ok(zip) = ZipArchive::new(reader) else {
        return MAX_DOC_VERSION + 1;
    };
    source_version_from_zip(zip)
}

/// Source version of an archive, read without unpacking its assets. Unreadable means future.
pub fn source_version(bytes: &[u8]) -> u64 {
    if bytes.is_empty() {
        return FORMAT_VERSION;
    }
    source_version_from_reader(Cursor::new(bytes))
}

fn validate_entry_path(name: &str, enclosed: bool) -> Result<(), String> {
    let unsafe_path = || format!("ruta insegura dentro de la nota: {name}");
    if !enclosed
        || name.is_empty()
        || name.starts_with('/')
        || name.contains('\\')
        || name.contains('\0')
    {
        return Err(unsafe_path());
    }
    if name.split('/').any(|part| part == "..") {
        return Err(unsafe_path());
    }
    Ok(())
}

fn has_excessive_nesting(text: &str, name: &str) -> bool {
    let mut reader = Cursor::new(text.as_bytes());
    matches!(scan_json_stream(&mut reader, text.len() as u64, name), Err(error) if error.contains("demasiado anidado"))
}

/// Opens an archive in memory. Rejects unsafe paths and lying entry headers, keeps `doc.json` and
/// `meta.json` as raw text, and marks excessively nested notes read-only. Zero-byte input opens as
/// an empty v3 note.
pub fn open(bytes: &[u8]) -> Result<Opened, String> {
    if bytes.is_empty() {
        return Ok(Opened::default());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        validate_entry_path(&name, entry.enclosed_name().is_some())?;
    }

    let mut contents = Opened::default();
    let mut seen_assets = HashSet::new();
    let mut meta_header = JsonHeader {
        version: FORMAT_VERSION,
        title: String::new(),
    };
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        let declared = entry.size();
        if name.starts_with("assets/") {
            let base = name.rsplit('/').next().unwrap_or_default().to_string();
            if !is_archive_asset_name(&base) || !seen_assets.insert(name.clone()) {
                continue;
            }
            let size_bytes = count_entry_checked(&mut entry, declared, &name)?;
            contents.assets.push(Asset {
                archive_path: name,
                asset_name: base,
                size_bytes,
                entry_index: i,
            });
            continue;
        }
        if name == "history.bundle" {
            let size_bytes = count_entry_checked(&mut entry, declared, &name)?;
            contents.history_bundle = Some(HistoryBundle {
                entry_index: i,
                size_bytes,
            });
            contents.has_history = true;
            continue;
        }
        if !matches!(name.as_str(), "meta.json" | "doc.json" | "note.md") {
            continue;
        }
        match name.as_str() {
            "meta.json" => match read_entry_string(&mut entry, declared, &name)? {
                Some(text) if has_excessive_nesting(&text, &name) => {
                    contents.meta = text;
                    contents
                        .read_only_reason
                        .get_or_insert_with(|| "meta.json demasiado anidado".into());
                }
                Some(text) => {
                    if let Some(header) = JsonHeader::parse(&text) {
                        meta_header = header;
                        contents.meta = text;
                    }
                }
                None => {}
            },
            "doc.json" => match read_entry_string(&mut entry, declared, &name)? {
                Some(text) if has_excessive_nesting(&text, &name) => {
                    contents.doc_json = Some(text);
                    contents
                        .read_only_reason
                        .get_or_insert_with(|| "doc.json demasiado anidado".into());
                }
                Some(text) if JsonHeader::parse(&text).is_some() => contents.doc_json = Some(text),
                _ => {}
            },
            _ => {
                contents.markdown =
                    String::from_utf8_lossy(&read_entry_checked(&mut entry, declared, &name)?)
                        .into_owned()
            }
        }
    }
    contents.source_version = source_version(bytes);
    contents.title = meta_header.title;
    Ok(contents)
}

/// Reads one asset by its central-directory index without materializing the rest of the archive.
pub fn asset_bytes(bytes: &[u8], entry_index: usize) -> Result<Vec<u8>, String> {
    if bytes.is_empty() {
        return Err("la nota está vacía".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    let mut entry = zip.by_index(entry_index).map_err(|e| e.to_string())?;
    let name = entry.name().to_string();
    validate_entry_path(&name, entry.enclosed_name().is_some())?;
    let base = name.rsplit('/').next().unwrap_or_default();
    if entry.is_dir() || !name.starts_with("assets/") || !is_archive_asset_name(base) {
        return Err(format!("la entrada {name} no es un adjunto"));
    }
    let declared = entry.size();
    read_entry_checked(&mut entry, declared, &name)
}

/// Reads `history.bundle` on demand by its central-directory index.
pub fn bundle_bytes(bytes: &[u8], entry_index: usize) -> Result<Vec<u8>, String> {
    if bytes.is_empty() {
        return Err("la nota está vacía".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    let mut entry = zip.by_index(entry_index).map_err(|e| e.to_string())?;
    let name = entry.name().to_string();
    validate_entry_path(&name, entry.enclosed_name().is_some())?;
    if entry.is_dir() || name != "history.bundle" {
        return Err(format!("la entrada {name} no es el historial"));
    }
    let declared = entry.size();
    read_entry_checked(&mut entry, declared, &name)
}

/// Bytes a host needs on disk to unpack an archive: the archive itself plus every declared entry.
pub fn needed_bytes_to_open(bytes: &[u8]) -> Result<u64, String> {
    if bytes.is_empty() {
        return Ok(0);
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    let mut declared_total = 0u64;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        validate_entry_path(&name, entry.enclosed_name().is_some())?;
        declared_total = declared_total.saturating_add(entry.size());
    }
    Ok((bytes.len() as u64).saturating_add(declared_total))
}

/// Structural memory estimate of opening an archive, without materializing `doc.json`, `meta.json`
/// or `history.bundle`. `open` keeps the history bundle on disk bytes and returns only its entry
/// info; a host reading it on demand with [`bundle_bytes`] must add its declared `size_bytes` to
/// this estimate for that read path. The streaming version probe also uses a bit-stack of one bit
/// per nesting level while validating a document, at most about 1/8 of its JSON size (~37 MB for
/// a 300 MB `doc.json`), so hosts checking available memory should account for that transient peak.
pub fn needed_memory_to_open(bytes: &[u8]) -> Result<u64, String> {
    if bytes.is_empty() {
        return Ok(0);
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    let mut markdown_declared = 0u64;
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        validate_entry_path(&name, entry.enclosed_name().is_some())?;
        if !entry.is_dir() && name == "note.md" {
            markdown_declared = markdown_declared.saturating_add(entry.size());
        }
    }
    let mut doc_stats = JsonStats::default();
    let mut meta_stats = JsonStats::default();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        let declared = entry.size();
        match name.as_str() {
            "doc.json" => {
                let stats = scan_json_stream(&mut entry, declared, &name)
                    .unwrap_or_else(|_| conservative_json_stats(declared));
                doc_stats.accumulate(&stats);
            }
            "meta.json" => {
                let stats = scan_json_stream(&mut entry, declared, &name)
                    .unwrap_or_else(|_| conservative_json_stats(declared));
                meta_stats.accumulate(&stats);
            }
            _ => {}
        }
    }
    Ok(estimated_open_memory(
        &doc_stats,
        &meta_stats,
        markdown_declared,
    ))
}

/// Validates unsafe names and returns each asset once. Identical duplicate destinations are skipped;
/// the same destination with different content is an error.
fn unique_pack_assets(assets: &[PackAsset]) -> Result<Vec<&PackAsset>, String> {
    let mut seen: HashMap<&str, &PackAsset> = HashMap::new();
    let mut out = Vec::new();
    for asset in assets {
        if !is_plain_name(&asset.export_name) {
            return Err(format!("nombre de imagen inválido: {}", asset.export_name));
        }
        if let Some(previous) = seen.get(asset.export_name.as_str()) {
            if previous.bytes == asset.bytes {
                continue;
            }
            return Err(format!("nombre de destino repetido: {}", asset.export_name));
        }
        seen.insert(asset.export_name.as_str(), asset);
        out.push(asset);
    }
    Ok(out)
}

/// Packs an archive in memory. Same entry order, compression, timestamps and options as capy's
/// `write_zip`, so the same input and clock produce identical bytes.
pub fn pack(input: PackInput, now_ms: u64) -> Result<Vec<u8>, String> {
    pack_with_capacity(input, now_ms, None)
}

/// Same as [`pack`], reserving `output_capacity` bytes up front so wasm avoids doubling the
/// output buffer. Reservation failure becomes a Spanish error instead of a trap.
pub fn pack_with_capacity(
    input: PackInput,
    now_ms: u64,
    output_capacity: Option<usize>,
) -> Result<Vec<u8>, String> {
    ensure_writable(&input)?;
    let assets = unique_pack_assets(&input.assets)?;
    check_version(input.source_version)?;
    let meta = merged_meta(&input.meta, &input.title, now_ms)?;
    let mut output = Vec::new();
    if let Some(capacity) = output_capacity {
        output
            .try_reserve_exact(capacity)
            .map_err(|_| "no hay memoria suficiente para empaquetar la nota".to_string())?;
    }
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let mut zip = ZipWriter::new(Cursor::new(output));
    let err = |e: zip::result::ZipError| e.to_string();
    let io = |e: std::io::Error| e.to_string();

    zip.start_file("note.md", deflated).map_err(err)?;
    zip.write_all(input.markdown.as_bytes()).map_err(io)?;
    zip.start_file("doc.json", deflated).map_err(err)?;
    zip.write_all(input.doc_json.as_bytes()).map_err(io)?;
    zip.start_file("meta.json", deflated).map_err(err)?;
    zip.write_all(meta.as_bytes()).map_err(io)?;
    if let Some(bundle) = &input.bundle {
        zip.start_file("history.bundle", stored).map_err(err)?;
        zip.write_all(bundle).map_err(io)?;
    }
    write_assets(&mut zip, assets)?;
    let cursor = zip.finish().map_err(err)?;
    Ok(cursor.into_inner())
}

/// Plain zip to share a note with other programs: `nota.md` and the files it shows in `assets/`.
/// It is not a `.capynote`: it has no `doc.json`, metadata or history.
pub fn export_zip(markdown: &str, assets: &[PackAsset]) -> Result<Vec<u8>, String> {
    let assets = unique_pack_assets(assets)?;
    let size = assets.iter().map(|a| a.bytes.len()).sum::<usize>() + markdown.len();
    let mut output = Vec::new();
    output
        .try_reserve_exact(size)
        .map_err(|_| "no hay memoria suficiente para empaquetar la nota".to_string())?;
    let mut zip = ZipWriter::new(Cursor::new(output));
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file("nota.md", deflated)
        .map_err(|e| e.to_string())?;
    zip.write_all(markdown.as_bytes())
        .map_err(|e| e.to_string())?;
    write_assets(&mut zip, assets)?;
    let cursor = zip.finish().map_err(|e| e.to_string())?;
    Ok(cursor.into_inner())
}

fn write_assets(
    zip: &mut ZipWriter<Cursor<Vec<u8>>>,
    assets: Vec<&PackAsset>,
) -> Result<(), String> {
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for asset in assets {
        let options = if ALREADY_COMPRESSED.contains(&extension(&asset.export_name).as_str()) {
            stored
        } else {
            deflated
        };
        zip.start_file(format!("assets/{}", asset.export_name), options)
            .map_err(|e| e.to_string())?;
        zip.write_all(&asset.bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

struct ByteReader<'a, R: Read> {
    inner: &'a mut R,
    buf: [u8; 8192],
    pos: usize,
    len: usize,
    pushed: Option<u8>,
}

impl<'a, R: Read> ByteReader<'a, R> {
    fn new(inner: &'a mut R) -> Self {
        Self {
            inner,
            buf: [0; 8192],
            pos: 0,
            len: 0,
            pushed: None,
        }
    }

    fn next_byte(&mut self) -> Result<Option<u8>, String> {
        if let Some(byte) = self.pushed.take() {
            return Ok(Some(byte));
        }
        if self.pos >= self.len {
            self.len = self.inner.read(&mut self.buf).map_err(|e| e.to_string())?;
            self.pos = 0;
            if self.len == 0 {
                return Ok(None);
            }
        }
        let byte = self.buf[self.pos];
        self.pos += 1;
        Ok(Some(byte))
    }

    fn put_back(&mut self, byte: u8) {
        self.pushed = Some(byte);
    }

    fn next_non_ws(&mut self) -> Result<Option<u8>, String> {
        loop {
            match self.next_byte()? {
                Some(b' ' | b'\n' | b'\r' | b'\t') => continue,
                other => return Ok(other),
            }
        }
    }
}

// Structural memory estimate for opening a note. The WebView is WebKitGTK/JavaScriptCore,
// not V8, and also renders DOM nodes. Measured with JSC (RSS bytes per raw byte):
// `[{"<distinct key>":0},...]` 30.8, `[[[]],...]` 28.5, `[[],...]` 24.3, `[{},...]` 24.0.
// JSON_BYTE_COST covers the Rust String, the IPC escaped copy (up to 2x) and the JS string: 8.
// JSON_VALUE_COST covers JSC parsing at about 31 bytes/raw byte with >=2 raw bytes per value
// (~62 bytes/value), plus hydrate's second model, rounded up by 1.5x: 96.
// DOM_NODE_COST covers one table cell, block or chip (td + caret slot + layout boxes), conservatively: 4096.
// BR_COST covers a newline inside a string becoming a <br>/line box in dom.ts appendRuns: 512.
pub const JSON_BYTE_COST: u64 = 8;
pub const JSON_VALUE_COST: u64 = 96;
pub const DOM_NODE_COST: u64 = 4096;
pub const BR_COST: u64 = 512;
// note.md becomes a raw byte buffer, a Rust String, an IPC string and a JS string.
const MARKDOWN_OPEN_MEMORY_FACTOR: u64 = 4;

pub fn estimated_json_memory(stats: &JsonStats) -> u64 {
    stats
        .raw_bytes
        .saturating_mul(JSON_BYTE_COST)
        .saturating_add(stats.values.saturating_mul(JSON_VALUE_COST))
}

pub fn estimated_doc_memory(stats: &JsonStats, markdown_bytes: u64) -> u64 {
    estimated_json_memory(stats)
        .saturating_add(
            stats
                .blocks
                .saturating_add(stats.table_cells)
                .saturating_add(stats.chips)
                .saturating_mul(DOM_NODE_COST),
        )
        .saturating_add(stats.line_breaks.saturating_mul(BR_COST))
        .saturating_add(markdown_bytes.saturating_mul(MARKDOWN_OPEN_MEMORY_FACTOR))
}

pub fn estimated_draft_memory(stats: &JsonStats) -> u64 {
    estimated_json_memory(stats)
        .saturating_add(
            stats
                .blocks
                .saturating_add(stats.table_cells)
                .saturating_add(stats.chips)
                .saturating_mul(DOM_NODE_COST),
        )
        .saturating_add(stats.line_breaks.saturating_mul(BR_COST))
}

/// Memory to open a note: `doc.json` plus DOM, `meta.json`, and `note.md`.
pub fn estimated_open_memory(doc: &JsonStats, meta: &JsonStats, markdown_bytes: u64) -> u64 {
    estimated_doc_memory(doc, markdown_bytes).saturating_add(estimated_json_memory(meta))
}

fn scan_literal<R: Read>(reader: &mut ByteReader<R>, rest: &[u8]) -> Result<(), String> {
    for expected in rest {
        let Some(byte) = reader.next_byte()? else {
            return Err("literal JSON incompleto".into());
        };
        if byte != *expected {
            return Err("literal JSON inválido".into());
        }
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum NumberValue {
    Integer(u64),
    Other,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum NumberState {
    Minus,
    Zero,
    Int,
    Dot,
    Frac,
    ExpStart,
    ExpSign,
    ExpDigits,
}

fn scan_number_strict<R: Read>(
    reader: &mut ByteReader<R>,
    first: u8,
) -> Result<NumberValue, String> {
    let mut negative = false;
    let mut saw_float = false;
    let mut value = 0u64;
    let mut overflow = false;
    let mut state = match first {
        b'-' => {
            negative = true;
            NumberState::Minus
        }
        b'0' => NumberState::Zero,
        b'1'..=b'9' => {
            value = u64::from(first - b'0');
            NumberState::Int
        }
        _ => return Err("número JSON inválido".into()),
    };
    while let Some(byte) = reader.next_byte()? {
        if matches!(byte, b' ' | b'\n' | b'\r' | b'\t') {
            break;
        }
        if matches!(byte, b',' | b']' | b'}') {
            reader.put_back(byte);
            break;
        }
        match (state, byte) {
            (NumberState::Minus, b'0') => state = NumberState::Zero,
            (NumberState::Minus, b'1'..=b'9') => {
                value = u64::from(byte - b'0');
                state = NumberState::Int;
            }
            (NumberState::Minus, _) => return Err("número JSON inválido".into()),
            (NumberState::Zero, b'.') => {
                saw_float = true;
                state = NumberState::Dot;
            }
            (NumberState::Zero, b'e' | b'E') => {
                saw_float = true;
                state = NumberState::ExpStart;
            }
            (NumberState::Zero, _) => return Err("número JSON inválido".into()),
            (NumberState::Int, b'0'..=b'9') => {
                match value
                    .checked_mul(10)
                    .and_then(|number| number.checked_add(u64::from(byte - b'0')))
                {
                    Some(number) => value = number,
                    None => overflow = true,
                }
            }
            (NumberState::Int, b'.') => {
                saw_float = true;
                state = NumberState::Dot;
            }
            (NumberState::Int, b'e' | b'E') => {
                saw_float = true;
                state = NumberState::ExpStart;
            }
            (NumberState::Int, _) => return Err("número JSON inválido".into()),
            (NumberState::Dot, b'0'..=b'9') => state = NumberState::Frac,
            (NumberState::Dot, _) => return Err("número JSON inválido".into()),
            (NumberState::Frac, b'0'..=b'9') => {}
            (NumberState::Frac, b'e' | b'E') => state = NumberState::ExpStart,
            (NumberState::Frac, _) => return Err("número JSON inválido".into()),
            (NumberState::ExpStart, b'+' | b'-') => state = NumberState::ExpSign,
            (NumberState::ExpStart, b'0'..=b'9') => state = NumberState::ExpDigits,
            (NumberState::ExpStart, _) => return Err("número JSON inválido".into()),
            (NumberState::ExpSign, b'0'..=b'9') => state = NumberState::ExpDigits,
            (NumberState::ExpSign, _) => return Err("número JSON inválido".into()),
            (NumberState::ExpDigits, b'0'..=b'9') => {}
            (NumberState::ExpDigits, _) => return Err("número JSON inválido".into()),
        }
    }
    match state {
        NumberState::Zero | NumberState::Int | NumberState::Frac | NumberState::ExpDigits => {}
        _ => return Err("número JSON inválido".into()),
    }
    if saw_float || negative || overflow {
        Ok(NumberValue::Other)
    } else {
        Ok(NumberValue::Integer(value))
    }
}

fn expect_end<R: Read>(reader: &mut ByteReader<R>) -> Result<(), String> {
    loop {
        match reader.next_byte()? {
            None => return Ok(()),
            Some(b' ' | b'\n' | b'\r' | b'\t') => continue,
            Some(_) => return Err("datos extra en JSON".into()),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum IterState {
    NeedValue,
    ObjectKeyOrEnd,
    ObjectKey,
    ObjectColon,
    ObjectAfterValue,
    ArrayValueOrEnd,
    ArrayValue,
    ArrayAfterValue,
    Done,
}

fn skip_strict_string<R: Read>(reader: &mut ByteReader<R>) -> Result<(), String> {
    let mut stats = JsonStats::default();
    let mut scratch = [0u8; 0];
    let _ = read_strict_string(reader, &mut stats, &mut scratch, false)?;
    Ok(())
}

/// Bit-stack of container kinds: 1 = object, 0 = array, one bit per nesting level.
fn stack_push(bits: &mut Vec<u64>, depth: usize, is_object: bool) {
    let word = depth / 64;
    let bit = depth % 64;
    if bit == 0 {
        bits.push(u64::from(is_object));
        return;
    }
    if is_object {
        bits[word] |= 1u64 << bit;
    } else {
        bits[word] &= !(1u64 << bit);
    }
}

fn stack_pop(bits: &mut Vec<u64>, depth: &mut usize) {
    *depth -= 1;
    if (*depth).is_multiple_of(64) {
        bits.pop();
    }
}

fn stack_top_is_object(bits: &[u64], depth: usize) -> bool {
    let index = depth - 1;
    let word = bits.get(index / 64).copied().unwrap_or(0);
    (word >> (index % 64)) & 1 == 1
}

fn after_value_state(bits: &[u64], depth: usize) -> IterState {
    if depth == 0 {
        IterState::Done
    } else if stack_top_is_object(bits, depth) {
        IterState::ObjectAfterValue
    } else {
        IterState::ArrayAfterValue
    }
}

fn close_container(bits: &mut Vec<u64>, depth: &mut usize) -> IterState {
    stack_pop(bits, depth);
    after_value_state(bits, *depth)
}

/// Iterative strict JSON value validator used by the version probe so deep nesting does not
/// overflow the stack, keeps only one bit per level of container kind, and validates the whole
/// document without buffering strings.
fn validate_value_iter<R: Read>(reader: &mut ByteReader<R>) -> Result<(), String> {
    let mut bits: Vec<u64> = Vec::new();
    let mut depth = 0usize;
    let mut state = IterState::NeedValue;
    loop {
        match state {
            IterState::Done => return Ok(()),
            IterState::NeedValue => {
                let Some(byte) = reader.next_non_ws()? else {
                    return Err("valor JSON incompleto".into());
                };
                match byte {
                    b'{' => {
                        stack_push(&mut bits, depth, true);
                        depth += 1;
                        state = IterState::ObjectKeyOrEnd;
                    }
                    b'[' => {
                        stack_push(&mut bits, depth, false);
                        depth += 1;
                        state = IterState::ArrayValueOrEnd;
                    }
                    b'"' => {
                        skip_strict_string(reader)?;
                        state = after_value_state(&bits, depth);
                    }
                    b't' => {
                        scan_literal(reader, b"rue")?;
                        state = after_value_state(&bits, depth);
                    }
                    b'f' => {
                        scan_literal(reader, b"alse")?;
                        state = after_value_state(&bits, depth);
                    }
                    b'n' => {
                        scan_literal(reader, b"ull")?;
                        state = after_value_state(&bits, depth);
                    }
                    b'-' | b'0'..=b'9' => {
                        let _ = scan_number_strict(reader, byte)?;
                        state = after_value_state(&bits, depth);
                    }
                    _ => return Err("valor JSON inválido".into()),
                }
            }
            IterState::ObjectKeyOrEnd => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if token == b'}' {
                    state = close_container(&mut bits, &mut depth);
                    continue;
                }
                if token != b'"' {
                    return Err("clave JSON inválida".into());
                }
                skip_strict_string(reader)?;
                state = IterState::ObjectColon;
            }
            IterState::ObjectKey => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if token != b'"' {
                    return Err("clave JSON inválida".into());
                }
                skip_strict_string(reader)?;
                state = IterState::ObjectColon;
            }
            IterState::ObjectColon => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if token != b':' {
                    return Err("falta ':' en objeto JSON".into());
                }
                state = IterState::NeedValue;
            }
            IterState::ObjectAfterValue => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("objeto JSON incompleto".into());
                };
                if token == b'}' {
                    state = close_container(&mut bits, &mut depth);
                } else if token == b',' {
                    state = IterState::ObjectKey;
                } else {
                    return Err("separador JSON inválido".into());
                }
            }
            IterState::ArrayValueOrEnd => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("arreglo JSON incompleto".into());
                };
                if token == b']' {
                    state = close_container(&mut bits, &mut depth);
                    continue;
                }
                reader.put_back(token);
                state = IterState::NeedValue;
            }
            IterState::ArrayValue => state = IterState::NeedValue,
            IterState::ArrayAfterValue => {
                let Some(token) = reader.next_non_ws()? else {
                    return Err("arreglo JSON incompleto".into());
                };
                if token == b']' {
                    state = close_container(&mut bits, &mut depth);
                } else if token == b',' {
                    state = IterState::ArrayValue;
                } else {
                    return Err("separador JSON inválido".into());
                }
            }
        }
    }
}

fn scan_value<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    depth: u32,
) -> Result<(), String> {
    if depth >= MAX_JSON_SCAN_DEPTH {
        return Err("JSON demasiado anidado".into());
    }
    let Some(byte) = reader.next_non_ws()? else {
        return Err("valor JSON incompleto".into());
    };
    match byte {
        b'{' => scan_object(reader, stats, depth + 1),
        b'[' => scan_array_body(reader, stats, depth + 1, ArrayRole::Normal),
        b'"' => {
            stats.values = stats.values.saturating_add(1);
            let mut scratch = [0u8; 0];
            let _ = read_strict_string(reader, stats, &mut scratch, false)?;
            Ok(())
        }
        b't' => {
            stats.values = stats.values.saturating_add(1);
            scan_literal(reader, b"rue")
        }
        b'f' => {
            stats.values = stats.values.saturating_add(1);
            scan_literal(reader, b"alse")
        }
        b'n' => {
            stats.values = stats.values.saturating_add(1);
            scan_literal(reader, b"ull")
        }
        b'-' | b'0'..=b'9' => {
            stats.values = stats.values.saturating_add(1);
            let _ = scan_number_strict(reader, byte)?;
            Ok(())
        }
        _ => Err("valor JSON inválido".into()),
    }
}

fn scan_member_with_role<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    depth: u32,
    role: ArrayRole,
) -> Result<(), String> {
    let Some(first) = reader.next_non_ws()? else {
        return Err("valor JSON incompleto".into());
    };
    if first == b'[' {
        scan_array_body(reader, stats, depth + 1, role)
    } else {
        reader.put_back(first);
        scan_value(reader, stats, depth)
    }
}

fn scan_type_member<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    depth: u32,
) -> Result<(), String> {
    let Some(first) = reader.next_non_ws()? else {
        return Err("valor JSON incompleto".into());
    };
    if first == b'"' {
        stats.values = stats.values.saturating_add(1);
        let word = read_json_word(reader, stats)?;
        if matches!(word, JsonWord::Chip | JsonWord::Image) {
            stats.chips = stats.chips.saturating_add(1);
        }
        Ok(())
    } else {
        reader.put_back(first);
        scan_value(reader, stats, depth)
    }
}

fn scan_object<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    depth: u32,
) -> Result<(), String> {
    if depth >= MAX_JSON_SCAN_DEPTH {
        return Err("JSON demasiado anidado".into());
    }
    stats.values = stats.values.saturating_add(1);
    let Some(mut token) = reader.next_non_ws()? else {
        return Err("objeto JSON incompleto".into());
    };
    if token == b'}' {
        return Ok(());
    }
    loop {
        if token != b'"' {
            return Err("clave JSON inválida".into());
        }
        let key = read_json_word(reader, stats)?;
        stats.values = stats.values.saturating_add(1);
        let Some(colon) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if colon != b':' {
            return Err("falta ':' en objeto JSON".into());
        }
        match key {
            JsonWord::Blocks => scan_member_with_role(reader, stats, depth, ArrayRole::Blocks)?,
            JsonWord::Rows => scan_member_with_role(reader, stats, depth, ArrayRole::Rows)?,
            JsonWord::Type => scan_type_member(reader, stats, depth)?,
            _ => scan_value(reader, stats, depth)?,
        }
        let Some(sep) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if sep == b'}' {
            return Ok(());
        }
        if sep != b',' {
            return Err("separador JSON inválido".into());
        }
        let Some(next) = reader.next_non_ws()? else {
            return Err("objeto JSON incompleto".into());
        };
        if next == b'}' {
            return Err("coma final en objeto JSON".into());
        }
        token = next;
    }
}

fn scan_array_body<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    depth: u32,
    role: ArrayRole,
) -> Result<(), String> {
    if depth >= MAX_JSON_SCAN_DEPTH {
        return Err("JSON demasiado anidado".into());
    }
    stats.values = stats.values.saturating_add(1);
    let Some(mut token) = reader.next_non_ws()? else {
        return Err("arreglo JSON incompleto".into());
    };
    if token == b']' {
        return Ok(());
    }
    loop {
        match role {
            ArrayRole::Blocks => stats.blocks = stats.blocks.saturating_add(1),
            ArrayRole::RowCells => stats.table_cells = stats.table_cells.saturating_add(1),
            _ => {}
        }
        if role == ArrayRole::Rows && token == b'[' {
            scan_array_body(reader, stats, depth + 1, ArrayRole::RowCells)?;
        } else {
            reader.put_back(token);
            scan_value(reader, stats, depth)?;
        }
        let Some(sep) = reader.next_non_ws()? else {
            return Err("arreglo JSON incompleto".into());
        };
        if sep == b']' {
            return Ok(());
        }
        if sep != b',' {
            return Err("separador JSON inválido".into());
        }
        let Some(next) = reader.next_non_ws()? else {
            return Err("arreglo JSON incompleto".into());
        };
        if next == b']' {
            return Err("coma final en arreglo JSON".into());
        }
        token = next;
    }
}

pub fn scan_json_stream<R: Read>(
    reader: &mut R,
    declared: u64,
    name: &str,
) -> Result<JsonStats, String> {
    let mut counting = CountingReader {
        inner: reader,
        declared,
        read: 0,
        name,
    };
    let mut bytes = ByteReader::new(&mut counting);
    let mut stats = JsonStats {
        raw_bytes: declared,
        ..Default::default()
    };
    let Some(first) = bytes.next_non_ws()? else {
        return Err("JSON vacío".into());
    };
    bytes.put_back(first);
    scan_value(&mut bytes, &mut stats, 0)?;
    expect_end(&mut bytes)?;
    Ok(stats)
}

pub fn scan_json_bytes(bytes: &[u8], name: &str) -> Result<JsonStats, String> {
    let mut reader = Cursor::new(bytes);
    scan_json_stream(&mut reader, bytes.len() as u64, name)
}

pub(crate) fn conservative_json_stats(raw_bytes: u64) -> JsonStats {
    JsonStats {
        raw_bytes,
        values: raw_bytes,
        ..Default::default()
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct JsonStats {
    pub raw_bytes: u64,
    pub values: u64,
    pub string_bytes: u64,
    pub line_breaks: u64,
    pub blocks: u64,
    pub table_cells: u64,
    pub chips: u64,
}

impl JsonStats {
    fn accumulate(&mut self, other: &JsonStats) {
        self.raw_bytes = self.raw_bytes.saturating_add(other.raw_bytes);
        self.values = self.values.saturating_add(other.values);
        self.string_bytes = self.string_bytes.saturating_add(other.string_bytes);
        self.line_breaks = self.line_breaks.saturating_add(other.line_breaks);
        self.blocks = self.blocks.saturating_add(other.blocks);
        self.table_cells = self.table_cells.saturating_add(other.table_cells);
        self.chips = self.chips.saturating_add(other.chips);
    }
}

#[derive(PartialEq, Eq)]
enum JsonWord {
    Type,
    Chip,
    Image,
    Blocks,
    Rows,
    Other,
}

fn hex_digit(byte: u8) -> Option<u32> {
    match byte {
        b'0'..=b'9' => Some((byte - b'0') as u32),
        b'a'..=b'f' => Some((byte - b'a' + 10) as u32),
        b'A'..=b'F' => Some((byte - b'A' + 10) as u32),
        _ => None,
    }
}

fn read_hex4<R: Read>(reader: &mut ByteReader<R>) -> Result<u32, String> {
    let mut code = 0u32;
    for _ in 0..4 {
        let Some(hex) = reader.next_byte()? else {
            return Err("cadena JSON incompleta".into());
        };
        let Some(value) = hex_digit(hex) else {
            return Err("escape unicode inválido".into());
        };
        code = code * 16 + value;
    }
    Ok(code)
}

fn read_utf8_continuation<R: Read>(
    reader: &mut ByteReader<R>,
    first: u8,
    stats: &mut JsonStats,
) -> Result<(), String> {
    let (count, first_min, first_max) = match first {
        0xC2..=0xDF => (1, 0x80, 0xBF),
        0xE0 => (2, 0xA0, 0xBF),
        0xE1..=0xEC | 0xEE..=0xEF => (2, 0x80, 0xBF),
        0xED => (2, 0x80, 0x9F),
        0xF0 => (3, 0x90, 0xBF),
        0xF1..=0xF3 => (3, 0x80, 0xBF),
        0xF4 => (3, 0x80, 0x8F),
        _ => return Err("UTF-8 inválido en cadena JSON".into()),
    };
    stats.string_bytes = stats.string_bytes.saturating_add(1);
    let mut min = first_min;
    let mut max = first_max;
    for _ in 0..count {
        let Some(byte) = reader.next_byte()? else {
            return Err("cadena JSON incompleta".into());
        };
        if byte < min || byte > max {
            return Err("UTF-8 inválido en cadena JSON".into());
        }
        stats.string_bytes = stats.string_bytes.saturating_add(1);
        min = 0x80;
        max = 0xBF;
    }
    Ok(())
}

fn push_word(buf: &mut [u8], len: &mut usize, overflow: &mut bool, byte: u8) {
    if !*overflow && *len < buf.len() {
        buf[*len] = byte;
        *len += 1;
    } else {
        *overflow = true;
    }
}

fn read_strict_string<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
    buf: &mut [u8],
    pair_surrogates: bool,
) -> Result<(usize, bool), String> {
    let mut len = 0usize;
    let mut overflow = false;
    loop {
        let Some(byte) = reader.next_byte()? else {
            return Err("cadena JSON incompleta".into());
        };
        match byte {
            b'"' => return Ok((len, overflow)),
            b'\\' => {
                let Some(escape) = reader.next_byte()? else {
                    return Err("cadena JSON incompleta".into());
                };
                match escape {
                    b'"' | b'\\' | b'/' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, escape);
                    }
                    b'b' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, 0x08);
                    }
                    b'f' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, 0x0c);
                    }
                    b'n' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        stats.line_breaks = stats.line_breaks.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, b'\n');
                    }
                    b'r' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, b'\r');
                    }
                    b't' => {
                        stats.string_bytes = stats.string_bytes.saturating_add(1);
                        push_word(buf, &mut len, &mut overflow, 0x09);
                    }
                    b'u' => {
                        let code = read_hex4(reader)?;
                        if pair_surrogates && (0xD800..=0xDBFF).contains(&code) {
                            let Some(backslash) = reader.next_byte()? else {
                                return Err("cadena JSON incompleta".into());
                            };
                            if backslash != b'\\' {
                                return Err("surrogate alto sin bajo en JSON".into());
                            }
                            let Some(marker) = reader.next_byte()? else {
                                return Err("cadena JSON incompleta".into());
                            };
                            if marker != b'u' {
                                return Err("surrogate alto sin bajo en JSON".into());
                            }
                            let low = read_hex4(reader)?;
                            if !(0xDC00..=0xDFFF).contains(&low) {
                                return Err("surrogate inválido en JSON".into());
                            }
                            stats.string_bytes = stats.string_bytes.saturating_add(4);
                            overflow = true;
                        } else if pair_surrogates && (0xDC00..=0xDFFF).contains(&code) {
                            return Err("surrogate suelto en JSON".into());
                        } else if code <= 0x7f {
                            stats.string_bytes = stats.string_bytes.saturating_add(1);
                            let value = code as u8;
                            if value == b'\n' {
                                stats.line_breaks = stats.line_breaks.saturating_add(1);
                            }
                            push_word(buf, &mut len, &mut overflow, value);
                        } else {
                            stats.string_bytes = stats
                                .string_bytes
                                .saturating_add(if code <= 0x7ff { 2 } else { 3 });
                            overflow = true;
                        }
                    }
                    _ => return Err("escape JSON inválido".into()),
                }
            }
            0x00..=0x1f => return Err("carácter de control en cadena JSON".into()),
            0x20..=0x7f => {
                stats.string_bytes = stats.string_bytes.saturating_add(1);
                push_word(buf, &mut len, &mut overflow, byte);
            }
            _ => {
                read_utf8_continuation(reader, byte, stats)?;
                overflow = true;
            }
        }
    }
}

fn read_json_word<R: Read>(
    reader: &mut ByteReader<R>,
    stats: &mut JsonStats,
) -> Result<JsonWord, String> {
    let mut buf = [0u8; 8];
    let (len, overflow) = read_strict_string(reader, stats, &mut buf, false)?;
    if overflow {
        return Ok(JsonWord::Other);
    }
    Ok(match &buf[..len] {
        b"type" => JsonWord::Type,
        b"chip" => JsonWord::Chip,
        b"image" => JsonWord::Image,
        b"blocks" => JsonWord::Blocks,
        b"rows" => JsonWord::Rows,
        _ => JsonWord::Other,
    })
}

const MAX_JSON_SCAN_DEPTH: u32 = 128;

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArrayRole {
    Normal,
    Blocks,
    Rows,
    RowCells,
}

fn scan_entry_stats<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    name: &str,
) -> Option<Result<JsonStats, String>> {
    let mut entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(zip::result::ZipError::FileNotFound) => return None,
        Err(error) => return Some(Err(error.to_string())),
    };
    let declared = entry.size();
    Some(scan_json_stream(&mut entry, declared, name))
}

fn megabytes_ceil(bytes: u64) -> u64 {
    bytes.saturating_add(MIB - 1) / MIB
}

fn inspect_zip<R: Read + Seek>(
    mut zip: ZipArchive<R>,
    memory: impl FnOnce() -> Result<(u64, u64), String>,
) -> Result<Inspection, String> {
    let entries = zip.len();
    let mut compressed_bytes = 0u64;
    let mut uncompressed_bytes = 0u64;
    let mut meta_declared = 0u64;
    let mut markdown_declared = 0u64;
    let mut largest = LargestAsset::default();
    let mut asset_count = 0usize;
    let mut doc_declared = None;
    let mut history_declared = 0u64;
    let mut file_warnings = Vec::new();
    for i in 0..entries {
        let entry = zip.by_index_raw(i).map_err(|e| e.to_string())?;
        let name = entry.name().to_string();
        let compressed = entry.compressed_size();
        let bytes = entry.size();
        compressed_bytes = compressed_bytes.saturating_add(compressed);
        uncompressed_bytes = uncompressed_bytes.saturating_add(bytes);
        if bytes > largest.bytes {
            largest = LargestAsset {
                name: name.clone(),
                bytes,
            };
        }
        if !entry.is_dir() {
            match name.as_str() {
                "meta.json" => meta_declared = meta_declared.saturating_add(bytes),
                "doc.json" => doc_declared = Some(bytes),
                "note.md" => markdown_declared = markdown_declared.saturating_add(bytes),
                "history.bundle" => history_declared = history_declared.saturating_add(bytes),
                _ => {}
            }
        }
        if entry.is_dir() || !name.starts_with("assets/") {
            continue;
        }
        asset_count += 1;
        let limit = asset_limit(&name);
        if bytes > limit {
            file_warnings.push(format!(
                "El archivo {name} supera el umbral de {} MB para su tipo.",
                limit / 1024 / 1024
            ));
        }
    }
    let doc_too_big = doc_declared.is_some_and(|size| size > MAX_UNCOMPRESSED_BYTES);
    let mut doc_stats = JsonStats::default();
    let mut chip_count = None;
    if let Some(size) = doc_declared {
        if doc_too_big {
            doc_stats = conservative_json_stats(size);
        } else {
            match scan_entry_stats(&mut zip, "doc.json") {
                Some(Ok(stats)) => {
                    chip_count = Some(stats.chips as usize);
                    doc_stats = stats;
                }
                _ => doc_stats = conservative_json_stats(size),
            }
        }
    }
    let meta_stats = if meta_declared > 0 {
        match scan_entry_stats(&mut zip, "meta.json") {
            Some(Ok(stats)) => stats,
            _ => conservative_json_stats(meta_declared),
        }
    } else {
        JsonStats::default()
    };
    let needed_memory = estimated_open_memory(&doc_stats, &meta_stats, markdown_declared);
    let memory_warning = match memory() {
        Ok((_total, available)) if needed_memory > available / 2 => Some(format!(
            "La nota necesita unos {} MB de memoria para abrirse y hay {} MB libres.",
            megabytes_ceil(needed_memory),
            available / MIB
        )),
        _ => None,
    };
    let ratio = if compressed_bytes > 0 {
        uncompressed_bytes as f64 / compressed_bytes as f64
    } else {
        0.0
    };
    let mut warnings = Vec::new();
    if compressed_bytes > MAX_ARCHIVE_BYTES {
        warnings.push(format!(
            "La nota comprimida supera el umbral de {} MB.",
            MAX_ARCHIVE_BYTES / 1024 / 1024
        ));
    }
    if uncompressed_bytes > MAX_UNCOMPRESSED_BYTES {
        warnings.push(format!(
            "La nota descomprimida supera el umbral de {} MB.",
            MAX_UNCOMPRESSED_BYTES / 1024 / 1024
        ));
    }
    if history_declared > MAX_HISTORY_BUNDLE_BYTES {
        warnings.push(format!(
            "El historial supera el umbral de {} MB y se conserva sin recortar.",
            MAX_HISTORY_BUNDLE_BYTES / 1024 / 1024
        ));
    }
    if let Some(warning) = memory_warning {
        warnings.push(warning);
    }
    if doc_too_big {
        warnings.push("doc.json muy grande: no se escaneó para contar adjuntos.".into());
    }
    if let Some(chips) = chip_count {
        if chips > MAX_ASSETS {
            warnings.push(format!(
                "La nota tiene más de {MAX_ASSETS} adjuntos ({chips})."
            ));
        }
    } else if asset_count > MAX_ASSETS * 4 {
        warnings.push(format!(
            "La nota tiene más de {} archivos en assets ({asset_count}).",
            MAX_ASSETS * 4
        ));
    }
    warnings.extend(file_warnings);
    if ratio > MAX_COMPRESSION_RATIO as f64 {
        warnings.push(format!(
            "La nota tiene una ratio de compresión superior a {MAX_COMPRESSION_RATIO}:1."
        ));
    }
    Ok(Inspection {
        entries,
        compressed_bytes,
        uncompressed_bytes,
        largest,
        ratio,
        warnings,
    })
}

/// Reads the zip central directory plus a streamed scan of `doc.json` (never materializing it) to
/// report sizes and warning thresholds before opening. Memory warnings are supplied by the host.
pub fn inspect_with_memory(
    bytes: &[u8],
    memory: impl FnOnce() -> Result<(u64, u64), String>,
) -> Result<Inspection, String> {
    if bytes.is_empty() {
        return Ok(Inspection::default());
    }
    let zip = ZipArchive::new(Cursor::new(bytes))
        .map_err(|e| format!("la nota no es un zip válido: {e}"))?;
    inspect_zip(zip, memory)
}

/// Same as [`inspect_with_memory`] without a host memory reading (no memory warning is added).
pub fn inspect(bytes: &[u8]) -> Result<Inspection, String> {
    inspect_with_memory(bytes, || Err(String::new()))
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ThresholdFile {
    pub key: Option<String>,
    pub name: Option<String>,
    pub bytes: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ThresholdSnapshot {
    pub attachments: Option<u64>,
    pub files: Option<Vec<ThresholdFile>>,
    pub file: Option<ThresholdFile>,
    pub total_bytes: Option<u64>,
    pub blocks: Option<u64>,
    pub table_rows: Option<u64>,
    pub table_cols: Option<u64>,
    pub chars: Option<u64>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThresholdWarning {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<u64>,
}

impl ThresholdWarning {
    fn count(key: &str, n: u64, limit: u64) -> Self {
        Self {
            key: key.into(),
            n: Some(n),
            bytes: None,
            name: None,
            limit: Some(limit),
        }
    }

    fn size(key: &str, bytes: u64, limit: u64) -> Self {
        Self {
            key: key.into(),
            n: None,
            bytes: Some(bytes),
            name: None,
            limit: Some(limit),
        }
    }

    fn file(name: String, bytes: u64, limit: u64) -> Self {
        Self {
            key: "fileSize".into(),
            n: None,
            bytes: Some(bytes),
            name: Some(name),
            limit: Some(limit),
        }
    }
}

fn threshold_crossed(before: u64, after: u64, limit: u64) -> bool {
    before <= limit && after > limit
}

fn snapshot_files(snapshot: &ThresholdSnapshot) -> Vec<&ThresholdFile> {
    match (&snapshot.files, &snapshot.file) {
        (Some(files), _) => files.iter().collect(),
        (None, Some(file)) => vec![file],
        (None, None) => Vec::new(),
    }
}

fn threshold_file_id(file: &ThresholdFile) -> &str {
    file.key.as_deref().or(file.name.as_deref()).unwrap_or("")
}

/// Returns only the warning thresholds an action crosses from `before` to `after`.
pub fn threshold_warnings(
    before: &ThresholdSnapshot,
    after: &ThresholdSnapshot,
) -> Vec<ThresholdWarning> {
    let mut warnings = Vec::new();
    let before_attachments = before.attachments.unwrap_or(0);
    let after_attachments = after.attachments.unwrap_or(0);
    if threshold_crossed(before_attachments, after_attachments, MAX_IMAGES as u64) {
        warnings.push(ThresholdWarning::count(
            "attachments",
            after_attachments,
            MAX_IMAGES as u64,
        ));
    }
    let mut before_files: HashMap<&str, u64> = HashMap::new();
    for file in snapshot_files(before) {
        before_files.insert(threshold_file_id(file), file.bytes);
    }
    for file in snapshot_files(after) {
        let name = file.name.clone().unwrap_or_default();
        let limit = media_limit_bytes(&name);
        let before_bytes = before_files
            .get(threshold_file_id(file))
            .copied()
            .unwrap_or(0);
        if threshold_crossed(before_bytes, file.bytes, limit) {
            warnings.push(ThresholdWarning::file(name, file.bytes, limit));
        }
    }
    if threshold_crossed(
        before.total_bytes.unwrap_or(0),
        after.total_bytes.unwrap_or(0),
        MAX_ARCHIVE_BYTES,
    ) {
        warnings.push(ThresholdWarning::size(
            "noteSize",
            after.total_bytes.unwrap_or(0),
            MAX_ARCHIVE_BYTES,
        ));
    }
    if threshold_crossed(
        before.blocks.unwrap_or(0),
        after.blocks.unwrap_or(0),
        MAX_BLOCKS,
    ) {
        warnings.push(ThresholdWarning::count(
            "blocks",
            after.blocks.unwrap_or(0),
            MAX_BLOCKS,
        ));
    }
    if threshold_crossed(
        before.table_rows.unwrap_or(0),
        after.table_rows.unwrap_or(0),
        MAX_TABLE_ROWS,
    ) {
        warnings.push(ThresholdWarning::count(
            "tableRows",
            after.table_rows.unwrap_or(0),
            MAX_TABLE_ROWS,
        ));
    }
    if threshold_crossed(
        before.table_cols.unwrap_or(0),
        after.table_cols.unwrap_or(0),
        MAX_TABLE_COLS,
    ) {
        warnings.push(ThresholdWarning::count(
            "tableCols",
            after.table_cols.unwrap_or(0),
            MAX_TABLE_COLS,
        ));
    }
    if threshold_crossed(
        before.chars.unwrap_or(0),
        after.chars.unwrap_or(0),
        MAX_TEXT_CHARS,
    ) {
        warnings.push(ThresholdWarning::count(
            "chars",
            after.chars.unwrap_or(0),
            MAX_TEXT_CHARS,
        ));
    }
    warnings
}
