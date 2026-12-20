//! Per-document sessions and the desktop host operations. Everything here is free of Tauri
//! types so the open/save/staging/history flows can be unit-tested with injected disk, memory
//! and clock probes.

use crate::atomic::{atomic_write, check_expected_version, version_from_metadata, FileVersion};
use crate::resources::{
    default_data_root, draft_file, ensure_free_memory_with, ensure_free_space_with,
    history_memory_budget_with, normalize_note_save_path, session_assets_dir, session_dir,
    validate_absolute_path, validate_plain_name, validate_token, MemoryFn, SpaceFn,
};
use capynote_history::{self as history, CheckpointAsset, CheckpointFiles, Repository, Status};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

type SpaceProbe = Arc<dyn Fn(&Path) -> Result<(u64, u64), String> + Send + Sync>;
type MemoryProbe = Arc<dyn Fn() -> Result<(u64, u64), String> + Send + Sync>;
type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

static NEXT_STAGED: AtomicU64 = AtomicU64::new(1);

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

struct Session {
    path: Option<PathBuf>,
    version: Option<FileVersion>,
    pending_save: Option<PendingSave>,
    repo: Option<Repository>,
    history_error: Option<String>,
    original_bundle: Option<Vec<u8>>,
}

pub struct AppState {
    root: PathBuf,
    sessions: Mutex<HashMap<String, Session>>,
    pending_open: Mutex<Vec<String>>,
    next_token: AtomicU64,
    space: SpaceProbe,
    memory: MemoryProbe,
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
        Ok(Self::with_probes(
            root,
            crate::resources::filesystem_space,
            crate::resources::system_memory,
            system_clock_ms,
        ))
    }

    pub fn with_probes<S, M, C>(root: PathBuf, space: S, memory: M, clock: C) -> Self
    where
        S: Fn(&Path) -> Result<(u64, u64), String> + Send + Sync + 'static,
        M: Fn() -> Result<(u64, u64), String> + Send + Sync + 'static,
        C: Fn() -> u64 + Send + Sync + 'static,
    {
        Self {
            root,
            sessions: Mutex::new(HashMap::new()),
            pending_open: Mutex::new(Vec::new()),
            next_token: AtomicU64::new(1),
            space: Arc::new(space),
            memory: Arc::new(memory),
            clock: Arc::new(clock),
        }
    }

    pub fn data_root(&self) -> &Path {
        &self.root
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

    fn history_memory_budget(&self, needed: u64) -> Result<u64, String> {
        let probe: MemoryFn<'_> = self.memory.as_ref();
        history_memory_budget_with(needed, probe)
    }

    fn import_history(&self, bundle: &[u8]) -> Result<Repository, String> {
        let needs = history::history_needs(bundle)?;
        let needed = needs.bytes.saturating_add(needs.payload_bytes);
        let budget = self.history_memory_budget(needed)?;
        history::import_bundle(bundle, budget)
    }

    pub fn new_document(&self) -> Result<NewDocument, String> {
        let token = self.next_token();
        let assets = session_assets_dir(&self.root, &token)?;
        fs::create_dir_all(&assets)
            .map_err(|error| format!("no se pudo crear la carpeta de trabajo: {error}"))?;
        let session = Session {
            path: None,
            version: None,
            pending_save: None,
            repo: Some(Repository::new()),
            history_error: None,
            original_bundle: None,
        };
        self.sessions
            .lock()
            .map_err(|_| "estado de la aplicación bloqueado".to_string())?
            .insert(token.clone(), session);
        Ok(NewDocument { token })
    }

    pub fn open_document(&self, path: &str) -> Result<OpenedDocument, String> {
        let requested = validate_absolute_path(path)?;
        let canonical = fs::canonicalize(&requested)
            .map_err(|error| format!("no se puede abrir {}: {error}", requested.display()))?;
        let before = fs::metadata(&canonical)
            .map_err(|error| format!("no se puede abrir {}: {error}", canonical.display()))?;
        if !before.is_file() {
            return Err(format!("no es un archivo: {}", canonical.display()));
        }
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
        self.ensure_memory(needed_memory)?;
        self.ensure_space(&assets_dir, needed_disk)?;

        let result = (|| -> Result<(OpenedDocument, Session), String> {
            fs::create_dir_all(&assets_dir)
                .map_err(|error| format!("no se pudo crear la carpeta de trabajo: {error}"))?;
            let opened = capynote_core::open(&bytes)?;
            for asset in &opened.assets {
                validate_plain_name(&asset.asset_name)?;
                let data = capynote_core::asset_bytes(&bytes, asset.entry_index)?;
                atomic_write(&assets_dir.join(&asset.asset_name), &data)?;
            }
            let mut repo = Some(Repository::new());
            let mut history_error = None;
            let mut original_bundle = None;
            if let Some(bundle_info) = &opened.history_bundle {
                let bundle = capynote_core::bundle_bytes(&bytes, bundle_info.entry_index)?;
                original_bundle = Some(bundle.clone());
                match self.import_history(&bundle) {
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
        let expected = expected_version.or(session_version);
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
        check_expected_version(&pending.target, pending.expected.as_ref())?;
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
        atomic_write(&pending.target, bytes)?;
        let metadata = fs::metadata(&pending.target)
            .map_err(|error| format!("no se puede leer la nota guardada: {error}"))?;
        let version = version_from_metadata(bytes, &metadata)?;
        session.path = Some(pending.target.clone());
        session.version = Some(version.clone());
        session.pending_save = None;
        if let Ok(draft) = draft_file(&self.root, token) {
            let _ = fs::remove_file(draft);
        }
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
        fs::create_dir_all(&assets)
            .map_err(|error| format!("no se pudo crear la carpeta de adjuntos: {error}"))?;
        self.ensure_space(&assets, bytes.len() as u64)?;
        let staged_name = unique_staged_name(&assets, name);
        atomic_write(&assets.join(&staged_name), bytes)?;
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
        let path = session_assets_dir(&self.root, token)?.join(name);
        let metadata =
            fs::symlink_metadata(&path).map_err(|_| format!("no existe el adjunto: {name}"))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {name}"));
        }
        fs::read(&path).map_err(|error| format!("no se puede leer el adjunto {name}: {error}"))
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
            validate_plain_name(name)?;
            let path = assets.join(name);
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
                self.ensure_space(&self.root.join("drafts"), text.len() as u64)?;
                atomic_write(&file, text.as_bytes())
            }
            None => match fs::remove_file(&file) {
                Ok(()) => Ok(()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(error) => Err(format!("no se pudo borrar el borrador: {error}")),
            },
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
        let assets_dir = session_assets_dir(&self.root, token)?;
        let mut assets = Vec::with_capacity(input.assets.len());
        for asset in &input.assets {
            validate_plain_name(&asset.name)?;
            let staged = asset.staged_name.as_deref().unwrap_or(&asset.name);
            validate_plain_name(staged)?;
            let path = assets_dir.join(staged);
            let metadata = fs::symlink_metadata(&path)
                .map_err(|_| format!("no existe el adjunto preparado: {}", asset.name))?;
            if metadata.file_type().is_symlink() || !metadata.is_file() {
                return Err(format!("no es un archivo válido: {}", asset.name));
            }
            let bytes = fs::read(&path)
                .map_err(|error| format!("no se puede leer el adjunto {}: {error}", asset.name))?;
            assets.push(CheckpointAsset {
                name: asset.name.clone(),
                bytes,
            });
        }
        let files = CheckpointFiles {
            markdown: input.markdown,
            doc_json: input.doc_json,
            title: input.title,
            assets,
        };
        let clock = input.clock_ms.unwrap_or_else(|| (self.clock)());
        let repo = session
            .repo
            .as_mut()
            .ok_or_else(|| "el historial no está disponible".to_string())?;
        history::checkpoint(repo, &files, &input.message, clock)?;
        Ok(history::status(repo))
    }

    pub fn history_jump(&self, token: &str, id: &str) -> Result<JumpedDocument, String> {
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
        let files = history::jump(repo, id)?;
        let assets_dir = session_assets_dir(&self.root, token)?;
        let total_assets: u64 = files.assets.iter().fold(0u64, |total, asset| {
            total.saturating_add(asset.bytes.len() as u64)
        });
        self.ensure_space(&assets_dir, total_assets)?;
        if assets_dir.exists() {
            fs::remove_dir_all(&assets_dir)
                .map_err(|error| format!("no se pudo limpiar la carpeta de adjuntos: {error}"))?;
        }
        fs::create_dir_all(&assets_dir)
            .map_err(|error| format!("no se pudo crear la carpeta de adjuntos: {error}"))?;
        let mut assets = Vec::with_capacity(files.assets.len());
        for asset in &files.assets {
            validate_plain_name(&asset.name)?;
            atomic_write(&assets_dir.join(&asset.name), &asset.bytes)?;
            assets.push(StagedAssetRef {
                name: asset.name.clone(),
                staged_name: asset.name.clone(),
                size_bytes: asset.bytes.len() as u64,
            });
        }
        Ok(JumpedDocument {
            markdown: files.markdown,
            doc_json: files.doc_json,
            meta: files.meta,
            title: files.title,
            source_version: files.source_version,
            assets,
        })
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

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
    fn open_extracts_assets_to_staging() {
        let root = temp_root("open-assets");
        let state = permissive_state(&root);
        let opened = state
            .open_document(fixture("v3-images/expected.capynote").to_str().unwrap())
            .unwrap();
        let png = state
            .read_staged_asset(&opened.token, "01-foto.png")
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
                },
            )
            .unwrap();
        assert_eq!(second.total, 2);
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
        let opened = state.open_document(note.to_str().unwrap()).unwrap();
        assert_eq!(
            state
                .read_staged_asset(&opened.token, "01-foto.png")
                .unwrap(),
            fs::read(fixture("v3-images/files/01-foto.png")).unwrap()
        );
        let prepared = state
            .prepare_save(&opened.token, None, Some(opened.version.clone()))
            .unwrap();
        assert_eq!(prepared.path, note.to_str().unwrap());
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
}
