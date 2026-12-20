# capynote

Editor de notas `.capynote`: texto con formato, tablas, imágenes, video, audio e historial de versiones en un solo archivo. Una sola base de código para:

- **Escritorio:** Linux, macOS y Windows (Tauri v2), un archivo portable por sistema, con escritura atómica, historial nativo, menú de macOS y asociación `.capynote`.
- **Web sin servidor:** sitio estático o un único `capynote.html` que se abre con doble clic.
- **capy:** el mismo editor como panel de notas.

> **Estado:** workspace armado (S0), núcleo del formato en memoria (S1), historial nativo en `crates/capynote-history` (S2), bindings WASM (S3), editor reutilizable en `packages/editor` (S4), app web con `capynote.html` en `apps/web` (S5) y app de escritorio Tauri v2 en `apps/desktop` (S6). El plan está en [`.docs/roadmap.md`](.docs/roadmap.md) y el entorno en [`.docs/dev-environment.md`](.docs/dev-environment.md).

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
| Entorno de desarrollo | [`.docs/dev-environment.md`](.docs/dev-environment.md) |
| Terceros y licencias | [`.docs/third-party.md`](.docs/third-party.md) |
| Pendientes | [`.docs/roadmap.md`](.docs/roadmap.md) |

## Licencia

MIT. Ver [`LICENSE`](LICENSE).

## Comandos rápidos

Los comandos corren dentro del devcontainer (ver [`.docs/dev-environment.md`](.docs/dev-environment.md)):

```bash
cargo test --workspace
cargo clippy --workspace -- -D warnings
pnpm install && pnpm -r build && pnpm -r test
cd apps/desktop && pnpm tauri build --bundles appimage
```
