//! Core of the `.capynote` format: in-memory zip archive, limits, compatibility rules and
//! history shape validation.
//!
//! Pure Rust with no filesystem, clock or OS access; compiles native and to
//! `wasm32-unknown-unknown`.

#![forbid(unsafe_code)]

pub mod archive;
pub mod history;

pub use archive::*;
pub use history::{validate_history_entry, HistoryEntry, TreeShape};

#[cfg(test)]
mod tests;
