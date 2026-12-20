# Formato `.capynote`

El formato es un contrato entre capy y capynote: los dos leen y escriben exactamente lo mismo. La implementación de referencia, hasta que exista `capynote-core`, es la de capy (`crates/capy-note/src/archive.rs` y `app/src/notes/doc.js`).

## 1. Contenido del zip

| Entrada | Contenido | Compresión |
| --- | --- | --- |
| `note.md` | Markdown legible, con las imágenes como `assets/NN-nombre.ext` | deflate |
| `doc.json` | `{ version, title, blocks[] }`: la fuente de verdad al abrir | deflate |
| `meta.json` | `{ version, title, updatedAt, app }` | deflate |
| `history.bundle` | `git bundle` v2 con los checkpoints (opcional) | stored |
| `assets/NN-nombre.ext` | Adjuntos, numerados según su orden en el documento | stored si ya vienen comprimidos, si no deflate |

- **Bloques:** `paragraph`, `heading` (`level` 1–6), `bullet`, `numbered` y `check` (con `indent` 0–4; `check` lleva `checked`), `quote`, `codeblock`, `table` (`rows[r][c]` con runs) y `divider`.
- **Runs:** `{ type: "text", text, bold, italic, underline, strike, code, link }` o el chip `{ type: "chip", id, archivePath, assetName, caption, width, height, sizeBytes, media? }`.
- **Al abrir** se usa `doc.json`; si falta, se parsea `note.md`.
- **Compresión:** zip + deflate. Se descartó zstd ([architecture.md D7](architecture.md#5-decisiones)).

## 2. Versiones

| Versión | Cuándo |
| --- | --- |
| v3 | Texto e imágenes |
| v4 | Al menos un chip con `media: "video" \| "audio"` |
| v5 | Reservada para las funciones nuevas que necesiten marcarse ([roadmap.md](roadmap.md)) |

- Las imágenes nunca llevan `media`: una nota solo con imágenes sigue siendo v3.
- Video: `mp4`, `webm`, `mov`, `m4v`, `ogv`. Audio: `mp3`, `ogg`, `oga`, `opus`, `wav`, `m4a`, `flac`, `aac`. En `note.md` salen como link: `[Video: pie](assets/01-clip.mp4)`.

## 3. Límites

| Límite | Valor |
| --- | --- |
| Bloques / caracteres | 80 / 200 000 |
| Adjuntos | 20 (imagen ≤ 10 MB, audio ≤ 20 MB, video ≤ 50 MB) |
| Tabla | 25 filas × 10 columnas |
| Archivo / descomprimido | 250 MB / 300 MB |
| Rutas en el zip | Se rechazan las absolutas o con `..` |

Los límites tienen un solo dueño: el core en Rust. JS los lee de `limits()` y nunca los copia ([architecture.md D2](architecture.md#5-decisiones)).

> En capy hoy no coinciden: `doc.js` tiene `MAX_ARCHIVE_BYTES` = 50 MB y `archive.rs` 250 MB, y JS no tiene límites de audio ni video. Se corrige en C1 ([roadmap.md](roadmap.md)).

## 4. Reglas de compatibilidad

Son la condición para agregar funciones sin perder datos. Todo cambio del formato las respeta y las prueba ([skill `cn-change-format`](../.agents/skills/cn-change-format/SKILL.md)).

1. **Versión futura → solo lectura.** Una nota con una versión mayor que la soportada se abre en solo lectura y con aviso; nunca se reescribe.
2. **Los campos desconocidos de bloques, chips y `meta.json` se conservan** al guardar.
3. **Archivos asociados.** Un chip declara los archivos que dependen de él (`files: [...]`). El empaquetado los conserva aunque no entienda el chip.
4. **Las funciones nuevas viajan como chips de imagen.** `archivePath` apunta a la imagen final (SVG o PNG) y un campo propio guarda el origen. Una versión que no lo entiende muestra la imagen y conserva el resto. No se crean tipos de bloque nuevos: una versión vieja descarta los bloques que no conoce.
5. **Límites por chip, no por archivo.** Los archivos asociados no cuentan como adjuntos aparte, pero suman al tamaño total.

> En capy hoy solo se cumple la regla 2 para bloques y `meta.json`: `makeImageChip` rearma el chip y borra lo que no conoce, la lista de adjuntos sale solo de los chips y no se controla la versión. Se corrige en C1.

## 5. Salida estable

- Con la misma entrada y el mismo reloj, capy y capynote escriben los mismos bytes.
- `meta.updatedAt` y las fechas de las entradas del zip dependen del reloj: los tests golden inyectan un reloj fijo.
- `note.md` y `doc.json` tienen golden tests de salida completa.

## 6. Historial

- Repo git con `main` (posición actual) y `refs/capy/tip` (punta, para rehacer). Máximo 80 commits; los más viejos se aplastan.
- Checkpoint tras 700 ms sin escribir y en cada acción estructural.
- Al guardar se escribe `history.bundle`; al abrir se restaura. Si el bundle no se puede leer, se conserva intacto y el historial queda vacío.
