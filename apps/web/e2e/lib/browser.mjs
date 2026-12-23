// Chrome launcher and minimal Chrome DevTools Protocol session over Node's built-in WebSocket.
import { spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isExecutable(file) {
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  candidates.push("google-chrome", "google-chrome-stable", "chromium");
  const extensions = process.platform === "win32" ? [".exe", ""] : [""];
  for (const candidate of candidates) {
    if (candidate.includes("/") || candidate.includes("\\")) {
      for (const extension of extensions) {
        if (isExecutable(candidate + extension)) return candidate + extension;
      }
      continue;
    }
    for (const dir of (process.env.PATH ?? "").split(delimiter)) {
      if (!dir) continue;
      for (const extension of extensions) {
        const file = join(dir, candidate + extension);
        if (existsSync(file) && isExecutable(file)) return file;
      }
    }
  }
  return null;
}

export class CdpSession {
  #ws;
  #nextId = 1;
  #pending = new Map();
  #listeners = new Map();
  #closed = false;

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener("message", (event) => this.#onMessage(event));
    ws.addEventListener("close", () => this.#onClose());
    ws.addEventListener("error", () => this.#onClose());
  }

  static async connect(url, timeoutMs = 15_000) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("timed out connecting to Chrome DevTools")), Math.max(1, timeoutMs));
      const cleanup = () => {
        clearTimeout(timer);
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        ws.removeEventListener("close", onClose);
      };
      const finish = (error) => {
        cleanup();
        if (error) {
          try { ws.close(); } catch {}
          reject(error);
        } else {
          resolve();
        }
      };
      const onOpen = () => finish(null);
      const onError = () => finish(new Error("could not connect to Chrome DevTools"));
      const onClose = () => finish(new Error("Chrome DevTools connection closed before connect"));
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
      ws.addEventListener("close", onClose);
    });
    return new CdpSession(ws);
  }

  on(method, handler) {
    let handlers = this.#listeners.get(method);
    if (!handlers) {
      handlers = new Set();
      this.#listeners.set(method, handlers);
    }
    handlers.add(handler);
    return () => handlers.delete(handler);
  }

  send(method, params = {}, sessionId = undefined, timeoutMs = 0) {
    if (this.#closed || this.#ws.readyState !== 1) {
      return Promise.reject(new Error(`CDP connection is closed (${method})`));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      let timer = null;
      const entry = {
        method,
        resolve,
        reject,
        cleanup: () => { if (timer !== null) clearTimeout(timer); },
      };
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          if (!this.#pending.delete(id)) return;
          entry.cleanup();
          reject(new Error(`timed out during ${method}`));
        }, timeoutMs);
      }
      this.#pending.set(id, entry);
      const message = { id, method, params };
      if (sessionId) message.sessionId = sessionId;
      try {
        this.#ws.send(JSON.stringify(message));
      } catch (error) {
        this.#pending.delete(id);
        entry.cleanup();
        reject(error);
      }
    });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    try { this.#ws.close(); } catch {}
    this.#rejectPending();
  }

  #onMessage(event) {
    let message;
    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const entry = this.#pending.get(message.id);
      if (!entry) return;
      this.#pending.delete(message.id);
      entry.cleanup();
      if (message.error) {
        const detail = message.error.message ?? "CDP error";
        const extra = message.error.data ? ` (${message.error.data})` : "";
        entry.reject(new Error(`${entry.method}: ${detail}${extra}`));
      } else {
        entry.resolve(message.result ?? {});
      }
      return;
    }
    if (!message.method) return;
    const payload = { method: message.method, params: message.params ?? {}, sessionId: message.sessionId };
    for (const method of [message.method, "*"]) {
      const handlers = this.#listeners.get(method);
      if (!handlers) continue;
      for (const handler of [...handlers]) {
        try {
          handler(payload);
        } catch {
          // Listener failures are surfaced by their own tests, not inside the CDP pump.
        }
      }
    }
  }

  #onClose() {
    if (this.#closed) return;
    this.#closed = true;
    this.#rejectPending();
  }

  #rejectPending() {
    for (const [id, entry] of this.#pending) {
      this.#pending.delete(id);
      entry.cleanup();
      entry.reject(new Error(`${entry.method}: CDP connection closed`));
    }
  }
}

export async function launchBrowser({ executable, timeoutMs = 15_000 }) {
  const profileDir = mkdtempSync(join(tmpdir(), "carpinote-offline-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1300,850",
    "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
    ...(process.env.CI ? ["--no-sandbox"] : []),
    "about:blank",
  ];
  const child = spawn(executable, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: process.platform !== "win32",
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk) => {
    if (stderr.length < 4000) stderr += chunk;
  });

  let closing = null;
  const close = () => {
    if (closing) return closing;
    closing = (async () => {
      try { browser?.cdp?.close(); } catch {}
      if (child.exitCode === null && child.signalCode === null) {
        try {
          if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
          else child.kill("SIGKILL");
        } catch {}
        await Promise.race([
          new Promise((resolve) => child.once("exit", resolve)),
          delay(2000),
        ]);
      }
      try {
        rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {}
    })();
    return closing;
  };
  let browser = null;

  try {
    const deadline = Date.now() + timeoutMs;
    const portFile = join(profileDir, "DevToolsActivePort");
    let port = 0;
    while (!port) {
      if (Date.now() >= deadline) throw new Error("timed out waiting for Chrome DevTools port");
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Chrome exited before DevTools was ready${stderr.trim() ? `: ${stderr.trim().split("\n")[0]}` : ""}`);
      }
      try {
        port = Number.parseInt(readFileSync(portFile, "utf8").split("\n")[0], 10) || 0;
      } catch {}
      if (!port) await delay(25);
    }

    let pageTarget = null;
    while (!pageTarget) {
      if (Date.now() >= deadline) throw new Error("timed out waiting for a Chrome page target");
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Chrome exited before a page target appeared${stderr.trim() ? `: ${stderr.trim().split("\n")[0]}` : ""}`);
      }
      try {
        const remaining = Math.max(1, Math.min(1000, deadline - Date.now()));
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(remaining) });
        if (response.ok) {
          const targets = await response.json();
          pageTarget = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl) ?? null;
        }
      } catch {}
      if (!pageTarget) await delay(25);
    }

    const cdp = await CdpSession.connect(pageTarget.webSocketDebuggerUrl, Math.max(1, deadline - Date.now()));
    browser = { process: child, port, profileDir, cdp, close };
    return browser;
  } catch (error) {
    await close();
    throw error;
  }
}
