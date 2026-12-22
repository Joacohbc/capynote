import { describe, expect, it, vi } from "vitest";
import { createFontLister } from "@/lib/fonts.ts";
import { createWebHost } from "@/lib/webHost.ts";

describe("fonts of the computer", () => {
  it("lists the families when the browser can", async () => {
    const queryLocalFonts = vi.fn(async () => [{ family: "Inter" }, { family: "Inter" }]);
    expect(await createFontLister({ isSecureContext: true, queryLocalFonts })()).toEqual(["Inter", "Inter"]);
  });

  it("does not exist without support or outside a secure context", () => {
    expect(createFontLister({ isSecureContext: true })).toBeUndefined();
    expect(createFontLister({ isSecureContext: false, queryLocalFonts() {} })).toBeUndefined();
  });

  it("is part of the host only with support", () => {
    expect(createWebHost({ env: {} }).system.listFonts).toBeUndefined();
    expect(createWebHost({ env: { isSecureContext: true, queryLocalFonts() {} } }).system.listFonts).toBeTypeOf("function");
  });
});
