import type { NoteHostSystem } from "carpinote-editor";
import type { WebEnv } from "@/lib/env.ts";

/** Lists the fonts of this computer (Chromium only, asks for permission), or undefined without support. */
export function createFontLister(env: WebEnv = globalThis): NoteHostSystem["listFonts"] {
  const view = env?.window ?? env;
  if (env?.isSecureContext !== true || typeof view?.queryLocalFonts !== "function") return undefined;
  return async () => (await (view.queryLocalFonts as NonNullable<WebEnv["queryLocalFonts"]>)()).map((font) => font.family);
}
