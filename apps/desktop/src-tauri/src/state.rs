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
    history_memory_budget_with, normalize_note_save_path, safe_staged_component,
    session_assets_dir, session_dir, validate_absolute_path, validate_archive_asset_name,
    validate_plain_name, validate_token, InodeFn, MemoryFn, SpaceFn,
};
use capynote_history::{self as history, CheckpointAsset, Repository, Status, Trailer};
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
        let is_note = requested
            .extension()
            .map(|extension| extension.to_string_lossy().eq_ignore_ascii_case("capynote"))
            .unwrap_or(false);
        if !is_note {
            return Err("la nota debe tener extensión .capynote".into());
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
        let needed_disk = capynote_core::needed_bytes_to_open(&bytes)?;
        let needed_memory = capynote_core::needed_memory_to_open(&bytes)?;
        let token = self.next_token();
        let staging_dir = session_dir(&self.root, &token)?;
        let assets_dir = session_assets_dir(&self.root, &token)?;
        check_free_memory_against(memory_total, memory_available, needed_memory)?;
        self.ensure_space(&assets_dir, needed_disk)?;

        let result = (|| -> Result<(OpenedDocument, Session), String> {
            ensure_private_data_dirs(&self.root)?;
            ensure_private_dir(&assets_dir)?;
            let opened = capynote_core::open(&bytes)?;
            for asset in &opened.assets {
                let staged = archive_staged_name(asset.entry_index, &asset.asset_name);
                let target = joined_in_dir(&assets_dir, &staged)?;
                let data = capynote_core::asset_bytes(&bytes, asset.entry_index)?;
                atomic_write_private(&target, &data)?;
            }
            let mut repo = Some(Repository::new());
            let mut history_error = None;
            let mut original_bundle = None;
            if let Some(bundle_info) = &opened.history_bundle {
                let bundle = capynote_core::bundle_bytes(&bytes, bundle_info.entry_index)?;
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
        let needed_disk = capynote_core::needed_bytes_to_open(bytes)?;
        let source_version = capynote_core::source_version(bytes);
        capynote_core::check_version(source_version)?;
        let needed_memory = capynote_core::needed_memory_to_open(bytes)?;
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
                capynote_core::check_version(capynote_core::source_version_from_reader(file))?;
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
mod tests {
    use super::*;
    use capynote_history::CheckpointFiles;
    use std::sync::atomic::{AtomicU64, AtomicUsize};

    fn fixture(name: &str) -> PathBuf {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../crates/capynote-core/tests/fixtures")
            .join(name);
        fs::canonicalize(path).unwrap()
    }

    fn temp_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "capynote-desktop-state-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn permissive_state(root: &Path) -> AppState {
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
        let memory = || Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024));
        AppState::with_probes(root.to_path_buf(), space, memory, || 1_700_000_000_000)
    }

    fn copy_fixture(name: &str, dir: &Path, file_name: &str) -> PathBuf {
        let bytes = fs::read(fixture(name)).unwrap();
        let dest = dir.join(file_name);
        fs::write(&dest, bytes).unwrap();
        dest
    }

    #[test]
    fn open_extracts_fixture_assets_and_imports_history_bundle() {
        let root = temp_root("open");
        let state = permissive_state(&root);
        let opened = state
            .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
            .unwrap();
        assert!(opened.history_error.is_none());
        let status = state.history_status(&opened.token).unwrap();
        assert_eq!(status.total, 2);
        let bytes = state.document_bytes(&opened.token).unwrap();
        assert_eq!(
            bytes,
            fs::read(fixture("v3-history/expected.capynote")).unwrap()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn saves_an_exported_zip_without_replacing_an_unconfirmed_file() {
        let root = temp_root("save-export");
        let state = permissive_state(&root);
        fs::create_dir_all(&root).unwrap();
        let path = root.join("nota.zip");
        assert_eq!(
            state.save_export(root.join("nota"), b"one").unwrap(),
            path.to_string_lossy()
        );
        assert!(state.save_export(root.join("nota"), b"two").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"one");
        state.save_export(path.clone(), b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn exports_a_note_that_was_never_saved() {
        let root = temp_root("export");
        let state = permissive_state(&root);
        let token = state.new_document().unwrap().token;
        let staged = state.stage_asset(&token, "foto.png", b"png").unwrap();
        let request = |staged_name: &str| ExportRequest {
            name: "sin-titulo".into(),
            markdown: "![foto](x/01-foto.png)".into(),
            asset_prefix: "x/".into(),
            assets: vec![crate::export::ExportAsset {
                staged_name: staged_name.into(),
                export_name: "01-foto.png".into(),
            }],
        };
        let exported = state
            .export_note(&token, &request(&staged.staged_name))
            .unwrap();
        let folder = PathBuf::from(&exported.folder);
        assert_eq!(folder.parent(), Some(root.join("config/exports").as_path()));
        assert_eq!(fs::read(folder.join("assets/01-foto.png")).unwrap(), b"png");
        assert!(state.export_note(&token, &request("../secret")).is_err());
        assert!(state.export_note(&token, &request("missing.png")).is_err());
        assert!(state
            .export_note("other", &request(&staged.staged_name))
            .is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn open_extracts_assets_to_staging() {
        let root = temp_root("open-assets");
        let state = permissive_state(&root);
        let fixture_path = fixture("v3-images/expected.capynote");
        let fixture_bytes = fs::read(&fixture_path).unwrap();
        let core_opened = capynote_core::open(&fixture_bytes).unwrap();
        let staged_name = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
        let opened = state.open_document(fixture_path.to_str().unwrap()).unwrap();
        let png = state
            .read_staged_asset(&opened.token, &staged_name)
            .unwrap();
        assert_eq!(
            png,
            fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn invalid_history_bundle_is_preserved_on_export_and_blocks_checkpoints() {
        let root = temp_root("bad-bundle");
        let state = permissive_state(&root);
        let bundle = b"not a git bundle".to_vec();
        let input = capynote_core::PackInput {
            markdown: "# Rota\n".into(),
            doc_json: r#"{"version":3,"title":"Rota","blocks":[]}"#.into(),
            meta: "{}".into(),
            title: "Rota".into(),
            assets: vec![],
            bundle: Some(bundle.clone()),
            source_version: 3,
        };
        let bytes = capynote_core::pack(input, 1_700_000_000_000).unwrap();
        let note = root.join("rota.capynote");
        fs::write(&note, bytes).unwrap();
        let opened = state.open_document(note.to_str().unwrap()).unwrap();
        assert!(opened.history_error.is_some());
        assert!(state.history_status(&opened.token).is_err());
        assert_eq!(state.history_export(&opened.token).unwrap(), bundle);
        let checkpoint = state.history_checkpoint(
            &opened.token,
            CheckpointInput {
                message: "x".into(),
                markdown: "x".into(),
                doc_json: "{}".into(),
                title: "x".into(),
                ..Default::default()
            },
        );
        assert!(checkpoint.is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_checkpoint_and_jump_use_staged_assets() {
        let root = temp_root("history");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let staged = state
            .stage_asset(&doc.token, "01-foto.png", b"png-bytes")
            .unwrap();
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &staged.staged_name)
                .unwrap(),
            b"png-bytes"
        );
        let status = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    trailers: vec![Trailer {
                        key: "Asset".into(),
                        value: "c1".into(),
                    }],
                    message: "Primera".into(),
                    clock_ms: Some(1_700_000_000_000),
                    markdown: "# Uno\n".into(),
                    doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                    title: "Uno".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-foto.png".into(),
                        staged_name: Some(staged.staged_name.clone()),
                    }],
                },
            )
            .unwrap();
        assert_eq!(status.total, 1);
        let first = status.commits[0].id.clone();
        assert_eq!(status.commits[0].trailers[0].value, "c1");
        assert_eq!(status.commits[0].message, "Primera");
        let second = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Segunda".into(),
                    clock_ms: Some(1_700_000_002_000),
                    markdown: "# Dos\n".into(),
                    doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                    title: "Dos".into(),
                    assets: vec![],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(second.total, 2);
        let old_doc = state.history_read_doc(&doc.token, &first).unwrap().unwrap();
        assert!(old_doc.contains("Uno"));
        let old = state
            .history_stage_assets(&doc.token, &first, &["01-foto.png".into()])
            .unwrap();
        assert_ne!(old[0].staged_name, staged.staged_name);
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &old[0].staged_name)
                .unwrap(),
            b"png-bytes"
        );
        assert!(state
            .history_stage_assets(&doc.token, &first, &["../fuera.png".into()])
            .is_err());
        assert_eq!(
            state.history_status(&doc.token).unwrap().current,
            second.current
        );
        let jumped = state.history_jump(&doc.token, &first).unwrap();
        assert_eq!(jumped.markdown, "# Uno\n");
        assert_eq!(jumped.title, "Uno");
        assert_eq!(
            jumped.doc_json.as_deref(),
            Some(r#"{"version":3,"title":"Uno","blocks":[]}"#)
        );
        assert_eq!(jumped.assets.len(), 1);
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &jumped.assets[0].staged_name)
                .unwrap(),
            b"png-bytes"
        );
        let after_jump = state.history_status(&doc.token).unwrap();
        assert_eq!(after_jump.current.as_deref(), Some(first.as_str()));
        assert_eq!(
            after_jump.redo.as_deref(),
            Some(second.commits[0].id.as_str())
        );
        let bundle = state.history_export(&doc.token).unwrap();
        let imported = history::import_bundle(&bundle, u64::MAX).unwrap();
        assert_eq!(history::status(&imported).total, 2);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn checkpoint_asset_input_accepts_descriptors_without_bytes() {
        let input: CheckpointInput = serde_json::from_value(serde_json::json!({
            "message": "Editar",
            "clockMs": 1_700_000_000_000u64,
            "markdown": "Dos imágenes:\n",
            "docJson": r#"{"version":3,"title":"Imágenes","blocks":[]}"#,
            "title": "Imágenes",
            "assets": [{ "name": "01-foto.png" }]
        }))
        .unwrap();
        assert_eq!(input.assets.len(), 1);
        assert_eq!(input.assets[0].name, "01-foto.png");
        assert_eq!(input.assets[0].staged_name, None);

        let root = temp_root("checkpoint-descriptor");
        let state = permissive_state(&root);
        let fixture_path = fixture("v3-images/expected.capynote");
        let fixture_bytes = fs::read(&fixture_path).unwrap();
        let core_opened = capynote_core::open(&fixture_bytes).unwrap();
        let mut input = input;
        input.assets[0].staged_name = Some(archive_staged_name(
            core_opened.assets[0].entry_index,
            "01-foto.png",
        ));
        let opened = state.open_document(fixture_path.to_str().unwrap()).unwrap();
        let status = state.history_checkpoint(&opened.token, input).unwrap();
        assert_eq!(status.total, 1);
        let first = status.commits[0].id.clone();
        let jumped = state.history_jump(&opened.token, &first).unwrap();
        let photo = jumped
            .assets
            .iter()
            .find(|asset| asset.name == "01-foto.png")
            .unwrap();
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &photo.staged_name)
                .unwrap(),
            fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_commands_work_with_fixture_bundle() {
        let root = temp_root("fixture-history");
        let state = permissive_state(&root);
        let opened = state
            .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
            .unwrap();
        let status = state.history_status(&opened.token).unwrap();
        assert_eq!(status.total, 2);
        assert_eq!(status.commits[0].message, "Con historial");
        assert_eq!(status.commits[1].message, "Primera versión");
        let exported = state.history_export(&opened.token).unwrap();
        assert!(exported.starts_with(b"# v2 git bundle\n"));
        let reimported = history::import_bundle(&exported, u64::MAX).unwrap();
        let reimported_status = history::status(&reimported);
        assert_eq!(reimported_status.total, 2);
        assert_eq!(reimported_status.commits[0].message, "Con historial");
        assert_eq!(reimported_status.commits[1].message, "Primera versión");
        let first = status.commits[1].id.clone();
        let jumped_first = state.history_jump(&opened.token, &first).unwrap();
        assert!(
            jumped_first.markdown.contains("Primera versión"),
            "{}",
            jumped_first.markdown
        );
        let tip = status.commits[0].id.clone();
        let jumped = state.history_jump(&opened.token, &tip).unwrap();
        let input: serde_json::Value =
            serde_json::from_slice(&fs::read(fixture("v3-history/input.json")).unwrap()).unwrap();
        assert_eq!(jumped.markdown, input["markdown"].as_str().unwrap());
        assert_eq!(jumped.title, input["title"].as_str().unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_budget_failure_keeps_original_bundle_intact() {
        let root = temp_root("history-budget");
        let calls = AtomicUsize::new(0);
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
        let memory = move || {
            if calls.fetch_add(1, Ordering::Relaxed) == 0 {
                Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024))
            } else {
                Ok((16 * 1024 * 1024 * 1024, 1))
            }
        };
        let state = AppState::with_probes(root.clone(), space, memory, || 1_700_000_000_000);
        let opened = state
            .open_document(fixture("v3-history/expected.capynote").to_str().unwrap())
            .unwrap();
        assert_eq!(
            opened.history_error.as_deref(),
            Some("el historial no entra en la memoria disponible")
        );
        let original = fs::read(fixture("v3-history/expected.capynote")).unwrap();
        let core_opened = capynote_core::open(&original).unwrap();
        let bundle =
            capynote_core::bundle_bytes(&original, core_opened.history_bundle.unwrap().entry_index)
                .unwrap();
        assert_eq!(state.history_export(&opened.token).unwrap(), bundle);
        assert!(state.history_status(&opened.token).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_is_atomic_updates_version_and_checks_the_expected_version() {
        let root = temp_root("save");
        let note = copy_fixture("v3-images/expected.capynote", &root, "nota.capynote");
        let state = permissive_state(&root);
        let fixture_bytes = fs::read(fixture("v3-images/expected.capynote")).unwrap();
        let core_opened = capynote_core::open(&fixture_bytes).unwrap();
        let staged_name = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
        let opened = state.open_document(note.to_str().unwrap()).unwrap();
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &staged_name)
                .unwrap(),
            fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
        );
        let prepared = state
            .prepare_save(&opened.token, None, Some(opened.version.clone()))
            .unwrap();
        assert_eq!(prepared.path, opened.path);
        assert_eq!(
            fs::canonicalize(&prepared.path).unwrap(),
            fs::canonicalize(&note).unwrap()
        );
        let bytes = state.document_bytes(&opened.token).unwrap();
        let saved = state.save_bytes(&opened.token, &bytes).unwrap();
        assert_eq!(saved.version.hash, opened.version.hash);
        assert_eq!(fs::read(&note).unwrap(), bytes);

        let stale = state.open_document(note.to_str().unwrap()).unwrap();
        fs::write(&note, b"changed by another app").unwrap();
        let error = state
            .prepare_save(&stale.token, None, Some(stale.version))
            .unwrap_err();
        assert!(error.contains("cambió"), "{error}");
        assert_eq!(fs::read(&note).unwrap(), b"changed by another app");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_to_a_new_path_requires_an_expected_absence_and_adds_the_extension() {
        let root = temp_root("save-new");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let bytes = fs::read(fixture("v3-text/expected.capynote")).unwrap();
        let target = root.join("nueva");
        let prepared = state
            .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
            .unwrap();
        assert_eq!(prepared.path, root.join("nueva.capynote").to_str().unwrap());
        let saved = state.save_bytes(&doc.token, &bytes).unwrap();
        assert_eq!(saved.path, root.join("nueva.capynote").to_str().unwrap());
        assert_eq!(fs::read(root.join("nueva.capynote")).unwrap(), bytes);
        let temp_files: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp."))
            .collect();
        assert!(temp_files.is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_refuses_to_overwrite_an_unknown_file() {
        let root = temp_root("save-safe");
        let existing = root.join("ajeno.capynote");
        fs::write(&existing, b"ajeno").unwrap();
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let error = state
            .prepare_save(&doc.token, Some(existing.to_str().unwrap()), None)
            .unwrap_err();
        assert!(error.starts_with("ya existe"), "{error}");
        assert_eq!(fs::read(&existing).unwrap(), b"ajeno");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn staging_and_drafts_survive_round_trips_and_validate_names() {
        let root = temp_root("staging");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let staged = state.stage_asset(&doc.token, "clip.mp4", b"video").unwrap();
        assert!(staged.staged_name.ends_with("-clip.mp4"));
        assert_eq!(staged.size_bytes, 5);
        assert!(state.stage_asset(&doc.token, "../escape", b"x").is_err());
        assert!(state.stage_asset(&doc.token, "empty.png", b"").is_err());
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &staged.staged_name)
                .unwrap(),
            b"video"
        );
        assert!(state.read_staged_asset(&doc.token, "../escape").is_err());
        state
            .discard_staged(&doc.token, std::slice::from_ref(&staged.staged_name))
            .unwrap();
        assert!(state
            .read_staged_asset(&doc.token, &staged.staged_name)
            .is_err());
        state.draft_save(&doc.token, Some("{\"doc\":1}")).unwrap();
        assert_eq!(
            state.draft_read(&doc.token).unwrap().as_deref(),
            Some("{\"doc\":1}")
        );
        state.draft_save(&doc.token, None).unwrap();
        assert_eq!(state.draft_read(&doc.token).unwrap(), None);
        assert!(state.draft_save("../escape", Some("x")).is_err());
        state.close_document(&doc.token).unwrap();
        assert!(state.history_status(&doc.token).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn open_checks_disk_and_memory_with_the_core_estimates() {
        let root = temp_root("checks");
        let fixture_path = fixture("v3-images/expected.capynote");
        let bytes = fs::read(&fixture_path).unwrap();
        let needed_memory = capynote_core::needed_memory_to_open(&bytes).unwrap();
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 1024 * 1024 * 1024 * 1024));
        let low_memory = move || {
            Ok((
                4 * 1024 * 1024 * 1024,
                512 * 1024 * 1024 + needed_memory - 1,
            ))
        };
        let state = AppState::with_probes(root.clone(), space, low_memory, || 1_700_000_000_000);
        let error = state
            .open_document(fixture_path.to_str().unwrap())
            .unwrap_err();
        assert!(error.contains("memoria"), "{error}");
        assert!(state.ensure_clipboard_memory(16).is_ok());
        assert_eq!(
            state.ensure_clipboard_memory(needed_memory),
            Err("no hay memoria libre suficiente para pegar el portapapeles".into())
        );

        let low_disk = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024, 512 * 1024 * 1024));
        let memory = || Ok((16 * 1024 * 1024 * 1024, 12 * 1024 * 1024 * 1024));
        let state = AppState::with_probes(root.clone(), low_disk, memory, || 1_700_000_000_000);
        let error = state
            .open_document(fixture_path.to_str().unwrap())
            .unwrap_err();
        assert!(error.contains("espacio libre"), "{error}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pending_open_paths_are_drained_once() {
        let root = temp_root("pending");
        let state = permissive_state(&root);
        state.push_pending_open("/a/una.capynote".into());
        state.push_pending_open("/a/dos.capynote".into());
        assert_eq!(
            state.take_pending_open(),
            vec!["/a/una.capynote", "/a/dos.capynote"]
        );
        assert!(state.take_pending_open().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn open_rejects_other_extensions_and_checks_size_before_reading() {
        let root = temp_root("open-guard");
        let state = permissive_state(&root);
        let txt = copy_fixture("v3-text/expected.capynote", &root, "nota.txt");
        let error = state.open_document(txt.to_str().unwrap()).unwrap_err();
        assert!(error.contains("extensión"), "{error}");

        let big = root.join("grande.capynote");
        let input = capynote_core::PackInput {
            markdown: "# Big\n".into(),
            doc_json: r#"{"version":3,"title":"Big","blocks":[]}"#.into(),
            meta: "{}".into(),
            title: "Big".into(),
            assets: vec![capynote_core::PackAsset {
                export_name: "01-big.bin".into(),
                bytes: (0..2 * 1024 * 1024u32)
                    .map(|index| (index.wrapping_mul(2_654_435_761) >> 24) as u8)
                    .collect(),
            }],
            bundle: None,
            source_version: 3,
        };
        fs::write(&big, capynote_core::pack(input, 1).unwrap()).unwrap();
        let file_len = fs::metadata(&big).unwrap().len();
        let total = 4 * 1024 * 1024 * 1024u64;
        let margin = crate::resources::free_memory_margin(total);
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
        let memory = move || Ok((total, margin + file_len - 1));
        let state = AppState::with_probes(root.clone(), space, memory, || 1);
        let error = state.open_document(big.to_str().unwrap()).unwrap_err();
        assert!(error.contains("memoria"), "{error}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_refuses_to_overwrite_a_future_version_note_on_disk() {
        let root = temp_root("save-future");
        let path = root.join("futura.capynote");
        let future_bytes = {
            use std::io::Write as _;
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("meta.json", options).unwrap();
            zip.write_all(br#"{"version":5,"title":"Futura"}"#).unwrap();
            zip.start_file("doc.json", options).unwrap();
            zip.write_all(br#"{"version":5,"title":"Futura","blocks":[]}"#)
                .unwrap();
            zip.start_file("note.md", options).unwrap();
            zip.write_all(b"Futura\n").unwrap();
            zip.finish().unwrap().into_inner()
        };
        fs::write(&path, &future_bytes).unwrap();
        let state = permissive_state(&root);
        let opened = state.open_document(path.to_str().unwrap()).unwrap();
        state
            .prepare_save(&opened.token, None, Some(opened.version.clone()))
            .unwrap();
        let replacement = fs::read(fixture("v3-text/expected.capynote")).unwrap();
        let error = state.save_bytes(&opened.token, &replacement).unwrap_err();
        assert!(error.contains("versión"), "{error}");
        assert_eq!(fs::read(&path).unwrap(), future_bytes);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_import_budget_counts_compressed_copies_and_the_original_clone() {
        let root = temp_root("history-budget-copies");
        let mut repo = Repository::new();
        history::checkpoint(
            &mut repo,
            &CheckpointFiles {
                markdown: "# H\n".into(),
                doc_json: r#"{"version":3,"title":"H","blocks":[]}"#.into(),
                title: "H".into(),
                assets: vec![CheckpointAsset {
                    name: "01-big.bin".into(),
                    bytes: (0..256 * 1024u32)
                        .map(|index| (index.wrapping_mul(2_654_435_761) >> 24) as u8)
                        .collect(),
                }],
            },
            "first",
            1_700_000_000_000,
        )
        .unwrap();
        let bundle = history::export_bundle(&repo).unwrap().unwrap();
        let input = capynote_core::PackInput {
            markdown: "# H\n".into(),
            doc_json: r#"{"version":3,"title":"H","blocks":[]}"#.into(),
            meta: "{}".into(),
            title: "H".into(),
            assets: vec![],
            bundle: Some(bundle.clone()),
            source_version: 3,
        };
        let note_path = root.join("historial.capynote");
        fs::write(&note_path, capynote_core::pack(input, 1).unwrap()).unwrap();

        let needs = history::history_needs_with_budget(&bundle, u64::MAX).unwrap();
        let needed = needs
            .bytes
            .saturating_add(needs.payload_bytes)
            .saturating_add(needs.compressed_bytes)
            .saturating_add(bundle.len() as u64);
        let total = 16 * 1024 * 1024 * 1024u64;
        let margin = crate::resources::free_memory_margin(total);
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));

        let short = move || Ok((total, margin + needed - 1));
        let state = AppState::with_probes(root.clone(), space, short, || 1);
        let opened = state.open_document(note_path.to_str().unwrap()).unwrap();
        assert_eq!(
            opened.history_error.as_deref(),
            Some("el historial no entra en la memoria disponible")
        );

        let exact = move || Ok((total, margin + needed));
        let state = AppState::with_probes(root.clone(), space, exact, || 1);
        let opened = state.open_document(note_path.to_str().unwrap()).unwrap();
        assert!(opened.history_error.is_none());
        assert_eq!(state.history_status(&opened.token).unwrap().total, 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_jump_checks_memory_and_inodes_before_moving_main_and_keeps_unsaved_assets() {
        let root = temp_root("jump-guard");
        let total = 16 * 1024 * 1024 * 1024u64;
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
        let available = Arc::new(AtomicU64::new(u64::MAX));
        let available_probe = available.clone();
        let memory = move || Ok((total, available_probe.load(Ordering::Relaxed)));
        let state = AppState::with_probes(root.clone(), space, memory, || 1_700_000_000_000);
        let doc = state.new_document().unwrap();
        let big_asset = vec![b'x'; 100_000];
        let staged = state
            .stage_asset(&doc.token, "01-foto.png", &big_asset)
            .unwrap();
        state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Primera".into(),
                    clock_ms: Some(1_700_000_000_000),
                    markdown: "# Uno\n".into(),
                    doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                    title: "Uno".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-foto.png".into(),
                        staged_name: Some(staged.staged_name.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap();
        let first = state.history_status(&doc.token).unwrap().commits[0]
            .id
            .clone();
        let second = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Segunda".into(),
                    clock_ms: Some(1_700_000_002_000),
                    markdown: "# Dos\n".into(),
                    doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                    title: "Dos".into(),
                    assets: vec![],
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let unsaved = state
            .stage_asset(&doc.token, "pegada.png", b"pasted-bytes")
            .unwrap();

        // Text alone fits in this budget; counting the asset blob makes the jump fail.
        available.store(
            crate::resources::free_memory_margin(total) + 1024,
            Ordering::Relaxed,
        );
        let error = state.history_jump(&doc.token, &first).unwrap_err();
        assert!(error.contains("memoria"), "{error}");
        assert_eq!(
            state.history_status(&doc.token).unwrap().current.as_deref(),
            Some(second.as_str())
        );
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &unsaved.staged_name)
                .unwrap(),
            b"pasted-bytes"
        );

        // A successful jump keeps unsaved staged assets in the session.
        available.store(u64::MAX, Ordering::Relaxed);
        let jumped = state.history_jump(&doc.token, &first).unwrap();
        assert_eq!(jumped.markdown, "# Uno\n");
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &unsaved.staged_name)
                .unwrap(),
            b"pasted-bytes"
        );
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &jumped.assets[0].staged_name)
                .unwrap(),
            big_asset
        );

        let root_inodes = temp_root("jump-inodes");
        let state = permissive_state(&root_inodes).with_inode_probe(|_| Ok((10_000, 0)));
        let doc = state.new_document().unwrap();
        state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Uno".into(),
                    markdown: "# Uno\n".into(),
                    doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                    title: "Uno".into(),
                    ..Default::default()
                },
            )
            .unwrap();
        let first = state.history_status(&doc.token).unwrap().commits[0]
            .id
            .clone();
        let second = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Dos".into(),
                    markdown: "# Dos\n".into(),
                    doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                    title: "Dos".into(),
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let error = state.history_jump(&doc.token, &first).unwrap_err();
        assert!(error.contains("inodos"), "{error}");
        assert_eq!(
            state.history_status(&doc.token).unwrap().current.as_deref(),
            Some(second.as_str())
        );

        let root_space = temp_root("jump-space");
        let low_space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 256 * 1024 * 1024u64));
        let memory = || Ok((16 * 1024 * 1024 * 1024u64, 12 * 1024 * 1024 * 1024u64));
        let state = AppState::with_probes(root_space.clone(), low_space, memory, || 1);
        let doc = state.new_document().unwrap();
        state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Uno".into(),
                    markdown: "# Uno\n".into(),
                    doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                    title: "Uno".into(),
                    ..Default::default()
                },
            )
            .unwrap();
        let first = state.history_status(&doc.token).unwrap().commits[0]
            .id
            .clone();
        let second = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Dos".into(),
                    markdown: "# Dos\n".into(),
                    doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                    title: "Dos".into(),
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let error = state.history_jump(&doc.token, &first).unwrap_err();
        assert!(error.contains("espacio libre"), "{error}");
        assert_eq!(
            state.history_status(&doc.token).unwrap().current.as_deref(),
            Some(second.as_str())
        );
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&root_inodes);
        let _ = fs::remove_dir_all(&root_space);
    }

    #[test]
    fn staging_drafts_are_private_and_trash_stays_in_data_dirs() {
        let root = temp_root("private");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let staged = state
            .stage_asset(&doc.token, "01-foto.png", b"png")
            .unwrap();
        let asset_path = session_assets_dir(&root, &doc.token)
            .unwrap()
            .join(&staged.staged_name);
        state.draft_save(&doc.token, Some("{}")).unwrap();
        let draft_path = draft_file(&root, &doc.token).unwrap();
        state
            .draft_asset_save(&doc.token, "draft-asset.png", b"draft")
            .unwrap();
        let draft_asset_path = draft_assets_dir(&root, &doc.token)
            .unwrap()
            .join("draft-asset.png");
        assert_eq!(
            state
                .draft_asset_read(&doc.token, "draft-asset.png")
                .unwrap(),
            b"draft"
        );
        assert!(asset_path.is_file());
        assert!(draft_path.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&asset_path), 0o600);
            assert_eq!(mode(&draft_path), 0o600);
            assert_eq!(mode(&draft_asset_path), 0o600);
            for dir in [
                &root,
                &root.join("staging"),
                &root.join("drafts"),
                &root.join("drafts").join(format!("{}.assets", doc.token)),
                &session_assets_dir(&root, &doc.token).unwrap(),
            ] {
                assert_eq!(mode(dir), 0o700, "{}", dir.display());
            }
        }
        state.draft_save(&doc.token, None).unwrap();
        assert!(!draft_asset_path.exists());
        let outside = root.join("nota.capynote");
        fs::write(&outside, b"ajena").unwrap();
        let error = state
            .trash_data_file(outside.to_str().unwrap())
            .unwrap_err();
        assert!(error.contains("staging"), "{error}");
        assert!(outside.exists());

        let picked = root.join("elegida.png");
        fs::write(&picked, b"x").unwrap();
        assert!(!state.take_picked_path(&picked));
        state.register_picked_path(picked.clone());
        assert!(state.take_picked_path(&picked));
        assert!(!state.take_picked_path(&picked));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn staged_paths_stay_inside_their_directory() {
        let root = temp_root("joined");
        let dir = root.join("assets");
        fs::create_dir_all(&dir).unwrap();
        let path = joined_in_dir(&dir, "01-foto.png").unwrap();
        assert_eq!(path.parent(), Some(dir.as_path()));
        for bad in [
            "../escape.png",
            "sub/x.png",
            "CON.txt",
            "a:b",
            "x.",
            "x ",
            "a\nb",
        ] {
            assert!(joined_in_dir(&dir, bad).is_err(), "{bad:?}");
        }
        let _ = fs::remove_dir_all(&root);
    }
    #[test]
    fn read_picked_file_accepts_large_files_and_checks_paths_and_memory() {
        let root = temp_root("picked");
        let state = permissive_state(&root);
        let big = root.join("grande.png");
        {
            let file = fs::File::create(&big).unwrap();
            file.set_len(capynote_core::MAX_IMAGE_BYTES + 1).unwrap();
        }
        let error = state.read_picked_file(big.to_str().unwrap()).unwrap_err();
        assert!(error.contains("elegido"), "{error}");

        state.register_picked_path(big.clone());
        let bytes = state.read_picked_file(big.to_str().unwrap()).unwrap();
        assert_eq!(bytes.len() as u64, capynote_core::MAX_IMAGE_BYTES + 1);
        assert!(!state.take_picked_path(&big));

        let small = root.join("chica.png");
        fs::write(&small, b"png").unwrap();
        let total = 4 * 1024 * 1024 * 1024u64;
        let margin = crate::resources::free_memory_margin(total);
        let memory = move || Ok((total, margin + 2));
        let space = |_path: &Path| Ok((1024 * 1024 * 1024 * 1024u64, 1024 * 1024 * 1024 * 1024u64));
        let low = AppState::with_probes(root.clone(), space, memory, || 1);
        low.register_picked_path(small.clone());
        let error = low.read_picked_file(small.to_str().unwrap()).unwrap_err();
        assert!(error.contains("memoria"), "{error}");
        assert!(!low.take_picked_path(&small));

        #[cfg(unix)]
        {
            let link = root.join("enlace.png");
            std::os::unix::fs::symlink(&small, &link).unwrap();
            state.register_picked_path(link.clone());
            let error = state.read_picked_file(link.to_str().unwrap()).unwrap_err();
            assert!(error.contains("válido"), "{error}");
            assert!(!state.take_picked_path(&link));
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_as_over_an_existing_file_works_after_dialog_confirmation() {
        let root = temp_root("save-as-existing");
        let target = copy_fixture("v3-text/expected.capynote", &root, "destino.capynote");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let error = state
            .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
            .unwrap_err();
        assert!(error.starts_with("ya existe"), "{error}");

        state.register_save_pick(target.clone());
        let prepared = state
            .prepare_save(&doc.token, Some(target.to_str().unwrap()), None)
            .unwrap();
        assert_eq!(prepared.path, target.to_str().unwrap());
        let replacement = fs::read(fixture("v3-images/expected.capynote")).unwrap();
        let saved = state.save_bytes(&doc.token, &replacement).unwrap();
        assert_eq!(saved.path, target.to_str().unwrap());
        assert_eq!(fs::read(&target).unwrap(), replacement);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_pick_registers_only_the_exact_path_returned_by_the_dialog() {
        let root = temp_root("save-pick-exact");
        let existing = root.join("existente.capynote");
        fs::write(&existing, b"ajeno").unwrap();
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        state.register_save_pick(root.join("existente"));
        let error = state
            .prepare_save(&doc.token, Some(existing.to_str().unwrap()), None)
            .unwrap_err();
        assert!(error.starts_with("ya existe"), "{error}");
        assert_eq!(fs::read(&existing).unwrap(), b"ajeno");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn history_checkpoint_reuses_cached_asset_blob_ids_for_unchanged_files() {
        let root = temp_root("checkpoint-cache");
        let state = permissive_state(&root);
        let doc = state.new_document().unwrap();
        let staged = state.stage_asset(&doc.token, "01-a.png", b"AAAA").unwrap();
        let first = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Uno".into(),
                    markdown: "# Uno\n".into(),
                    doc_json: r#"{"version":3,"title":"Uno","blocks":[]}"#.into(),
                    title: "Uno".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-a.png".into(),
                        staged_name: Some(staged.staged_name.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(first.total, 1);
        let path = session_assets_dir(&root, &doc.token)
            .unwrap()
            .join(&staged.staged_name);
        let mtime = fs::metadata(&path).unwrap().modified().unwrap();
        fs::write(&path, b"BBBB").unwrap();
        let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.set_modified(mtime).unwrap();
        drop(file);
        let second = state
            .history_checkpoint(
                &doc.token,
                CheckpointInput {
                    message: "Dos".into(),
                    markdown: "# Dos\n".into(),
                    doc_json: r#"{"version":3,"title":"Dos","blocks":[]}"#.into(),
                    title: "Dos".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-a.png".into(),
                        staged_name: Some(staged.staged_name.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap();
        let second_id = second.commits[0].id.clone();
        let jumped = state.history_jump(&doc.token, &second_id).unwrap();
        let photo = jumped
            .assets
            .iter()
            .find(|asset| asset.name == "01-a.png")
            .unwrap();
        assert_eq!(
            state
                .read_staged_asset(&doc.token, &photo.staged_name)
                .unwrap(),
            b"AAAA"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn jump_undo_then_checkpoint_records_the_pre_jump_archive_bytes() {
        let root = temp_root("jump-undo-checkpoint");
        let note = copy_fixture("v3-images/expected.capynote", &root, "imagenes.capynote");
        let fixture_bytes = fs::read(fixture("v3-images/expected.capynote")).unwrap();
        let core_opened = capynote_core::open(&fixture_bytes).unwrap();
        let archive_staged = archive_staged_name(core_opened.assets[0].entry_index, "01-foto.png");
        let archive_bytes = fs::read(fixture("v3-images/files/01-foto.png")).unwrap();
        let state = permissive_state(&root);
        let opened = state.open_document(note.to_str().unwrap()).unwrap();
        let first = state
            .history_checkpoint(
                &opened.token,
                CheckpointInput {
                    message: "Original".into(),
                    markdown: "# Original\n".into(),
                    doc_json: r#"{"version":3,"title":"Original","blocks":[]}"#.into(),
                    title: "Original".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-foto.png".into(),
                        staged_name: Some(archive_staged.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let other_bytes = b"other-image-bytes".to_vec();
        let other = state
            .stage_asset(&opened.token, "01-foto.png", &other_bytes)
            .unwrap();
        let second = state
            .history_checkpoint(
                &opened.token,
                CheckpointInput {
                    message: "Cambio".into(),
                    markdown: "# Cambio\n".into(),
                    doc_json: r#"{"version":3,"title":"Cambio","blocks":[]}"#.into(),
                    title: "Cambio".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-foto.png".into(),
                        staged_name: Some(other.staged_name.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let _ = first;
        let jumped_second = state.history_jump(&opened.token, &second).unwrap();
        let jumped_asset = jumped_second
            .assets
            .iter()
            .find(|asset| asset.name == "01-foto.png")
            .unwrap();
        assert_ne!(jumped_asset.staged_name, "01-foto.png");
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &jumped_asset.staged_name)
                .unwrap(),
            other_bytes
        );
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &archive_staged)
                .unwrap(),
            archive_bytes
        );

        let third = state
            .history_checkpoint(
                &opened.token,
                CheckpointInput {
                    message: "Deshacer".into(),
                    markdown: "# Original\n".into(),
                    doc_json: r#"{"version":3,"title":"Original","blocks":[]}"#.into(),
                    title: "Original".into(),
                    assets: vec![CheckpointAssetInput {
                        name: "01-foto.png".into(),
                        staged_name: Some(archive_staged.clone()),
                    }],
                    ..Default::default()
                },
            )
            .unwrap()
            .commits[0]
            .id
            .clone();
        let jumped_third = state.history_jump(&opened.token, &third).unwrap();
        let third_asset = jumped_third
            .assets
            .iter()
            .find(|asset| asset.name == "01-foto.png")
            .unwrap();
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &third_asset.staged_name)
                .unwrap(),
            archive_bytes
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn open_maps_capy_asset_names_to_safe_staged_names_and_history() {
        use std::io::Write as _;
        let root = temp_root("capy-names");
        let note = root.join("capy.capynote");
        let bytes = {
            let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
            let options = zip::write::SimpleFileOptions::default();
            zip.start_file("meta.json", options).unwrap();
            zip.write_all(br#"{"version":3,"title":"Capy"}"#).unwrap();
            zip.start_file("doc.json", options).unwrap();
            zip.write_all(br#"{"version":3,"title":"Capy","blocks":[]}"#)
                .unwrap();
            zip.start_file("note.md", options).unwrap();
            zip.write_all(b"Capy\n").unwrap();
            zip.start_file("assets/aux.png", options).unwrap();
            zip.write_all(b"aux-bytes").unwrap();
            zip.start_file("assets/a:b.png", options).unwrap();
            zip.write_all(b"colon-bytes").unwrap();
            zip.finish().unwrap().into_inner()
        };
        fs::write(&note, &bytes).unwrap();
        let core_opened = capynote_core::open(&bytes).unwrap();
        let aux_idx = core_opened
            .assets
            .iter()
            .find(|a| a.asset_name == "aux.png")
            .unwrap()
            .entry_index;
        let colon_idx = core_opened
            .assets
            .iter()
            .find(|a| a.asset_name == "a:b.png")
            .unwrap()
            .entry_index;
        let aux_staged = archive_staged_name(aux_idx, "aux.png");
        let colon_staged = archive_staged_name(colon_idx, "a:b.png");
        let state = permissive_state(&root);
        let opened = state.open_document(note.to_str().unwrap()).unwrap();
        assert_eq!(
            state.read_staged_asset(&opened.token, &aux_staged).unwrap(),
            b"aux-bytes"
        );
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &colon_staged)
                .unwrap(),
            b"colon-bytes"
        );
        let status = state
            .history_checkpoint(
                &opened.token,
                CheckpointInput {
                    message: "Capy".into(),
                    markdown: "# Capy\n".into(),
                    doc_json: r#"{"version":3,"title":"Capy","blocks":[]}"#.into(),
                    title: "Capy".into(),
                    assets: vec![
                        CheckpointAssetInput {
                            name: "aux.png".into(),
                            staged_name: Some(aux_staged),
                        },
                        CheckpointAssetInput {
                            name: "a:b.png".into(),
                            staged_name: Some(colon_staged),
                        },
                    ],
                    ..Default::default()
                },
            )
            .unwrap();
        let jumped = state
            .history_jump(&opened.token, &status.commits[0].id)
            .unwrap();
        let aux = jumped.assets.iter().find(|a| a.name == "aux.png").unwrap();
        assert_eq!(
            state
                .read_staged_asset(&opened.token, &aux.staged_name)
                .unwrap(),
            b"aux-bytes"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn draft_assets_survive_session_close_until_the_draft_is_cleared() {
        let root = temp_root("draft-assets");
        let state = permissive_state(&root);
        let first = state.new_document().unwrap();
        state
            .draft_asset_save(&first.token, "staged-1.png", b"pasted")
            .unwrap();
        state
            .draft_save(&first.token, Some("{\"version\":2}"))
            .unwrap();
        state.close_document(&first.token).unwrap();
        let second = state.new_document().unwrap();
        assert_eq!(
            state
                .draft_asset_read(&first.token, "staged-1.png")
                .unwrap(),
            b"pasted"
        );
        assert!(state.draft_read(&first.token).unwrap().is_some());
        state.draft_save(&first.token, None).unwrap();
        assert!(state
            .draft_asset_read(&first.token, "staged-1.png")
            .is_err());
        assert_eq!(state.draft_read(&first.token).unwrap(), None);
        let _ = second;
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn close_guard_requires_explicit_allow() {
        let guard = CloseGuard::new();
        assert!(!guard.is_allowed());
        guard.allow();
        assert!(guard.is_allowed());
    }

    #[test]
    fn preferences_round_trip_and_missing_file() {
        let root = temp_root("preferences-roundtrip");
        let state = permissive_state(&root);
        assert_eq!(state.preferences_read().unwrap(), None);
        state.preferences_write(r#"{"language":"en"}"#).unwrap();
        assert_eq!(
            state.preferences_read().unwrap().as_deref(),
            Some(r#"{"language":"en"}"#)
        );
        assert_eq!(
            fs::read_to_string(root.join("config").join("preferences.json")).unwrap(),
            r#"{"language":"en"}"#
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn preferences_reject_large_and_non_utf8_files() {
        let root = temp_root("preferences-limits");
        let state = permissive_state(&root);
        let huge = "x".repeat(MAX_PREFERENCES_BYTES as usize + 1);
        assert!(state.preferences_write(&huge).is_err());
        assert_eq!(state.preferences_read().unwrap(), None);

        let dir = root.join("config");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("preferences.json");
        fs::write(&file, huge.as_bytes()).unwrap();
        assert!(state.preferences_read().is_err());
        fs::write(&file, [0xff, 0xfe]).unwrap();
        assert!(state.preferences_read().is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn preferences_folder_and_file_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_root("preferences-private");
        let state = permissive_state(&root);
        state.preferences_write(r#"{"language":"es"}"#).unwrap();
        let dir = root.join("config");
        let file = dir.join("preferences.json");
        assert_eq!(
            fs::metadata(&dir).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let _ = fs::remove_dir_all(&root);
    }
}
