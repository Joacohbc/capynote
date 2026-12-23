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

Orden de dependencias: primero se publica v1 y capy la adopta (K1). Después de v1, los puntos nuevos son independientes. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy (después de v1)

- **K1 — capy adopta v1.** Cambiar los nombres `capynote-*` por `carpinote-*` en sus dependencias e imports, y reconocer `.carpi` además de `.capynote`. Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`. Añadir `excalidrawOffline()` (`carpinote-editor/vite`) a su configuración de Vite: sin él, Excalidraw pide fuentes a un CDN.

### Funciones nuevas (después de v1)

#### Mejoras post-v1 no prioritarias

N12 es una mejora para después de v1, no prioritaria ahora.

- **N12 — Notas de ejemplo (`.carpi`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con carpinote.
