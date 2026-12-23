//! Native-only, in-memory note history: git objects, pack/bundle v2 import and export,
//! checkpoints, jumps, trimming and trailers built on the gitoxide crates.
//!
//! The crate is pure in memory (no filesystem, clock, process or OS access): hosts pass bytes and
//! clock values in and get bytes back. It is not compiled for `wasm32`; the web build keeps
//! `history.bundle` as opaque bytes and preserves it untouched on save.

#![forbid(unsafe_code)]

#[cfg(target_arch = "wasm32")]
compile_error!("carpinote-history solo existe en hosts nativos; el build web no compila historial");

mod bundle;
mod objects;
mod pack;
mod repo;
#[cfg(test)]
mod tests;
mod trailers;

pub use bundle::{history_needs, history_needs_with_budget, HistoryNeeds};
pub use gix_hash::ObjectId;
pub use gix_object::Kind as ObjectKind;
pub use pack::ExportStats;
pub use repo::{
    blob_oid, checkpoint, checkpoint_prepared, checkpoint_prepared_with_trailers,
    checkpoint_with_trailers, export_bundle, export_bundle_with_stats, format_commit_message,
    import_bundle, jump, jump_with, read_checkpoint_assets, read_checkpoint_doc, status, trim,
    CheckpointAsset, CheckpointFiles, Commit, JumpedAssetSummary, JumpedFiles, JumpedSummary,
    PreparedCheckpoint, PreparedCheckpointAsset, Repository, Status,
};
pub use trailers::{format_message, format_trailers, parse_trailers, Trailer};

/// Maximum checkpoints kept in a note (the newest ones).
pub const MAX_COMMITS: usize = 80;
/// Warning threshold for `history.bundle`, shared with `carpinote-core`; history only warns.
pub use carpinote_core::MAX_HISTORY_BUNDLE_BYTES;
/// Warning thresholds for the bundle reader; only the host memory budget blocks (device safety).
pub const MAX_HISTORY_OBJECTS: usize = 20_000;
pub const MAX_HISTORY_UNCOMPRESSED_BYTES: u64 = 512 * 1024 * 1024;
pub const MAX_DELTA_DEPTH: usize = 50;

/// Fixed memory cost accounted per decoded object (HashMap entry, two heap allocations, scan and
/// decode metadata). Used both for `HistoryNeeds.bytes` and to bound the object count by budget.
pub const OBJECT_OVERHEAD_BYTES: u64 = 384;

/// Derives the object-count ceiling from the host memory budget using the fixed per-object cost
/// instead of rejecting legitimate notes with a fixed object count.
pub(crate) fn max_objects_for_budget(budget: u64) -> usize {
    usize::try_from(budget / OBJECT_OVERHEAD_BYTES).unwrap_or(usize::MAX)
}
