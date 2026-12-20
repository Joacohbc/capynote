# Seguridad

Usuario único, sin cuentas ni servidor. El riesgo está en los archivos que se abren: un `.capynote`, un `.excalidraw` o un texto pegado pueden venir de cualquier lado.

## 1. Entrada no confiable

| Entrada | Riesgo | Defensa |
| --- | --- | --- |
| Zip `.capynote` | Rutas que escapan, bombas de compresión, entradas enormes | Rechazar rutas absolutas o con `..`; umbrales de [format.md §3](format.md#3-umbrales-de-aviso) que avisan antes de descomprimir; bloquear cabeceras zip que mienten sobre el tamaño; nombres de archivo planos |
| `history.bundle` | Packfile malformado, deltas y ciclos, bombas de descompresión, árboles con symlinks o atributos | Solo lo interpreta `crates/capynote-history` en hosts nativos (el build web lo conserva opaco). El lector no hace `panic` ni `unwrap` sobre la entrada: rechaza prerrequisitos y capacidades desconocidas del bundle; verifica el trailer SHA-1 del pack y cada id de objeto; comprueba el presupuesto de memoria que pasa el host contra los tamaños declarados antes de inflar o asignar; acota copias/inserciones de deltas con tope de cadena de 50 y detecta ciclos; impone topes duros de 20 000 objetos y 512 MiB de payload y de resultados; valida con `TreeShape`/`validate_history_entry` cada commit alcanzable al importar y el objetivo al saltar, recorriendo árboles con `TreeRefIter` prestado, sin reservar por entrada, comprobando orden y duplicados y memorizando los ids de árbol raíz y `assets` ya validados. `history_needs` cuenta objetos, bytes y payloads sin materializar. El host de escritorio llama a `history_needs`, descuenta el margen de memoria libre y le pasa ese presupuesto a `import_bundle`; si algo falla, el historial queda vacío y `history_export` devuelve el bundle original intacto para que guardar no lo altere. |
| SVG (imágenes, diagramas) | Scripts, enlaces, recursos externos | Siempre como `<img>` desde un blob: no ejecuta scripts ni carga recursos |
| `.excalidraw` importado | Imágenes incrustadas enormes, enlaces `javascript:` | Tope de tamaño por imagen; enlaces solo `http`, `https` y `mailto` |
| Mermaid pegado | Etiquetas con HTML | `securityLevel: "strict"` y `htmlLabels: false` |
| Markdown y HTML pegados | HTML crudo | Se convierte a bloques; nunca se inserta HTML tal cual |
| Archivos y adjuntos de escritorio | Rutas que escapan, symlinks, nombres ocultos, sobrescrituras | Las rutas de apertura/guardado deben ser absolutas, sin NUL ni `..`; los nombres de adjunto son planos (`is_plain_name`); se rechazan symlinks al leer staging; los tokens de sesión solo admiten `[A-Za-z0-9_-]`; guardar exige extensión `.capynote` y no pisa un archivo desconocido ni una versión futura |

## 2. Red

- Ninguna petición después de cargar. CSP sin orígenes externos en escritorio y web.
- `capynote.html` es un único archivo: script y estilo inline con hashes SHA-256 en la CSP, `'wasm-unsafe-eval'` para el WASM embebido y `worker-src blob:`; `connect-src 'none'`, `default-src 'none'` y sin orígenes externos. El WASM viaja como base64 en un `<template>` y se decodifica a `Uint8Array` recién al primer abrir; nunca se pide por red.
- Sitio estático servido por `http(s)`: CSP `default-src 'self'` con `'wasm-unsafe-eval'`, `worker-src 'self' blob:` y `connect-src 'self'`; el service worker solo cachea recursos del mismo origen (app shell) y nunca origina peticiones externas.
- Escritorio: CSP en `apps/desktop/src-tauri/tauri.conf.json` con `default-src 'self'`, `script-src 'self' 'wasm-unsafe-eval'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' blob: data:`, `media-src 'self' blob:`, `font-src 'self'`, `connect-src 'self' ipc: http://ipc.localhost`, `worker-src 'self' blob:`, `object-src 'none'`, `frame-src 'none'`, `base-uri 'none'` y `form-action 'none'`. La capacidad `apps/desktop/src-tauri/capabilities/default.json` solo concede `core:event:default`: los diálogos y el portapapeles se invocan desde Rust, la webview no tiene permisos de plugin y no hay plugin de shell.
- Excalidraw sin colaboración, bibliotecas remotas, embebidos ni servicios externos.

## 3. Archivos del usuario

- Escritorio: escritura atómica en la misma carpeta (temporal con `create_new`, `fsync` del archivo, renombre que reemplaza en Windows vía `MoveFileExW`, y `fsync` de la carpeta en Unix); un guardado fallido nunca trunca el archivo. Antes de guardar se comprueba la versión esperada `(mtimeMs, SHA-1)` y se vuelve a comprobar justo antes del renombre: si la nota cambió en disco o ya existía sin versión conocida, se rechaza.
- Antes de abrir o guardar se piden las estimaciones del core (`needed_bytes_to_open`, `needed_memory_to_open`) y se comparan con el disco libre (`fs4`) y la memoria disponible (`sysinfo`) más un margen de `max(512 MiB, 5 %)` en disco y `max(512 MiB, 10 %)` en memoria. Si no entran, la operación se rechaza con un mensaje en español. El importe del historial suma `history_needs` con su propio margen antes de importarlo.
- Borrar un archivo de usuario pasa por la papelera del sistema (`trash`), nunca por un borrado permanente. El staging y los borradores se guardan bajo `dirs::data_dir()/capynote` con nombres validados.
- Una nota con versión futura nunca se reescribe: el host vuelve a comprobar `source_version` antes de escribir el archivo.
- Web: en `http(s)` seguros, File System Access solo sobre handles que eligió el usuario (`showOpenFilePicker`/`showSaveFilePicker`) y se conserva el handle para guardar; en Firefox/Safari o sin APIs se usa `<input type=file>` y descarga `Blob` + `a[download]`. En `file://` se usa siempre el fallback y el staging en memoria, sin File System Access, OPFS, IndexedDB ni service worker.
- Staging web: OPFS si está disponible, IndexedDB si no, memoria como último recurso; nunca sale a la red. Los adjuntos grandes se guardan como `Blob` y se muestran con `URL.createObjectURL` (revocada al cerrar), leyendo solo su encabezado con `Blob.slice` para las dimensiones.
- El portapapeles en web solo se usa en contexto seguro. La imagen del portapapeles se habilita solo con `isSecureContext`, `ClipboardItem` y `navigator.clipboard.read`; si falta alguno, `features.clipboardImage` es `false` y el editor oculta el pegado. En `file://` depende de lo que exponga el navegador y, si no, queda oculto. En escritorio la imagen se decodifica y se escribe con `tauri-plugin-clipboard-manager` (`write_image`) desde Rust; no requiere permiso de plugin para la webview.
- La selección de imágenes, video o audio en escritorio usa el diálogo nativo (`file_pick_media`) y `read_picked_file` valida que la ruta sea absoluta, sin `..` ni NUL, y que el destino sea un archivo regular y no un symlink antes de devolver los bytes crudos; el nombre se valida como nombre plano al stagearlo.
