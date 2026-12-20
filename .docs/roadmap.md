# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto lo orquesta Claude Opus 5.5 y lo implementa DeepSeek V4.1 Flash ([skill `cn-orchestrate`](../.agents/skills/cn-orchestrate/SKILL.md)).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Historial: `gix-pack`/`gix-object` en WASM o git mínimo propio (≈800 líneas). Se decide con un spike de 1 día. | S2 |
| Qué funciona desde `file://` en `capynote.html` (File System Access, portapapeles, OPFS) y qué cae al modo `<input type=file>` + descarga. | S5 |
| Fuente CJK de Excalidraw (Xiaolai, varios MB) en `capynote.html`: recortada o la del sistema. | N4 |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |
| Nombre y dueño del repo en GitHub. | S7 |

## Visión

- v1: editor en web, escritorio y capy con el mismo código; copiar imagen, anotar imágenes e historial por adjunto.
- Después de v1: diagramas con Excalidraw y diagramas Mermaid pegados.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: C1 (y C2 en paralelo) → S0 → S1 → (S2 ∥ S3 ∥ S4) → (S5 ∥ S6) → S7 → S8. N1 después de S4; N2 después de C1 y S4; N3 después de S2 y N2; N4 y N5 después de v1.

### En capy

- **C0 — PR pendiente.** Commit `74581ca` en capy (compatibilidad con un formato externo eliminada, golden test completo de `note.md`). Falta abrir el PR.
- **C1 — Compatibilidad antes de todo.** Reglas 1, 2, 3 y 5 de [format.md §4](format.md#4-reglas-de-compatibilidad) y límites alineados entre `doc.js` y `archive.rs`, con tests en los dos lados. Así ningún capy instalado borra lo que agregue capynote. Se trabaja en una rama del checkout principal de capy (su devcontainer monta solo ese checkout).

- **C2 — Tablas redimensionables.** En paralelo a C1.
  - Visor de Markdown de capy: arrastrar el borde de un encabezado cambia el ancho de la columna (`table-layout: fixed` + `<colgroup>`, cálculo de anchos en un módulo puro con tests); doble clic vuelve a automático; también en la tabla expandida. Botón «Ajustar texto / Cortar» (cortar = una línea con «…» y el texto completo al pasar el mouse). Setting `markdown.tableCells` (`"wrap"` \| `"truncate"`) para el modo por defecto; anchos en el estado del panel, nunca en el `.md`.
  - Notas: el bloque `table` guarda `colWidths` y `cellWrap` como campos propios (regla 2, sigue v3); `note.md` no cambia; deshacer los incluye. Llega a capynote con S4.
  - Pasar por `t()` los botones de tabla de `NotePanel.svelte` («+ columna», «− columna»), hoy fijos.

### Migración

- **S0 — Armar el repo.** Workspace Cargo + pnpm, devcontainer que monte la carpeta padre de los worktrees, `.docs/dev-environment.md`, comandos reales en `AGENTS.md` y skill `cn-run-local`, `.docs/third-party.md` con el código traído de capy.
- **S1 — `capynote-core`.** Zip, límites y reglas de compatibilidad, con golden tests a reloj fijo sobre los fixtures de capy, que deben salir byte-idénticos. (S0, C1)
- **S2 — Historial.** Spike y después el git mínimo: blob/tree/commit (SHA-1 + zlib con `miniz_oxide`), `main` y `refs/capy/tip`, trailers, recorte a 80 commits y tope de tamaño de `history.bundle` (aplasta primero las versiones intermedias de cada adjunto). Tests: un bundle propio pasa `git bundle verify` y `git clone`; un bundle de capy se importa. (S1)
- **S3 — `capynote-wasm`.** `wasm-bindgen`, objetivo < 300 KB gzip, tests en vitest con un `.capynote` de ejemplo; el historial se suma cuando S2 esté listo. (S1)
- **S4 — `packages/editor`.** Mover `doc/dom/editing.js` y partir `NotePanel.svelte` (1758 líneas) en editor, barra, historial y chips; `NoteHost` con `actions`; variables `--cn-*`; i18n `es`/`en`. Desde aquí se congela `app/src/notes` en capy salvo bugs, que se arreglan en los dos lados hasta S8. (S1, en paralelo a S3)
- **S5 — WebHost.** File System Access / `<input type=file>`, OPFS, PWA, Pages y `capynote.html` con CSP por hashes, `'wasm-unsafe-eval'` y `worker-src blob:`. (S3 + S4)
- **S6 — DesktopHost Tauri.** Escritura atómica, diálogos, asociación de `.capynote` (con capy instalado, capynote es la app por defecto en Linux), `Cmd`/`Ctrl` y menú nativo de macOS, tabla de códecs por plataforma con aviso en la interfaz. (S3 + S4, en paralelo a S5)
- **S7 — CI y releases.** Matriz `ubuntu`/`macos`/`windows`: tests del core, `wasm-pack test --headless`, build Tauri, `.exe`, `.AppImage`, `.app` en `.dmg`/`.zip` (universal), deploy a Pages. Bench: latencia de tecla, abrir y guardar 20 adjuntos / 250 MB, tiempo hasta poder escribir en `capynote.html`. (S5 + S6)
- **S8 — capy consume capynote.** Core y editor por tag, historial del core, borrar duplicados (incluida la regla de límites en dos lugares), `CapyHost` fino, actualizar los docs de capy con una decisión nueva. (S7)

### Funciones nuevas (v1)

- **N1 — Copiar imagen.** Botón en el chip, la vista previa y el visor. PNG (convierte con canvas si hace falta; si hay anotaciones, la versión aplanada). Web: `navigator.clipboard.write` con `ClipboardItem` solo en contexto seguro, si no el botón no aparece (tampoco en `capy-web` por IP sin HTTPS). Escritorio: `writeImage` de `tauri-plugin-clipboard-manager`. Se puede adelantar en capy. (S4)
- **N2 — Anotar imágenes.** Svelte + `<canvas>` sin dependencias: flechas, rectángulos, texto, lápiz, pixelar, recortar, deshacer. El chip apunta al PNG aplanado; el original y las capas viajan como archivo asociado y campo del chip. Lo pesado en `OffscreenCanvas`/worker. Tests de capas, aplanado e ida y vuelta por una versión que no lo conoce. (C1, S4)
- **N3 — Historial por adjunto.** Editar un adjunto crea su propio checkpoint («Editar imagen #3») con trailer `Asset: <chip id>` (el id, no `assets/NN-…`, que cambia al reordenar). Filtrar por adjunto y restaurar solo esa versión con un commit nuevo, sin mover el texto. El recorte y el tope conservan los trailers. (S2, N2)

### Funciones nuevas (después de v1)

- **N4 — Diagramas con Excalidraw** ([D10](architecture.md#5-decisiones)).
  - Chip de imagen: `archivePath` → `assets/NN-diagrama.svg`; archivo asociado `assets/NN-diagrama.excalidraw` (escena, fuente de verdad, se abre en excalidraw.com y se importa al revés).
  - Un clic abre Excalidraw a pantalla completa; al cerrar se regenera el SVG con `exportToSvg`. Montado en su propio root de React.
  - Solo el compilado: pnpm con versión fija en el lockfile, chunk aparte en `dist/`.
  - Offline: fuentes copiadas a `dist/` con `window.EXCALIDRAW_ASSET_PATH`; sin colaboración, bibliotecas remotas, embebidos, Excalidraw+ ni texto a diagrama; test en CI con la red cortada.
  - Seguridad: SVG como `<img>` desde blob; un `.excalidraw` importado limita imágenes incrustadas y solo acepta enlaces `http`, `https` y `mailto`.
  - Tema e idioma sincronizados; checkpoint por adjunto; `md`, `excalidraw` y `svg` en las listas de extensiones; `third-party.md` con el paquete y sus fuentes (OFL).
- **N5 — Mermaid pegado.**
  - Se detecta si viene en ```` ```mermaid ```` o si la primera línea útil es un tipo de diagrama (`flowchart`, `graph`, `sequenceDiagram`, `classDiagram`, `stateDiagram`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`, `gitGraph`, `journey`…) **y** `mermaid.parse` lo acepta. `Ctrl+Z` lo vuelve texto; `Ctrl+Shift+V` pega sin detectar.
  - Chip de imagen: `archivePath` → `assets/NN-diagrama.svg`; archivo asociado `assets/NN-diagrama.md` con el código en ```` ```mermaid ````.
  - SVG con `htmlLabels: false`, `securityLevel: "strict"` y tema de la app (misma configuración que el visor de Markdown de capy).
  - Un clic abre el código con vista previa en vivo; al cerrar regenera el SVG y crea un checkpoint por adjunto. «Convertir a Excalidraw» con `@excalidraw/mermaid-to-excalidraw`.
  - En `note.md` y en el prompt sale el código Mermaid. Mermaid va en un chunk aparte.

## Deuda técnica

- Hasta S8 el editor existe dos veces (capy y `packages/editor`): cada bug se arregla en los dos lados.
