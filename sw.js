// Service Worker für Analogbook: App-Hülle für den Start ohne Netz.
// Eigene Dateien: erst Netz (damit neue Deploys sofort ankommen), ohne Netz aus dem Cache.
// Feste Fremddateien (Supabase-Bibliothek mit Versionsnummer, Schrift-Dateien): aus dem Cache.
// Supabase-Datenbank und -Anmeldung laufen nie über den Cache.
// Bei Änderungen an dieser Datei oder der Liste unten VERSION hochzählen: alte Caches werden dann gelöscht.
const VERSION = "ab-v3";
const SHELL = "shell-" + VERSION;
const LIBS = "libs-" + VERSION;

const SHELL_FILES = [
  "./", "index.html", "config.js", "offline.js?v=1", "devtimer.js?v=5", "nrechner.js?v=4", "weich.css", "ansagen.m4a?v=1",
  "manifest.webmanifest?v=5", "favicon-32.png?v=5", "favicon.ico?v=5", "apple-touch-icon.png?v=5", "icon-192.png?v=5",
];
const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
const FONTS_CSS = "https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;700&family=Instrument+Serif&family=Inter:wght@400;600&family=Lora:wght@500;600&display=swap";
const NET_TIMEOUT = 4000;   // so lange auf das Netz warten, bevor der Cache einspringt

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL), libs = await caches.open(LIBS);
    // einzeln, damit eine fehlende Datei nicht die ganze Installation scheitern lässt
    await Promise.all(SHELL_FILES.map((u) => shell.add(new Request(u, { cache: "reload" })).catch(() => {})));
    await libs.add(SUPABASE_JS).catch(() => {});
    try {   // Schrift-CSS holen und die darin genannten Schrift-Dateien gleich mit
      const res = await fetch(FONTS_CSS);
      if (res.ok) {
        await libs.put(FONTS_CSS, res.clone());
        const urls = [...(await res.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => m[1]);
        await Promise.all(urls.map((u) => libs.add(u).catch(() => {})));
      }
    } catch {}
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keep = [SHELL, LIBS];
    for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

const LIB_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    e.respondWith(networkFirst(req));
  } else if (LIB_HOSTS.includes(url.hostname)) {
    e.respondWith(url.hostname === "fonts.googleapis.com" ? staleWhileRevalidate(req) : cacheFirst(req));
  }
  // alles andere (Supabase-API, Fotos) geht direkt ans Netz
});

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  const fromNet = fetch(req).then((res) => {
    if (res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  try {
    return await Promise.race([fromNet, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), NET_TIMEOUT))]);
  } catch {
    const hit = await cache.match(req) || await cache.match(req, { ignoreSearch: true })
      || (req.mode === "navigate" ? await cache.match("index.html") || await cache.match("./") : null);
    if (hit) return hit;
    return fromNet;   // nichts im Cache: auf das Netz warten (oder dessen Fehler weitergeben)
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(LIBS);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(LIBS);
  const hit = await cache.match(req, { ignoreVary: true });
  const fromNet = fetch(req).then((res) => {
    if (res.ok || res.type === "opaque") cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (hit) { fromNet.catch(() => {}); return hit; }
  return fromNet;
}
