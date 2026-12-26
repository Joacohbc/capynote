<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
  import Icon from "@/ui/Icon.svelte";
  import type { IconName } from "@/ui/icons.ts";

  interface Props extends HTMLButtonAttributes {
    icon: IconName;
    label: string;
    title?: string;
    on?: boolean;
    small?: boolean;
    children?: Snippet;
  }

  /** `label` names the button; `title` can add its shortcut or explain it. */
  let { icon, label, title = label, on = undefined, small = false, children = undefined, ...rest }: Props = $props();
</script>

<button type="button" class="icon-button" class:on={on === true} class:wide={Boolean(children)} aria-pressed={on} aria-label={label} {title} {...rest}>
  <Icon name={icon} {small} />{@render children?.()}
</button>

<style>
  .icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    flex-shrink: 0;
    min-width: 26px;
    height: 26px;
    padding: 0 4px;
    font: inherit;
    font-size: 12px;
    white-space: nowrap;
    color: var(--cn-fg-muted);
    background: none;
    border: 1px solid transparent;
    border-radius: var(--cn-radius-ctl);
    cursor: pointer;
    transition: background var(--cn-ease), color var(--cn-ease);
  }
  .wide { padding: 0 7px; }
  .icon-button:hover:not(:disabled) { background: var(--cn-bg-hover); color: var(--cn-fg); }
  .icon-button.on { background: var(--cn-bg-selected); color: var(--cn-fg); }
  .icon-button:disabled { opacity: 0.4; cursor: default; }
  .icon-button:focus-visible { border-color: var(--cn-accent); outline: none; }
</style>
