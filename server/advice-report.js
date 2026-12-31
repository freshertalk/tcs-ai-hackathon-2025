"use strict";
// What the desk's advice has been worth (30 December 2026), for the read-only report (ops-report.js): every engine that calls trades,
// after costs, on the stored year and on what it published live. Figures of the engines only: nothing of what the owner traded.

const num = (x) => typeof x === "number" && Number.isFinite(x);
const part = (x) => (x ? { n: x.n, hitPct: x.hitPct, avgR: x.avgR, t: x.t, profitFactor: x.profitFactor } : null);
const quietly = (fn) => {
  try {
    return fn() ?? null;
  } catch (err) {
    return { failed: String(err && err.message ? err.message : err).slice(0, 160) };
  }
};

/** The bench's table: one line an engine. */
function benchOf(b) {
  if (!b || !Array.isArray(b.rows)) return null;
  return {
    at: b.at,
    sessions: b.sessions,
    from: b.from,
    to: b.to,
    cut: b.cut,
    engines: b.rows.map((r) => ({ id: r.id, name: r.name, verdict: r.verdict, sessions: r.sessions, ...part(r), stopPct: r.stopPct, targetPct: r.targetPct, latest: part(r.latest), coinR: r.coin ? r.coin.avgR : null, strict: r.strict ? r.strict.pass : null })),
    calls: b.calls ? b.calls.trust : null,
    levels: b.levels && b.levels.rows ? b.levels.rows.map((r) => ({ id: r.id, tests: r.tests, holdPct: r.holdPct, mirrorPct: r.mirrorPct, t: r.t, verdict: r.verdict })) : null,
    forecasts: b.forecasts && b.forecasts.rows ? b.forecasts.rows.map(({ what, ...r }) => r) : null,
  };
}

/** The sniper's table of shots on the stored history: how many kinds were tried, how many passed, the best and the worst. */
function shotsOf(s) {
  if (!s || !s.available) return null;
  const kinds = (s.kinds || []).filter((k) => num(k.avgR) && k.n >= 60).sort((a, b) => b.avgR - a.avgR);
  const line = (k) => ({ key: k.key, n: k.n, days: k.days, hitPct: k.hitPct, avgR: k.avgR, t: k.t, pass: k.pass });
  return { at: s.at, shots: s.shots, tried: s.tried, passed: s.passed, best: kinds.slice(0, 6).map(line), worst: kinds.slice(-6).map(line), exits: s.exits || null };
}

function adviceOf({ bench, gradeLab, daypicks, morningTen, sniper, shots, knowledge, scanner, autopilot, tape, results } = {}) {
  return {
    bench: quietly(() => benchOf(bench.view())),
    grade: quietly(() => {
      const v = gradeLab.view();
      return { at: v.at, sessions: v.sessions, trades: v.trades, checks: v.checks, trial: v.trial, setups: v.setups };
    }),
    dayPicks: quietly(() => daypicks.record()),
    ten: quietly(() => ({ ...morningTen.summary(), ...(typeof morningTen.measured === "function" ? { model: morningTen.measured() } : {}) })),
    sniper: quietly(() => sniper.record().all), // the shots it offered, not which were taken
    shots: quietly(() => shotsOf(shots())),
    autopilot: quietly(() => autopilot.record()), // every trigger that fired, proposed or refused, followed to its end
    knowledge: quietly(() => knowledge()), // the textbook's vote in the live scanner: in the score only once this says "proven"
    scanner: quietly(() => scanner()), // the live scanner's leans by strength and its followed calls, over the last sessions
    results: quietly(() => (results ? results() : null)), // what a results session has been like against the stock's usual day (figures only)
    tape: quietly(() => (tape ? tape() : null)), // the recorder's study: the stocks' usual spreads and what the pre-open auction's lean has been worth
  };
}

module.exports = { adviceOf, benchOf, shotsOf };
