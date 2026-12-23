//! «Copiar como exportación»: writes a note and its attachments to a folder of the app that
//! only this user can read, kept for a week, and returns the markdown with absolute paths for the clipboard.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MAX_NAME_CHARS: usize = 80;
const NOTE_FILE: &str = "nota.md";

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportAsset {
    pub staged_name: String,
    pub export_name: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub name: String,
    pub markdown: String,
    /// Text the editor writes before each attachment name, unique to this request.
    pub asset_prefix: String,
    pub assets: Vec<ExportAsset>,
}

#[derive(Serialize, Debug, Clone)]
pub struct ExportedNote {
    pub folder: String,
    #[serde(skip)]
    pub markdown: String,
}

fn create_private_dir(path: &Path) -> std::io::Result<()> {
    #[allow(unused_mut)]
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

/// A folder that others can open would show the notes, and a link would redirect the writes.
fn is_private_dir(path: &Path) -> bool {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: getuid has no preconditions and cannot fail.
        let uid = unsafe { libc::getuid() };
        if metadata.uid() != uid || metadata.mode() & 0o077 != 0 {
            return false;
        }
    }
    metadata.file_type().is_dir()
}

pub fn ensure_root(root: &Path) -> Result<(), String> {
    match create_private_dir(root) {
        Err(error) if error.kind() != ErrorKind::AlreadyExists => Err(format!(
            "no se pudo crear la carpeta {}: {error}",
            root.display()
        )),
        _ if is_private_dir(root) => Ok(()),
        _ => Err(format!(
            "{} no es una carpeta privada de este usuario",
            root.display()
        )),
    }
}

/// Folder name from the title: letters and digits of any language, and single hyphens.
fn folder_name(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars().take(MAX_NAME_CHARS) {
        if ch.is_alphanumeric() {
            out.push(ch);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-');
    if out.is_empty() {
        "nota".into()
    } else {
        // A fixed start keeps device names that Windows reserves, such as `con`, out of the way.
        format!("nota-{out}")
    }
}

fn create_unique_dir(root: &Path, name: &str) -> Result<PathBuf, String> {
    for attempt in 1..=1000 {
        let dir = root.join(match attempt {
            1 => name.to_string(),
            _ => format!("{name}-{attempt}"),
        });
        match create_private_dir(&dir) {
            Ok(()) => return Ok(dir),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => {
                return Err(format!(
                    "no se pudo crear la carpeta {}: {error}",
                    dir.display()
                ))
            }
        }
    }
    Err("no se pudo crear la carpeta de la exportación".into())
}

/// Path as a markdown destination: one with spaces or parentheses needs angle brackets.
fn markdown_target(path: &Path) -> String {
    let text = path.to_string_lossy();
    #[cfg(windows)]
    let text = text.replace('\\', "/");
    if text.contains(|ch: char| ch.is_whitespace() || matches!(ch, '(' | ')')) {
        format!("<{text}>")
    } else {
        text.to_string()
    }
}

fn with_targets(request: &ExportRequest, target: impl Fn(&str) -> String) -> String {
    let mut markdown = request.markdown.clone();
    for ExportAsset { export_name, .. } in &request.assets {
        let link = format!("({}{export_name})", request.asset_prefix);
        markdown = markdown.replace(&link, &format!("({})", target(export_name)));
    }
    markdown
}

/// Writes the note under `root`. `sources` are the files of `request.assets`, in the same order.
pub fn write_export(
    root: &Path,
    request: &ExportRequest,
    sources: &[PathBuf],
) -> Result<ExportedNote, String> {
    let mut names = HashSet::new();
    if !request.assets.iter().all(|a| names.insert(&a.export_name)) {
        return Err("la exportación tiene adjuntos repetidos".into());
    }
    let dir = create_unique_dir(root, &folder_name(&request.name))?;
    let written = write_files(&dir, request, sources);
    if written.is_err() {
        let _ = fs::remove_dir_all(&dir);
    }
    written
}

fn write_files(
    dir: &Path,
    request: &ExportRequest,
    sources: &[PathBuf],
) -> Result<ExportedNote, String> {
    let assets = dir.join("assets");
    if !sources.is_empty() {
        create_private_dir(&assets).map_err(|error| {
            format!("no se pudo crear la carpeta {}: {error}", assets.display())
        })?;
    }
    for (asset, source) in request.assets.iter().zip(sources) {
        fs::copy(source, assets.join(&asset.export_name))
            .map_err(|error| format!("no se pudo exportar {}: {error}", asset.export_name))?;
    }
    let relative = with_targets(request, |name| format!("assets/{name}"));
    fs::write(dir.join(NOTE_FILE), relative)
        .map_err(|error| format!("no se pudo exportar {NOTE_FILE}: {error}"))?;
    Ok(ExportedNote {
        folder: dir.to_string_lossy().into_owned(),
        markdown: with_targets(request, |name| markdown_target(&assets.join(name))),
    })
}

/// Deletes the exports older than a week; anything that is not a folder of ours stays.
pub fn prune(root: &Path, now: SystemTime) {
    let is_old = |metadata: &fs::Metadata| {
        let modified = metadata.modified().ok();
        let age = modified.and_then(|modified| now.duration_since(modified).ok());
        age.is_some_and(|age| age > MAX_AGE)
    };
    let _ = remove_exports(root, is_old);
}

/// Deletes every export and returns how many there were.
pub fn clear(root: &Path) -> Result<usize, String> {
    match fs::symlink_metadata(root) {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(0),
        _ => remove_exports(root, |_| true)
            .map_err(|error| format!("no se pudieron borrar las exportaciones: {error}")),
    }
}

/// Goes on after a folder that cannot be deleted, and then reports it.
fn remove_exports(
    root: &Path,
    is_chosen: impl Fn(&fs::Metadata) -> bool,
) -> std::io::Result<usize> {
    if !is_private_dir(root) {
        return Err(ErrorKind::PermissionDenied.into());
    }
    let mut removed = 0;
    let mut failure = None;
    for entry in fs::read_dir(root)?.flatten() {
        // It does not follow links.
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let is_ours = metadata.is_dir() && entry.file_name().to_string_lossy().starts_with("nota");
        if !is_ours || !is_chosen(&metadata) {
            continue;
        }
        match fs::remove_dir_all(entry.path()) {
            Ok(()) => removed += 1,
            Err(error) => failure = Some(error),
        }
    }
    failure.map_or(Ok(removed), Err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "carpinote-desktop-export-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn request(markdown: &str, names: &[&str]) -> ExportRequest {
        ExportRequest {
            name: "Reunión: plan 20261222".into(),
            markdown: markdown.into(),
            asset_prefix: "token/".into(),
            assets: names
                .iter()
                .map(|name| ExportAsset {
                    staged_name: format!("staged-{name}"),
                    export_name: (*name).into(),
                })
                .collect(),
        }
    }

    #[test]
    fn writes_relative_paths_in_the_file_and_absolute_ones_for_the_clipboard() {
        let root = temp_root("paths with space");
        ensure_root(&root).unwrap();
        let source = root.join("source");
        fs::write(&source, b"png").unwrap();
        let request = request("![a](token/01-a.png) y `token/01-a.png`", &["01-a.png"]);
        let first = write_export(&root, &request, std::slice::from_ref(&source)).unwrap();
        let dir = PathBuf::from(&first.folder);
        assert_eq!(dir, root.join("nota-Reunión-plan-20261222"));
        assert_eq!(fs::read(dir.join("assets/01-a.png")).unwrap(), b"png");
        assert_eq!(
            fs::read_to_string(dir.join("nota.md")).unwrap(),
            "![a](assets/01-a.png) y `token/01-a.png`"
        );
        let absolute = dir.join("assets").join("01-a.png");
        let expected = absolute.to_string_lossy().replace('\\', "/");
        #[cfg(windows)]
        assert!(first.markdown.contains(&format!("(<{expected}>)")));
        #[cfg(not(windows))]
        assert!(first.markdown.starts_with(&format!("![a](<{expected}>)")));
        let second = write_export(&root, &request, &[source]).unwrap();
        assert_ne!(second.folder, first.folder);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_failed_export_leaves_no_folder() {
        let root = temp_root("failed");
        ensure_root(&root).unwrap();
        let missing = root.join("missing");
        assert!(write_export(&root, &request("", &["a.png"]), &[missing]).is_err());
        assert!(write_export(&root, &request("", &["a.png", "a.png"]), &[]).is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_names_are_plain_on_every_system() {
        assert_eq!(folder_name("../../etc: a|b"), "nota-etc-a-b");
        assert_eq!(folder_name("con"), "nota-con");
        assert_eq!(folder_name("..."), "nota");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_root_that_others_can_open_or_redirect() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_root("shared");
        ensure_root(&root).unwrap();
        ensure_root(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(ensure_root(&root).is_err());
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let link = temp_root("link");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&root, &link).unwrap();
        assert!(ensure_root(&link).is_err());
        let _ = fs::remove_file(&link);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prunes_only_old_exports() {
        let root = temp_root("prune");
        ensure_root(&root).unwrap();
        create_private_dir(&root.join("nota-a")).unwrap();
        fs::write(root.join("file"), b"").unwrap();
        prune(&root, SystemTime::now() + Duration::from_secs(60));
        assert!(root.join("nota-a").exists());
        prune(&root, SystemTime::now() + MAX_AGE + Duration::from_secs(60));
        assert!(!root.join("nota-a").exists());
        assert!(root.join("file").exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn clears_every_export_and_nothing_else() {
        let root = temp_root("clear");
        assert_eq!(clear(&root), Ok(0));
        ensure_root(&root).unwrap();
        let source = root.join("source");
        fs::write(&source, b"png").unwrap();
        for _ in 0..2 {
            let request = request("", &["a.png"]);
            write_export(&root, &request, std::slice::from_ref(&source)).unwrap();
        }
        create_private_dir(&root.join("other")).unwrap();
        assert_eq!(clear(&root), Ok(2));
        assert!(source.exists());
        assert!(root.join("other").exists());
        assert_eq!(clear(&root), Ok(0));
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn does_not_clear_through_a_link() {
        let target = temp_root("clear-target");
        ensure_root(&target).unwrap();
        create_private_dir(&target.join("nota-a")).unwrap();
        let link = temp_root("clear-link");
        let _ = fs::remove_file(&link);
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(clear(&link).is_err());
        assert!(target.join("nota-a").exists());
        let _ = fs::remove_file(&link);
        let _ = fs::remove_dir_all(&target);
    }
}
