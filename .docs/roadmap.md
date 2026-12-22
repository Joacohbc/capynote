# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto se trabaja con la [skill `cn-task`](../.agents/skills/cn-task/SKILL.md).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |

## Visión

- v1: editor en web (vista y edición), escritorio y capy con el mismo código; historial solo en los hosts nativos (el web conserva `history.bundle` intacto como bytes opacos); copiar imagen, anotar imágenes e historial por adjunto.
- Después de v1: diagramas con Excalidraw y diagramas Mermaid pegados.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: primero se publica v1 y capy la adopta (K1). Después de v1: N4a → N4b; P0 → N10, N8, N9; N13, N12, N6 y N7 son independientes. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy (después de v1)

- **K1 — capy adopta v1.** Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`.

### Funciones nuevas (después de v1)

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
- **N13 — Anotador: cuentagotas, más colores, iconos y atajos.**
  - Cuentagotas: tomar el color de un punto de la imagen con un clic. Lee los píxeles del lienzo propio, sin la API `EyeDropper` (solo existe en Chromium), para que funcione igual en web y escritorio.
  - Más colores: además de los seis actuales, elegir cualquiera con un selector y escribirlo en hexadecimal (`#RRGGBB`). Las capas ya guardan ese formato, así que el archivo no cambia.
  - Iconos en lugar de palabras para las herramientas y los grosores, con su nombre y su atajo en `title` y `aria-label`.
  - Atajos de una tecla para cada herramienta (flecha, rectángulo, lápiz, texto, pixelar, recortar, borrar y cuentagotas). No actúan mientras se escribe texto. Se definen en una tabla que N9 pueda reutilizar para reasignarlos.
- **P0 — Panel de preferencias.** Panel de preferencias persistido a través de `NoteHost` en todos los hosts; N8, N9 y N10 dependen de él.

#### Mejoras post-v1 no prioritarias

N6–N10 y N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N8 — Selección de tipografía.** Permitir al usuario elegir la tipografía del editor (cuerpo y código) desde preferencias, con vista previa y persistencia local. Depende de P0.
- **N9 — Remapping de keybindings.** Permitir reasignar los atajos de teclado del editor y de la app (guardar, abrir, nuevo, formato, historial, etc.) desde configuración, detectando conflictos y permitiendo restaurar los valores por defecto. Depende de P0.
- **N10 — Multi-idioma (selector y cobertura completa, al menos español e inglés).** Exponer un selector de idioma en la interfaz (persistido en configuración) sobre la base de `t()` existente, asegurar cobertura completa en español e inglés en editor, escritorio (incluidos menús) y web, y dejar la estructura lista para sumar más idiomas. Depende de P0.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.
