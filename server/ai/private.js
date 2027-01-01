"use strict";
// What an AI company is told about the trader's own money (30 Dec 2026): shares of capital, percentages and R, never rupees or
// quantities.
//
// WHY: the analysts, the position coach, the exit advisor, the journal reviews and TradeAI sent the number of shares held, the
// cash in the account and the profit in rupees to whichever company was asked. None of it is needed to judge a trade: a position
// is as good or as bad at 10 shares as at 10,000. What matters is how large it is in the book and how far it has moved.
//
//   A POSITION   its side, average and last price, the gain in %, and its size as a share of capital
//   THE BOOK     cash and margin as shares of capital
//   A RECORD     amounts in R, where 1R is the trader's own average losing trade (or a share of capital, when that is known)
//
// Prices stay: they are the market's. The page keeps showing rupees: what a review says in R is given its rupees back on this
// server, after the answer has come in. Pure functions; nothing here asks a model.

const { num, round2: r2 } = require("../figures");

// how many: left out
const QTY = /^(qty|quantity|maxqty|t1|lots|shares|pendingquantity|filledquantity)$/i;
// amounts of the trader's money, by the names the desk uses for them
const MONEY = new Set(
  "pnl pnlnow m2m value cash available availablecash used opening invested turnover gross grossprofit grossloss profit loss net other charges total brokerage taxes taxesandfees chargesandtaxes onorderstoday tocloseopen netpnl daypnl day avgwin avgloss avg average expectancy expectancypertrade largestwin largestloss maxdrawdown drawdown besttrade worsttrade impact atstake cost mae mfe pertrade booked peak leftontable leastlossonoffer lossbeyondleast peakonoffer netofthosetrades best worst left gaveback ended attheirbest extraloss dailyloss profitlock riskrs valuers vsyours actual".split(
    " "
  )
);
const NOT_MONEY = /pct|percent|count|trades|wins|losses|days|minutes|min$|score|factor|payoff|ratio|captur|at$|hour|clock/i;

/** The unit a record's amounts are given in: the trader's average losing trade, else a share of capital, else the average win. */
function unitOf(/** @type {{ avgLoss?: number | null, capital?: number | null, avgWin?: number | null, avgResult?: number | null }} */ { avgLoss = null, capital = null, avgWin = null, avgResult = null } = {}) {
  if (num(avgLoss) && avgLoss !== 0) return { per: Math.abs(avgLoss), as: "R", what: "1R is the trader's average losing trade" };
  if (num(capital) && capital > 0) return { per: capital / 100, as: "% of capital", what: "amounts are shares of the trader's capital" };
  if (num(avgWin) && avgWin > 0) return { per: avgWin, as: "W", what: "1W is the trader's average winning trade" };
  if (num(avgResult) && avgResult !== 0) return { per: Math.abs(avgResult), as: "R", what: "1R is the size of the trader's average result per trade" };
  return null;
}
/** One amount in the unit, as text that says what it is: "-2.4R", "1.3% of capital". Without a unit only its direction is said. */
const inUnit = (/** @type {number} */ x, /** @type {Unit | null | undefined} */ unit) => (unit ? `${r2(x / unit.per)}${unit.as}` : x > 0 ? "a gain" : x < 0 ? "a loss" : "nothing");

/**
 * A sentence with its rupee amounts in the unit. A figure close to one of `prices` is a price of the market and stays.
 * @param {string | undefined} text
 * @param {Unit | null} unit
 * @param {(number | undefined)[]} [prices]
 */
function words(text, unit, prices = []) {
  return String(text)
    .replace(/([+\-−]?)(?:₹|\bRs\.?)\s?([\-−]?[\d,]*\d(?:\.\d+)?)(\s?(?:lakh|crore|cr|k)\b)?/gi, (all, sign, digits, big) => {
      const x =
        Number(digits.replace(/,/g, "").replace("−", "-")) *
        (/** @type {Record<string, number>} */ ({ k: 1e3, lakh: 1e5, cr: 1e7, crore: 1e7 })[
          String(big || "")
            .trim()
            .toLowerCase()
        ] || 1);
      // the desk writes a gain or a loss with its sign, a price without one
      if (!big && !sign && x > 0 && prices.some((p) => num(p) && p > 0 && Math.abs(x / p - 1) <= 0.25)) return all;
      return unit ? `${sign}${inUnit(x, unit)}` : "an amount";
    })
    .replace(/(wall of )?\b\d[\d,]*\s+(shares?|qty)\b/gi, (all, wall) => (wall ? all : "a number of shares"))
    .replace(/\b(qty|quantity)[:= ]+\d[\d,]*/gi, "$1 left out")
    .replace(/\b\d[\d,]*(?:\.\d+)?\s?(rupees?|rupaye|inr)\b/gi, "an amount")
    .replace(/\btypical \d[\d,]*/gi, "usual size")
    .replace(/\b\d[\d,]* of \d[\d,]* near\b/gi, "part near");
}

/**
 * Data about the trader's own results without rupees or quantities.
 * @param opts - { unit (unitOf), prices: market prices that may stand in its sentences,
 *               all: every plain number in it is an amount, keep: Set of keys that are prices here although their name is in the list }
 */
/**
 * @param {any} [data]
 * @param {Opts} [opts]
 * @param {string} [key]
 * @returns {any}
 */
function masked(data, opts = {}, key = "") {
  const { unit = null, prices = [], all = false, keep = null } = opts;
  if (typeof data === "string") return words(data, unit, prices);
  if (Array.isArray(data)) return data.map((x) => masked(x, opts, key));
  if (!data || typeof data !== "object") return data;
  /** @type {Record<string, unknown>} */ const out = {};
  for (const [k, v] of Object.entries(data)) {
    // the market's own order book is not the trader's money
    if (k === "orderBook") {
      out[k] = v;
      continue;
    }
    if (QTY.test(k)) continue;
    const amount = !(keep && keep.has(k)) && (MONEY.has(k.toLowerCase()) || (all && !NOT_MONEY.test(k)));
    if (num(v)) out[k] = amount ? inUnit(v, unit) : v;
    else out[k] = masked(v, amount && v && typeof v === "object" && !Array.isArray(v) && /charges|used/i.test(k) ? { ...opts, all: true } : opts, k);
  }
  return out;
}

/** The capital an account works with: what is free and what is in use. @param equity Zerodha's equity segment ({ net, used }) */
function capitalOf(/** @type {{ net?: unknown, used?: any } | null | undefined} */ equity) {
  if (!equity || !num(equity.net)) return null;
  const used = equity.used && num(equity.used.debits) ? equity.used.debits : num(equity.used) ? equity.used : 0;
  const c = equity.net + Math.max(0, used);
  return c > 0 ? c : null;
}
const shareOf = (/** @type {number | null} */ x, /** @type {number | null} */ capital) => (num(x) && num(capital) && capital > 0 ? `${Math.round((x / capital) * 100)}% of capital` : undefined);

/** A position (or a holding) as an AI company sees it. @param p - { quantity|qty, average|avg, last, side?, multiplier? } */
function positionView(/** @type {Held} */ p, /** @type {{ capital?: number | null }} */ { capital = null } = {}) {
  const qty = num(p.quantity) ? p.quantity : p.qty;
  const average = num(p.average) ? p.average : p.avg;
  const short = p.side ? p.side === "short" : /** @type {number} */ (qty) < 0;
  const size = num(qty) && num(p.last) ? Math.abs(qty) * p.last * (p.multiplier || 1) : null;
  return {
    side: qty === 0 ? "closed" : short ? "short" : "long",
    average,
    last: p.last,
    gainPct: average && num(p.last) && qty !== 0 ? r2(((p.last - average) / average) * 100 * (short ? -1 : 1)) : undefined,
    size: qty === 0 ? undefined : shareOf(size, capital),
  };
}

/**
 * The daily goal (trading/discipline.js) in shares of the morning's margin.
 * @returns {any}
 */
function goalView(/** @type {any} */ g) {
  if (!g || !g.available || !num(g.base)) return g ? { enabled: g.enabled, available: false, reason: g.reason } : g;
  const unit = { per: g.base / 100, as: "% of capital" };
  const pct = /** @param {number} [x] */ (x) => (num(x) ? r2(x / unit.per) : null);
  return {
    enabled: g.enabled,
    available: true,
    state: g.state,
    title: g.title,
    text: words(g.text, unit),
    action: words(g.action, unit),
    todayPct: pct(g.pnl),
    bestPct: pct(g.peak),
    worstPct: pct(g.trough),
    targetPct: pct(g.target),
    stopPct: pct(g.stop),
    keepAtLeastPct: pct(g.floor),
    gaveBackPct: g.gaveBackPct,
    progressPct: g.progressPct,
    openPositions: g.open,
    givingBack: (g.positions || []).map((/** @type {Kept} */ p) => ({ symbol: p.symbol, side: p.side, keepPrice: p.keepPrice })),
    events: (g.events || []).slice(0, 4).map((/** @type {{ at: unknown, title: unknown, text: string }} */ e) => ({
      at: e.at,
      title: e.title,
      text: words(
        e.text,
        unit,
        (g.positions || []).map((/** @type {Kept} */ p) => p.keepPrice)
      ),
    })),
  };
}

/**
 * What the flight deck says about one position (flight.js _snapshot): the position and the coach's sentences without rupees of gain.
 * @returns {any}
 */
function snapshotView(/** @type {any} */ s) {
  if (!s || !s.position) return s;
  const p = s.position;
  const unit = num(p.quantity) && num(p.average) && p.quantity !== 0 ? { per: (Math.abs(p.quantity) * p.average) / 100, as: "% of the position" } : null;
  const coach = s.deskExitCoach ? { deskExitCoach: masked(s.deskExitCoach, { unit, prices: [p.last, p.average] }) } : {};
  return { ...s, position: readingView(p), ...coach };
}

/**
 * One position with the exit coach's reading (desk-readers.js readingOf, or the flight deck's snapshot.position).
 * @returns {any}
 */
function readingView(/** @type {any} */ r, /** @type {{ capital?: number }} */ opts = {}) {
  if (!r || typeof r !== "object") return r;
  const n = r.numbers || r;
  const average = num(r.average) ? r.average : r.avg;
  const qty = num(r.quantity) ? r.quantity : r.qty;
  // rupees of this position become % of its own cost
  const unit = num(qty) && num(average) && qty !== 0 ? { per: (Math.abs(qty) * average) / 100, as: "% of the position" } : null;
  const out = masked(r, { unit, prices: [n.last, average], keep: new Set(["average", "avg", "day"]) });
  const size = positionView({ ...r, last: n.last }, opts).size;
  return size ? { ...out, size } : out;
}

/** An earlier answer of TradeAI in the conversation: the rupees and quantities of the trader's own book are taken out, prices stay. */
const spoken = (/** @type {string} */ text) =>
  String(text)
    .replace(/[+\-−]?₹\u2060[\d,]+/g, "an amount")
    .replace(/([+\-−])₹[+\-−]?[\d,.]*\d/g, "$1an amount")
    .replace(/(P&L|profit|loss|gain|net|margin|cash|funds|risk|budget|charges)([^₹\n|]{0,24})₹[+\-−]?[\d,.]*\d/gi, "$1$2an amount")
    .replace(/(→ ₹[+\-−]?[\d,.]*\d) \([^)\n]*₹[^)\n]*\)/g, "$1")
    .replace(/\b(long|short) \d[\d,]* @/gi, "$1 @")
    .replace(/\b\d[\d,]*\s+(shares?|qty)\b/gi, "a number of shares");

/** The trader's own line without the amounts the desk wrote into it (a follow-up question that was pressed, not typed). */
const unpriced = (/** @type {string} */ text) => String(text).replace(/[+\-−]?₹\u2060[\d,]+/g, "an amount");

// the desk's own tables of the trader's book: in a conversation only what they were about is said, never a cell of them (1 Jan 2027:
// a position's quantity, the day's goal and the free margin went out with the next question, for no rule knew every table's shape)
/** @type {Record<string, string>} */ const OWN_TABLE = {
  positions: "the open positions", orders: "today's orders", funds: "the free margin", goal: "the day's result against its goal", brief: "the morning briefing",
  size: "the size of a trade", pnl: "the journal's results", exit: "the exit coach's reading of the open positions",
};
/** One earlier message of the conversation, for a model. */
function saidBefore(/** @type {{ role?: string, text?: unknown, reply?: any }} */ m) {
  const text = String(m.text || "");
  if (m.role === "user") return unpriced(text);
  const meta = (m.reply && m.reply.meta) || {};
  const table = meta.engineOnly ? OWN_TABLE[String(meta.intent)] : "";
  if (!table && !meta.fallback) return spoken(text);
  const rows = [...new Set([...text.matchAll(/\|\s*\**([A-Z][A-Z0-9&-]{1,19})\**\s*\|\s*\**(long|short|buy|sell)\b/gi)].map((x) => `${x[1]} ${x[2].toLowerCase()}`))].slice(0, 12);
  return `(The desk showed ${table || "its own figures; no model answered"}${rows.length ? `: ${rows.join(", ")}` : ""}.)`;
}

/** The trader's own words (a note, a lesson) without addresses and without numbers in any script: no rule could tell an amount from a price there. */
const ownWords = (/** @type {unknown} */ text) => String(text || "").replace(/\S+@\S+/g, "…").replace(/[A-Z]{0,4}\p{Nd}[\p{Nd},.]*/gu, "…");

/**
 * The unit TradeAI's figures of the trader's own record are given in (1 Jan 2027): a hundredth of the average losing trade, "-1,234u".
 * The model never learns what it is worth; the desk writes the rupees in its place before the trader reads the answer (inRupees).
 */
function recordUnit(/** @type {any} */ trader) {
  const s = trader && (trader.last3Months || trader.sinceTheFirstTrade);
  const size = s ? (num(s.avgLoss) && s.avgLoss !== 0 ? Math.abs(s.avgLoss) : num(s.avgWin) && s.avgWin > 0 ? s.avgWin : null) : null;
  return size ? { per: size / 100, as: "u", what: "u is a unit of the trader's own money" } : null;
}
const MINE = "\u2060"; // an unseen mark after the ₹ of an amount the desk wrote in: by it `spoken` takes the amount out again in the next question

const N = "(\\d(?:[\\d,]*\\d)?(?:\\.\\d+)?)";
const RANGE = new RegExp(`(?<![\\w.,₹+\\-−])${N}(u?)(\\s?(?:-|–|to)\\s?)${N}u\\b`, "g"); // "3 to 5u", "100u-200u": from one to the other
const ONE = new RegExp(`(?<![\\w.,₹\\u2060])([+\\-−])?(\\*\\*)?(?:₹\\s?)?${N}(\\*\\*)?u\\b`, "g");

/** An answer with the rupees of every "1,234u", for the trader's own page. @returns {any} */
function inRupees(/** @type {any} */ x, /** @type {Unit | null} */ unit) {
  if (typeof x === "string") {
    if (!unit) return x;
    const rupees = (/** @type {string} */ n) => `₹${MINE}${Math.round(Number(n.replace(/,/g, "")) * unit.per).toLocaleString("en-IN")}`;
    // 1 Jan 2027: a sign counts only where it touches its number: "- 1,234u average win" is a line of a list, not a loss
    return x
      .replace(RANGE, (all, a, u, mid, b) => (u || !/^\s.*\s$/.test(mid) || /to/i.test(mid) ? `${rupees(a)}${mid}${rupees(b)}` : all))
      .replace(ONE, (all, sign, bold, n, shut) => `${bold || ""}${!sign ? "" : sign === "+" ? "+" : "−"}${rupees(n)}${shut || ""}`);
  }
  if (Array.isArray(x)) return x.map((y) => inRupees(y, unit));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, inRupees(v, unit)]));
  return x;
}

/** Everything TradeAI has read, with the trader's own parts as shares: what is sent to the model. The desk's own answers keep the rupees. */
function outsideView(/** @type {any} */ data) {
  const g = data.goal && num(data.goal.base) ? data.goal.base : null;
  const f = data.funds && num(data.funds.available) ? capitalOf({ net: data.funds.available, used: data.funds.used }) : null;
  const capital = f || g;
  const unit = unitOf({ capital });
  const own = recordUnit(data.trader) || unit;
  /** @type {Record<string, unknown>} */ const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === "trader" || k === "practice" || /^trades(_|$)/.test(k)) out[k] = masked(v, { unit: own });
    else if (k === "holdings" && Array.isArray(v)) out[k] = v.map((/** @type {Held} */ p) => ({ symbol: p.symbol, dayChangePct: p.dayChangePct, ...positionView(p, { capital }) }));
    else if (k === "positions" && Array.isArray(v)) out[k] = v.map((/** @type {Held} */ p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, ...positionView(p, { capital }) }));
    else if (k === "orders" && Array.isArray(v)) out[k] = v.map((/** @type {unknown} */ o) => masked(o, { unit }));
    else if (k === "goal") out[k] = goalView(v);
    else if (k === "pnl") out[k] = masked(v, { unit: own });
    else if (k === "funds" || k === "dayCharges") out[k] = masked(v, { unit, all: true });
    else if (/^position(_|$)/.test(k)) out[k] = Array.isArray(v) ? v.map((/** @type {unknown} */ x) => readingView(x, { capital })) : readingView(v, { capital });
    else if (/^(lab|autopilot|guards)/.test(k)) out[k] = masked(v, { unit });
    else out[k] = v;
  }
  return out;
}

/** The figures of a page for its AI review (page-review.js). Only two pages hold the trader's own money: Positions and the Calendar. */
function accountView(/** @type {string} */ page, /** @type {any} */ f) {
  if (page === "positions") {
    const free = f.funds && num(f.funds.available) ? f.funds.available : null;
    const capital = free === null ? null : capitalOf({ net: free, used: f.funds.used });
    const row = (/** @type {Held} */ p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, close: p.close, dayChangePct: p.dayChangePct, ...positionView(p, { capital }) });
    return {
      ...f,
      positions: (f.positions || []).map(row),
      holdings: (f.holdings || []).map(row),
      orders: masked(f.orders, {}),
      funds: capital ? { free: `${Math.round((Math.max(0, free) / capital) * 100)}% of capital` } : null,
      riskRules: masked(f.riskRules, { unit: unitOf({ capital }) }),
    };
  }
  if (page === "calendar" && f.yourResultsByKindOfDay) {
    const s = f.yourResultsByKindOfDay;
    const rows = Object.values(/** @type {Record<string, { trades: number, net?: number }>} */ (s.byType || {})).filter((g) => g && g.trades > 0);
    const trades = rows.reduce((a, g) => a + g.trades, 0);
    const unit = unitOf({ avgResult: trades ? rows.reduce((a, g) => a + Math.abs(g.net || 0), 0) / trades : null });
    return { ...f, moneyUnit: unit ? unit.what : "not known", yourResultsByKindOfDay: masked(s, { unit }) };
  }
  return f;
}

/** An answer's R (or W) figures with their rupees beside them, for the trader's own page: "lost 2.4R" → "lost 2.4R (₹2,400)". */
/** @returns {any} */
function withRupees(/** @type {any} */ answer, /** @type {UnitOfOut | null} */ unit) {
  if (!unit || !/^[RW]$/.test(unit.as)) return answer;
  const re = new RegExp(`([+\\-−]?)(\\d+(?:\\.\\d+)?)\\s?${unit.as}\\b`, "g");
  const one = (/** @type {string} */ s) => s.replace(re, (all, sign, n) => `${all} (${sign}₹${Math.round(Number(n) * unit.per).toLocaleString("en-IN")})`);
  if (typeof answer === "string") return one(answer);
  if (Array.isArray(answer)) return answer.map((x) => withRupees(x, unit));
  if (answer && typeof answer === "object") return Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, withRupees(v, unit)]));
  return answer;
}

/** For the trader's page: what the R of a review stands for, when the review uses it. */
const unitNote = (/** @type {UnitOfOut | null} */ unit, /** @type {any} */ answer) => (unit && /^[RW]$/.test(unit.as) && new RegExp(`\\d${unit.as}\\b`).test(JSON.stringify(answer || "")) ? `1${unit.as} here is ${unit.what.replace(/^1[RW] is /, "").replace("the trader's", "your")} (₹${Math.round(unit.per).toLocaleString("en-IN")}).` : "");

const PRIVATE_NOTE = "The trader's own money is given as shares of capital, percentages or R, never in rupees or numbers of shares. Speak of it in the same way, and never guess a rupee amount or a quantity.";

module.exports = { unitOf, words, masked, capitalOf, positionView, snapshotView, outsideView, accountView, spoken, unpriced, saidBefore, ownWords, withRupees, unitNote, recordUnit, inRupees, PRIVATE_NOTE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {NonNullable<ReturnType<typeof unitOf>>} UnitOfOut */
/** The same where nothing says what the unit stands for. @typedef {{ per: number, as: string, what?: string }} Unit */
/** @typedef {{ unit?: Unit | null, prices?: (number | undefined)[], keep?: Set<string> | null, all?: boolean }} Opts */
/** A position or a holding, by either of the names the desk uses. @typedef {{ symbol?: string, exchange?: string, product?: string, side?: string, close?: unknown, dayChangePct?: unknown, quantity?: number, qty?: number, average?: number, avg?: number, last?: number, multiplier?: number }} Held */
/** A position the daily goal watches. @typedef {{ symbol: string, side: string, keepPrice?: number }} Kept */
