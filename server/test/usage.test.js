"use strict";
// Page and tab opens (phase 4, 4 Dec 2026): a count only — no names, ids, stocks or times — kept 90 days on this server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Usage, keyOf } = require("../usage");
const { FileDocs } = require("../docs");

test("what is counted: private pages to two levels and a tab name, never an id, a stock or a public page", () => {
  assert.equal(keyOf("/vdesk"), "/vdesk");
  assert.equal(keyOf("/vdesk/desk?symbol=INFY"), "/vdesk/desk");
  assert.equal(keyOf("/vdesk/research/INFY/deep"), "/vdesk/research", "the third level (a stock) is dropped");
  assert.equal(keyOf("/vdesk/loans/123456"), "/vdesk/loans", "an id is dropped");
  assert.equal(keyOf("/vdesk/research", "Stocks of the Day"), "/vdesk/research#stocks-of-the-day");
  assert.equal(keyOf("/vdesk/x", "<script>"), "/vdesk/x#script");
  assert.equal(keyOf("/"), null);
  assert.equal(keyOf("/about"), null);
  assert.equal(keyOf("https://evil.example/vdesk"), null);
});

test("counted in memory, written once, summed over days, most used first, the never-opened named, 90 days kept", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-usage-")));
  let now = Date.parse("2026-12-01T05:00:00Z");
  const u = new Usage({ docs, now: () => now, log: /** @type {any} */ ({ error() {} }), flushMs: 0 });
  u.open("/vdesk/desk");
  u.open("/vdesk/desk");
  u.open("/vdesk/research", "Stocks of the Day");
  assert.equal(docs.read("usage/opens.json", null), null, "nothing written until a flush");
  u.flush();
  now += 86400000;
  u.open("/vdesk/desk");
  const s = u.summary({ days: 14, known: ["/vdesk/desk", "/vdesk/journal", "/vdesk/research#Stocks of the Day"] });
  assert.deepEqual(s.rows.map((r) => [r.key, r.opens, r.daysUsed]), [["/vdesk/desk", 3, 2], ["/vdesk/research#stocks-of-the-day", 1, 1]]);
  assert.deepEqual(s.neverOpened, ["/vdesk/journal"]);
  assert.equal(s.countedSince, "2026-12-01");
  assert.match(s.note, /sent nowhere/);
  // older than 90 days: dropped at the next write
  now += 100 * 86400000;
  u.open("/vdesk/desk");
  u.flush();
  assert.deepEqual(Object.keys(docs.read("usage/opens.json").days), [new Date(now + 5.5 * 3600000).toISOString().slice(0, 10)], "only today is left");
});
