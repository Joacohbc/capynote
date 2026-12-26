// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fontStack, followFonts, isFontInstalled, isFontName } from "@/preferences/fonts.ts";
import { setLang } from "@/i18n.ts";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences } from "@/preferences/preferences.ts";

const root = () => document.documentElement.style;

async function loaded(text = null) {
  const file = { text };
  const preferences = createPreferences({ read: () => file.text, write: (next) => { file.text = next; } });
  await preferences.load();
  return { file, preferences };
}

afterEach(() => {
  setLang("es");
  document.documentElement.removeAttribute("style");
  document.body.replaceChildren();
});

describe("fonts", () => {
  it("accepts font names and nothing that could change the style", () => {
    for (const name of ["Inter", "JetBrains Mono", "Fira Code 6.2", "Noto Sans JP", "游ゴシック", "Source Code Pro-Light"]) {
      expect(isFontName(name)).toBe(true);
    }
    for (const name of ["", " ", 'a"b', "a;b", "a,b", "url(x)", "a\\b", "a\nb", "var(--x)", "a{b", "x".repeat(81), 7, null]) {
      expect(isFontName(name)).toBe(false);
    }
  });

  it("builds the stack with a fallback", () => {
    expect(fontStack(null, "var(--cn-font-ui)")).toBeNull();
    expect(fontStack("serif", "var(--cn-font-ui)")).toMatch(/serif$/);
    expect(fontStack("mono", "var(--cn-font-ui)")).toMatch(/monospace$/);
    expect(fontStack("JetBrains Mono", "var(--cn-font-mono)")).toBe('"JetBrains Mono", var(--cn-font-mono)');
    expect(fontStack('a";', "var(--cn-font-ui)")).toBeNull();
  });

  it("tells whether a font is installed by measuring the text", () => {
    const widths = { monospace: 100, serif: 80, '"Inter", monospace': 90, '"Inter", serif': 90, '"Nada", monospace': 100, '"Nada", serif': 80, '"Courier", monospace': 100, '"Courier", serif': 100 };
    const context = { font: "", measureText() { return { width: widths[this.font.replace(/^\d+px /, "")] }; } };
    expect(isFontInstalled("Inter", context)).toBe(true);
    expect(isFontInstalled("Courier", context)).toBe(true);
    expect(isFontInstalled("Nada", context)).toBe(false);
    expect(isFontInstalled("Inter", null)).toBe(true);
  });

  it("applies the stored fonts now and on every change", async () => {
    const { preferences } = await loaded(JSON.stringify({ bodyFont: "serif", codeFont: "Fira Code" }));
    const stop = followFonts(preferences);
    expect(root().getPropertyValue("--cn-font-body")).toMatch(/serif$/);
    expect(root().getPropertyValue("--cn-font-editor")).toContain("Fira Code");
    await preferences.reset();
    expect(root().getPropertyValue("--cn-font-body")).toBe("");
    expect(root().getPropertyValue("--cn-font-editor")).toBe("");
    stop();
    await preferences.set("bodyFont", "mono");
    expect(root().getPropertyValue("--cn-font-body")).toBe("");
  });

  it("ignores a stored value that is not a font", async () => {
    const { preferences } = await loaded(JSON.stringify({ bodyFont: "a;color:red", codeFont: 3 }));
    expect(preferences.get("bodyFont")).toBeNull();
    expect(preferences.get("codeFont")).toBeNull();
  });
});

describe("fonts in the preferences dialog", () => {
  async function open(text, listFonts) {
    const { file, preferences } = await loaded(text);
    const target = document.createElement("div");
    document.body.append(target);
    const component = mount(PreferencesDialog, { target, props: { preferences, listFonts } });
    flushSync();
    const row = (label) => target.querySelector(`select[aria-label="${label}"]`);
    return { file, preferences, target, row, close: () => unmount(component) };
  }

  const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); flushSync(); };

  async function choose(select, value) {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  }

  it("offers the same fonts for the text and for the code, with a preview", async () => {
    const { row, target, file, close } = await open();
    for (const label of ["Tipografía del texto", "Tipografía del código"]) {
      expect([...row(label).options].map((option) => option.textContent.trim()))
        .toEqual(["Predeterminada", "Sans", "Serif", "Monoespaciada", "Otra instalada…"]);
    }
    expect(target.querySelectorAll(".sample")).toHaveLength(2);
    await choose(row("Tipografía del texto"), "serif");
    expect(JSON.parse(file.text)).toEqual({ bodyFont: "serif" });
    expect(target.querySelector(".sample").style.fontFamily).toContain("serif");
    close();
  });

  it("asks for the name of another installed font and stores it only when it is valid", async () => {
    const { row, target, file, close } = await open();
    await choose(row("Tipografía del código"), "other");
    expect(file.text).toBeNull();
    const input = target.querySelector('input[aria-label="Nombre de la tipografía del código"]');
    const write = async (value) => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await settle();
    };
    await write("a;b");
    expect(file.text).toBeNull();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await write("  Fira Code ");
    expect(JSON.parse(file.text)).toEqual({ codeFont: "Fira Code" });
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    close();
  });

  it("suggests the fonts of the computer and asks for them once, when a name is needed", async () => {
    const listFonts = vi.fn(async () => ["Noto Sans", "Inter", "Inter", ".Oculta", "a;b"]);
    const { row, target, close } = await open(undefined, listFonts);
    expect(listFonts).not.toHaveBeenCalled();
    await choose(row("Tipografía del código"), "other");
    await choose(row("Tipografía del texto"), "other");
    const inputs = [...target.querySelectorAll(".font input")];
    inputs[0].dispatchEvent(new Event("focus"));
    await settle();
    expect(listFonts).toHaveBeenCalledTimes(1);
    for (const input of inputs) {
      const list = target.querySelector(`datalist#${input.getAttribute("list")}`);
      expect([...list.querySelectorAll("option")].map((option) => option.value)).toEqual(["Inter", "Noto Sans"]);
    }
    close();
  });

  it("still takes a name by hand when the fonts cannot be listed", async () => {
    const { row, target, close } = await open(undefined, async () => { throw new Error("denied"); });
    await choose(row("Tipografía del código"), "other");
    expect(target.querySelector(".font input")).not.toBeNull();
    expect(target.querySelectorAll("datalist option")).toHaveLength(0);
    close();
  });

  it("shows a stored font name and clears it with the defaults", async () => {
    const { row, target, close } = await open(JSON.stringify({ bodyFont: "Inter" }));
    expect(row("Tipografía del texto").value).toBe("other");
    expect(target.querySelector('input[aria-label="Nombre de la tipografía del texto"]').value).toBe("Inter");
    [...target.querySelectorAll("button")].find((button) => button.textContent.trim() === "Restaurar todo").click();
    await settle();
    expect(row("Tipografía del texto").value).toBe("");
    expect(target.querySelector('input[aria-label="Nombre de la tipografía del texto"]')).toBeNull();
    close();
  });
});
