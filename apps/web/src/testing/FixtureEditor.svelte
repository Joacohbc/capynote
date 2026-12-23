<script lang="ts">
  import type { WebHost } from "@/lib/webHost.ts";

  interface Props {
    host: WebHost;
    onDirtyChange?: (dirty: boolean) => void;
  }

  let { host, onDirtyChange = () => {} }: Props = $props();
  let seq = 0;

  function nextBytes(): Uint8Array {
    seq += 1;
    return new Uint8Array([seq]);
  }

  export function save() {
    return host.bytes.saveFile({
      path: host.getCurrentFile().path ?? "nota.capynote",
      bytes: nextBytes(),
    });
  }

  export function saveAs() {
    return host.bytes.saveFile({
      bytes: nextBytes(),
      suggestedName: "nuevo.capynote",
    });
  }
</script>

<button class="fixture-dirty" onclick={() => onDirtyChange(true)}>dirty</button>
<button class="fixture-notice" onclick={() => host.notice?.("No hay nada que copiar")}>notice</button>
