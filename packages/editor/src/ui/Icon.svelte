<script lang="ts">
  import { ICONS, ICON_SIZE, SMALL_ICON_SIZE } from "@/ui/icons.ts";
  import type { IconName } from "@/ui/icons.ts";

  interface Props {
    name: IconName;
    small?: boolean;
    title?: string;
  }

  let { name, small = false, title = undefined }: Props = $props();
  const size = $derived(small ? SMALL_ICON_SIZE : ICON_SIZE);
</script>

<svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined}>
  {#if title}<title>{title}</title>{/if}
  <!-- Shapes of the files of the app, never of a note. -->
  {@html ICONS[name]}
</svg>

<style>
  .icon { display: block; flex-shrink: 0; }
</style>
