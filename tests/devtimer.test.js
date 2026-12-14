const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../devtimer.js");

test("Stufen aus ISO/EI, auf ½ gerundet", () => {
  assert.equal(D.stopsFromEi(400, 800), 1);
  assert.equal(D.stopsFromEi(400, 1600), 2);
  assert.equal(D.stopsFromEi(400, 200), -1);
  assert.equal(D.stopsFromEi(400, 560), 0.5);
  assert.equal(D.stopsFromEi(400, 400), 0);
  assert.equal(D.stopsFromEi(0, 400), 0);
});

test("Push/Pull-Faktor wie im Push-/Pull-Rechner", () => {
  assert.equal(D.devTime(600, 1, 20), 780);          // 10:00 → 13:00
  assert.equal(D.devTime(600, -1, 20), 480);         // 10:00 → 8:00
  assert.equal(D.devTime(600, 0, 20), 600);
  assert.equal(D.devTime(600, 0.5, 20), 690);        // 600·√1,3 ≈ 684 → 11:30
});

test("Temperatur in ½-°C-Schritten", () => {
  assert.equal(D.devTime(600, 0, 21), 555);          // 552 → 9:15
  assert.equal(D.devTime(600, 0, 19), 645);          // 652 → 10:45
  assert.equal(D.tempFactor(20.3), D.tempFactor(20.5));
  assert.ok(D.tempInRange(18) && !D.tempInRange(25));
});

test("Zeit lesen und schreiben", () => {
  assert.equal(D.parseMinSec("11:30"), 690);
  assert.equal(D.parseMinSec("6,5"), 390);
  assert.ok(isNaN(D.parseMinSec("")));
  assert.equal(D.formatMinSec(65), "1:05");
  assert.equal(D.formatMinSec(64.2), "1:05");
});

test("Kipp-Plan: 30 s zu Beginn, dann 10 s pro Minute", () => {
  const a = { first: 30, every: 60, dur: 10 };
  assert.deepEqual(D.agitationAt(0, 600, a), { active: true, left: 30, n: 0 });
  assert.deepEqual(D.agitationAt(45, 600, a), { active: false, next: 15 });
  assert.equal(D.agitationAt(62, 600, a).active, true);
  assert.equal(D.agitationAt(62, 600, a).left, 8);
  assert.deepEqual(D.agitationAt(75, 600, a), { active: false, next: 45 });
  assert.deepEqual(D.agitationAt(595, 600, a), { active: false, next: null });
  assert.deepEqual(D.agitationAt(5, 60, { first: 15, every: 0, dur: 0 }).active, true);
  assert.deepEqual(D.agitationAt(20, 60, { first: 15, every: 0, dur: 0 }), { active: false, next: null });
  assert.equal(D.agitationText(a), "30 s zu Beginn, dann 10 s pro Minute");
});

test("Chemiemenge aus Spulen", () => {
  assert.equal(D.chemVolume(2, 300), 600);
  assert.ok(isNaN(D.chemVolume(0, 300)));
});

test("Grundzeit bei anderer Ausgangstemperatur", () => {
  assert.equal(D.devTime(600, 0, 21, 21), 600);
  assert.equal(D.devTime(600, 0, 20, 21), 645);
});

test("Kippen aus Freitext lesen", () => {
  assert.deepEqual(D.parseAgitation("30 s zu Beginn, dann 10 s pro Minute"), { first: 30, every: 60, dur: 10 });
  assert.deepEqual(D.parseAgitation("10 Sekunden je Minute"), { first: 0, every: 60, dur: 10 });
  assert.deepEqual(D.parseAgitation("60 s zu Beginn, dann 10 s alle 3 min"), { first: 60, every: 180, dur: 10 });
  assert.equal(D.parseAgitation("ständig"), null);
});

test("Durchgehend kippen: „zu Beginn“ so lang wie der Schritt", () => {
  const a = { first: 60, every: 0, dur: 0 };
  assert.deepEqual(D.agitationAt(10, 30, a), { active: true, left: 20, n: 0 });
  assert.deepEqual(D.agitationAt(50, 60, a), { active: true, left: 10, n: 0 });
  const stop = D.DEFAULT_STEPS.find((s) => s.key === "stop");
  assert.equal(stop.agi.first, stop.sec);
});

test("Rezept prüfen: säubert und lehnt Unsinn ab", () => {
  const p = D.normalizePreset({ name: " Rodinal HP5 ", developer: "Rodinal", dilution: "1+50", temp_c: "20,3",
    steps: [{ key: "dev", sec: 690, agi: { first: 30, every: 60, dur: 10 } }, { key: "fix", sec: 300, on: false }, { key: "xyz", sec: 5 }, { key: "dev", sec: 1 }] });
  assert.equal(p.name, "Rodinal HP5");
  assert.equal(p.temp_c, 20.5);
  assert.deepEqual(p.steps.map((s) => s.key), ["dev", "fix"]);
  assert.equal(p.steps[1].on, false);
  assert.deepEqual(p.steps[1].agi, { first: 0, every: 0, dur: 0 });
  assert.throws(() => D.normalizePreset({ name: "", steps: [] }), /keinen Namen/);
  assert.throws(() => D.normalizePreset({ name: "X", steps: [{ key: "fix", sec: 60 }] }), /Entwicklerzeit/);
  assert.throws(() => D.normalizePreset({ name: "X", temp_c: 80, steps: [{ key: "dev", sec: 60 }] }), /Temperatur/);
});

test("Rezept-Datei: Export und wieder Import ergeben dasselbe", () => {
  const list = [{ name: "A", developer: "ID-11", temp_c: 20, steps: [{ key: "dev", sec: 600, on: true, agi: { first: 30, every: 60, dur: 10 } }] }];
  const json = D.presetFileJson(list, "2026-12-14");
  assert.match(json, /"format": "analogbook-rezepte"/);
  const back = D.parsePresetFile(json);
  assert.equal(back.length, 1);
  assert.equal(back[0].steps[0].sec, 600);
  assert.equal(D.parsePresetFile(JSON.stringify(list[0]))[0].name, "A");   // einzelnes Rezept geht auch
  assert.throws(() => D.parsePresetFile("{kaputt"), /kein gültiges JSON/);
});

test("Chemie: Rest", () => {
  assert.equal(D.chemRest({ kapazitaet: 15 }, 6), 9);
  assert.equal(D.chemRest({ kapazitaet: 15, einmal: true }, 6), null);
  assert.equal(D.chemRest({ einmal: true, volumen_ml: 500 }, 17.7), 482.3);   // Konzentrat-Flasche in ml
  assert.equal(D.chemRest({ kapazitaet: null }, 1), null);
  assert.equal(Math.round(D.M2_TO_BLATT), 23);
});

test("Konzentrat für die Füllmenge", () => {
  assert.equal(D.concentrateMl(300, "1+50"), 5.9);
  assert.equal(D.concentrateMl(300, "1+25"), 11.5);
  assert.equal(D.concentrateMl(500, " 1 + 4 "), 100);
  assert.equal(D.concentrateMl(300, "1,5+100"), 4.4);
  assert.ok(isNaN(D.concentrateMl(300, "stock")));
  assert.ok(isNaN(D.concentrateMl(0, "1+50")));
});

test("Abzüge: Sekunden lesen und schreiben", () => {
  assert.equal(D.parseSec("12,7"), 12.7);
  assert.equal(D.parseSec("8 s"), 8);
  assert.equal(D.parseSec("1:05"), 65);
  assert.ok(isNaN(D.parseSec("")) && isNaN(D.parseSec("0")) && isNaN(D.parseSec("abc")));
  assert.equal(D.formatSec(8), "8");
  assert.equal(D.formatSec(12.7), "12,7");
  assert.equal(D.formatSec(65.3), "1:05,3");
  assert.equal(D.formatSec(120), "2:00");
});

test("Teststreifen in 1/3 und 1/2 Blende", () => {
  const t3 = D.stripTimes(8, 1 / 3, 4);
  assert.deepEqual(t3.map((x) => x.total), [8, 10.1, 12.7, 16]);
  assert.deepEqual(t3.map((x) => x.add), [8, 2.1, 2.6, 3.3]);
  const t2 = D.stripTimes(10, 1 / 2, 3);
  assert.deepEqual(t2.map((x) => x.total), [10, 14.1, 20]);
  assert.deepEqual(D.stripTimes(0, 1 / 3, 5), []);
  assert.equal(D.stopTime(10, 1), 20);
  assert.equal(D.stopTime(16, -1 / 3), 12.7);
});

test("Papierbäder RC und Baryt", () => {
  assert.deepEqual(D.PAPER_STEPS.rc.map((s) => s.key), ["dev", "stop", "fix", "wash"]);
  assert.equal(D.PAPER_STEPS.fb.find((s) => s.key === "wash").sec, 1800);
});
