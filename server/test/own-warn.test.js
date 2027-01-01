"use strict";
// 1 Jan 2027: the owner's own losing record that fits the order being written (this stock, this side, this time of day) is said on
// the ticket, once, and only where the record carries it: server/trading/ownrecord.js ownWarn, server/realfeedback.js warn,
// server/trading/service.js _nudges
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const O = require("../trading/ownrecord");
const { TradingService } = require("../trading/service");

const quiet = { log() {}, warn() {}, error() {} };
const DAYS = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29"];
/** Rows as tradeOf() makes them: `n` trades of about `pct` % each (a little apart, as real ones are), spread over `days` sessions. */
const rows = (/** @type {number} */ n, /** @type {number} */ pct, /** @type {any} */ { symbol = "SBIN", side = "long", min = 630, days = 6, from = 0 } = {}) =>
  Array.from({ length: n }, (_, i) => {
    const v = pct + ((i % 3) - 1) * 0.05;
    return { day: DAYS[(from + i) % days], min, symbol, side, net: v * 100, v, grade: null, setup: null, setupName: "" };
  });
const own = (/** @type {any[]} */ ...lists) => O.ownTrades(/** @type {any} */ (lists.flat()));

test("the ticket's own-record line: only a loss beyond its own error, on enough trades and sessions, and worse than the rest", () => {
  const good = rows(12, 0.3);
  // this stock: six trades over four sessions that lost, the others made money
  const a = own(good, rows(6, -0.5, { symbol: "HINDCOPPER", days: 4 }));
  assert.equal(O.ownWarn(a, { symbol: "HINDCOPPER", side: "long", min: 630 }), "Your own trades in HINDCOPPER: 6 trades over 4 sessions lost 0.50% each after charges (0% won). Your other trades made 0.30% each.");
  assert.equal(O.ownWarn(a, { symbol: "SBIN", side: "long", min: 630 }), "", "nothing is said of a stock that has paid");
  assert.equal(O.ownWarn(a, { symbol: "INFY", side: "long", min: 630 }), "", "nor of one never traded");
  // too few trades, too few sessions
  assert.equal(O.ownWarn(own(good, rows(4, -0.5, { symbol: "HINDCOPPER", days: 4 })), { symbol: "HINDCOPPER", side: "long", min: 630 }), "");
  assert.equal(O.ownWarn(own(good, rows(9, -0.5, { symbol: "HINDCOPPER", days: 2 })), { symbol: "HINDCOPPER", side: "long", min: 630 }), "");
  // a loss inside its own error is luck until shown otherwise: wins and losses that come to a little under zero
  const mixed = [0.9, -1.1, 0.8, -1.0, 0.7, -0.6].map((v, i) => ({ ...rows(1, 0, { symbol: "HINDCOPPER" })[0], day: DAYS[i], v, net: v * 100 }));
  const m = own(good, mixed);
  const cut = /** @type {any} */ (m.byStock.find((x) => x.id === "HINDCOPPER"));
  assert.ok(cut.avgPct < 0 && cut.t > O.WARN.t, `${cut.avgPct} ${cut.t}`);
  assert.equal(O.ownWarn(m, { symbol: "HINDCOPPER", side: "long", min: 630 }), "");
  // every trade is of this kind: there is nothing to set it against, and the desk's line already gives the whole record
  assert.equal(O.ownWarn(own(rows(8, -0.5, { symbol: "HINDCOPPER" })), { symbol: "HINDCOPPER", side: "long", min: 630 }), "");
  // no trades at all, no record
  assert.equal(O.ownWarn(own(), { symbol: "SBIN", side: "long", min: 630 }), "");
  assert.equal(O.ownWarn(/** @type {any} */ (null), { symbol: "SBIN", side: "long", min: 630 }), "");
});

test("the side and the time of day are read the same way; one line, the worst of them", () => {
  // shorts lose, longs make money
  const s = own(rows(12, 0.3), rows(8, -0.4, { side: "short", symbol: "INFY" }));
  assert.match(O.ownWarn(s, { symbol: "TCS", side: "short", min: 630 }), /^Your own trades on the short side: 8 trades over 6 sessions lost 0\.41% each after charges \(0% won\)\. Your other trades made 0\.30% each\.$/);
  assert.equal(O.ownWarn(s, { symbol: "TCS", side: "long", min: 630 }), "");
  // entries after 2:45 PM lose, the rest of the day pays
  const late = own(rows(12, 0.3), rows(7, -0.6, { min: 14 * 60 + 50, symbol: "INFY" }));
  assert.match(O.ownWarn(late, { symbol: "TCS", side: "long", min: 14 * 60 + 55 }), /^Your own trades entered after 2:45: 7 trades over 6 sessions lost 0\.61% each after charges \(0% won\)\. Your other trades made 0\.30% each\.$/);
  assert.equal(O.ownWarn(late, { symbol: "TCS", side: "long", min: 11 * 60 }), "", "another part of the day");
  assert.equal(O.ownWarn(late, { symbol: "TCS", side: "long" }), "", "no time given: the time of day is not judged");
  // the stock and the side both fit: the one furthest below zero against its own error is the line
  const both = own(rows(20, 0.3), rows(6, -0.2, { side: "short", symbol: "INFY" }), rows(6, -0.9, { side: "short", symbol: "HINDCOPPER" }));
  const byStock = /** @type {any} */ (both.byStock.find((x) => x.id === "HINDCOPPER"));
  const bySide = /** @type {any} */ (both.bySide.find((x) => x.id === "short"));
  const said = O.ownWarn(both, { symbol: "HINDCOPPER", side: "short", min: 630 });
  assert.match(said, byStock.t < bySide.t ? /^Your own trades in HINDCOPPER: / : /^Your own trades on the short side: /);
  assert.equal(said.split("Your own trades").length, 2, "one line");
  // a stock traded both ways: the side that loses is named with the stock, the side that pays is not warned about
  const two = own(rows(20, 0.3), rows(6, 0.4, { symbol: "HINDCOPPER" }), rows(6, -0.9, { side: "short", symbol: "HINDCOPPER" }));
  assert.match(O.ownWarn(two, { symbol: "HINDCOPPER", side: "short", min: 630 }), /^Your own trades in HINDCOPPER on the short side: 6 trades /);
  assert.equal(O.ownWarn(two, { symbol: "HINDCOPPER", side: "long", min: 630 }), "");
  assert.deepEqual(two.byStockSide.map((x) => [x.id, x.n]).sort(), [["HINDCOPPER long", 6], ["HINDCOPPER short", 6], ["SBIN long", 20]]);
  // the whole record by stock is there for the Record page
  assert.deepEqual(both.byStock.map((x) => [x.id, x.n]).sort(), [["HINDCOPPER", 6], ["INFY", 6], ["SBIN", 20]]);
});

/* ------------------------------------------------------------------ the order path */
function desk(/** @type {string} */ hm = "11:00") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-warn-"));
  const store = { data: { trading: { enabled: true, maxQty: 1000, maxValue: 1e7, protection: 2, shield: { on: false } } }, update: (/** @type {any} */ fn) => fn(store.data) };
  const json = (/** @type {any} */ data) => ({ ok: true, status: 200, json: async () => ({ status: "success", data }), text: async () => "" });
  /** @type {any[]} */ const net = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const p = new URL(url).pathname;
    if ((init.method || "GET") === "GET") return json(p === "/portfolio/positions" ? { net, day: net } : p === "/user/margins" ? { equity: { net: 1e6, available: {}, utilised: {} } } : []);
    return json({ order_id: "Z1" });
  };
  const market = { kiteAuth: () => ({ apiKey: "k", accessToken: "t", apiSecret: "s" }), kiteState: () => ({ connected: true }), forgetSession() {}, _liveQuote: () => ({ last: 801 }), quotes: async () => ({ quotes: {} }) };
  const svc = new TradingService({ dir, store: /** @type {any} */ (store), market: /** @type {any} */ (market), fetchImpl, now: () => Date.parse(`${DAYS[0]}T${hm}:00+05:30`), log: quiet, gapMs: 0 });
  return { svc, net };
}
const ticket = (/** @type {any} */ x = {}) => ({ exchange: "NSE", symbol: "SBIN", product: "MIS", side: "BUY", type: "MARKET", quantity: 5, refPrice: 800, ...x });

test("on the ticket: an intraday entry is told the stock, the side and the minute; an exit, a delivery order and a fault say nothing", async () => {
  const d = desk("14:50");
  /** @type {any[]} */ const asked = [];
  d.svc.ownWarn = (o) => {
    asked.push(o);
    return o.side === "short" ? "Your own trades on the short side: 8 trades over 6 sessions lost 0.40% each after charges (0% won). Your other trades made 0.30% each." : "";
  };
  const nudges = async (/** @type {any} */ x = {}) => /** @type {any[]} */ ((await d.svc.preview(ticket(x))).nudges || []);
  const warns = async (/** @type {any} */ x) => (await nudges(x)).filter((n) => n.level === "warn").map((n) => n.text);
  assert.doesNotMatch((await warns({})).join(" "), /Your own trades/);
  assert.deepEqual(asked, [{ symbol: "SBIN", side: "long", min: 14 * 60 + 50 }]);
  // a sale with nothing held is a new short: the short side's record is the one that fits
  assert.ok((await warns({ side: "SELL" })).includes("Your own trades on the short side: 8 trades over 6 sessions lost 0.40% each after charges (0% won). Your other trades made 0.30% each."));
  assert.deepEqual(asked[1], { symbol: "SBIN", side: "short", min: 14 * 60 + 50 });
  // delivery is not an intraday entry
  asked.length = 0;
  await warns({ product: "CNC" });
  assert.deepEqual(asked, []);
  // a sale that closes what is held is an exit: nothing is asked and nothing is said
  d.net.push({ tradingsymbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 5, average_price: 800, last_price: 801, buy_quantity: 5, sell_quantity: 0 });
  assert.deepEqual(await nudges({ side: "SELL" }), []);
  assert.deepEqual(asked, []);
  d.net.length = 0;
  // the record cannot be read: the ticket is none the worse
  d.svc.ownWarn = () => {
    throw new Error("journal down");
  };
  assert.ok(Array.isArray((await d.svc.preview(ticket())).nudges));
  assert.doesNotMatch((await warns({})).join(" "), /Your own trades/);
});

test("1 Jan 2027: how far the owner's own trades went against and for them before they ended; nothing under twelve trades with a price path", () => {
  // the journal's excursion becomes the two distances; a trade never followed on bars has none
  const trip = { open: false, intraday: true, exchange: "NSE", net: 120, entryAvg: 100, qty: 10, side: "long", symbol: "SBIN", entryAt: Date.parse("2026-12-21T10:00:00+05:30"), exitAt: Date.parse("2026-12-21T11:00:00+05:30") };
  const seen = /** @type {any} */ (O.tradeOf(/** @type {any} */ ({ ...trip, exc: { maePct: -0.4, mfePct: 0.9 } }), new Map()));
  assert.deepEqual([seen.against, seen.forIt], [0.4, 0.9]);
  const bare = /** @type {any} */ (O.tradeOf(/** @type {any} */ (trip), new Map()));
  assert.equal("against" in bare, false);
  // eight winners that dipped 0.1 to 0.8% and ran 1%; six losers that fell 1% after being 0.2 to 0.7% up
  const won = rows(8, 0.5).map((r, i) => ({ ...r, net: 50, against: 0.1 * (i + 1), forIt: 1 }));
  const lost = rows(6, -0.5).map((r, i) => ({ ...r, net: -50, against: 1, forIt: 0.2 + 0.1 * i }));
  const r = /** @type {any} */ (O.ownReach(/** @type {any} */ ([...won, ...lost, ...rows(5, 0.2)])));
  assert.deepEqual([r.n, r.against, r.forIt], [14, 0.75, 1]);
  assert.deepEqual([r.winners, r.losers], [{ n: 8, against: 0.63 }, { n: 6, forIt: 0.45 }]);
  assert.equal(r.text, "On 14 trades with a price path, half went 0.75% or more against you before they ended and half went 1.00% or more your way. Three in four of your 8 winners never went more than 0.63% against you. Half of your 6 losers had been 0.45% or more in profit.");
  // too few: the count and what is needed, no sentence
  assert.deepEqual(O.ownReach(/** @type {any} */ (won)), { n: 8, need: 12, text: "" });
  assert.equal(own(won, lost).reach.n, 14, "it is part of the owner's trades as the Record page reads them");
  assert.equal(own(rows(20, 0.2)).reach.text, "");
});

test("1 Jan 2027: the price path of closed trades is measured without a press: what is still to do, done once, a failed read not asked for again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "own-paths-"));
  const store = { data: /** @type {any} */ ({}), update: (/** @type {(d: any) => void} */ fn) => fn(store.data) };
  const at = (/** @type {string} */ hhmm) => Date.parse(`2026-12-21T${hhmm}:00+05:30`);
  let down = false;
  const asked = /** @type {string[]} */ ([]);
  const market = {
    ticker: null,
    kiteState: () => ({ connected: false }),
    kiteAuth: () => null,
    minuteBarsBetween: async (/** @type {string} */ symbol, /** @type {number} */ from, /** @type {number} */ to) => {
      asked.push(symbol);
      if (down) throw new Error("no answer");
      // a minute bar each minute: 0.5 below and 1 above the 800 entry while the trade is open
      return Array.from({ length: Math.ceil((to - from) / 60000) }, (_, i) => ({ t: from + i * 60000, o: 800, h: 808, l: 796, c: 800, v: 10 }));
    },
  };
  const svc = new TradingService(/** @type {any} */ ({ dir, store, market, now: () => at("16:30"), log: quiet }));
  let n = 0;
  const fill = (/** @type {string} */ symbol, /** @type {string} */ hhmm, /** @type {string} */ side, /** @type {number} */ px) => ({ id: `p${(n += 1)}`, exchange: "NSE", symbol, side, qty: 10, price: px, product: "MIS", at: at(hhmm) });
  svc.journal.add(/** @type {any} */ ([fill("SBIN", "09:30", "BUY", 800), fill("SBIN", "10:30", "SELL", 804), fill("TCS", "11:00", "BUY", 800), fill("TCS", "11:40", "SELL", 798)]), "kite");
  assert.equal(svc.excursionsBehind(), 2);
  const r = await svc.excursions({ limit: 25 });
  assert.deepEqual([r.done, r.failed, r.left], [2, [], 0]);
  assert.equal(svc.excursionsBehind(), 0, "measured once, never again");
  const trips = svc.journal.trips({});
  assert.deepEqual(trips.map((t) => [t.symbol, /** @type {any} */ (t.exc).maePct, /** @type {any} */ (t.exc).mfePct]), [["SBIN", -0.5, 1], ["TCS", -0.5, 1]]);
  // the Record page's measure reads them
  const row = /** @type {any} */ (O.tradeOf(/** @type {any} */ (trips[0]), new Map()));
  assert.deepEqual([row.against, row.forIt], [0.5, 1]);
  // a trade whose bars cannot be read: counted as a failure, and the supervisor is not sent round again for it in this run
  svc.journal.add(/** @type {any} */ ([fill("INFY", "12:00", "BUY", 800), fill("INFY", "12:30", "SELL", 801)]), "kite");
  down = true;
  assert.equal(svc.excursionsBehind(), 1);
  const bad = await svc.excursions({ limit: 25 });
  assert.deepEqual([bad.done, bad.failed], [0, ["INFY: no answer"]]);
  assert.equal(svc.excursionsBehind(), 0);
  down = false;
  assert.equal((await svc.excursions({ limit: 25 })).done, 1, "the Journal's button still measures it");
  assert.equal(asked.filter((s) => s === "SBIN").length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
