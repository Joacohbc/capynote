// @vitest-environment happy-dom
import { flushSync, mount, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "@/i18n.ts";
import PreferencesDialog from "@/preferences/PreferencesDialog.svelte";
import { createPreferences } from "@/preferences/preferences.ts";
import { SHORTCUTS, bindingOf, checkBinding, menuAccelerators, resolveShortcuts, runFileShortcut, shortcutLabel } from "@/preferences/shortcuts.ts";

const KEYS = { "\\": ["\\", "Backslash"], "[": ["[", "BracketLeft"], "]": ["]", "BracketRight"] };

/** Keyboard event of a binding like "Mod+Shift+S", as a US keyboard sends it. */
function press(binding, { mod = "ctrlKey", ...extra } = {}) {
  const parts = binding.split("+");
  const name = parts.pop();
  const [key, code] = KEYS[name] ?? (/^\d$/.test(name) ? [name, `Digit${name}`] : [name.toLowerCase(), `Key${name}`]);
  return new KeyboardEvent("keydown", {
    key, code, bubbles: true, cancelable: true,
    shiftKey: parts.includes("Shift"), altKey: parts.includes("Alt"), [mod]: parts.includes("Mod"), ...extra,
  });
}

const actionFor = (event, overrides = {}, scope = "note") => resolveShortcuts(overrides).actionFor(event, scope);

async function loaded(text = null) {
  const file = { text };
  const preferences = createPreferences({ read: () => file.text, write: (next) => { file.text = next; } });
  await preferences.load();
  return { file, preferences };
}

afterEach(() => {
  setLang("es");
  document.body.replaceChildren();
});

describe("shortcut table", () => {
  it("keeps the shortcuts that carpinote always had", () => {
    const defaults = {
      "Mod+S": "save", "Mod+Shift+S": "saveAs", "Mod+O": "open", "Mod+N": "new",
      "Mod+Z": "undo", "Mod+Y": "redo", "Mod+Shift+Z": "redo", "Mod+Shift+V": "pastePlain",
      "Mod+B": "bold", "Mod+I": "italic", "Mod+U": "underline", "Mod+E": "code", "Alt+Shift+5": "strike",
      "Mod+K": "link", "Mod+\\": "clearFormatting", "Mod+]": "indent", "Mod+[": "outdent",
      "Mod+Alt+0": "paragraph", "Mod+Alt+1": "heading1", "Mod+Alt+2": "heading2", "Mod+Alt+3": "heading3",
      "Mod+Alt+4": "heading4", "Mod+Alt+5": "heading5", "Mod+Alt+6": "heading6",
      "Mod+Shift+7": "numbered", "Mod+Shift+8": "bullet", "Mod+Shift+9": "check",
    };
    for (const [binding, id] of Object.entries(defaults)) {
      expect([binding, actionFor(press(binding))]).toEqual([binding, id]);
      if (binding.includes("Mod")) expect(actionFor(press(binding, { mod: "metaKey" }))).toBe(id);
    }
    const tools = { A: "arrow", R: "rect", P: "pen", T: "text", X: "pixelate", C: "crop", E: "erase", I: "pick" };
    for (const [key, id] of Object.entries(tools)) expect(actionFor(press(key), {}, "annotator")).toBe(`tool.${id}`);
  });

  it("has no repeated id nor repeated default inside a scope", () => {
    expect(new Set(SHORTCUTS.map(({ id }) => id)).size).toBe(SHORTCUTS.length);
    const used = SHORTCUTS.flatMap(({ scope, keys }) => keys.map((key) => `${scope}:${key}`));
    expect(new Set(used).size).toBe(used.length);
    expect(SHORTCUTS.filter(({ id }) => ["attachments", "history", "preferences"].includes(id)).map(({ keys }) => keys)).toEqual([[], [], []]);
  });

  it("does not mix the keys of the annotator with those of the note", () => {
    expect(actionFor(press("A"))).toBeNull();
    expect(actionFor(press("Mod+B"), {}, "annotator")).toBeNull();
  });
});

describe("reading a key", () => {
  it("uses the letter of the layout and the physical key for digits and signs", () => {
    expect(bindingOf(press("Mod+Shift+S"))).toBe("Mod+Shift+S");
    expect(bindingOf(new KeyboardEvent("keydown", { key: "(", code: "Digit8", ctrlKey: true, shiftKey: true }))).toBe("Mod+Shift+8");
    // Dvorak and Cyrillic: the letter wins when it is latin, the physical key otherwise.
    expect(bindingOf(new KeyboardEvent("keydown", { key: "b", code: "KeyN", ctrlKey: true }))).toBe("Mod+B");
    expect(bindingOf(new KeyboardEvent("keydown", { key: "ы", code: "KeyS", ctrlKey: true }))).toBe("Mod+S");
    // macOS writes a sign when Option is down.
    expect(bindingOf(new KeyboardEvent("keydown", { key: "ß", code: "KeyS", metaKey: true, altKey: true }))).toBe("Mod+Alt+S");
    expect(bindingOf(new KeyboardEvent("keydown", { key: "F6", code: "F6" }))).toBe("F6");
  });

  it("is nothing while only modifiers are down, while composing or with AltGr", () => {
    expect(bindingOf(new KeyboardEvent("keydown", { key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(bindingOf(new KeyboardEvent("keydown", { key: "a", code: "KeyA", ctrlKey: true, isComposing: true }))).toBeNull();
    const altGr = new KeyboardEvent("keydown", { key: "@", code: "Digit2", ctrlKey: true, altKey: true });
    Object.defineProperty(altGr, "getModifierState", { value: (name) => name === "AltGraph" });
    expect(bindingOf(altGr)).toBeNull();
  });
});

describe("remapped shortcuts", () => {
  it("replaces every default of an action, and an empty one leaves it without shortcut", () => {
    const overrides = { redo: "Mod+Shift+Y", bold: "" };
    expect(actionFor(press("Mod+Shift+Y"), overrides)).toBe("redo");
    expect(actionFor(press("Mod+Y"), overrides)).toBeNull();
    expect(actionFor(press("Mod+Shift+Z"), overrides)).toBeNull();
    expect(actionFor(press("Mod+B"), overrides)).toBeNull();
  });

  it("allows a key that another action left", () => {
    const overrides = { bold: "Mod+K", link: "Mod+B" };
    expect(actionFor(press("Mod+K"), overrides)).toBe("bold");
    expect(actionFor(press("Mod+B"), overrides)).toBe("link");
  });

  it("ignores stored values that are wrong, reserved or taken", () => {
    const wrong = { bold: "Mod+I", italic: 7, underline: "Hyper+Q", link: "Mod+C", save: "S", "tool.pen": "Mod+P", invented: "Mod+J" };
    const shortcuts = resolveShortcuts(wrong);
    expect(actionFor(press("Mod+I"), wrong)).toBe("italic");
    for (const id of ["bold", "italic", "underline", "link", "save", "tool.pen"]) {
      expect([id, shortcuts.keysOf(id)]).toEqual([id, SHORTCUTS.find((shortcut) => shortcut.id === id).keys]);
    }
    expect(actionFor(press("Mod+J"), wrong)).toBeNull();
    expect(resolveShortcuts(null).keysOf("save")).toEqual(["Mod+S"]);
    expect(resolveShortcuts([1]).keysOf("save")).toEqual(["Mod+S"]);
  });

  it("explains why a combination cannot be used", () => {
    expect(checkBinding("bold", "Mod+I", {})).toEqual({ ok: false, reason: "taken", by: "italic" });
    expect(checkBinding("bold", "Mod+C", {})).toMatchObject({ ok: false, reason: "reserved" });
    expect(checkBinding("bold", "Mod+V", {})).toMatchObject({ ok: false, reason: "reserved" });
    expect(checkBinding("bold", "B", {})).toMatchObject({ ok: false, reason: "modifier" });
    expect(checkBinding("bold", "Shift+B", {})).toMatchObject({ ok: false, reason: "modifier" });
    expect(checkBinding("bold", "F6", {})).toEqual({ ok: true });
    expect(checkBinding("bold", "Mod+B", {})).toEqual({ ok: true });
    expect(checkBinding("bold", "Mod+J", {})).toEqual({ ok: true });
    expect(checkBinding("tool.pen", "L", {})).toEqual({ ok: true });
    expect(checkBinding("tool.pen", "A", {})).toEqual({ ok: false, reason: "taken", by: "tool.arrow" });
    expect(checkBinding("tool.pen", "Mod+L", {})).toMatchObject({ ok: false, reason: "single" });
  });

  it("writes them for people and for the native menu", () => {
    expect(shortcutLabel("Mod+Shift+S")).toBe("Ctrl+Shift+S");
    expect(shortcutLabel("Mod+Shift+S", { isMac: true })).toBe("⇧⌘S");
    expect(shortcutLabel("Mod+Alt+\\", { isMac: true })).toBe("⌥⌘\\");
    expect(menuAccelerators({ open: "Mod+Alt+[", new: "" })).toEqual({
      new: null, open: "CmdOrCtrl+Alt+BracketLeft", save: "CmdOrCtrl+S", "save-as": "CmdOrCtrl+Shift+S",
    });
  });
});

describe("shortcuts in the preferences dialog", () => {
  const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 5)); flushSync(); };

  async function open(text) {
    const { file, preferences } = await loaded(text);
    const target = document.createElement("div");
    document.body.append(target);
    let closed = 0;
    const component = mount(PreferencesDialog, { target, props: { preferences, onClose: () => { closed += 1; } } });
    flushSync();
    const row = (id) => target.querySelector(`[data-shortcut="${id}"]`);
    const record = async (id, event) => {
      row(id).querySelector("button.key").click();
      flushSync();
      row(id).querySelector("button.key").dispatchEvent(event);
      await settle();
    };
    return { file, preferences, target, row, record, closed: () => closed, close: () => unmount(component) };
  }

  it("lists every action with its current shortcut", async () => {
    const { target, row, close } = await open();
    expect(target.querySelectorAll("[data-shortcut]")).toHaveLength(SHORTCUTS.length);
    expect(row("bold").textContent).toContain("Negrita");
    expect(row("bold").querySelector("button.key").textContent.trim()).toBe("Ctrl+B");
    expect(row("redo").querySelector("button.key").textContent.trim()).toBe("Ctrl+Y, Ctrl+Shift+Z");
    expect(row("history").querySelector("button.key").textContent.trim()).toBe("Sin atajo");
    close();
  });

  it("records a new shortcut, removes one with Backspace and restores one", async () => {
    const { file, row, record, close } = await open();
    expect(row("bold").querySelector("button.restore")).toBeNull();
    await record("bold", press("Mod+J"));
    expect(JSON.parse(file.text)).toEqual({ shortcuts: { bold: "Mod+J" } });
    expect(row("bold").querySelector("button.key").textContent.trim()).toBe("Ctrl+J");
    await record("italic", new KeyboardEvent("keydown", { key: "Backspace", code: "Backspace", bubbles: true, cancelable: true }));
    expect(JSON.parse(file.text)).toEqual({ shortcuts: { bold: "Mod+J", italic: "" } });
    row("bold").querySelector("button.restore").click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({ shortcuts: { italic: "" } });
    row("italic").querySelector("button.restore").click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({});
    close();
  });

  it("explains a conflict and keeps the previous shortcut", async () => {
    const { file, row, record, close } = await open();
    await record("bold", press("Mod+I"));
    expect(file.text).toBeNull();
    expect(row("bold").textContent).toContain("Itálica");
    expect(row("bold").querySelector('[role="alert"]')).not.toBeNull();
    await record("bold", press("Mod+J"));
    expect(row("bold").querySelector('[role="alert"]')).toBeNull();
    close();
  });

  it("does not restore a shortcut that another action uses now", async () => {
    const { file, row, close } = await open(JSON.stringify({ shortcuts: { bold: "Mod+J", italic: "Mod+B" } }));
    row("bold").querySelector("button.restore").click();
    await settle();
    expect(JSON.parse(file.text)).toEqual({ shortcuts: { bold: "Mod+J", italic: "Mod+B" } });
    expect(row("bold").querySelector('[role="alert"]').textContent).toContain("Itálica");
    close();
  });

  it("cancels with Escape without closing the dialog, and lets Tab leave", async () => {
    const { file, row, record, closed, close } = await open();
    await record("bold", new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    expect(closed()).toBe(0);
    expect(file.text).toBeNull();
    expect(row("bold").querySelector("button.key").textContent.trim()).toBe("Ctrl+B");
    await record("bold", new KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true, cancelable: true }));
    expect(file.text).toBeNull();
    expect(row("bold").querySelector("button.key").textContent.trim()).toBe("Ctrl+B");
    close();
  });
});

describe("file shortcuts", () => {
  const FILE_ACTIONS = ["new", "open", "save", "saveAs"];

  function fakeEvent({ defaultPrevented = false, order = [] } = {}) {
    const event = {
      defaultPrevented,
      preventDefault: vi.fn(() => {
        order.push("preventDefault");
        event.defaultPrevented = true;
      }),
    };
    return event;
  }

  function handlersOf(order = []) {
    return Object.fromEntries(FILE_ACTIONS.map((name) => [name, vi.fn(() => order.push(name))]));
  }

  it.each(FILE_ACTIONS)("runs only the %s handler once after preventing the default", (id) => {
    const order = [];
    const handlers = handlersOf(order);
    const event = fakeEvent({ order });
    expect(runFileShortcut(event, { actionFor: () => id }, handlers)).toBe(true);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["preventDefault", id]);
    for (const [name, handler] of Object.entries(handlers)) expect(handler).toHaveBeenCalledTimes(name === id ? 1 : 0);
  });

  it.each(FILE_ACTIONS)("does nothing when the %s handler is missing", (id) => {
    const handlers = Object.fromEntries(FILE_ACTIONS.filter((name) => name !== id).map((name) => [name, vi.fn()]));
    const event = fakeEvent();
    expect(runFileShortcut(event, { actionFor: () => id }, handlers)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
  });

  it.each(["bold", null])("does nothing for the %s action", (id) => {
    const handlers = handlersOf();
    const event = fakeEvent();
    expect(runFileShortcut(event, { actionFor: () => id }, handlers)).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled();
  });

  it("does nothing when the event is already prevented", () => {
    const handler = vi.fn();
    const event = fakeEvent({ defaultPrevented: true });
    expect(runFileShortcut(event, { actionFor: () => "save" }, { save: handler })).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });
});
