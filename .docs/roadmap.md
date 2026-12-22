# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto se trabaja con la [skill `cn-task`](../.agents/skills/cn-task/SKILL.md).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |
| Al pixelar o recortar con ediciones reversibles, ¿qué pasa con lo tapado? Guardar el original permite revertir, pero quien reciba la nota puede recuperarlo; hoy se reemplaza justo por eso (D28). Opciones: conservarlo siempre, o conservarlo y ofrecer «Aplicar sin vuelta atrás» para datos sensibles. | N18 |

## Visión

- v1: editor en web (vista y edición), escritorio y capy con el mismo código; historial solo en los hosts nativos (el web conserva `history.bundle` intacto como bytes opacos); copiar imagen, anotar imágenes e historial por adjunto.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: primero se publica v1 y capy la adopta (K1). Después de v1, los puntos nuevos son independientes. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy (después de v1)

- **K1 — capy adopta v1.** Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`. Añadir `excalidrawOffline()` (`capynote-editor/vite`) a su configuración de Vite: sin él, Excalidraw pide fuentes a un CDN.

### Funciones nuevas (después de v1)

#### Próximas mejoras

- **N16 — Migrar a TypeScript el JavaScript que usa la web.** Pasar a TS `packages/editor`, `packages/core-wasm` y `apps/web`, incluidos los componentes Svelte (`lang="ts"`), sin cambiar el comportamiento ni los bytes que se guardan. Se hace por módulos, con las pruebas en verde en cada paso, y la CI comprueba los tipos. `NoteHost` y el modelo de la nota quedan como tipos compartidos. Al planificarlo hay que decidir si entra también la interfaz de escritorio (`apps/desktop/ui`) y cómo consume capy el paquete, que hoy importa archivos `.js`.

- **N17 — Corregir «Insertar Mermaid» en Excalidraw.** Lo insertado no queda claro ni fácil de editar. Hoy solo los diagramas de flujo llegan como cajas con su texto y flechas unidas; los otros 11 tipos llegan como figuras y textos sueltos (D35). El resultado debe leerse bien al insertarlo (tamaño, contraste, textos sin cortes) y editarse por piezas: mover una caja lleva su texto y sus flechas, y cada texto se cambia con doble clic. Empezar por reproducir el problema con un diagrama de cada tipo y anotar cuáles fallan.
- **N18 — Imágenes con edición reversible.** Guardar por separado la imagen original y sus ediciones, para volver a editarlas o revertirlas después de cerrar la nota. Las capas (flechas, textos, números) ya funcionan así (D27); falta hacerlo con pixelar, recortar y agregar espacio, que hoy reemplazan el original, y añadir una acción «Volver al original». Cambia el formato y D28, y las versiones anteriores deben seguir mostrando la imagen y conservar los datos.

#### Mejoras post-v1 no prioritarias

N6, N7 y N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.
