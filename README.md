<div align="center">

<p>
  <img src="packages/editor/src/icons/app/notepadDark.svg" width="88" alt="carpinote (dark notepad)">
  &nbsp;
  <img src="packages/editor/src/icons/app/notepadOrange.svg" width="88" alt="carpinote (notepad with an orange)">
  &nbsp;
  <img src="packages/editor/src/icons/app/sheetBlue.svg" width="88" alt="carpinote (blue sheet)">
</p>

# carpinote

[![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)](#)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&logoColor=white)](#)
[![Tauri](https://img.shields.io/badge/Tauri_v2-24C8D8?logo=tauri&logoColor=white)](#)
[![Svelte](https://img.shields.io/badge/Svelte_5-FF3E00?logo=svelte&logoColor=white)](#)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue)](LICENSE)

**English** | [Español](README.es.md)

**A note editor that keeps text, images, video, audio, and version history in a single file. On the desktop, in the browser, and offline.**

[**Open it in your browser**](https://joacohbc.github.io/carpinote/) · [Download](https://github.com/Joacohbc/carpinote/releases/latest)

</div>

---

## What is carpinote?

`carpinote` edits `.carpi` notes: one zip file with your text and everything attached to it. There is no account and no server, and the editor makes no network requests once loaded; only the desktop app checks for new versions.

Use it to:
- **Write rich notes**: headings, lists, checklists, resizable tables, code, and links shown as chips with the logo of their site.
- **Keep the files inside the note**: paste or insert images, video, audio, and any other file. They travel with the note.
- **Annotate images**: arrows, rectangles, text, freehand, numbered points, pixelate, and crop. The note keeps the original, so edits can be undone later; apply them for good to remove it.
- **Draw diagrams**: built-in Excalidraw and Mermaid, and Mermaid diagrams can be converted to Excalidraw.
- **Go back in time**: the desktop app stores a version history inside the note, with a separate history per image.
- **Take it anywhere**: export to PDF or ZIP, or copy the note as Markdown with its files, ready to paste into an AI agent.
- **Make it yours**: light, dark, or system theme, custom colors, fonts, shortcuts, and six app icons. In English and Spanish.

The same editor is the notes panel of [capy](https://github.com/Joacohbc/capy), a terminal manager for AI coding agents.

---

## Installation

| System | How |
| --- | --- |
| **Browser** | Open [joacohbc.github.io/carpinote](https://joacohbc.github.io/carpinote/), or download `carpinote.html` and double-click it |
| **Linux** `x86_64` | Run the installer below, or download the `.AppImage`, `.deb`, or `.rpm` |
| **macOS** (universal) | Download the `.dmg` and drag `carpinote.app` to Applications, or unzip the `.zip` and double-click it |
| **Windows** | Run the `-setup.exe` installer, or double-click the `-portable.exe`, which needs no installation |

All downloads are in [GitHub Releases](https://github.com/Joacohbc/carpinote/releases/latest).

```bash
curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh
```

The installer downloads the latest release, verifies its `sha256`, installs `carpinote` into `~/.local/bin`, and creates a menu entry that opens `.carpi` files. Re-run it to update. It never runs `sudo`; if something is missing, it prints the exact `apt`, `dnf`, or `pacman` command (`... | sh -s -- --check` only checks dependencies).

> The first time, macOS and Windows warn that they do not know the developer. On macOS, go to System Settings → Privacy & Security → "Open Anyway". On Windows, choose "More info" → "Run anyway". The portable version does not associate `.carpi` files.

<details>
<summary><b>Installer options and uninstall (Linux)</b></summary>

- `CARPINOTE_VERSION=vX.Y.Z` installs a specific release and `CARPINOTE_BIN_DIR` changes the folder.
- The AppImage needs FUSE 2. Without it, run carpinote with `APPIMAGE_EXTRACT_AND_RUN=1`.

```bash
# Uninstall (keeps drafts and settings)
sh ~/.local/share/carpinote/uninstall.sh

# Full removal: closes carpinote and deletes drafts and settings (your saved notes are untouched)
sh ~/.local/share/carpinote/uninstall.sh --stop --purge
```

</details>

### Desktop or browser?

| | Desktop | Browser |
| --- | --- | --- |
| Edit, annotate, draw, and export to PDF or ZIP | Yes | Yes |
| Save over the same file | Yes | Chrome and Edge, from the site; otherwise it downloads a copy |
| Version history | Yes | No, but it is kept intact when saving |
| Copy the note with its files as a folder | Yes | No |
| Works offline | Yes | Yes, after the first visit, or with `carpinote.html` |

---

## Quick Start

```bash
carpinote                  # new note
carpinote note.carpi       # open a note
```

1. **Write**: use the toolbar or the shortcuts below for headings, lists, tables, and code.
2. **Add files**: paste an image or insert a file. Hover over an image to copy, open, or annotate it.
3. **Save**: press `Ctrl+S`. The desktop app also keeps a draft, so unsaved work survives a crash.
4. **Share**: export to PDF or ZIP from the action bar, or press `Ctrl+Shift+C` on the desktop to copy the note as Markdown with the paths of its files.

> carpinote was called capynote until v0.1.15. Your `.capynote` notes still open and save as they are, and the desktop app keeps your drafts and settings.

A `.carpi` file is a regular zip: open it with any tool and read `note.md`, even without carpinote.

---

## Essential Shortcuts

On macOS, use `Cmd` instead of `Ctrl`. All of them can be changed in Preferences.

| Shortcut | Action |
| --- | --- |
| `Ctrl+N` / `Ctrl+O` | New note / open |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / save as |
| `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Alt+Shift+5` | Bold / italic / underline / strikethrough |
| `Ctrl+E` / `Ctrl+\` | Code / clear formatting |
| `Ctrl+K` | Add or edit a link |
| `Ctrl+Alt+1..6` / `Ctrl+Alt+0` | Heading / paragraph |
| `Ctrl+Shift+7` / `Ctrl+Shift+8` / `Ctrl+Shift+9` | Numbered / bulleted / check list |
| `Ctrl+]` / `Ctrl+[` | Indent / outdent |
| `Ctrl+Shift+V` | Paste without formatting |
| `Ctrl+Shift+C` | Copy as Markdown with files (desktop) |

---

## Development

Builds and tests run inside the devcontainer, so no toolchains are installed on the host. Setup is in [`.docs/dev-environment.md`](.docs/dev-environment.md) (Spanish).

```bash
pnpm install
pnpm build && pnpm test                                 # web app and frontend tests
cargo test --workspace                                  # Rust tests
pnpm --filter carpinote-web dev                         # web app on port 5173
cd apps/desktop && pnpm tauri dev                       # desktop app
cd apps/desktop && pnpm tauri build --bundles appimage  # Linux package
```

<details>
<summary><b>Repository layout</b></summary>

| Path | Contents |
| --- | --- |
| `crates/carpinote-core` | The `.carpi` format in pure Rust, native and WebAssembly |
| `crates/carpinote-history` | Version history (native only) |
| `crates/carpinote-wasm`, `packages/core-wasm` | WebAssembly bindings for JavaScript |
| `packages/editor` | Reusable Svelte 5 editor |
| `apps/web` | Static site, PWA, and single-file `carpinote.html` |
| `apps/desktop` | Tauri v2 desktop app |
| `bench/` | Performance budgets |
| `.docs/` | Technical documentation (Spanish) |
| `.agents/` | AI agent skills and subagents |

</details>

---

## Documentation

- [**`.docs/format.md`**](.docs/format.md) — The `.carpi` file format and its compatibility rules.
- [**`.docs/architecture.md`**](.docs/architecture.md) — Modules, hosts, and design decisions.
- [**`.docs/`**](.docs/) — Product, design, security, testing, and releases (Spanish).
- [**`.docs/third-party.md`**](.docs/third-party.md) — Bundled icons, libraries, and their licenses.
- [**`AGENTS.md`**](AGENTS.md) — Guidelines for AI coding agents working on this repo.

## License

[MIT](LICENSE)
