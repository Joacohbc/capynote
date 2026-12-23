// Custom desktop title bar: note name, unsaved marker and window controls.

import { mount, unmount } from "svelte";
import { Icon } from "carpinote-editor";
import type { Translate } from "carpinote-editor";
import type { Platform, WindowState } from "@/commands.ts";

export interface TitleBarControls {
  drag(): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
}

export interface TitleBarOptions {
  platform: Platform;
  controls: TitleBarControls;
  t: Translate;
  onClose: () => void;
}

export interface TitleBar {
  element: HTMLElement;
  setNote(name: string | null): void;
  setDirty(value: boolean): void;
  setState(state: WindowState): void;
  refreshLabels(): void;
  dispose(): void;
}

type TitleIconName = "minus" | "square" | "restore" | "close";
type MountedIcon = ReturnType<typeof mount>;

const DRAG_DISTANCE = 4;

interface TitleButton {
  element: HTMLButtonElement;
  holder: HTMLSpanElement;
  icon: MountedIcon;
}

export function createTitleBar({ platform, controls, t, onClose }: TitleBarOptions): TitleBar {
  const element = document.createElement("header");
  element.className = "title-bar";
  element.dataset.platform = platform;

  const title = document.createElement("div");
  title.className = "title-bar-title";
  const dirty = document.createElement("span");
  dirty.className = "title-bar-dirty";
  dirty.setAttribute("role", "img");
  dirty.hidden = true;
  const name = document.createElement("span");
  name.className = "title-bar-name";
  title.append(dirty, name);
  element.append(title);

  const mountedIcons = new Set<MountedIcon>();
  let noteName: string | null = null;
  let maximized = false;
  let fullscreen = false;
  let disposed = false;
  let pressed: { x: number; y: number } | null = null;
  let minimize: TitleButton | null = null;
  let maximize: TitleButton | null = null;
  let close: TitleButton | null = null;

  function mountIcon(holder: HTMLElement, iconName: TitleIconName): MountedIcon {
    const component = mount(Icon, { target: holder, props: { name: iconName, small: true } });
    mountedIcons.add(component);
    return component;
  }

  function destroyIcon(component: MountedIcon): void {
    mountedIcons.delete(component);
    try { unmount(component); } catch {}
  }

  function createButton(iconName: TitleIconName, onClick: () => void): TitleButton {
    const button = document.createElement("button");
    button.type = "button";
    button.addEventListener("click", () => {
      if (!disposed) onClick();
    });
    const holder = document.createElement("span");
    holder.className = "title-bar-icon";
    button.append(holder);
    const icon = mountIcon(holder, iconName);
    return { element: button, holder, icon };
  }

  function run(action: () => Promise<void>): void {
    if (disposed) return;
    void action().catch(() => {});
  }

  if (platform !== "macos") {
    const controlGroup = document.createElement("div");
    controlGroup.className = "title-bar-controls";
    minimize = createButton("minus", () => run(() => controls.minimize()));
    maximize = createButton("square", () => run(() => controls.toggleMaximize()));
    close = createButton("close", onClose);
    close.element.classList.add("title-bar-close");
    controlGroup.append(minimize.element, maximize.element, close.element);
    element.append(controlGroup);
  }

  function updateMaximizeIcon(): void {
    if (!maximize) return;
    destroyIcon(maximize.icon);
    maximize.holder.replaceChildren();
    maximize.icon = mountIcon(maximize.holder, maximized ? "restore" : "square");
  }

  function refreshLabels(): void {
    dirty.setAttribute("aria-label", t("Cambios sin guardar"));
    if (noteName === null) name.textContent = t("Nota sin guardar");
    minimize?.element.setAttribute("aria-label", t("Minimizar"));
    maximize?.element.setAttribute("aria-label", maximized ? t("Restaurar ventana") : t("Maximizar"));
    close?.element.setAttribute("aria-label", t("Cerrar ventana"));
  }

  function setNote(value: string | null): void {
    noteName = value;
    name.textContent = value ?? t("Nota sin guardar");
  }

  function setDirty(value: boolean): void {
    dirty.hidden = !value;
  }

  function setState(state: WindowState): void {
    const nextMaximized = state.maximized === true;
    const nextFullscreen = state.fullscreen === true;
    const maxChanged = nextMaximized !== maximized;
    maximized = nextMaximized;
    fullscreen = nextFullscreen;
    if (fullscreen) element.dataset.fullscreen = "true";
    else delete element.dataset.fullscreen;
    if (maxChanged) updateMaximizeIcon();
    refreshLabels();
  }

  function onMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest("button")) return;
    event.preventDefault();
    pressed = event.detail === 1 ? { x: event.clientX, y: event.clientY } : null;
    if (event.detail === 2) run(() => controls.toggleMaximize());
  }

  // Dragging hands the pointer to the window manager, which would swallow the second click of
  // a double click, so it waits until the pointer moves.
  function onMouseMove(event: MouseEvent): void {
    if (!pressed) return;
    if ((event.buttons & 1) === 0) {
      pressed = null;
      return;
    }
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < DRAG_DISTANCE) return;
    pressed = null;
    run(() => controls.drag());
  }

  element.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mousemove", onMouseMove);
  refreshLabels();

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    element.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mousemove", onMouseMove);
    for (const component of [...mountedIcons]) destroyIcon(component);
    element.remove();
  }

  return {
    element,
    setNote,
    setDirty,
    setState,
    refreshLabels,
    dispose,
  };
}
