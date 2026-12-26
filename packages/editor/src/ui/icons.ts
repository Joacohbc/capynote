// The only icon set of the app. Each icon is a file: `icons/` for the app, `icons/sites/` for the logos.
// Vite does not resolve the `@/` alias inside a glob when it builds the hosts, so these are relative.
const ICON_FILES = import.meta.glob<string>("../icons/*.svg", { query: "?raw", import: "default", eager: true });
const LOGO_FILES = import.meta.glob<string>("../icons/sites/*.svg", { query: "?raw", import: "default", eager: true });

export type IconName =
  | "arrow" | "bold" | "braces" | "bullets" | "check" | "checks" | "chevronLeft" | "chevronRight"
  | "clearFormat" | "close" | "code" | "columnAdd" | "columnRemove" | "copy" | "crop" | "download"
  | "eraser" | "expand" | "externalLink" | "eye" | "fileAdd" | "fileText" | "folder" | "globe" | "history"
  | "image" | "info" | "italic" | "link" | "mail" | "minus" | "music" | "number" | "numbers" | "open" | "paperclip"
  | "pencil" | "pilcrow" | "pipette" | "pixelate" | "play" | "plus" | "quote" | "redo" | "reset"
  | "restore" | "rowAdd" | "rowRemove" | "save" | "settings" | "shapes" | "square" | "strike" | "table"
  | "trash" | "type" | "underline" | "undo" | "unlink" | "wrap";

/** The two sizes of the app: the one of a button, and the one beside small text. */
export const ICON_SIZE = 16;
export const SMALL_ICON_SIZE = 14;

/** The shapes inside each `<svg>`, by file name. */
function shapesByName(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([path, svg]) => [
    path.slice(path.lastIndexOf("/") + 1, -".svg".length),
    svg.replace(/^\s*<svg[^>]*>\s*|\s*<\/svg>\s*$/g, "").replace(/>\s+</g, "><"),
  ]));
}

export const ICONS = shapesByName(ICON_FILES) as Record<IconName, string>;
export const LOGOS = shapesByName(LOGO_FILES);
