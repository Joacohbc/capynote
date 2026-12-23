// Real Chrome offline test: creates, edits, saves, imports and converts diagrams with the network cut,
// in the static site (from the service worker precache, with the local server stopped) and in
// the single-file carpinote.html opened with file://.
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findChrome, launchBrowser } from "./lib/browser.mjs";
import {
  addText,
  applyScene,
  captureScreenshot,
  clickButton,
  clickDiagramButton,
  convertChip,
  drainCspViolations,
  drawEllipse,
  drawRectangle,
  dropFile,
  getChips,
  installPageHooks,
  navigate,
  newNote,
  openChip,
  pasteText,
  redo,
  reloadPage,
  saveAndReadNote,
  undo,
  waitFor,
} from "./lib/app.mjs";

const e2eDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
const appDir = resolve(e2eDir, "..");
const distDir = join(appDir, "dist");
const outputDir = join(e2eDir, "output");
const coreDir = resolve(e2eDir, "../../../packages/core-wasm");

const activeCases = new Set();
let corePromise = null;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const XML_NAMESPACES = new Set([
  "http://www.w3.org/2000/svg",
  "http://www.w3.org/1999/xlink",
  "http://www.w3.org/1999/xhtml",
  "http://www.w3.org/XML/1998/namespace",
]);

const DIAGRAM_TEXT = "Hola ñandú";

const MERMAID_CODE = "flowchart LR\n  A[Uno] --> B{Dos}";

// A drawing made elsewhere that tries to load an image from the network.
const FOREIGN_SCENE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "https://excalidraw.com",
  elements: [
    { id: "box", type: "rectangle", x: 0, y: 0, width: 80, height: 40, link: "javascript:alert(1)" },
    { id: "remote", type: "image", x: 100, y: 0, width: 40, height: 40, fileId: "remote", status: "saved", scale: [1, 1] },
  ],
  appState: {},
  files: { remote: { id: "remote", mimeType: "image/png", dataURL: "https://example.com/leak.png", created: 1 } },
});

function remaining(deadline, what) {
  const left = deadline - Date.now();
  if (left <= 0) throw new Error(`timed out while waiting for ${what}`);
  return left;
}

function requireBuild() {
  for (const file of ["index.html", "carpinote.html", "sw.js"]) {
    if (!existsSync(join(distDir, file))) {
      console.error(`offline test: missing apps/web/dist/${file}; run pnpm --filter carpinote-web build first`);
      process.exit(1);
    }
  }
}

async function startServer(root) {
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("method not allowed");
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
      } catch {
        response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("bad request");
        return;
      }
      if (pathname.endsWith("/")) pathname += "index.html";
      const file = resolve(root, `.${pathname.startsWith("/") ? pathname : `/${pathname}`}`);
      if (file !== root && !file.startsWith(root + sep)) {
        response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("forbidden");
        return;
      }
      let info;
      try {
        info = await stat(file);
      } catch {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("not found");
        return;
      }
      if (!info.isFile()) {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("not found");
        return;
      }
      const body = await readFile(file);
      response.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch {
      if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("server error");
    }
  });
  await new Promise((resolveListen, rejectListen) => {
    const onError = (error) => rejectListen(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolveListen();
    });
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  let stopPromise = null;
  const stop = () => {
    if (stopPromise) return stopPromise;
    stopPromise = new Promise((resolveStop) => {
      server.close(() => resolveStop());
      server.closeAllConnections?.();
    });
    return stopPromise;
  };
  return { origin: `http://127.0.0.1:${port}`, port, stop };
}

function createMonitor(cdp, { mode, localOrigin, openedFile, navigationUrl }) {
  const isAllowedUrl = (url) => {
    if (/^(?:data|blob|about):/i.test(url)) return true;
    if (mode === "site") {
      try {
        return new URL(url).origin === localOrigin;
      } catch {
        return false;
      }
    }
    return url === openedFile;
  };
  const isAllowedViolation = (violation) => {
    if (violation.blockedURI !== "inline") return false;
    return violation.violatedDirective === "style-src-attr"
      || violation.effectiveDirective === "style-src-attr";
  };
  const monitor = {
    requests: [],
    failures: [],
    exceptions: [],
    csp: [],
    sessionTargets: new Map(),
    requestUrls: new Map(),
    navigationUrl,
    isAllowedUrl,
    isAllowedViolation,
  };
  const targetTypeOf = (sessionId) => {
    if (!sessionId) return "page";
    return monitor.sessionTargets.get(sessionId)?.type ?? "unknown";
  };
  cdp.on("*", (event) => {
    if (event.method === "Network.requestWillBeSent") {
      const url = String(event.params.request?.url ?? "");
      monitor.requests.push({
        url,
        targetType: targetTypeOf(event.sessionId),
        type: String(event.params.type ?? ""),
        initiator: String(event.params.initiator?.type ?? ""),
      });
      const key = `${event.sessionId ?? ""}:${event.params.requestId ?? ""}`;
      monitor.requestUrls.set(key, { url, type: String(event.params.type ?? "") });
    } else if (event.method === "Network.loadingFailed") {
      const key = `${event.sessionId ?? ""}:${event.params.requestId ?? ""}`;
      const request = monitor.requestUrls.get(key) ?? { url: "", type: "" };
      monitor.failures.push({
        url: request.url,
        requestType: request.type,
        errorText: String(event.params.errorText ?? ""),
        canceled: Boolean(event.params.canceled),
        targetType: targetTypeOf(event.sessionId),
      });
    } else if (event.method === "Runtime.exceptionThrown") {
      const details = event.params.exceptionDetails ?? {};
      monitor.exceptions.push({
        text: String(details.exception?.description ?? details.text ?? "uncaught exception"),
        targetType: targetTypeOf(event.sessionId),
      });
    }
  });
  cdp.on("Target.attachedToTarget", (event) => {
    const { sessionId, targetInfo, waitingForDebugger } = event.params;
    if (!sessionId) return;
    monitor.sessionTargets.set(sessionId, targetInfo ?? {});
    void (async () => {
      await Promise.allSettled([
        cdp.send("Runtime.enable", {}, sessionId),
        cdp.send("Network.enable", {}, sessionId),
      ]);
      if (waitingForDebugger) {
        await cdp.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
      }
    })();
  });
  return monitor;
}

async function collectCsp(cdp, monitor, deadline) {
  const violations = await drainCspViolations(cdp, deadline);
  for (const violation of violations) {
    if (!monitor.isAllowedViolation(violation)) monitor.csp.push(violation);
  }
}

function monitorProblems(monitor) {
  const problems = [];
  const unique = (items) => [...new Set(items)];
  const external = unique(monitor.requests.filter((request) => !monitor.isAllowedUrl(request.url))
    .map((request) => `${request.url} (${request.targetType})`));
  if (external.length) {
    problems.push(`external request(s): ${external.slice(0, 5).join(", ")}${external.length > 5 ? ` (+${external.length - 5} more)` : ""}`);
  }
  if (monitor.csp.length) {
    const csp = unique(monitor.csp.map((violation) => `${violation.violatedDirective || violation.effectiveDirective} blocked ${violation.blockedURI || "?"}`));
    problems.push(`CSP violation(s): ${csp.slice(0, 5).join(", ")}`);
  }
  if (monitor.exceptions.length) {
    const exceptions = unique(monitor.exceptions.map((exception) => `${exception.text.split("\n")[0]} (${exception.targetType})`));
    problems.push(`uncaught exception(s): ${exceptions.slice(0, 5).join(", ")}`);
  }
  // Reloading the uncached root URL makes the service worker try the network before falling back
  // to the cached index.html; that navigation fetch is expected to fail with the server stopped.
  const failures = unique(monitor.failures
    .filter((failure) => !failure.canceled && failure.url !== monitor.navigationUrl)
    .map((failure) => `${failure.errorText} ${failure.url} ${failure.requestType} (${failure.targetType})`));
  if (failures.length) {
    problems.push(`failed request(s): ${failures.slice(0, 5).join(", ")}${failures.length > 5 ? ` (+${failures.length - 5} more)` : ""}`);
  }
  return problems;
}

async function assertClean(cdp, monitor, deadline) {
  await collectCsp(cdp, monitor, deadline);
  const problems = monitorProblems(monitor);
  if (problems.length) throw new Error(problems.join("; "));
}

async function loadCore() {
  if (!corePromise) {
    const indexPath = join(coreDir, "index.ts");
    const wasmPath = join(coreDir, "pkg/carpinote_core_wasm_bg.wasm");
    if (!existsSync(indexPath) || !existsSync(wasmPath)) {
      throw new Error("core-wasm is not built; run pnpm --filter carpinote-core-wasm build or pnpm -r build first");
    }
    corePromise = (async () => {
      const core = await import(pathToFileURL(indexPath).href);
      await core.init(new Uint8Array(readFileSync(wasmPath)));
      return core;
    })();
  }
  return corePromise;
}

async function verifySavedNote(bytes) {
  const core = await loadCore();
  let opened;
  try {
    opened = core.open(bytes);
  } catch (error) {
    throw new Error(`WASM core could not open saved note: ${error.message}`);
  }
  if (opened.readOnlyReason) throw new Error(`saved note opened read-only: ${opened.readOnlyReason}`);
  const assets = opened.assets ?? [];
  const svgAssets = assets.filter((asset) => /\.svg$/i.test(asset.name || asset.path));
  const sceneAssets = assets.filter((asset) => /\.excalidraw$/i.test(asset.name || asset.path));
  if (assets.length !== 2 || svgAssets.length !== 1 || sceneAssets.length !== 1) {
    throw new Error(`saved note should hold one .svg and one .excalidraw, found: ${assets.map((asset) => asset.name || asset.path).join(", ") || "none"}`);
  }
  const decoder = new TextDecoder();
  const svg = decoder.decode(core.assetBytes(bytes, svgAssets[0].index));
  const sceneText = decoder.decode(core.assetBytes(bytes, sceneAssets[0].index));
  let scene;
  try {
    scene = JSON.parse(sceneText);
  } catch (error) {
    throw new Error(`saved .excalidraw is not JSON: ${error.message}`);
  }
  if (scene?.type !== "excalidraw") throw new Error(`saved scene type is ${JSON.stringify(scene?.type)}, expected "excalidraw"`);
  const elements = Array.isArray(scene.elements) ? scene.elements : [];
  const types = elements.map((element) => element?.type);
  for (const required of ["rectangle", "ellipse", "text"]) {
    if (!types.includes(required)) throw new Error(`saved scene is missing ${required} (types: ${types.join(", ") || "none"})`);
  }
  const textElement = elements.find((element) => element?.type === "text");
  if (!String(textElement?.text ?? "").includes(DIAGRAM_TEXT)) {
    throw new Error(`saved scene text is ${JSON.stringify(textElement?.text ?? null)}`);
  }
  if (!/@font-face\s*\{[^}]*data:/i.test(svg)) {
    throw new Error("saved SVG has no embedded @font-face with a data: URL");
  }
  const urls = svg.match(/https?:\/\/[^\s"'<>()]+/gi) ?? [];
  const unexpectedUrls = [...new Set(urls.filter((url) => !XML_NAMESPACES.has(url)))];
  if (unexpectedUrls.length) {
    throw new Error(`saved SVG contains http(s) URL(s) other than XML namespaces: ${unexpectedUrls.join(", ")}`);
  }
  return { elements: types.length };
}

async function runCase({ name, mode, executable, deadline }) {
  let server = null;
  let browser = null;
  let cdp = null;
  let monitor = null;
  let stepName = "setup";
  let screenshotPath = null;
  let cleanupPromise = null;

  const state = {
    name,
    cleanup: () => {
      if (cleanupPromise) return cleanupPromise;
      cleanupPromise = (async () => {
        if (browser) await browser.close().catch(() => {});
        if (server) await server.stop().catch(() => {});
      })();
      return cleanupPromise;
    },
  };
  activeCases.add(state);

  const step = (label, action) => {
    stepName = label;
    return action();
  };

  try {
    if (mode === "site") server = await startServer(distDir);
    const targetUrl = mode === "site"
      ? `${server.origin}/`
      : pathToFileURL(join(distDir, "carpinote.html")).href;

    await step("launch browser", async () => {
      browser = await launchBrowser({ executable, timeoutMs: remaining(deadline, "browser launch") });
      cdp = browser.cdp;
    });

    await step("set up page monitoring", async () => {
      monitor = createMonitor(cdp, {
        mode,
        localOrigin: mode === "site" ? server.origin : null,
        openedFile: mode === "file" ? targetUrl : null,
        navigationUrl: targetUrl,
      });
      const timeout = () => remaining(deadline, "CDP setup");
      await cdp.send("Runtime.enable", {}, undefined, timeout());
      await cdp.send("Page.enable", {}, undefined, timeout());
      await cdp.send("Network.enable", {}, undefined, timeout());
      await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" }, undefined, timeout()).catch(() => {});
      await installPageHooks(cdp, deadline);
      await cdp.send("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
      }, undefined, timeout());
    });

    await step("load page", async () => {
      await navigate(cdp, targetUrl, deadline);
      await waitFor(cdp, `document.readyState === "complete" && !!document.querySelector(".landing")`, "landing screen", deadline);
    });

    if (mode === "site") {
      await step("wait for service worker", async () => {
        await waitFor(cdp, `!!navigator.serviceWorker?.controller`, "service worker active and controlling the page", deadline);
        await assertClean(cdp, monitor, deadline);
      });
      await step("stop local server and reload from precache", async () => {
        await collectCsp(cdp, monitor, deadline);
        await server.stop();
        server = null;
        await reloadPage(cdp, deadline);
        await waitFor(cdp, `document.readyState === "complete" && !!document.querySelector(".landing")`, "landing screen after offline reload", deadline);
        await waitFor(cdp, `!!navigator.serviceWorker?.controller`, "service worker controlling the reloaded page", deadline);
      });
    }

    await step("create new note", async () => {
      await newNote(cdp, deadline);
      await assertClean(cdp, monitor, deadline);
    });

    if (mode === "site") {
      await step("check Excalidraw is not loaded before the button", async () => {
        // The service worker precaching the app shell fetches the Excalidraw chunks too.
        const loadedEarly = monitor.requests.filter((request) =>
          /excalidraw/i.test(request.url) && request.targetType !== "service_worker");
        if (loadedEarly.length) {
          const urls = [...new Set(loadedEarly.map((request) => `${request.url} (${request.targetType})`))];
          throw new Error(`Excalidraw was requested before pressing Diagram: ${urls.slice(0, 3).join(", ")}`);
        }
      });
    }

    await step("draw first diagram", async () => {
      await clickDiagramButton(cdp, deadline);
      await drawRectangle(cdp, deadline);
      await addText(cdp, deadline);
      await applyScene(cdp, deadline);
      await waitFor(cdp, `document.querySelectorAll(".nchip").length === 1`, "one diagram chip", deadline);
    });

    let first = null;
    await step("inspect first chip", async () => {
      const chips = await getChips(cdp, deadline);
      if (chips.length !== 1) throw new Error(`expected 1 chip, found ${chips.length}`);
      first = chips[0];
      if (!Array.isArray(first.files) || first.files.length !== 1) {
        throw new Error(`expected one associated source file, found ${first.files?.length ?? 0}`);
      }
      const file = first.files[0];
      if (file.role !== "source" || !/\.excalidraw$/i.test(String(file.assetName ?? ""))) {
        throw new Error(`unexpected associated file: ${JSON.stringify(file)}`);
      }
      if (!/\.svg$/i.test(String(first.asset ?? ""))) throw new Error(`unexpected chip image: ${first.asset}`);
      await assertClean(cdp, monitor, deadline);
    });

    await step("edit diagram", async () => {
      await openChip(cdp, deadline);
      await drawEllipse(cdp, deadline);
      await applyScene(cdp, deadline);
      await waitFor(
        cdp,
        `(() => {
          const chip = document.querySelector(".nchip");
          return !!chip && chip.dataset.staged !== ${JSON.stringify(first.staged)};
        })()`,
        "edited diagram staged file",
        deadline,
      );
    });

    let edited = null;
    await step("inspect edited chip", async () => {
      const chips = await getChips(cdp, deadline);
      if (chips.length !== 1) throw new Error(`expected 1 chip after edit, found ${chips.length}`);
      edited = chips[0];
      if (edited.nodeId !== first.nodeId) throw new Error(`node id changed from ${first.nodeId} to ${edited.nodeId}`);
      if (edited.staged === first.staged) throw new Error("edited diagram kept the same staged image file");
      if (edited.files?.[0]?.stagedName === first.files?.[0]?.stagedName) {
        throw new Error("edited diagram kept the same staged source file");
      }
      await assertClean(cdp, monitor, deadline);
    });

    await step("undo and redo", async () => {
      await undo(cdp, deadline);
      await waitFor(
        cdp,
        `document.querySelector(".nchip")?.dataset.staged === ${JSON.stringify(first.staged)}`,
        "undo restores the earlier staged file",
        deadline,
      );
      await redo(cdp, deadline);
      await waitFor(
        cdp,
        `document.querySelector(".nchip")?.dataset.staged === ${JSON.stringify(edited.staged)}`,
        "redo restores the edited staged file",
        deadline,
      );
      await assertClean(cdp, monitor, deadline);
    });

    let saved = null;
    await step("save note", async () => {
      saved = await saveAndReadNote(cdp, deadline);
      await assertClean(cdp, monitor, deadline);
    });

    await step("verify saved note with the WASM core", async () => {
      const bytes = new Uint8Array(Buffer.from(saved.base64, "base64"));
      await verifySavedNote(bytes);
    });

    await step("import a drawing", async () => {
      await dropFile(cdp, "plano.excalidraw", FOREIGN_SCENE, deadline);
      await waitFor(cdp, `!!document.querySelector('.nchip[data-asset="plano.svg"]')`, "imported drawing", deadline);
      await assertClean(cdp, monitor, deadline);
    });

    await step("convert a Mermaid diagram", async () => {
      await pasteText(cdp, MERMAID_CODE, deadline);
      const selector = `.nchip[data-extra*='"mermaid"']`;
      await waitFor(cdp, `!!document.querySelector(${JSON.stringify(selector)})`, "Mermaid chip", deadline);
      await convertChip(cdp, selector, deadline);
      await applyScene(cdp, deadline);
      await waitFor(cdp, `document.querySelectorAll('.nchip[data-extra*="excalidraw"]').length === 3`, "converted diagram", deadline);
      // The official converter writes with Excalifont; the fallback, with Nunito.
      await clickButton(cdp, ".actions-bar", "^(?:Adjuntos|Attachments)$", deadline);
      await waitFor(cdp, `(async () => {
        const images = (window.__cnObjectUrls ?? []).filter((blob) => blob?.type === "image/svg+xml");
        const texts = await Promise.all(images.map((blob) => blob.text()));
        return texts.some((svg) => svg.includes(">Uno<") && /font-family="Excalifont/.test(svg));
      })()`, "drawing of the official converter", deadline);
      await assertClean(cdp, monitor, deadline);
    });

    return { name, via: saved.via };
  } catch (error) {
    if (monitor && cdp) {
      try {
        await collectCsp(cdp, monitor, Date.now() + 1000);
      } catch {}
    }
    const problems = monitor ? monitorProblems(monitor) : [];
    try {
      if (cdp) {
        const data = await captureScreenshot(cdp, 3000);
        if (data) {
          mkdirSync(outputDir, { recursive: true });
          screenshotPath = join(outputDir, `${name.replace(/[^a-z0-9.-]+/gi, "-")}.png`);
          writeFileSync(screenshotPath, Buffer.from(data, "base64"));
        }
      }
    } catch {}
    const observed = problems.length ? `; observed: ${problems.join("; ")}` : "";
    const screenshot = screenshotPath ? `; screenshot: ${screenshotPath}` : "";
    throw new Error(`[${name}] ${stepName}: ${error.message}${observed}${screenshot}`);
  } finally {
    await state.cleanup();
    activeCases.delete(state);
  }
}

requireBuild();
const executable = findChrome();
if (!executable) {
  if (process.env.CI) {
    console.error("offline test: Chrome/Chromium was not found (CHROME_PATH, google-chrome, google-chrome-stable, chromium)");
    process.exit(1);
  }
  console.log("offline test: skipped (no Chrome/Chromium found)");
  process.exit(0);
}

const started = Date.now();
const deadline = started + 55_000;
let timedOut = false;
const hardTimer = setTimeout(() => {
  timedOut = true;
  console.error("offline test: exceeded 60 s limit");
  void Promise.allSettled([...activeCases].map((state) => state.cleanup()))
    .finally(() => process.exit(1));
}, 60_000);

let exitCode = 0;
try {
  const results = await Promise.allSettled([
    runCase({ name: "site", mode: "site", executable, deadline }),
    runCase({ name: "carpinote.html", mode: "file", executable, deadline }),
  ]);
  for (const result of results) {
    if (result.status === "fulfilled") {
      console.log(`offline test: ${result.value.name} passed (${result.value.via})`);
    } else {
      console.error(result.reason?.message ?? String(result.reason));
      exitCode = 1;
    }
  }
} catch (error) {
  console.error(`offline test: ${error.message}`);
  exitCode = 1;
} finally {
  clearTimeout(hardTimer);
}
if (!timedOut) process.exit(exitCode);
