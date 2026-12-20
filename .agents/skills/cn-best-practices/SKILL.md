---
name: cn-best-practices
description: capynote stack standards (Rust core native + wasm32, wasm-bindgen, Svelte 5, Vite, pnpm, Tauri v2) and the dependency update protocol, including the heavy lazy-loaded packages (@excalidraw/excalidraw, mermaid). Use when upgrading dependencies, fixing CVEs/deprecations, or configuring compilers and linters.
argument-hint: "[audit|update|check] [optional package]"
---

# Stack best practices & dependency updates

Stack (from `.docs/architecture.md`): Rust workspace (`capynote-core`, `capynote-wasm`) built native and for `wasm32-unknown-unknown`; Svelte 5 + Vite with pnpm; Tauri v2 for desktop. Exact versions, lint and build commands land with S0 in `Cargo.toml`, `Cargo.lock`, `package.json` and `pnpm-lock.yaml`; read those files before acting and fill the commands below from them.

## 1. Standards
- Never lower compiler or linter strictness to make a build pass.
- Core: no dependency that fails to compile for `wasm32-unknown-unknown` or pulls a C toolchain (this is why zstd-sys is excluded, D7). Check with a `wasm32` build before adding any crate.
- WASM size budget < 300 KB gzip: every new crate in the core is measured.
- Frontend: Svelte 5 runes; heavy packages only through dynamic `import()`; no React outside the Excalidraw chunk.
- Run the lint, format and typecheck gate (defined in S0) before every commit.

## 2. Offline and size rules for heavy packages
- `@excalidraw/excalidraw` and `mermaid`: pinned in the lockfile, own chunk, assets/fonts copied into `dist/`, no CDN. After a bump, re-run the offline test and the bundle-size check (`perf-gate`).
- Record every bundled package and font with its license in `.docs/third-party.md`.

## 3. Update protocol
1. **Audit:** `cargo outdated` / `cargo audit` and `pnpm outdated` / `pnpm audit` inside the devcontainer.
2. **Scoped bumps:** patch/minor together, each major alone with its migration notes. Manifest and lockfile in the same commit.
3. **Breaking changes:** read the changelog; replace deprecated APIs instead of silencing warnings. Tauri, wasm-bindgen and Excalidraw bumps also need the CI matrix (Linux, macOS, Windows) green.
4. **Verify:** clean build, `test-runner`, `wasm-pack test --headless`, the offline test and `perf-gate`.
