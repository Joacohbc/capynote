//! Core of the `.capynote` format: zip, limits, compatibility rules and history.
//!
//! Pure Rust with no filesystem or OS access; compiles native and to
//! `wasm32-unknown-unknown`.

#![forbid(unsafe_code)]

#[cfg(test)]
mod tests {
    #[test]
    fn smoke() {
        assert_eq!(env!("CARGO_PKG_NAME"), "capynote-core");
    }
}
