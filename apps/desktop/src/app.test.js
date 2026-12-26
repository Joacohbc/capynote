// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { flushSync, tick } from "svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getLang, initCore, setLang, t as editorT } from "carpinote-editor";
import { applySystemLang, createDesktopApp } from "@/app.ts";
import { createDesktopHost, draftTokenFor } from "@/desktopHost.ts";

const rootDir = join(import.meta.dirname, "../../..");
const fixturesDir = join(rootDir, "crates/carpinote-core/tests/fixtures");
const wasmBytes = readFileSync(join(rootDir, "packages/core-wasm/pkg/carpinote_core_wasm_bg.wasm"));
const sourceVersion = { mtimeMs: 10, hash: "a".repeat(40) };

const opened = [];

beforeAll(async () => {
  await initCore(wasmBytes);
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  while (opened.length) {
    const app = opened.pop();
    try { app.dispose(); } catch {}
  }
  document.body.replaceChildren();
});

function fixtureBytes(name) {
  const bytes = new Uint8Array(readFileSync(join(fixturesDir, name, "expected.capynote")));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function settle(ms = 20) {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, ms));
  await tick();
}

async function waitFor(predicate, message = "condition") {
  for (let i = 0; i < 120; i += 1) {
    flushSync();
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${message}`);
}

function makeDesktop({
  fixture = "v3-text",
  pending = [],
  platform = "linux",
  lang = "es",
  codecTable = null,
  historyStatus = null,
  updateInfo = null,
  installVersion = "0.2.0",
  installError = null,
  preferences = null,
} = {}) {
  const state = {
    preferences,
    pending: [...pending],
    openedPath: null,
    prepared: null,
    saved: null,
    savedBody: null,
    updateInfo,
    installVersion,
    installError,
    codecTable: codecTable ?? {
      platform: "linux",
      webview: "WebKitGTK",
      modKey: "Control",
      video: { mp4: "partial", webm: "partial", mov: "partial", m4v: "partial", ogv: "partial" },
      audio: { mp3: "partial", ogg: "partial", oga: "partial", opus: "partial", wav: "supported", m4a: "partial", flac: "partial", aac: "partial" },
    },
    historyStatus: historyStatus ?? {
      current: "h1",
      undo: null,
      redo: null,
      total: 1,
      commits: [{ id: "h1", message: "Primera versión", time: 1700000000000, trailers: [] }],
    },
    handlers: new Map(),
    calls: [],
    drafts: new Map(),
  };
  const bytes = fixtureBytes(fixture);
  const invoke = vi.fn(async (cmd, args, options) => {
    state.calls.push({ cmd, args, options });
    switch (cmd) {
      case "take_pending_open": {
        const paths = [...state.pending];
        state.pending.length = 0;
        return paths;
      }
      case "document_open": {
        state.openedPath = args.path;
        return {
          token: "tok-open",
          path: args.path,
          name: args.path.split(/[\\/]/).pop(),
          sizeBytes: bytes.byteLength,
          version: sourceVersion,
          historyError: null,
        };
      }
      case "document_bytes":
        return bytes.slice(0);
      case "document_close":
        return undefined;
      case "draft_save":
        if (args.draft == null) state.drafts.delete(args.token);
        else state.drafts.set(args.token, args.draft);
        return undefined;
      case "draft_read":
        return state.drafts.get(args.token) ?? null;
      case "draft_asset_save":
        return undefined;
      case "draft_asset_read":
        return new Uint8Array([1, 2, 3]).buffer;
      case "document_new":
        return { token: "tok-new" };
      case "file_pick_open":
        return "/notas/elegida.carpi";
      case "file_pick_save":
        return "/notas/guardada.carpi";
      case "file_pick_media":
        return [];
      case "history_status":
        return state.historyStatus;
      case "history_checkpoint":
        return state.historyStatus;
      case "history_jump":
        return { markdown: "# Uno\n", docJson: "{}", meta: "{}", title: "Uno", sourceVersion: 3, assets: [] };
      case "history_export":
        return new Uint8Array(0).buffer;
      case "preferences_read":
        return state.preferences;
      case "preferences_write":
        state.preferences = args.text;
        return undefined;
      case "set_locale":
        return undefined;
      case "codec_table":
        return state.codecTable;
      case "document_prepare_save":
        state.prepared = { ...args };
        return { path: args.path };
      case "document_save_bytes":
        state.savedBody = args;
        state.savedOptions = options;
        state.saved = { path: state.prepared.path, version: { mtimeMs: 11, hash: "b".repeat(40) } };
        return state.saved;
      case "update_check":
        return state.updateInfo;
      case "update_install":
        if (state.installError) throw new Error(state.installError);
        return { version: state.installVersion };
      case "app_restart":
        return undefined;
      case "open_url":
        return undefined;
      default:
        return undefined;
    }
  });
  const listen = vi.fn(async (event, handler) => {
    state.handlers.set(event, handler);
    return () => state.handlers.delete(event);
  });
  const host = createDesktopHost({ invoke, listen, platform, lang, translate: editorT });
  return { host, invoke, listen, state };
}

function mountApp(host, props = {}) {
  const target = document.createElement("div");
  document.body.appendChild(target);
  const app = createDesktopApp({ host, target, clock: () => 1700000000000, ...props });
  opened.push(app);
  void app.start();
  return { target, app };
}

describe("desktop UI", () => {
  beforeAll(() => setLang("es"));
  afterEach(() => setLang("es"));

  it("opens a note passed on argv through the pending-open command", async () => {
    const { host, invoke, state } = makeDesktop({
      pending: ["/notas/argv.carpi"],
    });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    expect(state.openedPath).toBe("/notas/argv.carpi");
    expect(invoke).toHaveBeenCalledWith("document_open", { path: "/notas/argv.carpi" });
    expect(target.querySelector("input.title").value).toBe("Notas de prueba");
    expect(invoke.mock.calls.some(([cmd]) => cmd === "file_pick_open")).toBe(false);
  });

  it("saves the editor document with the expected file version", async () => {
    const { host, invoke, state } = makeDesktop({
      pending: ["/notas/argv.carpi"],
    });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    const saveButton = target.querySelector('button[title="Guardar (Ctrl+S)"]');
    await waitFor(() => saveButton && !saveButton.disabled, "enabled save button");
    saveButton.click();
    await waitFor(() => state.saved, "save command");
    expect(invoke).toHaveBeenCalledWith("document_prepare_save", {
      token: "tok-open",
      path: "/notas/argv.carpi",
      expectedVersion: sourceVersion,
    });
    expect(state.savedBody).toBeInstanceOf(Uint8Array);
    expect(state.savedBody.byteLength).toBeGreaterThan(0);
    expect(state.savedOptions).toEqual({ headers: { token: "tok-open" } });
  });

  it("shows the history panel when DesktopHost features.history is true", async () => {
    const { host, invoke } = makeDesktop({ fixture: "v3-history", pending: ["/notas/historial.carpi"] });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const historyButton = await waitFor(
      () => target.querySelector('button[title="Checkpoints guardados en la nota"]'),
      "history button",
    );
    expect(invoke).toHaveBeenCalledWith("history_status", { token: "tok-open" });
    historyButton.click();
    const panel = await waitFor(() => target.querySelector(".popover.history"), "history panel");
    expect(panel.textContent).toContain("Primera versión");
    expect(panel.textContent).toContain("actual");
  });

  it("renders the per-platform codec notice through the editor translator", async () => {
    const { host } = makeDesktop({
      fixture: "v4-media",
      pending: ["/notas/multimedia.carpi"],
      codecTable: {
        platform: "linux",
        webview: "WebKitGTK",
        modKey: "Control",
        video: { mp4: "unsupported", webm: "supported", mov: "supported", m4v: "supported", ogv: "unsupported" },
        audio: { opus: "unsupported", mp3: "supported", ogg: "supported", oga: "supported", wav: "supported", m4a: "supported", flac: "supported", aac: "supported" },
      },
    });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const notice = await waitFor(() => target.querySelector(".codec-notice"), "codec notice");
    expect(notice.textContent).toContain("Este video no se puede reproducir en WebKitGTK.");
    expect(target.textContent).toContain("Este audio no se puede reproducir en WebKitGTK.");
  });

  it("uses Ctrl on Linux for new/open shortcuts and ignores the other modifier", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", metaKey: true, bubbles: true }));
    await settle();
    expect(target.querySelector("input.title").value).toBe("Notas de prueba");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
    await waitFor(() => target.querySelector(".doc"), "blank editor");
    await waitFor(() => target.querySelector("input.title")?.value === "", "blank title");
    expect(invoke).toHaveBeenCalledWith("document_close", { token: "tok-open" });
  });

  it("uses Meta on macOS for menu actions and shortcuts", async () => {
    const { host, state } = makeDesktop({ platform: "macos", pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => state.handlers.has("menu-action"), "menu listener");
    state.handlers.get("menu-action")({ payload: "new" });
    await waitFor(() => target.querySelector("input.title")?.value === "", "new note from menu");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", metaKey: true, bubbles: true }));
    await waitFor(() => state.openedPath !== "/notas/argv.carpi", "open dialog");
    expect(state.openedPath).toBe("/notas/elegida.carpi");
  });

  it("asks with a red discard confirm before new/open/OS open-file and window close", async () => {
    const { host, invoke, state } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    doc.querySelector("p").textContent = "Cambio sin guardar";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "discard dialog");
    expect(dialog.querySelector("button.danger").textContent).toBe("Descartar");
    dialog.querySelector("button:not(.danger)").click();
    await settle();
    expect(target.querySelector("input.title").value).toBe("Notas de prueba");
    expect(invoke.mock.calls.some(([cmd]) => cmd === "document_close")).toBe(false);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
    const second = await waitFor(() => target.querySelector(".desktop-confirm"), "second discard dialog");
    second.querySelector("button.danger").click();
    await waitFor(() => target.querySelector("input.title")?.value === "", "new blank note");
    await waitFor(() => invoke.mock.calls.some(([cmd]) => cmd === "document_close"), "close command");

    const dirtyAgain = await waitFor(() => target.querySelector(".doc"), "blank editor");
    dirtyAgain.dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => state.handlers.has("open-file"), "open-file listener");
    state.handlers.get("open-file")({ payload: "/notas/evento.carpi" });
    const third = await waitFor(() => target.querySelector(".desktop-confirm"), "OS open-file discard dialog");
    third.querySelector("button:not(.danger)").click();
    await settle();
    expect(state.openedPath).toBe("/notas/argv.carpi");

    const beforeClose = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeClose);
    expect(beforeClose.defaultPrevented).toBe(true);
    void clean;
  });

  it("prompts on Ctrl+O before opening the dialog and discards only when confirmed", async () => {
    const { host, invoke, state } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    doc.querySelector("p").textContent = "Cambio";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true }));
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "open discard dialog");
    dialog.querySelector("button:not(.danger)").click();
    await settle();
    expect(invoke.mock.calls.some(([cmd]) => cmd === "file_pick_open")).toBe(false);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true }));
    const confirmed = await waitFor(() => target.querySelector(".desktop-confirm"), "second open discard dialog");
    confirmed.querySelector("button.danger").click();
    await waitFor(() => state.openedPath === "/notas/elegida.carpi", "picked note opened");
  });

  it("wires drafts to draft_save with a stable token per file path", async () => {
    const { host, invoke, state } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    doc.querySelector("p").textContent = "Borrador de escritorio";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    const call = await waitFor(
      () => invoke.mock.calls.find(([cmd]) => cmd === "draft_save"),
      "draft_save command",
    );
    const token = draftTokenFor("/notas/argv.carpi");
    expect(call[1].token).toBe(token);
    expect(call[1].token).not.toContain(String(process.pid));
    expect(call[1].draft).toContain("Borrador de escritorio");
  });

  it("sets the editor language from the system locale", () => {
    expect(applySystemLang({ language: "es-AR" })).toBe("es");
    expect(getLang()).toBe("es");
    expect(applySystemLang({ language: "en-US" })).toBe("en");
    expect(getLang()).toBe("en");
  });

  it("syncs set_locale with the UI language when the app starts", async () => {
    const { host, invoke } = makeDesktop({ lang: "en", pending: ["/notas/argv.carpi"] });
    mountApp(host);
    await waitFor(
      () => invoke.mock.calls.some(([cmd]) => cmd === "set_locale"),
      "set_locale command",
    );
    expect(invoke).toHaveBeenCalledWith("set_locale", { locale: "en" });
  });

  it("sends checkpoint asset descriptors without bytes for unchanged assets", async () => {
    const { host, invoke } = makeDesktop({
      fixture: "v3-images",
      pending: ["/notas/imagenes.carpi"],
    });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelectorAll(".nchip").length === 2, "image chips");
    await settle(40);
    const paragraph = await waitFor(() => doc.querySelector("p"), "note paragraph");
    paragraph.append(document.createTextNode(" editado"));
    paragraph.dispatchEvent(new Event("input", { bubbles: true }));
    const call = await waitFor(
      () => invoke.mock.calls.find(([cmd]) => cmd === "history_checkpoint"),
      "history_checkpoint command",
    );
    expect(call[1].assets).toEqual([
      { name: "01-foto.png", stagedName: "load-3-01-foto.png" },
      { name: "02-diagrama.jpg", stagedName: "load-4-02-diagrama.jpg" },
    ]);
    for (const asset of call[1].assets) expect("bytes" in asset).toBe(false);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "stage_asset")).toBe(false);
  });
  it("clears the pending draft when the user discards changes and reopening shows the file", async () => {
    const { host, invoke, state } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    doc.querySelector("p").textContent = "Cambio descartado";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    const token = draftTokenFor("/notas/argv.carpi");
    expect(state.drafts.has(token)).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "discard dialog");
    dialog.querySelector("button.danger").click();
    await waitFor(() => !state.drafts.has(token), "draft cleared on discard");
    expect(invoke).toHaveBeenCalledWith("draft_save", { token, draft: null });
    await waitFor(() => state.handlers.has("open-file"), "open-file handler");
    state.handlers.get("open-file")({ payload: "/notas/argv.carpi" });
    const reopened = await waitFor(() => {
      const paragraph = target.querySelector(".doc p");
      return paragraph?.textContent.includes("Hola desde capynote.") ? paragraph : null;
    }, "reopened paragraph");
    expect(reopened.textContent).toContain("Hola desde capynote.");
    expect(reopened.textContent).not.toContain("Cambio descartado");
  });

  it("uses unique untitled draft tokens so new, type, Save As, new gives an empty note", async () => {
    const { host, state } = makeDesktop();
    const { target } = mountApp(host);
    const doc = await waitFor(() => target.querySelector(".doc"), "blank editor");
    await waitFor(() => doc.querySelector("p"), "blank paragraph");
    doc.querySelector("p").textContent = "Contenido antes de guardar";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(state.drafts.size).toBeGreaterThan(0);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, shiftKey: true, bubbles: true }));
    await waitFor(() => state.saved, "Save As");
    expect(state.saved.path).toBe("/notas/guardada.carpi");
    await waitFor(() => state.drafts.size === 0, "saved draft cleared");
    await waitFor(
      () => !target.querySelector(".actions-bar")?.textContent.includes("guardando"),
      "save finished",
    );

    const newDocsBefore = state.calls.filter((call) => call.cmd === "document_new").length;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "n", ctrlKey: true, bubbles: true }));
    await waitFor(
      () => state.calls.filter((call) => call.cmd === "document_new").length > newDocsBefore,
      "new blank session",
    );
    const blank = await waitFor(() => {
      const next = target.querySelector(".doc p");
      return next && target.querySelector("input.title")?.value === "" ? next : null;
    }, "new blank note");
    await settle();
    expect(blank.textContent).not.toContain("Contenido antes de guardar");
  });

  it("discards the draft and clears dirty before closing on close-requested", async () => {
    const dirty = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(dirty.host);
    const doc = await waitFor(() => target.querySelector(".doc"), "dirty editor");
    await waitFor(() => doc.querySelector("p"), "dirty paragraph");
    doc.querySelector("p").textContent = "Cambio sin guardar";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    const token = draftTokenFor("/notas/argv.carpi");
    expect(dirty.state.drafts.has(token)).toBe(true);
    await waitFor(() => dirty.state.handlers.has("close-requested"), "close-requested handler");
    dirty.state.handlers.get("close-requested")({ payload: null });
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "close discard dialog");
    dialog.querySelector("button.danger").click();
    await waitFor(() => dirty.state.drafts.size === 0, "draft cleared on close");
    await waitFor(() => dirty.invoke.mock.calls.some(([cmd]) => cmd === "window_close"), "window closed");
    const draftClearIndex = dirty.invoke.mock.calls.findIndex(
      ([cmd, args]) => cmd === "draft_save" && args.draft === null,
    );
    const closeIndex = dirty.invoke.mock.calls.findIndex(([cmd]) => cmd === "window_close");
    expect(draftClearIndex).toBeGreaterThanOrEqual(0);
    expect(draftClearIndex).toBeLessThan(closeIndex);
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it("shows an available update, installs it and restarts when clean", async () => {
    const { host, invoke } = makeDesktop({
      pending: ["/notas/argv.carpi"],
      updateInfo: {
        enabled: true,
        canInstall: true,
        current: "0.1.0",
        latest: "0.2.0",
        available: true,
        notes: "Novedades",
        url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
      },
    });
    const { target } = mountApp(host, { updateCheckDelayMs: 0, updateCheckIntervalMs: 60_000 });
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const banner = await waitFor(() => {
      const element = target.querySelector(".app-update");
      return element && !element.hidden ? element : null;
    }, "update banner");
    expect(banner.textContent).toContain("Nueva versión 0.2.0 disponible");
    const updateButton = [...banner.querySelectorAll("button")].find((button) => button.textContent === "Actualizar");
    expect(updateButton).toBeTruthy();
    updateButton.click();
    expect(banner.textContent).toContain("Instalando actualización…");
    const restartButton = await waitFor(
      () => [...banner.querySelectorAll("button")].find((button) => button.textContent === "Reiniciar"),
      "restart button",
    );
    expect(banner.textContent).toContain("Versión 0.2.0 instalada");
    expect(invoke).toHaveBeenCalledWith("update_install");
    restartButton.click();
    await waitFor(() => invoke.mock.calls.some(([cmd]) => cmd === "app_restart"), "restart command");
    expect(target.querySelector(".doc")).toBeNull();
  });

  it("asks before discarding dirty changes when restarting into the installed version", async () => {
    const { host, invoke } = makeDesktop({
      pending: ["/notas/argv.carpi"],
      updateInfo: {
        enabled: true,
        canInstall: true,
        current: "0.1.0",
        latest: "0.2.0",
        available: true,
        notes: "",
        url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
      },
    });
    const { target } = mountApp(host, { updateCheckDelayMs: 0, updateCheckIntervalMs: 60_000 });
    const doc = await waitFor(() => target.querySelector(".doc"), "editor mount");
    await waitFor(() => doc.querySelector("p"), "note paragraph");
    const paragraph = doc.querySelector("p");
    paragraph.textContent = "Cambio sin guardar";
    paragraph.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const banner = await waitFor(() => {
      const element = target.querySelector(".app-update");
      return element && !element.hidden ? element : null;
    }, "update banner");
    const updateButton = [...banner.querySelectorAll("button")].find((button) => button.textContent === "Actualizar");
    updateButton.click();
    const restartButton = await waitFor(
      () => [...banner.querySelectorAll("button")].find((button) => button.textContent === "Reiniciar"),
      "restart button",
    );
    restartButton.click();
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "discard dialog");
    expect(invoke.mock.calls.some(([cmd]) => cmd === "app_restart")).toBe(false);
    dialog.querySelector("button:not(.danger)").click();
    await settle();
    expect(invoke.mock.calls.some(([cmd]) => cmd === "app_restart")).toBe(false);
    restartButton.click();
    const second = await waitFor(() => target.querySelector(".desktop-confirm"), "second discard dialog");
    second.querySelector("button.danger").click();
    await waitFor(() => invoke.mock.calls.some(([cmd]) => cmd === "app_restart"), "restart command");
    expect(target.querySelector(".doc")).toBeNull();
  });

  it("offers a download link when the platform cannot self-update", async () => {
    const { host, invoke } = makeDesktop({
      pending: ["/notas/argv.carpi"],
      platform: "macos",
      updateInfo: {
        enabled: true,
        canInstall: false,
        current: "0.1.0",
        latest: "0.2.0",
        available: true,
        notes: "",
        url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
      },
    });
    const { target } = mountApp(host, { updateCheckDelayMs: 0, updateCheckIntervalMs: 60_000 });
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const banner = await waitFor(() => {
      const element = target.querySelector(".app-update");
      return element && !element.hidden ? element : null;
    }, "update banner");
    expect(banner.textContent).toContain("Nueva versión 0.2.0 disponible");
    const download = [...banner.querySelectorAll("button")].find((button) => button.textContent === "Descargar");
    expect(download).toBeTruthy();
    expect(banner.textContent).not.toContain("Actualizar");
    download.click();
    await waitFor(() => invoke.mock.calls.some(([cmd]) => cmd === "open_url"), "open_url");
    expect(invoke).toHaveBeenCalledWith("open_url", {
      url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
    });
  });

  it("looks for updates from Preferences and installs the one it finds", async () => {
    const updateInfo = { enabled: true, canInstall: true, current: "0.1.0", latest: "0.1.0", available: false, notes: "", url: "" };
    const { host, invoke, state } = makeDesktop({ pending: ["/notas/argv.carpi"], updateInfo });
    const { target } = mountApp(host, { updateCheckDelayMs: 60_000 });
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    target.querySelector('button[aria-label^="Preferencias"], button[title^="Preferencias"]').click();
    const button = () => document.querySelector("#cn-pref-updates");
    await waitFor(button, "updates row");
    button().click();
    await waitFor(() => document.body.textContent.includes("Tienes la última versión (0.1.0)."), "latest version");
    expect(target.querySelector(".app-update").hidden).toBe(true);

    state.updateInfo = { ...updateInfo, latest: "0.2.0", available: true };
    button().click();
    await waitFor(() => button().textContent === "Actualizar", "update found");
    button().click();
    await waitFor(() => target.querySelector(".app-update").textContent.includes("Versión 0.2.0 instalada"), "installed");
    expect(button()).toBeNull();
    expect(invoke).toHaveBeenCalledWith("update_install");
  });

  it("dismisses the update banner with the close button", async () => {
    const { host } = makeDesktop({
      pending: ["/notas/argv.carpi"],
      updateInfo: {
        enabled: true,
        canInstall: true,
        current: "0.1.0",
        latest: "0.2.0",
        available: true,
        notes: "",
        url: "",
      },
    });
    const { target } = mountApp(host, { updateCheckDelayMs: 0, updateCheckIntervalMs: 60_000 });
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const banner = await waitFor(() => {
      const element = target.querySelector(".app-update");
      return element && !element.hidden ? element : null;
    }, "update banner");
    const close = banner.querySelector('button[aria-label="Cerrar aviso"]');
    expect(close).toBeTruthy();
    expect(close.querySelector("svg.icon")).toBeTruthy();
    close.click();
    expect(banner.hidden).toBe(true);
  });

  it("closes a notice with its button and shows the next one", async () => {
    const { host } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target, app } = mountApp(host);
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    const bar = target.querySelector(".app-notice");
    app.notify("No hay nada que copiar");
    expect(bar.hidden).toBe(false);
    const close = bar.querySelector('button[aria-label="Cerrar aviso"]');
    expect(close.querySelector("svg.icon")).toBeTruthy();
    close.click();
    expect(bar.hidden).toBe(true);
    app.notify("No hay tablas visibles");
    expect(bar.hidden).toBe(false);
    expect(bar.querySelector('[role="status"]').textContent).toBe("No hay tablas visibles");
  });

  it("clears update check timers on dispose", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target, app } = mountApp(host, { updateCheckDelayMs: 40, updateCheckIntervalMs: 20 });
    await waitFor(() => target.querySelector(".doc"), "editor mount");
    // On a slow computer the first check may already have run; what matters is that none follows.
    const checks = () => invoke.mock.calls.filter(([cmd]) => cmd === "update_check").length;
    app.dispose();
    const before = checks();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(checks()).toBe(before);
  });

  it("guards window close with close-requested and closes directly only when clean or discarded", async () => {
    const clean = makeDesktop({ pending: ["/notas/argv.carpi"] });
    mountApp(clean.host);
    await waitFor(() => clean.state.handlers.has("close-requested"), "clean close handler");
    clean.state.handlers.get("close-requested")({ payload: null });
    await waitFor(() => clean.invoke.mock.calls.some(([cmd]) => cmd === "window_close"), "clean close");

    const dirty = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(dirty.host);
    const doc = await waitFor(() => target.querySelector(".doc"), "dirty editor");
    await waitFor(() => doc.querySelector("p"), "dirty paragraph");
    doc.querySelector("p").textContent = "Cambio sin guardar";
    doc.querySelector("p").dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => dirty.state.handlers.has("close-requested"), "dirty close handler");
    dirty.state.handlers.get("close-requested")({ payload: null });
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "close discard dialog");
    dialog.querySelector("button:not(.danger)").click();
    await settle();
    expect(dirty.invoke.mock.calls.some(([cmd]) => cmd === "window_close")).toBe(false);
    dirty.state.handlers.get("close-requested")({ payload: null });
    const second = await waitFor(() => target.querySelector(".desktop-confirm"), "second close dialog");
    second.querySelector("button.danger").click();
    await waitFor(() => dirty.invoke.mock.calls.some(([cmd]) => cmd === "window_close"), "confirmed close");
  });

});

describe("desktop preferences", () => {
  afterEach(() => setLang("es"));

  it("starts in the stored language, in the editor and in the native menus", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"], preferences: '{"language":"en"}' });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector('button[title="Save (Ctrl+S)"]'), "English editor");
    expect(getLang()).toBe("en");
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "set_locale").at(-1)[1]).toEqual({ locale: "en" });
  });

  it("changes the language of the editor, the menus and the update notice, and stores it", async () => {
    const { host, invoke, state } = makeDesktop({
      pending: ["/notas/argv.carpi"],
      updateInfo: { enabled: true, available: true, latest: "9.0.0", canInstall: true },
    });
    const { target } = mountApp(host, { updateCheckDelayMs: 0 });
    await waitFor(() => target.querySelector(".app-update-actions button")?.textContent === "Actualizar", "update notice");
    const doc = target.querySelector(".doc");
    (await waitFor(() => target.querySelector('button[title="Preferencias"]'), "preferences button")).click();
    const select = await waitFor(() => target.querySelector('[role="dialog"] select'), "dialog");
    select.value = "en";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => target.querySelector(".app-update-actions button").textContent === "Update", "English notice");
    expect(target.querySelector(".doc")).toBe(doc);
    await waitFor(() => state.preferences, "stored preferences");
    expect(JSON.parse(state.preferences)).toEqual({ language: "en" });
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "set_locale").at(-1)[1]).toEqual({ locale: "en" });
    invoke.mockClear();
    await host.pickFile({ mode: "open" });
    expect(invoke).toHaveBeenCalledWith("file_pick_open", { locale: "en" });
  });

  it("opens the note with the system language when the preferences cannot be read", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const original = invoke.getMockImplementation();
    invoke.mockImplementation(async (cmd, ...rest) => {
      if (cmd === "preferences_read") throw new Error("sin permiso");
      return original(cmd, ...rest);
    });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector('button[title="Guardar (Ctrl+S)"]'), "editor");
  });

  it("does not run the app shortcuts while the dialog is open", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"] });
    const { target } = mountApp(host);
    (await waitFor(() => target.querySelector('button[title="Preferencias"]'), "preferences button")).click();
    const dialog = await waitFor(() => target.querySelector('[role="dialog"]'), "dialog");
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true }));
    await settle();
    expect(invoke.mock.calls.some(([cmd]) => cmd === "file_pick_open")).toBe(false);
  });
});

describe("desktop shortcuts", () => {
  const press = (key, code, extra = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key, code, ctrlKey: true, bubbles: true, cancelable: true, ...extra }));

  it("opens a note with the remapped combination", async () => {
    const { host, invoke } = makeDesktop({ pending: ["/notas/argv.carpi"], preferences: '{"shortcuts":{"open":"Mod+Shift+O"}}' });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc p"), "editor");
    const picks = () => invoke.mock.calls.filter(([cmd]) => cmd === "file_pick_open").length;
    press("o", "KeyO");
    await settle();
    expect(picks()).toBe(0);
    press("O", "KeyO", { shiftKey: true });
    await settle();
    expect(picks()).toBe(1);
  });

  it("accepts a function key for an action of the app", async () => {
    const { host } = makeDesktop({ pending: ["/notas/argv.carpi"], preferences: '{"shortcuts":{"new":"F7"}}' });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc p"), "editor");
    press("F7", "F7", { ctrlKey: false });
    await waitFor(() => target.querySelector("input.title")?.value === "", "new note");
  });

  it("gives the macOS menu the current combinations, now and after a change", async () => {
    const { host, invoke } = makeDesktop({ platform: "macos", pending: ["/notas/argv.carpi"], preferences: '{"shortcuts":{"new":""}}' });
    const { target } = mountApp(host);
    await waitFor(() => target.querySelector(".doc p"), "editor");
    const last = () => invoke.mock.calls.filter(([cmd]) => cmd === "set_locale").at(-1)[1];
    expect(last()).toEqual({ locale: "es", accelerators: { new: null, open: "CmdOrCtrl+O", save: "CmdOrCtrl+S", "save-as": "CmdOrCtrl+Shift+S" } });
    await host.preferences.set("shortcuts", { save: "Mod+Alt+S" });
    await settle();
    expect(last().accelerators).toMatchObject({ new: "CmdOrCtrl+N", save: "CmdOrCtrl+Alt+S" });
  });
});


describe("window title bar", () => {
  const bar = (target) => target.querySelector(".title-bar");
  const button = (target, label) => bar(target).querySelector(`button[aria-label="${label}"]`);
  const called = (invoke, name) => invoke.mock.calls.filter(([cmd]) => cmd === name).length;
  const edit = (target) => {
    const p = target.querySelector(".doc p");
    p.textContent = "Cambio sin guardar";
    p.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const open = async (options = {}) => {
    const desktop = makeDesktop({ pending: ["/notas/lista.carpi"], ...options });
    const { target, app } = mountApp(desktop.host);
    await waitFor(() => target.querySelector(".doc p"), "editor");
    return { ...desktop, target, app };
  };

  it("shows the name of the open note, follows Save as and a new note", async () => {
    const { target, app } = await open();
    const name = () => bar(target).querySelector(".title-bar-name").textContent;
    expect(name()).toBe("lista");
    await app.runMenuAction("save-as");
    await waitFor(() => name() === "guardada", "new name");
    await app.newDocument();
    await waitFor(() => name() === "Nota sin guardar", "blank name");
  });

  it("marks unsaved changes until they are saved", async () => {
    const { target, app } = await open();
    const mark = () => bar(target).querySelector(".title-bar-dirty");
    expect(mark().hidden).toBe(true);
    edit(target);
    await waitFor(() => !mark().hidden, "dirty mark");
    expect(mark().getAttribute("aria-label")).toBe("Cambios sin guardar");
    await app.runMenuAction("save");
    await waitFor(() => mark().hidden, "clean mark");
  });

  it("minimizes, maximizes and drags the window", async () => {
    const { target, invoke } = await open();
    button(target, "Minimizar").click();
    button(target, "Maximizar").click();
    expect(called(invoke, "window_minimize")).toBe(1);
    expect(called(invoke, "window_toggle_maximize")).toBe(1);

    const press = (el, detail, more = {}) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail, ...more }));
    const name = bar(target).querySelector(".title-bar-name");
    const move = (clientX, buttons = 1) => window.dispatchEvent(new MouseEvent("mousemove", { clientX, buttons }));
    press(name, 1);
    move(2);
    expect(called(invoke, "window_drag")).toBe(0);
    move(8);
    move(16);
    expect(called(invoke, "window_drag")).toBe(1);
    press(name, 1);
    move(8, 0);
    move(16);
    press(name, 1);
    press(name, 2);
    move(16);
    expect(called(invoke, "window_drag")).toBe(1);
    expect(called(invoke, "window_toggle_maximize")).toBe(2);
    press(name, 1, { button: 2 });
    press(button(target, "Minimizar"), 1);
    move(30);
    expect(called(invoke, "window_drag")).toBe(1);
  });

  it("closes through the same confirmation as the system", async () => {
    const { target, invoke } = await open();
    edit(target);
    button(target, "Cerrar ventana").click();
    const dialog = await waitFor(() => target.querySelector(".desktop-confirm"), "dialog");
    expect(called(invoke, "window_close")).toBe(0);
    dialog.querySelector("button.danger").click();
    await waitFor(() => called(invoke, "window_close") === 1, "closed");
  });

  it("follows the state of the window", async () => {
    const { target, state } = await open();
    await waitFor(() => state.handlers.has("window-state"), "listener");
    state.handlers.get("window-state")({ payload: { maximized: true, fullscreen: false } });
    expect(button(target, "Restaurar ventana")).toBeTruthy();
    expect(button(target, "Maximizar")).toBeNull();
    state.handlers.get("window-state")({ payload: { maximized: false, fullscreen: true } });
    expect(button(target, "Maximizar")).toBeTruthy();
    expect(bar(target).dataset.fullscreen).toBe("true");
  });

  it("leaves the buttons of macOS to the system", async () => {
    const { target } = await open({ platform: "macos" });
    expect(bar(target).dataset.platform).toBe("macos");
    expect(bar(target).querySelectorAll("button")).toHaveLength(0);
    expect(bar(target).querySelector(".title-bar-name").textContent).toBe("lista");
  });

  it("translates its labels when the language changes", async () => {
    const { target, host } = await open();
    await host.preferences.set("language", "en");
    await waitFor(() => button(target, "Minimize"), "English label");
    expect(button(target, "Close window")).toBeTruthy();
  });

  it("stops listening when the app closes", async () => {
    const { app, state } = await open();
    await waitFor(() => state.handlers.has("window-state"), "listener");
    app.dispose();
    await settle();
    expect(state.handlers.has("window-state")).toBe(false);
  });
});
