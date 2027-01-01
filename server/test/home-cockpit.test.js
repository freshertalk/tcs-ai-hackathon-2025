"use strict";
// 11 Dec 2026, the owner: "redesign /vdesk … which could be best for day trading". What the home page's "Trading now" reads from
// the server: the day's phases (the same table every stock's live call names its phase from), when the broker squares off, and
// the followed stocks that have a trade in play. Made-up figures only: no network, no account, no order.
const test = require("node:test");
const assert = require("node:assert/strict");
const { WatchBoard } = require("../watchboard");
const { phaseTable, sessionAt } = require("../market/intraday");
const { nextSession } = require("../market/next-session");
const { sessionFor } = require("../market/session");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600000;
const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);

test("the day's phases: in order, end to end, and the same phase the live call names at every minute", () => {
  for (const date of ["2026-07-30", "2026-11-12", "2026-12-11"]) {
    for (const cas of [true, false]) {
      const table = phaseTable(date, { cas });
      assert.deepEqual(table.map((p) => p.id), ["preopen", "opening", "morning", "midday", "afternoon", "late", "squareoff"]);
      assert.equal(table[0].from, "9:00 AM");
      assert.equal(table[table.length - 1].to, "3:30 PM");
      for (let i = 1; i < table.length; i += 1) assert.equal(table[i].fromMin, table[i - 1].toMin, "no gap and no overlap");
      // the square-off window starts at the broker's own time for that date
      assert.equal(table[table.length - 1].fromMin, sessionFor(date, { cas }).squareOffMin);
      // minute by minute, 8:50 AM to 3:40 PM: the table's phase is the one sessionAt() answers with
      for (let m = 530; m <= 940; m += 1) {
        const hm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const now = sessionAt(at(date, hm), { cas });
        const row = table.find((p) => m >= p.fromMin && m < p.toMin);
        assert.equal(row ? row.id : "closed", now.phase, `${date} ${hm} cas=${cas}`);
        if (row) assert.equal(row.label, now.label);
        if (row) assert.equal(row.entries, now.entries);
      }
    }
  }
  // the dates on which the broker's time changed
  assert.equal(phaseTable("2026-07-31")[6].from, "3:15 PM");
  assert.equal(phaseTable("2026-08-03")[6].from, "3:12 PM");
  assert.equal(phaseTable("2026-12-07")[6].from, "3:25 PM");
});

test("the next-session answer carries the plan of today and of the next trading day, as moments", () => {
  const cal = { isTradingDay: (/** @type {any} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), holidayName: () => "", known: () => true, sourceOf: () => "table" };
  const d = nextSession({ now: at("2026-12-11", "11:40"), calendar: cal });
  assert.equal(d.today.squareOffClock, "3:25 PM");
  assert.equal(d.today.squareOffAt, at("2026-12-11", "15:25"));
  assert.equal(surely(d.today.phases).length, 7);
  const now = surely(d.today.phases).find((p) => at("2026-12-11", "11:40") >= p.fromAt && at("2026-12-11", "11:40") < p.toAt);
  assert.equal(surely(now).id, "midday");
  assert.equal(surely(now).label, "Midday lull");
  assert.equal(surely(d.today.phases)[0].fromAt, d.today.preOpenAt);
  assert.equal(surely(d.today.phases)[1].fromAt, d.today.opensAt);
  assert.equal(surely(d.today.phases)[6].toAt, d.today.closesAt);
  // Friday: the next trading day is Monday, with its own plan
  assert.equal(d.next.date, "2026-12-14");
  assert.equal(d.next.phases[1].fromAt, at("2026-12-14", "09:15"));
  assert.equal(d.next.squareOffAt, at("2026-12-14", "15:25"));
  // a weekend day has no plan of its own
  const sat = nextSession({ now: at("2026-12-12", "11:40"), calendar: cal });
  assert.equal(sat.today.trading, false);
  assert.equal(sat.today.phases, undefined);
  assert.equal(sat.next.phases.length, 7);
});

const candles = (/** @type {number} */ n, /** @type {number} */ slope) => Array.from({ length: n }, (_, i) => ({ t: new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10), o: 100 + i * slope, h: 101 + i * slope, l: 99 + i * slope, c: 100 + i * slope, v: 1000 }));
const NOW = at("2026-12-11", "11:40");
const today = new Date(NOW + IST).toISOString().slice(0, 10);
const SYMS = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
const LIVE = {
  AAA: { available: true, state: "long", side: "long", headline: "LONG in play", score: 82, threshold: 60, plan: { side: "long", entry: 101, stop: 99.5, riskPct: 1.5, targets: [{ price: 103, label: "1" }] }, movement: { vwap: 100.4, rsi5: 61.2 } },
  BBB: { available: true, state: "short", side: "short", headline: "SHORT in play", score: -90, threshold: 60, plan: { side: "short", entry: 50, stop: 50.8, targets: [{ price: 49, label: "1" }] } },
  CCC: { available: true, state: "long", side: "long", headline: "LONG in play", score: 64, threshold: 60 },
  DDD: { available: true, state: "wait-long", side: "long", headline: "WAIT", score: 48, threshold: 60, triggers: { long: 201, short: 197 } },
  EEE: { available: true, state: "no-trade", side: "none", headline: "NO TRADE", score: 4, threshold: 60 },
  FFF: { available: false, reason: "Not enough bars yet." },
};
const market = (over = {}) => ({
  mode: () => "kite",
  watchlist: () => SYMS,
  instruments: async () => SYMS.map((s) => ({ s, n: `${s} Ltd` })),
  quotes: async (/** @type {{ map: (arg0: (s: any, i: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} */ list) => ({ quotes: Object.fromEntries(list.map((/** @type {any} */ s, /** @type {number} */ i) => [s, { last: 100 + i, prevClose: 100, open: 100, high: 102 + i, low: 99, volume: 5000, time: `${today} 11:39:58` }])) }),
  index: async () => null,
  daily: async (/** @type {string} */ s) => ({ candles: candles(400, s === "BBB" || s === "EEE" ? -0.12 : 0.2) }),
  verdict: async (/** @type {string | number} */ s) => ({ available: true, day: LIVE[/** @type {keyof typeof LIVE} */ (s)] }),
  derivatives: async () => [],
  _call: async (/** @type {(arg0: { quotes: () => Promise<{}>; }) => any} */ fn) => fn({ quotes: async () => ({}) }),
  ...over,
});

test("in play: the followed stocks with a live trade, the strongest first, then those waiting on a side; the plan rides along", async () => {
  /**
   * @type {any[]}
   */
  const asked = [];
  const wb = new WatchBoard(/** @type {any} */ ({ market: market({ verdict: async (/** @type {string | number} */ s) => (asked.push(s), { available: true, day: LIVE[/** @type {keyof typeof LIVE} */ (s)] }) }), now: () => NOW, casts: () => ({ rows: [{ symbol: "AAA", available: true, asOf: "x", h5: { pct: 0.2 }, h15: { pct: 0.5 } }] }) }));
  const v = await wb.inPlay({ limit: 6 });
  assert.equal(v.session, "live");
  assert.equal(v.followed, 6);
  assert.deepEqual(v.counts, { long: 2, short: 1, waitLong: 1, waitShort: 0, flat: 1, pending: 0 });
  // BBB stands 30 beyond what its call needs, AAA 22, CCC 4
  assert.deepEqual(v.inPlay.map((r) => r.symbol), ["BBB", "AAA", "CCC"]);
  assert.deepEqual(v.waiting.map((r) => r.symbol), ["DDD"]);
  const a = v.inPlay[1];
  assert.equal(a.name, "AAA Ltd");
  assert.deepEqual([a.last, a.changePct], [100, 0]);
  assert.deepEqual(surely(a.live).plan, { side: "long", entry: 101, stop: 99.5, riskPct: 1.5, target: 103, targetLabel: "1" });
  assert.deepEqual([surely(a.live).vwap, surely(a.live).rsi5], [100.4, 61]);
  assert.deepEqual(surely(a.cast).h15, { pct: 0.5 });
  assert.deepEqual(surely(v.waiting[0].live).triggers, { long: 201, short: 197 });
  // the daily reading beside it is the same one the Watchlist row carries
  const w = await wb.view({});
  for (const r of [...v.inPlay, ...v.waiting]) {
    const row = w.rows.find((x) => x.symbol === r.symbol);
    assert.equal(surely(r.daily).score, surely(surely(row).daily).score, r.symbol);
    assert.equal(surely(r.daily).label, surely(surely(row).daily).label, r.symbol);
    assert.deepEqual(r.live, surely(row).live, r.symbol);
  }
  // the two pages share one live call a stock: reading both asked the Desk once each
  assert.deepEqual([...asked].sort(), SYMS);
  // a limit is kept within 1–12
  assert.equal((await wb.inPlay({ limit: 1 })).inPlay.length, 1);
  assert.equal((await wb.inPlay({ limit: 99 })).inPlay.length, 3);
});

test("in play: the Desk's newer live call is the one shown", async () => {
  const day = { ...LIVE.DDD, state: "long", headline: "LONG in play", score: 77 };
  const clock = { ms: NOW };
  /**
   * @type {{ at: number; day: { state: string; headline: string; score: number; available: boolean; side: string; threshold: number; triggers: { long: number; short: number; }; }; } | null}
   */
  let desk = null;
  const wb = new WatchBoard(/** @type {any} */ ({ market: market({ liveDay: (/** @type {string} */ s) => (s === "DDD" ? desk : null) }), now: () => clock.ms }));
  assert.equal((await wb.inPlay({})).counts.waitLong, 1);
  // five seconds later the Desk makes its own call for DDD; a second after that the home page reads again
  desk = { at: NOW + 5000, day };
  clock.ms = NOW + 6000;
  const v = await wb.inPlay({});
  assert.ok(v.inPlay.some((r) => r.symbol === "DDD" && surely(r.live).score === 77));
  assert.equal(v.counts.waitLong, 0);
});

test("in play, outside the session: nothing is asked of the live call; the daily leaders for the session ahead are named", async () => {
  let asked = 0;
  const closed = market({
    verdict: async () => ((asked += 1), { available: true, day: LIVE.AAA }),
    // the last trade was yesterday: no stock has traded today
    quotes: async (/** @type {{ map: (arg0: (s: any) => any[]) => Iterable<readonly [PropertyKey, any]>; }} */ list) => ({ quotes: Object.fromEntries(list.map((/** @type {any} */ s) => [s, { last: 100, prevClose: 99, open: 100, high: 101, low: 99, volume: 5000, time: "2026-12-10 15:29:58" }])) }),
  });
  const wb = new WatchBoard(/** @type {any} */ ({ market: closed, now: () => at("2026-12-11", "08:10") }));
  const v = await wb.inPlay({ limit: 4 });
  assert.equal(asked, 0);
  assert.equal(v.session, "daily");
  assert.deepEqual([v.inPlay, v.waiting], [[], []]);
  assert.ok(v.leaders.bullish.length >= 1 && v.leaders.bullish.length <= 2);
  assert.ok(v.leaders.bullish.every((r) => surely(r.daily).score >= 20));
  assert.ok(v.leaders.bearish.every((r) => surely(r.daily).score <= -20));
  for (let i = 1; i < v.leaders.bullish.length; i += 1) assert.ok(surely(v.leaders.bullish[i - 1].daily).score >= surely(v.leaders.bullish[i].daily).score);
});

test("in play: a part that cannot be read is named, not fatal; an empty list answers at once", async () => {
  const wb = new WatchBoard(/** @type {any} */ ({ market: market({ quotes: async () => { throw new Error("Zerodha is not answering"); } }), now: () => NOW }));
  const v = await wb.inPlay({});
  assert.equal(v.failed.quotes, "Zerodha is not answering");
  assert.deepEqual(v.inPlay, []);
  const none = await new WatchBoard(/** @type {any} */ ({ market: market({ watchlist: () => [] }), now: () => NOW })).inPlay({});
  assert.deepEqual([none.session, none.followed, none.inPlay.length], ["none", 0, 0]);
});
