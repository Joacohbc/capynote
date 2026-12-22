<script>
  import { mediaLabel } from "@/media.js";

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
  } = $props();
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
    <button disabled={readOnly} onclick={onApplyLink}>{t("Aplicar")}</button>
    {#if linkBar.editing}<button disabled={readOnly} onclick={onRemoveLink}>{t("Quitar link")}</button>{/if}
    <button onclick={onCancelLink}>{t("Cancelar")}</button>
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
    <button onclick={onOpenChip}>{chipBar.media === "image" ? t("Abrir") : t("Reproducir")}</button>
    {#if onCopyImage && chipBar.media === "image"}<button onclick={onCopyImage}>{t("Copiar imagen")}</button>{/if}
    {#if onEditDiagram}<button disabled={readOnly} onclick={onEditDiagram}>{t("Editar diagrama")}</button>
    {:else if chipBar.media === "image"}<button disabled={readOnly} onclick={onAnnotate}>{t("Anotar")}</button>{/if}
    {#if onConvertDiagram}<button disabled={readOnly} onclick={onConvertDiagram}>{t("Convertir a Excalidraw")}</button>{/if}
    {#if onChipHistory && chipBar.media === "image"}<button onclick={onChipHistory} title={t("Versiones de esta imagen")}>{t("Historial")}</button>{/if}
    <button disabled={readOnly} onclick={onRemoveChip}>{t("Quitar")}</button>
  </div>
{:else if tableActive}
  <div class="subbar">
    <span>{t("Tabla")}</span>
    <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onTableOp("addRow")}>{t("+ fila")}</button>
    <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onTableOp("addCol")}>{t("+ columna")}</button>
    <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onTableOp("delRow")}>{t("− fila")}</button>
    <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onTableOp("delCol")}>{t("− columna")}</button>
    <button
      disabled={readOnly}
      title={tableWrap === "truncate" ? t("Las celdas se cortan en una línea; clic para ajustar el texto") : t("Las celdas se ajustan en varias líneas; clic para cortar en una línea")}
      onmousedown={(e) => e.preventDefault()}
      onclick={onToggleTableWrap}
    >{tableWrap === "truncate" ? t("Cortar") : t("Ajustar texto")}</button>
    <button disabled={readOnly} onmousedown={(e) => e.preventDefault()} onclick={() => onTableOp("remove")}>{t("Quitar tabla")}</button>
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
  .subbar button {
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
  .subbar button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .subbar button:disabled { opacity: 0.4; cursor: default; }
</style>
