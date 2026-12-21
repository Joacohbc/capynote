// Desktop UI glue: mounts the shared Svelte NoteEditor with DesktopHost, owns the native
// document lifecycle (argv / open-file events / dialog / new / save / save as), wires the
// platform modifier shortcuts and macOS menu actions, prompts before discarding unsaved
// changes and shows host notices.

import { flushSync, mount, unmount } from "svelte";
import { NoteEditor, defaultCore, resolveLang, setLang } from "capynote-editor";
import "./style.css";

/** Sets the editor UI language from the system locale; exported so the entry point and tests share it. */
export function applySystemLang(nav = globalThis.navigator) {
  const next = resolveLang(null, nav?.language ?? "");
  setLang(next);
  return next;
}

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
  let dirty = false;
  let started = false;
  let disposed = false;
  let stopOpen = null;
  let stopMenu = null;
  let stopClose = null;
  let confirmPromise = null;
  let confirmResolve = null;
  let confirmOverlay = null;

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

  const tr = (text, params = null) => {
    const translate = host.system?.t ?? host.t;
    if (typeof translate !== "function") return text;
    return translate(text, params);
  };

  function notify(message) {
    const text = message == null ? "" : String(message);
    notice.textContent = text;
    notice.hidden = text.length === 0;
  }

  function closeConfirm(result) {
    if (confirmOverlay) {
      confirmOverlay.remove();
      confirmOverlay = null;
    }
    const resolve = confirmResolve;
    confirmResolve = null;
    confirmPromise = null;
    resolve?.(result);
  }

  function confirmDiscard() {
    if (!dirty) return Promise.resolve(true);
    if (confirmPromise) return confirmPromise;
    const overlay = document.createElement("div");
    overlay.className = "desktop-confirm-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "desktop-confirm";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    const message = document.createElement("p");
    message.textContent = tr("¿Cerrar la nota actual sin guardar los cambios?");
    const actions = document.createElement("div");
    actions.className = "desktop-confirm-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = tr("Cancelar");
    const discard = document.createElement("button");
    discard.type = "button";
    discard.className = "danger";
    discard.textContent = tr("Descartar");
    actions.append(cancel, discard);
    dialog.append(message, actions);
    overlay.append(dialog);
    confirmOverlay = overlay;
    confirmPromise = new Promise((resolve) => {
      confirmResolve = resolve;
      const finish = (value) => closeConfirm(value);
      cancel.addEventListener("click", () => finish(false));
      discard.addEventListener("click", () => finish(true));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) finish(false);
      });
      shell.append(overlay);
      cancel.focus?.();
    });
    return confirmPromise;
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

  async function unmountEditor({ discard = false } = {}) {
    const current = editor;
    editor = null;
    if (current) {
      if (discard) {
        try { await current.discard?.(); } catch {}
      }
      try { unmount(current); } catch {}
    }
    editorRoot.replaceChildren();
    dirty = false;
  }

  async function renderEditor(wrappedHost) {
    if (disposed) return;
    if (editor) await unmountEditor({ discard: true });
    editorRoot.replaceChildren();
    dirty = false;
    editor = mount(NoteEditor, {
      target: editorRoot,
      props: {
        host: wrappedHost,
        core,
        clock,
        onDirtyChange: (value) => { dirty = Boolean(value); },
      },
    });
  }

  async function showOpened(opened) {
    notify("");
    await renderEditor(hostFor(opened, false));
  }

  async function startBlank() {
    notify("");
    await renderEditor(hostFor(null, true));
  }

  async function openPath(path, { skipConfirm = false } = {}) {
    if (!skipConfirm && !(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      const opened = await host.openFile(path);
      if (opened) await showOpened(opened);
      else if (!started) await startBlank();
    } catch (error) {
      notify(error?.message ?? error);
      if (!started) await startBlank();
    }
  }

  async function openWithDialog() {
    if (!(await confirmDiscard())) return;
    try {
      if (typeof host.pickFile === "function") {
        const picked = await host.pickFile({ mode: "open" });
        if (!picked) return;
        await openPath(picked.path, { skipConfirm: true });
        return;
      }
      await unmountEditor({ discard: true });
      const opened = await host.openFile();
      if (opened) await showOpened(opened);
    } catch (error) {
      notify(error?.message ?? error);
    }
  }

  async function newDocument() {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.closeFile?.();
    } catch {}
    await startBlank();
  }

  async function handleCloseRequested() {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.closeWindow?.();
    } catch (error) {
      notify(error?.message ?? error);
    }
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

  function onBeforeUnload(event) {
    if (!dirty) return;
    event.preventDefault();
    if (event) event.returnValue = "";
  }

  async function start() {
    try {
      if (typeof host.setLocale === "function") await host.setLocale(host.lang ?? host.system?.lang);
    } catch (error) {
      notify(error?.message ?? error);
    }
    let pending = [];
    try {
      pending = (await host.takePendingOpen?.()) ?? [];
    } catch (error) {
      notify(error?.message ?? error);
    }
    if (disposed) return;
    if (pending.length) await openPath(pending[0], { skipConfirm: true });
    else await startBlank();
    if (disposed) return;
    started = true;
    flushSync();
    stopOpen = host.onOpenFile?.((path) => { void openPath(path); }) ?? null;
    stopMenu = host.onMenuAction?.((action) => { void runMenuAction(action); }) ?? null;
    stopClose = host.onCloseRequested?.(() => { void handleCloseRequested(); }) ?? null;
    windowObject?.addEventListener("keydown", onKeyDown);
    windowObject?.addEventListener("beforeunload", onBeforeUnload);
  }

  function dispose() {
    disposed = true;
    closeConfirm(false);
    stopOpen?.();
    stopMenu?.();
    stopClose?.();
    windowObject?.removeEventListener("keydown", onKeyDown);
    windowObject?.removeEventListener("beforeunload", onBeforeUnload);
    const current = editor;
    editor = null;
    if (current) {
      try { unmount(current); } catch {}
    }
    editorRoot.replaceChildren();
    dirty = false;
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
