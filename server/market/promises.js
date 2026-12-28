"use strict";
// Does each forecast keep its promise? (28 December 2026) — docs/architecture/45-the-daily-check.md
//
// A range that says "70%" makes a promise that can be checked: it must hold about 70 times in 100. Every evening the last 20 sessions
// of each are read from its evening scoring (the 99% range's is a replay on stored bars). Stocks of one day move together, so the DAY is counted, not the call.
//   kept      within reach of its promise, or no proof that it is not
//   broken    under it by more than a tolerance, and by more than twice the days' own error: do not lean on it now
//   too wide  held far more than promised: safe, but looser than it could be
// Pure: no clock, no network, no record.

const RULE = { last: 20, min: 8, t: 2 };
const num = (x) => typeof x === "number" && Number.isFinite(x);
const r1 = (x) => Math.round(x * 10) / 10;

/** @param p { id, name, promise (%), days: [{ date, held (%), n }] } @returns { id, name, promise, held, days, verdict, text } */
function judge(p) {
  const list = (p.days || []).filter((d) => d && num(d.held) && d.n > 0).sort((a, z) => (a.date < z.date ? -1 : 1)).slice(-RULE.last);
  const n = list.length;
  const base = { id: p.id, name: p.name, promise: p.promise, days: n, to: n ? list[n - 1].date : null, last: n ? r1(list[n - 1].held) : null };
  if (n < RULE.min) return { ...base, held: n ? r1(list.reduce((a, d) => a + d.held, 0) / n) : null, verdict: "learning", text: `${n} of the ${RULE.min} sessions it takes to judge it.` };
  const m = list.reduce((a, d) => a + d.held, 0) / n;
  const se = Math.sqrt(list.reduce((a, d) => a + (d.held - m) ** 2, 0) / (n - 1) / n);
  const off = m - p.promise;
  const far = Math.abs(off) > RULE.t * se;
  const under = Math.min(5, (100 - p.promise) * 0.7); // 5 points for a 70% range, 0.7 for a 99% one
  const verdict = far && off < -under ? "broken" : far && off > (100 - p.promise) * 0.4 ? "too wide" : "kept";
  const said = `held ${r1(m)}% over ${n} sessions, promised ${p.promise}%`;
  return { ...base, held: r1(m), verdict, text: verdict === "broken" ? `${said}: do not lean on it until it recovers.` : verdict === "too wide" ? `${said}: safe, but wider than it needs to be.` : `${said}.` };
}

/** Records → one row a day. @param rows [{ date, ok }] */
function byDay(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!r.date || typeof r.ok !== "boolean") continue;
    const a = m.get(r.date) || m.set(r.date, [0, 0]).get(r.date);
    a[0] += 1;
    if (r.ok) a[1] += 1;
  }
  return [...m].map(([date, [n, k]]) => ({ date, n, held: (k / n) * 100 }));
}

module.exports = { RULE, judge, byDay };
