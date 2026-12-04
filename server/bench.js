"use strict";
// The bench's runner (phase 3, 4 December 2026): every engine that makes intraday trade calls, traded under ONE set of rules
// on the year of NIFTY 100 5-minute bars the paper robot already keeps (robot/history.js), so their records can be compared
// at last. The arithmetic, the rules and the verdict words are in market/bench.js.
//
//   WHEN   once a day outside market hours, as one of the automation supervisor's duties (app.js), and on request.
//          It reads only the stored bars: no Zerodha request, no AI, no order.
//   HOW    two passes over the stocks, one at a time, yielding between them so the server stays responsive: the first
//          builds the market's move (Stocks of the Day reads it), the second trades every engine and its coin.
//          Only whole sessions are used (a session still being written today is left out).
//   KEEPS  one record, market/bench.json: the rules, the period, and each engine's figures and verdict. No trade list.
//   DAILY  (4 Dec 2026) the next-day, week and month forecasts (market/dailyfc.js), fitted on the earlier 70% of sessions and
//          scored on the latest 30% against a random walk; the record keeps the figures and a small model for today's calls.
//   LEVELS (4 Dec 2026) the level map (market/levelmap.js): every standard kind of support and resistance, tested against
//          its mirror price; and the day's high and low (market/rangefc.js): the volatility estimators of the literature
//          scored against the average-range rule. Both keep their figures in the same record (`levels`, `range`).
//   TREND  (4 Dec 2026) the trend ahead (market/trendfc.js, "trend-v1"): published trend, momentum, change-point and
//          market-state methods, fitted and scored walk-forward on the LONG daily history (up to ten years of saved daily
//          bars per stock, server/longhistory.js), against the usual drift and beside daily-v1 and daily-v2 (`trend`).
//   ALSO   (step 3.2) the forecast bench: every forecasting engine's live calls, kept and checked by the engine itself,
//          scored again with one set of definitions (market/forecastbench.js), in the same record under `forecasts`.

const B = require("./market/bench");
const FB = require("./market/forecastbench");
const DF = require("./market/dailyfc");
const DF2 = require("./market/dailyfc2");
const DP = require("./market/daypicks");
const LM = require("./market/levelmap");
const RF = require("./market/rangefc");
const TF = require("./market/trendfc");
const { sessions: wholeSessions } = require("./robot/history");
const { costOf } = require("./setuplab");

const DOC = "market/bench.json";
const IST = 5.5 * 3600 * 1000;
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const pause = () => new Promise((r) => setImmediate(r));

class BenchError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class Bench {
  /**
   * @param history   () → the robot's HistoryStore (bars(symbol), status()) or null
   * @param universe  () → the symbols to measure (the NIFTY 100)
   * @param long      (symbol) → the stock's saved long daily bars [{ date, o, h, l, c, v }] or null (the trend layer); optional
   * @param longAt    () → when the long history was last filled (ms) or null; optional
   */
  constructor({ docs, history, universe, long = null, longAt = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.history = history;
    this.universe = universe;
    this.long = long;
    this.longAt = longAt;
    this.now = now;
    this.log = log;
    this.job = null; // { at, trigger, pass, total, done, current, error, finishedAt }
  }

  _store() {
    try {
      return typeof this.history === "function" ? this.history() : null;
    } catch (_) {
      return null;
    }
  }

  running() {
    return Boolean(this.job && !this.job.finishedAt);
  }

  /** Stored bars to measure? (The robot's history fills itself from Zerodha each evening.) */
  hasData() {
    const h = this._store();
    if (!h) return false;
    try {
      const st = h.status();
      return Boolean(st && st.stocks > 0 && !st.running); // not while the history is being downloaded
    } catch (_) {
      return false;
    }
  }

  /** Any checked forecast kept by an engine? */
  hasForecasts() {
    if (!this.docs || typeof this.docs.items !== "function") return false;
    return FB.SOURCES.some((src) => {
      try {
        return (this.docs.items(src.collection) || []).length > 0;
      } catch (_) {
        return false;
      }
    });
  }

  /** Is the bench older than the last finished session? For the supervisor. */
  behind(lastSession) {
    if (this.running()) return false;
    const h = this._store();
    try {
      if (h && h.status().running) return false; // not while the history is being downloaded
    } catch (_) {
      /* read below */
    }
    const last = this.docs.read(DOC, null);
    const stale = !last || !last.at || last.version !== B.VERSION || !last.forecasts || !last.levels || !last.trend || istDate(Date.parse(last.at)) < lastSession;
    if (stale) return this.hasData() || this.hasForecasts();
    // the long daily history was filled after the last run, which had none to read: measure the trend layer now
    let filled = null;
    try {
      filled = typeof this.longAt === "function" ? this.longAt() : null;
    } catch (_) {
      filled = null;
    }
    return Boolean(!last.trend.available && filled && filled > Date.parse(last.at));
  }

  /** The saved bench, or { available: false }. */
  view() {
    const d = this.docs ? this.docs.read(DOC, null) : null;
    const job = this.job ? { ...this.job } : null;
    if (!d) return { available: false, running: this.running(), job, rules: B.RULES, reason: "Not measured yet: the bench runs by itself once a day outside market hours, from the stored year of NIFTY 100 5-minute bars." };
    return { available: true, ...d, running: this.running(), job };
  }

  /** Run now (one run at a time). Resolves with the record. */
  run({ trigger = "itself" } = {}) {
    if (this.running()) throw new BenchError("The bench is already running.", "busy", 409);
    const h = this._store(); // without it, only the forecast bench runs
    const uni = (this.universe() || []).slice(0, 120);
    this.job = { at: new Date(this.now()).toISOString(), trigger, pass: 1, total: uni.length, done: 0, current: "", error: "", finishedAt: null };
    return this._run(h, uni)
      .catch((err) => {
        this.job.error = err && err.message ? err.message : String(err);
        this.log.error(`[bench] ${this.job.error}`);
        throw err;
      })
      .finally(() => {
        this.job.finishedAt = new Date(this.now()).toISOString();
      });
  }

  /** A stock's whole sessions, oldest first. */
  _bars(h, symbol) {
    const all = h.bars(symbol) || [];
    const keep = wholeSessions(all);
    const out = [];
    for (const d of [...keep.keys()].sort()) out.push(...keep.get(d));
    return out;
  }

  async _run(h, uni) {
    const names = uni; // the trend layer reads the saved daily bars, with or without the 5-minute history
    if (!h) uni = [];
    const proxy = new Map();
    for (const symbol of uni) {
      this.job.current = symbol;
      const bars = this._bars(h, symbol);
      if (bars.length >= 200) DP.addToMarket(proxy, DP.analyse(bars));
      this.job.done += 1;
      await pause();
    }
    this.job.pass = 2;
    this.job.done = 0;
    const accs = {};
    const tally = new Map(); // the ensemble's evidence: engine × regime × month, over every stock
    const comps = new Map(); // symbol → the ensemble's slim signal list, kept from pass 2 for pass 3
    const daily = []; // next day / week / month (dailyfc): one bar per session for each stock
    const levAcc = LM.newAcc(); // the level map: every kind of level beside its mirror price
    const ranges = []; // the day's high and low: one row per session for each stock, with its realized variance
    let stocks = 0;
    for (const symbol of uni) {
      this.job.current = symbol;
      const bars = this._bars(h, symbol);
      if (bars.length >= 200) {
        // every engine's signals worked out once and shared by the three passes (4 Dec 2026)
        const prep = B.prepare(bars, proxy);
        B.benchStock(accs, symbol, bars, { proxy, cost: costOf, prep });
        B.tallyStock(tally, symbol, bars, { proxy, cost: costOf, prep });
        comps.set(symbol, prep.comp);
        daily.push({ symbol, days: DF.dailyOf(bars) });
        const ses = LM.sessionsOf(bars);
        LM.benchStock(levAcc, symbol, null, { sessions: ses });
        ranges.push({ symbol, days: RF.seriesOf(ses) });
        stocks += 1;
      }
      this.job.done += 1;
      await pause();
    }
    // the regime ensemble (walk-forward): each call is followed only where earlier months, pooled over every stock, made money
    this.job.pass = 3;
    this.job.done = 0;
    const follow = B.stackWeights(tally);
    const score = B.stackScores(tally); // ensemble v2's shrunk weights (4 Dec 2026)
    for (const symbol of uni) {
      this.job.current = symbol;
      const bars = this._bars(h, symbol);
      if (bars.length >= 200) {
        B.benchStack(accs, symbol, bars, { proxy, cost: costOf, follow, comp: comps.get(symbol) || null });
        B.benchStack2(accs, symbol, bars, { proxy, cost: costOf, score, comp: comps.get(symbol) || null });
      }
      comps.delete(symbol);
      this.job.done += 1;
      await pause();
    }
    const rep = B.report(accs);
    this.job.current = "next day, week and month";
    await pause();
    const dailyRep = DF.bench(daily);
    await pause();
    const daily2Rep = DF2.bench(daily); // daily-v2 beside v1, scored on the same forecasts (4 Dec 2026)
    this.job.current = "levels, and the day's high and low";
    await pause();
    const levels = LM.report(levAcc);
    await pause();
    const range = RF.bench(ranges);
    // the trend ahead: fitted and scored on the saved long daily bars (read from disk; nothing is asked of Zerodha here)
    this.job.current = "the trend ahead";
    await pause();
    const longs = [];
    if (typeof this.long === "function") {
      for (const symbol of names) {
        let days = null;
        try {
          days = this.long(symbol);
        } catch (_) {
          days = null;
        }
        if (days && days.length) longs.push({ symbol, days });
        if (longs.length % 10 === 9) await pause();
      }
    }
    let trend;
    try {
      trend = longs.length ? await TF.bench(longs, { pause }) : { version: TF.VERSION, available: false, reason: "No long daily history saved yet.", rows: [] };
    } catch (err) {
      this.log.error(`[bench] trend: ${err && err.message ? err.message : err}`);
      trend = { version: TF.VERSION, available: false, reason: "The trend layer could not be measured on this run.", rows: [] };
    }
    if (!trend.available) trend.reason = `${trend.reason} The long daily history fills itself from Zerodha once a day outside market hours.`;
    this.job.pass = 4;
    this.job.current = "the forecasts";
    await pause();
    const forecasts = FB.report(FB.collect((name) => (typeof this.docs.items === "function" ? this.docs.items(name) : [])));
    const rec = { at: new Date(this.now()).toISOString(), trigger: this.job.trigger, universe: "NIFTY 100 (today's members: stocks that left the index are not in the history)", stocks, ...rep, daily: dailyRep, daily2: daily2Rep, levels, range, trend, forecasts };
    this.docs.write(DOC, rec);
    this.log.log(`[bench] ${rep.rows.length} trading engines over ${rep.sessions} sessions of ${stocks} stocks; ${forecasts.rows.length} forecasts over ${forecasts.sessions} sessions`);
    return rec;
  }
}

module.exports = { Bench, BenchError, DOC };
