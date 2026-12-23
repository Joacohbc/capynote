// Lightweight Node/happy-dom harness for the built single-file app (apps/web/dist/carpinote.html).
// It parses the artifact, evaluates the inline module script (replacing import.meta, which only
// exists in modules and the single build never reaches), clicks the new-note button and returns typed DOM.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const benchDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = resolve(benchDir, "..");
const editorPackage = join(rootDir, "packages/editor/package.json");

let happyDomPromise = null;

function loadHappyDom() {
  happyDomPromise ??= (async () => {
    const require = createRequire(editorPackage);
    const packagePath = require.resolve("happy-dom/package.json");
    const entry = join(dirname(packagePath), "lib/index.js");
    return import(pathToFileURL(entry).href);
  })();
  return happyDomPromise;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

export async function openCarpinoteHtml() {
  const htmlPath = join(rootDir, "apps/web/dist/carpinote.html");
  if (!existsSync(htmlPath)) {
    throw new Error("missing apps/web/dist/carpinote.html; run pnpm -r build first");
  }

  const started = performance.now();
  const html = readFileSync(htmlPath, "utf8");
  const scriptMatch = /<script type="module">([\s\S]*?)<\/script>/.exec(html);
  if (!scriptMatch) throw new Error("carpinote.html has no inline module script");
  const script = scriptMatch[1].replaceAll("import.meta", `({ url: "http://localhost/carpinote.html" })`);

  const { Window } = await loadHappyDom();
  const window = new Window({
    url: "http://localhost/",
    settings: {
      disableJavaScriptEvaluation: false,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
    },
  });
  window.document.write(html);
  window.eval(script);
  const parsedMs = performance.now() - started;

  return {
    window,
    parsedMs,
    async waitForNewNoteButton() {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const buttons = [...window.document.querySelectorAll(".landing .buttons button")];
        const button = buttons.find((candidate) => /Nueva nota|New note/i.test(candidate.textContent))
          ?? buttons[buttons.length - 1];
        if (button) return button;
        await sleep(5);
      }
      throw new Error("carpinote.html did not render the landing buttons");
    },
    async openNewNote() {
      const button = await this.waitForNewNoteButton();
      const clickedAt = performance.now();
      button.click();
      for (let attempt = 0; attempt < 1000; attempt += 1) {
        const doc = window.document.querySelector(".doc");
        if (doc?.getAttribute("contenteditable") === "true") {
          return { doc, readyMs: performance.now() - clickedAt };
        }
        const error = window.document.querySelector(".error");
        if (error?.textContent) throw new Error(`carpinote.html failed to open a new note: ${error.textContent}`);
        await sleep(5);
      }
      throw new Error("timed out waiting for the editable note in carpinote.html");
    },
    async close() {
      await window.happyDOM.close();
    },
  };
}

export function createTextBlock(window, doc, index, initialText = "Benchmark paragraph.") {
  const paragraph = window.document.createElement("p");
  paragraph.dataset.id = `bench-${index}`;
  const text = window.document.createTextNode(initialText);
  paragraph.appendChild(text);
  doc.appendChild(paragraph);
  return { paragraph, text };
}

export function placeCaretAtEnd(window, textNode) {
  const range = window.document.createRange();
  range.setStart(textNode, textNode.data.length);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

export function dispatchTypingInput(window, doc, textNode, char, { insert = true } = {}) {
  const beforeInput = new window.InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType: "insertText",
    data: char,
  });
  doc.dispatchEvent(beforeInput);
  if (insert) textNode.data += char;
  const input = new window.InputEvent("input", {
    bubbles: true,
    inputType: "insertText",
    data: char,
  });
  doc.dispatchEvent(input);
}

export async function typeOnce(window, doc, textNode, char) {
  const started = performance.now();
  dispatchTypingInput(window, doc, textNode, char);
  await Promise.resolve();
  return performance.now() - started;
}
