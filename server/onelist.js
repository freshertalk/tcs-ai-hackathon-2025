"use strict";
// The one list (30 December 2026): Stocks of the Day, the Ten at 8 AM and the Top 10 read together for a session, so that every page
// that shows one of them says the same about a stock (market/onelist.js has the rules). It holds nothing and asks nobody anything:
// each service hands over its list and its record as they stand, and a page's answer is at most five seconds old.

const O = require("./market/onelist");

const FRESH_MS = 5000;

class OneList {
  /** @param sources - [{ asList(session) → { id, name, rows, record } or null }]   @param session () → the session the lists before the open are for */
  constructor(/** @type {ConstructorArgs} */ { sources, session, now = () => Date.now(), log = console }) {
    this.sources = sources.filter((s) => s && typeof s.asList === "function");
    this.session = session;
    this.now = now;
    this.log = log;
    /** @type {Map<string, unknown>} */ this._kept = new Map(); // session → { at, one }
  }

  read(/** @type {string} */ session = this.session()) {
    const now = this.now();
    const kept = this._kept.get(session);
    if (kept && now - kept.at < FRESH_MS && now >= kept.at) return kept.one;
    /** @type {List[]} */ const lists = [];
    for (const s of this.sources) {
      try {
        const l = s.asList(session);
        if (l && l.rows.length) lists.push(l);
      } catch (err) {
        this.log.error(`[onelist] ${err && err.message ? err.message : err}`); // the other lists still have their say
      }
    }
    const one = { session, ...O.merge(lists) };
    this._kept = new Map([...[...this._kept].filter(([, x]) => now - x.at < FRESH_MS), [session, { at: now, one }]]);
    return one;
  }

  /** A list's rows with each stock's status, ranked again. Returns { rows, one } — one: what the page shows above them */
  mark(/** @type {Row[]} */ rows, /** @type {string} */ session) {
    const { stocks, ...one } = this.read(session);
    return { rows: O.mark({ stocks }, rows), one };
  }
}

/** For a service without it (a test, a list on its own): the rows as they are. */
const markWith = /** @param {OneList | null} oneList @param {Row[]} rows @param {string | null} [session] */ (oneList, rows, session) => (oneList ? oneList.mark(rows, session) : { rows, one: null });

module.exports = { OneList, markWith };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./daypicks").DayPicks>} DayPicks */
/** @typedef {InstanceType<typeof import("./morningten").MorningTen>} MorningTen */
/** @typedef {InstanceType<typeof import("./picks").TopPicks>} TopPicks */
/** @typedef {import("./types/records").Stored} ReadListRowBand */
/** @typedef {import("./types/records").Stored} ReadListRowData */
/** @typedef {import("./types/records").Stored} ReadListRowForecast */
/** @typedef {import("./types/records").Stored} ReadListRowKnowledge */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ sources: DayPicks | MorningTen | TopPicks[], session: () => unknown, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ symbol: string, side?: string, rank?: number, score?: number, data?: ReadListRowData, plan?: Plan, reasons?: (string | { id: string, pts: number, text: string })[], against?: (string | { id: string, pts: number, text: string })[], tags?: string[], watch?: boolean, lean?: string | null, margin?: number, eligible?: boolean, why?: string, rankScore?: number, chance?: null, chanceProven?: boolean, band?: ReadListRowBand, price?: number, changePct?: number, levels?: Levels, forecast?: ReadListRowForecast | null, close?: number, usualRangePct?: number, expRangePct?: number, low68Pct?: number, high68Pct?: number, rangeX?: number, pUp?: number | null, leanHitPct?: null, shapeUsed?: boolean, facts?: Facts, pushesA?: { id: string, name: string, push: number }[], pushesD?: { id: string, name: string, push: number }[], leanStrength?: number, sector?: string | null, range?: RangeT, zones?: { resistances: Resistance[], supports: Resistance[], measured: boolean }, trend?: Trend, next?: null, delivery?: null, oi?: Oi | null, beta?: number, events?: string[], leanProven?: boolean, expOpen?: { price: number, gapPct: number, beta: number }, deep?: boolean, last?: number, knowledge?: ReadListRowKnowledge }} Row */
/** @typedef {{ entry?: number, stop?: number, target?: number, target2?: number, riskPct?: number, rr?: number, ok?: boolean, wall?: { price: number, names: string[] } | null, exitBy?: string, odds?: { target: number, stop: number, target2: number }, upAbove?: number, downBelow?: number, note?: string, kind?: string, record?: { trades: number, winRate: number, avgR: number }, why?: string }} Plan */
/** @typedef {{ above?: AboveRow[], below?: AboveRow[], high?: number, low?: number, close?: number, pivot?: number, r1?: number, s1?: number, r2?: number, s2?: number, high20?: number, low20?: number }} Levels */
/** @typedef {{ price: number, names: string[], strength: number, awayPct: number }} AboveRow */
/** @typedef {{ date: string, open: number, high: number, low: number, prevClose: number, movePct: number, gapPct: number, rangePct: number, rangeX: number, volumeX: number, closeAt: number, narrow7: boolean, inside: boolean, breakout: string | null, weekPct: number, monthPct: number, in20: number, above50: boolean, volPct: number }} Facts */
/** @typedef {{ from: number, fromWhat: string, high: { half: number, p68: number, p90: number }, low: { half: number, p68: number, p90: number }, proven: boolean, method: string }} RangeT */
/** @typedef {{ price: number, awayPct: number, names: string[], proven: boolean, holdPct: number | null, mirrorPct: number | null }} Resistance */
/** @typedef {{ state: string, agree: number, of: number, age: number, changePct: number, change: string }} Trend */
/** @typedef {{ future: string, expiry: string, oi: number, oiPct: number, oiWeekPct: number, pricePct: number, label: string, note: string, side: string }} Oi */
/** @typedef {{ id: string, name: string, rows: ({ symbol: string, side: string | null, rank: number })[], record: { all: All, long: All, short: All } }} List */
/** @typedef {{ n?: number, days?: number, winPct?: number | null, avg?: number | null, unit?: string, proof: string, t?: null }} All */
