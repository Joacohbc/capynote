<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import Icon from "@/ui/Icon.svelte";
  import { keepFocusInside } from "@/ui/focus.ts";
  import { hexColor } from "@/annotate/color.ts";
  import { areaFromDrag, blockSize, cropLayers, editableEdits, edgeColor, editedBase, hidesContent, spaceOn, withoutLastEdit } from "@/annotate/edits.ts";
  import {
    ANNOTATION_VERSION,
    EDITED_VERSION,
    LINE_HEIGHT,
    MAX_TEXT_LENGTH,
    TEXT_FONT,
    createAnnotationHistory,
    drawLayers,
    editableLayers,
    extendStroke,
    layerAt,
    measureTextLayer,
    moveLayer,
    nextNumber,
    shapeFromDrag,
  } from "@/annotate/layers.ts";
  import { ANNOTATE_TOOLS } from "@/annotate/tools.ts";
  import { createShortcuts } from "@/preferences/shortcuts.ts";
  import type { BaseImage, ImageEdit, Side } from "@/annotate/edits.ts";
  import type { Layer, Point, TextLayer } from "@/annotate/layers.ts";
  import type { AnnotateToolId } from "@/annotate/tools.ts";
  import type { Translate } from "@/host.ts";
  import type { Shortcuts } from "@/preferences/shortcuts.ts";

  interface AnnotationState {
    layers: Layer[];
    edits: ImageEdit[];
  }

  interface Drag {
    from: Point;
    to: Point;
    points: number[];
  }

  interface Expansion {
    side: Side;
    x: number;
    y: number;
    amount: number;
  }

  interface Ink {
    label: string;
    value: string;
  }

  interface TextDraft {
    index: number;
    layer: Pick<TextLayer, "type" | "x" | "y" | "size" | "color"> & { text?: string };
    text: string;
  }

  type Area = NonNullable<ReturnType<typeof areaFromDrag>>;

  interface Props {
    image: BaseImage["image"];
    width: number;
    height: number;
    layers: Layer[];
    edits?: ImageEdit[];
    t: Translate;
    shortcuts?: Shortcuts | null;
    busy?: boolean;
    onDirty?: (dirty: boolean) => void;
    onApply: (state: AnnotationState, dirty: boolean, discardOriginal: boolean) => void;
    onCancel: () => void;
  }

  let { image, width, height, layers, edits = [], t, shortcuts = null, busy = false, onDirty = () => {}, onApply, onCancel }: Props = $props();

  // svelte-ignore state_referenced_locally
  const activeShortcuts = shortcuts ?? createShortcuts(null);

  // svelte-ignore state_referenced_locally
  const INKS: readonly (readonly [string, string])[] = [
    ["--cn-ink-red", t("Rojo")],
    ["--cn-ink-yellow", t("Amarillo")],
    ["--cn-ink-green", t("Verde")],
    ["--cn-ink-blue", t("Azul")],
    ["--cn-ink-black", t("Negro")],
    ["--cn-ink-white", t("Blanco")],
  ];
  // svelte-ignore state_referenced_locally
  const TOOL_LABELS = {
    arrow: t("Flecha"),
    rect: t("Rectángulo"),
    pen: t("Lápiz"),
    text: t("Texto"),
    number: t("Numerar"),
    pixelate: t("Pixelar"),
    crop: t("Recortar"),
    expand: t("Agregar espacio"),
    erase: t("Borrar trazo"),
    pick: t("Cuentagotas"),
  };
  const TOOLS = ANNOTATE_TOOLS.map((option) => ({ ...option, label: TOOL_LABELS[option.id] }));

  function toolTitle(option: { id: AnnotateToolId; label: string }) {
    return activeShortcuts.title(option.label, `tool.${option.id}`);
  }
  const MAX_ZOOM = 3;
  const PICK_TOLERANCE = 6;
  const TEXT_SIZE_PER_WIDTH = 6;
  const RADIUS_PER_WIDTH = 4;
  // While space is added, part of the stage stays free to drag the sides outwards.
  const EXPAND_FIT = 0.7;
  const EXPAND_STEP = 0.25;
  const MIN_EXPAND_DRAG = 4;
  // svelte-ignore state_referenced_locally
  const SIDES: readonly (readonly [Side, string])[] = [
    ["left", t("Agregar espacio a la izquierda")],
    ["top", t("Agregar espacio arriba")],
    ["right", t("Agregar espacio a la derecha")],
    ["bottom", t("Agregar espacio abajo")],
  ];

  // The editor mounts once per image, so its props are only read as initial values.
  // svelte-ignore state_referenced_locally
  const history = createAnnotationHistory<AnnotationState>({ layers, edits });
  // svelte-ignore state_referenced_locally
  const unit = Math.max(1, Math.max(width, height) / 400);
  // svelte-ignore state_referenced_locally
  const widths = ([[t("Fino"), 1, 2], [t("Medio"), 2, 4], [t("Grueso"), 4, 6]] as readonly (readonly [string, number, number])[]).map(([label, factor, bar]) => ({ label, value: Math.round(unit * factor), bar }));

  let dialog = $state() as HTMLDivElement;
  let stage = $state() as HTMLDivElement;
  let canvas = $state() as HTMLCanvasElement;
  let inks = $state<Ink[]>([]);
  let tool = $state<AnnotateToolId>("arrow");
  let previousTool: AnnotateToolId = "arrow";
  let color = $state("");
  let hexDraft = $state<string | null>(null);
  let stroke = $state(widths[1].value);
  let undoable = $state({ canUndo: false, canRedo: false, hasEdits: history.state.edits.length > 0, hasLayers: history.state.layers.length > 0 });
  let hidesOriginal = $state(hidesContent(history.state.edits));
  // Text being typed: a text layer plus the index of the layer it replaces, or -1 when it is new.
  let draft = $state<TextDraft | null>(null);
  let input = $state<HTMLTextAreaElement>();
  // The image with its pixelated areas and crops; layers use its coordinates.
  // svelte-ignore state_referenced_locally
  let base: BaseImage = editedBase({ image, width, height }, edits);
  let baseEdits = history.state.edits;
  let backdrop: HTMLCanvasElement | null = null;
  let scale = $state(1);
  let origin = $state({ x: 0, y: 0 });
  let displayed = $state({ width: 0, height: 0 });
  let drag: Drag | null = null;
  // Side being dragged and the space it adds, in image pixels.
  let expansion = $state<Expansion | null>(null);
  let usesColor = $state(false);
  let wasDragged = false;
  const isExpanding = $derived(tool === "expand");
  let frame = 0;

  onMount(() => {
    inks = INKS.map(([token, label]) => ({ label, value: inkColor(token) })).filter((ink) => ink.value.startsWith("#"));
    color = inks[0]?.value ?? "";
    dialog.focus();
    fit();
    // The toolbar wraps after its colors render, which shrinks the stage without a window resize.
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  });

  $effect(() => {
    void isExpanding;
    if (stage) untrack(fit);
  });

  /** Resolves a theme token to the `#rrggbb` that layers store. */
  function inkColor(token: string) {
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = getComputedStyle(dialog).getPropertyValue(token).trim();
    return context.fillStyle as string;
  }

  function fit() {
    const room = isExpanding ? EXPAND_FIT : 1;
    scale = Math.min(MAX_ZOOM, (stage.clientWidth * room) / base.width, (stage.clientHeight * room) / base.height);
    displayed = { width: base.width * scale, height: base.height * scale };
    const ratio = window.devicePixelRatio || 1;
    canvas.style.width = `${base.width * scale}px`;
    canvas.style.height = `${base.height * scale}px`;
    origin = { x: canvas.offsetLeft, y: canvas.offsetTop };
    canvas.width = Math.max(1, Math.round(base.width * scale * ratio));
    canvas.height = Math.max(1, Math.round(base.height * scale * ratio));
    // Scaling a photo on every pointer move is slow, so it is scaled once per size.
    backdrop = canvas.ownerDocument.createElement("canvas");
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    (backdrop.getContext("2d") as CanvasRenderingContext2D).drawImage(base.image, 0, 0, canvas.width, canvas.height);
    draw();
  }

  function draw() {
    const { width, height } = base;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    context.clearRect(0, 0, width, height);
    context.drawImage(backdrop as HTMLCanvasElement, 0, 0, width, height);
    const shown = draft ? history.state.layers.filter((_, index) => index !== (draft as TextDraft).index) : history.state.layers;
    const pending = drag && !isAreaTool() ? pendingLayer() : null;
    drawLayers(context, pending ? [...shown, pending] : shown);
    if (drag && isAreaTool()) drawArea(context);
  }

  const isAreaTool = () => tool === "pixelate" || tool === "crop";

  function drawArea(context: CanvasRenderingContext2D) {
    const area = areaFromDrag((drag as Drag).from, (drag as Drag).to, base);
    if (!area) return;
    context.save();
    context.strokeStyle = getComputedStyle(dialog).getPropertyValue("--cn-accent").trim();
    context.lineWidth = 2 / scale;
    context.setLineDash([6 / scale, 4 / scale]);
    context.strokeRect(area.x, area.y, area.w, area.h);
    context.restore();
  }

  function editArea(area: Area) {
    const { layers: current, edits } = history.state;
    if (tool === "pixelate") return push({ layers: current, edits: [...edits, { type: "pixelate", ...area, block: blockSize(area, unit) }] });
    push({ layers: cropLayers(canvas.getContext("2d") as CanvasRenderingContext2D, current, area), edits: [...edits, { type: "crop", ...area }] });
  }

  function pendingLayer(): Layer | null {
    if (tool === "number") {
      const { x, y } = (drag as Drag).to;
      return { type: "number", x: Math.round(x), y: Math.round(y), n: nextNumber(history.state.layers), radius: stroke * RADIUS_PER_WIDTH, color };
    }
    if (tool === "pen") return { type: "pen", points: (drag as Drag).points, color, width: stroke };
    return shapeFromDrag(tool, (drag as Drag).from, (drag as Drag).to, { color, width: stroke });
  }

  function addSpace(side: Side, amount: number) {
    const space = spaceOn(side, amount, base);
    if (!space) return;
    const { layers: current, edits } = history.state;
    push({
      layers: current.map((layer) => moveLayer(layer, space.left, space.top)),
      edits: [...edits, { type: "expand", ...space, color: usesColor ? color : edgeColor(side, base) }],
    });
  }

  function onSideDown(event: PointerEvent & { currentTarget: EventTarget & HTMLButtonElement }, side: Side) {
    if (event.button !== 0 || busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    wasDragged = false;
    expansion = { side, x: event.clientX, y: event.clientY, amount: 0 };
  }

  function onSideMove(event: PointerEvent) {
    if (!expansion) return;
    const { side, x, y } = expansion;
    if (Math.hypot(event.clientX - x, event.clientY - y) >= MIN_EXPAND_DRAG) wasDragged = true;
    const outwards = { left: x - event.clientX, right: event.clientX - x, top: y - event.clientY, bottom: event.clientY - y }[side];
    const space = spaceOn(side, outwards / scale, base);
    expansion.amount = space ? space[side] : 0;
  }

  function onSideUp() {
    if (!expansion) return;
    const { side, amount } = expansion;
    expansion = null;
    if (wasDragged) addSpace(side, amount);
  }

  function onSideCancel() {
    expansion = null;
  }

  /** A click, also from the keyboard, adds a quarter of the image; a drag has already added its own. */
  function onSideClick(event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }, side: Side) {
    const isDragEnd = wasDragged && event.detail > 0;
    wasDragged = false;
    if (isDragEnd || busy) return;
    const { currentTarget } = event;
    addSpace(side, (side === "left" || side === "right" ? base.width : base.height) * EXPAND_STEP);
    currentTarget.focus();
  }

  function expansionBox({ side, amount }: Expansion) {
    const extra = amount * scale;
    const isColumn = side === "left" || side === "right";
    return {
      left: `${origin.x - (side === "left" ? extra : 0)}px`,
      top: `${origin.y - (side === "top" ? extra : 0)}px`,
      width: `${displayed.width + (isColumn ? extra : 0)}px`,
      height: `${displayed.height + (isColumn ? 0 : extra)}px`,
    };
  }

  async function openText(point: Point) {
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const index = layerAt(context, history.state.layers, point, PICK_TOLERANCE / scale);
    const existing = history.state.layers[index];
    const size = stroke * TEXT_SIZE_PER_WIDTH;
    draft = existing?.type === "text"
      ? { index, layer: existing, text: existing.text }
      : { index: -1, layer: { type: "text", x: Math.round(point.x), y: Math.round(point.y - size / 2), size, color }, text: "" };
    draw();
    await tick();
    input?.focus();
  }

  function draftWidth() {
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    return measureTextLayer(context, { text: (draft as TextDraft).text, size: (draft as TextDraft).layer.size }).width;
  }

  function commitText() {
    if (!draft) return;
    const { index, layer } = draft;
    const text = draft.text.trimEnd();
    draft = null;
    if (text === (layer.text ?? "")) return refresh();
    const next = text ? [{ ...layer, text }] : [];
    pushLayers(index < 0 ? [...history.state.layers, ...next] : history.state.layers.toSpliced(index, 1, ...next));
  }

  function cancelText() {
    draft = null;
    refresh();
  }

  function onTextInput(event: Event & { currentTarget: EventTarget & HTMLTextAreaElement }) {
    (draft as TextDraft).text = event.currentTarget.value;
    onDirty(true);
  }

  function onTextKeyDown(event: KeyboardEvent) {
    // While an input method composes, its keys belong to it.
    if (event.isComposing) return event.stopPropagation();
    const isApply = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s";
    if (isApply) return commitText();
    event.stopPropagation();
    const isCommit = (event.key === "Enter" && !event.shiftKey) || event.key === "Tab";
    if (!isCommit && event.key !== "Escape") return;
    event.preventDefault();
    if (isCommit) commitText();
    else cancelText();
  }

  function scheduleDraw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }

  function refresh() {
    undoable = {
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      hasEdits: history.state.edits.length > 0,
      hasLayers: history.state.layers.length > 0,
    };
    hidesOriginal = hidesContent(history.state.edits);
    onDirty(history.dirty);
    if (history.state.edits === baseEdits) draw();
    else {
      baseEdits = history.state.edits;
      base = editedBase({ image, width, height }, baseEdits);
      fit();
    }
    // A focused button that becomes disabled would send the next shortcut to the page behind.
    dialog.focus();
  }

  function push(next: AnnotationState) {
    // Layers that end too far away would leave the annotations of the image impossible to edit.
    if (!editableLayers({ version: ANNOTATION_VERSION, layers: next.layers })) return refresh();
    if (next.edits.length && !editableEdits({ version: EDITED_VERSION, width, height, edits: next.edits })) return refresh();
    history.push(next);
    refresh();
  }

  const pushLayers = (next: Layer[]) => push({ ...history.state, layers: next });

  function removeLastEdit() {
    if (busy || !history.state.edits.length) return;
    push(withoutLastEdit(history.state));
  }

  function resetToOriginal() {
    if (busy || (!history.state.edits.length && !history.state.layers.length)) return;
    push({ layers: [], edits: [] });
  }

  function undo() {
    history.undo();
    refresh();
  }

  function redo() {
    history.redo();
    refresh();
  }

  function pointOf(event: MouseEvent): Point {
    const box = canvas.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
    return {
      x: clamp(((event.clientX - box.left) / box.width) * base.width, base.width),
      y: clamp(((event.clientY - box.top) / box.height) * base.height, base.height),
    };
  }

  function selectTool(id: AnnotateToolId) {
    if (id === "pick") {
      if (tool === "pick") return;
      previousTool = tool;
      tool = "pick";
      return;
    }
    tool = id;
  }

  function applyColor(next: string) {
    color = next;
    hexDraft = null;
  }

  function onColorInput(event: Event & { currentTarget: EventTarget & HTMLInputElement }) {
    const next = hexColor(event.currentTarget.value);
    if (next) applyColor(next);
  }

  function onHexInput(event: Event & { currentTarget: EventTarget & HTMLInputElement }) {
    const value = event.currentTarget.value;
    hexDraft = value;
    const next = hexColor(value);
    if (next && value.trim().replace(/^#/, "").length === 6) color = next;
  }

  function onHexKeyDown(event: KeyboardEvent & { currentTarget: EventTarget & HTMLInputElement }) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hexDraft = null;
      event.currentTarget.value = color;
      dialog.focus();
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    const next = hexColor(event.currentTarget.value);
    if (next) color = next;
    hexDraft = null;
    event.currentTarget.value = color;
    dialog.focus();
  }

  function onHexBlur(event: FocusEvent & { currentTarget: EventTarget & HTMLInputElement }) {
    const next = hexDraft == null ? null : hexColor(hexDraft);
    if (next) color = next;
    hexDraft = null;
    event.currentTarget.value = color;
  }

  function pickColor(point: Point) {
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    const ratioX = canvas.width / base.width;
    const ratioY = canvas.height / base.height;
    const pixel = (value: number, size: number) => Math.max(0, Math.min(size - 1, Math.floor(value)));
    const x = pixel(point.x * ratioX, canvas.width);
    const y = pixel(point.y * ratioY, canvas.height);
    const [red, green, blue, alpha] = context.getImageData(x, y, 1, 1).data;
    if (alpha === 0) return;
    const channel = (value: number) => value.toString(16).padStart(2, "0");
    applyColor(`#${channel(red)}${channel(green)}${channel(blue)}`);
    tool = previousTool;
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || busy || isExpanding) return;
    if (draft) return commitText();
    const point = pointOf(event);
    if (tool === "pick") return pickColor(point);
    if (tool === "text") return openText(point);
    if (tool === "erase") {
      const index = layerAt(canvas.getContext("2d") as CanvasRenderingContext2D, history.state.layers, point, PICK_TOLERANCE / scale);
      if (index >= 0) pushLayers(history.state.layers.toSpliced(index, 1));
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    drag = { from: point, to: point, points: [] };
    extendStroke(drag.points, point, 0);
    if (tool === "pen" || tool === "number") scheduleDraw();
  }

  function onPointerMove(event: PointerEvent) {
    if (!drag) return;
    drag.to = pointOf(event);
    if (tool === "pen") {
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [event]) extendStroke(drag.points, pointOf(sample), 1 / scale);
    }
    scheduleDraw();
  }

  function onPointerUp(event: PointerEvent) {
    if (!drag) return;
    drag.to = pointOf(event);
    const area = isAreaTool() ? areaFromDrag(drag.from, drag.to, base) : null;
    const shape = isAreaTool() ? null : pendingLayer();
    drag = null;
    if (area) editArea(area);
    else if (shape) pushLayers([...history.state.layers, shape]);
    else draw();
  }

  function onPointerCancel() {
    drag = null;
    draw();
  }

  function apply(discardOriginal = false) {
    if (!busy) onApply(history.state, history.dirty, discardOriginal);
  }

  function onKeyDown(event: KeyboardEvent) {
    // The note behind must not react to shortcuts while its image is being edited.
    event.stopPropagation();
    const key = event.key.toLowerCase();
    const run = (action: () => void) => {
      event.preventDefault();
      if (!busy) action();
    };
    if (key === "tab") return keepFocusInside(dialog, event);
    if (key === "escape") {
      if (drag) return run(onPointerCancel);
      if (expansion) return run(onSideCancel);
      if (tool === "pick") return run(() => { tool = previousTool; });
      return run(onCancel);
    }
    const noteAction = activeShortcuts.actionFor(event);
    if (noteAction === "save") return run(apply);
    if (noteAction === "redo") return run(redo);
    if (noteAction === "undo") return run(undo);
    const target = event.target as Element | null;
    if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;
    const toolAction = activeShortcuts.actionFor(event, "annotator");
    if (!toolAction?.startsWith("tool.")) return;
    event.preventDefault();
    if (busy || drag || expansion || draft) return;
    selectTool(toolAction.slice(5) as AnnotateToolId);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="annotator" role="dialog" aria-modal="true" aria-label={t("Anotar imagen")} tabindex="-1" bind:this={dialog} onkeydown={onKeyDown}>
  <div class="tools">
    {#each TOOLS as option (option.id)}
      <button class="tool" class:on={tool === option.id} aria-pressed={tool === option.id} title={toolTitle(option)} aria-label={toolTitle(option)} onclick={() => selectTool(option.id)}>
        <Icon name={option.icon} />
      </button>
    {/each}
    <span class="sep"></span>
    {#each inks as ink (ink.label)}
      <button class="ink" class:on={color === ink.value} aria-pressed={color === ink.value} title={ink.label} aria-label={ink.label} onclick={() => applyColor(ink.value)}>
        <span style:background={ink.value}></span>
      </button>
    {/each}
    <input
      type="color"
      class="swatch"
      title={t("Elegir color")}
      aria-label={t("Elegir color")}
      value={color}
      oninput={onColorInput}
    />
    <input
      class="hex"
      value={hexDraft ?? color}
      aria-label={t("Color en hexadecimal")}
      maxlength="7"
      spellcheck="false"
      oninput={onHexInput}
      onkeydown={onHexKeyDown}
      onblur={onHexBlur}
    />
    <span class="sep"></span>
    {#if isExpanding}
      <label class="fill" title={t("Si no, usa el color del borde de la imagen")}>
        <input type="checkbox" bind:checked={usesColor} />
        {t("Rellenar con el color elegido")}
      </label>
      <span class="sep"></span>
    {/if}
    {#each widths as option (option.label)}
      <button class="widthButton" class:on={stroke === option.value} aria-pressed={stroke === option.value} title={option.label} aria-label={option.label} onclick={() => { stroke = option.value; }}>
        <span class="width" style:height={`${option.bar}px`}></span>
      </button>
    {/each}
    <span class="sep"></span>
    <button disabled={!undoable.canUndo} title={activeShortcuts.title(t("Deshacer"), "undo")} aria-label={activeShortcuts.title(t("Deshacer"), "undo")} onclick={undo}><Icon name="undo" /></button>
    <button disabled={!undoable.canRedo} title={activeShortcuts.title(t("Rehacer"), "redo")} aria-label={activeShortcuts.title(t("Rehacer"), "redo")} onclick={redo}><Icon name="redo" /></button>
    <button disabled={busy || !undoable.hasEdits} title={t("Quita el último pixelado, recorte o espacio agregado")} onclick={removeLastEdit}>{t("Quitar la última edición")}</button>
    <button disabled={busy || (!undoable.hasEdits && !undoable.hasLayers)} title={t("Quita todas las ediciones y anotaciones")} onclick={resetToOriginal}>{t("Volver al original")}</button>
    <div class="finish">
      <button disabled={busy} onclick={onCancel}>{t("Cancelar")}</button>
      {#if hidesOriginal}
        <button disabled={busy} title={t("Reemplaza la imagen original: lo pixelado o recortado no se podrá recuperar")} onclick={() => apply(true)}>{t("Aplicar sin vuelta atrás")}</button>
      {/if}
      <button class="apply" disabled={busy} onclick={() => apply()}>{t("Aplicar")}</button>
    </div>
  </div>
  <div class="notice" role="status">{hidesOriginal ? t("El original se conserva en la nota. Quien reciba la nota puede recuperar lo pixelado o recortado; para borrarlo, usa «Aplicar sin vuelta atrás».") : ""}</div>
  <div class="stage" bind:this={stage}>
    <canvas
      bind:this={canvas}
      class:erase={tool === "erase"}
      class:text={tool === "text"}
      class:still={isExpanding}
      onmousedown={(event) => event.preventDefault()}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerCancel}
    ></canvas>
    {#if isExpanding}
      {#if expansion?.amount}
        {@const box = expansionBox(expansion)}
        <div class="expansion" style:left={box.left} style:top={box.top} style:width={box.width} style:height={box.height}></div>
      {/if}
      {#each SIDES as [side, label] (side)}
        <button
          class="side"
          title={label}
          aria-label={label}
          style:left={`${origin.x + (side === "left" ? 0 : side === "right" ? displayed.width : displayed.width / 2)}px`}
          style:top={`${origin.y + (side === "top" ? 0 : side === "bottom" ? displayed.height : displayed.height / 2)}px`}
          style:cursor={side === "left" || side === "right" ? "ew-resize" : "ns-resize"}
          onpointerdown={(event) => onSideDown(event, side)}
          onpointermove={onSideMove}
          onpointerup={onSideUp}
          onpointercancel={onSideCancel}
          onclick={(event) => onSideClick(event, side)}
        ><Icon name="plus" small /></button>
      {/each}
    {/if}
    {#if draft}
      <textarea
        bind:this={input}
        value={draft.text}
        rows={draft.text.split("\n").length}
        maxlength={MAX_TEXT_LENGTH}
        spellcheck="false"
        aria-label={t("Texto")}
        style:left={`${origin.x + draft.layer.x * scale}px`}
        style:top={`${origin.y + draft.layer.y * scale}px`}
        style:width={`${(draftWidth() + draft.layer.size) * scale}px`}
        style:color={draft.layer.color}
        style:font-size={`${draft.layer.size * scale}px`}
        style:font-family={TEXT_FONT}
        style:line-height={LINE_HEIGHT}
        oninput={onTextInput}
        onkeydown={onTextKeyDown}
        onblur={commitText}
      ></textarea>
    {/if}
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
    display: inline-flex;
    align-items: center;
    justify-content: center;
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
  .tools button.tool,
  .tools button.widthButton { padding: 0; }
  .tools button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .tools button.on { background: var(--cn-bg-selected); color: var(--cn-fg); }
  .tools button:disabled { opacity: 0.4; cursor: default; }
  .tools button:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tools .ink { display: grid; place-items: center; padding: 0; }
  .tools .ink.on { border-color: var(--cn-accent); }
  .ink span { width: 14px; height: 14px; border: 1px solid var(--cn-line-focus); border-radius: 50%; }
  .tools .width { display: block; width: 16px; background: currentColor; border-radius: 1px; }
  .tools .swatch {
    width: 26px;
    height: 26px;
    padding: 0;
    background: none;
    border: 1px solid var(--cn-line-focus);
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
  }
  .tools .hex {
    box-sizing: content-box;
    width: 8ch;
    height: 20px;
    padding: 2px 6px;
    font-size: 12px;
    color: var(--cn-fg);
    background: none;
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  .tools .swatch:focus-visible,
  .tools .hex:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tools .apply { color: var(--cn-accent-fg); background: var(--cn-accent); }
  .tools .apply:hover:not(:disabled) { color: var(--cn-accent-fg); background: var(--cn-accent); }
  .sep { width: 1px; height: 16px; margin: 0 4px; background: var(--cn-line); }
  .finish { display: flex; gap: 4px; margin-left: auto; }
  .notice { font-size: 12px; color: var(--cn-fg-muted); }
  .notice:not(:empty) { padding: 6px 10px 0; }
  .stage { position: relative; display: grid; flex: 1; place-items: center; min-height: 0; margin: 12px; overflow: hidden; }
  /* The border shows where the image ends over a background of its own color. */
  canvas { display: block; cursor: crosshair; touch-action: none; outline: 1px solid var(--cn-line); }
  canvas.erase { cursor: pointer; }
  canvas.text { cursor: text; }
  canvas.still { cursor: default; }
  .fill { display: flex; align-items: center; gap: 4px; }
  .side {
    position: absolute;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    font-size: 16px;
    line-height: 1;
    color: var(--cn-accent-fg);
    background: var(--cn-accent);
    border: 2px solid var(--cn-bg);
    border-radius: 50%;
    transform: translate(-50%, -50%);
    touch-action: none;
  }
  .side:focus-visible { outline: 2px solid var(--cn-fg); }
  .expansion { position: absolute; border: 2px dashed var(--cn-accent); pointer-events: none; }
  textarea {
    position: absolute;
    margin: 0;
    padding: 0;
    overflow: hidden;
    white-space: pre;
    background: none;
    border: 0;
    outline: 1px dashed var(--cn-accent);
    resize: none;
  }
</style>
