// Without this, Windows opens a console next to the window.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Before anything reads the preferences.
    carpinote_desktop::adopt_previous_data();
    #[cfg(target_os = "linux")]
    carpinote_desktop::webkit::configure();
    carpinote_desktop::run();
}
