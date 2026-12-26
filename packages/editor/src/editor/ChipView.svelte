<script lang="ts">
  import Icon from "@/ui/Icon.svelte";
  import IconButton from "@/ui/IconButton.svelte";
  import { formatBytes, mediaLabel } from "@/assets/media.ts";
  import type { ChipInfo } from "@/assets/media.ts";
  import type { Translate } from "@/host.ts";
  import type { IconName } from "@/ui/icons.ts";

  type Item = Partial<ChipInfo> & Pick<ChipInfo, "n" | "size"> & {
    width?: number;
    left?: number;
    top?: number | null;
    bottom?: number | null;
  };

  interface PreviewAction {
    icon: IconName;
    label: string;
    run: (() => void) | null;
  }

  interface Props {
    mode?: "preview" | "player";
    item?: Item | null;
    url?: string;
    readOnly?: boolean;
    t: Translate;
    notice?: string;
    onClose?: () => void;
    onRemove?: (() => void) | null;
    onCopyImage?: (() => void) | null;
    onAnnotate?: (() => void) | null;
    onOpen?: (() => void) | null;
    onEditDiagram?: (() => void) | null;
    onConvertDiagram?: (() => void) | null;
    onHoverStart?: () => void;
    onHoverEnd?: () => void;
  }

  let {
    mode = "preview",
    item = null,
    url = "",
    readOnly = false,
    t,
    notice = "",
    onClose = () => {},
    onRemove = null,
    onCopyImage = null,
    onAnnotate = null,
    onOpen = null,
    onEditDiagram = null,
    onConvertDiagram = null,
    onHoverStart = () => {},
    onHoverEnd = () => {},
  }: Props = $props();

  const media = $derived(item?.media || "image");
  const files = $derived(item?.files ?? []);
  const canCopy = $derived(Boolean(onCopyImage) && media === "image");
  const previewActions = $derived<PreviewAction[]>(media !== "image" ? [] : ([
    { icon: "copy", label: t("Copiar imagen"), run: onCopyImage },
    { icon: "open", label: t("Abrir"), run: onOpen },
    { icon: "pencil", label: t("Anotar"), run: readOnly ? null : onAnnotate },
    { icon: "pencil", label: t("Editar diagrama"), run: readOnly ? null : onEditDiagram },
    { icon: "shapes", label: t("Convertir a Excalidraw"), run: readOnly ? null : onConvertDiagram },
  ] satisfies PreviewAction[]).filter(({ run }) => run));
  const title = $derived(item?.caption || item?.name || "");
</script>

{#if item && mode === "player"}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="player" onclick={(e) => e.target === e.currentTarget && onClose()}>
    <div class="box">
      <div class="meta">
        <span class="num">#{item.n}</span>
        <span class="name">{title}</span>
        <span class="kind">{mediaLabel(media, t)}</span>
        {#if readOnly}<span class="readonly">{t("Solo lectura")}</span>{/if}
        {#if canCopy}<IconButton icon="copy" label={t("Copiar imagen")} onclick={onCopyImage} />{/if}
        {#if onAnnotate && !readOnly && media === "image"}<IconButton icon="pencil" label={t("Anotar")} onclick={onAnnotate} />{/if}
        {#if !readOnly && onRemove}<IconButton icon="trash" label={t("Quitar")} onclick={onRemove} />{/if}
        <IconButton icon="close" label={t("Cerrar (Esc)")} onclick={onClose} />
      </div>
      {#if media === "video"}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video src={url} controls autoplay></video>
      {:else if media === "audio"}
        <audio src={url} controls autoplay></audio>
      {:else}
        <img class="full" src={url} alt="" />
      {/if}
      {#if notice}
        <p class="codec-notice">{notice}</p>
      {/if}
      <div class="info">
        <span>{formatBytes(item.size)}</span>
      </div>
      {#if files.length}
        <div class="files">
          <span>{t("Archivos asociados")}</span>
          <ul>
            {#each files as file (`${file.archivePath}-${file.assetName}`)}
              <li>{file.assetName || file.archivePath}</li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
  </div>
{:else if item && mode === "preview"}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="preview"
    class:interactive={previewActions.length > 0}
    onmouseenter={onHoverStart}
    onmouseleave={onHoverEnd}
    onmousedown={(e) => e.preventDefault()}
    style="width:{item.width ?? 420}px;left:{item.left}px;{item.top != null ? `top:${item.top}px` : `bottom:${item.bottom}px`}"
  >
    {#if media === "video"}
      <video src={url} muted autoplay loop></video>
    {:else if media === "audio"}
      <div class="audio"><Icon name="music" small /> {t("Doble clic para escuchar")}</div>
    {:else}
      <img src={url} alt="" />
    {/if}
    <div class="meta">
      <span class="num">#{item.n}</span>
      <span class="name">{title}</span>
      <span class="when">{formatBytes(item.size)}</span>
      {#if previewActions.length}
        <div class="actions">
          {#each previewActions as { icon, label, run } (label)}
            <IconButton {icon} {label} onclick={run} />
          {/each}
        </div>
      {/if}
    </div>
    {#if files.length}
      <div class="files compact">{t("Archivos asociados")}: {files.map((file) => file.assetName || file.archivePath).join(", ")}</div>
    {/if}
  </div>
{/if}

<style>
  .player {
    position: absolute;
    inset: 0;
    z-index: 95;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--cn-bg) 70%, transparent);
  }
  .box {
    max-width: min(92%, 960px);
    padding: 8px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
  }
  .meta {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 0 2px 8px;
    font-size: 12px;
    color: var(--cn-fg);
  }
  .meta .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta .kind,
  .readonly { color: var(--cn-fg-muted); font-size: 11px; }
  .player video { display: block; max-width: 100%; max-height: 70vh; border-radius: var(--cn-radius-ctl); background: var(--cn-media-bg); }
  .player audio { display: block; width: min(480px, 80vw); }
  .full { display: block; max-width: 100%; max-height: 70vh; margin: 0 auto; border-radius: var(--cn-radius-ctl); }
  .codec-notice { margin: 6px 2px 0; padding: 6px 8px; border: 1px solid var(--cn-line); border-radius: var(--cn-radius-ctl); color: var(--cn-fg-muted); font-size: 12px; }
  .info { display: flex; align-items: center; gap: 8px; padding: 6px 2px 0; font-size: 11px; color: var(--cn-fg-muted); }
  .files { padding: 6px 2px 0; font-size: 11px; color: var(--cn-fg-muted); }
  .files ul { margin: 4px 0 0; padding-left: 16px; }
  .files.compact { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .preview {
    position: fixed;
    z-index: 90;
    padding: 6px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
    pointer-events: none;
  }
  .preview.interactive { pointer-events: auto; }
  .preview video { display: block; max-width: 100%; max-height: 280px; margin: 0 auto; border-radius: var(--cn-radius-ctl); background: var(--cn-media-bg); }
  .preview .audio { display: flex; align-items: center; gap: 6px; padding: 10px 4px; color: var(--cn-fg-muted); font-size: 12px; }
  .preview img { display: block; max-width: 100%; max-height: 280px; margin: 0 auto; border-radius: var(--cn-radius-ctl); }
  .preview .meta { padding: 6px 2px 0; }
  .actions { display: flex; gap: 2px; }
  .preview .when { color: var(--cn-fg-faint); font-variant-numeric: tabular-nums; }
  .num { color: var(--cn-accent); font-variant-numeric: tabular-nums; min-width: 2.2em; }
</style>
