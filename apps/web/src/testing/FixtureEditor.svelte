<script>
  let { host, onDirtyChange = () => {} } = $props();
  let seq = 0;

  function nextBytes() {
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
