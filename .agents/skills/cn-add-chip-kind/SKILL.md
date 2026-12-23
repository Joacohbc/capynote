---
name: cn-add-chip-kind
description: Add a new attachment kind to carpinote notes (annotated image, Excalidraw diagram, Mermaid diagram, or similar) as an image chip with associated files, an editor that loads on demand, a regenerated preview, per-asset history, and offline/security guarantees. Use for roadmap points N2, N4, N5 and any later attachment kind.
---

# Add a chip kind

**Entry rule:** new content is an image chip (`.docs/format.md` §4 rule 4, `.docs/architecture.md` D5). `archivePath` points to the visible image (PNG or SVG); the source lives in associated `files` and a chip field. Never a new block type.

## Rules
- **Old readers:** show the image and keep the source (rules 2 and 3). Test the round trip through a reader that does not know the kind.
- **Limits:** one chip counts once; associated files add to the total size (rule 5). Add their extensions and MIME types to the core and the editor.
- **Preview:** always regenerated from the source on close; shown as `<img>` from a blob, never inline SVG.
- **Loading:** the editor for the kind loads with dynamic `import()` on first use; opening a note never loads it (the preview is stored).
- **History:** each edit is a per-asset checkpoint (trailer `Asset: <chip id>`).
- **Offline:** assets and fonts served from the build; no remote libraries, collaboration or embeds.
- **Untrusted sources:** cap embedded images, allow only `http`, `https` and `mailto` links, strict modes for renderers (`securityLevel: "strict"`, `htmlLabels: false` for Mermaid).
- **Agents:** `note.md` and exported prompts carry a readable text form of the source when one exists (Mermaid code).
- **Third-party:** record bundled packages and fonts in `.docs/third-party.md`.

## Steps
1. `cn-load-context` (attachments, format, security rows).
2. Tests first: chip round trip, old-reader round trip, preview regeneration, per-asset checkpoint, markdown output.
3. Implement the kind's editor, the chip fields and the associated files.
4. Update `.docs/format.md`, `.docs/context.md`, `.docs/security.md` and remove the point from `.docs/roadmap.md`.

## Verification
- `format-auditor`, `security-auditor`, `perf-gate` (bundle, load time, keystroke latency unchanged), offline test.
