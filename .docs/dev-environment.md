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
| `rust` | Toolchain de Rust. `rust-toolchain.toml` fija `stable` y agrega el objetivo `wasm32-unknown-unknown` y los componentes `clippy` y `rustfmt`. |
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
| Tests del frontend | `pnpm test` | Corre los tests de todos los paquetes del workspace (`packages/editor` y `packages/core-wasm`). Un archivo: `pnpm --filter capynote-editor exec vitest run src/imports.test.js`. |
| Lint del frontend | `pnpm lint` | Corre el control de imports y lo que agreguen los paquetes. |
| Build del frontend | `pnpm build` | Compila cada paquete; `packages/editor` deja `dist/` y `packages/core-wasm` genera `pkg/`. |
| Build de bindings WASM | `pnpm --filter capynote-core-wasm build` | Compila `capynote-wasm` a wasm32 release, corre `wasm-bindgen --target web` en `packages/core-wasm/pkg/` y `wasm-opt -Oz` si hay binaryen 134+; informa tamaño crudo y gzip. |
| Tests de bindings WASM | `pnpm --filter capynote-core-wasm test` | Vitest en Node sobre el WASM ya construido; requiere el build anterior. |
| Tests de Rust | `cargo test --workspace` | Un crate: `cargo test -p capynote-core`, `cargo test -p capynote-history` o `cargo test -p capynote-wasm`; los tests de historial que usan el CLI `git` se saltan con aviso si falta. |
| Lint de Rust | `cargo clippy --workspace -- -D warnings` | También `cargo fmt --all --check`. |
| Core en WASM | `cargo check -p capynote-core --target wasm32-unknown-unknown` | Comprueba que el core no usa nada incompatible con WASM. |
| Árbol WASM sin historial | `cargo tree -p capynote-wasm --target wasm32-unknown-unknown` | No debe incluir ningún crate `gix-*`; el historial vive solo en `capynote-history` nativo. |

`target/`, `node_modules/`, `dist/` y `pkg/` son generados y no se commitean. macOS y Windows se validan en CI; en local se prueba Linux.

## 4. Problemas comunes

| Síntoma | Causa y solución |
| --- | --- |
| `error: component 'rust-std' for target 'wasm32-unknown-unknown' is not installed` | `rust-toolchain.toml` pide ese objetivo y los componentes `clippy` y `rustfmt`; rustup los instala al primer comando de `cargo` dentro del contenedor. Si no ocurrió, correr `rustup show` o `rustup target add wasm32-unknown-unknown` **dentro del contenedor**, nunca en el host. |
| `cargo` no reconoce el toolchain | Confirmar que el comando corre vía `devcontainer-cli agent exec` y que `rust-toolchain.toml` está en la raíz del checkout. |
| `pnpm test` no encuentra tests | Correr `pnpm install` en la raíz; el workspace incluye `packages/*` y `apps/*`. |
| El devcontainer no existe o se recreó | Crearlo de nuevo con el comando de §2; los archivos generados (`devcontainer.config.json`, `.dc_*/`) no se versionan. |
