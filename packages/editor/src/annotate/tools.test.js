import { describe, expect, it } from "vitest";
import { hexColor } from "@/annotate/color.js";
import { ANNOTATE_TOOLS, toolForKey } from "@/annotate/tools.js";

const press = (key, extra = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, isComposing: false, ...extra });

describe("annotation tools", () => {
  it("gives each tool its own key and icon", () => {
    expect(ANNOTATE_TOOLS.map(({ id, key }) => [id, key])).toEqual([
      ["arrow", "a"], ["rect", "r"], ["pen", "p"], ["text", "t"], ["number", "n"], ["pixelate", "x"], ["crop", "c"], ["expand", "s"], ["erase", "e"], ["pick", "i"],
    ]);
    expect(new Set(ANNOTATE_TOOLS.map(({ icon }) => icon)).size).toBe(ANNOTATE_TOOLS.length);
  });

  it("finds the tool of a key press, with caps lock too", () => {
    expect(toolForKey(press("a"))).toBe("arrow");
    expect(toolForKey(press("I"))).toBe("pick");
    expect(toolForKey(press("z"))).toBeNull();
  });

  it.each(["ctrlKey", "altKey", "metaKey", "isComposing"])("ignores the key with %s", (modifier) => {
    expect(toolForKey(press("a", { [modifier]: true }))).toBeNull();
  });
});

describe("hexColor", () => {
  it.each([["#12abEF", "#12abef"], ["12ABEF", "#12abef"], ["  #000000 ", "#000000"], ["#1a2", "#11aa22"], ["1A2", "#11aa22"]])("reads %j", (text, color) => {
    expect(hexColor(text)).toBe(color);
  });

  it.each(["", "#", "#12", "#12345", "#1234567", "red", "#ggg", "#12345678", null])("refuses %j", (text) => {
    expect(hexColor(text)).toBeNull();
  });
});
