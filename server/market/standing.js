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

/** "such calls lost 0.04% each after charges (19,001 calls, 59 sessions)" */
function recordText(trust) {
  if (!trust || !num(trust.net) || !(trust.calls > 0)) return "such calls have no record yet";
  const what = trust.net < 0 ? `lost ${Math.abs(trust.net).toFixed(2)}% each` : trust.net > 0 ? `made ${trust.net.toFixed(2)}% each` : "made nothing";
  return `such calls ${what} after charges (${trust.calls.toLocaleString("en-IN")} calls, ${trust.sessions} sessions)`;
}

/** What a live call may say. @returns { proof, act, text } — act: true only for a proven record */
function standing(trust) {
  const proof = standOf(trust);
  return { proof, act: proof === "proven", text: recordText(trust) };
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

module.exports = { standing, standOf, recordText, callWord, withStanding, RULE };
