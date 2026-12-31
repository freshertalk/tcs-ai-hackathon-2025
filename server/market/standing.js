"use strict";
// The record decides the words (30 December 2026) — docs/architecture/51-the-record-decides.md.
//
// Every screen, phone message and AI prompt that repeats the live call takes its words from here. "In play" is said only while such calls
// have made money after charges, clear of chance; until then the same reading says WATCH and what such calls have made or lost.
// Pure: no clock, no network, no record.

const num = (x) => typeof x === "number" && Number.isFinite(x);
const RULE = { minDays: 20, minT: 3 }; // sessions, and the average over its own error with whole days counted (market/tradecore.js PROOF)

/** @param trust market/callproof.js trustOf @returns "proven" | "not proven" | "losing" */
function standOf(trust) {
  if (!trust || !num(trust.net)) return "not proven";
  if (trust.net > 0) return trust.sessions >= RULE.minDays && num(trust.t) && trust.t >= RULE.minT ? "proven" : "not proven";
  return trust.sessions >= RULE.minDays && trust.net < 0 ? "losing" : "not proven";
}

/** "such calls lost 0.05% each after charges (9,915 calls, 59 sessions)" */
function recordText(trust) {
  if (!trust || !num(trust.net) || !(trust.calls > 0)) return "such calls have no record yet";
  const what = trust.net < 0 ? `lost ${Math.abs(trust.net).toFixed(2)}% each` : trust.net > 0 ? `made ${trust.net.toFixed(2)}% each` : "made nothing";
  return `such calls ${what} after charges (${trust.calls.toLocaleString("en-IN")} calls, ${trust.sessions} sessions)`;
}

/** What a live call may say. @returns { proof, act, text } — act: true only for a proven record */
function standing(trust) {
  const proof = standOf(trust);
  // `score`: whether a higher score has done better on this record (sortsOf), where the record keeps that
  const score = trust && trust.score && trust.score.word ? { score: { word: trust.score.word, text: trust.score.text } } : {};
  return { proof, act: proof === "proven", text: recordText(trust), ...score };
}

/**
 * Two halves of each session set against each other: what the first made a call, what the second made, the average difference and how
 * many of its own errors that is from nothing (a session is one observation, however many calls it holds).
 * @param pairs [{ hi: { n, net }, lo: { n, net } }] one a session; a session without both is left out
 * @returns { sessions, hi, lo, diff, t } (null figures with no session)
 */
function splitOf(pairs) {
  const d = (pairs || []).filter((p) => p && p.hi && p.lo && p.hi.n > 0 && p.lo.n > 0 && num(p.hi.net) && num(p.lo.net));
  const n = d.length;
  if (!n) return { sessions: 0, hi: null, lo: null, diff: null, t: null };
  const avg = (k) => d.reduce((a, p) => a + p[k].n * p[k].net, 0) / d.reduce((a, p) => a + p[k].n, 0);
  const r3 = (x) => Math.round(x * 1000) / 1000;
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
 * @param pairs [{ hi: { n, net }, lo: { n, net } }] one a session; a session without both is left out
 * @param unit what a call's result is counted in: "%" of the price, or "R"
 * @returns { sessions, hi, lo, diff, t, word: "sorts" | "backwards" | "not shown" | "too early", text }
 */
function sortsOf(pairs, unit = "%") {
  const out = splitOf(pairs);
  const { sessions: n, t } = out;
  const few = (k) => ({ ...out, word: "too early", text: `too few sessions to say whether a higher score does better (${k} of ${RULE.minDays})` });
  if (n < RULE.minDays) return few(n);
  const f = (x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}${unit}`;
  const said = `${f(out.hi)} a call against ${f(out.lo)} for the rest (${n} sessions)`;
  if (num(t) && t >= RULE.minT) return { ...out, word: "sorts", text: `higher scores have done better: ${said}` };
  if (num(t) && t <= -RULE.minT) return { ...out, word: "backwards", text: `higher scores have done worse: ${said}` };
  return { ...out, word: "not shown", text: `a higher score has not done better: ${said}` };
}

const SIDE = { long: "LONG", short: "SHORT" };
/** The short label of a call: "LONG in play" with a proven record, else "LONG side, watch only"; other states in their own words. */
function callWord(state, stand) {
  if (SIDE[state]) return stand && stand.act ? `${SIDE[state]} in play` : `${SIDE[state]} side, watch only`;
  return { "wait-long": "WAIT, long side", "wait-short": "WAIT, short side", wait: "WAIT, no edge", "no-trade": "NO TRADE" }[state] || "Off";
}

/** The live call with its record on it: `stand`, and the headline and detail in the record's words. A copy; the state never changes. */
function withStanding(day, trust) {
  if (!day || !day.available) return day;
  const stand = standing(trust);
  if (!SIDE[day.state] || stand.act) return { ...day, stand };
  const side = day.state === "long" ? "Long" : "Short";
  return { ...day, stand, headline: `${side} side, watch only`, detail: `${day.detail} Watch it, do not enter on this alone: ${stand.text}.` };
}

module.exports = { standing, standOf, recordText, sortsOf, splitOf, callWord, withStanding, RULE };
