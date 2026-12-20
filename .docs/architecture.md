# Arquitectura

> **Estado:** diseño acordado, workspace armado (S0), núcleo del formato en memoria (S1), historial nativo en `crates/capynote-history` (S2), bindings WASM (S3) y editor reutilizable en `packages/editor` (S4). Cada punto del [roadmap](roadmap.md) que se termina vuelve verdad una parte de este documento y la actualiza contra el código.

## 1. Vista general

```mermaid
flowchart LR
  editor["packages/editor (Svelte 5)"] -->|NoteHost| host["Host: web, escritorio o capy"]
  editor -->|"open, pack, limits"| wasm["crates/capynote-wasm"]
  wasm --> core["crates/capynote-core"]
  host -->|bytes| disk["Disco, OPFS o IPC de capy"]
  host -->|"historial (solo nativo)"| history["crates/capynote-history"]
  history --> core
  capy["capy (capy-note)"] --> core
```

## 2. Módulos

| Módulo | Responsabilidad | No hace |
| --- | --- | --- |
| `crates/capynote-core` | Zip en memoria (`open`, `inspect`, `pack`, `source_version`), umbrales en `limits()`, avisos al editar (`threshold_warnings`), estimación de memoria, `history.bundle` a demanda (`bundle_bytes`) y validación de la forma del árbol del historial (`TreeShape`); `inspect` avisa si `history.bundle` supera el umbral de 50 MB sin bloquear ni recortar | Acceso a disco, red, reloj o APIs del SO; compila nativo y a `wasm32-unknown-unknown` |
| `crates/capynote-history` | Historial git nativo en memoria sobre `gix-object`, `gix-pack`, `gix-hash` y `gix-zlib`: `import_bundle`, `history_needs`, `status`, `checkpoint`, `jump`, `trim`, `export_bundle` con reutilización de bytes comprimidos, bundle v2 con `HEAD`/`main`/`refs/capy/tip`, lector no confiable con presupuesto de memoria, forma del árbol memorizada y trailers | Acceso a disco, red, proceso, reloj o APIs del SO; compila solo en hosts nativos (no `wasm32`) |
| `crates/capynote-wasm` | Expone el core a JS con `wasm-bindgen` (objetivo `web`, módulo ES): `open`, `assetBytes`, `bundleBytes`, `inspect`, `sourceVersion`, `limits`, `thresholdWarnings`, `pack`; el historial viaja como bundle opaco por índice y no se agregan funciones de historial | Lógica propia del formato; la validación de entrada y el armado de respuestas viven en `src/glue.rs` |
| `packages/core-wasm` | Módulo ES que envuelve el WASM generado en `pkg/` (ignorado por git) y expone la API pública al editor; `scripts/build.mjs` compila el crate, corre `wasm-bindgen --target web` y `wasm-opt -Oz` si hay binaryen compatible | Lógica del formato; binarios por JSON, base64 o arreglos de números |
| `packages/editor` | Editor Svelte 5 reutilizable: `doc.js`/`dom.js`/`editing.js` con el modelo `doc.json ↔ note.md` y DOM; `tableWidths.js`/`tableDom.js`; componentes `NoteEditor`, `Editor`, `Toolbar`, `Subbar`, `ChipView`, `HistoryPanel`, `WarningsDialog`; lógica de edición en módulos `.js` (`editor/controller.js`, `editor/blocks.js`, `editor/clipboard.js`, `editor/tables.js`, `editor/images.js`, `editor/selection.js`, `editor/undo.js`); `core.js` envuelve `packages/core-wasm`; `i18n.js`/`locales/en.js`; `theme.css`; `host.js` documenta `NoteHost` y `testing/memoryHost.js` es el host en memoria de los tests | Llamar a Tauri, al disco, a la red o a APIs de archivo del navegador; el formato se lo pide a `packages/core-wasm` y el entorno a `NoteHost`; solo el host mueve bytes |
| `apps/web` | WebHost + build estático, PWA y `capynote.html` | — |
| `apps/desktop` | DesktopHost Tauri v2 | Lógica del formato |

## 3. NoteHost

Única frontera entre el editor y el entorno. Cada host es delgado y solo mueve bytes. El contrato completo con tipos JSDoc vive en [`packages/editor/src/host.js`](../packages/editor/src/host.js); esta sección es la referencia acordada.

- **Bytes:**
  - `openFile(): Promise<{ path, bytes: Uint8Array } | null>`: abre la nota que se va a editar o devuelve `null` para una nota nueva sin guardar.
  - `saveFile({ path, bytes: Uint8Array }): Promise<{ path? } | void>`: escribe el zip ya empaquetado; el host decide disco/subida y escritura atómica.
  - `stageAsset({ name, bytes: Uint8Array }): Promise<{ stagedName, sizeBytes? }>`: guarda un binario elegido, pegado o soltado y devuelve el nombre opaco de staging.
  - `readAsset(stagedName): Promise<Uint8Array>`: lee un binario previamente stageado. Los adjuntos que ya venían en la nota se leen con `core.assetBytes`.
  - `pickFile(options?): Promise<Array<{ name, bytes: Uint8Array }>>`: selector del host para imágenes, video o audio; devuelve bytes, nunca rutas ni base64.
- **Sistema:** `clipboard` (`readText?`, `writeText?`, `readImage?` → `{ bytes, type?, name? } | null`), `t(texto, params?)` (override opcional de i18n), `notice(texto)` y `confirm(request)` (confirmación nativa opcional; el editor usa su `WarningsDialog` por defecto y solo llama a `confirm` si `features.nativeConfirm` es `true`).
- **`features`:** `{ history: boolean, clipboardImage: boolean, ... }`. El historial solo se muestra, consulta y actualiza si `features.history` es `true`; `clipboardImage` habilita el pegado de imágenes desde el portapapeles del host; `nativeConfirm` habilita `system.confirm`. Un host que no soporta una capacidad la expone en `false` y el editor oculta o deshabilita la UI correspondiente.
- **`history` (opcional):** `{ status(), checkpoint(request), jump(id) }`. Se lee únicamente cuando `features.history` es `true`. `status()` devuelve `{ commits: [{ id, message, time, trailers }], current, undo, redo, total }`; `checkpoint` recibe `{ markdown, docJson, title, message, clockMs, assets: [{ name, bytes }] }` y devuelve el estado; `jump` devuelve `{ markdown, docJson, meta, title, sourceVersion, assets: [{ name, bytes }] }`. En web no existe este objeto: `history.bundle` viaja como bytes opacos y se conserva byte a byte al guardar.
- **`actions`:** botones extra que el host agrega a la barra (`{ id, label, title?, run(context)?, onClick(context)? }`); `context` aporta `host`, `getDoc`, `getMarkdown`, `save` y `notice`. Capy agrega ahí «Exportar prompt» y «Pegar en la terminal de un agente».
- **Avisos:** abrir una nota con avisos de `core.inspect` y cruzar un umbral al editar se confirman siempre en `WarningsDialog`; el diálogo no tiene opción de silenciar y el editor jamás la agrega.

| Host | Archivos | Staging y borradores |
| --- | --- | --- |
| WebHost | File System Access en Chrome y Edge; `<input type=file>` + descarga en Firefox y Safari | OPFS / IndexedDB |
| DesktopHost | Lectura y escritura atómica, diálogos nativos, asociación de `.capynote` | `dirs` (AppData, Application Support, XDG) |
| CapyHost | `invoke` de capy (también en `capy-web`) | El staging de capy |
| Test host | `packages/editor/src/testing/memoryHost.js`, en memoria | Map en memoria, con historial falso opcional |

## 4. Reglas transversales

- **Lo que corre en cada tecla queda en JS.** WASM solo para abrir, guardar, empaquetar y validar.
- **Binarios sin copia ni base64:** `Uint8Array` entre JS y WASM; en web los adjuntos se cortan del `File` con `Blob.slice` y se muestran con `URL.createObjectURL`. WASM solo lee el índice del zip y `doc.json`; al abrir tampoco materializa `history.bundle`, que se lee a demanda con `bundle_bytes` por su índice y tamaño declarados.
- **Carga diferida:** el WASM se carga al abrir la primera nota; Excalidraw y Mermaid, al usarlos.
- **Offline:** ninguna petición de red después de cargar; CSP sin orígenes externos.
- **Multiplataforma:** el core no usa `umask`, `/tmp`, `XDG_*`, permisos Unix ni separadores `/` fijos.
- **Web sin historial:** el build web es vista y edición, sin git. `history.bundle` viaja como bytes opacos y se conserva byte a byte al guardar; el historial solo existe en los hosts nativos (escritorio y capy), con `crates/capynote-history`, y `cargo tree` de `capynote-wasm` no incluye ningún crate `gix-*`.

## 5. Bindings WASM

- **Crate:** `crates/capynote-wasm` es glue fina sobre `capynote-core`; `src/glue.rs` valida la entrada de `pack` y arma las respuestas, con tests unitarios en Rust. `src/history.rs` conserva el paso directo del bundle como bytes opacos por índice; no expone funciones de historial y no depende de `crates/capynote-history`.
- **Paquete JS:** `packages/core-wasm` publica `index.js` como módulo ES. `pnpm --filter capynote-core-wasm build` corre `cargo build --target wasm32-unknown-unknown --release -p capynote-wasm`, verifica que `wasm-bindgen --version` coincida con el crate fijado en `Cargo.lock` y ejecuta `wasm-bindgen --target web` hacia `packages/core-wasm/pkg/` (generado e ignorado por git); después aplica `wasm-opt -Oz` si encuentra una versión compatible (binaryen 134 o posterior; las anteriores no soportan tablas externref). El script informa el tamaño crudo y gzip y falla si supera 300 KB gzip.
- **Inicialización:** `await init(source?)` carga el WASM una vez. En el navegador se omite `source` y el módulo generado resuelve el `.wasm` por `import.meta.url`; en Node los tests le pasan los bytes porque `fetch` no lee `file://`.
- **API:** nombres camelCase en JS y errores del core como `Error` de JS con el mensaje en español tal cual.
  - `open(bytes: Uint8Array)` devuelve `{ markdown, docJson, title, meta, sourceVersion, readOnlyReason, assets: [{ path, name, sizeBytes, index }], history: { index, sizeBytes } | null }`. `docJson` y `readOnlyReason` son `null` cuando no aplican; `history` describe la entrada de `history.bundle` sin materializarla.
  - `assetBytes(bytes, index)` y `bundleBytes(bytes, index)` devuelven `Uint8Array` leyendo la entrada del zip por su índice.
  - `inspect(bytes)` devuelve el resultado de `inspect` del core (incluidos `warnings`) más `neededBytes` y `neededMemory`.
  - `sourceVersion(bytes)` devuelve un número; si supera `limits().maxDocVersion` la nota entra por el camino de solo lectura.
  - `limits()` devuelve el objeto de umbrales y extensiones del core (incluido `maxHistoryBundleBytes`) más `wasmMemoryBudget` y `wasmMaxBufferBytes`.
  - `thresholdWarnings(before, after)` recibe dos snapshots y devuelve los avisos que cruzan un umbral.
  - `pack(input, assets: Uint8Array[], bundle?: Uint8Array)` devuelve `Uint8Array`. `input` es un objeto JS sin campos binarios (`markdown`, `docJson`, `meta`, `title`, `sourceVersion` obligatorio, `clockMs` y `assets: [{ exportName }]`); el wrapper pasa `markdown`, `docJson` y `meta` como argumentos de texto separados a WASM y solo serializa a JSON los metadatos chicos (`title`, `sourceVersion`, `clockMs` y los nombres de adjuntos). Los bytes de cada adjunto y el bundle viajan como argumentos `Uint8Array` separados, en el mismo orden. Nunca se pasan binarios por JSON, base64 ni arreglos de números.
- **Copias y memoria:** el zip queda una sola vez en JS (`Uint8Array`); ninguna llamada guarda una copia en WASM entre llamadas. Cada función copia el archivo completo una vez de JS a la memoria lineal de WASM al entrar (`&[u8]`) y lo libera al salir: `open`, `inspect` y `sourceVersion` pagan una copia del zip aunque hagan varias pasadas internas; `assetBytes` y `bundleBytes` copian el zip entero una vez por llamada más los bytes del adjunto o bundle que devuelven; `pack` copia cada adjunto y el bundle una vez hacia WASM y el zip resultante una vez hacia JS. Las respuestas de texto (`markdown`, `docJson`, `meta`, `title`) se copian una vez como UTF-8. En `pack`, `markdown`, `docJson` y `meta` se copian una sola vez de JS a WASM como `String` UTF-8 y se mueven al core sin escape JSON ni copia extra; solo los metadatos chicos y los snapshots de `thresholdWarnings` usan texto JSON. El wrapper JS hace los chequeos de tamaño antes de llamar a WASM, así que un rechazo no copia nada a la memoria lineal; el glue Rust los repite antes de cualquier `to_vec` y una vez más antes de reservar la salida.
- **Presupuesto de memoria y búfer:** wasm32 tiene 4 GiB de espacio de direcciones y la memoria lineal no se reduce al liberar: tras una operación grande el máximo alcanzado queda reservado hasta recargar la instancia. `WASM_MEMORY_BUDGET` fija 3 GiB y se expone como `limits().wasmMemoryBudget` para que los hosts lo sumen a su chequeo de memoria. Antes de hacer la copia a WASM, `index.js` rechaza con el error español «la nota no entra en la memoria del navegador» si `bytes.byteLength` supera el presupuesto en `open`, `assetBytes` y `bundleBytes`, o si la suma de `markdown`, `docJson`, `meta` y los metadatos (cada uno como `length * 3`, cota superior de UTF-8) más los `byteLength` de adjuntos y bundle lo supera en `pack`. En Rust, `open`, `assetBytes` y `bundleBytes` rechazan además si el zip más los tamaños declarados de sus entradas supera el presupuesto (los del zip, con el lector contado protegiendo cabeceras que mienten), y `pack` hace lo mismo con las entradas más el pico de salida. Como wasm32 no puede asignar un bloque mayor que `isize::MAX` (2 GiB) y el `Vec` de salida duplica su capacidad al crecer, `WASM_MAX_BUFFER_BYTES` fija 1 GiB y se expone como `limits().wasmMaxBufferBytes`: se rechaza con el error español «la nota supera el tamaño máximo de un búfer y no entra en la memoria del navegador» si el zip de `open`, un adjunto, el bundle o la estimación del zip de salida lo supera. `pack` reserva la salida con `try_reserve_exact` en el core y cuenta el pico de una reallocación que duplica el búfer (entradas + 3 × estimación de salida) en el presupuesto de 3 GiB; si la reserva falla, el core devuelve un error español. Así se evita el `RuntimeError: unreachable` que deja la instancia inservible.

## 6. Decisiones

| # | Decisión | Por qué |
| --- | --- | --- |
| D1 | Repo propio `capynote`, público, MIT | El editor sirve fuera de capy (web y escritorio) y en Linux, macOS y Windows; capy es solo Linux. |
| D2 | Modelo del documento y `doc.json ↔ note.md` en JS; zip, límites, compatibilidad e historial en Rust | El modelo corre en cada tecla y ya existe en JS (`doc.js`); reescribirlo en Rust costaría ≈1000 líneas y una frontera JS↔WASM por tecla. Rust da una sola implementación del archivo para web, escritorio y capy. |
| D3 | El formato corre siempre en WASM, también en escritorio | Un solo camino de código; el host solo mueve bytes. |
| D4 | Editor y entorno separados por `NoteHost` | El mismo editor sirve en web, escritorio y capy sin `if` por plataforma. |
| D5 | Funciones nuevas como chips de imagen con archivos asociados ([format.md §4](format.md#4-reglas-de-compatibilidad)) | Una versión vieja muestra la imagen y no borra nada; un tipo de bloque nuevo se descartaría al abrir. |
| D6 | Historial git solo en hosts nativos, en `crates/capynote-history` (crate aparte sobre `capynote-core`) y con los crates `gix-object`, `gix-pack`, `gix-hash` y `gix-zlib` (sin crate `gix` ni binario `git`); el build web no tiene historial, no compila esos crates y conserva `history.bundle` como bytes opacos byte a byte; `history.bundle` sigue siendo un `git bundle` v2 real con `<main> HEAD`, `refs/heads/main` y `refs/capy/tip` | El spike midió gitoxide nativo con lectura de deltas OFS/REF y verificación ya probadas; sacarlo del build web evita sumar ~155 KB gzip, 46 transitivas y MSRV 1.95 al WASM. La cabecera `HEAD = main` hace que `git clone` haga checkout de `main`; el bundle real mantiene `git bundle verify` y `git clone`. |
| D7 | Zip + deflate; se descartó zstd | Los adjuntos ya vienen comprimidos y van `stored`, el texto pesa pocos KB, las herramientas `unzip` habituales no abren zstd y `tar.zst` pierde el índice que permite leer un adjunto sin descomprimir todo. |
| D8 | Un archivo portable por sistema (`.exe`, `.AppImage`, `.app`) más `capynote.html` | No hay un ejecutable único con WebView para los tres sistemas; el HTML con todo incluido es el archivo único que corre en cualquier navegador. |
| D9 | capy consume core y editor como dependencia git con tag, sin npm | El único consumidor es capy; un tag fija Rust y JS a la vez. |
| D10 | Diagramas con `@excalidraw/excalidraw` compilado, cargado a demanda y sin red | Es la única forma de que se vea y funcione como Excalidraw; React queda aislado en su chunk y el editor de texto no cambia de velocidad. |
| D11 | Cada punto lo orquesta Claude Opus 5.5 y lo implementa DeepSeek V4.1 Flash ([skill `cn-orchestrate`](../.agents/skills/cn-orchestrate/SKILL.md)) | Implementación barata y revisión fuerte: Opus prepara, audita y corrige; DeepSeek escribe. |
| D12 | Builds de macOS y Windows sin firmar en v1 | Firmar cuesta una cuenta de Apple y un certificado; se documenta cómo abrirlos. |
| D13 | `wasm-bindgen` con objetivo `web` (módulo ES) generado en `packages/core-wasm/pkg/` y envuelto por `packages/core-wasm/index.js`; el archivo cruza como `Uint8Array` una vez por llamada | El paquete se importa directo en navegador, WebView de escritorio y Vitest en Node sin framework extra; mantiene el binario fuera de JSON y acota las copias a una por llamada |
| D14 | La UI de historial depende de `NoteHost.features.history`; el host web lo declara en `false` y nunca recibe ni llama al objeto `history`; los hosts nativos lo declaran en `true` y aportan `status`, `checkpoint` y `jump` | Un solo editor sirve en web (sin git, `history.bundle` opaco byte a byte) y en hosts nativos sin ramas por plataforma ni botones de historial que fallen; `HistoryPanel` solo se monta cuando el host lo soporta |
