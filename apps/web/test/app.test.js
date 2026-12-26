// @vitest-environment happy-dom
import { flushSync, mount, tick, unmount } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("carpinote-editor", async (importOriginal) => {
  const { default: FixtureEditor } = await import("@/testing/FixtureEditor.svelte");
  const { IconButton, NOTE_EXTENSIONS, fileNameOf, hasNoteExtension, normalizeLinkTarget, runFileShortcut } = await importOriginal();
  return {
    IconButton,
    NOTE_EXTENSIONS,
    fileNameOf,
    hasNoteExtension,
    normalizeLinkTarget,
    runFileShortcut,
    NoteEditor: FixtureEditor,
    defaultCore: {},
    initCore: async () => ({}),
    t: (text, params) => {
      if (!params) return text;
      return String(text).replace(/\{(\w+)\}/g, (match, key) => (key in params ? String(params[key]) : match));
    },
    getLang: () => "es",
    setLang: () => {},
    LANGUAGES: [],
    createPreferences: () => ({ load: async () => {}, get: () => null, set: async () => true, reset: async () => true, subscribe: () => () => {} }),
    createShortcuts: () => ({
      actionFor: (event) => {
        if (!event.ctrlKey && !event.metaKey) return null;
        if (event.altKey) return null;
        const key = String(event.key ?? "").toLowerCase();
        if (key === "s") return event.shiftKey ? "saveAs" : "save";
        if (event.shiftKey) return null;
        if (key === "o") return "open";
        if (key === "n") return "new";
        return null;
      },
      label: (id) => (id === "save" ? "Ctrl+S" : ""),
    }),
    followLanguage: () => () => {},
    PreferencesDialog: () => {},
  };
});

import App from "@/App.svelte";

const mounted = [];

afterEach(() => {
  while (mounted.length) {
    const { component, target } = mounted.pop();
    try { unmount(component); } catch {}
    target.remove();
  }
  document.body.replaceChildren();
});

function fakeFile(name) {
  const bytes = new Uint8Array([1, 2]);
  return {
    name,
    size: bytes.byteLength,
    async arrayBuffer() { return bytes.buffer.slice(0); },
  };
}

function makeHandle(name) {
  const writes = [];
  return {
    name,
    writes,
    async getFile() { return fakeFile(name); },
    async queryPermission() { return "granted"; },
    async createWritable() {
      return {
        async write(bytes) { writes.push(new Uint8Array(bytes)); },
        async close() {},
      };
    },
  };
}

function createEnv(overrides = {}) {
  const listeners = new Map();
  const env = {
    location: { protocol: "https:" },
    isSecureContext: true,
    Blob,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    document,
    setTimeout,
    navigator: {},
    confirm: vi.fn(() => true),
    addEventListener(type, handler) {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((item) => item !== handler));
    },
    dispatch(type, event) {
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
    },
    ...overrides,
  };
  return env;
}

function mountApp(env) {
  const target = document.createElement("div");
  document.body.appendChild(target);
  const component = mount(App, { target, props: { env } });
  mounted.push({ component, target });
  return { target, component };
}

async function settle() {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}

function buttonByText(target, text) {
  return [...target.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent.trim()) === text);
}

function press(env, key, modifiers = {}) {
  const event = {
    key,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    ...modifiers,
  };
  env.dispatch("keydown", event);
  return event;
}

function unloadEvent() {
  return {
    defaultPrevented: false,
    returnValue: undefined,
    preventDefault() { this.defaultPrevented = true; },
  };
}

describe("web App", () => {
  it("saves with Ctrl+S to the bound handle and with Ctrl+Shift+S picks a new destination", async () => {
    const oldHandle = makeHandle("nota.carpi");
    const newHandle = makeHandle("nuevo.carpi");
    const pickerCalls = [];
    const env = createEnv({
      showOpenFilePicker: async () => [oldHandle],
      showSaveFilePicker: async (options) => {
        pickerCalls.push(options);
        return newHandle;
      },
    });
    const { target } = mountApp(env);

    buttonByText(target, "Abrir nota").click();
    await settle();
    expect(target.textContent).toContain("nota.carpi");

    const save = press(env, "s", { ctrlKey: true });
    expect(save.defaultPrevented).toBe(true);
    await settle();
    expect(oldHandle.writes).toHaveLength(1);
    expect(newHandle.writes).toHaveLength(0);
    expect(pickerCalls).toHaveLength(0);

    const saveAs = press(env, "S", { ctrlKey: true, shiftKey: true });
    expect(saveAs.defaultPrevented).toBe(true);
    await settle();
    expect(pickerCalls).toHaveLength(1);
    expect(pickerCalls[0].suggestedName).toBe("nuevo.carpi");
    expect(newHandle.writes).toHaveLength(1);
    expect(target.textContent).toContain("nuevo.carpi");

    const saveAgain = press(env, "s", { metaKey: true });
    expect(saveAgain.defaultPrevented).toBe(true);
    await settle();
    expect(oldHandle.writes).toHaveLength(1);
    expect(newHandle.writes).toHaveLength(2);
    expect(pickerCalls).toHaveLength(1);
  });

  it("lets the topbar destination button pick a file and updates the pill and tooltip", async () => {
    const handle = makeHandle("nuevo.carpi");
    const pickerCalls = [];
    const env = createEnv({
      showOpenFilePicker: async () => [],
      showSaveFilePicker: async (options) => {
        pickerCalls.push(options);
        return handle;
      },
    });
    const { target } = mountApp(env);

    buttonByText(target, "Nueva nota").click();
    await settle();
    expect(target.querySelector(".file-pill").textContent.trim()).toBe("Sin archivo");
    expect(target.querySelector(".file-pill").title).toBe("Ctrl+S descarga una copia.");
    expect(buttonByText(target, "Elegir archivo destino")).toBeTruthy();

    buttonByText(target, "Elegir archivo destino").click();
    await settle();
    expect(pickerCalls).toHaveLength(1);
    expect(handle.writes).toHaveLength(1);
    expect(target.querySelector(".file-pill").textContent.trim()).toBe("nuevo.carpi");
    expect(target.querySelector(".file-pill").title).toBe("Ctrl+S guarda en este archivo.");
    expect(buttonByText(target, "Guardar como…")).toBeTruthy();

    press(env, "s", { ctrlKey: true });
    await settle();
    expect(handle.writes).toHaveLength(2);
    expect(pickerCalls).toHaveLength(1);
  });

  it("only confirms discarding and blocks beforeunload when the note is dirty", async () => {
    const handle = makeHandle("nota.carpi");
    const env = createEnv({
      showOpenFilePicker: async () => [handle],
      showSaveFilePicker: async () => handle,
    });
    const { target } = mountApp(env);

    buttonByText(target, "Abrir nota").click();
    await settle();
    expect(target.textContent).toContain("nota.carpi");

    const cleanUnload = unloadEvent();
    env.dispatch("beforeunload", cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    buttonByText(target, "Nueva nota").click();
    await settle();
    expect(env.confirm).not.toHaveBeenCalled();

    buttonByText(target, "Abrir nota").click();
    await settle();
    target.querySelector(".fixture-dirty").click();
    flushSync();
    await tick();

    const dirtyUnload = unloadEvent();
    env.dispatch("beforeunload", dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    buttonByText(target, "Nueva nota").click();
    await settle();
    expect(env.confirm).toHaveBeenCalledTimes(1);
    expect(env.confirm).toHaveBeenCalledWith("¿Cerrar la nota actual sin guardar los cambios?");

    buttonByText(target, "Nueva nota").click();
    await settle();
    expect(env.confirm).toHaveBeenCalledTimes(1);
  });

  it("closes a notice with its button and shows it again when it repeats", async () => {
    const { target } = mountApp(createEnv());
    buttonByText(target, "Nueva nota").click();
    await settle();
    for (let round = 0; round < 2; round += 1) {
      target.querySelector(".fixture-notice").click();
      await settle();
      expect(target.querySelector(".notice").textContent).toContain("No hay nada que copiar");
      buttonByText(target, "Cerrar aviso").click();
      await settle();
      expect(target.querySelector(".notice")).toBeNull();
    }
  });
});

describe("web App file shortcuts", () => {
  it("leaves save and save-as unprevented without an open note", async () => {
    const env = createEnv();
    const { target } = mountApp(env);
    await settle();
    expect(press(env, "s", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press(env, "S", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(target.querySelector(".file-pill")).toBeNull();
  });

  it("creates a new note from Ctrl+N", async () => {
    const env = createEnv();
    const { target } = mountApp(env);
    await settle();
    const event = press(env, "n", { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(target.querySelector(".file-pill")).toBeTruthy();
    expect(target.querySelector(".file-pill").textContent.trim()).toBe("Sin archivo");
  });

  it("opens a picked note from Ctrl+O", async () => {
    const showOpenFilePicker = vi.fn(async () => [makeHandle("elegida.carpi")]);
    const env = createEnv({ showOpenFilePicker, showSaveFilePicker: async () => makeHandle("elegida.carpi") });
    const { target } = mountApp(env);
    await settle();
    const event = press(env, "o", { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(showOpenFilePicker).toHaveBeenCalledTimes(1);
    expect(target.querySelector(".file-pill").textContent.trim()).toBe("elegida.carpi");
  });

  it("ignores an already prevented event", async () => {
    const showOpenFilePicker = vi.fn(async () => [makeHandle("elegida.carpi")]);
    const env = createEnv({ showOpenFilePicker, showSaveFilePicker: async () => makeHandle("elegida.carpi") });
    const { target } = mountApp(env);
    await settle();
    for (const [key, modifiers] of [["n", { ctrlKey: true }], ["o", { ctrlKey: true }]]) {
      const event = {
        key,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        defaultPrevented: true,
        preventDefault: vi.fn(),
        ...modifiers,
      };
      env.dispatch("keydown", event);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    await settle();
    expect(showOpenFilePicker).not.toHaveBeenCalled();
    expect(target.querySelector(".file-pill")).toBeNull();
  });
});
