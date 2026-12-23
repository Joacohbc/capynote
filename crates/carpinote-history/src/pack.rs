//! Git packfile v2 scanning, decoding and writing on top of the gix crates.
//!
//! The untrusted reader checks the pack header and trailer, bounds every declared size before
//! inflating, streams zlib with a reusable decoder, caps delta chain depth and detects cycles.
//! Export reuses the compressed bytes kept from imported entries for unchanged objects.

use crate::objects::{object_oid, CompressedEntry, ObjectStore, StoredObject};
use crate::MAX_DELTA_DEPTH;

/// Absolute ceiling for cumulative delta work so a huge host RAM does not allow minutes of
/// blocked CPU on an untrusted bundle.
pub(crate) const MAX_DELTA_WORK_BYTES: u64 = 8 * 1024 * 1024 * 1024;

pub(crate) fn delta_work_limit(memory_budget: u64) -> u64 {
    memory_budget.saturating_mul(4).min(MAX_DELTA_WORK_BYTES)
}
use gix_hash::ObjectId;
use gix_object::Kind as ObjectKind;
use gix_pack::data::entry::Header;
use gix_zlib::{Compression, Decompress, FlushDecompress, Inflate, Status};
use std::cell::Cell;
use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};

const PACK_HEADER_BYTES: usize = 12;
const HASH_BYTES: usize = 20;
const INFLATE_SCRATCH_BYTES: usize = 8 * 1024;
const PREFIX_BYTES: usize = 20;

#[derive(Debug, Clone)]
pub(crate) struct ScannedEntry {
    pub offset: usize,
    pub data_offset: usize,
    pub header_size: u16,
    pub compressed_len: usize,
    pub header: Header,
    pub payload_size: u64,
    pub result_size: u64,
}

#[derive(Debug, Clone)]
pub(crate) struct PackScan {
    pub entries: Vec<ScannedEntry>,
    pub objects: usize,
    pub bytes: u64,
    pub payload_bytes: u64,
    pub compressed_bytes: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ExportStats {
    pub reused: usize,
    pub deflated: usize,
}

fn pack_truncated() -> String {
    "historial inválido: pack truncado".to_string()
}

fn delta_malformed() -> String {
    "historial inválido: delta malformado".to_string()
}

fn parse_delta_varint(bytes: &[u8], position: &mut usize) -> Result<u64, String> {
    let mut value: u128 = 0;
    let mut shift = 0u32;
    for _ in 0..10 {
        let Some(&byte) = bytes.get(*position) else {
            return Err(delta_malformed());
        };
        *position += 1;
        value |= u128::from(byte & 0x7f) << shift;
        if value > u128::from(u64::MAX) {
            return Err("historial inválido: delta con tamaño inválido".to_string());
        }
        if byte & 0x80 == 0 {
            return Ok(value as u64);
        }
        shift += 7;
        if shift >= 70 {
            return Err(delta_malformed());
        }
    }
    Err(delta_malformed())
}

fn parse_delta_header(prefix: &[u8]) -> Result<(u64, u64), String> {
    let mut position = 0usize;
    let source = parse_delta_varint(prefix, &mut position)?;
    let target = parse_delta_varint(prefix, &mut position)?;
    Ok((source, target))
}

fn inflate_payload(
    state: &mut Decompress,
    input: &[u8],
    expected_size: u64,
    capture_prefix: bool,
) -> Result<(usize, [u8; PREFIX_BYTES], usize), String> {
    state.reset();
    let mut scratch = [0u8; INFLATE_SCRATCH_BYTES];
    let mut prefix = [0u8; PREFIX_BYTES];
    let mut prefix_len = 0usize;
    let mut total_in = 0usize;
    let mut total_out = 0u64;
    loop {
        let remaining = input.get(total_in..).ok_or_else(pack_truncated)?;
        let before_in = state.total_in();
        let before_out = state.total_out();
        let status = state
            .decompress(remaining, &mut scratch, FlushDecompress::None)
            .map_err(|error| {
                format!("historial inválido: datos comprimidos inválidos ({error})")
            })?;
        let consumed = usize::try_from(state.total_in().saturating_sub(before_in))
            .map_err(|_| "historial inválido: datos comprimidos inválidos".to_string())?;
        let written = usize::try_from(state.total_out().saturating_sub(before_out))
            .map_err(|_| "historial inválido: datos comprimidos inválidos".to_string())?;
        if consumed > remaining.len() || written > scratch.len() {
            return Err("historial inválido: datos comprimidos inválidos".to_string());
        }
        total_in = total_in.checked_add(consumed).ok_or_else(pack_truncated)?;
        total_out = total_out
            .checked_add(written as u64)
            .ok_or_else(|| "historial inválido: tamaño descomprimido inválido".to_string())?;
        if total_out > expected_size {
            return Err(
                "historial inválido: el objeto produce más bytes que su tamaño declarado".into(),
            );
        }
        if capture_prefix && prefix_len < PREFIX_BYTES {
            let take = (PREFIX_BYTES - prefix_len).min(written);
            prefix[prefix_len..prefix_len + take].copy_from_slice(&scratch[..take]);
            prefix_len += take;
        }
        match status {
            Status::StreamEnd => break,
            Status::Ok | Status::BufError => {
                if consumed == 0 && written == 0 {
                    return Err(pack_truncated());
                }
            }
        }
    }
    if total_out != expected_size {
        return Err("historial inválido: el objeto no coincide con su tamaño declarado".into());
    }
    Ok((total_in, prefix, prefix_len))
}

/// Scans a pack without materializing objects: verifies header/trailer/declared sizes and counts
/// inflated payloads and result sizes. `max_payload_bytes` and `max_result_bytes` bound both
/// individual declared sizes (checked before inflating) and their totals.
pub(crate) fn scan_pack(
    pack: &[u8],
    max_payload_bytes: u64,
    max_result_bytes: u64,
    max_objects: usize,
) -> Result<PackScan, String> {
    if pack.len() < PACK_HEADER_BYTES + HASH_BYTES {
        return Err(pack_truncated());
    }
    if &pack[..4] != b"PACK" {
        return Err("historial inválido: cabecera de pack inválida".to_string());
    }
    let version = u32::from_be_bytes([pack[4], pack[5], pack[6], pack[7]]);
    if version != 2 {
        return Err(format!(
            "historial inválido: versión de pack no soportada ({version})"
        ));
    }
    let count = u32::from_be_bytes([pack[8], pack[9], pack[10], pack[11]]) as usize;
    if count > max_objects {
        return Err(
            "el historial no entra en la memoria disponible: demasiados objetos".to_string(),
        );
    }
    let data_end = pack.len() - HASH_BYTES;
    if count > data_end.saturating_sub(PACK_HEADER_BYTES) {
        return Err(pack_truncated());
    }
    let mut hasher = gix_hash::hasher(gix_hash::Kind::Sha1);
    hasher.update(&pack[..data_end]);
    let actual = hasher.try_finalize().map_err(|error| {
        format!("historial inválido: no se pudo verificar el checksum ({error})")
    })?;
    if actual.as_slice() != &pack[data_end..] {
        return Err("historial inválido: el pack tiene un checksum inválido".to_string());
    }

    let mut entries = Vec::new();
    entries
        .try_reserve_exact(count.min(4096))
        .map_err(|_| "memoria insuficiente para el historial".to_string())?;
    let mut state = Decompress::new();
    let mut position = PACK_HEADER_BYTES;
    let mut total_payload = 0u64;
    let mut total_result = 0u64;
    let mut total_compressed = 0u64;
    for _ in 0..count {
        if position >= data_end {
            return Err(pack_truncated());
        }
        let entry_start = position;
        let data_entry = gix_pack::data::Entry::from_bytes(
            &pack[position..data_end],
            position as u64,
            gix_hash::Kind::Sha1,
        )
        .map_err(|error| format!("historial inválido: entrada de pack malformada ({error})"))?;
        let header = data_entry.header;
        let payload_size = data_entry.decompressed_size;
        if payload_size > max_payload_bytes {
            return Err("historial inválido: tamaño declarado demasiado grande".to_string());
        }
        total_payload = total_payload
            .checked_add(payload_size)
            .ok_or_else(|| "historial inválido: tamaño descomprimido inválido".to_string())?;
        if total_payload > max_payload_bytes {
            return Err("el historial descomprimido supera el límite".to_string());
        }
        let data_offset = usize::try_from(data_entry.data_offset).map_err(|_| pack_truncated())?;
        if data_offset > data_end {
            return Err(pack_truncated());
        }
        let (consumed, prefix, prefix_len) = inflate_payload(
            &mut state,
            &pack[data_offset..data_end],
            payload_size,
            header.is_delta(),
        )?;
        let compressed_end = data_offset
            .checked_add(consumed)
            .ok_or_else(pack_truncated)?;
        if compressed_end > data_end {
            return Err(pack_truncated());
        }
        let result_size = match header {
            Header::Commit | Header::Tree | Header::Blob | Header::Tag => payload_size,
            Header::OfsDelta { .. } | Header::RefDelta { .. } => {
                let (source, target) = parse_delta_header(&prefix[..prefix_len])?;
                if source > max_result_bytes || target > max_result_bytes {
                    return Err("historial inválido: tamaño declarado demasiado grande".to_string());
                }
                target
            }
        };
        total_result = total_result
            .checked_add(result_size)
            .ok_or_else(|| "historial inválido: tamaño descomprimido inválido".to_string())?;
        if total_result > max_result_bytes {
            return Err("el historial descomprimido supera el límite".to_string());
        }
        let header_size = u16::try_from(data_entry.header_size())
            .map_err(|_| "historial inválido: entrada de pack malformada".to_string())?;
        total_compressed = total_compressed
            .checked_add(consumed as u64)
            .ok_or_else(|| "historial inválido: tamaño comprimido inválido".to_string())?;
        if entries.len() == entries.capacity() {
            entries
                .try_reserve(entries.capacity().max(1024))
                .map_err(|_| "memoria insuficiente para el historial".to_string())?;
        }
        entries.push(ScannedEntry {
            offset: entry_start,
            data_offset,
            header_size,
            compressed_len: consumed,
            header,
            payload_size,
            result_size,
        });
        position = compressed_end;
    }
    if position != data_end {
        return Err("historial inválido: datos extra en el pack".to_string());
    }
    Ok(PackScan {
        entries,
        objects: count,
        bytes: total_result,
        payload_bytes: total_payload,
        compressed_bytes: total_compressed,
    })
}

fn map_decode_error(error: impl std::fmt::Display, header: Header) -> String {
    let text = error.to_string();
    let lower = text.to_ascii_lowercase();
    if lower.contains("cycle") {
        return "historial inválido: ciclo en los deltas".to_string();
    }
    if header.is_delta() || lower.contains("delta") {
        if lower.contains("range")
            || lower.contains("exceeds")
            || lower.contains("bounds")
            || lower.contains("overflow")
        {
            return "historial inválido: delta fuera de rango".to_string();
        }
        return "historial inválido: delta inválido".to_string();
    }
    if lower.contains("truncated") || lower.contains("too small") || lower.contains("incomplete") {
        return "historial inválido: pack truncado".to_string();
    }
    if lower.contains("too large") || lower.contains("limit") || lower.contains("memory") {
        return "historial insuficiente: el historial no entra en la memoria disponible"
            .to_string();
    }
    "historial inválido: no se pudo decodificar el pack".to_string()
}

/// Decodes every pack entry with gix-pack, verifying object ids, sizes, delta depth and cycles.
/// Imported compressed bytes are kept per object for later export.
pub(crate) fn decode_pack(
    pack: &[u8],
    scan: &PackScan,
    memory_budget: u64,
) -> Result<ObjectStore, String> {
    let count = scan.entries.len();
    let offsets: HashMap<usize, usize> = scan
        .entries
        .iter()
        .enumerate()
        .map(|(index, entry)| (entry.offset, index))
        .collect();
    let mut data_entries: Vec<gix_pack::data::Entry> = Vec::new();
    data_entries
        .try_reserve_exact(count)
        .map_err(|_| "memoria insuficiente para el historial".to_string())?;
    for entry in &scan.entries {
        data_entries.push(gix_pack::data::Entry {
            header: entry.header,
            decompressed_size: entry.payload_size,
            data_offset: entry.data_offset as u64,
            encoded_header_size: entry.header_size,
        });
    }

    let alloc_limit = usize::try_from(memory_budget).unwrap_or(usize::MAX).max(1);
    let file = gix_pack::data::File::from_data(
        pack,
        std::path::PathBuf::from("bundle.pack"),
        gix_hash::Kind::Sha1,
    )
    .map_err(|error| format!("historial inválido: pack inválido ({error})"))?
    .with_alloc_limit_bytes(Some(alloc_limit));

    let mut dependents: Vec<Vec<usize>> = (0..count).map(|_| Vec::new()).collect();
    let mut ref_waiters: HashMap<[u8; 20], Vec<usize>> = HashMap::new();
    let mut planned_depth: Vec<Option<usize>> = vec![None; count];
    let mut ready = VecDeque::new();
    for (index, entry) in scan.entries.iter().enumerate() {
        match entry.header {
            Header::Commit | Header::Tree | Header::Blob | Header::Tag => {
                planned_depth[index] = Some(0);
                ready.push_back(index);
            }
            Header::OfsDelta { base_distance } => {
                let base_offset =
                    Header::verified_base_pack_offset(entry.offset as u64, base_distance)
                        .ok_or_else(|| {
                            "historial inválido: delta OFS con base inválida".to_string()
                        })?;
                let Some(&base_index) = offsets.get(&(base_offset as usize)) else {
                    return Err("historial inválido: delta OFS con base inexistente".into());
                };
                dependents[base_index].push(index);
            }
            Header::RefDelta { base_id } => {
                let raw = id_raw_from_oid(&base_id)?;
                ref_waiters.entry(raw).or_default().push(index);
            }
        }
    }

    let mut objects: ObjectStore = HashMap::new();
    let mut resolved_meta: Vec<Option<(ObjectId, usize)>> = vec![None; count];
    let mut inflate = Inflate::default();
    let mut cache = gix_pack::cache::Never;
    let mut processed = 0usize;
    let mut finished = vec![false; count];
    // Cumulative delta work (bytes produced into working buffers) is bounded by the host
    // memory budget and an absolute ceiling so a fan-out of delta entries cannot multiply CPU
    // work without limit.
    let work_limit = delta_work_limit(memory_budget);
    let mut delta_work = 0u64;

    while let Some(index) = ready.pop_front() {
        if finished[index] {
            continue;
        }
        let depth = planned_depth[index]
            .ok_or_else(|| "historial inválido: delta sin base resuelta".to_string())?;
        if depth > MAX_DELTA_DEPTH {
            return Err("historial inválido: cadena de deltas demasiado profunda".into());
        }
        let mut entry = data_entries
            .get(index)
            .cloned()
            .ok_or_else(|| "historial inválido: entrada de pack inválida".to_string())?;
        let header = scan.entries[index].header;
        if let Header::OfsDelta { base_distance } = header {
            let base_offset =
                Header::verified_base_pack_offset(scan.entries[index].offset as u64, base_distance)
                    .ok_or_else(|| "historial inválido: delta OFS con base inválida".to_string())?;
            let base_index = *offsets
                .get(&(base_offset as usize))
                .ok_or_else(|| "historial inválido: delta OFS con base inexistente".to_string())?;
            let (base_oid, _) = resolved_meta[base_index]
                .ok_or_else(|| "historial inválido: delta OFS sin base resuelta".to_string())?;
            // Every base is decoded before its dependents (BFS order), so resolve it from the
            // already-decoded object store instead of re-walking the pack chain each time.
            entry.header = Header::RefDelta { base_id: base_oid };
        }
        let copied_base = Cell::new(0u64);
        let (out, outcome) = {
            let resolve = |id: &gix_hash::oid, out: &mut Vec<u8>| {
                if !header.is_delta() {
                    return Ok(None);
                }
                let oid = ObjectId::from(id);
                let Some(base) = objects.get(&oid) else {
                    return Ok(None);
                };
                out.clear();
                out.extend_from_slice(&base.data);
                copied_base.set(base.data.len() as u64);
                Ok(Some(
                    gix_pack::data::decode::entry::ResolvedBase::OutOfPack {
                        kind: base.kind,
                        end: base.data.len(),
                    },
                ))
            };
            let mut out = Vec::new();
            let decoded = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                file.decode_entry(entry.clone(), &mut out, &mut inflate, &resolve, &mut cache)
            }));
            let outcome = match decoded {
                Ok(result) => result.map_err(|error| map_decode_error(&error, header))?,
                Err(_) => return Err("historial inválido: entrada de pack malformada".into()),
            };
            (out, outcome)
        };
        if outcome.num_deltas as usize > MAX_DELTA_DEPTH {
            return Err("historial inválido: cadena de deltas demasiado profunda".into());
        }
        if out.len() as u64 != scan.entries[index].result_size {
            return Err("historial inválido: el objeto no coincide con su tamaño declarado".into());
        }
        let work = if header.is_delta() {
            (out.len() as u64)
                .saturating_add(copied_base.get())
                .saturating_add(scan.entries[index].payload_size)
        } else {
            out.len() as u64
        };
        delta_work = delta_work.saturating_add(work);
        if delta_work > work_limit {
            return Err(
                "historial insuficiente: demasiado trabajo de deltas para la memoria disponible"
                    .into(),
            );
        }
        let oid = object_oid(outcome.kind, &out)?;
        let oid_bytes = id_raw_from_oid(&oid)?;
        if objects.contains_key(&oid) {
            return Err("historial inválido: objetos duplicados en el pack".to_string());
        }
        let start = scan.entries[index].data_offset;
        let end = start
            .checked_add(scan.entries[index].compressed_len)
            .ok_or_else(pack_truncated)?;
        let compressed_bytes = pack.get(start..end).ok_or_else(pack_truncated)?.to_vec();
        let compressed = match header {
            Header::Commit | Header::Tree | Header::Blob | Header::Tag => {
                CompressedEntry::Base(compressed_bytes)
            }
            Header::OfsDelta { base_distance } => {
                let base_offset = Header::verified_base_pack_offset(
                    scan.entries[index].offset as u64,
                    base_distance,
                )
                .ok_or_else(|| "historial inválido: delta OFS con base inválida".to_string())?;
                let base_index = *offsets.get(&(base_offset as usize)).ok_or_else(|| {
                    "historial inválido: delta OFS con base inexistente".to_string()
                })?;
                let (base_oid, _) = resolved_meta[base_index]
                    .ok_or_else(|| "historial inválido: delta OFS sin base resuelta".to_string())?;
                CompressedEntry::Delta {
                    base: base_oid,
                    payload_len: scan.entries[index].payload_size,
                    bytes: compressed_bytes,
                }
            }
            Header::RefDelta { base_id } => CompressedEntry::Delta {
                base: base_id,
                payload_len: scan.entries[index].payload_size,
                bytes: compressed_bytes,
            },
        };
        objects.insert(
            oid,
            StoredObject {
                kind: outcome.kind,
                data: out,
                compressed: Some(compressed),
            },
        );
        resolved_meta[index] = Some((oid, depth));

        let mut wake = Vec::new();
        if let Some(children) = dependents.get(index) {
            wake.extend(children.iter().copied());
        }
        if let Some(waiters) = ref_waiters.remove(&oid_bytes) {
            wake.extend(waiters);
        }
        for child in wake {
            if finished[child] || planned_depth[child].is_some() {
                continue;
            }
            let child_depth = depth.checked_add(1).ok_or_else(|| {
                "historial inválido: cadena de deltas demasiado profunda".to_string()
            })?;
            if child_depth > MAX_DELTA_DEPTH {
                return Err("historial inválido: cadena de deltas demasiado profunda".into());
            }
            planned_depth[child] = Some(child_depth);
            ready.push_back(child);
        }
        finished[index] = true;
        processed += 1;
    }

    if processed != count {
        return Err("historial inválido: ciclo o base inexistente en los deltas".into());
    }
    Ok(objects)
}

fn id_raw_from_oid(oid: &ObjectId) -> Result<[u8; HASH_BYTES], String> {
    oid.as_slice()
        .try_into()
        .map_err(|_| "identificador de objeto inválido".to_string())
}

fn base_header(kind: ObjectKind) -> Header {
    match kind {
        ObjectKind::Commit => Header::Commit,
        ObjectKind::Tree => Header::Tree,
        ObjectKind::Blob => Header::Blob,
        ObjectKind::Tag => Header::Tag,
    }
}

fn write_deflated(
    pack: &mut Vec<u8>,
    kind: ObjectKind,
    data: &[u8],
    stats: &mut ExportStats,
) -> Result<(), String> {
    use std::io::Write as _;
    let mut encoder = gix_zlib::stream::deflate::Write::new(Vec::new(), Compression::DEFAULT);
    encoder
        .write_all(data)
        .map_err(|error| format!("historial inválido: no se pudo comprimir un objeto ({error})"))?;
    encoder
        .flush()
        .map_err(|error| format!("historial inválido: no se pudo comprimir un objeto ({error})"))?;
    let compressed = encoder.into_inner();
    base_header(kind)
        .write_to(data.len() as u64, pack)
        .map_err(|error| format!("historial inválido: no se pudo escribir un objeto ({error})"))?;
    pack.extend_from_slice(&compressed);
    stats.deflated += 1;
    Ok(())
}

/// Writes a pack v2 for the given reachable ids, reusing imported compressed bytes whenever the
/// stored entry is still valid (including delta entries whose base is still reachable).
pub(crate) fn write_pack(
    objects: &ObjectStore,
    ids: &[ObjectId],
) -> Result<(Vec<u8>, ExportStats), String> {
    let reachable: HashSet<ObjectId> = ids.iter().copied().collect();
    let mut dependencies: HashMap<ObjectId, ObjectId> = HashMap::new();
    for oid in ids {
        let Some(object) = objects.get(oid) else {
            return Err("historial inválido: falta un objeto del historial".to_string());
        };
        if let Some(CompressedEntry::Delta { base, .. }) = &object.compressed {
            if base != oid && reachable.contains(base) {
                dependencies.insert(*oid, *base);
            }
        }
    }
    let mut indegree: HashMap<ObjectId, usize> = ids
        .iter()
        .map(|oid| (*oid, usize::from(dependencies.contains_key(oid))))
        .collect();
    let mut dependents: HashMap<ObjectId, Vec<ObjectId>> = HashMap::new();
    for oid in ids {
        if let Some(base) = dependencies.get(oid) {
            dependents.entry(*base).or_default().push(*oid);
        }
    }
    let mut ready: BTreeSet<ObjectId> = indegree
        .iter()
        .filter(|(_, degree)| **degree == 0)
        .map(|(oid, _)| *oid)
        .collect();
    let mut order = Vec::with_capacity(ids.len());
    while let Some(oid) = ready.iter().next().copied() {
        ready.remove(&oid);
        order.push(oid);
        if let Some(children) = dependents.get(&oid) {
            for child in children {
                if let Some(degree) = indegree.get_mut(child) {
                    *degree = degree.saturating_sub(1);
                    if *degree == 0 {
                        ready.insert(*child);
                    }
                }
            }
        }
    }
    if order.len() != ids.len() {
        return Err("historial inválido: ciclo en los deltas".to_string());
    }

    let count =
        u32::try_from(order.len()).map_err(|_| "demasiados objetos en el historial".to_string())?;
    let mut pack = Vec::new();
    pack.extend_from_slice(b"PACK");
    pack.extend_from_slice(&2u32.to_be_bytes());
    pack.extend_from_slice(&count.to_be_bytes());
    let mut stats = ExportStats::default();
    for oid in order {
        let Some(object) = objects.get(&oid) else {
            return Err("historial inválido: falta un objeto del historial".to_string());
        };
        match &object.compressed {
            Some(CompressedEntry::Base(bytes)) => {
                base_header(object.kind)
                    .write_to(object.data.len() as u64, &mut pack)
                    .map_err(|error| {
                        format!("historial inválido: no se pudo escribir un objeto ({error})")
                    })?;
                pack.extend_from_slice(bytes);
                stats.reused += 1;
            }
            Some(CompressedEntry::Delta {
                base,
                payload_len,
                bytes,
            }) if reachable.contains(base) && *base != oid => {
                Header::RefDelta { base_id: *base }
                    .write_to(*payload_len, &mut pack)
                    .map_err(|error| {
                        format!("historial inválido: no se pudo escribir un objeto ({error})")
                    })?;
                pack.extend_from_slice(bytes);
                stats.reused += 1;
            }
            Some(CompressedEntry::Delta { .. }) | None => {
                write_deflated(&mut pack, object.kind, &object.data, &mut stats)?;
            }
        }
    }
    let mut hasher = gix_hash::hasher(gix_hash::Kind::Sha1);
    hasher.update(&pack);
    let trailer = hasher.try_finalize().map_err(|error| {
        format!("historial inválido: no se pudo calcular el checksum ({error})")
    })?;
    pack.extend_from_slice(trailer.as_slice());
    Ok((pack, stats))
}
