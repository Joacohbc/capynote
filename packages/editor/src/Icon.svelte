<script lang="ts">
  import { ICONS } from "@/icons.ts";
  import type { IconName } from "@/icons.ts";

  interface Props {
    name: IconName;
    size?: number;
    title?: string;
  }

  let { name, size = 16, title = undefined }: Props = $props();
</script>

<svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined}>
  {#if title}<title>{title}</title>{/if}
  <path d={ICONS[name] ?? ""} />
</svg>

<style>
  .icon { display: block; flex-shrink: 0; }
</style>
