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
