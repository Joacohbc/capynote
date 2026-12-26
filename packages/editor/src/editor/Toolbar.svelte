<script lang="ts">
  import { getLang } from "@/i18n.ts";
  import Icon from "@/ui/Icon.svelte";
  import IconButton from "@/ui/IconButton.svelte";
  import { createShortcuts } from "@/preferences/shortcuts.ts";
  import type { EditorActiveFormat, EditorMark } from "@/editor/controller.ts";
  import type { TextBlockType } from "@/document/model.ts";
  import type { Translate } from "@/host.ts";
  import type { Shortcuts } from "@/preferences/shortcuts.ts";

  interface Props {
    title?: string;
    readOnly?: boolean;
    active?: EditorActiveFormat;
    bigImages?: boolean;
    shortcuts?: Shortcuts | null;
    t: Translate;
    onTitleInput?: (value: string) => void;
    onSetBlockType?: (type: TextBlockType, level?: number, toggle?: boolean) => void;
    onToggleMark?: (mark: EditorMark) => void;
    onClearFormatting?: () => void;
    onOpenLinkBar?: () => void;
    onPickImages?: () => void;
    onDrawDiagram?: () => void;
    onToggleBig?: () => void;
    onInsertTable?: () => void;
    onInsertDivider?: () => void;
  }

  let {
    title = "",
    readOnly = false,
    active = { type: "paragraph", level: 0, bold: false, italic: false, underline: false, strike: false, code: false, link: false },
    bigImages = false,
    shortcuts = null,
    t,
    onTitleInput = () => {},
    onSetBlockType = () => {},
    onToggleMark = () => {},
    onClearFormatting = () => {},
    onOpenLinkBar = () => {},
    onPickImages = () => {},
    onDrawDiagram = () => {},
    onToggleBig = () => {},
    onInsertTable = () => {},
    onInsertDivider = () => {},
  }: Props = $props();

  // svelte-ignore state_referenced_locally
  const activeShortcuts = shortcuts ?? createShortcuts(null);

  const keepSelection = (event: MouseEvent) => event.preventDefault();

  let fmtEl = $state<HTMLElement>();
  let fmtCanLeft = $state(false);
  let fmtCanRight = $state(false);

  function syncFmtArrows() {
    if (!fmtEl) return;
    fmtCanLeft = fmtEl.scrollLeft > 1;
    fmtCanRight = fmtEl.scrollLeft + fmtEl.clientWidth < fmtEl.scrollWidth - 1;
  }

  function scrollFmt(dir: number) {
    if (!fmtEl) return;
    const step = Math.max(120, Math.round(fmtEl.clientWidth * 0.65));
    fmtEl.scrollBy({ left: dir * step, behavior: "smooth" });
  }

  function scrollSideways(e: WheelEvent & { currentTarget: EventTarget & HTMLDivElement }) {
    const el = e.currentTarget;
    if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault();
    el.scrollLeft += e.deltaY;
  }

  // A change of language changes the width of the buttons but not that of the bar.
  $effect(() => {
    getLang();
    syncFmtArrows();
  });

  $effect(() => {
    if (!fmtEl) return;
    syncFmtArrows();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncFmtArrows);
    ro.observe(fmtEl);
    if (fmtEl.parentElement) ro.observe(fmtEl.parentElement);
    return () => ro.disconnect();
  });
</script>

<div class="toolbar" role="toolbar" onfocusin={(e) => (e.target as Element).tagName === "BUTTON" && e.currentTarget.closest(".note-editor")?.querySelector<HTMLElement>(".doc")?.focus()}>
  <input
    class="title"
    value={title}
    oninput={(e) => onTitleInput(e.currentTarget.value)}
    placeholder={t("Título")}
    spellcheck="false"
    disabled={readOnly}
  />
  <span class="sep wide-only"></span>
  <!-- One row that scrolls sideways with arrows when the panel is narrow, instead of wrapping. -->
  <div class="fmt-wrap">
    {#if fmtCanLeft}
      <button class="fmt-arrow" onmousedown={keepSelection} onclick={() => scrollFmt(-1)} aria-label={t("Desplazar barra a la izquierda")} title={t("Desplazar barra a la izquierda")}><Icon name="chevronLeft" small /></button>
    {/if}
    <div class="fmt" bind:this={fmtEl} onwheel={scrollSideways} onscroll={syncFmtArrows}>
      <button class:on={active.type === "paragraph"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("paragraph")} title={activeShortcuts.title(t("Texto"), "paragraph")}>P</button>
      {#each [1, 2, 3] as level}
        <button class:on={active.type === "heading" && active.level === level} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("heading", level)} title={activeShortcuts.title(t("Título {level}", { level }), `heading${level}`)}>H{level}</button>
      {/each}
      <span class="sep"></span>
      <IconButton icon="bold" label={t("Negrita")} title={activeShortcuts.title(t("Negrita"), "bold")} on={active.bold} disabled={readOnly} onmousedown={keepSelection} onclick={() => onToggleMark("bold")} />
      <IconButton icon="italic" label={t("Itálica")} title={activeShortcuts.title(t("Itálica"), "italic")} on={active.italic} disabled={readOnly} onmousedown={keepSelection} onclick={() => onToggleMark("italic")} />
      <IconButton icon="underline" label={t("Subrayado")} title={activeShortcuts.title(t("Subrayado"), "underline")} on={active.underline} disabled={readOnly} onmousedown={keepSelection} onclick={() => onToggleMark("underline")} />
      <IconButton icon="strike" label={t("Tachado")} title={activeShortcuts.title(t("Tachado"), "strike")} on={active.strike} disabled={readOnly} onmousedown={keepSelection} onclick={() => onToggleMark("strike")} />
      <IconButton icon="code" label={t("Código")} title={activeShortcuts.title(t("Código"), "code")} on={active.code} disabled={readOnly} onmousedown={keepSelection} onclick={() => onToggleMark("code")} />
      <IconButton icon="link" label={t("Link")} title={activeShortcuts.title(t("Link"), "link")} on={active.link} disabled={readOnly} onmousedown={keepSelection} onclick={onOpenLinkBar} />
      <IconButton icon="clearFormat" label={t("Limpiar formato")} title={activeShortcuts.title(t("Limpiar formato"), "clearFormatting")} disabled={readOnly} onmousedown={keepSelection} onclick={onClearFormatting} />
      <span class="sep"></span>
      <IconButton icon="bullets" label={t("Viñetas")} title={activeShortcuts.title(t("Viñetas"), "bullet")} on={active.type === "bullet"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("bullet", 1, true)} />
      <IconButton icon="numbers" label={t("Numerada")} title={activeShortcuts.title(t("Numerada"), "numbered")} on={active.type === "numbered"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("numbered", 1, true)} />
      <IconButton icon="checks" label={t("Checks")} title={activeShortcuts.title(t("Checks"), "check")} on={active.type === "check"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("check", 1, true)} />
      <IconButton icon="quote" label={t("Cita")} on={active.type === "quote"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("quote", 1, true)} />
      <IconButton icon="braces" label={t("Bloque de código")} on={active.type === "codeblock"} disabled={readOnly} onmousedown={keepSelection} onclick={() => onSetBlockType("codeblock", 1, true)} />
      <span class="sep"></span>
      <IconButton icon="image" label={t("Insertar imagen (también pegar o arrastrar)")} disabled={readOnly} onmousedown={keepSelection} onclick={onPickImages} />
      <IconButton icon="shapes" label={t("Dibujar un diagrama")} disabled={readOnly} onmousedown={keepSelection} onclick={onDrawDiagram} />
      <IconButton icon="eye" label={t("Mostrar las imágenes dentro del texto en vez de «Imagen #N»")} on={bigImages} onmousedown={keepSelection} onclick={onToggleBig} />
      <IconButton icon="table" label={t("Insertar tabla")} disabled={readOnly} onmousedown={keepSelection} onclick={onInsertTable} />
      <IconButton icon="minus" label={t("Insertar divisor")} disabled={readOnly} onmousedown={keepSelection} onclick={onInsertDivider} />
    </div>
    {#if fmtCanRight}
      <button class="fmt-arrow" onmousedown={keepSelection} onclick={() => scrollFmt(1)} aria-label={t("Desplazar barra a la derecha")} title={t("Desplazar barra a la derecha")}><Icon name="chevronRight" small /></button>
    {/if}
  </div>
</div>

<style>
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--cn-line);
    flex-shrink: 0;
  }
  .fmt-wrap { display: flex; align-items: center; gap: 2px; flex: 1 1 0; min-width: 0; }
  .fmt { display: flex; align-items: center; gap: 2px; flex: 1 1 0; min-width: 0; overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
  .fmt::-webkit-scrollbar { display: none; }
  .fmt > * { flex-shrink: 0; }
  .toolbar button.fmt-arrow {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    min-width: 20px;
    width: 20px;
    padding: 0;
    color: var(--cn-fg-muted);
  }
  @container pane (max-width: 620px) {
    .toolbar { flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 4px; }
    .toolbar .title { flex: none; width: 100%; }
    .wide-only { display: none; }
    .fmt-wrap { flex: none; width: 100%; max-width: 100%; }
  }
  .toolbar button {
    background: none;
    border: 1px solid transparent;
    color: var(--cn-fg-muted);
    border-radius: var(--cn-radius-ctl);
    padding: 2px 7px;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    min-width: 26px;
    height: 26px;
    transition: background var(--cn-ease), color var(--cn-ease);
  }
  .toolbar button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .toolbar button.on { background: var(--cn-bg-selected); color: var(--cn-fg); }
  .toolbar button:disabled { opacity: 0.4; cursor: default; }
  .sep { width: 1px; height: 16px; background: var(--cn-line); margin: 0 4px; }
  .title {
    flex: 0 1 220px;
    min-width: 80px;
    height: 26px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--cn-radius-ctl);
    color: var(--cn-fg);
    font: inherit;
    font-weight: 600;
    padding: 0 6px;
  }
  .title:hover,
  .title:focus { border-color: var(--cn-line); background: var(--cn-bg-raised); outline: none; }
</style>
