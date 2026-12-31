"use strict";
// The record decides the words (30 December 2026) — docs/architecture/51-the-record-decides.md.
//
// Every screen, phone message and AI prompt that repeats the live call takes its words from here. "In play" is said only while such calls
// have made money after charges, clear of chance; until then the same reading says WATCH and what such calls have made or lost.
// Pure: no clock, no network, no record.

const { num } = require("../figures");
const RULE = { minDays: 20, minT: 3 }; // sessions, and the average over its own error with whole days counted (market/tradecore.js PROOF)

/** @param trust market/callproof.js trustOf @returns "proven" | "not proven" | "losing" */
function standOf(/** @type {Trust} */ trust) {
  if (!trust || !num(trust.net)) return "not proven";
  if (trust.net > 0) return trust.sessions >= RULE.minDays && num(trust.t) && trust.t >= RULE.minT ? "proven" : "not proven";
  return trust.sessions >= RULE.minDays && trust.net < 0 ? "losing" : "not proven";
}

/** "such calls lost 0.05% each after charges (9,915 calls, 59 sessions)" */
function recordText(/** @type {Trust} */ trust) {
  if (!trust || !num(trust.net) || !num(trust.calls) || !(trust.calls > 0)) return "such calls have no record yet";
  const what = trust.net < 0 ? `lost ${Math.abs(trust.net).toFixed(2)}% each` : trust.net > 0 ? `made ${trust.net.toFixed(2)}% each` : "made nothing";
  return `such calls ${what} after charges (${trust.calls.toLocaleString("en-IN")} calls, ${trust.sessions} sessions)`;
}

/** What a live call may say. Returns { proof, act, text } — act: true only for a proven record */
function standing(/** @type {Trust} */ trust) {
  const proof = standOf(trust);
  // `score`: whether a higher score has done better on this record (sortsOf), where the record keeps that
  const score = trust && trust.score && trust.score.word ? { score: { word: trust.score.word, text: trust.score.text } } : {};
  return { proof, act: proof === "proven", text: recordText(trust), ...score };
}

/**
 * Two halves of each session set against each other: what the first made a call, what the second made, the average difference and how
 * many of its own errors that is from nothing (a session is one observation, however many calls it holds).
 * @param pairs - [{ hi: { n, net }, lo: { n, net } }] one a session; a session without both is left out
 * Returns { sessions, hi, lo, diff, t } (null figures with no session)
 */
function splitOf(/** @type {({ hi?: { n: number, net: number | null }, lo: { n: number, net: number | null } | null })[] | null} */ pairs) {
  const d = /** @type {{ hi: Half, lo: Half }[]} */ ((pairs || []).filter((p) => p && p.hi && p.lo && p.hi.n > 0 && p.lo.n > 0 && num(p.hi.net) && num(p.lo.net)));
  const n = d.length;
  if (!n) return { sessions: 0, hi: null, lo: null, diff: null, t: null };
  const avg = (/** @type {"hi" | "lo"} */ k) => d.reduce((a, p) => a + p[k].n * p[k].net, 0) / d.reduce((a, p) => a + p[k].n, 0);
  const r3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;
  const diffs = d.map((p) => p.hi.net - p.lo.net);
  const mean = diffs.reduce((a, x) => a + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(diffs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1)) : 0;
  const t = sd > 1e-9 ? Math.round((mean / sd) * Math.sqrt(n) * 100) / 100 : null;
  return { sessions: n, hi: r3(avg("hi")), lo: r3(avg("lo")), diff: r3(mean), t };
}

/**
 * Does a higher score do better (31 Dec 2026)? Every score on the desk is a sum made by hand: 315 of 320 Stocks of the Day scored 70 or
 * more, and made what the rest made. So a score is asked for its own record, as a call is. Each session gives one pair: what its
 * higher-scored calls made a call after charges, and what the others made. Judged like every claim here: twenty sessions, and the
 * difference three of its own errors clear of nothing.
 * @param pairs - [{ hi: { n, net }, lo: { n, net } }] one a session; a session without both is left out
 * @param unit what a call's result is counted in: "%" of the price, or "R"
 * Returns { sessions, hi, lo, diff, t, word: "sorts" | "backwards" | "not shown" | "too early", text }
 * @returns {SortsOfResult}
 */
function sortsOf(/** @type {({ hi?: { n: number, net: number | null }, lo: { n: number, net: number | null } })[]} */ pairs, /** @type {string} */ unit = "%") {
  const out = splitOf(pairs);
  const { sessions: n, t, hi, lo } = out;
  const few = (/** @type {number} */ k) => ({ ...out, word: "too early", text: `too few sessions to say whether a higher score does better (${k} of ${RULE.minDays})` });
  if (n < RULE.minDays || hi === null || lo === null) return few(n);
  const f = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}${unit}`;
  const said = `${f(hi)} a call against ${f(lo)} for the rest (${n} sessions)`;
  if (num(t) && t >= RULE.minT) return { ...out, word: "sorts", text: `higher scores have done better: ${said}` };
  if (num(t) && t <= -RULE.minT) return { ...out, word: "backwards", text: `higher scores have done worse: ${said}` };
  return { ...out, word: "not shown", text: `a higher score has not done better: ${said}` };
}

/** @type {Record<string, string>} */ const SIDE = { long: "LONG", short: "SHORT" };
/** The short label of a call: "LONG in play" with a proven record, else "LONG side, watch only"; other states in their own words. */
function callWord(/** @type {string} */ state, /** @type {StandingOut} */ stand) {
  if (SIDE[state]) return stand && stand.act ? `${SIDE[state]} in play` : `${SIDE[state]} side, watch only`;
  return { "wait-long": "WAIT, long side", "wait-short": "WAIT, short side", wait: "WAIT, no edge", "no-trade": "NO TRADE" }[state] || "Off";
}

/**
 * The live call with its record on it: `stand`, and the headline and detail in the record's words. A copy; the state never changes.
 * @returns {Day}
 */
function withStanding(/** @type {Day} */ day, /** @type {Trust} */ trust) {
  if (!day || !day.available) return day;
  const stand = standing(trust);
  if (!SIDE[day.state] || stand.act) return { ...day, stand };
  const side = day.state === "long" ? "Long" : "Short";
  return { ...day, stand, headline: `${side} side, watch only`, detail: `${day.detail} Watch it, do not enter on this alone: ${stand.text}.` };
}

module.exports = { standing, standOf, recordText, sortsOf, splitOf, callWord, withStanding, RULE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./intraday").FastReadOut} FastReadOut */
/** @typedef {import("./intraday").SessionAtOut} SessionAtOut */
/** @typedef {NonNullable<ReturnType<typeof withStanding>> & { reach?: number, touchReach?: number }} WithStandingOut */
/** @typedef {NonNullable<ReturnType<typeof standing>>} StandingOut */
/** @typedef {{ sessions: number, calls?: number, hit1?: number, chance1?: number, hit2?: number, chance2?: number, net: number | null, t: number | null, own?: boolean, n?: number, wins?: number, winRate?: number, avgR?: number, totalR?: number, profitFactor?: number | null, how?: { target: number, stop: number, time: number }, proof?: string, score?: SortsOfOut }} Trust */
/** @typedef {NonNullable<ReturnType<typeof sortsOf>>} SortsOfOut */
/** @typedef {{ available: boolean, session?: SessionAtOut, state: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: MarketFactor[], threshold?: number, bias?: string, withDaily?: string, factors?: MarketFactor[], early?: { id: string, against: string, text: string }[], weakening?: boolean, tapeSpeed?: null, fast?: FastReadOut | null, plan?: Plan | null, triggers?: Triggers, movement?: Movement, notes?: string[], reason?: string, stand?: StandingOut, reach?: number, touchReach?: number }} Day */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} MarketFactor */
/** @typedef {{ side?: string, entry: number, entryNote?: string, stop?: number, riskPerShare?: number, riskPct?: number, costR?: number, no?: null, targets?: { label: string, price: number, rr: number }[], clipped?: boolean, nextLevels?: { label: string, price: number }[] }} Plan */
/** @typedef {{ long: number, short: number, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string | null }} Triggers */
/** @typedef {{ last: number, changePct: number, gapPct: number, fromOpenPct: number, open: number, vwap: number, vsVwapPct: number, dayHigh: number, dayLow: number, dayPosPct: number, rangeUsedPct: number, atr: number, m15Pct: number, m30Pct: number, orHigh: number, orLow: number, orSet: boolean, rsi5: number | null, volume: number, volumePace: number, volumeSurge: number | null, bars: number, lastBarAt: string, quoteAgeSec: number | null }} Movement */
/** @typedef {{ sessions: number, hi: number | null, lo: number | null, diff: number | null, t: number | null, word: string, text: string }} SortsOfResult */
/** @typedef {{ n: number, net: number }} Half */
