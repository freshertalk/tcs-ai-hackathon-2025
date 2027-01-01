"use strict";
// What the owner's OWN orders and trades cost and made (30 December 2026) — docs/architecture/55-real-feedback.md
//
//   SLIPPAGE   Each real order's fill (the journal, Zerodha's own trades) against the price known when it was sent: the price the page
//              showed at the press, else the last price on the stream; a stop-loss against its trigger. In %, positive = worse.
//              Market orders, stop-losses and limits that could fill at once count. A limit left waiting is listed apart: it can only
//              fill at its own price or better, so counting it would hide what the others give away.
//   IN USE     From RULE.minOrders orders over RULE.minDays sessions the measured figure replaces the assumed one (market/costs.js).
//              Thirty is where an average of such differences settles; five sessions, so that one wild day does not set it. A figure
//              ABOVE the assumed one is used as it is. A LOWER one makes every plan look better, so it is believed only as far as the
//              orders prove it: the average plus twice its error, by whole sessions. Always between RULE.min and RULE.max.
//   TRADES     The closed intraday round trips of the journal, after Zerodha's charges, by the grade and set-up the desk's plan had
//              when the entry was sent, and by time of day. They are never added to the desk's own calls, which are followed on bars.
//
// Pure: no clock, no network, no record. Paper fills never come here: the journal holds only Zerodha's own.

const { SLIP_PCT } = require("../market/costs");
const { standOf } = require("../market/standing");
const { slipOf } = require("../market/sniper");
const { bucketOf, BUCKETS } = require("../market/tradecore");

const IST = 5.5 * 3600 * 1000;
const RULE = { minOrders: 30, minDays: 5, min: 0.01, max: 0.25, wild: 3, step: 0.005, days: 200 };
const CASH = new Set(["NSE", "BSE"]);
/** @type {Record<string, string>} */ const TYPES = { market: "Market orders", stop: "Stop-losses", limit: "Limits filled at once", waiting: "Limits left waiting" };

const { num, r3 } = require("../figures");
const dayOf = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / 60000);
const many = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The journal's fills by order: { "BUY:1234": { qty, price (average), at } }. Hand-typed fills of an early version are left out. */
function fillsByOrder(/** @type {Fill[]} */ fills) {
  /** @type {Map<string, OrderFill>} */ const m = new Map();
  for (const f of fills || []) {
    if (!f || !f.orderId || f.source === "manual" || !(f.qty > 0) || !(f.price > 0)) continue;
    const k = `${f.side}:${f.orderId}`;
    const o = m.get(k) || { qty: 0, value: 0, at: f.at };
    o.qty += f.qty;
    o.value += f.qty * f.price;
    o.at = Math.min(o.at, f.at);
    m.set(k, o);
  }
  for (const o of m.values()) o.price = o.value / o.qty;
  return m;
}

/** What an order was: "market" | "stop" | "limit" (could fill at once) | "waiting", and the price its fill is held against. */
function expectedOf(/** @type {SentOrder} */ o) {
  if (o.type === "SL" || o.type === "SL-M") return num(o.trigger) && o.trigger > 0 ? { kind: "stop", price: o.trigger } : null;
  const known = num(o.shown) && o.shown > 0 ? o.shown : num(o.last) && o.last > 0 ? o.last : null;
  if (o.type === "MARKET") return known ? { kind: "market", price: known } : null;
  if (o.type !== "LIMIT" || !num(o.limit) || !(o.limit > 0)) return null;
  const now = num(o.last) && o.last > 0 ? o.last : known; // could it fill at once? The stream's price says, not the page's
  if (!now) return null;
  return (o.side === "BUY" ? o.limit >= now : o.limit <= now) ? { kind: "limit", price: known } : { kind: "waiting", price: o.limit };
}

/**
 * One sent order and its fills → a measured row, or null when it cannot be measured (not filled, no price known, changed after it had filled in part, not a cash share).
 * @param {SentOrder} sent
 * @param {OrderFill} [fill]
 */
function rowOf(sent, fill) {
  if (!sent || !fill || sent.mixed || !CASH.has(sent.exchange)) return null;
  const x = expectedOf(sent);
  const pct = x ? slipOf({ side: sent.side, expected: Number(x.price), filled: Number(fill.price) }) : null;
  if (!x || pct === null || Math.abs(pct) > RULE.wild) return null; // further than that is another price, not slippage
  return { id: sent.id, day: dayOf(sent.at), min: minOf(sent.at), symbol: sent.symbol, side: sent.side, kind: x.kind, expected: Number(x.price), filled: r3(fill.price), qty: fill.qty, pct };
}

/** The average of `v`, its error and t, the rows of one session counted together. @param rows - [{ day, v }], or { day, v, k }: v the sum of k results */
function meanOf(/** @type {Row[]} */ rows) {
  const n = rows.reduce((a, r) => a + (r.k === undefined ? 1 : r.k), 0);
  if (!n) return { n: 0, sessions: 0, avg: null, se: null, t: null };
  const avg = rows.reduce((a, r) => a + r.v, 0) / n;
  /** @type {Map<string, number>} */ const by = new Map();
  for (const r of rows) by.set(r.day, (by.get(r.day) || 0) + (r.v - avg * (r.k === undefined ? 1 : r.k)));
  const g = by.size;
  const se = g > 1 ? Math.sqrt(([...by.values()].reduce((a, x) => a + x * x, 0) * g) / (g - 1)) / n : null;
  return { n, sessions: g, avg, se, t: se !== null && se > 1e-9 ? avg / se : null };
}

/**
 * The rows by `key`, each part with its label and what `value` says of it, the largest first.
 * @template R
 * @template {{ n: number }} C
 * @param {R[]} rows
 * @param {(r: R) => string | null | undefined} key
 * @param {(k: string, list: R[]) => string} label
 * @param {(list: R[]) => C} value
 */
const cutsOf = (rows, key, label, value) => {
  /** @type {Map<string, R[]>} */ const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (k !== null && k !== undefined && k !== "") m.set(k, [...(m.get(k) || []), r]);
  }
  return [...m].map(([k, list]) => ({ id: k, label: label(k, list), ...value(list) })).sort((a, b) => b.n - a.n);
};
const timeLabel = (/** @type {string} */ k) => (BUCKETS.find((b) => b.id === k) || { label: "other times" }).label;

/**
 * The slippage of the owner's orders. @param rows rowOf()
 * Returns { n, sessions, avgPct, errPct, usedPct (null = the assumed one stays), text, bySide, byType, byTime, waiting }
 */
function slippage(/** @type {MeasuredRow[]} */ rows) {
  const cut = (/** @type {MeasuredRow[]} */ list) => {
    const m = meanOf(list.map((r) => ({ day: r.day, v: r.pct })));
    return { n: m.n, sessions: m.sessions, avgPct: r3(m.avg) };
  };
  const on = rows.filter((r) => r.kind !== "waiting");
  const m = meanOf(on.map((r) => ({ day: r.day, v: r.pct })));
  const enough = m.n >= RULE.minOrders && m.sessions >= RULE.minDays;
  let used = null;
  if (enough && m.avg !== null) {
    const fair = m.avg >= SLIP_PCT ? m.avg : Math.min(SLIP_PCT, m.avg + 2 * (m.se || 0));
    used = r3(Math.min(RULE.max, Math.max(RULE.min, Math.round(fair / RULE.step) * RULE.step)));
  }
  return {
    n: m.n,
    sessions: m.sessions,
    avgPct: r3(m.avg),
    errPct: r3(m.se),
    usedPct: used,
    text: enough ? `measured on ${m.n} of your own orders over ${m.sessions} sessions` : `assumed; ${m.n} of the ${RULE.minOrders} real orders and ${m.sessions} of the ${RULE.minDays} sessions needed to measure it are in`,
    bySide: cutsOf(
      on,
      (r) => r.side,
      (k) => (k === "BUY" ? "Buys" : "Sells"),
      cut
    ),
    byType: cutsOf(
      rows,
      (r) => r.kind,
      (k) => TYPES[k],
      cut
    ),
    byTime: cutsOf(on, (r) => bucketOf(r.min).id, timeLabel, cut),
    waiting: cut(rows.filter((r) => r.kind === "waiting")),
  };
}

/** How far the price went against the trade and for it while it was open, % of the entry (the journal's excursions); {} when not measured. */
/** @returns {{ against?: number, forIt?: number }} */
function pathOf(/** @type {Trip} */ t) {
  const e = /** @type {{ exc?: { maePct?: number, mfePct?: number } | null }} */ (t).exc;
  return e && num(e.maePct) && num(e.mfePct) ? { against: Math.abs(e.maePct), forIt: Math.max(0, e.mfePct) } : {};
}

/**
 * The next trade's stop and target, seen from the owner's own trades (1 Jan 2027, docs/architecture/76 point 22): how far trades went
 * against the owner and for the owner before they ended. Four facts, each a middle or a three-quarter mark of the owner's own trades;
 * nothing is said under REACH.trades trades with a price path. A measure to set a stop and a target by, not a plan.
 */
const REACH = { trades: 12 };
function quantile(/** @type {number[]} */ list, /** @type {number} */ q) {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const x = (s.length - 1) * q;
  const lo = Math.floor(x);
  return Math.round((s[lo] + (x - lo) * (s[Math.min(s.length - 1, lo + 1)] - s[lo])) * 100) / 100;
}
function ownReach(/** @type {TradeOfOut[]} */ rows) {
  const seen = rows.filter((r) => num(r.against) && num(r.forIt));
  if (seen.length < REACH.trades) return { n: seen.length, need: REACH.trades, text: "" };
  const won = seen.filter((r) => r.net > 0);
  const lost = seen.filter((r) => r.net <= 0);
  const of = (/** @type {TradeOfOut[]} */ list, /** @type {"against" | "forIt"} */ k, /** @type {number} */ q) => quantile(list.map((r) => Number(r[k])), q);
  const out = { n: seen.length, need: REACH.trades, against: of(seen, "against", 0.5), forIt: of(seen, "forIt", 0.5), winners: { n: won.length, against: of(won, "against", 0.75) }, losers: { n: lost.length, forIt: of(lost, "forIt", 0.5) } };
  const parts = [`On ${many(out.n, "trade")} with a price path, half went ${Number(out.against).toFixed(2)}% or more against you before they ended and half went ${Number(out.forIt).toFixed(2)}% or more your way.`];
  if (won.length >= 5) parts.push(`Three in four of your ${won.length} winners never went more than ${Number(out.winners.against).toFixed(2)}% against you.`);
  if (lost.length >= 5) parts.push(`Half of your ${lost.length} losers had been ${Number(out.losers.forIt).toFixed(2)}% or more in profit.`);
  return { ...out, text: parts.join(" ") };
}

/** A closed intraday trade of the journal with what the desk's plan said when its entry was sent. @param sent Map order id → sent order */
function tradeOf(/** @type {Trip} */ t, /** @type {Map<string, SentOrder>} */ sent) {
  if (!t || t.open || !t.intraday || !CASH.has(t.exchange) || !num(t.net) || !(t.entryAvg > 0) || !(t.qty > 0)) return null;
  const side = t.side === "long" ? "BUY" : "SELL";
  const plan = (t.orderShares || []).map(([k]) => (k.startsWith(`${side}:`) ? sent.get(k.slice(side.length + 1)) : null)).find((o) => o && (o.grade || o.setup));
  return { day: dayOf(t.exitAt), min: minOf(t.entryAt), symbol: t.symbol, side: t.side, net: t.net, v: (t.net / (t.entryAvg * t.qty)) * 100, grade: (plan && plan.grade) || null, setup: (plan && plan.setup) || null, setupName: (plan && plan.setupName) || "", ...pathOf(t) };
}

/** @type {Record<string, string>} */ const WORD = { proven: "Proven", losing: "Losing", "not proven": "Not proven yet" };
/** "14 trades over 9 sessions made 0.08% each after charges. Not proven yet." */
function sayTrades(/** @type {TradesCut} */ s) {
  if (!s || !s.n) return "no finished trade yet";
  const pct = Number(s.avgPct);
  const what = pct > 0 ? `made ${pct.toFixed(2)}% each` : pct < 0 ? `lost ${Math.abs(pct).toFixed(2)}% each` : "made nothing";
  return `${many(s.n, "trade")} over ${many(s.sessions, "session")} ${what} after charges. ${WORD[String(s.proof)]}.`;
}

/** The owner's real trades after charges, all and by grade, set-up, side and time of day. @param rows tradeOf() */
function ownTrades(/** @type {TradeOfOut[]} */ rows) {
  const cut = (/** @type {TradeOfOut[]} */ list) => {
    const m = meanOf(list);
    const avgPct = num(m.avg) ? Math.round(m.avg * 100) / 100 || 0 : null;
    /** @type {TradesCut} */ const s = { n: m.n, sessions: m.sessions, avg: num(m.avg) ? Math.round(m.avg * 1e4) / 1e4 : null, wonPct: m.n ? Math.round((list.filter((r) => r.net > 0).length / m.n) * 100) : null, avgPct, net: Math.round(list.reduce((a, r) => a + r.net, 0)), t: num(m.t) ? Math.round(m.t * 100) / 100 : null };
    s.proof = standOf({ net: m.avg, sessions: s.sessions, t: s.t });
    return { ...s, text: sayTrades(s) };
  };
  return {
    reach: ownReach(rows),
    all: cut(rows),
    byGrade: cutsOf(
      rows,
      (r) => r.grade,
      (k) => `Grade ${k}`,
      cut
    ).sort((a, b) => (a.id < b.id ? -1 : 1)),
    bySetup: cutsOf(
      rows,
      (r) => r.setup,
      (k, list) => list[0].setupName || k,
      cut
    ),
    bySide: cutsOf(
      rows,
      (r) => r.side,
      (k) => (k === "long" ? "Long (buy)" : "Short (sell)"),
      cut
    ),
    byTime: cutsOf(rows, (r) => bucketOf(r.min).id, timeLabel, cut),
    byStock: cutsOf(
      rows,
      (r) => r.symbol,
      (k) => k,
      cut
    ),
    // a stock bought and the same stock sold short are two habits (1 Jan 2027)
    byStockSide: cutsOf(
      rows,
      (r) => `${r.symbol} ${r.side}`,
      (k) => k,
      cut
    ),
  };
}

/**
 * THE OWNER'S OWN LOSING HABIT THAT FITS THE ORDER BEING WRITTEN (1 Jan 2027). The journal knew how the owner's trades in this
 * stock, on this side and at this time of day had ended, and the ticket said none of it. One line, the worst of the three, and
 * only where the record carries it: five trades over three sessions that lost after charges, by one and a half of the loss's own
 * error with whole sessions counted, and worse than the owner's other trades. It is the plain record and it never blocks.
 */
const WARN = { trades: 5, sessions: 3, t: -1.5 };
const eachText = (/** @type {number} */ pct) => (pct > 0 ? `made ${pct.toFixed(2)}% each` : pct < 0 ? `lost ${Math.abs(pct).toFixed(2)}% each` : "made nothing");
/** @param own ownTrades() @param order the stock, "long" or "short", and the minute of the day (IST) of the entry being written */
function ownWarn(/** @type {OwnTradesOut} */ own, /** @type {{ symbol?: string, side?: string, min?: number | null }} */ { symbol = "", side = "", min = null } = {}) {
  if (!own || !own.all || !own.all.n) return "";
  const all = own.all;
  const slot = num(min) ? bucketOf(min) : null;
  const stock = symbol ? (own.byStock || []).find((x) => x.id === symbol) : undefined;
  const both = symbol ? (own.byStockSide || []).find((x) => x.id === `${symbol} ${side}`) : undefined;
  const two = Boolean(both && stock && both.n < stock.n && both.n >= WARN.trades);
  /** @type {[TradesCut | undefined, string][]} */ const cuts = [
    // a stock traded both ways is judged on this side once this side has the trades; a side that pays is not warned with the other's losses
    two ? [both, `in ${symbol} on the ${side} side`] : [stock, `in ${symbol}`],
    [own.bySide.find((x) => x.id === side), side === "short" ? "on the short side" : "on the long side"],
    [slot ? own.byTime.find((x) => x.id === slot.id) : undefined, slot ? `entered ${slot.label}` : ""],
  ];
  /** @type {{ c: TradesCut, where: string, rest: number } | null} */ let worst = null;
  for (const [c, where] of cuts) {
    if (!c || c.n < WARN.trades || c.sessions < WARN.sessions || !num(c.avgPct) || !(c.avgPct < 0) || !num(c.t) || c.t > WARN.t) continue;
    const others = all.n - c.n;
    if (!(others > 0) || !num(all.avg) || !num(c.avg)) continue; // every trade is of this kind: the line above the ticket already says it
    const rest = (all.avg * all.n - c.avg * c.n) / others;
    if (!(c.avg < rest)) continue;
    if (!worst || c.t < /** @type {number} */ (worst.c.t)) worst = { c, where, rest };
  }
  if (!worst) return "";
  const { c, where, rest } = worst;
  return `Your own trades ${where}: ${many(c.n, "trade")} over ${many(c.sessions, "session")} ${eachText(Number(c.avgPct))} after charges (${c.wonPct}% won). Your other trades ${eachText(Math.round(rest * 100) / 100 || 0)}.`;
}

/** The line shown beside the desk's record: this set-up's own trades when there are five, else this grade's, else all of them. */
function ownLine(/** @type {OwnTradesOut} */ own, /** @type {{ grade?: string | null, setup?: string | null }} */ { grade = null, setup = null } = {}) {
  if (!own || !own.all || !own.all.n) return "";
  const s = setup && own.bySetup.find((x) => x.id === setup && x.n >= 5);
  const g = grade && own.byGrade.find((x) => x.id === grade && x.n >= 5);
  return `Your own trades${s ? `, ${s.label}` : g ? `, grade ${g.id}` : ""}: ${(s || g || own.all).text}`;
}

module.exports = { RULE, TYPES, WARN, REACH, fillsByOrder, rowOf, meanOf, slippage, tradeOf, ownTrades, ownReach, ownLine, ownWarn };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./journal").ClosedTrip} Trip */
/** @typedef {NonNullable<ReturnType<typeof slippage>>} SlippageOut */
/** @typedef {import("./journal").Fill} Fill */
/** @typedef {{ id: string, at: number, exchange: string, symbol: string, side: string, product: string, type: string, qty: number, limit: number | null, trigger: number | null, shown: number | null, last?: number | null, opens?: boolean, grade?: string | null, setup?: string | null, setupName?: string | null, mixed?: boolean }} SentOrder */
/** @typedef {{ qty: number, value: number, at: number, price?: number }} OrderFill */
/** @typedef {{ day: string, v: number, k?: number }} Row */
/** @typedef {{ id: string, day: string, min: number, symbol: string, side: string, kind: string, expected: number, filled: number, qty: number, pct: number }} MeasuredRow */
/** @typedef {NonNullable<ReturnType<typeof tradeOf>>} TradeOfOut */
/** @typedef {{ n: number, sessions: number, avg?: number | null, wonPct: number | null, avgPct: number | null, net: number, t: number | null, proof?: string }} TradesCut */
/** @typedef {NonNullable<ReturnType<typeof ownTrades>>} OwnTradesOut */
