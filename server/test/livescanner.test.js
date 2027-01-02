"use strict";
// The live scanner service (server/scanner.js): the feed, the buffer filled from history, the reading,
// the ranking, the record, the AI on need (and what it may not do), sharing and pushing. A fake market,
// a fake ticker and a fake AI: no network, no order.

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Scanner } = require("../scanner");
const S = require("../market/scan");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const DATES = ["2026-11-12", "2026-11-13", "2026-11-16"];

/**
 * @param {number} dir
 * @param {number} start
 */
function bars(dir, start) {
  const out = [];
  let p = start;
  for (const d of DATES) {
    for (let m = 555; m < 930; m += 5) {
      const t = `${d}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+0530`;
      /** @type {number} */ const o = p;
      /** @type {number} */ const c = p + dir * 0.6 * [1.8, -0.7, 1.5, -0.6][out.length % 4];
      out.push({ t, o, h: Math.max(o, c) + 0.4, l: Math.min(o, c) - 0.4, c, v: 10000 });
      p = c;
    }
  }
  return out;
}
const dailyRows = (/** @type {number} */ step) => Array.from({ length: 80 }, (_, i) => {
  const d = new Date(Date.parse("2026-07-01T00:00:00Z") + i * 86400000).toISOString().slice(0, 10);
  const c = 1000 + i * step;
  return { t: d, o: c, h: c + 14, l: c - 15, c, v: 2000000 };
});

function rig({ now = at("2026-11-16", "10:32"), connected = true } = {}) {
  let clock = now;
  const ticker = /** @type {any} */ (new EventEmitter());
  ticker.held = new Map();
  ticker.subscribe = (/** @type {any[]} */ toks) => toks.forEach((/** @type {any} */ t) => ticker.held.set(t, (ticker.held.get(t) || 0) + 1));
  ticker.unsubscribe = (/** @type {any[]} */ toks) => toks.forEach((/** @type {any} */ t) => ticker.held.set(t, (ticker.held.get(t) || 0) - 1));
  const TOK = { UPCO: 11, DNCO: 22, FLATCO: 33 };
  const series = { 11: bars(1, 1000), 22: bars(-1, 1300), 33: bars(0, 500), 256265: bars(0.2, 24000) };
  const market = /** @type {any} */ ({
    connected,
    ticker,
    historyCalls: 0,
    mode: () => "kite",
    kiteState() {
      return { connected: this.connected };
    },
    instruments: async () => ({}),
    _token: (/** @type {string | number} */ s) => TOK[/** @type {keyof typeof TOK} */ (s)] || null,
    /**
     * @param {(arg0: { historical: (token: any) => Promise<any>; }) => any} fn
     */
    async _call(fn) {
      return fn({
        historical: async (/** @type {string | number} */ token) => {
          market.historyCalls += 1;
          return series[/** @type {keyof typeof series} */ (token)].filter((/** @type {{ t: string; }} */ b) => Date.parse(b.t.replace(/(\d{2})(\d{2})$/, "$1:$2")) <= clock);
        },
      });
    },
    daily: async (/** @type {string} */ s) => ({ candles: dailyRows(s === "DNCO" ? -2 : s === "UPCO" ? 2 : 0) }),
  });
  const docs = { m: new Map(), /**
     * @param {string} k
     * @param {null} d
     */
 /**
     * @param {string} k
     * @param {null} d
     */
 read(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, /**
     * @param {string} k
     * @param {{ days?: { date: any; n: number; net: number; }[]; date?: string; record?: { date: string; calls: { side: any; outcome: any; moveR: any; at: number; entry: number; stop: number; t1: number; score: number; }[]; leans: never[]; leanStats: {}; }; sessions?: { date: string; rule: string; calls: number; targets: number; stops: number; timedOut: number; lean: {}; }[] | { date: string; rule: string; calls: number; targets: number; stops: number; timedOut: number; lean: { strong: { n: number; right: number; wrong: number; }; weak: { n: number; right: number; wrong: number; }; }; net: { n: number; net: number; by: { "score:75+": { n: number; net: number; }; "score:60-74": { n: number; net: number; }; "score:under 60": { n: number; net: number; }; }; }; }[]; }} v
     */
 /**
  * @param {string} k
  * @param {{ days?: { date: any; n: number; net: number; }[]; date?: string; record?: { date: string; calls: any[]; leans: never[]; leanStats: {}; }; sessions?: { date: string; rule: string; calls: number; targets: number; stops: number; timedOut: number; lean: {}; }[] | { date: string; rule: string; calls: number; targets: number; stops: number; timedOut: number; lean: { strong: { n: number; right: number; wrong: number; }; weak: { n: number; right: number; wrong: number; }; }; net: { n: number; net: number; by: { "score:75+": { n: number; net: number; }; "score:60-74": { n: number; net: number; }; "score:under 60": { n: number; net: number; }; }; }; }[]; }} v
  */
 write(k, v) { this.m.set(k, JSON.stringify(v)); } };
  /**
   * @type {any[]}
   */
  const shared = [];
  /**
   * @type {any[]}
   */
  const reviews = [];
  const ai = {
    shared: { publish: (/** @type {any} */ x) => shared.push(x) },
    scanAi: {
      ready: () => true,
      review: async (/** @type {any} */ input) => {
        reviews.push(input);
        return {
          by: "Fake model",
          summary: "Two clean trends.",
          marketView: "Quiet.",
          picks: [
            { symbol: "NOTONLIST", keep: true, thesis: "made up", risk: "", confidence: "high" }, // not a candidate: ignored
            { symbol: "DNCO", keep: true, thesis: "Below VWAP with sellers in the book.", risk: "A reclaim of VWAP.", confidence: "medium" },
            { symbol: "UPCO", keep: false, thesis: "Stretched into yesterday's high.", risk: "", confidence: "low" },
          ],
        };
      },
    },
  };
  const sc = new Scanner(/** @type {any} */ ({ market, ai, docs, now: () => clock, log: { log() {}, error() {} }, universe: ["UPCO", "DNCO", "FLATCO"] }));
  const last = (/** @type {number} */ tok) => surely(series[/** @type {keyof typeof series} */ (tok)].filter((/** @type {{ t: string; }} */ b) => Date.parse(b.t.replace(/(\d{2})(\d{2})$/, "$1:$2")) <= clock).pop()).c;
  const tickAll = () => {
    const mk = (/** @type {number} */ token, /** @type {number} */ side) => {
      const l = last(token);
      return /** @type {any} */ ({ token, last: l, volume: 1500000, avgPrice: l - 3 * side, open: l - 20 * side, high: side > 0 ? l + 0.3 : l + 25, low: side > 0 ? l - 25 : l - 0.3, prevClose: l - 22 * side, buyQty: side > 0 ? 70000 : 25000, sellQty: side > 0 ? 30000 : 75000, at: clock });
    };
    sc._tick(mk(11, 1));
    sc._tick(mk(22, -1));
    sc._tick(/** @type {any} */ ({ token: 33, last: last(33), volume: 900000, avgPrice: last(33), open: last(33), high: last(33) + 1, low: last(33) - 1, prevClose: last(33), buyQty: 50000, sellQty: 50000, at: clock }));
    sc._tick(/** @type {any} */ ({ token: 256265, last: last(256265), open: last(256265) - 30, high: last(256265) + 5, low: last(256265) - 40, prevClose: last(256265) - 35, at: clock }));
  };
  return { sc, market, ticker, docs, shared, reviews, tickAll, step: (/** @type {number} */ ms) => (clock += ms) };
}

/**
 * @param {{ sc: any; market?: { connected: boolean; ticker: EventEmitter<[never]>; historyCalls: number; mode: () => string; kiteState(): { connected: boolean; }; instruments: () => Promise<{}>; _token: (s: any) => any; _call(fn: any): Promise<any>; daily: (s: any) => Promise<{ candles: { t: string; o: number; h: number; l: number; c: number; v: number; }[]; }>; }; ticker?: EventEmitter<[never]>; docs?: { m: Map<any, any>; read(k: any, d: any): any; write(k: any, v: any): void; }; shared?: any[]; reviews?: any[]; tickAll: any; step: any; }} r
 */
async function fill(r) {
  await r.sc.loop(); // ensure: tokens held on the stream
  for (let i = 0; i < 6; i += 1) {
    r.step(500);
    await r.sc._seedNext();
  }
  r.tickAll();
  r.step(2100);
  r.sc.readAll();
}

test("the hundred (here three) and the NIFTY are held on the live stream; each stock's bars are read once from history", async () => {
  const r = rig();
  await fill(r);
  assert.deepEqual([...r.ticker.held].filter(([, n]) => n > 0).map(([t]) => t).sort((a, b) => a - b), [11, 22, 33, 256265]);
  assert.equal(r.market.historyCalls, 4, "one history read per instrument");
  const v = r.sc.view();
  assert.equal(v.universe.size, 3);
  assert.equal(v.universe.seeded, 3);
  assert.equal(v.universe.ticking, 3);
  assert.equal(v.board.length, 3);
});

test("the eligible stocks come first with their plan, the flat one is not eligible, and the market's lean is read", async () => {
  const r = rig();
  await fill(r);
  const v = r.sc.view();
  const names = v.picks.map((p) => p.symbol).sort();
  assert.deepEqual(names, ["DNCO", "UPCO"]);
  const up = v.picks.find((p) => p.symbol === "UPCO");
  assert.equal(surely(up).side, "long");
  assert.ok(surely(surely(up).plan).stop < surely(surely(up).plan).entry && surely(surely(up).plan).t1 > surely(surely(up).plan).entry);
  assert.equal(surely(v.picks.find((p) => p.symbol === "DNCO")).side, "short");
  const flat = v.board.find((b) => b.s === "FLATCO");
  assert.equal(surely(flat).el, false);
  assert.ok(surely(flat).why, "the rule it fails is named");
  assert.ok(v.market && v.market.breadth.n === 3);
  assert.ok(v.market.nifty, "the NIFTY's own reading");
  // each turn to eligible opened a call in the record
  assert.equal(surely(v.record).calls, 2);
});

test("31 Dec 2026: a stock no intraday order would be taken for is not called, and the row says why", async () => {
  const r = rig();
  /** @type {any} */ (r.sc).barOf = /** @type {any} */ ((/** @type {string} */ s) => (s === "UPCO" ? { text: "Not on Zerodha's list of stocks for intraday (MIS) today: an intraday order in it would be refused." } : null));
  await fill(r);
  const v = r.sc.view();
  assert.deepEqual(v.picks.map((p) => p.symbol), ["DNCO"]);
  assert.match(surely(surely(v.board.find((b) => b.s === "UPCO")).why), /Not on Zerodha's list/);
  assert.equal(surely(v.record).calls, 1, "and no call is opened for it");
});

test("the AI on need: its order and notes are used, but it cannot add a stock or change eligibility", async () => {
  const r = rig();
  await fill(r);
  await new Promise((res) => setTimeout(res, 10)); // the first eligible list of the day asked for a review
  assert.equal(r.reviews.length, 1);
  const input = r.reviews[0];
  assert.ok(input.candidates.every((/** @type {{ symbol: string; }} */ c) => ["UPCO", "DNCO", "FLATCO"].includes(c.symbol)));
  assert.ok(input.market && input.record, "the market and the scanner's own record are given");
  const v = r.sc.view();
  assert.equal(surely(v.ai).by, "Fake model");
  assert.equal(v.picks[0].symbol, "DNCO", "the AI's order for the names it kept");
  assert.equal(surely(v.picks.find((p) => p.symbol === "UPCO")).eligible, true, "a stock the AI would skip stays eligible — with the AI's reason shown");
  assert.equal(surely(surely(v.picks.find((p) => p.symbol === "UPCO")).ai).keep, false);
  assert.ok(!v.picks.some((p) => p.symbol === "NOTONLIST"));
  // not again within ten minutes for the same leaders
  r.step(60000);
  r.tickAll();
  r.sc.readAll();
  await new Promise((res) => setTimeout(res, 10));
  assert.equal(r.reviews.length, 1);
  // within the daily limit
  r.sc.setSettings({ aiDailyCap: 1 });
  assert.equal(r.sc.settings().aiToday, 1);
  assert.equal(r.sc._aiNeed(r.sc._ranked().picks), "");
});

test("the leading eligible names are shared with the AI Engine (TradeAI reads them)", async () => {
  const r = rig();
  await fill(r);
  assert.ok(r.shared.length >= 2);
  assert.ok(r.shared.every((x) => x.feature === "scanner" && x.facts.entry && x.facts.stop));
});

test("a page watching gets the view at once and on every change", async () => {
  const r = rig();
  /**
   * @type {{ picks: string | any[]; }[]}
   */
  const got = [];
  const off = r.sc.watch((v) => got.push(v));
  assert.equal(got.length, 1);
  await fill(r);
  await new Promise((res) => setTimeout(res, 250));
  assert.ok(got.length >= 2);
  assert.ok(got[got.length - 1].picks.length >= 1);
  off();
  assert.equal(r.sc.listenerCount("update"), 0);
});

test("no Zerodha: off, nothing held; outside the hours: closed, the stream let go; the record is saved", async () => {
  const r = rig({ connected: false });
  await r.sc.loop();
  assert.equal(r.sc.view().state, "off");
  assert.equal([...r.ticker.held].filter(([, n]) => n > 0).length, 0);
  const r2 = rig();
  await fill(r2);
  r2.step(6 * 3600000); // 16:32
  await r2.sc.loop();
  assert.equal(r2.sc.view().state, "closed");
  assert.equal([...r2.ticker.held].filter(([, n]) => n > 0).length, 0);
  assert.ok(r2.docs.read("scanner/day-2026-11-16.json", null), "the day's record");
  assert.equal(r2.docs.read("scanner/record.json", null).sessions.length, 1);
});

test("the sessions' sums by set-up are kept for good, a file a year; a day missed is filled in, one already gone from the thirty stays (2 Jan 2027)", () => {
  const r = rig();
  const day = (/** @type {string} */ date, calls = 3) => /** @type {any} */ ({ date, rule: S.FOLLOW, calls, targets: 1, stops: 1, timedOut: 1, lean: { a: 1 }, bySetup: { orb: { calls, avgR: -0.1 } } });
  r.sc._keepYears([day("2026-12-30"), day("2026-12-31", 0), day("2027-01-01")]);
  r.sc._keepYears([day("2027-01-04"), day("2027-01-01", 5)]);
  const y = (/** @type {number} */ n) => r.docs.read(`scanner/sessions-${n}.json`, null).sessions;
  assert.deepEqual(y(2026).map((/** @type {any} */ x) => x.date), ["2026-12-30"], "a day without a call is not a record");
  assert.deepEqual(y(2027).map((/** @type {any} */ x) => [x.date, x.calls]), [["2027-01-01", 5], ["2027-01-04", 3]]);
  assert.deepEqual(y(2027)[0].bySetup, { orb: { calls: 5, avgR: -0.1 } });
  assert.equal("lean" in y(2027)[0], false);
});

test("one stock in detail: every reading and its votes; a stock outside the hundred is refused", async () => {
  const r = rig();
  await fill(r);
  const d = r.sc.detail("upco");
  assert.equal(d.ready, true);
  assert.ok(d.votes && /** @type {{ vwap: number }} */ (d.votes).vwap > 0);
  assert.ok(/** @type {{ adx: unknown }} */ (d.f).adx !== null && /** @type {{ macdHist: unknown }} */ (d.f).macdHist !== null);
  assert.throws(() => r.sc.detail("RELIANCE"), /not in the NIFTY 100 scanner/);
  assert.deepEqual(Object.keys(S.RULES).sort(), Object.keys(r.sc.view().rules).sort());
});

test("a stock flickering at a rule's edge counts as one call, not many", async () => {
  const r = rig();
  await fill(r);
  const before = surely(r.sc.view().record).calls;
  // UPCO drops out (a stale read) and comes back a few seconds later, twice
  for (let i = 0; i < 2; i += 1) {
    r.sc.rows.set("UPCO", /** @type {any} */ ({ ...r.sc.rows.get("UPCO"), eligible: false }));
    r.step(3000);
    r.tickAll();
    r.sc.readAll();
  }
  assert.equal(surely(r.sc.view().record).calls, before);
});

test("30 Dec 2026: \"yesterday\" is read again on a new day, not once for the life of the process", async () => {
  const r = rig({ now: at("2026-11-13", "10:32") });
  const asked = [];
  r.market.daily = async (/** @type {string} */ s) => {
    asked.push(s);
    // the daily series as Zerodha holds it at that moment: every session up to today
    const rows = dailyRows(s === "DNCO" ? -2 : s === "UPCO" ? 2 : 0).map((x, i, a) => ({ ...x, t: new Date(Date.parse("2026-11-16T00:00:00Z") - (a.length - 1 - i) * 86400000).toISOString().slice(0, 10) }));
    return { candles: rows };
  };
  await fill(r);
  const before = surely(r.sc.states.get("UPCO")).daily;
  assert.equal(surely(r.sc.states.get("UPCO")).dailyDay, "2026-11-13");
  const n = asked.length;
  // the next read of history on the same day does not ask for the daily bars again
  r.step(21 * 60000);
  for (let i = 0; i < 6; i += 1) {
    r.step(500);
    await r.sc._seedNext();
  }
  assert.equal(asked.length, n);
  // the server stays up over the weekend: on Monday 16 November "yesterday" is Friday 13, read afresh
  r.step(at("2026-11-16", "10:32") - at("2026-11-13", "10:53") - 3000);
  for (let i = 0; i < 6; i += 1) {
    r.step(500);
    await r.sc._seedNext();
  }
  const after = surely(r.sc.states.get("UPCO")).daily;
  assert.equal(surely(r.sc.states.get("UPCO")).dailyDay, "2026-11-16");
  assert.ok(asked.length > n, "the daily bars were asked for again");
  assert.notEqual(surely(after).pdc, surely(before).pdc, "the previous close is a later session's");
  assert.ok(surely(after).pdc > surely(before).pdc, `${surely(before).pdc} → ${surely(after).pdc} (UPCO rises two rupees a day)`);
});

test("30 Dec 2026: a stock whose ticks stop loses its call: its row is read once more and says so", async () => {
  const r = rig();
  await fill(r);
  const picks = () => r.sc.view().picks.filter((p) => p.eligible).map((p) => p.symbol);
  assert.deepEqual(picks().sort(), ["DNCO", "UPCO"]);
  // DNCO goes silent; UPCO and the NIFTY keep ticking for three minutes
  const upTick = () => {
    const st = r.sc.states.get("UPCO");
    r.sc._tick(/** @type {any} */ ({ ...surely(st).tick, token: 11, at: r.step(0) }));
  };
  for (let k = 0; k < 3; k += 1) {
    r.step(60000);
    upTick();
    r.sc.readAll();
  }
  const row = r.sc.rows.get("DNCO");
  assert.equal(surely(row).eligible, false);
  assert.ok(surely(row).blocks.some((b) => /^no tick for \d+ s$/.test(b)), JSON.stringify(surely(row).blocks));
  assert.ok(!picks().includes("DNCO"));
  // …and it is not read again every minute while it stays silent
  const readAt = surely(row).f.at;
  r.step(60000);
  upTick();
  r.sc.readAll();
  assert.equal(surely(r.sc.rows.get("DNCO")).f.at, readAt);
});

test("30 Dec 2026: a high or low traded between two ticks is the bar's; when a bar ended between them the stock is read from history", async () => {
  const r = rig();
  await fill(r);
  const st = r.sc.states.get("UPCO");
  const last = surely(surely(st).tick).last;
  const tick = (/** @type {{ high?: number; low?: number; token?: number; last?: number; lastQty?: number | undefined; avgPrice?: number | undefined; volume?: number | null | undefined; buyQty?: number | null | undefined; sellQty?: number | null | undefined; open?: number | null; prevClose?: number | null; lastTradeTime?: number | undefined; exchangeTime?: number | undefined; bid?: number | null | undefined; bidQty?: number | null | undefined; ask?: number | null | undefined; askQty?: number | null | undefined; depth?: { b: number[][]; a: number[][]; } | null | undefined; at?: number; polled?: boolean | undefined; index?: boolean | undefined; vwap?: number | null; }} */ over) => r.sc._tick(/** @type {any} */ ({ token: 11, last, volume: 1500100, high: surely(surely(st).tick).high, low: surely(surely(st).tick).low, at: r.sc.now(), ...over }));
  // a spike and a dip between two ticks of one bar
  r.step(1000);
  tick({ high: last + 9, low: last - 40 });
  assert.deepEqual([surely(surely(st).forming).h, surely(surely(st).forming).l, surely(surely(st).forming).c], [last + 9, last - 40, last]);
  // the day's high of an earlier bar is not this bar's
  r.step(5 * 60000);
  tick({});
  const bar = surely(st).forming;
  assert.deepEqual([surely(bar).h, surely(bar).l], [last, last]);
  // a new day's high that came while the bar changed: whose it was is not known
  r.step(5 * 60000);
  tick({ high: last + 12 });
  assert.equal(surely(surely(st).forming).h, last);
  assert.ok(surely(st).holeAt);
  const n = r.market.historyCalls;
  await r.sc._seedNext();
  assert.equal(r.market.historyCalls, n, "not at once: Zerodha needs a moment to have the bar whole");
  r.step(5000);
  await r.sc._seedNext();
  assert.equal(r.market.historyCalls, n + 1);
  assert.equal(surely(st).seededAt, r.sc.now());
  assert.equal(surely(st).holeAt, 0);
  // the first tick of a day compares with nothing: yesterday's range is not today's
  r.step(at("2026-11-17", "09:15") + 1000 - r.sc.now());
  tick({ high: last + 50, low: last - 90 });
  assert.deepEqual([surely(surely(st).forming).h, surely(surely(st).forming).l], [last, last]);
});

test("1 Jan 2027: the candles built from the stream are measured against Zerodha's own when those are read", async () => {
  const r = rig();
  await fill(r);
  const st = surely(r.sc.states.get("UPCO"));
  assert.equal(r.sc.feed, null, "nothing was built here yet");
  // two whole candles from the stream: one as Zerodha has it, one with its high missed
  const own = (await r.market._call((/** @type {any} */ k) => (r.step(15 * 60000), k.historical(11)))).slice(-4, -1).map((/** @type {any} */ b) => ({ ...b, t: Date.parse(b.t.replace(/(\d{2})(\d{2})$/, "$1:$2")) }));
  own[1].h -= 3;
  st.bars.push(...own.slice(0, 2).filter((/** @type {any} */ b) => b.t > S.bucket(st.seededAt)));
  const n = st.bars.filter((b) => b.t > S.bucket(st.seededAt)).length;
  assert.ok(n >= 1);
  st.holeAt = r.sc.now() - 60000;
  for (let i = 0; i < 4; i += 1) {
    r.step(500);
    await r.sc._seedNext();
  }
  assert.equal(/** @type {any} */ (r.sc.feed).n, n);
  assert.equal(/** @type {any} */ (r.sc.feed).high, 1);
  assert.equal(/** @type {any} */ (r.sc.feed).close, 0);
});

test("30 Dec 2026: after a break in the stream the stocks that matter are read again first", async () => {
  const r = rig();
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const asked = [];
  const call = r.market._call.bind(r.market);
  r.market._call = (/** @type {(arg0: { historical: (token: any, ...a: any) => any; }) => any} */ fn) => call((/** @type {{ historical: (arg0: any, arg1: any) => any; }} */ k) => fn({ historical: (/** @type {any} */ token, /** @type {any} */ ...a) => (asked.push(token), k.historical(token, .../** @type {[any]} */ (a))) }));
  await fill(r);
  surely(r.sc.rec).calls = [];
  for (const row of r.sc.rows.values()) row.eligible = false;
  r.market.watchlist = () => ["FLATCO", "ELSEWHERE"];
  surely(r.sc.rows.get("DNCO")).eligible = true;
  asked.length = 0;
  r.sc._stream("down");
  r.step(3 * 60000);
  r.sc._stream("live");
  for (let i = 0; i < 4; i += 1) {
    r.step(500);
    await r.sc._seedNext();
  }
  assert.deepEqual(asked, [256265, 22, 33, 11], "the index, the eligible and the followed one, then the rest");
});

test("a reading taken in slices ends with the same rows as one taken in one go, and lets other work run between two stocks", async () => {
  const a = rig();
  await fill(a);
  const b = rig();
  await b.sc.loop();
  for (let i = 0; i < 6; i += 1) {
    b.step(500);
    await b.sc._seedNext();
  }
  b.tickAll();
  b.step(2100);
  await b.sc.readSoon();
  assert.deepEqual([...b.sc.rows], [...a.sc.rows]);
  assert.deepEqual(b.sc.rec, a.sc.rec);

  // slow stocks: each holds the server for longer than one slice
  const one = b.sc._readOne.bind(b.sc);
  let ends = 0;
  const end = b.sc._readEnd.bind(b.sc);
  b.sc._readEnd = (ctx) => ((ends += 1), end(ctx));
  let done = false;
  let between = 0;
  b.sc._readOne = (sym, st, ctx) => {
    const until = performance.now() + 20;
    while (performance.now() < until);
    one(sym, st, ctx);
  };
  const other = () => {
    if (done) return;
    between += 1;
    setImmediate(other);
  };
  setImmediate(other);
  const reading = b.sc.readSoon();
  await b.sc.readSoon(); // one at a time: the second asks for nothing
  assert.equal(ends, 0);
  await reading;
  done = true;
  assert.equal(ends, 1);
  assert.ok(between >= 3, `other work ran ${between} times during three slow stocks`);
});

test("the knowledge base's vote is measured in every session, and only finished ones decide whether it counts", async () => {
  const r = rig();
  await fill(r);
  assert.equal(r.sc._edges().knowledge.proof, "not proven");
  const today = surely(r.sc.rec).date;
  surely(r.sc.rec).kb = { n: 40, sum: 8 };
  r.sc._save(true);
  assert.deepEqual(r.docs.read("scanner/knowledge.json", null).days, [{ date: today, n: 40, net: 0.2 }]);
  const days = Array.from({ length: 24 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, "0")}`, n: 50, net: 0.1 + (i % 2) * 0.02 }));
  r.docs.write("scanner/knowledge.json", { days: [...days, { date: today, n: 40, net: -9 }] });
  r.sc._kb = /** @type {any} */ (null);
  const k = r.sc._edges().knowledge;
  assert.equal(k.sessions, 24, "today is not over yet");
  assert.equal(k.proof, "proven");
});

test("the AI's order holds half an hour and one side: a name it liked in the morning does not stay first all day", async () => {
  const r = rig();
  await fill(r);
  await new Promise((ok) => setTimeout(ok, 10));
  const base = r.sc.rows.get("UPCO");
  const put = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ score, agree = 0.9) => r.sc.rows.set(symbol, /** @type {any} */ ({ ...base, symbol, eligible: true, side, score, agree }));
  r.sc.rows.clear();
  put("A1", "long", 60);
  put("B1", "long", 95);
  const note = (/** @type {object | undefined} */ o = undefined) => ({ at: new Date(r.sc.now()).toISOString(), clock: "10:32", by: "x", notes: { A1: { side: "long", keep: true, thesis: "clean", risk: "", confidence: 60 } }, order: ["A1"], symbols: ["A1"], ...o });
  r.sc.aiNote = /** @type {any} */ (note());
  const names = () => r.sc._ranked().picks.map((p) => p.symbol);
  assert.deepEqual(names(), ["A1", "B1"]);
  put("A1", "short", -60);
  assert.deepEqual([names(), r.sc._noteOf(surely(r.sc.rows.get("A1")))], [["B1", "A1"], null], "it turned round: the words were for the other side");
  put("A1", "long", 60);
  r.step(31 * 60000);
  assert.deepEqual(names(), ["B1", "A1"]);
  assert.ok(r.sc._noteOf(surely(r.sc.rows.get("A1"))), "the words stay for the day");
  assert.match(r.sc._aiNeed(r.sc._ranked().picks), /B1 came to the top/, "a stronger name asks for a new review whatever the old order");
  r.step(24 * 3600000);
  assert.equal(r.sc._noteOf(surely(r.sc.rows.get("A1"))), null, "yesterday's words");
});

test("yesterday's last leans are not written down at 9 AM and marked on the opening gap; one left over from a gap in the feed is dropped", async () => {
  const r = rig({ now: at("2026-11-13", "15:20") });
  r.sc.setSettings({ aiMode: "off" });
  await fill(r);
  const to = (/** @type {string} */ d, /** @type {string} */ t) => r.step(at(d, t) - r.sc.now());
  for (const t of ["15:24", "15:26", "15:29"]) {
    to("2026-11-13", t);
    r.tickAll();
    await r.sc.loop();
  }
  assert.equal(surely(r.sc.rec).leans.filter((/** @type {{ at: number; }} */ l) => l.at >= at("2026-11-13", "15:16")).length, 0, "their fifteen minutes end after the close");
  to("2026-11-16", "09:00");
  r.sc._seedNext = async () => {};
  await r.sc.loop();
  assert.equal(surely(r.sc.rec).date, "2026-11-16");
  assert.deepEqual([surely(r.sc.rec).leans.length, (surely(r.sc.rec).kbOpen || []).length], [0, 0]);
  const rec = S.newRecord("2026-11-16");
  rec.leans.push({ s: "X", at: at("2026-11-16", "10:00"), dir: "up", str: "strong", px: 100, atr: 1 });
  S.settleLeans(rec, () => 103, at("2026-11-16", "14:30"));
  assert.deepEqual([rec.leanStats.strong.n, rec.leans.length], [0, 0]);
});

test("the followed calls are counted after charges, and that record decides what an eligible stock is called (31 Dec 2026)", async () => {
  const S = require("../market/scan");
  const cost = require("../market/costs").roundTripPct();
  const call = (/** @type {string} */ side, /** @type {string | null} */ outcome, /** @type {number | null} */ moveR, over = {}) => (/** @type {any} */ ({ side, outcome, moveR, at: at("2026-11-12", "10:00"), entry: 1000, stop: side === "long" ? 990 : 1010, t1: side === "long" ? 1015 : 985, score: 65, ...over }));
  // a target is filled at its own price even when the tick seen was beyond it; a stop at the price seen, beyond it too
  assert.ok(Math.abs(surely(S.netOf(call("long", "target", 1.9))) - (1.5 - cost)) < 1e-9);
  assert.ok(Math.abs(surely(S.netOf(call("short", "stop", -1.3))) - (-1.3 - cost)) < 1e-9);
  assert.equal(S.netOf(call("long", null, null)), null);

  // 25 sessions kept from before this count: longs all stopped, shorts all at their target, more longs than shorts
  const r = rig();
  const dates = Array.from({ length: 25 }, (_, i) => new Date(Date.parse("2026-10-01T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
  dates.forEach((date, i) => {
    const calls = [call("long", "stop", -1 - i / 100), call("long", "stop", -1), call("long", "stop", -1.1), call("short", "target", 1.5)];
    r.docs.write(`scanner/day-${date}.json`, { date, record: { date, calls, leans: [], leanStats: {} } });
  });
  r.docs.write("scanner/record.json", { sessions: dates.map((date) => ({ date, rule: S.FOLLOW, calls: 4, targets: 1, stops: 3, timedOut: 0, lean: {} })) });
  await r.sc.loop();
  const before = r.docs.read("scanner/record.json", null).sessions.filter((/** @type {{ net: undefined; }} */ x) => x.net === undefined).length;
  assert.equal(before, 24, "one session a pass");
  for (let i = 0; i < 26; i += 1) r.sc._backfill();
  const h = r.sc.leanRecord();
  assert.deepEqual([h.trust.sessions, h.trust.calls, h.trust.proof], [25, 100, "losing"]);
  assert.deepEqual([h.by["side:long"].proof, h.by["side:short"].calls], ["losing", 25]);
  assert.equal(h.by["time:first"].calls, 100);
  // every call here scored 65: no session has calls of 75 and more beside the others, so nothing is said of the score yet
  assert.deepEqual([h.score.word, h.score.sessions], ["too early", 0]);
  assert.equal(r.sc._standing("long").act, false);
  assert.match(r.sc.brief().standing, /^Such calls lost 0\.\d+% each after charges \(100 calls, 25 sessions\)\. A stock that clears the rules is one to watch/);
  // a side whose own record is clear of chance is not held back by the other's
  const docs = r.docs.read("scanner/record.json", null);
  docs.sessions.filter((/** @type {{ net: any; }} */ x) => x.net).forEach((/** @type {{ net: { by: { [x: string]: { net: number; }; }; }; }} */ x, /** @type {number} */ i) => (x.net.by["side:short"].net = 0.4 + (i % 5) / 20));
  r.docs.write("scanner/record.json", docs);
  r.sc._hist = null;
  assert.equal(r.sc._standing("short").act, true);
  assert.equal(r.sc._standing("long").act, false);
  assert.equal(r.sc._standing().act, false);
  // 31 Dec 2026: sessions followed under the earlier rule (thirty minutes) are not counted with those followed by the plan. Until the
  // new count has a session, the earlier one is said beside it, and no side acts on it, however good it was
  assert.deepEqual([h.callSessions, h.calls, h.earlier], [26, 100, undefined]); // the 25, and today's
  docs.sessions.forEach((/** @type {{ rule: any; }} */ x) => delete x.rule);
  r.docs.write("scanner/record.json", docs);
  r.sc._hist = null;
  const afresh = r.sc.leanRecord();
  assert.deepEqual([afresh.sessions, afresh.callSessions, afresh.calls, afresh.targets, afresh.trust.sessions, surely(afresh.earlier).sessions, surely(afresh.earlier).calls], [26, 0, 0, 0, 0, 25, 100]);
  assert.deepEqual([r.sc._standing("short").act, r.sc._standing().act], [false, false]);
  assert.match(r.sc._standing().text, /^such calls are being counted afresh by their own plan; by the earlier thirty-minute count they lost 0\.\d+% each after charges \(100 calls, 25 sessions\)$/);
  // one session by the plan, and the new count speaks for itself
  docs.sessions[24].rule = S.FOLLOW;
  r.docs.write("scanner/record.json", docs);
  r.sc._hist = null;
  assert.match(r.sc._standing().text, /^such calls (lost|made) 0\.\d+% each after charges \(4 calls, 1 sessions\)$/);
  assert.equal(r.sc._standing().act, false);
  r.sc.stop();
});

test("31 Dec 2026: the scanner's record says whether its higher scores did better, and its leans need a record clear of a coin", () => {
  const S = require("../market/scan");
  const r = rig();
  const dates = Array.from({ length: 22 }, (_, i) => new Date(Date.parse("2026-10-01T00:00:00Z") + i * 86400000).toISOString().slice(0, 10));
  const lean = { strong: { n: 40, right: 20, wrong: 18 }, weak: { n: 60, right: 33, wrong: 25 } };
  const by = (/** @type {number} */ i) => ({ "score:75+": { n: 4, net: 0.3 + (i % 3) / 20 }, "score:60-74": { n: 6, net: -0.2 }, "score:under 60": { n: 2, net: -0.1 - (i % 2) / 10 } });
  r.docs.write("scanner/record.json", { sessions: dates.map((date, i) => ({ date, rule: S.FOLLOW, calls: 12, targets: 2, stops: 5, timedOut: 5, lean, net: { n: 12, net: -0.02, by: by(i) } })) });
  const h = r.sc.leanRecord();
  assert.deepEqual([h.score.word, h.score.sessions, h.score.hi, h.score.lo], ["sorts", 22, 0.348, -0.187]);
  assert.match(h.score.text, /^higher scores have done better: \+0\.35% a call against −0\.19% for the rest \(22 sessions\)$/);
  // leans: strong were right 52.6% of 836 that moved (not clear of a coin), weak 56.9% of 1,276
  const next = (/** @type {string} */ strength) => (/** @type {any} */ ({ dir: "up", strength, horizon: "15–30 min", text: "Leans UP" }));
  assert.deepEqual([r.sc._lean(next("strong")).dir, surely(r.sc._lean(next("strong")).held).rightPct, r.sc._lean(next("weak")).dir], ["flat", 52.6, "up"]);
  r.sc.stop();
});
