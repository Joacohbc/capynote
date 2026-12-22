import { mount } from "svelte";
import { followFonts, followLanguage, followTheme } from "capynote-editor";
import App from "@/App.svelte";
import { createWebPreferences } from "@/lib/preferences.ts";
import "@/app.css";

async function main(): Promise<void> {
  const preferences = createWebPreferences();
  await preferences.load();
  followLanguage(preferences, { systemLang: () => globalThis.navigator?.language ?? "" });
  followFonts(preferences);
  followTheme(preferences);

  const target = document.getElementById("app") as HTMLElement;
  mount(App, { target, props: { preferences } });

  const isSingle = Boolean(document.getElementById("capynote-wasm"));
  if (!isSingle && import.meta.env.PROD && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker?.register("./sw.js").catch(() => {});
    });
  }
}

void main();
