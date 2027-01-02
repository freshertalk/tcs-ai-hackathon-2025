"use strict";
// The saved models and the versions before them (server/champions.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Champions, MODELS, KEEP, MONTHLY } = require("../champions");
const { FileDocs } = require("../docs");

test("each changed model is copied once, the last five are kept, and the copy is the model itself", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-champ-")));
  let now = Date.parse("2026-12-28T12:00:00Z");
  const c = new Champions({ docs, now: () => now });
  assert.equal(c.behind("2026-12-28"), true);
  assert.deepEqual(c.keep(), { kept: 0 });
  assert.deepEqual(c.list(), []);
  const doc = MODELS.horizon[1];
  for (let i = 1; i <= 7; i += 1) {
    docs.write(doc, { W: [i], to: `2026-12-0${i}` });
    now += 86400000;
    assert.deepEqual(c.keep(), { kept: 1 });
    assert.deepEqual(c.keep(), { kept: 0 }, "nothing new, nothing copied");
  }
  const [row] = c.list();
  assert.deepEqual([row.id, row.to, row.before], ["horizon", "2026-12-07", KEEP - 1]);
  const kept = Array.from({ length: KEEP }, (_, i) => docs.read(`champions/horizon-${i}.json`, null).model.W[0]).sort();
  assert.deepEqual(kept, [3, 4, 5, 6, 7]);
  assert.equal(c.behind("2027-01-04"), false);
  assert.equal(c.behind("2027-01-05"), true);
  assert.deepEqual(docs.read(doc, null), { W: [7], to: "2026-12-07" }, "the learner's own record is left alone");
});

test("which version of the code made a call: written at a start with a new version, and read by the call's own moment", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-code-")));
  let now = Date.parse("2027-01-04T03:00:00Z");
  const c = new Champions({ docs, now: () => now });
  c.started("aaaaaaaaaa");
  now += 3600000;
  c.started("aaaaaaaaaa"); // a restart of the same code
  c.started(""); // a folder without git
  now += 3600000;
  c.started("bbbbbbbbbb");
  assert.deepEqual(c.code().map((x) => x.mark), ["bbbbbbbbbb", "aaaaaaaaaa"]);
  assert.equal(c.rulesAt(now - 1), "aaaaaaaaaa");
  assert.equal(c.rulesAt(now), "bbbbbbbbbb");
  assert.equal(c.rulesAt(Date.parse("2027-01-04T02:00:00Z")), "");
});

test("one version a month is kept beside the last five, the last three of them", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-month-")));
  let now = Date.parse("2027-01-04T12:00:00Z");
  const c = new Champions({ docs, now: () => now });
  for (let i = 0; i < 120; i += 1) {
    docs.write(MODELS.bestcast[1], { W: [i] });
    c.keep();
    now += 86400000;
  }
  const old = Array.from({ length: MONTHLY }, (_, i) => docs.read(`champions/bestcast-month-${i}.json`, null).model.W[0]).sort((a, b) => a - b);
  assert.deepEqual(old, [56, 84, 112]);
  assert.equal(docs.read(`champions/bestcast-month-${MONTHLY}.json`, null), null);
});
