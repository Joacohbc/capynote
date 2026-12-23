//! In-memory repository model: object store, `main` and `refs/capy/tip`, checkpoint/status/jump,
//! trimming and bundle import/export.

use crate::bundle::{parse_bundle_header, write_bundle};
use crate::objects::{
    checkpoint_author_line, encode_commit, encode_tree, insert_object, insert_object_with_oid,
    object_oid, oid_hex, parse_commit, parse_hex_oid, validate_tree_shape, ObjectStore,
    ParsedCommit, TreeEntry, ValidationCaches, HASH_KIND,
};
use crate::pack::{decode_pack, scan_pack, write_pack, ExportStats};
use crate::trailers::{build_checkpoint_message, parse_trailers, Trailer};
use crate::{max_objects_for_budget, MAX_COMMITS, OBJECT_OVERHEAD_BYTES};
use carpinote_core::{is_archive_asset_name, JsonHeader, FORMAT_VERSION};
use gix_hash::ObjectId;
use gix_object::{Kind as ObjectKind, TreeRefIter};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{BTreeSet, HashMap, HashSet};

const MAIN_REF: &str = "refs/heads/main";
const TIP_REF: &str = "refs/capy/tip";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckpointAsset {
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CheckpointFiles {
    pub markdown: String,
    pub doc_json: String,
    pub title: String,
    pub assets: Vec<CheckpointAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JumpedFiles {
    pub markdown: String,
    pub doc_json: Option<String>,
    pub meta: String,
    pub title: String,
    pub source_version: u64,
    pub assets: Vec<CheckpointAsset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JumpedAssetSummary {
    pub name: String,
    pub size_bytes: u64,
}

/// Sizes and names of the files a jump is about to materialize, available before cloning any
/// asset bytes so the host can check memory/disk/inodes first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JumpedSummary {
    pub text_bytes: u64,
    pub assets: Vec<JumpedAssetSummary>,
}

/// Asset handed to [`checkpoint_prepared_with_trailers`]: `bytes` is `Some` only when the host could not reuse
/// an existing blob object, so unchanged assets are neither re-read nor re-hashed under a lock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedCheckpointAsset {
    pub name: String,
    pub oid: ObjectId,
    pub bytes: Option<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub id: String,
    pub message: String,
    pub time: u64,
    pub trailers: Vec<Trailer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub current: Option<String>,
    pub undo: Option<String>,
    pub redo: Option<String>,
    pub total: usize,
    pub commits: Vec<Commit>,
}

#[derive(Debug, Clone, Default)]
pub struct Repository {
    pub(crate) objects: ObjectStore,
    pub main: Option<ObjectId>,
    pub tip: Option<ObjectId>,
    pub(crate) caches: ValidationCaches,
}

impl Repository {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn object(&self, id: &ObjectId) -> Option<(ObjectKind, &[u8])> {
        self.objects
            .get(id)
            .map(|object| (object.kind, object.data.as_slice()))
    }

    pub fn object_ids(&self) -> Vec<ObjectId> {
        let mut ids: Vec<ObjectId> = self.objects.keys().copied().collect();
        ids.sort();
        ids
    }

    pub fn object_count(&self) -> usize {
        self.objects.len()
    }

    pub fn has_object(&self, id: &ObjectId) -> bool {
        self.objects.contains_key(id)
    }
}

fn parse_commit_object(objects: &ObjectStore, oid: &ObjectId) -> Result<ParsedCommit, String> {
    let Some(object) = objects.get(oid) else {
        return Err("historial inválido: falta un commit del historial".to_string());
    };
    if object.kind != ObjectKind::Commit {
        return Err("historial inválido: se esperaba un commit".to_string());
    }
    parse_commit(&object.data)
}

fn collect_reachable_commit_ids(
    objects: &ObjectStore,
    roots: &[ObjectId],
) -> Result<HashSet<ObjectId>, String> {
    let mut seen: HashSet<ObjectId> = HashSet::new();
    let mut stack: Vec<ObjectId> = roots.to_vec();
    while let Some(oid) = stack.pop() {
        if !seen.insert(oid) {
            continue;
        }
        if seen.len() > objects.len().saturating_add(1) {
            return Err("historial inválido: ciclo en los commits".to_string());
        }
        let commit = parse_commit_object(objects, &oid)?;
        for parent in commit.parents {
            stack.push(parent);
        }
    }
    Ok(seen)
}

fn commit_ancestors(objects: &ObjectStore, oid: &ObjectId) -> HashSet<ObjectId> {
    let mut seen = HashSet::new();
    let mut stack = vec![*oid];
    while let Some(current) = stack.pop() {
        if !seen.insert(current) {
            continue;
        }
        let Ok(commit) = parse_commit_object(objects, &current) else {
            continue;
        };
        for parent in commit.parents {
            stack.push(parent);
        }
    }
    seen
}

fn is_ancestor(objects: &ObjectStore, ancestor: &ObjectId, descendant: &ObjectId) -> bool {
    if ancestor == descendant {
        return true;
    }
    commit_ancestors(objects, descendant).contains(ancestor)
}

fn topological_commits(objects: &ObjectStore, roots: &[ObjectId]) -> Result<Vec<ObjectId>, String> {
    let reachable = collect_reachable_commit_ids(objects, roots)?;
    let mut indegree: HashMap<ObjectId, usize> = HashMap::with_capacity(reachable.len());
    let mut children: HashMap<ObjectId, Vec<ObjectId>> = HashMap::new();
    let mut times: HashMap<ObjectId, u64> = HashMap::new();
    for oid in &reachable {
        let commit = parse_commit_object(objects, oid)?;
        times.insert(*oid, commit.committer_time);
        let mut distinct_parents: HashSet<ObjectId> = HashSet::new();
        for parent in commit.parents {
            if reachable.contains(&parent) && distinct_parents.insert(parent) {
                children.entry(parent).or_default().push(*oid);
            }
        }
        indegree.insert(*oid, distinct_parents.len());
    }
    let mut ready: BTreeSet<(u64, ObjectId)> = BTreeSet::new();
    for (oid, count) in &indegree {
        if *count == 0 {
            ready.insert((*times.get(oid).unwrap_or(&0), *oid));
        }
    }
    let mut ordered = Vec::with_capacity(reachable.len());
    while let Some((_, oid)) = ready.iter().next().copied() {
        ready.remove(&(times.get(&oid).copied().unwrap_or(0), oid));
        ordered.push(oid);
        if let Some(kids) = children.remove(&oid) {
            for kid in kids {
                if let Some(count) = indegree.get_mut(&kid) {
                    *count = count.saturating_sub(1);
                    if *count == 0 {
                        ready.insert((*times.get(&kid).unwrap_or(&0), kid));
                    }
                }
            }
        }
    }
    if ordered.len() != reachable.len() {
        return Err("historial inválido: ciclo en los commits".to_string());
    }
    Ok(ordered)
}

fn validate_history(repo: &mut Repository) -> Result<(), String> {
    let Repository {
        objects,
        main,
        tip,
        caches,
    } = repo;
    let main = (*main).ok_or_else(|| "historial inválido: el bundle no tiene main".to_string())?;
    let tip = tip.unwrap_or(main);
    for (label, oid) in [("main", main), ("tip", tip)] {
        let Some(object) = objects.get(&oid) else {
            return Err(format!(
                "historial inválido: la referencia {label} no existe"
            ));
        };
        if object.kind != ObjectKind::Commit {
            return Err(format!(
                "historial inválido: la referencia {label} no es un commit"
            ));
        }
    }
    let reachable = collect_reachable_commit_ids(objects, &[main, tip])?;
    let mut ids: Vec<ObjectId> = reachable.into_iter().collect();
    ids.sort();
    for oid in ids {
        let commit = parse_commit_object(objects, &oid)?;
        match objects.get(&commit.tree) {
            Some(object) if object.kind == ObjectKind::Tree => {}
            Some(_) => {
                return Err("historial inválido: la raíz del commit no es un árbol".to_string())
            }
            None => return Err("historial inválido: falta el árbol de un commit".to_string()),
        }
        for parent in &commit.parents {
            match objects.get(parent) {
                Some(object) if object.kind == ObjectKind::Commit => {}
                Some(_) => {
                    return Err("historial inválido: un padre de commit no es commit".to_string())
                }
                None => return Err("historial inválido: falta un commit padre".to_string()),
            }
        }
        validate_tree_shape(objects, &commit.tree, caches)?;
    }
    let _ = topological_commits(objects, &[main, tip])?;
    Ok(())
}

fn reachable_object_ids(
    objects: &ObjectStore,
    main: Option<ObjectId>,
    tip: Option<ObjectId>,
) -> Result<BTreeSet<ObjectId>, String> {
    let mut reachable = BTreeSet::new();
    let mut commit_stack: Vec<ObjectId> = [main, tip].into_iter().flatten().collect();
    let mut trees: Vec<ObjectId> = Vec::new();
    while let Some(oid) = commit_stack.pop() {
        if !reachable.insert(oid) {
            continue;
        }
        let Some(object) = objects.get(&oid) else {
            return Err("historial inválido: falta un objeto del historial".to_string());
        };
        if object.kind != ObjectKind::Commit {
            return Err("historial inválido: se esperaba un commit".to_string());
        }
        let commit = parse_commit(&object.data)?;
        trees.push(commit.tree);
        for parent in commit.parents {
            commit_stack.push(parent);
        }
    }
    let mut visited_trees: HashSet<ObjectId> = HashSet::new();
    while let Some(tree_oid) = trees.pop() {
        if !visited_trees.insert(tree_oid) {
            continue;
        }
        let Some(object) = objects.get(&tree_oid) else {
            return Err("historial inválido: falta un objeto del historial".to_string());
        };
        if object.kind != ObjectKind::Tree {
            return Err("historial inválido: la raíz de un commit no es un árbol".to_string());
        }
        reachable.insert(tree_oid);
        for item in TreeRefIter::from_bytes(&object.data, HASH_KIND) {
            let entry = item
                .map_err(|error| format!("historial inválido: árbol git malformado ({error})"))?;
            let entry_oid = entry.oid.to_owned();
            let Some(child) = objects.get(&entry_oid) else {
                return Err("historial inválido: falta un objeto del historial".to_string());
            };
            reachable.insert(entry_oid);
            if child.kind == ObjectKind::Tree {
                trees.push(entry_oid);
            }
        }
    }
    Ok(reachable)
}

fn prune(repo: &mut Repository) -> Result<(), String> {
    let keep = reachable_object_ids(&repo.objects, repo.main, repo.tip)?;
    repo.objects.retain(|oid, _| keep.contains(oid));
    Ok(())
}

pub fn blob_oid(data: &[u8]) -> Result<ObjectId, String> {
    object_oid(ObjectKind::Blob, data)
}

fn validate_prepared_assets(
    assets: &[PreparedCheckpointAsset],
) -> Result<Vec<&PreparedCheckpointAsset>, String> {
    let mut seen: HashMap<&str, &PreparedCheckpointAsset> = HashMap::new();
    let mut out = Vec::new();
    for asset in assets {
        if !is_archive_asset_name(&asset.name) {
            return Err(format!("nombre de asset no permitido ({})", asset.name));
        }
        if let Some(previous) = seen.get(asset.name.as_str()) {
            if previous.oid == asset.oid {
                continue;
            }
            return Err(format!("nombre de destino repetido: {}", asset.name));
        }
        seen.insert(asset.name.as_str(), asset);
        out.push(asset);
    }
    Ok(out)
}

fn history_meta_json(title: &str) -> Result<String, String> {
    let meta = json!({ "version": FORMAT_VERSION, "title": title });
    serde_json::to_string_pretty(&meta)
        .map_err(|error| format!("no se pudo serializar el meta del historial: {error}"))
}

fn build_tree_from_prepared(
    objects: &mut ObjectStore,
    markdown: &str,
    doc_json: &str,
    title: &str,
    assets: &[PreparedCheckpointAsset],
) -> Result<ObjectId, String> {
    let assets = validate_prepared_assets(assets)?;
    let note_oid = insert_object(
        objects,
        ObjectKind::Blob,
        markdown.as_bytes().to_vec(),
        None,
    )?;
    let doc_oid = insert_object(
        objects,
        ObjectKind::Blob,
        doc_json.as_bytes().to_vec(),
        None,
    )?;
    let meta_oid = insert_object(
        objects,
        ObjectKind::Blob,
        history_meta_json(title)?.into_bytes(),
        None,
    )?;
    let mut root_entries = vec![
        TreeEntry {
            mode: "100644",
            name: b"doc.json".to_vec(),
            oid: doc_oid,
        },
        TreeEntry {
            mode: "100644",
            name: b"meta.json".to_vec(),
            oid: meta_oid,
        },
        TreeEntry {
            mode: "100644",
            name: b"note.md".to_vec(),
            oid: note_oid,
        },
    ];
    if !assets.is_empty() {
        let mut asset_entries = Vec::with_capacity(assets.len());
        for asset in assets {
            if let Some(bytes) = &asset.bytes {
                insert_object_with_oid(objects, asset.oid, ObjectKind::Blob, bytes.clone(), None);
            } else {
                match objects.get(&asset.oid) {
                    Some(object) if object.kind == ObjectKind::Blob => {}
                    Some(_) => return Err(format!("el adjunto {} no es un blob", asset.name)),
                    None => return Err(format!("falta el objeto del adjunto {}", asset.name)),
                }
            }
            asset_entries.push(TreeEntry {
                mode: "100644",
                name: asset.name.as_bytes().to_vec(),
                oid: asset.oid,
            });
        }
        let assets_oid =
            insert_object(objects, ObjectKind::Tree, encode_tree(&asset_entries), None)?;
        root_entries.push(TreeEntry {
            mode: "40000",
            name: b"assets".to_vec(),
            oid: assets_oid,
        });
    }
    insert_object(objects, ObjectKind::Tree, encode_tree(&root_entries), None)
}

fn build_tree_from_files(
    objects: &mut ObjectStore,
    files: &CheckpointFiles,
) -> Result<ObjectId, String> {
    let mut prepared = Vec::with_capacity(files.assets.len());
    for asset in &files.assets {
        prepared.push(PreparedCheckpointAsset {
            name: asset.name.clone(),
            oid: blob_oid(&asset.bytes)?,
            bytes: Some(asset.bytes.clone()),
        });
    }
    build_tree_from_prepared(
        objects,
        &files.markdown,
        &files.doc_json,
        &files.title,
        &prepared,
    )
}

fn commit_tree_checkpoint(
    repo: &mut Repository,
    new_tree: ObjectId,
    message: &str,
    trailers: &[Trailer],
    clock_ms: u64,
) -> Result<Option<String>, String> {
    if let Some(main) = repo.main {
        let head_tree = parse_commit_object(&repo.objects, &main)?.tree;
        if head_tree == new_tree {
            return Ok(None);
        }
    }
    let commit_message = build_checkpoint_message(message, trailers);
    let seconds = clock_ms / 1000;
    let author_line = checkpoint_author_line(seconds);
    let parents: Vec<ObjectId> = repo.main.iter().copied().collect();
    let commit_bytes = encode_commit(
        &new_tree,
        &parents,
        &author_line,
        &author_line,
        &commit_message,
    );
    let commit_oid = insert_object(&mut repo.objects, ObjectKind::Commit, commit_bytes, None)?;
    repo.main = Some(commit_oid);
    repo.tip = Some(commit_oid);
    trim(repo, MAX_COMMITS)?;
    Ok(Some(oid_hex(&commit_oid)))
}

fn commit_subject(message: &str) -> String {
    let mut subject = String::new();
    let mut in_paragraph = false;
    for line in message.lines() {
        if line.trim().is_empty() {
            if in_paragraph {
                break;
            }
            continue;
        }
        if in_paragraph {
            subject.push(' ');
        }
        subject.push_str(line);
        in_paragraph = true;
    }
    subject
}

fn rewrite_keep(repo: &mut Repository, keep: &[ObjectId]) -> Result<(), String> {
    let old_main = repo.main;
    let mut previous: Option<ObjectId> = None;
    let mut first_new: Option<ObjectId> = None;
    let mut new_main: Option<ObjectId> = None;
    for old in keep {
        let commit = parse_commit_object(&repo.objects, old)?;
        // Keep the whole message (subject, body and structured trailers) so rewriting never drops
        // metadata; capy-written single-line histories stay byte-identical.
        let author_line = checkpoint_author_line(commit.committer_time);
        let parents: Vec<ObjectId> = previous.iter().copied().collect();
        let data = encode_commit(
            &commit.tree,
            &parents,
            &author_line,
            &author_line,
            &commit.message,
        );
        let new_oid = insert_object(&mut repo.objects, ObjectKind::Commit, data, None)?;
        if first_new.is_none() {
            first_new = Some(new_oid);
        }
        if old_main == Some(*old) {
            new_main = Some(new_oid);
        }
        previous = Some(new_oid);
    }
    let tip =
        previous.ok_or_else(|| "historial inválido: no hay commits que conservar".to_string())?;
    let main = new_main.or(first_new).unwrap_or(tip);
    repo.main = Some(main);
    repo.tip = Some(tip);
    prune(repo)
}

pub fn trim(repo: &mut Repository, keep: usize) -> Result<(), String> {
    if keep == 0 {
        return Err("el historial debe conservar al menos un checkpoint".to_string());
    }
    let Some(tip) = repo.tip.or(repo.main) else {
        return Ok(());
    };
    let all = topological_commits(&repo.objects, &[tip])?;
    if all.len() <= keep {
        return Ok(());
    }
    let start = all.len() - keep;
    rewrite_keep(repo, &all[start..])
}

pub fn checkpoint(
    repo: &mut Repository,
    files: &CheckpointFiles,
    message: &str,
    clock_ms: u64,
) -> Result<Option<String>, String> {
    checkpoint_with_trailers(repo, files, message, &[], clock_ms)
}

/// Like [`checkpoint`], with trailers supplied as structured `{ key, value }` pairs instead of
/// being inferred from the free-form user message.
pub fn checkpoint_with_trailers(
    repo: &mut Repository,
    files: &CheckpointFiles,
    message: &str,
    trailers: &[Trailer],
    clock_ms: u64,
) -> Result<Option<String>, String> {
    let new_tree = build_tree_from_files(&mut repo.objects, files)?;
    commit_tree_checkpoint(repo, new_tree, message, trailers, clock_ms)
}

/// Content of a checkpoint whose assets carry precomputed blob ids.
#[derive(Debug, Clone, Copy, Default)]
pub struct PreparedCheckpoint<'a> {
    pub markdown: &'a str,
    pub doc_json: &'a str,
    pub title: &'a str,
    pub message: &'a str,
    pub trailers: &'a [Trailer],
    pub assets: &'a [PreparedCheckpointAsset],
}

/// Checkpoint with structured trailers; assets with `bytes: None` reuse blob objects already
/// present in the repository without hashing them again.
pub fn checkpoint_prepared_with_trailers(
    repo: &mut Repository,
    input: PreparedCheckpoint,
    clock_ms: u64,
) -> Result<Option<String>, String> {
    let new_tree = build_tree_from_prepared(
        &mut repo.objects,
        input.markdown,
        input.doc_json,
        input.title,
        input.assets,
    )?;
    commit_tree_checkpoint(repo, new_tree, input.message, input.trailers, clock_ms)
}

/// [`checkpoint_prepared_with_trailers`] without trailers.
pub fn checkpoint_prepared(
    repo: &mut Repository,
    markdown: &str,
    doc_json: &str,
    title: &str,
    message: &str,
    assets: &[PreparedCheckpointAsset],
    clock_ms: u64,
) -> Result<Option<String>, String> {
    let input = PreparedCheckpoint {
        markdown,
        doc_json,
        title,
        message,
        trailers: &[],
        assets,
    };
    checkpoint_prepared_with_trailers(repo, input, clock_ms)
}

pub fn status(repo: &Repository) -> Status {
    let Some(current) = repo.main else {
        return Status::default();
    };
    let undo = parse_commit_object(&repo.objects, &current)
        .ok()
        .and_then(|commit| commit.parents.first().copied())
        .map(|oid| oid_hex(&oid));
    let effective_tip = repo.tip.unwrap_or(current);
    let ordered = topological_commits(&repo.objects, &[effective_tip]).unwrap_or_default();
    let redo = ordered
        .iter()
        .position(|oid| *oid == current)
        .and_then(|position| {
            ordered[position + 1..].iter().find_map(|candidate| {
                let commit = parse_commit_object(&repo.objects, candidate).ok()?;
                if commit.parents.contains(&current)
                    && is_ancestor(&repo.objects, candidate, &effective_tip)
                {
                    Some(oid_hex(candidate))
                } else {
                    None
                }
            })
        });
    let total = ordered.len();
    let commits = ordered
        .iter()
        .rev()
        .take(MAX_COMMITS)
        .filter_map(|oid| {
            let commit = parse_commit_object(&repo.objects, oid).ok()?;
            let (_, trailers) = parse_trailers(&commit.message);
            Some(Commit {
                id: oid_hex(oid),
                message: commit_subject(&commit.message),
                time: commit.committer_time.saturating_mul(1000),
                trailers,
            })
        })
        .collect();
    Status {
        current: Some(oid_hex(&current)),
        undo,
        redo,
        total,
        commits,
    }
}

fn blob_bytes<'a>(
    objects: &'a ObjectStore,
    oid: &ObjectId,
    path: &str,
) -> Result<&'a [u8], String> {
    match objects.get(oid) {
        Some(object) if object.kind == ObjectKind::Blob => Ok(object.data.as_slice()),
        Some(_) => Err(format!(
            "historial inválido: {path} no es un archivo regular"
        )),
        None => Err(format!("historial inválido: falta el archivo {path}")),
    }
}

struct TreeParts {
    note_oid: ObjectId,
    doc_oid: ObjectId,
    meta_oid: ObjectId,
    assets: Vec<(String, ObjectId)>,
}

fn read_tree_parts(objects: &ObjectStore, tree_oid: &ObjectId) -> Result<TreeParts, String> {
    let Some(root) = objects.get(tree_oid) else {
        return Err("historial inválido: falta el árbol de la nota".to_string());
    };
    if root.kind != ObjectKind::Tree {
        return Err("historial inválido: la raíz no es un árbol".to_string());
    }
    let mut note_oid: Option<ObjectId> = None;
    let mut doc_oid: Option<ObjectId> = None;
    let mut meta_oid: Option<ObjectId> = None;
    let mut assets_oid: Option<ObjectId> = None;
    for item in TreeRefIter::from_bytes(&root.data, HASH_KIND) {
        let entry =
            item.map_err(|error| format!("historial inválido: árbol git malformado ({error})"))?;
        let name: &[u8] = entry.filename.as_ref();
        match name {
            b"note.md" => note_oid = Some(entry.oid.to_owned()),
            b"doc.json" => doc_oid = Some(entry.oid.to_owned()),
            b"meta.json" => meta_oid = Some(entry.oid.to_owned()),
            b"assets" => assets_oid = Some(entry.oid.to_owned()),
            _ => {}
        }
    }
    let note_oid = note_oid.ok_or_else(|| "historial inválido: falta note.md".to_string())?;
    let doc_oid = doc_oid.ok_or_else(|| "historial inválido: falta doc.json".to_string())?;
    let meta_oid = meta_oid.ok_or_else(|| "historial inválido: falta meta.json".to_string())?;
    let mut assets = Vec::new();
    if let Some(assets_oid) = assets_oid {
        let Some(assets_tree) = objects.get(&assets_oid) else {
            return Err("historial inválido: falta el árbol de assets".to_string());
        };
        if assets_tree.kind != ObjectKind::Tree {
            return Err("historial inválido: assets no es un árbol válido".to_string());
        }
        for item in TreeRefIter::from_bytes(&assets_tree.data, HASH_KIND) {
            let entry = item
                .map_err(|error| format!("historial inválido: árbol git malformado ({error})"))?;
            let name = std::str::from_utf8(entry.filename.as_ref())
                .map_err(|_| "historial inválido: ruta no UTF-8".to_string())?
                .to_string();
            assets.push((name, entry.oid.to_owned()));
        }
        assets.sort_by(|left, right| left.0.cmp(&right.0));
    }
    Ok(TreeParts {
        note_oid,
        doc_oid,
        meta_oid,
        assets,
    })
}

fn summarize_tree_parts(objects: &ObjectStore, parts: &TreeParts) -> Result<JumpedSummary, String> {
    let text_bytes = blob_bytes(objects, &parts.note_oid, "note.md")?.len() as u64
        + blob_bytes(objects, &parts.doc_oid, "doc.json")?.len() as u64
        + blob_bytes(objects, &parts.meta_oid, "meta.json")?.len() as u64;
    let mut assets = Vec::with_capacity(parts.assets.len());
    for (name, oid) in &parts.assets {
        let path = format!("assets/{name}");
        let bytes = blob_bytes(objects, oid, &path)?;
        assets.push(JumpedAssetSummary {
            name: name.clone(),
            size_bytes: bytes.len() as u64,
        });
    }
    Ok(JumpedSummary { text_bytes, assets })
}

fn load_files_from_parts(objects: &ObjectStore, parts: &TreeParts) -> Result<JumpedFiles, String> {
    let markdown = String::from_utf8(blob_bytes(objects, &parts.note_oid, "note.md")?.to_vec())
        .unwrap_or_default();

    let doc_header =
        match String::from_utf8(blob_bytes(objects, &parts.doc_oid, "doc.json")?.to_vec()) {
            Ok(text) => JsonHeader::parse(&text).map(|header| (text, header)),
            Err(_) => None,
        };
    let doc_version = doc_header
        .as_ref()
        .map(|(_, header)| header.version)
        .unwrap_or(FORMAT_VERSION);
    let doc_json = doc_header.map(|(text, _)| text);

    let meta_text = String::from_utf8(blob_bytes(objects, &parts.meta_oid, "meta.json")?.to_vec())
        .unwrap_or_else(|_| "{}".to_string());
    let meta_header = JsonHeader::parse(&meta_text);
    let (meta, title, meta_version) = match meta_header {
        Some(header) => (meta_text, header.title, header.version),
        None => ("{}".to_string(), String::new(), FORMAT_VERSION),
    };
    let source_version = meta_version.max(doc_version);

    let mut assets = Vec::with_capacity(parts.assets.len());
    for (name, oid) in &parts.assets {
        let path = format!("assets/{name}");
        let bytes = blob_bytes(objects, oid, &path)?.to_vec();
        assets.push(CheckpointAsset {
            name: name.clone(),
            bytes,
        });
    }
    Ok(JumpedFiles {
        markdown,
        doc_json,
        meta,
        title,
        source_version,
        assets,
    })
}

fn resolve_commit_id(repo: &Repository, id: &str) -> Result<ObjectId, String> {
    if id.len() < 7 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("checkpoint inválido".to_string());
    }
    let lower = id.to_ascii_lowercase();
    if lower.len() == 40 {
        return parse_hex_oid(&lower).map_err(|_| "checkpoint inválido".to_string());
    }
    let mut matches: Vec<ObjectId> = repo
        .objects
        .iter()
        .filter(|(oid, object)| {
            object.kind == ObjectKind::Commit && oid_hex(oid).starts_with(&lower)
        })
        .map(|(oid, _)| *oid)
        .collect();
    matches.sort();
    match matches.len() {
        0 => Err("checkpoint inválido".to_string()),
        1 => Ok(matches.remove(0)),
        _ => Err("checkpoint ambiguo".to_string()),
    }
}

/// Resolves a checkpoint reachable from the tip and validates its tree.
fn checkpoint_parts(repo: &mut Repository, id: &str) -> Result<(ObjectId, TreeParts), String> {
    let target = resolve_commit_id(repo, id)?;
    let tip = repo
        .tip
        .or(repo.main)
        .ok_or_else(|| "el historial no tiene main".to_string())?;
    if !is_ancestor(&repo.objects, &target, &tip) {
        return Err("el checkpoint no está en el historial".to_string());
    }
    let commit_object = parse_commit_object(&repo.objects, &target)?;
    validate_tree_shape(&repo.objects, &commit_object.tree, &mut repo.caches)?;
    let parts = read_tree_parts(&repo.objects, &commit_object.tree)?;
    Ok((target, parts))
}

/// `doc.json` of a checkpoint without moving `main`; `None` when it is not UTF-8.
pub fn read_checkpoint_doc(repo: &mut Repository, id: &str) -> Result<Option<String>, String> {
    let (_, parts) = checkpoint_parts(repo, id)?;
    let bytes = blob_bytes(&repo.objects, &parts.doc_oid, "doc.json")?;
    Ok(std::str::from_utf8(bytes).ok().map(str::to_string))
}

/// The named assets of a checkpoint without moving `main`. `prepare` receives their total size
/// before any byte is cloned, so the host can check its resources.
pub fn read_checkpoint_assets<P>(
    repo: &mut Repository,
    id: &str,
    names: &[String],
    prepare: P,
) -> Result<Vec<CheckpointAsset>, String>
where
    P: FnOnce(u64) -> Result<(), String>,
{
    let (_, parts) = checkpoint_parts(repo, id)?;
    let mut found = Vec::with_capacity(names.len());
    for name in names {
        let path = format!("assets/{name}");
        let (_, oid) = parts
            .assets
            .iter()
            .find(|(candidate, _)| candidate == name)
            .ok_or_else(|| format!("el checkpoint no contiene {path}"))?;
        found.push((name, blob_bytes(&repo.objects, oid, &path)?));
    }
    prepare(found.iter().map(|(_, bytes)| bytes.len() as u64).sum())?;
    Ok(found
        .into_iter()
        .map(|(name, bytes)| CheckpointAsset {
            name: name.clone(),
            bytes: bytes.to_vec(),
        })
        .collect())
}

pub fn jump(repo: &mut Repository, id: &str) -> Result<JumpedFiles, String> {
    jump_with(repo, id, |_| Ok(()), |_| Ok(()))
}

/// Resolves and validates the target checkpoint, runs `prepare` with only sizes and names (no
/// asset bytes are cloned yet), materializes the files, runs `commit` (for example the host's
/// staging swap) and only then moves `main`. Any error leaves the previous `main` intact.
pub fn jump_with<P, C>(
    repo: &mut Repository,
    id: &str,
    prepare: P,
    commit: C,
) -> Result<JumpedFiles, String>
where
    P: FnOnce(&JumpedSummary) -> Result<(), String>,
    C: FnOnce(&JumpedFiles) -> Result<(), String>,
{
    let (target, parts) = checkpoint_parts(repo, id)?;
    let summary = summarize_tree_parts(&repo.objects, &parts)?;
    prepare(&summary)?;
    let files = load_files_from_parts(&repo.objects, &parts)?;
    commit(&files)?;
    repo.main = Some(target);
    Ok(files)
}

pub fn export_bundle_with_stats(
    repo: &Repository,
) -> Result<Option<(Vec<u8>, ExportStats)>, String> {
    let Some(main) = repo.main else {
        return Ok(None);
    };
    let tip = repo.tip.unwrap_or(main);
    let reachable = reachable_object_ids(&repo.objects, Some(main), Some(tip))?;
    let ids: Vec<ObjectId> = reachable.into_iter().collect();
    let (pack, stats) = write_pack(&repo.objects, &ids)?;
    let bundle = write_bundle(main, tip, &pack);
    Ok(Some((bundle, stats)))
}

pub fn export_bundle(repo: &Repository) -> Result<Option<Vec<u8>>, String> {
    Ok(export_bundle_with_stats(repo)?.map(|(bundle, _)| bundle))
}

pub fn import_bundle(bundle: &[u8], memory_budget: u64) -> Result<Repository, String> {
    let (refs, pack) = parse_bundle_header(bundle)?;
    let find_ref = |name: &str| -> Option<ObjectId> {
        refs.iter()
            .find(|(ref_name, _)| ref_name == name)
            .map(|(_, oid)| *oid)
    };
    let main = find_ref(MAIN_REF)
        .ok_or_else(|| "historial inválido: el bundle no tiene main".to_string())?;
    let tip = find_ref(TIP_REF).unwrap_or(main);
    let scan = scan_pack(
        pack,
        memory_budget,
        memory_budget,
        max_objects_for_budget(memory_budget),
    )?;
    let object_overhead = (scan.objects as u64).saturating_mul(OBJECT_OVERHEAD_BYTES);
    let total = scan
        .payload_bytes
        .checked_add(scan.bytes)
        .and_then(|total| total.checked_add(scan.compressed_bytes))
        .and_then(|total| total.checked_add(object_overhead))
        .ok_or_else(|| "historial inválido: tamaño descomprimido inválido".to_string())?;
    if total > memory_budget {
        return Err("el historial no entra en la memoria disponible".to_string());
    }
    let objects = decode_pack(pack, &scan, memory_budget)?;
    let mut repo = Repository {
        objects,
        main: Some(main),
        tip: Some(tip),
        caches: ValidationCaches::default(),
    };
    validate_history(&mut repo)?;
    Ok(repo)
}

pub fn format_commit_message(subject: &str, trailers: &[Trailer]) -> String {
    crate::trailers::format_message(subject, trailers)
}
