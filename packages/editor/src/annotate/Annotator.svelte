<script>
  import { onMount } from "svelte";
  import { createLayerHistory, drawLayers, layerAt, shapeFromDrag } from "@/annotate/layers.js";

  let { image, width, height, layers, t, busy = false, onDirty = () => {}, onApply, onCancel } = $props();

  // svelte-ignore state_referenced_locally
  const INKS = [
    ["--cn-ink-red", t("Rojo")],
    ["--cn-ink-yellow", t("Amarillo")],
    ["--cn-ink-green", t("Verde")],
    ["--cn-ink-blue", t("Azul")],
    ["--cn-ink-black", t("Negro")],
    ["--cn-ink-white", t("Blanco")],
  ];
  // svelte-ignore state_referenced_locally
  const TOOLS = [["arrow", t("Flecha")], ["rect", t("Rectángulo")], ["erase", t("Borrar trazo")]];
  const MAX_ZOOM = 3;
  const PICK_TOLERANCE = 6;

  // The editor mounts once per image, so its props are only read as initial values.
  // svelte-ignore state_referenced_locally
  const history = createLayerHistory(layers);
  // svelte-ignore state_referenced_locally
  const unit = Math.max(1, Math.max(width, height) / 400);
  // svelte-ignore state_referenced_locally
  const widths = [[t("Fino"), 1], [t("Medio"), 2], [t("Grueso"), 4]].map(([label, factor]) => ({ label, value: Math.round(unit * factor) }));

  let dialog = $state();
  let stage = $state();
  let canvas = $state();
  let inks = $state([]);
  let tool = $state("arrow");
  let color = $state("");
  let stroke = $state(widths[1].value);
  let undoable = $state({ canUndo: false, canRedo: false });
  let backdrop = null;
  let scale = 1;
  let drag = null;
  let frame = 0;

  onMount(() => {
    inks = INKS.map(([token, label]) => ({ label, value: inkColor(token) })).filter((ink) => ink.value.startsWith("#"));
    color = inks[0]?.value ?? "";
    dialog.focus();
    fit();
    return () => cancelAnimationFrame(frame);
  });

  /** Resolves a theme token to the `#rrggbb` that layers store. */
  function inkColor(token) {
    const context = canvas.getContext("2d");
    context.fillStyle = getComputedStyle(dialog).getPropertyValue(token).trim();
    return context.fillStyle;
  }

  function fit() {
    scale = Math.min(MAX_ZOOM, stage.clientWidth / width, stage.clientHeight / height);
    const ratio = window.devicePixelRatio || 1;
    canvas.style.width = `${width * scale}px`;
    canvas.style.height = `${height * scale}px`;
    canvas.width = Math.max(1, Math.round(width * scale * ratio));
    canvas.height = Math.max(1, Math.round(height * scale * ratio));
    // Scaling a photo on every pointer move is slow, so it is scaled once per size.
    backdrop = canvas.ownerDocument.createElement("canvas");
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    backdrop.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    draw();
  }

  function draw() {
    const context = canvas.getContext("2d");
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.drawImage(backdrop, 0, 0, width, height);
    const pending = drag ? shapeFromDrag(tool, drag.from, drag.to, { color, width: stroke }) : null;
    drawLayers(context, pending ? [...history.layers, pending] : history.layers);
  }

  function scheduleDraw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }

  function refresh() {
    undoable = { canUndo: history.canUndo, canRedo: history.canRedo };
    onDirty(history.dirty);
    draw();
    // A focused button that becomes disabled would send the next shortcut to the page behind.
    dialog.focus();
  }

  function push(next) {
    history.push(next);
    refresh();
  }

  function undo() {
    history.undo();
    refresh();
  }

  function redo() {
    history.redo();
    refresh();
  }

  function pointOf(event) {
    const box = canvas.getBoundingClientRect();
    const clamp = (value, max) => Math.max(0, Math.min(max, value));
    return {
      x: clamp(((event.clientX - box.left) / box.width) * width, width),
      y: clamp(((event.clientY - box.top) / box.height) * height, height),
    };
  }

  function onPointerDown(event) {
    if (event.button !== 0 || busy) return;
    const point = pointOf(event);
    if (tool === "erase") {
      const index = layerAt(history.layers, point, PICK_TOLERANCE / scale);
      if (index >= 0) push(history.layers.toSpliced(index, 1));
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    drag = { from: point, to: point };
  }

  function onPointerMove(event) {
    if (!drag) return;
    drag.to = pointOf(event);
    scheduleDraw();
  }

  function onPointerUp(event) {
    if (!drag) return;
    const shape = shapeFromDrag(tool, drag.from, pointOf(event), { color, width: stroke });
    drag = null;
    if (shape) push([...history.layers, shape]);
    else draw();
  }

  function onPointerCancel() {
    drag = null;
    draw();
  }

  function apply() {
    if (!busy) onApply(history.layers, history.dirty);
  }

  function keepFocusInside(event) {
    const buttons = [...dialog.querySelectorAll("button:not(:disabled)")];
    const [edge, target] = event.shiftKey ? [buttons[0], buttons.at(-1)] : [buttons.at(-1), buttons[0]];
    const focused = dialog.ownerDocument.activeElement;
    if (focused !== edge && !(event.shiftKey && focused === dialog)) return;
    event.preventDefault();
    target?.focus();
  }

  function onKeyDown(event) {
    // The note behind must not react to shortcuts while its image is being edited.
    event.stopPropagation();
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const run = (action) => {
      event.preventDefault();
      if (!busy) action();
    };
    if (key === "tab") return keepFocusInside(event);
    if (key === "escape") return run(drag ? onPointerCancel : onCancel);
    if (ctrl && key === "s") return run(apply);
    if (ctrl && (key === "y" || (event.shiftKey && key === "z"))) return run(redo);
    if (ctrl && key === "z") return run(undo);
  }
</script>

<svelte:window onresize={fit} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="annotator" role="dialog" aria-modal="true" aria-label={t("Anotar imagen")} tabindex="-1" bind:this={dialog} onkeydown={onKeyDown}>
  <div class="tools">
    {#each TOOLS as [value, label] (value)}
      <button class:on={tool === value} aria-pressed={tool === value} onclick={() => { tool = value; }}>{label}</button>
    {/each}
    <span class="sep"></span>
    {#each inks as ink (ink.label)}
      <button class="ink" class:on={color === ink.value} aria-pressed={color === ink.value} title={ink.label} aria-label={ink.label} onclick={() => { color = ink.value; }}>
        <span style:background={ink.value}></span>
      </button>
    {/each}
    <span class="sep"></span>
    {#each widths as option (option.label)}
      <button class:on={stroke === option.value} aria-pressed={stroke === option.value} onclick={() => { stroke = option.value; }}>{option.label}</button>
    {/each}
    <span class="sep"></span>
    <button disabled={!undoable.canUndo} title={t("Deshacer (Ctrl+Z)")} aria-label={t("Deshacer (Ctrl+Z)")} onclick={undo}>↶</button>
    <button disabled={!undoable.canRedo} title={t("Rehacer (Ctrl+Y)")} aria-label={t("Rehacer (Ctrl+Y)")} onclick={redo}>↷</button>
    <div class="finish">
      <button disabled={busy} onclick={onCancel}>{t("Cancelar")}</button>
      <button class="apply" disabled={busy} onclick={apply}>{t("Aplicar")}</button>
    </div>
  </div>
  <div class="stage" bind:this={stage}>
    <canvas
      bind:this={canvas}
      class:erase={tool === "erase"}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerCancel}
    ></canvas>
  </div>
</div>

<style>
  .annotator {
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
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--cn-line);
    font-size: 12px;
  }
  .tools button {
    min-width: 26px;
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
  .tools button.on { background: var(--cn-bg-selected); color: var(--cn-fg); }
  .tools button:disabled { opacity: 0.4; cursor: default; }
  .tools button:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tools .ink { display: grid; place-items: center; padding: 0; }
  .tools .ink.on { border-color: var(--cn-accent); }
  .ink span { width: 14px; height: 14px; border: 1px solid var(--cn-line-focus); border-radius: 50%; }
  .tools .apply { color: var(--cn-accent-fg); background: var(--cn-accent); }
  .tools .apply:hover:not(:disabled) { color: var(--cn-accent-fg); background: var(--cn-accent); }
  .sep { width: 1px; height: 16px; margin: 0 4px; background: var(--cn-line); }
  .finish { display: flex; gap: 4px; margin-left: auto; }
  .stage { display: grid; flex: 1; place-items: center; min-height: 0; margin: 12px; overflow: hidden; }
  canvas { display: block; cursor: crosshair; touch-action: none; }
  canvas.erase { cursor: pointer; }
</style>
