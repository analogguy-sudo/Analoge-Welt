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

  const api = { PUSH_PER_STOP, PULL_PER_STOP, BASE_TEMP, TEMP_MIN, TEMP_MAX, half, stopsFromEi, pushFactor, tempFactor,
    tempInRange, devTime, parseMinSec, formatMinSec, signedStops, agitationAt, agitationText, parseAgitation, chemVolume, DEFAULT_STEPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.DevTimer = api;
})(typeof window !== "undefined" ? window : globalThis);
