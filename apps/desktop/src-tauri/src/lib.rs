//! capynote desktop host: Tauri v2 backend for Linux, macOS and Windows.
//!
//! The webview runs the editor and the `.capynote` format through WASM; this crate only moves
//! bytes, checks versions and resources, manages staging/drafts and hosts native history.

mod atomic;
mod codecs;
mod commands;
mod resources;
mod state;

use std::sync::Arc;
use tauri::{Emitter, Manager};

use commands::{
    app_info, clipboard_write_image, codec_table, discard_staged, document_bytes, document_close,
    document_new, document_open, document_prepare_save, document_save_bytes, draft_read,
    draft_save, file_pick_media, file_pick_open, file_pick_save, history_checkpoint,
    history_export, history_jump, history_status, read_picked_file, read_staged_asset, stage_asset,
    take_pending_open, trash_file,
};
use state::AppState;

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let new_note = MenuItemBuilder::with_id("new", "Nueva nota")
        .accelerator("CmdOrCtrl+N")
        .build(app)?;
    let open = MenuItemBuilder::with_id("open", "Abrir…")
        .accelerator("CmdOrCtrl+O")
        .build(app)?;
    let save = MenuItemBuilder::with_id("save", "Guardar")
        .accelerator("CmdOrCtrl+S")
        .build(app)?;
    let save_as = MenuItemBuilder::with_id("save-as", "Guardar como…")
        .accelerator("CmdOrCtrl+Shift+S")
        .build(app)?;

    let app_menu = SubmenuBuilder::new(app, "capynote")
        .about(Some(AboutMetadata {
            name: Some("capynote".into()),
            version: Some(env!("CARGO_PKG_VERSION").into()),
            ..Default::default()
        }))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file_menu = SubmenuBuilder::new(app, "Archivo")
        .item(&new_note)
        .item(&open)
        .separator()
        .item(&save)
        .item(&save_as)
        .separator()
        .close_window()
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, "Editar")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window_menu = SubmenuBuilder::new(app, "Ventana")
        .minimize()
        .maximize()
        .separator()
        .bring_all_to_front()
        .build()?;
    let menu = MenuBuilder::new(app)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&window_menu)
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

pub fn run() {
    let state = match AppState::system() {
        Ok(state) => Arc::new(state),
        Err(error) => {
            eprintln!("capynote: {error}");
            std::process::exit(1);
        }
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            app_info,
            codec_table,
            file_pick_open,
            file_pick_save,
            file_pick_media,
            read_picked_file,
            trash_file,
            document_new,
            document_open,
            document_bytes,
            document_prepare_save,
            document_save_bytes,
            document_close,
            stage_asset,
            read_staged_asset,
            discard_staged,
            draft_save,
            draft_read,
            history_status,
            history_checkpoint,
            history_jump,
            history_export,
            clipboard_write_image,
            take_pending_open,
        ])
        .setup(|app| {
            let state = app.state::<Arc<AppState>>();
            for path in commands::initial_open_paths(std::env::args().skip(1)) {
                state.push_pending_open(path);
            }
            #[cfg(target_os = "macos")]
            build_macos_menu(app)?;
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id: &str = event.id().as_ref();
            if matches!(id, "new" | "open" | "save" | "save-as") {
                let _ = app.emit("menu-action", id.to_string());
            }
        });

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(error) => {
            eprintln!("capynote: {error}");
            std::process::exit(1);
        }
    };

    app.run(move |app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    let path = path.to_string_lossy().into_owned();
                    if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                        state.push_pending_open(path.clone());
                    }
                    let _ = app_handle.emit("open-file", path);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}
