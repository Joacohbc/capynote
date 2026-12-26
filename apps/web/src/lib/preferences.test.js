// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it } from "vitest";
import { followLanguage, getLang, setLang } from "carpinote-editor";
import App from "@/App.svelte";
import { createWebPreferences } from "@/lib/preferences.ts";
import { createWebHost } from "@/lib/webHost.ts";

const KEY = "carpinote.preferences";

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

afterEach(() => {
  setLang("es");
  document.body.replaceChildren();
});

describe("web preferences", () => {
  it("live in the browser storage", async () => {
    const localStorage = memoryStorage({ [KEY]: JSON.stringify({ language: "en" }) });
    const preferences = createWebPreferences({ localStorage });
    await preferences.load();
    expect(preferences.get("language")).toBe("en");
    expect(await preferences.set("language", "es")).toBe(true);
    expect(JSON.parse(localStorage.values.get(KEY))).toEqual({ language: "es" });
  });

  it("work without storage, only for this session", async () => {
    const blocked = { get localStorage() { throw new Error("SecurityError"); } };
    for (const env of [{}, blocked]) {
      const preferences = createWebPreferences(env);
      await preferences.load();
      expect(await preferences.set("language", "en")).toBe(false);
      expect(preferences.get("language")).toBe("en");
    }
  });

  it("reach the editor through the host, with the language always up to date", () => {
    const preferences = createWebPreferences({ localStorage: memoryStorage() });
    const host = createWebHost({ env: { navigator: {}, location: {} }, storage: {}, preferences });
    expect(host.preferences).toBe(preferences);
    setLang("en");
    expect(host.lang).toBe("en");
    expect(host.system.lang).toBe("en");
  });

  it("open from the landing page and change its language", async () => {
    const preferences = createWebPreferences({ localStorage: memoryStorage() });
    await preferences.load();
    const stop = followLanguage(preferences, { systemLang: () => "es" });
    const target = document.createElement("div");
    document.body.append(target);
    const component = mount(App, { target, props: { env: globalThis, preferences } });
    flushSync();
    expect(target.querySelector("h1").textContent).toBe("Tus notas, sin servidor");
    target.querySelector('button[title="Preferencias"]').click();
    flushSync();
    const select = target.querySelector('[role="dialog"] select');
    select.value = "en";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    flushSync();
    expect(getLang()).toBe("en");
    expect(target.querySelector("h1").textContent).not.toBe("Tus notas, sin servidor");
    stop();
    unmount(component);
  });

  it("remap the shortcuts of the app and its hints", async () => {
    const preferences = createWebPreferences({ localStorage: memoryStorage({ [KEY]: JSON.stringify({ shortcuts: { new: "Mod+Alt+N", save: "Mod+Shift+K" } }) }) });
    await preferences.load();
    const target = document.createElement("div");
    document.body.append(target);
    const component = mount(App, { target, props: { env: globalThis, preferences } });
    flushSync();
    const press = (key, code, extra = {}) => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, code, ctrlKey: true, bubbles: true, cancelable: true, ...extra }));
      flushSync();
    };
    press("n", "KeyN");
    expect(target.querySelector(".file-pill")).toBeNull();
    press("n", "KeyN", { altKey: true });
    expect(target.querySelector(".file-pill").title).toBe("Ctrl+Shift+K descarga una copia.");
    unmount(component);
  });
});

it("starts from the preferences saved by capynote", async () => {
  const values = new Map([["capynote.preferences", '{"theme":"light"}']]);
  const localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
  const preferences = createWebPreferences({ localStorage });
  await preferences.load();
  expect(preferences.get("theme")).toBe("light");
  await preferences.set("appIcon", "sheetBlue");
  expect(JSON.parse(values.get("carpinote.preferences"))).toEqual({ theme: "light", appIcon: "sheetBlue" });
});
