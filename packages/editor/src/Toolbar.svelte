<script>
  import { getLang } from "@/i18n.js";
  import Icon from "@/Icon.svelte";
  import { createShortcuts } from "@/shortcuts.js";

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
  } = $props();

  // svelte-ignore state_referenced_locally
  const activeShortcuts = shortcuts ?? createShortcuts(null);

  let fmtEl = $state();
  let fmtCanLeft = $state(false);
  let fmtCanRight = $state(false);

  function syncFmtArrows() {
    if (!fmtEl) return;
    fmtCanLeft = fmtEl.scrollLeft > 1;
    fmtCanRight = fmtEl.scrollLeft + fmtEl.clientWidth < fmtEl.scrollWidth - 1;
  }

  function scrollFmt(dir) {
    if (!fmtEl) return;
    const step = Math.max(120, Math.round(fmtEl.clientWidth * 0.65));
    fmtEl.scrollBy({ left: dir * step, behavior: "smooth" });
  }

  function scrollSideways(e) {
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

<div class="toolbar" role="toolbar" onfocusin={(e) => e.target.tagName === "BUTTON" && e.currentTarget.closest(".note-editor")?.querySelector(".doc")?.focus()}>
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
      <button class="fmt-arrow" onmousedown={(e) => e.preventDefault()} onclick={() => scrollFmt(-1)} aria-label={t("Desplazar barra a la izquierda")} title={t("Desplazar barra a la izquierda")}><Icon name="chevronLeft" size={12} /></button>
    {/if}
    <div class="fmt" bind:this={fmtEl} onwheel={scrollSideways} onscroll={syncFmtArrows}>
      <button class:on={active.type === "paragraph"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("paragraph")} title={activeShortcuts.title(t("Texto"), "paragraph")}>P</button>
      {#each [1, 2, 3] as level}
        <button class:on={active.type === "heading" && active.level === level} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("heading", level)} title={activeShortcuts.title(t("Título {level}", { level }), `heading${level}`)}>H{level}</button>
      {/each}
      <span class="sep"></span>
      <button class="b" class:on={active.bold} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onToggleMark("bold")} title={activeShortcuts.title(t("Negrita"), "bold")}>B</button>
      <button class="i" class:on={active.italic} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onToggleMark("italic")} title={activeShortcuts.title(t("Itálica"), "italic")}>I</button>
      <button class="u" class:on={active.underline} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onToggleMark("underline")} title={activeShortcuts.title(t("Subrayado"), "underline")}>U</button>
      <button class="s" class:on={active.strike} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onToggleMark("strike")} title={activeShortcuts.title(t("Tachado"), "strike")}>S</button>
      <button class:on={active.code} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onToggleMark("code")} title={activeShortcuts.title(t("Código"), "code")}>&lt;/&gt;</button>
      <button class:on={active.link} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onOpenLinkBar} title={activeShortcuts.title(t("Link"), "link")}>{t("Link")}</button>
      <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onClearFormatting} title={activeShortcuts.title(t("Limpiar formato"), "clearFormatting")}>{t("Limpiar")}</button>
      <span class="sep"></span>
      <button class:on={active.type === "bullet"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("bullet", 1, true)} title={activeShortcuts.title(t("Viñetas"), "bullet")}>•<span class="lbl sp">{t("Lista")}</span></button>
      <button class:on={active.type === "numbered"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("numbered", 1, true)} title={activeShortcuts.title(t("Numerada"), "numbered")}>1.<span class="lbl sp">{t("Lista")}</span></button>
      <button class:on={active.type === "check"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("check", 1, true)} title={activeShortcuts.title(t("Checks"), "check")}>☑<span class="lbl sp">{t("Tarea")}</span></button>
      <button class:on={active.type === "quote"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("quote", 1, true)} title={t("Cita")}>❝</button>
      <button class:on={active.type === "codeblock"} disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onSetBlockType("codeblock", 1, true)} title={t("Bloque de código")}>{"{ }"}</button>
      <span class="sep"></span>
      <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onPickImages} title={t("Insertar imagen (también pegar o arrastrar)")}>{t("Imagen")}</button>
      <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onDrawDiagram} title={t("Dibujar un diagrama")}>{t("Diagrama")}</button>
      <button class:on={bigImages} onmousedown={(e) => e.preventDefault()} onclick={onToggleBig} title={t("Mostrar las imágenes dentro del texto en vez de «Imagen #N»")}>{t("Ver imágenes")}</button>
      <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onInsertTable} title={t("Insertar tabla")}>{t("Tabla")}</button>
      <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={onInsertDivider} title={t("Insertar divisor")}>―</button>
    </div>
    {#if fmtCanRight}
      <button class="fmt-arrow" onmousedown={(e) => e.preventDefault()} onclick={() => scrollFmt(1)} aria-label={t("Desplazar barra a la derecha")} title={t("Desplazar barra a la derecha")}><Icon name="chevronRight" size={12} /></button>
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
  .sp { margin-left: 0.35em; }
  @container pane (max-width: 620px) {
    .toolbar { flex-direction: column; flex-wrap: nowrap; align-items: stretch; gap: 4px; }
    .toolbar .title { flex: none; width: 100%; }
    .wide-only { display: none; }
    .fmt-wrap { flex: none; width: 100%; max-width: 100%; }
    .toolbar .lbl { display: none; }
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
  .toolbar .b { font-weight: 700; }
  .toolbar .i { font-style: italic; }
  .toolbar .u { text-decoration: underline; }
  .toolbar .s { text-decoration: line-through; }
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
