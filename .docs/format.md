# Formato `.carpi`

El formato es un contrato entre capy y carpinote: los dos leen y escriben exactamente lo mismo. `crates/carpinote-core` implementa el núcleo en memoria; capy (`crates/capy-note/src/archive.rs` y `app/src/notes/doc.js`) es la referencia de paridad de los golden tests.

## 1. Contenido del zip

| Entrada | Contenido | Compresión |
| --- | --- | --- |
| `note.md` | Markdown legible, con las imágenes como `assets/NN-nombre.ext` | deflate |
| `doc.json` | `{ version, title, blocks[] }`: la fuente de verdad al abrir | deflate |
| `meta.json` | `{ version, title, updatedAt, app }` | deflate |
| `history.bundle` | `git bundle` v2 con los checkpoints (opcional) | stored |
| `assets/NN-nombre.ext` | Adjuntos, numerados según su orden en el documento | stored si ya vienen comprimidos, si no deflate |

- **Bloques:** `paragraph`, `heading` (`level` 1–6), `bullet`, `numbered` y `check` (con `indent` 0–4; `check` lleva `checked`), `quote`, `codeblock`, `table` (`rows[r][c]` con runs) y `divider`.
- **Runs:** `{ type: "text", text, bold, italic, underline, strike, code, link, linkChip? }` o el chip `{ type: "chip", id, archivePath, assetName, caption, width, height, sizeBytes, media? }`.
- **Al abrir** se usa `doc.json`; si falta, se parsea `note.md`.
- **Al guardar** se descartan las entradas zip desconocidas y los adjuntos no referenciados, igual que capy; el empaquetado escribe solo `note.md`, `doc.json`, `meta.json`, `history.bundle` y los adjuntos usados por el documento (y sus archivos asociados). Esta regla aplica también a una nota abierta por un lector viejo: si una versión no entiende una entrada desconocida o un `assets/*` que ningún chip referencia, no lo conserva al reempaquetar (hay un test de lector viejo en `crates/carpinote-core`).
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

Una nota no tiene límites obligatorios de contenido: puede superar estos valores. Al abrirla o al hacer la acción que cruza un umbral, carpinote avisa antes de continuar y deja seguir sin recortar contenido ni archivos; el aviso no se puede silenciar.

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

- **Rutas inseguras:** se rechazan las rutas absolutas, con `..` o que escapan del zip. `is_plain_name` (nombres de archivo planos sin separadores, ocultos, `:`, caracteres de control, caracteres prohibidos, dispositivos reservados de Windows como `CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9` con cualquier extensión y terminaciones en punto o espacio) se exige al escribir nombres en disco (staging y exportación). Al leer una nota o un historial se aceptan los nombres que capy acepta (`aux.png`, nombres con `:`, ocultos, etc.): el `archivePath` y el nombre del asset se conservan intactos y el host los mapea a un nombre de staging seguro (por ejemplo `load-<entrada>-<nombre-seguro>`) en lugar de rechazar la nota.
- **Archivos repetidos:** se rechazan destinos repetidos o un archivo repetido con distinto destino.
- **Falta de espacio libre:** se rechaza escribir si lo necesario más un margen fijo de `512 MiB` no entra; en salto de historial en Unix también se comprueban los inodos libres disponibles.
- **Falta de memoria libre:** se rechaza abrir, guardar, importar historial o saltar a un checkpoint si lo necesario (incluidos los blobs de adjuntos y las copias que conserva el historial) más un margen de `max(512 MiB, 10 % de la RAM)` no entra en la memoria disponible.
- **Cabeceras zip que mienten:** se corta con error si una entrada produce más bytes descomprimidos que los declarados.
- **Versión más nueva:** se rechaza escribir sobre una nota cuya versión soportada sea mayor que la actual; tampoco se reemplaza un archivo en disco cuya `source_version` sea futura.

## 4. Reglas de compatibilidad

Son la condición para agregar funciones sin perder datos. Todo cambio del formato las respeta y las prueba ([skill `cn-change-format`](../.agents/skills/cn-change-format/SKILL.md)).

1. **Solo lectura → no se reescribe.** Una nota con una versión mayor que la soportada se abre en solo lectura y con aviso; nunca se reescribe. También queda en solo lectura, con el motivo explícito y conservando su versión declarada, si `doc.json` o `meta.json` superan la profundidad máxima de JSON (128 niveles): el motivo es «doc.json demasiado anidado» o «meta.json demasiado anidado». En ambos casos nunca se reescribe y `pack` se niega a guardarla.
2. **Los campos desconocidos de bloques, chips y `meta.json` se conservan** al guardar.
3. **Archivos asociados y entradas desconocidas.** Un chip declara los archivos que dependen de él (`files: [...]`). El empaquetado los conserva aunque no entienda el chip; en cambio descarta las entradas zip desconocidas y los `assets/*` que ningún chip referencia (solo sobreviven la imagen principal y los `files` referenciados), igual que capy. Los nombres de asset que capy acepta pero `is_plain_name` rechaza (por ejemplo `aux.png` o `a:b.png`) se leen sin cambios y se mapean a nombres de staging seguros; el host nunca escribe ese nombre tal cual en disco.
4. **Las funciones nuevas viajan como chips de imagen.** `archivePath` apunta a la imagen final (SVG o PNG) y un campo propio guarda el origen. Una versión que no lo entiende muestra la imagen y conserva el resto. No se crean tipos de bloque nuevos: una versión vieja descarta los bloques que no conoce.
   **Imagen anotada:** `archivePath` es el PNG aplanado, `files` incluye el original con `role: "original"` y el chip lleva `annotation: { "version": 1, "layers": [...] }`. Las coordenadas están en píxeles del original, o de la imagen editada si tiene ediciones:
   - `{ "type": "arrow", "x1", "y1", "x2", "y2", "color": "#rrggbb", "width" }`
   - `{ "type": "rect", "x", "y", "w", "h", "color": "#rrggbb", "width" }`
   - `{ "type": "pen", "points": [x1, y1, x2, y2, …], "color": "#rrggbb", "width" }`; un solo punto es un punto dibujado.
   - `{ "type": "text", "x", "y", "text", "size", "color": "#rrggbb" }`; `x`, `y` es la esquina superior izquierda y `text` admite `\n`. La fuente es la del sistema: el PNG aplanado conserva el aspecto con que se escribió.
   - `{ "type": "number", "x", "y", "n", "radius", "color": "#rrggbb" }`: un círculo con el número `n` (entero de 1 a 9999) centrado en `x`, `y`.

   Un tipo de capa nuevo no cambia `version`: quien no lo conoce no permite editar y conserva todo. Sin capas ni ediciones, el chip vuelve a apuntar al original y pierde `annotation`.

   **Imagen editada:** pixelar, recortar y agregar espacio conservan el original intacto en `files` (`role: "original"`). El chip lleva `annotation: { "version": 2, "width", "height", "layers": [...], "edits": [...] }` y `archivePath` es la imagen ya editada: PNG, o JPEG si el original lo es y no hay capas. `width` y `height` son el tamaño del original al editarlo. Las ediciones se aplican en orden, cada una en píxeles enteros de la imagen que deja la anterior, y las capas usan las coordenadas del resultado:
   - `{ "type": "pixelate", "x", "y", "w", "h", "block" }`; `block` es el lado de cada bloque.
   - `{ "type": "crop", "x", "y", "w", "h" }`
   - `{ "type": "expand", "left", "top", "right", "bottom", "color": "#rrggbb" | null }`; `null` deja el espacio transparente.

   La versión es 2 solo si hay ediciones guardadas; con capas solas sigue siendo 1 y la nota no cambia de versión. Quien solo conoce la versión 1 muestra la imagen editada, no permite editarla y conserva todo: si ignorara `edits`, mostraría lo tapado y descolocaría las capas. Una edición desconocida, fuera de la imagen o que supera los límites de `annotate/edits.ts` (200 ediciones y 2^30 píxeles dibujados entre todas; original de hasta 65 535 px por lado y 2^28 píxeles; al agregar espacio, 8192 px por lado y 8192² en total) tampoco se puede editar, ni una lista cuyo tamaño declarado no coincide con el de la imagen, y se conserva todo. «Aplicar sin vuelta atrás» incrusta las ediciones en el original y no deja rastro de ellas en el chip (D28).

   **Diagrama Mermaid:** `archivePath` es el SVG, `files` incluye un `.md` con el código en un bloque ```` ```mermaid ```` (`role: "source"`) y el chip lleva `diagram: { "kind": "mermaid", "version": 1, "code": "…" }`. Al editar manda `code`; el SVG y el `.md` se regeneran. En `note.md` el código sale en un bloque ```` ```mermaid ```` después del bloque que contiene la imagen. Quien no conoce ese `kind` o `version` muestra la imagen y conserva todo.

   **Diagrama Excalidraw:** `archivePath` es el SVG, con las fuentes que usa incrustadas y el aspecto elegido: claro sobre fondo blanco (por defecto), oscuro, o sin fondo con trazo oscuro o claro; `files` incluye la escena estándar `.excalidraw` (`role: "source"`) y el chip lleva `diagram: { "kind": "excalidraw", "version": 1 }`. Al editar manda la escena. El aspecto se guarda en su `appState`: `exportBackground` (`false`: sin fondo) y `exportWithDarkMode` (`true`: colores oscuros, ya escritos en el SVG); si faltan, es el claro. carpinote 0.1.9 y anteriores no los conocen: al editar el dibujo conservan las figuras, pero lo devuelven al aspecto claro. Un `.excalidraw` importado conserva su nombre. Convertir un diagrama Mermaid mantiene `id` y `caption`, y sustituye el `.md` y `code` por la escena. Con otro `kind` o `version`, sin escena o con una escena ilegible, la imagen se ve, no se puede editar y se conserva todo.
   **Chip de URL (excepción):** es un run de texto con `link` y `linkChip: { "icon"?: "<id>" }`, no un chip de imagen. Sin `icon`, el icono sale del dominio; con él, es un sitio de `sites.ts` o un icono genérico de `linkIcons.ts`. Un `icon` desconocido se muestra con el del dominio y se conserva, igual que los demás campos de `linkChip`. La nota sigue en v3: quien no conoce el campo muestra un enlace normal con su título y, si guarda, pierde solo el aspecto de chip. Sin un `link` permitido, `linkChip` se descarta y queda el texto. En `note.md` es `[título](url)`, con los corchetes del título escapados y los paréntesis de la dirección como `%28` y `%29` (D41).
5. **Los límites no bloquean; los avisos tampoco se pueden silenciar.** Los umbrales de [§3](#3-umbrales-de-aviso) solo avisan antes de continuar y dejan seguir sin recortar nada. Los archivos asociados no cuentan como adjuntos aparte, pero suman al tamaño total. Solo bloquean las comprobaciones de seguridad del dispositivo: rutas inseguras, archivos repetidos, falta de espacio libre o de memoria, cabeceras zip que mienten sobre el tamaño y escribir sobre una versión más nueva.

## 5. Salida estable

- Con la misma entrada y el mismo reloj, capy y carpinote escriben los mismos bytes.
- `meta.updatedAt` y las fechas de las entradas del zip dependen del reloj: los tests golden inyectan un reloj fijo.
- `note.md` y `doc.json` tienen golden tests de salida completa.
- En el historial, carpinote escribe las fechas de commit en UTC (`+0000`) mientras capy usa la zona horaria local: con el mismo reloj los ids de commit pueden diferir entre ambos, pero cada uno lee correctamente los bundles del otro (la zona horaria se ignora al leer el instante).

## 6. Historial

- Repo git en memoria con `main` (posición actual) y `refs/capy/tip` (punta, para rehacer). Vive en `crates/carpinote-history`, un crate nativo aparte sobre `carpinote-core` que usa `gix-object`, `gix-pack`, `gix-hash` y `gix-zlib` (sin crate `gix` ni binario `git`) y no usa disco, reloj, proceso ni APIs del SO. No se compila a `wasm32`.
- El build web de carpinote no tiene historial: `history.bundle` viaja como bytes opacos, se conserva byte a byte al guardar y no se interpreta. El historial git solo existe en los hosts nativos (escritorio y capy).
- Checkpoint tras 700 ms sin escribir y en cada acción estructural. Si el árbol nuevo es igual al de `main`, no se crea commit. La identidad de autor y committer es `capy notes <notes@capy.local>`, la fecha sale del reloj inyectado en segundos UTC (`+0000`) y la salida es determinista: mismas entradas y mismo reloj → mismos bytes.
- Mensaje: el mensaje libre del usuario se limpia igual que capy (se filtran los caracteres de control, incluidos los saltos de línea, se toman hasta 80 caracteres, se recorta y si queda vacío es `Edit`); no se interpretan líneas con forma de trailer dentro del mensaje del usuario. Los trailers (`Clave: valor`, por ejemplo `Asset: <chip id>`, con continuación opcional con sangría) solo provienen de entrada estructurada (`checkpoint_with_trailers`, `checkpoint_prepared_with_trailers`, `format_commit_message`/`format_message`) y se guardan como último párrafo del commit; al leer el historial, `status` los parsea del mensaje del commit y `parse_trailers`/`format_trailers` los leen y escriben.
- El `meta.json` del historial se arma en el core a partir del título exactamente como capy: `serde_json::to_string_pretty(json!({ "version": 3, "title": title }))`, con el orden de claves de `serde_json` (título antes que versión) y sin salto de línea final. Los insumos del fixture `v3-history` producen el árbol `962d5660279a146699e35ca7036513932c00e3bc`.
- La forma del árbol es fija antes de cualquier checkout: la raíz solo admite `note.md`, `doc.json` y `meta.json` como blobs regulares `100644`/`100755` y opcionalmente un árbol `assets` (`040000`); cualquier otra entrada en la raíz, incluidos dotfiles como `.gitattributes` o `.gitmodules`, se rechaza. El árbol `assets`, si existe, solo contiene blobs regulares `100644`/`100755` directamente bajo `assets/` con nombres planos compatibles con capy (`is_archive_asset_name`: sin `/`, `\` ni NUL, por ejemplo `aux.png` o `a:b.png`), sin subárboles, symlinks (`120000`) ni submódulos (`160000`); esos nombres se conservan en el historial y el host los mapea a nombres de staging seguros al escribir en disco. Se valida con `TreeShape`/`validate_history_entry` cada commit alcanzable al importar y el objetivo al saltar; los árboles se recuerdan por id (raíz y `assets` por separado) para validar una sola vez los subárboles compartidos. Los árboles se recorren con `TreeRefIter` y referencias prestadas sin reservar por entrada, comprobando orden canónico y duplicados.
- `status` devuelve `current`, `undo`, `redo`, `total` y hasta 80 commits con `id`, `message`, `time` y `trailers`. `jump` (y `jump_with`, que primero pasa solo los tamaños y nombres de los adjuntos a `prepare` para comprobar recursos, recién después materializa los blobs y ejecuta `commit` antes de mover `main`) mueve `main` a un commit ancestro de `refs/capy/tip`, conserva la punta para rehacer y devuelve los archivos como los lee capy: si un texto no es UTF-8, `note.md` queda vacío y `doc.json` queda en `None`; `meta.json` inválido cae a `{}`. Un checkpoint después de un salto encadena sobre `main` y pasa a ser la nueva punta. En escritorio, los adjuntos de archivo se preparan al abrir como `load-<entrada>-<nombre-seguro>` inmutables y los de un salto reciben un nombre nuevo; un checkpoint usa ese `stagedName` único, nunca el nombre plano del árbol, de modo que saltar y deshacer no rebindea bytes.
- `trim` conserva los últimos 80 commits replicando a capy: reescribe la cadena con los mismos árboles, el mensaje completo (asunto, cuerpo y trailers; las historias de capy sin trailers quedan byte a byte iguales), autor y committer `capy notes <notes@capy.local>`, fecha de autor igual a la de committer en UTC (`+0000`), `main` en el commit reescrito que corresponde a `main` o en la raíz si se descartó, `refs/capy/tip` en la nueva punta y poda los objetos inalcanzables.
- `history.bundle` es un `git bundle` v2 real: cabecera `# v2 git bundle`, `<main> HEAD`, `<main> refs/heads/main`, `<tip> refs/capy/tip`, línea en blanco y un pack v2 con trailer SHA-1. `HEAD = main` hace que `git clone` haga checkout de `main`. Al exportar se incluyen los objetos alcanzables desde `main` y `refs/capy/tip` en orden determinista, reutilizando los bytes comprimidos importados de los objetos sin cambios (los deltas se reemiten como `REF` si su base sigue alcanzable; si no, se escriben como base completa) y solo se descomprimen los objetos nuevos.
- `history_needs(bundle)`/`history_needs_with_budget(bundle, memoryBudget)` devuelven `{ objects, bytes, payloadBytes, compressedBytes, warnings }` sin materializar objetos: cuentan las entradas del pack, los bytes resultantes de los objetos más un costo fijo de 384 B por objeto (`OBJECT_OVERHEAD_BYTES`), los bytes de payload inflados (datos base e instrucciones de delta) y los bytes comprimidos conservados por entrada; las advertencias no bloquean. El presupuesto del host también acota la cantidad de objetos a `presupuesto / 384`. Los hosts los usan para estimar memoria y disco.
- **Memoria y límites del lector no confiable:** `import_bundle` recibe el presupuesto de memoria del host y, antes de asignar, comprueba contra él los tamaños declarados (payloads, resultados, bytes comprimidos conservados y el costo fijo por objeto), y limita la cantidad de objetos a `presupuesto / 384`; las cadenas de deltas se limitan a 50 eslabones y se detectan ciclos; las bases se resuelven desde los objetos ya decodificados (memorizados por id) y el trabajo acumulado de deltas se acota a `min(4 × presupuesto, 8 GiB)`. Los topes fijos de 20 000 objetos y 512 MiB son umbrales de aviso: no bloquean notas legítimas, y solo bloquea que el historial supere el presupuesto de memoria del host o la seguridad del dispositivo. Se rechazan prerrequisitos y capacidades desconocidas del bundle, se verifica el trailer SHA-1 del pack y cada id de objeto, y cualquier fallo (incluida una entrada truncada o malformada bajo un trailer válido) devuelve un error en español sin `panic`. Si el bundle no se puede leer, en web `history.bundle` sigue siendo bytes opacos que se conservan intactos al guardar; en escritorio el historial no está disponible con el error, `history_export` devuelve el bundle original intacto para que guardar no lo altere y no se permiten checkpoints nuevos (ver [security.md](security.md)).
- **Umbral de aviso de 50 MB:** `MAX_HISTORY_BUNDLE_BYTES` se expone como `maxHistoryBundleBytes` en `limits()` e `inspect` avisa si `history.bundle` lo supera. Sigue la política de avisos: nunca rechaza la nota ni compacta o recorta datos. capy usa el mismo core, así que el aviso también aplica allí.
