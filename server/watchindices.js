"use strict";
// The Watchlist's "Indices" group (29 Nov 2026, the owner: "SENSEX, NIFTY 50, India VIX, Dollar, Crude oil, GIFT NIFTY, all other
// NIFTY sector indices and many others"): the market's own gauges, with the figures that mean something for an index — the day,
// the 52-week range, the week's, month's and year's move, RSI, the moving averages and the desk's daily score. No delivery,
// volume, circuit or open-interest columns: an index has none. Reads only.
//
// The dollar, crude, gold and silver are the busiest near-month futures Zerodha quotes (CDS, MCX); GIFT NIFTY is the future at
// GIFT City. A contract lives only a few months, so it has no 52-week range or yearly move.

const { contextKeys, front } = require("./market/context");
const { summarize } = require("./market/analyze");

const IST = 5.5 * 3600000;
const { num, r2 } = require("./figures");
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

// [symbol Zerodha uses, the index's full name as NSE writes it (never shortened), section]
const NSE = [
  ["NIFTY 50", "NIFTY 50", "Market"],
  ["SENSEX", "SENSEX", "Market"],
  ["INDIA VIX", "INDIA VIX", "Market"],
  ["NIFTY BANK", "NIFTY BANK", "Broad"],
  ["NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES", "Broad"],
  ["NIFTY NEXT 50", "NIFTY NEXT 50", "Broad"],
  ["NIFTY 100", "NIFTY 100", "Broad"],
  ["NIFTY 200", "NIFTY 200", "Broad"],
  ["NIFTY 500", "NIFTY 500", "Broad"],
  ["NIFTY MID SELECT", "NIFTY MIDCAP SELECT", "Broad"],
  ["NIFTY MIDCAP 50", "NIFTY MIDCAP 50", "Broad"],
  ["NIFTY MIDCAP 100", "NIFTY MIDCAP 100", "Broad"],
  ["NIFTY SMLCAP 100", "NIFTY SMALLCAP 100", "Broad"],
  ["NIFTY IT", "NIFTY IT", "Sector"],
  ["NIFTY AUTO", "NIFTY AUTO", "Sector"],
  ["NIFTY PHARMA", "NIFTY PHARMA", "Sector"],
  ["NIFTY HEALTHCARE", "NIFTY HEALTHCARE", "Sector"],
  ["NIFTY FMCG", "NIFTY FMCG", "Sector"],
  ["NIFTY METAL", "NIFTY METAL", "Sector"],
  ["NIFTY PSU BANK", "NIFTY PSU BANK", "Sector"],
  ["NIFTY PVT BANK", "NIFTY PRIVATE BANK", "Sector"],
  ["NIFTY ENERGY", "NIFTY ENERGY", "Sector"],
  ["NIFTY OIL AND GAS", "NIFTY OIL & GAS", "Sector"],
  ["NIFTY REALTY", "NIFTY REALTY", "Sector"],
  ["NIFTY MEDIA", "NIFTY MEDIA", "Sector"],
  ["NIFTY CONSR DURBL", "NIFTY CONSUMER DURABLES", "Sector"],
  ["NIFTY CONSUMPTION", "NIFTY INDIA CONSUMPTION", "Theme"],
  ["NIFTY INFRA", "NIFTY INFRASTRUCTURE", "Theme"],
  ["NIFTY COMMODITIES", "NIFTY COMMODITIES", "Theme"],
  ["NIFTY PSE", "NIFTY PSE", "Theme"],
  ["NIFTY CPSE", "NIFTY CPSE", "Theme"],
  ["NIFTY MNC", "NIFTY MNC", "Theme"],
  ["NIFTY SERV SECTOR", "NIFTY SERVICES SECTOR", "Theme"],
];
// the world: their short names are the ones the live stream already uses
const WORLD = [
  ["GIFT NIFTY", "GIFT NIFTY", "World"],
  ["USDINR FUT", "US Dollar / Rupee", "World"],
  ["CRUDE FUT", "Crude oil (MCX)", "World"],
  ["GOLD FUT", "Gold (MCX)", "World"],
  ["SILVER FUT", "Silver (MCX)", "World"],
];
const INDEX_LIST = [...NSE.slice(0, 3), ...WORLD, ...NSE.slice(3)];

function worldKeys(/** @type {number} */ now) {
  const plan = contextKeys(now);
  const d = new Date(now + IST);
  const silver = [0, 1, 2, 3].map((a) => {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + a, 1));
    return `MCX:SILVERM${String(m.getUTCFullYear()).slice(2)}${MONTHS[m.getUTCMonth()]}FUT`;
  });
  return { "GIFT NIFTY": [plan.gift], "USDINR FUT": plan.usdinr, "CRUDE FUT": plan.crude, "GOLD FUT": plan.gold, "SILVER FUT": silver };
}

/** What a run of daily closes says, with today's price as the newest one. */
function dailyOf(/** @type {Candle[] | null | undefined} */ candles, /** @type {Quoted | null} */ quote, /** @type {string} */ today, /** @type {unknown} */ full) {
  let c = (candles || []).filter((x) => x && num(x.c));
  if (!c.length) return null;
  if (quote && num(quote.last)) {
    const lastDay = String(c[c.length - 1].t).slice(0, 10);
    const bar = { t: today, o: quote.open || quote.last, h: quote.high || quote.last, l: quote.low || quote.last, c: quote.last, v: 0 };
    if (lastDay === today) c = [...c.slice(0, -1), bar];
    else if (Number(quote.open) > 0 && quote.last !== c[c.length - 1].c) c = [...c, bar];
  }
  const closes = c.map((x) => x.c);
  const last = closes[closes.length - 1];
  const move = (/** @type {number} */ n) => (closes.length > n ? r2((last / closes[closes.length - 1 - n] - 1) * 100) : null);
  const avg = (/** @type {number} */ n) => (closes.length >= n ? r2(closes.slice(-n).reduce((a, b) => a + b, 0) / n) : null);
  const year = c.slice(-252);
  const s = summarize(c, {});
  return {
    ret1w: move(5),
    ret1m: move(21),
    ret1y: full ? move(250) : null,
    dma50: avg(50),
    dma200: avg(200),
    high52: full ? r2(Math.max(...year.map((x) => x.h))) : null,
    low52: full ? r2(Math.min(...year.map((x) => x.l))) : null,
    rsi: s.enoughData ? r2(s.rsi14) : null,
    score: s.enoughData ? s.score : null,
    label: s.enoughData ? s.label : null,
  };
}

/**
 * @param board the WatchBoard (for its history cache and queue)
 * @param order your dragged order of the symbols
 */
async function indicesView(/** @type {WatchBoard} */ board, /** @type {{ order?: string[], wait?: number }} */ { order = [], wait = 2500 } = {}) {
  const { market } = board;
  const now = board.now();
  const today = new Date(now + IST).toISOString().slice(0, 10);
  /** @type {{ quotes?: string }} */ const failed = {};
  if (market.mode() !== "kite") return { rows: [], failed };
  /** @type {Set<string> | null} */ let known = null;
  try {
    known = new Set((await market.instruments()).map((x) => x.s));
  } catch (_) {
    known = null;
  }
  const nse = NSE.filter(([s]) => s === "SENSEX" || !known || !known.size || known.has(s));
  const world = worldKeys(now);
  const keys = [...nse.map(([s]) => (s === "SENSEX" ? "BSE:SENSEX" : `NSE:${s}`)), ...Object.values(world).flat()];
  /** @type {Record<string, Quoted>} */ let raw = {};
  try {
    raw = /** @type {Record<string, Quoted>} */ (/** @type {unknown} */ (await market._call((k) => k.quotes(keys))));
  } catch (err) {
    failed.quotes = (err && err.message) || "could not be read";
  }
  // the market context tells the live stream which contracts these short names are
  if (typeof market.context === "function") await Promise.resolve(market.context()).catch(() => {});

  const rank = new Map(order.map((s, i) => [s, i]));
  const defs = INDEX_LIST.filter(([s]) => WORLD.some((w) => w[0] === s) || nse.some((n) => n[0] === s))
    .map((d, i) => ({ d, r: rank.has(d[0]) ? /** @type {number} */ (rank.get(d[0])) : 1000 + i }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.d);

  const rows = defs.map(([symbol, name, section]) => {
    const spot = /** @type {Record<string, string[]>} */ (world);
    const isWorld = Boolean(spot[symbol]);
    /** @type {Quoted | null} */ let quote = null;
    let contract = "";
    if (isWorld) {
      const q = front(/** @type {Parameters<typeof front>[0]} */ (/** @type {unknown} */ (raw)), spot[symbol]);
      if (q) {
        quote = q;
        contract = q.key;
      }
    } else quote = raw[symbol === "SENSEX" ? "BSE:SENSEX" : `NSE:${symbol}`] || null;
    return { symbol, name, section, quote, contract, desk: !isWorld, daily: /** @type {ReturnType<typeof dailyOf>} */ (null), pending: false };
  });

  // a year of history each, read in the background a few at a time and kept for the day
  const reads = rows.map((row) => {
    const token = row.contract && row.quote ? row.quote.token : null;
    if (row.contract && !token) return null;
    return board._history(row.contract || row.symbol, token);
  });
  await Promise.race([Promise.all(reads.filter(Boolean)), new Promise((r) => setTimeout(r, wait))]);
  for (const row of rows) {
    const key = row.contract || row.symbol;
    const kept = board._candles.get(key);
    if (kept) row.daily = dailyOf(kept.candles, row.quote, today, !row.contract);
    else row.pending = board._queue.has(key);
  }
  return { rows, failed };
}

module.exports = { indicesView, dailyOf, INDEX_LIST };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./watchboard").WatchBoard>} WatchBoard */
/** @typedef {import("./types/market").DayBar} Candle */
/** @typedef {{ last: number, open?: number, high?: number, low?: number, token?: number | null, key?: string }} Quoted */
