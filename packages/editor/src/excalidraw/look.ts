// How the image of a drawing looks in the note: light or dark, with or without a background.
import type { Fields } from "@/document/model.ts";

interface Look {
  id: string;
  isDark: boolean;
  hasBackground: boolean;
}

export const LOOKS = [
  { id: "light", isDark: false, hasBackground: true },
  { id: "dark", isDark: true, hasBackground: true },
  { id: "clear-ink", isDark: false, hasBackground: false },
  { id: "clear-chalk", isDark: true, hasBackground: false },
] as const satisfies readonly Look[];

export type LookId = (typeof LOOKS)[number]["id"];
export const DEFAULT_LOOK: LookId = "light";

/** Look stored in a scene with the fields that Excalidraw itself uses, or null when it has none. */
export function sceneLook(appState: Fields | null | undefined): LookId | null {
  const { exportBackground, exportWithDarkMode } = appState ?? ({} as Fields);
  if (typeof exportBackground !== "boolean" && typeof exportWithDarkMode !== "boolean") return null;
  const isDark = exportWithDarkMode === true;
  const hasBackground = exportBackground !== false;
  return (LOOKS.find((look) => look.isDark === isDark && look.hasBackground === hasBackground) as (typeof LOOKS)[number]).id;
}

export function lookFields(id: string) {
  const look = LOOKS.find((option) => option.id === id) ?? LOOKS[0];
  return { exportBackground: look.hasBackground, exportWithDarkMode: look.isDark };
}

const PAINTS = ["fill", "stroke"];
// These use colors to tell what is visible, not to paint.
const NOT_PAINTED = "mask, clipPath";

/**
 * Gives an exported SVG the dark colors of Excalidraw. Its own export does it with a CSS filter on
 * the root, which other viewers ignore; images keep their colors, as in the dark canvas.
 */
export function darkenSvg(svg: Element): Element {
  for (const node of svg.querySelectorAll("[fill], [stroke]")) {
    if (node.closest(NOT_PAINTED)) continue;
    for (const name of PAINTS) {
      const value = node.getAttribute(name);
      if (value) node.setAttribute(name, darkColor(value));
    }
  }
  return svg;
}

/** The color after `invert(93%) hue-rotate(180deg)`; what is not a color stays as it is. */
export function darkColor(value: string): string {
  const rgba = parseColor(value);
  if (!rgba) return value;
  const [r, g, b] = rgba.slice(0, 3).map((channel) => 0.93 - 0.86 * ((channel as number) / 255));
  const rotated = [
    -0.574 * r + 1.43 * g + 0.144 * b,
    0.426 * r + 0.43 * g + 0.144 * b,
    0.426 * r + 1.43 * g - 0.856 * b,
  ];
  const hex = rotated.map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, "0"));
  return `#${hex.join("")}${rgba[3]}`;
}

/** Red, green and blue, plus the alpha digits when there are any. */
function parseColor(value: string): [number, number, number, string] | null {
  const color = value.trim().toLowerCase();
  if (color === "none" || color === "transparent") return null;
  const digits = /^#([0-9a-f]{3,8})$/.exec(color)?.[1] ?? namedColor(color);
  if (!digits || digits.length === 5 || digits.length === 7) return null;
  const full = digits.length < 6 ? [...digits].map((digit) => digit + digit).join("") : digits;
  return [0, 2, 4].map((at): number | string => parseInt(full.slice(at, at + 2), 16)).concat(full.slice(6)) as [number, number, number, string];
}

/** Digits of a color name such as "red", which Excalidraw accepts, or null. */
function namedColor(color: string): string | null {
  if (!/^[a-z]+$/.test(color) || typeof document === "undefined") return null;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  context.fillStyle = "#010203";
  context.fillStyle = color;
  return context.fillStyle === "#010203" ? null : context.fillStyle.slice(1);
}
