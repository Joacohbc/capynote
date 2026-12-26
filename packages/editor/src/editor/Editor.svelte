<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { createEditorController } from "@/editor/controller.ts";
  import { createMotion } from "@/editor/motion.ts";
  import { getLang } from "@/i18n.ts";
  import type { EditorController, EditorControllerOptions } from "@/editor/controller.ts";
  import type { Motion } from "@/editor/motion.ts";
  import type { NoteDoc } from "@/document/model.ts";

  interface Props extends Pick<EditorControllerOptions,
    | "token" | "readOnly" | "t" | "limits" | "thresholdWarnings" | "mediaDataFor"
    | "stageFile" | "pickFiles" | "readClipboardImage" | "readText" | "diagramFrom"
    | "importExcalidraw" | "onDiagramOpen" | "onChange" | "onNotice" | "onStateChange"
    | "onChipActivate" | "onPreview" | "onSave" | "openUrl" | "exportSelection" | "shortcuts"
  > {
    doc: NoteDoc | null;
    confirmWarnings: EditorControllerOptions["confirmThresholds"];
    onDestroying?: ((doc: NoteDoc) => void) | null;
    bigImages?: boolean;
    /** Smooth caret and block transitions. */
    animations?: boolean;
    /** Pasted addresses become chips; otherwise, plain links. */
    pastedLinkChips?: boolean;
  }

  let {
    doc,
    readOnly = false,
    token,
    t,
    limits,
    thresholdWarnings,
    confirmWarnings,
    mediaDataFor,
    stageFile,
    pickFiles,
    readClipboardImage,
    readText,
    diagramFrom,
    importExcalidraw = null,
    onDiagramOpen = () => {},
    onChange = () => {},
    onNotice = () => {},
    onStateChange = () => {},
    onChipActivate = () => {},
    onPreview = () => {},
    onSave = () => {},
    openUrl = () => {},
    exportSelection = null,
    onDestroying = null,
    bigImages = false,
    animations = true,
    pastedLinkChips = true,
    shortcuts = null,
  }: Props = $props();

  let root = $state<HTMLElement>();
  let scroller = $state<HTMLElement>();
  let motion: Motion | null = null;
  let controller: EditorController | null = null;
  let loadedDoc: NoteDoc | null = null;

  onMount(() => {
    controller = createEditorController({
      root: root as HTMLElement,
      token,
      readOnly,
      t,
      limits,
      thresholdWarnings,
      confirmThresholds: (warnings) => confirmWarnings(warnings),
      mediaDataFor,
      stageFile,
      pickFiles,
      readClipboardImage,
      diagramFrom,
      importExcalidraw,
      onDiagramOpen: (info) => onDiagramOpen(info),
      readText,
      onChange,
      onNotice,
      onStateChange,
      onChipActivate,
      onPreview,
      onSave,
      openUrl,
      exportSelection,
      isBigImages: () => bigImages,
      isLinkChipOnPaste: () => pastedLinkChips,
      shortcuts,
    });
    controller.start();
    motion = createMotion({ root: root as HTMLElement, layer: scroller as HTMLElement, isEnabled: () => animations });
    if (doc) {
      controller.load(doc);
      loadedDoc = doc;
    }
    onStateChange(controller.getState());
  });

  $effect(() => {
    if (!controller || !doc || doc === loadedDoc) return;
    loadedDoc = doc;
    controller.load(doc, { recordUndo: true });
    onStateChange(controller.getState());
  });

  $effect(() => {
    controller?.setReadOnly(readOnly);
  });

  $effect(() => {
    void animations;
    motion?.refresh();
  });

  $effect(() => {
    getLang();
    controller?.refreshLabels();
  });

  onDestroy(() => {
    if (controller && typeof onDestroying === "function") {
      try {
        onDestroying(controller.getDoc(""));
      } catch {}
    }
    motion?.destroy();
    motion = null;
    controller?.destroy();
    controller = null;
  });

  export function loadDocument(nextDoc: Parameters<EditorController["load"]>[0], options: Parameters<EditorController["load"]>[1] = { recordUndo: true }) {
    controller?.load(nextDoc, options);
  }

  export function getDoc(...args: Parameters<EditorController["getDoc"]>) { return controller?.getDoc(...args); }
  export function getExportDoc(...args: Parameters<EditorController["getExportDoc"]>) { return controller?.getExportDoc(...args); }
  export function content() { return root; }
  export function blocks() { return controller?.blocks() ?? []; }
  export function focus() { controller?.focus(); }
  export function focusFirstBlock() { controller?.focusFirstBlock(); }
  export function focusRoot() { controller?.focusRoot(); }
  export function undo() { controller?.undo(); }
  export function redo() { controller?.redo(); }
  export function setBlockType(...args: Parameters<EditorController["setBlockType"]>) { controller?.setBlockType(...args); }
  export function indent(...args: Parameters<EditorController["indent"]>) { controller?.indent(...args); }
  export function toggleMark(...args: Parameters<EditorController["toggleMark"]>) { controller?.toggleMark(...args); }
  export function clearFormatting() { controller?.clearFormatting(); }
  export function openLinkBar() { controller?.openLinkBar(); }
  export function setLinkUrl(...args: Parameters<EditorController["setLinkUrl"]>) { controller?.setLinkUrl(...args); }
  export function updateLinkBar(...args: Parameters<EditorController["updateLinkBar"]>) { controller?.updateLinkBar(...args); }
  export function openLink() { controller?.openLink(); }
  export function applyLink() { controller?.applyLink(); }
  export function removeLink() { controller?.removeLink(); }
  export function cancelLinkBar() { controller?.cancelLinkBar(); }
  export function insertTable() { return controller?.insertTable(); }
  export function insertDivider() { return controller?.insertDivider(); }
  export function tableOp(...args: Parameters<EditorController["tableOp"]>) { return controller?.tableOp(...args); }
  export function toggleTableWrap() { controller?.toggleTableWrap(); }
  export function focusColumnResize() { return controller?.focusColumnResize(); }
  export function pickImages() { return controller?.pickImages(); }
  export function stageFiles(...args: Parameters<EditorController["stageFiles"]>) { return controller?.stageFiles(...args); }
  export function insertFiles(files: Parameters<EditorController["insertFiles"]>[0]) { return controller?.insertFiles(files); }
  export function selectChip(...args: Parameters<EditorController["selectChip"]>) { controller?.selectChip(...args); }
  export function setChipCaption(...args: Parameters<EditorController["setChipCaption"]>) { controller?.setChipCaption(...args); }
  export function commitCaption() { controller?.commitCaption(); }
  export function removeChip() { controller?.removeChip(); }
  export function replaceChipImage(...args: Parameters<EditorController["replaceChipImage"]>) { return controller?.replaceChipImage(...args) ?? false; }
  export function beginChipInsertion() { return controller?.beginChipInsertion() ?? null; }
  export function confirmFiles(...args: Parameters<EditorController["confirmFiles"]>) { return controller?.confirmFiles(...args) ?? false; }
  export function selectedChip() { return controller?.selectedChip() ?? null; }
  export function holdPreview() { controller?.holdPreview(); }
  export function releasePreview() { controller?.releasePreview(); }
  export function openChip(...args: Parameters<EditorController["openChip"]>) { return controller?.openChip(...args); }
  export function listAttachments() { return controller?.listAttachments() ?? []; }
  export function togglePasteItem(...args: Parameters<EditorController["togglePasteItem"]>) { controller?.togglePasteItem(...args); }
  export function revealItem(...args: Parameters<EditorController["revealItem"]>) { controller?.revealItem(...args); }
</script>

<div class="scroll" bind:this={scroller}>
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events, a11y_mouse_events_have_key_events -->
  <div
    class="doc"
    class:big={bigImages}
    class:hidden={!doc}
    bind:this={root}
    contenteditable={readOnly ? "false" : "true"}
    spellcheck="false"
    role="textbox"
    tabindex="0"
    aria-multiline="true"
    data-note-token={token}
    onbeforeinput={(e) => controller?.onBeforeInput(e as InputEvent)}
    oninput={(e: Event) => controller?.onInput(e as InputEvent)}
    onkeydown={(e) => controller?.onKeyDown(e)}
    onpaste={(e) => controller?.onPaste(e)}
    oncopy={(e) => controller?.onCopy(e)}
    oncut={(e) => controller?.onCut(e)}
    onmousedown={(e) => controller?.onMouseDown(e)}
    ondblclick={(e) => controller?.onDoubleClick(e)}
    onmouseover={(e) => controller?.onMouseOver(e)}
    onmouseout={(e) => controller?.onMouseOut(e)}
    onclick={(e) => controller?.onClick(e)}
    ondrop={(e) => controller?.onDrop(e)}
    ondragover={(e) => e.dataTransfer?.files?.length && e.preventDefault()}
  ></div>
</div>

<style>
  .scroll { position: relative; flex: 1; min-height: 0; overflow: auto; }
  .doc {
    max-width: 860px;
    margin: 0 auto;
    padding: 20px 32px 40vh;
    outline: none;
    font-family: var(--cn-font-body, var(--cn-font-ui));
    font-size: calc(14px * var(--cn-note-zoom, 1));
    line-height: 1.65;
    color: var(--cn-fg);
    caret-color: var(--cn-accent);
    word-wrap: break-word;
    counter-reset: num chip paste;
  }
  .doc:global(.has-smooth-caret) { caret-color: transparent; }
  .scroll > :global(.smooth-caret) {
    position: absolute;
    top: 0;
    left: 0;
    width: 2px;
    background: var(--cn-accent);
    pointer-events: none;
    transition-property: transform, height;
    transition-timing-function: ease-out;
    will-change: transform;
  }
  .scroll > :global(.smooth-caret[hidden]) { display: none; }
  .doc.hidden { visibility: hidden; }
  .doc :global(> *) { margin: 0 0 6px; }
  .doc :global(h1) { font-size: 1.7em; line-height: 1.25; margin: 14px 0 8px; }
  .doc :global(h2) { font-size: 1.4em; line-height: 1.3; margin: 12px 0 6px; }
  .doc :global(h3) { font-size: 1.2em; margin: 10px 0 4px; }
  .doc :global(h4), .doc :global(h5), .doc :global(h6) { font-size: 1em; margin: 8px 0 4px; }
  .doc :global(blockquote) { border-left: 3px solid var(--cn-line-focus); padding-left: 12px; color: var(--cn-fg-muted); }
  .doc :global(pre) {
    font-family: var(--cn-font-editor);
    font-size: 0.92em;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    padding: 10px 12px;
    white-space: pre-wrap;
    tab-size: 2;
  }
  .doc :global(code) {
    font-family: var(--cn-font-editor);
    font-size: 0.92em;
    background: var(--cn-bg-raised);
    border-radius: var(--cn-radius-chip);
    padding: 1px 4px;
  }
  .doc :global(a) { color: var(--cn-accent); text-decoration: underline; text-underline-offset: 2px; cursor: text; }
  .doc :global(hr) { border: 0; border-top: 1px solid var(--cn-line-focus); margin: 14px 0; }
  .doc :global(.nlist) { position: relative; --i: 0; padding-left: calc(24px + var(--i) * 22px); }
  .doc :global(.nlist[data-indent="1"]) { --i: 1; }
  .doc :global(.nlist[data-indent="2"]) { --i: 2; }
  .doc :global(.nlist[data-indent="3"]) { --i: 3; }
  .doc :global(.nlist[data-indent="4"]) { --i: 4; }
  .doc :global(.nlist::before) { position: absolute; left: calc(var(--i) * 22px); width: 20px; color: var(--cn-fg-muted); text-align: center; }
  .doc :global(.nlist[data-type="bullet"]::before) { content: "•"; }
  .doc :global(.nlist[data-type="numbered"]) { counter-increment: num; }
  .doc :global(:not(.nlist[data-type="numbered"]) + .nlist[data-type="numbered"]),
  .doc :global(.nlist[data-type="numbered"]:first-child) { counter-reset: num 1; counter-increment: none; }
  .doc :global(.nlist[data-type="numbered"]::before) {
    content: counter(num) ".";
    font-variant-numeric: tabular-nums;
    left: calc(var(--i) * 22px - 16px);
    width: 34px;
    padding-right: 2px;
    text-align: right;
    white-space: nowrap;
    box-sizing: border-box;
  }
  .doc :global(.nlist[data-type="check"]::before) {
    content: "";
    top: 0.35em;
    left: calc(var(--i) * 22px + 3px);
    width: 13px;
    height: 13px;
    border: 1.5px solid var(--cn-fg-muted);
    border-radius: 4px;
    cursor: pointer;
    box-sizing: border-box;
  }
  .doc :global(.nlist[data-type="check"][data-checked="true"]::before) { background: var(--cn-accent); border-color: var(--cn-accent); }
  .doc :global(.nlist[data-type="check"][data-checked="true"]) { color: var(--cn-fg-muted); text-decoration: line-through; }
  .doc :global(table) { border-collapse: collapse; margin: 8px 0; }
  .doc :global(td) { position: relative; border: 1px solid var(--cn-line-focus); padding: 4px 10px; min-width: 60px; vertical-align: top; }
  .doc :global(table.table-resized) { min-width: 0; }
  .doc :global(table.cells-wrap:not(.table-resized)) { width: 100%; max-width: 100%; min-width: 0; }
  .doc :global(table.cells-wrap td) { min-width: 60px; word-break: normal; overflow-wrap: break-word; }
  .doc :global(table.cells-truncate) { table-layout: fixed; width: 100%; min-width: 0; max-width: 100%; }
  .doc :global(table.cells-truncate td) { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .doc :global(.col-resize) {
    position: absolute;
    top: 0;
    right: 0;
    z-index: 2;
    width: 10px;
    height: 100%;
    cursor: col-resize;
    outline: none;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .doc :global(.col-resize::after) {
    content: "";
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    width: 2px;
    background: var(--cn-accent);
    opacity: 0;
    transition: opacity var(--cn-ease);
  }
  .doc :global(td:hover > .col-resize::after),
  .doc :global(.col-resize:hover::after),
  .doc :global(.col-resize:focus-visible::after),
  .doc :global(.col-resize.kbd-focus::after),
  .doc :global(.col-resize:active::after) { opacity: 1; }
  .doc :global(table.table-measure-clone) {
    position: absolute;
    visibility: hidden;
    left: -99999px;
    top: 0;
    pointer-events: none;
    table-layout: auto;
    width: max-content;
    max-width: none;
    min-width: 0;
    margin: 0;
  }
  .doc :global(table.table-measure-clone td),
  .doc :global(table.table-measure-clone th) {
    white-space: nowrap;
    width: auto;
    max-width: none;
    min-width: 0;
    overflow: visible;
    text-overflow: clip;
  }
  .doc :global(.linkchip) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    height: 1.55em;
    padding: 0 7px;
    margin: 0 2px;
    vertical-align: bottom;
    font-size: 0.92em;
    line-height: 1;
    color: var(--cn-fg);
    text-decoration: none;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line-focus);
    border-radius: var(--cn-radius-chip);
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
    transition: border-color var(--cn-ease);
  }
  .doc :global(.linkchip svg), .doc :global(.nchip svg) { width: 1em; height: 1em; flex-shrink: 0; }
  .doc :global(.linkchip svg.filled), .doc :global(.nchip svg.filled) { fill: currentColor; }
  .doc :global(.linkchip svg.stroked), .doc :global(.nchip svg.stroked) { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .doc :global(.linkchip-title) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.5; }
  .doc :global(.linkchip:hover), .doc :global(.linkchip.selected) { border-color: var(--cn-accent); }
  .doc :global(.linkchip.selected) { outline: 1px solid var(--cn-accent); outline-offset: 1px; }
  .doc :global(.nchip) {
    counter-increment: chip;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 1.55em;
    padding: 0 8px;
    margin: 0 2px;
    vertical-align: 0.05em;
    line-height: 1;
    font-size: 0.85em;
    color: var(--cn-accent);
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-chip);
    cursor: pointer;
    user-select: none;
    white-space: nowrap;
    transition: border-color var(--cn-ease);
  }
  /* Out of the flow: as the first item, it would set the baseline of the chip and lift it from the line. */
  .doc :global(.nchip[data-media]) { position: relative; padding-left: calc(14px + 1em); }
  .doc :global(.nchip svg) { position: absolute; left: 8px; }
  .doc :global(.nchip::before) { content: attr(data-kind) " #" counter(chip); font-variant-numeric: tabular-nums; }
  .doc :global(.nchip[data-caption]:not([data-caption=""])::after) {
    content: attr(data-caption);
    color: var(--cn-fg-muted);
    max-width: 24ch;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .doc :global(.nchip:hover),
  .doc :global(.nchip.flash) { border-color: var(--cn-accent); }
  .doc :global(.nchip.selected) {
    border-color: var(--cn-accent);
    outline: 1px solid var(--cn-accent);
    outline-offset: 1px;
    background: color-mix(in srgb, var(--cn-accent) 14%, var(--cn-bg-raised));
  }
  .doc :global(.nchip.broken) { border-style: dashed; border-color: var(--cn-danger); }
  .doc.big :global(.nchip:not([data-media])) {
    width: var(--w);
    height: var(--h);
    max-width: 100%;
    padding: 0;
    margin: 4px 2px;
    vertical-align: middle;
    background-image: var(--img);
    background-size: contain;
    background-repeat: no-repeat;
    background-position: center;
    border-radius: var(--cn-radius-ctl);
  }
  .doc.big :global(.nchip:not([data-media])::before),
  .doc.big :global(.nchip:not([data-media])::after) { content: none; }
  .doc :global(pre[data-extra*='"paste":true']) { counter-increment: paste; position: relative; padding-top: 30px; }
  .doc :global(pre[data-extra*='"paste":true']::before) {
    content: attr(data-paste-label) " #" counter(paste) " · " attr(data-lines-label);
    position: absolute;
    top: 7px;
    left: 12px;
    font-family: var(--cn-font-ui);
    font-size: 12px;
    color: var(--cn-accent);
    cursor: pointer;
  }
  .doc :global(pre[data-extra*='"paste":true']:not([data-open="true"])) {
    height: 30px;
    overflow: hidden;
    padding-bottom: 0;
    cursor: pointer;
    user-select: none;
  }
  .doc :global(pre[data-extra*='"paste":true']:not([data-open="true"])::after) {
    content: attr(data-open-hint);
    position: absolute;
    top: 7px;
    right: 12px;
    font-family: var(--cn-font-ui);
    font-size: 11px;
    color: var(--cn-fg-faint);
  }
  .doc :global(pre[data-extra*='"paste":true'].flash) { border-color: var(--cn-accent); }
  /* The browser does not highlight what cannot be selected by hand; the shadow also covers a picture. */
  .doc :global(.in-selection) { box-shadow: inset 0 0 0 100vmax color-mix(in srgb, var(--cn-accent) 30%, transparent); }
  .doc :global(::selection) { background: color-mix(in srgb, var(--cn-accent) 30%, transparent); }
</style>
