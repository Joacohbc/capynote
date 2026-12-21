# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto lo orquesta Claude Opus 5.5 y lo implementa DeepSeek V4.1 Flash ([skill `cn-orchestrate`](../.agents/skills/cn-orchestrate/SKILL.md)).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Fuente CJK de Excalidraw (Xiaolai, varios MB) en `capynote.html`: recortada o la del sistema. | N4 |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |

## Visión

- v1: editor en web (vista y edición), escritorio y capy con el mismo código; historial solo en los hosts nativos (el web conserva `history.bundle` intacto como bytes opacos); copiar imagen, anotar imágenes e historial por adjunto.
- Después de v1: diagramas con Excalidraw y diagramas Mermaid pegados.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: C2 (en paralelo) → S8. N1 ya no depende de S4 (puede ir en paralelo si no choca archivos); N2 después de C1 y S4; N3 después de N2; N4 y N5 después de v1. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy

- **C0 — PR pendiente.** Commit `74581ca` en capy (compatibilidad con un formato externo eliminada, golden test completo de `note.md`). Falta abrir el PR.
- **C2 — Tablas redimensionables.** En paralelo a C1.
  - Visor de Markdown de capy: arrastrar el borde de un encabezado cambia el ancho de la columna (`table-layout: fixed` + `<colgroup>`, cálculo de anchos en un módulo puro con tests); doble clic vuelve a automático; también en la tabla expandida. Botón «Ajustar texto / Cortar» (cortar = una línea con «…» y el texto completo al pasar el mouse). Setting `markdown.tableCells` (`"wrap"` \| `"truncate"`) para el modo por defecto; anchos en el estado del panel, nunca en el `.md`.
  - Notas: el bloque `table` guarda `colWidths` y `cellWrap` como campos propios (regla 2, sigue v3); `note.md` no cambia; deshacer los incluye. Ya está en `packages/editor` desde S4; falta el PR en capy.
  - Pasar por `t()` los botones de tabla de `NotePanel.svelte` («+ columna», «− columna»), hoy fijos.

### Migración

- **S8 — capy consume capynote.** Core y editor por tag, historial nativo del core (`capynote-history`), borrar duplicados (incluida la regla de límites en dos lugares), `CapyHost` fino, actualizar los docs de capy con una decisión nueva (incluido el historial solo en hosts nativos y el aviso de 50 MB).

### Funciones nuevas (v1)

- **N1 — Copiar imagen.** Botón en el chip, la vista previa y el visor. PNG (convierte con canvas si hace falta; si hay anotaciones, la versión aplanada). Web: `navigator.clipboard.write` con `ClipboardItem` solo en contexto seguro, si no el botón no aparece (tampoco en `capy-web` por IP sin HTTPS). Escritorio: `writeImage` de `tauri-plugin-clipboard-manager`. Se puede adelantar en capy. (S4)
- **N2 — Anotar imágenes.** Svelte + `<canvas>` sin dependencias: flechas, rectángulos, texto, lápiz, pixelar, recortar, deshacer. El chip apunta al PNG aplanado; el original y las capas viajan como archivo asociado y campo del chip. Lo pesado en `OffscreenCanvas`/worker. Tests de capas, aplanado e ida y vuelta por una versión que no lo conoce. (C1, S4)
- **N3 — Historial por adjunto.** Editar un adjunto crea su propio checkpoint («Editar imagen #3») con trailer `Asset: <chip id>` (el id, no `assets/NN-…`, que cambia al reordenar). Filtrar por adjunto y restaurar solo esa versión con un commit nuevo, sin mover el texto. (N2)

### Funciones nuevas (después de v1)

- **N4 — Diagramas con Excalidraw** ([D10](architecture.md#6-decisiones)).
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

#### Mejoras post-v1 no prioritarias

N6–N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N8 — Selección de tipografía.** Permitir al usuario elegir la tipografía del editor (cuerpo y código) desde preferencias, con vista previa y persistencia local.
- **N9 — Remapping de keybindings.** Permitir reasignar los atajos de teclado del editor y de la app (guardar, abrir, nuevo, formato, historial, etc.) desde configuración, detectando conflictos y permitiendo restaurar los valores por defecto.
- **N10 — Multi-idioma (selector y cobertura completa, al menos español e inglés).** Exponer un selector de idioma en la interfaz (persistido en configuración) sobre la base de `t()` existente, asegurar cobertura completa en español e inglés en editor, escritorio (incluidos menús) y web, y dejar la estructura lista para sumar más idiomas.
- **N11 — Copiar y pegar chips `[Image]` y `[Paste]` dentro del editor.** Permitir copiar, cortar y pegar selecciones que incluyan chips `[Image]` y `[Paste]` dentro del propio editor (en la misma nota o entre bloques) preservando el chip y su contenido/adjunto sin perderlo ni degradarlo a texto plano.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.

## Deuda técnica

- Desde S4 `app/src/notes` en capy queda congelado salvo correcciones de bugs: hasta S8 el editor existe dos veces (capy y `packages/editor`) y cada bug se arregla en los dos lados.
