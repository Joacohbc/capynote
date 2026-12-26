# Escritorio

App de escritorio Tauri v2 para Linux, macOS y Windows con el editor de `packages/editor` montado en la webview.

- `src/app.ts`: glue de la UI: monta `NoteEditor` con `DesktopHost`, abre por argv (`take_pending_open`), evento `open-file` de macOS, diálogo o menú nativo, crea notas nuevas, guarda y guarda como, usa `modKey` (`Cmd` en macOS, `Ctrl` en el resto) y muestra avisos.
- `src/desktopHost.ts`: implementación de `NoteHost` basada en `invoke` con `features.history = true`, contrato anidado `bytes`/`system`/`history`, helpers planos y avisos de códecs; delega en los comandos Rust.
- `src/updateNotice.ts` y `src/discardDialog.ts`: aviso de una versión nueva y pregunta antes de perder cambios; `app.ts` solo los conecta.
- `src/main.ts`, `index.html`, `src/style.css`, `vite.config.js`: entrada y build Vite; `dist/` es el `frontendDist` de Tauri.
- `src-tauri/`: crate Tauri con apertura/guardado atómicos y verificación de versión `(mtime, hash)`, staging y borradores en `dirs::data_dir()/carpinote`, papelera del SO, comprobaciones de disco y memoria con las estimaciones del core, comandos `history_status`/`history_checkpoint`/`history_jump`/`history_export` sobre `carpinote-history`, diálogos de notas y medios, portapapeles de imagen, menú nativo de macOS, asociación `.carpi`, CSP con `'wasm-unsafe-eval'` y tabla de códecs por webview.

Comandos (dentro del devcontainer, desde la raíz):

```bash
cargo check -p carpinote-desktop
cargo test -p carpinote-desktop
pnpm --filter carpinote-desktop test
pnpm --filter carpinote-core-wasm build && cd apps/desktop && pnpm tauri dev
cd apps/desktop && pnpm tauri build --bundles appimage
```

Ver [`.docs/architecture.md`](../../.docs/architecture.md) §3 y [`.docs/dev-environment.md`](../../.docs/dev-environment.md).
