fn main() {
    #[cfg(target_os = "linux")]
    capynote_desktop::webkit::configure();
    capynote_desktop::run();
}
