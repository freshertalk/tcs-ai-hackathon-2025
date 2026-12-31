"use strict";
// The days the whole market waits for (1 January 2027): the Budget, the RBI's policy, the US Fed's. Until now only what the owner typed
// was known. What each does to an intraday trade is measured, not assumed (NIFTY 50 daily bars, each day against the 20 before it):
//
//   Budget    11 days since 2015: the day's range was 2.5 times the usual (t 5.0), its net move from the open no larger than usual.
//             Stops are taken on both sides and nothing is gained by being early: smaller, and no new trades
//   RBI       30 policy days since 2022: range 0.93 times the usual; Bank Nifty 1.01. An ordinary day, so nothing is made smaller
//   US Fed    40 decisions since 2022: the session after, range 0.97 times the usual, gap 1.06. Said, because a position carried
//             overnight meets it; an intraday trade does not
//
// The RBI's dates are its own press release's (2025-2026/2306); the Fed's are its schedule of 12 November 2026, tentative until the
// meeting before each one, and its October meeting decides nothing. The Budget has been on 1 February since 2017, and its date is
// announced in January: "expected" until then. New dates are added here when they are published.

const DAYS = [
  { date: "2027-02-01", kind: "budget", title: "Union Budget (expected date)", time: "11:00" },
  { date: "2027-02-05", kind: "rbi", title: "RBI policy decision", time: "10:00" },
  // the session in whose evening the Fed decides, with the hour in India
  { date: "2027-01-27", kind: "fed", title: "US Fed decision, 12:30 AM that night", time: "" },
  { date: "2027-03-17", kind: "fed", title: "US Fed decision, 11:30 PM that night", time: "" },
  { date: "2027-04-28", kind: "fed", title: "US Fed decision, 11:30 PM that night", time: "" },
  { date: "2027-06-09", kind: "fed", title: "US Fed decision, 11:30 PM that night", time: "" },
  { date: "2027-07-28", kind: "fed", title: "US Fed decision, 11:30 PM that night", time: "" },
  { date: "2027-09-15", kind: "fed", title: "US Fed decision, 11:30 PM that night", time: "" },
  { date: "2027-11-17", kind: "fed", title: "US Fed decision, 12:30 AM that night", time: "" },
];

/** @type {Record<string, { impact: string, sizeFactor?: number, avoidNew?: boolean, advice: string, noOvernight?: boolean }>} */ const WHAT = {
  budget: { impact: "high", sizeFactor: 0.6, avoidNew: true, advice: "On the last 11 Budget days the Nifty's range was 2.5 times the usual, and it still closed about as far from its open as on any other day: stops go on both sides. No new trades around the speech; anything open, smaller and with its stop in." },
  rbi: { impact: "medium", advice: "The decision comes at 10:00 AM. The minutes after it are quick, in banks first; the day as a whole has been no wider than any other (30 policy days since 2022), so nothing is made smaller for it." },
  fed: { impact: "low", noOvernight: true, advice: "It lands after our market has closed. An intraday trade does not meet it; a position carried overnight does. The session after it has been no wider than any other (40 decisions since 2022)." },
};

/** Days apart, for "the owner typed the same thing". */
const apart = (/** @type {string} */ a, /** @type {string} */ b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;

/** The policy days from `from` to `to`, without those the owner typed (the owner's own words and date are kept instead). */
function policyDays(/** @type {{ from: string, to: string, typed?: TypedRow[] }} */ { from, to, typed = [] }) {
  return DAYS.filter((d) => d.date >= from && d.date <= to && !typed.some((c) => c.kind === d.kind && apart(c.date, d.date) <= (d.kind === "budget" ? 31 : 1))).map((d) => ({ ...d, ...WHAT[d.kind] }));
}

module.exports = { DAYS, policyDays };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ date: string, kind: string, title: string, symbols: string[], time?: string, impact?: string, note?: string, id?: string, by?: string, addedAt?: string }} TypedRow */
