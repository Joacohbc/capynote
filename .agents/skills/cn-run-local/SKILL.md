---
name: cn-run-local
description: Build, test, lint and check carpinote inside the devcontainer — frontend tests (Vitest via pnpm), Rust tests, clippy, the wasm32 core check and builds — using devcontainer-cli, with troubleshooting for the toolchain and wasm32 target.
---

# Run commands locally

## Rules

- Never install toolchains on the host and never call `docker` directly. Everything runs through `devcontainer-cli` inside the devcontainer.
- The repo is mounted at `/workspaces/capynote` inside the container, not at the host path. The devcontainer mounts only the main checkout; work on a branch of the main checkout.
- Run every command with:

```bash
devcontainer-cli agent exec -w -- bash -lc 'builtin cd /workspaces/capynote && <command>'
```

## Commands

| Goal | Command |
| --- | --- |
| Container missing | `devcontainer-cli agent create --modules rust,nodejs,pnpm,c-cpp --script .devcontainer-scripts/tauri-deps.sh:build` |
| Frontend deps | `pnpm install` (root) |
| Frontend tests | `pnpm test` (one test: `pnpm --filter carpinote-editor exec vitest run src/imports.test.js`) |
| Frontend lint | `pnpm lint` |
| Frontend types | `pnpm typecheck` |
| Frontend build | `pnpm build` |
| Rust tests | `cargo test --workspace` (one crate: `cargo test -p carpinote-core`) |
| Rust clippy | `cargo clippy --workspace --all-targets -- -D warnings` |
| Core WASM check | `cargo check -p carpinote-core --target wasm32-unknown-unknown` |
| Full build | `pnpm build && cargo build --workspace` |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `error: component 'rust-std' for target 'wasm32-unknown-unknown' is not installed` | `rust-toolchain.toml` pins stable with the wasm32 target and clippy/rustfmt; let rustup sync it (`rustup show`) or run `rustup target add wasm32-unknown-unknown` inside the container only. |
| `pnpm` reports a different version | The container provides pnpm; do not install another copy on the host or inside the workspace. |
| `cargo` tries to use a toolchain outside the container | Re-run the command through `devcontainer-cli agent exec`; nothing runs on the host. |

Details: `.docs/dev-environment.md`, `.docs/testing.md`.
