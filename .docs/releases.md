# CI, releases y bench

> **Estado:** S7 agrega los workflows de GitHub Actions en `.github/workflows/` y los scripts de rendimiento en `bench/`. Todavía no hay repositorio en GitHub: los workflows están escritos y validados en local (actionlint/parseo YAML) pero no se ejecutaron, y el nombre y dueño del repo siguen como decisión abierta en [roadmap.md](roadmap.md).

## 1. Workflows

| Archivo | Disparador | Qué hace |
| --- | --- | --- |
| `.github/workflows/ci.yml` | `push`, `pull_request` y `workflow_call` | Matriz `ubuntu-latest`, `macos-latest` y `windows-latest`: tests de Rust (`cargo test --workspace --all-features`), clippy con `-D warnings`, chequeo `wasm32` de `capynote-core` y de `capynote-wasm` (`cargo check --target wasm32-unknown-unknown`, sin crates de historial), comprobación de que `cargo tree -e normal --target wasm32-unknown-unknown -p capynote-wasm --prefix none` (y el árbol nativo de `capynote-core`) no contiene `gix` ni `gix-*` (`^gix(-[a-z0-9-]+)? v`), build y tests del frontend (`pnpm -r build`, `pnpm -r test`, `pnpm lint`), presupuesto de tamaño del WASM y `cargo check -p capynote-desktop`. |
| `.github/workflows/release.yml` | Tags `v*` | Corre primero el job `test` reutilizando `ci.yml`; después compila los bundles de escritorio en Linux, Windows y macOS, construye `apps/web` con `capynote.html` y publica todos los artefactos en un GitHub Release. |
| `.github/workflows/pages.yml` | `push` a `main` y `workflow_dispatch` | Construye `apps/web/dist` y lo despliega en GitHub Pages. |
| `.github/workflows/bench.yml` | `pull_request`, `push` a `main` y `workflow_dispatch` | Construye el frontend y el WASM en `ubuntu-latest` y corre `pnpm bench` para verificar los presupuestos de rendimiento. |

- Las acciones están fijadas por SHA de commit con un comentario con su tag (`actions/checkout`, `actions/setup-node`, `pnpm/action-setup`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages` y `dtolnay/rust-toolchain`), de modo que mover un tag no cambia los binarios publicados. `dtolnay/rust-toolchain` se fija al SHA de `master`, que respeta la entrada `with: toolchain` (el SHA de la rama `stable` ignoraba ese input e instalaba la versión flotante). La versión de Rust está fijada en `rust-toolchain.toml` (`channel = "1.100.1"`) y los workflows instalan esa misma versión con el toolchain fijado y `targets = ["wasm32-unknown-unknown"]`.
- Cada job cachea Cargo (`~/.cargo/bin`, registro, git y `target`) con `actions/cache` y el store de pnpm con la caché de `actions/setup-node`.
- Se instala `wasm-bindgen-cli` `0.2.130` en el contenedor de CI solo si no está en la caché; la versión coincide con `Cargo.lock` y el build de `core-wasm` falla si no coincide.
- En Linux se instalan las dependencias de Tauri de `.devcontainer-scripts/tauri-deps.sh` antes de compilar el crate de escritorio.
- Los workflows no fijan un dueño ni un nombre de repo: GitHub resuelve el repositorio actual y la publicación del release usa `${{ github.repository }}`. Cuando exista el repo, alcanza con subir la rama `main` y los tags `v*`; los badges de README quedan omitidos hasta entonces.

## 2. CI

La matriz de `ci.yml` corre los mismos pasos en Linux, macOS y Windows para validar lo que el devcontainer no puede compilar (macOS y Windows se prueban solo en CI). Además de los tests, el job comprueba:

1. `cargo check -p capynote-core --target wasm32-unknown-unknown` y `cargo check -p capynote-wasm --target wasm32-unknown-unknown`.
2. Que `cargo tree -e normal --target wasm32-unknown-unknown -p capynote-wasm --prefix none` y `cargo tree -e normal -p capynote-core --prefix none` no incluyan `gix` ni ningún crate `gix-*` (`grep -Eq '^gix(-[a-z0-9-]+)? v'`); si aparece, el job falla.
3. Que `packages/core-wasm/pkg/capynote_core_wasm_bg.wasm` no supere 300 KiB gzip con `node bench/wasm-size.mjs`.
4. Que `cargo check -p capynote-desktop` compile el lado Rust de Tauri contra `tauri.conf.json`.

## 3. Releases

`release.yml` se dispara con tags `v*` (por ejemplo `v0.1.0`). El job `test` llama a `ci.yml` (`workflow_call`) y los jobs de build y publicación dependen de él, así que un tag sobre un commit rojo no publica artefactos. Después, un job de matriz por sistema construye el bundle con `pnpm tauri build` y lo sube como artefacto; otro job construye la web; el job de publicación descarga todos los artefactos con `actions/download-artifact` y crea o actualiza el GitHub Release con `gh release create`/`gh release upload` sobre `${{ github.repository }}`.

| Sistema | Comando de empaquetado | Artefactos publicados |
| --- | --- | --- |
| Linux | `pnpm tauri build --bundles appimage,deb --ci` | `*.AppImage` y `*.deb` de `target/release/bundle/` |
| Windows | `pnpm tauri build --bundles nsis --ci` | Instalador NSIS `*.exe` de `target/release/bundle/nsis/` |
| macOS | `pnpm tauri build --target universal-apple-darwin --bundles app,dmg --ci` | `*.dmg` universal y `capynote_<versión>_universal.zip` con el `.app` universal comprimido con `ditto` |
| Web | `pnpm -r build` | `capynote.html` autocontenido y `capynote-web.zip` con `apps/web/dist/` |

El bundle de macOS se compila para `universal-apple-darwin` (requiere los objetivos `aarch64-apple-darwin` y `x86_64-apple-darwin`, que el workflow instala). Los builds de macOS y Windows salen sin firmar en v1 ([D12](architecture.md#6-decisiones)): no se configuran certificados ni cuentas de Apple.

### Cómo abrir builds sin firmar

- **macOS:** descomprimir el `.zip` o abrir el `.dmg` y arrastrar `capynote.app` a Aplicaciones. La primera vez, hacer clic derecho sobre la app y elegir «Abrir» (o «Abrir» en Ajustes del Sistema → Privacidad y seguridad → «Abrir igualmente»). Si Gatekeeper marca el archivo descargado como dañado, quitar la cuarentena con `xattr -dr com.apple.quarantine /Applications/capynote.app` y volver a abrir.
- **Windows:** ejecutar el `.exe` NSIS. Si SmartScreen muestra «Windows protegió tu PC», entrar en «Más información» y elegir «Ejecutar de todas formas»; el instalador no está firmado.
- **Linux:** para el `.AppImage`, dar permiso de ejecución (`chmod +x capynote_*.AppImage`) y ejecutarlo; para el `.deb`, instalarlo con `sudo apt install ./capynote_*.deb`.

### GitHub Pages

`pages.yml` publica el sitio estático de `apps/web/dist` con `actions/configure-pages`, `actions/upload-pages-artifact` y `actions/deploy-pages`. En el repo hay que activar Pages con origen «GitHub Actions» (Ajustes → Pages → Build and deployment → Source: GitHub Actions). El build web usa `base: "./"`, así que funciona tanto en la raíz como en un subdirectorio de proyecto. `capynote.html` se publica dentro de `dist/` y también como archivo adjunto del GitHub Release.

## 4. Bench

Los scripts de `bench/` son Node ESM livianos: no descargan Playwright ni un navegador. Para el artefacto `capynote.html` y la latencia de teclado usan `happy-dom` (ya presente en las dependencias de desarrollo de `packages/editor`), evalúan el HTML y el script inline del build y simulan la escritura sobre el DOM real; para abrir y guardar usan el WASM de `packages/core-wasm` directamente. Todo corre en el devcontainer o en `ubuntu-latest` después de `pnpm -r build`.

```bash
pnpm -r build
pnpm bench
```

| Script | Qué mide | Umbral |
| --- | --- | --- |
| `bench/wasm-size.mjs` | Tamaño gzip de `packages/core-wasm/pkg/capynote_core_wasm_bg.wasm` | `< 300 KiB` gzip (307 200 bytes) |
| `bench/keypress.mjs` | Latencia de `beforeinput` + `input` + flush reactivo al escribir 300 teclas sobre una nota de 60 bloques en `capynote.html` | mediana `<= 8 ms`, p95 `<= 16 ms` |
| `bench/open-save.mjs` | `pack` y `open` por WASM de una nota con 20 adjuntos de 12,5 MiB (250 MiB en total) | guardar `<= 8000 ms`, abrir `<= 4000 ms` |
| `bench/capynote-html.mjs` | Tiempo desde parsear y evaluar `capynote.html` hasta crear una nota nueva y aceptar la primera tecla | `<= 2000 ms` |

Los umbrales viven en `bench/thresholds.mjs` y cada script falla con código de salida distinto de cero si supera el suyo. Son presupuestos de CI holgados para detectar regresiones grandes, no mediciones de pintado en un navegador real: el bench con happy-dom mide el costo del JS del editor y del WASM sin layout ni GPU. Al cambiar un umbral hay que actualizar `bench/thresholds.mjs` y esta tabla en el mismo cambio. El workflow `bench.yml` corre `pnpm bench` en cada pull request y push a `main`.
