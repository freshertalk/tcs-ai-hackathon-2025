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
  "pnl pnlnow m2m value cash available availablecash used opening invested turnover gross grossprofit grossloss profit loss net other charges total brokerage taxes taxesandfees chargesandtaxes onorderstoday tocloseopen netpnl daypnl day avgwin avgloss avg average expectancy expectancypertrade largestwin largestloss maxdrawdown drawdown besttrade worsttrade impact atstake cost mae mfe pertrade booked peak leftontable leastlossonoffer lossbeyondleast peakonoffer netofthosetrades best worst left extraloss dailyloss profitlock riskrs valuers vsyours actual".split(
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
const inUnit = (/** @type {number} */ x, /** @type {UnitOfOut} */ unit) => (unit ? `${r2(x / unit.per)}${unit.as}` : x > 0 ? "a gain" : x < 0 ? "a loss" : "nothing");

/**
 * A sentence with its rupee amounts in the unit. A figure close to one of `prices` is a price of the market and stays.
 * @param {string | undefined} text
 * @param {UnitOfOut | null} unit
 * @param {(number | undefined)[]} [prices]
 */
function words(text, unit, prices = []) {
  return String(text)
    .replace(/([+\-−]?)(?:₹|\bRs\.?)\s?([\-−]?[\d,]*\d(?:\.\d+)?)(\s?(?:lakh|crore|cr|k)\b)?/gi, (all, sign, digits, big) => {
      const x =
        Number(digits.replace(/,/g, "").replace("−", "-")) *
        ({ k: 1e3, lakh: 1e5, cr: 1e7, crore: 1e7 }[
          String(big || "")
            .trim()
            .toLowerCase()
        ] || 1);
      // the desk writes a gain or a loss with its sign, a price without one
      if (!big && !sign && x > 0 && prices.some((p) => num(p) && p > 0 && Math.abs(x / p - 1) <= 0.25)) return all;
      return unit ? `${sign}${inUnit(x, unit)}` : "an amount";
    })
    .replace(/(wall of )?\b\d[\d,]*\s+(shares?|qty)\b/gi, (all, wall) => (wall ? all : "a number of shares"))
    .replace(/\btypical \d[\d,]*/gi, "usual size")
    .replace(/\b\d[\d,]* of \d[\d,]* near\b/gi, "part near");
}

/**
 * Data about the trader's own results without rupees or quantities.
 * @param opts - { unit (unitOf), prices: market prices that may stand in its sentences,
 *               all: every plain number in it is an amount, keep: Set of keys that are prices here although their name is in the list }
 */
/**
 * @param {string | boolean | (string | XRow)[] | Record<string, string | number | boolean | (string | XRow)[] | Record<string, string | number | XRow[] | Shape> | null | undefined> | null} [data]
 * @param {Opts} [opts]
 * @param {string} [key]
 */
function masked(data, opts = {}, key = "") {
  const { unit = null, prices = [], all = false, keep = null } = opts;
  if (typeof data === "string") return words(data, unit, prices);
  if (Array.isArray(data)) return data.map((x) => masked(x, opts, key));
  if (!data || typeof data !== "object") return data;
  /** @type {Record<string, string | number | boolean | XRow[] | Record<string, string | number | object[] | Shape>>} */ const out = {};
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
function capitalOf(/** @type {{ net: number, used: { debits: number } | null }} */ equity) {
  if (!equity || !num(equity.net)) return null;
  const used = equity.used && num(equity.used.debits) ? equity.used.debits : num(equity.used) ? equity.used : 0;
  const c = equity.net + Math.max(0, used);
  return c > 0 ? c : null;
}
const shareOf = (/** @type {number | null} */ x, /** @type {number | null} */ capital) => (num(x) && num(capital) && capital > 0 ? `${Math.round((x / capital) * 100)}% of capital` : undefined);

/** A position (or a holding) as an AI company sees it. @param p - { quantity|qty, average|avg, last, side?, multiplier? } */
function positionView(/** @type {Shape2} */ p, /** @type {{ capital?: number | null }} */ { capital = null } = {}) {
  const qty = num(p.quantity) ? p.quantity : p.qty;
  const average = num(p.average) ? p.average : p.avg;
  const short = p.side ? p.side === "short" : qty < 0;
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
 * @returns {GoalViewResult}
 */
function goalView(/** @type {Shape3} */ g) {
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
    givingBack: (g.positions || []).map((p) => ({ symbol: p.symbol, side: p.side, keepPrice: p.keepPrice })),
    events: (g.events || []).slice(0, 4).map((e) => ({
      at: e.at,
      title: e.title,
      text: words(
        e.text,
        unit,
        (g.positions || []).map((p) => p.keepPrice)
      ),
    })),
  };
}

/**
 * What the flight deck says about one position (flight.js _snapshot): the position and the coach's sentences without rupees of gain.
 * @returns {SnapshotViewResult}
 */
function snapshotView(/** @type {Shape4} */ s) {
  if (!s || !s.position) return s;
  const p = s.position;
  const unit = num(p.quantity) && num(p.average) && p.quantity !== 0 ? { per: (Math.abs(p.quantity) * p.average) / 100, as: "% of the position" } : null;
  const coach = s.deskExitCoach ? { deskExitCoach: masked(s.deskExitCoach, { unit, prices: [p.last, p.average] }) } : {};
  return { ...s, position: readingView(p), ...coach };
}

/**
 * One position with the exit coach's reading (desk-readers.js readingOf, or the flight deck's snapshot.position).
 * @returns {Shape2}
 */
function readingView(/** @type {Shape2} */ r, /** @type {{ capital?: number }} */ opts = {}) {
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
    .replace(/([+\-−])₹[+\-−]?[\d,.]*\d/g, "$1an amount")
    .replace(/(P&L|profit|loss|gain|net|margin|cash|funds|risk|budget|charges)([^₹\n|]{0,24})₹[+\-−]?[\d,.]*\d/gi, "$1$2an amount")
    .replace(/(→ ₹[+\-−]?[\d,.]*\d) \([^)\n]*₹[^)\n]*\)/g, "$1")
    .replace(/\b(long|short) \d[\d,]* @/gi, "$1 @")
    .replace(/\b\d[\d,]*\s+(shares?|qty)\b/gi, "a number of shares");

/** Everything TradeAI has read, with the trader's own parts as shares: what is sent to the model. The desk's own answers keep the rupees. */
function outsideView(/** @type {Data} */ data) {
  const g = data.goal && num(data.goal.base) ? data.goal.base : null;
  const f = data.funds && num(data.funds.available) ? capitalOf({ net: data.funds.available, used: data.funds.used }) : null;
  const capital = f || g;
  const unit = unitOf({ capital });
  /** @type {Record<string, string | OutRow[] | Record<string, string | number | boolean | (string | SnapshotLevel)[] | Record<string, string | number | boolean | object[] | object | null | undefined> | null | undefined>>} */ const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (k === "positions" && Array.isArray(v)) out[k] = v.map((p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, ...positionView(p, { capital }) }));
    else if (k === "orders" && Array.isArray(v)) out[k] = v.map((o) => masked(o, { unit }));
    else if (k === "goal") out[k] = goalView(v);
    else if (k === "funds" || k === "dayCharges" || k === "pnl") out[k] = masked(v, { unit, all: k !== "pnl" });
    else if (/^position(_|$)/.test(k)) out[k] = Array.isArray(v) ? v.map((x) => readingView(x, { capital })) : readingView(v, { capital });
    else if (/^(lab|autopilot)/.test(k)) out[k] = masked(v, { unit });
    else out[k] = v;
  }
  return out;
}

/** The figures of a page for its AI review (page-review.js). Only two pages hold the trader's own money: Positions and the Calendar. */
function accountView(/** @type {string} */ page, /** @type {FiguresOut | FiguresOfOut} */ f) {
  if (page === "positions") {
    const free = f.funds && num(f.funds.available) ? f.funds.available : null;
    const capital = free === null ? null : capitalOf({ net: free, used: f.funds.used });
    const row = (/** @type {AccountFiguresPosition} */ p) => ({ symbol: p.symbol, exchange: p.exchange, product: p.product, close: p.close, dayChangePct: p.dayChangePct, ...positionView(p, { capital }) });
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
    const rows = Object.values(s.byType || {}).filter((g) => g && g.trades > 0);
    const trades = rows.reduce((a, g) => a + g.trades, 0);
    const unit = unitOf({ avgResult: trades ? rows.reduce((a, g) => a + Math.abs(g.net || 0), 0) / trades : null });
    return { ...f, moneyUnit: unit ? unit.what : "not known", yourResultsByKindOfDay: masked(s, { unit }) };
  }
  return f;
}

/** An answer's R (or W) figures with their rupees beside them, for the trader's own page: "lost 2.4R" → "lost 2.4R (₹2,400)". */
function withRupees(/** @type {string | number | string[] | Answer} */ answer, /** @type {UnitOfOut} */ unit) {
  if (!unit || !/^[RW]$/.test(unit.as)) return answer;
  const re = new RegExp(`([+\\-−]?)(\\d+(?:\\.\\d+)?)\\s?${unit.as}\\b`, "g");
  const one = (/** @type {string} */ s) => s.replace(re, (all, sign, n) => `${all} (${sign}₹${Math.round(Number(n) * unit.per).toLocaleString("en-IN")})`);
  if (typeof answer === "string") return one(answer);
  if (Array.isArray(answer)) return answer.map((x) => withRupees(x, unit));
  if (answer && typeof answer === "object") return Object.fromEntries(Object.entries(answer).map(([k, v]) => [k, withRupees(v, unit)]));
  return answer;
}

/** For the trader's page: what the R of a review stands for, when the review uses it. */
const unitNote = (/** @type {UnitOfOut} */ unit, /** @type {Answer} */ answer) => (unit && /^[RW]$/.test(unit.as) && new RegExp(`\\d${unit.as}\\b`).test(JSON.stringify(answer || "")) ? `1${unit.as} here is ${unit.what.replace(/^1[RW] is /, "").replace("the trader's", "your")} (₹${Math.round(unit.per).toLocaleString("en-IN")}).` : "");

const PRIVATE_NOTE = "The trader's own money is given as shares of capital, percentages or R, never in rupees or numbers of shares. Speak of it in the same way, and never guess a rupee amount or a quantity.";

module.exports = { unitOf, words, masked, capitalOf, positionView, snapshotView, outsideView, accountView, spoken, withRupees, unitNote, PRIVATE_NOTE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../academy/curriculum").ChScenario} ChScenario */
/** @typedef {import("../callcard").LiveRow} LiveRow */
/** @typedef {import("../callcard").LiveTrendRow} LiveTrendRow */
/** @typedef {import("../chattrade/validate").MisPosition} MisPosition */
/** @typedef {import("../expense-review").FiguresOfOut} FiguresOfOut */
/** @typedef {import("../page-review").AccountFiguresPosition} AccountFiguresPosition */
/** @typedef {import("../page-review").FiguresOut} FiguresOut */
/** @typedef {import("../setup").BriefOut} BriefOut */
/** @typedef {import("../trading/livebook").PricedRow} PricedRow */
/** @typedef {import("./tradeai").GatherDataPlan} GatherDataPlan */
/** @typedef {import("./tradeai").SnapshotLevel} SnapshotLevel */
/** @typedef {import("./tradeai").SnapshotOut} SnapshotOut */
/** @typedef {{ day?: string, trades?: number, wins?: number, days?: number, net?: string | number, perTrade?: string | number, winPct?: number, hour?: number, qty?: number, t?: number | null, key?: string, winRate?: number, avg?: string | number, left?: string | number, symbol?: string, entryAvg?: number, exitAvg?: number, pnl?: number, charges?: number, title?: string, detail?: string, atStake?: number, habit?: string, inRange?: number, everInRecord?: number, lastDate?: string, netOfThoseTrades?: string | number, cost?: string | number, repeating?: boolean, rule?: string, outcome?: string, capture?: number, kind?: string, date?: string, weekday?: string, events?: string[], booked?: string | number, peakOnOffer?: string | number, leftOnTable?: string | number, leastLossOnOffer?: string | number | null, lossBeyondLeast?: string | number, capturePct?: number | null, bestTrade?: { peak: string | number, peakAt: string, booked: string | number, bookedAt: string } | null, habits?: string[] }} XRow */
/** @typedef {{ trades?: number, wins?: number, days?: number, net?: string | number, perTrade?: string | number, winPct?: number, price?: number, pnl?: string | number, gainPct?: number, winRate?: number, greenDays?: number, dayWinRate?: number, avgWin?: string | number, avgLoss?: string | number, profitFactor?: number, expectancy?: string | number, tradesPerDay?: number, holdWin?: number, holdLoss?: number, bestStreak?: number, worstStreak?: number, drawdown?: string | number }} Shape */
/** @typedef {NonNullable<ReturnType<typeof unitOf>>} UnitOfOut */
/** @typedef {{ unit?: UnitOfOut | null, prices?: (number | undefined)[], keep?: Set<string>, all?: boolean }} Opts */
/** @typedef {{ symbol: string, side?: string, last?: number, exchange?: string, product?: string, quantity?: number, average?: number, close?: null, pnl?: string | number, m2m?: number | null, open?: boolean, squareOff?: number | null, qty?: number, avg?: number, coach?: { headline: string }, numbers?: Numbers, gainPct?: number, best?: string | number, worst?: string | number, size?: string }} Shape2 */
/** @typedef {{ last: number, pnl: string | number, best: { price: number, pnl: string | number, gainPct: number } }} Numbers */
/** @typedef {{ enabled: boolean, available: boolean, base: number, pnl: number, peak: number, target: number, stop: number, text: string, positions: (PricedRow | MisPosition)[], events: string[] }} Shape3 */
/** @typedef {{ position: { symbol: string, side: string, last: number }, deskExitCoach: { stop: number }, levels: unknown[] }} Shape4 */
/** @typedef {{ asOf: string, plan: GatherDataPlan, setup?: BriefOut, market?: MarketService, card_SBIN?: { card: Card, live: Live }, stock_SBIN?: SnapshotOut, knowledge?: string, autopilot_SBIN?: Autopilot_SBIN }} Data */
/** @typedef {{ symbol: string, version?: string, available: boolean, reason?: string, horizons: Horizon[], price?: number, trend?: { available: boolean }, levels?: Levels, range?: { available: boolean } }} Card */
/** @typedef {{ id: string, name: string, direction: string | null, probability: number | null, range68: { low: number, high: number }, entry: { low: number, high: number } | null, stop: number | null, targets: object[], tradeable: boolean, proven: boolean, verdict: string }} Horizon */
/** @typedef {{ available: boolean, price: number, resistances: Resistance[], supports: Resistance[] }} Levels */
/** @typedef {{ price: number, names: string[], awayPct: number, proven: boolean, holdPct: number, tests: number }} Resistance */
/** @typedef {{ rows: LiveRow[], trend?: LiveTrendRow[], from?: string | null }} Live */
/** @typedef {{ available: boolean, symbol: string, lean: { call: string }, scenarios: ChScenario[] }} Autopilot_SBIN */
/** @typedef {{ positions?: (PricedRow | MisPosition)[], overall?: string, headline?: string, why_today?: string, what_worked?: unknown[], what_hurt?: unknown[], advice?: unknown[], tomorrow?: string[], caveat?: string, summary?: string, repeating?: unknown[], keep?: unknown[], rules?: unknown[], events?: string, timing?: string, next?: unknown[] }} Answer */
/** @typedef {{ symbol: string, exchange: string, product: string, side: string, average: number, last: number, gainPct: number, size: string }} OutRow */
/** @typedef {{ enabled: boolean, available: boolean, state: undefined, title: undefined, text: string, action: string, todayPct: number, bestPct: number, worstPct: number | null, targetPct: number, stopPct: number, keepAtLeastPct: null, gaveBackPct: undefined, progressPct: undefined, openPositions: undefined, givingBack: unknown[], events: string[], reason?: undefined }} GoalViewResult */
/** @typedef {{ position: Shape2, deskExitCoach?: { stop: number }, levels?: unknown[], tape?: { vwap: number } }} SnapshotViewResult */
