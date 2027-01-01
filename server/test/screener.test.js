"use strict";
// The NSE-wide screener: which instruments are in it, how a stored series is brought
// up to "now", and what RSI "at this moment" means.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { membersOf, calendarFrom, resolveSeries, rsiNow } = require("../market/universe");
const I = require("../market/indicators");

test("the universe: main-series NSE equities — other series, bonds and indices are left out", () => {
  const list = [
    { s: "INFY", n: "INFOSYS", t: 1, k: "EQ" },
    { s: "BAJAJ-AUTO", n: "BAJAJ AUTO", t: 2, k: "EQ" }, // a hyphen that is part of the name
    { s: "M&M", n: "MAHINDRA & MAHINDRA", t: 3, k: "EQ" },
    { s: "XYZ-BE", n: "XYZ LTD", t: 4, k: "EQ" }, // trade-to-trade series
    { s: "ABC-SM", n: "ABC SME", t: 5, k: "EQ" }, // SME
    { s: "738GS2027-GS", n: "GOI LOAN", t: 6, k: "EQ" }, // a gilt
    { s: "SGBAUG29-GB", n: "SOVEREIGN GOLD BOND", t: 7, k: "EQ" },
    { s: "NHAI-N1", n: "NHAI BOND", t: 8, k: "EQ" },
    { s: "NIFTY 50", n: "NIFTY 50", t: 9, k: "INDEX" },
    { s: "NIFTYBEES", n: "NIPPON INDIA ETF NIFTY BEES", t: 10, k: "EQ" },
    { s: "LIQUIDCASE", n: "ZERODHA LIQUID FUND", t: 11, k: "EQ" },
    { s: "GOLDIAM", n: "GOLDIAM INTERNATIONAL", t: 12, k: "EQ" }, // a company, not a gold fund
  ];
  const m = membersOf(list);
  assert.deepEqual(m.map((x) => x.s), ["INFY", "BAJAJ-AUTO", "M&M", "NIFTYBEES", "LIQUIDCASE", "GOLDIAM"]);
  assert.deepEqual(m.filter((x) => x.fund).map((x) => x.s), ["NIFTYBEES", "LIQUIDCASE"]);
});

const bars = (/** @type {any[]} */ closes, firstDay = 2) => closes.map((c, /** @type {number} */ i) => ({ t: `2026-11-${String(firstDay + i).padStart(2, "0")}`, c }));
// sessions 9, 10, 11 November done; the 12th is today
const nifty = bars([23800, 23900, 23950, 24100], 9);

test("the calendar: which session the quotes' previous close belongs to", () => {
  // during the session: the Nifty's previous close is the 11th's close; today's bar exists
  assert.deepEqual(calendarFrom(/** @type {any} */ (nifty), /** @type {any} */ ({ prevClose: 23950 }), "2026-11-12"), { d0: "2026-11-11", before: "2026-11-10", after: true, dates: ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"] });
  // before the open on the 12th: no bar for today yet, and the previous close is still the 11th's
  const morning = must(calendarFrom(/** @type {any} */ (nifty.slice(0, 3)), /** @type {any} */ ({ prevClose: 23950 }), "2026-11-12"));
  assert.equal(morning.d0, "2026-11-11");
  assert.equal(morning.after, false, "nothing has traded since: there is no new bar to add");
  // with no index quote it falls back to the bars: a bar dated today means yesterday is the last full session
  assert.equal(must(calendarFrom(/** @type {any} */ (nifty), /** @type {any} */ (null), "2026-11-12")).d0, "2026-11-11");
  assert.equal(must(calendarFrom(/** @type {any} */ (nifty.slice(0, 3)), /** @type {any} */ (null), "2026-11-14")).d0, "2026-11-11", "a weekend: the last bar is the last session");
  assert.equal(calendarFrom(/** @type {any} */ (nifty.slice(0, 1)), /** @type {any} */ (null), "2026-11-12"), null, "one bar is not a calendar");
});

const cal = calendarFrom(/** @type {any} */ (nifty), /** @type {any} */ ({ prevClose: 23950 }), "2026-11-12");
const live = (/** @type {number} */ last, /** @type {number} */ prevClose) => ({ last, prevClose, time: "2026-11-12 10:15:00" });

test("a stored series is brought to the previous close, then the live price is the newest bar", () => {
  // already complete through the 11th
  let r = resolveSeries(/** @type {any} */ ({ d: "2026-11-11", c: [98, 99, 100] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal));
  assert.deepEqual(r, { base: [98, 99, 100], live: true, rolled: false });
  // one session behind: the quote's previous close fills the gap — no download needed
  r = resolveSeries(/** @type {any} */ ({ d: "2026-11-10", c: [97, 98, 99] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal));
  assert.deepEqual(r, { base: [97, 98, 99, 100], live: true, rolled: true });
  // downloaded while today's bar was still forming: that half-made bar is dropped
  r = resolveSeries(/** @type {any} */ ({ d: "2026-11-12", c: [98, 99, 100, 100.6] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal));
  assert.deepEqual(r, { base: [98, 99, 100], live: true, rolled: false });
  // a stock that has not traded since the 11th contributes no new bar
  r = resolveSeries(/** @type {any} */ ({ d: "2026-11-11", c: [98, 99, 100] }), /** @type {any} */ ({ last: 100, prevClose: 100, time: "2026-11-11 15:29:58" }), /** @type {NonNullable<typeof cal>} */ (cal));
  assert.equal(r.live, false);
});

test("a series that no longer agrees with the exchange is refused, not used", () => {
  // a 1:1 bonus: every past price is halved on the exchange, but the stored ones are not
  assert.deepEqual(resolveSeries(/** @type {any} */ ({ d: "2026-11-11", c: [198, 199, 200] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal)), { stale: "rebased" });
  // the same, discovered while rolling forward: no stock moves 50% in a session
  assert.deepEqual(resolveSeries(/** @type {any} */ ({ d: "2026-11-10", c: [197, 198, 199] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal)), { stale: "rebased" });
  // an ordinary 5% day rolls forward normally
  assert.equal(resolveSeries(/** @type {any} */ ({ d: "2026-11-10", c: [97, 98, 99] }), /** @type {any} */ (live(105, 104)), /** @type {NonNullable<typeof cal>} */ (cal)).rolled, true);
  // several sessions behind: it needs a fresh download
  assert.deepEqual(resolveSeries(/** @type {any} */ ({ d: "2026-11-05", c: [97, 98, 99] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal)), { stale: "old" });
  assert.deepEqual(resolveSeries(/** @type {any} */ ({ d: "2026-11-10", c: [97, 98, 99] }), /** @type {any} */ ({ last: 101, prevClose: null }), /** @type {NonNullable<typeof cal>} */ (cal)), { stale: "no-previous-close" });
  assert.deepEqual(resolveSeries(/** @type {any} */ ({ d: "2026-11-11", c: [] }), /** @type {any} */ (live(101, 100)), /** @type {NonNullable<typeof cal>} */ (cal)), { stale: "empty" });
});

test("RSI now is Wilder's RSI with the live price as the last bar; RSI before is the previous close's", () => {
  let s = 7;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648), s / 2147483648);
  const base = [];
  let p = 100;
  for (let i = 0; i < 120; i += 1) base.push((p *= 1 + (rnd() - 0.5) * 0.04));
  const now = must(rsiNow(base, p * 1.03, true, 14));
  const full = I.rsi([...base, p * 1.03], 14);
  assert.equal(now.now, full[full.length - 1]);
  assert.equal(now.prev, I.rsi(base, 14)[base.length - 1]);
  assert.ok(now.now > /** @type {NonNullable<typeof now.prev>} */ (now.prev), "a 3% jump lifts the RSI");
  // nothing traded since the last close: the RSI is simply that close's
  const flat = must(rsiNow(base, p, false, 14));
  assert.equal(flat.now, I.rsi(base, 14)[base.length - 1]);
  assert.equal(flat.prev, null);
  // other periods, and too little history
  assert.notEqual(must(rsiNow(base, p, false, 7)).now, flat.now);
  assert.equal(rsiNow(base.slice(0, 10), p, true, 14), null);
  // an unbroken run of gains is 100, of losses 0
  assert.equal(must(rsiNow(Array.from({ length: 40 }, (_, i) => 100 + i), 141, true, 14)).now, 100);
  assert.equal(must(rsiNow(Array.from({ length: 40 }, (_, i) => 200 - i), 159, true, 14)).now, 0);
});

test("30 Dec 2026: the download keeps finished bars only, resumes by the session it should end on, and is done only when the stocks were read", async (t) => {
  const { Universe, lastFinished } = require("../market/universe");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const NH = require("../market/nse-holidays");
  const at = (/** @type {string} */ d, /** @type {string} */ hhmm) => Date.parse(`${d}T${hhmm}:00+05:30`);
  assert.equal(lastFinished(at("2026-12-30", "14:00")), "2026-12-29", "the session is running: yesterday's is the last finished one");
  assert.equal(lastFinished(at("2026-12-30", "16:05")), "2026-12-30");
  assert.equal(lastFinished(at("2026-12-27", "12:00")), "2026-12-24", "a Sunday after the Christmas holiday");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-uni-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const w = { now: at("2026-12-30", "14:00"), asked: 0, broken: new Set() };
  const members = Array.from({ length: 20 }, (_, i) => ({ s: `ST${i}`, n: `Stock ${i}`, t: 100 + i, k: "EQ" }));
  const market = {
    now: () => w.now,
    mode: () => "kite",
    instruments: async () => members,
    indexList: null,
    _call: async (/** @type {any} */ fn) =>
      fn({
        historical: async (/** @type {any} */ token, /** @type {any} */ _i, /** @type {any} */ _f, /** @type {any} */ to) => {
          w.asked += 1;
          if (w.broken.has(token)) throw new Error("no answer");
          const out = [];
          for (let d = new Date(to.getTime() + 19800000).toISOString().slice(0, 10); out.length < 40; d = NH.prevTradingDay(d)) if (NH.isTradingDay(d)) out.push({ t: d, o: 100, h: 101, l: 99, c: d === "2026-12-30" && w.now < at("2026-12-30", "15:30") ? 111 : 100, v: 1000 });
          return out.reverse();
        },
      }),
  };
  const run = async (/** @type {InstanceType<typeof Universe>} */ u) => {
    u.start();
    for (let i = 0; i < 200 && u.job.running; i += 1) await new Promise((r) => setTimeout(r, 5));
    return u.status();
  };
  const u = new Universe({ dir, market: /** @type {any} */ (market) });
  const n = membersOf(members).length;
  assert.ok(n >= 15, `${n} members`);
  // 2 PM: today's bar is still forming (111 at that moment) and is left out
  let st = await run(u);
  assert.deepEqual([st.symbols, st.through, st.wanted], [n, "2026-12-29", "2026-12-29"]);
  assert.ok(u.data.symbols.ST0.c.every((/** @type {number} */ c) => c === 100), "a midday price was stored as the day's close");
  assert.deepEqual([w.asked, st.last.read, st.last.unread], [n, n, 0]);
  await run(u);
  assert.equal(w.asked, n, "nothing is read twice");
  // 4:30 PM the same day: behind again, and read again (it was skipped: "downloaded earlier today")
  w.now = at("2026-12-30", "16:30");
  st = u.status();
  assert.ok(/** @type {NonNullable<typeof st.through>} */ (st.through) < st.wanted, "one session behind, so the duty is due");
  st = await run(u);
  assert.deepEqual([st.through, w.asked], ["2026-12-30", 2 * n]);
  const synced = st.syncedAt;
  // the next evening most stocks do not answer: it does not count as done, and the next run reads only what is missing
  w.now = at("2026-12-31", "16:30");
  members.forEach((m, i) => i % 4 && w.broken.add(m.t));
  st = await run(u);
  assert.equal(st.syncedAt, synced, "a run most stocks failed in used to count as a finished one");
  assert.match(st.last.error, /of \d+ stocks could not be read; it is tried again by itself/);
  assert.ok(/** @type {NonNullable<typeof st.through>} */ (st.through) < st.wanted);
  const left = st.last.unread;
  w.broken.clear();
  w.asked = 0;
  st = await run(u);
  assert.deepEqual([w.asked, st.through, st.last.unread, st.last.error], [left, "2026-12-31", 0, ""]);
});

test("1 Jan 2027: the custom scan reads the opening range last, for the most traded of those that passed the rest, and says how many it read", async (t) => {
  const { Universe } = require("../market/universe");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const NH = require("../market/nse-holidays");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-uni-scan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = Date.parse("2026-12-30T10:30:00+05:30");
  // the Nifty's daily bars up to yesterday, and its quote
  /** @type {string[]} */ const days = [];
  for (let d = "2026-12-29"; days.length < 45; d = NH.prevTradingDay(d)) days.push(d);
  days.reverse();
  const closes = Array.from({ length: 40 }, (_, i) => (i % 2 ? 101 : 100)); // ends at 101; an average daily move of about 1%
  /** @type {Record<string, any>} */ const quotes = { "NSE:NIFTY 50": { last: 26010, prevClose: 26000, time: "2026-12-30 10:29:58" } };
  /** @type {Record<string, any>} */ const symbols = {};
  /** @type {string[]} */ const asked = [];
  // 45 stocks above their VWAP, each more traded than the next; ST0 to ST9 are over their opening range, ST3's bars cannot be read
  for (let i = 0; i < 45; i += 1) {
    symbols[`ST${i}`] = { n: `Stock ${i}`, d: "2026-12-29", c: closes, to: 500 - i };
    quotes[`NSE:ST${i}`] = { last: 103, prevClose: 101, open: 101.5, high: 103.4, low: 101.2, avgPrice: 102.4, volume: 1e6, changePct: 1.98, time: "2026-12-30 10:29:58" };
  }
  symbols.QUIET = { n: "Below its VWAP", d: "2026-12-29", c: closes, to: 900 };
  quotes["NSE:QUIET"] = { ...quotes["NSE:ST0"], avgPrice: 104 };
  const market = {
    now: () => now,
    mode: () => "kite",
    indexList: null,
    daily: async () => ({ candles: [...days.map((d) => ({ t: d, c: 26000 })), { t: "2026-12-30", c: 26010 }] }), // with today's forming bar
    _call: async (/** @type {any} */ fn) => fn({ quotes: async (/** @type {string[]} */ keys) => Object.fromEntries(keys.filter((k) => quotes[k]).map((k) => [k, quotes[k]])) }),
    openingRangeOf: async (/** @type {string} */ s) => {
      asked.push(s);
      if (s === "ST3") throw new Error("no answer");
      return Number(s.slice(2)) < 10 ? { high: 102.5, low: 101.2 } : { high: 103.4, low: 101.2 };
    },
    scanExtras: () => ({ oi: { ST0: { kind: "long build-up" }, ST1: { kind: "short covering" } }, delivery: { ST0: { vsAvg: 1.6 }, ST1: { vsAvg: 1.1 } } }),
  };
  const u = new Universe({ dir, market: /** @type {any} */ (market) });
  u.data = /** @type {any} */ ({ version: 1, syncedAt: "2026-12-29T11:00:00.000Z", symbols });
  u._heal = () => {};
  const r = /** @type {any} */ (await u.customScan({ conditions: [{ type: "vwap", op: "above" }, { type: "orb", dir: "above" }] }));
  assert.equal(r.ready, true);
  assert.equal(r.live, true);
  // the 40 most traded of the 45 that are above their VWAP were read, in that order; QUIET never was
  assert.deepEqual(asked, Array.from({ length: 40 }, (_, i) => `ST${i}`));
  assert.deepEqual(r.openingRange, { read: 39, unread: 6 }, "five beyond the forty, and the one whose bars did not come");
  assert.deepEqual(r.rows.map((/** @type {any} */ x) => x.symbol), ["ST0", "ST1", "ST2", "ST4", "ST5", "ST6", "ST7", "ST8", "ST9"]);
  assert.deepEqual([r.rows[0].orHigh, r.rows[0].orLow, r.matched], [102.5, 101.2, 9]);
  // what the server already holds: the futures' build-up and the delivery; and the move from the stored closes
  asked.length = 0;
  const b = /** @type {any} */ (await u.customScan({ conditions: [{ type: "oi", kind: "long build-up" }, { type: "delivery", value: 1.3 }, { type: "move", op: "above", value: 0.8 }, { type: "range", value: 2 }] }));
  assert.deepEqual(b.rows.map((/** @type {any} */ x) => [x.symbol, x.build, x.delivery]), [["ST0", "long build-up", 1.6]]);
  assert.equal(b.openingRange, undefined);
  assert.deepEqual(asked, [], "no bars are read without the opening-range condition");
  const none = /** @type {any} */ (await u.customScan({ conditions: [{ type: "range", value: 2.5 }] }));
  assert.equal(none.matched, 0, "a range of 2.2% against a usual move of 1%: under 2.5 times");
});
