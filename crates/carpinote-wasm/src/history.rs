//! History extension point for the git core API that lands with S2. Today the bundle travels as
//! opaque bytes: the host keeps it untouched and reads it on demand by its zip entry index.
//! S2 adds checkpoint and restore functions beside this pass-through.

use crate::glue::{ensure_archive_budget, Ceilings};
use carpinote_core::bundle_bytes;

pub fn bundle_at(bytes: &[u8], entry_index: u32, ceilings: Ceilings) -> Result<Vec<u8>, String> {
    ensure_archive_budget(bytes, ceilings)?;
    bundle_bytes(bytes, entry_index as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_at_returns_errors_for_an_empty_note() {
        let error = bundle_at(
            b"",
            0,
            Ceilings {
                memory_budget: u64::MAX,
                max_buffer_bytes: u64::MAX,
            },
        )
        .unwrap_err();
        assert!(error.contains("vacía"), "{error}");
    }
}
