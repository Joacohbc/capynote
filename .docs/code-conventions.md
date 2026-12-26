# Convenciones de código

Se aplican los principios de `hbc-code-design`: código autoexplicativo, nombres con unidades (`maxArchiveBytes`, `checkpointDelayMs`), flujo plano con *guard clauses* (máximo 2 niveles de anidación), composición antes que herencia, sin abstracciones de más.

## 1. Capas

| Capa | Qué va | Qué no va |
| --- | --- | --- |
| `crates/carpinote-core` | Formato, límites, compatibilidad, forma del árbol del historial, con tests | `std::fs`, red, rutas del SO, `wasm-bindgen` |
| `crates/carpinote-history` | Historial git nativo en memoria sobre los crates `gix-object`, `gix-pack`, `gix-hash` y `gix-zlib`, con tests | `std::fs`, red, proceso, reloj, rutas del SO, `wasm32` |
| `crates/carpinote-wasm` | Funciones finas que convierten tipos JS ↔ Rust | Lógica (va al core), historial |
| `packages/editor/src/**/*.ts` | Lógica pura del editor (modelo, markdown, DOM, pegar) con `*.test.js` al lado | Acceso al host fuera de `NoteHost` |
| `packages/editor/src/**/*.svelte` | Vistas: estado local, eventos | Reglas del formato |
| `apps/*` | Un host: implementa `NoteHost` y nada más | Lógica del formato o del editor |

## 2. Rust

- Errores hacia la UI: `Result<T, String>` con el mensaje en español (la UI lo muestra tal cual).
- Nada de `unwrap()` sobre entrada externa (un zip es siempre entrada externa).
- Umbrales como `const` con nombre cerca de su uso y expuestos en `limits()`; solo bloquean las comprobaciones de seguridad.
- El core no depende de nada que no compile a `wasm32-unknown-unknown`; CI lo comprueba.
- Comentarios `//!` y `///` solo para el *por qué* o un contrato no obvio.

## 3. Frontend

- Svelte 5 con runes (`$state`, `$derived`, `$props`).
- El código de `packages/editor/src`, `packages/core-wasm`, `apps/web/src` y `apps/desktop/src` se escribe en TypeScript estricto (`tsconfig.base.json`) y sin `any`; las pruebas siguen en JavaScript. Lo que devuelve el WASM se declara en `packages/core-wasm/types.ts` y el contrato del host en `host.ts`. Lo que llega de fuera (JSON de una nota, IPC, preferencias) entra como `unknown` y se comprueba antes de usarlo.
- Las dos apps tienen la misma forma: `index.html` en su carpeta, el código en `src/` y cada test junto al archivo que prueba. Los tests del resultado del build de la web están junto a `scripts/build.mjs`.
- Imports dentro de un paquete con alias absoluto y extensión (`@/document/docJson.ts`, `@/host.ts`), nunca `./` o `../`; un test lo comprueba en el editor, la web y el escritorio. `packageAlias` (`carpinote-editor/vite`) hace que `@/` sea la carpeta de cada paquete. Los archivos que Node ejecuta sin empaquetador (`core-wasm`, `vite/`, `e2e`, `bench` y las configuraciones) usan rutas relativas, porque Node no resuelve `@/`.
- Textos visibles: `t("literal en español")` con su entrada en inglés en el mismo cambio. Las traducciones están solo en `packages/editor/src/locales/` (y en `locale.rs` las del menú y los diálogos nativos), nunca junto al código que las usa; un test detecta las que faltan y las que sobran.
- Estilos: solo variables `--cn-*` con valor por defecto; nunca colores sueltos.
- Binarios: `Uint8Array`, `Blob` y `ArrayBuffer`; nunca base64 ni JSON.
- Lo pesado (Excalidraw, Mermaid, pixelar, aplanar) en import dinámico o worker.

## 4. Nombres e idiomas

| Qué | Idioma |
| --- | --- |
| Código, identificadores, comentarios, logs, commits, `AGENTS.md`, skills y subagentes | Inglés |
| Mensajes de error al usuario desde Rust | Español |
| Textos de la UI | Español como clave, inglés en `locales/en.ts` |
| `README.md` | Inglés; `README.es.md` es su versión en español y se cambian juntos |
| `.docs/`, `README.es.md`, conversación | Español neutro, sin voseo ni regionalismos |

Términos de dominio con el nombre del [glosario](context.md): `note`, `block`, `run`, `chip`, `files`, `checkpoint`, `host`.

## 5. Git

- Conventional Commits con alcance: `feat(core): …`, `fix(editor): …`, `feat(web): …`, `feat(desktop): …`, `docs: …`, `ci: …`. Asunto en inglés y en presente; el cuerpo explica el *por qué*.
- Commits atómicos: código, tests y documentación afectada en el mismo commit.
- El repo es público: nunca datos personales, rutas del equipo del autor ni referencias a repos privados.
