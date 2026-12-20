# Seguridad

Usuario único, sin cuentas ni servidor. El riesgo está en los archivos que se abren: un `.capynote`, un `.excalidraw` o un texto pegado pueden venir de cualquier lado.

## 1. Entrada no confiable

| Entrada | Riesgo | Defensa |
| --- | --- | --- |
| Zip `.capynote` | Rutas que escapan, bombas de compresión, entradas enormes | Rechazar rutas absolutas o con `..`; umbrales de [format.md §3](format.md#3-umbrales-de-aviso) que avisan antes de descomprimir; bloquear cabeceras zip que mienten sobre el tamaño; nombres de archivo planos |
| `history.bundle` | Packfile malformado, deltas y ciclos, bombas de descompresión, árboles con symlinks o atributos | Solo lo interpreta `crates/capynote-history` en hosts nativos (el build web lo conserva opaco). El lector no hace `panic` ni `unwrap` sobre la entrada: rechaza prerrequisitos y capacidades desconocidas del bundle; verifica el trailer SHA-1 del pack y cada id de objeto; comprueba el presupuesto de memoria que pasa el host contra los tamaños declarados antes de inflar o asignar; acota copias/inserciones de deltas con tope de cadena de 50 y detecta ciclos; impone topes duros de 20 000 objetos y 512 MiB de payload y de resultados; valida con `TreeShape`/`validate_history_entry` cada commit alcanzable al importar y el objetivo al saltar, recorriendo árboles con `TreeRefIter` prestado, sin reservar por entrada, comprobando orden y duplicados y memorizando los ids de árbol raíz y `assets` ya validados. `history_needs` cuenta objetos, bytes y payloads sin materializar. Si algo falla, el historial queda vacío y el bundle se conserva intacto. |
| SVG (imágenes, diagramas) | Scripts, enlaces, recursos externos | Siempre como `<img>` desde un blob: no ejecuta scripts ni carga recursos |
| `.excalidraw` importado | Imágenes incrustadas enormes, enlaces `javascript:` | Tope de tamaño por imagen; enlaces solo `http`, `https` y `mailto` |
| Mermaid pegado | Etiquetas con HTML | `securityLevel: "strict"` y `htmlLabels: false` |
| Markdown y HTML pegados | HTML crudo | Se convierte a bloques; nunca se inserta HTML tal cual |

## 2. Red

- Ninguna petición después de cargar. CSP sin orígenes externos en escritorio y web.
- `capynote.html` es un único archivo: script y estilo inline con hashes SHA-256 en la CSP, `'wasm-unsafe-eval'` para el WASM embebido y `worker-src blob:`; `connect-src 'none'`, `default-src 'none'` y sin orígenes externos. El WASM viaja como base64 en un `<template>` y se decodifica a `Uint8Array` recién al primer abrir; nunca se pide por red.
- Sitio estático servido por `http(s)`: CSP `default-src 'self'` con `'wasm-unsafe-eval'`, `worker-src 'self' blob:` y `connect-src 'self'`; el service worker solo cachea recursos del mismo origen (app shell) y nunca origina peticiones externas.
- Excalidraw sin colaboración, bibliotecas remotas, embebidos ni servicios externos.

## 3. Archivos del usuario

- Escritorio: escritura atómica (`.tmp` + `rename`); un guardado fallido nunca trunca el archivo.
- Una nota con versión futura nunca se reescribe.
- Web: en `http(s)` seguros, File System Access solo sobre handles que eligió el usuario (`showOpenFilePicker`/`showSaveFilePicker`) y se conserva el handle para guardar; en Firefox/Safari o sin APIs se usa `<input type=file>` y descarga `Blob` + `a[download]`. En `file://` se usa siempre el fallback y el staging en memoria, sin File System Access, OPFS, IndexedDB ni service worker.
- Staging web: OPFS si está disponible, IndexedDB si no, memoria como último recurso; nunca sale a la red. Los adjuntos grandes se guardan como `Blob` y se muestran con `URL.createObjectURL` (revocada al cerrar), leyendo solo su encabezado con `Blob.slice` para las dimensiones.
- El portapapeles en web solo se usa en contexto seguro. La imagen del portapapeles se habilita solo con `isSecureContext`, `ClipboardItem` y `navigator.clipboard.read`; si falta alguno, `features.clipboardImage` es `false` y el editor oculta el pegado. En `file://` depende de lo que exponga el navegador y, si no, queda oculto.
