"use strict";
// What the autopilot's triggers have been worth (31 December 2026) — docs/architecture/57-the-autopilot-on-practice-money.md
//
// Until real capital was set, the risk gate refused everything, a refused proposal was never graded, and so nobody knew whether the
// autopilot's ideas were any good. Now every trigger that fired is followed on the 1-minute bars, refused or not. A refusal that says
// nothing about the trade itself (no capital, the day's quota, a pause) counts in the record; one that rejects the trade (too little
// reward, an announcement, its own replay lost money, the same move twice) is graded too, and shown apart.
//
// Pure functions: no clock, no network, no account, and nothing here can place an order.

const { barsSince, stopFill } = require("./market/since");
const { standOf } = require("./market/standing");
const { gate } = require("./risk-gate");
const COSTS = require("./market/costs");

const { num, r2, r3 } = require("./figures");

// the reasons of records written before each carried its code
/** @type {[string, RegExp][]} */ const WORDS = [
  ["capital", /^Set your trading capital/],
  ["lock", /risk guard has locked/],
  ["event", /announcement window/i],
  ["rr", /first target pays/],
  ["quota", /proposals today already/],
  ["held", /^You already hold/],
  ["openlimit", /open-positions limit/],
  ["share", /^One share risks|not even one share/],
  ["paused", /^Paused/],
  ["same", /^Already proposed/],
  ["watch", /^Practice money goes only/],
  ["invalid", /do not make a valid trade/],
];
/** Why a proposal was refused, in a word; "zero" when its size was nothing (its own replay lost money, for one). */
const codeOf = (/** @type {{ level: string, text: string, code?: string }} */ reason) => reason.code || (WORDS.find(([, re]) => re.test(reason.text || "")) || ["zero"])[0];

const NOT_THE_TRADE = new Set(["capital", "lock", "quota", "held", "openlimit", "share", "paused", "watch"]);
const refusals = (/** @type {Shape} */ r) => (r.status === "blocked" ? (r.reasons || []).filter((x) => x.level === "block").map(codeOf) : []);
const noSize = (/** @type {Shape} */ r) => (r.sizeNotes || []).some((n) => /not proposed/.test(n));
/** Does this trigger count in the record: proposed, or refused for a reason that says nothing about the trade? */
const counts = (/** @type {Shape} */ r) => !noSize(r) && refusals(r).every((c) => NOT_THE_TRADE.has(c));

/** The price the order would have got: the price when it fired when that was worse than the trigger, and the risk a share from there. */
function enterOf(/** @type {Shape} */ r) {
  const long = r.side === "long";
  const entry = num(r.price) && (long ? r.price > r.entry : r.price < r.entry) ? r.price : r.entry;
  return { entry, risk: Math.abs(entry - r.stop) };
}

/**
 * Follow one trigger on the 1-minute bars to its stop, its first target, or the last bar when the session is over.
 * Returns { how, price, gross (₹ a share), net (% of the price after costs), r, end (ms) } or null while it is open
 */
function follow(/** @type {Shape} */ r, /** @type {Bar[]} */ bars, /** @type {{ over?: boolean }} */ { over = false } = {}) {
  const long = r.side === "long";
  const { entry, risk } = enterOf(r);
  // the trigger's own minute counts by its close (market/since.js): one that closed through the stop was left out (1 Jan 2027)
  const from = Date.parse(r.createdAt);
  const after = barsSince(bars, from);
  if (!(risk > 0) || !after.length) return null;
  const out = (/** @type {string} */ how, /** @type {number} */ price, /** @type {Bar} */ b) => {
    const gross = long ? price - entry : entry - price;
    const cost = COSTS.perShare(entry);
    return { how, price, gross: r3(gross), net: r3(((gross - cost) / entry) * 100), r: r2((gross - cost) / risk), end: Math.max(b.t, from) };
  };
  for (const b of after) {
    if (long ? b.l <= r.stop : b.h >= r.stop) return out("stop", stopFill(b, r.stop, long), b); // a minute that touches both counts as a loss
    if (long ? b.h >= r.targets[0] : b.l <= r.targets[0]) return out("target", r.targets[0], b);
  }
  const last = after[after.length - 1];
  return over ? out("time", last.c, last) : null;
}

const resultOf = (/** @type {Shape} */ r) => r.outcome || (r.would && num(r.would.r) ? r.would : null);
const byTime = (/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);

/** One trade a move: a second trigger on the same stock and side while the first was still open is the same idea. */
function apart(/** @type {Shape[]} */ list) {
  /** @type {Map<string, number>} */ const until = new Map();
  return [...list].sort(byTime).filter((r) => {
    const key = `${r.date}|${r.symbol}|${r.side}`;
    const at = Date.parse(r.createdAt);
    if (until.has(key) && Number(until.get(key)) >= at) return false;
    until.set(key, num(/** @type {Outcome} */ (resultOf(r)).end) ? /** @type {Outcome} */ (resultOf(r)).end : at);
    return true;
  });
}

/** The figures of a list of results. `net`, `sessions` and `t` count whole days, and `proof` is the desk's one rule (market/standing.js). */
function stats(/** @type {Shape[]} */ list) {
  if (!list.length) return null;
  const res = /** @type {Outcome[]} */ (list.map(resultOf)); // only records with a result come here
  const rs = res.map((x) => /** @type {number} */ (x.r));
  const sum = (/** @type {number[]} */ xs) => xs.reduce((a, b) => a + b, 0);
  const wins = rs.filter((x) => x > 0).length;
  const loss = -sum(rs.filter((x) => x < 0));
  /** @type {Map<string, number[]>} */ const day = new Map();
  list.forEach((r, i) => num(res[i].net) && /** @type {number[]} */ (day.get(r.date) || day.set(r.date, []).get(r.date)).push(/** @type {number} */ (res[i].net)));
  const days = [...day.values()].map((xs) => sum(xs) / xs.length);
  const net = days.length ? sum(days) / days.length : null;
  const sd = days.length > 1 ? Math.sqrt(sum(days.map((x) => (x - Number(net)) ** 2)) / (days.length - 1)) : 0;
  const how = (/** @type {string} */ id) => res.filter((x) => x.how === id).length;
  const out = { n: list.length, wins, winRate: Math.round((wins / list.length) * 100), avgR: r2(sum(rs) / rs.length), totalR: r2(sum(rs)), profitFactor: loss > 0 ? r2(sum(rs.filter((x) => x > 0)) / loss) : null, how: { target: how("target"), stop: how("stop"), time: how("time") }, sessions: days.length, net: r3(net), t: sd > 1e-9 ? r2((Number(net) / sd) * Math.sqrt(days.length)) : null };
  return { ...out, proof: standOf(out) };
}

/** The size factor a trigger had, from its notes ("events today ×0.5"): a refused record keeps no size. */
const factorOf = (/** @type {Shape} */ r) => (num(r.sizeFactor) && r.sizeFactor > 0 ? r.sizeFactor : (r.sizeNotes || []).reduce((f, n) => f * Number((String(n).match(/×(\d+(?:\.\d+)?)/) || [0, 1])[1]), 1));

/**
 * The same triggers traded with a set amount, in the order they came: the gate's sizes, limits and daily quota, and the real charges of
 * orders that small. Returns { trades, sessions, winRate, rs, pct (of the amount), worstDayPct, fallPct (deepest fall), left } or null
 */
function practise(/** @type {Shape[]} */ records, /** @type {Settings} */ settings) {
  const rows = records.filter((r) => resultOf(r) && counts(r)).sort(byTime);
  if (!rows.length || !(settings.capital > 0)) return null;
  let date = "";
  /** @type {Open[]} */ let open = [];
  let made = 0;
  /** @type {{ date: string, rs: number }[]} */ const taken = [];
  /** @type {Record<string, number>} */ const left = {};
  for (const r of rows) {
    if (r.date !== date) [date, open, made] = [r.date, [], 0];
    const now = Date.parse(r.createdAt);
    open = open.filter((o) => o.end >= now);
    if (open.some((o) => o.symbol === r.symbol && o.side === r.side)) continue; // the same move
    const x = /** @type {Outcome} */ (resultOf(r));
    const { entry } = enterOf(r);
    const g = gate({ symbol: r.symbol, side: r.side, entry, stop: r.stop, targets: r.targets, sizeFactor: factorOf(r), settings, positions: open, proposalsToday: made });
    if (!g.allowed) {
      const why = codeOf(g.reasons.find((/** @type {{ level: string, code?: string, text: string }} */ q) => q.level === "block") || /** @type {{ level: string, text: string }} */ ({}));
      left[why] = (left[why] || 0) + 1;
      continue;
    }
    made += 1;
    open.push({ symbol: r.symbol, side: r.side, qty: r.side === "long" ? g.qty : -g.qty, avg: entry, last: entry, end: num(x.end) ? x.end : now });
    taken.push({ date, rs: g.qty * (x.gross - COSTS.perShare(entry, { value: Math.max(1000, g.valueRs) })) });
  }
  /** @type {Map<string, number>} */ const days = new Map();
  for (const t of taken) days.set(t.date, (days.get(t.date) || 0) + t.rs);
  let sum = 0;
  let top = 0;
  let fall = 0;
  for (const v of days.values()) {
    sum += v;
    top = Math.max(top, sum);
    fall = Math.max(fall, top - sum);
  }
  const pct = (/** @type {number} */ v) => r2((v / settings.capital) * 100);
  return { trades: taken.length, sessions: days.size, winRate: taken.length ? Math.round((taken.filter((t) => t.rs > 0).length / taken.length) * 100) : null, rs: Math.round(sum), pct: pct(sum), worstDayPct: pct(Math.min(0, ...days.values())), fallPct: pct(fall), left };
}

const FRESH = 3 * 60000; // a call older than this is not entered at its price
/**
 * What is nearest to an edge right now (31 Dec 2026): the only ideas practice money is put on. A set-up whose replay made money after
 * costs, and the side of Stocks of the Day whose own calls have. The record picks them every day; none is named here.
 * @param bench  the bench's engine rows   @param sides - { long, short } day-pick records (avgR, n)   @param calls today's day-pick calls
 * @param rows   the scanner's readings { symbol, f: { last, setups } }   Returns [{ id, label, symbol, side, entry, stop, target, price, why }]
 */
function nearIdeas(/** @type {NearIdeasArgs} */ { bench = [], sides = {}, calls = [], rows = [], now, bar = /** @type {(symbol?: string) => unknown} */ (() => null) }) {
  const pays = new Map(bench.filter((e) => String(e.id).startsWith("setup:") && num(e.avgR) && e.avgR > 0 && e.n >= 40).map((e) => [e.id.slice(6), e]));
  /** @type {OutRow[]} */ const out = [];
  if (pays.size) {
    for (const r of rows) {
      for (const s of (r && r.f && r.f.setups) || []) {
        const e = pays.get(s.id);
        const f = /** @type {{ last: number }} */ (r.f);
        if (!e || s.again || !num(f.last)) continue;
        out.push({ id: `near-${s.id}`, label: `${s.name || s.id} (near an edge)`, symbol: r.symbol, side: s.side, entry: s.entry, stop: s.stop, target: s.target, price: f.last, why: `${s.name || s.id}: ${e.avgR > 0 ? "+" : ""}${e.avgR}R a trade after costs over ${e.n} replayed trades, ${e.verdict}.` });
      }
    }
  }
  for (const c of calls) {
    const side = c.side > 0 ? "long" : "short";
    const rec = sides[side];
    if (!rec || !(rec.avgR > 0) || !(rec.n >= 40) || c.outcome || (c.live && c.live.hit) || !(now - c.at >= 0 && now - c.at <= FRESH)) continue;
    out.push({ id: `near-day-${side}`, label: `Stocks of the Day, ${side}s (near an edge)`, symbol: c.symbol, side, entry: c.entry, stop: c.stop, target: c.target, price: c.live && num(c.live.last) ? c.live.last : c.entry, why: `Its own ${side} calls: +${rec.avgR}R after costs over ${rec.n}.` });
  }
  return out.filter((x) => num(x.entry) && num(x.stop) && num(x.target) && !bar(x.symbol));
}

/**
 * What choosing set-ups by the kind of day has been worth (the bench's walk-forward ensemble), in a sentence; "" until it is measured.
 * @param {BenchRow[]} [rows]
 */
function kindSaid(rows) {
  const e = (rows || []).find((r) => r.id === "stack");
  if (!e || !num(e.avgR) || !(e.n >= 40)) return "";
  const word = e.verdict === "proven" ? "proven" : e.verdict === "loses money" ? "it loses money" : "not proven";
  return `Choosing set-ups by the kind of day: ${e.avgR > 0 ? "+" : ""}${e.avgR}R a trade after costs over ${e.n} replayed trades in ${e.sessions} sessions (${word}).${word === "proven" ? "" : " So it picks no trade here; it only warns, and cuts the size on a volatile day."}`;
}

module.exports = { nearIdeas, kindSaid, codeOf, refusals, counts, follow, resultOf, apart, stats, practise, factorOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./market/scenarios").EdgeOfOut} EdgeOfOut */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof stats>>["how"]>} StatsHow */
/** @typedef {NonNullable<ReturnType<typeof stats>> & { stocks?: number, called?: number, hitPct?: number, baseUpPct?: number, avgCalledPct?: number }} StatsOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof practise>>["left"]>} PractiseLeft */
/** @typedef {{ id: string, date: string, createdAt: string, expiresAt?: string, symbol: string, scenario: string, label: string, side: string, status: string, practice?: boolean, price?: number, entry: number, trigger?: number, stop: number, targets: number[], riskPerShare: number, qty: number, riskRs?: number, valueRs?: number, rr?: number, sizeFactor?: number, reasons: { level: string, text: string }[], why?: string, measured?: string, edge?: EdgeOfOut | null, sizeNotes?: string[], regime?: string | null, ticket?: Ticket | null, outcome: Outcome | null, would?: Outcome }} Shape */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, quantity: number, price: number, plan: Plan }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan */
/** @typedef {{ how: string, price?: number, gross: number, net?: number, r?: number, end: number, at?: string }} Outcome */
/** @typedef {{ capital: number, practice: number, riskPct: number, maxPositionPct: number, maxSectorPct: number, maxGrossPct: number, minRR: number, maxProposals: number, on: boolean, notify: boolean, exclude: string[], by: string, at: string }} Settings */
/** @typedef {{ id: string, avgR: number, n: number, verdict: string, sessions?: number }} BenchRow */
/** @typedef {{ symbol: string, side: number, at: number, entry: number, stop: number, target: number, outcome: null, live: { last: number, hit: string | null } }} Call */
/** @typedef {{ bench?: BenchRow[], sides?: { long?: { avgR: number, n: number }, short?: { avgR: number, n: number } }, calls?: Call[], rows?: ({ symbol: string, f: { last: number, setups: Found[] } | null })[], now: number, bar?: (symbol?: string) => unknown }} NearIdeasArgs */
/** @typedef {{ id: string, label: string, symbol: string, side: string, entry: number, stop: number, target: number, price: number, why: string }} OutRow */
/** @typedef {{ symbol: string, side: string, qty: number, avg: number, last: number, end: number }} Open a practice position */
/** @typedef {{ id: string, name?: string, side: string, entry: number, stop: number, target: number, again?: boolean }} Found a set-up the scanner reads on a stock */
