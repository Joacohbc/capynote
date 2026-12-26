<script lang="ts">
  import { untrack } from "svelte";
  import IconButton from "@/ui/IconButton.svelte";
  import { mediaLabel } from "@/assets/media.ts";
  import { isKnownIcon } from "@/editor/linkIcons.ts";
  import type { GenericIcon } from "@/editor/linkIcons.ts";
  import { SITES } from "@/editor/sites.ts";
  import type { EditorChipBar, EditorState } from "@/editor/controller.ts";
  import type { EditorLinkBar } from "@/editor/linkTools.ts";
  import type { Translate } from "@/host.ts";

  interface Props {
    t: Translate;
    readOnly?: boolean;
    linkBar?: EditorLinkBar | null;
    chipBar?: EditorChipBar | null;
    tableActive?: boolean;
    tableWrap?: EditorState["tableWrap"];
    onLinkUrl?: (url: string) => void;
    onLinkChange?: (change: Partial<Pick<EditorLinkBar, "title" | "icon" | "chip">>) => void;
    onOpenLink?: () => void;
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
    onLinkChange = () => {},
    onOpenLink = () => {},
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

  const sites = Object.entries(SITES).sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const genericIcons = $derived<[GenericIcon, string][]>([
    ["web", t("Sitio web")],
    ["mail", t("Correo")],
    ["document", t("Documento")],
    ["code", t("Código")],
    ["video", t("Video")],
    ["music", t("Música")],
    ["image", t("Imagen")],
    ["folder", t("Carpeta")],
  ]);

  let titleInput = $state<HTMLInputElement>();
  let urlInput = $state<HTMLInputElement>();
  const isBarForKeys = $derived(Boolean(linkBar && !linkBar.selected));
  $effect(() => {
    if (isBarForKeys) untrack(() => (linkBar?.chip ? titleInput : urlInput)?.focus());
  });

  function onLinkKey(event: KeyboardEvent): void {
    if (event.key === "Enter") { event.preventDefault(); onApplyLink(); }
    else if (event.key === "Escape") onCancelLink();
  }

  const keepSelection = (event: MouseEvent) => event.preventDefault();
</script>

{#if linkBar}
  <div class="subbar">
    <span>{t("Link")}</span>
    {#if linkBar.chip}
      <input
        class="link-title"
        bind:this={titleInput}
        value={linkBar.title}
        disabled={readOnly}
        aria-label={t("Título del enlace")}
        placeholder={t("Título")}
        oninput={(e) => onLinkChange({ title: e.currentTarget.value })}
        onkeydown={onLinkKey}
      />
    {/if}
    <input
      value={linkBar.url}
      disabled={readOnly}
      aria-label={t("Dirección")}
      bind:this={urlInput}
      oninput={(e) => onLinkUrl(e.currentTarget.value)}
      onkeydown={onLinkKey}
    />
    {#if linkBar.chip}
      <select class="cn-select" value={linkBar.icon} disabled={readOnly} aria-label={t("Icono")} title={t("Icono")} onchange={(e) => onLinkChange({ icon: e.currentTarget.value })}>
        <option value="">{t("Icono automático")}</option>
        {#if linkBar.icon && !isKnownIcon(linkBar.icon)}<option value={linkBar.icon}>{linkBar.icon}</option>{/if}
        {#each genericIcons as [id, name] (id)}<option value={id}>{name}</option>{/each}
        {#each sites as [id, site] (id)}<option value={id}>{site.name}</option>{/each}
      </select>
    {/if}
    {#if linkBar.canBeChip}<IconButton icon="globe" label={t("Mostrar como chip")} on={linkBar.chip} disabled={readOnly} onclick={() => onLinkChange({ chip: !linkBar.chip })} />{/if}
    {#if linkBar.editing}<IconButton icon="externalLink" label={t("Abrir enlace")} onclick={onOpenLink} />{/if}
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
  .subbar .link-title { flex: 0 1 220px; }
  .subbar select { max-width: 150px; height: 24px; }
  .subbar input:focus { border-color: var(--cn-accent); outline: none; }
</style>
