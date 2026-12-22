// Desktop UI glue: mounts the shared Svelte NoteEditor with DesktopHost, owns the native
// document lifecycle (argv / open-file events / dialog / new / save / save as), wires the
// platform modifier shortcuts and macOS menu actions, prompts before discarding unsaved
// changes and shows host notices.

import { flushSync, mount, unmount } from "svelte";
import { Icon, NoteEditor, createShortcuts, defaultCore, followFonts, followLanguage, followTheme, getLang, menuAccelerators, resolveLang, setLang, t } from "capynote-editor";
import "@/style.css";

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
 * @param {number} [options.updateCheckDelayMs] Delay before the first update check.
 * @param {number} [options.updateCheckIntervalMs] Interval between periodic update checks.
 */
export function createDesktopApp({
  host,
  target,
  core = defaultCore,
  clock = () => Date.now(),
  windowObject = globalThis.window,
  updateCheckDelayMs = 15_000,
  updateCheckIntervalMs = 6 * 60 * 60 * 1000,
} = {}) {
  if (!host) throw new Error(t("falta el host de escritorio"));
  if (!target) throw new Error(t("falta el contenedor de la aplicación"));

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
  let updateState = null;
  let updateDismissedVersion = null;
  let updateTimeout = null;
  let updateInterval = null;
  let updateInstalling = false;
  let stopLanguage = null;
  let stopFonts = null;
  let stopTheme = null;
  const systemLang = host.lang ?? host.system?.lang ?? getLang();
  const shortcuts = createShortcuts(host.preferences);

  const tr = (text, params = null) => {
    const translate = host.system?.t ?? host.t;
    if (typeof translate !== "function") return text;
    return translate(text, params);
  };

  const shell = document.createElement("div");
  shell.className = "desktop-app";
  const notice = document.createElement("p");
  notice.className = "app-notice";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const updateBanner = document.createElement("div");
  updateBanner.className = "app-update";
  updateBanner.setAttribute("role", "status");
  updateBanner.hidden = true;
  const updateText = document.createElement("span");
  updateText.className = "app-update-text";
  const updateActions = document.createElement("span");
  updateActions.className = "app-update-actions";
  const updateDismiss = document.createElement("button");
  updateDismiss.type = "button";
  updateDismiss.className = "app-update-dismiss";
  mount(Icon, { target: updateDismiss, props: { name: "close", size: 14 } });
  updateDismiss.setAttribute("aria-label", tr("Cerrar aviso"));
  updateDismiss.addEventListener("click", () => {
    updateDismissedVersion = updateState?.info?.latest ?? null;
    updateBanner.hidden = true;
  });
  updateBanner.append(updateText, updateActions, updateDismiss);
  const editorRoot = document.createElement("div");
  editorRoot.className = "app-editor";
  shell.append(notice, updateBanner, editorRoot);
  target.replaceChildren(shell);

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
    const baseSystem = host.system ?? {};
    const system = {
      ...baseSystem,
      notice: notify,
      get lang() {
        return host.system?.lang;
      },
    };
    return {
      ...host,
      notice: notify,
      get lang() {
        return host.lang;
      },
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
    if (event.defaultPrevented) return;
    const isOtherPlatform = host.modKey === "Meta" ? event.ctrlKey : event.metaKey;
    if (isOtherPlatform) return;
    const action = shortcuts.actionFor(event);
    if (action === "new") {
      event.preventDefault();
      void newDocument();
      return;
    }
    if (action === "open") {
      event.preventDefault();
      void openWithDialog();
      return;
    }
    if (action === "saveAs") {
      event.preventDefault();
      void editor?.saveAs?.();
      return;
    }
    if (action === "save") {
      event.preventDefault();
      void editor?.save?.();
    }
  }

  function onBeforeUnload(event) {
    if (!dirty) return;
    event.preventDefault();
    if (event) event.returnValue = "";
  }

  function updateButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function renderUpdate() {
    updateDismiss.setAttribute("aria-label", tr("Cerrar aviso"));
    updateActions.replaceChildren();
    if (!updateState) {
      updateBanner.hidden = true;
      return;
    }
    const { kind, info, version = info.latest } = updateState;
    if (kind === "installing") {
      updateText.textContent = tr("Instalando actualización…");
    } else if (kind === "installed") {
      updateText.textContent = tr("Versión {version} instalada", { version });
      updateActions.append(updateButton(tr("Reiniciar"), () => { void restartAfterUpdate(); }));
    } else {
      updateText.textContent = tr("Nueva versión {version} disponible", { version: info.latest });
      if (info.canInstall) {
        updateActions.append(updateButton(tr("Actualizar"), () => { void installUpdate(); }));
      } else if (info.url) {
        updateActions.append(updateButton(tr("Descargar"), () => { void openUpdateDownload(info.url); }));
      }
    }
    updateBanner.hidden = false;
  }

  async function openUpdateDownload(url) {
    try {
      const opener = typeof host.openUrl === "function"
        ? host.openUrl.bind(host)
        : host.system?.openUrl?.bind(host.system);
      if (typeof opener === "function") await opener(url);
    } catch (error) {
      notify(error?.message ?? error);
    }
  }

  async function installUpdate() {
    if (!updateState || updateState.kind !== "available" || updateInstalling) return;
    const info = updateState.info;
    updateInstalling = true;
    updateState = { kind: "installing", info };
    renderUpdate();
    try {
      const installed = await host.installUpdate?.();
      if (disposed) return;
      updateState = { kind: "installed", info, version: installed?.version ?? info.latest };
      renderUpdate();
    } catch (error) {
      if (disposed) return;
      updateState = { kind: "available", info };
      renderUpdate();
      notify(error?.message ?? error);
    } finally {
      updateInstalling = false;
    }
  }

  async function restartAfterUpdate() {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.restartApp?.();
    } catch (error) {
      notify(error?.message ?? error);
    }
  }

  async function checkForUpdates() {
    if (disposed || typeof host.checkUpdate !== "function") return;
    if (updateState?.kind === "installing" || updateState?.kind === "installed") return;
    let info;
    try {
      info = await host.checkUpdate();
    } catch {
      return;
    }
    if (disposed) return;
    if (!info?.enabled || !info?.available || !info?.latest) return;
    if (info.latest === updateDismissedVersion) return;
    updateState = { kind: "available", info };
    renderUpdate();
  }

  function scheduleUpdateChecks() {
    if (disposed || typeof host.checkUpdate !== "function") return;
    updateTimeout = setTimeout(() => {
      updateTimeout = null;
      void checkForUpdates();
      if (disposed) return;
      updateInterval = setInterval(() => { void checkForUpdates(); }, updateCheckIntervalMs);
    }, updateCheckDelayMs);
  }

  async function onLanguage(lang) {
    renderUpdate();
    try {
      const accelerators = menuAccelerators(host.preferences?.get("shortcuts") ?? null);
      await host.setLocale?.(lang, accelerators);
    } catch (error) {
      if (!disposed) notify(error?.message ?? error);
    }
  }

  async function start() {
    if (host.preferences) {
      await host.preferences.load();
      if (disposed) return;
      stopLanguage = followLanguage(host.preferences, { systemLang: () => systemLang, onLanguage });
      stopFonts = followFonts(host.preferences);
      stopTheme = followTheme(host.preferences);
    } else {
      await onLanguage(systemLang);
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
    scheduleUpdateChecks();
  }

  function dispose() {
    disposed = true;
    stopLanguage?.();
    stopLanguage = null;
    stopFonts?.();
    stopFonts = null;
    stopTheme?.();
    stopTheme = null;
    if (updateTimeout != null) clearTimeout(updateTimeout);
    if (updateInterval != null) clearInterval(updateInterval);
    updateTimeout = null;
    updateInterval = null;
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
    updateBanner,
  };
}
