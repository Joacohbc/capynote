<script>
  // Lucide-style 24-unit stroke icons copied from capy (MIT), sized to match the editor chrome.
  const PATHS = {
    paperclip: "M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7",
    history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
    share: "M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5",
    save: "M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v5h8M7 21v-7h10v7",
    chevronLeft: "M15 6l-6 6 6 6",
    copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
    open: "M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7",
    pencil: "M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5zM15 5l4 4",
    shapes: "M8.3 10a.7.7 0 0 1-.6-1.1l3.7-5.9a.7.7 0 0 1 1.2 0l3.7 5.9a.7.7 0 0 1-.6 1.1zM4 14h6a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM21 17.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z",
    chevronRight: "M9 6l6 6-6 6",
    arrow: "M5 19L19 5M11 5h8v8",
    square: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
    type: "M4 7V4h16v3M9 20h6M12 4v16",
    pixelate: "M4 4h4v4H4zM10 4h4v4h-4zM16 4h4v4h-4zM4 10h4v4H4zM10 10h4v4h-4zM16 10h4v4h-4zM4 16h4v4H4zM10 16h4v4h-4zM16 16h4v4h-4z",
    crop: "M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2",
    number: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM10 9.5l2.5-1.5v8",
    expand: "M8 8h8v8H8zM12 5V2M10.5 3.5h3M12 22v-3M10.5 20.5h3M5 12H2M3.5 10.5v3M22 12h-3M20.5 10.5v3",
    settings: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4",
    eraser: "m7 21-4.3-4.3a2 2 0 0 1 0-2.8l9.6-9.6a2 2 0 0 1 2.8 0l5.6 5.6a2 2 0 0 1 0 2.8L13 21M22 21H7M5 11l9 9",
    pipette: "m2 22 1-1h3l9-9M3 21v-3l9-9M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4z",
  };

  let { name, size = 16, title = undefined } = $props();
</script>

<svg class="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined}>
  {#if title}<title>{title}</title>{/if}
  <path d={PATHS[name] ?? ""} />
</svg>

<style>
  .icon { display: block; flex-shrink: 0; }
</style>
