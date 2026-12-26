// Icon of a link chip. It comes from the app: asking the site for it would reveal that the note
// keeps its address.
import { ICONS, LOGOS } from "@/ui/icons.ts";
import type { IconName } from "@/ui/icons.ts";
import { SITES, siteOf } from "@/editor/sites.ts";

/** Icons to choose by hand for a site without a logo here. The keys are saved in the note. */
export const GENERIC_ICONS = {
  web: "globe",
  mail: "mail",
  document: "fileText",
  code: "code",
  video: "play",
  music: "music",
  image: "image",
  folder: "folder",
} as const satisfies Record<string, IconName>;

export type GenericIcon = keyof typeof GENERIC_ICONS;

export interface LinkIcon {
  /** What goes inside the `<svg>`; it always comes from the files of the app. */
  shapes: string;
  /** Site logos are filled shapes; the icons of the app are strokes. */
  filled: boolean;
}

const has = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

export function isKnownIcon(id: string): boolean {
  return has(SITES, id) || has(GENERIC_ICONS, id);
}

/** An icon from a newer version falls back to the one of the domain. */
export function linkIcon(link: string, chosen?: unknown): LinkIcon {
  const automatic = siteOf(link) ?? (/^mailto:/i.test(link) ? "mail" : "web");
  const id = typeof chosen === "string" && isKnownIcon(chosen) ? chosen : automatic;
  return has(SITES, id)
    ? { shapes: LOGOS[id], filled: true }
    : { shapes: ICONS[GENERIC_ICONS[id as GenericIcon]], filled: false };
}
