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
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: primero se publica v1 y capy la adopta (K1). Después de v1, los puntos nuevos son independientes; se empieza por N14 y sigue N15. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy (después de v1)

- **K1 — capy adopta v1.** Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`. Añadir `excalidrawOffline()` (`capynote-editor/vite`) a su configuración de Vite: sin él, Excalidraw pide fuentes a un CDN.

### Funciones nuevas (después de v1)

#### Próximas mejoras, en orden

1. **N14 — Iconos en toda la app.** Usar un solo juego de iconos (`Icon.svelte`) en la barra de formato, la barra contextual, el visor, los diagramas, Preferencias, la web y el escritorio, en lugar de mezclar texto, símbolos (`↶`, `☑`, `❝`) e iconos. Se prefiere el icono al texto cuando no confunde; cada uno lleva su nombre y su atajo en `title` y `aria-label`. Conservan texto los botones de los diálogos y las acciones sin un icono claro (P, H1–H3).
2. **N15 — Autocompletar fuentes del sistema.** En Preferencias, «Otra instalada…» sugiere las fuentes del equipo mientras se escribe su nombre. Necesita una capacidad nueva del host: en escritorio la lista la da Rust; en la web depende de `queryLocalFonts` (solo Chromium y con permiso). Sin lista se sigue escribiendo el nombre a mano.

#### Mejoras post-v1 no prioritarias

N6, N7 y N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.
