# AGENTS.md — carpinote

carpinote is a `.carpi` note editor (rich text, tables, images, video, audio and version history in one zip). One codebase ships as a Tauri v2 desktop app (Linux, macOS, Windows), a serverless static web app / single `carpinote.html`, and a reusable package that capy embeds.
Stack: Rust core compiled native and to WASM (`wasm-bindgen`), Svelte 5 editor, thin hosts per environment.

This file holds the rules an agent must follow. Detailed documentation lives in `.docs/` (Spanish); the domain vocabulary is in `.docs/context.md`.

**Status: workspace ready (S0); `crates/carpinote-core` implements the in-memory `.carpi` archive layer, limits and the history tree shape rule (S1); `crates/carpinote-history` implements native-only git history on the gix crates (S2); `crates/carpinote-wasm` and `packages/core-wasm` expose the core to JS as an ES module (S3); `packages/editor` is the reusable Svelte 5 note editor with `NoteHost`, pure JS model/editing modules, `--cn-*` theme and `es`/`en` i18n (S4); `apps/web` implements the WebHost, the static PWA and the self-contained `carpinote.html` (S5); `apps/desktop` mounts the editor in a Tauri v2 app with `DesktopHost` (S6); `.github/workflows/` holds the CI, release, Pages and bench workflows and `bench/` the lightweight performance scripts (S7).** Work follows `.docs/roadmap.md` point by point (N12 is the only one left). capy consumes this repo at the full commit SHA in its `.capynote-rev`.

## Where to look

| Need | Read |
| --- | --- |
| Purpose, actors, flows | `.docs/product.md` |
| Zip layout, versions, limits, compatibility rules, history | `.docs/format.md` |
| Modules, `NoteHost`, cross-cutting rules, decisions D1–Dn | `.docs/architecture.md` |
| Design tokens `--cn-*` and editor styles | `.docs/design.md` |
| i18n `t()`/`tn()`, `en` dictionary and host `t` override | `.docs/i18n.md` |
| Layers, Rust/JS rules, naming, languages, commits | `.docs/code-conventions.md` |
| Test strategy per area | `.docs/testing.md` |
| Untrusted input, network, file safety | `.docs/security.md` |
| CI, releases, Pages and bench budgets | `.docs/releases.md` |
| Devcontainer, modules, commands, troubleshooting | `.docs/dev-environment.md` |
| Code and dependencies from capy or third parties, licenses | `.docs/third-party.md` |
| Domain vocabulary | `.docs/context.md` |
| Pending work, open decisions | `.docs/roadmap.md` |

## Commands

Never install toolchains on the host and never call `docker` directly. Everything runs in the devcontainer, where the repo is mounted at `/workspaces/capynote`:

```bash
devcontainer-cli agent exec -w -- bash -lc 'builtin cd /workspaces/capynote && <command>'
```

| Task | Command |
| --- | --- |
| Frontend deps | `pnpm install` (root) |
| Frontend tests | `pnpm test` (one file: `pnpm --filter carpinote-editor exec vitest run src/imports.test.js`) |
| Frontend lint | `pnpm lint` (ESLint `no-undef` and `no-unused-vars` over the TypeScript and Svelte sources of editor, web and desktop UI + imports test) |
| Frontend types | `pnpm typecheck` (`svelte-check` and `tsc`; needs the WASM built) |
| Frontend build | `pnpm build` (includes `apps/web`: static PWA in `apps/web/dist/` and `apps/web/dist/carpinote.html`; reports raw/gzip sizes) |
| Web app dev | `pnpm --filter carpinote-web dev` (forward port 5173 with `devcontainer-cli access forward 5173`) |
| Web app build | `pnpm --filter carpinote-web build` |
| Web app preview | `pnpm --filter carpinote-web preview` (serves `apps/web/dist/`; forward port 4173) |
| Offline browser test | `pnpm --filter carpinote-web test:offline` (after the web build; needs Chrome, skipped locally without it) |
| WASM bindings build | `pnpm --filter carpinote-core-wasm build` (cargo wasm32 release + `wasm-bindgen --target web` + `wasm-opt -Oz` when binaryen 134+ is available; reports raw/gzip size) |
| WASM bindings tests | `pnpm --filter carpinote-core-wasm test` (after build; loads the wasm in Node) |
| Desktop crate check/tests | `cargo check -p carpinote-desktop` / `cargo test -p carpinote-desktop` |
| DesktopHost/UI tests | `pnpm --filter carpinote-desktop test` (Vitest, mocked `invoke`; UI test needs WASM built) |
| Desktop dev | `pnpm --filter carpinote-core-wasm build && cd apps/desktop && pnpm tauri dev` (inside the devcontainer, with a display or Xvfb) |
| Desktop Linux bundle | `cd apps/desktop && pnpm tauri build --bundles appimage` (inside the devcontainer) |
| wasm-bindgen CLI (container only) | `cargo install wasm-bindgen-cli --version 0.2.130 --locked` |
| Rust tests | `cargo test --workspace` (one crate: `cargo test -p carpinote-core`, `cargo test -p carpinote-history`, `cargo test -p carpinote-wasm` or `cargo test -p carpinote-desktop`; history git-CLI tests skip with a message if git is missing) |
| Rust clippy | `cargo clippy --workspace --all-targets -- -D warnings` (format: `cargo fmt --all --check`) |
| Core WASM check | `cargo check -p carpinote-core --target wasm32-unknown-unknown` |
| WASM dependency check | `cargo tree -p carpinote-wasm --target wasm32-unknown-unknown` (must not contain `gix-*`) |
| Full build | `pnpm build && cargo build --workspace` |
| Bench budgets | `pnpm bench` (after `pnpm -r build`; scripts in `bench/`, thresholds in `.docs/releases.md`) |
| Workflow validation | actionlint or YAML parse on `.github/workflows/*.yml` inside the devcontainer (CI, Release, Pages and Bench run in the public GitHub repo) |

macOS and Windows are verified in CI only. Skill `cn-run-local` wraps these commands.

## Architecture in five lines

- `crates/carpinote-core` owns the file: zip, limits, compatibility rules and history tree shape in pure Rust with no fs/OS access, native and `wasm32-unknown-unknown`; `crates/carpinote-history` owns native-only git history on `gix-object`, `gix-pack`, `gix-hash` and `gix-zlib` and never compiles for wasm32.
- `packages/editor` owns the document model, `doc.json ↔ note.md`, DOM and editing in JS: whatever runs on every keystroke stays in JS. `NoteEditor.svelte` splits into `Editor`, `Toolbar`, `Subbar`, `ChipView`, `HistoryPanel` (rendered only when `features.history`) and `WarningsDialog`, with logic in pure `.ts` modules. Paste parses untrusted HTML in an inert document; links are normalized to `http:`, `https:` and `mailto:` and opened through the host. `NoteEditor` exposes `onDirtyChange`, `saveNow`, `insertFiles`, `isDirty` and `isDisposed`; hosts may provide `preferences`, `drafts`, `system.openUrl`, `system.lang`, `system.defaultFilename` and `system.exportSelection`.
- The editor talks to its environment only through `NoteHost`; hosts (web, desktop, capy) just move bytes and add `actions`. `host.features.history` controls whether history UI exists at all; checkpoints send asset descriptors (`name`, `stagedName`) only and let the host reuse staging. `apps/desktop` is the Tauri v2 DesktopHost: `src/app.ts` mounts `NoteEditor` with `src/desktopHost.ts` (invoke commands, `features.history = true`, codec notices, native menu/shortcuts, red discard confirmation on dirty state, stable per-path draft tokens, system locale), the format stays in WASM and native history uses `carpinote-history` with untrusted-bundle budgets.
- The format always runs in WASM, on desktop too; history exists only in native hosts and the web build keeps `history.bundle` as untouched opaque bytes. Binaries cross as `Uint8Array`/`Blob`, never base64 or JSON (the only base64 is the build artifact inside `carpinote.html`, decoded to `Uint8Array` before `init`).
- Heavy pieces (WASM, Excalidraw, Mermaid, image processing) load on first use; nothing touches the network after load.

## MUST

- **Format compatibility:** every format change keeps the five rules of `.docs/format.md` §4 (future version → read-only, unknown block/chip/meta fields preserved, associated `files` preserved, new features as image chips, warnings never block and only device-safety checks block) and tests them. Skill `cn-change-format`.
- **Stable output:** same input + same clock → same bytes; golden tests inject a fixed clock. capy and carpinote must stay byte-identical on capy's fixtures.
- **Limits:** warning thresholds defined once in the core and read in JS through `limits()`; never copy a threshold into JS. Notes have no enforced limits; only device-safety checks block (unsafe paths, duplicates, insufficient free disk space, lying zip headers, writing over a newer version).
- **No new block types:** new content (annotated images, diagrams) is an image chip with associated files. Link chips are the only exception: a text run with `link` and `linkChip` (D41).
- **Core purity:** `carpinote-core` never uses `std::fs`, network, `umask`, `/tmp`, `XDG_*` or hardcoded `/` separators; CI builds it for `wasm32-unknown-unknown`. `carpinote-history` is equally in-memory (bytes in/out), not compiled for `wasm32`, and `carpinote-wasm` never depends on it or on any `gix-*` crate.
- **Host boundary:** the editor never imports Tauri, capy or browser file APIs directly; a new capability goes through `NoteHost` in every host. Skill `cn-add-host-capability`. DesktopHost methods and raw binary IPC are documented in `.docs/architecture.md` §3; desktop writes are atomic with expected-version checks, dialogs/clipboard go through Rust-only plugins and the Tauri capability stays minimal (`core:event:default`).
- **Untrusted input:** zips, bundles, SVG, `.excalidraw` and pasted content follow `.docs/security.md`; SVG is always shown as `<img>` from a blob. Pasted HTML is parsed in an inert document (`DOMParser`/`createHTMLDocument`), never assigned to a live-document element, and link targets only allow `http:`, `https:` and `mailto:` (unsafe schemes drop the link and keep the text).
- **Offline:** CSP allows no external origin; Excalidraw fonts/assets are served from the build (`EXCALIDRAW_ASSET_PATH`).
- **Imports:** TypeScript and Svelte files of the editor, the web and the desktop UI, and their tests, import with `@/absolute/path.ts`, always with the extension (each package resolves `@/` to its own sources through `packageAlias`), never `./` or `../`; `imports.test.js` checks it. The one exception is the glob of `icons.ts`, where Vite does not resolve `@/`. Every icon is an `.svg` file in `packages/editor/src/icons/`, never a path in the code. Only files that Node runs without a bundler (`packages/core-wasm`, `packages/editor/vite`, `apps/web/e2e`, `bench`, configs) use relative paths.
- **TypeScript:** the editor, `core-wasm`, the web and the desktop UI are strict TypeScript without `any`; tests, scripts, `vite/`, `e2e` and `bench` stay in JavaScript. Data from outside (note JSON, IPC, preferences) enters as `unknown`.
- **i18n:** every visible string goes through `t("Spanish literal")` with its English entry in the same change. Translations live only in `packages/editor/src/locales/` (`apps/desktop/src-tauri/src/locale.rs` for the native menu and dialogs), never inside the code that uses them; `translations.test.js` fails on missing or unused entries. `HistoryPanel` uses the host `t`/`lang` (no separate `getLang`), the default filename comes from `host.system.defaultFilename` or `t("sin-titulo.carpi")`, and the web/desktop entries follow the language preference (or the system locale) with `followLanguage`. Every message returned by Rust also needs its entry in `locales/messages.en.ts`.
- **Design:** styles use `--cn-*` variables with defaults; no hardcoded colors.
- **Third-party:** anything copied, bundled or adapted (including from capy) is recorded in `.docs/third-party.md` with its license.
- **Tests:** every bug fix ships with a test that reproduces it; new logic goes where it can be unit-tested.
- **Docs:** update the affected `.docs/` file and `.docs/context.md` in the same change, record new structural decisions as a `Dn` row in `.docs/architecture.md`, and delete finished items from `.docs/roadmap.md`.

## NEVER

- Write a note whose version is newer than the code supports.
- Drop a field, block, chip or file the code does not understand.
- Put format logic in a host, or host/OS logic in the core.
- Add history functions to `carpinote-wasm` or pull `gix-*` into the web/WASM build; the web build keeps `history.bundle` opaque.
- Pass binary data as base64 or JSON between JS and WASM or over IPC.
- Render raw SVG or HTML from a note or a paste inline in the DOM.
- Make any network request after load, or load fonts/assets from a CDN.
- Hardcode colors or user-facing strings.
- Commit personal data, author machine paths or references to private repositories: the repo is public.
- Commit generated files: `target/`, `node_modules/`, `dist/`, `pkg/`, `.scratch/`, `.docs/wayfinder/`. Throwaway work (spikes, captures, one-off scripts) goes in `.scratch/`, never in `target/` or `.docs/`.

## Languages

- Code, identifiers, comments, logs, commits, `AGENTS.md`, skills, subagents: **English**.
- Error messages returned from Rust to the UI: **Spanish**.
- `README.md`: **English**, with its Spanish version in `README.es.md`; change both together.
- `.docs/*.md`, `README.es.md`, conversation: **Spanish** (standard neutral Spanish; no voseo or regionalisms).
- Commits follow Conventional Commits with a scope (`feat(core):`, `fix(editor):`, `feat(web):`, `feat(desktop):`, `docs:`, `ci:`) and explain the *why*.

## Skills (`.agents/skills/`)

| Skill | Use when |
| --- | --- |
| `cn-load-context` | Starting any task: maps the area you touch to the docs and skill to read |
| `cn-task` | `plan` / `approve` / `review` / `finish` workflow for any feature, fix or refactor |
| `cn-fix` | Small, localized surgical fix; escalates to `/cn-task plan` if larger |
| `cn-explain` | Read-only explanation of a flow, module or diff with Mermaid diagrams |
| `cn-validate-idea` | Critically validate a product or technical idea against `.docs/` |
| `cn-big-plan` | Multi-step initiative as a DAG of slices (stacked PRs + parallel slices) |
| `cn-compress` | Deduplicate and shrink `.docs/`, `AGENTS.md` and skills |
| `cn-run-local` | Build, test, lint and check carpinote inside the devcontainer |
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
| `doc-editor` | Syncing `.docs/`, `context.md`, both READMEs and `AGENTS.md` with the code |

## Workflow

- Roadmap point or standard task: `/cn-task plan` → `/cn-task approve` → `/cn-task review` → `/cn-task finish`
- Small surgical fix: `/cn-fix`
- Multi-step / parallel initiative: `/cn-big-plan`
- Discovery & comprehension: `/cn-validate-idea`, `/cn-explain`
- Doc deduplication: `/cn-compress`; dependencies: `/cn-best-practices`
