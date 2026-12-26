# Terceros

Inventario de código, dependencias y recursos que vienen de otros proyectos: de dónde salen, cómo entran al repo y su licencia. Al copiar, adaptar o actualizar algo de otro proyecto, se actualiza este documento en el mismo commit.

## 1. Código que viene de capy

capy es el proyecto del mismo autor y la implementación de referencia del formato y del editor. capy no tiene archivo `LICENSE`; el mismo autor relicencia en carpinote el código que se trae de ahí bajo MIT, la licencia de este repo (`LICENSE`). Todo lo copiado de capy es compatible con MIT (MIT-compatible) por esa relicencia y se registra aquí en el mismo cambio.

| Origen en capy | Destino en carpinote | Cuándo | Licencia |
| --- | --- | --- | --- |
| `crates/capy-note` (`archive.rs`, `history.rs`, `lib.rs`) | `crates/carpinote-core` (archivo y límites) y `crates/carpinote-history` (semántica del historial, commit, meta y trailers) | S1 y S2 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/doc.js` (commit `17da574`) | `packages/editor/src/document/` (`runs.ts`, `segments.ts`, `blocks.ts`, `docJson.ts`, `markdown.ts`, `assetPlan.ts`, `fileNames.ts`, `formatLimits.ts`, `links.ts` e `imageSize.ts`) | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/dom.js` (commit `17da574`) | `packages/editor/src/editor/dom.ts` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/editing.js` (commit `17da574`) | `packages/editor/src/editor/editing.ts` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/NotePanel.svelte` (commit `17da574`) | `packages/editor/src/NoteEditor.svelte` y componentes `Editor`, `Toolbar`, `Subbar`, `ChipView`, `HistoryPanel`, `WarningsDialog`; controladores `editor/*.js` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/notes.test.js` (commit `17da574`) | `packages/editor/src/document/notes.test.js` (adaptado a límites del core y a `@/`) | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/viewers/tableWidths.js` y `tableWidths.test.js` | `packages/editor/src/document/tableWidths.ts` y `tableWidths.test.js` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/viewers/tableDom.js` y `tableDom.test.js` | `packages/editor/src/editor/tableDom.ts` y `tableDom.test.js` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/lib/i18n.js` y las claves de notas de `app/src/lib/locales/en.js` | `packages/editor/src/i18n.ts` y `locales/en.ts` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/lib/Icon.svelte` (geometría Lucide-style de los íconos usados) | `packages/editor/src/ui/Icon.svelte` y `ui/icons.ts` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/theme.css` (tokens de color, tipografía y forma) | `packages/editor/src/theme.css` con prefijo `--cn-*` | S4 | MIT (relicenciado por el mismo autor) |

Desde el PR #22 de capy (2026-12-21) capy consume el core, el historial y `packages/editor` de este repo (en la revisión que fija se llaman `capynote-*`) por ruta relativa a un checkout hermano, con la revisión fijada por SHA en su `.capynote-rev`; el editor duplicado de `app/src/notes` se eliminó y los bugs se arreglan solo en `packages/editor`.

## 1.1 Dependencias agregadas en S4 y S5

S4 no agrega dependencias externas: `packages/editor` depende del paquete del workspace `carpinote-core-wasm` y usa las versiones de Svelte, Vite, Vitest y happy-dom ya registradas en §2. S5 tampoco agrega dependencias externas: `apps/web` usa esos mismos paquetes y los del workspace `carpinote-editor` y `carpinote-core-wasm`; el service worker, el manifiesto y los iconos son propios.

Los iconos de `packages/editor/src/icons/*.svg` son las figuras sin cambios de `lucide-static` 1.96.0, con el grosor de trazo de la app (licencia ISC en `icons/LICENSE`, © Lucide Contributors; algunos derivan de Feather, MIT, © Cole Bemis). El paquete no es una dependencia: solo se usó para extraerlos. Son propios: `restore`, `pixelate`, `number`, `rowAdd`, `rowRemove`, `columnAdd` y `columnRemove`.

## 1.2 Dependencias agregadas en N5

Mermaid no declara dependencias de terceros en tiempo de ejecución; su `THIRD_PARTY_NOTICES` reconoce código adaptado de `@braintree/sanitize-url` (Braintree) y `mermaid-ascii` (Alexander Grooff), ambos MIT. Se carga solo al pegar o editar un diagrama.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `@mermaid-js/mermaid-base` | 13.0.0 | MIT | Leer y dibujar diagramas Mermaid |
| `@mermaid-js/diagram-{class,er,flowchart,gantt,gitgraph,journey,mindmap,pie,quadrant,sequence,state,timeline}` | 13.0.0 | MIT | Tipos de diagrama admitidos |

## 1.3 Dependencias agregadas en N4a

Se cargan solo al dibujar o editar un diagrama. `excalidrawOffline` (`packages/editor/vite/excalidraw.js`) modifica el paquete al compilar ([D31](architecture.md#6-decisiones)).

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `@excalidraw/excalidraw` | 0.18.1 | MIT | Editor de diagramas |
| `react`, `react-dom` | 19.3.1 | MIT | Los exige Excalidraw; ningún otro código los usa |

### Transitivas incluidas en el compilado

Obtenidas de los módulos que Rolldown deja en el resultado. El resto de lo que instala pnpm (entre otros `mermaid`, `katex`, `d3-*` y `sass`) no se distribuye.

| Licencia | Paquetes |
| --- | --- |
| MIT | `@babel/runtime`, `@braintree/sanitize-url`, `@excalidraw/laser-pointer`, `@floating-ui/*`, `@radix-ui/*`, `aria-hidden`, `canvas-roundrect-polyfill`, `clsx`, `es6-promise-pool`, `get-nonce`, `hachure-fill`, `image-blob-reduce`, `jotai`, `jotai-scope`, `lodash.debounce`, `lodash.throttle`, `nanoid`, `open-color`, `path-data-parser`, `perfect-freehand`, `pica`, `png-chunk-text`, `png-chunks-encode`, `png-chunks-extract`, `points-on-curve`, `points-on-path`, `react-remove-scroll`, `react-remove-scroll-bar`, `react-style-singleton`, `roughjs`, `scheduler`, `sliced`, `tunnel-rat`, `use-callback-ref`, `use-sidecar`, `use-sync-external-store`, `zustand`, `fuzzy` |
| Apache-2.0 | `browser-fs-access`, `crc-32` |
| MIT y Zlib | `pako` |
| CC0-1.0 | `fractional-indexing` |
| 0BSD | `tslib` |

### Fuentes

Vienen dentro de `@excalidraw/excalidraw`. Las que usa un dibujo quedan incrustadas en su SVG.

| Fuente | Licencia | Autoría |
| --- | --- | --- |
| Excalifont | OFL-1.1, según [su página](https://plus.excalidraw.com/excalifont); el archivo no la declara | © 2024 Excalidraw |
| Virgil | OFL-1.1 | © 2011 Your Own Font Foundry |
| Nunito | OFL-1.1 | © 2014 The Nunito Project Authors |
| Lilita One | OFL-1.1 | © 2011 Juan Montoreano |
| Assistant | OFL-1.1 | © 2020 The Assistant Project Authors; © 2010 The Source Sans Pro Authors |
| Cascadia Code | OFL-1.1 | © Microsoft |
| Comic Shanns | MIT | © 2018 Shannon Miwa y colaboradores |

**Xiaolai SC no se distribuye:** pesa 12,7 MB; el texto chino, japonés y coreano usa la fuente del sistema ([D31](architecture.md#6-decisiones)). Un test del build lo comprueba.

**Liberation Sans no se distribuye:** el paquete trae la versión 1.05, anterior al paso a OFL (GPL-2.0 con excepciones), y Excalidraw solo la usa en sus servidores. Un test del build lo comprueba.

## 1.4 Conversor oficial de Mermaid a Excalidraw

Es el conversor de excalidraw.com; se carga solo al convertir o insertar un diagrama Mermaid ([D35](architecture.md#6-decisiones)). `packages/editor/src/excalidraw/fromMermaid.ts` es código propio, no copia el suyo, y cubre lo que él no convierte. `@excalidraw/excalidraw` depende de una versión anterior, que pnpm instala y `excalidrawOffline` deja fuera del compilado.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `@excalidraw/mermaid-to-excalidraw` | 3.6.0 | MIT | Convertir código Mermaid en figuras de Excalidraw |
| `pele` (transitiva) | 1.13.0 | MIT; un icono de Lucide, ISC | Leer y distribuir los diagramas |
| `@excalidraw/markdown-to-text`, `nanoid` (transitivas) | 0.1.2, 4.0.2 | MIT | Texto de las etiquetas e identificadores |

Comparación de los dos conversores, probada el 2026-12-22 con Excalidraw 0.18.1 y un diagrama de cada tipo:

| | Conversor propio | `@excalidraw/mermaid-to-excalidraw` 3.6.0 |
| --- | --- | --- |
| De dónde parte | Del SVG de Mermaid 13 | Del código, que lee y distribuye `pele` 1.13.0 (MIT), compatible con Mermaid 12.1 |
| Aspecto | El mismo que la vista previa | Distribución propia, distinta de la vista previa |
| Flechas unidas a sus cajas | Solo en flujo; se tuercen al mover una caja | Flujo y estados, en ángulo recto (`elbow`); clases y ER, se tuercen |
| Secuencia, Gantt, línea de tiempo y cuadrantes | Figuras y textos sueltos | Figuras editables; en secuencia, el participante no lleva su línea |
| Mapa mental | Cajas con su texto y líneas rectas unidas | Una imagen |
| Circular, Git y journey | Piezas agrupadas con su texto | Una imagen |
| Símbolos de ER | Líneas sueltas | Excalidraw 0.18.1 no los conoce; `mermaidShapes.ts` los cambia por los más parecidos, que no distinguen «cero o muchos» de «muchos» |
| Peso añadido | Ninguno | Unos 0,8 MB de JavaScript (0,3 MB con gzip) |

## 2. Dependencias agregadas en S0

Versiones fijadas en `packages/editor/package.json` y `pnpm-lock.yaml`. Rust no agrega dependencias externas en S0 (`carpinote-core` y `carpinote-wasm` solo dependen entre sí).

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `svelte` | 5.59.2 | MIT | Framework del editor |
| `@sveltejs/vite-plugin-svelte` | 7.3.2 | MIT | Compilar componentes Svelte con Vite |
| `vite` | 8.4.0 | MIT | Build y servidor de desarrollo del frontend |
| `vitest` | 5.1.2 | MIT | Tests del frontend |
| `happy-dom` | 15.11.7 | MIT | Entorno DOM para los tests del editor |

## 3. Dependencias agregadas en S1

Versiones resueltas en `Cargo.lock`. `carpinote-core` solo usa `zip` con la función `deflate` (`default-features = false`) y `serde_json` con `raw_value`; todas compilan para `wasm32-unknown-unknown`.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `serde` | 1.0.230 | MIT OR Apache-2.0 | Derivar `Serialize`/`Deserialize` de las estructuras del core |
| `serde_json` | 1.0.157 | MIT OR Apache-2.0 | Leer y escribir `doc.json`, `meta.json` y los umbrales; `RawValue` conserva `meta.json` |
| `zip` | 2.6.1 (rango 2.4, solo `deflate`) | MIT | Leer y escribir el zip `.carpi` en memoria |

### Transitivas del core

Inventario obtenido con `cargo tree -p carpinote-core -e normal` (nativo y `wasm32-unknown-unknown`) y licencias de `cargo metadata --format-version 1 --locked`. Las versiones son las de `Cargo.lock`. `arbitrary`, `derive_arbitrary` y `crossbeam-utils` quedan en el lock como dependencias opcionales de `zip` que no se activan con `deflate`.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `serde_core` | 1.0.230 | MIT OR Apache-2.0 | Núcleo de `serde` |
| `serde_derive` | 1.0.230 | MIT OR Apache-2.0 | Proc-macro de `serde` |
| `proc-macro2` | 1.0.107 | MIT OR Apache-2.0 | Proc-macro de `serde_derive` |
| `quote` | 1.0.47 | MIT OR Apache-2.0 | Proc-macro de `serde_derive` |
| `syn` | 3.0.10 | MIT OR Apache-2.0 | Proc-macro de `serde_derive` |
| `unicode-ident` | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 | Proc-macro de `serde_derive` |
| `itoa` | 1.0.19 | MIT OR Apache-2.0 | Números de `serde_json` |
| `memchr` | 2.8.4 | Unlicense OR MIT | Búsqueda en `serde_json` y `zip` |
| `zmij` | 1.0.23 | MIT | Números de `serde_json` |
| `flate2` | 1.1.11 | MIT OR Apache-2.0 | Deflate de `zip` |
| `miniz_oxide` | 0.9.1 | MIT OR Zlib OR Apache-2.0 | Backend de deflate de `flate2` |
| `adler2` | 2.0.1 | 0BSD OR MIT OR Apache-2.0 | Checksum de `miniz_oxide` |
| `simd-adler32` | 0.3.10 | MIT | Checksum de `miniz_oxide` y `zopfli` |
| `zopfli` | 0.8.4 | Apache-2.0 | Compresor de `zip` |
| `bumpalo` | 3.20.4 | MIT OR Apache-2.0 | Arena de `zopfli` |
| `log` | 0.4.35 | MIT OR Apache-2.0 | Registro de `zopfli` |
| `crc32fast` | 1.5.6 | MIT OR Apache-2.0 | CRC de `zip`, `flate2` y `zopfli` |
| `cfg-if` | 1.0.5 | MIT OR Apache-2.0 | Plataforma de `crc32fast` |
| `indexmap` | 2.15.0 | Apache-2.0 OR MIT | Índice de `zip` |
| `equivalent` | 1.0.3 | Apache-2.0 OR MIT | Claves de `indexmap` |
| `hashbrown` | 0.17.2 | MIT OR Apache-2.0 | Tabla de `indexmap` |
| `arbitrary` | 1.5.0 | MIT OR Apache-2.0 | Opcional de `zip` en el lock, no activa |
| `derive_arbitrary` | 1.5.0 | MIT OR Apache-2.0 | Opcional transitiva de `arbitrary`, no activa |
| `crossbeam-utils` | 0.8.23 | MIT OR Apache-2.0 | Opcional de `zip` en el lock, no activa |

## 4. Dependencias agregadas en S2

Versiones resueltas en `Cargo.lock`. El crate nativo `carpinote-history` agrega solo crates de gitoxide, fijados a versiones exactas, con `default-features = false` y la feature `sha1` en `gix-hash` y `gix-pack` (sin crate `gix` ni CLI `git`); no se compilan en `wasm32` ni entran en el build web. `gix-pack` no activa `streaming-input`, `generate` ni `wasm`. El MSRV efectivo es Rust 1.95 (lo fijan `gix-hash`, `gix-object`, `gix-pack`, `gix-parallel`, `lock_api 0.5`, `parking_lot 0.13` y `faster-hex`); el toolchain del contenedor lo cumple.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `gix-hash` | 0.29.0 | MIT OR Apache-2.0 | Ids SHA-1 de objetos y hasher del trailer (`sha1`) |
| `gix-object` | 0.67.0 | MIT OR Apache-2.0 | Objetos git, `compute_hash`, `Kind` y `TreeRefIter` prestado |
| `gix-pack` | 0.78.0 | MIT OR Apache-2.0 | Lectura de pack v2: `data::File`, `decode_entry`, cabeceras de entrada (`sha1`) |
| `gix-zlib` | 0.4.1 | MIT OR Apache-2.0 | Deflate e inflate en streaming sobre `zlib-rs` |

### Transitivas de `carpinote-history`

Inventario obtenido con `cargo tree -p carpinote-history -e normal,build` y licencias de `cargo metadata --format-version 1 --locked`. Las versiones son las de `Cargo.lock`; las compartidas con S1 (`serde*`, `itoa`, `memchr`, `zmij`, `flate2`, `miniz_oxide`, `adler2`, `simd-adler32`, `zopfli`, `bumpalo`, `log`, `crc32fast`, `cfg-if`, `indexmap`, `equivalent`, `hashbrown`, `proc-macro2`, `quote`, `syn` y `unicode-ident`) ya figuran en §3.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `gix-actor` | 0.45.0 | MIT OR Apache-2.0 | Firmas de autor y committer de `gix-object` |
| `gix-chunk` | 0.10.2 | MIT OR Apache-2.0 | Chunks de packs e índices de `gix-pack` |
| `gix-date` | 0.19.0 | MIT OR Apache-2.0 | Fechas de commits de `gix-object` |
| `gix-error` | 0.5.3 | MIT OR Apache-2.0 | Errores de los crates gix |
| `gix-hashtable` | 0.19.0 | MIT OR Apache-2.0 | Tablas de objetos de `gix-object` |
| `gix-macros` | 0.2.2 | MIT OR Apache-2.0 | Proc-macro de gix |
| `gix-parallel` | 0.50.2 | MIT OR Apache-2.0 | Paralelismo de `gix-pack` |
| `gix-path` | 0.14.2 | MIT OR Apache-2.0 | Utilidades de rutas de `gix-pack` |
| `gix-trace` | 0.3.2 | MIT OR Apache-2.0 | Trazas de gix |
| `gix-utils` | 0.5.3 | MIT OR Apache-2.0 | Utilidades de gix |
| `gix-validate` | 0.13.2 | MIT OR Apache-2.0 | Validación de `gix-object` |
| `bstr` | 1.14.0 | MIT OR Apache-2.0 | Cadenas de bytes de `gix-object` y `gix-error` |
| `faster-hex` | 2.1.0 | MIT | Decodificación hexadecimal de `gix-hash` |
| `fastrand` | 2.5.0 | Apache-2.0 OR MIT | Aleatoriedad de `gix-utils` |
| `getrandom` | 0.4.4 | MIT OR Apache-2.0 | Aleatoriedad del sistema de `gix-utils` |
| `jiff` | 1.1.1 | Unlicense OR MIT | Fechas de `gix-date` |
| `jiff-core` | 1.1.1 | Unlicense OR MIT | Núcleo de `jiff` |
| `libc` | 0.2.192 | MIT OR Apache-2.0 | Llamadas al sistema de `getrandom`, `memmap2` y `parking_lot_core` |
| `lock_api` | 0.4.14 | MIT OR Apache-2.0 | Candados de `parking_lot 0.12` (`prodash`) |
| `lock_api` | 0.5.0 | MIT OR Apache-2.0 | Candados de `parking_lot 0.13` (`gix-hashtable`) |
| `memmap2` | 0.9.12 | MIT OR Apache-2.0 | Mapeo de archivos de pack de `gix-pack` |
| `parking_lot` | 0.12.5 | MIT OR Apache-2.0 | Sincronización de `prodash` |
| `parking_lot` | 0.13.0 | MIT OR Apache-2.0 | Sincronización de `gix-hashtable` |
| `parking_lot_core` | 0.9.12 | MIT OR Apache-2.0 | Núcleo de `parking_lot 0.12` |
| `parking_lot_core` | 0.10.0 | MIT OR Apache-2.0 | Núcleo de `parking_lot 0.13` |
| `prodash` | 31.0.1 | MIT | Progreso de `gix-utils` |
| `regex-automata` | 0.4.19 | MIT OR Apache-2.0 | Búsqueda de `bstr` |
| `scopeguard` | 1.2.0 | MIT OR Apache-2.0 | Guardas de `lock_api` |
| `sha1dc` | 0.1.5 | MIT OR Apache-2.0 | SHA-1 con detección de colisiones de `gix-hash` |
| `smallvec` | 1.16.7 | MIT OR Apache-2.0 | Arreglos pequeños de `gix-object` y `gix-pack` |
| `tinyvec` | 1.13.3 | Zlib OR Apache-2.0 OR MIT | Arreglos pequeños de `unicode-normalization` |
| `unicode-normalization` | 0.1.26 | (MIT OR Apache-2.0) AND Unicode-3.0 | Normalización de `gix-utils` |
| `zlib-rs` | 0.6.10 | Zlib | Deflate e inflate de `gix-zlib` |

`Cargo.lock` también resuelve crates opcionales o de otras plataformas que no se activan en Linux nativo con estas features: `bitflags` 1.3.2 y 2.13.2 (MIT/Apache-2.0), `defmt` 0.3.101 y 1.2.0 con `defmt-macros` y `defmt-parser` (MIT OR Apache-2.0), `jiff-static` 1.1.1, `jiff-tzdb` 1.0.0 y `jiff-tzdb-platform` 1.0.0 (Unlicense OR MIT), `portable-atomic` 1.15.0 y `portable-atomic-util` 2.2.8 (Apache-2.0 OR MIT), `r-efi` 7.2.0 (MIT OR Apache-2.0 OR LGPL-2.1-or-later), `redox_syscall` 0.5.18 y 0.9.5 (MIT), `thiserror` 2.0.21 y `thiserror-impl` 2.0.21 (MIT OR Apache-2.0), `windows-link` 0.2.1 y `windows-sys` 0.61.2 (MIT OR Apache-2.0) y `winreg` 0.56.0 (MIT).

## 5. Dependencias agregadas en S3

Versiones resueltas en `Cargo.lock`. `carpinote-wasm` agrega `wasm-bindgen`, `js-sys`, `serde` y `serde_json` (estos dos últimos ya estaban en S1) y usa `zip` como dependencia de desarrollo para los tests del glue; `carpinote-core` no cambia en S3. `wasm-bindgen-cli` y `wasm-opt` se usan solo al compilar dentro del devcontainer y no se distribuyen.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `wasm-bindgen` | 0.2.130 | MIT OR Apache-2.0 | Exportar el core a JS como módulo ES |
| `js-sys` | 0.3.107 | MIT OR Apache-2.0 | Construir objetos, arreglos, `Error`, `Uint8Array` y `Reflect.set` desde Rust |

### Transitivas de las bindings WASM

Inventario obtenido con `cargo tree -p carpinote-wasm --target wasm32-unknown-unknown -e normal,build` y licencias de `cargo metadata --format-version 1 --locked`. Las versiones son las de `Cargo.lock`.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `wasm-bindgen-macro` | 0.2.130 | MIT OR Apache-2.0 | Proc-macro de `#[wasm_bindgen]` |
| `wasm-bindgen-macro-support` | 0.2.130 | MIT OR Apache-2.0 | Soporte de la proc-macro de `wasm-bindgen` |
| `wasm-bindgen-shared` | 0.2.130 | MIT OR Apache-2.0 | Tipos y metadatos compartidos de `wasm-bindgen` |
| `rustversion` | 1.0.23 | MIT OR Apache-2.0 | Dependencia de build de `wasm-bindgen` |
| `futures-core` | 0.3.34 | MIT OR Apache-2.0 | Dependencia de `js-sys` |
| `futures-task` | 0.3.34 | MIT OR Apache-2.0 | Dependencia de `js-sys` |
| `futures-util` | 0.3.34 | MIT OR Apache-2.0 | Dependencia de `js-sys` |
| `pin-project-lite` | 0.2.19 | Apache-2.0 OR MIT | Dependencia de `futures-util` |
| `slab` | 0.4.12 | MIT | Dependencia de `futures-util` |

### Herramientas de compilación WASM

| Herramienta | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `wasm-bindgen-cli` | 0.2.130 | MIT OR Apache-2.0 | Genera el módulo ES y el `.wasm` en `packages/core-wasm/pkg/`; se instala dentro del devcontainer |
| `binaryen` (`wasm-opt`) | 134 | Apache-2.0 | Opcional para `wasm-opt -Oz`; se usa solo si está disponible y es compatible |

## 6. Dependencias agregadas en S6

Versiones resueltas en `Cargo.lock` y `pnpm-lock.yaml`. `apps/desktop/src-tauri` agrega Tauri v2 y sus plugins de diálogo y portapapeles, almacenamiento de datos por sistema operativo, consulta de espacio libre y memoria, papelera del sistema y reutiliza `gix-hash` (ya en S2) para la huella SHA-1 de la comprobación de versión; `serde` y `serde_json` ya estaban en S1. Los plugins se llaman desde Rust, no desde la webview, y no se agrega el plugin de shell. `@tauri-apps/api` y `@tauri-apps/cli` se fijan en `apps/desktop/package.json`; el segundo instala paquetes opcionales específicos de plataforma con la misma licencia.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `tauri` | 2.13.0 | Apache-2.0 OR MIT | App de escritorio y puente IPC con la webview; feature `image-png` para decodificar PNG del portapapeles |
| `tauri-build` | 2.8.0 | Apache-2.0 OR MIT | Script de compilación `build.rs` y `tauri::generate_context!` |
| `tauri-plugin-dialog` | 2.9.0 | Apache-2.0 OR MIT | Diálogos nativos de abrir y guardar `.carpi` desde Rust |
| `tauri-plugin-clipboard-manager` | 2.5.0 | Apache-2.0 OR MIT | `write_image` y `read_image` del portapapeles para copiar y pegar imágenes (N1) y `read_text` para leer texto plano al pegar sin formato |
| `dirs` | 7.0.0 | MIT OR Apache-2.0 | Carpeta de datos por sistema operativo (`AppData`, `Application Support`, XDG) para staging y borradores |
| `fs4` | 1.1.1 | MIT OR Apache-2.0 | Espacio total y disponible del disco (`statvfs` en Unix, `GetDiskFreeSpaceExW` en Windows) |
| `sysinfo` | 0.40.5 | MIT | Memoria total y disponible con la feature `system` |
| `fontdb` | 0.24.0 | MIT | Nombres de las fuentes instaladas en Linux, macOS y Windows para sugerirlas en Preferencias. Añade `fontconfig-parser` (MIT), `roxmltree` (MIT OR Apache-2.0) y `slotmap` (Zlib) |
| `trash` | 5.4.2 | MIT | Mover archivos de staging y borradores a la papelera del sistema en Linux, macOS y Windows |
| `libc` | 0.2.192 | MIT OR Apache-2.0 | Solo Unix: `statvfs` directo para consultar inodos libres al saltar un checkpoint |
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT | `invoke` y `listen` que usa `apps/desktop/src/desktopHost.ts` |
| `@tauri-apps/cli` | 2.13.1 | Apache-2.0 OR MIT | Comando `pnpm tauri build` y empaquetado de escritorio; sus binarios opcionales por plataforma comparten licencia |
| `vitest` | 5.1.2 | MIT | Ya figura en S0; corre los tests de `DesktopHost` y de la UI |
| `carpinote-editor` | workspace | MIT | Paquete local del editor que monta la UI de escritorio (sin dependencia externa nueva) |
| `carpinote-core-wasm` | workspace | MIT | Paquete local del WASM del formato (sin dependencia externa nueva) |
| `svelte`, `@sveltejs/vite-plugin-svelte`, `vite`, `happy-dom` | 5.59.2 / 7.3.2 / 8.4.0 / 15.11.7 | MIT | Versiones ya registradas en §2 que usa el build y los tests de `apps/desktop` |
| `zip` (desarrollo) | 2.6.1 | MIT | Escribir notas con versión futura en tests de escritura atómica del crate de escritorio; ya figura para `carpinote-core` en §3 |

### Transitivas principales del escritorio

Inventario seleccionado con `cargo metadata --format-version 1 --locked`; el resto de las transitivas quedan fijadas en `Cargo.lock` con sus licencias sin copiarse ni distribuirse en el repo.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `rfd` | 0.18.0 | MIT | Diálogos nativos de `tauri-plugin-dialog` |
| `arboard` | 3.7.0 | MIT OR Apache-2.0 | Portapapeles del sistema de `tauri-plugin-clipboard-manager` |
| `tauri-plugin-fs` | 2.8.0 | Apache-2.0 OR MIT | Tipos de ruta que usa `tauri-plugin-dialog` |
| `wry` | 0.58.2 | Apache-2.0 OR MIT | Webview nativa (WebKitGTK, WebView2, WKWebView) |
| `tao` | 0.38.0 | Apache-2.0 | Ventana y bucle de eventos de Tauri |
| `muda` | 0.22.3 | Apache-2.0 OR MIT | Menú nativo de macOS y eventos de menú |
| `webkit2gtk` | 3.1.0 | MIT | Bindings de WebKitGTK en Linux |
| `dirs-sys` | 0.5.0 | MIT OR Apache-2.0 | Implementación de `dirs` |
| `image` | 0.25.10 | MIT OR Apache-2.0 | Decodificación PNG de la imagen del portapapeles |
| `png` | 0.18.1 | MIT OR Apache-2.0 | Códecs PNG de `image` |
| `ico` | 0.6.0 | MIT | Icono de la app y del paquete de Windows |

## 7. Herramientas de desarrollo agregadas para el lint (H1)

Versiones fijadas en `package.json` de la raíz y `pnpm-lock.yaml`; sus transitivas quedan fijadas en el lock.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `eslint` | 10.17.0 | MIT | Guardia de `no-undef` y `no-unused-vars` sobre el JS y los `.svelte` del editor, la web y la UI de escritorio |
| `eslint-plugin-svelte` | 3.24.1 | MIT | Lint de los `.svelte` |
| `typescript` | 6.0.3 | Apache-2.0 | Tipos del frontend; solo en desarrollo |
| `svelte-check` | 4.8.1 | MIT | Tipos de los `.svelte` |
| `typescript-eslint` | 8.76.0 | MIT | Lint de los `.ts` |
| `globals` | 17.15.0 | MIT | Listas de globales (`browser`, `es2022`) para la config plana de ESLint |

## 8. Catálogo de sitios de enlaces (N20)

Los trazados de `packages/editor/src/icons/sites/*.svg` se copiaron sin cambios de los iconos de `simple-icons` 16.41.0 (uno por sitio, 24×24 y un solo `path` de relleno). El paquete no se agrega como dependencia: solo se usó para extraer los trazados. `simple-icons` se distribuye bajo CC0-1.0, pero algunos logos tienen licencia propia en su `data/simple-icons.json`: al agregar un sitio hay que comprobarla. Rust quedó fuera por eso (CC-BY-SA-4.0). Los logotipos siguen siendo marcas registradas de sus respectivos titulares.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `simple-icons` | 16.41.0 | CC0-1.0 | Trazados SVG de los iconos del catálogo de sitios (copia, sin dependencia) |
