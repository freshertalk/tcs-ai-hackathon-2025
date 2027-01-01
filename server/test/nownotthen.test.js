"use strict";
// What is shown and acted on is read NOW, not a while ago (30 Dec 2026): the order book, the touch a sell is priced at, the bars
// after a restart or an outage, a login that was just renewed. One test for each fault found that evening.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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

const { coach } = require("../trading/exitcoach");
const { FlightDeck } = require("../flight");
const { FlowEngine, bookNow } = require("../market/flow");
const { KiteTicker, parseTicks, encodeTicks } = require("../market/ticker");
const { KiteGovernor } = require("../kite-governor");
const S = require("../market/scan");
const { Scanner } = require("../scanner");
const { WatchBoard } = require("../watchboard");
const { FileDocs } = require("../docs");
const { bootDay } = require("../perf/day");
const { fakeSocket } = require("./helpers/fake-socket");

const D = "2026-12-30"; // a Wednesday
const at = (/** @type {string} */ hhmm, sec = 0) => Date.parse(`${D}T${hhmm}:00+05:30`) + sec * 1000;
const wait = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------------------------------------ the exit coach */
const flat = (/** @type {number} */ px, /** @type {string} */ until, range = 0.4) => {
  const out = [];
  for (let t = at("09:15"); t <= at(until); t += 60000) out.push({ t, o: px, h: px + range / 2, l: px - range / 2, c: px, v: 1000 });
  return out;
};
const LONG = { symbol: "TEST", side: "long", qty: 50, avg: 1000, entryAt: at("10:00"), product: "MIS" };

test("the next place to take profit leaves something after charges, and a part is never booked at a loss after them", () => {
  const near = [{ label: "Pivot", price: 1000.7 }, { label: "R1", price: 1006 }];
  const a = coach(LONG, flat(1000, "10:05"), { last: 1000.2 }, { now: at("10:06"), levels: near });
  assert.equal(a.target, 1006, "₹1,000.70 costs more than it brings");
  assert.match(a.headline, /next target ₹1,006\.00/);
  // no level that pays: the step ahead, never nearer than the costs
  const b = coach(LONG, flat(1000, "10:05", 0.1), { last: 1000.2 }, { now: at("10:06"), levels: near.slice(0, 1) });
  assert.ok(b.target > 1001.5, `${b.target}`);
  // a short, the other way round
  const c = coach({ ...LONG, side: "short" }, flat(1000, "10:05"), { last: 999.8 }, { now: at("10:06"), levels: [{ label: "S1", price: 999.4 }, { label: "S2", price: 994 }] });
  assert.equal(c.target, 994);
  // everything against it while it is ₹0.30 up: a tighter stop, not "book a part" for less than the charges
  const flow = { available: true, pressure: -65, buyTotal: 3000, sellTotal: 9000, deltaRatio60Pct: -50, volume60: 4000, delta60: -2000, lean: { dir: "down", trained: true, hitRatePct: 61 }, label: "Sellers pressing", spread: 0.1 };
  const bad = { flow, pulse: { score: -40, lean: "down", window: { low: 996, high: 1003 } }, tide: { score: -60 }, news: { high: 1, sentiment: -0.8, title: "A probe", at: new Date(at("10:01")).toISOString() } };
  const d = coach(LONG, flat(1000, "10:05"), { last: 1000.3 }, { now: at("10:06"), ...bad });
  assert.ok(d.pressure >= 45, `${d.pressure}`);
  assert.ok(d.pressure < 70, `${d.pressure}`);
  assert.equal(d.state, "tighten");
});

test("one failed read of the bars after a restart does not lose the best price since the entry", () => {
  const up = [];
  for (let t = at("09:15"); t <= at("10:40"); t += 60000) {
    const p = t < at("10:00") ? 1000 : Math.min(1012, 1000 + (t - at("10:00")) / 60000);
    up.push({ t, o: p, h: p + 0.3, l: p - 0.3, c: p, v: 1000 });
  }
  const none = coach(LONG, [], { last: 1009 }, { now: at("10:41") });
  assert.notEqual(none.state, "exit-now");
  assert.equal(none.memory.seeded, false, "nothing was rebuilt");
  const then = coach(LONG, up, { last: 1009 }, { now: at("10:42"), memory: none.memory });
  assert.equal(then.memory.seeded, true);
  assert.ok(then.memory.peak >= 1012, `${then.memory.peak}`);
  assert.ok(then.stop > 1005, "the trailing stop hangs from the best price again");
  // the first look of all, without one bar: the widest step, so ordinary noise is no EXIT NOW
  assert.notEqual(coach(LONG, [], { last: 994 }, { now: at("10:41") }).state, "exit-now");
});

/* ------------------------------------------------------------------------------------------------ the flight deck */
/**
 * @param {InstanceType<typeof FileDocs>} docs
 * @param {any} last
 */
function deck(docs, last) {
  /**
   * @type {string[]}
   */
  const sent = [];
  const trading = { status: () => ({ connected: true }), positions: async () => ({ net: [{ exchange: "NSE", symbol: "TEST", product: "MIS", token: 1, quantity: 50, average: 1000, last: last.px, pnl: 0, sellPrice: 0, buyPrice: 1000 }], day: [] }), trades: async () => [], journal: { ingestKite() {}, trips: () => [{ open: true, symbol: "TEST", exchange: "NSE", entryAt: at("10:00") }] } };
  const market = { ticker: null, flow: { snapshot: () => null }, followBook: () => () => {}, minuteBarsBetween: async () => flat(1000, "10:30"), verdict: async () => null, pulse: async () => null, context: async () => null, marketForecast: async () => null, quotes: async () => ({ quotes: { TEST: { last: last.px } } }), social: { forSymbol: () => null, signal: () => null } };
  return { sent, d: new FlightDeck({ trading: /** @type {any} */ (trading), market: /** @type {any} */ (market), ai: null, docs, notifier: { send: async (text) => sent.push(text) }, goal: () => "ok", now: () => last.t, log: /** @type {any} */ ({ log() {}, error() {} }) }) };
}

test("a position whose first reading is EXIT NOW is told; the same word is not told twice across a restart", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-now-")));
  const last = { px: 975, t: at("10:31", 5) }; // far below any stop
  const one = deck(docs, last);
  const heard = [];
  one.d.on("signal", (x) => heard.push(x));
  const b = await one.d.sync();
  assert.equal(must(b.positions[0].advice).state, "exit-now");
  await wait(20);
  assert.ok(one.sent.length + heard.length >= 1, "it was silent before");
  const told = one.sent.length;
  // @ts-expect-error - _save takes no argument; the one given is not read
  one.d._save(true);
  last.t += 60000;
  const two = deck(docs, last);
  assert.equal(must((await two.d.sync()).positions[0].advice).state, "exit-now");
  await wait(20);
  assert.equal(two.sent.length, 0, `told ${told} time(s) before the restart, not again after it`);
});

/* ------------------------------------------------------------------------------------------------ the book */
const tick = (extra = {}) => ({ token: 1, last: 100, bid: 99.95, ask: 100.05, volume: 1000, depth: { b: [[99.95, 500, 5]], a: [[100.05, 500, 5]] }, ...extra });

test("an old order book is no reading of the present, nor is one from a stream that is down", () => {
  const flow = new FlowEngine();
  flow.update(1, tick(), at("10:00"));
  const market = { flow, ticker: { isLive: () => true } };
  assert.ok(bookNow(/** @type {any} */ (market), 1, at("10:00", 20)));
  assert.equal(bookNow(/** @type {any} */ (market), 1, at("10:02")), null);
  assert.equal(bookNow(/** @type {any} */ ({ flow, ticker: { isLive: () => false } }), 1, at("10:00", 20)), null);
  assert.equal(must(bookNow(/** @type {any} */ ({ flow, ticker: null }), 1, at("10:00", 20))).available, true);
  assert.equal(bookNow(/** @type {any} */ (market), 0, at("10:00", 20)), null);
});

test("what traded while the stream was away is not one big trade", () => {
  const flow = new FlowEngine();
  for (let i = 0; i < 20; i += 1) flow.update(1, tick({ volume: 1000 + i * 10 }), at("10:00", i));
  flow.update(1, tick({ volume: 500000, last: 101, bid: 100.95, ask: 101 }), at("10:05"));
  const s = must(flow.snapshot(1));
  assert.ok(!(/** @type {NonNullable<typeof s.volume60>} */ (s.volume60) > 1000), `${s.volume60}`);
  flow.update(1, tick({ volume: 500100, last: 101, bid: 100.95, ask: 101 }), at("10:05", 1));
  assert.equal(must(flow.snapshot(1)).volume60, 100, "and it counts on from there");
});

test("an exit is priced at the stream's own bid, never at the polled book of half a minute ago", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    d.setTime("10:30");
    await m.instruments();
    const token = m._token("SBIN");
    must(m.ticker).state = "live";
    const own = { b: [[795.95, 300, 3]], a: [[796.05, 200, 2]] };
    const now = (/** @type {any} */ x) => must(m.ticker).ticks.set(/** @type {NonNullable<typeof token>} */ (token), { token, last: 796, prevClose: 800, at: d.clock.t, ...x });
    now({ depth: own });
    await m.quotes(["SBIN"]); // reads Zerodha's quote, whose book is of this moment
    d.clock.t += 20000;
    now({ depth: own });
    assert.deepEqual((await m.quotes(["SBIN"])).quotes.SBIN.depth, own);
    now({ depth: null, bid: null, ask: null });
    const q = (await m.quotes(["SBIN"])).quotes.SBIN;
    assert.equal(q.depth, null, "no book is better than an old one");
    assert.ok(!(/** @type {NonNullable<typeof q.bid>} */ (q.bid) > 0));
  } finally {
    await d.close();
  }
});

/* ------------------------------------------------------------------------------------------------ the stream */
test("a side with nobody on it is empty, and a corrected price takes the book of its own moment", () => {
  const tk = new KiteTicker({ WebSocketImpl: fakeSocket(), now: () => at("10:30") });
  const [locked] = parseTicks(encodeTicks([{ token: 779521, last: 90, depth: { b: [], a: [[90, 5000, 9]] } }]));
  assert.deepEqual([locked.bid, locked.bidQty, locked.ask, locked.askQty], [null, null, 90, 5000]);
  tk.refs.set(779521, 1);
  tk.state = "live";
  tk.ticks.set(779521, { token: 779521, last: 100, bid: 99.95, ask: 100.05, depth: { b: [[99.95, 5, 1]], a: [[100.05, 5, 1]] }, at: at("10:20") });
  tk.correct(779521, /** @type {any} */ ({ last: 90, depth: { b: [[89.95, 7, 1]], a: [[90.05, 8, 1]] } }), at("10:30"));
  assert.deepEqual([must(tk.get(779521)).last, must(tk.get(779521)).bid, must(tk.get(779521)).ask], [90, 89.95, 90.05]);
  tk.ticks.set(779521, /** @type {any} */ ({ ...tk.get(779521), at: at("10:20") }));
  tk.correct(779521, /** @type {any} */ ({ last: 88 }), at("10:30"));
  assert.deepEqual([must(tk.get(779521)).last, must(tk.get(779521)).bid, must(tk.get(779521)).depth], [88, null, null]);
  tk.close();
});

test("a stream that only beats is not live: in the session, with an index asked for, it is opened again", async () => {
  const WS = fakeSocket();
  const clock = { t: at("10:30") };
  const tk = new KiteTicker({ WebSocketImpl: WS, retryMs: 5, idleMs: 25, staleMs: 150, now: () => clock.t });
  tk.setCredentials("k", "t");
  tk.subscribe([256265]); // NIFTY 50
  await wait(20);
  assert.equal(tk.state, "live");
  const beat = () => WS.sockets[WS.sockets.length - 1].emit("message", Buffer.from([0]), true);
  clock.t += 15000; // 20 seconds since 30 Dec 2026 (it was 45)
  beat();
  await wait(70);
  assert.equal(WS.sockets.length, 1, "fifteen seconds: not yet");
  clock.t += 10000;
  beat();
  await wait(90);
  assert.ok(WS.sockets.length >= 2, "opened again");
  tk.close();
});

test("a connection that is accepted and closed at once is tried less and less often", async () => {
  const WS = fakeSocket();
  const tk = new KiteTicker({ WebSocketImpl: WS, retryMs: 20, idleMs: 25, staleMs: 10000 });
  tk.setCredentials("k", "t");
  tk.subscribe([779521]);
  for (let i = 0; i < 40; i += 1) {
    const ws = WS.sockets[WS.sockets.length - 1];
    if (ws && !ws.closed) ws.terminate();
    await wait(10);
  }
  assert.ok(WS.sockets.length <= 7, `${WS.sockets.length} connections in 0.4 s`);
  tk.close();
});

test("an exit's own quote does not wait behind a page's quote that hangs", async () => {
  const g = new KiteGovernor({ key: "t" });
  /** @type {((v: any) => void) | undefined} */
  let let_go;
  const hung = g.run("quote", () => new Promise((r) => (let_go = r)), { priority: "background" });
  await wait(1100);
  const page = g.run("quote", async () => ({ status: 200, which: "page" }), { priority: "interactive" });
  const exit = g.run("quote", async () => ({ status: 200, which: "exit" }), { priority: "trade" });
  const first = await Promise.race([exit, page, wait(1500).then(() => "nobody")]);
  assert.equal(/** @type {Extract<typeof first, { which: unknown }>} */ (first).which, "exit");
  must(let_go)({ status: 200 });
  await Promise.all([hung, page]);
});

/* ------------------------------------------------------------------------------------------------ the bars */
test("the history and the stream each hold a part of the bar that is forming: they are put together", () => {
  const st = S.newState("TEST", 1);
  const bar = (/** @type {string} */ hhmm, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c, /** @type {number} */ v) => ({ t: at(hhmm), o, h, l, c, v });
  // the server came up at 10:03:50; the history was asked for then
  S.addTick(st, /** @type {any} */ ({ last: 104, volume: 50000, at: at("10:03", 50) }), at("10:03", 50));
  S.addTick(st, /** @type {any} */ ({ last: 105, volume: 50400, at: at("10:04", 20) }), at("10:04", 20));
  S.seed(st, [/** @type {any} */ (bar("09:55", 100, 101, 99, 100.5, 8000)), bar("10:00", 100.5, 110, 100, 104, 9000)], at("10:04", 30), at("10:04", 25));
  assert.deepEqual([must(st.forming).o, must(st.forming).h, must(st.forming).l, must(st.forming).c, must(st.forming).v], [100.5, 110, 100, 105, 9000]);
  S.addTick(st, /** @type {any} */ ({ last: 104.5, volume: 50900, at: at("10:04", 50) }), at("10:04", 50));
  assert.equal(must(st.forming).v, 9500, "and it grows from there");
});

test("a bar that ended while the history was on its way keeps what the stream saw of its last seconds", () => {
  const st = S.newState("TEST", 1);
  const bar = (/** @type {string} */ hhmm, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c, /** @type {number} */ v) => ({ t: at(hhmm), o, h, l, c, v });
  S.addTick(st, /** @type {any} */ ({ last: 100, volume: 50000, at: at("10:04", 50) }), at("10:04", 50));
  S.addTick(st, /** @type {any} */ ({ last: 108, volume: 50400, at: at("10:04", 59) }), at("10:04", 59));
  S.addTick(st, /** @type {any} */ ({ last: 107, volume: 50500, at: at("10:05", 1) }), at("10:05", 1));
  S.seed(st, [/** @type {any} */ (bar("09:55", 100, 101, 99, 100.5, 8000)), bar("10:00", 100.5, 103, 100, 100, 9000)], at("10:05", 2), at("10:04", 55));
  const ten = must(st.bars.find((b) => b.t === at("10:00")));
  assert.deepEqual([ten.o, ten.h, ten.l, ten.c], [100.5, 108, 100, 108]);
  assert.equal(must(st.forming).t, at("10:05"));
  // an older bar is the history's alone
  assert.equal(must(st.bars.find((b) => b.t === at("09:55"))).h, 101);
});

test("after the stream was away for more than a minute every stock's bars are read again and no lump of volume is counted", () => {
  const clock = { t: at("10:30") };
  const sc = Object.create(Scanner.prototype);
  const st = S.newState("TEST", 1);
  S.addTick(st, /** @type {any} */ ({ last: 100, volume: 50000, at: at("10:29") }), at("10:29"));
  st.seededAt = at("10:00");
  Object.assign(sc, { now: () => clock.t, nifty: S.newState("NIFTY 50", 2), states: new Map([["TEST", st]]), _downAt: 0 });
  sc._stream("down");
  clock.t += 30000;
  sc._stream("live");
  assert.equal(st.seededAt, at("10:00"), "half a minute is nothing");
  sc._stream("down");
  clock.t += 5 * 60000;
  sc._stream("live");
  assert.equal(st.seededAt, 0);
  S.addTick(st, /** @type {any} */ ({ last: 101, volume: 900000, at: clock.t }), clock.t);
  assert.equal(must(st.forming).v, 0);
});

test("a history that failed, or an old copy, is asked for again after a minute; a good one stands for the day", async () => {
  const clock = { t: at("08:50") };
  let answer = { stale: true, candles: [{ t: "2026-12-24", o: 1, h: 1, l: 1, c: 1, v: 1 }] };
  let asked = 0;
  const market = { mode: () => "kite", daily: async () => (asked += 1, answer) };
  const wb = new WatchBoard({ market: /** @type {any} */ (market), now: () => clock.t });
  await wb._history("ALPHA");
  await wb._history("ALPHA");
  assert.equal(asked, 1);
  clock.t += 61000;
  answer = { stale: false, candles: [{ t: "2026-12-29", o: 2, h: 2, l: 2, c: 2, v: 1 }] };
  await wb._history("ALPHA");
  assert.equal(asked, 2);
  assert.equal(must(wb._candles.get("ALPHA")).candles[0].t, "2026-12-29");
  clock.t += 3600000;
  await wb._history("ALPHA");
  assert.equal(asked, 2);
});

/* ------------------------------------------------------------------------------------------------ the login */
test("a late refusal of the login before this one does not end this one", async () => {
  const d = await bootDay();
  try {
    const m = d.made.market;
    d.setTime("09:05");
    const { KiteError } = require("../market/kite");
    const refused = () => new KiteError("Incorrect api_key or access_token.", { type: "TokenException", status: 403 });
    const forgot = [];
    const forget = m.forgetSession.bind(m);
    m.forgetSession = () => (forgot.push(1), forget());
    let calls = 0;
    const out = await m._call(async () => {
      calls += 1;
      if (calls > 1) return "read under the new login";
      m._client = null; // the owner logs in again while this request is on its way
      m._clientKey = "";
      throw refused();
    });
    assert.equal(out, "read under the new login");
    assert.equal(forgot.length, 0);
    await assert.rejects(m._call(async () => { throw refused(); }), /expired/);
    assert.equal(forgot.length, 1, "the login in use, refused, is forgotten as before");
  } finally {
    await d.close();
  }
});
