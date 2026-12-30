"use strict";
// What the set-up lab may say it has proven (30 December 2026) — docs/architecture/56-lab-and-lists.md.
//
//   WHY      28 set-ups and sides measured on the sessions they were judged on: by luck alone one or two look good, and the live score
//            followed them
//   CHOOSE   the earlier 60% of the sessions decide one thing per set-up and side: is the claim that it pays, or that it loses
//   MEASURE  the later sessions, which decided nothing, answer it: the average after costs, whole sessions counted (a hundred trades of
//            one falling day are one observation), against Benjamini and Hochberg's bar for ALL the set-ups tried (5% of what is
//            called proven may be wrong)
//   ONCE     the split never moves. New sessions join the later part, and it is looked at again only after 20 more of them; every look
//            counts as another round of tries, because looking each evening until something passes is choosing again
//   PAYS     has to clear docs/architecture/51 as well: 20 later sessions, 30 trades, t of 3 or more
//
// Pure: no clock, no network, no database. A session's record is { s: stocks measured, k: { "orb:long": [trades, won, R, gross R] } }.

const { pOfT } = require("./bench");
const { RULE: STAND } = require("./standing");

const RULES = { split: 0.6, first: 50, again: 20, q: 0.05, minTrades: 30, minDays: STAND.minDays, minT: STAND.minT, keep: 500 };
const r3 = (x) => Math.round(x * 1000) / 1000;
const r2 = (x) => Math.round(x * 100) / 100;

/** Trades → { date: { key: [n, won, sum R, sum gross R] } }, added into `into`. */
function addTrades(into, trades) {
  for (const t of trades) {
    const day = into[t.date] || (into[t.date] = {});
    const x = day[`${t.id}:${t.side}`] || (day[`${t.id}:${t.side}`] = [0, 0, 0, 0]);
    x[0] += 1;
    if (t.R > 0) x[1] += 1;
    x[2] = r3(x[2] + t.R);
    x[3] = r3(x[3] + (t.grossR || 0));
  }
  return into;
}

/** One set-up and side over the sessions in [from, to): trades, sessions, share won, average R, and t with whole sessions counted. */
function figures(days, key, { from = "", to = "9999" } = {}) {
  const rows = [];
  for (const [date, d] of Object.entries(days)) if (date >= from && date < to && d.k[key]) rows.push(d.k[key]);
  const n = rows.reduce((a, x) => a + x[0], 0);
  if (!n) return { n: 0, days: 0, winPct: null, avgR: null, avgGrossR: null, t: null };
  const mean = rows.reduce((a, x) => a + x[2], 0) / n;
  const D = rows.length;
  // each session's surplus over what its trades would have made at the average: the error of a mean of unequal clusters
  const ss = rows.reduce((a, x) => a + (x[2] - mean * x[0]) ** 2, 0);
  const se = D > 1 ? Math.sqrt((ss * D) / (D - 1)) / n : 0;
  return { n, days: D, winPct: Math.round((rows.reduce((a, x) => a + x[1], 0) / n) * 100), avgR: r3(mean), avgGrossR: r3(rows.reduce((a, x) => a + x[3], 0) / n), t: se > 0 ? r2(mean / se) : null };
}

/** The earlier sessions choose: null until there are enough sessions for both parts. */
function choose(days) {
  const dates = Object.keys(days).sort();
  if (dates.length < RULES.first) return null;
  const cut = dates[Math.floor(dates.length * RULES.split)];
  const keys = new Set();
  for (const d of Object.values(days)) for (const k of Object.keys(d.k)) keys.add(k);
  const claims = {};
  for (const k of [...keys].sort()) {
    const e = figures(days, k, { to: cut });
    if (e.n) claims[k] = { ...e, claim: e.n < RULES.minTrades || !e.avgR ? null : e.avgR > 0 ? "pays" : "loses" };
  }
  return { from: dates[0], cut, sessions: dates.filter((d) => d < cut).length, tries: keys.size, claims };
}

/** The later sessions answer. @param look which look this is (1, 2, …) */
function answer(days, choice, look = 1) {
  const later = Object.keys(days)
    .filter((d) => d >= choice.cut)
    .sort();
  const rows = {};
  for (const [k, c] of Object.entries(choice.claims)) {
    const x = figures(days, k, { from: choice.cut });
    const p = c.claim && x.days > 1 && x.t !== null ? pOfT(c.claim === "pays" ? x.t : -x.t, x.days - 1) : null;
    rows[k] = { ...x, p: p === null ? null : Math.round(p * 1e5) / 1e5, proof: "not proven" };
  }
  const tries = choice.tries * look;
  const asked = Object.keys(rows)
    .filter((k) => rows[k].p !== null)
    .sort((a, b) => rows[a].p - rows[b].p);
  let pass = 0;
  asked.forEach((k, i) => {
    if (rows[k].p <= ((i + 1) / tries) * RULES.q) pass = i + 1;
  });
  for (const k of asked.slice(0, pass)) {
    const x = rows[k];
    if (x.n < RULES.minTrades || x.days < RULES.minDays) continue;
    if (choice.claims[k].claim === "loses") x.proof = "losing";
    else if (x.t >= RULES.minT) x.proof = "proven";
  }
  return { look, tries, from: later[0] || null, to: later[later.length - 1] || null, sessions: later.length, rows };
}

/**
 * The record brought up to date: the choice made once, the later sessions looked at when it is time.
 * @param rec { days, choice, answer }   @returns the same shape, a new object when something was decided
 */
function decide(rec) {
  const choice = rec.choice || choose(rec.days);
  if (!choice) return rec;
  const later = Object.keys(rec.days).filter((d) => d >= choice.cut).length;
  const last = rec.answer;
  if (last ? later < last.sessions + RULES.again : later < RULES.minDays) return rec.choice ? rec : { ...rec, choice };
  return { ...rec, choice, answer: answer(rec.days, choice, last ? last.look + 1 : 1) };
}

const R = (x) => `${x > 0 ? "+" : ""}${x}R`;
const few = (n, word) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
/** One set-up's record in plain words. @param x answer().rows[key], or nothing */
function words(x) {
  if (!x || !x.n) return "not yet measured on sessions that did not choose it";
  const rec = `${R(x.avgR)} a trade after costs, ${x.winPct}% won (${few(x.n, "trade")}, ${few(x.days, "later session")})`;
  if (x.proof === "losing") return `has lost money here: ${rec}`;
  if (x.proof === "proven") return `has paid here: ${rec}`;
  return `not proven: ${rec}`;
}

module.exports = { RULES, addTrades, figures, choose, answer, decide, words };
