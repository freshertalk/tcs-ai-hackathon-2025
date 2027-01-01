"use strict";
// Green to Red (server/trading/greentored.js): the days in profit that ended at a loss, from the journal's own trades. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { greenToRed, dayOf } = require("../trading/greentored");
const { TradingService } = require("../trading/service");
const { boot } = require("./chattrade-helpers");

const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
/** Each trade: [net, in, out, symbol, qty]. */
const day = (/** @type {string} */ date, /** @type {any[][]} */ ...list) => ({
  date,
  charges: list.length * 10,
  gross: list.reduce((a, [net]) => a + net + 10, 0),
  trips: list.map(([net, i, o, symbol = "SBIN", qty = 100]) => ({ symbol, side: "long", qty, entryAt: at(date, i), exitAt: at(date, o), entryAvg: 100, exitAvg: 101, net, gross: net + 10, charges: 10 })),
});
const counts = (/** @type {{ date: string, trips: any[] }[]} */ days) => new Map(days.map((d) => [d.date, d.trips.length]));
const run = (/** @type {any[]} */ days, more = {}) => greenToRed({ days, counts: counts(days), records: [], ...more });

test("one day: the best and its time, when it turned red for good, the trades before and after, the worst, the running total", () => {
  const d = dayOf(day("2026-11-02", [2000, "09:20", "09:40"], [1000, "09:45", "10:10", "INFY"], [-500, "10:00", "10:30", "INFY"], [-3000, "11:00", "11:20", "INFY", 200], [300, "12:00", "12:30"]), null);
  assert.deepEqual([d.peak, d.peakClock, d.redClock, d.final, d.gaveBack, d.trades, d.wins], [3000, "10:10", "11:20", -200, 3200, 5, 3]);
  assert.deepEqual([d.before, d.after], [{ trades: 2, net: 3000 }, { trades: 3, losses: 2, net: -3200 }]);
  assert.deepEqual(d.opened, { trades: 2, wins: 1, net: -2700 }, "the one opened at 10:00 was already on at the best");
  assert.deepEqual(d.worst, { symbol: "INFY", side: "long", net: -3000, clock: "11:20" });
  assert.deepEqual(d.trips.map((t) => t.total), [2000, 3000, 2500, -500, -200]);
  assert.deepEqual(d.trips.map((t) => t.best), [false, true, false, false, false]);
  assert.deepEqual([d.cause, d.again, d.bigger], ["one", true, true]);
});

test("what took it down: charges, one loss, loss after loss, a few, open profit", () => {
  const cause = (/** @type {any[][]} */ ...l) => dayOf(day("2026-11-02", ...l), null).cause;
  assert.equal(cause([5, "09:20", "09:40"], [-12, "10:00", "10:10"]), "charges");
  assert.equal(cause([500, "09:20", "09:40"], [-900, "10:00", "10:10"]), "one");
  assert.equal(cause([500, "09:20", "09:40"], [-300, "10:00", "10:10"], [-300, "10:20", "10:30"], [-300, "10:40", "10:50"]), "many");
  assert.equal(cause([500, "09:20", "09:40"], [-300, "10:00", "10:10"], [-300, "10:20", "10:30"]), "few");
  const d = dayOf(day("2026-12-02", [-900, "09:20", "13:00"]), { day: "2026-12-02", peak: 2010, peakAt: at("2026-12-02", "10:05"), pnl: -890 });
  assert.deepEqual([d.cause, d.source, d.peak, d.peakClock, d.redClock], ["open", "live", 2000, "10:05", "13:00"]);
});

test("only green days that ended at or below zero; the smallest best, a day still running and the filters are kept to", () => {
  const days = [day("2026-11-02", [400, "09:20", "09:40"], [-500, "10:00", "10:30"]), day("2026-11-03", [900, "09:20", "09:40"], [-100, "10:00", "10:30"]), day("2026-11-04", [-900, "09:20", "09:40"]), day("2026-11-05", [2000, "09:20", "09:40"], [-2600, "10:00", "10:30", "TCS"]), day("2026-11-06", [900, "09:20", "09:40"], [-1900, "10:00", "10:30"])];
  const all = run(days, { skip: "2026-11-06" });
  assert.deepEqual(all.days.map((d) => d.date), ["2026-11-05", "2026-11-02"]);
  assert.deepEqual([all.summary.days, all.summary.green, all.summary.red, all.summary.atBest, all.summary.ended, all.summary.gaveBack], [4, 3, 2, 2400, -700, 3100]);
  assert.deepEqual(all.symbols.map((x) => [x.symbol, x.net]), [["TCS", -2600], ["SBIN", -500]]);
  assert.deepEqual(all.weekdays.filter((w) => w.green).map((w) => [w.day, w.red, w.green]), [[1, 1, 1], [2, 0, 1], [4, 1, 1]]);
  assert.equal(run(days, { min: 1000 }).summary.red, 1);
  // the live record is the whole day's: never laid over a part of its trades
  const records = [{ day: "2026-11-04", peak: 5000, peakAt: at("2026-11-04", "09:30"), pnl: -890 }, { day: "2026-11-09", peak: 700, peakAt: null, pnl: -50 }];
  assert.equal(run(days, { records }).days.some((d) => d.date === "2026-11-04"), true);
  assert.equal(run(days, { records, counts: new Map([...counts(days), ["2026-11-04", 2]]) }).days.some((d) => d.date === "2026-11-04"), false);
  assert.deepEqual(run(days, { records }).bare.map((b) => [b.date, b.peak, b.peakClock, b.final]), [["2026-11-09", 700, null, -50]]);
  assert.deepEqual([run(days, { records, whole: false }).bare, run(days, { records, toDay: "2026-11-08" }).bare], [[], []]);
  assert.deepEqual([run([]).summary.red, run([]).days], [0, []]);
});

test("400 made-up days: every total adds up and agrees with the day's trades", () => {
  let seed = 7;
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const days = Array.from({ length: 400 }, (_, i) => {
    const date = new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    return day(date, ...Array.from({ length: 1 + Math.floor(r() * 7) }, (_x, k) => [Math.round((r() - 0.5) * 4000), `${10 + Math.floor(k / 2)}:${k % 2 ? "35" : "05"}`, `${10 + Math.floor(k / 2)}:${k % 2 ? "55" : "25"}`, ["SBIN", "INFY", "TCS"][Math.floor(r() * 3)]]));
  });
  const g = run(days);
  const by = new Map(days.map((d) => [d.date, d]));
  let red = 0;
  for (const d of days) {
    let sum = 0;
    let top = 0;
    for (const t of d.trips) top = Math.max(top, (sum += t.net));
    if (top >= 1 && sum <= 0) red += 1;
  }
  assert.ok(red > 50);
  assert.deepEqual([g.summary.red, g.days.length, g.causes.reduce((a, c) => a + c.days, 0), g.hours.reduce((a, h) => a + h.days, 0)], [red, red, red, red]);
  for (const d of g.days) {
    const net = /** @type {any} */ (by.get(d.date)).trips.reduce((/** @type {number} */ a, /** @type {any} */ t) => a + t.net, 0);
    assert.deepEqual([d.final, d.before.net + d.after.net, d.before.trades + d.after.trades, d.gaveBack], [net, net, d.trades, d.peak - net], d.date);
  }
  assert.equal(g.summary.gaveBack, g.days.reduce((a, d) => a + d.gaveBack, 0));
});

test("from the journal's own fills: today counts only once the session is over, and the day by hand is said, not guessed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-g2r-"));
  const store = { data: {}, update: (/** @type {(d: any) => void} */ fn) => fn(store.data) };
  let clock = at("2026-11-16", "15:10");
  const t = new TradingService(/** @type {any} */ ({ dir, store, market: { ticker: null, kiteState: () => ({ connected: false }), kiteAuth: () => null }, now: () => clock, log: { log() {}, error() {} } }));
  let n = 0;
  const fill = (/** @type {string} */ hhmm, /** @type {string} */ side, /** @type {number} */ px) => ({ id: `f${(n += 1)}`, exchange: "NSE", symbol: "SBIN", side, qty: 100, price: px, product: "MIS", at: at("2026-11-16", hhmm) });
  t.journal.add(/** @type {any} */ ([fill("09:20", "BUY", 800), fill("09:50", "SELL", 810), fill("10:20", "BUY", 810), fill("10:50", "SELL", 790)]), "kite");
  t.journal.setManualDay("2026-11-12", { gross: -700, trades: 3 }, "me", clock);
  assert.equal(t.greenToRed().summary.red, 0, "3:10 PM: today has not ended");
  clock = at("2026-11-16", "15:31");
  const g = t.greenToRed({ kind: "intraday" });
  assert.deepEqual([g.summary.red, g.days[0].date, g.days[0].peakClock, g.days[0].trades, g.manual], [1, "2026-11-16", "09:50", 2, 1]);
  assert.ok(g.days[0].peak > 800 && g.days[0].peak < 1000 && g.days[0].final < -1000, "after charges");
  assert.equal(t.greenToRed({ kind: "delivery" }).summary.days, 0);
  assert.equal(t.greenToRed({ toDay: "2026-11-15" }).summary.days, 0);
});

test("the address answers for the Journal's period and filters, only to the signed-in trader; without ?red the earlier answer stands", async () => {
  const s = await boot({});
  try {
    const url = "/api/admin/trading/greendays";
    assert.equal((await s.request("GET", `${url}?red=1`)).status, 401);
    const cookie = s.admin;
    const r = await s.request("GET", `${url}?red=1&period=month&kind=intraday&min=500`, { cookie });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.period.id, r.json.min, r.json.days], ["month", 500, []]);
    assert.equal((await s.request("GET", `${url}?red=1&period=custom&from=2026-12-05&to=2026-12-01`, { cookie })).status, 400);
    assert.equal((await s.request("GET", `${url}?red=1&min=-4`, { cookie })).json.min, 1);
    assert.ok(Array.isArray((await s.request("GET", url, { cookie })).json.whatIf));
  } finally {
    await s.close();
  }
});
