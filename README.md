# capynote

Editor de notas `.capynote`: texto con formato, tablas, imágenes, video, audio e historial de versiones en un solo archivo. Una sola base de código para:

- **Escritorio:** Linux, macOS y Windows (Tauri v2), un archivo portable por sistema, con escritura atómica, historial nativo, menú de macOS y asociación `.capynote`.
- **Web sin servidor:** sitio estático o un único `capynote.html` que se abre con doble clic; «Guardar como» pide un archivo nuevo con su nombre sugerido en vez de pisar el actual.
- **capy:** el mismo editor como panel de notas.

En los enlaces, el editor solo acepta `http:`, `https:` y `mailto:` (el resto se muestra como texto): en modo edición se abren con Ctrl/Cmd+clic y en solo lectura con un clic normal. El pegado de HTML se procesa en un documento inerte y nunca ejecuta manejadores del origen pegado.

> **Estado:** workspace armado (S0), núcleo del formato en memoria (S1), historial nativo en `crates/capynote-history` (S2), bindings WASM (S3), editor reutilizable en `packages/editor` (S4), app web con `capynote.html` en `apps/web` (S5), app de escritorio Tauri v2 en `apps/desktop` (S6) y workflows de CI, releases, Pages y bench en `.github/workflows/` y `bench/` (S7). El plan está en [`.docs/roadmap.md`](.docs/roadmap.md), el entorno en [`.docs/dev-environment.md`](.docs/dev-environment.md) y las releases en [`.docs/releases.md`](.docs/releases.md).

## Instalación

Linux `x86_64` mediante AppImage. El instalador solo requiere `sha256sum` y `curl` o `gh`; no necesita WebKitGTK porque el AppImage incluye sus bibliotecas. Para ejecutar AppImages hace falta FUSE 2 (`libfuse2`/`libfuse2t64` en `apt`, `fuse-libs` en `dnf`, `fuse2` en `pacman`): si falta, el instalador avisa y la app puede ejecutarse con `APPIMAGE_EXTRACT_AND_RUN=1`.

```bash
curl -fsSL https://raw.githubusercontent.com/Joacohbc/capynote/main/install.sh | sh
```

El instalador descarga `capynote-<versión>-linux-x86_64.AppImage` y su `.sha256` desde el último release de `Joacohbc/capynote`, verifica la suma, instala el AppImage en `~/.local/bin/capynote`, extrae los iconos a `~/.local/share/icons/hicolor/`, crea la entrada de menú y registra el tipo MIME `application/x-capynote` para `*.capynote`. Volver a ejecutarlo actualiza la instalación. Nunca ejecuta `sudo`: si faltan herramientas requeridas imprime el comando exacto de `apt`, `dnf` o `pacman`, y solo advierte por FUSE 2 y programas recomendados (`... | sh -s -- --check` solo comprueba dependencias).

También se pueden descargar directamente desde [GitHub Releases](https://github.com/Joacohbc/capynote/releases): el `.AppImage` (con su `.sha256`) y el `.deb` para Linux `x86_64`, el instalador `.exe` de Windows, el `.dmg` o `.zip` universal para macOS y `capynote.html` para usar la app web sin servidor.

> Usa `CAPYNOTE_VERSION=vX.Y.Z` para una versión específica o `CAPYNOTE_BIN_DIR` para otro directorio. Las compilaciones de release buscan actualizaciones automáticamente; los builds locales no.

Desinstalación:

```bash
# Quita el binario, la entrada de menú, los iconos y el MIME; conserva borradores y configuración
sh ~/.local/share/capynote/uninstall.sh

# Elimina también borradores, staging y configuración (detiene capynote si está abierto)
sh ~/.local/share/capynote/uninstall.sh --stop --purge
```

El desinstalador acepta `--stop`, `--purge` y `--dry-run`; sin `--purge` no borra los borradores ni el staging de `~/.local/share/capynote/`.

## Uso de la app web

```bash
pnpm install
pnpm --filter capynote-web build
```

Quedan dos formas de usarla:

- **Sitio estático con PWA:** servir `apps/web/dist/index.html` y sus assets por `http(s)` (por ejemplo `pnpm --filter capynote-web preview` desde el devcontainer y reenviar el puerto 4173). Usa File System Access en Chrome/Edge y `<input type=file>` + descarga en el resto; el service worker cachea la app para usarla sin conexión.
- **Un solo archivo:** abrir `apps/web/dist/capynote.html` con doble clic. Es autocontenido (JS, CSS y WASM embebidos con CSP por hashes) y usa `<input type=file>` + descarga, sin pedir red.

La app web es solo vista y edición: no tiene historial git y conserva `history.bundle` byte a byte al guardar. Los detalles de desarrollo están en [`.docs/dev-environment.md`](.docs/dev-environment.md).

## Documentación

| Tema | Documento |
| --- | --- |
| Qué es y para quién | [`.docs/product.md`](.docs/product.md) |
| Formato del archivo y compatibilidad | [`.docs/format.md`](.docs/format.md) |
| Módulos, hosts y decisiones | [`.docs/architecture.md`](.docs/architecture.md) |
| Tokens `--cn-*` y estilos | [`.docs/design.md`](.docs/design.md) |
| Internacionalización | [`.docs/i18n.md`](.docs/i18n.md) |
| Glosario | [`.docs/context.md`](.docs/context.md) |
| CI, releases y bench | [`.docs/releases.md`](.docs/releases.md) |
| Entorno de desarrollo | [`.docs/dev-environment.md`](.docs/dev-environment.md) |
| Terceros y licencias | [`.docs/third-party.md`](.docs/third-party.md) |
| Pendientes | [`.docs/roadmap.md`](.docs/roadmap.md) |

## Uso de escritorio

El editor de escritorio monta `packages/editor` en una app Tauri v2 con `DesktopHost` (historial nativo, escritura atómica, diálogos nativos, asociación `.capynote` y menú de macOS). Desde el devcontainer:

```bash
# Compilar el WASM y levantar la app en desarrollo (Vite en 127.0.0.1:1420)
pnpm --filter capynote-core-wasm build
cd apps/desktop && pnpm tauri dev

# Empaquetar Linux
cd apps/desktop && pnpm tauri build --bundles appimage
# El paquete queda en target/release/bundle/appimage/capynote_0.1.0_amd64.AppImage
```

Abrir una nota desde la línea de comandos o por asociación (`capynote nota.capynote`), con `Cmd+N`/`Cmd+O`/`Cmd+S`/`Cmd+Shift+S` en macOS y `Ctrl` en Linux/Windows (`Nueva nota`, `Abrir…`, `Guardar`, `Guardar como…` también están en el menú nativo de macOS). Antes de descartar cambios sin guardar al crear una nota, abrir otra o cerrar la ventana, la app muestra una confirmación con botón rojo; los borradores se guardan solos y se recuperan al reabrir la misma ruta. El idioma de la interfaz sale del locale del sistema. La interfaz avisa cuando un adjunto de video o audio puede no reproducirse según el webview de la plataforma. La CSP permite `'wasm-unsafe-eval'` para cargar el formato desde WASM sin orígenes externos.

## CI, releases y bench

Los workflows de `.github/workflows/` validan Linux, macOS y Windows en CI y publican en tags semver `vX.Y.Z` los bundles de escritorio (`.AppImage` con su `.sha256` y `.deb`, `.exe` NSIS y `.dmg`/`.zip` universal sin firmar) y `capynote.html`; el release sella la versión de CI con `.github/scripts/set-version.sh` y habilita la auto-actualización del escritorio en Linux. También despliegan la app web en GitHub Pages y corren `pnpm bench` en cada PR. El repositorio es `Joacohbc/capynote`. Detalles de artefactos, `install.sh`/`uninstall.sh`, auto-update, cómo abrir builds sin firmar y umbrales de rendimiento en [`.docs/releases.md`](.docs/releases.md).

## Licencia

MIT. Ver [`LICENSE`](LICENSE).

## Comandos rápidos

Los comandos corren dentro del devcontainer (ver [`.docs/dev-environment.md`](.docs/dev-environment.md)):

```bash
cargo test --workspace
cargo clippy --workspace -- -D warnings
pnpm install && pnpm -r build && pnpm -r test
pnpm bench
cd apps/desktop && pnpm tauri build --bundles appimage
```
