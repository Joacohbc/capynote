# AGENTS.md — capynote

capynote is a `.capynote` note editor (rich text, tables, images, video, audio and version history in one zip). One codebase ships as a Tauri v2 desktop app (Linux, macOS, Windows), a serverless static web app / single `capynote.html`, and a reusable package that capy embeds.
Stack: Rust core compiled native and to WASM (`wasm-bindgen`), Svelte 5 editor, thin hosts per environment.

This file holds the rules an agent must follow. Detailed documentation lives in `.docs/` (Spanish); the domain vocabulary is in `.docs/context.md`.

**Status: design only, no code yet.** Work follows `.docs/roadmap.md` point by point (C1, S0–S8, N1–N5).

## Where to look

| Need | Read |
| --- | --- |
| Purpose, actors, flows | `.docs/product.md` |
| Zip layout, versions, limits, compatibility rules, history | `.docs/format.md` |
| Modules, `NoteHost`, cross-cutting rules, decisions D1–Dn | `.docs/architecture.md` |
| Layers, Rust/JS rules, naming, languages, commits | `.docs/code-conventions.md` |
| Test strategy per area | `.docs/testing.md` |
| Untrusted input, network, file safety | `.docs/security.md` |
| Domain vocabulary | `.docs/context.md` |
| Pending work, open decisions | `.docs/roadmap.md` |

## Commands

There is no build yet. S0 adds the devcontainer, the Cargo + pnpm workspace, `.docs/dev-environment.md` and the `cn-run-local` skill, and replaces this section with the real commands. Until then:

- Never install toolchains on the host and never call `docker` directly; everything will run through `devcontainer-cli`.
- macOS and Windows are verified in CI only.

## Architecture in five lines

- `crates/capynote-core` owns the file: zip, limits, compatibility rules and git history, in pure Rust with no fs/OS access; it compiles native and to `wasm32-unknown-unknown`.
- `packages/editor` owns the document model, `doc.json ↔ note.md`, DOM and editing in JS: whatever runs on every keystroke stays in JS.
- The editor talks to its environment only through `NoteHost`; hosts (web, desktop, capy) just move bytes and add `actions`.
- The format always runs in WASM, on desktop too; binaries cross as `Uint8Array`/`Blob`, never base64 or JSON.
- Heavy pieces (WASM, Excalidraw, Mermaid, image processing) load on first use; nothing touches the network after load.

## MUST

- **Format compatibility:** every format change keeps the five rules of `.docs/format.md` §4 (future version → read-only, unknown block/chip/meta fields preserved, associated `files` preserved, new features as image chips, limits per chip) and tests them. Skill `cn-change-format`.
- **Stable output:** same input + same clock → same bytes; golden tests inject a fixed clock. capy and capynote must stay byte-identical on capy's fixtures.
- **Limits:** defined once in the core and read in JS through `limits()`; never copy a limit into JS.
- **No new block types:** new content (annotated images, diagrams) is an image chip with associated files.
- **Core purity:** `capynote-core` never uses `std::fs`, network, `umask`, `/tmp`, `XDG_*` or hardcoded `/` separators; CI builds it for `wasm32-unknown-unknown`.
- **Host boundary:** the editor never imports Tauri, capy or browser file APIs directly; a new capability goes through `NoteHost` in every host. Skill `cn-add-host-capability`.
- **Untrusted input:** zips, bundles, SVG, `.excalidraw` and pasted content follow `.docs/security.md`; SVG is always shown as `<img>` from a blob.
- **Offline:** CSP allows no external origin; Excalidraw fonts/assets are served from the build (`EXCALIDRAW_ASSET_PATH`).
- **i18n:** every visible string goes through `t("Spanish literal")` with its English entry in the same change.
- **Design:** styles use `--cn-*` variables with defaults; no hardcoded colors.
- **Third-party:** anything copied, bundled or adapted (including from capy) is recorded in `.docs/third-party.md` with its license.
- **Tests:** every bug fix ships with a test that reproduces it; new logic goes where it can be unit-tested.
- **Docs:** update the affected `.docs/` file and `.docs/context.md` in the same change, record new structural decisions as a `Dn` row in `.docs/architecture.md`, and delete finished items from `.docs/roadmap.md`.
- **Orchestration:** each roadmap point is orchestrated by Claude Opus 5.5 and implemented by DeepSeek V4.1 Flash through `opencode`. Skill `cn-orchestrate`.

## NEVER

- Write a note whose version is newer than the code supports.
- Drop a field, block, chip or file the code does not understand.
- Put format logic in a host, or host/OS logic in the core.
- Pass binary data as base64 or JSON between JS and WASM or over IPC.
- Render raw SVG or HTML from a note or a paste inline in the DOM.
- Make any network request after load, or load fonts/assets from a CDN.
- Hardcode colors or user-facing strings.
- Commit personal data, author machine paths or references to private repositories: the repo is public.
- Commit generated files: `target/`, `node_modules/`, `dist/`, `pkg/`, `.docs/wayfinder/`.

## Languages

- Code, identifiers, comments, logs, commits, `AGENTS.md`, skills, subagents: **English**.
- Error messages returned from Rust to the UI: **Spanish**.
- `.docs/*.md`, `README.md`, conversation: **Spanish** (standard neutral Spanish; no voseo or regionalisms).
- Commits follow Conventional Commits with a scope (`feat(core):`, `fix(editor):`, `feat(web):`, `feat(desktop):`, `docs:`, `ci:`) and explain the *why*.

## Skills (`.agents/skills/`)

| Skill | Use when |
| --- | --- |
| `cn-load-context` | Starting any task: maps the area you touch to the docs and skill to read |
| `cn-orchestrate` | Running a roadmap point: Opus prepares, launches DeepSeek, audits, corrects and delivers |
| `cn-task` | `plan` / `approve` / `review` / `finish` workflow for any feature, fix or refactor |
| `cn-fix` | Small, localized surgical fix; escalates to `/cn-task plan` if larger |
| `cn-explain` | Read-only explanation of a flow, module or diff with Mermaid diagrams |
| `cn-validate-idea` | Critically validate a product or technical idea against `.docs/` |
| `cn-big-plan` | Multi-step initiative as a DAG of slices (stacked PRs + parallel worktrees) |
| `cn-compress` | Deduplicate and shrink `.docs/`, `AGENTS.md` and skills |
| `cn-best-practices` | Rust/WASM/Svelte standards and dependency updates |
| `cn-change-format` | Touching the zip, `doc.json`, chips, limits, versions or history |
| `cn-add-host-capability` | Adding or changing a `NoteHost` capability across web, desktop and capy |
| `cn-add-chip-kind` | Adding a new attachment kind (annotated image, diagram, Mermaid…) |

## Subagents (`.agents/agents/`)

| Agent | Use when |
| --- | --- |
| `test-runner` | Running the Rust, WASM and frontend suites and reporting pass/fail |
| `code-reviewer` | Reviewing a diff against the approved SPEC, these rules and `.docs/` |
| `format-auditor` | A diff touches the format: checks the compatibility rules, golden output and limits |
| `security-auditor` | A diff touches zip/bundle parsing, SVG, `.excalidraw`, pastes, CSP or file writes |
| `perf-gate` | A diff can affect keystroke latency, open/save time or bundle size |
| `doc-editor` | Syncing `.docs/`, `context.md`, `README.md` and `AGENTS.md` with the code |

## Workflow

- Roadmap point: `/cn-orchestrate <point>` (wraps `/cn-task` phases with DeepSeek as implementer)
- Standard task: `/cn-task plan` → `/cn-task approve` → `/cn-task review` → `/cn-task finish`
- Small surgical fix: `/cn-fix`
- Multi-step / parallel initiative: `/cn-big-plan`
- Discovery & comprehension: `/cn-validate-idea`, `/cn-explain`
- Doc deduplication: `/cn-compress`; dependencies: `/cn-best-practices`
