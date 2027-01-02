"use strict";
// The nightly bench (server/bench.js) in a process of its own (30 December 2026).
//
//   WHY    It measures a hundred stocks for six minutes. Inside the web server it let other work through only between its steps,
//          and a step holds everything for half a second to several seconds: on 30 December a page waited seven. Here the desk
//          only hands the stored bars over, one stock at a time; the arithmetic runs beside it, at a lower priority, with its own
//          memory. If it runs out of memory or hangs, only it ends.
//   HOW    server → its standard input, one JSON line each: the start (what the bench reads of the records, NSE's own holiday and
//          expiry dates), each stock's bars, the kept forecasts, "go". Back over the IPC channel: progress, log lines, the records
//          to write, "done". The very same Bench runs there on these, so the record is the same as from a run inside the server.
//   TOUCHES nothing itself: it opens no database and no file, and asks nobody anything. The server writes the records it sends, and
//          only the four the bench keeps. An AI question about the grade is put by the server afterwards, as before.
//   ENDS   with the server: when the channel closes (a deploy, a restart), so does it (apart.js, which runs the process).

const { runBeside, serve, barsPart, HandedStore } = require("./apart");
const FB = require("./market/forecastbench");
const NH = require("./market/nse-holidays");
const EXP = require("./market/expiryday");
const SB = require("./shotbench");
const LAB = require("./gradelab");

const DOC = "market/bench.json"; // bench.js DOC (that file does not load this one)
const DAYS = "market/forecast-days.json"; // bench.js DAYS
const SLIP = "trading/slippage.json";
const HEAP_MB = 2048;
const JOB_MS = 45 * 60000;
const AT_ONCE = 200; // kept forecasts to a line
const WIDE = 450; // as many NIFTY 500 stocks as the bench tries (bench.js _dailyLong)
const quietly = (/** @type {() => unknown} */ fn, /** @type {unknown[] | null} */ other) => {
  try {
    return fn();
  } catch (_) {
    return other;
  }
};

/* ------------------------------------------------------------------- in the server */

/** Everything the bench reads, one small piece at a time. @returns an async iterator of messages */
async function* parts(/** @type {Bench2} */ bench, /** @type {Shape | null} */ h, /** @type {string[]} */ uni) {
  /** @type {Record<string, unknown>} */ const docs = {};
  const m = bench.members;
  if (m) await m.refresh().catch((err) => bench.log.error(`[bench] the stocks of past months: ${err.message}`));
  for (const name of [DOC, DAYS, SB.DOC, LAB.DOC, SLIP]) docs[name] = quietly(() => bench.docs.read(name, null), null);
  yield { k: "start", at: bench.now(), trigger: /** @type {Job} */ (bench.job).trigger, held: bench.heldAt || "", where: bench.where, uni, who: m ? quietly(() => m.plain(), null) : null, store: Boolean(h), lab: Boolean(bench.lab), docs, holidays: NH.officialLists(), expiries: EXP.learned() };
  if (h) for (const s of uni) yield barsPart(h, s);
  /** @type {Set<string>} */ const have = new Set();
  if (typeof bench.long === "function")
    for (const s of uni) {
      const days = /** @type {unknown[] | null} */ (quietly(() => /** @type {NonNullable<typeof bench.long>} */ (bench.long)(s), null));
      if (!days || !days.length) continue;
      have.add(s);
      yield { k: "long", s, days };
    }
  if (have.size && typeof bench.wide === "function" && typeof bench.wideSymbols === "function")
    for (const s of /** @type {string[]} */ (quietly(() => (/** @type {NonNullable<typeof bench.wideSymbols>} */ (bench.wideSymbols)() || []).filter((/** @type {string} */ x) => x && !have.has(x)).slice(0, WIDE), []))) {
      const days = /** @type {unknown[] | null} */ (quietly(() => /** @type {NonNullable<typeof bench.wide>} */ (bench.wide)(s), null));
      if (days && days.length) yield { k: "wide", s, days };
    }
  if (typeof bench.docs.items === "function")
    for (const c of new Set(FB.SOURCES.map((x) => x.collection))) {
      const list = /** @type {unknown[]} */ (quietly(() => bench.docs.items(c), null) || []);
      for (let i = 0; i < list.length; i += AT_ONCE) yield { k: "items", c, list: list.slice(i, i + AT_ONCE) };
    }
  yield { k: "go" };
}

/**
 * Run `bench` in a process of its own. The records it sends are written here, by the server.
 * @param bench  the server's Bench (its job is running)   @param h its history store or null   @param uni the stocks
 * @returns the bench's record
 */
async function runApart(/** @type {Bench2} */ bench, /** @type {Shape} */ h, /** @type {string[]} */ uni, /** @type {{ heapMB?: number, maxMs?: number, file?: string }} */ { heapMB = HEAP_MB, maxMs = JOB_MS, file = __filename } = {}) {
  let learned = false;
  /** @type {Shape2 | null} */ let rec = null;
  const write = {
    [DOC]: (/** @type {Shape2} */ v) => {
      rec = v;
      bench.docs.write(DOC, v);
    },
    [DAYS]: (/** @type {Shape2} */ v) => void bench.docs.write(DAYS, v),
    [SB.DOC]: (/** @type {Shape3} */ v) => {
      bench.docs.write(SB.DOC, v);
      if (typeof bench.onShots === "function") bench.onShots(v);
    },
    [LAB.DOC]: (/** @type {Shape4} */ v) => {
      learned = true;
      if (bench.lab) bench.lab.adopt(/** @type {Parameters<NonNullable<typeof bench.lab>["adopt"]>[0]} */ (/** @type {unknown} */ (v)));
    },
  };
  const on = {
    job: (/** @type {{ k: string, job: Job }} */ m) => Object.assign(/** @type {Job} */ (bench.job), m.job),
    write: (/** @type {{ k: string, name: string, v: Shape2 }} */ m) => Object.hasOwn(write, m.name) && write[m.name](/** @type {Shape2 & Shape3 & Shape4} */ (m.v)),
  };
  await runBeside({ file, parts: parts(bench, h, uni), on, log: bench.log, label: "the bench", heapMB, maxMs });
  if (!rec) throw new Error("the bench's own process sent no record");
  if (learned && bench.lab) {
    try {
      await bench.lab.consult();
    } catch (err) {
      bench.log.error(`[bench] the grade's learning: ${err && err.message ? err.message : err}`);
    }
  }
  return rec;
}

/* ------------------------------------------------------------------- in the bench's own process */

/** @param messages what parts() yields   @param send (message) → void */
async function work(/** @type {AsyncGenerator<any>} */ messages, /** @type {(m: unknown) => unknown} */ send, /** @type {Pick<Log, "log" | "error">} */ log) {
  const { Bench } = require("./bench");
  const bars = new HandedStore();
  const long = new Map();
  const wide = new Map();
  const items = new Map();
  let start = null;
  let t0 = 0;
  for await (const m of messages) {
    if (m.k === "start") {
      start = m;
      t0 = Date.now();
    } else if (m.k === "bars") bars.take(m);
    else if (m.k === "long") long.set(m.s, m.days);
    else if (m.k === "wide") wide.set(m.s, m.days);
    else if (m.k === "items") items.set(m.c, (items.get(m.c) || []).concat(m.list));
    else if (m.k === "go") break;
  }
  if (!start) throw new Error("nothing was handed over");
  NH.setOfficial(start.holidays);
  EXP.learn(start.expiries);
  const docs = {
    read: (/** @type {string} */ name, /** @type {unknown} */ other) => (start.docs[name] === undefined || start.docs[name] === null ? other : start.docs[name]),
    write: (/** @type {string} */ name, /** @type {unknown} */ v) => {
      start.docs[name] = v;
      send({ k: "write", name, v });
    },
    items: (/** @type {string} */ name) => items.get(name) || [],
  };
  const now = () => start.at + (Date.now() - t0);
  const b = new Bench({
    docs: /** @type {BenchArgs["docs"]} */ (/** @type {unknown} */ (docs)),
    now,
    log: /** @type {import("./types/http").Log} */ (log),
    history: /** @type {BenchArgs["history"]} */ (/** @type {unknown} */ (null)), // handed to the run below
    universe: () => start.uni,
    long: long.size ? (s) => long.get(s) || null : null,
    wide: wide.size ? (s) => wide.get(s) || null : null,
    wideSymbols: () => [...wide.keys()],
  });
  b.where = start.where;
  b.who = start.who;
  if (start.lab) b.lab = new LAB.GradeLab(/** @type {ConstructorParameters<typeof LAB.GradeLab>[0]} */ (/** @type {unknown} */ ({ docs, now, log }))); // no AI here: it learns from the replayed trades only
  b.heldAt = start.held || ""; // what the store held when it started: without it on the record the bench would look due again after every run
  b.job = /** @type {Job} */ ({ trigger: start.trigger, pass: 1, total: start.uni.length, done: 0, current: "" });
  let told = "";
  const tell = setInterval(() => {
    const { pass, total, done, current } = /** @type {Job} */ (b.job);
    const say = JSON.stringify({ pass, total, done, current });
    if (say !== told) send({ k: "job", job: JSON.parse((told = say)) });
  }, 500);
  try {
    await b._run(start.store ? /** @type {Parameters<typeof b._run>[0]} */ (/** @type {unknown} */ (bars)) : null, start.uni);
  } finally {
    clearInterval(tell);
  }
}

if (require.main === module) serve(work);

module.exports = { runApart, work, parts, DOC, HEAP_MB };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./bench").Bench>} Bench2 */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./market/bench").HolmRowChosen} HolmRowChosen */
/** @typedef {import("./market/bench").HolmRowDrift} HolmRowDrift */
/** @typedef {import("./market/bench").HolmRowLin} HolmRowLin */
/** @typedef {import("./market/bench").HolmRowRule} HolmRowRule */
/** @typedef {import("./market/bench").HolmRowTrees} HolmRowTrees */
/** @typedef {import("./market/bench").HolmRowV2} HolmRowV2 */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ id: string, n: number, from: string, to: string, z: string }} Result */
/** @typedef {{ record: (s: string) => Result, bars: (s: string) => Bar[], status: () => { stocks: number, running: boolean, fullTo: string } }} Shape */
/** @typedef {{ at?: string, trigger?: string, universe?: string, held?: string, membership?: string, caution?: string, stocks?: number, calls?: { rule: string, days: Record<string, number[]>, trust: Trust }, version?: string | number, rules?: Rules, sessions?: number, from?: string, to?: string, cut?: string, rows?: Row[], versus?: Versu[], daily?: Daily, daily2?: Daily, dailyYear?: Daily, daily2Year?: Daily, dailyPick?: { used: string, why: string, tried: TriedRow[] }, levels?: Levels, range?: RangeT, sure?: ReturnType<typeof import("./market/sure").score>, wall?: Wall, trend?: RangeT, trendPick?: { used: string, why: string, tried: unknown[] }, forecasts?: Levels, ideas?: Idea[], log?: { at: string, night: string, text: string }[], night?: string, trades?: number, checks?: Checks2, trial?: Trial, race?: Race, setups?: Setup[], bands?: Bands, where?: string, slipPct?: number, bar?: { minShots: number, minDays: number, alpha: number }, available?: boolean, enough?: boolean, reason?: string, shots?: number, tried?: number, passed?: number, kinds?: Kind[], walk?: Walk, exits?: Exits, table?: { fields: string[], rows: Record<string, number[]> }, a?: number }} Shape2 */
/** @typedef {{ sessions: number, calls: number, hit1: number, chance1: number, hit2: number, chance2: number, net: number, t: number, own: boolean }} Trust */
/** @typedef {{ version: number, fill: string, slipPct: number, notional: number, exit: string, costs: string, split: number, falseR: number, pass: Pass, seeds: number }} Rules */
/** @typedef {{ trades: number, sessions: number, t: number, overCoin: number }} Pass */
/** @typedef {{ id?: string, name?: string, what?: string, verdict?: string, why?: string, skipped?: number, stocks?: number, n: number, earlier?: Row, latest?: Row, coin?: Row, sessions?: number, hitPct?: number, hitRange?: number[], avgR?: number, totalR?: number, profitFactor?: number | null, maxDrawdownR?: number, falsePct?: number, stopPct?: number, targetPct?: number, timePct?: number, t?: number | null, monthsUpPct?: number, months?: Month[], strict?: Strict }} Row */
/** @typedef {{ month: string, n: number, totalR: number, avgR: number }} Month */
/** @typedef {{ pass: boolean, p: number | null, family: number, why: string }} Strict */
/** @typedef {{ id: string, latestAvgR: number, latestTrades: number, latestDrawdownR: number, latestProfitFactor: number, baseline: Baseline, checks: Checks, beats: boolean, ship: string }} Versu */
/** @typedef {{ id: string, latestAvgR: number, latestDrawdownR: number, latestProfitFactor: number }} Baseline */
/** @typedef {{ avgR: boolean, passes: boolean, strict: boolean, drawdown: boolean, profitFactor: boolean }} Checks */
/** @typedef {{ version: string, available: boolean, sessions: number, from: string, to: string, trainedTo: string, stocks: number, rows: Row2[], model: Model2, source?: Source }} Daily */
/** @typedef {{ id?: string, h: number, name: string, k?: number, model?: Model, walk?: Model, verdict: string, why?: string, strict?: Strict, lambda?: number | null, weights?: Weights, v1?: Model | null, leads?: boolean, lead?: string, edge?: Edge, drift?: HolmRowDrift, lin?: HolmRowLin, v2?: HolmRowV2 | null, rule?: HolmRowRule, chosen?: HolmRowChosen, trees?: HolmRowTrees, calibrated?: boolean }} Row2 */
/** @typedef {{ n: number, leaning: number, hitPct: number | null, t: number | null, tSample: number, maePct: number, rmsePct: number, rmseSkill: number, band68Pct: number, band90Pct: number, brier: number, brierSkill: number, calibration: object[] }} Model */
/** @typedef {{ mom: number, rev: number, rel: number, gap: number, vol: number, mkt: number }} Weights */
/** @typedef {{ windows?: number, dHitPct?: number, t?: number, missSkill: number, tMiss?: number }} Edge */
/** @typedef {{ version: string, beta: Record<string, number[]>, lambda: Record<string, number | null>, z: Record<string, number[]>, market: ((string | number)[])[], trainedTo: string }} Model2 */
/** @typedef {{ id: string, label: string, cut: string, from: string, window: string }} Source */
/** @typedef {{ id: string, label: string, from: string, daily: string, daily2: string, skill: number, skill2: number }} TriedRow */
/** @typedef {{ version: string | number, available?: boolean, sessions: number, from: string | null, to: string | null, cut: string | null, stocks?: number, rules: Rules2, control?: Control, rows: Row3[], zones?: Row3[] }} Levels */
/** @typedef {{ version: number, from: string, lean: string, flatPct: number, flat: string, net: string, hit: string, probability: string, band: string, pass: { judged: number, sessions: number, t: number }, split: number }} Rules2 */
/** @typedef {{ tests: number, holdPct: number, asSupportPct: number, asResistancePct: number, latestHoldPct: number }} Control */
/** @typedef {{ id?: string, name?: string, family?: string, tests: number, levelTests: number, mirrorTests: number, holdPct: number, mirrorPct: number, edgePct: number, undecidedPct: number, holdRange?: number[], t?: number, sessions?: number, earlier?: Row3, latest?: Row3, verdict?: string, why?: string, strict?: Strict }} Row3 */
/** @typedef {{ version: string, available: boolean, reason: string, rows: (string[] | Row2)[], model?: null }} RangeT */
/** @typedef {{ version?: string, available?: boolean, from?: string, to?: string, pct: number, days: number, latelyPct: number, lately: number, worstDay: string, worstPct: number, byTime?: number[][], recent?: { date: string, held: number, n: number }[], stretch?: number, touch?: null, model?: Model3 }} Wall */
/** @typedef {{ touch: null, wild: unknown[], stretch: number, held: Wall }} Model3 */
/** @typedef {{ id: string, fact: string, op: string, value: number, side: string | null, expect: string, why: string, by: string, state: string, from: string, days: number }} Idea */
/** @typedef {{ market: MarketService, daily: Market, volume: Market, room: Market, time: Market }} Checks2 */
/** @typedef {{ slope: number | null, t: number | null, n: number, days: number, mult: number }} Market */
/** @typedef {{ use: boolean, days: number, need: number, chosen: number, learned: number, lead: number, t: number }} Trial */
/** @typedef {{ version: string, available: boolean, days: number, n: number, reason: string }} Race */
/** @typedef {{ id: string, name: string, n: number, days: number, hitPct: number, usualPct: number, t: number, netPct: number, word: string }} Setup */
/** @typedef {{ pace: PaceRow[], used: PaceRow[], min: PaceRow[], gap: PaceRow[], own: PaceRow[], vwap: PaceRow[], width: PaceRow[], range: PaceRow[] }} Bands */
/** @typedef {{ from: number | null, to: number | null, trades: number, avgPct: number | null }} PaceRow */
/** @typedef {{ key: string, side: string, setup: string, name: string, backdrop: string, n: number, days: number, hitPct: number, lo: number, hi: number, avgR: number, t: number | null, pass: boolean }} Kind */
/** @typedef {{ warm: number, days: number, calibration: CalibrationRow[], picked: { n: number }, rest: { n: number, hitPct: number, avgR: number } }} Walk */
/** @typedef {{ from: number, to: number, n: number, days: number, said: number, happened: number, lo: number, hi: number, ok: boolean }} CalibrationRow */
/** @typedef {{ version: number, cut: string, rule: Rule, rows: Record<string, Row4>, unmeasured: { id: string, name: string, why: string }[] }} Exits */
/** @typedef {{ trades: number, days: number, t: number, tHold: number, changed: number, changedLate: number }} Rule */
/** @typedef {{ id: string, name: string, early: EarlyRow[], hold: EarlyRow[], keepEarly: unknown[], ship: string | null }} Row4 */
/** @typedef {{ id: string, family: string, kind: string, name: string, text: string, n: number, days: number, t: number | null, earlier: object, latest: object, keep: boolean, why: string }} EarlyRow */
/** @typedef {{ version: number, at: string, where: string, stocks: number, sessions: number, from: string, to: string, slipPct: number, bar: { minShots: number, minDays: number, alpha: number }, available: boolean, enough: boolean, reason: string, shots: number, tried: number, passed: number, kinds: Kind[], walk: Walk, exits: Exits, table: { fields: string[], rows: Record<string, number[]> } }} Shape3 */
/** @typedef {{ version: string, at: string, ideas: Idea[], log: { at: string, night: string, text: string }[], night: string, sessions: number, trades: number, checks: Checks2, trial: Trial, race: Race, setups: Setup[], bands: Bands }} Shape4 */
/** @typedef {NonNullable<Bench2["job"]>} Job */
/** @typedef {ConstructorParameters<typeof import("./bench").Bench>[0]} BenchArgs */
/** @typedef {import("./types/http").Log} Log */
