const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const O = require("../offline.js");

function mem() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k),
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null,
  };
}
// Datenbank-Attrappe: net = false heißt kein Netz; fail = Fehler je Tabelle
function fakeDb() {
  const st = { net: true, fail: {}, rows: { rolls: [{ id: "r1", status: "belichtet", notes: "alt" }], dev_verbrauch: [] }, calls: 0 };
  st.from = (table) => {
    const go = (fn) => {
      st.calls++;
      if (!st.net) return Promise.resolve({ error: { message: "TypeError: Failed to fetch", details: "" } });
      if (st.fail[table]) return Promise.resolve({ error: st.fail[table] });
      return Promise.resolve(fn());
    };
    return {
      insert: (v) => go(() => {
        for (const r of v) {
          if (st.rows[table].some((x) => x.id === r.id)) return { error: { code: "23505", message: "duplicate key" } };
        }
        st.rows[table].push(...v); return { error: null };
      }),
      update: (v) => ({ match: (m) => go(() => { st.rows[table].filter((r) => r.id === m.id).forEach((r) => Object.assign(r, v)); return { error: null }; }) }),
    };
  };
  return st;
}

test("Netzfehler erkennen, echte Fehler nicht", () => {
  assert.ok(O.isNetErr({ message: "TypeError: Failed to fetch" }));
  assert.ok(O.isNetErr({ message: "TypeError: Load failed" }));           // Safari
  assert.ok(O.isNetErr({ message: "NetworkError when attempting to fetch resource." }));
  assert.ok(O.isNetErr(new TypeError("fetch failed")));
  assert.ok(!O.isNetErr({ message: "new row violates row-level security policy" }));
  assert.ok(!O.isNetErr(null));
});

test("zuletzt geladene Daten je Person getrennt", () => {
  const s = mem(), a = O.create(s);
  a.setUser("u1"); a.cacheSet("rolls", [{ id: 1 }]);
  a.setUser("u2"); assert.equal(a.cacheGet("rolls"), null);
  a.setUser("u1"); assert.deepEqual(a.cacheGet("rolls"), [{ id: 1 }]);
  assert.deepEqual(O.create(s).cacheGet("rolls"), null);              // ohne Person nichts
});

test("Timer-Eintrag offline: Warteschlange, Anzeige, Nachreichen in Reihenfolge", async () => {
  const s = mem(), off = O.create(s), db = fakeDb();
  off.setUser("u1");
  off.enqueue({ table: "rolls", op: "update", values: { status: "entwickelt", notes: "alt\nTimer" }, match: { id: "r1" } });
  off.enqueue({ table: "dev_verbrauch", op: "insert", values: [{ chemie_id: "c1", menge: 2, roll_id: "r1", datum: "2026-12-14" }] });
  assert.equal(off.state().pending, 2);

  // Anzeige mit ausstehenden Änderungen
  const rolls = off.overlay("rolls", db.rows.rolls);
  assert.equal(rolls[0].status, "entwickelt");
  assert.equal(db.rows.rolls[0].status, "belichtet");                  // Original unverändert
  const v = off.overlay("dev_verbrauch", []);
  assert.equal(v.length, 1); assert.equal(v[0].menge, 2); assert.ok(v[0].id);

  // weiter ohne Netz: nichts geht verloren
  db.net = false;
  let r = await off.flush(db);
  assert.deepEqual(r, { sent: 0, failed: 0, left: 2 });
  assert.equal(off.isOnline(), false);
  assert.equal(db.calls, 1);                                            // nach dem ersten Netzfehler aufgehört

  // Warteschlange übersteht einen Neustart
  const off2 = O.create(s); off2.setUser("u1");
  db.net = true;
  r = await off2.flush(db);
  assert.deepEqual(r, { sent: 2, failed: 0, left: 0 });
  assert.equal(db.rows.rolls[0].status, "entwickelt");
  assert.equal(db.rows.dev_verbrauch.length, 1);
  assert.equal(off2.isOnline(), true);
});

test("zweiter Versuch nach verlorener Antwort bucht nicht doppelt", async () => {
  const off = O.create(mem()), db = fakeDb();
  off.setUser("u1");
  const it = off.enqueue({ table: "dev_verbrauch", op: "insert", values: [{ chemie_id: "c1", menge: 1 }] });
  db.rows.dev_verbrauch.push({ ...it.values[0] });                     // kam schon an
  const r = await off.flush(db);
  assert.equal(r.sent, 1); assert.equal(db.rows.dev_verbrauch.length, 1);
});

test("abgelehnter Eintrag bleibt mit Fehler stehen, blockiert den Rest nicht", async () => {
  const off = O.create(mem()), db = fakeDb();
  off.setUser("u1");
  db.fail.rolls = { message: "permission denied" };
  off.enqueue({ table: "rolls", op: "update", values: { status: "x" }, match: { id: "r1" }, label: "Logbuch" });
  off.enqueue({ table: "dev_verbrauch", op: "insert", values: [{ chemie_id: "c1", menge: 1 }] });
  let r = await off.flush(db);
  assert.deepEqual(r, { sent: 1, failed: 1, left: 1 });
  assert.equal(off.state().pending, 0);
  assert.equal(off.state().failed[0].error, "permission denied");
  r = await off.flush(db);                                               // ohne „Nochmal“ kein neuer Versuch
  assert.equal(r.sent, 0);
  delete db.fail.rolls; off.retryFailed();
  r = await off.flush(db);
  assert.deepEqual(r, { sent: 1, failed: 0, left: 0 });
});

test("gleichzeitiges Senden läuft nur einmal", async () => {
  const off = O.create(mem()), db = fakeDb();
  off.setUser("u1");
  off.enqueue({ table: "dev_verbrauch", op: "insert", values: [{ chemie_id: "c1", menge: 1 }] });
  await Promise.all([off.flush(db), off.flush(db)]);
  assert.equal(db.rows.dev_verbrauch.length, 1);
});

test("gespeicherte Supabase-Sitzung finden", () => {
  const s = mem();
  assert.equal(O.storedUser(s), null);
  s.setItem("anderes", "x");
  s.setItem("sb-abc-auth-token", JSON.stringify({ access_token: "t", user: { id: "u9", email: "a@b" } }));
  assert.equal(O.storedUser(s).id, "u9");
});

test("Service Worker cacht dieselben Dateiversionen, die index.html lädt", () => {
  const root = path.join(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  const local = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1])
    .filter((u) => !/^https?:/.test(u) && !u.startsWith("_test/"));
  assert.ok(local.length >= 4);
  for (const u of local) assert.ok(sw.includes(`"${u}"`), `${u} fehlt in sw.js SHELL_FILES`);
  const cdn = [...html.matchAll(/<script src="(https:[^"]+)"/g)].map((m) => m[1]);
  for (const u of cdn) assert.ok(sw.includes(u), `${u} fehlt in sw.js`);
  const fonts = html.match(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/)[1];
  assert.ok(sw.includes(fonts), "Schrift-URL in sw.js passt nicht zu index.html");
  assert.match(sw, /const VERSION = "ab-v\d+"/);
});
