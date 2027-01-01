"use strict";
// The morning before a stock's first trade (1 January 2027): yesterday's quote is not today's auction, a late opening is not a 9:20 call, a
// forecast made on old bars is not scored, a split morning's levels are not published. Each of these failed before. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { made, ist, sessions } = require("./made-exchange");
const { Morning } = require("../morning");
const { OpenForecast } = require("../open-forecast");
const { Filings } = require("../filings");
const { metrics } = require("../metrics");
const { createApp } = require("../app");

/** @typedef {any} Any */
const quiet = /** @type {Any} */ ({ log() {}, error() {}, warn() {} });
const INS = [["ABC", 1001], ["NIFTY 50", 256265, true]];
/** Daily bars with small moves, the same each time. */
function daily(/** @type {string[]} */ days, /** @type {number} */ base, k = 1) {
  let c = base;
  return days.map((d, i) => {
    const o = c * (1 + 0.002 * Math.sin(i * 1.7 * k));
    const e = o * (1 + 0.006 * Math.sin(i * 2.3 * k));
    c = e;
    return /** @type {Any[]} */ ([`${d}T00:00:00+0530`, ...[o, Math.max(o, e) * 1.006, Math.min(o, e) * 0.994, e].map((x) => Number(x.toFixed(2))), 2000000]);
  });
}
const index = (/** @type {Any[]} */ b, /** @type {string} */ at) => ({ instrument_token: 256265, last_price: b[4], timestamp: at, ohlc: { open: b[1], high: b[2], low: b[3], close: b[4] } });
/** The two morning services on a stand-in exchange. */
function desk(/** @type {Any} */ t, /** @type {Any} */ o) {
  const X = made(t, { instruments: INS, ...o });
  const kept = /** @type {Any[]} */ ([]);
  Object.assign(X.docs, { items: () => kept, putItems: (/** @type {Any} */ _c, /** @type {Any[]} */ r) => r.forEach((x) => { const i = kept.findIndex((y) => y.id === x.id); if (i < 0) kept.push(x); else kept[i] = x; }), removeItems() {} });
  const o2 = /** @type {Any} */ ({ market: X.market, docs: X.docs, now: () => X.clock.t, log: quiet, isTradingDay: () => true });
  return { X, kept, morning: new Morning(o2), forecast: new OpenForecast(o2) };
}

test("a stock with no trade yet today: its last session's quote is not the auction's price nor today's open", async (t) => {
  const days = sessions("2026-06-01", "2026-12-16");
  const A = daily(days, 1000);
  const N = daily(days, 25000, 0.7);
  const y = A[A.length - 1];
  const old = { instrument_token: 1001, last_price: Number((y[4] * 1.004).toFixed(2)), last_trade_time: "2026-12-16 15:29:58", volume: 2e6, ohlc: { open: y[1], high: y[2], low: y[3], close: y[4] } };
  const fresh = { ...old, last_price: Number((y[4] * 1.01).toFixed(2)), last_trade_time: "2026-12-17 09:07:40" };
  for (const [hms, quote] of /** @type {[string, Any][]} */ ([["09:05:00", old], ["09:10:00", old], ["09:17:00", old], ["09:10:00", fresh]])) {
    const at = `2026-12-17 ${hms}`;
    const { morning, forecast } = desk(t, { at, quote: (/** @type {string} */ k) => (k === "NSE:ABC" ? quote : k === "NSE:NIFTY 50" ? index(N[N.length - 1], at) : null), bars: (/** @type {number} */ tok, /** @type {string} */ iv) => (iv === "day" ? (tok === 1001 ? A : N) : []) });
    const v = /** @type {Any} */ (await morning.view("ABC"));
    const f = /** @type {Any} */ (await forecast.view("ABC"));
    if (quote === fresh) {
      assert.match(v.call.open.source, /auction's price/);
      assert.equal(f.preopen.price, fresh.last_price);
      continue;
    }
    assert.ok(!v.call || !/auction|today's open/.test(v.call.open.source), `${hms}: ${v.call && v.call.open.source}`);
    assert.deepEqual([f.preopen, f.todayOpen], [null, null], hms);
  }
  const counted = [...metrics.counters.keys()].filter((k) => /^morning.quotes/.test(k)).join(" ");
  assert.match(counted, /last session/);
  assert.match(counted, /what=today/);
});

test("a stock that first trades at 9:30 has no call 'at 9:20 AM'; one whose newest bar is a moment late keeps the one before", async (t) => {
  const at = "2026-12-17 09:36:20";
  const days = sessions("2026-06-01", "2026-12-16");
  const A = daily(days, 1000);
  const N = daily(days, 25000, 0.7);
  const c = A[A.length - 1][4];
  const bar = (/** @type {string} */ hm) => [`2026-12-17T${hm}:00+0530`, c, c + 2, c - 1, c + 1, 9000];
  const ask = async (/** @type {string[]} */ hms) => {
    const five = hms.map(bar);
    const { morning } = desk(t, {
      at,
      quote: (/** @type {string} */ k) => (k === "NSE:ABC" ? { instrument_token: 1001, last_price: c + 1, last_trade_time: "2026-12-17 09:36:18", volume: 18000, ohlc: { open: c, high: c + 2, low: c - 1, close: c } } : k === "NSE:NIFTY 50" ? index(N[N.length - 1], at) : null),
      bars: (/** @type {number} */ tok, /** @type {string} */ iv) => (iv === "day" ? (tok === 1001 ? A : N) : iv === "5minute" && tok === 1001 ? five : []),
    });
    return /** @type {Any} */ (await morning.view("ABC"));
  };
  const late = await ask(["09:30", "09:35"]);
  assert.ok(!late.call);
  assert.match(late.reason, /opened late/);
  assert.equal((await ask(["09:15", "09:20", "09:25", "09:30", "09:35"])).call.k, 4);
  assert.equal((await ask(["09:15", "09:20", "09:25"])).call.k, 3);
});

test("an opening forecast made on bars that end before the last session is not scored, shown as final or learned from", async (t) => {
  const days = sessions("2026-06-01", "2026-12-17");
  const A = daily(days, 1000);
  const N = daily(days, 25000, 0.7);
  const i = days.indexOf("2026-12-16");
  const c15 = A[i - 1][4];
  const c16 = Number((c15 * 1.04).toFixed(2));
  const o17 = Number((c16 * 1.001).toFixed(2));
  A[i] = [A[i][0], c15, c16, c15, c16, 5e6];
  A[i + 1] = [A[i + 1][0], o17, o17, o17, o17, 1e5];
  const { X, forecast } = desk(t, {
    at: "2026-12-15 18:00:00",
    quote: (/** @type {string} */ k) => (k === "NSE:ABC" ? { instrument_token: 1001, last_price: o17, last_trade_time: "2026-12-17 09:16:05", ohlc: { open: o17, high: o17, low: o17, close: c16 } } : k === "NSE:NIFTY 50" ? index(N[i], "2026-12-17 09:16:05") : null),
    bars: (/** @type {number} */ tok, /** @type {string} */ iv, /** @type {Any} */ _f, /** @type {Any} */ _t, /** @type {number} */ now) => (iv === "day" ? (tok === 1001 ? A : N).filter((b) => ist(`${b[0].slice(0, 10)} 09:15:00`) <= now) : []),
  });
  await X.market.daily("ABC");
  await X.market.daily("NIFTY 50");
  X.clock.t = ist("2026-12-16 20:00:00"); // no login that evening
  assert.equal(/** @type {Any} */ (await forecast.view("ABC")).current.prevDate, "2026-12-15");
  X.clock.t = ist("2026-12-17 09:10:00");
  X.login();
  assert.equal(/** @type {Any} */ (await forecast.view("ABC")).current, null);
  X.clock.t = ist("2026-12-17 09:16:10");
  await forecast.score();
  assert.equal(/** @type {Any} */ (forecast.learned().bySymbol).ABC, undefined, "a gap of 4% was learned as its own habit");
});

test("the lists of the morning: a stock that splits is left out of the ten, and the stored bars stand in before the login", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-first-"));
  const now = ist("2026-12-17 08:00:00");
  const asked = /** @type {string[]} */ ([]);
  const filings = { rescaledOn: (/** @type {string} */ s, /** @type {string} */ d) => s === "SPLITS" && d === "2026-12-17", exDay: (/** @type {string} */ s) => s !== "PLAIN", exOn: () => [], stop() {}, start() {} };
  const app = /** @type {Any} */ (createApp(/** @type {Any} */ ({ dataDir: dir, buildDir: path.join(dir, "no"), env: { SETUP_TOKEN: "tok" }, now: () => now, log: quiet, flightWatch: false, alertWatch: false, filings, daily500Service: { days: (/** @type {string} */ s) => (asked.push(s), [{ date: "2026-12-16" }]), stop() {} } })));
  const ten = app.morningTen;
  assert.ok(ten.flagOf("SPLITS"));
  assert.equal(ten.flagOf("PAYS"), null, "a dividend alone keeps it");
  assert.ok(app.daypicks.storedDaily("PLAIN"));
  assert.equal(app.daypicks.storedDaily("PAYS"), null, "its older prices are restated: Zerodha is asked");
  assert.deepEqual(asked, ["PLAIN"]);
  // and daily figures on another scale than Zerodha's own previous close are no base for a call
  const st = { turnoverCr: 500, atrPct: 2.5, prevClose: 1000, avgVol: 1e6 };
  const q = { last: 490, open: 497, high: 500, low: 488, volume: 1e6 };
  assert.equal(app.daypicks._preScore("PLAIN", st, { ...q, prevClose: 500 }, 10), null);
  assert.ok(app.daypicks._preScore("PLAIN", { ...st, prevClose: 500 }, { ...q, prevClose: 500 }, 10) > 0);
  const f = /** @type {Any} */ (new Filings(/** @type {Any} */ ({ docs: { read: (/** @type {Any} */ _k, /** @type {Any} */ d) => d, write() {} }, now: () => now, log: quiet })));
  const on = (/** @type {string} */ sym, /** @type {string} */ title) => ({ kind: "action", day: "2026-12-17", sym, title });
  f._load = () => ({ items: [on("A", "Face Value Split (Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share"), on("B", "Bonus 1:1"), on("C", "Interim Dividend - Rs 5 Per Share")] });
  assert.deepEqual(["A", "B", "C", "D"].map((x) => [f.rescaledOn(x, "2026-12-17"), f.exDay(x, "2026-12-17")]), [[true, true], [true, true], [false, true], [false, false]]);
});
