# Entorno de desarrollo

## 1. Regla base

**Nada se instala en el host y no se llama a `docker` directo.** Todo se compila y prueba dentro de un devcontainer manejado con `devcontainer-cli`. El repo se monta en `/workspaces/capynote` dentro del contenedor (no en la ruta del host). El devcontainer monta solo el checkout principal, así que no se usan worktrees: cada punto se trabaja en una rama del checkout principal y dos puntos corren en paralelo solo si tocan archivos distintos; si no, se hacen en secuencia. `devcontainer.config.json` y `.dc_*/` son locales y están en `.gitignore`.

## 2. Contenedor

```bash
# Crear (una vez): Rust, Node, pnpm, C/C++ y las librerías de Tauri/WebKitGTK + Xvfb
devcontainer-cli agent create --modules rust,nodejs,pnpm,c-cpp --script .devcontainer-scripts/tauri-deps.sh:build
```

Módulos:

| Módulo | Qué aporta |
| --- | --- |
| `rust` | Toolchain de Rust. `rust-toolchain.toml` fija `1.100.1` y agrega el objetivo `wasm32-unknown-unknown` y los componentes `clippy` y `rustfmt`. |
| `nodejs` | Node.js para Vite y Vitest. |
| `pnpm` | Gestor de paquetes del workspace (`pnpm-workspace.yaml`). |
| `c-cpp` | Compiladores y enlazadores para compilar dependencias nativas. |

`.devcontainer-scripts/tauri-deps.sh` (versionado en git) instala `libwebkit2gtk-4.1-dev`, GTK, `librsvg2-dev`, `librsvg2-bin`, `pkg-config`, `build-essential`, Xvfb, `xdotool` y utilidades de X11 que necesitan Tauri y las pruebas bajo Xvfb.

Herramientas de WASM dentro del contenedor (nunca en el host):

```bash
# Versión que tiene que coincidir con el crate wasm-bindgen fijado en Cargo.lock
cargo install wasm-bindgen-cli --version 0.2.130 --locked
```

El build de `core-wasm` consulta `wasm-bindgen --version` y falla si no coincide con `Cargo.lock`. `wasm-opt` es opcional: aplica `wasm-opt -Oz` si encuentra binaryen 134 o posterior y, si no, deja el WASM sin optimizar. El paquete `binaryen` de Ubuntu es más viejo y se omite.

Todos los comandos se corren así:

```bash
devcontainer-cli agent exec -w -- bash -lc 'builtin cd /workspaces/capynote && <comando>'
```

## 3. Compilar y probar

| Paso | Comando | Notas |
| --- | --- | --- |
| Dependencias del frontend | `pnpm install` | Desde la raíz del repo; actualiza `pnpm-lock.yaml` si cambian las versiones. |
| Tests del frontend | `pnpm test` | Corre los tests de todos los paquetes del workspace (`packages/core-wasm`, `packages/editor`, `apps/web` y `apps/desktop`). Un archivo: `pnpm --filter carpinote-editor exec vitest run src/imports.test.js` o `pnpm --filter carpinote-desktop test`. El test de build de `apps/web` requiere `pnpm -r build` antes. |
| Lint del frontend | `pnpm lint` | Corre ESLint (`no-undef` y `no-unused-vars` con `globals` sobre los `.ts` y los `.svelte` del editor, la web y la UI de escritorio), el control de imports y lo que agreguen los paquetes. |
| Tipos del frontend | `pnpm typecheck` | Corre `svelte-check` en el editor, la web y el escritorio, y `tsc` en `core-wasm`. Necesita el WASM compilado, porque usa los tipos que genera. |
| Build del frontend | `pnpm build` | Compila cada paquete; `packages/core-wasm` genera `pkg/`, `packages/editor` deja `dist/`, `apps/web` deja el sitio estático y `carpinote.html` en `apps/web/dist/` con el informe de tamaños y `apps/desktop` deja la UI Vite en `apps/desktop/dist/`. |
| Dev de la app web | `pnpm --filter carpinote-web dev` | Servidor Vite en `127.0.0.1:5173` dentro del contenedor; para abrirlo desde el host, reenviar el puerto con `devcontainer-cli access forward 5173`. |
| Build de la app web | `pnpm --filter carpinote-web build` | Genera `apps/web/dist/index.html` (PWA con manifiesto y `sw.js`) y `apps/web/dist/carpinote.html` autocontenido; imprime el tamaño crudo y gzip de cada archivo. |
| Servir la app web | `pnpm --filter carpinote-web preview` | Sirve `apps/web/dist/` en `127.0.0.1:4173`; reenviar el puerto con `devcontainer-cli access forward 4173`. El service worker y File System Access necesitan `http://localhost`/`https` (no `file://`). `carpinote.html` también se puede abrir con doble clic desde el host. |
| Build de bindings WASM | `pnpm --filter carpinote-core-wasm build` | Compila `carpinote-wasm` a wasm32 release, corre `wasm-bindgen --target web` en `packages/core-wasm/pkg/` y `wasm-opt -Oz` si hay binaryen 134+; informa tamaño crudo y gzip. |
| Check del crate de escritorio | `cargo check -p carpinote-desktop` | Necesita `libwebkit2gtk-4.1-dev` y las librerías de `.devcontainer-scripts/tauri-deps.sh`; valida el lado Rust y `tauri::generate_context!` contra `src-tauri/tauri.conf.json`. |
| Tests del crate de escritorio | `cargo test -p carpinote-desktop` | Escritura atómica, comprobación de versión, rutas de staging/borradores, apertura/guardado, comandos de historial con bundles fixture y tabla de códecs; sin levantar una ventana. |
| Tests de `DesktopHost` y UI | `pnpm --filter carpinote-desktop test` | Vitest sobre `apps/desktop/ui/desktopHost.ts` y `apps/desktop/ui/app.test.js` con `invoke` e `listen` simulados; la prueba de UI lee el WASM y los fixtures golden, así que requiere el build de `core-wasm`. |
| Desarrollo de escritorio | `pnpm --filter carpinote-core-wasm build && cd apps/desktop && pnpm tauri dev` | Compila el WASM una vez y levanta Tauri con Vite en `http://127.0.0.1:1420` (`beforeDevCommand: pnpm dev`); necesita una sesión gráfica o `Xvfb` en el contenedor. |
| Build de escritorio Linux | `cd apps/desktop && pnpm tauri build --bundles appimage` | Usa `@tauri-apps/cli` y las dependencias de Tauri del contenedor; `beforeBuildCommand` corre `pnpm build` (Vite) y deja el binario y el paquete en `target/release/bundle/`. |
| Tests de bindings WASM | `pnpm --filter carpinote-core-wasm test` | Vitest en Node sobre el WASM ya construido; requiere el build anterior. |
| Bench de rendimiento | `pnpm bench` | Requiere `pnpm -r build` antes; corre los scripts de `bench/` en Node con `happy-dom` y el WASM real y falla si supera los umbrales de [releases.md §4](releases.md#4-bench). |
| Tests de Rust | `cargo test --workspace` | Un crate: `cargo test -p carpinote-core`, `cargo test -p carpinote-history`, `cargo test -p carpinote-wasm` o `cargo test -p carpinote-desktop`; los tests de historial que usan el CLI `git` se saltan con aviso si falta. |
| Lint de Rust | `cargo clippy --workspace --all-targets -- -D warnings` | También `cargo fmt --all --check`. |
| Core en WASM | `cargo check -p carpinote-core --target wasm32-unknown-unknown` | Comprueba que el core no usa nada incompatible con WASM. |
| Árbol WASM sin historial | `cargo tree -e normal --prefix none -p carpinote-wasm --target wasm32-unknown-unknown` y `cargo tree -e normal --prefix none -p carpinote-core` | Ninguno de los dos debe incluir `gix` ni ningún crate `gix-*` (`grep -E '^gix(-[a-z0-9-]+)? v'`); el historial vive solo en `carpinote-history` nativo. |

`target/`, `node_modules/`, `dist/`, `pkg/` y `apps/desktop/src-tauri/gen/` (esquemas de Tauri) son generados y no se commitean. En el contenedor solo están instalados los objetivos `x86_64-unknown-linux-gnu` y `wasm32-unknown-unknown`; los objetivos de Windows y Apple, y el empaquetado real de macOS y Windows, se ejecutan en CI de GitHub (`.github/workflows/ci.yml` y `release.yml`). En local se prueba Linux y, si las dependencias del contenedor lo permiten, el build `pnpm tauri build --bundles appimage`. Los workflows de `.github/workflows/` corren en el repositorio público de GitHub (`Joacohbc/carpinote`) y también se validan en el contenedor con actionlint o parseo YAML ([releases.md](releases.md)).

### Carpetas ignoradas por git

| Carpeta | Contenido | Cuándo se borra |
| --- | --- | --- |
| `target/`, `node_modules/`, `dist/`, `pkg/`, `apps/desktop/src-tauri/gen/` | Lo que generan los comandos de build | Cuando haga falta espacio; se regenera |
| `apps/web/e2e/output/` | Capturas de `test:offline` cuando falla | En cualquier momento |
| `.scratch/spikes/<slug>/` | Experimentos de código | Al pasar la conclusión a `.docs/` |
| `.scratch/runs/<fecha>-<slug>/` | Capturas, logs y scripts de una prueba manual | Al cerrar el punto |
| `.docs/wayfinder/<slug>.md` | Tracker de una iniciativa en curso, solo Markdown | Al terminar la iniciativa |
| `devcontainer.config.json`, `.dc_*/` | Configuración local de `devcontainer-cli` | No borrar mientras se use el contenedor |

Lo desechable va siempre en `.scratch/`, nunca en `target/` ni en `.docs/`. Nada versionado puede depender de su contenido.

El crate `apps/desktop/src-tauri` usa Tauri v2 con `tauri-plugin-dialog` y `tauri-plugin-clipboard-manager`; `apps/desktop/package.json` fija `@tauri-apps/api`, `@tauri-apps/cli`, `carpinote-editor`, `carpinote-core-wasm` y las herramientas de Vite/Svelte que ya usa el editor. La UI vive en `apps/desktop/ui`: `main.ts` monta `app.ts` (que a su vez monta `packages/editor`) con `DesktopHost`, y `vite.config.js` usa `ui/` como raíz y escribe `dist/` para Tauri. Para `pnpm tauri dev` dentro del contenedor, compilar antes el WASM y ejecutarlo bajo `Xvfb` si no hay pantalla.

### Cómo servir `apps/web`

1. Construir: `pnpm --filter carpinote-web build` (o `pnpm -r build` si falta el WASM o el editor). Quedan `apps/web/dist/index.html` con sus assets, manifiesto y `sw.js`, y `apps/web/dist/carpinote.html` autocontenido.
2. Para desarrollo con recarga: correr `pnpm --filter carpinote-web dev` dentro del contenedor y reenviar `5173` con `devcontainer-cli access forward 5173` desde el host; abrir `http://127.0.0.1:5173`.
3. Para probar el build servido (PWA, service worker, File System Access, OPFS): correr `pnpm --filter carpinote-web preview` y reenviar `4173` con `devcontainer-cli access forward 4173`; abrir `http://127.0.0.1:4173`.
4. `apps/web/dist/carpinote.html` se abre directo con doble clic (`file://`): funciona con `<input type=file>` + descarga y staging en memoria; File System Access, OPFS y el service worker no se usan en `file://`. El portapapeles de imagen aparece solo si el navegador ofrece contexto seguro, `ClipboardItem` y `clipboard.read`.

## 4. Problemas comunes

| Síntoma | Causa y solución |
| --- | --- |
| `error: component 'rust-std' for target 'wasm32-unknown-unknown' is not installed` | `rust-toolchain.toml` pide ese objetivo y los componentes `clippy` y `rustfmt`; rustup los instala al primer comando de `cargo` dentro del contenedor. Si no ocurrió, correr `rustup show` o `rustup target add wasm32-unknown-unknown` **dentro del contenedor**, nunca en el host. |
| `cargo` no reconoce el toolchain | Confirmar que el comando corre vía `devcontainer-cli agent exec` y que `rust-toolchain.toml` está en la raíz del checkout. |
| `pnpm test` no encuentra tests | Correr `pnpm install` en la raíz; el workspace incluye `packages/*` y `apps/*`. |
| El devcontainer no existe o se recreó | Crearlo de nuevo con el comando de §2; los archivos generados (`devcontainer.config.json`, `.dc_*/`) no se versionan. |
