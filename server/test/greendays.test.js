"use strict";
// Green days that turned red (server/trading/greendays.js) and the daily goal's "collect" ask. No network, no clock.

const test = require("node:test");
const assert = require("node:assert/strict");
const { greenDays, pathOf } = require("../trading/greendays");
const { assess, cleanDiscipline } = require("../trading/discipline");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const dayOf = (/** @type {string} */ date, /** @type {number[]} */ ...nets) => ({ date, trips: nets.map((net, i) => ({ net, exitAt: at(date, `${10 + i}:00`) })) });

test("the day's best is found in the order the trades were closed, with what came after it", () => {
  const p = pathOf(dayOf("2026-11-02", 3000, 2000, -4000, -2500).trips.reverse());
  assert.deepEqual([p.peak, p.final, p.afterTrades, p.afterNet], [5000, -1500, 2, -6500]);
});

test("green days are sorted into kept, under half and turned red; today is not counted; a live best that was higher wins", () => {
  const days = [dayOf("2026-11-02", 3000, -4000), dayOf("2026-11-03", 5000, -3000), dayOf("2026-11-04", 2000, 500), dayOf("2026-11-05", -900), dayOf("2026-11-06", 1000, -100), dayOf("2026-11-09", 800, -2000)];
  const records = [
    { day: "2026-11-04", peak: 9000, peakAt: at("2026-11-04", "09:40"), pnl: 2500, choices: [] },
    { day: "2026-11-06", peak: 400, pnl: 900, choices: [{ at: "2026-11-06T05:00:00Z", choice: "continue", pnl: 1000 }] },
    { day: "2026-11-09", peak: 100, pnl: 0 },
  ];
  const g = greenDays({ days, records, min: 500, today: "2026-11-09" });
  const by = Object.fromEntries(g.days.map((d) => [d.date, d]));
  assert.equal(by["2026-11-02"].kind, "red");
  assert.equal(by["2026-11-03"].kind, "half");
  assert.deepEqual([by["2026-11-04"].peak, by["2026-11-04"].kind, by["2026-11-04"].source, by["2026-11-04"].peakClock], [9000, "half", "live", "09:40"]);
  assert.equal(by["2026-11-05"].kind, "never");
  assert.equal(by["2026-11-06"].kind, "kept");
  assert.equal(by["2026-11-09"], undefined);
  assert.deepEqual([g.summary.green, g.summary.red, g.summary.half, g.summary.kept, g.summary.keptStreak], [4, 1, 2, 1, 1]);
  assert.deepEqual([g.summary.atPeaks, g.summary.ended, g.summary.gaveBack], [18000, 4400, 13600]);
  assert.deepEqual(g.carriedOn, { times: 1, endedLower: 1, net: -100 });
});

test("what if you had stopped: the first closed trade to reach the level ends the day; other days stay as they were", () => {
  const days = [1, 2, 3, 4, 5].map((i) => dayOf(`2026-11-0${i}`, 2000, -3000)).concat(dayOf("2026-11-10", -500));
  const g = greenDays({ days, min: 500, today: "2026-12-01" });
  assert.deepEqual(g.whatIf, [{ level: 2000, reached: 5, total: 9500, actual: -5500, difference: 15000 }]);
});

test("in profit with a position open, the daily goal asks to collect, once until the repeat time", () => {
  const cfg = cleanDiscipline({ collectPct: 0.5, note: " Book it.\n " });
  assert.equal(cfg.note, "Book it.");
  const positions = (/** @type {number} */ pnl, quantity = 10) => ({ net: [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity, average: 800, pnl, m2m: pnl, multiplier: 1 }] });
  const funds = { equity: { net: 100000, available: { opening: 100000 } } };
  const a = assess(/** @type {any} */ ({ cfg, day: null, now: at("2026-11-16", "10:00"), funds, positions: positions(700) }));
  assert.equal(a.standing.collectFrom, 500);
  assert.equal(a.standing.peakAt, at("2026-11-16", "10:00"));
  assert.deepEqual(a.fresh.map((e) => e.kind), ["collect"]);
  const b = assess(/** @type {any} */ ({ cfg, day: a.day, now: at("2026-11-16", "10:02"), funds, positions: positions(650) }));
  assert.equal(b.fresh.length, 0);
  assert.equal(b.standing.peakAt, a.standing.peakAt);
  const flat = assess(/** @type {any} */ ({ cfg, day: null, now: at("2026-11-16", "10:00"), funds, positions: positions(700, 0) }));
  assert.equal(flat.fresh.length, 0);
});

test("'done for today' locks new orders until tomorrow; carrying on records the promised floor; nothing is traded", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { TradingService } = require("../trading/service");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-green-"));
  const store = { data: {}, /**
     * @param {(arg0: {}) => void} fn
     */
 /**
     * @param {(arg0: {}) => void} fn
     */
 update(fn) { fn(this.data); } };
  const market = { ticker: null, kiteState: () => ({ connected: false }), kiteAuth: () => null };
  const clock = at("2026-11-16", "11:00");
  const t = new TradingService(/** @type {any} */ ({ dir, store, market, now: () => clock, log: { log() {}, error() {} } }));
  t.funds = async () => (/** @type {any} */ ({ equity: { net: 100000, available: { opening: 100000 } } }));
  t.livePositions = /** @type {any} */ (async () => ({ net: [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 10, average: 800, pnl: 1800, m2m: 1800, multiplier: 1 }] }));
  const on = await t.collectChoice({ choice: "continue", pledge: 1200 }, "me");
  assert.deepEqual([on.choice, on.pnl, on.pledge, on.locked], ["continue", 1800, 1200, false]);
  assert.equal(/** @type {any} */ (await t.disciplineStatus()).pledge, 1200);
  const done = await t.collectChoice({ choice: "done" }, "me");
  assert.equal(done.locked, true);
  const s = await t.disciplineStatus();
  assert.deepEqual([/** @type {import("./helpers/surely").With<typeof s, "done">} */ (s).done, /** @type {import("./helpers/surely").With<typeof s, "pledge">} */ (s).pledge], [true, null]);
  assert.throws(() => t.setRisk({ enabled: false }, "me"), /locked/);
  assert.deepEqual(surely(t.greenDays().today).choices.map((/** @type {{ choice: any; }} */ c) => c.choice), ["continue", "done"]);
  await assert.rejects(t.collectChoice({ choice: "buy" }, "me"), /Choose/);
});

test("the live best is before charges and the trades after them: the day's charges come off the best too (31 Dec 2026)", () => {
  const day = (/** @type {number} */ peak, /** @type {number} */ pnl) => greenDays({ days: [dayOf("2026-11-02", 900)], records: [{ day: "2026-11-02", peak, peakAt: at("2026-11-02", "11:00"), pnl, choices: [] }], min: 500, today: "2026-11-09" }).days[0];
  // one trade closed at its best: 1,000 before charges, 900 after them. Nothing was given back
  assert.deepEqual([day(1000, 1000).peak, day(1000, 1000).gaveBack, day(1000, 1000).kind], [900, 0, "kept"]);
  // the day stood at 3,000 before it closed at 1,000: 2,000 given back, the charges in neither
  assert.deepEqual([day(3000, 1000).peak, day(3000, 1000).gaveBack], [2900, 2000]);
});
