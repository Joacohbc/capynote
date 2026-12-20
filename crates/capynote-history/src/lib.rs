//! Native-only, in-memory note history: git objects, pack/bundle v2 import and export,
//! checkpoints, jumps, trimming and trailers built on the gitoxide crates.
//!
//! The crate is pure in memory (no filesystem, clock, process or OS access): hosts pass bytes and
//! clock values in and get bytes back. It is not compiled for `wasm32`; the web build keeps
//! `history.bundle` as opaque bytes and preserves it untouched on save.

#![forbid(unsafe_code)]

#[cfg(target_arch = "wasm32")]
compile_error!("capynote-history solo existe en hosts nativos; el build web no compila historial");

mod bundle;
mod objects;
mod pack;
mod repo;
mod trailers;
#[cfg(test)]
mod tests;

pub use bundle::{history_needs, HistoryNeeds};
pub use gix_hash::ObjectId;
pub use gix_object::Kind as ObjectKind;
pub use pack::ExportStats;
pub use repo::{
    checkpoint, export_bundle, export_bundle_with_stats, format_commit_message, import_bundle, jump,
    status, trim, CheckpointAsset, CheckpointFiles, Commit, JumpedFiles, Repository, Status,
};
pub use trailers::{format_trailers, format_message, parse_trailers, Trailer};

/// Maximum checkpoints kept in a note (the newest ones).
pub const MAX_COMMITS: usize = 80;
/// Warning threshold for `history.bundle`, shared with `capynote-core`; history only warns.
pub use capynote_core::MAX_HISTORY_BUNDLE_BYTES;
/// Hard safety caps for the untrusted bundle reader.
pub const MAX_HISTORY_OBJECTS: usize = 20_000;
pub const MAX_HISTORY_UNCOMPRESSED_BYTES: u64 = 512 * 1024 * 1024;
pub const MAX_DELTA_DEPTH: usize = 50;
