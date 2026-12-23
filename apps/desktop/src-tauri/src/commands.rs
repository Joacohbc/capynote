//! Tauri command boundary: thin wrappers over `AppState`, native dialogs, clipboard image and
//! raw binary IPC (requests carry bytes in the body and owners in ASCII headers; responses are
//! `tauri::ipc::Response` so binaries never cross as JSON or base64).

use crate::atomic::FileVersion;
use crate::codecs::{self, CodecTable};
use crate::export::{ExportRequest, ExportedNote};
use crate::locale::{self, Locale};
use crate::state::{
    AppState, CheckpointAssetInput, CheckpointInput, CloseGuard, JumpedDocument, NewDocument,
    OpenedDocument, PreparedSave, SavedDocument, StagedAsset, StagedAssetRef,
};
use capynote_history::{Status, Trailer};
use serde::Serialize;
use std::sync::Arc;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Manager, State};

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

fn command_locale(locale: Option<String>) -> Locale {
    locale::resolve(locale.as_deref())
}

#[tauri::command]
pub async fn file_pick_open(
    app: tauri::AppHandle,
    locale: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let labels = command_locale(locale);
    let (sender, receiver) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter(labels.open_filter(), &["capynote"])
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
    state: SharedState<'_>,
    suggested_name: Option<String>,
    locale: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let labels = command_locale(locale);
    let (sender, receiver) = std::sync::mpsc::channel();
    let mut builder = app
        .dialog()
        .file()
        .add_filter(labels.open_filter(), &["capynote"]);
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
            .map(|path| {
                state.register_save_pick(path.clone());
                Some(path.to_string_lossy().into_owned())
            })
            .map_err(|error| error.to_string()),
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn file_pick_media(
    app: tauri::AppHandle,
    state: SharedState<'_>,
    multiple: Option<bool>,
    locale: Option<String>,
) -> Result<Vec<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let state = state.inner().clone();
    let labels = command_locale(locale);
    let mut media = Vec::new();
    media.extend(capynote_core::IMAGE_EXTS);
    media.extend(capynote_core::VIDEO_EXTS);
    media.extend(capynote_core::AUDIO_EXTS);
    media.push("excalidraw");
    let (sender, receiver) = std::sync::mpsc::channel();
    if multiple.unwrap_or(true) {
        app.dialog()
            .file()
            .add_filter(labels.media_filter(), &media)
            .pick_files(move |files| {
                let _ = sender.send(files.unwrap_or_default());
            });
    } else {
        app.dialog()
            .file()
            .add_filter(labels.media_filter(), &media)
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
        let text = path.to_string_lossy().into_owned();
        state.register_picked_path(std::path::PathBuf::from(&text));
        paths.push(text);
    }
    Ok(paths)
}

#[tauri::command]
pub async fn read_picked_file(state: SharedState<'_>, path: String) -> Result<Response, String> {
    let state = state.inner().clone();
    blocking(move || state.read_picked_file(&path).map(Response::new)).await
}

#[tauri::command]
pub async fn trash_file(state: SharedState<'_>, path: String) -> Result<(), String> {
    let state = state.inner().clone();
    blocking(move || state.trash_data_file(&path)).await
}

/// Allows only already-normalized `http:`, `https:` and `mailto:` links without control characters.
fn validate_open_url(url: &str) -> Result<(), String> {
    if url.is_empty() || url.chars().any(char::is_control) {
        return Err("URL inválida".into());
    }
    let lower = url.to_ascii_lowercase();
    let allowed = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    if !allowed {
        return Err("solo se pueden abrir enlaces http, https o mailto".into());
    }
    Ok(())
}

/// Opens an already-normalized `http:`, `https:` or `mailto:` link in the system browser/mail
/// client without going through a shell or adding a plugin.
#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    validate_open_url(&url)?;
    blocking(move || {
        let mut command = if cfg!(target_os = "macos") {
            let mut command = std::process::Command::new("open");
            command.arg(&url);
            command
        } else if cfg!(target_os = "windows") {
            let mut command = std::process::Command::new("rundll32");
            command.args(["url.dll,FileProtocolHandler", &url]);
            command
        } else {
            let mut command = std::process::Command::new("xdg-open");
            command.arg(&url);
            command
        };
        let mut child = command
            .spawn()
            .map_err(|error| format!("no se pudo abrir el enlace: {error}"))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    })
    .await
}

/// Lets the UI pass its current locale for native chrome (the macOS menu). Dialog filters accept a
/// `locale` argument directly on each pick command. The macOS menu also takes the current
/// accelerators; absent means the menu keeps its defaults.
#[tauri::command]
pub fn set_locale(
    app: tauri::AppHandle,
    locale: String,
    accelerators: Option<crate::MenuAccelerators>,
) -> Result<(), String> {
    let selected = Locale::from_tag(&locale);
    #[cfg(target_os = "macos")]
    {
        crate::build_macos_menu(&app, selected, accelerators.as_ref())
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, selected, accelerators);
    Ok(())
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
pub async fn draft_asset_save(request: Request<'_>, state: SharedState<'_>) -> Result<(), String> {
    let token = header(&request, "token")?;
    let name = percent_decode(&header(&request, "name")?)?;
    let bytes = raw_body(&request)?;
    let state = state.inner().clone();
    blocking(move || state.draft_asset_save(&token, &name, &bytes)).await
}

#[tauri::command]
pub async fn draft_asset_read(
    state: SharedState<'_>,
    token: String,
    name: String,
) -> Result<Response, String> {
    let state = state.inner().clone();
    blocking(move || state.draft_asset_read(&token, &name).map(Response::new)).await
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
    trailers: Option<Vec<Trailer>>,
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
                trailers: trailers.unwrap_or_default(),
            },
        )
    })
    .await
}

#[tauri::command]
pub async fn history_read_doc(
    state: SharedState<'_>,
    token: String,
    id: String,
) -> Result<Option<String>, String> {
    let state = state.inner().clone();
    blocking(move || state.history_read_doc(&token, &id)).await
}

#[tauri::command]
pub async fn history_stage_assets(
    state: SharedState<'_>,
    token: String,
    id: String,
    names: Vec<String>,
) -> Result<Vec<StagedAssetRef>, String> {
    let state = state.inner().clone();
    blocking(move || state.history_stage_assets(&token, &id, &names)).await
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

/// Asks where to save an exported zip and writes it. The path never comes from the webview.
#[tauri::command]
pub async fn note_save_export(
    app: tauri::AppHandle,
    state: SharedState<'_>,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let bytes = raw_body(&request)?;
    let name = percent_decode(&header(&request, "name")?)?;
    let labels = command_locale(header(&request, "locale").ok());
    let state = state.inner().clone();
    blocking(move || {
        let picked = app
            .dialog()
            .file()
            .add_filter(labels.zip_filter(), &["zip"])
            .set_file_name(name)
            .blocking_save_file();
        let Some(file) = picked else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|error| error.to_string())?;
        state.save_export(path, &bytes).map(Some)
    })
    .await
}

#[tauri::command]
pub fn note_print(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .print()
        .map_err(|error| format!("no se pudo abrir la impresión: {error}"))
}

#[tauri::command]
pub async fn exports_clear(state: SharedState<'_>) -> Result<usize, String> {
    let state = state.inner().clone();
    blocking(move || state.clear_exports()).await
}

#[tauri::command]
pub async fn app_icon_set(window: tauri::WebviewWindow, icon: String) -> Result<(), String> {
    let png = crate::app_icon::png(&icon)?;
    let image = tauri::image::Image::from_bytes(png).map_err(|error| error.to_string())?;
    window.set_icon(image).map_err(|error| error.to_string())?;
    #[cfg(target_os = "linux")]
    if let Some(data_dir) = dirs::data_dir() {
        blocking(move || crate::app_icon::replace_launcher_icon(&data_dir, png)).await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn note_copy_export(
    app: tauri::AppHandle,
    state: SharedState<'_>,
    token: String,
    request: ExportRequest,
) -> Result<ExportedNote, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = state.inner().clone();
    blocking(move || {
        let exported = state.export_note(&token, &request)?;
        app.clipboard()
            .write_text(exported.markdown.as_str())
            .map_err(|error| {
                let _ = std::fs::remove_dir_all(&exported.folder);
                format!("no se pudo copiar el texto al portapapeles: {error}")
            })?;
        Ok(exported)
    })
    .await
}

#[tauri::command]
pub async fn clipboard_read_text(
    app: tauri::AppHandle,
    state: SharedState<'_>,
) -> Result<String, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let text = clipboard_text(
            app.clipboard()
                .read_text()
                .map_err(|error| error.to_string()),
        )?;
        state.ensure_clipboard_memory((text.len() as u64).saturating_mul(CLIPBOARD_TEXT_COPIES))?;
        Ok(text)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Text crosses to the webview as JSON and becomes UTF-16 and DOM nodes.
const CLIPBOARD_TEXT_COPIES: u64 = 8;
/// Pixels are copied into the response body, the webview and a canvas before becoming a PNG.
const CLIPBOARD_IMAGE_COPIES: u64 = 4;

/// Returns width and height (u32 little endian) followed by RGBA pixels, or an empty body when
/// the clipboard has no image.
#[tauri::command]
pub async fn clipboard_read_image(
    app: tauri::AppHandle,
    state: SharedState<'_>,
) -> Result<Response, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let image = match app
            .clipboard()
            .read_image()
            .map_err(|error| error.to_string())
        {
            Ok(image) => image,
            Err(error) if clipboard_lacks_format(&error) => return Ok(Response::new(Vec::new())),
            Err(error) => {
                return Err(format!(
                    "no se pudo leer la imagen del portapapeles: {error}"
                ))
            }
        };
        let size = image.rgba().len() as u64;
        state.ensure_clipboard_memory(size.saturating_mul(CLIPBOARD_IMAGE_COPIES))?;
        rgba_body(image.width(), image.height(), image.rgba()).map(Response::new)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn rgba_body(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    let expected = u64::from(width)
        .checked_mul(u64::from(height))
        .and_then(|pixels| pixels.checked_mul(4));
    if width == 0 || height == 0 || expected != Some(rgba.len() as u64) {
        return Err("la imagen del portapapeles no es válida".into());
    }
    let mut body = Vec::with_capacity(8 + rgba.len());
    body.extend_from_slice(&width.to_le_bytes());
    body.extend_from_slice(&height.to_le_bytes());
    body.extend_from_slice(rgba);
    Ok(body)
}

/// An empty clipboard or one without the requested kind of content is not a failure. The plugin
/// flattens `arboard` errors to strings, so that case can only be told apart by its message.
fn clipboard_lacks_format(error: &str) -> bool {
    error.contains("not available in the requested format")
}

fn clipboard_text(read: Result<String, String>) -> Result<String, String> {
    match read {
        Err(error) if clipboard_lacks_format(&error) => Ok(String::new()),
        Err(error) => Err(format!(
            "no se pudo leer el texto del portapapeles: {error}"
        )),
        Ok(text) => Ok(text),
    }
}

#[tauri::command]
pub fn take_pending_open(state: SharedState<'_>) -> Vec<String> {
    state.take_pending_open()
}

#[tauri::command]
pub async fn system_fonts() -> Result<Vec<String>, String> {
    blocking(|| Ok(crate::fonts::installed_families())).await
}

#[tauri::command]
pub fn preferences_read(state: SharedState<'_>) -> Result<Option<String>, String> {
    state.preferences_read()
}

#[tauri::command]
pub fn preferences_write(state: SharedState<'_>, text: String) -> Result<(), String> {
    state.preferences_write(&text)
}

/// Closes the main window after the UI confirmed a clean note or the discard confirmation.
#[tauri::command]
pub fn window_close(app: tauri::AppHandle, guard: State<'_, CloseGuard>) -> Result<(), String> {
    guard.allow();
    if let Some(window) = app.get_webview_window("main") {
        window.close().map_err(|error| error.to_string())
    } else {
        app.exit(0);
        Ok(())
    }
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub maximized: bool,
    pub fullscreen: bool,
}

#[tauri::command]
pub fn window_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_minimize(window: tauri::WebviewWindow) -> Result<(), String> {
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn window_toggle_maximize(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.is_maximized().map_err(|error| error.to_string())? {
        window.unmaximize().map_err(|error| error.to_string())
    } else {
        window.maximize().map_err(|error| error.to_string())
    }
}

#[tauri::command]
pub fn window_state(window: tauri::WebviewWindow) -> Result<WindowState, String> {
    Ok(WindowState {
        maximized: window.is_maximized().map_err(|error| error.to_string())?,
        fullscreen: window.is_fullscreen().map_err(|error| error.to_string())?,
    })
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
    fn clipboard_image_body_has_a_header_and_rejects_mismatched_sizes() {
        let body = rgba_body(2, 1, &[1, 2, 3, 4, 5, 6, 7, 8]).unwrap();
        assert_eq!(body[..8], [2, 0, 0, 0, 1, 0, 0, 0]);
        assert_eq!(body[8..], [1, 2, 3, 4, 5, 6, 7, 8]);
        assert!(rgba_body(2, 2, &[0; 8]).is_err());
        assert!(rgba_body(0, 0, &[]).is_err());
        assert!(rgba_body(u32::MAX, u32::MAX, &[0; 8]).is_err());
    }

    #[test]
    fn clipboard_without_text_is_empty_and_other_failures_are_errors() {
        let missing = "The clipboard contents were not available in the requested format or the clipboard is empty.";
        assert_eq!(clipboard_text(Err(missing.into())), Ok(String::new()));
        assert_eq!(clipboard_text(Ok("hola".into())), Ok("hola".into()));
        assert_eq!(
            clipboard_text(Err("occupied".into())),
            Err("no se pudo leer el texto del portapapeles: occupied".into())
        );
    }

    #[test]
    fn open_url_only_allows_web_and_mail_schemes() {
        for good in [
            "http://example.com",
            "https://example.com/a?b=1",
            "mailto:alice@example.com",
        ] {
            assert!(validate_open_url(good).is_ok(), "{good}");
        }
        for bad in [
            "",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,x",
            "cmd:/c calc",
            "https://example.com\nrm -rf /",
            "https://example.com\0",
        ] {
            assert!(validate_open_url(bad).is_err(), "{bad:?}");
        }
    }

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
