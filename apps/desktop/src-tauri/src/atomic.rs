//! Atomic file replacement and the `(mtime, hash)` version check used to refuse overwriting a
//! note that changed on disk after it was opened.

use gix_hash::{Kind, ObjectId};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileVersion {
    pub mtime_ms: u64,
    pub hash: String,
}

pub fn hash_bytes(bytes: &[u8]) -> Result<String, String> {
    let mut hasher = gix_hash::hasher(Kind::Sha1);
    hasher.update(bytes);
    let id: ObjectId = hasher
        .try_finalize()
        .map_err(|error| format!("no se pudo calcular la huella de la nota: {error}"))?;
    Ok(id.to_hex().to_string())
}

fn mtime_ms(metadata: &fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| u64::try_from(duration.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

pub fn version_from_metadata(bytes: &[u8], metadata: &fs::Metadata) -> Result<FileVersion, String> {
    Ok(FileVersion {
        mtime_ms: mtime_ms(metadata),
        hash: hash_bytes(bytes)?,
    })
}

pub fn file_version(path: &Path) -> Result<FileVersion, String> {
    let metadata = fs::metadata(path)
        .map_err(|error| format!("no se puede leer {}: {error}", path.display()))?;
    if !metadata.is_file() {
        return Err(format!("no es un archivo: {}", path.display()));
    }
    let bytes =
        fs::read(path).map_err(|error| format!("no se puede leer {}: {error}", path.display()))?;
    version_from_metadata(&bytes, &metadata)
}

fn temp_path(target: &Path) -> Result<PathBuf, String> {
    let parent = target.parent().ok_or_else(|| "ruta inválida".to_string())?;
    let name = target
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "nombre de archivo inválido".to_string())?;
    let sequence = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
    Ok(parent.join(format!(".{name}.tmp.{}.{sequence}", std::process::id())))
}

fn create_temp(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o644);
    }
    options.open(path)
}

fn replace_file(temp: &Path, target: &Path) -> std::io::Result<()> {
    // On Windows `std::fs::rename` maps to MoveFileExW with MOVEFILE_REPLACE_EXISTING, so an
    // existing target is replaced rather than failing; on Unix it is an atomic rename(2).
    fs::rename(temp, target)
}

fn sync_parent(parent: &Path) {
    #[cfg(unix)]
    {
        if let Ok(dir) = File::open(parent) {
            let _ = dir.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = parent;
    }
}

/// Writes `bytes` to a temporary file in the target's directory, fsyncs it and replaces `target`
/// with an atomic rename. A failed write leaves the previous target intact and removes the temp.
pub fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if target.is_dir() {
        return Err(format!(
            "no se puede escribir sobre una carpeta: {}",
            target.display()
        ));
    }
    let parent = target.parent().ok_or_else(|| "ruta inválida".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("no se puede crear la carpeta {}: {error}", parent.display()))?;
    let temp = temp_path(target)?;
    let result = (|| -> Result<(), String> {
        let mut file = create_temp(&temp)
            .map_err(|error| format!("no se puede crear el archivo temporal: {error}"))?;
        file.write_all(bytes)
            .map_err(|error| format!("no se pudo escribir la nota: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("no se pudo sincronizar la nota: {error}"))?;
        drop(file);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&temp, fs::Permissions::from_mode(0o644))
                .map_err(|error| format!("no se pudieron fijar los permisos: {error}"))?;
        }
        replace_file(&temp, target)
            .map_err(|error| format!("no se pudo reemplazar la nota: {error}"))?;
        sync_parent(parent);
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Refuses to overwrite a file whose current `(mtime, hash)` differs from `expected`
/// (`None` means the caller expects the target not to exist yet).
pub fn check_expected_version(path: &Path, expected: Option<&FileVersion>) -> Result<(), String> {
    match fs::metadata(path) {
        Ok(metadata) => {
            if !metadata.is_file() {
                return Err(format!("no es un archivo: {}", path.display()));
            }
            let Some(expected) = expected else {
                return Err(format!("ya existe: {}", path.display()));
            };
            let current = file_version(path)?;
            if &current != expected {
                return Err("la nota cambió en el disco desde que se abrió".into());
            }
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if expected.is_some() {
                Err("la nota ya no está en la ruta esperada".into())
            } else {
                Ok(())
            }
        }
        Err(error) => Err(format!("no se puede leer {}: {error}", path.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("capynote-desktop-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read(path: &Path) -> Vec<u8> {
        let mut bytes = Vec::new();
        File::open(path).unwrap().read_to_end(&mut bytes).unwrap();
        bytes
    }

    #[test]
    fn atomic_write_replaces_existing_and_leaves_no_temp_files() {
        let dir = temp_dir("atomic");
        let target = dir.join("nota.capynote");
        atomic_write(&target, b"uno").unwrap();
        assert_eq!(read(&target), b"uno");
        atomic_write(&target, b"dos").unwrap();
        assert_eq!(read(&target), b"dos");
        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["nota.capynote".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_atomic_write_keeps_the_previous_file() {
        let dir = temp_dir("atomic-fail");
        let target = dir.join("nota.capynote");
        fs::write(&target, b"original").unwrap();
        let directory_target = dir.join("carpeta");
        fs::create_dir(&directory_target).unwrap();
        assert!(atomic_write(&directory_target, b"x").is_err());
        let blocked = dir.join("bloqueado.capynote");
        fs::create_dir(&blocked).unwrap();
        assert!(atomic_write(&blocked, b"x").is_err());
        assert_eq!(read(&target), b"original");
        let temps: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.contains(".tmp."))
            .collect();
        assert!(temps.is_empty(), "{temps:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn version_check_detects_mtime_and_content_changes() {
        let dir = temp_dir("version");
        let target = dir.join("nota.capynote");
        atomic_write(&target, b"uno").unwrap();
        let version = file_version(&target).unwrap();
        assert!(check_expected_version(&target, Some(&version)).is_ok());

        let changed_hash = FileVersion {
            hash: "0".repeat(40),
            ..version.clone()
        };
        let error = check_expected_version(&target, Some(&changed_hash)).unwrap_err();
        assert!(error.contains("cambió"), "{error}");

        let changed_mtime = FileVersion {
            mtime_ms: version.mtime_ms.wrapping_add(1),
            ..version.clone()
        };
        assert!(check_expected_version(&target, Some(&changed_mtime)).is_err());

        atomic_write(&target, b"dos").unwrap();
        assert!(check_expected_version(&target, Some(&version)).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn version_check_refuses_overwriting_an_unknown_existing_file() {
        let dir = temp_dir("version-existing");
        let target = dir.join("nota.capynote");
        fs::write(&target, b"ajeno").unwrap();
        let error = check_expected_version(&target, None).unwrap_err();
        assert!(error.starts_with("ya existe"), "{error}");
        let missing = dir.join("falta.capynote");
        assert!(check_expected_version(&missing, None).is_ok());
        let expected = FileVersion {
            mtime_ms: 1,
            hash: "0".repeat(40),
        };
        let error = check_expected_version(&missing, Some(&expected)).unwrap_err();
        assert!(error.contains("ya no está"), "{error}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hash_is_stable_sha1_hex() {
        assert_eq!(
            hash_bytes(b"abc").unwrap(),
            "a9993e364706816aba3e25717850c26c9cd0d89d"
        );
        assert_eq!(
            hash_bytes(b"").unwrap(),
            "da39a3ee5e6b4b0d3255bfef95601890afd80709"
        );
    }
}
