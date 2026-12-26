<script lang="ts">
  import Icon from "@/ui/Icon.svelte";
  import { t } from "@/i18n.ts";

  interface Props {
    /** Lets the control it explains point here with `aria-describedby`. */
    id: string;
    text: string;
  }

  const WIDTH = 260;
  const MARGIN = 8;

  let { id, text }: Props = $props();
  let isOpen = $state(false);
  let place = $state("");

  /** Fixed, so the scroll of the dialog does not cut it. */
  function show(event: Event) {
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - WIDTH - MARGIN));
    const isLow = rect.bottom > window.innerHeight / 2;
    place = `left:${left}px;${isLow ? `bottom:${window.innerHeight - rect.top + 6}px` : `top:${rect.bottom + 6}px`}`;
    isOpen = true;
  }

  const hide = () => { isOpen = false; };
</script>

<svelte:window onscrollcapture={hide} />

<button type="button" aria-label={t("Más información")} aria-describedby={id} onmouseenter={show} onmouseleave={hide} onfocus={show} onblur={hide} onclick={show}><Icon name="info" small /></button>
<span class="tip" role="tooltip" {id} hidden={!isOpen} style={place} style:max-width={`${WIDTH}px`}>{text}</span>

<style>
  button {
    display: inline-flex;
    padding: 2px;
    color: var(--cn-fg-muted);
    background: none;
    border: 1px solid transparent;
    border-radius: var(--cn-radius-ctl);
    cursor: help;
  }
  button:hover { color: var(--cn-fg); }
  button:focus-visible { border-color: var(--cn-accent); outline: none; }
  .tip {
    position: fixed;
    z-index: 1;
    box-sizing: border-box;
    padding: 7px 10px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--cn-fg);
    background: var(--cn-bg-card);
    border: 1px solid var(--cn-line);
    border-radius: var(--cn-radius-ctl);
    box-shadow: var(--cn-shadow-pop);
    pointer-events: none;
  }
</style>
