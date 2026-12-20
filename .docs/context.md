# Glosario

Vocabulario propio de capynote. Cada término tiene un único significado y el código usa estos nombres.

| Término | Código | Definición |
| --- | --- | --- |
| Nota | `.capynote` | Zip con texto con formato, adjuntos e historial ([format.md](format.md)). |
| Bloque | `doc.json` → `blocks[]` | Párrafo, título, lista, check, cita, código, tabla o divisor. No se crean tipos nuevos ([format.md §4](format.md#4-reglas-de-compatibilidad)). |
| Run | `children[]` | Tramo de texto con formato, o un chip. |
| Chip | `{ type: "chip" }` | Referencia a un adjunto dentro del texto: imagen, video, audio y, más adelante, imagen anotada o diagrama. |
| Archivo asociado | `chip.files` | Archivo que depende de un chip sin ser su imagen visible (original de una anotación, `.excalidraw`, `.md` de Mermaid). Se conserva aunque el chip no se entienda. |
| Versión | `version` en `doc.json` y `meta.json` | v3 (texto e imágenes), v4 (video o audio), v5 (reservada). Una versión mayor que la soportada abre en solo lectura. |
| Límites | `limits()` | Umbrales de aviso de bloques, caracteres, adjuntos, tablas y tamaño; no bloquean. Solo bloquean las comprobaciones de seguridad del dispositivo. Su único dueño es el core. |
| Salida estable | golden tests | Misma entrada y mismo reloj → mismos bytes. |
| Staging | `staging/<token>` | Carpeta (escritorio en `dirs::data_dir()/capynote`, capy) u OPFS/IndexedDB (web; memoria en `file://`) donde vive una nota abierta: adjuntos, borrador e historial. |
| Checkpoint | commit en el historial | Versión guardada tras 700 ms sin escribir o una acción estructural. Máximo 80; el recorte replica a capy y N3 lo ajustará para conservar los trailers. |
| Checkpoint por adjunto | trailer `Asset: <chip id>` | Checkpoint que solo cambia un adjunto; se puede restaurar sin mover el texto. |
| Trailer | bloque final `Clave: valor` del mensaje | Metadatos del commit como `Asset: <chip id>`; `parse_trailers`/`format_trailers` los leen y escriben y `status` los expone. |
| Historial nativo | `crates/capynote-history` | Historial git en memoria solo para hosts nativos sobre `gix-object`, `gix-pack`, `gix-hash` y `gix-zlib` (sin crate `gix` ni CLI `git`); refs `main` y `refs/capy/tip`, bundle v2, recorte a 80 y lector no confiable acotado; no compila en `wasm32`. En escritorio lo usan los comandos `history_*` con un repositorio en memoria por sesión y el presupuesto de memoria que calcula el host con `history_needs`. |
| Bundle | `history.bundle` | `git bundle` v2 con el historial, dentro del zip: cabecera `HEAD` = `main`, `refs/heads/main`, `refs/capy/tip`, pack y trailer SHA-1. Tope de aviso de 50 MB expuesto en `limits()`; el build web lo conserva opaco byte a byte. |
| Estimación de historial | `history_needs` | Cuenta objetos, bytes resultantes y `payloadBytes` inflados de un bundle sin materializarlo, para que el host sume el historial a su presupuesto de memoria y disco. |
| Core | `crates/capynote-core` | Zip, límites, compatibilidad, estimación de memoria y validación de la forma del árbol del historial en Rust, nativo y WASM. |
| Bindings WASM | `crates/capynote-wasm` + `packages/core-wasm` | Capa fina con `wasm-bindgen` (objetivo `web`, módulo ES) que expone el core a JS; los binarios cruzan como `Uint8Array`; el historial viaja como bundle opaco por índice y no hay funciones de historial. |
| Editor | `packages/editor` | Paquete Svelte 5 con el modelo del documento y el markdown (`doc.js`, `dom.js`, `editing.js`), helpers de tablas, componentes (`NoteEditor`, `Editor`, `Toolbar`, `Subbar`, `ChipView`, `HistoryPanel`, `WarningsDialog`), lógica en módulos `.js`, tema `--cn-*` e i18n español/inglés. El formato lo pide a `packages/core-wasm` y el entorno a `NoteHost`. |
| Host | `NoteHost` | Entorno del editor (web, escritorio o capy): mueve bytes o `Blob` (`openFile`, `saveFile`, `stageAsset`, `readAsset`, `headOf`, `urlFor`, `pickFile`), aporta sistema (`clipboard`, `draft`, `t`, `notice`, `confirm`), declara capacidades en `features`, historial opcional y `actions` extra ([architecture.md §3](architecture.md#3-notehost)). |
| WebHost | `apps/web/src/lib/webHost.js` | Host web estático: File System Access o `<input type=file>` + descarga, staging OPFS/IndexedDB/memoria, WASM diferido, límites de memoria antes de abrir y sin historial (`features.history = false`, `history.bundle` opaco). En `file://` usa siempre el fallback y no usa OPFS ni service worker. |
| DesktopHost | `apps/desktop/ui/desktopHost.js` | Host de escritorio Tauri v2: implementa `NoteHost` con `invoke` (contrato anidado `bytes`/`system`/`history` y helpers planos) y `features.history = true`; delega en los comandos de `apps/desktop/src-tauri` (sesión, staging, escritura atómica, historial y tabla de códecs). |
| App de escritorio | `apps/desktop/ui/app.js` | App Vite que monta `NoteEditor` con `DesktopHost`: apertura por argv, evento `open-file`, diálogo o menú, nueva nota, guardar/guardar como, atajos con `modKey`, acciones del menú nativo de macOS y aviso de códecs con el `t` del editor. |
| Capacidad del host | `host.features` | Banderas `history`, `clipboardImage` y `nativeConfirm` (más las que agregue un host). Si `history` es `false`, el editor no muestra ni toca el historial: el web conserva `history.bundle` opaco. |
| Aviso de umbral | `WarningsDialog` | Confirmación modal que no se puede silenciar antes de abrir una nota con avisos o al cruzar un umbral al editar; el host puede reemplazarla con `system.confirm` solo si declara `nativeConfirm`. |
| Host de prueba | `testing/memoryHost.js` | `NoteHost` en memoria con archivos, staging, portapapeles, confirmaciones y `createFakeHistory()` para los tests del editor. |
| Sesión | `token` | Identificador validado (`[A-Za-z0-9_-]`) de una nota abierta en escritorio; agrupa su repositorio de historial en memoria, `staging/<token>/assets` y `drafts/<token>.json`. |
| Versión de archivo | `{ mtimeMs, hash }` | Huella del archivo en disco que el host devuelve al abrir y exige al guardar; el hash es SHA-1 con `gix-hash`. Si no coincide, el guardado se rechaza. |
| Tabla de códecs | `codec_table` | Tabla estática por webview (`WebKitGTK`, `WebView2`, `WKWebView`) con el soporte de video y audio que `DesktopHost` convierte en aviso cuando un adjunto quizá no reproduzca. |
| Borrador | `drafts/<token>.json` | Texto opaco de la nota sin guardar, escrito atómicamente bajo `dirs::data_dir()/capynote/drafts` en escritorio. |
| CI y releases | `.github/workflows/` | Workflows `ci.yml` (matriz `ubuntu`/`macos`/`windows`), `release.yml` (tags `v*`), `pages.yml` y `bench.yml`; acciones fijadas por tag, caché de Cargo/pnpm y repo resuelto con `${{ github.repository }}` sin dueño fijo ([releases.md](releases.md)). |
| Bench | `bench/*.mjs` | Scripts de rendimiento en Node con `happy-dom` y el WASM real para latencia de tecla, abrir/guardar 20 adjuntos / 250 MiB, tiempo hasta escribir en `capynote.html` y tamaño gzip del WASM; se corren con `pnpm bench` y sus umbrales están en `bench/thresholds.mjs` y [releases.md](releases.md). |
| Punto | C1, S0–S8, N1–N5 | Unidad de trabajo del [roadmap](roadmap.md); se entrega como un PR. |
| Orquestador | Claude Opus 5.5 | Prepara, lanza, audita y entrega cada punto. |
| Implementador | DeepSeek V4.1 Flash (`opencode`) | Subagente que escribe el código de un punto. |
