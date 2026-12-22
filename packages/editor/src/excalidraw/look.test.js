// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { LOOKS, darkColor, darkenSvg, lookFields, sceneLook } from "@/excalidraw/look.ts";

describe("look of a drawing", () => {
  it("is stored in the fields of the scene", () => {
    for (const { id } of LOOKS) expect(sceneLook(lookFields(id))).toBe(id);
    expect(sceneLook({ exportBackground: false })).toBe("clear-ink");
    expect(sceneLook({ exportWithDarkMode: true })).toBe("dark");
    for (const none of [undefined, null, {}, { exportBackground: "no" }]) expect(sceneLook(none)).toBeNull();
    expect(lookFields("other")).toEqual(lookFields("light"));
  });

  // Checked in Chrome against its own `invert(93%) hue-rotate(180deg)`.
  it.each([
    ["#ffffff", "#121212"], ["#000", "#ededed"], ["#1e1e1e", "#d3d3d3"], ["#e03131", "#ff8383"], ["#a5d8ff", "#154163"],
    ["#00000080", "#ededed80"], ["none", "none"], ["transparent", "transparent"], ["url(#a)", "url(#a)"],
  ])("turns %s into %s", (from, to) => {
    expect(darkColor(from)).toBe(to);
  });

  it("changes what is painted, not masks nor images", () => {
    const svg = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><mask><rect fill="#fff"/></mask><g><path stroke="#000" fill="none"/><image href="data:image/png;base64,AA"/></g></svg>',
      "image/svg+xml",
    ).querySelector("svg");
    darkenSvg(svg);
    expect(svg.querySelector("mask rect").getAttribute("fill")).toBe("#fff");
    expect(svg.querySelector("path").getAttribute("stroke")).toBe("#ededed");
    expect(svg.querySelector("image").hasAttribute("filter")).toBe(false);
  });
});
