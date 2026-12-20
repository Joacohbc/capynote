---
name: cn-load-context
description: Read the capynote documentation that governs the code you are about to touch, and only that. Maps an area (core zip/limits/compatibility, history, WASM bindings, editor model, NoteHost and hosts, attachments, security, performance) to the .docs/ sections, glossary terms, open roadmap decisions and action skills that apply. Use before planning or editing code, and from code-reviewer/doc-editor to find which docs a diff can make stale.
---

# Load the context for a change

Goal: before writing code, know the format rules, architectural boundaries and open decisions of the area you will touch, without reading all of `.docs/`.

## Steps

1. **Name the areas.** From the task or the files you expect to change, pick every matching row below.
2. **Read `AGENTS.md`** if it is not already in context.
3. **Read only the listed sections** of each area.
4. **Look up domain terms** in `.docs/context.md` and use those exact names in code (`chip`, `files`, `checkpoint`, `host`).
5. **Check `.docs/roadmap.md`:** an open decision under "Decisiones abiertas" that blocks the task means **stop and ask the user**; a backlog item the task finishes must be deleted at the end.
6. **Read the code you will change**, plus one existing example of the same kind to match its idiom. While the repo has no code, the reference implementation is capy (`crates/capy-note`, `app/src/notes`).

## Area → documents & action skills

| Area | Read |
| --- | --- |
| Zip, `doc.json`, `meta.json`, versions, limits (`crates/capynote-core`) | `.docs/format.md` §1–§5, `.docs/architecture.md` D2, D5, D7; skill `cn-change-format`; agent `format-auditor` |
| History, checkpoints, bundles, trailers | `.docs/format.md` §6, `.docs/architecture.md` D6, roadmap S2/N3; skill `cn-change-format` |
| WASM bindings (`crates/capynote-wasm`, `packages/core-wasm`) | `.docs/architecture.md` §2, §5, D3, D13; `.docs/code-conventions.md` §1–§2 |
| Editor model, markdown, DOM, paste, undo (`packages/editor`) | `.docs/architecture.md` §4, D2; `.docs/code-conventions.md` §3; `.docs/format.md` §5 |
| `NoteHost`, web/desktop/capy hosts (`apps/*`) | `.docs/architecture.md` §3, D4, D8; skill `cn-add-host-capability` |
| New attachment kinds (annotations, Excalidraw, Mermaid) | `.docs/format.md` §4, `.docs/architecture.md` D5, D10, roadmap N2/N4/N5; skill `cn-add-chip-kind` |
| Untrusted input, CSP, offline, file writes | `.docs/security.md`; agent `security-auditor` |
| Keystroke latency, load time, bundle size | `.docs/architecture.md` §4, `.docs/testing.md` §1 (Rendimiento); agent `perf-gate` |
| Tests | `.docs/testing.md` |
| Roadmap points and orchestration | `.docs/roadmap.md`, `.docs/architecture.md` D11; skill `cn-orchestrate` |

The same table tells `code-reviewer` and `doc-editor` which documents a change can make stale.

## Output

Report in 4–6 lines:
- the areas and `.docs/` files read;
- the rules that constrain this task (with doc references);
- open roadmap decisions that touch it;
- any contradiction between `.docs/` and code (the code wins; flag the doc for `doc-editor`).
