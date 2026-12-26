// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "@/i18n.ts";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences } from "@/preferences/preferences.ts";
import { DEFAULT_COLORS, customColors, followTheme, isReadable, themeColors, themeVariables, withColor } from "@/preferences/themes.ts";

const root = document.documentElement;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function loaded(values = {}) {
  const file = { text: JSON.stringify(values) };
  const preferences = createPreferences({ read: () => file.text, write: (next) => { file.text = next; } });
  await preferences.load();
  return { preferences, stored: () => JSON.parse(file.text) };
}

function systemTheme(matches) {
  const listeners = new Set();
  return {
    matches,
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
    change(next) { this.matches = next; for (const listener of listeners) listener(); },
  };
}

afterEach(() => {
  setLang("es");
  root.removeAttribute("style");
  delete root.dataset.cnLight;
  document.body.replaceChildren();
});

describe("themes", () => {
  it("knows the colors of theme.css", () => {
    const [dark, light] = readFileSync(join(import.meta.dirname, "../theme.css"), "utf8").split(".cn-light {");
    for (const [css, colors] of [[dark, DEFAULT_COLORS.dark], [light, DEFAULT_COLORS.light]]) {
      expect(css).toContain(`--cn-bg: ${colors.background};`);
      expect(css).toContain(`--cn-fg: ${colors.text};`);
      expect(css).toContain(`--cn-accent: ${colors.accent};`);
    }
  });

  it("is dark by default and changes at once", async () => {
    const { preferences } = await loaded();
    const stop = followTheme(preferences, root, systemTheme(true));
    expect([root.dataset.cnLight, root.style.colorScheme]).toEqual([undefined, "dark"]);
    await preferences.set("theme", "light");
    expect([root.dataset.cnLight, root.style.colorScheme]).toEqual(["1", "light"]);
    expect(root.style.getPropertyValue("--cn-bg")).toBe("");
    stop();
    await preferences.reset();
    expect(root.dataset.cnLight).toBe("1");
  });

  it("follows the system while it is asked to", async () => {
    const { preferences } = await loaded({ theme: "system" });
    const system = systemTheme(true);
    const stop = followTheme(preferences, root, system);
    expect(root.dataset.cnLight).toBe("1");
    system.change(false);
    expect(root.dataset.cnLight).toBeUndefined();
    stop();
    system.change(true);
    expect(root.dataset.cnLight).toBeUndefined();
  });

  it("applies only the colors of the theme in use and removes them when restored", async () => {
    const { preferences } = await loaded({ themeColors: { dark: { accent: "#FF0" }, light: { background: "#fdf6e3" } } });
    followTheme(preferences, root, null);
    expect(root.style.getPropertyValue("--cn-accent")).toBe("#ffff00");
    expect(root.style.getPropertyValue("--cn-accent-fg")).toBe("#18181b");
    expect(root.style.getPropertyValue("--cn-bg")).toBe("");
    await preferences.set("theme", "light");
    expect(root.style.getPropertyValue("--cn-bg")).toBe("#fdf6e3");
    expect(root.style.getPropertyValue("--cn-accent")).toBe("");
    await preferences.set("themeColors", null);
    expect(root.style.getPropertyValue("--cn-bg")).toBe("");
  });

  it("uses readable text and lines when the background does not match the theme", () => {
    expect(themeColors("dark", { background: "#ffffff" })).toEqual({ background: "#ffffff", text: "#27272a", accent: "#3b6fd8" });
    const { isDark, variables } = themeVariables("dark", { background: "#ffffff" });
    expect(isDark).toBe(false);
    expect(variables["--cn-fg"]).toBe("#27272a");
    expect(isReadable(themeColors("dark", { background: "#ffffff" }))).toBe(true);
    expect(isReadable({ background: "#777777", text: "#888888" })).toBe(false);
  });

  it("ignores stored values that are not colors", async () => {
    const { preferences } = await loaded({ theme: "neon", themeColors: { dark: { background: "red;}", text: 3, accent: "#123456" } } });
    expect(preferences.get("theme")).toBeNull();
    expect(customColors(preferences, "dark")).toEqual({ accent: "#123456" });
    expect((await loaded({ themeColors: [1] })).preferences.get("themeColors")).toBeNull();
  });

  it("stores only what differs and keeps the other theme", () => {
    const one = withColor(null, "dark", "text", "#ffffff");
    expect(one).toEqual({ dark: { text: "#ffffff" } });
    const two = withColor(one, "light", "accent", "#000000");
    expect(withColor(two, "dark", "text", null)).toEqual({ light: { accent: "#000000" } });
    expect(withColor(one, "dark", "text", null)).toBeNull();
  });
});

describe("theme in the preferences dialog", () => {
  it("changes the theme and its colors, warns and restores", async () => {
    const { preferences, stored } = await loaded();
    const target = document.createElement("div");
    document.body.append(target);
    const component = mount(PreferencesDialog, { target, props: { preferences } });
    flushSync();
    const row = (name) => target.querySelector(`[data-color="${name}"]`);
    const change = async (input, value, type) => {
      input.value = value;
      input.dispatchEvent(new Event(type, { bubbles: true }));
      await settle();
      flushSync();
    };
    const select = target.querySelector("#cn-pref-theme");
    await change(select, "light", "change");
    expect(stored()).toEqual({ theme: "light" });
    expect(row("background").querySelector("input").value).toBe("#fafafa");

    await change(row("background").querySelector('[type="color"]'), "#fdf6e3", "input");
    await change(row("text").querySelector(".hex"), "fff", "change");
    expect(stored().themeColors).toEqual({ light: { background: "#fdf6e3", text: "#ffffff" } });
    expect(target.textContent).toContain("El texto se lee mal sobre ese fondo.");
    await change(row("text").querySelector(".hex"), "rojo", "change");
    expect(row("text").querySelector(".hex").value).toBe("#ffffff");

    row("text").querySelector("button").click();
    await settle();
    flushSync();
    expect(stored().themeColors).toEqual({ light: { background: "#fdf6e3" } });
    expect(target.textContent).not.toContain("El texto se lee mal");
    unmount(component);
  });

  it("shows the colors of the system theme when it changes with the dialog open", async () => {
    const system = systemTheme(false);
    vi.stubGlobal("matchMedia", () => system);
    const { preferences } = await loaded({ theme: "system" });
    const target = document.createElement("div");
    const component = mount(PreferencesDialog, { target, props: { preferences } });
    flushSync();
    const background = () => target.querySelector('[data-color="background"] input').value;
    expect(background()).toBe("#18181b");
    system.change(true);
    flushSync();
    expect(background()).toBe("#fafafa");
    unmount(component);
    vi.unstubAllGlobals();
  });
});
