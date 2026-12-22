<script>
  import { assetCommits } from "@/assetHistory.js";
  import { formatHistoryTime, normalizeHistoryStatus } from "@/history.js";

  let { history = null, error = "", t, lang = "es", onJump = () => {}, asset = null, onRestoreAsset = () => {}, onShowAll = () => {} } = $props();

  const status = $derived(normalizeHistoryStatus(history));
  const commits = $derived(asset ? assetCommits(status.commits, asset.id) : status.commits);
  const locale = $derived(lang === "en" ? "en" : "es");
</script>

<div class="popover history" role="region" aria-label={t("Historial")}>
  {#if asset}
    <div class="filter">
      <span>{t("Imagen #{n}", { n: asset.n })}</span>
      <button onclick={onShowAll}>{t("Ver todo")}</button>
    </div>
  {/if}
  {#if error}
    <p class="empty">{t("historial: {error}", { error })}</p>
  {:else}
    {#each commits as commit (commit.id)}
      <button
        class:current={!asset && commit.id === status.current}
        title={asset ? t("Restaurar esta versión de la imagen; el texto no cambia") : null}
        onclick={() => (asset ? onRestoreAsset(commit.id) : onJump(commit.id))}
      >
        <span class="when">{formatHistoryTime(commit.time, locale)}</span>
        <span class="msg">{commit.message}</span>
        {#if !asset && commit.id === status.current}<span class="here">{t("actual")}</span>{/if}
      </button>
    {:else}
      <p class="empty">{asset ? t("Esta imagen todavía no tiene versiones.") : t("Todavía no hay checkpoints.")}</p>
    {/each}
  {/if}
</div>

<style>
  .popover {
    position: absolute;
    right: 10px;
    top: 44px;
    z-index: 5;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    max-height: 60%;
    overflow: auto;
    padding: 4px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
  }
  .popover button {
    display: flex;
    gap: 10px;
    align-items: center;
    text-align: left;
    width: 100%;
    white-space: nowrap;
    flex-shrink: 0;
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
  .popover button:hover { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .popover button.current { background: var(--cn-bg-selected); }
  .filter { display: flex; align-items: center; gap: 10px; padding: 2px 7px; color: var(--cn-fg); font-size: 12px; }
  .popover .filter button { width: auto; margin-left: auto; }
  .when { color: var(--cn-fg-faint); font-variant-numeric: tabular-nums; }
  .msg { flex: 1; color: var(--cn-fg); overflow: hidden; text-overflow: ellipsis; }
  .here { color: var(--cn-accent); font-size: 11px; }
  .empty { margin: 8px; color: var(--cn-fg-muted); font-size: 12px; }
</style>
