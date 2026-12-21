# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto lo orquesta Claude Opus 5.5 y lo implementa DeepSeek V4.1 Flash ([skill `cn-orchestrate`](../.agents/skills/cn-orchestrate/SKILL.md)).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Fuente CJK de Excalidraw (Xiaolai, varios MB) en `capynote.html`: recortada o la del sistema. | N4a |
| El original asociado de una imagen anotada conserva lo oculto por pixelar o recortar, recuperable por quien reciba la nota. Propuesta: pixelar y recortar reemplazan el original y avisan que los checkpoints anteriores aún lo contienen. | N2c |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |

## Visión

- v1: editor en web (vista y edición), escritorio y capy con el mismo código; historial solo en los hosts nativos (el web conserva `history.bundle` intacto como bytes opacos); copiar imagen, anotar imágenes e historial por adjunto.
- Después de v1: diagramas con Excalidraw y diagramas Mermaid pegados.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: T2 → N1 → N11 → N2a → N2b → N2c → N3b; N3a va después de N1 (puede correr en paralelo con N2a porque tocan archivos distintos). Después se publica v1 y capy la adopta (K1). Después de v1: N5 → N4a → N4b; P0 → N10, N8, N9; N12, N6 y N7 son independientes. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### Funciones nuevas (v1)

- **T2 — Pegar sin formato.** `Ctrl/Cmd+Shift+V` hoy no hace nada porque `readText` nunca llega al módulo de portapapeles y escritorio no implementa `readText`; el texto plano con varias líneas queda como un párrafo literal por línea.
- **N1 — Copiar imagen.** Botón en el chip, la vista previa y el visor. PNG (convierte con canvas si hace falta; si hay anotaciones, la versión aplanada). Web: `navigator.clipboard.write` con `ClipboardItem` solo en contexto seguro, si no el botón no aparece (tampoco en `capy-web` por IP sin HTTPS). Escritorio: `writeImage` de `tauri-plugin-clipboard-manager`. Escritorio declara `features.clipboardImage: true` pero no implementa `system.clipboard.readImage`; N1 lo implementa.
- **N11 — Copiar, cortar y pegar chips `[Image]` y `[Paste]` dentro del editor.** Permitir copiar, cortar y pegar selecciones que incluyan chips `[Image]` y `[Paste]` dentro del propio editor (en la misma nota o entre bloques) preservando el chip y su contenido/adjunto sin perderlo ni degradarlo a texto plano; también copiar y cortar un solo chip seleccionado. Un chip pegado conserva el id original del chip y N3 identifica los adjuntos por ese id, así que al duplicar necesita un id nuevo. Hoy todas las notas comparten `token="note"`, así que un chip copiado de una nota y pegado en otra puede resolver a otra imagen; el token debe ser único por instancia del editor. Pegar adjuntos entre notas queda fuera de alcance (avisa y pega el resto).
- **N2a — Anotar imágenes: flechas y rectángulos de punta a punta.** Svelte + `<canvas>` sin dependencias: flechas y rectángulos, deshacer. El chip apunta al PNG aplanado; el original y las capas viajan como archivo asociado y campo del chip. Carga diferida. Tests de capas, aplanado e ida y vuelta por una versión que no lo conoce.
- **N2b — Anotar imágenes: texto y lápiz.** Svelte + `<canvas>` sin dependencias: herramientas de texto y lápiz con la misma base de N2a. También aplican y se testean deshacer, el aplanado, las capas guardadas en el campo del chip y la ida y vuelta por una versión que no los conoce.
- **N2c — Anotar imágenes: pixelar y recortar.** Herramientas de pixelar y recortar; lo pesado en `OffscreenCanvas`/worker. También aplican y se testean deshacer, el aplanado, las capas guardadas en el campo del chip y la ida y vuelta por una versión que no los conoce.
- **N3a — Trailers estructurados en el checkpoint nativo.** `checkpoint_prepared` y el comando de escritorio aceptan trailers estructurados; no cambia `packages/editor`.
- **N3b — Historial por adjunto.** Editar un adjunto crea su propio checkpoint («Editar imagen #3») con trailer `Asset: <chip id>` (el id, no `assets/NN-…`, que cambia al reordenar). Filtrar por adjunto y restaurar solo esa versión con un commit nuevo, sin mover el texto. Incluye el contrato en `packages/editor/src/host.js` y `apps/desktop/ui/desktopHost.js` y la UI.

### En capy (después de v1)

- **K1 — capy adopta v1.** Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`.

### Funciones nuevas (después de v1)

- **N5 — Mermaid pegado.**
  - Se detecta si viene en ```` ```mermaid ```` o si la primera línea útil es un tipo de diagrama (`flowchart`, `graph`, `sequenceDiagram`, `classDiagram`, `stateDiagram`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`, `gitGraph`, `journey`…) **y** `mermaid.parse` lo acepta. `Ctrl+Z` lo vuelve texto; `Ctrl+Shift+V` pega sin detectar.
  - Chip de imagen: `archivePath` → `assets/NN-diagrama.svg`; archivo asociado `assets/NN-diagrama.md` con el código en ```` ```mermaid ````.
  - SVG con `htmlLabels: false`, `securityLevel: "strict"` y tema de la app (misma configuración que el visor de Markdown de capy).
  - Un clic abre el código con vista previa en vivo; al cerrar regenera el SVG y crea un checkpoint por adjunto.
  - En `note.md` y en el prompt sale el código Mermaid. Mermaid va en un chunk aparte.
- **N4a — Diagramas con Excalidraw: crear y editar, sin red** ([D10](architecture.md#6-decisiones)).
  - Chip de imagen: `archivePath` → `assets/NN-diagrama.svg`; archivo asociado `assets/NN-diagrama.excalidraw` (escena, fuente de verdad, se abre en excalidraw.com y se importa al revés).
  - Un clic abre Excalidraw a pantalla completa; al cerrar se regenera el SVG con `exportToSvg`. Montado en su propio root de React.
  - Solo el compilado: pnpm con versión fija en el lockfile, chunk aparte en `dist/`.
  - Offline: fuentes copiadas a `dist/` con `window.EXCALIDRAW_ASSET_PATH`; sin colaboración, bibliotecas remotas, embebidos, Excalidraw+ ni texto a diagrama; test en CI con la red cortada.
  - Seguridad: SVG como `<img>` desde blob.
  - Tema e idioma sincronizados; checkpoint por adjunto; `md`, `excalidraw` y `svg` en las listas de extensiones; `third-party.md` con el paquete y sus fuentes (OFL).
- **N4b — Diagramas con Excalidraw: importar y convertir.**
  - Seguridad de importación: un `.excalidraw` importado limita imágenes incrustadas y solo acepta enlaces `http`, `https` y `mailto`.
  - «Convertir a Excalidraw» con `@excalidraw/mermaid-to-excalidraw`.
- **P0 — Panel de preferencias.** Panel de preferencias persistido a través de `NoteHost` en todos los hosts; N8, N9 y N10 dependen de él.

#### Mejoras post-v1 no prioritarias

N6–N10 y N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N8 — Selección de tipografía.** Permitir al usuario elegir la tipografía del editor (cuerpo y código) desde preferencias, con vista previa y persistencia local. Depende de P0.
- **N9 — Remapping de keybindings.** Permitir reasignar los atajos de teclado del editor y de la app (guardar, abrir, nuevo, formato, historial, etc.) desde configuración, detectando conflictos y permitiendo restaurar los valores por defecto. Depende de P0.
- **N10 — Multi-idioma (selector y cobertura completa, al menos español e inglés).** Exponer un selector de idioma en la interfaz (persistido en configuración) sobre la base de `t()` existente, asegurar cobertura completa en español e inglés en editor, escritorio (incluidos menús) y web, y dejar la estructura lista para sumar más idiomas. Depende de P0.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.
