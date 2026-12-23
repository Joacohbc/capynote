# Web

App estática de carpinote: WebHost (`src/lib/`), app Svelte 5 (`src/App.svelte`), PWA y `carpinote.html` autocontenido.

```bash
pnpm --filter carpinote-web dev      # desarrollo en 127.0.0.1:5173
pnpm --filter carpinote-web build    # genera dist/ (sitio + PWA) y dist/carpinote.html
pnpm --filter carpinote-web preview  # sirve dist/ en 127.0.0.1:4173
pnpm --filter carpinote-web test     # requiere el build anterior
```

- En `http(s)` seguros usa File System Access (`showOpenFilePicker`/`showSaveFilePicker`) y conserva el handle para guardar; si no, `<input type=file>` + descarga con `Blob`.
- `Ctrl+S` / `Cmd+S` guarda directamente en el archivo destino elegido cuando File System Access está disponible (`https` o `localhost`); en `file://` o navegadores sin File System Access descarga una copia. `Ctrl+Shift+S` / `Cmd+Shift+S` o el botón del destino permiten elegir otro archivo («Guardar como…»).
- El staging vive en OPFS, con IndexedDB de respaldo y memoria como último recurso; nunca hace pedidos de red.
- En `file://` usa siempre el fallback y staging en memoria (sin File System Access, OPFS ni service worker).
- No tiene historial: `features.history = false` y `history.bundle` se conserva byte a byte.
- El detalle de CSP, PWA y tamaños está en [`.docs/architecture.md`](../../.docs/architecture.md), [`.docs/security.md`](../../.docs/security.md) y [`.docs/dev-environment.md`](../../.docs/dev-environment.md).
