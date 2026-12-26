// The icons that the user can choose for the app. The host shows the chosen one outside the page.
import type { NoteHostPreferences } from "@/host.ts";

// Vite does not resolve the `@/` alias inside a glob when it builds the hosts, so this is relative.
const FILES = import.meta.glob<string>("../icons/app/*.svg", { query: "?raw", import: "default", eager: true });

/** The first one is the default. The desktop app has a PNG of each one with the same name. */
export const APP_ICONS = ["notepadDark", "notepadLight", "notepadOrange", "sheetDark", "sheetLight", "sheetBlue"] as const;
export type AppIcon = (typeof APP_ICONS)[number];

export const appIconUrl = (icon: AppIcon): string => `data:image/svg+xml,${encodeURIComponent(FILES[`./icons/app/${icon}.svg`])}`;

export const chosenAppIcon = (preferences: Pick<NoteHostPreferences, "get">): AppIcon => (preferences.get("appIcon") as AppIcon | null) ?? APP_ICONS[0];

/** Shows the icon in the tab of the browser. */
export function showTabIcon(icon: AppIcon): void {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.append(link);
  }
  link.type = "image/svg+xml";
  link.href = appIconUrl(icon);
}

/** Shows the chosen icon now and each time it changes; returns the function that stops. */
export function followAppIcon(preferences: Pick<NoteHostPreferences, "get" | "subscribe">, show: (icon: AppIcon) => void): () => void {
  let shown: AppIcon | null = null;
  const apply = (): void => {
    const icon = chosenAppIcon(preferences);
    if (icon === shown) return;
    shown = icon;
    show(icon);
  };
  apply();
  return preferences.subscribe(apply);
}
