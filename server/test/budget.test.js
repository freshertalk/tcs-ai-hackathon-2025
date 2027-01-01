"use strict";
// The weight budget (scripts/budget.js, scripts/budgets.json): the site's timers, pollers, routes and style lines stay
// under the numbers written down on 27 Dec 2026. A change that adds one more of these fails here until it is made
// lighter, or the number is raised on purpose in budgets.json (and the commit says why).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { sourceCounts, buildWeight, check } = require("../../scripts/budget");
const budgets = require("../../scripts/budgets.json");

test("the source stays inside its budget: timers, pollers, routes, style lines", () => {
  const rows = check(sourceCounts(), budgets.source);
  assert.equal(rows.length, Object.keys(budgets.source).length, "every source budget has a measurement");
  const over = rows.filter((r) => !r.ok).map((r) => `${r.key}: ${r.value} is over the budget of ${r.limit}`);
  assert.deepEqual(over, [], `${over.join("; ")}. Make the change lighter, or raise the number in scripts/budgets.json and say why.`);
});

test("the budgets are tight: none leaves more than a tenth of room", () => {
  // a budget far above what is measured guards nothing
  const loose = check(sourceCounts(), budgets.source)
    .filter((r) => r.limit > Math.ceil(r.value * 1.1) + 2)
    .map((r) => `${r.key}: budget ${r.limit}, measured ${r.value}`);
  assert.deepEqual(loose, []);
});

test("a build is weighed by its compressed size, and source maps are counted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "budget-"));
  fs.mkdirSync(path.join(dir, "static", "js"), { recursive: true });
  fs.mkdirSync(path.join(dir, "static", "css"), { recursive: true });
  const noise = (/** @type {number} */ n) => require("node:crypto").randomBytes(n); // does not compress, so the weight is its length
  fs.writeFileSync(path.join(dir, "static", "js", "main.abc12345.js"), noise(40000));
  fs.writeFileSync(path.join(dir, "static", "js", "77.abc12345.chunk.js"), noise(90000));
  fs.writeFileSync(path.join(dir, "static", "js", "77.abc12345.chunk.js.map"), "{}");
  fs.writeFileSync(path.join(dir, "static", "css", "main.abc12345.css"), ".a{color:red}\n".repeat(500));
  const w = buildWeight(dir);
  assert.equal(w.sourceMaps, 1);
  assert.ok(w.jsMainKb > 39 && w.jsMainKb < 40 && w.jsLargestChunkKb > 87 && w.jsLargestChunkKb < 89, "the first script weighs 40,000 bytes, the largest 90,000");
  assert.ok(Math.abs(w.jsAllKb - (w.jsMainKb + w.jsLargestChunkKb)) < 0.2, "all scripts = the two written");
  assert.ok(w.cssAllKb > 0 && w.cssAllKb < 1, "a repeated rule compresses to almost nothing");
  // over the line → named; under → ok
  const rows = check(w, { jsAllKb: 100, sourceMaps: 0, cssAllKb: 5 });
  assert.deepEqual(rows.map((r) => [r.key, r.ok]), [["jsAllKb", false], ["sourceMaps", false], ["cssAllKb", true]]);
  assert.throws(() => buildWeight(path.join(dir, "nothing-here")), /No build found/);
  fs.rmSync(dir, { recursive: true, force: true });
});
