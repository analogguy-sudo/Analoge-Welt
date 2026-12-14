/* Entwicklungs-Timer: Rechenlogik ohne Oberfläche (im Browser als window.DevTimer, in Node über require).
   Zeit-Ausgleich für Push/Pull (½-Stufen) und Badtemperatur (½ °C), Kipp-Plan, Chemiemenge. */
(function (root) {
  "use strict";

  // Richtwerte wie im Push-/Pull-Rechner: je Stufe Push ×1,3, je Stufe Pull ×0,8
  const PUSH_PER_STOP = 1.3, PULL_PER_STOP = 0.8;
  // Temperatur wie im N-Rechner: pro °C wärmer etwa 8 % kürzer
  const BASE_TEMP = 20, TEMP_FACTOR_PER_C = 0.92, TEMP_MIN = 18, TEMP_MAX = 24;
  const ROUND_SEC = 15;

  const half = (x) => Math.round(x * 2) / 2;

  // Stufen aus ISO und EI, auf ½ gerundet (EI 800 bei ISO 400 = +1)
  function stopsFromEi(iso, ei) {
    if (!(iso > 0) || !(ei > 0)) return 0;
    return half(Math.log2(ei / iso));
  }
  function pushFactor(stops) {
    stops = half(+stops || 0);
    return stops >= 0 ? Math.pow(PUSH_PER_STOP, stops) : Math.pow(PULL_PER_STOP, -stops);
  }
  function tempFactor(tempC) {
    const t = tempC == null || tempC === "" ? BASE_TEMP : half(+tempC);
    return isFinite(t) ? Math.pow(TEMP_FACTOR_PER_C, t - BASE_TEMP) : NaN;
  }
  const tempInRange = (t) => +t >= TEMP_MIN && +t <= TEMP_MAX;

  // Entwicklerzeit: Grundzeit (gilt bei baseTempC, meist 20 °C, Nennempfindlichkeit) × Push/Pull × Temperatur, auf 15 s gerundet
  function devTime(baseSec, stops, tempC, baseTempC = BASE_TEMP) {
    if (!(baseSec > 0)) return NaN;
    const tf = tempFactor(tempC) / tempFactor(baseTempC);
    return Math.max(ROUND_SEC, Math.round((baseSec * pushFactor(stops) * tf) / ROUND_SEC) * ROUND_SEC);
  }
  // Kipp-Angabe aus einem Freitext lesen („30 s zu Beginn, dann 10 s pro Minute“); null, wenn nichts erkennbar
  function parseAgitation(txt) {
    txt = String(txt || "");
    const first = txt.match(/(\d+)\s*(?:s|sek\w*)\s*(?:zu beginn|am anfang|anfangs|initial|durchgehend)/i);
    const perMin = txt.match(/(\d+)\s*(?:s|sek\w*)\s*(?:pro|je|jede)\s*(?:minute|min)\b/i);
    const every = txt.match(/(\d+)\s*(?:s|sek\w*)\s*alle\s*(\d+(?:[.,]\d+)?)\s*(s|sek\w*|min\w*)/i);
    if (!first && !perMin && !every) return null;
    const agi = { first: first ? +first[1] : 0, every: 0, dur: 0 };
    if (perMin) { agi.every = 60; agi.dur = +perMin[1]; }
    else if (every) { agi.dur = +every[1]; agi.every = Math.round(parseFloat(every[2].replace(",", ".")) * (/^min/i.test(every[3]) ? 60 : 1)); }
    return agi;
  }

  function parseMinSec(s) {
    s = String(s ?? "").trim().replace(",", ".");
    if (!s) return NaN;
    const m = s.match(/^(\d+):(\d{1,2})$/);
    if (m) return +m[1] * 60 + +m[2];
    const n = parseFloat(s);
    return isNaN(n) ? NaN : n * 60;
  }
  function formatMinSec(sec) {
    const r = Math.max(0, Math.ceil(sec - 1e-9));
    return Math.floor(r / 60) + ":" + String(r % 60).padStart(2, "0");
  }
  function signedStops(s) {
    s = half(+s || 0);
    if (s === 0) return "normal";
    return (s > 0 ? "Push +" : "Pull −") + Math.abs(s).toLocaleString("de-DE");
  }

  /* Kippen: erst `first` Sekunden durchgehend, danach alle `every` Sekunden für `dur` Sekunden.
     Liefert für die vergangene Zeit t: { active, left } (Kippen läuft, noch left s)
     oder { active:false, next } (nächstes Kippen in next s; null = keins mehr in diesem Schritt). */
  function agitationAt(t, total, agi) {
    if (!agi) return { active: false, next: null };
    const first = Math.min(total, Math.max(0, +agi.first || 0)), every = Math.max(0, +agi.every || 0), dur = Math.max(0, +agi.dur || 0);
    if (t < first) return { active: true, left: first - t, n: 0 };
    if (!(every > 0) || !(dur > 0)) return { active: false, next: null };
    const k = Math.floor(t / every);                     // Kippen bei every, 2·every, …
    if (k >= 1 && t < k * every + dur && k * every >= first) return { active: true, left: Math.min(k * every + dur, total) - t, n: k };
    let nk = k + 1;
    while (nk * every < first) nk++;
    const at = nk * every;
    return at < total ? { active: false, next: at - t } : { active: false, next: null };
  }
  function agitationText(agi) {
    if (!agi) return "";
    const f = +agi.first || 0, e = +agi.every || 0, d = +agi.dur || 0;
    const parts = [];
    if (f) parts.push(`${f} s zu Beginn`);
    if (e && d) parts.push(`dann ${d} s ${e === 60 ? "pro Minute" : `alle ${e % 60 ? e + " s" : e / 60 + " min"}`}`);
    return parts.join(", ");
  }

  // Chemiemenge: Spulen × ml je Spule
  const chemVolume = (reels, mlPerReel) => (reels > 0 && mlPerReel > 0 ? Math.round(reels * mlPerReel) : NaN);

  const DEFAULT_STEPS = [
    { key: "pre", name: "Vorwässern", sec: 60, on: true },
    { key: "dev", name: "Entwickler", sec: 0, on: true, agi: { first: 30, every: 60, dur: 10 } },
    { key: "stop", name: "Stoppbad", sec: 60, on: true, agi: { first: 60, every: 0, dur: 0 } },   // durchgehend kippen
    { key: "fix", name: "Fixierer", sec: 300, on: true, agi: { first: 30, every: 60, dur: 10 } },
    { key: "wash", name: "Wässern", sec: 600, on: true },
    { key: "wet", name: "Netzmittel", sec: 60, on: true },
  ];

  /* Eigene Rezepte: Prüfen und Aufräumen (auch für den JSON-Import aus fremden Dateien) */
  const clampInt = (v, max) => Math.max(0, Math.min(max, Math.round(+v || 0)));
  function normalizePreset(p) {
    if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("Ein Eintrag ist kein Rezept.");
    const str = (v, max) => (v == null ? null : String(v).trim().slice(0, max) || null);
    const name = str(p.name, 120);
    if (!name) throw new Error("Ein Rezept hat keinen Namen.");
    const t = p.temp_c == null || p.temp_c === "" ? null : +String(p.temp_c).replace(",", ".");
    if (t != null && !(t >= 10 && t <= 45)) throw new Error(`„${name}“: Temperatur ${p.temp_c} °C ist ungültig.`);
    const steps = (Array.isArray(p.steps) ? p.steps : []).map((x) => {
      const d = DEFAULT_STEPS.find((s) => s.key === x?.key), sec = Math.round(+x?.sec);
      if (!d || !(sec > 0 && sec <= 4 * 3600)) return null;
      const o = { key: d.key, name: d.name, sec, on: x.on !== false };
      if (d.agi) { const a = x.agi || {}; o.agi = { first: clampInt(a.first, 3600), every: clampInt(a.every, 3600), dur: clampInt(a.dur, 600) }; }
      return o;
    }).filter(Boolean).filter((s, i, all) => all.findIndex((y) => y.key === s.key) === i);
    if (!steps.some((s) => s.key === "dev")) throw new Error(`„${name}“: Die Entwicklerzeit fehlt.`);
    return { name, film: str(p.film, 120), developer: str(p.developer, 120), dilution: str(p.dilution, 40),
      temp_c: t == null ? null : Math.round(t * 2) / 2, steps, notes: str(p.notes, 2000) };
  }
  function parsePresetFile(text) {
    let j;
    try { j = JSON.parse(text); } catch { throw new Error("Die Datei ist kein gültiges JSON."); }
    const list = Array.isArray(j) ? j : Array.isArray(j?.rezepte) ? j.rezepte : [j];
    if (!list.length) throw new Error("In der Datei steht kein Rezept.");
    if (list.length > 500) throw new Error("Zu viele Rezepte in einer Datei (höchstens 500).");
    return list.map(normalizePreset);
  }
  function presetFileJson(list, date) {
    return JSON.stringify({ format: "analogbook-rezepte", version: 1, exportiert: date || new Date().toISOString().slice(0, 10),
      rezepte: list.map(normalizePreset) }, null, 2);
  }

  // Chemie: Rest in Filmen bzw. Blatt; bei Konzentrat-Flaschen (einmal) in ml. null = nichts zum Abziehen angegeben
  function chemRest(chem, used) {
    if (!chem) return null;
    if (chem.einmal) return +chem.volumen_ml > 0 ? Math.round((+chem.volumen_ml - (+used || 0)) * 10) / 10 : null;
    if (!(+chem.kapazitaet > 0)) return null;
    return Math.round((+chem.kapazitaet - (+used || 0)) * 10) / 10;
  }
  // Konzentrat in einer Füllmenge: 300 ml bei 1+50 → 5,9 ml. NaN, wenn die Verdünnung nicht „a+b“ ist
  function concentrateMl(totalMl, dilution) {
    const m = String(dilution ?? "").match(/^\s*(\d+(?:[.,]\d+)?)\s*\+\s*(\d+(?:[.,]\d+)?)\s*$/);
    if (!m || !(totalMl > 0)) return NaN;
    const a = parseFloat(m[1].replace(",", ".")), b = parseFloat(m[2].replace(",", "."));
    return a > 0 && b >= 0 ? Math.round((totalMl * a / (a + b)) * 10) / 10 : NaN;
  }
  const M2_TO_BLATT = 1 / (0.18 * 0.24);   // 1 m² ≈ 23 Blatt 18×24

  /* Abzüge auf Papier: Teststreifen in Blendenstufen, Belichtungszeiten in Sekunden mit einer Nachkommastelle */
  const tenth = (x) => Math.round(x * 10) / 10;
  // Sekunden lesen: „12,7“ → 12,7; „1:05“ → 65. NaN, wenn leer oder ungültig
  function parseSec(s) {
    s = String(s ?? "").trim().replace(",", ".").replace(/\s*s(ek\w*)?$/i, "");
    if (!s) return NaN;
    const m = s.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
    if (m) return tenth(+m[1] * 60 + +m[2]);
    const n = +s;
    return isFinite(n) && n > 0 ? tenth(n) : NaN;
  }
  // „8“, „12,7“, „1:05,3“ (ab einer Minute mit Minuten)
  function formatSec(sec) {
    const t = Math.max(0, tenth(sec));
    if (t < 60) return t.toLocaleString("de-DE", { maximumFractionDigits: 1 });
    const m = Math.floor(t / 60), r = tenth(t - m * 60);
    return m + ":" + (r < 10 ? "0" : "") + r.toLocaleString("de-DE", { maximumFractionDigits: 1 });
  }
  /* Teststreifen: Grundzeit = kürzester Streifen, jeder weitere um `stop` Blenden länger (1/3 → ×1,26; 1/2 → ×1,41).
     total = Zeit, die der Streifen am Ende hat; add = Zusatzzeit beim Abdecken (erst alles, dann Streifen für Streifen abdecken). */
  function stripTimes(baseSec, stop, count) {
    if (!(baseSec > 0) || !(stop > 0) || !(count >= 1)) return [];
    const out = [];
    let prev = 0;
    for (let i = 0; i < Math.min(12, Math.round(count)); i++) {
      const total = tenth(baseSec * Math.pow(2, i * stop));
      out.push({ total, add: tenth(total - prev), stops: tenth(i * stop * 100) / 100 });
      prev = total;
    }
    return out;
  }
  // Belichtungszeit um Blendenstufen ändern (z. B. +1/3 Blende für eine Ecke)
  const stopTime = (sec, stops) => (sec > 0 ? tenth(sec * Math.pow(2, +stops || 0)) : NaN);
  // Papierbäder in Schalen: Schale durchgehend bewegen, darum ohne Kipp-Plan
  const PAPER_STEPS = {
    rc: [
      { key: "dev", name: "Entwickler", sec: 60, on: true },
      { key: "stop", name: "Stoppbad", sec: 15, on: true },
      { key: "fix", name: "Fixierer", sec: 60, on: true },
      { key: "wash", name: "Wässern", sec: 120, on: true },
    ],
    fb: [
      { key: "dev", name: "Entwickler", sec: 120, on: true },
      { key: "stop", name: "Stoppbad", sec: 30, on: true },
      { key: "fix", name: "Fixierer", sec: 180, on: true },
      { key: "wash", name: "Wässern", sec: 1800, on: true },
    ],
  };

  const api = { parseSec, formatSec, stripTimes, stopTime, PAPER_STEPS, normalizePreset, parsePresetFile, presetFileJson, chemRest, concentrateMl, M2_TO_BLATT, PUSH_PER_STOP, PULL_PER_STOP, BASE_TEMP, TEMP_MIN, TEMP_MAX, half, stopsFromEi, pushFactor, tempFactor,
    tempInRange, devTime, parseMinSec, formatMinSec, signedStops, agitationAt, agitationText, parseAgitation, chemVolume, DEFAULT_STEPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DevTimer = api;
})(typeof window !== "undefined" ? window : globalThis);
