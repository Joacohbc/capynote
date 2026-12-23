//! Git object ids, blob/tree/commit encoding, commit parsing and the borrowed tree shape walker.

use carpinote_core::{HistoryEntry, TreeShape};
use gix_hash::ObjectId;
use gix_object::{compute_hash, Kind as ObjectKind, TreeRefIter};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

pub(crate) const HASH_KIND: gix_hash::Kind = gix_hash::Kind::Sha1;
pub(crate) const HISTORY_IDENTITY: &str = "capy notes <notes@capy.local>";

#[derive(Debug, Clone)]
pub(crate) enum CompressedEntry {
    Base(Vec<u8>),
    Delta {
        base: ObjectId,
        payload_len: u64,
        bytes: Vec<u8>,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct StoredObject {
    pub kind: ObjectKind,
    pub data: Vec<u8>,
    pub compressed: Option<CompressedEntry>,
}

pub(crate) type ObjectStore = HashMap<ObjectId, StoredObject>;

#[derive(Debug, Default, Clone)]
pub(crate) struct ValidationCaches {
    pub roots: HashSet<ObjectId>,
    pub assets: HashSet<ObjectId>,
}

pub(crate) fn object_oid(kind: ObjectKind, data: &[u8]) -> Result<ObjectId, String> {
    compute_hash(HASH_KIND, kind, data).map_err(|error| {
        format!("historial inválido: no se pudo calcular el id de un objeto ({error})")
    })
}

pub(crate) fn oid_hex(oid: &ObjectId) -> String {
    oid.to_hex().to_string()
}

pub(crate) fn parse_hex_oid(text: &str) -> Result<ObjectId, String> {
    if text.len() != 40 {
        return Err("identificador de objeto inválido".to_string());
    }
    ObjectId::from_hex(text.as_bytes()).map_err(|_| "identificador de objeto inválido".to_string())
}

pub(crate) struct TreeEntry {
    pub mode: &'static str,
    pub name: Vec<u8>,
    pub oid: ObjectId,
}

pub(crate) fn encode_tree(entries: &[TreeEntry]) -> Vec<u8> {
    let mut order: Vec<usize> = (0..entries.len()).collect();
    order.sort_by(|&left, &right| {
        let left_tree = entries[left].mode == "40000";
        let right_tree = entries[right].mode == "40000";
        gix_object::tree::name_order(
            &entries[left].name,
            left_tree,
            &entries[right].name,
            right_tree,
        )
    });
    let mut out = Vec::new();
    for index in order {
        let entry = &entries[index];
        out.extend_from_slice(entry.mode.as_bytes());
        out.push(b' ');
        out.extend_from_slice(&entry.name);
        out.push(0);
        out.extend_from_slice(entry.oid.as_slice());
    }
    out
}

pub(crate) fn checkpoint_author_line(seconds: u64) -> String {
    format!("{HISTORY_IDENTITY} {seconds} +0000")
}

pub(crate) fn encode_commit(
    tree: &ObjectId,
    parents: &[ObjectId],
    author_line: &str,
    committer_line: &str,
    message: &str,
) -> Vec<u8> {
    let mut out = String::new();
    out.push_str("tree ");
    out.push_str(&oid_hex(tree));
    out.push('\n');
    for parent in parents {
        out.push_str("parent ");
        out.push_str(&oid_hex(parent));
        out.push('\n');
    }
    out.push_str("author ");
    out.push_str(author_line);
    out.push('\n');
    out.push_str("committer ");
    out.push_str(committer_line);
    out.push('\n');
    out.push('\n');
    out.push_str(message);
    out.into_bytes()
}

pub(crate) fn insert_object(
    store: &mut ObjectStore,
    kind: ObjectKind,
    data: Vec<u8>,
    compressed: Option<CompressedEntry>,
) -> Result<ObjectId, String> {
    let oid = object_oid(kind, &data)?;
    store.entry(oid).or_insert(StoredObject {
        kind,
        data,
        compressed,
    });
    Ok(oid)
}

/// Inserts an object under an already verified object id, avoiding a second hash on asset
/// checkpoint paths where the host hashed the file outside its lock.
pub(crate) fn insert_object_with_oid(
    store: &mut ObjectStore,
    oid: ObjectId,
    kind: ObjectKind,
    data: Vec<u8>,
    compressed: Option<CompressedEntry>,
) {
    store.entry(oid).or_insert(StoredObject {
        kind,
        data,
        compressed,
    });
}

#[derive(Debug, Clone)]
pub(crate) struct ParsedCommit {
    pub tree: ObjectId,
    pub parents: Vec<ObjectId>,
    pub committer_time: u64,
    pub message: String,
}

fn identity_time(line: &str) -> Result<u64, String> {
    let mut parts = line.rsplitn(3, ' ');
    let _timezone = parts
        .next()
        .ok_or_else(|| "historial inválido: identidad de commit malformada".to_string())?;
    let timestamp = parts
        .next()
        .ok_or_else(|| "historial inválido: identidad de commit malformada".to_string())?;
    let identity = parts
        .next()
        .ok_or_else(|| "historial inválido: identidad de commit malformada".to_string())?;
    if identity.trim().is_empty() {
        return Err("historial inválido: identidad de commit malformada".to_string());
    }
    timestamp
        .parse::<i64>()
        .ok()
        .and_then(|value| u64::try_from(value).ok())
        .ok_or_else(|| "historial inválido: fecha de commit inválida".to_string())
}

pub(crate) fn parse_commit(data: &[u8]) -> Result<ParsedCommit, String> {
    let split = data
        .windows(2)
        .position(|pair| pair == b"\n\n")
        .ok_or_else(|| "historial inválido: commit malformado".to_string())?;
    let headers = std::str::from_utf8(&data[..split])
        .map_err(|_| "historial inválido: commit malformado".to_string())?;
    let message = String::from_utf8_lossy(&data[split + 2..]).into_owned();
    let mut tree: Option<ObjectId> = None;
    let mut parents = Vec::new();
    let mut author_line: Option<String> = None;
    let mut committer_line: Option<String> = None;
    for line in headers.split('\n') {
        if line.starts_with(' ') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("tree ") {
            if tree.is_some() {
                return Err("historial inválido: commit con varios árboles".to_string());
            }
            tree = Some(
                parse_hex_oid(rest)
                    .map_err(|_| "historial inválido: commit malformado".to_string())?,
            );
            continue;
        }
        if let Some(rest) = line.strip_prefix("parent ") {
            parents.push(
                parse_hex_oid(rest)
                    .map_err(|_| "historial inválido: commit malformado".to_string())?,
            );
            continue;
        }
        if let Some(rest) = line.strip_prefix("author ") {
            if author_line.is_some() {
                return Err("historial inválido: commit con varios autores".to_string());
            }
            author_line = Some(rest.to_string());
            continue;
        }
        if let Some(rest) = line.strip_prefix("committer ") {
            if committer_line.is_some() {
                return Err("historial inválido: commit con varios committers".to_string());
            }
            committer_line = Some(rest.to_string());
            continue;
        }
    }
    let tree = tree.ok_or_else(|| "historial inválido: commit sin árbol".to_string())?;
    let author_line =
        author_line.ok_or_else(|| "historial inválido: commit sin autor".to_string())?;
    let committer_line =
        committer_line.ok_or_else(|| "historial inválido: commit sin committer".to_string())?;
    let _ = identity_time(&author_line)?;
    let committer_time = identity_time(&committer_line)?;
    Ok(ParsedCommit {
        tree,
        parents,
        committer_time,
        message,
    })
}

fn mode_info(
    mode: gix_object::tree::EntryMode,
) -> Result<(&'static str, &'static str, bool), String> {
    let mut backing = [0u8; 6];
    let bytes = mode.as_bytes(&mut backing);
    let raw: &[u8] = bytes.as_ref();
    match raw {
        b"40000" | b"040000" => Ok(("040000", "tree", true)),
        b"100644" => Ok(("100644", "blob", false)),
        b"100755" => Ok(("100755", "blob", false)),
        b"120000" => Ok(("120000", "blob", false)),
        b"160000" => Ok(("160000", "commit", false)),
        _ => Err("historial inválido: modo de archivo no permitido".to_string()),
    }
}

fn check_tree_order<'a>(
    previous: &mut Option<(&'a [u8], bool)>,
    name: &'a [u8],
    is_tree: bool,
) -> Result<(), String> {
    if let Some((previous_name, previous_is_tree)) = *previous {
        match gix_object::tree::name_order(previous_name, previous_is_tree, name, is_tree) {
            Ordering::Less => {}
            Ordering::Equal => {
                return Err("historial inválido: entrada de árbol duplicada".to_string())
            }
            Ordering::Greater => {
                return Err("historial inválido: árbol git fuera de orden".to_string())
            }
        }
    }
    *previous = Some((name, is_tree));
    Ok(())
}

fn object_lookup<'a>(
    objects: &'a ObjectStore,
    oid: &ObjectId,
    path: &str,
) -> Result<(ObjectKind, &'a [u8]), String> {
    let Some(object) = objects.get(oid) else {
        return Err(format!("historial inválido: falta el objeto de {path}"));
    };
    Ok((object.kind, object.data.as_slice()))
}

fn tree_data<'a>(
    objects: &'a ObjectStore,
    oid: &ObjectId,
    label: &str,
) -> Result<&'a [u8], String> {
    let (kind, data) = object_lookup(objects, oid, label)?;
    if kind != ObjectKind::Tree {
        return Err(format!("historial inválido: {label} no es un árbol"));
    }
    Ok(data)
}

/// Validates one commit tree against the fixed history shape using `TreeShape` and
/// `validate_history_entry`. Trees are parsed with borrowed refs, checking canonical sort order and
/// duplicates without per-entry allocations; validated root and assets tree ids are memoized.
pub(crate) fn validate_tree_shape(
    objects: &ObjectStore,
    tree_oid: &ObjectId,
    caches: &mut ValidationCaches,
) -> Result<(), String> {
    if caches.roots.contains(tree_oid) {
        return Ok(());
    }
    let root_data = tree_data(objects, tree_oid, "la raíz")?;
    let mut shape = TreeShape::default();
    let mut previous: Option<(&[u8], bool)> = None;
    let mut assets_oid: Option<ObjectId> = None;
    for item in TreeRefIter::from_bytes(root_data, HASH_KIND) {
        let entry =
            item.map_err(|error| format!("historial inválido: árbol git malformado ({error})"))?;
        let (mode, kind, is_tree) = mode_info(entry.mode)?;
        let name: &[u8] = entry.filename.as_ref();
        check_tree_order(&mut previous, name, is_tree)?;
        let oid = entry.oid.to_owned();
        match name {
            b"note.md" | b"doc.json" | b"meta.json" => {
                if matches!(mode, "100644" | "100755") {
                    let label = match name {
                        b"note.md" => "note.md",
                        b"doc.json" => "doc.json",
                        _ => "meta.json",
                    };
                    let (object_kind, data) = object_lookup(objects, &oid, label)?;
                    if object_kind != ObjectKind::Blob {
                        return Err(format!(
                            "historial inválido: {label} no es un archivo regular"
                        ));
                    }
                    let accepted = shape.accept(name, mode, kind, Some(data.len() as u64))?;
                    debug_assert!(matches!(
                        accepted,
                        HistoryEntry::Note | HistoryEntry::Doc | HistoryEntry::Meta
                    ));
                } else {
                    shape.accept(name, mode, kind, None)?;
                    return Err("historial inválido: entrada no permitida".to_string());
                }
            }
            b"assets" => {
                if mode != "040000" {
                    shape.accept(name, mode, kind, None)?;
                    return Err("historial inválido: assets no es un árbol válido".to_string());
                }
                let (object_kind, _) = object_lookup(objects, &oid, "assets")?;
                if object_kind != ObjectKind::Tree {
                    return Err("historial inválido: assets no es un árbol válido".to_string());
                }
                let accepted = shape.accept(name, mode, "tree", None)?;
                debug_assert_eq!(accepted, HistoryEntry::AssetsTree);
                assets_oid = Some(oid);
            }
            _ => {
                shape.accept(name, mode, kind, Some(0))?;
                return Err("historial inválido: entrada no permitida".to_string());
            }
        }
    }
    shape.finish()?;

    if let Some(assets_oid) = assets_oid {
        if !caches.assets.contains(&assets_oid) {
            let assets_data = tree_data(objects, &assets_oid, "assets")?;
            let mut assets_previous: Option<(&[u8], bool)> = None;
            let mut path_buf: Vec<u8> = Vec::with_capacity(32);
            for item in TreeRefIter::from_bytes(assets_data, HASH_KIND) {
                let entry = item.map_err(|error| {
                    format!("historial inválido: árbol git malformado ({error})")
                })?;
                let (mode, kind, is_tree) = mode_info(entry.mode)?;
                let name: &[u8] = entry.filename.as_ref();
                check_tree_order(&mut assets_previous, name, is_tree)?;
                let oid = entry.oid.to_owned();
                path_buf.clear();
                path_buf.extend_from_slice(b"assets/");
                path_buf.extend_from_slice(name);
                if matches!(mode, "100644" | "100755") {
                    let Some(object) = objects.get(&oid) else {
                        return Err(format!(
                            "historial inválido: falta el objeto de assets/{}",
                            String::from_utf8_lossy(name)
                        ));
                    };
                    if object.kind != ObjectKind::Blob {
                        return Err(format!(
                            "historial inválido: assets/{} no es un archivo regular",
                            String::from_utf8_lossy(name)
                        ));
                    }
                    shape.accept(
                        path_buf.as_slice(),
                        mode,
                        kind,
                        Some(object.data.len() as u64),
                    )?;
                } else {
                    shape.accept(path_buf.as_slice(), mode, kind, None)?;
                    return Err("historial inválido: entrada de assets inválida".to_string());
                }
            }
            caches.assets.insert(assets_oid);
        }
    }
    caches.roots.insert(*tree_oid);
    Ok(())
}
