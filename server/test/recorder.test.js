"use strict";
// The market recorder: the readings (pure), recording a session by itself, carrying on after a restart, and learning what
// the order book and open interest add to the forecaster — out of sample, used only on proof.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const T = require("../market/tapeflow");
const { Recorder, MIN_EVIDENCE } = require("../recorder");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-rec-"));
const IST = 5.5 * 3600000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const STOCKS = Array.from({ length: 12 }, (_, i) => `STK${i}`);

/** A market stand-in: connected, one quote request answers for everything asked, with futures for every stock. */
function fakeMarket(/** @type {{ connected?: boolean, book?: (sym: string, calls: number) => number[], oi?: (sym: string, calls: number) => number }} */ { connected = true, book = () => [1000, 1000], oi = () => 5000 } = {}) {
  const m = harness({
    calls: 0,
    connected,
    mode: () => (m.connected ? "kite" : "none"),
    watchlist: () => ["STK0", "EXTRA"],
    derivatives: async () =>
      [...STOCKS, "EXTRA", "NIFTY", "BANKNIFTY"].flatMap((n) => [
        { s: `${n}26DECFUT`, n, e: "2026-12-29", y: "FUT" },
        { s: `${n}26NOVFUT`, n, e: "2026-11-26", y: "FUT" },
        { s: `${n}26NOV100CE`, n, e: "2026-11-26", y: "CE" },
      ]),
    _call: async (/** @type {any} */ fn) =>
      fn({
        quotes: async (/** @type {any} */ keys) => {
          m.calls += 1;
          m.lastKeys = keys;
          /** @type {Record<string, any>} */ const out = {};
          for (const k of keys) {
            const sym = k.split(":")[1];
            if (k.startsWith("NFO:"))
              out[k] = {
                last: 101,
                volume: 900,
                oi: oi(sym.replace("26NOVFUT", ""), m.calls),
              };
            else {
              const [b, s] = book(sym, m.calls);
              out[k] = {
                last: 100 + m.calls * 0.1,
                volume: 1000 * m.calls,
                avgPrice: 100,
                buyQty: b,
                sellQty: s,
              };
            }
          }
          return out;
        },
      }),
  });
  return m;
}

test("the readings: imbalance, its change, the market's own, and the four open-interest quadrants", () => {
  const day = T.emptyDay("2026-11-19", ["AAA", ...STOCKS]);
  for (let slot = 0; slot <= 30; slot += 1) {
    const eq = {
      AAA: {
        last: 100 + slot * 0.2,
        volume: slot * 100,
        avgPrice: 100,
        buyQty: 3000,
        sellQty: 1000,
      },
    };
    for (const s of STOCKS)
      /** @type {Record<string, unknown>} */ (eq)[s] = {
        last: 50,
        volume: 10,
        avgPrice: 50,
        buyQty: 1000,
        sellQty: 1000,
      };
    T.putSnapshot(day, slot, eq, { AAA: { last: 100.5 + slot * 0.2, volume: 5, oi: 10000 + slot * 20 } }, "x");
  }
  assert.equal(day.taken, 31);
  const mkt = T.marketImb(day);
  assert.ok(Math.abs(mkt[20] - 0.5 / 13) < 1e-9, "the market's imbalance is the average over the stocks read");
  const z = must(T.featuresAt(day, "AAA", 20, mkt));
  assert.equal(z[T.FLOW.indexOf("imb")], 0.5);
  assert.equal(z[T.FLOW.indexOf("dImb")], 0);
  assert.ok(z[T.FLOW.indexOf("imbRel")] > 0.4);
  assert.ok(z[T.FLOW.indexOf("oi15")] > 0, "open interest rose over fifteen minutes");
  assert.ok(z[T.FLOW.indexOf("build")] > 0 && z[T.FLOW.indexOf("cover")] === 0, "price up with open interest up is a long build-up");
  const d = must(T.describe(day, "AAA", 20, mkt));
  assert.equal(d.buyShare, 0.75);
  assert.equal(d.position, "long build-up");
  assert.equal(d.at, "09:35");
  // 30 Dec 2026: the screen gets the change that happened, not the model's clipped input
  assert.equal(d.oi15Pct, Math.round(((10400 - 10100) / 10100) * 10000) / 100);
  assert.equal(d.oiDayPct, 4);
  {
    // expiry week: the near month falls 6.4% in fifteen minutes and 30% on the day (it read −3% and −9%)
    const ex = T.emptyDay("2026-11-26", ["AAA", ...STOCKS]);
    for (let slot = 0; slot <= 30; slot += 1) T.putSnapshot(ex, slot, { AAA: { last: 100 - slot * 0.1, volume: slot * 100, avgPrice: 100, buyQty: 1000, sellQty: 3000 } }, { AAA: { last: 100 - slot * 0.1, volume: 5, oi: slot === 0 ? 10000000 : slot <= 15 ? 7480000 : 7000000 } }, "x");
    const e = must(T.describe(ex, "AAA", 30, T.marketImb(ex)));
    assert.deepEqual([e.oi15Pct, e.oiDayPct, e.position], [-6.42, -30, "long unwinding"]);
    assert.ok(Math.abs(must(T.featuresAt(ex, "AAA", 30, T.marketImb(ex)))[T.FLOW.indexOf("oi15")]) <= 3, "the model's input stays clipped");
    // before fifteen minutes have passed there is no 15-minute change to state
    assert.equal(must(T.describe(ex, "AAA", 10, T.marketImb(ex))).oi15Pct, null);
  }
  // a stock whose book was not read has no readings; one with no future has neutral open-interest readings
  assert.equal(T.featuresAt(day, "NOPE", 20, mkt), null);
  assert.equal(must(T.featuresAt(day, "STK1", 20, mkt))[T.FLOW.indexOf("oi15")], 0);
  // packed and unpacked it is the same day; the spreadsheet has one line per stock per minute read
  const back = must(T.unpackDay(JSON.parse(JSON.stringify(T.packDay(day)))));
  assert.deepEqual(back.cols.AAA.b.slice(0, 31), day.cols.AAA.b.slice(0, 31));
  assert.equal(back.taken, 31);
  const lines = T.dayCsv(day).trim().split("\n");
  assert.equal(lines.length, 1 + 13 * 31);
  assert.match(lines[1], /^2026-11-19,09:15,AAA,100,0,100,3000,1000,,100\.5,5,10000,,,,$/);
  assert.equal(T.slotOf(at("2026-11-19", "09:15")), 0);
  assert.equal(T.slotOf(at("2026-11-19", "15:30")), 375);
  assert.equal(T.slotOf(at("2026-11-19", "15:31")), -1);
});

test("it records by itself: one request a minute for every stock, future and index; saved, and carried on after a restart", async () => {
  const dir = tmp();
  const docs = new FileDocs(dir);
  const market = fakeMarket();
  let now = at("2026-11-19", "09:14");
  const mk = () =>
    new Recorder({
      market: /** @type {any} */ (market),
      docs,
      universe: () => STOCKS,
      now: () => now,
      log: /** @type {any} */ (quiet),
    });
  let rec = mk();
  await rec.tickOnce();
  assert.equal(market.calls, 0, "nothing is read before 9:15");
  assert.equal(rec.status().state, "closed");

  now = at("2026-11-19", "09:15") + 5000;
  await rec.tickOnce();
  await rec.tickOnce(); // the same minute is read once
  assert.equal(market.calls, 1);
  // 3 indices + 12 stocks + EXTRA from the watchlist, and a near-month future for all but India VIX
  assert.equal(market.lastKeys.filter((/** @type {string} */ k) => k.startsWith("NSE:")).length, 16);
  assert.ok(market.lastKeys.includes("NFO:STK326NOVFUT") && market.lastKeys.includes("NFO:NIFTY26NOVFUT") && !market.lastKeys.some((/** @type {string} */ k) => /DECFUT|CE$/.test(k)), "the nearest future, never a later one or an option");
  for (let i = 1; i <= 6; i += 1) {
    now = at("2026-11-19", "09:15") + i * 60000 + 5000;
    await rec.tickOnce();
  }
  const st = rec.status();
  assert.equal(st.state, "recording");
  assert.equal(must(st.today).taken, 7);
  assert.equal(must(st.today).stocks, 13);
  assert.equal(st.stored.sessions, 1, "saved to the shelf during the session");
  assert.equal((await docs.coldList("market_tape"))[0].id, "2026-11-19");

  // a restart in the middle of the session: the morning is read back, and recording carries on
  await rec.stop();
  rec = mk();
  now = at("2026-11-19", "09:25") + 5000;
  await rec.tickOnce();
  assert.equal(must(rec.status().today).taken, 8);
  assert.equal(must(rec.day).cols.STK0.p[0], 100.1, "the first minute is still there");
  assert.equal(must(rec.day).cols.STK0.oi[10], 5000);
  assert.equal(rec.tiltFor("STK0", at("2026-11-19", "09:25")), null, "the reading of 9:25:05 is the future of a bar that ended at 9:25:00");
  const flow = must(rec.tiltFor("STK0", at("2026-11-19", "09:26")));
  assert.equal(must(flow.read).buyShare, 0.5);
  assert.equal(flow.on, false, "nothing is used before it is proven");
  assert.equal(flow.tilts, null);

  // not connected during the session: it says so, and reads nothing
  market.connected = false;
  now = at("2026-11-19", "09:26") + 5000;
  const before = market.calls;
  await rec.tickOnce();
  assert.equal(market.calls, before);
  assert.equal(rec.status().state, "needs-zerodha");

  // after the close it stands by; the day is on the shelf and downloadable as a spreadsheet
  market.connected = true;
  now = at("2026-11-19", "15:40");
  await rec.tickOnce();
  assert.equal(rec.status().state, "closed");
  const csv = must(await rec.csv("2026-11-19"));
  assert.match(csv.split("\n")[0], /^date,time,symbol,price,day_volume,avg_price,buy_qty_waiting,sell_qty_waiting,future,future_price,future_volume,open_interest,spread_bps,best_level_imbalance,five_level_imbalance,weighted_mid_bps$/);
  assert.ok(csv.includes("2026-11-19,09:15,STK0,100.1,1000,100,1000,1000,STK026NOVFUT,101,900,5000,,,,"));
  assert.equal(await rec.csv("2026-11-18"), null);

  // a weekend: nothing is read even when connected
  now = at("2026-11-21", "10:00");
  const c2 = market.calls;
  await rec.tickOnce();
  assert.equal(market.calls, c2);
  assert.equal(rec.day, null);
  // the index is rebuilt from the shelf when it is lost
  docs.remove("market/tape-index.json");
  const fresh = mk();
  assert.equal(await fresh.reindex(), 1);
  assert.equal(fresh.status().stored.sessions, 1);
});

/**
 * Record whole sessions quickly: every stock's book leans one way in each half-hour, by a pattern the outcome will follow.
 * @param {InstanceType<typeof FileDocs>} docs
 * @param {string[]} dates
 * @param {any} lean
 */
async function recordDays(docs, dates, lean) {
  for (const date of dates) {
    const day = T.emptyDay(date, STOCKS);
    for (let slot = 0; slot < T.SLOTS; slot += 1) {
      /** @type {Record<string, any>} */ const eq = {};
      STOCKS.forEach((s, i) => {
        const l = lean(date, i, slot);
        /** @type {Record<string, unknown>} */ (eq)[s] = {
          last: 100,
          volume: slot,
          avgPrice: 100,
          buyQty: Math.round(1000 * (1 + l)),
          sellQty: Math.round(1000 * (1 - l)),
        };
      });
      T.putSnapshot(day, slot, eq, {}, new Date(at(date, "09:15") + slot * 60000).toISOString());
    }
    const packed = T.packDay(day);
    await docs.coldPut("market_tape", date, packed);
    const idx = docs.read("market/tape-index.json", null) || { days: {} };
    idx.days[date] = {
      date,
      symbols: STOCKS.length,
      futures: 0,
      taken: day.taken,
      bytes: packed.z.length,
      first: day.first,
      last: day.last,
    };
    docs.write("market/tape-index.json", idx);
  }
}

test("it learns what the order book adds — scored before it is learned, and used only once that is proven", async () => {
  const dir = tmp();
  const docs = new FileDocs(dir);
  const dates = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16", "2026-11-17"];
  const lean = (/** @type {string} */ date, /** @type {number} */ i, /** @type {number} */ slot) => Math.sin((Date.parse(date) / 86400000 + i * 7 + Math.floor(slot / 5)) * 1.7) * 0.6;
  await recordDays(docs, dates, lean);
  // the forecaster stand-in: its call is always 0, and what really happened follows the book's lean (plus noise it cannot know)
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648 - 0.5;
  };
  const horizon = {
    to: "2026-11-13",
    storedTo() {
      return this.to;
    },
    /**
     * @param {any} ds
     * @param {any} each
     */
    async replay(ds, each) {
      let n = 0;
      for (const date of ds) {
        STOCKS.forEach((s, i) => {
          const rows = [];
          // many rows a bar, so the test reaches the evidence the recorder asks for without a hundred stocks
          for (let rep = 0; rep < 40; rep += 1) {
            for (let bar = 1; bar < 70; bar += 1) {
              const t = at(date, "09:15") + bar * 5 * 60000;
              const l = lean(date, i, bar * 5 + 4); // the book of the bar's last minute; the one after its end is never asked
              const y = new Float64Array(11).fill(0);
              for (let k = 0; k < 5; k += 1) y[k] = 0.4 * l + rnd();
              rows.push({ t, s: bar, y, p: new Float64Array(11) });
            }
          }
          n += rows.length;
          each(s, date, rows);
        });
      }
      return n;
    },
  };
  /**
   * @type {string[][]}
   */
  const wrote = [];
  /**
   * @type {any}
   */
  const costed = [];
  const rec = new Recorder({
    market: /** @type {any} */ (fakeMarket({ connected: false })),
    docs,
    universe: () => STOCKS,
    horizon: /** @type {any} */ (horizon),
    playbook: /** @type {any} */ ({ setSection: (/** @type {any} */ h, /** @type {any} */ b) => (wrote.push([h, b])) }),
    now: () => at("2026-11-18", "18:00"),
    log: /** @type {any} */ (quiet),
    costs: /** @type {any} */ ({ useSpreads: (/** @type {any} */ book) => costed.push(book), spreadBook: () => costed[costed.length - 1] || {} }),
  });
  assert.deepEqual(rec.pendingDates(), ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"], "only the sessions the price history covers");
  assert.equal(rec.behind(), 4);
  const r = await rec.learn({ trigger: "test" });
  assert.equal(/** @type {Extract<typeof r, { days: unknown }>} */ (r).days, 4);
  let st = rec.status().learner;
  assert.equal(st.days, 4);
  assert.equal(st.lastDate, "2026-11-13");
  assert.ok(st.evidence >= MIN_EVIDENCE, `enough forecasts were scored out of sample (${st.evidence})`);
  assert.ok(/** @type {NonNullable<typeof st.gain15>} */ (st.gain15) > 0.01, `the lean explained part of the miss on sessions the weights had not seen (${st.gain15})`);
  assert.equal(st.on, true);
  assert.ok(st.drivers.length && st.drivers.some((d) => /waiting to buy|leaned to buyers/.test(d.text)));
  assert.match(st.lessons.join(" "), /IN USE/);
  // 31 Dec 2026: the same pass keeps each stock's spread and the pre-open auction (market/tapestudy.js). These sessions were recorded
  // with neither, and say so; the costs are handed the spreads (none yet) when the record is first read and again when it is saved
  assert.deepEqual([st.study.spread.sessions, st.study.spread.stocks, st.study.preopen.sessions, /** @type {{ m15: { word: string } }} */ (/** @type {unknown} */ (st.study.preopen)).m15.word], [0, 0, 0, "too early"]);
  assert.match(st.lessons.join(" "), /Spreads: 0 of 3 recorded sessions carry the bid-ask spread.*Pre-open auction: the pre-open auction's lean is being measured \(0 of 20 sessions\)/);
  assert.deepEqual(costed, [{}, {}]);
  assert.deepEqual(Object.keys(rec.study()), ["at", "learned", "readings", "inUse", "gain15", "spread", "preopen"]);
  assert.deepEqual([rec.study().learned, rec.study().readings, rec.study().inUse, /** @type {{ widest?: unknown }} */ (rec.study().spread).widest, rec.study().spread.costed], [4, 13, true, undefined, 0]);
  assert.equal(docs.items("tape_learning").length, 1);
  assert.match(wrote[0][0], /order book and open interest/);
  assert.equal(rec.behind(), 0);

  // live: the same lean now moves the forecast a little, the same way; nothing changes for a stock it did not read
  const m = rec.model();
  const vec = (/** @type {any[]} */ a) => Float64Array.from({ length: T.FLOW.length }, (_, i) => a[i] || 0); // the readings not named are 0
  const up = must(T.tiltsOf(m.W, vec([0.6, 0, 0.6, 0.6])));
  const down = must(T.tiltsOf(m.W, vec([-0.6, 0, -0.6, -0.6])));
  assert.ok(up[2] > 0.05 && down[2] < -0.05 && up[2] <= 0.5, "a correction, held small");

  // the next sessions arrive, and this time the book says nothing about the outcome: the evidence fades and it goes out of use
  horizon.to = "2026-11-17";
  const noise = {
    ...horizon,
    replay: async (/** @type {any} */ ds, /** @type {any} */ each) =>
      horizon.replay(ds, (/** @type {any} */ s, /** @type {any} */ d, /** @type {any[]} */ rows) =>
        each(
          s,
          d,
          rows.map((row) => ({ ...row, y: row.y.map(() => rnd() * 3) })),
        ),
      ),
  };
  rec.horizon = /** @type {any} */ (noise);
  // unrelated outcomes, several times the weight of what was learned, by learning those sessions again and again
  for (let i = 0; i < 3 && rec.model().on; i += 1) {
    const mm = rec.model();
    mm.lastDate = "2026-11-13";
    rec._saveModel(mm);
    await rec.learn({ trigger: "test" });
  }
  st = rec.status().learner;
  assert.ok(/** @type {NonNullable<typeof st.gain15>} */ (st.gain15) < 0.01, "the gain shrank once the readings stopped helping");
});

test("too little recorded, or no forecaster: nothing is learned and nothing is claimed", async () => {
  const docs = new FileDocs(tmp());
  const day = T.emptyDay("2026-11-12", STOCKS);
  T.putSnapshot(day, 3, Object.fromEntries(STOCKS.map((s) => [s, { last: 10, volume: 1, avgPrice: 10, buyQty: 5, sellQty: 5 }])), {}, "x");
  await docs.coldPut("market_tape", "2026-11-12", T.packDay(day));
  docs.write("market/tape-index.json", {
    days: {
      "2026-11-12": {
        date: "2026-11-12",
        symbols: 12,
        futures: 0,
        taken: 1,
        bytes: 10,
      },
    },
  });
  const none = new Recorder({
    market: /** @type {any} */ (fakeMarket()),
    docs,
    universe: () => STOCKS,
    now: () => at("2026-11-13", "18:00"),
    log: /** @type {any} */ (quiet),
  });
  assert.deepEqual(none.pendingDates(), []);
  assert.equal(none.status().learner.available, false);
  let asked = 0;
  const rec = new Recorder({
    market: /** @type {any} */ (fakeMarket()),
    docs,
    universe: () => STOCKS,
    horizon: /** @type {any} */ ({
      storedTo: () => "2026-11-12",
      replay: async () => {
        asked += 1;
        return 0;
      },
    }),
    now: () => at("2026-11-13", "18:00"),
    log: /** @type {any} */ (quiet),
  });
  const r = await rec.learn();
  assert.equal(/** @type {Extract<typeof r, { days: unknown }>} */ (r).days, 0);
  assert.equal(asked, 0, "a session with one minute read is passed over without asking the forecaster");
  const l = rec.status().learner;
  assert.deepEqual(l.skipped, ["2026-11-12"]);
  assert.equal(l.on, false);
  assert.match(l.lessons.join(" "), /Too few recorded forecasts/);
  assert.equal(rec.behind(), 0, "and it is not tried again for ever");

  // the forecaster has no model just now (a first start, or it is retraining): recorded sessions WAIT — none is passed over
  const docs2 = new FileDocs(tmp());
  await recordDays(docs2, ["2026-11-12"], () => 0.2);
  let ready = false;
  const waits = new Recorder({
    market: /** @type {any} */ (fakeMarket()),
    docs: docs2,
    universe: () => STOCKS,
    horizon: /** @type {any} */ ({
      ready: () => ready,
      storedTo: () => "2026-11-12",
      replay: async () => assert.fail("not asked while it has no model"),
    }),
    now: () => at("2026-11-13", "18:00"),
    log: /** @type {any} */ (quiet),
  });
  assert.deepEqual(waits.pendingDates(), []);
  assert.equal(/** @type {{ days: number }} */ (await waits.learn()).days, 0);
  assert.equal(waits.model().lastDate, "", "nothing was marked as done");
  ready = true;
  assert.deepEqual(waits.pendingDates(), ["2026-11-12"], "it is learned as soon as the forecaster can make a call again");
});

/* ------------------------------------------------------------------- 30 Dec 2026: what is recorded, and when it was true */

const DEPTH = { b: [[100, 300, 4], [99.95, 100, 2], [99.9, 100, 1], [99.85, 100, 1], [99.8, 400, 3]], a: [[100.1, 100, 2], [100.15, 100, 1], [100.2, 50, 1], [100.25, 50, 1], [100.3, 200, 2]] };

test("the five best levels: spread, both imbalances and the weighted middle, kept small and read back; an older day still opens", () => {
  const b = must(T.bookOf(DEPTH));
  assert.ok(Math.abs(/** @type {NonNullable<typeof b.sp>} */ (b.sp) - (0.1 / 100.05) * 1e4) < 1e-9);
  assert.equal(b.i1, 0.5);
  assert.ok(Math.abs(b.i5 - (1000 - 500) / 1500) < 1e-12);
  // the average bid is 99.89 (1000 shares), the average offer 100.215 (500): the middle, weighted by the other side's quantity
  assert.ok(Math.abs(/** @type {NonNullable<typeof b.wm>} */ (b.wm) - (((99.89 * 500 + 100.215 * 1000) / 1500 - 100.05) / 100.05) * 1e4) < 1e-6);
  assert.equal(T.bookOf(/** @type {any} */ (null)), null);
  assert.equal(T.bookOf({ b: [[0, 0, 0]], a: [] }), null, "an index has no book");
  assert.deepEqual(T.bookOf({ b: [[100, 10, 1]], a: [] }), { sp: null, i1: 1, i5: 1, wm: null }, "at the upper band there is no offer");

  const day = T.emptyDay("2026-12-30", ["AAA", "IDX"]);
  for (let slot = 0; slot < 10; slot += 1) if (slot !== 4) T.putSnapshot(day, slot, { AAA: { last: 100.05 + slot * 0.05, volume: 1000 * slot, avgPrice: 100, buyQty: 5, sellQty: 5, depth: DEPTH }, IDX: /** @type {any} */ ({ last: 26000.15 }) }, { AAA: { last: 100.4, volume: 7, oi: 5000 - slot } }, "x", 7);
  assert.equal(day.cols.IDX.sp, undefined, "nothing is kept for what has no book");
  const rec = JSON.parse(JSON.stringify(T.packDay(day, { upTo: 9 })));
  assert.deepEqual(rec.gaps, { n: 1, of: 10, spans: [["09:19", "09:19"]], failed: 0 });
  const back = must(T.unpackDay(rec));
  assert.deepEqual(back.cols, day.cols, "to the paisa and the share, the missing minute still missing");
  assert.deepEqual(T.bookAt(back.cols.AAA, 9), { spreadBps: 10, imb1: 0.5, imb5: 0.33, midBps: 5.7 });
  assert.match(T.dayCsv(back).split("\n")[1], /,10,0\.5,0\.33,5\.7$/);
  // a day as it was stored before: no book, no seconds, plain numbers in every column
  const { sp, i1, i5, wm, ...plain } = day.cols.AAA;
  const old = must(T.unpackDay(/** @type {any} */ ({ date: "2026-12-29", version: 1, symbols: ["AAA"], fut: {}, taken: 9, z: zlib.gzipSync(Buffer.from(JSON.stringify({ cols: { AAA: plain }, slotsTaken: day.slotsTaken }))).toString("base64") })));
  assert.deepEqual(old.cols.AAA, plain);
  assert.deepEqual(T.bookAt(old.cols.AAA, 9), { spreadBps: null, imb1: null, imb5: null, midBps: null });
  // 31 Dec 2026: the three readings of the best five prices are learned from, beside the ten; a day without them gives 0 for each
  const three = (/** @type {any} */ d) => ["top", "five", "lean"].map((f) => must(T.featuresAt(d, "AAA", 9, null))[T.FLOW.indexOf(f)]);
  assert.equal(T.FLOW.length, 13);
  assert.deepEqual(three(back), [0.5, 0.33, 2.85], "the quantity-weighted middle in steps of 2 basis points");
  assert.deepEqual(three(old), [0, 0, 0]);
  assert.equal(T.readBefore(old, at("2026-12-29", "09:20")), 4);
  assert.deepEqual(T.auctionOf(old, "AAA"), []);
});

test("a bar never sees a reading taken after its end", () => {
  const day = T.emptyDay("2026-12-30", ["AAA"]);
  T.putSnapshot(day, 5, { AAA: /** @type {any} */ ({ last: 1 }) }, {}, "x", 8);
  assert.equal(T.readBefore(day, at("2026-12-30", "09:20")), 4, "9:20:08 is the future of the bar that ended at 9:20:00");
  assert.equal(T.readBefore(day, at("2026-12-30", "09:20") + 20000), 5, "at 9:20:20 it has been read");
  assert.equal(T.readBefore(day, at("2026-12-30", "09:20") + 5000), 4);
  assert.equal(T.readBefore(day, at("2026-12-30", "15:30")), 374);
  assert.equal(T.readBefore(day, at("2026-12-30", "09:15")), -1);
});

test("a minute that fails is asked for again, three times at most; a late answer belongs to the minute it came in; the gaps are kept", async () => {
  const docs = new FileDocs(tmp());
  const market = fakeMarket();
  let now = at("2026-11-19", "09:15") + 2000;
  let fail = false;
  let wait = 0;
  let asked = 0;
  const real = market._call;
  market._call = async (fn) => {
    asked += 1;
    now += wait;
    if (fail) throw new Error("Zerodha is not answering");
    return real(fn);
  };
  const rec = new Recorder({ market: /** @type {any} */ (market), docs, universe: () => STOCKS, now: () => now, log: /** @type {any} */ (quiet) });
  await rec.tickOnce();
  assert.equal(must(rec.day).sec[0], 2);
  now = at("2026-11-19", "09:16") + 2000;
  fail = true;
  await rec.tickOnce();
  assert.equal(must(rec.day).slotsTaken[1], 0);
  now += 10000;
  fail = false;
  await rec.tickOnce();
  assert.equal(must(rec.day).slotsTaken[1], 1, "read in the same minute after all");
  // two minutes that never answer: three requests each, no more
  fail = true;
  asked = 0;
  for (let i = 0; i < 12; i += 1) {
    now = at("2026-11-19", "09:17") + i * 10000 + 1000;
    await rec.tickOnce();
  }
  assert.equal(asked, 6);
  // asked at 9:19:50, answered at 9:20:15
  fail = false;
  wait = 25000;
  now = at("2026-11-19", "09:19") + 50000;
  await rec.tickOnce();
  assert.equal(must(rec.day).slotsTaken[4], 0);
  assert.equal(must(rec.day).slotsTaken[5], 1);
  assert.equal(must(rec.day).sec[5], 15);
  wait = 0;
  asked = 0;
  now = at("2026-11-19", "09:20") + 20000;
  await rec.tickOnce();
  assert.equal(asked, 0, "9:20 has its reading");
  assert.deepEqual(must(rec.status().today).missed, [["09:17", "09:19"]]);
  assert.equal(must(rec.status().today).failed, 7);
  await rec.stop();
  const kept = await docs.coldGet("market_tape", "2026-11-19");
  assert.deepEqual(kept.gaps, { n: 3, of: 6, spans: [["09:17", "09:19"]], failed: 7 });
  assert.equal(rec.status().days[0].missed, 3);
});

test("the pre-open and the closing auction are read a few times, the futures list again when it failed", async () => {
  const docs = new FileDocs(tmp());
  const market = fakeMarket();
  const D = "2026-12-30"; // the closing auction from 3:31 PM: the rules since 7 December 2026
  const list = market.derivatives;
  let refused = 1;
  market.derivatives = async () => {
    if (refused-- > 0) throw new Error("busy");
    return (await list()).map((c) => ({ ...c, e: "2027-01-28" }));
  };
  let now = at(D, "08:59");
  const mk = () => new Recorder({ market: /** @type {any} */ (market), docs, universe: () => STOCKS, now: () => now, log: /** @type {any} */ (quiet) });
  let rec = mk();
  const walk = async (/** @type {string} */ from, /** @type {string} */ to) => {
    for (now = at(D, from) + 1000; now < at(D, to); now += 10000) await rec.tickOnce();
  };
  await walk("08:59", "09:15");
  assert.equal(market.calls, 5, "9:01, 9:03, 9:05, 9:07 and 9:08");
  assert.ok(market.lastKeys.every((/** @type {string} */ k) => k.startsWith("NSE:")));
  assert.equal(must(rec.status().today).taken, 0);
  await rec.stop();
  rec = mk(); // a restart at 9:15 keeps the pre-open
  await walk("09:15", "09:17");
  assert.equal(must(rec.day).taken, 2);
  assert.ok(Object.keys(must(rec.day).fut).length > 10, "the futures came on the second asking");
  market.calls = 100;
  await walk("15:29", "15:45");
  assert.equal(market.calls, 100 + 2 + 5, "15:29, 15:30, and five of the closing auction");
  assert.deepEqual(must(rec.status().today).auctions, ["09:01", "09:03", "09:05", "09:07", "09:08", "15:31", "15:33", "15:35", "15:37", "15:40"]);
  const kept = T.unpackDay(await docs.coldGet("market_tape", D));
  assert.equal(T.auctionOf(/** @type {NonNullable<typeof kept>} */ (kept), "STK0").length, 5);
  assert.equal(T.auctionOf(/** @type {NonNullable<typeof kept>} */ (kept), "STK0")[0].p, 100.1);
  assert.deepEqual(T.auctionOf(/** @type {NonNullable<typeof kept>} */ (kept), "STK0", "post").map((x) => x.min), [931, 933, 935, 937, 940]);
  const csv = T.dayCsv(/** @type {NonNullable<typeof kept>} */ (kept)).split("\n").filter((l) => l.includes(",STK0,"));
  assert.match(csv[0], /,09:01,STK0,/);
  assert.match(csv[csv.length - 1], /,15:40,STK0,/);
  assert.deepEqual(T.auctionMinutes("2026-10-01").post, [], "the August rules held the auction inside the session's hours");
});

test("evidence gathered with readings from after the bar is not kept: every recorded session is learned again", () => {
  const docs = new FileDocs(tmp());
  docs.write("market/flow-model.json", { version: 1, W: [[1]], on: true, lastDate: "2026-12-29", evidence: { n: 99999, se0: [1, 1, 1, 1, 1], se1: [0, 0, 0, 0, 0] } });
  const rec = new Recorder({ market: /** @type {any} */ (fakeMarket()), docs, universe: () => STOCKS, now: () => at("2026-12-30", "18:00"), log: /** @type {any} */ (quiet) });
  assert.equal(rec.model().on, false);
  assert.equal(rec.model().lastDate, "");
});
