// Turns Mermaid code into a self-contained SVG. Diagram text is untrusted: it can come from a paste.
import { classDiagram } from "@mermaid-js/diagram-class";
import { er } from "@mermaid-js/diagram-er";
import { flowchart } from "@mermaid-js/diagram-flowchart";
import { gantt } from "@mermaid-js/diagram-gantt";
import { gitGraph } from "@mermaid-js/diagram-gitgraph";
import { journey } from "@mermaid-js/diagram-journey";
import { mindmap } from "@mermaid-js/diagram-mindmap";
import { pie } from "@mermaid-js/diagram-pie";
import { quadrant } from "@mermaid-js/diagram-quadrant";
import { sequence } from "@mermaid-js/diagram-sequence";
import { state } from "@mermaid-js/diagram-state";
import { timeline } from "@mermaid-js/diagram-timeline";
import { createMermaid } from "@mermaid-js/mermaid-base";
import type { InitializeConfig } from "@mermaid-js/mermaid-base";
import { diagramPalette } from "@/editor/theme.ts";
import { MAX_CODE_CHARS } from "@/mermaid/source.ts";

const DIAGRAMS = [flowchart, sequence, classDiagram, state, er, gantt, pie, mindmap, timeline, gitGraph, journey, quadrant];
const DEFAULT_BACKGROUND = "#ffffff";

const mermaid = createMermaid();
mermaid.initialize({ startOnLoad: false, securityLevel: "strict", maxTextSize: MAX_CODE_CHARS });
const ready = mermaid.registerPlugins(DIAGRAMS);

export interface DiagramTheme {
  background: string;
  primaryColor: string;
  primaryTextColor: string;
  primaryBorderColor: string;
  secondaryColor: string;
  secondaryTextColor: string;
  secondaryBorderColor: string;
  tertiaryColor: string;
  tertiaryTextColor: string;
  lineColor: string;
  textColor: string;
  mainBkg: string;
  nodeBorder: string;
  nodeTextColor: string;
  clusterBkg: string;
  clusterBorder: string;
  edgeLabelBackground: string;
  actorBkg: string;
  actorBorder: string;
  actorTextColor: string;
  signalColor: string;
  signalTextColor: string;
}

/** Reads the editor theme, so a diagram looks like the note it is made in. */
export function diagramTheme(element: Element): DiagramTheme | null {
  const palette = diagramPalette(element);
  if (!palette) return null;
  const { background, raised, fg, muted } = palette;
  return {
    background,
    primaryColor: raised,
    primaryTextColor: fg,
    primaryBorderColor: muted,
    secondaryColor: background,
    secondaryTextColor: fg,
    secondaryBorderColor: muted,
    tertiaryColor: raised,
    tertiaryTextColor: fg,
    lineColor: muted,
    textColor: fg,
    mainBkg: raised,
    nodeBorder: muted,
    nodeTextColor: fg,
    clusterBkg: background,
    clusterBorder: muted,
    edgeLabelBackground: background,
    actorBkg: raised,
    actorBorder: muted,
    actorTextColor: fg,
    signalColor: muted,
    signalTextColor: fg,
  };
}

/** Throws when the code is not a diagram. */
export async function renderDiagram(code: string, theme: DiagramTheme | null = null): Promise<{ svg: string; width: number; height: number }> {
  await ready;
  const config: InitializeConfig = theme ? { theme: "base", themeVariables: theme } : {};
  // Without an id Mermaid makes its own; its types ask for one anyway.
  const { svg, width, height } = await mermaid.render(undefined as never, code, { config });
  return { svg: standalone(svg, theme?.background ?? DEFAULT_BACKGROUND), width: Math.round(width), height: Math.round(height) };
}

/** Fixed size and background, so the file reads the same in any viewer, and no external images. */
function standalone(svg: string, background: string): string {
  const [, x, y, width, height] = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(svg) as RegExpExecArray;
  return svg
    .replace(/(<image\b[^>]*?\s(?:xlink:)?href=")(?!data:image\/)[^"]*"/g, '$1"')
    .replace(' width="100%"', ` width="${width}" height="${height}"`)
    .replace(/^<svg[^>]*>/, (root) => `${root}<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>`);
}
