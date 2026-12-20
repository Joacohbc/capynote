# Seguridad

Usuario único, sin cuentas ni servidor. El riesgo está en los archivos que se abren: un `.capynote`, un `.excalidraw` o un texto pegado pueden venir de cualquier lado.

## 1. Entrada no confiable

| Entrada | Riesgo | Defensa |
| --- | --- | --- |
| Zip `.capynote` | Rutas que escapan, bombas de compresión, entradas enormes | Rechazar rutas absolutas o con `..`; umbrales de [format.md §3](format.md#3-umbrales-de-aviso) que avisan antes de descomprimir; bloquear cabeceras zip que mienten sobre el tamaño; nombres de archivo planos |
| `history.bundle` | Packfile malformado | El parser nunca hace `panic`; si falla, el historial queda vacío y el bundle se conserva |
| SVG (imágenes, diagramas) | Scripts, enlaces, recursos externos | Siempre como `<img>` desde un blob: no ejecuta scripts ni carga recursos |
| `.excalidraw` importado | Imágenes incrustadas enormes, enlaces `javascript:` | Tope de tamaño por imagen; enlaces solo `http`, `https` y `mailto` |
| Mermaid pegado | Etiquetas con HTML | `securityLevel: "strict"` y `htmlLabels: false` |
| Markdown y HTML pegados | HTML crudo | Se convierte a bloques; nunca se inserta HTML tal cual |

## 2. Red

- Ninguna petición después de cargar. CSP sin orígenes externos en escritorio y web.
- `capynote.html`: CSP con hashes de los scripts incluidos, `'wasm-unsafe-eval'` y `worker-src blob:`.
- Excalidraw sin colaboración, bibliotecas remotas, embebidos ni servicios externos.

## 3. Archivos del usuario

- Escritorio: escritura atómica (`.tmp` + `rename`); un guardado fallido nunca trunca el archivo.
- Una nota con versión futura nunca se reescribe.
- El portapapeles en web solo se usa en contexto seguro.
