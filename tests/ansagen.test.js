const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const clips = new Function("return " + html.match(/const CLIPS = (\{[\s\S]*?\});/)[1])();

test("Ansagen: Datei ist da und liegt in derselben Version im Offline-Speicher", () => {
  const file = html.match(/VOICE_FILE = "([^"]+)"/)[1];
  assert.ok(fs.statSync(path.join(root, file.split("?")[0])).size > 50000);
  assert.ok(fs.readFileSync(path.join(root, "sw.js"), "utf8").includes(`"${file}"`));
});

test("Ansagen: jeder Schritt nach dem Vorwässern hat einen Satz, keiner überlappt", () => {
  const { DEFAULT_STEPS } = require("../devtimer.js");
  for (const s of DEFAULT_STEPS.slice(1)) assert.ok(clips[s.key], s.key);
  const list = Object.values(clips).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1][0] + list[i - 1][1] + .12 <= list[i][0] - .03 + 1e-9);
});
