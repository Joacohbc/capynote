// Editor color tokens shared by diagrams and full-screen editors. Loaded with the editor.

const TOKENS = ["--cn-bg-card", "--cn-bg-raised", "--cn-fg", "--cn-fg-muted"];

/** Resolves the editor color tokens a diagram is drawn with, or null outside a themed page. */
export function diagramPalette(element: Element): { background: string; raised: string; fg: string; muted: string } | null {
  const style = getComputedStyle(element);
  const token = (name: string): string => style.getPropertyValue(name).trim();
  const [background, raised, fg, muted] = TOKENS.map(token);
  if (!background || !raised || !fg || !muted) return null;
  return { background, raised, fg, muted };
}

export function isDarkColor(color: unknown): boolean {
  const rgb = parseColor(color);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
}

/** Whether the element's resolved background is dark; falls back to the card token. */
export function isDarkBackground(element: Element): boolean {
  const style = getComputedStyle(element);
  const background = style.backgroundColor;
  const color = background && background !== "transparent" && !/^rgba?\([^)]*,\s*0\)$/.test(background)
    ? background
    : diagramPalette(element)?.background ?? "";
  return isDarkColor(color);
}

function parseColor(value: unknown): number[] | null {
  const color = String(value ?? "").trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(color)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) return [...hex.slice(0, 3)].map((digit) => parseInt(digit.repeat(2), 16));
    if (hex.length === 6 || hex.length === 8) return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
    return null;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}
