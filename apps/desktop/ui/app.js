// Desktop UI glue: mounts the shared Svelte NoteEditor with DesktopHost, owns the native
// document lifecycle (argv / open-file events / dialog / new / save / save as), wires the
// platform modifier shortcuts and macOS menu actions, and shows host notices.

import { flushSync, mount, unmount } from "svelte";
import { NoteEditor, defaultCore } from "capynote-editor";
import "./style.css";

/**
 * Creates the desktop application shell around the shared editor.
 *
 * @param {object} options
 * @param {object} options.host `DesktopHost` (or compatible NoteHost) created by desktopHost.js.
 * @param {HTMLElement} options.target Container element for the app.
 * @param {object} [options.core] Core adapter; defaults to the shared WASM core.
 * @param {() => number} [options.clock] Clock override for stable tests.
 */
export function createDesktopApp({
  host,
  target,
  core = defaultCore,
  clock = () => Date.now(),
  windowObject = globalThis.window,
} = {}) {
  if (!host) throw new Error("falta el host de escritorio");
  if (!target) throw new Error("falta el contenedor de la aplicación");

  let editor = null;
  let started = false;
  let disposed = false;
  let stopOpen = null;
  let stopMenu = null;

  const shell = document.createElement("div");
  shell.className = "desktop-app";
  const notice = document.createElement("p");
  notice.className = "app-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const editorRoot = document.createElement("div");
  editorRoot.className = "app-editor";
  shell.append(notice, editorRoot);
  target.replaceChildren(shell);

  function notify(message) {
    const text = message == null ? "" : String(message);
    notice.textContent = text;
    notice.hidden = text.length === 0;
  }

  function hostFor(prefetched, blank) {
    const baseBytes = host.bytes ?? {};
    const system = { ...(host.system ?? {}), notice: notify };
    return {
      ...host,
      notice: notify,
      system,
      bytes: {
        ...baseBytes,
        async openFile() {
          if (prefetched) return prefetched;
          if (blank) return null;
          return baseBytes.openFile ? baseBytes.openFile() : null;
        },
      },
    };
  }

  function renderEditor(wrappedHost) {
    if (disposed) return;
    if (editor) {
      try { unmount(editor); } catch {}
      editor = null;
    }
    editorRoot.replaceChildren();
    editor = mount(NoteEditor, {
      target: editorRoot,
      props: { host: wrappedHost, core, clock },
    });
  }

  function showOpened(opened) {
    notify("");
    renderEditor(hostFor(opened, false));
  }

  function startBlank() {
    notify("");
    renderEditor(hostFor(null, true));
  }

  async function openPath(path) {
    try {
      const opened = await host.openFile(path);
      if (opened) showOpened(opened);
      else if (!started) startBlank();
    } catch (error) {
      notify(error?.message ?? error);
      if (!started) startBlank();
    }
  }

  async function openWithDialog() {
    try {
      const opened = await host.openFile();
      if (opened) showOpened(opened);
    } catch (error) {
      notify(error?.message ?? error);
    }
  }

  async function newDocument() {
    try {
      await host.closeFile?.();
    } catch {}
    startBlank();
  }

  async function runMenuAction(action) {
    if (action === "new") return newDocument();
    if (action === "open") return openWithDialog();
    if (action === "save") return editor?.save?.();
    if (action === "save-as") return editor?.saveAs?.();
    return undefined;
  }

  function onKeyDown(event) {
    if (event.defaultPrevented || event.altKey) return;
    const mod = host.modKey === "Meta" ? event.metaKey : event.ctrlKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "n" && !event.shiftKey) {
      event.preventDefault();
      void newDocument();
      return;
    }
    if (key === "o" && !event.shiftKey) {
      event.preventDefault();
      void openWithDialog();
      return;
    }
    if (key === "s" && event.shiftKey) {
      event.preventDefault();
      void editor?.saveAs?.();
      return;
    }
    if (key === "s" && !event.shiftKey) {
      event.preventDefault();
      void editor?.save?.();
    }
  }

  async function start() {
    let pending = [];
    try {
      pending = (await host.takePendingOpen?.()) ?? [];
    } catch (error) {
      notify(error?.message ?? error);
    }
    if (disposed) return;
    if (pending.length) await openPath(pending[0]);
    else startBlank();
    if (disposed) return;
    started = true;
    flushSync();
    stopOpen = host.onOpenFile?.((path) => { void openPath(path); }) ?? null;
    stopMenu = host.onMenuAction?.((action) => { void runMenuAction(action); }) ?? null;
    windowObject?.addEventListener("keydown", onKeyDown);
  }

  function dispose() {
    disposed = true;
    stopOpen?.();
    stopMenu?.();
    windowObject?.removeEventListener("keydown", onKeyDown);
    if (editor) {
      try { unmount(editor); } catch {}
      editor = null;
    }
    editorRoot.replaceChildren();
  }

  return {
    start,
    dispose,
    openPath,
    openWithDialog,
    newDocument,
    runMenuAction,
    onKeyDown,
    notify,
    get editor() { return editor; },
    notice,
  };
}
