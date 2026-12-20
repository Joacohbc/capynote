# Escritorio

DesktopHost Tauri v2 para Linux, macOS y Windows (backend de S6).

- `ui/desktopHost.js`: implementación de `NoteHost` basada en `invoke` con `features.history = true` y avisos de códecs; `ui/index.html` es el marcador hasta que la parte B monte el editor.
- `src-tauri/`: crate Tauri con apertura/guardado atómicos y verificación de versión `(mtime, hash)`, staging y borradores en `dirs::data_dir()/capynote`, papelera del SO, comprobaciones de disco y memoria con las estimaciones del core, comandos `history_status`/`history_checkpoint`/`history_jump`/`history_export` sobre `capynote-history`, diálogos, portapapeles de imagen, menú nativo de macOS, asociación `.capynote` y tabla de códecs por webview.

Comandos (dentro del devcontainer, desde la raíz):

```bash
cargo check -p capynote-desktop
cargo test -p capynote-desktop
pnpm --filter capynote-desktop test
cd apps/desktop && pnpm tauri build --bundles appimage
```

Ver [`.docs/architecture.md`](../../.docs/architecture.md) §3 y [`.docs/dev-environment.md`](../../.docs/dev-environment.md).
