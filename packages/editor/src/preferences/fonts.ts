// Fonts of the note chosen by the user. The value of a preference is null (the default), an id
// of FONTS or the name of a font installed on this computer; nothing is ever downloaded.
import type { NoteHostPreferences } from "@/host.ts";

const FONTS = {
  sans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  serif: 'ui-serif, Georgia, "Times New Roman", serif',
  mono: "ui-monospace, SFMono-Regular, Menlo, monospace",
};

const VARIABLES = { bodyFont: "--cn-font-body", codeFont: "--cn-font-editor" };
export const FALLBACKS: Record<string, string> = { bodyFont: "var(--cn-font-ui)", codeFont: "var(--cn-font-mono)" };

const SAMPLE = "mmmmMMWWliI10";

export const isBuiltInFont = (value: unknown): value is keyof typeof FONTS =>
  Object.hasOwn(FONTS, value as PropertyKey ?? "");

/** The name ends up in a style, so it cannot contain quotes, separators or functions. */
export function isFontName(value: unknown): boolean {
  return typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+-]{0,79}$/u.test(value);
}

/** Names to suggest: each valid one once, in alphabetical order. */
export function fontSuggestions(names: readonly string[]): string[] {
  return [...new Set(names)].filter(isFontName).sort((a, b) => a.localeCompare(b));
}

export function fontStack(value: unknown, fallback: string): string | null {
  if (isBuiltInFont(value)) return FONTS[value];
  return isFontName(value) ? `"${value}", ${fallback}` : null;
}

/** A missing font measures like the fallback after it, whichever the fallback is. */
export function isFontInstalled(name: string, context: CanvasRenderingContext2D | null | undefined = globalThis.document?.createElement("canvas").getContext?.("2d")): boolean {
  if (!context) return true;
  const width = (family: string): number => {
    context.font = `72px ${family}`;
    return context.measureText(SAMPLE).width;
  };
  return ["monospace", "serif"].some((fallback) => width(`"${name}", ${fallback}`) !== width(fallback));
}

/** Applies the chosen fonts now and after every change; returns the function that stops. */
export function followFonts(preferences: Pick<NoteHostPreferences, "get" | "subscribe">, style: CSSStyleDeclaration = globalThis.document.documentElement.style): () => void {
  const apply = (): void => {
    for (const [key, variable] of Object.entries(VARIABLES)) {
      const stack = fontStack(preferences.get(key), FALLBACKS[key]);
      if (stack) style.setProperty(variable, stack);
      else style.removeProperty(variable);
    }
  };
  apply();
  return preferences.subscribe(apply);
}
