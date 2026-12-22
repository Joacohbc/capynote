<script lang="ts">
  import { onMount } from "svelte";
  import { isDarkBackground } from "@/editor/theme.ts";
  import { DEFAULT_LOOK, LOOKS, sceneLook } from "@/excalidraw/look.ts";
  import { mountScene } from "@/excalidraw/render.ts";
  import { createShortcuts } from "@/shortcuts.ts";
  import type { LookId } from "@/excalidraw/look.ts";
  import type { ExportedScene, SceneHandle } from "@/excalidraw/render.ts";
  import type { ParsedScene } from "@/excalidraw/source.ts";
  import type { Language, NoteHostPreferences, Translate } from "@/host.ts";
  import type { Fields } from "@/model.ts";
  import type { Shortcuts } from "@/shortcuts.ts";

  type MermaidModule = typeof import("@/mermaid/index.ts");

  interface Props {
    t: Translate;
    lang: Language;
    scene?: ParsedScene | null;
    isApplied?: boolean;
    busy?: boolean;
    shortcuts?: Shortcuts | null;
    preferences?: NoteHostPreferences | null;
    loadMermaid?: (() => Promise<MermaidModule>) | null;
    confirmDiscard?: () => boolean | Promise<boolean>;
    onDirty?: (dirty: boolean) => void;
    onApply?: (scene: ExportedScene | null) => void;
    onCancel?: () => void;
    onOpenLink?: (url: string | null) => void;
  }

  let { t, lang, scene = null, isApplied = true, busy = false, shortcuts = null, preferences = null, loadMermaid = null, confirmDiscard = async () => true, onDirty = () => {}, onApply = () => {}, onCancel = () => {}, onOpenLink = () => {} }: Props = $props();

  // svelte-ignore state_referenced_locally
  const activeShortcuts = shortcuts ?? createShortcuts(null);

  let dialog = $state() as HTMLDivElement;
  let stage = $state() as HTMLDivElement;
  let ready = $state(false);
  let dirty = $state(false);
  // A drawing keeps its look; a new one starts with the last one chosen.
  // svelte-ignore state_referenced_locally
  const savedLook: LookId = scene && isApplied
    ? sceneLook(scene.appState as Fields | null | undefined) ?? DEFAULT_LOOK
    : preferences?.get("drawingLook") ?? DEFAULT_LOOK;
  let look = $state<LookId>(savedLook);
  let exporting = $state(false);
  let error = $state("");
  let mermaid = $state.raw<MermaidModule | null>(null);
  let mermaidDirty = false;
  let mermaidError = $state("");
  let inserting = $state(false);
  let instance: SceneHandle | null = null;
  let disposed = false;

  const LINK_EVENTS = ["click", "auxclick"];

  function onLinkEvent(event: Event) {
    const target = event.target instanceof Element ? event.target : (event.target as Node | null)?.parentElement;
    const link = target?.closest?.("a[href]");
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenLink(link.getAttribute("href") ?? "");
  }

  function guardLinks(node: Element) {
    for (const type of LINK_EVENTS) node.addEventListener(type, onLinkEvent, true);
    return () => {
      for (const type of LINK_EVENTS) node.removeEventListener(type, onLinkEvent, true);
    };
  }

  function guardRemovedShortcuts(event: KeyboardEvent) {
    if (event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key = String(event.key ?? "").toLowerCase();
    if (key !== "/" && key !== "p") return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  onMount(() => {
    const theme: "light" | "dark" = preferences?.get("drawingTheme") ?? (isDarkBackground(dialog) ? "dark" : "light");
    window.addEventListener("keydown", guardRemovedShortcuts, true);
    const unbind = [guardLinks(stage)];
    const guardedPortals = new WeakSet<Element>();
    const guardPortal = (node: Node) => {
      if (!(node instanceof Element)) return;
      if (node.matches(".excalidraw-modal-container") && !guardedPortals.has(node)) {
        guardedPortals.add(node);
        unbind.push(guardLinks(node));
      }
      for (const portal of node.querySelectorAll?.(".excalidraw-modal-container") ?? []) {
        if (guardedPortals.has(portal)) continue;
        guardedPortals.add(portal);
        unbind.push(guardLinks(portal));
      }
    };
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) guardPortal(node);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    guardPortal(document.body);
    mountScene(stage, {
      theme,
      lang,
      scene,
      onOpenLink,
      onDirty: (value) => {
        dirty = value;
        reportDirty();
      },
      onTheme: (value) => remember("drawingTheme", value),
    }).then((mounted) => {
      if (disposed) {
        mounted.destroy();
        return;
      }
      instance = mounted;
      ready = true;
    }).catch(() => {
      if (!disposed) error = t("No se pudo abrir el diagrama");
    });
    return () => {
      disposed = true;
      window.removeEventListener("keydown", guardRemovedShortcuts, true);
      observer.disconnect();
      for (const stop of unbind) stop();
      instance?.destroy();
      instance = null;
    };
  });

  function reportDirty() {
    onDirty(dirty || mermaidDirty || look !== savedLook);
  }

  /** Closing the window must also ask before losing the code being written. */
  function setMermaidDirty(value: boolean) {
    mermaidDirty = value;
    reportDirty();
  }

  /** Only a convenience for the next drawing, so a failure is not worth a message. */
  function remember(key: string, value: unknown) {
    Promise.resolve(preferences?.set(key, value)).catch(() => {});
  }

  function lookName(id: string) {
    if (id === "dark") return t("Fondo oscuro");
    if (id === "clear-ink") return t("Sin fondo, trazo oscuro");
    if (id === "clear-chalk") return t("Sin fondo, trazo claro");
    return t("Fondo claro");
  }

  function chooseLook(id: string) {
    look = id as LookId;
    remember("drawingLook", id);
    reportDirty();
  }

  async function openMermaid() {
    if (inserting || !instance) return;
    inserting = true;
    error = "";
    try {
      const tools = await (loadMermaid as () => Promise<MermaidModule>)();
      if (disposed) return;
      mermaidError = "";
      mermaid = tools;
    } catch {
      if (!disposed) error = t("No se pudo abrir el diagrama");
    } finally {
      inserting = false;
    }
  }

  function closeMermaid() {
    mermaid = null;
    setMermaidDirty(false);
    dialog?.querySelector<HTMLElement>(".excalidraw")?.focus();
  }

  async function cancelMermaid() {
    if (inserting) return;
    if (mermaidDirty && !(await confirmDiscard())) return;
    if (!disposed) closeMermaid();
  }

  async function insertMermaid(code: string) {
    inserting = true;
    mermaidError = "";
    try {
      // Without the colors of the note, as when a Mermaid diagram is converted.
      const { svg } = await (mermaid as MermaidModule).renderDiagram(code);
      if (disposed) return;
      await (instance as SceneHandle).insertMermaid({ code, svg });
      if (disposed) return;
      closeMermaid();
    } catch {
      if (!disposed) mermaidError = t("No se pudo convertir el diagrama");
    } finally {
      inserting = false;
    }
  }

  async function apply() {
    if (busy || exporting || !instance) return;
    if (scene !== null && isApplied && !dirty && look === savedLook) return onCancel();
    if (!instance.hasElements()) return onApply(null);
    exporting = true;
    error = "";
    try {
      const exported = await instance.export(look);
      if (!disposed) onApply(exported);
    } catch {
      if (!disposed) error = t("No se pudo guardar el diagrama");
    } finally {
      if (!disposed) exporting = false;
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (activeShortcuts.actionFor(event) === "save") {
      event.preventDefault();
      void apply();
    }
  }

  // Native listener so keys stop at the dialog before delegated listeners on the host.
  function guardKeys(node: HTMLElement) {
    node.addEventListener("keydown", onKeyDown);
    return { destroy: () => node.removeEventListener("keydown", onKeyDown) };
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="scene" role="dialog" aria-modal="true" aria-label={t("Diagrama")} tabindex="-1" bind:this={dialog} use:guardKeys>
  <div class="tools">
    <span>{t("Diagrama")}</span>
    {#if loadMermaid}
      <button class="insert" disabled={busy || exporting || inserting || !ready} title={t("Agregar las figuras de un diagrama Mermaid")} onclick={openMermaid}>{t("Insertar Mermaid")}</button>
    {/if}
    <div class="finish">
      <label>
        <span>{t("Imagen")}</span>
        <select value={look} disabled={busy || exporting} title={t("Cómo se ve la imagen en la nota")} onchange={(event) => chooseLook(event.currentTarget.value)}>
          {#each LOOKS as option (option.id)}
            <option value={option.id}>{lookName(option.id)}</option>
          {/each}
        </select>
      </label>
      <button disabled={busy || exporting} onclick={onCancel}>{t("Cancelar")}</button>
      <button class="apply" disabled={busy || exporting || !ready} onclick={apply}>{t("Aplicar")}</button>
    </div>
  </div>
  <div class="stage" bind:this={stage}></div>
  {#if error}<p class="error" role="status">{error}</p>{/if}
</div>

<!-- Outside the dialog above, which keeps the keys for Excalidraw. -->
{#if mermaid}
  <mermaid.DiagramEditor
    code=""
    {t}
    {shortcuts}
    busy={inserting}
    label={t("Insertar Mermaid")}
    action={t("Insertar")}
    failure={mermaidError}
    onDirty={setMermaidDirty}
    onApply={insertMermaid}
    onCancel={cancelMermaid}
  />
{/if}

<style>
  .scene {
    position: absolute;
    inset: 0;
    z-index: 96;
    display: flex;
    flex-direction: column;
    background: var(--cn-bg);
    color: var(--cn-fg);
    outline: none;
  }
  .tools {
    display: flex;
    align-items: center;
    padding: 6px 10px;
    border-bottom: 1px solid var(--cn-line);
    font-size: 12px;
    color: var(--cn-fg-muted);
  }
  .tools .insert { margin-left: 8px; }
  .finish { display: flex; align-items: center; gap: 4px; margin-left: auto; }
  label { display: flex; align-items: center; gap: 6px; margin-right: 8px; }
  select {
    height: 26px;
    padding: 2px 22px 2px 8px;
    font: inherit;
    color: var(--cn-fg);
    /* WebKitGTK paints a native select in light colors whatever its background is. */
    appearance: none;
    -webkit-appearance: none;
    background:
      linear-gradient(45deg, transparent 50%, var(--cn-fg-muted) 50%) right 11px center / 5px 5px no-repeat,
      linear-gradient(-45deg, transparent 50%, var(--cn-fg-muted) 50%) right 6px center / 5px 5px no-repeat,
      var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  select:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tools button {
    height: 26px;
    padding: 2px 8px;
    font-size: 12px;
    color: var(--cn-fg-muted);
    background: none;
    border: 1px solid transparent;
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  .tools button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .tools button:disabled { opacity: 0.4; cursor: default; }
  .tools button:focus-visible { border-color: var(--cn-fg); outline: none; }
  .tools .apply, .tools .apply:hover:not(:disabled) { color: var(--cn-accent-fg); background: var(--cn-accent); }
  .stage { position: relative; flex: 1; min-height: 0; }
  .stage :global(.excalidraw) { width: 100%; height: 100%; }
  .stage :global(.sidebar-trigger__label-element),
  .stage :global(.default-sidebar-trigger),
  .stage :global(.sidebar-trigger),
  .stage :global(.layer-ui__library),
  .stage :global(.default-sidebar .sidebar-triggers .sidebar-tab-trigger:last-of-type),
  .stage :global(.App-toolbar__extra-tools-dropdown [data-testid="toolbar-embeddable"]),
  .stage :global(.App-toolbar__extra-tools-dropdown .dropdown-menu-container > div:not([class])),
  .stage :global(.App-toolbar__extra-tools-dropdown div[style*="font-weight"]),
  .stage :global(li[data-testid="addToLibrary"]),
  .stage :global([data-testid="collab-button"]),
  .stage :global(.collab-button),
  .stage :global(.UserList),
  .stage :global(.UserList-Wrapper),
  .stage :global([data-testid="command-palette-button"]),
  :global(.excalidraw-modal-container .HelpDialog__header) {
    display: none !important;
  }
  .error {
    flex-shrink: 0;
    margin: 0;
    padding: 8px 12px;
    border-top: 1px solid var(--cn-line);
    color: var(--cn-danger);
    font-size: 12px;
  }
</style>
