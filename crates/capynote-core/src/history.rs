//! Pure parts of the note history that S2's git implementation will share.
//!
//! The bundle is untrusted, so before any checkout the tree shape is fixed: only `note.md`,
//! `doc.json` and `meta.json` at the root and flat regular blobs under `assets/`.

use crate::archive::is_archive_asset_name;

/// What a valid history tree entry represents, so callers can track required files and duplicates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HistoryEntry {
    Note,
    Doc,
    Meta,
    AssetsTree,
    Asset,
}

fn is_regular_blob(mode: &str, kind: &str, size: Option<u64>) -> bool {
    matches!(mode, "100644" | "100755") && kind == "blob" && size.is_some()
}

/// Validates one `git ls-tree -r -t -l` entry against the fixed history tree shape. `size` is
/// `None` for entries whose listing has no numeric blob size (`-` or a tree).
pub fn validate_history_entry(
    path: impl AsRef<[u8]>,
    mode: &str,
    kind: &str,
    size: Option<u64>,
) -> Result<HistoryEntry, String> {
    let bytes = path.as_ref();
    let path =
        std::str::from_utf8(bytes).map_err(|_| "historial inválido: ruta no UTF-8".to_string())?;
    match bytes {
        b"note.md" | b"doc.json" | b"meta.json" => {
            if !is_regular_blob(mode, kind, size) {
                return Err(format!(
                    "historial inválido: {path} no es un archivo regular"
                ));
            }
            Ok(match bytes {
                b"note.md" => HistoryEntry::Note,
                b"doc.json" => HistoryEntry::Doc,
                _ => HistoryEntry::Meta,
            })
        }
        b"assets" => {
            if mode != "040000" || kind != "tree" {
                return Err("historial inválido: assets no es un árbol válido".into());
            }
            Ok(HistoryEntry::AssetsTree)
        }
        _ if bytes.starts_with(b"assets/") => {
            if !is_regular_blob(mode, kind, size) {
                return Err(format!(
                    "historial inválido: {path} no es un archivo regular"
                ));
            }
            let name = path.strip_prefix("assets/").unwrap_or("");
            if !is_archive_asset_name(name) {
                return Err(format!(
                    "historial inválido: nombre de asset no permitido ({path})"
                ));
            }
            Ok(HistoryEntry::Asset)
        }
        _ => Err(format!("historial inválido: entrada no permitida ({path})")),
    }
}

/// Accumulates the fixed tree shape: unique `assets` tree and all three root note files.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct TreeShape {
    note: bool,
    doc: bool,
    meta: bool,
    assets: bool,
}

impl TreeShape {
    /// Validates one entry and updates the accumulated shape. A second `assets` tree is rejected.
    pub fn accept(
        &mut self,
        path: impl AsRef<[u8]>,
        mode: &str,
        kind: &str,
        size: Option<u64>,
    ) -> Result<HistoryEntry, String> {
        let entry = validate_history_entry(path, mode, kind, size)?;
        match entry {
            HistoryEntry::Note => self.note = true,
            HistoryEntry::Doc => self.doc = true,
            HistoryEntry::Meta => self.meta = true,
            HistoryEntry::AssetsTree => {
                if self.assets {
                    return Err("historial inválido: assets duplicado".into());
                }
                self.assets = true;
            }
            HistoryEntry::Asset => {}
        }
        Ok(entry)
    }

    /// Rejects a tree missing any of `note.md`, `doc.json` or `meta.json`.
    pub fn finish(&self) -> Result<(), String> {
        if !(self.note && self.doc && self.meta) {
            return Err("historial inválido: faltan archivos de la nota".into());
        }
        Ok(())
    }
}
