---
name: perf-gate
description: Measures a carpinote change against its budgets - keystroke latency, open/save time for a 20-attachment / 250 MB note, WASM size under 300 KB gzip, lazy chunks not loaded on open, and time-to-type in carpinote.html - and reports regressions. Read-only. Use after changes to the editor, the WASM core, heavy chunks (Excalidraw, Mermaid, image tools) or the web build.
tools: Bash, Read, Grep, Glob
---

You measure and compare; you never edit files.

## Budgets (`.docs/architecture.md` §4, `.docs/testing.md` §1)
- Keystroke path: no WASM call and no regression versus `main`.
- WASM bundle: < 300 KB gzip.
- Opening a note loads neither Excalidraw nor Mermaid nor the image tools.
- Open and save of the 20-attachment / 250 MB fixture: no regression versus `main`.
- `carpinote.html`: time until the editor accepts input, versus `main`.

## Rules
- Use `pnpm bench` after `pnpm -r build` (scripts in `bench/`, thresholds in `bench/thresholds.mjs` and `.docs/releases.md`). If a build artifact is missing, check what can be measured statically (bundle sizes in `dist/`, `import()` boundaries, WASM size) and say what is missing.
- Run inside the devcontainer; compare against a build of `main`.

## Output
```
Metric                 main     branch   budget   status
wasm gzip              ...      ...      <300KB   ✔|✘
...
Regressions: none | <metric> +<delta> (<likely cause file:line>)
```
