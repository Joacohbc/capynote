//! Git bundle v2 header reading/writing and resource estimation without materializing objects.

use crate::objects::{oid_hex, parse_hex_oid};
use crate::pack::scan_pack;
use crate::{
    max_objects_for_budget, MAX_HISTORY_OBJECTS, MAX_HISTORY_UNCOMPRESSED_BYTES,
    OBJECT_OVERHEAD_BYTES,
};
use gix_hash::ObjectId;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const BUNDLE_V2_HEADER: &[u8] = b"# v2 git bundle";
const MAX_BUNDLE_HEADER_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryNeeds {
    pub objects: usize,
    /// Total decompressed size of the resulting objects plus a fixed per-object memory cost.
    pub bytes: u64,
    /// Total decompressed size of the pack entry payloads (base data and delta instructions).
    pub payload_bytes: u64,
    /// Compressed bytes kept per imported entry for later export.
    pub compressed_bytes: u64,
    /// Non-blocking warnings; the fixed 20 000-object and 512 MiB thresholds only warn.
    #[serde(default)]
    pub warnings: Vec<String>,
}

fn next_header_line<'a>(data: &'a [u8], position: &mut usize) -> Result<&'a [u8], String> {
    let start = *position;
    if start >= data.len() || start > MAX_BUNDLE_HEADER_BYTES {
        return Err("historial inválido: cabecera de bundle truncada".to_string());
    }
    let limit = (start + MAX_BUNDLE_HEADER_BYTES).min(data.len());
    let Some(relative) = data[start..limit].iter().position(|&byte| byte == b'\n') else {
        return Err("historial inválido: cabecera de bundle truncada".to_string());
    };
    let end = start + relative;
    *position = end + 1;
    Ok(&data[start..end])
}

fn valid_ref_name(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
        && !name.contains(' ')
        && !name.contains('\\')
        && !name.ends_with('/')
        && !name.contains("//")
}

pub(crate) type BundleRefs = Vec<(String, ObjectId)>;

/// Parses the textual v2 bundle header and returns its refs and the pack slice.
pub(crate) fn parse_bundle_header(data: &[u8]) -> Result<(BundleRefs, &[u8]), String> {
    let mut position = 0usize;
    let first = next_header_line(data, &mut position)?;
    if first != BUNDLE_V2_HEADER {
        if first.starts_with(b"# v") {
            return Err("historial inválido: versión de bundle no soportada".to_string());
        }
        return Err("historial inválido: el historial no es un bundle git v2".to_string());
    }
    let mut refs = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();
    loop {
        let line = next_header_line(data, &mut position)?;
        if line.is_empty() {
            break;
        }
        if line.starts_with(b"-") {
            return Err(
                "historial inválido: el bundle requiere prerrequisitos y no se puede importar"
                    .to_string(),
            );
        }
        if line.starts_with(b"@") || line.starts_with(b"#") {
            return Err("historial inválido: capacidad de bundle no soportada".to_string());
        }
        let Some(space) = line.iter().position(|&byte| byte == b' ') else {
            return Err("historial inválido: línea de referencia de bundle inválida".to_string());
        };
        let oid_text = std::str::from_utf8(&line[..space])
            .map_err(|_| "historial inválido: referencia de bundle inválida".to_string())?;
        let oid = parse_hex_oid(oid_text)
            .map_err(|_| "historial inválido: referencia de bundle inválida".to_string())?;
        if oid.is_null() {
            return Err("historial inválido: referencia de bundle inválida".to_string());
        }
        let name_text = std::str::from_utf8(&line[space + 1..])
            .map_err(|_| "historial inválido: referencia de bundle inválida".to_string())?;
        if !valid_ref_name(name_text) {
            return Err("historial inválido: referencia de bundle inválida".to_string());
        }
        if !seen_names.insert(name_text.to_string()) {
            return Err("historial inválido: referencia de bundle duplicada".to_string());
        }
        refs.push((name_text.to_string(), oid));
    }
    if refs.is_empty() {
        return Err("historial inválido: el bundle no tiene referencias".to_string());
    }
    let pack = &data[position..];
    if pack.is_empty() {
        return Err("historial inválido: el bundle no tiene pack".to_string());
    }
    Ok((refs, pack))
}

/// Counts pack objects, decoded object bytes and inflated payload bytes without materializing them,
/// without a host memory budget (used by tests and callers that size the bundle themselves).
pub fn history_needs(bundle: &[u8]) -> Result<HistoryNeeds, String> {
    history_needs_with_budget(bundle, u64::MAX)
}

/// Like [`history_needs`], but rejects declared sizes that exceed `memory_budget` before inflating
/// or allocating. The fixed object-count and uncompressed thresholds are only warnings.
pub fn history_needs_with_budget(
    bundle: &[u8],
    memory_budget: u64,
) -> Result<HistoryNeeds, String> {
    let (_, pack) = parse_bundle_header(bundle)?;
    let scan = scan_pack(
        pack,
        memory_budget,
        memory_budget,
        max_objects_for_budget(memory_budget),
    )?;
    let mut warnings = Vec::new();
    if scan.objects > MAX_HISTORY_OBJECTS {
        warnings.push(format!(
            "El historial tiene más de 20 000 objetos ({}) y se conserva sin recortar.",
            scan.objects
        ));
    }
    if scan.bytes > MAX_HISTORY_UNCOMPRESSED_BYTES
        || scan.payload_bytes > MAX_HISTORY_UNCOMPRESSED_BYTES
    {
        warnings.push(format!(
            "El historial descomprimido supera el umbral de {} MB y se conserva sin recortar.",
            MAX_HISTORY_UNCOMPRESSED_BYTES / (1024 * 1024)
        ));
    }
    let object_overhead = (scan.objects as u64).saturating_mul(OBJECT_OVERHEAD_BYTES);
    Ok(HistoryNeeds {
        objects: scan.objects,
        bytes: scan.bytes.saturating_add(object_overhead),
        payload_bytes: scan.payload_bytes,
        compressed_bytes: scan.compressed_bytes,
        warnings,
    })
}

pub(crate) fn write_bundle(main: ObjectId, tip: ObjectId, pack: &[u8]) -> Vec<u8> {
    let main_hex = oid_hex(&main);
    let tip_hex = oid_hex(&tip);
    let header =
        format!("{main_hex} HEAD\n{main_hex} refs/heads/main\n{tip_hex} refs/capy/tip\n\n");
    let mut out = Vec::with_capacity(BUNDLE_V2_HEADER.len() + 1 + header.len() + pack.len());
    out.extend_from_slice(BUNDLE_V2_HEADER);
    out.push(b'\n');
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(pack);
    out
}
