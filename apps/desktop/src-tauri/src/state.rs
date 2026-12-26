//! Per-document sessions and the desktop host operations. Everything here is free of Tauri
//! types so the open/save/staging/history flows can be unit-tested with injected disk, memory
//! and clock probes.

use crate::atomic::{
    atomic_write_expected, atomic_write_private, check_expected_version, file_version,
    version_from_metadata, FileVersion,
};
use crate::export::{self, ExportRequest, ExportedNote};
use crate::resources::{
    archive_staged_name, check_free_memory_against, default_config_root, default_data_root,
    draft_assets_dir, draft_file, ensure_free_inodes_with, ensure_free_memory_with,
    ensure_free_space_with, ensure_private_data_dirs, ensure_private_dir,
    history_memory_budget_with, is_note_extension, normalize_note_save_path, safe_staged_component,
    session_assets_dir, session_dir, validate_absolute_path, validate_archive_asset_name,
    validate_plain_name, validate_token, InodeFn, MemoryFn, SpaceFn,
};
use carpinote_history::{self as history, CheckpointAsset, Repository, Status, Trailer};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

type SpaceProbe = Arc<dyn Fn(&Path) -> Result<(u64, u64), String> + Send + Sync>;
type MemoryProbe = Arc<dyn Fn() -> Result<(u64, u64), String> + Send + Sync>;
type InodeProbe = Arc<dyn Fn(&Path) -> Result<(u64, u64), String> + Send + Sync>;
type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

static NEXT_STAGED: AtomicU64 = AtomicU64::new(1);
const MAX_PREFERENCES_BYTES: u64 = 1024 * 1024;

fn system_clock_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[derive(Clone)]
struct PendingSave {
    target: PathBuf,
    expected: Option<FileVersion>,
}

#[derive(Clone)]
struct CachedAsset {
    len: u64,
    modified: Option<SystemTime>,
    oid: history::ObjectId,
}

struct Session {
    path: Option<PathBuf>,
    version: Option<FileVersion>,
    pending_save: Option<PendingSave>,
    repo: Option<Repository>,
    history_error: Option<String>,
    original_bundle: Option<Vec<u8>>,
    asset_cache: HashMap<String, CachedAsset>,
}

/// Tracks whether the user already confirmed closing the window (clean note or discard confirm),
/// so the `CloseRequested` guard lets that close through without asking again.
#[derive(Clone)]
pub struct CloseGuard(Arc<AtomicBool>);

impl CloseGuard {
    pub fn new() -> Self {
        Self(Arc::new(AtomicBool::new(false)))
    }

    pub fn allow(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_allowed(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

impl Default for CloseGuard {
    fn default() -> Self {
        Self::new()
    }
}

pub struct AppState {
    root: PathBuf,
    config_root: PathBuf,
    sessions: Mutex<HashMap<String, Session>>,
    pending_open: Mutex<Vec<String>>,
    picked_paths: Mutex<HashSet<PathBuf>>,
    confirmed_save_paths: Mutex<HashSet<PathBuf>>,
    next_token: AtomicU64,
    space: SpaceProbe,
    memory: MemoryProbe,
    inodes: InodeProbe,
    clock: Clock,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NewDocument {
    pub token: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedDocument {
    pub token: String,
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub version: FileVersion,
    pub history_error: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreparedSave {
    pub path: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedDocument {
    pub path: String,
    pub version: FileVersion,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StagedAsset {
    pub staged_name: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StagedAssetRef {
    pub name: String,
    pub staged_name: String,
    pub size_bytes: u64,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointAssetInput {
    pub name: String,
    #[serde(default)]
    pub staged_name: Option<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointInput {
    pub message: String,
    #[serde(default)]
    pub clock_ms: Option<u64>,
    pub markdown: String,
    pub doc_json: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub assets: Vec<CheckpointAssetInput>,
    #[serde(default)]
    pub trailers: Vec<Trailer>,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct JumpedDocument {
    pub markdown: String,
    pub doc_json: Option<String>,
    pub meta: String,
    pub title: String,
    pub source_version: u64,
    pub assets: Vec<StagedAssetRef>,
}

impl AppState {
    pub fn system() -> Result<Self, String> {
        let root = default_data_root()?;
        let config_root = default_config_root()?;
        Ok(Self::with_roots(
            root,
            config_root,
            crate::resources::filesystem_space,
            crate::resources::system_memory,
            system_clock_ms,
        ))
    }

    #[cfg(test)]
    pub fn with_probes<S, M, C>(root: PathBuf, space: S, memory: M, clock: C) -> Self
    where
        S: Fn(&Path) -> Result<(u64, u64), String> + Send + Sync + 'static,
        M: Fn() -> Result<(u64, u64), String> + Send + Sync + 'static,
        C: Fn() -> u64 + Send + Sync + 'static,
    {
        let config_root = root.join("config");
        Self::with_roots(root, config_root, space, memory, clock)
    }

    fn with_roots<S, M, C>(
        root: PathBuf,
        config_root: PathBuf,
        space: S,
        memory: M,
        clock: C,
    ) -> Self
    where
        S: Fn(&Path) -> Result<(u64, u64), String> + Send + Sync + 'static,
        M: Fn() -> Result<(u64, u64), String> + Send + Sync + 'static,
        C: Fn() -> u64 + Send + Sync + 'static,
    {
        Self {
            root,
            config_root,
            sessions: Mutex::new(HashMap::new()),
            pending_open: Mutex::new(Vec::new()),
            picked_paths: Mutex::new(HashSet::new()),
            confirmed_save_paths: Mutex::new(HashSet::new()),
            next_token: AtomicU64::new(1),
            space: Arc::new(space),
            memory: Arc::new(memory),
            inodes: Arc::new(crate::resources::filesystem_inodes),
            clock: Arc::new(clock),
        }
    }

    #[cfg(test)]
    pub fn with_inode_probe<I>(mut self, inodes: I) -> Self
    where
        I: Fn(&Path) -> Result<(u64, u64), String> + Send + Sync + 'static,
    {
        self.inodes = Arc::new(inodes);
        self
    }

    pub fn data_root(&self) -> &Path {
        &self.root
    }

    fn exports_root(&self) -> PathBuf {
        self.config_root.join("exports")
    }

    fn preferences_path(&self) -> PathBuf {
        self.config_root.join("preferences.json")
    }

    pub fn preferences_read(&self) -> Result<Option<String>, String> {
        let path = self.preferences_path();
        let metadata = match fs::metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("no se pudieron leer las preferencias: {error}")),
        };
        if !metadata.is_file() {
            return Err("el archivo de preferencias no es válido".into());
        }
        if metadata.len() > MAX_PREFERENCES_BYTES {
            return Err("las preferencias superan 1 MB".into());
        }
        let bytes = fs::read(&path)
            .map_err(|error| format!("no se pudieron leer las preferencias: {error}"))?;
        if bytes.len() as u64 > MAX_PREFERENCES_BYTES {
            return Err("las preferencias superan 1 MB".into());
        }
        String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| "las preferencias no son UTF-8 válido".into())
    }

    pub fn preferences_write(&self, text: &str) -> Result<(), String> {
        if text.len() as u64 > MAX_PREFERENCES_BYTES {
            return Err("las preferencias superan 1 MB".into());
        }
        ensure_private_dir(&self.config_root)?;
        atomic_write_private(&self.preferences_path(), text.as_bytes())
    }

    /// Remembers a path returned by the native file dialog so `read_picked_file` can consume it
    /// once; arbitrary paths supplied by the webview are never readable.
    pub fn register_picked_path(&self, path: PathBuf) {
        if let Ok(mut picked) = self.picked_paths.lock() {
            picked.insert(path);
        }
    }

    pub fn take_picked_path(&self, path: &Path) -> bool {
        self.picked_paths
            .lock()
            .map(|mut picked| picked.remove(path))
            .unwrap_or(false)
    }

    /// Remembers a path confirmed by the native Save dialog (including its OS overwrite prompt),
    /// so `prepare_save` may use the existing file's version as the expected one. Only the exact
    /// returned path is registered; never a normalized sibling that the dialog did not confirm.
    pub fn register_save_pick(&self, path: PathBuf) {
        if let Ok(mut confirmed) = self.confirmed_save_paths.lock() {
            confirmed.insert(path);
        }
    }

    pub fn take_confirmed_save_path(&self, path: &Path) -> bool {
        self.confirmed_save_paths
            .lock()
            .map(|mut confirmed| confirmed.remove(path))
            .unwrap_or(false)
    }

    /// Reads a file picked in the native media dialog after checking available memory through
    /// the injected probes. Media size thresholds are warnings handled by the editor and never
    /// block the host (format rule 5).
    pub fn read_picked_file(&self, path: &str) -> Result<Vec<u8>, String> {
        let target = validate_absolute_path(path)?;
        if !self.take_picked_path(&target) {
            return Err("el archivo no fue elegido en un diálogo de esta sesión".into());
        }
        let metadata = fs::symlink_metadata(&target)
            .map_err(|error| format!("no se puede leer {}: {error}", target.display()))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {}", target.display()));
        }
        let memory_probe: MemoryFn<'_> = self.memory.as_ref();
        let (total, available) = memory_probe()?;
        check_free_memory_against(total, available, metadata.len())?;
        fs::read(&target).map_err(|error| format!("no se puede leer {}: {error}", target.display()))
    }

    pub fn ensure_clipboard_memory(&self, needed: u64) -> Result<(), String> {
        self.ensure_memory(needed)
            .map_err(|_| "no hay memoria libre suficiente para pegar el portapapeles".to_string())
    }

    pub fn push_pending_open(&self, path: String) {
        if let Ok(mut pending) = self.pending_open.lock() {
            pending.push(path);
        }
    }

    pub fn take_pending_open(&self) -> Vec<String> {
        self.pending_open
            .lock()
            .map(|mut pending| pending.drain(..).collect())
            .unwrap_or_default()
    }

    fn next_token(&self) -> String {
        let sequence = self.next_token.fetch_add(1, Ordering::Relaxed);
        format!("doc-{}-{sequence}", std::process::id())
    }

    fn ensure_space(&self, path: &Path, needed: u64) -> Result<(), String> {
        let probe: SpaceFn<'_> = self.space.as_ref();
        ensure_free_space_with(path, needed, probe)
    }

    fn ensure_memory(&self, needed: u64) -> Result<(), String> {
        let probe: MemoryFn<'_> = self.memory.as_ref();
        ensure_free_memory_with(needed, probe)
    }

    fn ensure_inodes(&self, path: &Path, needed: u64) -> Result<(), String> {
        let probe: InodeFn<'_> = self.inodes.as_ref();
        ensure_free_inodes_with(path, needed, probe)
    }

    fn history_memory_budget(&self, needed: u64) -> Result<u64, String> {
        let probe: MemoryFn<'_> = self.memory.as_ref();
        history_memory_budget_with(needed, probe)
    }

    fn import_history(&self, bundle: &[u8], keep_original: bool) -> Result<Repository, String> {
        let available_budget = self.history_memory_budget(0)?;
        let needs = history::history_needs_with_budget(bundle, available_budget)?;
        let kept_compressed = needs.compressed_bytes;
        let original_clone = if keep_original {
            bundle.len() as u64
        } else {
            0
        };
        let needed = needs
            .bytes
            .saturating_add(needs.payload_bytes)
            .saturating_add(kept_compressed)
            .saturating_add(original_clone);
        if needed > available_budget {
            return Err("el historial no entra en la memoria disponible".to_string());
        }
        history::import_bundle(bundle, available_budget.saturating_sub(original_clone))
    }

    pub fn new_document(&self) -> Result<NewDocument, String> {
        let token = self.next_token();
        let assets = session_assets_dir(&self.root, &token)?;
        ensure_private_data_dirs(&self.root)?;
        ensure_private_dir(&assets)?;
        let session = Session {
            path: None,
            version: None,
            pending_save: None,
            repo: Some(Repository::new()),
            history_error: None,
            original_bundle: None,
            asset_cache: HashMap::new(),
        };
        self.sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?
            .insert(token.clone(), session);
        Ok(NewDocument { token })
    }

    pub fn open_document(&self, path: &str) -> Result<OpenedDocument, String> {
        let requested = validate_absolute_path(path)?;
        let is_note = requested.extension().is_some_and(is_note_extension);
        if !is_note {
            return Err("la nota debe tener extensión .carpi".into());
        }
        let canonical = fs::canonicalize(&requested)
            .map_err(|error| format!("no se puede abrir {}: {error}", requested.display()))?;
        let before = fs::metadata(&canonical)
            .map_err(|error| format!("no se puede abrir {}: {error}", canonical.display()))?;
        if !before.is_file() {
            return Err(format!("no es un archivo: {}", canonical.display()));
        }
        let memory_probe: MemoryFn<'_> = self.memory.as_ref();
        let (memory_total, memory_available) = memory_probe()?;
        // Check the file size against the free memory budget before reading it into a Vec.
        check_free_memory_against(memory_total, memory_available, before.len())?;
        let bytes = fs::read(&canonical)
            .map_err(|error| format!("no se puede leer {}: {error}", canonical.display()))?;
        let after = fs::metadata(&canonical)
            .map_err(|error| format!("no se puede leer {}: {error}", canonical.display()))?;
        if before.len() != after.len() || before.modified().ok() != after.modified().ok() {
            return Err("la nota cambió mientras se leía".into());
        }
        let needed_disk = carpinote_core::needed_bytes_to_open(&bytes)?;
        let needed_memory = carpinote_core::needed_memory_to_open(&bytes)?;
        let token = self.next_token();
        let staging_dir = session_dir(&self.root, &token)?;
        let assets_dir = session_assets_dir(&self.root, &token)?;
        check_free_memory_against(memory_total, memory_available, needed_memory)?;
        self.ensure_space(&assets_dir, needed_disk)?;

        let result = (|| -> Result<(OpenedDocument, Session), String> {
            ensure_private_data_dirs(&self.root)?;
            ensure_private_dir(&assets_dir)?;
            let opened = carpinote_core::open(&bytes)?;
            for asset in &opened.assets {
                let staged = archive_staged_name(asset.entry_index, &asset.asset_name);
                let target = joined_in_dir(&assets_dir, &staged)?;
                let data = carpinote_core::asset_bytes(&bytes, asset.entry_index)?;
                atomic_write_private(&target, &data)?;
            }
            let mut repo = Some(Repository::new());
            let mut history_error = None;
            let mut original_bundle = None;
            if let Some(bundle_info) = &opened.history_bundle {
                let bundle = carpinote_core::bundle_bytes(&bytes, bundle_info.entry_index)?;
                original_bundle = Some(bundle.clone());
                match self.import_history(&bundle, true) {
                    Ok(imported) => repo = Some(imported),
                    Err(error) => {
                        repo = None;
                        history_error = Some(error);
                    }
                }
            }
            let version = version_from_metadata(&bytes, &after)?;
            let name = canonical
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
                .to_string();
            let view = OpenedDocument {
                token: token.clone(),
                path: canonical.to_string_lossy().into_owned(),
                name,
                size_bytes: bytes.len() as u64,
                version: version.clone(),
                history_error: history_error.clone(),
            };
            let session = Session {
                path: Some(canonical),
                version: Some(version),
                pending_save: None,
                repo,
                history_error,
                original_bundle,
                asset_cache: HashMap::new(),
            };
            Ok((view, session))
        })();

        match result {
            Ok((view, session)) => {
                self.sessions
                    .lock()
                    .map_err(|_| "estado de la aplicación bloqueado".to_string())?
                    .insert(token, session);
                Ok(view)
            }
            Err(error) => {
                let _ = fs::remove_dir_all(staging_dir);
                Err(error)
            }
        }
    }

    pub fn document_bytes(&self, token: &str) -> Result<Vec<u8>, String> {
        let (path, version) = {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
            let session = sessions
                .get(token)
                .ok_or_else(|| "la nota no está abierta".to_string())?;
            (session.path.clone(), session.version.clone())
        };
        let Some(path) = path else {
            return Ok(Vec::new());
        };
        let expected = version.ok_or_else(|| "la nota no tiene versión conocida".to_string())?;
        check_expected_version(&path, Some(&expected))?;
        fs::read(&path).map_err(|error| format!("no se puede leer la nota: {error}"))
    }

    pub fn prepare_save(
        &self,
        token: &str,
        path: Option<&str>,
        expected_version: Option<FileVersion>,
    ) -> Result<PreparedSave, String> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get_mut(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        let target = match path {
            Some(path) => normalize_note_save_path(path)?,
            None => session
                .path
                .clone()
                .ok_or_else(|| "falta la ruta de guardado".to_string())?,
        };
        if target.file_name().is_none() {
            return Err("ruta inválida".into());
        }
        let session_version = if session.path.as_deref() == Some(target.as_path()) {
            session.version.clone()
        } else {
            None
        };
        let confirmed_existing = expected_version.is_none()
            && session.path.as_deref() != Some(target.as_path())
            && self.take_confirmed_save_path(&target)
            && fs::metadata(&target)
                .map(|metadata| metadata.is_file())
                .unwrap_or(false);
        let expected = match expected_version.or(session_version) {
            Some(version) => Some(version),
            None if confirmed_existing => Some(file_version(&target)?),
            None => None,
        };
        check_expected_version(&target, expected.as_ref())?;
        session.pending_save = Some(PendingSave {
            target: target.clone(),
            expected,
        });
        Ok(PreparedSave {
            path: target.to_string_lossy().into_owned(),
        })
    }

    pub fn save_bytes(&self, token: &str, bytes: &[u8]) -> Result<SavedDocument, String> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get_mut(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        let pending = session
            .pending_save
            .clone()
            .ok_or_else(|| "no hay un guardado preparado".to_string())?;
        if bytes.is_empty() {
            return Err("la nota está vacía".into());
        }
        let needed_disk = carpinote_core::needed_bytes_to_open(bytes)?;
        let source_version = carpinote_core::source_version(bytes);
        carpinote_core::check_version(source_version)?;
        let needed_memory = carpinote_core::needed_memory_to_open(bytes)?;
        self.ensure_memory(needed_memory)?;
        let parent = pending
            .target
            .parent()
            .ok_or_else(|| "ruta inválida".to_string())?;
        self.ensure_space(parent, needed_disk)?;
        if let Ok(metadata) = fs::metadata(&pending.target) {
            if metadata.is_file() {
                let file = fs::File::open(&pending.target)
                    .map_err(|error| format!("no se puede leer la nota actual: {error}"))?;
                carpinote_core::check_version(carpinote_core::source_version_from_reader(file))?;
            }
        }
        atomic_write_expected(&pending.target, bytes, pending.expected.as_ref())?;
        let metadata = fs::metadata(&pending.target)
            .map_err(|error| format!("no se puede leer la nota guardada: {error}"))?;
        let version = version_from_metadata(bytes, &metadata)?;
        session.path = Some(pending.target.clone());
        session.version = Some(version.clone());
        session.pending_save = None;
        Ok(SavedDocument {
            path: pending.target.to_string_lossy().into_owned(),
            version,
        })
    }

    pub fn close_document(&self, token: &str) -> Result<(), String> {
        validate_token(token)?;
        let removed = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?
            .remove(token);
        if removed.is_none() {
            return Err("la nota no está abierta".into());
        }
        let dir = session_dir(&self.root, token)?;
        if dir.exists() {
            fs::remove_dir_all(&dir)
                .map_err(|error| format!("no se pudo limpiar la carpeta de trabajo: {error}"))?;
        }
        Ok(())
    }

    /// Moves a staged attachment or draft to the system trash; files outside the app's staging and
    /// drafts directories are never accepted.
    pub fn trash_data_file(&self, path: &str) -> Result<(), String> {
        let target = validate_absolute_path(path)?;
        let metadata = fs::symlink_metadata(&target)
            .map_err(|error| format!("no se puede leer {}: {error}", target.display()))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {}", target.display()));
        }
        let canonical = fs::canonicalize(&target)
            .map_err(|error| format!("no se puede leer {}: {error}", target.display()))?;
        let root = fs::canonicalize(&self.root)
            .map_err(|error| format!("no se puede leer la carpeta de datos: {error}"))?;
        let in_staging = canonical.starts_with(root.join("staging"));
        let in_drafts = canonical.starts_with(root.join("drafts"));
        if !in_staging && !in_drafts {
            return Err(
                "solo se pueden enviar a la papelera archivos del staging o borradores".into(),
            );
        }
        trash::delete(&canonical)
            .map_err(|error| format!("no se pudo mover a la papelera: {error}"))
    }

    pub fn stage_asset(
        &self,
        token: &str,
        name: &str,
        bytes: &[u8],
    ) -> Result<StagedAsset, String> {
        validate_plain_name(name)?;
        if bytes.is_empty() {
            return Err(format!("{name}: el adjunto está vacío"));
        }
        {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
            if !sessions.contains_key(token) {
                return Err("la nota no está abierta".into());
            }
        }
        let assets = session_assets_dir(&self.root, token)?;
        ensure_private_data_dirs(&self.root)?;
        ensure_private_dir(&assets)?;
        self.ensure_space(&assets, bytes.len() as u64)?;
        let staged_name = unique_staged_name(&assets, name);
        let target = joined_in_dir(&assets, &staged_name)?;
        atomic_write_private(&target, bytes)?;
        Ok(StagedAsset {
            staged_name,
            size_bytes: bytes.len() as u64,
        })
    }

    pub fn read_staged_asset(&self, token: &str, name: &str) -> Result<Vec<u8>, String> {
        validate_plain_name(name)?;
        {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
            if !sessions.contains_key(token) {
                return Err("la nota no está abierta".into());
            }
        }
        let path = joined_in_dir(&session_assets_dir(&self.root, token)?, name)?;
        let metadata =
            fs::symlink_metadata(&path).map_err(|_| format!("no existe el adjunto: {name}"))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {name}"));
        }
        fs::read(&path).map_err(|error| format!("no se puede leer el adjunto {name}: {error}"))
    }

    /// Writes the content of the editor, saved or not, with the staged files it uses.
    pub fn export_note(
        &self,
        token: &str,
        request: &ExportRequest,
    ) -> Result<ExportedNote, String> {
        if !self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?
            .contains_key(token)
        {
            return Err("la nota no está abierta".into());
        }
        let assets_dir = session_assets_dir(&self.root, token)?;
        let mut sources = Vec::with_capacity(request.assets.len());
        let mut needed = request.markdown.len() as u64;
        for asset in &request.assets {
            validate_plain_name(&asset.export_name)?;
            let source = joined_in_dir(&assets_dir, &asset.staged_name)?;
            let metadata = fs::symlink_metadata(&source)
                .map_err(|_| format!("no existe el adjunto: {}", asset.staged_name))?;
            if !metadata.file_type().is_file() {
                return Err(format!("no es un archivo válido: {}", asset.staged_name));
            }
            needed = needed.saturating_add(metadata.len());
            sources.push(source);
        }
        let root = self.exports_root();
        ensure_private_dir(&self.config_root)?;
        export::ensure_root(&root)?;
        self.ensure_space(&root, needed)?;
        export::write_export(&root, request, &sources)
    }

    /// `path` is the one picked in the save dialog, which already asked before replacing a file. A
    /// name without extension gets `.zip`, and that other file was not confirmed.
    pub fn save_export(&self, path: PathBuf, bytes: &[u8]) -> Result<String, String> {
        let path = if path.extension().is_some() {
            path
        } else {
            let path = path.with_extension("zip");
            crate::atomic::check_expected_version(&path, None)?;
            path
        };
        let folder = path.parent().ok_or("la ruta no es válida")?;
        self.ensure_space(folder, bytes.len() as u64)?;
        crate::atomic::atomic_write_replacing(&path, bytes)?;
        Ok(path.to_string_lossy().into_owned())
    }

    pub fn clear_exports(&self) -> Result<usize, String> {
        export::clear(&self.exports_root())
    }

    pub fn prune_exports(&self) {
        export::prune(&self.exports_root(), std::time::SystemTime::now());
    }

    pub fn discard_staged(&self, token: &str, names: &[String]) -> Result<(), String> {
        {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
            if !sessions.contains_key(token) {
                return Err("la nota no está abierta".into());
            }
        }
        let assets = session_assets_dir(&self.root, token)?;
        for name in names {
            let path = joined_in_dir(&assets, name)?;
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(format!("no se pudo descartar {name}: {error}")),
            }
        }
        Ok(())
    }

    pub fn draft_save(&self, token: &str, draft: Option<&str>) -> Result<(), String> {
        validate_token(token)?;
        let file = draft_file(&self.root, token)?;
        match draft {
            Some(text) => {
                let root = self.root.join("drafts");
                ensure_private_data_dirs(&self.root)?;
                ensure_private_dir(&root)?;
                self.ensure_space(&root, text.len() as u64)?;
                atomic_write_private(&file, text.as_bytes())
            }
            None => {
                let result = match fs::remove_file(&file) {
                    Ok(()) => Ok(()),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                    Err(error) => Err(format!("no se pudo borrar el borrador: {error}")),
                };
                let assets = draft_assets_dir(&self.root, token)?;
                if assets.exists() {
                    let _ = fs::remove_dir_all(&assets);
                }
                result
            }
        }
    }

    pub fn draft_read(&self, token: &str) -> Result<Option<String>, String> {
        validate_token(token)?;
        let file = draft_file(&self.root, token)?;
        match fs::read_to_string(&file) {
            Ok(text) => Ok(Some(text)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("no se pudo leer el borrador: {error}")),
        }
    }

    /// Persists one staged asset owned by a draft so it survives session close and restarts.
    pub fn draft_asset_save(&self, token: &str, name: &str, bytes: &[u8]) -> Result<(), String> {
        validate_plain_name(name)?;
        ensure_private_data_dirs(&self.root)?;
        let dir = draft_assets_dir(&self.root, token)?;
        ensure_private_dir(&dir)?;
        self.ensure_space(&dir, bytes.len() as u64)?;
        let target = joined_in_dir(&dir, name)?;
        atomic_write_private(&target, bytes)
    }

    pub fn draft_asset_read(&self, token: &str, name: &str) -> Result<Vec<u8>, String> {
        validate_plain_name(name)?;
        let dir = draft_assets_dir(&self.root, token)?;
        let path = joined_in_dir(&dir, name)?;
        let metadata = fs::symlink_metadata(&path)
            .map_err(|_| format!("no existe el adjunto del borrador: {name}"))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {name}"));
        }
        fs::read(&path)
            .map_err(|error| format!("no se puede leer el adjunto del borrador {name}: {error}"))
    }

    pub fn history_status(&self, token: &str) -> Result<Status, String> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        if let Some(error) = &session.history_error {
            return Err(error.clone());
        }
        let repo = session
            .repo
            .as_ref()
            .ok_or_else(|| "el historial no está disponible".to_string())?;
        Ok(history::status(repo))
    }

    pub fn history_checkpoint(
        &self,
        token: &str,
        input: CheckpointInput,
    ) -> Result<Status, String> {
        validate_token(token)?;
        let assets_dir = session_assets_dir(&self.root, token)?;
        let cached: HashMap<String, CachedAsset> = {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
            let session = sessions
                .get(token)
                .ok_or_else(|| "la nota no está abierta".to_string())?;
            if let Some(error) = &session.history_error {
                return Err(error.clone());
            }
            let Some(repo) = session.repo.as_ref() else {
                return Err("el historial no está disponible".to_string());
            };
            session
                .asset_cache
                .iter()
                .filter(|(_, entry)| repo.has_object(&entry.oid))
                .map(|(name, entry)| (name.clone(), entry.clone()))
                .collect()
        };
        // Read and hash changed assets outside the sessions mutex; unchanged files reuse their
        // cached blob id by (staged name, length, mtime) and keep `bytes: None`.
        let mut prepared = Vec::with_capacity(input.assets.len());
        let mut cache_updates = Vec::with_capacity(input.assets.len());
        for asset in &input.assets {
            validate_archive_asset_name(&asset.name)?;
            let staged = asset.staged_name.as_deref().unwrap_or(&asset.name);
            validate_plain_name(staged)?;
            let path = joined_in_dir(&assets_dir, staged)?;
            let metadata = fs::symlink_metadata(&path)
                .map_err(|_| format!("no existe el adjunto preparado: {}", asset.name))?;
            if metadata.file_type().is_symlink() || !metadata.is_file() {
                return Err(format!("no es un archivo válido: {}", asset.name));
            }
            let len = metadata.len();
            let modified = metadata.modified().ok();
            let (oid, bytes) = match cached.get(staged) {
                Some(entry) if entry.len == len && entry.modified == modified => (entry.oid, None),
                _ => {
                    let bytes = fs::read(&path).map_err(|error| {
                        format!("no se puede leer el adjunto {}: {error}", asset.name)
                    })?;
                    let oid = history::blob_oid(&bytes)?;
                    (oid, Some(bytes))
                }
            };
            cache_updates.push((staged.to_string(), CachedAsset { len, modified, oid }));
            prepared.push(history::PreparedCheckpointAsset {
                name: asset.name.clone(),
                oid,
                bytes,
            });
        }
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get_mut(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        if let Some(error) = &session.history_error {
            return Err(error.clone());
        }
        let clock = input.clock_ms.unwrap_or_else(|| (self.clock)());
        let repo = session
            .repo
            .as_mut()
            .ok_or_else(|| "el historial no está disponible".to_string())?;
        history::checkpoint_prepared_with_trailers(
            repo,
            history::PreparedCheckpoint {
                markdown: &input.markdown,
                doc_json: &input.doc_json,
                title: &input.title,
                message: &input.message,
                trailers: &input.trailers,
                assets: &prepared,
            },
            clock,
        )?;
        for (staged, entry) in cache_updates {
            session.asset_cache.insert(staged, entry);
        }
        Ok(history::status(repo))
    }

    pub fn history_jump(&self, token: &str, id: &str) -> Result<JumpedDocument, String> {
        validate_token(token)?;
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get_mut(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        if let Some(error) = &session.history_error {
            return Err(error.clone());
        }
        let repo = session
            .repo
            .as_mut()
            .ok_or_else(|| "el historial no está disponible".to_string())?;
        let assets_dir = session_assets_dir(&self.root, token)?;
        let session_dir = session_dir(&self.root, token)?;
        let mut jumped: Option<JumpedDocument> = None;
        history::jump_with(
            repo,
            id,
            |summary| {
                for asset in &summary.assets {
                    validate_archive_asset_name(&asset.name)?;
                }
                let total_assets = summary.assets.iter().try_fold(0u64, |total, asset| {
                    total
                        .checked_add(asset.size_bytes)
                        .ok_or_else(|| "el checkpoint es demasiado grande".to_string())
                })?;
                self.ensure_memory(summary.text_bytes.saturating_add(total_assets))?;
                self.ensure_space(&session_dir, total_assets)?;
                self.ensure_inodes(&session_dir, summary.assets.len() as u64 + 2)?;
                Ok(())
            },
            |files| {
                let refs = swap_staged_assets(&session_dir, &assets_dir, &files.assets)?;
                jumped = Some(JumpedDocument {
                    markdown: files.markdown.clone(),
                    doc_json: files.doc_json.clone(),
                    meta: files.meta.clone(),
                    title: files.title.clone(),
                    source_version: files.source_version,
                    assets: refs,
                });
                Ok(())
            },
        )?;
        jumped.ok_or_else(|| "el checkpoint no está en el historial".to_string())
    }

    fn with_history<T>(
        &self,
        token: &str,
        run: impl FnOnce(&mut Repository) -> Result<T, String>,
    ) -> Result<T, String> {
        validate_token(token)?;
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get_mut(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        if let Some(error) = &session.history_error {
            return Err(error.clone());
        }
        let repo = session
            .repo
            .as_mut()
            .ok_or_else(|| "el historial no está disponible".to_string())?;
        run(repo)
    }

    /// `doc.json` of a checkpoint; the note stays where it is.
    pub fn history_read_doc(&self, token: &str, id: &str) -> Result<Option<String>, String> {
        self.with_history(token, |repo| history::read_checkpoint_doc(repo, id))
    }

    /// Stages the named assets of a checkpoint under fresh names; the note stays where it is.
    pub fn history_stage_assets(
        &self,
        token: &str,
        id: &str,
        names: &[String],
    ) -> Result<Vec<StagedAssetRef>, String> {
        for name in names {
            validate_archive_asset_name(name)?;
        }
        let session_dir = session_dir(&self.root, token)?;
        let assets = self.with_history(token, |repo| {
            history::read_checkpoint_assets(repo, id, names, |total| {
                self.ensure_memory(total)?;
                self.ensure_space(&session_dir, total)?;
                self.ensure_inodes(&session_dir, names.len() as u64)
            })
        })?;
        assets
            .into_iter()
            .map(|asset| {
                let staged =
                    self.stage_asset(token, &safe_staged_component(&asset.name), &asset.bytes)?;
                Ok(StagedAssetRef {
                    name: asset.name,
                    staged_name: staged.staged_name,
                    size_bytes: staged.size_bytes,
                })
            })
            .collect()
    }

    pub fn history_export(&self, token: &str) -> Result<Vec<u8>, String> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?;
        let session = sessions
            .get(token)
            .ok_or_else(|| "la nota no está abierta".to_string())?;
        if session.history_error.is_some() {
            return Ok(session.original_bundle.clone().unwrap_or_default());
        }
        let Some(repo) = session.repo.as_ref() else {
            return Ok(session.original_bundle.clone().unwrap_or_default());
        };
        match history::export_bundle(repo)? {
            Some(bundle) => Ok(bundle),
            None => Ok(session.original_bundle.clone().unwrap_or_default()),
        }
    }
}

fn unique_staged_name(dir: &Path, name: &str) -> String {
    loop {
        let sequence = NEXT_STAGED.fetch_add(1, Ordering::Relaxed);
        let candidate = format!("{sequence:08x}-{name}");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
    }
}

/// Joins a validated plain attachment name to its staging directory and asserts the result stays
/// directly inside that directory.
fn joined_in_dir(dir: &Path, name: &str) -> Result<PathBuf, String> {
    validate_plain_name(name)?;
    let path = dir.join(name);
    if path.parent() != Some(dir) {
        return Err(format!("nombre de adjunto inválido: {name}"));
    }
    Ok(path)
}

fn swap_staged_assets(
    session_dir: &Path,
    assets_dir: &Path,
    checkpoint_assets: &[CheckpointAsset],
) -> Result<Vec<StagedAssetRef>, String> {
    let sequence = NEXT_STAGED.fetch_add(1, Ordering::Relaxed);
    let temp_dir = session_dir.join(format!("assets.new.{sequence:08x}"));
    let backup_dir = session_dir.join(format!("assets.old.{sequence:08x}"));
    ensure_private_dir(&temp_dir)?;
    let result = (|| -> Result<Vec<StagedAssetRef>, String> {
        if assets_dir.exists() {
            for entry in fs::read_dir(assets_dir)
                .map_err(|error| format!("no se pudo leer la carpeta de adjuntos: {error}"))?
            {
                let entry = entry
                    .map_err(|error| format!("no se pudo leer la carpeta de adjuntos: {error}"))?;
                let path = entry.path();
                let metadata = fs::symlink_metadata(&path)
                    .map_err(|error| format!("no se pudo leer un adjunto preparado: {error}"))?;
                if metadata.file_type().is_symlink() || !metadata.is_file() {
                    continue;
                }
                let file_name = entry.file_name();
                let name = file_name
                    .to_str()
                    .ok_or_else(|| "nombre de adjunto inválido".to_string())?;
                // Staged files are immutable per source: archive assets keep their `load-*` name
                // and jumped assets get fresh names, so undo never rebinds bytes to another name.
                let target = joined_in_dir(&temp_dir, name)?;
                if fs::hard_link(&path, &target).is_err() {
                    fs::copy(&path, &target).map_err(|error| {
                        format!("no se pudo conservar el adjunto {name}: {error}")
                    })?;
                }
            }
        }
        let mut refs = Vec::with_capacity(checkpoint_assets.len());
        for asset in checkpoint_assets {
            let safe = safe_staged_component(&asset.name);
            let staged = unique_staged_name(&temp_dir, &safe);
            let target = joined_in_dir(&temp_dir, &staged)?;
            atomic_write_private(&target, &asset.bytes)?;
            refs.push(StagedAssetRef {
                name: asset.name.clone(),
                staged_name: staged,
                size_bytes: asset.bytes.len() as u64,
            });
        }
        let had_old = assets_dir.exists();
        if had_old {
            fs::rename(assets_dir, &backup_dir)
                .map_err(|error| format!("no se pudo apartar la carpeta de adjuntos: {error}"))?;
            if let Err(error) = fs::rename(&temp_dir, assets_dir) {
                let _ = fs::rename(&backup_dir, assets_dir);
                return Err(format!(
                    "no se pudo reemplazar la carpeta de adjuntos: {error}"
                ));
            }
        } else {
            fs::rename(&temp_dir, assets_dir)
                .map_err(|error| format!("no se pudo crear la carpeta de adjuntos: {error}"))?;
        }
        if had_old {
            let _ = fs::remove_dir_all(&backup_dir);
        }
        Ok(refs)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&temp_dir);
        if !assets_dir.exists() && backup_dir.exists() {
            let _ = fs::rename(&backup_dir, assets_dir);
        }
    }
    result
}

#[cfg(test)]
mod tests;
