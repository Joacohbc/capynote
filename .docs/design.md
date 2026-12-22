# Diseño

> **Estado:** S4 fija los tokens y las reglas de estilo del editor reutilizable. Los valores por defecto viven en [`packages/editor/src/theme.css`](../packages/editor/src/theme.css) y los hosts pueden sobrescribirlos.

## 1. Tokens `--cn-*`

Los componentes Svelte y el CSS del editor usan solo variables `--cn-*` con valor por defecto en `theme.css`; ningún componente escribe colores literales. Un host puede declarar cualquier token en `:root` o en el contenedor del editor para heredar el tema de la aplicación (por ejemplo, el tema oscuro/claro de capy o el tema del sistema en escritorio).

| Grupo | Tokens | Para qué |
| --- | --- | --- |
| Tipografía | `--cn-font-ui`, `--cn-font-mono`, `--cn-font-body`, `--cn-font-editor`, `--cn-font-size-ui` | Interfaz, monoespaciada, texto de la nota (sin definir vale `--cn-font-ui`), código de la nota y tamaño base |
| Superficies | `--cn-bg-app`, `--cn-bg`, `--cn-bg-card`, `--cn-bg-raised`, `--cn-bg-hover`, `--cn-bg-selected` | Fondo, tarjetas, barras elevadas y estados de interacción |
| Líneas | `--cn-line`, `--cn-line-focus`, `--cn-border` | Separadores, focos y bordes |
| Texto | `--cn-fg`, `--cn-fg-muted`, `--cn-fg-faint` | Texto principal, secundario y tenue |
| Acento y estado | `--cn-accent`, `--cn-accent-fg`, `--cn-danger`, `--cn-warning`, `--cn-success` | Enlaces, chips, selección, errores y avisos |
| Media | `--cn-media-bg` | Fondo de video y audio |
| Anotación | `--cn-ink-{red,yellow,green,blue,black,white}` | Colores de las anotaciones; se guardan en la nota como `#rrggbb`, así que deben ser opacos |
| Forma | `--cn-radius-card`, `--cn-radius-ctl`, `--cn-radius-chip`, `--cn-gap`, `--cn-row-h` | Radios, espaciado y altura de fila |
| Movimiento | `--cn-ease` | Transiciones; vale `0s linear` con `prefers-reduced-motion` |
| Sombra | `--cn-shadow-pop` | Popovers, diálogos y reproducción |
| Zoom | `--cn-note-zoom` | Zoom del documento dentro del host |

`theme.css` define además variantes claras con `:root[data-cn-light="1"]` y `.cn-light`; son solo valores por defecto, no un sistema de temas obligatorio. En la web y en escritorio, `followTheme` (`themes.js`) aplica el tema que elige el usuario; capy no lo usa y sigue con su propio tema.

## 2. Componentes y estados

- El editor vive en `NoteEditor.svelte` (carga, guardado, historial, diálogos y barra de acciones), `Editor.svelte` (contenteditable), `Toolbar.svelte`, `Subbar.svelte`, `ChipView.svelte`, `HistoryPanel.svelte` y `WarningsDialog.svelte`.
- Los chips muestran su etiqueta traducida (`attr(data-kind)`) y el contador `#N`; los textos pegados plegados usan `attr(data-paste-label)` y `attr(data-lines-label)`, nunca `content` con texto fijo.
- Un bloque de código solo guarda texto: al convertir un párrafo con adjuntos, estos pasan a un párrafo justo debajo.
- Las tablas usan `table-resized`, `cells-wrap` y `cells-truncate` con `colgroup`; los anchos ajustados solo viven en la vista hasta que el usuario redimensiona.
- **Vista previa del chip:** se mantiene 150 ms después de salir del chip para poder llegar a sus botones. En las imágenes muestra iconos con su nombre en `title` y `aria-label`: copiar, abrir y anotar (en los diagramas, «Editar diagrama», y «Convertir a Excalidraw» si es Mermaid); en solo lectura quedan copiar y abrir. En video y audio no tiene botones ni recibe el puntero.
- **Preferencias:** diálogo modal que se abre con el icono de ajustes, al final de la barra de acciones, o desde la pantalla inicial de la web. Cada cambio vale al momento, sin botón de aplicar. Escape, «Cerrar» o un clic fuera lo cierran y devuelven el foco; ninguna tecla llega a la nota. Las fuentes del texto y del código (`fonts.js`) se eligen entre pilas del sistema o por el nombre de una instalada; se aplican como `--cn-font-body` y `--cn-font-editor`, no se descarga ninguna y un nombre no instalado avisa y usa la predeterminada.
- **Tema:** oscuro (por defecto), claro o el del sistema. En cada uno se pueden cambiar el fondo, el texto y el acento; los demás tonos se calculan a partir de ellos. Si el fondo elegido no corresponde al tema (uno claro en el oscuro), el texto y las líneas pasan a los del otro para que se lean, y con poco contraste el diálogo avisa. Los diagramas Mermaid ya guardados conservan los colores con los que se dibujaron.
- **Atajos:** en Preferencias, un clic en la combinación la graba: la siguiente que se pulse vale al momento, Escape cancela y Retroceso la quita. Si ya la usa otra acción, está reservada (Ctrl+C, X, V, A) o no lleva Ctrl ni Alt (salvo F1–F12), la fila explica por qué no se acepta. En el anotador son teclas sueltas. `↺` restaura una acción. Los títulos de los botones muestran siempre la combinación actual, con símbolos en macOS: usan `shortcuts.title(texto, id)`, nunca la tecla escrita dentro del texto traducido.
- **Diagrama Excalidraw:** ocupa toda la ventana, con «Cancelar» y «Aplicar» arriba. Empieza con el tema de capynote y se cambia entre claro y oscuro en su menú; la última elección se recuerda (`drawingTheme`). «Imagen» decide cómo se ve en la nota: fondo claro, fondo oscuro o sin fondo, con trazo oscuro o claro. El dibujo guarda su elección en `appState` (`exportBackground` y `exportWithDarkMode`, los campos de Excalidraw) y uno nuevo parte de la última (`drawingLook`). El oscuro cambia los colores del SVG (`excalidraw/look.js`) en vez de usar el filtro CSS de Excalidraw, que otros visores ignoran. Escape y `Ctrl`/`Cmd+Enter` quedan para Excalidraw; `Ctrl`/`Cmd+S` aplica. Cancelar con cambios pide confirmación. Al convertir desde Mermaid, «Aplicar» vale sin haber tocado nada. «Insertar Mermaid» abre el editor de código encima y agrega las figuras a la derecha del dibujo, seleccionadas y en un solo paso de deshacer.
- **Anotador:** cubre el editor, no la barra del host; los atajos actúan solo sobre la imagen (`Ctrl+S` aplica, `Esc` cancela). Al escribir texto, `Enter` lo termina, `Shift+Enter` agrega una línea y `Esc` descarta solo ese texto; un clic sobre un texto con la herramienta activa lo vuelve a editar. Descartar trazos sin aplicar pide confirmación, y también cuentan como cambios sin guardar. Cada herramienta tiene icono y una tecla, que se muestran en su `title` («Flecha (A)») y se definen en `ANNOTATE_TOOLS` (`annotate/tools.js`); las teclas no actúan mientras se escribe, durante un trazo ni con Ctrl, Alt o Meta. El color se elige entre los de la barra, con el selector del sistema, como hexadecimal o con el cuentagotas, que lee el píxel mostrado, vuelve a la herramienta anterior e ignora lo transparente. «Numerar» pone en cada clic un círculo con el número siguiente al mayor de la imagen; el grosor elige su tamaño. «Agregar espacio» aleja la imagen y muestra un `+` en cada lado: un clic agrega un cuarto de la imagen y arrastrarlo, lo que se quiera, hasta 8192 px por lado. El espacio toma el color más común del borde (transparente si el borde lo es) o, si se marca la casilla, el color elegido.
- **Solo lectura:** el botón de guardar y las acciones de edición quedan deshabilitadas; el documento tiene `contenteditable="false"`; `ChipView` oculta las acciones de edición y muestra «Solo lectura». El botón «Ver imágenes» sigue disponible porque solo cambia la presentación. En solo lectura, un clic normal sobre un enlace `http:`/`https:`/`mailto:` lo abre; en edición se abre con Ctrl/Cmd+clic y el clic normal solo mueve el cursor o la selección. Los enlaces con otros esquemas no se renderizan como `<a>` y conservan el texto.
- **Avisos:** `WarningsDialog` es un diálogo modal con detalle y dos acciones (cancelar/continuar o abrir igual). No tiene casilla ni opción para silenciar avisos; cada cruce de umbral o aviso de apertura se confirma de nuevo. La UI de escritorio usa una confirmación propia con botón destructivo rojo (`Descartar`, color `--cn-danger`) antes de descartar cambios sin guardar en nueva nota, abrir (diálogo u `open-file`) o cerrar la ventana.
- **Accesibilidad:** los botones llevan `title` o `aria-label` traducidos, las tablas exponen el separador de columna con `role="separator"` y los diálogos usan `role="alertdialog"` y `aria-modal="true"`; la confirmación de descarte de escritorio también expone `role="alertdialog"` y foco inicial en cancelar.

## 3. Verificación

`packages/editor/src/design.test.js` comprueba que no hay colores literales (hex o `rgb[a]`) fuera de `theme.css` y que el paquete no importa Tauri, capy, `node:fs` ni APIs de red.
