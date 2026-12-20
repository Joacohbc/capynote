# Testing

> **Estado:** S0 deja el workspace y las suites mínimas; S1 suma las pruebas unitarias y golden de `capynote-core` y sus fixtures de capy; S2 suma el historial nativo en `capynote-history` con pruebas unitarias, de lector no confiable e integración con el CLI `git`; S3 suma las bindings WASM probadas en Node con Vitest; S4 suma las pruebas del editor portado, de sus módulos puros y de sus componentes Svelte con un `NoteHost` en memoria; S5 suma las pruebas del WebHost, de los adaptadores de almacenamiento y del artefacto `capynote.html`; S6 suma las pruebas del backend de escritorio en Rust, de `DesktopHost` y de la UI de escritorio con `invoke` simulado; S7 suma los workflows de CI, releases, Pages y bench en `.github/workflows/` y los scripts de rendimiento de `bench/`. Esta es la estrategia que cada punto del [roadmap](roadmap.md) tiene que cumplir; los comandos están en [dev-environment.md](dev-environment.md) y el detalle de CI, releases y umbrales en [releases.md](releases.md).

Todo se compila y prueba dentro del devcontainer; nada se instala en el host. macOS y Windows se prueban en CI.

## 1. Qué se prueba

| Área | Tipo | Qué cubre |
| --- | --- | --- |
| Core: zip | Unit (`cargo test`) | Ida y vuelta, rutas que escapan, límites, archivos `stored`/deflate |
| Core: compatibilidad | Unit | Las 5 reglas de [format.md §4](format.md#4-reglas-de-compatibilidad): versión futura en solo lectura, campos desconocidos de bloques y chips, archivos asociados conservados, avisos que no bloquean y bloqueos de seguridad |
| Core: salida estable | Golden, reloj fijo | Los fixtures de capy salen byte-idénticos |
| Core: historial (`capynote-history`, nativo) | Unit + `git` real en el devcontainer (se salta con aviso si falta `git`) | Checkpoint, identidad/fechas/formato de commits y meta del historial, salto y rehacer, `main ≠ tip`, recorte a 80 con paridad exacta contra el algoritmo de capy en 85 commits, trailers, paridad del id de árbol del fixture `v3-history` (`962d566…`), reutilización de bytes comprimidos con contador (solo se descomprimen objetos nuevos), importación de bundles de git de 20 commits con deltas OFS y REF cuyos objetos coinciden con `git cat-file`, reimportación sin descomprimir y `git bundle verify`/`git clone` del bundle propio; lector no confiable (pack truncado, trailer falso, delta fuera de rango, ciclo de deltas, tamaño declarado enorme, presupuesto de memoria, árbol con entrada prohibida/desorden/duplicada; errores en español sin `panic`) y 400 commits que comparten un árbol `assets` de 100 000 entradas terminan rápido |
| Core en WASM | Unit en Rust + Vitest en Node | El glue de `capynote-wasm` en Rust nativo; el paquete `core-wasm` carga el WASM compilado y prueba fixtures golden (pack byte a byte y open), v5 solo lectura, cabecera zip que miente, presupuesto de memoria, `sourceVersion` faltante en pack, `limits` con `maxHistoryBundleBytes` y el bundle de `v3-history` como bytes opacos; no hay funciones de historial en la API JS |
| Editor: modelo y helpers | Vitest + happy-dom | Tests portados de capy (`notes.test.js`, `tableWidths.test.js`, `tableDom.test.js`) con `doc.json ↔ DOM`, golden completo de `note.md` y `doc.json` byte-estable, pegar, autoformato, tablas, compatibilidad y límites leídos del core; tests propios de `warnings`, `payload`, `assetStore`, `history`, `media`, `undo`, `selection`, i18n, tema y frontera de host |
| Editor: componentes | Vitest + happy-dom | `NoteEditor` montado con `testing/memoryHost.js`: abrir un fixture, editar y guardar llamando a `pack` con `sourceVersion` y el `history.bundle` opaco; nota v5 en solo lectura sin empacar ni guardar; `HistoryPanel` oculto con `features.history: false` sin tocar `host.history` y visible con un historial falso; flujo de `WarningsDialog` para avisos de apertura y de umbral (cancelar y continuar, sin opción de silenciar); acciones extra del host; `ChipView` en solo lectura |
| Hosts | Vitest con un `NoteHost` falso | El editor no llama a nada fuera de `NoteHost`; `design.test.js` comprueba que no importa Tauri, capy, `node:fs` ni APIs de red |
| WebHost y app web | Vitest en Node (fakes) | Selección de capacidades y fallback (`fsa`/`fallback`/`file://`), nombres de descarga, descarga `Blob` + `a[download]` con revocación, adaptadores OPFS/IndexedDB/memoria con fakes, staging en Blob con `headOf` y `urlFor`, handle de File System Access reutilizado al guardar, chequeo de presupuesto/tope antes de leer el `File`, historial ausente y portapapeles solo en contexto seguro |
| Build web | Vitest sobre `dist/` | `capynote.html` sin URLs externas ni atributos de recurso externos, CSP con hashes de script y estilo, `'wasm-unsafe-eval'`, `worker-src blob:` y WASM inline; manifiesto PWA y service worker sin orígenes externos; tamaño crudo y gzip de los artefactos |
| Escritorio: backend Rust (`apps/desktop/src-tauri`) | Unit (`cargo test -p capynote-desktop`) | Escritura atómica (temporal en la misma carpeta, sin restos, fallo que conserva el archivo), comprobación de versión `(mtime, hash)` y rechazo de sobrescritura ajena o futura, rutas de staging/borradores y tokens, apertura que extrae adjuntos y valida disco/memoria con las estimaciones del core, staging/borradores, comandos de historial con los bundles fixture `v3-history` (importación, estado, salto, exportación, presupuesto host y bundle inválido conservado byte a byte), tabla de códecs y argumentos `.capynote` |
| Escritorio: `DesktopHost` JS | Vitest con `invoke`/`listen` simulados | `features.history = true`, `Cmd`/`Ctrl`, apertura/guardado con bytes crudos y versión esperada, staging con nombre escapado, portapapeles de imagen, `history.status/checkpoint/jump/export`, borradores, eventos de apertura/menú, avisos de códecs |
| Escritorio: UI | Vitest con `invoke`/`listen` simulados | `apps/desktop/ui/app.test.js`: apertura desde argv y evento `open-file`, guardado con versión esperada, `HistoryPanel` visible con `features.history = true`, aviso de códecs renderizado con `t`, atajos con `modKey` y acciones del menú nativo |
| Escritorio: empaquetado | Build en el contenedor | `cargo check -p capynote-desktop` y, en Linux, `pnpm tauri build --bundles appimage`; macOS y Windows se validan en CI (`.github/workflows/ci.yml` y `release.yml`) con `--target` y empaquetado real |
| CI y releases | Workflows validados en local | `.github/workflows/ci.yml` (`ubuntu`/`macos`/`windows`), `release.yml` (tags `v*`), `pages.yml` y `bench.yml`; acciones fijadas por tag, caché de Cargo y pnpm, y repo resuelto por `${{ github.repository }}` sin dueño fijo ([releases.md](releases.md)) |
| Offline | Navegador con la red cortada | Abrir, editar y guardar (y, desde N4, un diagrama) sin peticiones externas |
| Rendimiento | `pnpm bench` en CI | Latencia de tecla; abrir y guardar 20 adjuntos / 250 MB; WASM < 300 KB gzip; tiempo hasta poder escribir en `capynote.html`, con los umbrales de [releases.md §4](releases.md#4-bench) |

## 2. Reglas

- Cada bug se arregla con un test que lo reproduce.
- La lógica nueva va donde se puede testear sin UI (módulo `.js` puro o el core).
- Los tests golden usan reloj fijo: nunca comparan contra `Date.now()`.
- Los fixtures de compatibilidad incluyen una nota con campos y archivos que el código actual no conoce.

## 3. Fixtures golden de capy

Los fixtures viven en `crates/capynote-core/tests/fixtures/<caso>/` y los generó capy en su commit `74fc330` (rama `fix/notes-forward-compat`):

- `input.json` guarda las entradas exactas de `pack`: `markdown`, `docJson`, `meta`, `title`, `sourceVersion`, `clockMs` (`1700000000000`) y la lista de adjuntos con su `exportName` y archivo lateral; `bundleFile` es opcional.
- `files/` tiene los bytes laterales de los adjuntos y del bundle.
- `expected.capynote` es el zip que produce capy con ese reloj fijo.
- Casos: `v3-text`, `v3-images` (dos imágenes), `v4-media` (video y audio), `v4-associated` (chip con archivos asociados, campos desconocidos en bloque, chip, doc y `meta.json`) y `v3-history` (con un `history.bundle` real de dos commits, «Primera versión» y «Con historial», generado por capy con `history::checkpoint` y `history::export` en `74fc330`; su `expected.capynote` se regeneró con el reloj fijo).

`crates/capynote-core/tests/golden.rs` empaqueta las mismas entradas con `pack(input, clockMs)`, compara los bytes contra `expected.capynote` y abre cada fixture para comprobar que devuelve `markdown`, `doc_json`, `meta` fusionado, adjuntos y la entrada de `history.bundle`; el bundle se lee a demanda con `bundle_bytes` y tiene que coincidir byte a byte.

El generador se guarda como texto no compilado en `crates/capynote-core/tests/fixtures/GENERATOR.rs.txt`, sin rutas de la máquina, para poder repetir la generación. El bundle de `v3-history` queda registrado una sola vez: lo creó capy con su reloj real y fijar `GIT_AUTHOR_DATE`/`GIT_COMMITTER_DATE` cambiaría los ids de commit y los bytes del fixture, así que no se regenera byte a byte con fechas fijas.

Para regenerarlos (sin modificar archivos versionados de capy):

1. Copiar `crates/capynote-core/tests/fixtures/GENERATOR.rs.txt` a `crates/capy-note/examples/capynote_fixtures.rs` en el checkout de capy. Por cada caso llama a `archive::pack` de capy (con el override de espacio libre de debug), lee el `updatedAt` real del zip, verifica que una réplica con `archive::merged_meta` de capy y las mismas opciones de `zip` a ese reloj sale byte a byte igual que `pack`, y solo entonces escribe la réplica con reloj fijo `1700000000000` en `target/capynote-fixtures/<caso>/`, junto con `input.json` y `files/`.
2. Correrlo dentro del devcontainer de capy: `devcontainer-cli agent exec -w -- bash -lc 'builtin cd /workspaces/capy && cargo run -p capy-note --example capynote_fixtures'` desde el checkout de capy.
3. Copiar `target/capynote-fixtures/` a `crates/capynote-core/tests/fixtures/` y borrar el ejemplo temporal. `git -C <checkout de capy> status` tiene que quedar limpio.
4. Correr `cargo test -p capynote-core` dentro del devcontainer de capynote.

## 4. Bindings WASM

`crates/capynote-wasm` tiene tests unitarios nativos para el glue (`cargo test -p capynote-wasm`). El paquete `packages/core-wasm` compila el WASM y lo prueba en Node con Vitest:

1. `pnpm install` en la raíz.
2. `pnpm --filter capynote-core-wasm build` compila `cargo build --target wasm32-unknown-unknown --release -p capynote-wasm`, verifica que `wasm-bindgen --version` coincida con `Cargo.lock`, ejecuta `wasm-bindgen --target web` en `packages/core-wasm/pkg/` y pasa `wasm-opt -Oz` si hay binaryen 134 o posterior; informa el tamaño crudo y gzip y falla si supera 300 KB gzip.
3. `pnpm --filter capynote-core-wasm test` carga `pkg/capynote_core_wasm_bg.wasm` en Node y prueba los cinco fixtures golden (`v3-text`, `v3-images`, `v4-media`, `v4-associated`, `v3-history`), la ruta de solo lectura de una nota v5, la cabecera zip que miente, el presupuesto de memoria y el tope de búfer, `sourceVersion` faltante en `pack`, los límites y los umbrales. Los tests de `budget.js` simulan un WASM con topes chicos y comprueban que el wrapper rechaza antes de llamar a WASM sin copiar nada. El glue de `crates/capynote-wasm` prueba el presupuesto y el tope de búfer con un zip sintético y topes inyectables. El árbol de dependencias de `capynote-wasm` para `wasm32-unknown-unknown` no incluye ningún crate `gix-*` (`cargo tree -p capynote-wasm --target wasm32-unknown-unknown`).

Desde la raíz, `pnpm -r build && pnpm -r test` construye y prueba todos los paquetes en ese orden. Los archivos generados de `packages/core-wasm/pkg/` quedan ignorados por git.

## 5. Editor

`packages/editor` prueba:

- **Modelo puro:** `notes.test.js` trae los 25 tests de capy adaptados a `@/` y a los límites de `limits()`; `tableWidths.test.js` y `tableDom.test.js` traen los helpers de tablas con el mismo comportamiento. `doc.js` ya no copia umbrales: `mediaLimitBytes`, `isReadOnlyVersion`, las listas de extensiones y `thresholdWarnings` salen de `packages/core-wasm` a través de `src/core.js`.
- **Módulos nuevos:** `warnings.test.js`, `payload.test.js`, `assetStore.test.js`, `history.test.js`, `media.test.js`, `editor/undo.test.js`, `editor/selection.test.js`, `i18n.test.js` y `design.test.js` (colores solo en `theme.css`, sin imports prohibidos).
- **Componentes con `testing/memoryHost.js`:** `noteEditor.test.js` corre con `@vitest-environment happy-dom`, inicializa el WASM una vez y monta `NoteEditor` con Svelte 5. El host en memoria registra llamadas (`calls.saves`, `calls.staged`, `calls.notices`), guarda bytes por `stagedName` y ofrece un `createFakeHistory()` con `status`, `checkpoint` y `jump`. El test de guardado envuelve el core real con un espía para comprobar los argumentos de `pack` y después abre el zip guardado con `core.open`/`bundleBytes`. El reloj se inyecta con la prop `clock` para la salida estable.
- **`pnpm --filter capynote-core-wasm build`** tiene que correr antes (o `pnpm -r build`) porque el editor importa el paquete `capynote-core-wasm` del workspace y sus tests leen `pkg/capynote_core_wasm_bg.wasm`.

## 6. Web

`apps/web` prueba en Vitest:

- **Lógica pura del WebHost:** `capabilities.test.js` (File System Access solo en contexto seguro `http(s)` con ambos pickers; `file://` fuerza fallback y memoria; `clipboardImage` solo con contexto seguro, `ClipboardItem` y `clipboard.read`), `names.test.js` (nombre de descarga con `.capynote` y sin rutas, nombre de staging), `fsAccess.test.js` (descarga con `Blob`, `a[download]` y revocación del objeto URL).
- **Almacenamiento:** `storage.test.js` usa fakes de un directorio OPFS y de IndexedDB para `put`/`get`/`delete`/`clear`, la caída de OPFS a IndexedDB y el modo memoria en `file://`.
- **WebHost:** `webHost.test.js` inyecta entorno, almacenamiento, límites y chequeo de tamaño: apertura que rechaza antes de leer el `File`, handle de File System Access reutilizado, descarga con nombre normalizado, staging en Blob con `headOf` (`Blob.slice`), URL revocada en `dispose`, ausencia de `history` y lectura de imagen del portapapeles solo con la capacidad activa.
- **Build:** `build.test.js` lee `dist/capynote.html`, verifica que la CSP tenga los hashes de los scripts y estilos inline, `'wasm-unsafe-eval'` y `worker-src blob:`, que no haya atributos de recurso externos, URLs externas desconocidas ni APIs de red, que el WASM esté embebido y que `dist/` incluya índice con CSP, manifiesto y service worker sin orígenes externos; además informa el tamaño crudo y gzip de `capynote.html` y del WASM. Requiere `pnpm --filter capynote-web build` antes (lo hace `pnpm -r build`).

El build de `apps/web` (`node scripts/build.mjs`) corre dos builds de Vite (sitio estático y modo single), inlinea JS/CSS/WASM en `dist/capynote.html`, genera el service worker con la lista de archivos del app shell y muestra el informe de tamaños.

## 7. Escritorio

`apps/desktop/src-tauri` tiene tests unitarios que no levantan la ventana: llaman a los métodos de `AppState` con sondas inyectadas de disco, memoria y reloj, de modo que no dependen del espacio libre ni de la RAM de la máquina. Los fixtures de historial salen de `crates/capynote-core/tests/fixtures/v3-history/` y se abren como cualquier nota: se comprueba que se extraen los adjuntos, que el historial importado conserva sus dos commits y que exportar antes de saltar equivale a reimportar un bundle válido. El caso de presupuesto bajo fuerza a `history_needs` a fallar la comprobación de memoria del host y verifica que `history_export` devuelve el bundle original intacto.

`apps/desktop/ui/desktopHost.test.js` prueba el contrato de `NoteHost` con un `invoke` simulado: verifica los nombres de comando, que los binarios van como `Uint8Array` en el cuerpo crudo con encabezados solo ASCII, que `history_*` recibe y devuelve los campos esperados, que el adaptador anidado `bytes`/`system` conserva el contrato del editor y que `mediaNotice` solo avisa para formatos no soportados o parciales. `apps/desktop/ui/app.test.js` monta la UI completa con `createDesktopApp`, el WASM real y los fixtures golden: apertura desde argv (`take_pending_open`), guardado con la versión esperada `(mtimeMs, hash)`, `HistoryPanel` visible con `features.history = true`, aviso de códecs renderizado con el `t` del editor, atajos con `Ctrl` en Linux y `Meta` en macOS, y acción `new` del menú nativo. Ambos requieren `pnpm --filter capynote-core-wasm build` (o `pnpm -r build`) antes de correr.

En el contenedor hay objetivos Linux y `wasm32-unknown-unknown`; los objetivos de Windows y Apple, y el empaquetado real de los tres sistemas, se validan en CI de GitHub (`.github/workflows/ci.yml` y `release.yml`). El detalle del build Linux está en [dev-environment.md §3](dev-environment.md#3-compilar-y-probar) y el de CI, releases y bench en [releases.md](releases.md).

## 8. CI, releases y bench

Los workflows de `.github/workflows/` están escritos y validados en local (actionlint/parseo YAML) pero todavía no se ejecutaron porque el repo en GitHub aún no existe; el nombre y dueño del repo es una decisión abierta del [roadmap](roadmap.md). `ci.yml` corre la matriz completa en Linux, macOS y Windows; `release.yml` empaqueta y publica los bundles en tags `v*`; `pages.yml` despliega `apps/web/dist` en GitHub Pages; `bench.yml` corre los scripts de `bench/` en `ubuntu-latest`.

Los scripts de `bench/` (`wasm-size.mjs`, `keypress.mjs`, `open-save.mjs` y `capynote-html.mjs`) se ejecutan con `pnpm bench` después de `pnpm -r build`. Usan Node con `happy-dom` y el WASM real, sin Playwright ni navegador, y sus umbrales están en `bench/thresholds.mjs` y documentados en [releases.md §4](releases.md#4-bench). El detalle de los workflows, los artefactos de release y cómo abrir builds sin firmar está en [releases.md](releases.md).
