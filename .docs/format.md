# Formato `.capynote`

El formato es un contrato entre capy y capynote: los dos leen y escriben exactamente lo mismo. `crates/capynote-core` implementa el núcleo en memoria; capy (`crates/capy-note/src/archive.rs` y `app/src/notes/doc.js`) es la referencia de paridad de los golden tests.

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
- **Compresión:** zip + deflate. Se descartó zstd ([architecture.md D7](architecture.md#6-decisiones)).

## 2. Versiones

| Versión | Cuándo |
| --- | --- |
| v3 | Texto e imágenes |
| v4 | Al menos un chip con `media: "video" \| "audio"` |
| v5 | Reservada para las funciones nuevas que necesiten marcarse ([roadmap.md](roadmap.md)) |

- Las imágenes nunca llevan `media`: una nota solo con imágenes sigue siendo v3.
- Video: `mp4`, `webm`, `mov`, `m4v`, `ogv`. Audio: `mp3`, `ogg`, `oga`, `opus`, `wav`, `m4a`, `flac`, `aac`. En `note.md` salen como link: `[Video: pie](assets/01-clip.mp4)`.

## 3. Umbrales de aviso

Una nota no tiene límites obligatorios de contenido: puede superar estos valores. Al abrirla o al hacer la acción que cruza un umbral, capynote avisa antes de continuar y deja seguir sin recortar contenido ni archivos; el aviso no se puede silenciar.

| Umbral | Valor |
| --- | --- |
| Bloques / caracteres | 80 / 200 000 |
| Adjuntos (chips) | 20 |
| Tamaño por archivo | imagen 10 MB, audio 20 MB, video y otros archivos asociados o de extensión desconocida 50 MB |
| Tabla | 25 filas × 10 columnas |
| Archivo / descomprimido | 250 MB / 300 MB |
| Ratio de compresión | 100:1 |

Los umbrales tienen un solo dueño: el core en Rust. JS los lee de `limits()` y nunca los copia ([architecture.md D2](architecture.md#6-decisiones)).

Solo bloquea lo que pone en riesgo el dispositivo o la integridad de los datos:

- **Rutas inseguras:** se rechazan las rutas absolutas, con `..` o que escapan del zip; los nombres de archivo son planos.
- **Archivos repetidos:** se rechazan destinos repetidos o un archivo repetido con distinto destino.
- **Falta de espacio libre:** se rechaza escribir si lo necesario más un margen de `max(512 MiB, 5 % del disco)` no entra.
- **Cabeceras zip que mienten:** se corta con error si una entrada produce más bytes descomprimidos que los declarados.
- **Versión más nueva:** se rechaza escribir sobre una nota cuya versión soportada sea mayor que la actual.

## 4. Reglas de compatibilidad

Son la condición para agregar funciones sin perder datos. Todo cambio del formato las respeta y las prueba ([skill `cn-change-format`](../.agents/skills/cn-change-format/SKILL.md)).

1. **Solo lectura → no se reescribe.** Una nota con una versión mayor que la soportada se abre en solo lectura y con aviso; nunca se reescribe. También queda en solo lectura, con el motivo explícito y conservando su versión declarada, si `doc.json` o `meta.json` superan la profundidad máxima de JSON (128 niveles): el motivo es «doc.json demasiado anidado» o «meta.json demasiado anidado». En ambos casos nunca se reescribe y `pack` se niega a guardarla.
2. **Los campos desconocidos de bloques, chips y `meta.json` se conservan** al guardar.
3. **Archivos asociados.** Un chip declara los archivos que dependen de él (`files: [...]`). El empaquetado los conserva aunque no entienda el chip.
4. **Las funciones nuevas viajan como chips de imagen.** `archivePath` apunta a la imagen final (SVG o PNG) y un campo propio guarda el origen. Una versión que no lo entiende muestra la imagen y conserva el resto. No se crean tipos de bloque nuevos: una versión vieja descarta los bloques que no conoce.
5. **Los límites no bloquean; los avisos tampoco se pueden silenciar.** Los umbrales de [§3](#3-umbrales-de-aviso) solo avisan antes de continuar y dejan seguir sin recortar nada. Los archivos asociados no cuentan como adjuntos aparte, pero suman al tamaño total. Solo bloquean las comprobaciones de seguridad del dispositivo: rutas inseguras, archivos repetidos, falta de espacio libre, cabeceras zip que mienten sobre el tamaño y escribir sobre una versión más nueva.

## 5. Salida estable

- Con la misma entrada y el mismo reloj, capy y capynote escriben los mismos bytes.
- `meta.updatedAt` y las fechas de las entradas del zip dependen del reloj: los tests golden inyectan un reloj fijo.
- `note.md` y `doc.json` tienen golden tests de salida completa.

## 6. Historial

- Repo git con `main` (posición actual) y `refs/capy/tip` (punta, para rehacer). Máximo 80 commits; los más viejos se aplastan.
- Checkpoint tras 700 ms sin escribir y en cada acción estructural.
- Al guardar se escribe `history.bundle`; al abrir se restaura. Si el bundle no se puede leer, se conserva intacto y el historial queda vacío.
- En el núcleo el bundle se expone como entrada opaca por índice y tamaño, no se copia al abrir y se lee a demanda cuando el host lo restaura.
- El build web de capynote no tiene historial: conserva `history.bundle` intacto byte a byte al guardar y no lo interpreta. El historial git solo existe en los hosts nativos (escritorio y capy).
