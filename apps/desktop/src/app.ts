// Desktop UI glue: mounts the shared Svelte NoteEditor with DesktopHost, owns the native
// document lifecycle (argv / open-file events / dialog / new / save / save as), wires the
// platform modifier shortcuts and macOS menu actions, prompts before discarding unsaved
// changes and shows host notices.

import { flushSync, mount, unmount } from "svelte";
import { Icon, NoteEditor, createShortcuts, defaultCore, followAppIcon, followFonts, followLanguage, followTheme, getLang, menuAccelerators, noteNameOf, resolveLang, runFileShortcut, setLang, t } from "carpinote-editor";
import type {
  Core,
  Language,
  NoteEditorInstance,
  NoteFile,
  NoteHost,
  SaveResult,
  TranslateParams,
} from "carpinote-editor";
import type { DesktopHost } from "@/desktopHost.ts";
import { createDiscardDialog } from "@/discardDialog.ts";
import { createTitleBar } from "@/titleBar.ts";
import type { TitleBar } from "@/titleBar.ts";
import { createUpdateNotice } from "@/updateNotice.ts";
import "@/style.css";

export type DesktopAppHost = NoteHost
  & Required<Pick<DesktopHost, "openFile" | "modKey">>
  & Partial<Omit<DesktopHost, keyof NoteHost>>;

export interface DesktopAppOptions {
  host: DesktopAppHost;
  target: HTMLElement;
  core?: Core;
  clock?: () => number;
  windowObject?: Pick<Window, "addEventListener" | "removeEventListener"> | null;
  updateCheckDelayMs?: number;
  updateCheckIntervalMs?: number;
}

export interface DesktopApp {
  start(): Promise<void>;
  dispose(): void;
  openPath(path: string, options?: { skipConfirm?: boolean }): Promise<void>;
  openWithDialog(): Promise<void>;
  newDocument(): Promise<void>;
  runMenuAction(action: string): Promise<void | SaveResult | null>;
  onKeyDown(event: KeyboardEvent): void;
  notify(message: unknown): void;
  readonly editor: NoteEditorInstance | null;
  notice: HTMLDivElement;
  updateBanner: HTMLDivElement;
}

/** Sets the editor UI language from the system locale; exported so the entry point and tests share it. */
export function applySystemLang(nav: { language?: string } | null = globalThis.navigator): Language {
  const next = resolveLang(null, nav?.language ?? "");
  setLang(next);
  return next;
}

/**
 * Creates the desktop application shell around the shared editor.
 *
 * @param options.host `DesktopHost` (or compatible NoteHost) created by desktopHost.ts.
 * @param options.target Container element for the app.
 * @param [options.core] Core adapter; defaults to the shared WASM core.
 * @param [options.clock] Clock override for stable tests.
 * @param [options.updateCheckDelayMs] Delay before the first update check.
 * @param [options.updateCheckIntervalMs] Interval between periodic update checks.
 */
export function createDesktopApp({
  host,
  target,
  core = defaultCore,
  clock = () => Date.now(),
  windowObject = globalThis.window,
  updateCheckDelayMs = 15_000,
  updateCheckIntervalMs = 6 * 60 * 60 * 1000,
}: DesktopAppOptions = {} as DesktopAppOptions): DesktopApp {
  if (!host) throw new Error(t("falta el host de escritorio"));
  if (!target) throw new Error(t("falta el contenedor de la aplicación"));

  let editor: NoteEditorInstance | null = null;
  let dirty = false;
  let started = false;
  let disposed = false;
  let stopOpen: (() => void) | null = null;
  let stopMenu: (() => void) | null = null;
  let stopClose: (() => void) | null = null;
  let stopLanguage: (() => void) | null = null;
  let stopFonts: (() => void) | null = null;
  let stopTheme: (() => void) | null = null;
  let stopAppIcon: (() => void) | null = null;
  let stopWindow: (() => void) | null = null;
  let titleBar: TitleBar | null = null;
  const systemLang = host.lang ?? host.system?.lang ?? getLang();
  const shortcuts = createShortcuts(host.preferences);

  const tr = (text: string, params: TranslateParams = null): string => {
    const translate = host.system?.t ?? host.t;
    if (typeof translate !== "function") return text;
    return translate(text, params);
  };

  const shell = document.createElement("div");
  shell.className = "desktop-app";
  const notice = document.createElement("div");
  notice.className = "app-notice";
  notice.hidden = true;
  const noticeText = document.createElement("span");
  noticeText.className = "app-notice-text";
  noticeText.setAttribute("role", "status");
  const noticeDismiss = document.createElement("button");
  noticeDismiss.type = "button";
  noticeDismiss.className = "app-notice-dismiss";
  mount(Icon, { target: noticeDismiss, props: { name: "close", small: true } });
  noticeDismiss.setAttribute("aria-label", tr("Cerrar aviso"));
  noticeDismiss.addEventListener("click", () => notify(null));
  notice.append(noticeText, noticeDismiss);
  const discardDialog = createDiscardDialog({ parent: shell, tr });
  const updates = createUpdateNotice({
    host,
    tr,
    notify,
    restart: restartAfterUpdate,
    checkDelayMs: updateCheckDelayMs,
    checkIntervalMs: updateCheckIntervalMs,
  });
  const editorRoot = document.createElement("div");
  editorRoot.className = "app-editor";
  if (host.window) {
    titleBar = createTitleBar({
      platform: host.platform ?? "unknown",
      controls: host.window,
      t: tr,
      onClose: () => { void handleCloseRequested(); },
    });
    shell.append(titleBar.element, notice, updates.element, editorRoot);
  } else {
    shell.append(notice, updates.element, editorRoot);
  }
  target.replaceChildren(shell);

  function notify(message: unknown): void {
    const text = message == null ? "" : String(message);
    noticeText.textContent = text;
    notice.hidden = text.length === 0;
  }

  function confirmDiscard(): Promise<boolean> {
    return dirty ? discardDialog.ask() : Promise.resolve(true);
  }

  function hostFor(prefetched: NoteFile | null, blank: boolean): NoteHost {
    const baseBytes = host.bytes ?? {};
    const baseSystem = host.system ?? {};
    const system = {
      ...baseSystem,
      notice: notify,
      updates: typeof host.checkUpdate === "function" ? { check: updates.check, start: updates.start } : undefined,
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
        async saveFile(file) {
          const result = await baseBytes.saveFile(file);
          if (result && !result.cancelled && result.path) {
            titleBar?.setNote(noteNameOf(result.path) || null);
          }
          return result;
        },
      },
    };
  }

  async function unmountEditor({ discard = false }: { discard?: boolean } = {}): Promise<void> {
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
    titleBar?.setDirty(false);
  }

  async function renderEditor(wrappedHost: NoteHost): Promise<void> {
    if (disposed) return;
    if (editor) await unmountEditor({ discard: true });
    editorRoot.replaceChildren();
    dirty = false;
    titleBar?.setDirty(false);
    editor = mount(NoteEditor, {
      target: editorRoot,
      props: {
        host: wrappedHost,
        core,
        clock,
        onDirtyChange: (value) => {
          const next = Boolean(value);
          dirty = next;
          titleBar?.setDirty(next);
        },
      },
    });
  }

  async function showOpened(opened: NoteFile): Promise<void> {
    notify("");
    titleBar?.setNote(noteNameOf(opened.path) || null);
    await renderEditor(hostFor(opened, false));
  }

  async function startBlank(): Promise<void> {
    notify("");
    titleBar?.setNote(null);
    await renderEditor(hostFor(null, true));
  }

  async function openPath(path: string, { skipConfirm = false }: { skipConfirm?: boolean } = {}): Promise<void> {
    if (!skipConfirm && !(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      const opened = await host.openFile(path);
      if (opened) await showOpened(opened);
      else if (!started) await startBlank();
    } catch (error) {
      titleBar?.setNote(null);
      notify((error as { message?: unknown })?.message ?? error);
      if (!started) await startBlank();
    }
  }

  async function openWithDialog(): Promise<void> {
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
      notify((error as { message?: unknown })?.message ?? error);
    }
  }

  async function newDocument(): Promise<void> {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.closeFile?.();
    } catch {}
    await startBlank();
  }

  async function handleCloseRequested(): Promise<void> {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.closeWindow?.();
    } catch (error) {
      notify((error as { message?: unknown })?.message ?? error);
    }
  }

  async function runMenuAction(action: string): Promise<void | SaveResult | null> {
    if (action === "new") return newDocument();
    if (action === "open") return openWithDialog();
    if (action === "save") return editor?.save?.();
    if (action === "save-as") return editor?.saveAs?.();
    return undefined;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const isOtherPlatform = host.modKey === "Meta" ? event.ctrlKey : event.metaKey;
    if (isOtherPlatform) return;
    runFileShortcut(event, shortcuts, {
      new: () => { void newDocument(); },
      open: () => { void openWithDialog(); },
      save: () => { void editor?.save?.(); },
      saveAs: () => { void editor?.saveAs?.(); },
    });
  }

  function onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!dirty) return;
    event.preventDefault();
    if (event) event.returnValue = "";
  }

  async function restartAfterUpdate(): Promise<void> {
    if (!(await confirmDiscard())) return;
    try {
      await unmountEditor({ discard: true });
      await host.restartApp?.();
    } catch (error) {
      notify((error as { message?: unknown })?.message ?? error);
    }
  }

  async function onLanguage(lang: Language): Promise<void> {
    updates.render();
    noticeDismiss.setAttribute("aria-label", tr("Cerrar aviso"));
    titleBar?.refreshLabels();
    try {
      const accelerators = menuAccelerators(host.preferences?.get("shortcuts") ?? null);
      await host.setLocale?.(lang, accelerators);
    } catch (error) {
      if (!disposed) notify((error as { message?: unknown })?.message ?? error);
    }
  }

  async function start(): Promise<void> {
    if (host.preferences) {
      await host.preferences.load();
      if (disposed) return;
      stopLanguage = followLanguage(host.preferences, { systemLang: () => systemLang, onLanguage });
      stopFonts = followFonts(host.preferences);
      stopTheme = followTheme(host.preferences);
      stopAppIcon = followAppIcon(host.preferences, (icon) => {
        host.setAppIcon?.(icon).catch((error: unknown) => { if (!disposed) notify((error as { message?: unknown })?.message ?? error); });
      });
    } else {
      await onLanguage(systemLang);
    }
    let pending: string[] = [];
    try {
      pending = (await host.takePendingOpen?.()) ?? [];
    } catch (error) {
      notify((error as { message?: unknown })?.message ?? error);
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
    stopWindow = host.window?.onState((state) => { titleBar?.setState(state); }) ?? null;
    if (host.window) {
      void host.window.state()
        .then((state) => { if (!disposed) titleBar?.setState(state); })
        .catch(() => {});
    }
    windowObject?.addEventListener("keydown", onKeyDown);
    windowObject?.addEventListener("beforeunload", onBeforeUnload);
    updates.schedule();
  }

  function dispose(): void {
    disposed = true;
    stopLanguage?.();
    stopLanguage = null;
    stopFonts?.();
    stopFonts = null;
    stopTheme?.();
    stopTheme = null;
    stopAppIcon?.();
    stopAppIcon = null;
    updates.dispose();
    discardDialog.close(false);
    stopOpen?.();
    stopMenu?.();
    stopClose?.();
    stopWindow?.();
    stopWindow = null;
    titleBar?.dispose();
    titleBar = null;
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
    updateBanner: updates.element,
  };
}
