"use strict";
// What the desk's advice has been worth (30 December 2026), for the read-only report (ops-report.js): every engine that calls trades,
// after costs, on the stored year and on what it published live. Figures of the engines only: nothing of what the owner traded.

const { num } = require("./figures");
const part = (/** @type {BenchRow | undefined} */ x) => (x ? { n: x.n, hitPct: x.hitPct, avgR: x.avgR, t: x.t, profitFactor: x.profitFactor } : null);
/** @template T @param {() => T} fn */
const quietly = (fn) => {
  try {
    return fn() ?? null;
  } catch (err) {
    return { failed: String(err && err.message ? err.message : err).slice(0, 160) };
  }
};

/** The bench's table: one line an engine. */
function benchOf(/** @type {import("./bench").ViewResult} */ b) {
  if (!b || !Array.isArray(b.rows)) return null;
  return {
    at: b.at,
    sessions: b.sessions,
    from: b.from,
    to: b.to,
    cut: b.cut,
    engines: b.rows.map((r) => ({ id: r.id, name: r.name, verdict: r.verdict, sessions: r.sessions, ...part(r), stopPct: r.stopPct, targetPct: r.targetPct, latest: part(r.latest), coinR: r.coin ? r.coin.avgR : null, strict: r.strict ? r.strict.pass : null })),
    calls: b.calls ? b.calls.trust : null,
    accuracy: b.accuracy || null, // by time, market, sector and how much a stock trades; lately beside before; which engine is falling
    sure: b.sure ? { days: b.sure.days, said: b.sure.sure, stay: b.sure.stay, model: b.sure.model } : null, // what was said at 95 in 100, and how often it held
    levels: b.levels && b.levels.rows ? b.levels.rows.map((/** @type {import("./types/records").Stored} */ r) => ({ id: r.id, tests: r.tests, holdPct: r.holdPct, mirrorPct: r.mirrorPct, t: r.t, verdict: r.verdict })) : null,
    forecasts: b.forecasts && b.forecasts.rows ? b.forecasts.rows.map((/** @type {import("./types/records").Stored} */ { what, ...r }) => r) : null,
  };
}

/** The sniper's table of shots on the stored history: how many kinds were tried, how many passed, the best and the worst. */
function shotsOf(/** @type {ShotsView | null} */ s) {
  if (!s || !s.available) return null;
  const kinds = (s.kinds || []).filter((k) => num(k.avgR) && k.n >= 60).sort((a, b) => b.avgR - a.avgR);
  const line = (/** @type {Kind} */ k) => ({ key: k.key, n: k.n, days: k.days, hitPct: k.hitPct, avgR: k.avgR, t: k.t, pass: k.pass });
  return { at: s.at, shots: s.shots, tried: s.tried, passed: s.passed, best: kinds.slice(0, 6).map(line), worst: kinds.slice(-6).map(line), exits: s.exits || null };
}

function adviceOf(/** @type {AdviceOfArgs} */ { bench, gradeLab, daypicks, morningTen, sniper, shots, knowledge, scanner, autopilot, tape, results, newInfo, news } = /** @type {AdviceOfArgs} */ ({})) {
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
    newInfo: quietly(() => (newInfo ? newInfo() : null)), // what the futures build-up, the options and the deliveries of the evening before were worth (figures only)
    news: quietly(() => (news ? news() : null)), // what each kind of news was followed by (figures only)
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
/** @typedef {{ id?: string, name?: string, verdict?: string, what?: string, n: number, sessions: number, hitPct: number, avgR: number, t: number, profitFactor: number, stopPct?: number, targetPct?: number, months?: number[], latest?: BenchRow, coin?: { avgR: number }, strict?: { pass: boolean } }} BenchRow */
/** @typedef {{ available: boolean, shots: number, tried: number, passed: number, kinds: Kind[], at?: string | null, exits?: unknown }} ShotsView */
/** @typedef {{ key: string, n: number, days: number, hitPct: number, avgR: number, t: number, pass: boolean, name: string }} Kind */
/** @typedef {{ bench: Bench, gradeLab: GradeLab, daypicks: DayPicks, morningTen: MorningTen, sniper: Sniper, shots: () => ShotsView | null, knowledge: () => unknown, scanner: () => unknown, autopilot: Autopilot, tape: () => unknown, newInfo?: () => unknown, news?: () => unknown, results: () => unknown }} AdviceOfArgs */
/** @typedef {NonNullable<ReturnType<typeof adviceOf>>} AdviceOfOut */
