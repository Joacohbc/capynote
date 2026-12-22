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
import { MAX_CODE_CHARS } from "@/mermaid/source.js";

const DIAGRAMS = [flowchart, sequence, classDiagram, state, er, gantt, pie, mindmap, timeline, gitGraph, journey, quadrant];
const DEFAULT_BACKGROUND = "#ffffff";

const mermaid = createMermaid();
mermaid.initialize({ startOnLoad: false, securityLevel: "strict", maxTextSize: MAX_CODE_CHARS });
const ready = mermaid.registerPlugins(DIAGRAMS);

/** Reads the editor theme, so a diagram looks like the note it is made in. */
export function diagramTheme(element) {
  const style = getComputedStyle(element);
  const token = (name) => style.getPropertyValue(name).trim();
  const [background, raised, fg, muted] = ["--cn-bg-card", "--cn-bg-raised", "--cn-fg", "--cn-fg-muted"].map(token);
  if (!background || !raised || !fg || !muted) return null;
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
export async function renderDiagram(code, theme = null) {
  await ready;
  const config = theme ? { theme: "base", themeVariables: theme } : {};
  const { svg, width, height } = await mermaid.render(undefined, code, { config });
  return { svg: standalone(svg, theme?.background ?? DEFAULT_BACKGROUND), width: Math.round(width), height: Math.round(height) };
}

/** Fixed size and background, so the file reads the same in any viewer, and no external images. */
function standalone(svg, background) {
  const [, x, y, width, height] = /viewBox="(\S+) (\S+) (\S+) (\S+)"/.exec(svg);
  return svg
    .replace(/(<image\b[^>]*?\s(?:xlink:)?href=")(?!data:image\/)[^"]*"/g, '$1"')
    .replace(' width="100%"', ` width="${width}" height="${height}"`)
    .replace(/^<svg[^>]*>/, (root) => `${root}<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${background}"/>`);
}
