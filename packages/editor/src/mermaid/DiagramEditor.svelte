<script lang="ts">
  import { onMount } from "svelte";
  import { diagramTheme, renderDiagram } from "@/mermaid/render.ts";
  import { MAX_CODE_CHARS } from "@/mermaid/source.ts";
  import { createShortcuts } from "@/preferences/shortcuts.ts";
  import type { Translate } from "@/host.ts";
  import type { Shortcuts } from "@/preferences/shortcuts.ts";

  interface Props {
    code: string;
    t: Translate;
    shortcuts?: Shortcuts | null;
    busy?: boolean;
    label?: string;
    action?: string;
    failure?: string;
    onDirty?: (dirty: boolean) => void;
    onApply: (code: string) => void;
    onCancel: () => void;
  }

  let { code, t, shortcuts = null, busy = false, label = t("Editar diagrama"), action = t("Aplicar"), failure = "", onDirty = () => {}, onApply, onCancel }: Props = $props();

  // svelte-ignore state_referenced_locally
  const activeShortcuts = shortcuts ?? createShortcuts(null);

  const PREVIEW_DELAY_MS = 200;

  // The editor mounts once per diagram, so its props are only read as initial values.
  // svelte-ignore state_referenced_locally
  let text = $state(code);
  let dialog = $state() as HTMLDivElement;
  let input = $state() as HTMLTextAreaElement;
  let url = $state("");
  let error = $state("");
  let timer = 0;
  let latest = 0;
  const isBlank = $derived(!text.trim());

  onMount(() => {
    input.focus();
    preview();
    return () => {
      latest = -1;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
  });

  /** The last valid drawing stays while the code has errors. */
  async function preview() {
    const run = ++latest;
    if (isBlank) {
      error = "";
      return;
    }
    const outcome: { svg?: string; cause?: unknown } = await renderDiagram(text, diagramTheme(dialog)).catch((cause: unknown) => ({ cause }));
    if (run !== latest) return;
    error = outcome.cause ? String((outcome.cause as { message?: unknown }).message ?? outcome.cause) : "";
    if (error) return;
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([outcome.svg as string], { type: "image/svg+xml" }));
  }

  function onInput(event: Event & { currentTarget: EventTarget & HTMLTextAreaElement }) {
    text = event.currentTarget.value;
    onDirty(text !== code);
    clearTimeout(timer);
    timer = setTimeout(preview, PREVIEW_DELAY_MS);
  }

  function apply() {
    if (!busy && !isBlank) onApply(text);
  }

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const ctrl = event.ctrlKey || event.metaKey;
    const run = (action: () => void) => { event.preventDefault(); action(); };
    if (event.key === "Escape") return run(onCancel);
    if (ctrl && event.key === "Enter") return run(apply);
    if (activeShortcuts.actionFor(event) === "save") return run(apply);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="diagram" role="dialog" aria-modal="true" aria-label={label} tabindex="-1" bind:this={dialog} onkeydown={onKeyDown}>
  <div class="tools">
    <span>{t("Diagrama Mermaid")}</span>
    <div class="finish">
      <button disabled={busy} onclick={onCancel}>{t("Cancelar")}</button>
      <button class="apply" disabled={busy || isBlank || Boolean(error)} onclick={apply}>{action}</button>
    </div>
  </div>
  <div class="panes">
    <textarea bind:this={input} value={text} maxlength={MAX_CODE_CHARS} spellcheck="false" aria-label={t("Código del diagrama")} oninput={onInput}></textarea>
    <div class="view">
      {#if url}<img src={url} alt={t("Vista previa")} />{/if}
    </div>
  </div>
  {#if error}
    <p class="error" role="status"><strong>{t("El código tiene un error")}</strong>{"\n"}{error}</p>
  {:else if failure}
    <p class="error" role="status">{failure}</p>
  {/if}
</div>

<style>
  .diagram {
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
  .panes { display: flex; flex: 1; min-height: 0; }
  textarea {
    flex: 1;
    min-width: 0;
    padding: 12px;
    color: var(--cn-fg);
    background: var(--cn-bg-card);
    border: 0;
    border-right: 1px solid var(--cn-line);
    outline: none;
    font: 13px/1.5 var(--cn-font-mono);
    white-space: pre;
    resize: none;
  }
  .view { display: grid; flex: 1; place-items: center; min-width: 0; padding: 12px; overflow: hidden; }
  .view img { max-width: 100%; max-height: 100%; min-height: 0; object-fit: contain; }
  .error {
    flex-shrink: 0;
    max-height: 30%;
    margin: 0;
    padding: 8px 12px;
    overflow: auto;
    border-top: 1px solid var(--cn-line);
    color: var(--cn-danger);
    font: 12px/1.4 var(--cn-font-mono);
    white-space: pre-wrap;
  }
  @container pane (max-width: 640px) {
    .panes { flex-direction: column; }
    textarea { border-right: 0; border-bottom: 1px solid var(--cn-line); }
  }
</style>
