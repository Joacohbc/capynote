// Page actions and waits for the offline Excalidraw flow. Every wait polls a condition
// against the deadline; only pointer gestures use a few milliseconds between events.

const POINTER_GAP_MS = 8;
const TEXT = "Hola ñandú";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function remaining(deadline, what) {
  const left = deadline - Date.now();
  if (left <= 0) throw new Error(`timed out while waiting for ${what}`);
  return left;
}

async function send(cdp, method, params, deadline, what) {
  return cdp.send(method, params, undefined, remaining(deadline, what));
}

export async function evaluate(cdp, expression, deadline, what = "page evaluation") {
  const response = await send(cdp, "Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, deadline, what);
  if (response?.exceptionDetails) {
    const details = response.exceptionDetails;
    const text = details.exception?.description ?? details.text ?? "evaluation failed";
    throw new Error(`${what}: ${String(text).split("\n")[0]}`);
  }
  return response?.result?.value;
}

export async function waitFor(cdp, expression, description, deadline) {
  while (true) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${description}`);
    let value = false;
    try {
      value = await evaluate(cdp, expression, deadline, description);
    } catch (error) {
      if (Date.now() >= deadline) throw new Error(`timed out waiting for ${description}`);
      if (/timed out/.test(String(error.message))) {
        if (Date.now() >= deadline) throw new Error(`timed out waiting for ${description}`);
      }
      value = false;
    }
    if (value) return value;
    await delay(Math.min(25, Math.max(1, deadline - Date.now())));
  }
}

async function waitForLoad(cdp, action, deadline, description) {
  let off = () => {};
  let timer = null;
  const loaded = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${description}`));
    }, remaining(deadline, description));
    off = cdp.on("Page.loadEventFired", (event) => {
      if (event.sessionId) return;
      clearTimeout(timer);
      off();
      resolve();
    });
  });
  try {
    await action();
  } catch (error) {
    clearTimeout(timer);
    off();
    throw error;
  }
  await loaded;
}

export async function installPageHooks(cdp, deadline) {
  const source = `(() => {
  window.__cnCspViolations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    try {
      window.__cnCspViolations.push({
        violatedDirective: String(event.violatedDirective || ""),
        effectiveDirective: String(event.effectiveDirective || ""),
        blockedURI: String(event.blockedURI || ""),
        disposition: String(event.disposition || ""),
        documentURI: String(event.documentURI || ""),
      });
    } catch {}
  });
  window.__cnSaved = [];
  window.__cnObjectUrls = [];
  const originalCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => {
    try { window.__cnObjectUrls.push(blob); } catch {}
    return originalCreateObjectURL(blob);
  };
  const chunkBytes = async (chunk) => {
    if (chunk instanceof Blob) return new Uint8Array(await chunk.arrayBuffer());
    if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk).slice();
    if (ArrayBuffer.isView(chunk)) {
      return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength).slice();
    }
    return new Uint8Array(0);
  };
  window.showSaveFilePicker = async (options = {}) => {
    const name = options && options.suggestedName ? String(options.suggestedName) : "nota.capynote";
    return {
      kind: "file",
      name,
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      createWritable: async () => {
        const parts = [];
        return {
          write: async (chunk) => { parts.push(await chunkBytes(chunk)); },
          close: async () => {
            const total = parts.reduce((sum, part) => sum + part.length, 0);
            const bytes = new Uint8Array(total);
            let offset = 0;
            for (const part of parts) {
              bytes.set(part, offset);
              offset += part.length;
            }
            window.__cnSaved.push({ name, bytes });
          },
          abort: async () => {},
        };
      },
    };
  };
})();`;
  await send(cdp, "Page.addScriptToEvaluateOnNewDocument", { source }, deadline, "installing page hooks");
}

export async function navigate(cdp, url, deadline) {
  await waitForLoad(cdp, () => send(cdp, "Page.navigate", { url }, deadline, "page navigation"), deadline, "page load");
}

export async function reloadPage(cdp, deadline) {
  await waitForLoad(cdp, () => send(cdp, "Page.reload", { ignoreCache: false }, deadline, "page reload"), deadline, "page reload");
}

export async function clickButton(cdp, scopeSelector, matcherSource, deadline) {
  const expression = `(() => {
    const scope = document.querySelector(${JSON.stringify(scopeSelector)});
    if (!scope) return false;
    const pattern = new RegExp(${JSON.stringify(matcherSource)}, "i");
    const button = [...scope.querySelectorAll("button")].find((candidate) =>
      pattern.test((candidate.textContent || "").trim())
      || pattern.test(candidate.getAttribute("title") || "")
      || pattern.test(candidate.getAttribute("aria-label") || ""));
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`;
  const clicked = await evaluate(cdp, expression, deadline, `clicking button ${matcherSource} in ${scopeSelector}`);
  if (!clicked) throw new Error(`button ${matcherSource} not found or disabled in ${scopeSelector}`);
}

export async function newNote(cdp, deadline) {
  await waitFor(cdp, `!!document.querySelector(".landing")`, "landing screen", deadline);
  await clickButton(cdp, ".landing", "^(?:Nueva nota|New note)$", deadline);
  await waitFor(
    cdp,
    `!!document.querySelector(".doc") && !document.querySelector(".loading")`,
    "new note editor",
    deadline,
  );
}

export async function clickDiagramButton(cdp, deadline) {
  await clickButton(cdp, ".toolbar", "^(?:Diagrama|Diagram)$", deadline);
  await waitSceneReady(cdp, deadline);
}

export async function waitSceneReady(cdp, deadline) {
  await waitFor(
    cdp,
    `(() => {
      const canvas = document.querySelector(".scene .stage canvas.interactive");
      const apply = document.querySelector(".scene .tools button.apply");
      return !!canvas && !!apply && apply.disabled === false;
    })()`,
    "Excalidraw scene ready",
    deadline,
  );
  await evaluate(
    cdp,
    `document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))`,
    deadline,
    "scene fonts and paint",
  );
}

function waitTool(cdp, testId, deadline) {
  const selector = `.scene .stage input[data-testid="${testId}"]`;
  return waitFor(cdp, `document.querySelector(${JSON.stringify(selector)})?.checked === true`, `tool ${testId} selected`, deadline);
}

async function pressKey(cdp, key, code, virtualKey, deadline, { text = undefined, modifiers = 0 } = {}) {
  const base = { key, code, windowsVirtualKeyCode: virtualKey, modifiers };
  await send(cdp, "Input.dispatchKeyEvent", {
    type: "keyDown",
    ...base,
    ...(text !== undefined ? { text } : {}),
  }, deadline, `key ${key}`);
  await send(cdp, "Input.dispatchKeyEvent", { type: "keyUp", ...base }, deadline, `key ${key} up`);
}

async function stageRect(cdp, deadline) {
  const rect = await evaluate(
    cdp,
    `(() => {
      const stage = document.querySelector(".scene .stage");
      if (!stage) return null;
      const r = stage.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? [r.x, r.y, r.width, r.height] : null;
    })()`,
    deadline,
    "scene stage rectangle",
  );
  if (!rect) throw new Error("scene stage has no size");
  return rect;
}

function pointIn(rect, [fx, fy]) {
  return [rect[0] + rect[2] * fx, rect[1] + rect[3] * fy];
}

async function mouseMove(cdp, [x, y], deadline, extra = {}) {
  await send(cdp, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, ...extra }, deadline, "mouse move");
}

async function mouseClick(cdp, point, deadline) {
  const [x, y] = point;
  await mouseMove(cdp, point, deadline);
  await delay(POINTER_GAP_MS);
  await send(cdp, "Input.dispatchMouseEvent", {
    type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1,
  }, deadline, "mouse press");
  await delay(POINTER_GAP_MS);
  await send(cdp, "Input.dispatchMouseEvent", {
    type: "mouseReleased", x, y, button: "left", clickCount: 1,
  }, deadline, "mouse release");
}

async function mouseDrag(cdp, from, to, deadline) {
  const [x0, y0] = from;
  const [x1, y1] = to;
  await mouseMove(cdp, from, deadline);
  await delay(POINTER_GAP_MS);
  await send(cdp, "Input.dispatchMouseEvent", {
    type: "mousePressed", x: x0, y: y0, button: "left", buttons: 1, clickCount: 1,
  }, deadline, "mouse press");
  await delay(POINTER_GAP_MS);
  const steps = 5;
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    await send(cdp, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: x0 + (x1 - x0) * ratio,
      y: y0 + (y1 - y0) * ratio,
      button: "left",
      buttons: 1,
    }, deadline, "mouse drag move");
    await delay(POINTER_GAP_MS);
  }
  await send(cdp, "Input.dispatchMouseEvent", {
    type: "mouseReleased", x: x1, y: y1, button: "left", clickCount: 1,
  }, deadline, "mouse release");
}

export async function drawRectangle(cdp, deadline) {
  await pressKey(cdp, "r", "KeyR", 82, deadline, { text: "r" });
  await waitTool(cdp, "toolbar-rectangle", deadline);
  const rect = await stageRect(cdp, deadline);
  await mouseDrag(cdp, pointIn(rect, [0.45, 0.38]), pointIn(rect, [0.75, 0.58]), deadline);
  await waitTool(cdp, "toolbar-selection", deadline);
}

export async function addText(cdp, deadline) {
  await pressKey(cdp, "t", "KeyT", 84, deadline, { text: "t" });
  await waitTool(cdp, "toolbar-text", deadline);
  const rect = await stageRect(cdp, deadline);
  await mouseClick(cdp, pointIn(rect, [0.5, 0.48]), deadline);
  await waitFor(
    cdp,
    `(() => {
      const textarea = document.querySelector(".scene textarea");
      return !!textarea && document.activeElement === textarea;
    })()`,
    "Excalidraw text editor",
    deadline,
  );
  await send(cdp, "Input.insertText", { text: TEXT }, deadline, "typing diagram text");
  await waitFor(
    cdp,
    `document.querySelector(".scene textarea")?.value === ${JSON.stringify(TEXT)}`,
    "diagram text inserted",
    deadline,
  );
  await pressKey(cdp, "Escape", "Escape", 27, deadline);
  await waitFor(cdp, `!document.querySelector(".scene textarea")`, "diagram text committed", deadline);
}

export async function drawEllipse(cdp, deadline) {
  await pressKey(cdp, "o", "KeyO", 79, deadline, { text: "o" });
  await waitTool(cdp, "toolbar-ellipse", deadline);
  const rect = await stageRect(cdp, deadline);
  await mouseDrag(cdp, pointIn(rect, [0.22, 0.68]), pointIn(rect, [0.4, 0.86]), deadline);
  await waitTool(cdp, "toolbar-selection", deadline);
}

export async function applyScene(cdp, deadline) {
  await clickButton(cdp, ".scene .tools", "^(?:Aplicar|Apply)$", deadline);
  await waitFor(cdp, `!document.querySelector(".scene")`, "scene closed after apply", deadline);
}

export async function openChip(cdp, deadline) {
  const center = await evaluate(
    cdp,
    `(() => {
      const chip = document.querySelector(".nchip");
      if (!chip) return null;
      const rect = chip.getBoundingClientRect();
      return [rect.x + rect.width / 2, rect.y + rect.height / 2];
    })()`,
    deadline,
    "diagram chip position",
  );
  if (!center) throw new Error("diagram chip not found");
  await mouseClick(cdp, center, deadline);
  await waitSceneReady(cdp, deadline);
}

/** Script that dispatches a drop or a paste on the note, with data filled by `fill`. */
const transfer = (constructor, type, field, fill) => `(() => {
  const data = new DataTransfer();
  ${fill}
  const note = document.querySelector(".doc");
  const box = note.getBoundingClientRect();
  const place = { clientX: box.x + 40, clientY: box.y + 20 };
  note.dispatchEvent(new ${constructor}("${type}", { ${field}: data, bubbles: true, cancelable: true, ...place }));
})()`;

export async function dropFile(cdp, name, content, deadline) {
  const fill = `data.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}));`;
  await evaluate(cdp, transfer("DragEvent", "drop", "dataTransfer", fill), deadline, `dropping ${name}`);
}

export async function pasteText(cdp, text, deadline) {
  const fill = `data.setData("text/plain", ${JSON.stringify(text)});`;
  await evaluate(cdp, transfer("ClipboardEvent", "paste", "clipboardData", fill), deadline, "pasting text");
}

/** Converts the Mermaid chip under `selector` from its preview and waits for the drawing. */
export async function convertChip(cdp, selector, deadline) {
  await evaluate(cdp, `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`, deadline, "showing the chip");
  const center = await evaluate(cdp, `(() => {
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  })()`, deadline, "Mermaid chip position");
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: center[0], y: center[1] }, undefined, 5000);
  const label = "^(?:Convertir a Excalidraw|Convert to Excalidraw)$";
  await waitFor(cdp, `[...document.querySelectorAll("button")].some((button) => new RegExp(${JSON.stringify(label)}).test(button.title))`, "convert action", deadline);
  await clickButton(cdp, "body", label, deadline);
  await waitSceneReady(cdp, deadline);
}

export async function getChips(cdp, deadline) {
  return evaluate(
    cdp,
    `[...document.querySelectorAll(".nchip")].map((chip) => ({
      nodeId: chip.dataset.nodeId || "",
      staged: chip.dataset.staged || "",
      asset: chip.dataset.asset || "",
      files: (() => { try { return JSON.parse(chip.dataset.files || "[]"); } catch { return []; } })(),
      extra: (() => { try { return JSON.parse(chip.dataset.extra || "{}"); } catch { return {}; } })(),
    }))`,
    deadline,
    "chip details",
  );
}

async function clickGlyph(cdp, index, deadline) {
  const expression = `(() => {
    const button = document.querySelectorAll(".actions-bar button.glyph")[${index}];
    if (!button || button.disabled) return false;
    button.click();
    return true;
  })()`;
  const label = index === 0 ? "undo" : "redo";
  const clicked = await evaluate(cdp, expression, deadline, `${label} button`);
  if (!clicked) throw new Error(`${label} button is not enabled`);
}

export async function undo(cdp, deadline) {
  await clickGlyph(cdp, 0, deadline);
}

export async function redo(cdp, deadline) {
  await clickGlyph(cdp, 1, deadline);
}

export async function saveAndReadNote(cdp, deadline) {
  await clickButton(cdp, ".actions-bar", "^(?:Guardar|Save)$", deadline);
  await waitFor(
    cdp,
    `(window.__cnSaved?.length ?? 0) > 0
      || (window.__cnObjectUrls ?? []).some((blob) => blob?.type === "application/zip")`,
    "saved note bytes",
    deadline,
  );
  await waitFor(
    cdp,
    `(() => {
      const button = [...document.querySelectorAll(".actions-bar button")]
        .find((candidate) => /^(Guardar|Save)$/.test((candidate.textContent || "").trim()));
      return !!button && !button.disabled;
    })()`,
    "save to finish",
    deadline,
  );
  const saved = await evaluate(
    cdp,
    `(async () => {
      const toBase64 = (bytes) => {
        let binary = "";
        const chunk = 0x8000;
        for (let offset = 0; offset < bytes.length; offset += chunk) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
        }
        return btoa(binary);
      };
      const saved = window.__cnSaved ?? [];
      if (saved.length) {
        const item = saved[saved.length - 1];
        return { via: "picker", name: item.name, base64: toBase64(item.bytes) };
      }
      const blobs = (window.__cnObjectUrls ?? []).filter((blob) => blob && blob.type === "application/zip");
      if (!blobs.length) return null;
      const blob = blobs[blobs.length - 1];
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { via: "download", name: "nota.capynote", base64: toBase64(bytes) };
    })()`,
    deadline,
    "reading saved note bytes",
  );
  if (!saved?.base64) throw new Error("saved note bytes were missing");
  return saved;
}

export async function drainCspViolations(cdp, deadline) {
  const violations = await evaluate(
    cdp,
    `(window.__cnCspViolations ?? []).splice(0)`,
    deadline,
    "CSP violations",
  );
  return Array.isArray(violations) ? violations : [];
}

export async function captureScreenshot(cdp, timeoutMs = 3000) {
  const result = await cdp.send("Page.captureScreenshot", { format: "png" }, undefined, timeoutMs);
  return result?.data ?? null;
}
