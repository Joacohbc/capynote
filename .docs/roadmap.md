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

Los puntos son independientes. Corren en paralelo solo si tocan archivos distintos; si no, se hacen en secuencia.

### Funciones nuevas (después de v1)

#### Mejoras post-v1 no prioritarias

N12 es una mejora para después de v1, no prioritaria ahora.

- **N12 — Notas de ejemplo (`.carpi`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con carpinote.
