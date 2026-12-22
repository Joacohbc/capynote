<script lang="ts">
  import IconButton from "@/IconButton.svelte";
  import { mediaLabel } from "@/media.ts";
  import type { EditorChipBar, EditorLinkBar, EditorState } from "@/editor/controller.ts";
  import type { Translate } from "@/host.ts";

  interface Props {
    t: Translate;
    readOnly?: boolean;
    linkBar?: EditorLinkBar | null;
    chipBar?: EditorChipBar | null;
    tableActive?: boolean;
    tableWrap?: EditorState["tableWrap"];
    onLinkUrl?: (url: string) => void;
    onApplyLink?: () => void;
    onRemoveLink?: () => void;
    onCancelLink?: () => void;
    onChipCaption?: (caption: string) => void;
    onCommitCaption?: () => void;
    onOpenChip?: () => void;
    onCopyImage?: (() => void) | null;
    onAnnotate?: () => void;
    onEditDiagram?: (() => void) | null;
    onConvertDiagram?: (() => void) | null;
    onChipHistory?: (() => void) | null;
    onRemoveChip?: () => void;
    onTableOp?: (op: string) => void;
    onToggleTableWrap?: () => void;
  }

  let {
    t,
    readOnly = false,
    linkBar = null,
    chipBar = null,
    tableActive = false,
    tableWrap = "wrap",
    onLinkUrl = () => {},
    onApplyLink = () => {},
    onRemoveLink = () => {},
    onCancelLink = () => {},
    onChipCaption = () => {},
    onCommitCaption = () => {},
    onOpenChip = () => {},
    onCopyImage = null,
    onAnnotate = () => {},
    onEditDiagram = null,
    onConvertDiagram = null,
    onChipHistory = null,
    onRemoveChip = () => {},
    onTableOp = () => {},
    onToggleTableWrap = () => {},
  }: Props = $props();

  const keepSelection = (event: MouseEvent) => event.preventDefault();
</script>

{#if linkBar}
  <div class="subbar">
    <span>{t("Link")}</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      value={linkBar.url}
      disabled={readOnly}
      autofocus
      oninput={(e) => onLinkUrl(e.currentTarget.value)}
      onkeydown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); onApplyLink(); }
        else if (e.key === "Escape") onCancelLink();
      }}
    />
    <IconButton icon="check" label={t("Aplicar")} disabled={readOnly} onclick={onApplyLink} />
    {#if linkBar.editing}<IconButton icon="unlink" label={t("Quitar link")} disabled={readOnly} onclick={onRemoveLink} />{/if}
    <IconButton icon="close" label={t("Cancelar")} onclick={onCancelLink} />
  </div>
{:else if chipBar}
  <div class="subbar">
    <span>{mediaLabel(chipBar.media, t)}</span>
    <input
      value={chipBar.caption}
      disabled={readOnly}
      placeholder={t("Pie")}
      oninput={(e) => onChipCaption(e.currentTarget.value)}
      onchange={onCommitCaption}
      onkeydown={(e) => { if (e.key === "Enter") { e.preventDefault(); onCommitCaption(); } }}
    />
    <IconButton icon={chipBar.media === "image" ? "open" : "play"} label={chipBar.media === "image" ? t("Abrir") : t("Reproducir")} onclick={onOpenChip} />
    {#if onCopyImage && chipBar.media === "image"}<IconButton icon="copy" label={t("Copiar imagen")} onclick={onCopyImage} />{/if}
    {#if onEditDiagram}<IconButton icon="pencil" label={t("Editar diagrama")} disabled={readOnly} onclick={onEditDiagram} />
    {:else if chipBar.media === "image"}<IconButton icon="pencil" label={t("Anotar")} disabled={readOnly} onclick={onAnnotate} />{/if}
    {#if onConvertDiagram}<IconButton icon="shapes" label={t("Convertir a Excalidraw")} disabled={readOnly} onclick={onConvertDiagram} />{/if}
    {#if onChipHistory && chipBar.media === "image"}<IconButton icon="history" label={t("Versiones de esta imagen")} onclick={onChipHistory} />{/if}
    <IconButton icon="trash" label={t("Quitar")} disabled={readOnly} onclick={onRemoveChip} />
  </div>
{:else if tableActive}
  <div class="subbar">
    <span>{t("Tabla")}</span>
    <IconButton icon="rowAdd" label={t("Agregar fila")} disabled={readOnly} onmousedown={keepSelection} onclick={() => onTableOp("addRow")} />
    <IconButton icon="columnAdd" label={t("Agregar columna")} disabled={readOnly} onmousedown={keepSelection} onclick={() => onTableOp("addCol")} />
    <IconButton icon="rowRemove" label={t("Quitar fila")} disabled={readOnly} onmousedown={keepSelection} onclick={() => onTableOp("delRow")} />
    <IconButton icon="columnRemove" label={t("Quitar columna")} disabled={readOnly} onmousedown={keepSelection} onclick={() => onTableOp("delCol")} />
    <IconButton
      icon="wrap"
      label={t("Ajustar texto")}
      title={tableWrap === "truncate" ? t("Las celdas se cortan en una línea; clic para ajustar el texto") : t("Las celdas se ajustan en varias líneas; clic para cortar en una línea")}
      on={tableWrap !== "truncate"}
      disabled={readOnly}
      onmousedown={keepSelection}
      onclick={onToggleTableWrap}
    />
    <IconButton icon="trash" label={t("Quitar tabla")} disabled={readOnly} onmousedown={keepSelection} onclick={() => onTableOp("remove")} />
  </div>
{/if}

<style>
  .subbar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--cn-line);
    font-size: 12px;
    color: var(--cn-fg-muted);
    flex-shrink: 0;
  }
  .subbar input {
    flex: 1;
    min-width: 0;
    height: 24px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    color: var(--cn-fg);
    font: inherit;
    padding: 0 8px;
  }
  .subbar input:focus { border-color: var(--cn-accent); outline: none; }
</style>
