"use strict";
// What the desk's advice has been worth (30 December 2026), for the read-only report (ops-report.js): every engine that calls trades,
// after costs, on the stored year and on what it published live. Figures of the engines only: nothing of what the owner traded.

const { num } = require("./figures");
const part = (/** @type {Shape} */ x) => (x ? { n: x.n, hitPct: x.hitPct, avgR: x.avgR, t: x.t, profitFactor: x.profitFactor } : null);
const quietly = (/** @type {() => BenchOfOut | null} */ fn) => {
  try {
    return fn() ?? null;
  } catch (err) {
    return { failed: String(err && err.message ? err.message : err).slice(0, 160) };
  }
};

/** The bench's table: one line an engine. */
function benchOf(/** @type {Shape2} */ b) {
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
function shotsOf(/** @type {Shape3 | null} */ s) {
  if (!s || !s.available) return null;
  const kinds = (s.kinds || []).filter((k) => num(k.avgR) && k.n >= 60).sort((a, b) => b.avgR - a.avgR);
  const line = (/** @type {Kind} */ k) => ({ key: k.key, n: k.n, days: k.days, hitPct: k.hitPct, avgR: k.avgR, t: k.t, pass: k.pass });
  return { at: s.at, shots: s.shots, tried: s.tried, passed: s.passed, best: kinds.slice(0, 6).map(line), worst: kinds.slice(-6).map(line), exits: s.exits || null };
}

function adviceOf(/** @type {AdviceOfArgs} */ { bench, gradeLab, daypicks, morningTen, sniper, shots, knowledge, scanner, autopilot, tape, results } = {}) {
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

module.exports = { adviceOf, shotsOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./autopilot").Autopilot>} Autopilot */
/** @typedef {InstanceType<typeof import("./bench").Bench>} Bench */
/** @typedef {InstanceType<typeof import("./daypicks").DayPicks>} DayPicks */
/** @typedef {InstanceType<typeof import("./gradelab").GradeLab>} GradeLab */
/** @typedef {InstanceType<typeof import("./morningten").MorningTen>} MorningTen */
/** @typedef {InstanceType<typeof import("./sniper").Sniper>} Sniper */
/** @typedef {import("./market/resultsbook").MeasureOut} MeasureOut */
/** @typedef {import("./market/scan").KnowledgeTrustOut} KnowledgeTrustOut */
/** @typedef {import("./recorder").StudyOut} StudyOut */
/** @typedef {import("./scanner").HistorySummary} HistorySummary */
/** @typedef {{ id?: string, name?: string, verdict?: string, what?: string, n: number, sessions: number, hitPct: number, avgR: number, t: number, profitFactor: number, stopPct?: number, targetPct?: number, months?: number[], latest?: Shape, coin?: { avgR: number }, strict?: { pass: boolean } }} Shape */
/** @typedef {NonNullable<ReturnType<typeof benchOf>>} BenchOfOut */
/** @typedef {{ available: boolean, at?: string, sessions?: number, rows?: Shape[], calls?: { trust: { net: number } }, levels?: { rows: Row[] }, forecasts?: { rows: { id: string, what: string, n: number }[] }, running?: boolean, job?: null, rules?: Rules, reason?: string }} Shape2 */
/** @typedef {{ id: string, tests: number, holdPct: number, mirrorPct: number, t: number, name: string }} Row */
/** @typedef {{ version: number, fill: string, slipPct: number, notional: number, exit: string, costs: string, split: number, falseR: number, pass: Pass, seeds: number }} Rules */
/** @typedef {{ trades: number, sessions: number, t: number, overCoin: number }} Pass */
/** @typedef {{ available: boolean, shots: number, tried: number, passed: number, kinds: Kind[] }} Shape3 */
/** @typedef {{ key: string, n: number, days: number, hitPct: number, avgR: number, t: number, pass: boolean, name: string }} Kind */
/** @typedef {{ bench: Bench, gradeLab: GradeLab, daypicks: DayPicks, morningTen: MorningTen, sniper: Sniper, shots: () => unknown, knowledge: () => KnowledgeTrustOut, scanner: () => HistorySummary, autopilot: Autopilot, tape: () => StudyOut, results: () => MeasureOut }} AdviceOfArgs */
/** @typedef {NonNullable<ReturnType<typeof adviceOf>>} AdviceOfOut */
