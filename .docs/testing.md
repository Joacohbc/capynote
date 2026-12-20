# Testing

> **Estado:** S0 deja el workspace y las primeras suites mínimas (un smoke test del core y el control de imports del editor). Esta es la estrategia que cada punto del [roadmap](roadmap.md) tiene que cumplir; los comandos están en [dev-environment.md](dev-environment.md).

Todo se compila y prueba dentro del devcontainer; nada se instala en el host. macOS y Windows se prueban en CI.

## 1. Qué se prueba

| Área | Tipo | Qué cubre |
| --- | --- | --- |
| Core: zip | Unit (`cargo test`) | Ida y vuelta, rutas que escapan, límites, archivos `stored`/deflate |
| Core: compatibilidad | Unit | Las 5 reglas de [format.md §4](format.md#4-reglas-de-compatibilidad): versión futura en solo lectura, campos desconocidos de bloques y chips, archivos asociados conservados, avisos que no bloquean y bloqueos de seguridad |
| Core: salida estable | Golden, reloj fijo | Los fixtures de capy salen byte-idénticos |
| Core: historial | Unit + `git` real en el devcontainer | Checkpoint, ir y rehacer, recorte a 80, tope de tamaño, trailers; el bundle pasa `git bundle verify` y `git clone`; un bundle de capy se importa |
| Core en WASM | `wasm-pack test --headless` | Las mismas funciones compiladas a WASM |
| Editor | Vitest + happy-dom | `doc.json ↔ DOM`, golden completo de `note.md` y `doc.json`, pegar, autoformato, deshacer |
| Hosts | Vitest con un `NoteHost` falso | El editor no llama a nada fuera de `NoteHost` |
| Offline | Navegador con la red cortada | Abrir, editar y guardar (y, desde N4, un diagrama) sin peticiones externas |
| Rendimiento | Bench en CI | Latencia de tecla; abrir y guardar 20 adjuntos / 250 MB; WASM < 300 KB gzip; tiempo hasta poder escribir en `capynote.html` |

## 2. Reglas

- Cada bug se arregla con un test que lo reproduce.
- La lógica nueva va donde se puede testear sin UI (módulo `.js` puro o el core).
- Los tests golden usan reloj fijo: nunca comparan contra `Date.now()`.
- Los fixtures de compatibilidad incluyen una nota con campos y archivos que el código actual no conoce.
