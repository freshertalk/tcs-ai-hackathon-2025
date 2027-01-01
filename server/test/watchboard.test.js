"use strict";
// The Watchlist page's feed (server/watchboard.js). Made-up figures only.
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
const { WatchBoard } = require("../watchboard");

const candles = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ t: new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10), o: 100 + i * 0.2, h: 101 + i * 0.2, l: 99 + i * 0.2, c: 100 + i * 0.2, v: 1000 }));
const market = (over = {}) => ({
  mode: () => "kite",
  watchlist: () => ["ALPHA", "BETA"],
  instruments: async () => [{ s: "ALPHA", n: "Alpha Ltd" }, { s: "BETA", n: "Beta Ltd" }],
  quotes: async () => ({ quotes: { ALPHA: { last: 181, prevClose: 179.6, open: 180, high: 182, low: 179, volume: 5000 } } }),
  index: async () => null,
  daily: async (/** @type {string} */ s) => {
    if (s === "BETA") throw new Error("no history");
    return { candles: candles(400) };
  },
  derivatives: async () => [{ n: "ALPHA", y: "FUT", e: "2026-12-29", s: "ALPHA26DECFUT" }, { n: "ALPHA", y: "FUT", e: "2027-01-28", s: "ALPHA27JANFUT" }],
  _call: async (/** @type {any} */ fn) => fn({ quotes: async (/** @type {any} */ keys) => Object.fromEntries(keys.map((/** @type {any} */ k) => [k, { oi: 42000 }])) }),
  ...over,
});
const delivery = { forSymbol: (/** @type {string} */ s) => (s === "ALPHA" ? { available: true, last: { date: "2026-11-27", delivQty: 3000, delivPct: 60 }, avgDelivPct: 45, reading: { word: "accumulation" } } : { available: false }) };

test("each stock gets its name, quote, daily reading, delivery and nearest future; what cannot be read is null", async () => {
  const wb = new WatchBoard({ market: /** @type {any} */ (market()), delivery: /** @type {any} */ (delivery), now: () => Date.parse("2026-11-30T05:00:00Z") });
  const v = await wb.view({ setup: /** @type {any} */ ({ forStock: () => (({ live: { kind: "long build-up", oiChangePct: 4 } })) }) });
  const [a, b] = v.rows;
  assert.equal(a.name, "Alpha Ltd");
  assert.equal(a.quote.last, 181);
  assert.ok(must(must(a.daily).rsi) > 50 && must(must(a.daily).high52) > must(must(a.daily).low52));
  assert.deepEqual([/** @type {{ pct: number, qty: number, word: string }} */ (/** @type {unknown} */ (must(a.delivery))).pct, /** @type {{ pct: number, qty: number, word: string }} */ (/** @type {unknown} */ (must(a.delivery))).qty, /** @type {{ pct: number, qty: number, word: string }} */ (/** @type {unknown} */ (must(a.delivery))).word], [60, 3000, "accumulation"]);
  assert.deepEqual([/** @type {{ future: string, oi: number }} */ (/** @type {unknown} */ (must(a.future))).future, /** @type {{ future: string, oi: number }} */ (/** @type {unknown} */ (must(a.future))).oi], ["ALPHA26DECFUT", 42000]);
  assert.equal(/** @type {{ oiChangePct: number }} */ (/** @type {unknown} */ (must(a.build))).oiChangePct, 4);
  assert.deepEqual([b.daily, b.delivery, b.future, b.quote], [null, null, null, null]);
});

test("a failing read is named, not fatal; demo mode asks for no futures or delivery", async () => {
  const bad = new WatchBoard({ market: /** @type {any} */ (market({ derivatives: async () => { throw new Error("NFO list down"); } })), delivery: /** @type {any} */ (delivery) });
  assert.equal((await bad.view()).failed.openInterest, "NFO list down");
  const demo = new WatchBoard({ market: /** @type {any} */ (market({ mode: () => "demo" })), delivery: /** @type {any} */ (delivery) });
  const row = (await demo.view()).rows[0];
  assert.deepEqual([row.future, row.delivery], [null, null]);
});

const memory = () => {
  const store = new Map();
  return { read: (/** @type {any} */ k, /** @type {any} */ d) => (store.has(k) ? JSON.parse(store.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
};

test("groups: your lists and the indices as tabs; an index group starts with the index; dragged orders are kept", async () => {
  /** @type {any[]} */
  const asked = [];
  const m = market({
    lists: () => ({ lists: [{ id: "main", name: "Main", symbols: ["ALPHA"], count: 1 }], active: "main", max: 30 }),
    indexList: { has: (/** @type {string} */ id) => id === "niftybank", meta: () => ({ id: "niftybank", name: "NIFTY BANK", kite: ["NIFTY BANK"] }), list: () => ["ALPHA", "BETA"] },
    instruments: async () => [{ s: "NIFTY BANK", n: "NIFTY BANK" }, { s: "ALPHA", n: "Alpha Ltd" }, { s: "BETA", n: "Beta Ltd" }],
    quotes: async (/** @type {any} */ symbols) => (asked.push(symbols), { quotes: { "NIFTY BANK": { last: 59000, prevClose: 58500 } } }),
    daily: async () => ({ candles: candles(300) }),
  });
  const wb = new WatchBoard({ market: /** @type {any} */ (m), docs: /** @type {any} */ (memory()), now: () => Date.parse("2026-11-30T05:00:00Z") });
  assert.deepEqual(wb.groups().groups.map((g) => [g.id, g.name]), [["indices", "Indices"], ["list:main", "Main"], ["niftybank", "NIFTY BANK"]]);
  wb.arrange(/** @type {any} */ ({ tabs: ["niftybank", "indices", "list:main"] }));
  wb.arrange(/** @type {any} */ ({ group: "niftybank", order: ["BETA", "ALPHA"] }));
  assert.equal(wb.groups().groups[0].id, "niftybank");
  const v = await wb.view({ group: "niftybank", show: ["BETA"] });
  assert.deepEqual(v.rows.map((r) => [r.symbol, r.isIndex]), [["NIFTY BANK", true], ["BETA", false], ["ALPHA", false]]);
  assert.ok(v.rows[0].daily && v.rows[1].daily, "the index and the stocks on screen are read");
  assert.equal(v.rows[2].daily, null, "a row off screen is only quoted");
  assert.equal(v.rows[1].delivery, null);
});

test("another of your lists can be edited without changing which list the engines follow", () => {
  const { MarketService } = require("../market/service");
  const data = { market: { watchlist: ["SBIN"], lists: [{ id: "main", name: "Main", symbols: ["SBIN"] }], activeList: "main" } };
  const svc = Object.create(MarketService.prototype);
  Object.assign(svc, { store: { data, update: (/** @type {any} */ fn) => fn(data) }, now: () => 1, mode: () => "kite" });
  const id = svc.listAction({ action: "add", name: "Swing" }).lists[1].id;
  const out = svc.setListSymbols(id, ["infy", "TCS", "INFY"]);
  assert.equal(out.active, "main");
  assert.deepEqual(out.lists[1].symbols, ["INFY", "TCS"]);
  assert.deepEqual(data.market.watchlist, ["SBIN"]);
  assert.throws(() => svc.setListSymbols("nope", []), /not there/);
});

test("the Indices group: the market's gauges with index figures; a contract has no 52-week range; your order is kept", async () => {
  /**
   * @type {string[]}
   */
  /** @type {any[]} */
  const asked = [];
  const quote = { last: 181, prevClose: 179, open: 180, high: 182, low: 178 };
  const m = market({
    lists: () => ({ lists: [], active: "", max: 30 }),
    instruments: async () => [{ s: "NIFTY 50" }, { s: "INDIA VIX" }, { s: "NIFTY IT" }],
    _call: async (/** @type {any} */ fn) =>
      fn({
        quotes: async (/** @type {any} */ keys) => (asked.push(...keys), Object.fromEntries(keys.map((/** @type {any} */ k) => [k, { ...quote, token: 7, volume: 1 }]))),
        historical: async () => candles(100),
      }),
    daily: async () => ({ candles: candles(400) }),
  });
  const wb = new WatchBoard({ market: /** @type {any} */ (m), docs: /** @type {any} */ (memory()), now: () => Date.parse("2026-11-30T05:00:00Z") });
  wb.arrange(/** @type {any} */ ({ group: "indices", order: ["NIFTY IT"] }));
  const v = await wb.view({ group: "indices" });
  const by = Object.fromEntries(v.rows.map((r) => [r.symbol, r]));
  assert.deepEqual(v.rows.slice(0, 4).map((r) => r.symbol), ["NIFTY IT", "NIFTY 50", "SENSEX", "INDIA VIX"]);
  for (const s of ["GIFT NIFTY", "USDINR FUT", "CRUDE FUT", "GOLD FUT", "SILVER FUT"]) assert.ok(by[s] && !/** @type {{ desk?: unknown }} */ (by[s]).desk, s);
  assert.ok(!by["NIFTY AUTO"], "only what Zerodha lists");
  assert.ok(asked.includes("BSE:SENSEX") && asked.includes("NSEIX:GIFT NIFTY"));
  assert.ok(must(must(by["NIFTY 50"].daily).high52) > 0 && /** @type {{ ret1y: number | null }} */ (/** @type {unknown} */ (must(by["NIFTY 50"].daily))).ret1y !== null);
  assert.equal(must(by["CRUDE FUT"].daily).high52, null);
  assert.ok(/** @type {{ ret1m: number | null }} */ (/** @type {unknown} */ (must(by["CRUDE FUT"].daily))).ret1m !== null);
});

test("Top Gainers and Top Losers: the NIFTY 100 ranked by today's change, only those that moved that way", async () => {
  const members = ["A", "B", "C", "D"];
  const last = { A: 103, B: 95, C: 110, D: 100 };
  const m = market({
    lists: () => ({ lists: [], active: "", max: 30 }),
    indexList: { has: (/** @type {string} */ id) => id === "nifty100", list: () => members, meta: () => ({ name: "NIFTY 100", kite: ["NIFTY 100"] }) },
    instruments: async () => [{ s: "NIFTY 100" }],
    quotes: async (/** @type {any} */ symbols) => ({ quotes: Object.fromEntries(symbols.map((/** @type {string | number} */ s) => [s, { last: last[/** @type {keyof typeof last} */ (s)] || 100, prevClose: 100 }])) }),
  });
  const wb = new WatchBoard({ market: /** @type {any} */ (m), docs: /** @type {any} */ (memory()), now: () => Date.parse("2026-12-03T05:00:00Z") });
  assert.deepEqual(wb.groups().groups.map((g) => g.id), ["indices", "gainers", "losers", "nifty100"]);
  const up = await wb.view({ group: "gainers" });
  assert.deepEqual(up.rows.map((r) => [r.symbol, r.isIndex]), [["NIFTY 100", true], ["C", false], ["A", false]]);
  const down = await wb.view({ group: "losers" });
  assert.deepEqual(down.rows.map((r) => r.symbol), ["NIFTY 100", "B"]);
  assert.equal(down.group, "losers");
  wb.arrange(/** @type {any} */ ({ tabs: ["nifty100", "losers", "gainers", "indices"] }));
  assert.deepEqual(wb.groups().groups.map((g) => g.id), ["nifty100", "losers", "gainers", "indices"]);
});

test("a list still being read: its first look waits, the next ones answer at once; a call that cannot be read is not asked for on every look", async () => {
  let now = Date.parse("2026-11-30T05:00:00Z");
  /** @type {string[]} */ const asked = [];
  const wb = new WatchBoard({
    now: () => now,
    market: /** @type {any} */ (market({
      quotes: async () => ({ quotes: { ALPHA: { last: 181, time: "2026-11-30 10:30:00" }, BETA: { last: 50, time: "2026-11-30 10:30:00" } } }),
      verdict: (/** @type {string} */ s) => {
        asked.push(s);
        return s === "ALPHA" ? Promise.reject(new Error("not now")) : new Promise(() => {}); // BETA never comes
      },
    })),
  });
  const look = async () => {
    const t = Date.now();
    await wb.view();
    return Date.now() - t;
  };
  assert.ok((await look()) > 2000);
  now += 3000;
  assert.ok((await look()) < 1500);
  assert.deepEqual(asked, ["ALPHA", "BETA"]); // ALPHA failed a moment ago: left alone for now
});
