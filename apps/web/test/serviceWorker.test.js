import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const SW_PATH = resolve(import.meta.dirname, "../dist/sw.js");
const SCOPE = "https://notes.test/app/";
const urlOf = (request) => new URL(typeof request === "string" ? request : request.url, SCOPE).href;

class FakeRequest {
  constructor(url, { cache = "default", mode = "cors" } = {}) {
    Object.assign(this, { url: urlOf(url), cache, mode, method: "GET" });
  }
}

/** A browser with one origin: its caches, the worker that controls the pages and the one that waits. */
function createBrowser(network) {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      addAll: async (requests) => {
        for (const request of requests) store.set(urlOf(request), await network(request));
      },
      match: async (request) => store.get(urlOf(request)),
      put: async (request, response) => { store.set(urlOf(request), response); },
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (request) => [...stores.values()].map((store) => store.get(urlOf(request))).find(Boolean),
  };
  const browser = { active: null, waiting: null };

  async function dispatch(worker, type, event = {}) {
    let result;
    worker.handlers[type]({ ...event, waitUntil: (value) => { result = value; }, respondWith: (value) => { result = value; } });
    return result;
  }

  browser.activate = async () => {
    browser.active = browser.waiting;
    browser.waiting = null;
    await dispatch(browser.active, "activate");
  };
  browser.install = async (source) => {
    const worker = { handlers: {}, skips: false };
    const self = {
      location: new URL("sw.js", SCOPE),
      registration: { scope: SCOPE },
      clients: { claim: async () => {} },
      skipWaiting: async () => { worker.skips = true; },
      addEventListener: (type, handler) => { worker.handlers[type] = handler; },
    };
    runInNewContext(source, { self, caches, fetch: network, URL, Request: FakeRequest, Response: { error: () => ({ ok: false }) } });
    await dispatch(worker, "install");
    browser.waiting = worker;
    if (worker.skips || !browser.active) await browser.activate();
  };
  browser.request = (url, options) => dispatch(browser.active, "fetch", { request: new FakeRequest(url, options) });
  return browser;
}

describe("service worker updates", () => {
  let release;
  let requests;
  let browser;

  const respond = (body) => ({ ok: true, type: "basic", body, clone() { return this; } });
  const versionOf = (name) => readFileSync(SW_PATH, "utf8")
    .replace(/const CACHE = "[^"]+"/, `const CACHE = "carpinote-${name}"`)
    .replace(/const SHELL = \[[\s\S]*?\];/, `const SHELL = ["./index.html", "./assets/drawing-${name}.js"];`);

  beforeEach(async () => {
    expect(existsSync(SW_PATH), "run pnpm --filter carpinote-web build before tests").toBe(true);
    release = "old";
    requests = [];
    browser = createBrowser(async (request) => {
      requests.push(request);
      const path = urlOf(request).slice(SCOPE.length);
      if (path === "" || path === "index.html") return respond(`index ${release}`);
      if (path === "carpinote.html") return respond("single file");
      return path === `assets/drawing-${release}.js` ? respond(path) : { ok: false, status: 404 };
    });
    await browser.install(versionOf("old"));
    release = "new";
  });

  it("keeps the files that an open page loads on demand when a new version is published", async () => {
    await browser.install(versionOf("new"));
    expect((await browser.request("./assets/drawing-old.js")).ok).toBe(true);
  });

  it("opens the page of the version whose files are cached, and the new one once it takes over", async () => {
    expect((await browser.request("./", { mode: "navigate" })).body).toBe("index old");
    await browser.install(versionOf("new"));
    expect((await browser.request("./?from=pwa", { mode: "navigate" })).body).toBe("index old");
    await browser.activate();
    expect((await browser.request("./", { mode: "navigate" })).body).toBe("index new");
    expect((await browser.request("./assets/drawing-new.js")).ok).toBe(true);
  });

  it("still serves the single-file version", async () => {
    expect((await browser.request("./carpinote.html", { mode: "navigate" })).body).toBe("single file");
  });

  it("does not install files from a stale HTTP cache", async () => {
    requests = [];
    await browser.install(versionOf("new"));
    expect(requests.map((request) => request.cache)).toEqual(["no-cache", "no-cache"]);
  });
});
