import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "carpinote-editor";
import {
  createDesktopHost,
  rgbaToPng,
  draftTokenFor,
  mediaNotice,
  mediaSupport,
} from "@/desktopHost.ts";

beforeEach(() => setLang("en"));
afterEach(() => setLang("es"));

function bytesOf(value) {
  if (value instanceof Uint8Array) return Array.from(value);
  if (value instanceof ArrayBuffer) return Array.from(new Uint8Array(value));
  return value;
}

function makeHost(overrides = {}) {
  const { openPath = "/notas/una.carpi", ...hostOptions } = overrides;
  let preparedPath = openPath;
  const invoke = vi.fn(async (cmd, args, options) => {
    switch (cmd) {
      case "document_new":
        return { token: "doc-1" };
      case "document_open":
        return {
          token: "doc-open",
          path: openPath,
          name: openPath.split("/").pop(),
          sizeBytes: 4,
          version: { mtimeMs: 10, hash: "a".repeat(40) },
          historyError: null,
        };
      case "document_bytes":
        return new Uint8Array([1, 2, 3, 4]).buffer;
      case "document_prepare_save":
        preparedPath = args.path;
        return { path: args.path };
      case "document_save_bytes":
        return { path: preparedPath, version: { mtimeMs: 11, hash: "b".repeat(40) } };
      case "file_pick_open":
        return openPath;
      case "file_pick_save":
        return "/notas/nueva.carpi";
      case "stage_asset":
        return { stagedName: "00000001-foto.png", sizeBytes: 2 };
      case "read_staged_asset":
        return new Uint8Array([9, 8, 7]);
      case "history_status":
        return { current: "c1", undo: null, redo: null, total: 1, commits: [{ id: "c1", message: "Uno", time: 1, trailers: [] }] };
      case "history_checkpoint":
        return { current: "c2", undo: "c1", redo: null, total: 2, commits: [] };
      case "history_jump":
        return { markdown: "# Uno\n", docJson: "{}", meta: "{}", title: "Uno", sourceVersion: 3, assets: [] };
      case "history_export":
        return new Uint8Array([5, 6]).buffer;
      case "draft_read":
        return "{\"doc\":1}";
      case "draft_asset_read":
        return new Uint8Array([7, 8]).buffer;
      case "codec_table":
        return {
          platform: "windows",
          webview: "WebView2",
          modKey: "Control",
          video: { mp4: "supported", ogv: "unsupported", webm: "supported" },
          audio: { opus: "supported" },
        };
      case "take_pending_open":
        return [];
      case "update_check":
        return {
          enabled: true,
          canInstall: true,
          current: "0.1.0",
          latest: "0.2.0",
          available: true,
          notes: "Novedades",
          url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
        };
      case "update_install":
        return { version: "0.2.0" };
      case "app_restart":
        return undefined;
      default:
        return undefined;
    }
  });
  const listen = vi.fn(async () => () => {});
  const host = createDesktopHost({ invoke, listen, platform: "windows", ...hostOptions });
  return { host, invoke, listen };
}

describe("DesktopHost contract", () => {
  it("exposes features.history and the platform modifier", () => {
    const { host } = makeHost();
    expect(host.features.history).toBe(true);
    expect(host.modKey).toBe("Control");
    expect(host.actions).toEqual([]);
    const mac = createDesktopHost({ invoke: vi.fn(), listen: vi.fn(), platform: "macos" });
    expect(mac.modKey).toBe("Meta");
    expect(mac.t("Este audio no se puede reproducir en {webview}.", { webview: "WKWebView" })).toBe(
      "This audio cannot be played in WKWebView.",
    );
  });

  it("opens a file by path with bytes and version, and by dialog when path is omitted", async () => {
    const { host, invoke } = makeHost();
    const opened = await host.openFile("/notas/una.carpi");
    expect(opened.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(opened.bytes)).toEqual([1, 2, 3, 4]);
    expect(opened.version).toEqual({ mtimeMs: 10, hash: "a".repeat(40) });
    expect(invoke).toHaveBeenCalledWith("document_open", { path: "/notas/una.carpi" });
    expect(invoke).toHaveBeenCalledWith("document_bytes", { token: "doc-open" });

    const picked = await host.openFile();
    expect(picked.name).toBe("una.carpi");
    expect(invoke).toHaveBeenCalledWith("file_pick_open", { locale: "es" });
  });

  it("saves bytes as a raw body with the session token header and expected version", async () => {
    const { host, invoke } = makeHost();
    await host.openFile("/notas/una.carpi");
    const bytes = new Uint8Array([1, 2]);
    const saved = await host.saveFile({ path: "/notas/una.carpi", bytes });
    expect(invoke).toHaveBeenCalledWith("document_prepare_save", {
      token: "doc-open",
      path: "/notas/una.carpi",
      expectedVersion: { mtimeMs: 10, hash: "a".repeat(40) },
    });
    const saveCall = invoke.mock.calls.find(([cmd]) => cmd === "document_save_bytes");
    expect(saveCall[1]).toBeInstanceOf(Uint8Array);
    expect(Array.from(saveCall[1])).toEqual([1, 2]);
    expect(saveCall[2]).toEqual({ headers: { token: "doc-open" } });
    expect(saved.version.mtimeMs).toBe(11);
    expect(saved.path).toBe("/notas/una.carpi");
  });

  it("asks for a save path when none is given and returns null on cancel", async () => {
    const { host, invoke } = makeHost();
    await host.newFile();
    const saved = await host.saveFile({ bytes: new Uint8Array([1]) });
    expect(invoke).toHaveBeenCalledWith("file_pick_save", { suggestedName: null, locale: "es" });
    expect(saved.path).toBe("/notas/nueva.carpi");
    const cancelledInvoke = vi.fn(async (cmd) => (cmd === "file_pick_save" ? null : undefined));
    const cancelled = createDesktopHost({ invoke: cancelledInvoke, listen: vi.fn(), platform: "windows" });
    expect(await cancelled.saveFile({ bytes: new Uint8Array([1]) })).toEqual({ cancelled: true });
  });

  it("stages and reads assets as raw binary with an escaped name header", async () => {
    const { host, invoke } = makeHost();
    const staged = await host.stageAsset("mi foto ñ.png", new Uint8Array([1, 2]));
    expect(staged).toEqual({ stagedName: "00000001-foto.png", sizeBytes: 2 });
    const stageCall = invoke.mock.calls.find(([cmd]) => cmd === "stage_asset");
    expect(stageCall[2]).toEqual({ headers: { token: "doc-1", name: "mi%20foto%20%C3%B1.png" } });
    expect(stageCall[1]).toBeInstanceOf(Uint8Array);
    const asset = await host.readAsset("00000001-foto.png");
    expect(Array.from(asset)).toEqual([9, 8, 7]);
    expect(invoke).toHaveBeenCalledWith("read_staged_asset", { token: "doc-1", name: "00000001-foto.png" });
  });

  it("writes clipboard images as raw bytes", async () => {
    const { host, invoke } = makeHost();
    await host.clipboard.writeImage(new Uint8Array([137, 80, 78, 71]));
    const call = invoke.mock.calls.find(([cmd]) => cmd === "clipboard_write_image");
    expect(Array.from(call[1])).toEqual([137, 80, 78, 71]);
    expect(call[2]).toBeUndefined();
  });

  it("stages pasted blobs as raw bytes", async () => {
    const { host, invoke } = makeHost();
    await host.bytes.stageAsset({ name: "clipboard.png", blob: new Blob([new Uint8Array([7, 8])], { type: "image/png" }) });
    const call = invoke.mock.calls.find(([cmd]) => cmd === "stage_asset");
    expect(Array.from(call[1])).toEqual([7, 8]);
    expect(call[2].headers.name).toBe("clipboard.png");
  });

  it("writes clipboard images given as a Blob or a pending Blob", async () => {
    const { host, invoke } = makeHost();
    expect(host.features.clipboardImageWrite).toBe(true);
    const png = new Blob([new Uint8Array([137, 80])], { type: "image/png" });
    for (const image of [png, Promise.resolve(png)]) {
      invoke.mockClear();
      await host.system.clipboard.writeImage(image);
      const call = invoke.mock.calls.find(([cmd]) => cmd === "clipboard_write_image");
      expect(Array.from(call[1])).toEqual([137, 80]);
    }
    await expect(host.system.clipboard.writeImage(Promise.reject(new Error("sin imagen")))).rejects.toThrow("sin imagen");
  });

  it("reads clipboard images as PNG, null when empty, and rejects malformed bodies", async () => {
    const hostFor = (body) => createDesktopHost({ invoke: vi.fn(async () => body), listen: vi.fn(), platform: "linux" });
    expect(await hostFor(new ArrayBuffer(0)).system.clipboard.readImage()).toBeNull();

    const body = new Uint8Array([1, 0, 0, 0, 2, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const put = vi.fn();
    const canvas = {
      getContext: () => ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: put,
      }),
      toBlob: (resolve) => resolve(new Blob(["png"], { type: "image/png" })),
    };
    const blob = await rgbaToPng(body, { createElement: () => canvas });
    expect(blob.type).toBe("image/png");
    expect([canvas.width, canvas.height]).toEqual([1, 2]);
    expect(Array.from(put.mock.calls[0][0].data)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);

    for (const bad of [new Uint8Array(4), new Uint8Array(8), body.subarray(0, 12), new Uint8Array([255, 255, 255, 255, 255, 255, 255, 255, 1])]) {
      await expect(hostFor(bad).system.clipboard.readImage()).rejects.toThrow("is not valid");
    }
  });

  it("reads clipboard text through clipboard_read_text", async () => {
    const invoke = vi.fn(async (cmd) => (cmd === "clipboard_read_text" ? "texto pegado" : undefined));
    const host = createDesktopHost({ invoke, listen: vi.fn(), platform: "windows" });
    expect(await host.system.clipboard.readText()).toBe("texto pegado");
    expect(invoke).toHaveBeenCalledWith("clipboard_read_text");

    const nonString = createDesktopHost({
      invoke: vi.fn(async () => ({ unexpected: true })),
      listen: vi.fn(),
      platform: "windows",
    });
    expect(await nonString.system.clipboard.readText()).toBe("");
  });

  it("wires history.* to history_status/checkpoint/jump/export", async () => {
    const { host, invoke } = makeHost();
    await host.openFile("/notas/una.carpi");
    const status = await host.history.status();
    expect(status.total).toBe(1);
    expect(invoke).toHaveBeenCalledWith("history_status", { token: "doc-open" });

    const files = {
      markdown: "# Uno\n",
      docJson: "{\"version\":3}",
      title: "Uno",
      assets: [{ name: "01-foto.png", stagedName: "00000001-foto.png" }],
    };
    const next = await host.history.checkpoint(files, "Editar", 1_700_000_000_000);
    expect(next.current).toBe("c2");
    expect(invoke).toHaveBeenCalledWith("history_checkpoint", {
      token: "doc-open",
      message: "Editar",
      clockMs: 1_700_000_000_000,
      markdown: "# Uno\n",
      docJson: "{\"version\":3}",
      title: "Uno",
      assets: [{ name: "01-foto.png", stagedName: "00000001-foto.png" }],
    });

    const trailers = [{ key: "Asset", value: "chip-1" }];
    await host.history.checkpoint({ markdown: "", trailers });
    expect(invoke).toHaveBeenLastCalledWith("history_checkpoint", expect.objectContaining({ trailers }));
    await host.history.readDoc("c1");
    expect(invoke).toHaveBeenLastCalledWith("history_read_doc", { token: "doc-open", id: "c1" });
    await host.history.stageAssets("c1", ["01-foto.png"]);
    expect(invoke).toHaveBeenLastCalledWith("history_stage_assets", { token: "doc-open", id: "c1", names: ["01-foto.png"] });

    const jumped = await host.history.jump("c1");
    expect(jumped.markdown).toBe("# Uno\n");
    expect(invoke).toHaveBeenCalledWith("history_jump", { token: "doc-open", id: "c1" });

    const exported = await host.history.export();
    expect(exported).toBeInstanceOf(Uint8Array);
    expect(Array.from(exported)).toEqual([5, 6]);
    expect(invoke).toHaveBeenCalledWith("history_export", { token: "doc-open" });

    const emptyInvoke = vi.fn(async (cmd) => (cmd === "document_new" ? { token: "t" } : new Uint8Array(0).buffer));
    const empty = createDesktopHost({ invoke: emptyInvoke, listen: vi.fn(), platform: "windows" });
    expect(await empty.history.export()).toBeNull();
  });

  it("saves and loads drafts through a stable token per file path, not the session pid token", async () => {
    const { host, invoke } = makeHost();
    await host.openFile("/notas/una.carpi");
    const token = draftTokenFor("/notas/una.carpi");
    expect(token).toMatch(/^draft-[0-9a-f]{16}$/);
    await host.drafts.write("{\"doc\":1}");
    expect(invoke).toHaveBeenCalledWith("draft_save", { token, draft: "{\"doc\":1}" });
    expect(await host.drafts.read()).toBe("{\"doc\":1}");
    expect(invoke).toHaveBeenCalledWith("draft_read", { token });
    await host.draft.save(null);
    expect(invoke).toHaveBeenCalledWith("draft_save", { token, draft: null });

    const second = makeHost();
    await second.host.openFile("/notas/una.carpi");
    await second.host.drafts.write("x");
    expect(second.invoke).toHaveBeenCalledWith("draft_save", { token, draft: "x" });
    expect(token).not.toContain(String(process.pid));

    const other = makeHost({ openPath: "/notas/otra.carpi" });
    await other.host.openFile("/notas/otra.carpi");
    await other.host.drafts.write("y");
    const otherToken = draftTokenFor("/notas/otra.carpi");
    expect(otherToken).not.toBe(token);
    expect(other.invoke).toHaveBeenCalledWith("draft_save", { token: otherToken, draft: "y" });
  });

  it("keys untitled drafts per editor instance and clears the old draft on Save As", async () => {
    const { host, invoke } = makeHost();
    await host.drafts.write("{\"untitled\":1}");
    const firstDraftSave = invoke.mock.calls.find(([cmd]) => cmd === "draft_save");
    const untitledToken = firstDraftSave[1].token;
    expect(untitledToken).toMatch(/^draft-u-/);

    await host.saveFile({ path: "/notas/otra.carpi", bytes: new Uint8Array([1]) });
    expect(invoke).toHaveBeenCalledWith("draft_save", { token: untitledToken, draft: null });
    await host.drafts.write("{\"guardada\":1}");
    expect(invoke).toHaveBeenCalledWith("draft_save", {
      token: draftTokenFor("/notas/otra.carpi"),
      draft: "{\"guardada\":1}",
    });

    await host.newFile();
    await host.drafts.write("{\"nueva\":1}");
    const draftSaves = invoke.mock.calls.filter(([cmd]) => cmd === "draft_save");
    const newest = draftSaves.at(-1)[1];
    expect(newest.token).not.toBe(untitledToken);
    expect(newest.token).not.toBe(draftTokenFor("/notas/otra.carpi"));
  });

  it("persists staged draft assets before the snapshot and restores them into a new session", async () => {
    const { host, invoke } = makeHost();
    await host.openFile("/notas/una.carpi");
    await host.drafts.write("{\"snapshot\":1}", [{ key: "staged-1-foto.png", name: "foto.png" }]);
    const assetSaveIndex = invoke.mock.calls.findIndex(([cmd]) => cmd === "draft_asset_save");
    const draftSaveIndex = invoke.mock.calls.findIndex(([cmd]) => cmd === "draft_save");
    expect(assetSaveIndex).toBeGreaterThanOrEqual(0);
    expect(draftSaveIndex).toBeGreaterThan(assetSaveIndex);
    const assetCall = invoke.mock.calls[assetSaveIndex];
    expect(assetCall[1]).toBeInstanceOf(Uint8Array);
    expect(assetCall[2]).toEqual({ headers: { token: draftTokenFor("/notas/una.carpi"), name: "staged-1-foto.png" } });

    const restored = await host.drafts.restoreAsset({ key: "staged-1-foto.png", name: "foto.png" });
    expect(restored.stagedName).toBe("00000001-foto.png");
    expect(invoke).toHaveBeenCalledWith("draft_asset_read", {
      token: draftTokenFor("/notas/una.carpi"),
      name: "staged-1-foto.png",
    });
  });

  it("stages restored draft assets under a safe name derived from name instead of the hex key", async () => {
    const { host, invoke } = makeHost();
    await host.openFile("/notas/una.carpi");
    await host.drafts.restoreAsset({ key: "00000001-foto.png", name: "foto.png" });
    await host.drafts.restoreAsset({ key: "00000002-foto.png", name: "foto.png" });
    await host.drafts.restoreAsset({ key: "00000003-foto.png", name: "a:b?.png" });
    const stageNames = invoke.mock.calls
      .filter(([cmd]) => cmd === "stage_asset")
      .map(([, , options]) => decodeURIComponent(options.headers.name));
    expect(stageNames).toEqual(["foto.png", "foto.png", "a_b_.png"]);
  });

  it("opens URLs through the host open_url command", async () => {
    const { host, invoke } = makeHost();
    await host.system.openUrl("https://example.com");
    expect(invoke).toHaveBeenCalledWith("open_url", { url: "https://example.com" });
  });

  it("trims allowed links and never sends unsafe ones to open_url", async () => {
    const { host, invoke } = makeHost();
    for (const url of ["http://example.com/a", "mailto:ana@example.com", "  https://example.com  "]) await host.system.openUrl(url);
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://exa\nmple.com", "nota", ""]) await host.system.openUrl(url);
    const opened = invoke.mock.calls.filter(([cmd]) => cmd === "open_url").map(([, args]) => args.url);
    expect(opened).toEqual(["http://example.com/a", "mailto:ana@example.com", "https://example.com"]);
  });

  it("exports a new note that was never saved", async () => {
    const { host, invoke } = makeHost();
    await host.newFile();
    const assets = [{ stagedName: "00000001-foto.png", exportName: "01-foto.png" }];
    await host.system.copyAsExport({ title: "Plan", markdown: "![a](x/01-foto.png)", assetPrefix: "x/", assets });
    expect(invoke).toHaveBeenLastCalledWith("note_copy_export", {
      token: "doc-1",
      request: { name: expect.stringMatching(/^Plan \d{8}-\d{6}$/), markdown: "![a](x/01-foto.png)", assetPrefix: "x/", assets },
    });
  });

  it("saves an exported file through the Rust dialog and prints", async () => {
    const { host, invoke } = makeHost();
    const bytes = new Uint8Array([1, 2]);
    await host.system.saveExport({ name: "reunión.zip", type: "application/zip", bytes });
    const [command, body, options] = invoke.mock.lastCall;
    expect([command, [...new Uint8Array(body)]]).toEqual(["note_save_export", [1, 2]]);
    expect(options.headers).toEqual({ name: "reuni%C3%B3n.zip", locale: "es" });
    await host.system.print();
    expect(invoke.mock.lastCall[0]).toBe("note_print");
  });

  it("lists the fonts of the computer", async () => {
    const { host, invoke } = makeHost();
    await host.system.listFonts();
    expect(invoke).toHaveBeenCalledWith("system_fonts");
  });

  it("deletes the exported copies", async () => {
    const { host, invoke } = makeHost();
    await host.system.clearExports();
    expect(invoke).toHaveBeenCalledWith("exports_clear");
  });

  it("changes the app icon only where the system allows it", async () => {
    for (const platform of ["linux", "windows"]) {
      const { host, invoke } = makeHost({ platform });
      expect(host.system.hasIconChoice).toBe(true);
      await host.setAppIcon("sheetLight");
      expect(invoke).toHaveBeenCalledWith("app_icon_set", { icon: "sheetLight" });
    }
    const { host, invoke } = makeHost({ platform: "macos" });
    expect(host.system.hasIconChoice).toBe(false);
    await host.setAppIcon("sheetLight");
    expect(invoke).not.toHaveBeenCalledWith("app_icon_set", expect.anything());
  });

  it("lets the user choose the GPU only on Linux", () => {
    expect(makeHost({ platform: "linux" }).host.system.hasGpuChoice).toBe(true);
    expect(makeHost({ platform: "windows" }).host.system.hasGpuChoice).toBe(false);
    expect(makeHost({ platform: "macos" }).host.system.hasGpuChoice).toBe(false);
  });

  it("passes the UI locale to dialog commands and syncs set_locale", async () => {
    const { host, invoke } = makeHost({ lang: "en" });
    expect(await host.setLocale()).toBe("en");
    expect(invoke).toHaveBeenCalledWith("set_locale", { locale: "en" });
    await host.openFile();
    expect(invoke).toHaveBeenCalledWith("file_pick_open", { locale: "en" });
    await host.newFile();
    await host.saveFile({ bytes: new Uint8Array([1]) });
    expect(invoke).toHaveBeenCalledWith("file_pick_save", { suggestedName: null, locale: "en" });
    await host.pickMedia();
    expect(invoke).toHaveBeenCalledWith("file_pick_media", { multiple: true, locale: "en" });
  });

  it("subscribes to open-file and menu-action events and drains pending paths", async () => {
    const handlers = new Map();
    const invoke = vi.fn(async (cmd) => {
      if (cmd === "take_pending_open") return ["/notas/pendiente.carpi"];
      return undefined;
    });
    const listen = vi.fn(async (event, handler) => {
      handlers.set(event, handler);
      return () => handlers.delete(event);
    });
    const host = createDesktopHost({ invoke, listen, platform: "windows" });
    const open = vi.fn();
    const stopOpen = host.onOpenFile(open);
    const menu = vi.fn();
    const stopMenu = host.onMenuAction(menu);
    await Promise.resolve();
    await Promise.resolve();
    expect(open).toHaveBeenCalledWith("/notas/pendiente.carpi");
    handlers.get("open-file")({ payload: "/notas/evento.carpi" });
    expect(open).toHaveBeenLastCalledWith("/notas/evento.carpi");
    handlers.get("menu-action")({ payload: "save-as" });
    expect(menu).toHaveBeenCalledWith("save-as");
    stopOpen();
    stopMenu();
    expect(handlers.size).toBe(0);
  });

  it("calls window commands and listens to window-state with strict booleans", async () => {
    const handlers = new Map();
    const invoke = vi.fn(async (cmd) => {
      if (cmd === "window_state") return { maximized: 1, fullscreen: true };
      return undefined;
    });
    const listen = vi.fn(async (event, handler) => {
      handlers.set(event, handler);
      return () => handlers.delete(event);
    });
    const host = createDesktopHost({ invoke, listen, platform: "linux" });
    await host.window.drag();
    await host.window.minimize();
    await host.window.toggleMaximize();
    expect(invoke).toHaveBeenCalledWith("window_drag");
    expect(invoke).toHaveBeenCalledWith("window_minimize");
    expect(invoke).toHaveBeenCalledWith("window_toggle_maximize");
    expect(await host.window.state()).toEqual({ maximized: false, fullscreen: true });
    expect(invoke).toHaveBeenCalledWith("window_state");

    const states = [];
    const stop = host.window.onState((state) => states.push(state));
    await Promise.resolve();
    await Promise.resolve();
    expect(handlers.has("window-state")).toBe(true);
    handlers.get("window-state")({ payload: { maximized: true, fullscreen: "yes" } });
    handlers.get("window-state")({ payload: null });
    expect(states).toEqual([
      { maximized: true, fullscreen: false },
      { maximized: false, fullscreen: false },
    ]);
    stop();
    expect(handlers.has("window-state")).toBe(false);
  });

  it("checks, installs and restarts updates through invokes and opens URLs", async () => {
    const { host, invoke } = makeHost();
    const info = await host.checkUpdate();
    expect(info.latest).toBe("0.2.0");
    expect(invoke).toHaveBeenCalledWith("update_check");
    expect(await host.installUpdate()).toEqual({ version: "0.2.0" });
    expect(invoke).toHaveBeenCalledWith("update_install");
    await host.restartApp();
    expect(invoke).toHaveBeenCalledWith("app_restart");
    await host.openUrl("https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0");
    expect(invoke).toHaveBeenCalledWith("open_url", {
      url: "https://github.com/Joacohbc/carpinote/releases/tag/v0.2.0",
    });
  });

  it("translates the desktop update banner strings", () => {
    expect(t("Nueva versión {version} disponible", { version: "0.2.0" })).toBe(
      "New version 0.2.0 available",
    );
    expect(t("Actualizar")).toBe("Update");
    expect(t("Instalando actualización…")).toBe("Installing update…");
    expect(t("Versión {version} instalada", { version: "0.2.0" })).toBe(
      "Version 0.2.0 installed",
    );
    expect(t("Reiniciar")).toBe("Restart");
    expect(t("Descargar")).toBe("Download");
    expect(t("Cerrar aviso")).toBe("Dismiss notice");
  });

  it("trashes files and returns app/codec info", async () => {
    const { host, invoke } = makeHost();
    await host.trashFile("/notas/vieja.carpi");
    expect(invoke).toHaveBeenCalledWith("trash_file", { path: "/notas/vieja.carpi" });
    const table = await host.codecTable();
    expect(table.webview).toBe("WebView2");
    expect(await host.codecTable()).toBe(table);
    expect(await host.codecNotice("clip.ogv")).toBe("This video cannot be played in WebView2.");
    expect(await host.codecNotice("clip.mp4")).toBeNull();
  });

  it("translates invoke failures and historyError when the language is English", async () => {
    const invoke = vi.fn(async (cmd) => {
      if (cmd === "document_new") return { token: "doc-1" };
      if (cmd === "document_open") {
        return {
          token: "doc-open",
          path: "/notas/una.carpi",
          name: "una.carpi",
          sizeBytes: 1,
          version: { mtimeMs: 1, hash: "a" },
          historyError: "historial inválido: falta note.md",
        };
      }
      if (cmd === "document_bytes") return new Uint8Array([1]).buffer;
      if (cmd === "history_status") throw "historial inválido: falta doc.json";
      if (cmd === "trash_file") throw new Error("no se puede leer la nota: historial inválido: falta note.md");
      throw "no se puede leer la nota: historial inválido: falta meta.json";
    });
    setLang("en");
    try {
      const host = createDesktopHost({ invoke, listen: vi.fn(), platform: "windows" });
      const opened = await host.openFile("/notas/una.carpi");
      expect(opened.historyError).toBe("invalid history: missing note.md");

      let raw;
      try {
        await host.history.status();
      } catch (error) {
        raw = error;
      }
      expect(typeof raw).toBe("string");
      expect(raw).toBe("invalid history: missing doc.json");

      await expect(host.trashFile("/notas/una.carpi")).rejects.toThrow(
        "cannot read the note: invalid history: missing note.md",
      );

      let stringError;
      try {
        await host.closeWindow();
      } catch (error) {
        stringError = error;
      }
      expect(typeof stringError).toBe("string");
      expect(stringError).toBe("cannot read the note: invalid history: missing meta.json");
    } finally {
      setLang("es");
    }
  });
});

describe("codec notices", () => {
  const table = {
    platform: "linux",
    webview: "WebKitGTK",
    video: { mp4: "partial", webm: "partial", ogv: "partial" },
    audio: { wav: "supported", flac: "partial" },
  };

  it("maps extensions to support levels and returns notices only when needed", () => {
    expect(mediaSupport("clip.MP4", table)).toBe("partial");
    expect(mediaSupport("voz.wav", table)).toBe("supported");
    expect(mediaSupport("nota.txt", table)).toBeNull();
    expect(mediaNotice("clip.mp4", table)).toBe(
      "This video may fail in WebKitGTK because system codecs are missing.",
    );
    expect(mediaNotice("voz.wav", table)).toBeNull();
    expect(mediaNotice("voz.flac", table)).toBe(
      "This audio may fail in WebKitGTK because system codecs are missing.",
    );
    expect(mediaNotice("voz.mp3", table)).toBeNull();
  });
});

describe("DesktopHost event subscriptions", () => {
  const SUBSCRIBERS = [
    ["onOpenFile", (host, handler) => host.onOpenFile(handler)],
    ["onMenuAction", (host, handler) => host.onMenuAction(handler)],
    ["onCloseRequested", (host, handler) => host.onCloseRequested(handler)],
    ["window.onState", (host, handler) => host.window.onState(handler)],
  ];

  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  function invokeStub(pending = []) {
    return vi.fn(async (cmd) => (cmd === "take_pending_open" ? pending : undefined));
  }

  it.each(SUBSCRIBERS)("unlistens late when %s stops before listen resolves", async (_name, subscribe) => {
    const unlisten = vi.fn();
    const gate = deferred();
    const listen = vi.fn(() => gate.promise);
    const host = createDesktopHost({ invoke: invokeStub(), listen, platform: "windows" });
    const stop = subscribe(host, vi.fn());
    stop();
    gate.resolve(unlisten);
    await flush();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it.each(SUBSCRIBERS)("calls the unlisten when %s stops after listen resolves", async (_name, subscribe) => {
    const unlisten = vi.fn();
    const listen = vi.fn(async () => unlisten);
    const host = createDesktopHost({ invoke: invokeStub(), listen, platform: "windows" });
    const stop = subscribe(host, vi.fn());
    await flush();
    expect(unlisten).not.toHaveBeenCalled();
    stop();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it.each(SUBSCRIBERS)("swallows a rejected listen for %s without throwing", async (_name, subscribe) => {
    const listen = vi.fn(() => Promise.reject(new Error("sin escucha")));
    const host = createDesktopHost({ invoke: invokeStub(), listen, platform: "windows" });
    const stop = subscribe(host, vi.fn());
    await flush();
    expect(() => stop()).not.toThrow();
    await flush();
  });

  it("drains pending open paths in order after calling listen first", async () => {
    const order = [];
    const listen = vi.fn(() => {
      order.push("listen");
      return Promise.resolve(() => {});
    });
    const invoke = vi.fn((cmd) => {
      if (cmd === "take_pending_open") {
        order.push("take_pending_open");
        return Promise.resolve(["/notas/uno.carpi", "/notas/dos.carpi"]);
      }
      return Promise.resolve(undefined);
    });
    const host = createDesktopHost({ invoke, listen, platform: "windows" });
    const handler = vi.fn();
    host.onOpenFile(handler);
    await flush();
    expect(order).toEqual(["listen", "take_pending_open"]);
    expect(handler.mock.calls).toEqual([["/notas/uno.carpi"], ["/notas/dos.carpi"]]);
  });

  it("does not deliver pending open paths when stopped before they arrive", async () => {
    const pending = deferred();
    const listen = vi.fn(async () => () => {});
    const invoke = vi.fn((cmd) => (cmd === "take_pending_open" ? pending.promise : Promise.resolve(undefined)));
    const host = createDesktopHost({ invoke, listen, platform: "windows" });
    const handler = vi.fn();
    const stop = host.onOpenFile(handler);
    stop();
    pending.resolve(["/notas/uno.carpi", "/notas/dos.carpi"]);
    await flush();
    expect(handler).not.toHaveBeenCalled();
  });

  it("rejects non-binary values sent to stageAsset and read from readAsset with their messages", async () => {
    const { host } = makeHost();
    await expect(host.stageAsset("a.png", "texto")).rejects.toThrow(
      t("los binarios deben enviarse como Uint8Array o ArrayBuffer"),
    );
    const invoke = vi.fn(async (cmd) => {
      if (cmd === "document_new") return { token: "doc-1" };
      if (cmd === "read_staged_asset") return "texto";
      return undefined;
    });
    const reading = createDesktopHost({ invoke, listen: vi.fn(), platform: "windows" });
    await expect(reading.readAsset("x")).rejects.toThrow(t("se esperaban bytes del host"));
  });
});
