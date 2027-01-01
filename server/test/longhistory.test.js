"use strict";
// The long daily history: whole sessions only from the saved candles, a fill that asks Zerodha only for the stocks that
// are behind, and a clean stop when Zerodha is not connected.

const test = require("node:test");
const assert = require("node:assert/strict");
const { LongHistory, wholeDays } = require("../longhistory");
const { surely } = require("./helpers/surely");

const candle = (/** @type {string} */ t, c = 100) => ({ t, o: c, h: c + 1, l: c - 1, c, v: 10 });
const quiet = { log() {}, error() {} };

test("saved candles become whole sessions: a bar that may still be forming is left out, a broken row is skipped", () => {
  const candles = [candle("2026-12-02"), candle("2026-12-03"), candle("2026-12-04")];
  const evening = Date.parse("2026-12-04T13:00:00Z"); // 6:30 PM IST
  // fetched at 11:30 AM IST on the 4th: that day's bar was still forming
  assert.deepEqual(wholeDays({ candles, fetchedAt: "2026-12-04T06:00:00.000Z" }, evening).map((d) => d.date), ["2026-12-02", "2026-12-03"]);
  // fetched at 4:30 PM IST: whole
  assert.equal(wholeDays({ candles, fetchedAt: "2026-12-04T11:00:00.000Z" }, evening).length, 3);
  // read at noon on the 4th, whatever the file says
  assert.equal(wholeDays({ candles, fetchedAt: "2026-12-04T11:00:00.000Z" }, Date.parse("2026-12-04T06:30:00Z")).length, 2);
  const messy = [candle("2026-12-01"), candle("2026-12-01"), candle("2026-11-28"), { t: "2026-12-02", o: 1, h: 1, l: 1, c: 0, v: 1 }, { t: 5, c: 9 }, { t: "2026-12-03", c: 50 }];
  const d = wholeDays({ candles: messy, fetchedAt: "2026-12-03T12:00:00.000Z" }, evening);
  assert.deepEqual(d.map((x) => x.date), ["2026-12-01", "2026-12-03"]);
  assert.deepEqual(d[1], { date: "2026-12-03", o: 50, h: 50, l: 50, c: 50, v: 0 }); // missing fields fall back to the close
  assert.deepEqual(wholeDays(null, evening), []);
});

test("the fill asks only for the stocks that are behind, and the bench then reads the saved copy", async () => {
  const kept = new Map([["AAA", { candles: [candle("2026-12-02"), candle("2026-12-03")], fetchedAt: "2026-12-03T12:00:00.000Z" }]]);
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const asked = [];
  const market = {
    dailyKept: (/** @type {string} */ s) => kept.get(s) || null,
    daily: async (/** @type {string} */ s) => {
      asked.push(s);
      if (s === "BAD") throw new Error("no such stock");
      kept.set(s, { candles: [candle("2026-12-02"), candle("2026-12-03"), candle("2026-12-04")], fetchedAt: "2026-12-04T12:00:00.000Z" });
    },
  };
  const now = Date.parse("2026-12-04T13:00:00Z");
  const lh = new LongHistory(/** @type {any} */ ({ market, universe: () => ["AAA", "BBB", "BAD"], now: () => now, log: quiet, gapMs: 0 }));
  assert.deepEqual(lh.stale("2026-12-03"), ["BBB", "BAD"], "AAA reaches the last session");
  assert.deepEqual(lh.stale("2026-12-04"), ["AAA", "BBB", "BAD"]);
  assert.equal(lh.filledAt, null);
  const st = await lh.fill({ trigger: "test", lastSession: "2026-12-04" });
  assert.deepEqual(asked, ["AAA", "BBB", "BAD"]);
  assert.equal(st.kept, 2);
  assert.equal(st.to, "2026-12-04");
  assert.equal(surely(lh.job).failed, 1);
  assert.equal(lh.filledAt, now);
  assert.deepEqual(lh.stale("2026-12-04"), ["BAD"]);
  assert.equal(surely(lh.days("AAA")).length, 3);
  assert.equal(lh.days("ZZZ"), null);
  // nothing behind: nothing asked
  asked.length = 0;
  kept.set("BAD", surely(kept.get("AAA")));
  lh.last.delete("BAD");
  await lh.fill({ lastSession: "2026-12-04" });
  assert.deepEqual(asked, []);
});

test("without Zerodha the fill stops at once and says so", async () => {
  let calls = 0;
  const market = {
    dailyKept: () => null,
    daily: async () => {
      calls += 1;
      const e = new Error("Zerodha is not connected.");
      /** @type {any} */ (e).code = /** @type {any} */ ("not_connected");
      throw e;
    },
  };
  const lh = new LongHistory(/** @type {any} */ ({ market, universe: () => ["AAA", "BBB", "CCC"], log: quiet, gapMs: 0 }));
  await assert.rejects(() => lh.fill({ lastSession: "2026-12-04" }), /Zerodha is not connected/);
  assert.equal(calls, 1, "it does not go on asking");
  assert.equal(lh.running(), false);
  assert.equal(lh.filledAt, null);
  // a service that cannot read saved candles at all is simply empty
  const none = new LongHistory(/** @type {any} */ ({ market: {}, universe: () => ["AAA"], log: quiet }));
  assert.equal(none.days("AAA"), null);
  assert.equal(none.status().kept, 0);
});

test("for 500 stocks: what each saved copy reaches is remembered in one small record, so asking who is behind opens no file", async () => {
  const kept = new Map();
  let reads = 0;
  const asked = [];
  const market = {
    dailyKept: (/** @type {any} */ s) => {
      reads += 1;
      return kept.get(s) || null;
    },
    daily: async (/** @type {any} */ s) => {
      asked.push(s);
      kept.set(s, { candles: [candle("2026-12-03"), candle("2026-12-04")], fetchedAt: "2026-12-04T12:00:00.000Z" });
    },
  };
  const store = new Map();
  const docs = { read: (/** @type {any} */ n, f = null) => (store.has(n) ? JSON.parse(JSON.stringify(store.get(n))) : f), write: (/** @type {any} */ n, /** @type {any} */ v) => store.set(n, JSON.parse(JSON.stringify(v))) };
  const symbols = Array.from({ length: 300 }, (_, j) => `S${j}`);
  const now = Date.parse("2026-12-04T13:00:00Z");
  const make = () => new LongHistory(/** @type {any} */ ({ market, universe: () => symbols, max: 600, docs, index: "market/daily-500.json", name: "daily-500", now: () => now, log: quiet, gapMs: 0 }));
  const lh = make();
  assert.equal(lh.stale("2026-12-04").length, 300, "more than the 120 the NIFTY 100 copy stops at");
  assert.equal(reads, 0, "a stock never filled is behind: no file is opened to find that out");
  await lh.fill({ lastSession: "2026-12-04" });
  assert.equal(asked.length, 300);
  assert.equal(lh.status().kept, 300);
  assert.equal(lh.status().to, "2026-12-04");
  assert.equal(Object.keys(store.get("market/daily-500.json").stocks).length, 300);
  // after a restart the record answers
  reads = 0;
  const again = make();
  assert.deepEqual(again.stale("2026-12-04"), []);
  assert.equal(again.stale("2026-12-07").length, 300);
  assert.equal(again.status().kept, 300);
  assert.equal(reads, 0);
  // the NIFTY 100 copy is unchanged: no record, and its 120-stock limit
  const plain = new LongHistory(/** @type {any} */ ({ market, universe: () => symbols, now: () => now, log: quiet, gapMs: 0 }));
  assert.equal(plain.stale("2026-12-07").length, 120);
  assert.equal(store.size, 1);
});
