# Glosario

Vocabulario propio de capynote. Cada término tiene un único significado y el código usa estos nombres.

| Término | Código | Definición |
| --- | --- | --- |
| Nota | `.capynote` | Zip con texto con formato, adjuntos e historial ([format.md](format.md)). |
| Bloque | `doc.json` → `blocks[]` | Párrafo, título, lista, check, cita, código, tabla o divisor. No se crean tipos nuevos ([format.md §4](format.md#4-reglas-de-compatibilidad)). |
| Run | `children[]` | Tramo de texto con formato, o un chip. |
| Chip | `{ type: "chip" }` | Referencia a un adjunto dentro del texto: imagen, video, audio y, más adelante, imagen anotada o diagrama. |
| Archivo asociado | `chip.files` | Archivo que depende de un chip sin ser su imagen visible (original de una anotación, `.excalidraw`, `.md` de Mermaid). Se conserva aunque el chip no se entienda. |
| Versión | `version` en `doc.json` y `meta.json` | v3 (texto e imágenes), v4 (video o audio), v5 (reservada). Una versión mayor que la soportada abre en solo lectura. |
| Límites | `limits()` | Umbrales de aviso de bloques, caracteres, adjuntos, tablas y tamaño; no bloquean. Solo bloquean las comprobaciones de seguridad del dispositivo. Su único dueño es el core. |
| Salida estable | golden tests | Misma entrada y mismo reloj → mismos bytes. |
| Staging | — | Carpeta (escritorio, capy) u OPFS (web) donde vive una nota abierta: adjuntos, borrador e historial. |
| Checkpoint | commit en el historial | Versión guardada tras 700 ms sin escribir o una acción estructural. Máximo 80. |
| Checkpoint por adjunto | trailer `Asset: <chip id>` | Checkpoint que solo cambia un adjunto; se puede restaurar sin mover el texto. |
| Bundle | `history.bundle` | `git bundle` v2 con el historial, dentro del zip. |
| Core | `crates/capynote-core` | Zip, límites, compatibilidad e historial en Rust, nativo y WASM. |
| Bindings WASM | `crates/capynote-wasm` + `packages/core-wasm` | Capa fina con `wasm-bindgen` (objetivo `web`, módulo ES) que expone el core a JS; los binarios cruzan como `Uint8Array`. |
| Editor | `packages/editor` | UI Svelte con el modelo del documento y el markdown. |
| Host | `NoteHost` | Entorno del editor (web, escritorio o capy): mueve bytes y aporta portapapeles, diálogos y acciones ([architecture.md §3](architecture.md#3-notehost)). |
| Punto | C1, S0–S8, N1–N5 | Unidad de trabajo del [roadmap](roadmap.md); se entrega como un PR. |
| Orquestador | Claude Opus 5.5 | Prepara, lanza, audita y entrega cada punto. |
| Implementador | DeepSeek V4.1 Flash (`opencode`) | Subagente que escribe el código de un punto. |
