"use strict";
// What Zerodha's numbers are measured against (1 January 2027): the last session and not whatever was saved last, the same expiry, the
// clock. Each of these failed before. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { made, ist, sessions } = require("./made-exchange");
const { black76, yearsTo } = require("../market/options");
const { fastRead } = require("../market/intraday");
const { TradeSetup } = require("../setup");

/** @typedef {any} Any */
const NIFTY = ["NIFTY 50", 256265, true];

test("open interest is set against the last session's close, not against a reading of ten days ago", async (t) => {
  const EXP = "2026-12-29";
  const futures = () => {
    const r = [`9000,1,ABC26DECFUT,ABC,0,${EXP},0,0.05,100,FUT,NFO-FUT,NFO`];
    let k = 9001;
    for (let s = 700; s <= 900; s += 10) for (const y of ["CE", "PE"]) r.push(`${k++},1,ABC26DEC${s}${y},ABC,0,${EXP},${s},0.05,100,${y},NFO-OPT,NFO`);
    return r;
  };
  // 10 lakh on 7 December, 14 lakh at the close of the 16th, 13 lakh on the 17th with the price 1% down
  const oi = (/** @type {string} */ day) => (day <= "2026-12-07" ? 1000000 : day < "2026-12-17" ? 1400000 : 1300000);
  const dayOf = (/** @type {number} */ n) => new Date(n + 5.5 * 36e5).toISOString().slice(0, 10);
  const quote = (/** @type {string} */ k, /** @type {number} */ n) => {
    const last = dayOf(n) === "2026-12-17" ? 792 : 800;
    if (k === "NSE:ABC") return { instrument_token: 1001, last_price: last, ohlc: { open: 800, high: 801, low: 790, close: 800 }, volume: 1e6 };
    if (/FUT$/.test(k)) return { last_price: last + 2, ohlc: { close: 802 }, oi: oi(dayOf(n)), volume: 1e5 };
    return /(CE|PE)$/.test(k) ? { last_price: 12, ohlc: { close: 12 }, oi: oi(dayOf(n)) / 10, volume: 100 } : null;
  };
  const bars = (/** @type {number} */ tok, /** @type {string} */ iv) => (iv === "day" && tok === 9000 ? sessions("2026-12-07", "2026-12-16").map((d) => [`${d}T00:00:00+0530`, 800, 801, 799, 800, 1e5, oi(d)]) : []);
  const X = made(t, { at: "2026-12-07 11:00:00", instruments: [["ABC", 1001], NIFTY], futures, quote, bars, watchlist: ["ABC"] });
  await X.market.optionChain("ABC");
  X.clock.t = ist("2026-12-17 11:00:00");
  X.login();
  const c = /** @type {Any} */ (await X.market.optionChain("ABC"));
  assert.equal(c.future.oiChange, -100000, "positions were closed today; it was told as 300,000 added");
  assert.match(c.future.buildup.label || c.future.buildup, /unwinding/i);
  assert.deepEqual(c.freshWriting, { ce: null, pe: null }, "no option has a reading of the last session");
});

test("a weekly option is priced on its own expiry's forward: calls and puts of one strike have one volatility", async (t) => {
  const at = "2027-01-04 11:00:00";
  const exp = "2027-01-05";
  const now = ist(at);
  const T = yearsTo(exp, now);
  const S = 26000;
  const F = S * Math.exp(0.065 * T);
  const futures = () => {
    const r = ["9000,1,NIFTY27JANFUT,NIFTY,0,2027-01-25,0,0.05,65,FUT,NFO-FUT,NFO"];
    let k = 9001;
    for (let s = 25000; s <= 27000; s += 50) for (const y of ["CE", "PE"]) r.push(`${k++},1,NIFTY27W${s}${y},NIFTY,0,${exp},${s},0.05,65,${y},NFO-OPT,NFO`);
    return r;
  };
  const quote = (/** @type {string} */ k) => {
    if (k === "NSE:NIFTY 50") return { instrument_token: 256265, last_price: S, ohlc: { close: S } };
    if (/FUT$/.test(k)) return { last_price: S * Math.exp(0.065 * yearsTo("2027-01-25", now)), ohlc: { close: S }, oi: 1 };
    const m = k.match(/(\d{5})(CE|PE)$/);
    return m ? { last_price: /** @type {Any} */ (black76(/** @type {Any} */ (m[2]), F, Number(m[1]), T, 0.12)).price, ohlc: { close: 1 }, oi: 100, volume: 1 } : null;
  };
  const X = made(t, { at, instruments: [NIFTY], futures, quote });
  const c = /** @type {Any} */ (await X.market.optionChain("NIFTY 50"));
  const atm = c.rows.find((/** @type {Any} */ r) => r.atm);
  assert.deepEqual([c.expiry, Math.round(c.atmIv), Math.round(atm.ce.iv), Math.round(atm.pe.iv)], [exp, 12, 12, 12]);
  assert.ok(Math.abs(c.skew) < 0.5);
  // a wider chain is its own reading, not the one somebody else asked for a moment ago
  const wide = /** @type {Any} */ (await X.market.optionChain("NIFTY 50", { strikes: 18 }));
  assert.ok(wide.rows.length > c.rows.length);
});

test("on a Saturday the board and the screener name Friday, and nothing is called live", async (t) => {
  const days = sessions("2026-09-01", "2026-12-18");
  const px = (/** @type {number} */ tok, /** @type {number} */ i) => (tok === 256265 ? 26000 : 500) * (1 + 0.01 * Math.sin(i * 1.7));
  const bars = (/** @type {number} */ tok, /** @type {string} */ iv, /** @type {Any} */ from, /** @type {Any} */ to) =>
    iv === "day" ? days.filter((d) => d >= String(from).slice(0, 10) && d <= String(to).slice(0, 10)).map((d) => { const c = px(tok, days.indexOf(d)); return [`${d}T00:00:00+0530`, c, c * 1.005, c * 0.995, c, 1e6]; }) : [];
  const L = days.length - 1;
  /** @type {Record<string, number>} */ const TOK = { "NSE:NIFTY 50": 256265, "NSE:ABC": 1001, "NSE:NEW": 1002 };
  const quote = (/** @type {string} */ k) => {
    const tok = TOK[k];
    if (!tok) return null;
    const c = px(tok, L);
    return { instrument_token: tok, last_price: c, ohlc: { open: c, high: c * 1.005, low: c * 0.995, close: tok === 1002 ? 0 : px(tok, L - 1) }, volume: 1e6, average_price: c, last_trade_time: "2026-12-18 15:29:59" };
  };
  const X = made(t, { at: "2026-12-19 10:00:00", instruments: [["ABC", 1001], ["NEW", 1002], NIFTY], quote, bars });
  const kept = (/** @type {number} */ tok) => ({ n: "x", d: days[L], c: days.map((_, i) => px(tok, i)), to: 5 });
  X.market.universe.data = /** @type {Any} */ ({ version: 1, syncedAt: null, symbols: { ABC: kept(1001), NEW: kept(1002) } });
  const b = /** @type {Any} */ (await X.market.screenerBoard({}));
  const s = /** @type {Any} */ (await X.market.screenerRsi({ min: "0", max: "100" }));
  assert.deepEqual([b.session, s.session, s.live], ["2026-12-18", "2026-12-18", false]);
  assert.equal(b.breadth.advances + b.breadth.declines + b.breadth.unchanged, 1, "a stock with no previous close is not 'unchanged'");
});

test("the last minute's move ends now, not at the last trade", async (t) => {
  const X = made(t, { at: "2026-12-17 11:00:00", instruments: [["ABC", 1001], NIFTY] });
  const m = /** @type {Any} */ (X.market);
  await m.instruments();
  const at = X.clock.t;
  const tr = Array.from({ length: 91 }, (_, i) => [at - (90 - i) * 1000, i < 45 ? 100 : 98]);
  m.ticker = { isLive: () => true, recent: () => tr, get: () => ({ token: 1001, last: 98, at }), silent: () => false };
  assert.equal(m._micro("ABC").d60, -2);
  X.clock.t = at + 240000;
  assert.equal(m._micro("ABC").d60, 0, "the price has not moved for four minutes");
});

test("five minutes ago is five minutes ago in a stock that trades once in four", () => {
  const bars = Array.from({ length: 40 }, (_, i) => {
    const m = 555 + i * 4;
    const c = 100 - 0.05 * (i + 1);
    return { t: `2026-12-17T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`, o: c + 0.05, h: c + 0.06, l: c - 0.01, c, v: 100 };
  });
  const r = /** @type {Any} */ (fastRead(/** @type {Any} */ (bars), { last: 98 }));
  assert.equal(Math.round(r.m5Pct * 100) / 100, -0.1, "two bars back; five bars back were 20 minutes");
});

test("positions rolling to the next contract are not read as positions closed", () => {
  const rows = (/** @type {string} */ date) => Object.fromEntries(["AAA", "BBB"].map((s) => [s, { future: `${s}F`, date, close: 100, oi: 1000, prevDate: "x", prevClose: 99, prevOi: 900 }]));
  const ask = (/** @type {string} */ today, /** @type {string} */ before) => {
    const s = /** @type {Any} */ (new TradeSetup(/** @type {Any} */ ({ market: {}, docs: { read: (/** @type {Any} */ _k, /** @type {Any} */ d) => d, write() {} }, now: () => ist(`${today} 11:00:00`) })));
    const r = s._buildsOf({ at: `${today}T05:30:00.000Z`, expiry: "2026-12-29", rows: ["AAA", "BBB"].map((x) => ({ symbol: x, future: `${x}F`, last: 101, prevClose: 100, oi: 750 })) }, { rows: rows(before) });
    return [Boolean(r.live), Boolean(r.prev)];
  };
  assert.deepEqual(ask("2026-12-23", "2026-12-22"), [true, true]);
  assert.deepEqual(ask("2026-12-24", "2026-12-23"), [false, true], "two sessions before the expiry of the 29th");
  assert.deepEqual(ask("2026-12-29", "2026-12-28"), [false, false]);
  assert.deepEqual(ask("2026-12-30", "2026-12-29"), [true, false], "the new contract against its own last close");
});
