// Notice of a new version: when it is looked for, what it offers and how its install goes.
import { mount } from "svelte";
import { Icon } from "carpinote-editor";
import type { Translate, UpdateStatus } from "carpinote-editor";
import type { DesktopAppHost } from "@/app.ts";
import type { UpdateInfo } from "@/commands.ts";

interface UpdateState {
  kind: "available" | "installing" | "installed";
  info: UpdateInfo;
  version?: string | null;
}

interface UpdateNoticeOptions {
  host: DesktopAppHost;
  tr: Translate;
  notify: (message: unknown) => void;
  /** Closes the note, when the user agrees, and opens the installed version. */
  restart: () => Promise<void>;
  checkDelayMs: number;
  checkIntervalMs: number;
}

export function createUpdateNotice({ host, tr, notify, restart, checkDelayMs, checkIntervalMs }: UpdateNoticeOptions) {
  let current: UpdateState | null = null;
  let dismissedVersion: string | null = null;
  let isInstalling = false;
  let disposed = false;
  let firstCheck: ReturnType<typeof setTimeout> | null = null;
  let nextChecks: ReturnType<typeof setInterval> | null = null;

  const banner = document.createElement("div");
  banner.className = "app-update";
  banner.setAttribute("role", "status");
  banner.hidden = true;
  const text = document.createElement("span");
  text.className = "app-update-text";
  const actions = document.createElement("span");
  actions.className = "app-update-actions";
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.className = "app-update-dismiss";
  mount(Icon, { target: dismiss, props: { name: "close", small: true } });
  dismiss.setAttribute("aria-label", tr("Cerrar aviso"));
  dismiss.addEventListener("click", () => {
    dismissedVersion = current?.info?.latest ?? null;
    banner.hidden = true;
  });
  banner.append(text, actions, dismiss);

  function actionButton(label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function render(): void {
    dismiss.setAttribute("aria-label", tr("Cerrar aviso"));
    actions.replaceChildren();
    if (!current) {
      banner.hidden = true;
      return;
    }
    const { kind, info, version = info.latest } = current;
    if (kind === "installing") {
      text.textContent = tr("Instalando actualización…");
    } else if (kind === "installed") {
      text.textContent = tr("Versión {version} instalada", { version });
      actions.append(actionButton(tr("Reiniciar"), () => { void restart(); }));
    } else {
      text.textContent = tr("Nueva versión {version} disponible", { version: info.latest });
      if (info.canInstall) {
        actions.append(actionButton(tr("Actualizar"), () => { void install(); }));
      } else if (info.url) {
        actions.append(actionButton(tr("Descargar"), () => { void openUpdateDownload(info.url); }));
      }
    }
    banner.hidden = false;
  }

  async function openUpdateDownload(url: string): Promise<void> {
    try {
      const opener = typeof host.openUrl === "function"
        ? host.openUrl.bind(host)
        : host.system?.openUrl?.bind(host.system);
      if (typeof opener === "function") await opener(url);
    } catch (error) {
      notify((error as { message?: unknown })?.message ?? error);
    }
  }

  async function install(): Promise<void> {
    if (!current || current.kind !== "available" || isInstalling) return;
    const info = current.info;
    isInstalling = true;
    current = { kind: "installing", info };
    render();
    try {
      const installed = await host.installUpdate?.();
      if (disposed) return;
      current = { kind: "installed", info, version: installed?.version ?? info.latest };
      render();
    } catch (error) {
      if (disposed) return;
      current = { kind: "available", info };
      render();
      notify((error as { message?: unknown })?.message ?? error);
    } finally {
      isInstalling = false;
    }
  }

  async function checkInBackground(): Promise<void> {
    if (disposed || typeof host.checkUpdate !== "function") return;
    if (current?.kind === "installing" || current?.kind === "installed") return;
    let info: UpdateInfo | undefined;
    try {
      info = await host.checkUpdate();
    } catch {
      return;
    }
    if (disposed) return;
    if (!info?.enabled || !info?.available || !info?.latest) return;
    if (info.latest === dismissedVersion) return;
    current = { kind: "available", info };
    render();
  }

  /** Asked by the user: it reports failures and shows again a version whose notice was closed. */
  async function check(): Promise<UpdateStatus> {
    const isBusy = () => current?.kind === "installing" || current?.kind === "installed";
    const info = isBusy() ? current?.info : await host.checkUpdate?.();
    if (!info?.enabled) throw new Error(tr("Esta compilación no se actualiza sola."));
    const version = info.latest ?? info.current;
    if (isBusy()) {
      render();
      return { state: "busy", version, canInstall: info.canInstall };
    }
    if (!info.available) return { state: "current", version: info.current, canInstall: info.canInstall };
    dismissedVersion = null;
    current = { kind: "available", info };
    render();
    return { state: "available", version, canInstall: info.canInstall };
  }

  async function start(): Promise<void> {
    if (current?.kind !== "available") return;
    if (current.info.canInstall) await install();
    else await openUpdateDownload(current.info.url);
  }

  function schedule(): void {
    if (disposed || typeof host.checkUpdate !== "function") return;
    firstCheck = setTimeout(() => {
      firstCheck = null;
      void checkInBackground();
      if (disposed) return;
      nextChecks = setInterval(() => { void checkInBackground(); }, checkIntervalMs);
    }, checkDelayMs);
  }

  function dispose(): void {
    disposed = true;
    if (firstCheck != null) clearTimeout(firstCheck);
    if (nextChecks != null) clearInterval(nextChecks);
    firstCheck = null;
    nextChecks = null;
  }

  return { element: banner, render, check, start, schedule, dispose };
}
