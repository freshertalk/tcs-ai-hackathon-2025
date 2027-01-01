"use strict";
// Risk Guardian · the weekly calibration (docs/architecture/26-risk-guardian.md, section 10).
//
// For every stock on the watchlist (and every stock held): its own pullback profile is measured and its trail dials are
// tuned by walk-forward on the stored 5-minute history (optimise.js). A set of dials is KEPT only when it beat the plain
// fixed-percentage trail on sessions it had never seen, over at least 100 trades, without losing in any kind of market.
// Otherwise the default dials stay, with the stock's own measured profile, and the screen says which it is.
// It reads stored bars and writes one record a stock. No network, no order, no AI. It runs in quiet hours, one stock at a
// time, yields between windows, stops at its time budget and picks up where it stopped on the next run.

const O = require("./optimise");
const P = require("./profile");

const NAME = "rg_calibration"; // one record a stock (docs.js COLLECTIONS)
const INDEX = "riskguardian/calibration.json";
const WEEK = 7 * 86400000;

class Calibrator {
  /**
   * @param history  (symbol) → stored 5-minute bars, oldest first (sync or async)
   * @param symbols  () → the symbols to calibrate (the watchlist + what is held)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, history, symbols, now = () => Date.now(), log = console, minutes = 5, options = {} } = /** @type {ConstructorArgs} */ ({})) {
    this.docs = docs;
    this.history = history;
    this.symbols = symbols;
    this.now = now;
    this.log = log;
    this.minutes = minutes;
    this.options = options;
    this._running = null;
    this._progress = null;
  }

  running() {
    return Boolean(this._running);
  }

  /** @returns {{ runs: unknown[], lastAt: string | null }} */
  _index() {
    try {
      return this.docs.read(INDEX, null) || { runs: [], lastAt: null };
    } catch (_) {
      return { runs: [], lastAt: null };
    }
  }

  items() {
    try {
      return this.docs.items(NAME);
    } catch (_) {
      return [];
    }
  }

  get(/** @type {string} */ symbol) {
    return this.items().find((r) => r.id === symbol) || null;
  }

  /** Which stocks are due: never calibrated, or last done more than a week ago. Oldest first. */
  dueList() {
    const now = this.now();
    const have = new Map(this.items().map((r) => [r.id, r]));
    const list = [...new Set((this.symbols ? this.symbols() : []) || [])].filter((s) => typeof s === "string" && /^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s));
    return list
      .map((s) => ({ symbol: s, doneAt: have.get(s) ? Date.parse(have.get(s).doneAt || 0) || 0 : 0 }))
      .filter((x) => now - x.doneAt > WEEK)
      .sort((a, b) => a.doneAt - b.doneAt)
      .map((x) => x.symbol);
  }

  status() {
    const idx = this._index();
    const items = this.items();
    return { running: this.running(), progress: this._progress, lastAt: idx.lastAt, due: this.dueList().length, stocks: items.length, accepted: items.filter((r) => r.verdict && r.verdict.accepted).length, runs: (idx.runs || []).slice(-5) };
  }

  /** A blended profile for stocks with too little history of their own (profile.blend needs five calibrated ones). */
  marketProfile() {
    const now = this.now();
    if (this._market && now - this._market.at < 3600000) return this._market.profile;
    const good = this.items().map((r) => r.profile).filter((p) => p && p.quality === "calibrated");
    const profile = good.length >= 5 ? P.blend(good) : null;
    this._market = { at: now, profile };
    return profile;
  }

  /**
   * Calibrates what is due, one stock at a time, until the list or the time budget ends.
   * @param o - { max (stocks), budgetMs, symbols (only these), trigger }
   */
  run(/** @type {{ max?: number, budgetMs?: number, symbols?: string[] | null, trigger?: string }} */ { max = Infinity, budgetMs = 20 * 60000, symbols = null, trigger = "itself" } = {}) {
    if (this._running) return this._running;
    this._running = this._run({ max, budgetMs, symbols, trigger }).finally(() => {
      this._running = null;
      this._progress = null;
    });
    return this._running;
  }

  async _run(/** @type {{ max: number, budgetMs: number, symbols: string[] | null, trigger: string }} */ { max, budgetMs, symbols, trigger }) {
    const started = Date.now();
    const list = (symbols && symbols.length ? symbols : this.dueList()).slice(0, max);
    const done = [];
    const pause = () => new Promise((r) => setImmediate(r));
    for (let i = 0; i < list.length; i++) {
      if (Date.now() - started > budgetMs) break;
      const symbol = list[i];
      this._progress = { symbol, done: i, total: list.length };
      try {
        const bars = (await this.history(symbol)) || [];
        const res = await O.walkForward(bars, { symbol, minutes: this.minutes, pause, ...this.options });
        const rec = { id: symbol, symbol, v: res.v, doneAt: new Date(this.now()).toISOString(), at: res.at ? new Date(res.at).toISOString() : null, bars: bars.length, sessions: res.sessions, windows: res.windows, params: res.params, tuned: res.tuned, verdict: res.verdict, oos: res.oos, defaultVsBaseline: res.defaultVsBaseline || null, picks: (res.picks || []).slice(-12), profile: res.profile };
        this.docs.putItems(NAME, [rec]);
        done.push({ symbol, accepted: Boolean(res.verdict && res.verdict.accepted), sessions: res.sessions });
      } catch (err) {
        this.log.error(`[risk guardian] calibration of ${symbol} failed:`, err && err.message ? err.message : err);
        done.push({ symbol, accepted: false, error: err && err.message ? String(err.message).slice(0, 200) : "failed" });
      }
      await pause();
    }
    this._market = null;
    const idx = this._index();
    const run = { at: new Date(this.now()).toISOString(), trigger, stocks: done.length, accepted: done.filter((d) => d.accepted).length, left: Math.max(0, list.length - done.length), ms: Date.now() - started };
    try {
      this.docs.write(INDEX, { lastAt: run.at, runs: [...(idx.runs || []), run].slice(-30) });
    } catch (_) {
      /* the per-stock records are what matter */
    }
    return { ...run, done };
  }

  /** The final table: per stock and overall, the adaptive trail beside the plain one, out of sample. */
  report() {
    const items = this.items();
    const r = O.report(items);
    return { ...r, at: this._index().lastAt, note: "Out-of-sample, after charges and slippage, on entries made by one fixed breakout rule so that only the trail differs. The past does not promise the future.", thin: items.filter((x) => !x.oos).map((x) => ({ symbol: x.symbol, sessions: x.sessions, reasons: x.verdict ? x.verdict.reasons : [] })) };
  }
}

module.exports = { Calibrator, NAME, INDEX, WEEK };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {{ docs: FileDocs, history: (symbol: string) => Promise<import("./math").Bar[] | null>, symbols: () => string[], now?: () => number, log?: Log, minutes?: number, options?: Record<string, unknown> }} ConstructorArgs */
