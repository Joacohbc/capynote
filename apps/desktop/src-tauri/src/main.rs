#[cfg(target_os = "linux")]
fn configure_webkit() {
    if std::env::var("CAPYNOTE_GPU_COMPOSITING").is_ok_and(|v| v == "1")
        || std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_some()
    {
        return;
    }
    // SAFETY: called at startup before any threads or GTK/WebKit initialization.
    unsafe {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_webkit();
    capynote_desktop::run();
}
