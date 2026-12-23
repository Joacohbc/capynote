//! The icon that the user chose for the app, on its window and, on Linux, in the installed launcher.

const NOTEPAD_DARK: &[u8] = include_bytes!("../icons/choices/notepadDark.png");
const NOTEPAD_LIGHT: &[u8] = include_bytes!("../icons/choices/notepadLight.png");
const NOTEPAD_ORANGE: &[u8] = include_bytes!("../icons/choices/notepadOrange.png");
const SHEET_DARK: &[u8] = include_bytes!("../icons/choices/sheetDark.png");
const SHEET_LIGHT: &[u8] = include_bytes!("../icons/choices/sheetLight.png");
const SHEET_BLUE: &[u8] = include_bytes!("../icons/choices/sheetBlue.png");

/// The names are those of `APP_ICONS` in the editor.
pub fn png(name: &str) -> Result<&'static [u8], String> {
    match name {
        "notepadDark" => Ok(NOTEPAD_DARK),
        "notepadLight" => Ok(NOTEPAD_LIGHT),
        "notepadOrange" => Ok(NOTEPAD_ORANGE),
        "sheetDark" => Ok(SHEET_DARK),
        "sheetLight" => Ok(SHEET_LIGHT),
        "sheetBlue" => Ok(SHEET_BLUE),
        _ => Err("icono desconocido".into()),
    }
}

/// Replaces the PNG that `install.sh` left for the launcher: desktops show that one in the panel,
/// not the one of the window. Without an installed launcher there is nothing to do.
#[cfg(target_os = "linux")]
pub fn replace_launcher_icon(data_dir: &std::path::Path, png: &[u8]) -> Result<(), String> {
    // An app that updated itself from capynote still has the launcher of that name.
    for name in ["carpinote.png", "capynote.png"] {
        let target = data_dir.join("icons/hicolor/256x256/apps").join(name);
        if std::fs::read(&target).is_ok_and(|current| current != png) {
            crate::atomic::atomic_write_replacing(&target, png)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_icon_is_a_valid_png() {
        for name in [
            "notepadDark",
            "notepadLight",
            "notepadOrange",
            "sheetDark",
            "sheetLight",
            "sheetBlue",
        ] {
            let image = tauri::image::Image::from_bytes(png(name).unwrap()).unwrap();
            assert_eq!((image.width(), image.height()), (256, 256), "{name}");
        }
        assert!(png("../notepadDark").is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn replaces_only_an_installed_launcher_icon() {
        let root = std::env::temp_dir().join(format!("carpinote-app-icon-{}", std::process::id()));
        let folder = root.join("icons/hicolor/256x256/apps");
        replace_launcher_icon(&root, SHEET_LIGHT).unwrap();
        assert!(!root.exists());
        std::fs::create_dir_all(&folder).unwrap();
        for name in ["carpinote.png", "capynote.png"] {
            let icon = folder.join(name);
            std::fs::write(&icon, NOTEPAD_DARK).unwrap();
            replace_launcher_icon(&root, SHEET_LIGHT).unwrap();
            assert_eq!(std::fs::read(&icon).unwrap(), SHEET_LIGHT);
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
