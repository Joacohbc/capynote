//! Tauri command boundary: thin wrappers over `AppState`, native dialogs, clipboard image and
//! raw binary IPC (requests carry bytes in the body and owners in ASCII headers; responses are
//! `tauri::ipc::Response` so binaries never cross as JSON or base64).

use crate::atomic::FileVersion;
use crate::codecs::{self, CodecTable};
use crate::resources::validate_absolute_path;
use crate::state::{
    AppState, CheckpointAssetInput, CheckpointInput, JumpedDocument, NewDocument, OpenedDocument,
    PreparedSave, SavedDocument, StagedAsset,
};
use capynote_history::Status;
use serde::Serialize;
use std::fs;
use std::sync::Arc;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;

type SharedState<'a> = State<'a, Arc<AppState>>;

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: &'static str,
    pub platform: &'static str,
    pub mod_key: &'static str,
    pub data_dir: String,
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err("se esperaban bytes".into()),
    }
}

fn header(request: &Request<'_>, key: &str) -> Result<String, String> {
    request
        .headers()
        .get(key)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| format!("falta el encabezado {key}"))
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let Some(high) = bytes.get(index + 1).and_then(|byte| hex_value(*byte)) else {
                return Err("nombre de adjunto inválido".into());
            };
            let Some(low) = bytes.get(index + 2).and_then(|byte| hex_value(*byte)) else {
                return Err("nombre de adjunto inválido".into());
            };
            out.push((high << 4) | low);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "nombre de adjunto inválido".into())
}

#[tauri::command]
pub fn app_info(state: SharedState<'_>) -> AppInfo {
    let table = codecs::table_for_platform();
    AppInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: table.platform,
        mod_key: table.mod_key,
        data_dir: state.data_root().to_string_lossy().into_owned(),
    }
}

#[tauri::command]
pub fn codec_table() -> CodecTable {
    codecs::table_for_platform()
}

#[tauri::command]
pub async fn file_pick_open(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (sender, receiver) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("Notas de capynote", &["capynote"])
        .pick_file(move |file| {
            let _ = sender.send(file);
        });
    let picked = tauri::async_runtime::spawn_blocking(move || receiver.recv().ok().flatten())
        .await
        .map_err(|error| error.to_string())?;
    match picked {
        Some(file) => file
            .into_path()
            .map(|path| Some(path.to_string_lossy().into_owned()))
            .map_err(|error| error.to_string()),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn file_pick_save(
    app: tauri::AppHandle,
    suggested_name: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut builder = app
        .dialog()
        .file()
        .add_filter("Notas de capynote", &["capynote"]);
    if let Some(name) = suggested_name.filter(|name| !name.trim().is_empty()) {
        builder = builder.set_file_name(name);
    }
    builder.save_file(move |file| {
        let _ = sender.send(file);
    });
    let picked = tauri::async_runtime::spawn_blocking(move || receiver.recv().ok().flatten())
        .await
        .map_err(|error| error.to_string())?;
    match picked {
        Some(file) => file
            .into_path()
            .map(|path| Some(path.to_string_lossy().into_owned()))
            .map_err(|error| error.to_string()),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn file_pick_media(
    app: tauri::AppHandle,
    multiple: Option<bool>,
) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut media = Vec::new();
    media.extend(capynote_core::IMAGE_EXTS);
    media.extend(capynote_core::VIDEO_EXTS);
    media.extend(capynote_core::AUDIO_EXTS);
    let (sender, receiver) = std::sync::mpsc::channel();
    if multiple.unwrap_or(true) {
        app.dialog()
            .file()
            .add_filter("Imágenes, video y audio", &media)
            .pick_files(move |files| {
                let _ = sender.send(files.unwrap_or_default());
            });
    } else {
        app.dialog()
            .file()
            .add_filter("Imágenes, video y audio", &media)
            .pick_file(move |file| {
                let _ = sender.send(file.into_iter().collect());
            });
    }
    let picked = tauri::async_runtime::spawn_blocking(move || receiver.recv().unwrap_or_default())
        .await
        .map_err(|error| error.to_string())?;
    let mut paths = Vec::with_capacity(picked.len());
    for file in picked {
        let path = file.into_path().map_err(|error| error.to_string())?;
        paths.push(path.to_string_lossy().into_owned());
    }
    Ok(paths)
}

#[tauri::command]
pub async fn read_picked_file(path: String) -> Result<Response, String> {
    blocking(move || {
        let target = validate_absolute_path(&path)?;
        let metadata = fs::symlink_metadata(&target)
            .map_err(|error| format!("no se puede leer {}: {error}", target.display()))?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(format!("no es un archivo válido: {}", target.display()));
        }
        fs::read(&target)
            .map(Response::new)
            .map_err(|error| format!("no se puede leer {}: {error}", target.display()))
    })
    .await
}

#[tauri::command]
pub async fn trash_file(path: String) -> Result<(), String> {
    blocking(move || {
        let target = validate_absolute_path(&path)?;
        if target.parent().is_none() {
            return Err("ruta inválida".into());
        }
        trash::delete(&target).map_err(|error| format!("no se pudo mover a la papelera: {error}"))
    })
    .await
}

#[tauri::command]
pub async fn document_new(state: SharedState<'_>) -> Result<NewDocument, String> {
    let state = state.inner().clone();
    blocking(move || state.new_document()).await
}

#[tauri::command]
pub async fn document_open(state: SharedState<'_>, path: String) -> Result<OpenedDocument, String> {
    let state = state.inner().clone();
    blocking(move || state.open_document(&path)).await
}

#[tauri::command]
pub async fn document_bytes(state: SharedState<'_>, token: String) -> Result<Response, String> {
    let state = state.inner().clone();
    blocking(move || state.document_bytes(&token).map(Response::new)).await
}

#[tauri::command]
pub async fn document_prepare_save(
    state: SharedState<'_>,
    token: String,
    path: Option<String>,
    expected_version: Option<FileVersion>,
) -> Result<PreparedSave, String> {
    let state = state.inner().clone();
    blocking(move || state.prepare_save(&token, path.as_deref(), expected_version)).await
}

#[tauri::command]
pub async fn document_save_bytes(
    request: Request<'_>,
    state: SharedState<'_>,
) -> Result<SavedDocument, String> {
    let token = header(&request, "token")?;
    let bytes = raw_body(&request)?;
    let state = state.inner().clone();
    blocking(move || state.save_bytes(&token, &bytes)).await
}

#[tauri::command]
pub async fn document_close(state: SharedState<'_>, token: String) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || state.close_document(&token)).await
}

#[tauri::command]
pub async fn stage_asset(
    request: Request<'_>,
    state: SharedState<'_>,
) -> Result<StagedAsset, String> {
    let token = header(&request, "token")?;
    let name = percent_decode(&header(&request, "name")?)?;
    let bytes = raw_body(&request)?;
    let state = state.inner().clone();
    blocking(move || state.stage_asset(&token, &name, &bytes)).await
}

#[tauri::command]
pub async fn read_staged_asset(
    state: SharedState<'_>,
    token: String,
    name: String,
) -> Result<Response, String> {
    let state = state.inner().clone();
    blocking(move || state.read_staged_asset(&token, &name).map(Response::new)).await
}

#[tauri::command]
pub async fn discard_staged(
    state: SharedState<'_>,
    token: String,
    names: Vec<String>,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || state.discard_staged(&token, &names)).await
}

#[tauri::command]
pub async fn draft_save(
    state: SharedState<'_>,
    token: String,
    draft: Option<String>,
) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || state.draft_save(&token, draft.as_deref())).await
}

#[tauri::command]
pub async fn draft_read(state: SharedState<'_>, token: String) -> Result<Option<String>, String> {
    let state = state.inner().clone();
    blocking(move || state.draft_read(&token)).await
}

#[tauri::command]
pub async fn history_status(state: SharedState<'_>, token: String) -> Result<Status, String> {
    let state = state.inner().clone();
    blocking(move || state.history_status(&token)).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn history_checkpoint(
    state: SharedState<'_>,
    token: String,
    message: String,
    clock_ms: Option<u64>,
    markdown: String,
    doc_json: String,
    title: String,
    assets: Vec<CheckpointAssetInput>,
) -> Result<Status, String> {
    let state = state.inner().clone();
    blocking(move || {
        state.history_checkpoint(
            &token,
            CheckpointInput {
                message,
                clock_ms,
                markdown,
                doc_json,
                title,
                assets,
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn history_jump(
    state: SharedState<'_>,
    token: String,
    id: String,
) -> Result<JumpedDocument, String> {
    let state = state.inner().clone();
    blocking(move || state.history_jump(&token, &id)).await
}

#[tauri::command]
pub async fn history_export(state: SharedState<'_>, token: String) -> Result<Response, String> {
    let state = state.inner().clone();
    blocking(move || state.history_export(&token).map(Response::new)).await
}

#[tauri::command]
pub async fn clipboard_write_image(
    request: Request<'_>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let bytes = raw_body(&request)?;
    tauri::async_runtime::spawn_blocking(move || {
        let image = tauri::image::Image::from_bytes(&bytes)
            .map_err(|error| format!("imagen del portapapeles inválida: {error}"))?;
        app.clipboard()
            .write_image(&image)
            .map_err(|error| format!("no se pudo copiar la imagen al portapapeles: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn take_pending_open(state: SharedState<'_>) -> Vec<String> {
    state.take_pending_open()
}

/// Resolves the path of a `.capynote` file passed on the command line (file association).
pub fn initial_open_paths(args: impl Iterator<Item = String>) -> Vec<String> {
    let mut paths = Vec::new();
    for arg in args {
        if arg.starts_with('-') {
            continue;
        }
        let path = std::path::Path::new(&arg);
        let is_note = path
            .extension()
            .map(|extension| extension.to_string_lossy().eq_ignore_ascii_case("capynote"))
            .unwrap_or(false);
        if !is_note {
            continue;
        }
        let absolute = if path.is_absolute() {
            path.to_path_buf()
        } else {
            match std::env::current_dir() {
                Ok(dir) => dir.join(path),
                Err(_) => continue,
            }
        };
        paths.push(absolute.to_string_lossy().into_owned());
    }
    paths
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_decode_accepts_utf8_escaped_names_and_rejects_malformed_ones() {
        assert_eq!(percent_decode("01-foto.png").unwrap(), "01-foto.png");
        assert_eq!(
            percent_decode("mi%20foto%20%C3%B1.png").unwrap(),
            "mi foto ñ.png"
        );
        assert!(percent_decode("bad%2").is_err());
        assert!(percent_decode("bad%zz").is_err());
        assert!(percent_decode("bad%FF").is_err());
    }

    #[test]
    fn argv_picks_only_capynote_note_paths() {
        let args = vec![
            "--flag".to_string(),
            "nota.capynote".to_string(),
            "imagen.png".to_string(),
            "OTRA.CAPYNOTE".to_string(),
            "--otra".to_string(),
        ];
        let paths = initial_open_paths(args.into_iter());
        assert_eq!(paths.len(), 2);
        assert!(paths[0].ends_with("nota.capynote"));
        assert!(std::path::Path::new(&paths[0]).is_absolute());
        assert!(paths[1].ends_with("OTRA.CAPYNOTE"));
    }
}
