# Terceros

Inventario de código, dependencias y recursos que vienen de otros proyectos: de dónde salen, cómo entran al repo y su licencia. Al copiar, adaptar o actualizar algo de otro proyecto, se actualiza este documento en el mismo commit.

## 1. Código que viene de capy

capy es el proyecto del mismo autor y la implementación de referencia del formato y del editor. capy no tiene archivo `LICENSE`; el mismo autor relicencia en capynote el código que se trae de ahí bajo MIT, la licencia de este repo (`LICENSE`).

| Origen en capy | Destino en capynote | Cuándo | Licencia |
| --- | --- | --- | --- |
| `crates/capy-note` (`archive.rs`, `history.rs`, `lib.rs`) | `crates/capynote-core` | S1 y S2 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/doc.js` | `packages/editor/src/...` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/dom.js` | `packages/editor/src/...` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/editing.js` | `packages/editor/src/...` | S4 | MIT (relicenciado por el mismo autor) |
| `app/src/notes/NotePanel.svelte` | `packages/editor/src/...` (dividido en editor, barra, historial y chips) | S4 | MIT (relicenciado por el mismo autor) |

Hasta S8 el editor y el formato existen en los dos repos; los bugs se arreglan en ambos lados ([roadmap.md](roadmap.md)).

## 2. Dependencias agregadas en S0

Versiones fijadas en `packages/editor/package.json` y `pnpm-lock.yaml`. Rust no agrega dependencias externas en S0 (`capynote-core` y `capynote-wasm` solo dependen entre sí).

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `svelte` | 5.59.2 | MIT | Framework del editor |
| `@sveltejs/vite-plugin-svelte` | 7.3.2 | MIT | Compilar componentes Svelte con Vite |
| `vite` | 8.4.0 | MIT | Build y servidor de desarrollo del frontend |
| `vitest` | 5.1.2 | MIT | Tests del frontend |
| `happy-dom` | 15.11.7 | MIT | Entorno DOM para los tests del editor |

## 3. Dependencias agregadas en S1

Versiones resueltas en `Cargo.lock`. `capynote-core` solo usa `zip` con la función `deflate` (`default-features = false`) y `serde_json` con `raw_value`; todas compilan para `wasm32-unknown-unknown`.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `serde` | 1.0.230 | MIT OR Apache-2.0 | Derivar `Serialize`/`Deserialize` de las estructuras del core |
| `serde_json` | 1.0.157 | MIT OR Apache-2.0 | Leer y escribir `doc.json`, `meta.json` y los umbrales; `RawValue` conserva `meta.json` |
| `zip` | 2.6.1 (rango 2.4, solo `deflate`) | MIT | Leer y escribir el zip `.capynote` en memoria |

### Transitivas del core

Inventario obtenido con `cargo tree -p capynote-core -e normal` (nativo y `wasm32-unknown-unknown`) y licencias de `cargo metadata --format-version 1 --locked`. Las versiones son las de `Cargo.lock`. `arbitrary`, `derive_arbitrary` y `crossbeam-utils` quedan en el lock como dependencias opcionales de `zip` que no se activan con `deflate`.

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

## 4. Dependencias agregadas en S3

Versiones resueltas en `Cargo.lock`. `capynote-wasm` agrega `wasm-bindgen`, `js-sys`, `serde` y `serde_json` (estos dos últimos ya estaban en S1) y usa `zip` como dependencia de desarrollo para los tests del glue; `capynote-core` no cambia. `wasm-bindgen-cli` y `wasm-opt` se usan solo al compilar dentro del devcontainer y no se distribuyen.

| Dependencia | Versión | Licencia | Para qué |
| --- | --- | --- | --- |
| `wasm-bindgen` | 0.2.130 | MIT OR Apache-2.0 | Exportar el core a JS como módulo ES |
| `js-sys` | 0.3.107 | MIT OR Apache-2.0 | Construir objetos, arreglos, `Error`, `Uint8Array` y `Reflect.set` desde Rust |

### Transitivas de las bindings WASM

Inventario obtenido con `cargo tree -p capynote-wasm --target wasm32-unknown-unknown -e normal,build` y licencias de `cargo metadata --format-version 1 --locked`. Las versiones son las de `Cargo.lock`.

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
