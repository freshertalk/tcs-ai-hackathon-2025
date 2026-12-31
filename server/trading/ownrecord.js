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
  /** @type {Map<string, Fill2>} */ const m = new Map();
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
function expectedOf(/** @type {Shape} */ o) {
  if (o.type === "SL" || o.type === "SL-M") return o.trigger > 0 ? { kind: "stop", price: o.trigger } : null;
  const known = o.shown > 0 ? o.shown : o.last > 0 ? o.last : null;
  if (o.type === "MARKET") return known ? { kind: "market", price: known } : null;
  if (o.type !== "LIMIT" || !(o.limit > 0)) return null;
  const now = o.last > 0 ? o.last : known; // could it fill at once? The stream's price says, not the page's
  if (!now) return null;
  return (o.side === "BUY" ? o.limit >= now : o.limit <= now) ? { kind: "limit", price: known } : { kind: "waiting", price: o.limit };
}

/**
 * One sent order and its fills → a measured row, or null when it cannot be measured (not filled, no price known, changed after it had filled in part, not a cash share).
 * @param {Shape} sent
 * @param {Fill2} [fill]
 */
function rowOf(sent, fill) {
  if (!sent || !fill || sent.mixed || !CASH.has(sent.exchange)) return null;
  const x = expectedOf(sent);
  const pct = x ? slipOf({ side: sent.side, expected: x.price, filled: fill.price }) : null;
  if (pct === null || Math.abs(pct) > RULE.wild) return null; // further than that is another price, not slippage
  return { id: sent.id, day: dayOf(sent.at), min: minOf(sent.at), symbol: sent.symbol, side: sent.side, kind: x.kind, expected: x.price, filled: r3(fill.price), qty: fill.qty, pct };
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
  return { n, sessions: g, avg, se, t: se > 1e-9 ? avg / se : null };
}

const cutsOf = (/** @type {Row[]} */ rows, /** @type {(r: Shape2) => string} */ key, /** @type {(k: string, list: TradeOfOut[]) => string} */ label, /** @type {(list: object[]) => { n: number, sessions: number, avgPct: number | null }} */ value) => {
  /** @type {Map<string, Row[]>} */ const m = new Map();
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
function slippage(/** @type {RowOfOut[]} */ rows) {
  const cut = (/** @type {Row[]} */ list) => {
    const m = meanOf(list.map((r) => ({ day: r.day, v: r.pct })));
    return { n: m.n, sessions: m.sessions, avgPct: r3(m.avg) };
  };
  const on = rows.filter((r) => r.kind !== "waiting");
  const m = meanOf(on.map((r) => ({ day: r.day, v: r.pct })));
  const enough = m.n >= RULE.minOrders && m.sessions >= RULE.minDays;
  let used = null;
  if (enough) {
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

/** A closed intraday trade of the journal with what the desk's plan said when its entry was sent. @param sent Map order id → sent order */
function tradeOf(/** @type {Trip} */ t, /** @type {Map<string, Shape>} */ sent) {
  if (!t || t.open || !t.intraday || !CASH.has(t.exchange) || !num(t.net) || !(t.entryAvg > 0) || !(t.qty > 0)) return null;
  const side = t.side === "long" ? "BUY" : "SELL";
  const plan = (t.orderShares || []).map((/** @type {string[]} */ [k]) => (k.startsWith(`${side}:`) ? sent.get(k.slice(side.length + 1)) : null)).find(/** @param {Shape | null} [o] */ (o) => o && (o.grade || o.setup));
  return { day: dayOf(t.exitAt), min: minOf(t.entryAt), side: t.side, net: t.net, v: (t.net / (t.entryAvg * t.qty)) * 100, grade: (plan && plan.grade) || null, setup: (plan && plan.setup) || null, setupName: (plan && plan.setupName) || "" };
}

/** @type {Record<string, string>} */ const WORD = { proven: "Proven", losing: "Losing", "not proven": "Not proven yet" };
/** "14 trades over 9 sessions made 0.08% each after charges. Not proven yet." */
function sayTrades(/** @type {Shape3} */ s) {
  if (!s || !s.n) return "no finished trade yet";
  const what = s.avgPct > 0 ? `made ${s.avgPct.toFixed(2)}% each` : s.avgPct < 0 ? `lost ${Math.abs(s.avgPct).toFixed(2)}% each` : "made nothing";
  return `${many(s.n, "trade")} over ${many(s.sessions, "session")} ${what} after charges. ${WORD[s.proof]}.`;
}

/** The owner's real trades after charges, all and by grade, set-up, side and time of day. @param rows tradeOf() */
function ownTrades(/** @type {TradeOfOut[]} */ rows) {
  const cut = (/** @type {TradeOfOut[]} */ list) => {
    const m = meanOf(list);
    const avgPct = num(m.avg) ? Math.round(m.avg * 100) / 100 || 0 : null;
    const s = { n: m.n, sessions: m.sessions, wonPct: m.n ? Math.round((list.filter((r) => r.net > 0).length / m.n) * 100) : null, avgPct, net: Math.round(list.reduce((a, r) => a + r.net, 0)), t: num(m.t) ? Math.round(m.t * 100) / 100 : null };
    s.proof = standOf({ net: m.avg, sessions: s.sessions, t: s.t });
    return { ...s, text: sayTrades(s) };
  };
  return {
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
      (/** @type {string} */ k, /** @type {TradeOfOut[]} */ list) => list[0].setupName || k,
      cut
    ),
    bySide: cutsOf(
      rows,
      (r) => r.side,
      (k) => (k === "long" ? "Long (buy)" : "Short (sell)"),
      cut
    ),
    byTime: cutsOf(rows, (r) => bucketOf(r.min).id, timeLabel, cut),
  };
}

/** The line shown beside the desk's record: this set-up's own trades when there are five, else this grade's, else all of them. */
function ownLine(/** @type {OwnTradesOut} */ own, /** @type {{ grade?: string | null, setup?: string | null }} */ { grade = null, setup = null } = {}) {
  if (!own || !own.all || !own.all.n) return "";
  const s = setup && own.bySetup.find((x) => x.id === setup && x.n >= 5);
  const g = grade && own.byGrade.find((x) => x.id === grade && x.n >= 5);
  return `Your own trades${s ? `, ${s.label}` : g ? `, grade ${g.id}` : ""}: ${(s || g || own.all).text}`;
}

module.exports = { RULE, TYPES, fillsByOrder, rowOf, meanOf, slippage, tradeOf, ownTrades, ownLine };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./journal").Trip} Trip */
/** @typedef {NonNullable<ReturnType<typeof slippage>>} SlippageOut */
/** @typedef {{ id: string, orderId: string, exchange: string, symbol: string, side: string, qty: number, price: number, at: number, product: string, source: string }} Fill */
/** @typedef {{ id: string, at: number, exchange: string, symbol: string, side: string, product: string, type: string, qty: number, limit: number | null, trigger: number | null, shown: number | null, last?: number | null, opens?: boolean, grade?: string, setup?: string, setupName?: string }} Shape */
/** @typedef {{ qty: number, value: number, at: number, price: number }} Fill2 */
/** @typedef {{ day: string, min?: number, side?: string, net?: number, v?: number, grade?: string | null, setup?: string | null, setupName?: string, k?: number, kind?: string, pct?: number, id?: string, symbol?: string, expected?: number, filled?: number, qty?: number }} Row */
/** @typedef {{ day: string, min: number, side: string, kind: string, pct: number }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof tradeOf>>} TradeOfOut */
/** @typedef {NonNullable<ReturnType<typeof rowOf>>} RowOfOut */
/** @typedef {{ n: number, sessions: number, wonPct: number | null, avgPct: number | null, net: number, t: null, proof: string }} Shape3 */
/** @typedef {NonNullable<ReturnType<typeof ownTrades>>} OwnTradesOut */
