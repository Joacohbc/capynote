//! Self-update from the GitHub releases (.docs/releases.md). Only release builds made by CI
//! (`CARPINOTE_RELEASE` set at compile time) update themselves; a local `cargo build` never
//! replaces its own binary. Downloads go through `curl`, the AppImage is checked with `sha256sum`
//! and is replaced by rename, so the running carpinote keeps its old file until it restarts.

use crate::state::CloseGuard;
use serde::{Deserialize, Serialize};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use tauri::State;

const REPO: &str = "Joacohbc/carpinote";
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const ENABLED: bool = match option_env!("CARPINOTE_RELEASE") {
    Some(v) => !v.is_empty(),
    None => false,
};
const CAN_INSTALL: bool = cfg!(all(target_os = "linux", target_arch = "x86_64"));
const LOCAL_BUILD_ERROR: &str = "esta compilación no se actualiza sola (compilación local)";
#[cfg_attr(all(target_os = "linux", target_arch = "x86_64"), allow(dead_code))]
const PLATFORM_ERROR: &str =
    "la auto-actualización solo está disponible en Linux; descarga el instalador desde GitHub";

/// Path of the carpinote AppImage (or binary outside one) as launched; after an update
/// `/proc/self/exe` points at the replaced (deleted) file, so restarts use this one.
static LAUNCHED_AS: OnceLock<PathBuf> = OnceLock::new();

pub fn remember_exe() {
    let exe = resolve_exe_path(std::env::var_os("APPIMAGE"), std::env::current_exe());
    if let Some(exe) = exe {
        let _ = LAUNCHED_AS.set(exe);
    }
}

/// Inside an AppImage `current_exe` points into the temporary mount; `APPIMAGE` is the AppImage
/// file itself, which is what an update replaces and what a restart must run.
fn resolve_exe_path(
    appimage: Option<OsString>,
    current: Result<PathBuf, std::io::Error>,
) -> Option<PathBuf> {
    appimage
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| current.ok())
}

fn exe() -> Result<PathBuf, String> {
    LAUNCHED_AS
        .get()
        .cloned()
        .ok_or_else(|| "no se pudo ubicar el binario de carpinote".into())
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    enabled: bool,
    can_install: bool,
    current: String,
    latest: Option<String>,
    available: bool,
    notes: String,
    url: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstalledUpdate {
    version: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[cfg_attr(
        not(all(target_os = "linux", target_arch = "x86_64")),
        allow(dead_code)
    )]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
#[cfg_attr(
    not(all(target_os = "linux", target_arch = "x86_64")),
    allow(dead_code)
)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// "v1.2.3" / "1.2.3" → (1, 2, 3).
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let mut parts = v.trim().trim_start_matches('v').split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

fn is_newer(latest: &str, current: &str) -> bool {
    matches!((parse_version(latest), parse_version(current)), (Some(l), Some(c)) if l > c)
}

fn run(cmd: &mut Command, what: &str) -> Result<Vec<u8>, String> {
    let out = cmd
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("{what}: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("{what}: {}", err.trim()));
    }
    Ok(out.stdout)
}

fn curl(url: &str, dest: Option<&Path>) -> Result<Vec<u8>, String> {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-fsSL",
        "--max-time",
        "300",
        "-H",
        "Accept: application/vnd.github+json",
        "-A",
        "carpinote-updater",
        url,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(dest) = dest {
        cmd.arg("-o").arg(dest);
    }
    run(&mut cmd, "curl")
}

fn latest_release() -> Result<Release, String> {
    let body = curl(
        &format!("https://api.github.com/repos/{REPO}/releases/latest"),
        None,
    )?;
    serde_json::from_slice(&body).map_err(|e| format!("respuesta del release inválida: {e}"))
}

fn check() -> Result<UpdateInfo, String> {
    let mut info = UpdateInfo {
        enabled: ENABLED,
        can_install: CAN_INSTALL,
        current: CURRENT.into(),
        latest: None,
        available: false,
        notes: String::new(),
        url: String::new(),
    };
    if !ENABLED {
        return Ok(info);
    }
    let release = latest_release()?;
    info.available = is_newer(&release.tag_name, CURRENT);
    info.latest = Some(release.tag_name.trim_start_matches('v').into());
    info.notes = release.body.unwrap_or_default();
    info.url = release.html_url;
    info.can_install = CAN_INSTALL && exe().is_ok_and(|path| is_replaceable(&path));
    Ok(info)
}

/// Whether this user can replace the program: not when a system package (.deb, .rpm) owns it.
fn is_replaceable(exe: &Path) -> bool {
    let Some(dir) = exe.parent() else {
        return false;
    };
    let probe = dir.join(".carpinote-write-test");
    let is_writable = std::fs::write(&probe, b"").is_ok();
    let _ = std::fs::remove_file(&probe);
    is_writable
}

/// Copies `from` next to `to` and renames it over `to`, so a running process keeps the old file.
#[cfg_attr(
    not(all(target_os = "linux", target_arch = "x86_64")),
    allow(dead_code)
)]
fn replace(from: &Path, to: &Path) -> Result<(), String> {
    let name = to
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("carpinote");
    let staged = to.with_file_name(format!(".{name}.new"));
    std::fs::copy(from, &staged)
        .map_err(|e| format!("no se pudo copiar {}: {e}", from.display()))?;
    std::fs::rename(&staged, to).map_err(|e| {
        let _ = std::fs::remove_file(&staged);
        format!("no se pudo reemplazar {}: {e}", to.display())
    })
}

/// The desktop AppImage of `version` published by the release workflow.
#[cfg_attr(
    not(all(target_os = "linux", target_arch = "x86_64")),
    allow(dead_code)
)]
fn desktop_appimage(version: &str) -> String {
    format!("carpinote-{version}-linux-x86_64.AppImage")
}

#[cfg_attr(
    not(all(target_os = "linux", target_arch = "x86_64")),
    allow(dead_code)
)]
fn is_trusted_github_url(url: &str) -> bool {
    const PREFIXES: [&str; 4] = [
        "https://github.com/",
        "https://api.github.com/",
        "https://objects.githubusercontent.com/",
        "https://release-assets.githubusercontent.com/",
    ];
    PREFIXES.iter().any(|prefix| url.starts_with(prefix))
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn install_linux() -> Result<InstalledUpdate, String> {
    let exe_path = exe()?;
    let dir = exe_path
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(|| "no se pudo ubicar la carpeta de instalación".to_string())?;
    if !is_replaceable(&exe_path) {
        return Err(format!(
            "{} no es escribible: actualiza con install.sh",
            dir.display()
        ));
    }

    let release = latest_release()?;
    let version = release.tag_name.trim_start_matches('v').to_string();
    let wanted = desktop_appimage(&version);
    let appimage = release
        .assets
        .iter()
        .find(|asset| asset.name == wanted)
        .ok_or_else(|| "el release no tiene una compilación linux-x86_64".to_string())?;
    let checksum_name = format!("{}.sha256", appimage.name);
    let checksum = release
        .assets
        .iter()
        .find(|asset| asset.name == checksum_name)
        .ok_or_else(|| "el release no tiene suma de verificación".to_string())?;
    if !is_trusted_github_url(&appimage.browser_download_url)
        || !is_trusted_github_url(&checksum.browser_download_url)
    {
        return Err("el release apunta a una URL de descarga no confiable".into());
    }

    let tmp = std::env::temp_dir().join(format!("carpinote-update-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let result = (|| {
        curl(
            &appimage.browser_download_url,
            Some(&tmp.join(&appimage.name)),
        )?;
        curl(
            &checksum.browser_download_url,
            Some(&tmp.join(&checksum.name)),
        )?;
        run(
            Command::new("sha256sum")
                .arg("-c")
                .arg(&checksum.name)
                .current_dir(&tmp),
            "suma de verificación",
        )?;
        use std::os::unix::fs::PermissionsExt;
        let downloaded = tmp.join(&appimage.name);
        std::fs::set_permissions(&downloaded, std::fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("no se pudo hacer ejecutable {}: {e}", downloaded.display()))?;
        replace(&downloaded, &exe_path)?;
        Ok(InstalledUpdate {
            version: version.clone(),
        })
    })();
    let _ = std::fs::remove_dir_all(&tmp);
    result
}

#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn install() -> Result<InstalledUpdate, String> {
    if !ENABLED {
        return Err(LOCAL_BUILD_ERROR.into());
    }
    install_linux()
}

#[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
fn install() -> Result<InstalledUpdate, String> {
    if !ENABLED {
        return Err(LOCAL_BUILD_ERROR.into());
    }
    Err(PLATFORM_ERROR.into())
}

#[tauri::command]
pub async fn update_check() -> Result<UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(check)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn update_install() -> Result<InstalledUpdate, String> {
    tauri::async_runtime::spawn_blocking(install)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn app_restart(
    app: tauri::AppHandle,
    close_guard: State<'_, CloseGuard>,
) -> Result<(), String> {
    close_guard.allow();
    let mut cmd = Command::new(exe()?);
    for var in ["APPIMAGE", "APPDIR", "ARGV0", "OWD"] {
        cmd.env_remove(var);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid only detaches the child from this process group before exec.
        unsafe {
            cmd.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
    }
    cmd.spawn().map_err(|e| format!("reinicio: {e}"))?;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("carpinote-update-{label}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_versions() {
        assert_eq!(parse_version("1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_version("v1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_version("  v10.20.30 "), Some((10, 20, 30)));
        assert_eq!(parse_version("1.2"), None);
        assert_eq!(parse_version("1.2.3.4"), None);
        assert_eq!(parse_version("1.2.x"), None);
        assert_eq!(parse_version("nightly"), None);
    }

    #[test]
    fn compares_versions() {
        assert!(is_newer("v0.3.0", "0.2.9"));
        assert!(is_newer("v1.0.0", "0.9.9"));
        assert!(is_newer("0.2.10", "0.2.9"));
        assert!(!is_newer("v0.2.0", "0.2.0"));
        assert!(!is_newer("v0.1.9", "0.2.0"));
        assert!(!is_newer("nightly", "0.2.0"));
    }

    #[test]
    fn the_update_takes_the_desktop_appimage() {
        let names = [
            "carpinote-web-0.2.0-linux-x86_64.tar.gz",
            "carpinote-0.2.0-linux-x86_64.tar.gz",
            "carpinote-0.2.0-linux-x86_64.AppImage",
        ];
        assert_eq!(
            desktop_appimage("0.2.0"),
            "carpinote-0.2.0-linux-x86_64.AppImage"
        );
        assert_eq!(
            names.iter().find(|n| **n == desktop_appimage("0.2.0")),
            Some(&"carpinote-0.2.0-linux-x86_64.AppImage")
        );
    }

    #[test]
    fn resolve_exe_path_prefers_appimage_over_current_exe() {
        let appimage = PathBuf::from("/home/user/.local/bin/carpinote");
        let current = PathBuf::from("/tmp/.mount_carpinote/usr/bin/carpinote");
        assert_eq!(
            resolve_exe_path(Some(appimage.clone().into_os_string()), Ok(current)),
            Some(appimage)
        );
    }

    #[test]
    fn resolve_exe_path_ignores_empty_appimage_and_falls_back() {
        let current = PathBuf::from("/usr/bin/carpinote");
        assert_eq!(
            resolve_exe_path(Some(OsString::new()), Ok(current.clone())),
            Some(current.clone())
        );
        assert_eq!(resolve_exe_path(None, Ok(current.clone())), Some(current));
        assert_eq!(
            resolve_exe_path(
                None,
                Err(std::io::Error::new(std::io::ErrorKind::NotFound, "missing"))
            ),
            None
        );
    }

    #[test]
    fn only_trusts_github_release_urls() {
        for url in [
            "https://github.com/Joacohbc/carpinote/releases/download/v0.2.0/carpinote-0.2.0-linux-x86_64.AppImage",
            "https://api.github.com/repos/Joacohbc/carpinote/releases/assets/1",
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/1",
            "https://release-assets.githubusercontent.com/git-lfs/1",
        ] {
            assert!(is_trusted_github_url(url), "{url}");
        }
        for url in [
            "http://github.com/Joacohbc/carpinote",
            "https://github.com.evil.example/carpinote",
            "https://github.com@evil.example/carpinote",
            "https://raw.githubusercontent.com/Joacohbc/carpinote/main/file",
            "file:///tmp/carpinote",
            "",
        ] {
            assert!(!is_trusted_github_url(url), "{url}");
        }
    }

    #[test]
    fn only_a_program_in_a_writable_folder_is_replaceable() {
        let root = temp_dir("replaceable");
        assert!(is_replaceable(&root.join("carpinote")));
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
        assert!(!is_replaceable(&root.join("missing/carpinote")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_swaps_the_binary_atomically() {
        let root = temp_dir("replace");
        let from = root.join("carpinote.new");
        let to = root.join("carpinote");
        std::fs::write(&from, b"new").unwrap();
        std::fs::write(&to, b"old").unwrap();
        replace(&from, &to).unwrap();
        assert_eq!(std::fs::read(&to).unwrap(), b"new");
        assert!(!root.join(".carpinote.new").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn replace_preserves_executable_mode() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_dir("replace-mode");
        let from = root.join("carpinote.new");
        let to = root.join("carpinote");
        std::fs::write(&from, b"new").unwrap();
        std::fs::write(&to, b"old").unwrap();
        std::fs::set_permissions(&from, std::fs::Permissions::from_mode(0o755)).unwrap();
        replace(&from, &to).unwrap();
        let mode = std::fs::metadata(&to).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o755);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn replace_reports_a_missing_source() {
        let root = temp_dir("replace-missing");
        let result = replace(&root.join("missing"), &root.join("carpinote"));
        assert!(result.is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn check_when_disabled_returns_without_network() {
        if ENABLED {
            return;
        }
        let info = check().unwrap();
        assert!(!info.enabled);
        assert!(!info.available);
        assert!(info.latest.is_none());
        assert!(info.notes.is_empty());
        assert!(info.url.is_empty());
        assert_eq!(info.current, CURRENT);
        assert_eq!(info.can_install, CAN_INSTALL);
    }

    #[test]
    fn install_refuses_local_builds() {
        if ENABLED {
            return;
        }
        assert_eq!(install().unwrap_err(), LOCAL_BUILD_ERROR);
    }
}
