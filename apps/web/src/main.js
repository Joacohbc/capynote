import { mount } from "svelte";
import { resolveLang, setLang } from "capynote-editor";
import App from "@/App.svelte";
import "@/app.css";

setLang(resolveLang(null, globalThis.navigator?.language ?? ""));

const target = document.getElementById("app");
mount(App, { target });

const isSingle = Boolean(document.getElementById("capynote-wasm"));
if (!isSingle && import.meta.env.PROD && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker?.register("./sw.js").catch(() => {});
  });
}
