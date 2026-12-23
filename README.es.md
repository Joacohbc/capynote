<div align="center">

<p>
  <img src="packages/editor/src/icons/app/notepadDark.svg" width="88" alt="carpinote (libreta oscura)">
  &nbsp;
  <img src="packages/editor/src/icons/app/notepadOrange.svg" width="88" alt="carpinote (libreta con naranja)">
  &nbsp;
  <img src="packages/editor/src/icons/app/sheetBlue.svg" width="88" alt="carpinote (hoja azul)">
</p>

# carpinote

[![Rust](https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white)](#)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-654FF0?logo=webassembly&logoColor=white)](#)
[![Tauri](https://img.shields.io/badge/Tauri_v2-24C8D8?logo=tauri&logoColor=white)](#)
[![Svelte](https://img.shields.io/badge/Svelte_5-FF3E00?logo=svelte&logoColor=white)](#)
[![Licencia: MIT](https://img.shields.io/badge/Licencia-MIT-blue)](LICENSE)

[English](README.md) | **Español**

**Un editor de notas que guarda texto, imágenes, video, audio e historial de versiones en un solo archivo. En el escritorio, en el navegador y sin conexión.**

[**Abrir en el navegador**](https://joacohbc.github.io/carpinote/) · [Descargar](https://github.com/Joacohbc/carpinote/releases/latest)

</div>

---

## ¿Qué es carpinote?

`carpinote` edita notas `.carpi`: un solo archivo zip con el texto y todo lo que le adjuntas. No hay cuentas ni servidor, y el editor no hace ninguna petición de red después de cargar; solo la app de escritorio busca versiones nuevas.

Sirve para:
- **Escribir notas con formato**: títulos, listas, listas de tareas, tablas redimensionables, código y enlaces que se ven como chips con el logo de su sitio.
- **Guardar los archivos dentro de la nota**: pega o inserta imágenes, video, audio y cualquier otro archivo. Viajan con la nota.
- **Anotar imágenes**: flechas, rectángulos, texto, trazo libre, puntos numerados, pixelado y recorte. La nota conserva el original para poder deshacer los cambios más adelante; si los aplicas sin vuelta atrás, se quita.
- **Dibujar diagramas**: Excalidraw y Mermaid incluidos, y los diagramas Mermaid se pueden convertir a Excalidraw.
- **Volver atrás**: la app de escritorio guarda un historial de versiones dentro de la nota, con uno aparte por imagen.
- **Llevarlas a cualquier lado**: exporta a PDF o ZIP, o copia la nota como Markdown con sus archivos, lista para pegar en un agente de IA.
- **Adaptarlo a tu gusto**: tema claro, oscuro o del sistema, colores, fuentes y atajos propios, y seis iconos para la app. En español e inglés.

El mismo editor es el panel de notas de [capy](https://github.com/Joacohbc/capy), un gestor de terminales para agentes de IA.

---

## Instalación

| Sistema | Cómo |
| --- | --- |
| **Navegador** | Abre [joacohbc.github.io/carpinote](https://joacohbc.github.io/carpinote/), o descarga `carpinote.html` y ábrelo con doble clic |
| **Linux** `x86_64` | Usa el instalador de abajo, o descarga el `.AppImage`, el `.deb` o el `.rpm` |
| **macOS** (universal) | Descarga el `.dmg` y arrastra `carpinote.app` a Aplicaciones, o descomprime el `.zip` y ábrela con doble clic |
| **Windows** | Ejecuta el instalador `-setup.exe`, o abre con doble clic el `-portable.exe`, que no se instala |

Todas las descargas están en [GitHub Releases](https://github.com/Joacohbc/carpinote/releases/latest).

```bash
curl -fsSL https://raw.githubusercontent.com/Joacohbc/carpinote/main/install.sh | sh
```

El instalador descarga la última versión, verifica su `sha256`, instala `carpinote` en `~/.local/bin` y crea una entrada en el menú que abre los archivos `.carpi`. Ejecútalo de nuevo para actualizar. Nunca usa `sudo`; si falta algo, muestra el comando exacto de `apt`, `dnf` o `pacman` (`... | sh -s -- --check` solo comprueba las dependencias).

> La primera vez, macOS y Windows avisan que no conocen al desarrollador. En macOS, ve a Ajustes del Sistema → Privacidad y seguridad → «Abrir igualmente». En Windows, elige «Más información» → «Ejecutar de todas formas». La versión portable no asocia los archivos `.carpi`.

<details>
<summary><b>Opciones del instalador y desinstalación (Linux)</b></summary>

- `CARPINOTE_VERSION=vX.Y.Z` instala una versión concreta y `CARPINOTE_BIN_DIR` cambia la carpeta.
- El AppImage necesita FUSE 2. Si no lo tienes, ejecuta carpinote con `APPIMAGE_EXTRACT_AND_RUN=1`.

```bash
# Desinstalar (conserva los borradores y la configuración)
sh ~/.local/share/carpinote/uninstall.sh

# Quitar todo: cierra carpinote y borra los borradores y la configuración (no toca tus notas guardadas)
sh ~/.local/share/carpinote/uninstall.sh --stop --purge
```

</details>

### ¿Escritorio o navegador?

| | Escritorio | Navegador |
| --- | --- | --- |
| Editar, anotar, dibujar y exportar a PDF o ZIP | Sí | Sí |
| Guardar sobre el mismo archivo | Sí | Chrome y Edge, desde el sitio; si no, descarga una copia |
| Historial de versiones | Sí | No, pero se conserva intacto al guardar |
| Copiar la nota con sus archivos en una carpeta | Sí | No |
| Funciona sin conexión | Sí | Sí, después de la primera visita o con `carpinote.html` |

---

## Primeros pasos

```bash
carpinote                  # nota nueva
carpinote nota.carpi       # abrir una nota
```

1. **Escribe**: usa la barra o los atajos de abajo para títulos, listas, tablas y código.
2. **Agrega archivos**: pega una imagen o inserta un archivo. Pasa el puntero sobre una imagen para copiarla, abrirla o anotarla.
3. **Guarda**: pulsa `Ctrl+S`. La app de escritorio también guarda un borrador, así que lo que no guardaste sobrevive a un cierre inesperado.
4. **Comparte**: exporta a PDF o ZIP desde la barra de acciones, o pulsa `Ctrl+Shift+C` en el escritorio para copiar la nota como Markdown con las rutas de sus archivos.

> carpinote se llamaba capynote hasta la v0.1.15. Tus notas `.capynote` se siguen abriendo y guardando igual, y la app de escritorio conserva tus borradores y preferencias.

Un archivo `.carpi` es un zip normal: ábrelo con cualquier herramienta y lee `note.md`, incluso sin carpinote.

---

## Atajos esenciales

En macOS, usa `Cmd` en lugar de `Ctrl`. Todos se pueden cambiar en Preferencias.

| Atajo | Acción |
| --- | --- |
| `Ctrl+N` / `Ctrl+O` | Nota nueva / abrir |
| `Ctrl+S` / `Ctrl+Shift+S` | Guardar / guardar como |
| `Ctrl+Z` / `Ctrl+Y` | Deshacer / rehacer |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+U` / `Alt+Shift+5` | Negrita / cursiva / subrayado / tachado |
| `Ctrl+E` / `Ctrl+\` | Código / quitar formato |
| `Ctrl+K` | Agregar o editar un enlace |
| `Ctrl+Alt+1..6` / `Ctrl+Alt+0` | Título / párrafo |
| `Ctrl+Shift+7` / `Ctrl+Shift+8` / `Ctrl+Shift+9` | Lista numerada / con viñetas / de tareas |
| `Ctrl+]` / `Ctrl+[` | Aumentar / reducir sangría |
| `Ctrl+Shift+V` | Pegar sin formato |
| `Ctrl+Shift+C` | Copiar como Markdown con archivos (escritorio) |

---

## Desarrollo

Las compilaciones y los tests corren dentro del devcontainer, así que no se instala ninguna herramienta en el equipo. Cómo prepararlo está en [`.docs/dev-environment.md`](.docs/dev-environment.md).

```bash
pnpm install
pnpm build && pnpm test                                 # app web y tests del frontend
cargo test --workspace                                  # tests de Rust
pnpm --filter carpinote-web dev                         # app web en el puerto 5173
cd apps/desktop && pnpm tauri dev                       # app de escritorio
cd apps/desktop && pnpm tauri build --bundles appimage  # paquete de Linux
```

<details>
<summary><b>Estructura del repositorio</b></summary>

| Ruta | Contenido |
| --- | --- |
| `crates/carpinote-core` | El formato `.carpi` en Rust puro, nativo y WebAssembly |
| `crates/carpinote-history` | Historial de versiones (solo nativo) |
| `crates/carpinote-wasm`, `packages/core-wasm` | Bindings de WebAssembly para JavaScript |
| `packages/editor` | Editor reutilizable en Svelte 5 |
| `apps/web` | Sitio estático, PWA y `carpinote.html` en un solo archivo |
| `apps/desktop` | App de escritorio con Tauri v2 |
| `bench/` | Límites de rendimiento |
| `.docs/` | Documentación técnica |
| `.agents/` | Skills y subagentes para agentes de IA |

</details>

---

## Documentación

- [**`.docs/format.md`**](.docs/format.md) — El formato `.carpi` y sus reglas de compatibilidad.
- [**`.docs/architecture.md`**](.docs/architecture.md) — Módulos, hosts y decisiones de diseño.
- [**`.docs/`**](.docs/) — Producto, diseño, seguridad, pruebas y versiones.
- [**`.docs/third-party.md`**](.docs/third-party.md) — Iconos y bibliotecas incluidos, con sus licencias.
- [**`AGENTS.md`**](AGENTS.md) — Pautas para los agentes de IA que trabajan en este repositorio.

## Licencia

[MIT](LICENSE)
