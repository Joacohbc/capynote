import { afterEach, describe, expect, it, vi } from "vitest";
import { printPage, printableNote } from "@/print/print.ts";

afterEach(() => { document.body.replaceChildren(); });

function content(html) {
  const root = document.createElement("div");
  root.className = "doc big";
  root.contentEditable = "true";
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

const urlFor = async (name) => {
  if (name === "missing") throw new Error("no");
  return `blob:${name}`;
};

describe("printableNote", () => {
  it("shows the images and folded texts in full without changing the editor", async () => {
    const root = content(
      '<p>Hola <span class="nchip selected" data-staged="s1" data-asset="foto.png" data-caption="Foto"></span></p>'
      + '<pre data-paste-label="Texto pegado">largo</pre>'
      + '<table class="cells-truncate"><tbody><tr><td>a<div class="col-resize"></div></td></tr></tbody></table>',
    );
    const before = root.outerHTML;
    const page = await printableNote(root, { title: "Plan", urlFor });
    expect(root.outerHTML).toBe(before);
    expect(page.querySelector(".print-title").textContent).toBe("Plan");
    const image = page.querySelector("img");
    expect([image.getAttribute("src"), image.alt]).toEqual(["blob:s1", "Foto"]);
    expect(page.querySelector(".nchip, .col-resize, .cells-truncate, [contenteditable='true']")).toBeNull();
    expect(page.querySelector("pre").dataset.open).toBe("true");
  });

  it("keeps a label with the name for media and for an image that cannot be read", async () => {
    const root = content(
      '<p><span class="nchip" data-staged="v" data-asset="clip.mp4" data-media="video"></span>'
      + '<span class="nchip" data-staged="missing" data-asset="rota.png"></span></p>',
    );
    const page = await printableNote(root, { title: "", urlFor });
    expect([...page.querySelectorAll(".nchip")].map((chip) => chip.dataset.caption)).toEqual(["clip.mp4", "rota.png"]);
    expect(page.querySelector("img, .print-title")).toBeNull();
  });

  it("does not repeat a title that the note already starts with", async () => {
    const page = await printableNote(content("<h1>Plan</h1><p>x</p>"), { title: "Plan", urlFor });
    expect(page.querySelectorAll("h1")).toHaveLength(1);
  });
});

describe("printPage", () => {
  it("keeps the page until the engine has printed and then restores everything", async () => {
    document.title = "carpinote";
    const page = document.createElement("div");
    const print = vi.fn(() => expect(document.title).toBe("plan"));
    await printPage(page, "plan", print);
    expect(print).toHaveBeenCalledOnce();
    expect(page.isConnected).toBe(true);
    window.dispatchEvent(new Event("afterprint"));
    expect(page.isConnected).toBe(false);
    expect(document.title).toBe("carpinote");
    expect(document.documentElement.classList.contains("cn-printing")).toBe(false);
  });

  it("restores everything when printing fails", async () => {
    const page = document.createElement("div");
    await expect(printPage(page, "plan", () => { throw new Error("sin impresora"); })).rejects.toThrow("sin impresora");
    expect(page.isConnected).toBe(false);
  });
});
