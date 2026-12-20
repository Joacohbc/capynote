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
