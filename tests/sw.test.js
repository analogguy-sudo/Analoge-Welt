// Service Worker in einer nachgebauten Umgebung (Cache Storage, fetch, Ereignisse) prüfen
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ORIGIN = "https://analogbook.analogewelt.com";
const code = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");

function env({ files = {}, oldCaches = [] } = {}) {
  const store = new Map();               // Cache-Name → Map(url → Response)
  for (const n of oldCaches) store.set(n, new Map());
  const abs = (u) => new URL(typeof u === "string" ? u : u.url, ORIGIN + "/").href;
  const strip = (u) => { const x = new URL(u); x.search = ""; return x.href; };
  const net = { up: true, log: [], files: { ...files } };
  async function fetchMock(req) {
    const url = abs(req); net.log.push(url);
    if (!net.up) throw new TypeError("Failed to fetch");
    const body = net.files[url] ?? net.files[strip(url)];
    if (body == null) return new Response("nicht da", { status: 404 });
    const res = new Response(body, { status: 200 });
    Object.defineProperty(res, "type", { value: new URL(url).origin === ORIGIN ? "basic" : "cors" });
    return res;
  }
  const cacheObj = (name) => {
    const m = store.get(name);
    return {
      async match(req, o = {}) {
        const u = abs(req);
        if (m.has(u)) return m.get(u).clone();
        if (o.ignoreSearch) for (const [k, v] of m) if (strip(k) === strip(u)) return v.clone();
        return undefined;
      },
      async put(req, res) { m.set(abs(req), res); },
      async add(req) { const res = await fetchMock(req); if (!res.ok) throw new TypeError("bad status"); m.set(abs(req), res); },
    };
  };
  const caches = {
    async open(n) { if (!store.has(n)) store.set(n, new Map()); return cacheObj(n); },
    async keys() { return [...store.keys()]; },
    async delete(n) { return store.delete(n); },
  };
  const handlers = {};
  const self = {
    location: new URL(ORIGIN + "/sw.js"),
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting: async () => {}, clients: { claim: async () => {} },
  };
  class Req extends Request { constructor(u, o) { super(abs(u), o); } }
  vm.runInNewContext(code, { self, caches, fetch: fetchMock, Request: Req, Response, URL, setTimeout, clearTimeout, Promise });
  const lifecycle = async (type) => { let p; handlers[type]({ waitUntil: (x) => { p = x; } }); await p; };
  async function get(url, mode = "no-cors") {
    let r = null;
    handlers.fetch({ request: { url: abs(url), method: "GET", mode }, respondWith: (p) => { r = p; } });
    if (!r) return null;                   // nicht abgefangen
    return r.then((x) => x.text(), (e) => "FEHLER: " + e.message);
  }
  return { store, net, lifecycle, get };
}

const SB = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
const FONTS = code.match(/const FONTS_CSS = "([^"]+)"/)[1];
const WOFF = "https://fonts.gstatic.com/s/inter/v1/a.woff2";
const files = {
  [ORIGIN + "/"]: "<html>v1</html>", [ORIGIN + "/index.html"]: "<html>v1</html>", [ORIGIN + "/devtimer.js"]: "timer v1",
  [ORIGIN + "/offline.js"]: "off", [ORIGIN + "/config.js"]: "cfg",
  [SB]: "supabase-lib", [FONTS]: `@font-face { src: url(${WOFF}) format('woff2'); }`, [WOFF]: "font",
};

test("Installation legt App-Hülle, Supabase-Bibliothek und Schriften ab", async () => {
  const e = env({ files });
  await e.lifecycle("install");
  const shell = [...e.store.keys()].find((k) => k.startsWith("shell-")), libs = [...e.store.keys()].find((k) => k.startsWith("libs-"));
  assert.ok(e.store.get(shell).has(ORIGIN + "/index.html"));
  assert.ok(e.store.get(shell).has(ORIGIN + "/devtimer.js?v=4"));
  assert.ok(e.store.get(libs).has(SB));
  assert.ok(e.store.get(libs).has(WOFF), "Schrift-Datei aus dem CSS mitgeholt");
});

test("neue Version räumt alte Caches weg", async () => {
  const e = env({ files, oldCaches: ["shell-ab-v0", "libs-ab-v0"] });
  await e.lifecycle("install"); await e.lifecycle("activate");
  const keys = [...e.store.keys()];
  assert.ok(!keys.includes("shell-ab-v0") && !keys.includes("libs-ab-v0"));
  assert.equal(keys.length, 2);
});

test("eigene Dateien: mit Netz die neue Fassung, ohne Netz die gespeicherte", async () => {
  const e = env({ files });
  await e.lifecycle("install"); await e.lifecycle("activate");
  e.net.files[ORIGIN + "/index.html"] = "<html>v2</html>";        // neuer Deploy
  assert.equal(await e.get("index.html", "navigate"), "<html>v2</html>");
  e.net.up = false;
  assert.equal(await e.get("index.html", "navigate"), "<html>v2</html>");   // zuletzt geladene Fassung
  assert.equal(await e.get("/?tab=dev", "navigate"), "<html>v1</html>");    // Startseite mit Parametern
  assert.equal(await e.get("devtimer.js?v=4"), "timer v1");
  assert.equal(await e.get("devtimer.js?v=9"), "timer v1");                 // andere Version: notfalls die vorhandene
});

test("Supabase-Bibliothek und Schriften kommen ohne Netz aus dem Cache", async () => {
  const e = env({ files });
  await e.lifecycle("install");
  e.net.up = false;
  assert.equal(await e.get(SB), "supabase-lib");
  assert.equal(await e.get(FONTS), files[FONTS]);
  assert.equal(await e.get(WOFF), "font");
});

test("Datenbank-Anfragen gehen nie über den Cache", async () => {
  const e = env({ files });
  await e.lifecycle("install");
  assert.equal(await e.get("https://pltjkedvinvllmlivbsn.supabase.co/rest/v1/rolls?select=*"), null);
  assert.equal(await e.get("https://pltjkedvinvllmlivbsn.supabase.co/auth/v1/token"), null);
});
