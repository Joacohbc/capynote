# CI, releases y bench

> **Estado:** S7 agrega los workflows de GitHub Actions en `.github/workflows/` y los scripts de rendimiento en `bench/`. El repositorio es `Joacohbc/carpinote`; los tags semver `vX.Y.Z` disparan el release, que sella la versión en el checkout de CI, publica los bundles de escritorio y la web, empaqueta el AppImage de Linux con su `.sha256` y habilita la auto-update en las compilaciones de release. `install.sh` y `uninstall.sh` instalan y quitan carpinote en Linux `x86_64`.

## 1. Workflows

| Archivo | Disparador | Qué hace |
| --- | --- | --- |
| `.github/workflows/ci.yml` | `push`, `pull_request` y `workflow_call` | Matriz `ubuntu-latest`, `macos-latest` y `windows-latest`: tests de Rust (`cargo test --workspace --all-features`), clippy con `-D warnings`, chequeo `wasm32` de `carpinote-core` y de `carpinote-wasm` (`cargo check --target wasm32-unknown-unknown`, sin crates de historial), comprobación de que `cargo tree -e normal --target wasm32-unknown-unknown -p carpinote-wasm --prefix none` (y el árbol nativo de `carpinote-core`) no contiene `gix` ni `gix-*` (`^gix(-[a-z0-9-]+)? v`), build y tests del frontend (`pnpm -r build`, `pnpm -r test`, `pnpm lint`), presupuesto de tamaño del WASM, sintaxis de `install.sh`, `uninstall.sh` y `.github/scripts/set-version.sh` en Linux (`sh -n` / `bash -n`) y `cargo check -p carpinote-desktop`. |
| `.github/workflows/release.yml` | Tags semver `v[0-9]+.[0-9]+.[0-9]+` (por ejemplo `v0.1.0`) | Extrae la versión del tag, corre `test` reutilizando `ci.yml`, sella la versión con `.github/scripts/set-version.sh`, compila los bundles de escritorio en Linux, Windows y macOS con `CARPINOTE_RELEASE` en Linux, empaqueta también el AppImage Linux con su `.sha256`, construye `apps/web` con `carpinote.html` y publica todos los artefactos con notas de cambios desde el tag anterior. |
| `.github/workflows/pages.yml` | `push` a `main` y `workflow_dispatch` | Construye `apps/web/dist` y lo despliega en GitHub Pages. |
| `.github/workflows/bench.yml` | `pull_request`, `push` a `main` y `workflow_dispatch` | Construye el frontend y el WASM en `ubuntu-latest` y corre `pnpm bench` para verificar los presupuestos de rendimiento. |

- Las acciones están fijadas por SHA de commit con un comentario con su tag (`actions/checkout`, `actions/setup-node`, `pnpm/action-setup`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages` y `dtolnay/rust-toolchain`), de modo que mover un tag no cambia los binarios publicados. `dtolnay/rust-toolchain` se fija al SHA de `master`, que respeta la entrada `with: toolchain` (el SHA de la rama `stable` ignoraba ese input e instalaba la versión flotante). La versión de Rust está fijada en `rust-toolchain.toml` (`channel = "1.100.1"`) y los workflows instalan esa misma versión con el toolchain fijado y `targets = ["wasm32-unknown-unknown"]`.
- Cada job cachea Cargo (`~/.cargo/bin`, registro, git y `target`) con `actions/cache` y el store de pnpm con la caché de `actions/setup-node`.
- Se instala `wasm-bindgen-cli` `0.2.130` en el contenedor de CI solo si no está en la caché; la versión coincide con `Cargo.lock` y el build de `core-wasm` falla si no coincide.
- En Linux se instalan las dependencias de Tauri de `.devcontainer-scripts/tauri-deps.sh` antes de compilar el crate de escritorio.
- El repositorio es `Joacohbc/carpinote`. `install.sh`, `uninstall.sh` y la auto-actualización usan ese nombre, mientras que la publicación del release en el workflow resuelve el repositorio actual con `${{ github.repository }}`. Alcanza con subir la rama `main` y los tags semver `vX.Y.Z`.

## 2. CI

`ci.yml`, `bench.yml` y `pages.yml` no corren cuando **todos** los archivos del cambio son documentación o configuración de agentes: `.docs/**`, `.agents/**`, `.claude/**`, los `.md` de la raíz y `.gitignore` (`paths-ignore`). Un solo archivo fuera de esa lista los ejecuta completos, y una carpeta nueva cuenta como código por defecto. Los `.md` de otras carpetas también cuentan como código, porque pueden ser fixtures. El release siempre corre todos los tests: `paths-ignore` no afecta a `workflow_call`. La lista se repite en los tres workflows; al cambiarla hay que actualizar todos. Si algún día `main` exige checks obligatorios, hay que cambiar este mecanismo: un workflow omitido por rutas deja su check pendiente y bloquea el PR.

La matriz de `ci.yml` corre los mismos pasos en Linux, macOS y Windows para validar lo que el devcontainer no puede compilar (macOS y Windows se prueban solo en CI). Además de los tests, el job comprueba:

1. `cargo check -p carpinote-core --target wasm32-unknown-unknown` y `cargo check -p carpinote-wasm --target wasm32-unknown-unknown`.
2. Que `cargo tree -e normal --target wasm32-unknown-unknown -p carpinote-wasm --prefix none` y `cargo tree -e normal -p carpinote-core --prefix none` no incluyan `gix` ni ningún crate `gix-*` (`grep -Eq '^gix(-[a-z0-9-]+)? v'`); si aparece, el job falla.
3. Que `packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm` no supere 300 KiB gzip con `node bench/wasm-size.mjs`.
4. Que `sh -n install.sh && sh -n uninstall.sh && bash -n .github/scripts/set-version.sh` valide la sintaxis de los scripts en Linux.
5. Que `cargo check -p carpinote-desktop` compile el lado Rust de Tauri contra `tauri.conf.json`.
6. Que dibujar, editar y guardar un diagrama funcione en Chrome con la red cortada (`pnpm --filter carpinote-web test:offline`), solo en Linux ([testing.md §6](testing.md#6-web)).

## 3. Releases

`release.yml` se dispara con tags semver `v[0-9]+.[0-9]+.[0-9]+` (por ejemplo `v0.1.0`). El job `version` extrae la versión del tag (`GITHUB_REF_NAME#v`); el job `test` llama a `ci.yml` (`workflow_call`) y los jobs de build y publicación dependen de él, así que un tag sobre un commit rojo no publica artefactos. Antes de compilar, tanto `build-desktop` como `build-web` corren `.github/scripts/set-version.sh "$version"`.

`.github/scripts/set-version.sh` valida que el argumento sea semver (`^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$`) y usa `node -e` (no `sed -i`, que es GNU) para sellar la versión en `Cargo.toml` solo bajo `[workspace.package]`, en `apps/desktop/src-tauri/tauri.conf.json` y en `package.json`, `apps/desktop/package.json`, `apps/web/package.json`, `packages/core-wasm/package.json` y `packages/editor/package.json`. Corre únicamente en el checkout de CI: el repositorio mantiene su versión `0.1.0` en el código.

En `build-desktop`, el paso `Mark release build` escribe `CARPINOTE_RELEASE=$version` en `GITHUB_ENV` antes de `pnpm tauri build`, de modo que el binario compilado habilita la auto-actualización (en un build local la variable no está y la app nunca se reemplaza sola). Después, un job de matriz por sistema construye el bundle y lo sube como artefacto; otro job construye la web; el job de publicación hace checkout con `fetch-depth: 0` para leer los tags, arma las notas con los commits desde el tag `v[0-9]*` anterior y crea el GitHub Release con `gh release create --verify-tag --title "$TAG" --notes-file notes.md` (o sube los archivos con `gh release upload --clobber` si el release ya existe) sobre `${{ github.repository }}`.

| Sistema | Runner | Comando de empaquetado | Artefactos publicados |
| --- | --- | --- | --- |
| Linux | `ubuntu-24.04` (GLIBC 2.39+) | `pnpm tauri build --bundles appimage,deb,rpm --ci` | `*.deb`, `*.rpm`, `carpinote-<versión>-linux-x86_64.AppImage` y `carpinote-<versión>-linux-x86_64.AppImage.sha256` |
| Windows | `windows-latest` | `pnpm tauri build --bundles nsis --ci` | Instalador NSIS `*.exe` de `target/release/bundle/nsis/` y `carpinote-<versión>-windows-x86_64-portable.exe`, el mismo programa sin instalar |
| macOS | `macos-latest` | `pnpm tauri build --target universal-apple-darwin --bundles app,dmg --ci` | `*.dmg` universal y `carpinote_<versión>_universal.zip` con el `.app` universal comprimido con `ditto` |
| Web | `ubuntu-latest` | `pnpm -r build` | `carpinote.html` autocontenido y `carpinote-web.zip` con `apps/web/dist/` |

En Linux, el job de escritorio se compila en `ubuntu-24.04` (GLIBC 2.39) para que el AppImage y el `.deb` funcionen en Ubuntu 24.04 LTS, Linux Mint 22.x y distribuciones más nuevas. `Collect release files (Linux)` copia el AppImage generado por Tauri (`target/release/bundle/appimage/*.AppImage`) a `release-files/carpinote-<versión>-linux-x86_64.AppImage`, genera su `.sha256` con el nombre relativo para que `sha256sum -c` funcione en el mismo directorio y copia también el `.deb` y el `.rpm` que genera Tauri, que instalan `src-tauri/linux/carpinote.xml` para que el sistema reconozca los `.carpi` (el mismo tipo que declara `install.sh`; una prueba los compara). El AppImage incluye el binario y las bibliotecas de Tauri (WebKitGTK, GTK), así que el equipo no necesita esas dependencias instaladas.

El bundle de macOS se compila para `universal-apple-darwin` (requiere los objetivos `aarch64-apple-darwin` y `x86_64-apple-darwin`, que el workflow instala). Los builds de macOS y Windows salen sin un certificado de pago en v1 ([D12](architecture.md#6-decisiones)): no se configuran certificados ni cuentas de Apple.

### Instalación y desinstalación (Linux x86_64)

`install.sh` se ejecuta de forma no interactiva y nunca llama a `sudo` (solo imprime el comando `apt`, `dnf` o `pacman` que falta):

```bash
curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh
curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh -s -- --check
```

Acepta `--check` (informa herramientas requeridas, FUSE 2 y programas recomendados y sale con código 1 solo si faltan herramientas requeridas) y `-h`/`--help`; por entorno toma `CARPINOTE_VERSION` (por defecto `latest`), `CARPINOTE_BIN_DIR` (por defecto `~/.local/bin`) y `GITHUB_TOKEN`. Verifica que estén `sha256sum` y `curl` o `gh`, descarga `carpinote-<versión>-linux-x86_64.AppImage` y su `.sha256` con `gh release download` (si `gh` está autenticado y no hay `GITHUB_TOKEN`) o con la API REST de GitHub, valida `sha256sum -c`, lo marca ejecutable (`chmod +x`) y lo instala de forma atómica (`install -m 755` a `.carpinote.new` y `mv`) en `$CARPINOTE_BIN_DIR/carpinote`. No comprueba WebKitGTK ni otras bibliotecas del sistema porque el AppImage las incluye; FUSE 2 (`libfuse.so.2` en `ldconfig -p`) es solo un aviso recomendado si falta, con sugerencia de `libfuse2t64`/`libfuse2` en `apt`, `fuse-libs` en `dnf` o `fuse2` en `pacman`, o de ejecutar carpinote con `APPIMAGE_EXTRACT_AND_RUN=1`. Los programas recomendados son `curl` (auto-updates) y `xdg-open` (enlaces). Extrae los iconos hicolor del AppImage con `--appimage-extract 'usr/share/icons/hicolor/*'` en un temporal y copia los `.png` a `$XDG_DATA_HOME/icons/hicolor/<tamaño>/apps/carpinote.png` (normaliza los sufijos `@2`/`@2x` sin duplicar el tamaño, así `256x256@2` queda en `256x256`), escribe `applications/carpinote.desktop` con `Icon=` apuntando al PNG extraído (prefiere `256x256`, luego `512x512`, `128x128`, `64x64`, `48x48`, `32x32`, y cae en `carpinote` si no hay ninguno), registra `application/x-carpinote` para `*.carpi` en `mime/packages/carpinote.xml`, refresca las bases del escritorio, iconos y MIME si las herramientas existen, y descarga `uninstall.sh` de forma best-effort con `curl` desde `https://raw.githubusercontent.com/Joacohbc/carpinote/main/uninstall.sh` a `$XDG_DATA_HOME/carpinote/uninstall.sh` (modo 755).

`uninstall.sh` acepta `--stop` (mata `carpinote` con `pkill -x carpinote` y espera hasta 5 s), `--purge` y `--dry-run`; si `carpinote` está corriendo y no se pasa `--stop`, se niega a seguir. Respeta `CARPINOTE_BIN_DIR` y los `XDG_*`. Sin `--purge` elimina el binario, `.carpinote.new`, el `.desktop`, el XML MIME, los iconos, `uninstall.sh` y la caché, pero **no** toca `$XDG_DATA_HOME/carpinote/drafts` ni `staging` (solo borra `$XDG_DATA_HOME/carpinote` con `rmdir` si quedó vacío) y avisa que los borradores y datos se conservaron. Con `--purge` informa cuántos archivos de borrador descarta y elimina `$XDG_DATA_HOME/carpinote` y `$XDG_CONFIG_HOME/carpinote`.

### Auto-actualización

La implementa `apps/desktop/src-tauri/src/update.rs` y la interfaz de `apps/desktop/src/updateNotice.ts`. Una compilación solo se actualiza si `CARPINOTE_RELEASE` estaba definida y no vacía al compilar (`ENABLED`); un `cargo build` local devuelve `enabled: false` y no sale a la red. Los comandos Tauri son `update_check`, `update_install` y `app_restart`; `DesktopHost` los expone como `checkUpdate()`, `installUpdate()` y `restartApp()`.

`update_check` consulta `https://api.github.com/repos/Joacohbc/carpinote/releases/latest` con `curl` (solo argv, `--max-time 300`, User-Agent `carpinote-updater`) y devuelve `UpdateInfo` en camelCase (`enabled`, `canInstall`, `current`, `latest`, `available`, `notes`, `url`). La interfaz programa una comprobación inicial a los 15 segundos y luego cada 6 horas; los errores de red en segundo plano se ignoran. Si hay una versión nueva muestra un aviso `.app-update`: en Linux `x86_64` con `canInstall: true` ofrece `Actualizar`, descarga el AppImage exacto `carpinote-<versión>-linux-x86_64.AppImage` y su `.sha256` solo desde hosts de GitHub confiables, verifica la suma con `sha256sum -c`, le da permisos `0o755` y reemplaza el AppImage de forma atómica con copia a `.<nombre>.new` y `rename` (sin `tar`). El destino es el AppImage lanzado: `remember_exe()` toma la variable `APPIMAGE` si no está vacía y solo usa `current_exe()` como respaldo, porque dentro del AppImage `current_exe()` apunta al montaje temporal. Al terminar ofrece `Reiniciar`, que confirma el descarte si hay cambios sin guardar, desmonta el editor y llama a `app_restart` (que marca el `CloseGuard`, quita `APPIMAGE`, `APPDIR`, `ARGV0` y `OWD` para que el nuevo AppImage monte limpio, lanza el binario con `setsid` en Unix y sale con código 0). En otras plataformas, y en Linux cuando la app está en una carpeta que el usuario no puede escribir (instalada con `.deb` o `.rpm`), `canInstall` es `false` y ofrece `Descargar` con el enlace del release. En Preferencias, `Buscar actualizaciones` hace la misma consulta en el momento: dice si ya es la última versión, muestra los errores y vuelve a ofrecer una versión cuyo aviso se cerró. El aviso siempre se puede cerrar con `×` (`Cerrar aviso`).

### Cómo abrir builds sin firmar

- **macOS:** descomprimir el `.zip` o abrir el `.dmg` y arrastrar `carpinote.app` a Aplicaciones. La app lleva una firma local (`signingIdentity: "-"`), sin certificado de Apple: macOS bloquea la primera apertura y se permite en Ajustes del Sistema → Privacidad y seguridad → «Abrir igualmente». Si aun así no abre, quitar la cuarentena con `xattr -dr com.apple.quarantine /Applications/carpinote.app`.
- **Windows:** ejecutar el instalador NSIS, o el `-portable.exe` con doble clic. El portable no asocia los archivos `.carpi`, no crea accesos directos y necesita WebView2, que viene con Windows 11 y con casi todos los Windows 10 (el instalador lo agrega si falta). Si SmartScreen muestra «Windows protegió tu PC», entrar en «Más información» y elegir «Ejecutar de todas formas»: ninguno de los dos está firmado.
- **Linux:** para el `.AppImage`, dar permiso de ejecución (`chmod +x carpinote_*.AppImage`) y ejecutarlo (o `APPIMAGE_EXTRACT_AND_RUN=1 ./carpinote_*.AppImage` si no hay FUSE 2), o usar `install.sh`; para el `.deb`, instalarlo con `sudo apt install ./carpinote_*.deb`; para el `.rpm`, con `sudo dnf install ./carpinote-*.rpm`. Estos dos no se actualizan solos: se instala encima el paquete nuevo.

### GitHub Pages

`pages.yml` publica el sitio estático de `apps/web/dist` con `actions/configure-pages`, `actions/upload-pages-artifact` y `actions/deploy-pages`. En el repo hay que activar Pages con origen «GitHub Actions» (Ajustes → Pages → Build and deployment → Source: GitHub Actions). El build web usa `base: "./"`, así que funciona tanto en la raíz como en un subdirectorio de proyecto. `carpinote.html` se publica dentro de `dist/` y también como archivo adjunto del GitHub Release.

## 4. Bench

Los scripts de `bench/` son Node ESM livianos: no descargan Playwright ni un navegador. Para el artefacto `carpinote.html` y la latencia de teclado usan `happy-dom` (ya presente en las dependencias de desarrollo de `packages/editor`), evalúan el HTML y el script inline del build y simulan la escritura sobre el DOM real; para abrir y guardar usan el WASM de `packages/core-wasm` directamente. Todo corre en el devcontainer o en `ubuntu-latest` después de `pnpm -r build`.

```bash
pnpm -r build
pnpm bench
```

| Script | Qué mide | Umbral |
| --- | --- | --- |
| `bench/wasm-size.mjs` | Tamaño gzip de `packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm` | `< 300 KiB` gzip (307 200 bytes) |
| `bench/keypress.mjs` | Latencia de `beforeinput` + `input` + flush reactivo al escribir 300 teclas sobre una nota de 60 bloques en `carpinote.html` | mediana `<= 8 ms`, p95 `<= 16 ms` |
| `bench/open-save.mjs` | `pack` y `open` por WASM de una nota con 20 adjuntos de 12,5 MiB (250 MiB en total) | guardar `<= 8000 ms`, abrir `<= 4000 ms` |
| `bench/carpinote-html.mjs` | Tiempo desde parsear y evaluar `carpinote.html` hasta crear una nota nueva y aceptar la primera tecla | `<= 2000 ms` |

Los umbrales viven en `bench/thresholds.mjs` y cada script falla con código de salida distinto de cero si supera el suyo. Son presupuestos de CI holgados para detectar regresiones grandes, no mediciones de pintado en un navegador real: el bench con happy-dom mide el costo del JS del editor y del WASM sin layout ni GPU. Al cambiar un umbral hay que actualizar `bench/thresholds.mjs` y esta tabla en el mismo cambio. El workflow `bench.yml` corre `pnpm bench` en cada pull request y push a `main`.
