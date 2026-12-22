<script lang="ts">
  import type { ConfirmRequest, Translate } from "@/host.ts";

  interface WarningRequest extends ConfirmRequest {
    danger?: boolean;
  }

  interface Props {
    request?: WarningRequest | null;
    t: Translate;
    onConfirm?: () => void;
    onCancel?: () => void;
  }

  let { request = null, t, onConfirm = () => {}, onCancel = () => {} }: Props = $props();
</script>

{#if request}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onCancel()}>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-label={request.message}>
      <h2>{request.message}</h2>
      {#if request.detail}
        <pre class="detail">{request.detail}</pre>
      {/if}
      <div class="buttons">
        <button class="cancel" onclick={onCancel}>{request.cancel ?? t("Cancelar")}</button>
        <button class="action" class:danger={request.danger} onclick={onConfirm}>{request.action ?? t("Continuar")}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 150;
    display: grid;
    place-items: center;
    background: color-mix(in srgb, var(--cn-bg) 70%, transparent);
  }
  .dialog {
    width: min(92vw, 520px);
    padding: 16px;
    background: var(--cn-bg-raised);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-card);
    box-shadow: var(--cn-shadow-pop);
    color: var(--cn-fg);
  }
  h2 { margin: 0 0 10px; font-size: 15px; font-weight: 600; }
  .detail {
    margin: 0 0 14px;
    padding: 10px;
    max-height: 45vh;
    overflow: auto;
    white-space: pre-wrap;
    font-family: var(--cn-font-mono);
    font-size: 12px;
    line-height: 1.5;
    color: var(--cn-fg-muted);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
  }
  .buttons { display: flex; justify-content: flex-end; gap: 8px; }
  button {
    padding: 5px 12px;
    font: inherit;
    font-size: 12px;
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
    border: 1px solid var(--cn-line);
    background: none;
    color: var(--cn-fg-muted);
  }
  button:hover { background: var(--cn-bg-hover); color: var(--cn-fg); }
  button.action {
    background: var(--cn-accent);
    border-color: var(--cn-accent);
    color: var(--cn-accent-fg);
    font-weight: 600;
  }
  button.action:hover { background: color-mix(in srgb, var(--cn-accent) 85%, var(--cn-fg)); color: var(--cn-accent-fg); }
  button.action.danger { background: var(--cn-danger); border-color: var(--cn-danger); color: var(--cn-bg-card); }
  button.action.danger:hover { background: color-mix(in srgb, var(--cn-danger) 85%, var(--cn-fg)); color: var(--cn-bg-card); }
</style>
