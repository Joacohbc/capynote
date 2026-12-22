import { mount } from "svelte";
import { followLanguage } from "capynote-editor";
import App from "@/App.svelte";
import { createWebPreferences } from "@/lib/preferences.js";
import "@/app.css";

async function main() {
  const preferences = createWebPreferences();
  await preferences.load();
  followLanguage(preferences, { systemLang: () => globalThis.navigator?.language ?? "" });

  const target = document.getElementById("app");
  mount(App, { target, props: { preferences } });

  const isSingle = Boolean(document.getElementById("capynote-wasm"));
  if (!isSingle && import.meta.env.PROD && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", () => {
      navigator.serviceWorker?.register("./sw.js").catch(() => {});
    });
  }
}

void main();
