//! Host-side resource checks and per-OS application directories.
//!
//! Core estimates (`carpinote_core::needed_*`) decide how much memory and disk a note needs;
//! this module reads the machine's free space through `fs4` (`statvfs` on Unix,
//! `GetDiskFreeSpaceExW` on Windows) and free memory through `sysinfo`.

use std::fs;
use std::path::{Path, PathBuf};

const MIB: u64 = 1024 * 1024;

pub type SpaceFn<'a> = &'a dyn Fn(&Path) -> Result<(u64, u64), String>;
pub type MemoryFn<'a> = &'a dyn Fn() -> Result<(u64, u64), String>;
pub type InodeFn<'a> = &'a dyn Fn(&Path) -> Result<(u64, u64), String>;

fn megabytes_ceil(bytes: u64) -> u64 {
    bytes.saturating_add(MIB - 1) / MIB
}

fn existing_ancestor(path: &Path) -> &Path {
    let mut current = path;
    while !current.exists() {
        let Some(parent) = current.parent() else {
            return current;
        };
        if parent == current {
            return current;
        }
        current = parent;
    }
    current
}

/// Returns `(total, available)` bytes of the filesystem that will hold `path`.
pub fn filesystem_space(path: &Path) -> Result<(u64, u64), String> {
    let target = existing_ancestor(path);
    let total = fs4::total_space(target)
        .map_err(|error| format!("no se puede consultar el espacio libre: {error}"))?;
    let available = fs4::available_space(target)
        .map_err(|error| format!("no se puede consultar el espacio libre: {error}"))?;
    Ok((total, available))
}

/// Returns `(total, available)` inodes of the filesystem that will hold `path` on Unix; other
/// platforms have no inode exhaustion problem and report the maximum.
#[cfg(unix)]
pub fn filesystem_inodes(path: &Path) -> Result<(u64, u64), String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let target = existing_ancestor(path);
    let raw =
        CString::new(target.as_os_str().as_bytes()).map_err(|_| "ruta inválida".to_string())?;
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    let status = unsafe { libc::statvfs(raw.as_ptr(), &mut stats) };
    if status != 0 {
        return Err(format!(
            "no se puede consultar la disponibilidad de inodos: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok((stats.f_files as u64, stats.f_favail as u64))
}

#[cfg(not(unix))]
pub fn filesystem_inodes(_path: &Path) -> Result<(u64, u64), String> {
    Ok((u64::MAX, u64::MAX))
}

/// Returns `(total, available)` RAM bytes, where available includes reclaimable cache.
pub fn system_memory() -> Result<(u64, u64), String> {
    let mut system = sysinfo::System::new()
        .map_err(|error| format!("no se puede consultar la memoria libre: {error}"))?;
    system.refresh_memory();
    Ok((system.total_memory(), system.available_memory()))
}

pub fn free_space_margin(_total: u64) -> u64 {
    512 * MIB
}

pub fn free_memory_margin(total: u64) -> u64 {
    (total / 10).max(512 * MIB)
}

pub fn free_inode_margin(total: u64) -> u64 {
    (total / 20).max(1024)
}

pub fn check_free_space_against(total: u64, available: u64, needed: u64) -> Result<(), String> {
    let required = needed.saturating_add(free_space_margin(total));
    if available < required {
        return Err(format!(
            "no hay espacio libre suficiente: se necesitan {} MB y hay {} MB",
            megabytes_ceil(required),
            available / MIB
        ));
    }
    Ok(())
}

pub fn check_free_memory_against(total: u64, available: u64, needed: u64) -> Result<(), String> {
    let required = needed.saturating_add(free_memory_margin(total));
    if available < required {
        return Err(format!(
            "la nota necesita unos {} MB de memoria para abrirse y solo hay {} MB libres",
            megabytes_ceil(needed),
            available / MIB
        ));
    }
    Ok(())
}

pub fn ensure_free_space_with(path: &Path, needed: u64, space: SpaceFn<'_>) -> Result<(), String> {
    let (total, available) = space(path)?;
    check_free_space_against(total, available, needed)
}

pub fn ensure_free_memory_with(needed: u64, memory: MemoryFn<'_>) -> Result<(), String> {
    let (total, available) = memory()?;
    check_free_memory_against(total, available, needed)
}

pub fn check_free_inodes_against(total: u64, available: u64, needed: u64) -> Result<(), String> {
    let required = needed.saturating_add(free_inode_margin(total));
    if available < required {
        return Err(format!(
            "no hay inodos libres suficientes: se necesitan {} y hay {}",
            required, available
        ));
    }
    Ok(())
}

pub fn ensure_free_inodes_with(
    path: &Path,
    needed: u64,
    inodes: InodeFn<'_>,
) -> Result<(), String> {
    let (total, available) = inodes(path)?;
    check_free_inodes_against(total, available, needed)
}

/// Checks the memory needed to import an untrusted history bundle and returns the budget that
/// `carpinote_history::import_bundle` must receive, already discounted by the safety margin.
pub fn history_memory_budget_with(needed: u64, memory: MemoryFn<'_>) -> Result<u64, String> {
    let (total, available) = memory()?;
    let margin = free_memory_margin(total);
    let required = needed.saturating_add(margin);
    if available < required {
        return Err("el historial no entra en la memoria disponible".into());
    }
    Ok(available.saturating_sub(margin))
}

/// Moves what the app stored when it was called capynote. The installer may have created the new
/// folder already, so each entry moves on its own and never replaces another.
pub fn adopt_previous_data() {
    for base in [dirs::data_dir(), dirs::config_dir()].into_iter().flatten() {
        adopt_folder(&base.join("capynote"), &base.join("carpinote"));
    }
}

fn adopt_folder(old: &Path, new: &Path) {
    let Ok(entries) = std::fs::read_dir(old) else {
        return;
    };
    if let Err(error) = std::fs::create_dir_all(new) {
        eprintln!("{}: {error}", new.display());
        return;
    }
    for entry in entries.flatten() {
        let target = new.join(entry.file_name());
        if target.exists() {
            continue;
        }
        if let Err(error) = std::fs::rename(entry.path(), &target) {
            eprintln!("{}: {error}", entry.path().display());
        }
    }
    // Only succeeds when nothing was left behind.
    let _ = std::fs::remove_dir(old);
}

/// Base directory for staging and drafts: AppData on Windows, Application Support on macOS and
/// XDG_DATA_HOME (or ~/.local/share) on Linux, joined with the app name.
pub fn default_data_root() -> Result<PathBuf, String> {
    let base = dirs::data_dir()
        .ok_or_else(|| "no se pudo determinar la carpeta de datos de la aplicación".to_string())?;
    Ok(base.join("carpinote"))
}

/// Base directory for stored preferences: AppData on Windows, Application Support on macOS and
/// XDG_CONFIG_HOME (or ~/.config) on Linux, joined with the app name.
pub fn default_config_root() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| {
        "no se pudo determinar la carpeta de configuración de la aplicación".to_string()
    })?;
    Ok(base.join("carpinote"))
}

pub fn staging_root(root: &Path) -> PathBuf {
    root.join("staging")
}

pub fn drafts_root(root: &Path) -> PathBuf {
    root.join("drafts")
}

pub fn validate_token(token: &str) -> Result<(), String> {
    let valid = !token.is_empty()
        && token.len() <= 128
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_');
    if valid {
        Ok(())
    } else {
        Err("identificador de nota inválido".into())
    }
}

pub fn session_dir(root: &Path, token: &str) -> Result<PathBuf, String> {
    validate_token(token)?;
    Ok(staging_root(root).join(token))
}

pub fn session_assets_dir(root: &Path, token: &str) -> Result<PathBuf, String> {
    Ok(session_dir(root, token)?.join("assets"))
}

pub fn draft_file(root: &Path, token: &str) -> Result<PathBuf, String> {
    validate_token(token)?;
    Ok(drafts_root(root).join(format!("{token}.json")))
}

pub fn draft_assets_dir(root: &Path, token: &str) -> Result<PathBuf, String> {
    validate_token(token)?;
    Ok(drafts_root(root).join(format!("{token}.assets")))
}

/// Creates a private directory (0700 on Unix) for staging, drafts or their subdirectories.
pub fn ensure_private_dir(path: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder
        .create(path)
        .map_err(|error| format!("no se pudo crear la carpeta {}: {error}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(|error| {
            format!(
                "no se pudieron fijar los permisos de {}: {error}",
                path.display()
            )
        })?;
    }
    Ok(())
}

/// Ensures the app data root, staging and drafts directories are private (0700 on Unix).
pub fn ensure_private_data_dirs(root: &Path) -> Result<(), String> {
    ensure_private_dir(root)?;
    ensure_private_dir(&staging_root(root))?;
    ensure_private_dir(&drafts_root(root))?;
    Ok(())
}

/// Maps an archive/history asset name that capy accepts (for example `aux.png` or `a:b.png`) to a
/// component that is safe as a plain file name on every platform.
pub fn safe_staged_component(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        "asset".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Immutable staging name used for an archive asset opened at `entry_index`.
pub fn archive_staged_name(entry_index: usize, name: &str) -> String {
    format!("load-{entry_index}-{}", safe_staged_component(name))
}

/// Validates a user-supplied absolute path, rejecting NUL bytes and `..` components.
pub fn validate_absolute_path(path: &str) -> Result<PathBuf, String> {
    if path.is_empty() || path.contains('\0') {
        return Err("ruta inválida".into());
    }
    let path = PathBuf::from(path);
    if !path.is_absolute() {
        return Err("la ruta debe ser absoluta".into());
    }
    if path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err("ruta inválida".into());
    }
    Ok(path)
}

/// The extension of new notes, and the one they had when the app was called capynote.
pub const NOTE_EXTENSIONS: [&str; 2] = ["carpi", "capynote"];

pub fn is_note_extension(extension: &std::ffi::OsStr) -> bool {
    NOTE_EXTENSIONS
        .iter()
        .any(|known| extension.eq_ignore_ascii_case(known))
}

/// Save targets end in a note extension; a missing extension is completed, another one refused.
pub fn normalize_note_save_path(path: &str) -> Result<PathBuf, String> {
    let mut path = validate_absolute_path(path)?;
    match path.extension() {
        None => {
            path.set_extension(NOTE_EXTENSIONS[0]);
        }
        Some(extension) if is_note_extension(extension) => {}
        Some(_) => return Err("la nota debe tener extensión .carpi".into()),
    }
    Ok(path)
}

/// A plain file name for attachments, with no path separators or hidden-file prefix.
pub fn validate_plain_name(name: &str) -> Result<(), String> {
    if carpinote_core::is_plain_name(name) {
        Ok(())
    } else {
        Err(format!("nombre de adjunto inválido: {name}"))
    }
}

/// Asset names stored in notes/history keep capy compatibility; hosts map them to safe staging
/// file names instead of rejecting the note.
pub fn validate_archive_asset_name(name: &str) -> Result<(), String> {
    if carpinote_core::is_archive_asset_name(name) {
        Ok(())
    } else {
        Err(format!("nombre de asset inválido: {name}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_packages_and_the_installer_declare_the_same_note_type() {
        let packaged = include_str!("../linux/carpinote.xml");
        assert!(include_str!("../../../../install.sh").contains(packaged));
        for extension in NOTE_EXTENSIONS {
            assert!(packaged.contains(&format!("<glob pattern=\"*.{extension}\"/>")));
        }
    }

    #[test]
    fn margins_follow_the_documented_formulas() {
        assert_eq!(free_space_margin(100 * MIB), 512 * MIB);
        assert_eq!(free_space_margin(20 * 1024 * MIB), 512 * MIB);
        assert_eq!(free_space_margin(1024 * 1024 * MIB), 512 * MIB);
        assert_eq!(free_memory_margin(100 * MIB), 512 * MIB);
        assert_eq!(free_memory_margin(20 * 1024 * MIB), 2 * 1024 * MIB);
    }

    #[test]
    fn free_space_check_blocks_below_needed_plus_margin() {
        let total = 10 * 1024 * MIB;
        let margin = free_space_margin(total);
        assert!(check_free_space_against(total, margin + 100, 100).is_ok());
        let error = check_free_space_against(total, margin + 99, 100).unwrap_err();
        assert!(error.contains("espacio libre"), "{error}");
    }

    #[test]
    fn free_memory_check_blocks_below_needed_plus_margin() {
        let total = 4 * 1024 * MIB;
        let margin = free_memory_margin(total);
        assert!(check_free_memory_against(total, margin + 10, 10).is_ok());
        let error = check_free_memory_against(total, margin + 9, 10).unwrap_err();
        assert!(error.contains("memoria"), "{error}");
    }

    #[test]
    fn history_memory_budget_discounts_the_margin_and_rejects_when_short() {
        let memory = || Ok((4 * 1024 * MIB, 2 * 1024 * MIB));
        let budget = history_memory_budget_with(1024, &memory).unwrap();
        assert_eq!(budget, 2 * 1024 * MIB - 512 * MIB);
        let short = || Ok((4 * 1024 * MIB, 100));
        let error = history_memory_budget_with(100, &short).unwrap_err();
        assert_eq!(error, "el historial no entra en la memoria disponible");
    }

    fn temp_root() -> PathBuf {
        std::env::temp_dir().join("carpinote-desktop-resources-test")
    }

    #[test]
    fn staging_and_draft_paths_reject_escaping_tokens() {
        let root = temp_root();
        for token in ["", ".", "..", "a/b", "a\\b", "doc.json", "../x"] {
            assert!(
                session_dir(&root, token).is_err(),
                "token {token:?} must fail"
            );
            assert!(
                draft_file(&root, token).is_err(),
                "token {token:?} must fail"
            );
        }
        assert_eq!(
            session_assets_dir(&root, "doc-1_2").unwrap(),
            root.join("staging").join("doc-1_2").join("assets")
        );
        assert_eq!(
            draft_file(&root, "doc-1_2").unwrap(),
            root.join("drafts").join("doc-1_2.json")
        );
    }

    #[test]
    fn save_paths_require_absolute_parenthood_and_carpinote_extension() {
        let dir = temp_root();
        let no_ext = dir.join("nota").to_string_lossy().into_owned();
        assert_eq!(
            normalize_note_save_path(&no_ext).unwrap(),
            dir.join("nota.carpi")
        );
        let with_ext = dir.join("nota.carpi").to_string_lossy().into_owned();
        assert_eq!(
            normalize_note_save_path(&with_ext).unwrap(),
            dir.join("nota.carpi")
        );
        assert!(normalize_note_save_path("relative.carpi").is_err());
        let parent = format!(
            "{}{}..{}etc{}x.carpi",
            dir.display(),
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR,
            std::path::MAIN_SEPARATOR
        );
        assert!(normalize_note_save_path(&parent).is_err());
        let txt = dir.join("nota.txt").to_string_lossy().into_owned();
        assert!(normalize_note_save_path(&txt).is_err());
        let nul = format!("{}a\0b", dir.display());
        assert!(validate_absolute_path(&nul).is_err());
    }

    #[test]
    fn plain_names_reject_separators_hidden_files_and_windows_devices() {
        assert!(validate_plain_name("01-foto.png").is_ok());
        for bad in [
            "",
            ".hidden",
            "a/b",
            "a\\b",
            "a\0b",
            "a:b",
            "a\nb",
            "CON",
            "con.txt",
            "AUX.png",
            "NUL",
            "COM1",
            "com9.jpg",
            "LPT1",
            "lpt9.tar.gz",
            "trailing.",
            "trailing ",
        ] {
            assert!(validate_plain_name(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn archive_names_are_mapped_to_safe_staged_components() {
        assert_eq!(safe_staged_component("01-foto.png"), "01-foto.png");
        assert_eq!(safe_staged_component("aux.png"), "aux.png");
        assert_eq!(safe_staged_component("a:b?.png"), "a_b_.png");
        assert_eq!(safe_staged_component("trailing."), "trailing");
        assert_eq!(safe_staged_component("..."), "asset");
        assert_eq!(archive_staged_name(7, "a:b.png"), "load-7-a_b.png");
        for name in ["aux.png", "a:b.png", "con.txt", "a b.png", "trailing."] {
            assert!(validate_archive_asset_name(name).is_ok(), "{name:?}");
        }
        for bad in ["", ".", "..", "a/b", "a\\b", "a\0b"] {
            assert!(validate_archive_asset_name(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn inode_check_blocks_below_needed_plus_margin() {
        let total = 10_000;
        let margin = free_inode_margin(total);
        assert_eq!(margin, 1024);
        assert!(check_free_inodes_against(total, margin + 5, 5).is_ok());
        let error = check_free_inodes_against(total, margin + 4, 5).unwrap_err();
        assert!(error.contains("inodos"), "{error}");
    }

    #[test]
    fn real_filesystem_probe_returns_plausible_space() {
        let dir = std::env::temp_dir();
        let (total, available) = filesystem_space(&dir).unwrap();
        assert!(total > 0);
        assert!(available <= total);
    }

    #[test]
    fn keeps_the_extension_of_the_notes_made_by_capynote() {
        let dir = std::env::temp_dir();
        for name in ["vieja.capynote", "VIEJA.CAPYNOTE", "nueva.carpi"] {
            let path = dir.join(name);
            assert_eq!(
                normalize_note_save_path(path.to_str().unwrap()).unwrap(),
                path
            );
        }
    }

    #[test]
    fn adopts_the_data_of_capynote_without_replacing_anything() {
        let root = std::env::temp_dir().join(format!("carpinote-adopt-{}", std::process::id()));
        let (old, new) = (root.join("capynote"), root.join("carpinote"));
        adopt_folder(&old, &new);
        assert!(!root.exists());

        std::fs::create_dir_all(old.join("drafts")).unwrap();
        std::fs::write(old.join("drafts/a.json"), "borrador").unwrap();
        std::fs::write(old.join("uninstall.sh"), "viejo").unwrap();
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("uninstall.sh"), "nuevo").unwrap();
        adopt_folder(&old, &new);
        let read = |path: PathBuf| std::fs::read_to_string(path).unwrap();
        assert_eq!(read(new.join("drafts/a.json")), "borrador");
        assert_eq!(read(new.join("uninstall.sh")), "nuevo");
        assert_eq!(read(old.join("uninstall.sh")), "viejo");

        std::fs::remove_file(old.join("uninstall.sh")).unwrap();
        adopt_folder(&old, &new);
        assert!(!old.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
