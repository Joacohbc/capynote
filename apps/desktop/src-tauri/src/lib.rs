//! carpinote desktop host: Tauri v2 backend for Linux, macOS and Windows.
//!
//! The webview runs the editor and the `.carpi` format through WASM; this crate only moves
//! bytes, checks versions and resources, manages staging/drafts and hosts native history.

mod app_icon;
mod atomic;
mod codecs;
mod commands;
mod export;
mod fonts;
mod locale;
mod resources;
mod state;
mod update;
#[cfg(target_os = "linux")]
pub mod webkit;

pub use resources::adopt_previous_data;

use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

use commands::{
    app_icon_set, app_info, clipboard_read_image, clipboard_read_text, clipboard_write_image,
    codec_table, discard_staged, document_bytes, document_close, document_new, document_open,
    document_prepare_save, document_save_bytes, draft_asset_read, draft_asset_save, draft_read,
    draft_save, exports_clear, file_pick_media, file_pick_open, file_pick_save, history_checkpoint,
    history_export, history_jump, history_read_doc, history_stage_assets, history_status,
    note_copy_export, note_print, note_save_export, open_url, preferences_read, preferences_write,
    read_picked_file, read_staged_asset, set_locale, stage_asset, system_fonts, take_pending_open,
    trash_file, window_close, window_drag, window_minimize, window_state, window_toggle_maximize,
};
use state::AppState;
use update::{app_restart, update_check, update_install};

#[derive(Clone, Debug, Default, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub struct MenuAccelerators {
    pub new: Option<String>,
    pub open: Option<String>,
    pub save: Option<String>,
    pub save_as: Option<String>,
}

#[cfg(target_os = "macos")]
fn menu_accelerator(
    accelerators: Option<&MenuAccelerators>,
    key: &str,
    fallback: &str,
) -> Option<String> {
    match accelerators {
        Some(values) => match key {
            "new" => values.new.clone(),
            "open" => values.open.clone(),
            "save" => values.save.clone(),
            "save-as" => values.save_as.clone(),
            _ => None,
        },
        None => Some(fallback.to_string()),
    }
}

#[cfg(target_os = "macos")]
fn build_macos_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    locale: locale::Locale,
    accelerators: Option<&MenuAccelerators>,
) -> tauri::Result<()> {
    use tauri::menu::{AboutMetadata, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let labels = locale.menu();
    let mut new_note_builder = MenuItemBuilder::with_id("new", labels.new_note);
    if let Some(accelerator) = menu_accelerator(accelerators, "new", "CmdOrCtrl+N") {
        new_note_builder = new_note_builder.accelerator(accelerator);
    }
    let new_note = new_note_builder.build(app)?;
    let mut open_builder = MenuItemBuilder::with_id("open", labels.open);
    if let Some(accelerator) = menu_accelerator(accelerators, "open", "CmdOrCtrl+O") {
        open_builder = open_builder.accelerator(accelerator);
    }
    let open = open_builder.build(app)?;
    let mut save_builder = MenuItemBuilder::with_id("save", labels.save);
    if let Some(accelerator) = menu_accelerator(accelerators, "save", "CmdOrCtrl+S") {
        save_builder = save_builder.accelerator(accelerator);
    }
    let save = save_builder.build(app)?;
    let mut save_as_builder = MenuItemBuilder::with_id("save-as", labels.save_as);
    if let Some(accelerator) = menu_accelerator(accelerators, "save-as", "CmdOrCtrl+Shift+S") {
        save_as_builder = save_as_builder.accelerator(accelerator);
    }
    let save_as = save_as_builder.build(app)?;

    let app_menu = SubmenuBuilder::new(app, "carpinote")
        .about(Some(AboutMetadata {
            name: Some("carpinote".into()),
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
    let file_menu = SubmenuBuilder::new(app, labels.file)
        .item(&new_note)
        .item(&open)
        .separator()
        .item(&save)
        .item(&save_as)
        .separator()
        .close_window()
        .build()?;
    let edit_menu = SubmenuBuilder::new(app, labels.edit)
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window_menu = SubmenuBuilder::new(app, labels.window)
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

fn is_allowed_navigation_url(url: &tauri::Url) -> bool {
    #[cfg(debug_assertions)]
    if url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(1420) {
        return true;
    }
    if url.port().is_some() {
        return false;
    }
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
}

pub fn run() {
    update::remember_exe();
    let state = match AppState::system() {
        Ok(state) => Arc::new(state),
        Err(error) => {
            eprintln!("carpinote: {error}");
            std::process::exit(1);
        }
    };

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation-guard")
                .on_navigation(|_webview, url| is_allowed_navigation_url(url))
                .build(),
        )
        .manage(state)
        .manage(state::CloseGuard::new())
        .manage(Mutex::new(None::<commands::WindowState>))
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
            draft_asset_save,
            draft_asset_read,
            history_status,
            history_checkpoint,
            history_jump,
            history_read_doc,
            history_stage_assets,
            history_export,
            exports_clear,
            app_icon_set,
            note_copy_export,
            note_print,
            note_save_export,
            clipboard_write_image,
            clipboard_read_image,
            clipboard_read_text,
            open_url,
            system_fonts,
            take_pending_open,
            preferences_read,
            preferences_write,
            set_locale,
            window_close,
            window_drag,
            window_minimize,
            window_toggle_maximize,
            window_state,
            update_check,
            update_install,
            app_restart,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if !window
                    .app_handle()
                    .state::<crate::state::CloseGuard>()
                    .is_allowed()
                {
                    api.prevent_close();
                    let _ = window.emit("close-requested", ());
                }
            }
            if let tauri::WindowEvent::Resized(_) = event {
                if let (Ok(maximized), Ok(fullscreen)) =
                    (window.is_maximized(), window.is_fullscreen())
                {
                    let next = commands::WindowState {
                        maximized,
                        fullscreen,
                    };
                    let changed = match window
                        .state::<Mutex<Option<commands::WindowState>>>()
                        .lock()
                    {
                        Ok(mut last) => {
                            if *last == Some(next) {
                                false
                            } else {
                                *last = Some(next);
                                true
                            }
                        }
                        Err(_) => false,
                    };
                    if changed {
                        let _ = window.emit("window-state", next);
                    }
                }
            }
        })
        .setup(|app| {
            let state = app.state::<Arc<AppState>>();
            let exports = Arc::clone(&state);
            tauri::async_runtime::spawn_blocking(move || exports.prune_exports());
            for path in commands::initial_open_paths(std::env::args().skip(1)) {
                state.push_pending_open(path);
            }
            #[cfg(target_os = "macos")]
            build_macos_menu(app.handle(), locale::Locale::system(), None)?;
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
            eprintln!("carpinote: {error}");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_guard_allows_only_the_app_origin() {
        for allowed in [
            "tauri://localhost/",
            "http://tauri.localhost/index.html",
            "https://tauri.localhost/index.html",
        ] {
            let url: tauri::Url = allowed.parse().unwrap();
            assert!(is_allowed_navigation_url(&url), "{allowed}");
        }
        for blocked in [
            "https://example.com/",
            "file:///etc/passwd",
            "file://tauri.localhost/etc/passwd",
            "http://tauri.localhost:8080/",
            "tauri://other/",
            "javascript:alert(1)",
        ] {
            let url: tauri::Url = blocked.parse().unwrap();
            assert!(!is_allowed_navigation_url(&url), "{blocked}");
        }
        let dev_url: tauri::Url = "http://127.0.0.1:1420/".parse().unwrap();
        #[cfg(debug_assertions)]
        assert!(is_allowed_navigation_url(&dev_url));
        #[cfg(not(debug_assertions))]
        assert!(!is_allowed_navigation_url(&dev_url));
    }
}
