# Roadmap

Única lista de trabajo pendiente. Lo terminado se borra en el mismo commit que lo cierra y lo que pasa a ser verdad se documenta en el `.docs/` que le corresponde.

Cada punto se trabaja con la [skill `cn-task`](../.agents/skills/cn-task/SKILL.md).

## Decisiones abiertas

| Decisión | Bloquea |
| --- | --- |
| Convertir imágenes a WebP/AVIF al insertarlas (opcional): lo que más achica una nota. | — |
| Firmar los builds de macOS y Windows después de v1. | — |
| Al pixelar o recortar con ediciones reversibles, ¿qué pasa con lo tapado? Guardar el original permite revertir, pero quien reciba la nota puede recuperarlo; hoy se reemplaza justo por eso (D28). Opciones: conservarlo siempre, o conservarlo y ofrecer «Aplicar sin vuelta atrás» para datos sensibles. | N18 |
| ¿Se puede pedir a internet el icono de un sitio desconocido? Hoy la app no hace ninguna petición de red después de cargar, y pedirlo revela al sitio que se guardó su enlace. Además, en la web el navegador suele impedirlo (CORS). Opciones: no pedirlo nunca (icono genérico o elegido a mano), o pedirlo solo en escritorio y cuando la persona lo solicite. | N20 (solo el icono de sitios desconocidos) |

## Visión

- v1: editor en web (vista y edición), escritorio y capy con el mismo código; historial solo en los hosts nativos (el web conserva `history.bundle` intacto como bytes opacos); copiar imagen, anotar imágenes e historial por adjunto.
- Más adelante: cortar y comprimir video, grabar la pantalla (en web pediría `ffmpeg.wasm` o WebCodecs).

## Backlog

Orden de dependencias: primero se publica v1 y capy la adopta (K1). Después de v1, los puntos nuevos son independientes. Los puntos en paralelo corren solo si tocan archivos distintos; si no, se hacen en secuencia.

### En capy (después de v1)

- **K1 — capy adopta v1.** Actualizar `.capynote-rev` al commit del tag y adoptar `writeImage` y los trailers del checkpoint en `CapyHost` / `crates/capy-note`. Añadir `excalidrawOffline()` (`capynote-editor/vite`) a su configuración de Vite: sin él, Excalidraw pide fuentes a un CDN.

### Funciones nuevas (después de v1)

#### Próximas mejoras


- **N17 — Corregir «Insertar Mermaid» en Excalidraw.** Lo insertado no queda claro ni fácil de editar. Hoy solo los diagramas de flujo llegan como cajas con su texto y flechas unidas; los otros 11 tipos llegan como figuras y textos sueltos (D35). El resultado debe leerse bien al insertarlo (tamaño, contraste, textos sin cortes) y editarse por piezas: mover una caja lleva su texto y sus flechas, y cada texto se cambia con doble clic. Reproducido con los 12 tipos: en flujo, la flecha se tuerce al mover una caja y el subgrafo deja atrás las suyas; en estados y mapa mental, la caja se va sin su texto ni sus flechas; en secuencia, clases y ER, cada pieza queda suelta. Falta decidir si se incorpora el conversor oficial para los tipos que ya convierte ([comparación](third-party.md#14-conversor-oficial-de-mermaid-a-excalidraw-no-incluido)).
- **N18 — Imágenes con edición reversible.** Guardar por separado la imagen original y sus ediciones, para volver a editarlas o revertirlas después de cerrar la nota. Las capas (flechas, textos, números) ya funcionan así (D27); falta hacerlo con pixelar, recortar y agregar espacio, que hoy reemplazan el original, y añadir una acción «Volver al original». Cambia el formato y D28, y las versiones anteriores deben seguir mostrando la imagen y conservar los datos.
- **N19 — Quitar las letras chinas, japonesas y coreanas de la app.** El escritorio y el sitio incluyen la fuente Xiaolai, que Excalidraw usa para esos caracteres: 209 archivos y 12,7 MB de los 16,6 MB de la interfaz de escritorio. Dejar de distribuirla y dibujarlos con la fuente del sistema, como ya hace `capynote.html` (`excalidrawOffline` con `inlineFonts`). El texto en esos idiomas debe poder escribirse, guardarse y volver a abrirse; en el SVG guardado se verá con la fuente de cada equipo. Un test del build debe comprobar que no quede ningún archivo de Xiaolai. Actualiza D31 y `third-party.md`.
- **N20 — Chips de URL.** Mostrar un enlace como un chip con el logo del sitio y su título, en vez de la dirección completa. Los sitios conocidos (YouTube, GitHub, Wikipedia, documentación técnica, etc.) usan logos incluidos en la app, que se reconocen por el dominio y funcionan sin conexión; su licencia va a `third-party.md`. Para los demás, probar a traer el icono del sitio en un entorno aislado, si se aprueba la decisión abierta; si no se puede, un icono genérico. El chip se edita ahí mismo: título, dirección e icono, y volver a enlace normal. Solo admite `http:`, `https:` y `mailto:`, y `note.md` conserva el enlace normal. Cambia el formato: definir cómo lo leen capy y las versiones anteriores sin perder el enlace.

#### Mejoras post-v1 no prioritarias

N6, N7 y N12 son mejoras para después de v1, no prioritarias ahora.

- **N6 — Animaciones de escritura.** Mejorar las animaciones al escribir (caret suave, micro-transiciones al crear y reordenar bloques) para que la experiencia resulte más satisfactoria, respetando `prefers-reduced-motion` y sin degradar el presupuesto de latencia de teclado.
- **N7 — Ventana propia en escritorio (sin decoración nativa).** Reemplazar la barra de título nativa del sistema operativo por una barra propia integrada al tema de la app (arrastre de ventana, controles de minimizar, maximizar y cerrar, y título/estado del documento) en Linux, macOS y Windows.
- **N12 — Notas de ejemplo (`.capynote`).** Incluir notas de ejemplo listas para abrir (en el repositorio, la versión web y/o desde la pantalla inicial) que muestren bloques, formato, tablas redimensionables, enlaces, código, chips de imágenes/archivos/pegados y capacidades del formato para descubrir qué se puede hacer con capynote.
