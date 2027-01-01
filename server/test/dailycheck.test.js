"use strict";
// The daily check: promises judged by whole days, two reports a day at their times, once each, whatever fails to be read.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../market/bench");
const W = require("../market/wall");
const { judge, byDay } = require("../market/promises");
const { DailyCheck } = require("../dailycheck");
const { buildHealth } = require("../health");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, error() {}, warn() {} };
const days = (/** @type {number} */ n, /** @type {(...args: any[]) => any} */ held) => Array.from({ length: n }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, n: 100, held: held(i) }));

test("a promise: broken only when it is under it by more than luck; a storm of one day does not break it", () => {
  const at = (/** @type {(...args: any[]) => any} */ f, promise = 70, n = 20) => judge({ id: "x", name: "X", promise, days: days(n, f) }).verdict;
  assert.equal(at((/** @type {number} */ i) => 70 + (i % 5) * 2 - 4), "kept");
  assert.equal(at((/** @type {number} */ i) => 58 + (i % 5) * 2 - 4), "broken");
  assert.equal(at((/** @type {number} */ i) => (i === 4 ? 5 : 71 + (i % 3))), "kept", "one day of panic");
  assert.equal(at((/** @type {number} */ i) => 90 + (i % 3)), "too wide");
  assert.equal(at(() => 40, 70, 5), "learning");
  assert.equal(at((/** @type {number} */ i) => 97 + (i % 3) * 0.3, 99), "broken");
  assert.equal(at((/** @type {number} */ i) => 99.2 + (i % 3) * 0.2, 99), "kept");
  const r = B.rng(7);
  let wrong = 0;
  for (let k = 0; k < 200; k += 1) if (at(() => 70 + (r() + r() + r() - 1.5) * 25) === "broken") wrong += 1;
  assert.ok(wrong <= 10, `${wrong} of 200 honest ranges called broken`);
  assert.deepEqual(byDay([{ date: "a", ok: true }, { date: "a", ok: false }, { date: "b", ok: /** @type {any} */ (null) }]), [{ date: "a", n: 2, held: 50 }]);
});

test("the morning report: at 8:50, once; again from 9:05 only when something was missing; never on a holiday or later in the day", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dc-")));
  let now = Date.parse("2026-12-29T08:49:00+05:30");
  let login = false;
  let open = true;
  /**
   * @type {unknown[]}
   */
  const told = /** @type {any} */ ([]);
  const c = new DailyCheck({ docs, now: () => now, log: quiet, lastSession: () => "2026-12-28", isTradingDay: () => open, tell: (x) => told.push(x), checks: () => [{ id: "z", name: "Zerodha", read: () => ({ ok: login, text: login ? "logged in" : "not logged in", fix: "Log in" }) }, { id: "b", name: "Data", read: () => ({ ok: true, text: "complete" }) }], notes: () => [() => "Expiry today", () => { throw new Error("x"); }, () => ""] });
  const go = (/** @type {string} */ hm) => { now = Date.parse(`2026-12-29T${hm}:00+05:30`); return c.morningDue(); };
  assert.equal(go("08:49"), "");
  open = false;
  assert.equal(go("08:50"), "");
  open = true;
  assert.ok(go("08:50"));
  c.morning();
  assert.match(/** @type {string} */ (told[0]), /Not ready yet: 1 to look at\n• Zerodha: not logged in\. Log in\n📌 Expiry today$/);
  assert.deepEqual({ ...c.today(), at: 0 }, { at: 0, ready: false, missing: ["Zerodha: not logged in"], notes: ["Expiry today"] });
  assert.equal(go("09:00"), "");
  login = true;
  assert.ok(go("09:06"));
  c.morning();
  assert.equal(told[1], "✅ Now ready to trade");
  assert.equal(go("09:10"), "");
  const late = new DailyCheck({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dc-"))), now: () => now, lastSession: () => "2026-12-28", log: quiet });
  assert.equal(late.today(), null);
  now += 86400000;
  assert.equal(c.today(), null, "yesterday's answer is not today's");
  now = Date.parse("2026-12-29T09:20:00+05:30");
  assert.equal(late.morningDue(), "");
});

test("the evening report: from 7 PM or the next day, names what broke and what came back, and Site health shows it", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dc-")));
  let now = Date.parse("2026-12-28T18:00:00+05:30");
  let last = "2026-12-28";
  let level = 55;
  /**
   * @type {string[]}
   */
  const told = [];
  const c = new DailyCheck({ docs, now: () => now, log: quiet, lastSession: () => last, tell: (x) => { told.push(x); throw new Error("no phone"); }, promises: () => [{ id: "r", name: "15-minute range", promise: 70, days: days(20, (/** @type {number} */ i) => level + (i % 3)) }, { id: "n", name: "New", promise: 70, days: [] }] });
  assert.equal(c.eveningDue(), "");
  now = Date.parse("2026-12-28T19:00:00+05:30");
  assert.ok(c.eveningDue());
  c.evening();
  assert.match(told[0], /1 of 1 broke its promise\n✕ 15-minute range: held 56% over 20 sessions, promised 70%/);
  assert.equal(c.eveningDue(), "");
  const h = await buildHealth(/** @type {any} */ ({ docs, dailyCheck: c, now: () => now }), {}).catch(() => null);
  if (h) assert.equal(surely(h.checks.find((x) => x.id === "daily-evening")).status, "warn");
  last = "2026-12-29";
  now = Date.parse("2026-12-30T07:00:00+05:30");
  level = 70;
  assert.ok(c.eveningDue(), "a missed evening is made up for");
  c.evening();
  assert.match(told[1], /all 1 kept their promise[\s\S]*back within its promise/);
});

test("wired into the app: every check, note and promise can really be read", async () => {
  const { createApp } = require("../app");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dc-app-"));
  const now = Date.parse("2026-12-29T08:50:00+05:30");
  const none = async () => { throw new Error("no network in tests"); };
  const made = createApp({ dataDir: dir, buildDir: path.join(dir, "no-build"), env: { COOKIE_SECRET: "x".repeat(40), NODE_ENV: "test" }, holidayFetch: none, now: () => now, log: quiet, alertWatch: false });
  const c = made.dailyCheck;
  for (const x of c.checks()) {
    const r = x.read();
    assert.equal(typeof r.ok, "boolean", x.id);
    assert.ok(r.text && !/undefined|null|NaN/.test(r.text + (r.fix || "")), `${x.id}: ${r.text} ${r.fix}`);
  }
  assert.equal(surely(c.checks().find((x) => x.id === "limits")).read().text, "1% a trade, 2% a day, 5% a week");
  for (const f of c.notes()) assert.equal(typeof f(), "string");
  assert.deepEqual(c.promises().map((p) => [p.id, p.days.length]), [["f15", 0], ["f30", 0], ["open", 0], ["day", 0], ["wall", 0]]);
  // the record as the learner writes it
  c.docs.putItems("horizon_days", days(12, () => 0).map((d, i) => ({ id: d.date, date: d.date, rows: 900, horizons: [{ h: 3, coverage: 0.7 + (i % 3) / 100 }, { h: 6, coverage: 0.5 + (i % 3) / 100 }] })));
  const v = c.promises().slice(0, 2).map(judge).map((r) => r.verdict);
  assert.deepEqual(v, ["kept", "broken"]);
  // and the other three as the opening forecast, the call card and the nightly bench write theirs
  const two = days(10, () => 0).flatMap((d, i) => [0, 1].map((k) => ({ d: d.date, k, ok: k === 0 || i % 2 === 0 })));
  c.docs.putItems("open_forecasts", [...two.map((x) => ({ id: `${x.d}|${x.k}`, date: x.d, actual: { open: 1 }, inBand: x.ok })), { id: "w", date: "2026-12-01", inBand: false }, { id: "v", date: "2026-12-02", actual: { open: 1 }, inBand: false, void: true }]);
  c.docs.putItems("callcard_calls", [...two.map((x) => ({ id: `${x.d}|${x.k}`, h: 1, date: "2026-10-01", actual: { date: x.d, in68: x.ok } })), { id: "m", h: 21, actual: { date: "2026-11-01", in68: false } }, { id: "t", h: 1, trend: true, actual: { date: "2026-11-01", in68: false } }]);
  c.docs.write(require("../bench").DOC || "bench/latest.json", { at: "x", wall: W.score(W.tally(new Map(), [])) });
  const by = Object.fromEntries(c.promises().map((p) => [p.id, p.days]));
  assert.deepEqual([by.open.length, by.open[0].held, by.open[1].held], [10, 100, 50]);
  assert.deepEqual([by.day.length, by.day[1].held], [10, 50]);
  assert.deepEqual(by.wall, [], "a bench too young to judge gives no days");
});

test("with the real supervisor: both looks are made on time, also while a long download is running", async () => {
  const { Supervisor } = require("../supervisor");
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dc-")));
  let now = Date.parse("2026-12-29T08:20:00+05:30");
  /**
   * @type {string[]}
   */
  const told = [];
  /** @type {((v?: unknown) => void) | undefined} */ let release;
  let downloads = 0;
  const c = new DailyCheck({ docs, now: () => now, log: quiet, lastSession: () => "2026-12-28", tell: (x) => told.push(x), checks: () => [{ id: "z", name: "Zerodha", read: () => ({ ok: told.length > 0, text: "x" }) }] });
  const s = new Supervisor({ docs, now: () => now, log: quiet, isTradingDay: () => true, graceMs: 0, duties: [
    { id: "long", name: "Long download", what: "", due: () => (downloads < 1 ? "behind" : ""), run: () => { downloads += 1; return new Promise((r) => { release = r; }); } },
    { id: "other", name: "Other", what: "", due: () => (downloads === 1 ? "behind" : ""), run: async () => { downloads += 100; } },
    { id: "m", name: "Morning", what: "", light: true, due: () => c.morningDue(), run: async () => c.morning() },
  ] });
  const long = s.tick();
  await new Promise((r) => setImmediate(r));
  for (let m = 1; m <= 65; m += 1) { now += 60000; await s.tick(); }
  assert.equal(told.length, 2, "8:50 and 9:05");
  assert.match(told[1], /Now ready/);
  assert.equal(downloads, 1, "no second heavy duty beside the first");
  assert.equal(surely(s.running).id, "long", "the light duty leaves the heavy one's mark alone");
  /** @type {() => void} */ (/** @type {unknown} */ (release))();
  await long;
  assert.equal(s.running, null);
});
