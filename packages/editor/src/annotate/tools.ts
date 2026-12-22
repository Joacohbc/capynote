export const ANNOTATE_TOOLS = [
  { id: "arrow", key: "a", icon: "arrow" },
  { id: "rect", key: "r", icon: "square" },
  { id: "pen", key: "p", icon: "pencil" },
  { id: "text", key: "t", icon: "type" },
  { id: "number", key: "n", icon: "number" },
  { id: "pixelate", key: "x", icon: "pixelate" },
  { id: "crop", key: "c", icon: "crop" },
  { id: "expand", key: "s", icon: "expand" },
  { id: "erase", key: "e", icon: "eraser" },
  { id: "pick", key: "i", icon: "pipette" },
] as const satisfies readonly { id: string; key: string; icon: string }[];

export type AnnotateToolId = (typeof ANNOTATE_TOOLS)[number]["id"];

export function toolForKey(event: KeyboardEvent): AnnotateToolId | null {
  if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return null;
  const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
  return ANNOTATE_TOOLS.find((tool) => tool.key === key)?.id ?? null;
}
