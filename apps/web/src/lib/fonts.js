/** Lists the fonts of this computer (Chromium only, asks for permission), or undefined without support. */
export function createFontLister(env = globalThis) {
  const view = env?.window ?? env;
  if (env?.isSecureContext !== true || typeof view?.queryLocalFonts !== "function") return undefined;
  return async () => (await view.queryLocalFonts()).map((font) => font.family);
}
