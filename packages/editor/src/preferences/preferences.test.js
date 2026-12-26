// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getLang, setLang } from "@/i18n.ts";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences, followLanguage } from "@/preferences/preferences.ts";

function storage(text = null) {
  const file = { text, writes: 0, fails: false };
  file.read = async () => file.text;
  file.write = async (next) => {
    if (file.fails) throw new Error("disco lleno");
    file.writes += 1;
    file.text = next;
  };
  return file;
}

async function loaded(file) {
  const preferences = createPreferences({ read: file.read, write: file.write });
  await preferences.load();
  return preferences;
}

afterEach(() => {
  setLang("es");
  document.body.replaceChildren();
});

describe("preferences store", () => {
  it("starts with the defaults and stores a change", async () => {
    const file = storage();
    const preferences = await loaded(file);
    expect(preferences.get("language")).toBeNull();
    expect(await preferences.set("language", "en")).toBe(true);
    expect(JSON.parse(file.text)).toEqual({ language: "en" });
    expect((await loaded(file)).get("language")).toBe("en");
  });

  it.each(["{", "null", "[1]", "\"es\"", "7", ""])("reads %j as the defaults", async (text) => {
    expect((await loaded(storage(text))).get("language")).toBeNull();
  });

  it("uses the defaults when the storage cannot be read", async () => {
    const preferences = createPreferences({ read: () => { throw new Error("bloqueado"); }, write: async () => {} });
    await preferences.load();
    expect(preferences.get("language")).toBeNull();
  });

  it("ignores a value it does not know without losing it, and keeps the keys of newer versions", async () => {
    const file = storage(JSON.stringify({ language: "xx", future: { name: "claro" } }));
    const preferences = await loaded(file);
    expect(preferences.get("language")).toBeNull();
    expect(file.writes).toBe(0);
    await preferences.set("language", "es");
    expect(JSON.parse(file.text)).toEqual({ language: "es", future: { name: "claro" } });
  });

  it("rejects an unknown key or value", async () => {
    const preferences = await loaded(storage());
    expect(() => preferences.set("language", "xx")).toThrow();
    expect(() => preferences.set("inventada", 1)).toThrow();
    expect(() => preferences.get("inventada")).toThrow();
  });

  it("keeps what another window stored meanwhile", async () => {
    const file = storage("{}");
    const preferences = await loaded(file);
    file.text = JSON.stringify({ otra: 1 });
    await preferences.set("language", "en");
    expect(JSON.parse(file.text)).toEqual({ otra: 1, language: "en" });
  });

  it("keeps a change for this session when it cannot be stored, and stores it with the next one", async () => {
    const file = storage(JSON.stringify({ language: "es" }));
    const preferences = await loaded(file);
    file.fails = true;
    expect(await preferences.set("language", "en")).toBe(false);
    expect(preferences.get("language")).toBe("en");
    expect(JSON.parse(file.text)).toEqual({ language: "es" });
    file.fails = false;
    expect(await preferences.reset()).toBe(true);
    expect(JSON.parse(file.text)).toEqual({});
  });

  it("stores quick changes in order", async () => {
    const file = storage();
    const slow = createPreferences({
      read: file.read,
      write: async (text) => {
        await new Promise((resolve) => setTimeout(resolve, text.includes("en") ? 15 : 0));
        await file.write(text);
      },
    });
    await slow.load();
    await Promise.all([slow.set("language", "en"), slow.set("language", "es")]);
    expect(JSON.parse(file.text)).toEqual({ language: "es" });
  });

  it("resets the known preferences and keeps the rest", async () => {
    const file = storage(JSON.stringify({ language: "en", future: 1 }));
    const preferences = await loaded(file);
    await preferences.reset();
    expect(preferences.get("language")).toBeNull();
    expect(JSON.parse(file.text)).toEqual({ future: 1 });
  });

  it("tells its subscribers until they leave", async () => {
    const preferences = await loaded(storage());
    const listener = vi.fn();
    const stop = preferences.subscribe(listener);
    await preferences.set("language", "en");
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    await preferences.reset();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("applies the chosen language now and on every change", async () => {
    const preferences = await loaded(storage(JSON.stringify({ language: "en" })));
    const seen = [];
    const stop = followLanguage(preferences, { systemLang: () => "es-UY", onLanguage: (lang) => seen.push(lang) });
    expect(getLang()).toBe("en");
    await preferences.set("language", null);
    expect(getLang()).toBe("es");
    stop();
    await preferences.set("language", "en");
    expect(getLang()).toBe("es");
    expect(seen).toEqual(["en", "es"]);
  });
});

describe("preferences dialog", () => {
  async function open(file = storage(), props = {}) {
    const preferences = await loaded(file);
    const stop = followLanguage(preferences, { systemLang: () => "es" });
    const opener = document.createElement("button");
    const target = document.createElement("div");
    document.body.append(opener, target);
    opener.focus();
    const onClose = vi.fn();
    const component = mount(PreferencesDialog, { target, props: { preferences, onClose, ...props } });
    flushSync();
    await Promise.resolve();
    const dialog = target.querySelector('[role="dialog"]');
    const close = () => { stop(); unmount(component); };
    return { preferences, file, target, dialog, opener, onClose, close };
  }

  const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); flushSync(); };

  async function choose(dialog, value) {
    const select = dialog.querySelector("select");
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }

  it("offers the system language, Spanish and English, and changes the text at once", async () => {
    const { dialog, file, close } = await open();
    const options = [...dialog.querySelector("select").options].map((option) => option.textContent.trim());
    expect(options).toEqual(["Idioma del sistema", "Español", "English"]);
    expect(dialog.getAttribute("aria-label")).toBe("Preferencias");
    await choose(dialog, "en");
    expect(dialog.getAttribute("aria-label")).toBe("Preferences");
    expect(dialog.textContent).toContain("System language");
    expect(JSON.parse(file.text)).toEqual({ language: "en" });
    await choose(dialog, "");
    expect(dialog.getAttribute("aria-label")).toBe("Preferencias");
    close();
  });

  it("restores the defaults", async () => {
    const { dialog, preferences, close } = await open(storage(JSON.stringify({ language: "en" })));
    expect(dialog.querySelector("select").value).toBe("en");
    [...dialog.querySelectorAll("button")].find((button) => button.textContent.trim() === "Restore all").click();
    await settle();
    expect(preferences.get("language")).toBeNull();
    expect(dialog.querySelector("select").value).toBe("");
    close();
  });

  it("turns pasted link chips off, and on again", async () => {
    const { dialog, file, close } = await open();
    const toggle = dialog.querySelector("#cn-pref-link-chips");
    expect(toggle.checked).toBe(true);
    toggle.click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({ pastedLinkChips: "off" });
    toggle.click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({});
    close();
  });

  it("offers the GPU only where it can be chosen, turned off by default", async () => {
    const web = await open();
    expect(web.dialog.querySelector("#cn-pref-gpu")).toBeNull();
    web.close();
    const { dialog, file, close } = await open(storage(), { hasGpuChoice: true });
    const toggle = dialog.querySelector("#cn-pref-gpu");
    expect(toggle.checked).toBe(false);
    toggle.click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({ gpuCompositing: "on" });
    toggle.click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({});
    close();
  });

  it("explains an option behind an information icon, by pointer, focus or click", async () => {
    const { dialog, close } = await open(storage(), { hasGpuChoice: true });
    for (const control of ["#cn-pref-gpu", "#cn-pref-theme"]) {
      const id = dialog.querySelector(control).getAttribute("aria-describedby");
      const tip = dialog.querySelector(`#${id}`);
      const button = tip.previousElementSibling;
      expect(tip.textContent.length).toBeGreaterThan(10);
      expect(tip.hidden).toBe(true);
      for (const [enter, leave] of [["mouseenter", "mouseleave"], ["focus", "blur"], ["click", "mouseleave"]]) {
        button.dispatchEvent(new Event(enter, { bubbles: enter === "click" }));
        await settle();
        expect(tip.hidden).toBe(false);
        button.dispatchEvent(new Event(leave));
        await settle();
        expect(tip.hidden).toBe(true);
      }
    }
    close();
  });

  it("deletes the exported copies only where there are any, and says how it went", async () => {
    const web = await open();
    expect(web.dialog.querySelector("#cn-pref-exports")).toBeNull();
    web.close();
    const clearExports = vi.fn().mockResolvedValueOnce(3).mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockRejectedValueOnce("falló");
    const { dialog, close } = await open(storage(), { clearExports });
    for (const result of ["Se borraron 3 exportaciones.", "Se borró 1 exportación.", "No había exportaciones.", "falló"]) {
      dialog.querySelector("#cn-pref-exports").click();
      await settle();
      expect(dialog.querySelector(".result").textContent).toBe(result);
    }
    close();
  });

  it("says when a change could not be stored", async () => {
    const { dialog, file, close } = await open();
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    file.fails = true;
    await choose(dialog, "es");
    expect(dialog.querySelector('[role="alert"]').textContent).toContain("No se pudieron guardar las preferencias");
    file.fails = false;
    await choose(dialog, "");
    expect(dialog.querySelector('[role="alert"]')).toBeNull();
    close();
  });

  it("closes with Escape, the button or a click outside, and gives the focus back", async () => {
    const { dialog, target, onClose, opener, close } = await open();
    expect(dialog.contains(document.activeElement)).toBe(true);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    [...dialog.querySelectorAll("button")].find((button) => button.textContent.trim() === "Cerrar").click();
    dialog.click();
    expect(onClose).toHaveBeenCalledTimes(2);
    target.firstElementChild.click();
    expect(onClose).toHaveBeenCalledTimes(3);
    close();
    expect(document.activeElement).toBe(opener);
  });

  it("does not let its keys reach the note and keeps Tab inside", async () => {
    const { dialog, target, close } = await open();
    const outside = vi.fn();
    target.addEventListener("keydown", outside);
    document.body.addEventListener("keydown", outside);
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
    expect(outside).not.toHaveBeenCalled();
    const controls = [...dialog.querySelectorAll("button, select")]
      .filter((control) => control.getAttribute("tabindex") !== "-1" && !control.closest("[hidden]"));
    controls.at(-1).focus();
    controls.at(-1).dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(controls[0]);
    controls[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(controls.at(-1));
    close();
  });
});
