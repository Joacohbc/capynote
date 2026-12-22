<script>
  import { onMount } from "svelte";
  import { isDarkBackground } from "@/editor/theme.js";
  import { mountScene } from "@/excalidraw/render.js";

  let { t, lang, scene = null, busy = false, onDirty = () => {}, onApply = () => {}, onCancel = () => {} } = $props();

  let dialog = $state();
  let stage = $state();
  let ready = $state(false);
  let dirty = $state(false);
  let exporting = $state(false);
  let error = $state("");
  let instance = null;
  let disposed = false;

  onMount(() => {
    const theme = isDarkBackground(dialog) ? "dark" : "light";
    mountScene(stage, {
      theme,
      lang,
      scene,
      onDirty: (value) => {
        dirty = value;
        onDirty(value);
      },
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
      instance?.destroy();
      instance = null;
    };
  });

  async function apply() {
    if (busy || exporting || !instance) return;
    if (scene !== null && !dirty) return onCancel();
    if (!instance.hasElements()) return onApply(null);
    exporting = true;
    error = "";
    try {
      const exported = await instance.export();
      if (!disposed) onApply(exported);
    } catch {
      if (!disposed) error = t("No se pudo guardar el diagrama");
    } finally {
      if (!disposed) exporting = false;
    }
  }

  function onKeyDown(event) {
    event.stopPropagation();
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void apply();
    }
  }

  // Native listener so keys stop at the dialog before delegated listeners on the host.
  function guardKeys(node) {
    node.addEventListener("keydown", onKeyDown);
    return { destroy: () => node.removeEventListener("keydown", onKeyDown) };
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="scene" role="dialog" aria-modal="true" aria-label={t("Diagrama")} tabindex="-1" bind:this={dialog} use:guardKeys>
  <div class="tools">
    <span>{t("Diagrama")}</span>
    <div class="finish">
      <button disabled={busy || exporting} onclick={onCancel}>{t("Cancelar")}</button>
      <button class="apply" disabled={busy || exporting || !ready} onclick={apply}>{t("Aplicar")}</button>
    </div>
  </div>
  <div class="stage" bind:this={stage}></div>
  {#if error}<p class="error" role="status">{error}</p>{/if}
</div>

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
  .finish { display: flex; gap: 4px; margin-left: auto; }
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
  .error {
    flex-shrink: 0;
    margin: 0;
    padding: 8px 12px;
    border-top: 1px solid var(--cn-line);
    color: var(--cn-danger);
    font-size: 12px;
  }
</style>
