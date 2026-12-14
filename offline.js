// Offline-Betrieb für Analogbook: zuletzt geladene Daten vorhalten und Schreibvorgänge,
// die ohne Netz passieren, in eine Warteschlange legen, bis wieder Netz da ist.
// Läuft im Browser (window.Offline) und in Node (Tests).
(function (root, factory) {
  const m = factory();
  if (typeof module === "object" && module.exports) module.exports = m;
  else root.Offline = m;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Fehler, die nach „kein Netz“ aussehen (Chrome, Firefox, Safari, Node)
  function isNetErr(err) {
    if (!err) return false;
    const m = String(err.message || err.msg || err) + " " + String(err.details || "");
    return /failed to fetch|networkerror|load failed|network request failed|fetch failed|internet connection|offline|ERR_(INTERNET|NAME|CONNECTION)/i.test(m);
  }

  function uuid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  }

  // storage: localStorage-artig (getItem/setItem/removeItem)
  function create(storage, opts = {}) {
    let uid = "anon";
    const listeners = new Set();
    const now = opts.now || (() => new Date().toISOString());
    const read = (k, d) => { try { const v = storage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
    const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
    const qKey = () => "ab-queue:" + uid;
    const cKey = (k) => "ab-cache:" + uid + ":" + k;
    const emit = () => listeners.forEach((f) => { try { f(api.state()); } catch {} });

    let online = true;        // zuletzt beobachteter Zustand (Netzfehler oder navigator.onLine)
    let flushing = null;

    const api = {
      isNetErr, uuid,
      setUser(id) { uid = id || "anon"; emit(); },
      user: () => uid,

      // --- zuletzt bekannte Daten ---
      cacheSet(key, data) { return write(cKey(key), { at: now(), data }); },
      cacheGet(key) { return read(cKey(key), null)?.data ?? null; },
      cacheAt(key) { return read(cKey(key), null)?.at ?? null; },

      // --- Netzstatus ---
      setOnline(v) { if (online !== !!v) { online = !!v; emit(); } },
      isOnline: () => online,

      // --- Warteschlange ---
      // op: { table, op: "insert"|"update", values, match?: { id }, label? }
      pending: () => read(qKey(), []),
      enqueue(op) {
        const q = read(qKey(), []);
        const item = { qid: uuid(), at: now(), tries: 0, ...op };
        if (item.op === "insert") {   // eigene id, damit ein zweiter Versuch keine Doppelbuchung erzeugt
          item.values = (Array.isArray(item.values) ? item.values : [item.values]).map((v) => ({ id: v.id || uuid(), ...v }));
        }
        q.push(item); write(qKey(), q); emit();
        return item;
      },
      drop(qid) { write(qKey(), read(qKey(), []).filter((x) => x.qid !== qid)); emit(); },

      // Ausstehende Änderungen über die zuletzt geladenen Zeilen legen, damit die Anzeige stimmt
      overlay(table, rows) {
        const out = (rows || []).map((r) => ({ ...r }));
        for (const it of read(qKey(), [])) {
          if (it.table !== table) continue;
          if (it.op === "update" && it.match?.id != null) {
            out.filter((r) => r.id === it.match.id).forEach((r) => Object.assign(r, it.values));
          } else if (it.op === "insert") {
            for (const v of it.values) if (!out.some((r) => r.id === v.id)) out.push({ ...v, _pending: true });
          }
        }
        return out;
      },

      // Warteschlange der Reihe nach senden. Bei Netzfehler aufhören, bei anderen Fehlern
      // den Eintrag mit Fehlermeldung stehen lassen und mit dem nächsten weitermachen.
      flush(db) {
        if (flushing) return flushing;
        flushing = (async () => {
          let sent = 0, failed = 0;
          for (const it of read(qKey(), [])) {
            if (it.error && !it.retry) { failed++; continue; }
            let res;
            try {
              const t = db.from(it.table);
              res = it.op === "insert" ? await t.insert(it.values)
                : it.op === "update" ? await t.update(it.values).match(it.match)
                : { error: { message: "Unbekannter Vorgang " + it.op } };
            } catch (e) { res = { error: e }; }
            const err = res?.error;
            // 23505 = Zeile mit dieser id gibt es schon: der erste Versuch kam an, nur die Antwort nicht
            if (err && isNetErr(err)) { api.setOnline(false); break; }
            const q = read(qKey(), []);
            const i = q.findIndex((x) => x.qid === it.qid);
            if (i < 0) continue;
            if (err && err.code !== "23505") {
              q[i] = { ...q[i], tries: (q[i].tries || 0) + 1, error: String(err.message || err), retry: false };
              failed++;
            } else { q.splice(i, 1); sent++; api.setOnline(true); }
            write(qKey(), q); emit();
          }
          return { sent, failed, left: read(qKey(), []).length };
        })();
        return flushing.finally(() => { flushing = null; emit(); });
      },
      retryFailed() { write(qKey(), read(qKey(), []).map((x) => ({ ...x, retry: true }))); emit(); },

      state() {
        const q = read(qKey(), []);
        return { online, pending: q.filter((x) => !x.error || x.retry).length, failed: q.filter((x) => x.error && !x.retry), sending: !!flushing };
      },
      onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    };
    return api;
  }

  // Gespeicherte Supabase-Sitzung lesen (für den Start ohne Netz, wenn das Token abgelaufen ist
  // und sich nicht erneuern lässt; Supabase lässt sie dann im Speicher stehen)
  function storedUser(storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!/^sb-.+-auth-token$/.test(k)) continue;
        const s = JSON.parse(storage.getItem(k));
        const u = s?.user || s?.currentSession?.user;
        if (u?.id) return u;
      }
    } catch {}
    return null;
  }

  return { create, isNetErr, storedUser, uuid };
});
