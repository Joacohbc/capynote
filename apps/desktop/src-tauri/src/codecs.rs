//! Static media codec support table per desktop webview: WebKitGTK (Linux), WebView2 (Windows)
//! and WKWebView (macOS). The UI uses it to explain an attachment that cannot play.

use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Support {
    Supported,
    Partial,
    Unsupported,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CodecTable {
    pub platform: &'static str,
    pub webview: &'static str,
    pub mod_key: &'static str,
    pub video: BTreeMap<&'static str, Support>,
    pub audio: BTreeMap<&'static str, Support>,
}

fn map_entries(entries: &[(&'static str, Support)]) -> BTreeMap<&'static str, Support> {
    entries.iter().copied().collect()
}

fn platform_info() -> (&'static str, &'static str, &'static str) {
    #[cfg(target_os = "linux")]
    {
        ("linux", "WebKitGTK", "Control")
    }
    #[cfg(target_os = "macos")]
    {
        ("macos", "WKWebView", "Meta")
    }
    #[cfg(target_os = "windows")]
    {
        ("windows", "WebView2", "Control")
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        ("unknown", "WebView", "Control")
    }
}

/// Returns the support table for the current platform.
pub fn table_for_platform() -> CodecTable {
    let (platform, webview, mod_key) = platform_info();
    let (video_entries, audio_entries) = table_for(platform);
    CodecTable {
        platform,
        webview,
        mod_key,
        video: map_entries(&video_entries),
        audio: map_entries(&audio_entries),
    }
}

type SupportEntries = Vec<(&'static str, Support)>;

fn table_for(platform: &str) -> (SupportEntries, SupportEntries) {
    use Support::{Partial, Supported, Unsupported};
    match platform {
        // WebKitGTK delegates media to GStreamer, so support depends on the installed plugin set
        // (base/good/bad/libav). WAV is always in the base plugins; the rest may need extras.
        "linux" => (
            vec![
                ("mp4", Partial),
                ("webm", Partial),
                ("mov", Partial),
                ("m4v", Partial),
                ("ogv", Partial),
            ],
            vec![
                ("mp3", Partial),
                ("ogg", Partial),
                ("oga", Partial),
                ("opus", Partial),
                ("wav", Supported),
                ("m4a", Partial),
                ("flac", Partial),
                ("aac", Partial),
            ],
        ),
        // WebView2 is Chromium/Edge: MP4 (H.264/AAC) and WebM (VP8/VP9/Opus) are built in.
        "windows" => (
            vec![
                ("mp4", Supported),
                ("webm", Supported),
                ("mov", Partial),
                ("m4v", Partial),
                ("ogv", Unsupported),
            ],
            vec![
                ("mp3", Supported),
                ("ogg", Supported),
                ("oga", Supported),
                ("opus", Supported),
                ("wav", Supported),
                ("m4a", Supported),
                ("flac", Supported),
                ("aac", Supported),
            ],
        ),
        // WKWebView follows Safari: QuickTime containers work; WebM/Opus arrived in recent macOS
        // releases; Theora (OGV) never does.
        "macos" => (
            vec![
                ("mp4", Supported),
                ("webm", Partial),
                ("mov", Supported),
                ("m4v", Supported),
                ("ogv", Unsupported),
            ],
            vec![
                ("mp3", Supported),
                ("ogg", Partial),
                ("oga", Partial),
                ("opus", Partial),
                ("wav", Supported),
                ("m4a", Supported),
                ("flac", Supported),
                ("aac", Supported),
            ],
        ),
        _ => (
            vec![
                ("mp4", Partial),
                ("webm", Partial),
                ("mov", Partial),
                ("m4v", Partial),
                ("ogv", Partial),
            ],
            vec![
                ("mp3", Partial),
                ("ogg", Partial),
                ("oga", Partial),
                ("opus", Partial),
                ("wav", Partial),
                ("m4a", Partial),
                ("flac", Partial),
                ("aac", Partial),
            ],
        ),
    }
}

/// Maps a file extension (or file name) to its support on `platform`.
#[cfg(test)]
pub fn support_for(platform: &str, name: &str) -> Option<Support> {
    let extension = carpinote_core::extension(name);
    let (video, audio) = table_for(platform);
    video
        .into_iter()
        .chain(audio)
        .find(|(candidate, _)| *candidate == extension)
        .map(|(_, support)| support)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_core_video_and_audio_extension_has_a_support_entry() {
        for platform in ["linux", "windows", "macos", "unknown"] {
            let (video, audio) = table_for(platform);
            let video_names: Vec<&str> = video.iter().map(|(name, _)| *name).collect();
            let audio_names: Vec<&str> = audio.iter().map(|(name, _)| *name).collect();
            for extension in carpinote_core::VIDEO_EXTS {
                assert!(video_names.contains(&extension), "{platform}: {extension}");
            }
            for extension in carpinote_core::AUDIO_EXTS {
                assert!(audio_names.contains(&extension), "{platform}: {extension}");
            }
        }
    }

    #[test]
    fn platform_table_identifies_the_webview_and_modifier() {
        let table = table_for_platform();
        assert!(matches!(table.platform, "linux" | "macos" | "windows"));
        assert!(matches!(
            table.webview,
            "WebKitGTK" | "WKWebView" | "WebView2"
        ));
        assert_eq!(table.mod_key == "Meta", table.platform == "macos");
    }

    #[test]
    fn known_formats_and_unknown_extensions() {
        assert_eq!(support_for("windows", "clip.mp4"), Some(Support::Supported));
        assert_eq!(
            support_for("windows", "clip.ogv"),
            Some(Support::Unsupported)
        );
        assert_eq!(support_for("macos", "clip.webm"), Some(Support::Partial));
        assert_eq!(support_for("linux", "voice.flac"), Some(Support::Partial));
        assert_eq!(support_for("windows", "photo.png"), None);
        assert_eq!(support_for("windows", "note.md"), None);
    }
}
