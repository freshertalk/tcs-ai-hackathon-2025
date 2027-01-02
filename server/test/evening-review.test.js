"use strict";
// The evening review (market/findings.js, improver.js): each record gets one word by the desk's own rule, and the ledger says what changed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../market/findings");
const { Improver } = require("../improver");
const { FileDocs } = require("../docs");

const ist = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
const engine = (/** @type {string} */ id, /** @type {any} */ x = {}) => ({ id, name: id, verdict: "", sessions: 250, n: 4000, avgR: -0.1, t: -4, latest: { avgR: -0.1, t: -1 }, coinR: -0.1, ...x });
const report = (/** @type {any} */ more = {}) => ({
  at: "2027-01-04T14:00:00Z",
  advice: {
    bench: {
      engines: [engine("setups"), engine("daypicks"), engine("setup:orb", { avgR: 0.12, t: 3.4 }), engine("setup:gap-go", { avgR: 0.24, t: 1.7 }), engine("stack", { sessions: 12 }), engine("naive")],
      accuracy: { engines: [{ id: "daypicks", drift: { down: true }, lately: { avgR: -0.25 } }], forecasts: [] },
      forecasts: [
        { id: "open", name: "Open", verdict: "not proven", sessions: 25, judged: 130, hitPct: 63, t: 2.8, maePct: 0.59, rwMaePct: 0.53, bandPct: 74 },
        { id: "best:5", name: "Desk, 5", verdict: "not proven", sessions: 5, judged: 5, hitPct: 60, t: null, maePct: 0.099, rwMaePct: 0.099, bandPct: 72 },
        { id: "evidence:5", name: "Evidence", verdict: "better than a coin", sessions: 30, judged: 900, hitPct: 55, t: 3.2, maePct: null, rwMaePct: null },
      ],
      levels: [{ tests: 100, holdPct: 50, mirrorPct: 49 }, { tests: 300, holdPct: 49, mirrorPct: 49 }],
    },
    dayPicks: { shorts: { n: 114, avgR: 0.25, days: 18, t: 2.3 } },
    newInfo: { files: { read: 300, wanted: 1244 }, study: null },
    news: { rows: 7, needs: { rows: 30, sessions: 10 }, table: [] },
  },
  jobs: { duties: [{ id: "bench", name: "Bench", state: "failed", lastError: "no memory" }, { id: "old", name: "Old", state: "ok", lastError: "waited once" }] },
  health: { checks: [{ id: "disk", name: "Disk", status: "warn", detail: "2 GB free" }, { id: "db", name: "DB", status: "ok" }] },
  errors: { lines: [{ last: "2027-01-04 10:00:00 +00:00", count: 2, text: "[slow] GET /api/admin/market/morning/ABC took 3.1 s (200)" }, { last: "2027-01-04 11:00:00 +00:00", count: 1, text: "[slow] GET /api/admin/market/morning/M&M took 7.4 s (200)" }, { last: "2027-01-01 11:00:00 +00:00", count: 1, text: "[x] an old one" }, { last: "2027-01-04 11:00:00 +00:00", count: 3, text: "[x] a new one" }] },
  process: { memory: { rssMB: 900 } },
  ...more,
});
const states = (/** @type {F.Finding[]} */ l) => Object.fromEntries(l.map((f) => [f.id, f.state]));

test("each thing measured gets one word, and the most pressing stands first", () => {
  const list = F.read(report());
  const s = states(list);
  assert.deepEqual([s["calls:setups"], s["calls:daypicks"], s["calls:setup:orb"], s["calls:setup:gap-go"], s["calls:stack"]], ["losing", "falling", "paying", "steady", "waiting"]);
  assert.deepEqual([s["forecast:open"], s["forecast:best:5"], s["forecast:evidence:5"], s["live:daypicks:shorts"]], ["losing", "waiting", "paying", "waiting"]);
  assert.deepEqual([s["duty:bench"], s["health:disk"], s["slow:/api/admin/market/morning/<stock>"], s["error:[x] a new one"], s.memory], ["broken", "broken", "broken", "broken", "steady"]);
  for (const id of ["calls:naive", "duty:old", "health:db", "error:[x] an old one"]) assert.ok(!(id in s), id);
  const ranks = list.map((f) => F.ORDER.indexOf(f.state));
  assert.deepEqual(ranks, [...ranks].sort((x, y) => x - y));
  const get = (/** @type {string} */ id) => /** @type {F.Finding} */ (list.find((f) => f.id === id));
  assert.deepEqual(get("forecast:best:5").need, { have: 5, want: 20, what: "sessions" });
  assert.deepEqual(get("info:evening-files").need, { have: 300, want: 1244, what: "sessions read" });
  assert.equal(get("slow:/api/admin/market/morning/<stock>").value, 7.4, "the slowest, whatever the stock");
  assert.equal(get("levels").value, 0.3);
  assert.equal(get("forecast:open").up, false, "a miss is better when it is smaller");
});

test("a record that could not be read, or none at all, is no finding and no fault", () => {
  assert.deepEqual(F.read({}), []);
  assert.deepEqual(F.read({ advice: { failed: "x" }, jobs: { failed: "x" }, health: { failed: "x" }, errors: { available: false, lines: [] } }), []);
  assert.deepEqual(F.read(null), []);
});

test("the ledger keeps each session once, says what changed, and whether a figure got better", () => {
  /** @type {F.Ledger | null} */ let l = null;
  const day = (/** @type {number} */ i) => `2027-01-${String(i).padStart(2, "0")}`;
  const on = (/** @type {number} */ i, mark = "aaa") => ({ date: day(i), mark });
  const open = (/** @type {number} */ miss) => {
    const r = report();
    r.advice.bench.forecasts[0].maePct = miss;
    return F.read(r);
  };
  l = F.settle(l, open(0.59), on(4));
  assert.deepEqual(l.changes, [], "the first evening has nothing to compare with");
  l = F.settle(l, open(0.59), on(4));
  assert.equal(l.items["forecast:open"].days.length, 1, "the same session again takes its place");
  for (let i = 5; i < 10; i += 1) l = F.settle(l, open(0.59 - (i - 4) * 0.008), on(i, i > 6 ? "bbb" : "aaa"));
  const list = open(0.55);
  const w = F.went(/** @type {F.Finding} */ (list.find((f) => f.id === "forecast:open")), l.items["forecast:open"]);
  assert.ok(w && w.by < 0 && w.better === true);
  assert.deepEqual(l.items["forecast:open"].days.map((d) => d[2]).join(), "aaa,aaa,aaa,bbb,bbb,bbb");
  assert.deepEqual([l.items["forecast:open"].since, l.changes.length], [day(4), 0]);
  const r = report();
  r.advice.bench.forecasts[0].maePct = 0.5; // now nearer than "no change"
  r.jobs.duties[0].state = "ok"; // and the duty runs again
  l = F.settle(l, F.read(r), on(10));
  assert.deepEqual(l.changes.map((c) => [c.id, c.from, c.to]).sort(), [["duty:bench", "broken", "gone"], ["forecast:open", "losing", "steady"]]);
  assert.equal(l.items["forecast:open"].since, day(10));
  assert.ok(!l.items["duty:bench"]);
  const quiet = F.settle(l, F.read(report({ advice: {} })), on(11));
  assert.ok(quiet.items["forecast:open"] && !quiet.changes.some((c) => c.id === "forecast:open" && c.date === day(11)), "a record not read one evening keeps its past");
});

test("once an evening: at once the first time, then when the rest is done, and at 10 PM with what there is", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-review-")));
  let now = ist("2027-01-04T11:00:00");
  let busy = true;
  const made = new Improver({ docs, report: async () => report(), session: () => "2027-01-04", mark: () => "aaa", busy: () => busy, now: () => now, log: { log() {}, error() {} } });
  assert.deepEqual(made.view(), { at: null, session: null, list: [], changes: [] });
  assert.match(made.due(), /not been reviewed yet/);
  const done = await made.run();
  assert.ok(done.read > 10 && done.open >= 5);
  assert.equal(made.due(), "");
  now = ist("2027-01-04T19:00:00");
  assert.equal(made.due(), "", "the evening's learning is still running");
  busy = false;
  assert.match(made.due(), /this evening/);
  busy = true;
  now = ist("2027-01-04T22:00:00");
  assert.match(made.due(), /this evening/);
  await made.run();
  assert.equal(made.due(), "");
  const v = made.view();
  assert.deepEqual([v.session, v.list[0].since, v.list[0].went5], ["2027-01-04", "2027-01-04", null]);
  now = ist("2027-01-05T22:30:00");
  assert.match(made.due(), /this evening/);
  const empty = new Improver({ docs, report: async () => ({}), session: () => null, mark: () => "", now: () => now });
  await assert.rejects(empty.run(), /nothing measured/);
  assert.ok(made.view().list.length, "the last good review stays");
});
