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
//          On the server the run is made in a process of its own (30 Dec 2026, server/bench-job.js): even with a pause between
//          the steps, one step held every page and price for up to several seconds.
//   KEEPS  one record, market/bench.json: the rules, the period, and each engine's figures and verdict. No trade list.
//   DAILY  (4 Dec 2026) the next-day, week and month forecasts (market/dailyfc.js), fitted on the earlier 70% of sessions and
//          scored on the latest 30% against a random walk; the record keeps the figures and a small model for today's calls.
//   LEVELS (4 Dec 2026) the level map (market/levelmap.js): every standard kind of support and resistance, tested against
//          its mirror price; and the day's high and low (market/rangefc.js): the volatility estimators of the literature
//          scored against the average-range rule. Both keep their figures in the same record (`levels`, `range`).
//   TREND  (4 Dec 2026) the trend ahead (market/trendfc.js, "trend-v1"): published trend, momentum, change-point and
//          market-state methods, fitted and scored walk-forward on the LONG daily history (up to ten years of saved daily
//          bars per stock, server/longhistory.js), against the usual drift and beside daily-v1 and daily-v2 (`trend`).
//   SHOTS  (28 Dec 2026) the sniper's odds, their calibration and the replayed exits (server/shotbench.js), kept in a small
//          record of their own, market/shots.json. Slippage is the desk's own measured figure once it has one.
//   ALSO   (step 3.2) the forecast bench: every forecasting engine's live calls, kept and checked by the engine itself,
//          scored again with one set of definitions (market/forecastbench.js), in the same record under `forecasts`.

const B = require("./market/bench");
const A = require("./market/asof");
const FB = require("./market/forecastbench");
const { sectorOf } = require("./market/sectors");
const DF = require("./market/dailyfc");
const DF2 = require("./market/dailyfc2");
const DP = require("./market/daypicks");
const LM = require("./market/levelmap");
const RF = require("./market/rangefc");
const RACE = require("./market/race"); // 29 Dec 2026: target or stop first, and the grade that learns
const GL = require("./market/gradelearn");
const CP = require("./market/callproof"); // 29 Dec 2026: what the Desk's own live call is worth
const SURE = require("./market/sure"); // 2 Jan 2027: what is said at 95 in 100, checked nightly
const ACC = require("./market/accuracy"); // 2 Jan 2027: the same trades by time of day, market, liquidity and sector, and session by session
const WALL = require("./market/wall"); // 28 Dec 2026: the 99% range, checked nightly
const TF = require("./market/trendfc");
const { sessions: wholeSessions } = require("./robot/history");
const { levelled } = require("./robot/rescale");
const { costOf } = require("./setuplab");
const SB = require("./shotbench");

const DAYS = "market/forecast-days.json"; // each forecast's sums of a day, kept when its calls are deleted (market/forecastbench.js keepDays)
const DOC = "market/bench.json";
const IST = 5.5 * 3600 * 1000;
const { istDate } = require("./figures");
const pause = () => new Promise((r) => setImmediate(r));

/**
 * The groups a stock is counted in for "how often the band held" (forecastbench bandBy): its sector, and the third of the studied
 * stocks it falls in by what it trades in a day. A stock with no stored bars has a sector only.
 */
function groupsOf(/** @type {Map<string, number>} */ turnover) {
  const sorted = [...turnover.values()].filter((v) => v > 0).sort((a, b) => a - b);
  const lo = sorted.length >= 9 ? sorted[Math.floor(sorted.length / 3)] : null;
  const hi = sorted.length >= 9 ? sorted[Math.floor((sorted.length * 2) / 3)] : null;
  return (/** @type {string} */ symbol) => {
    const out = [{ kind: "sector", id: sectorOf(symbol) }];
    const v = turnover.get(symbol);
    if (lo !== null && hi !== null && v && v > 0) out.push({ kind: "liquidity", id: v < lo ? "Least traded third" : v < hi ? "Middle third" : "Most traded third" });
    return out;
  };
}

class BenchError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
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
  constructor(/** @type {ConstructorArgs} */ { docs, history, universe, long = null, longAt = null, wide = null, wideSymbols = null, now = () => Date.now(), log = console }) {
    // 8 Dec 2026 (additive): the NIFTY 500 daily bars (wide(symbol) → days like long's; wideSymbols() → the 500), optional
    this.wide = wide;
    this.wideSymbols = wideSymbols;
    this.docs = docs;
    this.history = history;
    this.universe = universe;
    this.long = long;
    this.longAt = longAt;
    this.now = now;
    this.log = log;
    this.where = process.platform === "win32" ? "this PC's own history" : "the server's stored history";
    /** @type {{ plain: () => unknown, refresh: () => Promise<unknown> } | null} */
    this.members = null; // server/members.js: which stocks count on which day
    /** @type {unknown} */
    this.who = null; // the same as plain data, in the bench's own process
    /** @type {((bench: Bench, h: HistoryStore | null, uni: string[]) => Promise<any>) | null} */
    this.apart = null; // server/bench-job.js runApart: (bench, history, stocks) → the record, made in another process; null = here
    /** @type {InstanceType<typeof import("./gradelab").GradeLab> | null} */
    this.lab = null; // server/gradelab.js: learns from the replayed trades, once a run
    /** @type {((record: any) => void) | null} */
    this.onShots = null; // (record) → void, after the odds are measured again
    /** @type {Job | null} */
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

  /** A record made before the accuracy report (2 Jan 2027), or by an older one: measured once more, at a quiet hour, so the System health page has its figures. */
  lacks() {
    const last = this.docs.read(DOC, null);
    return Boolean(last && last.at && (!last.accuracy || (last.accuracy.version || 1) < ACC.VERSION) && this.hasData());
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

  /** The newest session that nine stocks in ten hold (robot/history.js fullTo), or "" when the store does not say. */
  _held() {
    try {
      return /** @type {HistoryStore} */ (this._store()).status().fullTo || "";
    } catch (_) {
      return "";
    }
  }

  /** Is the bench older than the last finished session, or than the bars stored? For the supervisor. */
  behind(/** @type {string} */ lastSession) {
    if (this.running()) return false;
    const h = this._store();
    try {
      if (h && h.status().running) return false; // not while the history is being downloaded
    } catch (_) {
      /* read below */
    }
    const last = this.docs.read(DOC, null);
    // 31 Dec 2026: also when bars came after it: run at 3:35 PM, ten minutes before the day's bars are downloaded, it measured up to
    // yesterday and counted as today's, every day; the 99% range and the next day's figures were a session old
    const held = this._held();
    const stale = !last || !last.at || last.version !== B.VERSION || !last.forecasts || !last.levels || !last.trend || istDate(Date.parse(last.at)) < lastSession || (held && (last.held || last.to || "") < held);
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

  /**
   * The saved bench, or { available: false }.
   * @returns {ViewResult}
   */
  view() {
    const d = this.docs ? this.docs.read(DOC, null) : null;
    const job = this.job ? { ...this.job } : null;
    if (!d) return { available: false, running: this.running(), job, rules: B.RULES, reason: "Not measured yet: the bench runs by itself once a day outside market hours, from the stored year of NIFTY 100 5-minute bars." };
    return { available: true, ...d, ...(this.lab ? { learned: this.lab.view() } : {}), running: this.running(), job };
  }

  /** Run now (one run at a time). Resolves with the record. */
  run(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this.running()) throw new BenchError("The bench is already running.", "busy", 409);
    const h = this._store(); // without it, only the forecast bench runs
    this.heldAt = this._held();
    const uni = (this.universe() || []).slice(0, 120);
    this.job = { at: new Date(this.now()).toISOString(), trigger, pass: 1, total: uni.length, done: 0, current: "", error: "", finishedAt: null };
    return (typeof this.apart === "function" ? this.apart(this, h, uni) : this._run(h, uni))
      .catch((/** @type {Error} */ err) => {
        /** @type {Job} */ (this.job).error = err && err.message ? err.message : String(err);
        this.log.error(`[bench] ${/** @type {Job} */ (this.job).error}`);
        throw err;
      })
      .finally(() => {
        /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
      });
  }

  /** A stock's whole sessions, oldest first. */
  _bars(/** @type {HistoryStore} */ h, /** @type {string} */ symbol) {
    const all = levelled(h.bars(symbol) || []); // no average or trend runs across a jump nothing explains
    const keep = wholeSessions(all);
    /** @type {Bar[]} */ const out = [];
    for (const d of [...keep.keys()].sort()) out.push(.../** @type {Bar[]} */ (keep.get(d)));
    return out;
  }

  /** The sniper's odds and exits, measured on the same stored bars; a fault here costs only this record. */
  async _shots(/** @type {HistoryStore | null} */ h, /** @type {string[]} */ uni) {
    if (!h || !uni.length) return null;
    try {
      const view = this._view();
      const slip = this.docs.read("trading/slippage.json", null);
      const rec = await SB.measure({
        symbols: uni,
        bars: (/** @type {string} */ s) => h.bars(s),
        slipPct: slip && slip.slipPct > 0 ? slip.slipPct : undefined,
        now: this.now(),
        where: this.where,
        member: view ? (/** @type {string} */ s, /** @type {string} */ date) => view.member(s, date) : null,
        step: (/** @type {string} */ t) => {
          /** @type {Job} */ (this.job).current = t;
        },
        pause,
      });
      if (!rec.available) return null;
      this.docs.write(SB.DOC, rec);
      for (const line of SB.sayShots(rec).slice(0, 4)) this.log.log(`[bench] ${line}`);
      if (typeof this.onShots === "function") this.onShots(rec);
      return rec;
    } catch (err) {
      this.log.error(`[bench] the sniper's odds: ${err && err.message ? err.message : err}`);
      return null;
    }
  }

  /** Which stocks count on which day (server/members.js, or what the server handed over), or null. */
  _view() {
    try {
      const plain = this.who || (this.members ? this.members.plain() : null);
      return plain ? A.asOf(/** @type {Parameters<typeof A.asOf>[0]} */ (plain)) : null;
    } catch (_) {
      return null;
    }
  }

  async _run(/** @type {HistoryStore | null} */ h, /** @type {string[]} */ uni) {
    const view = this._view();
    const names = uni; // the trend layer reads the saved daily bars, with or without the 5-minute history
    if (!h) uni = [];
    /** @type {Map<string, Proxy>} */ const proxy = new Map();
    /** @type {Map<string, number[]>} */ const wild = new Map(); // how wild the whole market was each day
    /** @type {Map<string, number>} */ const turnover = new Map();
    for (const symbol of uni) {
      /** @type {Job} */ (this.job).current = symbol;
      const bars = this._bars(/** @type {HistoryStore} */ (h), symbol); // no stocks without a store
      if (bars.length >= 200) {
        DP.addToMarket(proxy, DP.analyse(bars));
        RACE.addWild(wild, LM.sessionsOf(bars));
        // 1 Jan 2027: what the stock trades in a day (rupees, its last 20 sessions), for the band's count by liquidity
        const last = bars.slice(-1500);
        let rupees = 0;
        for (const b of last) rupees += Number(b.c) * Number(b.v) || 0;
        turnover.set(symbol, rupees / Math.max(1, last.length / 75)); // whole sessions of 75 five-minute bars
      }
      /** @type {Job} */ (this.job).done += 1;
      await pause();
    }
    /** @type {Job} */ (this.job).pass = 2;
    /** @type {Job} */ (this.job).done = 0;
    const accs = {};
    /** @type {Map<string, { n: number, sum: number }>} */ const tally = new Map(); // the ensemble's evidence: engine × regime × month, over every stock
    /** @type {Map<string, unknown>} */ const comps = new Map(); // symbol → the ensemble's slim signal list, kept from pass 2 for pass 3
    /** @type {{ symbol: string, days: Day[] }[]} */ const daily = []; // next day / week / month (dailyfc): one bar per session for each stock
    const levAcc = LM.newAcc(); // the level map: every kind of level beside its mirror price
    /** @type {{ symbol: string, days: Day[] }[]} */ const ranges = []; // the day's high and low: one row per session for each stock, with its realized variance
    /** @type {Map<string, { rel: number[], x: number[][], sides: number[] }>} */ const wallAcc = new Map();
    /** @type {import("./market/sure").Acc} */ const sureAcc = new Map();
    /** @type {Map<string, { n: number, w: number[], l: number[] }>} */ const raceAcc = new Map();
    // the live call, replayed on the sessions not counted yet: twenty on the first evening, then up to eight until sixty are in
    const before = (this.docs ? this.docs.read(DOC, null) : null) || {};
    const callDays = { ...((before.calls && before.calls.rule === CP.RULE && before.calls.days) || {}) };
    let wanted = null;
    /** @type {Record<string, number[]>} */ const fresh = {};
    /** @type {Row3[]} */ const rows = []; // every set-up trade with what was known at its moment
    const marketAt = (/** @type {string} */ date, /** @type {number} */ min) => {
      const x = proxy.get(`${date}|${Math.floor((min - 555) / 5)}`);
      return x && x.n >= 20 ? x.fromOpen / x.n : null;
    };
    let stocks = 0;
    /** @type {Record<string, import("./market/accuracy").Acc>} */ const acAcc = { setups: ACC.newAcc(), daypicks: ACC.newAcc() };
    const groups = groupsOf(turnover);
    /** @type {number[]} */ const usual = []; // each stock's usual day range, % of its price
    for (const symbol of uni) {
      /** @type {Job} */ (this.job).current = symbol;
      const bars = this._bars(/** @type {HistoryStore} */ (h), symbol); // no stocks without a store
      if (bars.length >= 200) {
        // every engine's signals worked out once and shared by the three passes (4 Dec 2026)
        const prep = B.prepare(bars, proxy, /** @type {Parameters<typeof B.prepare>[2]} */ ({ member: view ? (/** @type {string} */ date) => /** @type {NonNullable<typeof view>} */ (view).member(symbol, date) : null }));
        const g = Object.fromEntries(groups(symbol).map((x) => [x.kind, x.id]));
        const of = { sector: String(g.sector || "Not known"), liquidity: g.liquidity || "", marketAt };
        B.benchStock(accs, symbol, bars, { proxy, cost: costOf, prep, onTrades: (id, trades) => void (acAcc[id] && ACC.add(acAcc[id], /** @type {import("./market/accuracy").Trade[]} */ (trades), of)) });
        B.tallyStock(tally, symbol, bars, { proxy, cost: costOf, prep });
        comps.set(symbol, prep.comp);
        daily.push({ symbol, days: DF.dailyOf(bars) });
        const ses = LM.sessionsOf(bars);
        LM.benchStock(levAcc, symbol, null, { sessions: ses });
        const month = ses.slice(-20);
        if (month.length) usual.push(month.reduce((a, d) => a + ((d.h - d.l) / d.c) * 100, 0) / month.length);
        ranges.push({ symbol, days: RF.seriesOf(ses) });
        WALL.tally(wallAcc, ses);
        await pause();
        SURE.tally(sureAcc, ses);
        if (this.lab) {
          await pause();
          RACE.tally(raceAcc, ses, wild);
          for (const r of GL.rowsOf(symbol, bars, ses, { cost: costOf, market: marketAt, wild, table: this.lab.table() })) rows.push(r);
        }
        if (!wanted) wanted = new Set(CP.missing(callDays, ses.map((d) => d.date), Object.keys(callDays).length ? 8 : 20));
        const base = wanted.size ? CP.baseOf(ses) : null;
        for (let k = 0; k < ses.length; k += 1) {
          if (!wanted.has(ses[k].date)) continue;
          fresh[ses[k].date] = CP.add(fresh[ses[k].date], CP.callsOf(ses, k, { cost: costOf, base: /** @type {NonNullable<typeof base>} */ (base), symbol }));
          await pause();
        }
        stocks += 1;
      }
      /** @type {Job} */ (this.job).done += 1;
      await pause();
    }
    Object.assign(callDays, fresh);
    /** @type {{ rule: string, days: Record<string, number[]>, trust?: unknown }} */ const calls = { rule: CP.RULE, days: Object.fromEntries(Object.entries(callDays).sort(([a], [z]) => (a < z ? -1 : 1)).slice(-CP.KEEP)) };
    calls.trust = CP.trustOf(calls.days);
    // the regime ensemble (walk-forward): each call is followed only where earlier months, pooled over every stock, made money
    /** @type {Job} */ (this.job).pass = 3;
    /** @type {Job} */ (this.job).done = 0;
    const follow = B.stackWeights(tally);
    const score = B.stackScores(tally); // ensemble v2's shrunk weights (4 Dec 2026)
    for (const symbol of uni) {
      /** @type {Job} */ (this.job).current = symbol;
      const bars = this._bars(/** @type {HistoryStore} */ (h), symbol); // no stocks without a store
      if (bars.length >= 200) {
        B.benchStack(accs, symbol, bars, /** @type {Parameters<typeof B.benchStack>[3]} */ (/** @type {unknown} */ ({ proxy, cost: costOf, follow, comp: comps.get(symbol) || null })));
        B.benchStack2(accs, symbol, bars, /** @type {Parameters<typeof B.benchStack2>[3]} */ (/** @type {unknown} */ ({ proxy, cost: costOf, score, comp: comps.get(symbol) || null })));
      }
      comps.delete(symbol);
      /** @type {Job} */ (this.job).done += 1;
      await pause();
    }
    const rep = B.report(accs);
    /** @type {Job} */ (this.job).current = "next day, week and month";
    await pause();
    const dailyRep = DF.bench(/** @type {Longs} */ (/** @type {unknown} */ (daily)));
    await pause();
    const daily2Rep = DF2.bench(/** @type {Longs2} */ (/** @type {unknown} */ (daily))); // daily-v2 beside v1, scored on the same forecasts (4 Dec 2026)
    /** @type {Job} */ (this.job).current = "levels, and the day's high and low";
    await pause();
    const levels = LM.report(levAcc);
    await pause();
    const range = RF.bench(/** @type {Parameters<typeof RF.bench>[0]} */ (/** @type {unknown} */ (ranges)));
    await pause();
    const wall = WALL.score(wallAcc);
    const sure = SURE.score(sureAcc);
    if (this.lab && rows.length) {
      try {
        /** @type {Job} */ (this.job).current = "what the grade's checks were worth";
        await pause();
        await this.lab.night({ rows: /** @type {Parameters<typeof this.lab.night>[0]["rows"]} */ (rows), race: RACE.score(raceAcc, this.lab.table()) });
        await this.lab.consult();
      } catch (err) {
        this.log.error(`[bench] the grade's learning: ${err && err.message ? err.message : err}`);
      }
    }
    // the trend ahead: fitted and scored on the saved long daily bars (read from disk; nothing is asked of Zerodha here)
    /** @type {Job} */ (this.job).current = "the trend ahead";
    await pause();
    /** @type {{ symbol: string, days: Day[] }[]} */ const longs = [];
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
      trend = longs.length ? await TF.bench(/** @type {Longs3} */ (/** @type {unknown} */ (longs)), { pause }) : { version: TF.VERSION, available: false, reason: "No long daily history saved yet.", rows: [] };
    } catch (err) {
      this.log.error(`[bench] trend: ${err && err.message ? err.message : err}`);
      trend = { version: TF.VERSION, available: false, reason: "The trend layer could not be measured on this run.", rows: [] };
    }
    if (!trend.available) trend.reason = `${trend.reason} The long daily history fills itself from Zerodha once a day outside market hours.`;
    // 8 Dec 2026 (owner: "if 10 years is not required, only take the appropriate date range"): the trend layer is measured
    // again fitted on only the last 3 and 5 years at each step (the very same scored sessions); a shorter window is published
    // when it is at least as good as all of the history, the shortest such one unless a longer is better by more than rounding
    let trendAll = null;
    /** @type {{ used: string, why: string, tried: unknown[] }} */ let trendPick = { used: "all", why: "", tried: [] };
    if (trend.available) {
      try {
        const picked = await /** @type {Bench & Later} */ (/** @type {unknown} */ (this))._trendWindows(longs, trend);
        trendPick = picked.pick;
        if (picked.trend) {
          trendAll = trend;
          trend = picked.trend;
        }
      } catch (err) {
        this.log.error(`[bench] trend windows: ${err && err.message ? err.message : err}`);
        trendPick = { used: "all", why: "the shorter windows could not be measured on this run", tried: [] };
      }
    }
    // 8 Dec 2026 (additive): next day / week / month also fitted on the saved 10-year daily bars (and those plus the NIFTY 500's
    // daily bars), scored on the SAME latest sessions as the one-year run; a longer-history model is published to the call
    // card only when it did at least as well on every horizon. The one-year figures stay in the record either way.
    let dailyPick = { used: "year", why: "" };
    let dailyOut = dailyRep;
    let daily2Out = daily2Rep;
    try {
      /** @type {Job} */ (this.job).current = "next day, week and month on the long daily history";
      await pause();
      const picked = await /** @type {Bench & Later} */ (/** @type {unknown} */ (this))._dailyLong(longs, dailyRep, daily2Rep);
      dailyPick = picked.pick;
      if (picked.daily) dailyOut = picked.daily;
      if (picked.daily2) daily2Out = picked.daily2;
    } catch (err) {
      this.log.error(`[bench] daily on the long history: ${err && err.message ? err.message : err}`);
      dailyPick = { used: "year", why: "the long daily history could not be measured on this run" };
    }
    await this._shots(h, uni);
    /** @type {Job} */ (this.job).pass = 4;
    /** @type {Job} */ (this.job).current = "the forecasts";
    await pause();
    const kept = FB.collect((name) => (typeof this.docs.items === "function" ? this.docs.items(name) : []));
    this.docs.write(DAYS, FB.keepDays(this.docs.read(DAYS, null), kept));
    const forecasts = FB.report(kept, { groups });
    const usualPct = usual.length ? usual.sort((a, b) => a - b)[Math.floor(usual.length / 2)] : null;
    const accuracy = ACC.report(acAcc, ACC.FORECASTS.map((id) => ACC.forecastOf(id, (FB.ENGINES.find((e) => e.id === id) || { name: id }).name, kept[id], usualPct)), usualPct);
    const rec = { at: new Date(this.now()).toISOString(), trigger: /** @type {Job} */ (this.job).trigger, universe: "NIFTY 100", ...(this.heldAt ? { held: this.heldAt } : {}), ...peopled(view, accs), stocks, calls, ...rep, daily: dailyOut, daily2: daily2Out, ...(dailyOut !== dailyRep || daily2Out !== daily2Rep ? { dailyYear: dailyRep, daily2Year: daily2Rep } : {}), dailyPick, levels, range, wall, sure, trend, ...(trendAll ? { trendAll } : {}), trendPick, forecasts, accuracy };
    this.docs.write(DOC, rec);
    this.log.log(`[bench] ${rep.rows.length} trading engines over ${rep.sessions} sessions of ${stocks} stocks; ${forecasts.rows.length} forecasts over ${forecasts.sessions} sessions`);
    return rec;
  }
}

/** Which stocks the trading engines were measured on, in the words every study uses (market/asof.js). */
function peopled(/** @type {ReturnType<typeof A.asOf> | null} */ view, /** @type {Record<string, { acc: NewAccOut, coin: NewAccOut }>} */ accs) {
  /** @type {Set<string>} */ const dates = new Set();
  for (const x of Object.values(accs)) for (const d of x.acc.days.keys()) dates.add(d);
  const { membership, text } = A.said(view, [...dates]);
  return { membership, caution: `${text} The stored bars are those of today's members only.`.trim() };
}

/**
 * 8 Dec 2026: is a challenger daily bench at least as good as the one-year one on every horizon? Both were scored on the same
 * latest sessions (same cut). "At least as good": the horizons' miss skill (rmseSkill) adds up to at least as much, no
 * horizon is worse by more than rounding (0.005), no fewer horizons beat the random walk, and it reaches at least as far as
 * the one-year run. "" when it is, otherwise why not.
 */
const SKILL_SLACK = 0.005;
/** The windows of long daily history tried before the scored sessions (sessions; n null = all of it). */
const WINDOWS = [
  { id: "2y", n: 504, label: "2 years" },
  { id: "3y", n: 756, label: "3 years" },
  { id: "5y", n: 1260, label: "5 years" },
  { id: "all", n: null, label: "all of it" },
];
function notAsGood(/** @type {Year} */ cand, /** @type {Year} */ year) {
  if (!cand || !cand.available) return (cand && cand.reason) || "not measured";
  if (!year || !year.available) return ""; // nothing to beat: the one-year run had too little history
  if (/** @type {string} */ (cand.to) < /** @type {string} */ (year.to)) return `its daily bars reach ${cand.to}, before the one-year run's ${year.to}`;
  const by = new Map((cand.rows || []).map((r) => [r.h, r]));
  for (const r of year.rows || []) {
    const c = by.get(r.h);
    const a = r.model && r.model.rmseSkill;
    const b = c && c.model && c.model.rmseSkill;
    if (typeof a !== "number") continue;
    if (typeof b !== "number" || b < a - SKILL_SLACK) return `${r.name || `${r.h} days`}: miss skill ${typeof b === "number" ? b : "–"} against ${a} for the one-year model`;
  }
  const beats = (/** @type {Year} */ x) => (x.rows || []).filter((r) => r.verdict === "beats the random walk").length;
  if (beats(cand) < beats(year)) return `beats the random walk on ${beats(cand)} horizons against ${beats(year)}`;
  const sc = skillSum(cand);
  const sy = skillSum(year);
  if (sc < sy) return `its miss skill adds up to ${Math.round(sc * 1000) / 1000} against ${Math.round(sy * 1000) / 1000} for the one-year model`;
  return "";
}

/** Sum of the horizons' miss skill (also the tie-break between two challengers that both pass). */
function skillSum(/** @type {Year} */ b) {
  return (b.rows || []).reduce((a, r) => a + (r.model && typeof r.model.rmseSkill === "number" ? r.model.rmseSkill : 0), 0);
}

/** @type {Bench & Later} */ (Bench.prototype)._dailyLong = async function _dailyLong(/** @type {{ symbol: string, days: Day[] }[]} */ longs, /** @type {Year} */ year, /** @type {Year} */ year2) {
  /** @type {{ used: string, why: string, tried: TriedRow[] }} */ const pick = { used: "year", why: "", tried: [] };
  if (!longs.length || !year || !year.available || !year.trainedTo) {
    pick.why = longs.length ? "the one-year run had too little history to compare with" : "no long daily history saved yet";
    return { pick };
  }
  const cut = year.trainedTo;
  // the NIFTY 500's daily bars, for the stocks the long history does not hold (fitting only: scoring stays on the same stocks)
  /** @type {{ symbol: string, days: Day[] }[]} */ let extra = [];
  if (typeof this.wide === "function" && typeof this.wideSymbols === "function") {
    const have = new Set(longs.map((x) => x.symbol));
    /** @type {string[]} */ let syms = [];
    try {
      syms = (this.wideSymbols() || []).filter((x) => x && !have.has(x)).slice(0, 450);
    } catch (_) {
      syms = [];
    }
    for (const symbol of syms) {
      let days = null;
      try {
        days = this.wide(symbol);
      } catch (_) {
        days = null;
      }
      if (days && days.length >= 80) extra.push({ symbol, days });
      if (extra.length % 25 === 24) await pause();
    }
  }
  // 8 Dec 2026 (owner: "if 10 years is not required, only take the appropriate date range"): the long history is tried in
  // windows that end at the cut — 2, 3 and 5 years before it, and all of it — shortest first; a longer window is chosen only
  // when it scores better by more than rounding, so the shortest window that does as well wins. The NIFTY 500's extra stocks
  // are then tried once, in the window chosen. Every try is scored on the same latest sessions as the one-year run.
  const allDates = [...new Set(longs.flatMap((x) => x.days.map((d) => d.date)))].sort();
  const ci = allDates.findIndex((d) => d >= cut);
  const startOf = (/** @type {number | null} */ n) => (n && ci > n ? allDates[ci - n] : "");
  const sliceFrom = (/** @type {{ symbol: string, days: Day[] }[]} */ list, /** @type {string} */ from) => (from ? list.map((x) => ({ symbol: x.symbol, days: x.days.filter((d) => d.date >= from) })).filter((x) => x.days.length >= 80) : list);
  const span = ci >= 0 ? ci : allDates.length;
  const windows = WINDOWS.filter((w) => !w.n || span > w.n + 21); // a window the history cannot fill is the same as "all of it"
  /** @type {Shape2[]} */ const tries = windows.map((w) => ({ id: w.n ? `long-${w.id}` : "long", label: w.n ? `the last ${w.label} of the NIFTY 100's daily bars before the scored sessions` : "the 10-year daily bars of the NIFTY 100", window: w, fitOn: null }));
  let best = /** @type {Best | null} */ (null);
  const run = async (/** @type {Shape2} */ t) => {
    const from = startOf(t.window.n);
    t.from = from || allDates[0];
    const score = sliceFrom(longs, from);
    const fit = t.fitOn ? sliceFrom(t.fitOn, from) : null;
    if (score.length < 1) return;
    await pause();
    const d1 = DF.bench(/** @type {Longs} */ (/** @type {unknown} */ (score)), /** @type {Parameters<typeof DF.bench>[1]} */ (/** @type {unknown} */ ({ cut, fitOn: fit })));
    await pause();
    const d2 = DF2.bench(/** @type {Longs2} */ (/** @type {unknown} */ (score)), /** @type {Parameters<typeof DF2.bench>[1]} */ (/** @type {unknown} */ ({ cut, fitOn: fit })));
    const why1 = notAsGood(d1, year);
    const why2 = notAsGood(d2, year2);
    pick.tried.push({ id: t.id, label: t.label, from: from || allDates[0], daily: why1 || "at least as good", daily2: why2 || "at least as good", skill: Math.round(skillSum(d1) * 1000) / 1000, skill2: Math.round(skillSum(d2) * 1000) / 1000 });
    // shortest first: a later (longer or wider) try replaces only when it is better by more than rounding
    const gain = (/** @type {Year | null | undefined} */ b, /** @type {Year} */ d) => !b || skillSum(d) > skillSum(b) + SKILL_SLACK;
    if (!why1 && gain(best && best.d1, d1)) best = { ...(best || {}), d1, t1: t };
    if (!why2 && gain(best && best.d2, d2)) best = { ...(best || {}), d2, t2: t };
  };
  for (const t of tries) await run(t);
  if (extra.length) {
    const w = (best && (best.t1 || best.t2) && /** @type {Shape2} */ (best.t1 || best.t2).window) || windows[windows.length - 1];
    await run({ id: `${w.n ? `long-${w.id}` : "long"}+500`, label: `${w.n ? `the last ${w.label}` : "the 10-year daily bars"} of the NIFTY 100 and the daily bars of ${extra.length} more NIFTY 500 stocks`, window: w, fitOn: longs.concat(extra) });
  }
  /** @type {{ pick: typeof pick, daily?: unknown, daily2?: unknown }} */ const out = { pick };
  const tag = (/** @type {Year} */ b, /** @type {Shape2} */ t) => ({ ...b, source: { id: t.id, label: t.label, cut, from: t.from, window: t.window.label } });
  if (best && best.d1) out.daily = tag(best.d1, /** @type {Shape2} */ (best.t1));
  if (best && best.d2) out.daily2 = tag(best.d2, /** @type {Shape2} */ (best.t2));
  pick.used = out.daily || out.daily2 ? [out.daily ? `daily-v1: ${/** @type {Shape2} */ (/** @type {Best} */ (best).t1).id}` : "daily-v1: year", out.daily2 ? `daily-v2: ${/** @type {Shape2} */ (/** @type {Best} */ (best).t2).id}` : "daily-v2: year"].join(", ") : "year";
  pick.why = out.daily || out.daily2 ? `scored on the same sessions from ${cut}, the longer history did at least as well on every horizon` : `the longer history did not do at least as well on every horizon (scored on the same sessions from ${cut}); the one-year models stay`;
  return out;
};

/**
 * 8 Dec 2026: is a trend-v1 run on a shorter window at least as good as the run on all of the history? Both must have scored
 * the same sessions. Against the usual drift (edge.missSkill): adds up to at least as much and no horizon worse beyond
 * rounding; and no fewer horizons that beat the drift or lead the call card. "" when it is, otherwise why not.
 */
function trendNotAsGood(/** @type {Shape4} */ cand, /** @type {Shape4} */ all) {
  if (!cand || !cand.available) return (cand && cand.reason) || "not measured";
  if (!all || !all.available) return "";
  if (cand.firstScored !== all.firstScored || cand.to !== all.to) return "it scored other sessions";
  const ms = (/** @type {Row2 | undefined} */ r) => (r && r.edge && typeof r.edge.missSkill === "number" ? r.edge.missSkill : null);
  const by = new Map((cand.rows || []).map((r) => [r.h, r]));
  let sc = 0;
  let sa = 0;
  for (const r of all.rows || []) {
    const a = ms(r);
    const b = ms(by.get(r.h));
    if (a === null) continue;
    if (b === null || b < a - SKILL_SLACK) return `${r.name || `${r.h} sessions`}: miss skill ${b === null ? "–" : b} against ${a} with all of the history`;
    sc += b;
    sa += a;
  }
  if (sc < sa) return `its miss skill adds up to ${Math.round(sc * 1000) / 1000} against ${Math.round(sa * 1000) / 1000} with all of the history`;
  const count = (/** @type {Shape4} */ x, /** @type {(r: Row2) => unknown} */ f) => (x.rows || []).filter(f).length;
  const beats = (/** @type {Row2} */ r) => r.verdict === TF.BEATS;
  if (count(cand, beats) < count(all, beats)) return `beats the usual drift on ${count(cand, beats)} horizons against ${count(all, beats)}`;
  if (count(cand, (r) => r.leads) < count(all, (r) => r.leads)) return `leads ${count(cand, (r) => r.leads)} horizons against ${count(all, (r) => r.leads)}`;
  return "";
}
const trendSkill = (/** @type {Shape4} */ b) => (b.rows || []).reduce((a, r) => a + (r.edge && typeof r.edge.missSkill === "number" ? r.edge.missSkill : 0), 0);

/** The trend windows tried (sessions), shortest first. */
const TREND_WINDOWS = [
  { id: "3y", n: 756, label: "3 years" },
  { id: "5y", n: 1260, label: "5 years" },
];

/** @type {Bench & Later} */ (Bench.prototype)._trendWindows = async function _trendWindows(/** @type {{ symbol: string, days: Day[] }[]} */ longs, /** @type {BenchOut3} */ all, /** @type {{ id: string, n: number, label: string }[]} */ windows = TREND_WINDOWS) {
  /** @type {{ used: string, why: string, tried: TriedRow2[] }} */ const pick = { used: "all", why: "", tried: [] };
  // a window changes anything only when the walk-forward has more blocks than it holds: at least two steps restricted
  const K = Math.floor(((all.sessions || 0) - TF.WARM - TF.MIN_TRAIN) / TF.FOLD);
  const usable = windows.filter((w) => K - Math.max(1, Math.round(w.n / TF.FOLD)) >= 2);
  if (!usable.length) {
    pick.why = "the saved history is not much longer than the shortest window tried, so all of it is used";
    return { pick };
  }
  let best = null;
  for (const w of usable) {
    /** @type {Job} */ (this.job).current = `the trend ahead, fitted on the last ${w.label}`;
    await pause();
    const t = await TF.bench(/** @type {Longs3} */ (/** @type {unknown} */ (longs)), { pause, lookback: w.n });
    const why = trendNotAsGood(t, all);
    pick.tried.push({ id: w.id, label: w.label, result: why || "at least as good", skill: Math.round(trendSkill(t) * 1000) / 1000 });
    if (!why && (!best || trendSkill(t) > trendSkill(best.t) + SKILL_SLACK)) best = { t, w };
  }
  pick.tried.push({ id: "all", label: "all of it", result: "the yardstick", skill: Math.round(trendSkill(all) * 1000) / 1000 });
  if (!best) {
    pick.why = "no shorter window did at least as well on the same sessions; all of the history is used";
    return { pick };
  }
  pick.used = best.w.id;
  pick.why = `fitted on only the last ${best.w.label} at each step it did at least as well on the same sessions, so the shorter window is used`;
  return { pick, trend: { ...best.t, window: { id: best.w.id, label: best.w.label, sessions: best.w.n } } };
};

module.exports = { Bench, BenchError, DOC, notAsGood, WINDOWS, trendNotAsGood, groupsOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./robot/history").HistoryStore>} HistoryStore */
/** @typedef {import("./types/records").Stored} ReadCalls */
/** @typedef {import("./types/records").Stored} ReadDaily2 */
/** @typedef {import("./types/records").Stored} ReadDailyPick */
/** @typedef {import("./types/records").Stored} ReadDaily */
/** @typedef {import("./types/records").Stored} ReadForecasts */
/** @typedef {import("./types/records").Stored} ReadLevels */
/** @typedef {import("./types/records").Stored} ReadRange */
/** @typedef {import("./types/records").Stored} ReadRow2 */
/** @typedef {import("./types/records").Stored} ReadTrendPick */
/** @typedef {import("./types/records").Stored} ReadTrend */
/** @typedef {import("./types/records").Stored} ReadVersu */
/** @typedef {import("./types/records").Stored} ReadWall */
/** @typedef {import("./gradelab").ViewOut} ViewOut */
/** @typedef {import("./market/bench").HolmRowChosen} HolmRowChosen */
/** @typedef {import("./market/bench").HolmRowDrift} HolmRowDrift */
/** @typedef {import("./market/bench").HolmRowLin} HolmRowLin */
/** @typedef {import("./market/bench").HolmRowRule} HolmRowRule */
/** @typedef {import("./market/bench").HolmRowStrict} HolmRowStrict */
/** @typedef {import("./market/bench").HolmRowTrees} HolmRowTrees */
/** @typedef {import("./market/bench").HolmRowV1} HolmRowV1 */
/** @typedef {import("./market/bench").HolmRowV2} HolmRowV2 */
/** @typedef {import("./market/bench").HolmRowWeights} HolmRowWeights */
/** @typedef {import("./market/bench").NewAccOut} NewAccOut */
/** @typedef {import("./market/dailyfc").BenchOut} BenchOut */
/** @typedef {import("./market/dailyfc").CompactOut} CompactOut */
/** @typedef {import("./market/dailyfc").FiguresCalibrationRow} FiguresCalibrationRow */
/** @typedef {import("./market/dailyfc").FiguresOut} FiguresOut */
/** @typedef {import("./market/dailyfc2").BenchOut} BenchOut2 */
/** @typedef {import("./market/dailyfc2").CompactOut} CompactOut2 */
/** @typedef {import("./market/trendfc").BenchOut} BenchOut3 */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ docs: FileDocs, history: () => HistoryStore, universe: () => string[] | null, long?: ((symbol: string) => Day[] | null) | null, longAt?: (() => number | null) | null, wide?: ((symbol: string) => Day[] | null) | null, wideSymbols?: (() => string[] | null) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ available?: boolean, reason?: string, to?: string, trainedTo?: string, rows?: any[] }} Year */
/** @typedef {{ id?: string, h: number, name: string, k?: number, model: Model, walk?: FiguresOut, verdict: string, why?: string, strict?: HolmRowStrict, lambda?: number | null, weights?: HolmRowWeights, v1?: HolmRowV1, leads?: boolean, lead?: string }} Row */
/** @typedef {{ n?: number, leaning?: number, hitPct?: number | null, t?: number | null, tSample?: number, maePct?: number, rmsePct?: number, rmseSkill: number, band68Pct?: number, band90Pct?: number, brier?: number, brierSkill?: number, calibration?: FiguresCalibrationRow[] }} Model */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v?: number, t?: number, last?: number, rv?: number, n?: number }} Day */
/** @typedef {{ id: string, label: string, window: { id: string, n: number | null, label: string }, fitOn: { symbol: string, days: Day[] }[] | null, from?: string }} Shape2 */
/** @typedef {{ available?: boolean, reason?: string, firstScored?: string, to?: string, rows?: any[] }} Shape4 */
/** @typedef {{ h: number, name?: string, edge?: { missSkill?: unknown } | null, verdict?: string, leads?: boolean }} Row2 */
/** @typedef {{ r15: number, n15: number, fromOpen: number, n: number }} Proxy */
/** @typedef {{ date: string, id: string, side: string, min: number | null, net: number | null, hit: number | null, said: number | null, mkt: number | null, daily: number | null, pace: number | null, used: number | null, gap: number | null, own: number | null, vwap: number | null, width: number | null, range: number | null }} Row3 */
/** @typedef {{ id: string, label: string, from: string, daily: string, daily2: string, skill: number, skill2: number }} TriedRow */
/** @typedef {{ d2?: Year, t2?: Shape2, d1?: Year, t1?: Shape2 }} Best */
/** @typedef {{ id: string, label: string, result: string, skill: number }} TriedRow2 */
/** @typedef {{ available: boolean, running: boolean, job: Job | null, accuracy?: ReturnType<typeof import("./market/accuracy").report>, rules?: Rules, reason?: string, at?: string, trigger?: string, universe?: string, membership?: string, caution?: string, stocks?: number, calls?: ReadCalls, version?: number, sessions?: number, from?: string | null, to?: string | null, cut?: string | null, rows?: ReadRow2[], versus?: ReadVersu[], daily?: ReadDaily, daily2?: ReadDaily2, dailyPick?: ReadDailyPick, levels?: ReadLevels, range?: ReadRange, sure?: ReturnType<typeof import("./market/sure").score>, wall?: ReadWall, trend?: ReadTrend, trendPick?: ReadTrendPick, forecasts?: ReadForecasts, learned?: ViewOut }} ViewResult */
/** @typedef {{ at: string, trigger: string, pass: number, total: number, done: number, current: string, error: string, finishedAt: string | null }} Job */
/** @typedef {{ version: number, fill: string, slipPct: number, notional: number, exit: string, costs: string, split: number, falseR: number, pass: Pass, seeds: number }} Rules */
/** @typedef {{ trades: number, sessions: number, t: number, overCoin: number }} Pass */
/** @typedef {Parameters<typeof DF.bench>[0]} Longs */
/** @typedef {Parameters<typeof DF2.bench>[0]} Longs2 */
/** @typedef {Parameters<typeof TF.bench>[0]} Longs3 */
/** @typedef {{ _dailyLong: (longs: { symbol: string, days: Day[] }[], year: Year, year2: Year) => Promise<{ pick: { used: string, why: string, tried: TriedRow[] }, daily?: any, daily2?: any }>, _trendWindows: (longs: { symbol: string, days: Day[] }[], all: any, windows?: { id: string, n: number, label: string }[]) => Promise<{ pick: { used: string, why: string, tried: unknown[] }, trend?: any }> }} Later the two methods added to the class further down */
