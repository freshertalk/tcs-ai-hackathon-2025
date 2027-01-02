"use strict";
// The 15-minute forecast service: it learns how prices move over the next 5 to 30 minutes from every stored session of
// every NIFTY 100 stock, forecasts the price, the high and the low for the stock on the Desk, scores every forecast
// against what happened, and learns again each evening. The arithmetic is in server/market/horizon.js; this keeps it.
//
//   HISTORY   the NIFTY 100's 5-minute bars of the last year, already kept in the database by the paper robot
//             (collection robot_history). The first training reads all of them once: about a million examples, the
//             newest quarter held back to measure the model out of sample.
//   EVERY DAY after the close (3:40 PM), once the day's bars are in: the whole day of every NIFTY 100 stock is first
//             FORECAST with the model as it was that morning and scored (a fresh out-of-sample test on about 7,000
//             examples a day, all stocks), then ADDED to the model's sums and the weights are solved again. The
//             accuracy of each day is kept (collection horizon_days) so improvement, or the lack of it, is visible.
//   LIVE      while the market is open, every finished 5-minute bar, for the stocks on the watchlist and the ones
//             being looked at: a forecast is made, kept (collection horizon_forecasts) and, when its time comes,
//             scored. Each stock's own bias, and how much the news mood and the AI's last live read are worth, are
//             learned from that record — what no history can teach, because no news archive exists for past minutes.
//   SELF-CORRECTION  the model's confidence is checked against its own record every day: its stated probabilities are
//             calibrated (when it says 70%, how often was it right?), its bands are widened or narrowed to hold 70% of
//             outcomes, and its moves are scaled back if they were too bold.
//
// It reads the market. It never trades and asks no AI model (it uses an AI read that already exists, when there is
// one). A forecast is a probability and a range: it is measured, never promised.

const COSTS = require("./market/costs");
const H = require("./market/horizon");
const B = require("./market/boost"); // the decision trees: the forecaster's nonlinear stage (22 Nov 2026)
const N = require("./market/nowcast"); // the live-price update between bar closes (8 Dec 2026)
const AH = require("./market/aheadrange"); // the next 60 minutes and the rest of the day (1 Jan 2027)
const SURE = require("./market/sure"); // the range it keeps within 95 times in 100 (2 Jan 2027)
const { sessions, msOf } = require("./robot/history");
const { levelled } = require("./robot/rescale");

const IST = 5.5 * 3600 * 1000;
const COLLECTION = "horizon_forecasts";
const DAYS = "horizon_days";
const MODEL = "market/horizon-model.json";
const LEARNING = "horizon_learning"; // one record per training and per evening: what was chosen and what was learned
const SECTION = "## What the desk has measured about the next 15 minutes (written by itself after every evening's learning)";
const INDEX = "NIFTY 50";
const INDEX_BARS = 60; // a session of the index with fewer 5-minute bars than this is not used in learning
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;
const OPEN_FROM = 9 * 60 + 20;
const OPEN_TO = 15 * 60 + 30;
const LEARN_FROM = 15 * 60 + 40;
const MAX_LIVE = 25;
const KEEP_DAYS = 45;
const RETRAIN_DAYS = 35;
const STRIDE = 2;
const { num, r2, r4, istDate } = require("./figures");
const minuteOfDay = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
const tick = () => new Promise((r) => setImmediate(r));
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();

const SESSION = require("./market/session");
const { sameBar, settled } = SESSION;
// a stock's own correction is used only when its mean miss is at least this many standard errors from zero (15 Dec 2026)
const BIAS_MIN_T = 2;
/** The mean of `n` misses (sum, sum of squares) against its standard error; `overlap` checks count as one. */
function BIAS_T(/** @type {number} */ sum, /** @type {number} */ sq, /** @type {number} */ n, /** @type {number} */ overlap = 1) {
  const eff = n / overlap;
  if (!(eff >= 8)) return 0;
  const mean = sum / n;
  const v = sq / n - mean * mean;
  if (!(v > 0)) return 0;
  return mean / Math.sqrt(v / eff);
}
// 30 Dec 2026: …and it is tested on SESSIONS, not on checks. The checks of one day share that day's drift, and the test was run
// again after every check: in a world with no bias at all, one stock in five got a correction on its first day and two in five
// within three weeks, each about a third of a usual move, which is by itself a stated lean (56–60% "up"). Those leans were right
// half the time and the forecast missed by more than "no change". A stock's own bias, if it has one, shows across days: each
// session's mean miss is one observation, eight sessions are the least, and the mean must stand 3.5 standard errors from zero.
const TILT_MIN_CELLS = 30; // stock-days with the reading
const TILT_MIN_DAYS = 5;
const TILT_T = 3;
const BIAS_MIN_DAYS = 8;
const BIAS_DAY_T = 3.5;
const BIAS_DAY_CHECKS = 10; // a session counts once it has this many checks
/** The mean of the session means against its standard error (null with too few sessions). */
function BIAS_DAY_TEST(/** @type {Map<string, { s: number, n: number }>} */ days) {
  const xs = [...days.values()].filter((d) => d.n >= BIAS_DAY_CHECKS).map((d) => d.s / d.n);
  const k = xs.length;
  if (k < 2) return { days: k, t: 0 };
  const mean = xs.reduce((a, x) => a + x, 0) / k;
  const v = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (k - 1);
  return { days: k, t: v > 0 ? mean / Math.sqrt(v / k) : 0 };
}
const { guardedTick, barTimer } = require("./heal");
const { liveCloseSlot } = SESSION;

/** 8 Dec 2026: the newest stored session the learners may take — nine stocks in ten hold it (`fullTo`); `to` when not known. */
function learnTo(/** @type {St} */ st) {
  if (!st) return null;
  return (Object.prototype.hasOwnProperty.call(st, "fullTo") && st.fullTo) || st.to || null;
}
/** The cap on the dates learned: only a store that reports `fullTo` caps (null: no cap, as before). */
function capOf(/** @type {Status} */ st) {
  return st && Object.prototype.hasOwnProperty.call(st, "fullTo") ? learnTo(st) : null;
}

/**
 * 8 Dec 2026: should an automatic retrain keep the old model? Only between comparable models (same version and recipe, both
 * with decision trees settled) and only when the new one is clearly worse at 15 minutes on BOTH honest out-of-sample figures:
 * explained variance lower by more than 0.02 and direction lower by more than one point. Returns the reason, or "".
 */
function keepOldModel(/** @type {ModelOut | null} */ old, /** @type {Neu} */ neu) {
  if (!old || !old.W || !neu || old.version !== neu.version || (old.recipe || 1) !== (neu.recipe || 1) || (old.market || "average") !== (neu.market || "average") || old.boost === undefined) return "";
  const at15 = (/** @type {Shape | Neu} */ m) => ((m.validation && m.validation.horizons) || []).find((x) => x.h === 3) || null;
  const a = at15(old);
  const b = at15(neu);
  if (!a || !b || ![a.skill, b.skill, a.dirAcc, b.dirAcc].every((v) => typeof v === "number" && Number.isFinite(v))) return "";
  if (/** @type {number} */ (b.skill) < /** @type {number} */ (a.skill) - 0.02 && /** @type {number} */ (b.dirAcc) < /** @type {number} */ (a.dirAcc) - 0.01) {
    const pc = (/** @type {number} */ v) => `${Math.round(v * 1000) / 10}%`;
    return `out of sample at 15 minutes it explained ${pc(/** @type {number} */ (b.skill))} and called ${pc(/** @type {number} */ (b.dirAcc))} of directions, against ${pc(/** @type {number} */ (a.skill))} and ${pc(/** @type {number} */ (a.dirAcc))} for the model in use`;
  }
  return "";
}

class HorizonError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "horizon", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** What each input means, in a few words, for the "why" list. */
/** @type {Record<string, string[]>} */ const WHY = {
  r1: ["the last 5 minutes pushed the price up", "the last 5 minutes pushed the price down"],
  r3: ["the last 15 minutes were rising", "the last 15 minutes were falling"],
  r6: ["the last half hour was rising", "the last half hour was falling"],
  r12: ["the last hour was rising", "the last hour was falling"],
  fromOpen: ["it is well above the open", "it is well below the open"],
  gap: ["it opened above yesterday's close", "it opened below yesterday's close"],
  vwap: ["the price is above the day's average (VWAP)", "the price is below the day's average (VWAP)"],
  pos: ["it sits high in the day's range", "it sits low in the day's range"],
  rsi: ["RSI is strong", "RSI is weak"],
  vol: ["volume is heavier than usual for this time", "volume is lighter than usual for this time"],
  volDir: ["heavy volume is behind the move up", "heavy volume is behind the move down"],
  vnow: ["recent bars are wider than usual", "recent bars are narrower than usual"],
  tOpen: ["it is the opening rush", "it is the opening rush"],
  tClose: ["it is the closing rush", "it is the closing rush"],
  m3: ["the market is rising", "the market is falling"],
  m6: ["the market has been rising for half an hour", "the market has been falling for half an hour"],
  prevDay: ["yesterday was an up day", "yesterday was a down day"],
  trend: ["the last ten days drifted up", "the last ten days drifted down"],
  clv: ["the last bar closed near its high", "the last bar closed near its low"],
  clv3: ["the last three bars closed near their highs", "the last three bars closed near their lows"],
  wick: ["the last bar was rejected from above", "the last bar was rejected from below"],
  z20: ["the price is stretched above its 20-bar mean", "the price is stretched below its 20-bar mean"],
  orb: ["the price is above the opening range", "the price is below the opening range"],
  r1sq: ["the last bar was an unusually big rise", "the last bar was an unusually big fall"],
  rsiX: ["RSI is past 70", "RSI is under 30"],
  dHigh: ["the day's high is some way off", "the day's high is some way off"],
  dLow: ["the day's low is some way off", "the day's low is some way off"],
  orb5: ["it is above the first 5-minute bar, which traded unusual volume", "it is below the first 5-minute bar, which traded unusual volume"],
  noise: ["it is above its usual range for this time of day", "it is below its usual range for this time of day"],
  mom30: ["the first half-hour was up", "the first half-hour was down"],
  tod1: ["on recent days it rose in the next 5 minutes at this time", "on recent days it fell in the next 5 minutes at this time"],
  tod3: ["on recent days it rose over the next 15 minutes at this time", "on recent days it fell over the next 15 minutes at this time"],
  rs: ["it is stronger than the market today", "it is weaker than the market today"],
  ema: ["EMA 9 is above EMA 21", "EMA 9 is below EMA 21"],
  er: ["the last hour went up in a straight line", "the last hour went down in a straight line"],
  pivot: ["it is above yesterday's pivot", "it is below yesterday's pivot"],
  pdx: ["it is above yesterday's high", "it is below yesterday's low"],
  cpr: ["a rising day after a narrow pivot range", "a falling day after a narrow pivot range"],
  gapGo: ["the gap is being extended", "the gap is being faded"],
  vwSide: ["the last closes held above VWAP", "the last closes held below VWAP"],
  sqz: ["a rise out of a quiet stretch", "a fall out of a quiet stretch"],
};
const CHECK_RULE = "Two questions, asked of every forecast kept, 5 and 15 minutes after it was made. The side: a call that leans (55% or more one way) is RIGHT when the price ended that way; a call without a lean named no side and counts for nothing here. The band: did the price end inside it (it is made to hold about 70 in 100).";
/** @type {Record<string, string>} */ const KINDS = {
  results: "This company's results are due today: one announcement can move the price further than any chart shows.",
  expiry: "Monthly expiry today: the last hour is often pulled about by positions being closed.",
};
const GRADE_CALLS = 300; // live calls of one strength, from…
const GRADE_DAYS = 5; // …this many sessions, before their record speaks instead of the test on past sessions

/** 30 Dec 2026: what the forecast move is worth after a round trip's charges and slippage (market/costs.js), as every plan counts them. */
function costOf(/** @type {number} */ pct) {
  const need = COSTS.roundTripPct();
  return { pct: need, covered: num(pct) && Math.abs(pct) > need };
}

/** The slot after a session's last bar, when the session ran into the afternoon; otherwise the usual 75 (3:30 PM). */
function closeSlotOf(/** @type {Bar[]} */ rawBars) {
  const bars = H.cleanBars(rawBars || []);
  const last = bars.length ? bars[bars.length - 1].s + 1 : 0;
  return last >= 66 ? last : H.SESSION_BARS;
}

class Horizon {
  /**
   * @param market    the MarketService (_recentBars, daily, quotes, watchlist, social) — reads only
   * @param docs      the record store
   * @param history   () => the paper robot's HistoryStore (bars(symbol), record(symbol), status(), needs(), sync())
   * @param universe  () => the NIFTY 100's symbols
   * @param ai        the AiService, optional (its last live read for a stock; no model is asked)
   * @param index     NIFTY 50's stored 5-minute bars, optional (server/index-history.js): the market's series in learning is then
   *                  the one the live forecast reads
   * @param flow      the market recorder (or () => it), optional: tiltFor(symbol, barEndMs) → the order book and open
   *                  interest recorded at that minute and the correction they have earned (server/recorder.js)
   */
  constructor(/** @type {ConstructorArgs} */ { market, docs, history, universe, ai = null, playbook = null, flow = null, guard = null, index = null, isTradingDay = weekday, kindOf = null, now = () => Date.now(), log = console }) {
    this.flow = flow;
    this.index = index; // { bars: async () => NIFTY 50's stored 5-minute bars, sessions: () => how many sessions they cover }, optional
    this.isTradingDay = isTradingDay;
    this.kindOf = kindOf; // (symbol) → "results", "expiry" or "": days on which prices move for reasons no chart knows
    // automatic training / learning never right after a start, and never again at once after a run the server did not live
    // through (server/train-guard.js — the 502 loop of 21 Nov 2026); optional: without it, nothing changes
    this.guard = guard;
    this.playbook = playbook; // the trading-skills file every AI feature reads: the forecaster writes its findings into it
    this.market = market;
    this.docs = docs;
    this.history = history;
    this.universe = universe;
    this.ai = ai;
    this.now = now;
    this.log = log;
    this.timer = null;
    this._model = null;
    this._map = null;
    /** @type {Map<string, number>} */ this._opened = new Map(); // symbol → last asked (ms)
    /** @type {Map<string, number>} */ this._anchor = new Map(); // symbol → anchor end of the last record kept
    /** @type {Map<string, { at: number, part: View, fc: Fc | null }>} */ this._cache = new Map(); // symbol → { at, anchor, view }
    /** @type {Job | null} */
    this._job = null;
    this._sweepSlot = "";
    this._scoreAt = 0;
    this._dailyAt = "";
    this._tryAt = 0;
    this._stats = new WeakMap(); // a list of sessions → what each one leaves behind (worked out once)
    /** @type {Map<string, { today: string, pace: number }>} */ this._eves = new Map(); // how fast each stock's last session ran
    /** @type {(() => Partial<Record<import("./market/sure").Stay, number>> | null) | null} */ this.stayScale = null; // last night's check of the 95% range (app.js)
    /** @type {Map<string, { date: string, ctx: Ctx2 | null }>} */ this._prior = new Map(); // symbol → { date, ctx }: what the sessions before today say (for the live forecast)
    this._tally = null; // the check's totals over every stock, kept until the record changes
    /** @type {Map<string, { at: number, r: ComputeOut }>} */ this._last = new Map(); // symbol → { at, r }: the last reading of a stock, lent to the early calls for fifteen seconds
    this.lastError = "";
  }

  /* --------------------------------------------------------------------------- the record */
  _recs() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((r) => [r.id, r]));
    return this._map;
  }
  model() {
    if (!this._model) {
      this._model = this.docs.read(MODEL, null);
      this._shares(this._model);
    }
    return this._model;
  }
  /** Each studied stock's usual volume by slot, handed to "volume for this time of day" (market/session.js useShares, 1 Jan 2027). */
  _shares(/** @type {Neu | null} */ m) {
    /** @type {Record<string, number[]>} */ const vols = {};
    for (const [s, p] of Object.entries((m && m.profiles) || {})) if (p && Array.isArray(p.vol)) vols[s] = p.vol;
    SESSION.useShares(vols);
  }
  _usable() {
    const m = this.model();
    // a model made from another list of inputs cannot be used (its sums do not match): it is retrained by itself
    return m && m.W && m.version === H.MODEL_VERSION ? m : null;
  }
  /** Changes whenever the model, the record or a learning run does (the live hub compares it). */
  fingerprint() {
    const j = this._job;
    return `${this._rev || 0}|${j ? `${j.kind}|${j.phase}|${Math.floor((j.done || 0) / 10)}|${j.finishedAt || ""}` : ""}`;
  }
  _saveModel(/** @type {Neu} */ m) {
    this._rev = (this._rev || 0) + 1;
    this._model = m;
    this._shares(m);
    this.docs.write(MODEL, m);
  }
  _historyStore() {
    try {
      return typeof this.history === "function" ? this.history() : this.history;
    } catch (_) {
      return null;
    }
  }
  _stocks() {
    const h = this._historyStore();
    if (!h) return [];
    return (this.universe() || []).filter((s) => h.record(s));
  }
  _connected() {
    return typeof this.market.mode === "function" && this.market.mode() === "kite";
  }

  /* --------------------------------------------------------------------------- one stock's sessions */
  /** [[date, bars]] oldest first, whole sessions, from the stored history. */
  _days(/** @type {string} */ symbol) {
    const h = this._historyStore();
    const bars = h ? levelled(h.bars(symbol)) : []; // 30 Dec 2026: no average, no "yesterday's close" across a jump nothing explains
    return [...sessions(bars).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }

  /** The inputs one session needs besides its own bars, from the sessions before it. */
  /** What one stored session leaves behind (close, high, low, bar returns, distance from the open), once per list of sessions. */
  _dayStat(/** @type {[string, Bar[]][]} */ days, /** @type {number} */ i) {
    let c = this._stats.get(days);
    if (!c) this._stats.set(days, (c = new Array(days.length)));
    if (c[i] === undefined) c[i] = H.dayStat(days[i][1]);
    return c[i];
  }

  _ctxFor(/** @type {ProfileOut} */ profile, /** @type {[string, Bar[]][]} */ days, /** @type {number} */ idx, /** @type {Map<string, Float64Array>} */ mkt) {
    const closeOf = (/** @type {number} */ i) => {
      const st = this._dayStat(days, i);
      return st ? st.close : null;
    };
    // yesterday's levels, the usual distance from the open and the same-time-of-day returns: from the 14 sessions BEFORE this one
    /** @type {DayStatOut[]} */ const before = [];
    for (let i = Math.max(0, idx - 14); i < idx; i += 1) before.push(this._dayStat(days, i));
    const pc = H.priorContext(before);
    const prevClose = closeOf(idx - 1);
    const prev2 = idx >= 2 ? closeOf(idx - 2) : null;
    const ten = idx >= 11 ? closeOf(idx - 11) : null;
    const dayR = profile.day || profile.sigma * 15;
    return {
      sigma: profile.sigma,
      day: profile.day,
      beta: profile.beta,
      vol: profile.vol,
      prevClose,
      prevDayRet: prevClose && prev2 ? (prevClose - prev2) / prev2 : null,
      trend: prevClose && ten ? (prevClose / ten - 1) / (dayR * Math.sqrt(10)) : 0,
      mkt: mkt ? mkt.get(days[idx][0]) || null : null,
      prevHigh: pc ? pc.prevHigh : null,
      prevLow: pc ? pc.prevLow : null,
      noise: pc ? pc.noise : null,
      tod: pc ? pc.tod : null,
      // when continuous trading ended on this session, as a 5-minute slot (75 = 3:30 PM; 72 = 3:15 PM where a closing auction
      // follows): the evidence desk's end-of-day techniques count back from it (server/market/evidence.js)
      closeSlot: closeSlotOf(days[idx][1]),
    };
  }

  /** The same context for the live forecast: from the stored sessions before today (a stock with no stored history has none). */
  _priorFor(/** @type {string} */ symbol, /** @type {string} */ today) {
    const hit = this._prior.get(symbol);
    if (hit && hit.date === today) return hit.ctx;
    let ctx = null;
    try {
      const days = this._days(symbol).filter(([d]) => d < today).slice(-14);
      ctx = H.priorContext(/** @type {Parameters<typeof H.priorContext>[0]} */ (days.map(([, raw]) => H.dayStat(raw))));
    } catch (_) {
      ctx = null;
    }
    if (this._prior.size > 400) this._prior.clear();
    this._prior.set(symbol, { date: today, ctx });
    return ctx;
  }

  /* --------------------------------------------------------------------------- the market's own moves, in learning */
  /**
   * 31 Dec 2026: the index's bars are brought up to date before a lesson. They came with the supervisor's round, after the stocks'; the
   * evening's lesson, which starts as soon as the stocks are in, nearly always fell back on the stocks' average for the day it learned.
   */
  async _syncIndex() {
    if (!this.index || typeof this.index.sync !== "function") return;
    try {
      await this.index.sync();
    } catch (err) {
      this.log.error(`[horizon] ${INDEX}'s bars could not be brought up to date: ${err.message}`);
    }
  }
  /** NIFTY 50's stored sessions as 5-minute returns: Map date → Float64Array(75); empty without a store. @param want only these dates */
  async _indexMoves(/** @type {Set<string> | null} */ want = null) {
    /** @type {Map<string, Float64Array>} */ const out = new Map();
    /** @type {Bar[]} */ let bars = [];
    try {
      bars = this.index && typeof this.index.bars === "function" ? (await this.index.bars()) || [] : [];
    } catch (err) {
      this.log.error(`[horizon] ${INDEX}'s stored bars could not be read: ${err.message}`);
    }
    for (const [date, raw] of sessions(bars)) if ((!want || want.has(date)) && H.cleanBars(raw).length >= INDEX_BARS) out.set(date, H.marketFromBars(raw));
    return out;
  }

  /**
   * The market's 5-minute returns by date, for learning. 30 Dec 2026: these are NIFTY 50's own bars, the very series the live forecast
   * reads. The weights used to be fitted on the average of the stocks and then multiplied by the index's moves: two series that agree
   * only 0.91 after 9:30 and 0.82 in the first quarter of an hour. A session the index's store does not hold (its year is downloaded
   * the first evening) still takes the stocks' average.
   * Returns { mkt: Map date → Float64Array(75), share: the part of the sessions that came from the index }
   */
  async _marketMoves(/** @type {string[]} */ stocks, /** @type {Set<string> | null} */ want = null, /** @type {() => unknown} */ each = () => {}) {
    const mkt = await this._indexMoves(want);
    if (want && [...want].every((d) => mkt.has(d))) return { mkt, share: 1 }; // the stocks need not be opened for it
    /** @type {Map<string, { s: Float64Array, c: Float64Array }>} */ const acc = new Map();
    /** @type {Set<string>} */ const seen = new Set();
    for (const s of stocks) {
      for (const [date, raw] of this._days(s)) {
        if (want && !want.has(date)) continue;
        seen.add(date);
        if (mkt.has(date)) continue;
        const bars = H.cleanBars(raw);
        let a = acc.get(date);
        if (!a) acc.set(date, (a = { s: new Float64Array(H.SESSION_BARS), c: new Float64Array(H.SESSION_BARS) }));
        for (let i = 0; i < bars.length; i += 1) {
          const prev = i ? bars[i - 1].c : bars[i].o;
          a.s[bars[i].s] += (bars[i].c - prev) / prev;
          a.c[bars[i].s] += 1;
        }
      }
      each();
      await tick();
    }
    for (const date of [...mkt.keys()]) if (!seen.has(date)) mkt.delete(date); // a session no stock holds teaches nothing
    const share = seen.size ? mkt.size / seen.size : 0;
    for (const [date, a] of acc) {
      const v = new Float64Array(H.SESSION_BARS);
      for (let i = 0; i < H.SESSION_BARS; i += 1) v[i] = a.c[i] >= 10 ? a.s[i] / a.c[i] : NaN;
      mkt.set(date, v);
    }
    return { mkt, share };
  }

  /* --------------------------------------------------------------------------- training from the whole history */
  jobView() {
    return this._job ? { ...this._job } : null;
  }

  /**
   * Learn from every stored session of every NIFTY 100 stock. The newest quarter of the sessions is held back and
   * scored out of sample; then the model is fitted on all of it. One run at a time. Resolves with the summary.
   */
  train(/** @type {{ trigger?: string, recipe?: number }} */ { trigger = "manual", recipe = H.RECIPE } = {}) {
    if (this._job && !this._job.finishedAt) return Promise.resolve({ busy: true });
    const stocks = this._stocks();
    if (!stocks.length) return Promise.reject(new HorizonError("There is no stored history to learn from yet: the NIFTY 100's 5-minute history is downloaded under Paper trading. It needs Zerodha connected.", "no_history", 409));
    const wait = this.guard ? this.guard.wait("horizon-train", trigger) : "";
    if (wait) return Promise.reject(new HorizonError(`Training waits: ${wait}.`, "deferred", 409));
    this._job = { kind: "train", trigger, phase: "reading the market", total: stocks.length, done: 0, rows: 0, startedAt: iso(this.now()), finishedAt: null, error: "" };
    const run = this._train(stocks, recipe, trigger)
      .catch((err) => {
        /** @type {Job} */ (this._job).error = err.message || String(err);
        this.lastError = /** @type {Job} */ (this._job).error;
        this.log.error(`[horizon] training failed: ${/** @type {Job} */ (this._job).error}`);
        throw err;
      })
      .finally(() => {
        /** @type {Job} */ (this._job).finishedAt = iso(this.now());
      });
    return this.guard ? this.guard.track("horizon-train", trigger, run) : run;
  }

  /** @returns {Promise<TrainResult>} */
  async _train(/** @type {string[]} */ stocks, /** @type {number} */ recipe = H.RECIPE, /** @type {string} */ trigger = "manual") {
    const job = /** @type {Job} */ (this._job);
    const honest = recipe >= 2; // recipe 2 (8 Dec 2026): point-in-time scales, a split by session, a fair sample, per-horizon calibration
    // pass A: the market's own 5-minute moves, date by date
    await this._syncIndex();
    const { mkt, share } = await this._marketMoves(stocks, null, () => (job.done += 1));
    const dates = [...mkt.keys()].sort();
    if (dates.length < 40) throw new HorizonError(`Only ${dates.length} stored sessions: the model needs at least 40 to learn from.`, "short_history", 409);
    const cut = dates[Math.floor(dates.length * 0.75)];
    const newest = dates[dates.length - 1];
    // recipe 2: the unseen sessions alternate between the half that CHOOSES and the half that only MEASURES, whole sessions
    // at a time (rows of one session move together: halves made of alternate rows of the same sessions are not independent)
    const valDates = dates.filter((d) => d > cut);
    // 30 Dec 2026: the earlier half chooses and the later half measures. Alternate days shared the same weeks, so what suited those
    // weeks was chosen and then confirmed by its neighbours; live, a choice always meets days that come after it.
    const pickDate = new Set(valDates.slice(0, Math.ceil(valDates.length / 2)));
    const valSample = honest ? new B.Reservoir(160000, 11) : null; // a fair sample of every unseen row, not the first stocks' rows
    // pass B: every stock's rows
    job.phase = "learning";
    job.done = 0;
    const train = new H.Stats();
    const val = new H.Stats();
    // the time-of-day experts (the challenger): the same sums, kept per part of the day
    const trainSeg = H.SEGMENTS.map(() => new H.Stats());
    const valSeg = H.SEGMENTS.map(() => new H.Stats());
    /** @type {Row2[]} */ const valRows = [];
    const treeRows = new B.Reservoir(B.SAMPLE); // a fair sample of the training rows, for the decision trees
    /** @type {Record<string, ProfileOut>} */ const profiles = {};
    for (const s of stocks) {
      const days = this._days(s);
      const prof = H.buildProfile(days, mkt);
      if (prof) {
        profiles[s] = prof; // the live forecast's profile: from the newest sessions (refreshed every evening)
        /** @type {Map<number, ProfileOut>} */ const pit = new Map();
        for (let d = 1; d < days.length; d += 1) {
          const date = days[d][0];
          if (date > newest) continue;
          // recipe 2: the scale this session would have had live — from the sessions before it only
          const use = honest ? H.profileAt(days, d, mkt, pit) : prof;
          if (!use) continue;
          const ctx = this._ctxFor(use, days, d, mkt);
          if (!ctx.prevClose) continue;
          const rows = H.dayRows(days[d][1], /** @type {HCtx} */ (ctx), { targets: true, stride: STRIDE });
          const w = H.DECAY_DAY ** H.daysBetween(date, newest);
          for (const row of rows) {
            const sg = H.segOf(row.s);
            if (date <= cut) {
              train.add(row.x, /** @type {Float64Array} */ (row.y), w);
              trainSeg[sg].add(row.x, /** @type {Float64Array} */ (row.y), w);
              if ((row.s & 1) === 0) treeRows.add({ x: row.x, y: row.y, s: row.s, bucket: row.bucket, sym: s });
            } else {
              val.add(row.x, /** @type {Float64Array} */ (row.y), w);
              valSeg[sg].add(row.x, /** @type {Float64Array} */ (row.y), w);
              if (honest) {
                row.sym = s;
                row.date = date;
                /** @type {NonNullable<typeof valSample>} */ (valSample).add(row);
              } else if (valRows.length < 160000 && (row.s & 2) === 0) {
                row.sym = s;
                valRows.push(row);
              }
            }
          }
          job.rows += rows.length;
        }
      }
      job.done += 1;
      await tick();
    }
    job.phase = "measuring it on sessions it has not seen";
    await tick();
    // The unseen rows are split in two. Every CHOICE (which model, how much of the experts, the calibration, each stock's
    // scale, the width of the band) is made on one half; every NUMBER SHOWN is measured on the other, which chose nothing.
    if (honest) for (const row of /** @type {Row2[]} */ (/** @type {NonNullable<typeof valSample>} */ (valSample).items)) valRows.push(row); // one by one: 160,000 arguments to one push overflow the stack (28 Dec 2026)
    const pick = honest ? valRows.filter((row) => pickDate.has(/** @type {string} */ (row.date))) : valRows.filter((_, i) => i % 2 === 0);
    const judge = honest ? valRows.filter((row) => !pickDate.has(/** @type {string} */ (row.date))) : valRows.filter((_, i) => i % 2 === 1);
    if (honest && (pick.length < 2000 || judge.length < 2000)) throw new HorizonError("Too few unseen sessions to choose and to measure on.", "short_history", 409);
    // 1. the contest between the candidate models (the original inputs / all inputs / all inputs shrunk harder)
    const Ws = H.fitCandidates(train);
    if (!Ws[0]) throw new HorizonError("Not enough examples to fit the model.", "short_history", 409);
    const arena = H.arenaEvidence(null, /** @type {number[][][]} */ (Ws), pick);
    const ci = H.chooseChampion(arena, /** @type {number[][][]} */ (Ws));
    const champ = H.CANDIDATES[ci];
    const Wtrain = /** @type {number[][]} */ (Ws[ci]);
    // 2. the time-of-day experts, as far as they beat the champion alone
    const WsegTrain = trainSeg.map((st) => H.fit(st, champ.lambda, H.SEG_MIN_ROWS, champ.dims));
    const evidence = H.alphaEvidence(null, Wtrain, WsegTrain, pick);
    const alpha = H.chooseAlpha(evidence);
    const segsTrain = { W: WsegTrain, alpha };
    // 3. how bold the calls should be (one factor per target)
    const raw = H.scoreRows(H.emptyEval(), Wtrain, pick, { keepZ: false, segs: segsTrain });
    const slope = raw.pp.map((pp, k) => (pp > 0 ? H.slopeOf(raw.pa[k] / pp) : 1));
    // 4. each stock's own scale, and whether using the scales makes the forecasts miss less
    /** @type {Record<string, { pp: number, pa: number }>} */ const recs = {};
    for (const row of pick) {
      const p = H.predictRow(Wtrain, row.x, slope, H.segFor(segsTrain, row.s));
      const r = recs[/** @type {string} */ (row.sym)] || (recs[/** @type {string} */ (row.sym)] = { pp: 0, pa: 0 });
      for (let k = 0; k < H.HORIZONS.length; k += 1) {
        r.pp += p[k] * p[k];
        r.pa += p[k] * /** @type {Float64Array} */ (row.y)[k];
      }
    }
    const scalesOf = (/** @type {Record<string, { pp: number, pa: number }>} */ rs) => Object.fromEntries(Object.entries(rs).map(([sym, r]) => [sym, H.stockScaleOf(r)]));
    const sumSe = (/** @type {EmptyEvalOut} */ e) => Array.from(e.se).reduce((a, b) => a + b, 0);
    const seNo = sumSe(H.scoreRows(H.emptyEval(), Wtrain, judge, { keepZ: false, segs: segsTrain, slope }));
    const seYes = sumSe(H.scoreRows(H.emptyEval(), Wtrain, judge, { keepZ: false, segs: segsTrain, slope, scales: scalesOf(recs) }));
    const stockCal = { on: seNo > 0 && (seNo - seYes) / seNo >= H.MIN_GAIN / 2, recs: Object.fromEntries(Object.entries(recs).map(([k2, r]) => [k2, { pp: r4(r.pp), pa: r4(r.pa) }])), se: [r2(seNo), r2(seYes)], n: judge.length };
    const scales = stockCal.on ? scalesOf(recs) : null;
    // 5. the spread of the misses and the width of the band, from the choosing half
    let ev = H.scoreRows(H.emptyEval(), Wtrain, pick, { keepZ: false, segs: segsTrain, slope, scales });
    const resSd = H.resSdOf(ev);
    ev = H.scoreRows(H.emptyEval(), Wtrain, pick, { resSd, keepZ: true, segs: segsTrain, slope, scales });
    const z70 = H.z70Of(ev);
    // 5b. recipe 2: each horizon's own band width (starts at 1: z70 is already each horizon's own) and its calibration of the
    //     stated chance (a temperature, chosen on the choosing half)
    const bandK = honest ? H.HORIZONS.map(() => 1) : null;
    const bandT = recipe >= 4 ? H.bandTOf(ev, z70) : null; // recipe 4: the width by time of day
    const tempEv = honest ? H.tempEvidence(null, Wtrain, pick, /** @type {TempArgs} */ (/** @type {unknown} */ ({ resSd, bandK, bandT, slope, segs: segsTrain, scales }))) : null;
    const temp = honest ? H.chooseTemp(/** @type {NonNullable<typeof tempEv>} */ (tempEv)) : null;
    // 6. the numbers shown: the model as it will be used, and the original model alone, both on the half that chose nothing
    const used = H.scoreRows(H.emptyEval(), Wtrain, judge, { resSd, z70, slope, keepZ: false, segs: segsTrain, scales, ...(honest ? { bandK, bandT, temp, liveP: true } : {}) });
    const pooledOnly = H.summariseEval(H.scoreRows(H.emptyEval(), Ws[0], judge, { keepZ: false }));
    // 7. the decision trees: what the model as used still misses, learned nonlinearly; per target, used only where they cut the
    //    miss on the choosing half AND the half that chose nothing confirms it (market/boost.js)
    job.phase = "growing decision trees on what it still misses";
    let boost = null;
    try {
      const usedP = (/** @type {Row2} */ row) => H.predictRow(Wtrain, row.x, slope, H.segFor(segsTrain, row.s), scales && row.sym ? scales[row.sym] || 1 : 1);
      const thin = (/** @type {Row2[]} */ rows, /** @type {number} */ cap) => (rows.length <= cap ? rows : rows.filter((_, i) => i % Math.ceil(rows.length / cap) === 0));
      boost = await B.trainBooster({ trainRows: /** @type {Booster["trainRows"]} */ (/** @type {unknown} */ (treeRows.items)), pickRows: thin(pick, 20000), judgeRows: thin(judge, 20000), predict: /** @type {Booster["predict"]} */ (/** @type {unknown} */ (usedP)), targets: H.TARGETS.length, pause: tick });
      boost.trainedAt = iso(this.now());
      this.log.log(`[horizon] decision trees: in use for ${boost.on.filter(Boolean).length} of ${H.TARGETS.length} targets`);
    } catch (err) {
      boost = { on: [], trees: [], record: null, error: err.message };
      this.log.error(`[horizon] the decision trees could not be grown: ${err.message}`);
    }
    train.merge(val);
    const Wall = H.fitCandidates(train);
    const W = Wall[ci] || Wtrain;
    trainSeg.forEach((st, i) => st.merge(valSeg[i]));
    const seg = { stats: trainSeg.map((st) => st.toJSON()), W: trainSeg.map((st) => H.fit(st, champ.lambda, H.SEG_MIN_ROWS, champ.dims)), alpha, evidence: { n: evidence.n, se: evidence.se.map((/** @type {number[]} */ r) => r.map((/** @type {number} */ v) => Math.round(v * 100) / 100)) } };
    job.phase = "saving";
    const old = this.model();
    const model = /** @type {Neu} */ (/** @type {unknown} */ ({
      version: H.MODEL_VERSION,
      champion: champ.id,
      Wall,
      arena: { n: arena.n, se: arena.se.map((/** @type {number[]} */ r) => r.map((/** @type {number} */ v) => r2(v))) },
      stockCal,
      trainedAt: iso(this.now()),
      lastDate: newest,
      stats: train.toJSON(),
      W,
      resSd,
      z70,
      slope: Array.from(slope, (v) => Math.round(v * 1000) / 1000),
      bandScale: 1,
      recipe,
      market: share >= 0.9 ? INDEX : "average", // which series the market's inputs were learned from
      ...(bandT ? { bandT } : {}),
      ...(honest ? { bandK, temp, tempEv: { n: /** @type {NonNullable<typeof tempEv>} */ (tempEv).n, ll: /** @type {NonNullable<typeof tempEv>} */ (tempEv).ll.map((/** @type {number[]} */ r) => r.map((/** @type {number} */ v) => r2(v))) } } : {}),
      profiles,
      seg,
      live: old && old.live ? old.live : { bias: {}, tilt: {}, n: 0 },
      validation: { from: dates.find((d) => d > cut) || null, to: newest, trainTo: cut, sessions: dates.length, stocks: Object.keys(profiles).length, examples: valRows.length, horizons: H.summariseEval(used), pooled: pooledOnly.map((x) => ({ h: x.h, skill: x.skill, dirAcc: x.dirAcc })), ...(honest ? { recipe, split: "by session, the earlier half chooses", scales: "point in time", choose: pick.length, measure: judge.length, chooseSessions: pickDate.size, measureSessions: valDates.length - pickDate.size } : { recipe }) },
      learned: { days: 0, lastAt: null },
      touch: H.touchMerge(null, used.touch), // what a stated chance of touching a level has been worth
      rows: train.n,
      boost,
    }));
    // 8 Dec 2026: an automatic retrain (the five-weekly one) no longer replaces a comparable model that measured clearly better:
    // each model's own out-of-sample 15-minute figures are compared (the old one has learned the new one's test sessions since,
    // so it cannot be measured on them fairly). A retrain you ask for, or one for new inputs (version or recipe), always replaces.
    const keep = trigger !== "you asked" && trigger !== "manual" ? keepOldModel(old, model) : "";
    if (keep) {
      const kept = { ...old, kept: { at: iso(this.now()), why: keep, challenger: { lastDate: model.lastDate, validation: model.validation.horizons.filter((x) => x.h === 3).map((x) => ({ h: x.h, skill: x.skill, dirAcc: x.dirAcc })) } } };
      this._saveModel(kept);
      this._cache.clear();
      this.lastError = "";
      this.log.log(`[horizon] the retrained model was not used: ${keep}`);
      return { rows: train.n, sessions: dates.length, stocks: model.validation.stocks, validation: model.validation, kept: true, why: keep };
    }
    this._saveModel(model);
    this._cache.clear();
    this.lastError = "";
    this._teach(model, "training");
    this.log.log(`[horizon] model in use: ${champ.name}; experts ${alpha.some((/** @type {number} */ a) => a > 0) ? "used" : "not used"}; per-stock scales ${stockCal.on ? "used" : "not used"}`);
    this.log.log(`[horizon] trained on ${train.n.toLocaleString("en-IN")} examples from ${dates.length} sessions of ${model.validation.stocks} stocks; out of sample at 15 min: ${Math.round((model.validation.horizons.find((h) => h.h === 3)?.dirAcc || 0) * 1000) / 10}% direction`);
    return { rows: train.n, sessions: dates.length, stocks: model.validation.stocks, validation: model.validation };
  }

  /* --------------------------------------------------------------------------- learning each evening */
  /**
   * Every session in the stored history newer than what the model has learned: forecast it with the model as it stood,
   * score that, then add it to the model. All NIFTY 100 stocks. One run at a time.
   */
  learnDays(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this._job && !this._job.finishedAt) return Promise.resolve({ busy: true });
    const m = this._usable();
    if (!m) return Promise.resolve({ skipped: "untrained" });
    const wait = this.guard ? this.guard.wait("horizon-learn", trigger) : "";
    if (wait) return Promise.reject(new HorizonError(`Learning waits: ${wait}.`, "deferred", 409));
    const stocks = this._stocks();
    this._job = { kind: "learn", trigger, phase: "reading the new sessions", total: stocks.length, done: 0, rows: 0, startedAt: iso(this.now()), finishedAt: null, error: "" };
    const run = this._learnDays(m, stocks)
      .catch((err) => {
        /** @type {Job} */ (this._job).error = err.message || String(err);
        this.lastError = /** @type {Job} */ (this._job).error;
        this.log.error(`[horizon] learning failed: ${/** @type {Job} */ (this._job).error}`);
        throw err;
      })
      .finally(() => {
        /** @type {Job} */ (this._job).finishedAt = iso(this.now());
      });
    return this.guard ? this.guard.track("horizon-learn", trigger, run) : run;
  }

  /** @returns {Promise<{ days: number, to?: string }>} */
  async _learnDays(/** @type {ModelOut | ReadOut} */ m, /** @type {string[]} */ stocks) {
    const job = /** @type {Job} */ (this._job);
    /** @type {Set<string>} */ const newDates = new Set();
    // 8 Dec 2026: never past the session most stocks already hold — a date learned half-downloaded is marked done for good
    let cap = "";
    try {
      const h = this._historyStore();
      cap = h ? capOf(h.status()) || "" : "";
    } catch (_) {
      cap = "";
    }
    for (const date of await this.storedDates(m.lastDate)) if (!cap || date <= cap) newDates.add(date);
    const dates = [...newDates].sort();
    if (!dates.length) {
      job.phase = "nothing new";
      return { days: 0 };
    }
    const newest = dates[dates.length - 1];
    // the market's moves on the new dates
    await this._syncIndex();
    const { mkt, share } = await this._marketMoves(stocks, newDates);
    if (this.index && share < 1) this.log.log(`[horizon] ${INDEX}'s own bars cover ${Math.round(share * 100)}% of the new sessions; the stocks' average stands in on the rest`);
    const stats = H.Stats.from(m.stats);
    const gapDecay = H.DECAY_DAY ** Math.max(1, H.daysBetween(m.lastDate, newest));
    stats.scale(gapDecay);
    const W = m.W;
    // the experts learn the day too, and the evidence for and against them is counted again on it (out of sample)
    const segNow = m.seg && m.seg.W ? m.seg : null;
    const segStats = H.SEGMENTS.map((_, i) => H.Stats.from(segNow && segNow.stats ? segNow.stats[i] : null));
    segStats.forEach((st) => st.scale(gapDecay));
    const evidence = { n: 0, se: Array.from({ length: H.T }, (_, k) => H.ALPHAS.map((__, i) => ((segNow && segNow.evidence && segNow.evidence.se[k] ? segNow.evidence.se[k][i] : 0) || 0) * 0.97)) };
    evidence.n = Math.round(((segNow && segNow.evidence && segNow.evidence.n) || 0) * 0.97);
    const segs = segNow ? { W: segNow.W, alpha: segNow.alpha } : null;
    // the contest and the stocks' scales are judged again on the new sessions, which no candidate has seen
    const Wall = m.Wall || H.CANDIDATES.map((c) => (c.id === m.champion ? m.W : null));
    const arena = { n: Math.round(((m.arena && m.arena.n) || 0) * 0.97), se: H.CANDIDATES.map((_, c) => H.HORIZONS.map((__, k) => (((m.arena && m.arena.se[c]) || [])[k] || 0) * 0.97)) };
    const cal = m.stockCal || { on: false, recs: {}, se: [0, 0], n: 0 };
    const calSe = [(cal.se[0] || 0) * 0.97, (cal.se[1] || 0) * 0.97];
    const calRecs = Object.fromEntries(Object.entries(cal.recs || {}).map(([sym, r]) => [sym, { pp: r.pp * 0.98, pa: r.pa * 0.98 }]));
    const scalesAll = Object.fromEntries(Object.entries(cal.recs || {}).map(([sym, r]) => [sym, H.stockScaleOf(r)]));
    const scales = cal.on ? scalesAll : null;
    const sumSe = (/** @type {EmptyEvalOut} */ e) => Array.from(e.se).reduce((a, b) => a + b, 0);
    const evs = new Map(dates.map((d) => [d, H.emptyEval()]));
    const counts = new Map(dates.map((d) => [d, 0]));
    /** @type {Partial<NonNullable<typeof m.stockStat>>} */ const stockStat = structuredClone(m.stockStat || {});
    // 1 Jan 2027: both on a copy until the run is done: one that failed half-way had already counted these sessions in the model in use
    const profiles = { ...(m.profiles || {}) };
    // recipe 2 (8 Dec 2026): each horizon's band and stated chance are checked as the live forecast states them, and the
    // decision trees are scored on the new sessions with and without their correction (market/boost.js, the nightly guard)
    const perK = Array.isArray(m.bandK);
    const evsK = perK ? new Map(dates.map((d) => [d, H.emptyEval()])) : null;
    let tempEv = perK && m.tempEv ? { n: Math.round(m.tempEv.n * 0.97), ll: m.tempEv.ll.map((/** @type {number[]} */ r) => r.map((/** @type {number} */ v) => v * 0.97)) } : null;
    const hasTrees = Boolean(m.boost && Array.isArray(m.boost.trees) && m.boost.trees.some((/** @type {GrowTreeOut[]} */ t) => Array.isArray(t) && t.length));
    let guard = hasTrees ? B.guardFade(m.boost.guard || null) : null;
    job.phase = "forecasting and learning from the new sessions";
    job.done = 0;
    for (const s of stocks) {
      const days = this._days(s);
      const prof = profiles[s] || H.buildProfile(days, null);
      if (prof) {
        for (let d = 1; d < days.length; d += 1) {
          const date = days[d][0];
          if (date <= m.lastDate || !newDates.has(date)) continue;
          const ctx = this._ctxFor(prof, days, d, mkt);
          if (!ctx.prevClose) continue;
          const rows = H.dayRows(days[d][1], /** @type {HCtx} */ (ctx), { targets: true, stride: STRIDE });
          if (!rows.length) continue;
          for (const row of rows) row.sym = s;
          // first the forecast, with the model as it stood; then the lesson
          const one = H.emptyEval();
          H.scoreRows(one, W, rows, { resSd: m.resSd, z70: m.z70, slope: m.slope, bandScale: m.bandScale, keepZ: false, segs, scales });
          H.scoreRows(/** @type {EmptyEvalOut} */ (evs.get(date)), W, rows, { resSd: m.resSd, z70: m.z70, slope: m.slope, bandScale: m.bandScale, keepZ: false, segs, scales });
          if (perK) {
            H.scoreRows(/** @type {EmptyEvalOut} */ (/** @type {NonNullable<typeof evsK>} */ (evsK).get(date)), W, rows, { resSd: m.resSd, z70: m.z70, slope: m.slope, bandScale: m.bandScale, bandK: m.bandK, bandT: m.bandT, temp: m.temp, liveP: true, keepZ: false, segs, scales });
            tempEv = H.tempEvidence(tempEv, W, rows, /** @type {TempArgs} */ (/** @type {unknown} */ ({ resSd: m.resSd, bandK: m.bandK, bandT: m.bandT, slope: m.slope, segs, scales })));
          }
          if (hasTrees) guard = B.guardAdd(guard, m.boost, rows, (row) => H.predictRow(W, /** @type {Float64Array} */ (row.x), m.slope, H.segFor(segs, row.s), scales && row.sym ? scales[row.sym] || 1 : 1));
          H.alphaEvidence(evidence, W, segNow ? segNow.W : null, rows);
          H.arenaEvidence(arena, Wall, rows);
          // with and without the stocks' scales (as they stood), then the day goes into this stock's own record
          calSe[0] += sumSe(H.scoreRows(H.emptyEval(), W, rows, { keepZ: false, segs, slope: m.slope }));
          calSe[1] += sumSe(H.scoreRows(H.emptyEval(), W, rows, { keepZ: false, segs, slope: m.slope, scales: scalesAll }));
          const cr = calRecs[s] || (calRecs[s] = { pp: 0, pa: 0 });
          for (const row of rows) {
            const p = H.predictRow(W, /** @type {Float64Array} */ (row.x), m.slope, H.segFor(segs, row.s));
            for (let k = 0; k < H.HORIZONS.length; k += 1) {
              cr.pp += p[k] * p[k];
              cr.pa += p[k] * /** @type {Float64Array} */ (row.y)[k];
            }
          }
          for (const row of rows) segStats[H.segOf(row.s)].add(row.x, /** @type {Float64Array} */ (row.y), H.DECAY_DAY ** H.daysBetween(date, newest));
          const k3 = H.HORIZONS.indexOf(3);
          const st = stockStat[s] || { n: 0, hit: 0, miss: 0, naive: 0 };
          st.moved = (st.moved ?? st.n) + one.moved[k3]; // before 28 Dec 2026 only n was kept
          st.n += one.n[k3];
          st.hit += one.hit[k3];
          st.miss += one.ae[k3];
          st.naive += one.ae0[k3];
          stockStat[s] = st;
          const w = H.DECAY_DAY ** H.daysBetween(date, newest);
          for (const row of rows) stats.add(row.x, /** @type {Float64Array} */ (row.y), w);
          counts.set(date, /** @type {number} */ (counts.get(date)) + rows.length);
          job.rows += rows.length;
        }
        // the stock's usual sizes move on (beta stays: it needs the whole market's history)
        const fresh = H.buildProfile(days, null);
        if (fresh) profiles[s] = { ...fresh, beta: prof.beta };
      }
      job.done += 1;
      await tick();
    }
    job.phase = "saving";
    // every candidate learns the day; the champion is the one the evidence favours (it changes only when clearly beaten)
    const WallNew = H.fitCandidates(stats);
    const was = H.CANDIDATES.findIndex((c) => c.id === m.champion);
    const ci = H.chooseChampion(arena, /** @type {number[][][]} */ (WallNew), was);
    const champ = H.CANDIDATES[ci];
    const Wn = WallNew[ci] || W;
    // the day's own out-of-sample scores correct the model's confidence
    let resSd = m.resSd;
    let slope = m.slope;
    let bandScale = m.bandScale || 1;
    let bandK = perK ? m.bandK.slice() : null;
    let bandT = perK && Array.isArray(m.bandT) ? m.bandT : null;
    /** @type {DayRecord[]} */ const dayRecords = [];
    for (const date of dates) {
      const ev = /** @type {EmptyEvalOut} */ (evs.get(date));
      if (!counts.get(date)) continue;
      const k3 = H.HORIZONS.indexOf(3);
      const cov = ev.n[k3] ? ev.cover[k3] / ev.n[k3] : 0.7;
      // too few outcomes inside the band → widen; too many → narrow (a gentle step each day)
      bandScale = Math.max(0.6, Math.min(2, bandScale * Math.exp(1.2 * (0.7 - cov))));
      // recipe 2: the same gentle step for every horizon, from that horizon's own coverage (the 5-minute band no longer
      // follows the 15-minute one's)
      const evk = /** @type {EmptyEvalOut} */ (perK ? /** @type {NonNullable<typeof evsK>} */ (evsK).get(date) : null);
      if (perK) bandK = bandK.map((/** @type {number} */ bk, /** @type {number} */ kk) => (evk.n[kk] ? Math.max(0.6, Math.min(2, bk * Math.exp(1.2 * (0.7 - evk.cover[kk] / evk.n[kk])))) : bk));
      if (bandT) bandT = H.bandTStep(bandT, evk);
      resSd = resSd.map((/** @type {number[]} */ row, /** @type {number} */ k) =>
        row.map((/** @type {number} */ sd, /** @type {number} */ b) => {
          const [n, ss] = ev.res[k][b];
          return n >= 300 ? Math.sqrt(0.9 * sd * sd + 0.1 * (ss / n)) : sd;
        })
      );
      // ev was measured WITH the present factor: a ratio of 1 means "as bold as it should be", so the factor moves by the ratio
      slope = slope.map((/** @type {number} */ sl, /** @type {number} */ k) => (ev.pp[k] > 0 ? H.slopeOf(sl * (0.9 + 0.1 * Math.max(0, Math.min(2, ev.pa[k] / ev.pp[k])))) : sl));
      dayRecords.push({ id: date, date, at: iso(this.now()), stocks: stocks.length, rows: /** @type {number} */ (counts.get(date)), bandScale: /** @type {number} */ (r4(bandScale)), horizons: H.summariseEval(ev), ...(perK ? { bandK: bandK.map(r4), asShown: H.summariseEval(evk).map((x) => ({ h: x.h, coverage: x.coverage, bins: x.bins })) } : {}) });
    }
    this.docs.putItems(DAYS, dayRecords);
    m.profiles = profiles;
    m.stats = stats.toJSON();
    m.W = Wn;
    m.Wall = WallNew;
    m.changed = champ.id !== m.champion ? { from: m.champion, to: champ.id, at: iso(this.now()) } : m.changed || null;
    m.champion = champ.id;
    m.arena = { n: arena.n, se: arena.se.map((r) => r.map((v) => r2(v))) };
    // the scales stay in use while forecasts made with them miss no more than forecasts without; they start being used when clearly better
    m.stockCal = { on: calSe[0] > 0 && (cal.on ? calSe[1] <= calSe[0] : (calSe[0] - calSe[1]) / calSe[0] >= H.MIN_GAIN / 2), recs: Object.fromEntries(Object.entries(calRecs).map(([sym, r]) => [sym, { pp: r4(r.pp), pa: r4(r.pa) }])), se: [r2(calSe[0]), r2(calSe[1])], n: Math.round((cal.n || 0) * 0.97) + job.rows };
    m.seg = { stats: segStats.map((st) => st.toJSON()), W: segStats.map((st) => H.fit(st, champ.lambda, H.SEG_MIN_ROWS, champ.dims)), alpha: H.chooseAlpha(evidence), evidence: { n: evidence.n, se: evidence.se.map((r) => r.map((v) => Math.round(v * 100) / 100)) } };
    m.resSd = resSd;
    m.slope = Array.from(slope, (v) => Math.round(v * 1000) / 1000);
    m.bandScale = r4(bandScale);
    if (perK) m.bandK = bandK.map(r4);
    if (perK) for (const date of dates) if (counts.get(date)) m.touch = H.touchMerge(m.touch, /** @type {EmptyEvalOut} */ (/** @type {NonNullable<typeof evsK>} */ (evsK).get(date)).touch);
    if (bandT) m.bandT = bandT;
    if (tempEv) {
      m.tempEv = { n: tempEv.n, ll: tempEv.ll.map((/** @type {number[]} */ r) => r.map((/** @type {number} */ v) => r2(v))) };
      m.temp = H.chooseTemp(tempEv);
    }
    if (hasTrees && guard) {
      const was = m.boost.on.slice();
      m.boost.guard = { n: guard.n, se0: guard.se0.map((/** @type {number} */ v) => r2(v)), se1: guard.se1.map((/** @type {number} */ v) => r2(v)) };
      m.boost.on = B.guardDecide(m.boost, guard);
      const flipped = m.boost.on.map((/** @type {boolean} */ v, /** @type {number} */ kk) => (v !== was[kk] ? `${H.TARGETS[kk]} ${v ? "back on" : "off"}` : null)).filter(Boolean);
      if (flipped.length) {
        m.boost.guardAt = iso(this.now());
        this.log.log(`[horizon] decision trees checked on the new sessions: ${flipped.join(", ")}`);
      }
    }
    m.lastDate = newest;
    m.stockStat = stockStat;
    m.rows = stats.n;
    m.learned = { days: ((m.learned && m.learned.days) || 0) + dayRecords.length, lastAt: iso(this.now()), last: newest };
    this._saveModel(m);
    this._cache.clear();
    this._teach(m, "evening", { days: dayRecords.map((d) => d.date) });
    const k = dayRecords.length ? (dayRecords[dayRecords.length - 1].horizons.find((x) => x.h === 3) || /** @type {Partial<SummariseEvalRow>} */ ({})) : /** @type {Partial<SummariseEvalRow>} */ ({});
    this.log.log(`[horizon] learned ${dayRecords.length} day(s) to ${newest}; the last one forecast at 15 min: ${k.dirAcc == null ? "—" : Math.round(k.dirAcc * 1000) / 10}% direction, band held ${k.coverage == null ? "—" : Math.round(k.coverage * 100)}%`);
    return { days: dayRecords.length, to: newest };
  }

  /* --------------------------------------------------------------------------- for the market recorder's learner */
  /** Is there a model that can make a call? (None before the first training, and while it retrains with new inputs.) */
  ready() {
    return Boolean(this._usable()) && !(this._job && !this._job.finishedAt);
  }

  /** 8 Dec 2026: the newest session the learners may take (nine stocks in ten hold it), also while a top-up runs; null when unknown. */
  learnCap() {
    const h = this._historyStore();
    if (!h) return null;
    try {
      return capOf(h.status());
    } catch (_) {
      return null;
    }
  }

  /** The newest session the stored price history holds ("" when there is none, or while it is being topped up). */
  storedTo() {
    const h = this._historyStore();
    if (!h) return "";
    try {
      const st = h.status();
      return st.running ? "" : learnTo(/** @type {St} */ (/** @type {unknown} */ (st))) || "";
    } catch (_) {
      return "";
    }
  }

  /**
   * Every stock's rows on the given stored sessions, each with the present model's own call beside it (row.p, in the
   * stock's units, for every target). `each(symbol, date, rows)` is called once per stock per session. Nothing is learned
   * or saved here: the recorder uses it to set what the forecaster missed against what it recorded. @returns rows seen
   * `needAll: false` also gives the session's last bars, whose own targets the session does not hold (the early calls,
   * server/ahead.js, work out their own outcomes from the rows' prices).
   */
  async replay(/** @type {string[]} */ dates, /** @type {(sym: string, date: string, rows: object[], raw: Bar[], ctx: Ctx) => void} */ each, /** @type {{ needAll?: boolean }} */ { needAll = true } = {}) {
    const m = this._usable();
    if (!m) return 0;
    const want = new Set(dates);
    const stocks = this._stocks();
    const { mkt } = await this._marketMoves(stocks, want);
    const scales = m.stockCal && m.stockCal.on ? m.stockCal.recs || {} : null;
    let seen = 0;
    for (const s of stocks) {
      const days = this._days(s);
      const prof = (m.profiles || {})[s] || H.buildProfile(days, null);
      if (prof) {
        for (let d = 1; d < days.length; d += 1) {
          const date = days[d][0];
          if (!want.has(date)) continue;
          const ctx = this._ctxFor(prof, days, d, mkt);
          if (!ctx.prevClose) continue;
          const rows = H.dayRows(days[d][1], /** @type {HCtx} */ (ctx), { targets: true, stride: 1, needAll });
          if (!rows.length) continue;
          const mult = scales ? H.stockScaleOf(scales[s]) : 1;
          // 31 Dec 2026: with the trees' correction, as the live forecast has it (market/horizon.js forecastFrom): what learns from the
          // forecaster's misses learned from another forecaster's
          for (const row of rows) {
            row.p = H.predictRow(m.W, row.x, m.slope, H.segFor(m.seg, row.s), mult);
            if (m.boost) B.addTo(row.p, m.boost, row);
          }
          seen += rows.length;
          // the session's own bars and its context come too, for a reader that works from the bars (server/evidence.js)
          each(s, date, rows, days[d][1], /** @type {Ctx} */ (/** @type {unknown} */ (ctx)));
        }
      }
      await tick();
    }
    return seen;
  }

  /** What replay() works from, for a learner that replays in a process of its own (server/learn-job.js); null without a model. */
  replayNeeds() {
    const model = this._usable();
    return model ? { model, store: this._historyStore(), stocks: this._stocks(), index: async (/** @type {Set<string>} */ dates) => (this.index ? (await this.index.bars()).filter((b) => dates.has(istDate(b.t))) : []) } : null;
  }

  /** How many stocks the stored history holds. */
  storedStocks() {
    return this._stocks().length;
  }

  /** Every session the stored history holds, oldest first (the early calls learn from the same sessions). */
  async storedDates(/** @type {string} */ after = "") {
    /** @type {Set<string>} */ const set = new Set();
    const h = this._historyStore();
    for (const s of this._stocks()) {
      // 30 Dec 2026: a stock whose stored bars end before what is asked for is not unpacked, and the server takes a breath after each
      // one that is: a hundred of them in one go held every page's answer for three seconds, each evening and at every start
      const rec = after && /** @type {HistoryStore} */ (h).record(s);
      if (rec && rec.to && rec.to <= after) continue;
      for (const [date] of this._days(s)) if (date > after) set.add(date);
      await tick();
    }
    return [...set].sort();
  }

  /**
   * What the forecaster sees for a stock right now, for the early calls (server/ahead.js): today's rows bar by bar and
   * the forecast made from them — or { reason }. Shared with view() for fifteen seconds, so the Desk asking for both
   * reads the market once.
   */
  async inputs(/** @type {string} */ symbol, /** @type {{ background?: boolean }} */ { background = false } = {}) {
    const now = this.now();
    // only a person's look counts as opening a stock: the services' own rounds do not keep it followed (29 Dec 2026: they did,
    // so a stock looked at once in the morning was never let go after its three hours)
    if (!background) this._opened.set(symbol, now);
    const hit = this._last.get(symbol);
    if (hit && now - hit.at < 15000 && sameBar(hit.at, now)) return hit.r;
    const r = await this._compute(symbol);
    this._remember(symbol, r, now);
    return r;
  }

  _remember(/** @type {string} */ symbol, /** @type {ComputeOut} */ r, /** @type {number} */ now) {
    if (this._last.size > 120) this._last.clear();
    this._last.set(symbol, { at: now, r });
  }

  /** A session's bars for a stock: today's from the market (when connected), an earlier day's from the stored history. */
  /** The stocks the stored history holds (their symbols). */
  storedSymbols() {
    return this._stocks();
  }

  /** One stock's stored sessions, [[date, bars]] oldest first (for the multi-day volatility model). */
  storedSessions(/** @type {string} */ symbol) {
    return this._days(symbol);
  }

  async barsFor(/** @type {string} */ symbol, /** @type {string} */ date) {
    if (date === istDate(this.now()) && this._connected()) return (await this._todayBars(symbol)).today;
    return this._storedDay(symbol, date);
  }

  /**
   * One stored session of one stock. Opening a stock's year of bars takes some milliseconds, and the checks of four services ask
   * for the same days again and again (28 Dec 2026: about 9 seconds in one piece, every five minutes, which froze the site): the
   * day is remembered until the stock's record changes, and the processor is given back after each stock opened.
   */
  async _storedDay(/** @type {string} */ symbol, /** @type {string} */ date) {
    const h = this._historyStore();
    if (!h) return null;
    const rec = typeof h.record === "function" ? h.record(symbol) : null;
    const tag = rec ? `${rec.to}|${rec.n}|${rec.asOf || rec.at || ""}` : "";
    const key = `${symbol}|${date}`;
    const days = this._dayStore || (this._dayStore = new Map());
    const hit = days.get(key);
    if (tag && hit && hit.tag === tag) return hit.day && hit.day.slice();
    const from = Date.parse(`${date}T00:00:00+05:30`);
    const day = sessions(h.bars(symbol).filter((/** @type {Bar} */ b) => b.t >= from && b.t < from + 86400000)).get(date) || null;
    days.delete(key);
    if (tag) days.set(key, { tag, day });
    if (days.size > 600) days.delete(days.keys().next().value); // a day is 75 bars: about 5 MB in all
    await new Promise((r) => setImmediate(r));
    return day && day.slice();
  }

  /** The check's totals over every stock followed, at 5 and at 15 minutes: { n: calls that leaned, ok: right, checked, inBand }. */
  checkTotals() {
    const all = this._tallyAll();
    return Object.fromEntries([1, 3].map((h) => [h, { n: all[h].n, ok: all[h].ok, checked: all[h].checked, inBand: all[h].inBand }]));
  }

  /** What kind of day this is for the stock, as far as the calendars know. */
  _kind(/** @type {string} */ symbol) {
    try {
      return (this.kindOf && this.kindOf(symbol)) || "";
    } catch (_) {
      return "";
    }
  }
  /** That day in words, with how the band has held on such days (it is made to hold 7 outcomes in 10). */
  _kindNote(/** @type {string} */ kind) {
    if (!KINDS[kind]) return [];
    const k = this._tallyAll()[3].kinds[kind];
    const held = k && k.n >= 100 && /** @type {number} */ (k.days) >= 3 ? ` On such days the 15-minute band has held ${Math.round((k.inBand / k.n) * 100)} times in 100 (${k.n} checks over ${k.days} days); it is made to hold 70.` : " Its band has not been measured on enough such days yet.";
    return [`${KINDS[kind]}${held}`];
  }

  /** The stocks followed live: the watchlist and the ones looked at in the last three hours. */
  watching() {
    return this._watch();
  }

  /* --------------------------------------------------------------------------- the forecast for now */
  _levels(/** @type {Fc} */ fc, /** @type {number} */ prevClose) {
    /** @type {{ name: string, price: number }[]} */ const out = [];
    const px = fc.anchor.price;
    if (fc.day) {
      if (num(fc.day.high) && fc.day.high > px * 1.0004) out.push({ name: "Day high", price: fc.day.high });
      if (num(fc.day.low) && fc.day.low < px * 0.9996) out.push({ name: "Day low", price: fc.day.low });
      if (num(fc.day.vwap)) out.push({ name: "VWAP", price: fc.day.vwap });
    }
    if (num(prevClose)) out.push({ name: "Previous close", price: prevClose });
    const step = px < 200 ? 5 : px < 1000 ? 10 : px < 3000 ? 50 : 100;
    const up = Math.ceil(px / step) * step;
    const dn = Math.floor(px / step) * step;
    if (up > px) out.push({ name: `Round ${up}`, price: up });
    if (dn < px && dn > 0) out.push({ name: `Round ${dn}`, price: dn });
    return out;
  }

  _evidence(/** @type {string} */ symbol, /** @type {number} */ now) {
    const ev = {};
    try {
      const n = /** @type {Feeds} */ (this.market).social && typeof /** @type {NonNullable<Feeds["social"]>} */ (/** @type {Feeds} */ (this.market).social).forSymbol === "function" ? /** @type {NonNullable<Feeds["social"]>} */ (/** @type {Feeds} */ (this.market).social).forSymbol(symbol) : null;
      if (n && n.mentions >= 2 && num(n.sentiment)) ev.news = Math.max(-1, Math.min(1, n.sentiment));
    } catch (_) {
      /* no news */
    }
    try {
      const last = this.ai && this.ai.ensemble && typeof this.ai.ensemble.last === "function" ? this.ai.ensemble.last("live", symbol) : null;
      if (last && last.final && num(last.final.score) && last.at && now - Date.parse(last.at) < 45 * 60000) ev.aiLive = Math.max(-1, Math.min(1, last.final.score / 100));
    } catch (_) {
      /* no AI read on record */
    }
    return ev;
  }

  async _todayBars(/** @type {string} */ symbol) {
    const rec = await this.market._recentBars(symbol);
    const conv = (/** @type {Bar} */ b) => ({ t: msOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    return { today: (rec.today || []).map(conv), prior: (rec.prior || []).map(conv) };
  }

  /** The profile of a stock the model has not studied (not in the NIFTY 100): from what is at hand. */
  _fallbackProfile(/** @type {Bar[]} */ prior, /** @type {DayBar[]} */ daily) {
    /** @type {number[]} */ const rets = [];
    // 30 Dec 2026: a session's first bar is measured from its own open, as the trained profiles are. The bars of two sessions
    // were joined, so the overnight gap counted as one 5-minute move: after a 1.5% gap the usual move came out 1.6 times too
    // large (3.6 times after a 4% result-day gap), and every input, the forecast move and the band with it.
    for (let i = 0; i < prior.length; i += 1) {
      const first = i === 0 || istDate(prior[i].t) !== istDate(prior[i - 1].t);
      const from = first ? prior[i].o : prior[i - 1].c;
      if (from > 0) rets.push((prior[i].c - from) / from);
    }
    if (rets.length < 40) return null;
    const rms = Math.sqrt(rets.reduce((a, x) => a + x * x, 0) / rets.length);
    const last = (daily || []).slice(-20);
    const ranges = last.map((/** @type {DayBar} */ c) => (c.h - c.l) / c.c).filter(num);
    return { sigma: rms, day: ranges.length ? ranges.reduce((a, b) => a + b, 0) / ranges.length : rms * 15, beta: 1, vol: null };
  }

  /**
   * The raw forecast pieces for a stock, or { reason }.
   * @returns {Promise<ComputeResult>}
   */
  async _compute(/** @type {string} */ symbol) {
    const m = this._usable();
    if (!m) {
      const old = this.model();
      return { reason: old && old.W ? "The forecaster is learning again with its new inputs (it retrains by itself from the stored history); forecasts return in a few minutes." : "The forecaster has not learned yet. It learns from the NIFTY 100's stored 5-minute history (Paper trading downloads it) and is ready a few minutes after that." };
    }
    if (!this._connected()) return { reason: "The 15-minute forecast needs live prices: connect Zerodha." };
    const now = this.now();
    const today = istDate(now);
    if (!this.isTradingDay(today)) return { reason: "The market is shut today; forecasts resume on the next trading day at 9:20.", closed: true };
    const { today: bars0, prior } = await this._todayBars(symbol);
    const done = bars0.filter((/** @type {TodayBarsTodayRow} */ b) => b.t + H.BAR <= now + 1000);
    const min = minuteOfDay(now);
    if (!done.length) return { reason: min < 9 * 60 + 15 ? "The market opens at 9:15; the first forecast comes at 9:20, after the first 5-minute bar." : "No finished 5-minute bar yet today; the first forecast comes at 9:20.", closed: min >= OPEN_TO };
    // continuous trading ends at 3:15 PM in a stock with a closing auction, at 3:30 PM in the rest (market/session.js)
    const closeSlot = liveCloseSlot(closeSlotOf(prior), /** @type {string} */ (prior.length ? istDate(prior[prior.length - 1].t) : null), today);
    const closeMin = SESSION.OPEN_MIN + closeSlot * 5;
    if (min >= closeMin + 5) return { reason: closeSlot < H.SESSION_BARS ? `Continuous trading in this stock ended at ${SESSION.clockOf(closeMin)} (its closing auction follows); the next forecast comes at 9:20 on the next trading day.` : "The market has closed; the next forecast comes at 9:20 on the next trading day.", closed: true };
    // reliability guards (8 Dec 2026): a forecast is never made from bars that stopped coming, nor for a stock that is not trading
    const lastEnd = done[done.length - 1].t + H.BAR;
    if (now - lastEnd > 2 * H.BAR + 60000 && min < closeMin) return { reason: `Zerodha's 5-minute bars for this stock are late: the newest finished one ended at ${SESSION.clockOf(minuteOfDay(lastEnd))}. The forecast waits for fresh bars rather than forecasting from old ones.`, stale: true };
    const tail = done.slice(-3);
    if (tail.length === 3 && tail.every((/** @type {TodayBarsTodayRow} */ b) => b.h === b.l && !(b.v > 0))) return { reason: "No trades in this stock for the last 15 minutes (a halt, or locked at its price band): there is no movement to forecast.", stale: true };
    /** @type {DayBar[]} */ let daily = [];
    try {
      daily = ((await this.market.daily(symbol)).candles || []).filter((/** @type {DayBar} */ c) => String(c.t).slice(0, 10) < today);
    } catch (_) {
      /* the stored profile still stands */
    }
    const prof = (m.profiles || {})[symbol] || this._fallbackProfile(prior.length ? prior : done, daily);
    if (!prof) return { reason: "Too little price history on this stock for a forecast." };
    const closes = daily.map((/** @type {DayBar} */ c) => c.c);
    // 30 Dec 2026: yesterday's close is the price the model was TRAINED on: the close of the last 5-minute bar of the last
    // session (market/horizon dayStat). The daily candle's close is the exchange's official one (an average of the last half
    // hour), often 0.1–0.2% away, and the gap, the pivot and the CPR inputs were measured from it: a different scale from the
    // one the weights were fitted on, every bar of every day. The daily candle stands in only when no earlier bars are at hand.
    const barClose = prior.length && prior[prior.length - 1].c > 0 ? prior[prior.length - 1].c : null;
    const prevClose = barClose !== null ? barClose : closes.length ? closes[closes.length - 1] : null;
    let barClose2 = null;
    if (barClose !== null) {
      const lastDay = istDate(prior[prior.length - 1].t);
      for (let i = prior.length - 1; i >= 0 && barClose2 === null; i -= 1) if (istDate(prior[i].t) !== lastDay) barClose2 = prior[i].c;
    }
    const prev2 = barClose2 !== null && barClose2 > 0 ? barClose2 : closes.length > 1 ? closes[closes.length - 2] : null;
    const ten = closes.length > 10 ? closes[closes.length - 11] : null;
    const dayR = prof.day || prof.sigma * 15;
    let mk = null;
    try {
      const ix = await this._todayBars(INDEX);
      if (ix.today.length) mk = H.marketFromBars(ix.today.filter((/** @type {TodayBarsTodayRow} */ b) => b.t + H.BAR <= now + 1000));
    } catch (_) {
      mk = null; // without the index the market inputs stay at zero
    }
    // said on the screen when the index's bars are missing at the stock's last bar: the market's own move is then left out
    const lastSlot = H.slotOf(done[done.length - 1].t);
    const marketMissing = !mk || !num(mk[lastSlot]);
    const ctx = /** @type {Ctx} */ ({
      sigma: prof.sigma,
      day: prof.day,
      beta: prof.beta,
      vol: prof.vol,
      prevClose,
      prevDayRet: prevClose && prev2 ? (prevClose - prev2) / prev2 : null,
      trend: prevClose && ten ? (prevClose / ten - 1) / (dayR * Math.sqrt(10)) : 0,
      mkt: mk,
    });
    // for the researched inputs: yesterday's high and low (from the daily candles, else the stored history), the usual
    // distance from the open and the same-time-of-day returns (from the stored sessions before today)
    const earlier = this._priorFor(symbol, today);
    const y = daily.length ? daily[daily.length - 1] : null;
    ctx.prevHigh = y && num(y.h) ? y.h : earlier ? earlier.prevHigh : null;
    ctx.prevLow = y && num(y.l) ? y.l : earlier ? earlier.prevLow : null;
    ctx.noise = earlier ? earlier.noise : null;
    ctx.tod = earlier ? earlier.tod : null;
    // continuous trading ends today when it ended on the last session — or, on the first day of new rules, when the table says
    ctx.closeSlot = closeSlot;
    const live = m.live || { bias: {}, tilt: {} };
    const evidence = this._evidence(symbol, now);
    let tilt = 0;
    for (const [k, v] of Object.entries(evidence)) tilt += ((live.tilt || {})[k] || 0) * v;
    const own = (live.bias || {})[symbol];
    const bias = own ? own.bias : 0;
    // the stock's own correction is learned apart for 5 minutes (from the 5-minute checks) and for 15 and beyond
    const bias1 = own && num(own.b1) ? own.b1 : 0;
    const biasK = H.HORIZONS.map((h) => (h <= 1 ? bias1 : h === 2 ? (bias1 + bias) / 2 : bias));
    const stockScale = m.stockCal && m.stockCal.on ? H.stockScaleOf((m.stockCal.recs || {})[symbol]) : 1;
    // the recorded order book and open interest as of the last finished bar: shown always, added to the forecast only once proven
    const flow = this._flowFor(symbol, done[done.length - 1].t + H.BAR);
    const tilts = flow && flow.on && flow.tilts ? flow.tilts : null;
    const probe = H.forecastFrom(done, /** @type {HCtx} */ (ctx), m, { bias: biasK, tilt, tilts, levels: [], stockScale });
    if (!probe) return { reason: "The forecast could not be made from today's bars." };
    const fc = H.forecastFrom(done, /** @type {HCtx} */ (ctx), m, { bias: biasK, tilt, tilts, levels: this._levels(/** @type {Fc} */ (/** @type {unknown} */ (probe)), prevClose), stockScale });
    // today's rows bar by bar, for the early calls (they read the same inputs, turned to face the move)
    const rows = H.dayRows(done, /** @type {HCtx} */ (ctx), { targets: false, stride: 1 });
    // `bars` and `ctx`: the finished bars and their context, for the evidence desk (server/evidence.js reads its techniques from them)
    const late = now - lastEnd > H.BAR + 90000; // one bar missing: still forecast, and said
    return { fc: /** @type {Fc} */ (/** @type {unknown} */ (fc)), rows, bars: done, ctx, evidence, tilt, bias, bias1, prevClose, now, flow, flowTilt: tilts ? tilts[H.HORIZONS.indexOf(3)] || 0 : 0, flowTilt1: tilts ? tilts[H.HORIZONS.indexOf(1)] || 0 : 0, marketMissing, late };
  }

  /** How far the price may go: the lines of market/aheadrange.js, and the range it keeps within 95 times in 100 (market/sure.js). */
  _ahead(/** @type {string} */ symbol, /** @type {ComputeResult} */ r) {
    const fc = /** @type {Fc} */ (r.fc);
    const { price, slot } = fc.anchor;
    const ahead = AH.aheadOf({ price, sigmaPct: fc.sigma, slot, pace: fc.pace });
    if (!ahead) return null;
    const usual = r.ctx && r.ctx.vol ? r.ctx.vol[slot] : null;
    const bar = (r.bars || [])[(r.bars || []).length - 1];
    const stay = SURE.stayOf({ price, sigmaPct: fc.sigma, slot, pace: fc.pace, volume: slot > 0 && bar ? SURE.volumeOf(bar.v, usual) : 0, eve: this._eve(symbol, fc.sigma), scale: this.stayScale ? this.stayScale() : null });
    return { ...ahead, stay };
  }

  /** How fast the stock's last session ran (market/pace.js), 0 = usual; worked out once a day. */
  _eve(/** @type {string} */ symbol, /** @type {number} */ sigmaPct) {
    const today = istDate(this.now());
    const hit = this._eves.get(symbol);
    if (hit && hit.today === today) return hit.pace;
    let pace = 0;
    try {
      const last = this._days(symbol).filter(([d]) => d < today).slice(-1)[0];
      if (last) pace = SURE.paceOf(H.cleanBars(last[1]), sigmaPct / 100);
    } catch (_) {
      pace = 0; // as on a usual day
    }
    if (this._eves.size > 400) this._eves.clear();
    this._eves.set(symbol, { today, pace });
    return pace;
  }

  _flowFor(/** @type {string} */ symbol, /** @type {number} */ endMs) {
    try {
      const f = typeof this.flow === "function" ? this.flow() : this.flow;
      return f && typeof f.tiltFor === "function" ? f.tiltFor(symbol, endMs) : null;
    } catch (_) {
      return null; // the forecast never waits on, or fails with, the recorder
    }
  }

  /** The "why" list: which inputs pushed the 15-minute move, in words, biggest first. */
  _why(/** @type {Fc} */ fc, /** @type {ModelOut} */ m, /** @type {number} */ h) {
    const k = H.tIndex(`r${h}`);
    if (k < 0 || !fc || !fc.x) return [];
    /** @type {OutRow[]} */ const out = [];
    H.FEATURES.slice(1).forEach((f, i) => {
      const v = fc.x[/** @type {keyof Shape2} */ (f)];
      const c = m.W[k][i + 1] * v * (m.slope ? m.slope[k] : 1);
      if (!num(c) || Math.abs(c) < 0.004) return;
      const w = WHY[f];
      if (!w) return;
      // the words state the fact (which side the reading is on); `side` is which way the model takes it — they can differ
      // (a price far above VWAP is a fact that can push the forecast DOWN)
      out.push({ key: f, pushSigma: r4(c), side: c > 0 ? "up" : "down", text: v > 0 ? w[0] : w[1] });
    });
    return out.sort((a, b) => Math.abs(b.pushSigma) - Math.abs(a.pushSigma)).slice(0, 5);
  }

  /**
   * The forecast for one stock, with its record: what the Desk and Research show. Keeps the forecast in the record when
   * the bar is new, and asks nothing of Zerodha beyond the stock's own bars (shared for twenty seconds).
   */
  async view(/** @type {string} */ symbol) {
    if (!SYMBOL_RE.test(symbol)) throw new HorizonError("That is not a valid symbol.", "invalid");
    const now = this.now();
    this._opened.set(symbol, now);
    const m = this._usable();
    const base = this._baseView(symbol, m);
    const hit = this._cache.get(symbol);
    if (hit && now - hit.at < 15000 && sameBar(hit.at, now)) return this._withLive({ ...base, ...hit.part }, hit, symbol, now);
    let part;
    let fcNow = null;
    try {
      const r = await this._compute(symbol);
      fcNow = r && r.fc ? r.fc : null;
      this._remember(symbol, r, now);
      if (!r.fc) part = { available: false, reason: r.reason, closed: Boolean(r.closed) };
      else {
        const head = /** @type {Head} */ (H.headline(/** @type {HeadIn} */ (/** @type {unknown} */ (r.fc)), now));
        const call = H.callOf(/** @type {Parameters<typeof H.callOf>[0]} */ (/** @type {unknown} */ (head)));
        const k = head ? H.HORIZONS.indexOf(head.h) : -1;
        const grade = k >= 0 && m.validation ? this._gradeLine(m.validation.horizons[k], call, /** @type {NonNullable<Head>} */ (head).h) : null;
        // the 5-minute call: the first bar end at least 2½ minutes away (so always 2½ to 7½ minutes ahead)
        const head5 = /** @type {Head} */ (H.headline(/** @type {HeadIn} */ (/** @type {unknown} */ (r.fc)), now, 2.5));
        const call5 = H.callOf(/** @type {Parameters<typeof H.callOf>[0]} */ (/** @type {unknown} */ (head5)));
        const k5 = head5 ? H.HORIZONS.indexOf(head5.h) : -1;
        const grade5 = k5 >= 0 && m.validation ? this._gradeLine(m.validation.horizons[k5], call5, /** @type {NonNullable<Head>} */ (head5).h) : null;
        r.kind = this._kind(symbol);
        this._keep(symbol, r, now);
        this._flush();
        part = {
          available: Boolean(head),
          studied: Boolean((m.profiles || {})[symbol]),
          reason: head ? "" : "The session is too close to its end for a 15-minute forecast.",
          closed: false,
          asOf: iso(now),
          anchor: { at: iso(r.fc.anchor.end), price: r.fc.anchor.price },
          sigmaPct: r.fc.sigma,
          ahead: this._ahead(symbol, r),
          headline: head ? { minutesAhead: head.minutesAhead, at: iso(head.at), h: head.h, price: head.price, pct: head.pct, low: head.low, high: head.high, pUp: head.pUp, sdPct: head.sd, call, reach: head.reach ? { minutes: head.reach.minutes, up: head.reach.up, down: head.reach.down } : null, grade, cost: costOf(head.pct) } : null,
          headline5: head5 ? { minutesAhead: Math.max(1, Math.round((head5.at - now) / 60000)), at: iso(head5.at), h: head5.h, price: head5.price, pct: head5.pct, low: head5.low, high: head5.high, pUp: head5.pUp, sdPct: head5.sd, call: call5, grade: grade5, cost: costOf(head5.pct) } : null,
          horizons: Object.values(r.fc.horizons).map((x) => ({ minutes: x.minutes, at: iso(/** @type {number} */ (x.at)), price: x.price, pct: x.pct, low: x.low, high: x.high, pUp: x.pUp })),
          reach: Object.values(r.fc.reach).map((x) => ({ minutes: x.minutes, up: x.up, down: x.down })),
          levels: r.fc.levels,
          day: r.fc.day,
          why: head ? this._why(r.fc, m, head.h) : [],
          why5: head5 ? this._why(r.fc, m, head5.h) : [],
          evidence: { news: /** @type {EvidenceOut} */ (r.evidence).news ?? null, aiLive: /** @type {EvidenceOut} */ (r.evidence).aiLive ?? null, tilt: r4(r.tilt), bias: r4(r.bias) },
          // the order book and open interest the recorder read at the bar's close; `inUse` only once they have proved themselves
          flow: r.flow && r.flow.read ? { ...r.flow.read, inUse: Boolean(r.flow.on), tilt: r4(r.flowTilt), gain15: r.flow.gain ?? null, scored: r.flow.evidence || 0 } : null,
          // reliability notes (8 Dec 2026): what the forecast could not see, said plainly
          notes: [
            ...this._kindNote(/** @type {string} */ (r.kind)),
            ...(r.marketMissing ? ["NIFTY 50's 5-minute bars were not available just now, so the market's own move is left out of this forecast."] : []),
            ...((m.profiles || {})[symbol] ? [] : [`The forecaster has not studied this stock (it learns from the ${Object.keys(m.profiles || {}).length || 100} stocks it stores): its usual moves are guessed from the last few sessions, and its record on other stocks does not vouch for this one.`]),
            ...(r.late ? ["The newest 5-minute bar has not arrived from Zerodha yet: this forecast starts from the bar before it."] : []),
          ],
        };
      }
    } catch (err) {
      part = { available: false, reason: err.message || "The forecast could not be made." };
    }
    const entry = { at: now, part: /** @type {View} */ (/** @type {unknown} */ (part)), fc: /** @type {Fc | null} */ (fcNow) };
    this._cache.set(symbol, entry);
    if (this._cache.size > 80) this._cache.clear();
    return this._withLive(/** @type {View} */ (/** @type {unknown} */ ({ ...base, ...part })), entry, symbol, now);
  }

  /* --------------------------------------------------------------------------- the live-price update (8 Dec 2026) */
  /** The last traded price of a stock now, from the live stream or a quote (shared for a few seconds), or null. */
  async _livePrice(/** @type {string} */ symbol, /** @type {number} */ now) {
    if (!this.market || typeof this.market.quotes !== "function") return null;
    try {
      const r = await this.market.quotes([symbol]);
      const q = r && r.quotes ? r.quotes[symbol] : null;
      if (!q || !num(q.last) || q.last <= 0) return null;
      const t = q.time ? String(q.time) : "";
      const tradeAt = t ? Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(t) ? t : `${t.replace(" ", "T")}+05:30`) : NaN;
      const age = num(tradeAt) ? now - tradeAt : null;
      return {
        price: q.last,
        at: now,
        tradeAt: num(tradeAt) ? tradeAt : null,
        age,
        streamed: Boolean(q.streamed),
        upper: num(q.upperCircuit) && q.upperCircuit > 0 ? q.upperCircuit : null,
        lower: num(q.lowerCircuit) && q.lowerCircuit > 0 ? q.lowerCircuit : null,
        // no trade for three minutes: the last price is not the price now (an illiquid moment), so it is not used
        stale: num(age) && age > 3 * 60000,
      };
    } catch (_) {
      return null;
    }
  }

  /** The live-price update's record (the service that learns it, server/nowcast.js), or null. */
  _nowcastModel() {
    try {
      const own = /** @type {Horizon & Given} */ (this);
      const n = typeof own.nowcast === "function" ? own.nowcast() : own.nowcast;
      return n && typeof n.model === "function" ? n : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * The view with the live price: the forecast updated with the price traded now (market/nowcast.js). The update LEADS the
   * headline only once the evening replay of the recorded sessions has proved it misses less than the bar's own forecast at
   * 5 and at 15 minutes; until then the bar's forecast leads and the update's record is shown beside it.
   */
  async _withLive(/** @type {View} */ view, /** @type {{ at: number, part: View, fc: Fc | null }} */ entry, /** @type {string} */ symbol, /** @type {number} */ now) {
    if (!view || !view.available || !entry || !entry.fc) return view;
    const out = /** @type {Shown} */ ({ ...view, notes: [...(view.notes || [])] });
    let live = null;
    try {
      live = await this._livePrice(symbol, now);
    } catch (_) {
      live = null;
    }
    const svc = this._nowcastModel();
    /** @type {SummaryOut | null} */ let record = null;
    let model = null;
    try {
      model = svc ? svc.model() : null;
      record = N.summary(model);
    } catch (_) {
      record = null;
    }
    const circuit = live && (live.upper || live.lower) ? { upper: live.upper, lower: live.lower } : null;
    // 30 Dec 2026: a range that has lately held less than it promises says so here, on the forecast, and not only in Site health
    for (const [id, name] of [["f15", "15-minute"], ["f30", "30-minute"]]) {
      const own = /** @type {Horizon & Given} */ (this);
      const p = typeof own.promise === "function" ? own.promise(id) : null;
      if (p && p.verdict === "broken") out.notes.push(`The ${name} range held ${p.held}% of the time over the last ${p.days} sessions, not the ${p.promise}% it promises: read it as wider than drawn.`);
    }
    if (live && live.upper && live.price >= live.upper - 0.001) out.notes.push(`At its upper price band (₹${live.upper}): it cannot trade higher today, so no forecast goes above it.`);
    if (live && live.lower && live.price <= live.lower + 0.001) out.notes.push(`At its lower price band (₹${live.lower}): it cannot trade lower today, so no forecast goes below it.`);
    /** @type {UpdateOut | null} */ let upd = null;
    let why = "";
    if (!live) why = "No live price for this stock just now.";
    else if (live.stale) why = `No trade for ${Math.round(/** @type {number} */ (live.age) / 60000)} minutes: the last price is not the price now.`;
    else {
      upd = N.update(/** @type {Parameters<typeof N.update>[0]} */ (/** @type {unknown} */ (entry.fc)), live, model, { circuit: /** @type {{ upper: number, lower: number } | null} */ (circuit) });
      if (upd && upd.reason) {
        why = upd.reason;
        upd = null;
      }
    }
    const leads = Boolean(upd && record && record.leads);
    out.livePrice = live ? { price: live.price, at: iso(live.at), tradeAt: live.tradeAt ? iso(live.tradeAt) : null, streamed: live.streamed, stale: Boolean(live.stale) } : null;
    out.nowcast = {
      leads,
      available: Boolean(upd),
      reason: upd ? "" : why,
      at: upd ? iso(/** @type {number} */ (upd.at)) : null,
      price: upd ? upd.price : null,
      moveSincePct: upd ? upd.moveSincePct : null,
      elapsedMin: upd ? upd.elapsedMin : null,
      horizons: upd ? Object.values(/** @type {NonNullable<typeof upd.horizons>} */ (upd.horizons)).map((/** @type {Ahead1} */ x) => ({ minutes: x.minutes, at: iso(x.at), price: x.price, pct: x.pct, low: x.low, high: x.high, pUp: x.pUp, share: x.share })) : [],
      record,
    };
    if (!leads) return out;
    const head = /** @type {Head} */ (H.headline(/** @type {HeadIn} */ (/** @type {unknown} */ (upd)), now));
    const head5 = /** @type {Head} */ (H.headline(/** @type {HeadIn} */ (/** @type {unknown} */ (upd)), now, 2.5));
    const shape = (/** @type {Head} */ hd, /** @type {string} */ group) => {
      if (!hd) return null;
      const call = H.callOf(/** @type {Parameters<typeof H.callOf>[0]} */ (/** @type {unknown} */ (hd)));
      return {
        minutesAhead: Math.max(1, Math.round((hd.at - now) / 60000)),
        at: iso(hd.at),
        h: hd.h,
        price: hd.price,
        pct: hd.pct,
        low: hd.low,
        high: hd.high,
        pUp: hd.pUp,
        sdPct: hd.sd,
        call,
        reach: hd.reach ? { minutes: hd.reach.minutes, up: hd.reach.up, down: hd.reach.down } : null,
        grade: this._gradeLineNow(/** @type {SummaryLong} */ (record && /** @type {Record<string, SummaryLong>} */ (/** @type {unknown} */ (record))[group]), call),
        cost: costOf(hd.pct),
        basis: "live",
        from: { price: /** @type {NonNullable<typeof upd>} */ (upd).price, at: iso(/** @type {number} */ (/** @type {NonNullable<typeof upd>} */ (upd).at)) },
      };
    };
    // the bar's own headlines stay beside the updated ones (what the check scores; what the consensus blend reads)
    out.barHeadline = view.headline || null;
    out.barHeadline5 = view.headline5 || null;
    if (head) out.headline = shape(head, N.groupOf(H.HORIZONS.indexOf(head.h)));
    if (head5) out.headline5 = shape(head5, N.groupOf(H.HORIZONS.indexOf(head5.h)));
    return out;
  }

  /** The grade line of an updated call: how often such a call was right on the replayed recorded sessions. */
  _gradeLineNow(/** @type {SummaryLong | SummaryShort} */ g, /** @type {CallOfOut} */ call) {
    if (!g || !call || !call.p) return null;
    const bin = (g.bins || []).find((b) => call.p >= b.lo && call.p < (b.hi >= 1 ? 1.0001 : b.hi));
    if (!bin || !bin.calls) return { statedP: call.p, calls: 0, acc: null, text: "Updated with the live price: the replayed record has almost no call this strong yet, so how reliable one is cannot be said — treat it as unproven." };
    return { statedP: call.p, calls: bin.calls, acc: bin.acc, text: `Updated with the live price. When such an updated call leaned this strongly (${Math.round(bin.lo * 100)}–${Math.round(bin.hi * 100)}%) on recorded sessions it had not learned from, it was right ${Math.round(/** @type {number} */ (bin.acc) * 100)}% of the time (${bin.calls.toLocaleString("en-IN")} calls), judged against the price at the moment of the call.` };
  }

  /** The part of a view that does not need the market: the record and what has been learned. */
  _baseView(/** @type {string} */ symbol, /** @type {ModelOut | null} */ m) {
    const mine = [...this._recs().values()].filter((r) => r.symbol === symbol && r.settled).sort((a, b) => b.anchorEnd - a.anchorEnd);
    const st = m && m.stockStat ? m.stockStat[symbol] : null;
    return {
      symbol,
      trained: Boolean(m),
      live: this._liveStats(),
      own: this._liveStats(symbol),
      stock: st && st.n ? { n: st.n, dirAcc: st.moved === 0 ? null : r4(st.hit / (st.moved ?? st.n)), missPct: r4(st.miss / st.n), naivePct: r4(st.naive / st.n) } : null,
      history: mine.slice(0, 10).map((r) => this._row(r)),
      checks: this._checks(symbol, mine),
      learning: this._learning(m),
      rule:
        "The model looks at the stock's last hour of 5-minute bars — price, volume, RSI, VWAP, where it sits in the day's range, the time of day, the market's own move and the researched set-ups (the 5-minute opening range of a stock in play, the move out of its usual range for the time of day, the first half-hour's pull on the close, what it did at this time on recent days, yesterday's pivot levels) — and has learned from about a million examples from every NIFTY 100 stock how such moments turned out 5 to 30 minutes later. It forecasts the close, the high and the low; the band aims to hold 70% of outcomes. Every evening it forecasts the whole day again before looking at it, is scored on that, then learns it. It is a probability, not a promise: the screen shows how often it has really been right.",
    };
  }

  /** @returns {GradeLineResult | null} */
  _gradeLine(/** @type {SummariseEvalRow} */ sum, /** @type {CallOfOut} */ call, /** @type {number | null} */ h = null) {
    if (!sum || !call || !call.p) return null;
    // 30 Dec 2026: the live record first. The test on past sessions is of the model alone; what the screen shows also carries the
    // stock's own correction, the news, the order book and the trees, and only the live calls were made with all of it.
    const live = h ? this._tallyAll()[h].bins.find((b) => call.p >= b.lo && call.p < (b.hi >= 1 ? 1.0001 : b.hi)) : null;
    if (live && live.calls >= GRADE_CALLS && /** @type {number} */ (live.days) >= GRADE_DAYS) return { statedP: call.p, calls: live.calls, acc: /** @type {number | null} */ (live.acc), from: "live", text: `Forecasts shown live that leaned this strongly (${Math.round(live.lo * 100)}–${Math.round(live.hi * 100)}%) were right about the side ${Math.round(/** @type {number} */ (live.acc) * 100)}% of the time (${live.calls.toLocaleString("en-IN")} calls, ${live.days} sessions).` };
    const bin = (sum.bins || []).find((b) => call.p >= b.lo && call.p < (b.hi >= 1 ? 1.0001 : b.hi));
    if (!bin || !bin.calls) return { statedP: call.p, calls: 0, acc: null, text: "It made almost no call this strong on the sessions it was tested on, so its record cannot say how reliable one is: treat it as unproven." };
    return { statedP: call.p, calls: bin.calls, acc: bin.acc, text: `When the model leaned this strongly (${Math.round(bin.lo * 100)}–${Math.round(bin.hi * 100)}%) on sessions it had not seen, it was right ${Math.round(/** @type {number} */ (bin.acc) * 100)}% of the time (${bin.calls.toLocaleString("en-IN")} calls).` };
  }

  /** @returns {Learning} */
  _learning(/** @type {ModelOut | null} */ m) {
    if (!m || !m.W) return { trained: false };
    /** @type {Partial<NonNullable<typeof m.validation>>} */ const v = m.validation || {};
    return {
      trained: true,
      trainedAt: m.trainedAt,
      lastDate: m.lastDate,
      examples: m.rows,
      daysLearned: (m.learned && m.learned.days) || 0,
      lastLearnedAt: m.learned ? m.learned.lastAt : null,
      stocks: v.stocks || null,
      sessions: v.sessions || null,
      testedFrom: v.from,
      testedTo: v.to,
      bandScale: m.bandScale,
      recipe: m.recipe || 1,
      bandK: Array.isArray(m.bandK) ? m.bandK : null,
      temp: Array.isArray(m.temp) ? m.temp : null,
      nowcast: (() => {
        try {
          const svc = this._nowcastModel();
          return svc ? N.summary(svc.model()) : null;
        } catch (_) {
          return null;
        }
      })(),
      experts: this._experts(m),
      contest: this._contest(m),
      trees: B.summaryOf(m.boost, H.TARGETS),
      stockScales: m.stockCal ? { on: Boolean(m.stockCal.on), stocks: Object.keys(m.stockCal.recs || {}).length, gainPct: m.stockCal.se && m.stockCal.se[0] > 0 ? r2(((m.stockCal.se[0] - m.stockCal.se[1]) / m.stockCal.se[0]) * 100) : 0 } : null,
      market: m.market || "average",
      touch: m.touch ? H.touchTable(m.touch) : null,
      lessons: this._lessons(m),
      // 30 Dec 2026: how many stocks carry a correction of their own, and whether each reading's tilt passed its test, so the
      // effect of the stricter tests can be read off the live record (they were not in any report)
      live: m.live
        ? (() => {
            const own = Object.values(m.live.bias || {});
            return {
              n: m.live.n || 0,
              tilt: m.live.tilt || {},
              tiltTest: m.live.tiltTest || null,
              corrected: { stocks: own.length, at15: own.filter((b) => b && b.bias).length, at5: own.filter((b) => b && b.b1).length, sessionsMost: own.reduce((a, b) => Math.max(a, (b && b.days) || 0), 0) },
            };
          })()
        : null,
    };
  }

  /** The contest between the candidate models: which is in use and how the others did on the same unseen rows. */
  _contest(/** @type {Neu} */ m) {
    if (!m || !m.arena) return null;
    const tot = m.arena.se.map((r) => r.reduce((a, b) => a + b, 0));
    const ci = H.CANDIDATES.findIndex((c) => c.id === m.champion);
    const best = tot[ci] || 0;
    return {
      examples: m.arena.n,
      inUse: m.champion,
      name: H.CANDIDATES[ci]?.name || m.champion,
      changed: m.changed || null,
      candidates: H.CANDIDATES.map((c, i) => ({ id: c.id, name: c.name, inUse: i === ci, moreErrorPct: best > 0 && tot[i] > 0 ? r2(((tot[i] - best) / best) * 100) : null })),
    };
  }

  /** How strongly each input moves the 15-minute call: its weight times how much the input usually varies (from the sums). */
  _drivers(/** @type {Neu} */ m, /** @type {number} */ h = 3) {
    const k = H.tIndex(`r${h}`);
    const st = m.stats;
    if (k < 0 || !st || !st.w) return [];
    const D = H.D;
    /** @type {{ key: string, effect: number }[]} */ const out = [];
    for (let i = 1; i < D; i += 1) {
      const mean = st.xtx[i] / st.w; // the first row of the sums is Σ x, because the first input is always 1
      const sd = Math.sqrt(Math.max(0, st.xtx[i * D + i] / st.w - mean * mean));
      const eff = m.W[k][i] * sd * (m.slope ? m.slope[k] : 1);
      if (num(eff) && Math.abs(eff) > 0.002) out.push({ key: H.FEATURES[i], effect: r4(eff) });
    }
    return out.sort((/** @type {{ key: string, effect: number }} */ a, /** @type {{ key: string, effect: number }} */ b) => Math.abs(b.effect) - Math.abs(a.effect));
  }

  /**
   * What the forecaster has measured, in plain sentences: the same lines go on the board, into the learning record in the
   * database and into the trading-skills file every AI feature reads. Nothing here is a promise: each line is a count.
   */
  _lessons(/** @type {Neu} */ m) {
    if (!m || !m.W || !m.validation) return [];
    const pct = (/** @type {number} */ x, /** @type {number} */ d = 1) => (num(x) ? `${(x * 100).toFixed(d)}%` : "—");
    const v = m.validation;
    const h15 = (v.horizons || []).find((x) => x.h === 3) || /** @type {Partial<SummariseEvalRow>} */ ({});
    const strong = (h15.bins || []).filter((/** @type {SummariseEvalRowBin} */ b) => b.lo >= 0.7);
    const sCalls = strong.reduce((/** @type {number} */ a, /** @type {SummariseEvalRowBin} */ b) => a + b.calls, 0);
    const sRight = strong.reduce((/** @type {number} */ a, /** @type {SummariseEvalRowBin} */ b) => a + b.right, 0);
    /** @type {string[]} */ const lines = [];
    lines.push(`Tested on ${(h15.n || 0).toLocaleString("en-IN")} examples from sessions it had not seen (${v.from} to ${v.to}, ${v.stocks} stocks): 15 minutes ahead the direction was right ${pct(/** @type {number} */ (h15.dirAcc))} of the time (a coin is 50%)${sCalls ? `; when it leaned 70% or more it was right ${pct(sRight / sCalls)} of ${sCalls.toLocaleString("en-IN")} calls` : ""}; its average miss was ${num(h15.missPct) ? h15.missPct.toFixed(3) : "—"}% against ${num(h15.naivePct) ? h15.naivePct.toFixed(3) : "—"}% for "no move"; its 70% band held ${pct(/** @type {number} */ (h15.coverage), 0)}.`);
    const c = this._contest(m);
    if (c) lines.push(`Model in use: ${c.name}. It missed least on ${c.examples.toLocaleString("en-IN")} unseen examples${c.candidates.filter((x) => !x.inUse && x.moreErrorPct != null).length ? ` (${c.candidates.filter((x) => !x.inUse && x.moreErrorPct != null).map((x) => `${x.name}: ${/** @type {number} */ (x.moreErrorPct) >= 0 ? "+" : ""}${x.moreErrorPct}% error`).join("; ")})` : ""}. The contest is counted again every evening.`);
    const ex = this._experts(m);
    if (ex) {
      const on = ex.horizons.filter((x) => x.weight > 0);
      lines.push(on.length ? `Time-of-day experts are blended in: ${on.map((x) => `${x.minutes} min at ${Math.round(x.weight * 100)}% (error cut ${x.gainPct}%)`).join(", ")}.` : "Time-of-day experts (opening hour, midday, from 2:00 PM) did not beat the single model on unseen sessions, so they are not used.");
    }
    const tr = B.summaryOf(m.boost, H.TARGETS);
    if (tr) lines.push(tr.inUse ? `Decision trees (gradient boosting on what the straight-line model still misses: thresholds, interactions, the time of day) are in use for ${tr.inUse} of ${tr.targets.length} forecasts: ${tr.targets.filter((/** @type {SummaryOfTarget} */ t) => t.on).map((/** @type {SummaryOfTarget} */ t) => `${t.target} error cut ${t.cutPct}%`).join(", ")} — measured on sessions they had not seen.` : "Decision trees were grown on what the model still misses, but on unseen sessions they did not cut the miss, so they are not used.");
    if (m.stockCal) lines.push(m.stockCal.on ? `Each stock's own scale is in use (${Object.keys(m.stockCal.recs || {}).length} stocks): forecasts made with them missed less on unseen sessions.` : "Per-stock scales did not make the forecasts miss less on unseen sessions, so every stock is read with the pooled model alone.");
    /** @type {Record<string, string>} */ const words = {
      r1: "the last 5 minutes rose", r3: "the last 15 minutes rose", r6: "the last half hour rose", r12: "the last hour rose", fromOpen: "the price is above the open", gap: "it opened above yesterday's close", vwap: "the price is above VWAP", pos: "the price is high in the day's range", rsi: "RSI is high", vol: "volume is heavier than usual for the time", volDir: "heavy volume is behind a rise", vnow: "recent bars are wider than usual", tOpen: "it is the opening hour", tClose: "it is the closing hour", m3: "the market rose in the last 15 minutes", m6: "the market rose in the last half hour", prevDay: "yesterday was an up day", trend: "the last ten days drifted up",
      clv: "the last bar closed near its high", clv3: "the last three bars closed near their highs", wick: "the last bar was rejected from above (a long upper wick)", z20: "the price is stretched above its 20-bar mean", orb: "the price is above the opening range", r1sq: "the last bar was an unusually big rise", rsiX: "RSI is past 70", dHigh: "there is room left to the day's high", dLow: "the price is far above the day's low",
    };
    const top = this._drivers(m).filter((/** @type {{ key: string, effect: number }} */ d) => words[d.key]).slice(0, 6);
    if (top.length) lines.push(`What moved the next 15 minutes most, measured (and the opposite holds for the opposite condition): ${top.map((/** @type {{ key: string, effect: number }} */ d) => `when ${words[d.key]}, the price tends to be ${d.effect > 0 ? "higher" : "lower"} (strength ${Math.abs(d.effect).toFixed(3)})`).join("; ")}. Strength is in units of the stock's usual 5-minute move.`);
    const days = this.docs.items(DAYS).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10);
    const accs = days.map((d) => d.horizons.find((/** @type {Shape3} */ x) => x.h === 3)?.dirAcc).filter(num);
    if (accs.length) lines.push(`The last ${accs.length} evening${accs.length === 1 ? "" : "s"} (every NIFTY 100 stock, each day forecast before it was learned): direction right ${pct(accs.reduce((a, b) => a + b, 0) / accs.length)} on average, best day ${pct(Math.max(...accs))}, worst ${pct(Math.min(...accs))}.`);
    const ss = Object.entries(m.stockStat || {}).filter(([, s]) => s.n >= 300).map(([sym, s]) => ({ sym, acc: s.hit / (s.moved ?? s.n) }));
    if (ss.length >= 8) {
      ss.sort((a, b) => b.acc - a.acc);
      lines.push(`It has read these stocks best so far: ${ss.slice(0, 4).map((x) => `${x.sym} ${pct(x.acc)}`).join(", ")}; and these worst: ${ss.slice(-4).map((x) => `${x.sym} ${pct(x.acc)}`).join(", ")}.`);
    }
    lines.push("A 15-minute move is mostly noise: these are measured frequencies from past sessions, not promises. Trust a call as far as its tested hit rate, and never without a stop.");
    return lines;
  }

  /** Keep what was learned: a record in the database, and the findings in the trading-skills file the AI features read. */
  _teach(/** @type {Neu} */ m, /** @type {string} */ kind, /** @type {{ days?: string[] }} */ extra = {}) {
    const lessons = this._lessons(m);
    const at = iso(this.now());
    try {
      const h15 = (m.validation?.horizons || []).find((x) => x.h === 3) || /** @type {Partial<SummariseEvalRow>} */ ({});
      this.docs.putItems(LEARNING, [{ id: `${at}|${kind}`, at, kind, lastDate: m.lastDate, examples: m.rows, champion: m.champion, contest: this._contest(m), experts: this._experts(m), stockScales: m.stockCal ? { on: Boolean(m.stockCal.on), se: m.stockCal.se } : null, bandScale: m.bandScale, slope: m.slope, tested15: { dirAcc: h15.dirAcc, missPct: h15.missPct, naivePct: h15.naivePct, coverage: h15.coverage }, drivers: this._drivers(m).slice(0, 12), lessons, ...extra }]);
      const all = this.docs.items(LEARNING).sort((a, b) => (a.at < b.at ? 1 : -1));
      if (all.length > 200) this.docs.removeItems(LEARNING, all.slice(200).map((r) => r.id));
    } catch (err) {
      this.log.error(`[horizon] the learning record was not saved: ${err.message}`);
    }
    if (this.playbook && lessons.length) {
      try {
        this.playbook.setSection(SECTION, lessons.map((l) => `- ${l}`).join("\n"));
      } catch (err) {
        this.log.error(`[horizon] the skills file was not updated: ${err.message}`);
      }
    }
    return lessons;
  }

  /** The time-of-day experts: how far each horizon's forecast leans on them, and what that was measured to gain. */
  _experts(/** @type {Neu} */ m) {
    const seg = m && m.seg;
    if (!seg || !seg.alpha) return null;
    const ev = seg.evidence;
    return {
      examples: ev ? ev.n : 0,
      ready: seg.W.map((w, i) => ({ part: H.SEGMENTS[i], ready: Boolean(w) })),
      horizons: H.HORIZONS.map((h, k) => {
        const row = ev && ev.se[k] ? ev.se[k] : null;
        const i = H.ALPHAS.indexOf(seg.alpha[k]);
        return { minutes: h * 5, weight: seg.alpha[k], gainPct: row && row[0] > 0 && i > 0 ? r2(((row[0] - row[i]) / row[0]) * 100) : 0 };
      }),
    };
  }

  /* --------------------------------------------------------------------------- keeping and scoring */
  /**
   * The price on the stream at this moment, kept beside the bar's close (no request is made for it): the bench judges a lean from it.
   * @returns {{ lp?: number }}
   */
  _seen(/** @type {string} */ symbol) {
    try {
      const t = this.market && typeof this.market._liveQuote === "function" ? this.market._liveQuote(symbol) : null;
      return t && num(t.last) && t.last > 0 ? { lp: t.last } : {};
    } catch (_) {
      return {};
    }
  }

  _keep(/** @type {string} */ symbol, /** @type {ComputeOut} */ r, /** @type {number} */ now) {
    const fc = /** @type {Fc} */ (r.fc);
    if (this._anchor.get(symbol) === fc.anchor.end || !settled(fc.anchor.end, now)) return;
    this._anchor.set(symbol, fc.anchor.end);
    const id = `${istDate(now)}|${symbol}|${fc.anchor.end}`;
    if (this._recs().has(id)) return;
    /** @type {Record<string, HorizonT2>} */ const horizons = {};
    for (const [h, x] of Object.entries(fc.horizons)) horizons[h] = { price: x.price, low: x.low, high: x.high, pct: x.pct, pUp: x.pUp, at: x.at };
    /** @type {Record<string, { up: number, down: number }>} */ const reach = {};
    for (const [h, x] of Object.entries(fc.reach)) reach[h] = { up: x.up.price, down: x.down.price };
    const rec = { id, date: istDate(now), symbol, anchorEnd: fc.anchor.end, madeAt: iso(now), price: fc.anchor.price, ...this._seen(symbol), sigma: fc.sigma, bucket: fc.bucket, horizons, reach, evidence: r.evidence, tilt: r4(r.tilt), bias: r4(r.bias), bias1: r4(r.bias1 || 0), flowTilt: r4(r.flowTilt || 0), flowTilt1: r4(r.flowTilt1 || 0), flow: r.flow && r.flow.read ? { imb: r.flow.read.imb, oi15: r.flow.read.oi15Pct } : null, settled: false, actual: null, ...(r.kind ? { kind: r.kind } : {}) };
    this._rev = (this._rev || 0) + 1;
    this._recs().set(id, rec);
    this._pending = this._pending || [];
    this._pending.push(rec);
  }

  _flush() {
    if (this._pending && this._pending.length) {
      this.docs.putItems(COLLECTION, /** @type {Parameters<FileDocs["putItems"]>[1]} */ (this._pending));
      /** @type {object[]} */
      this._pending = [];
    }
  }

  _row(/** @type {Shape4} */ r) {
    const a = (r.actual || {})[3] || (r.actual || {})[4] || null;
    const f = r.horizons[3] || r.horizons[4] || null;
    return { at: iso(r.anchorEnd), price: r.price, forecast: f ? f.price : null, actual: a ? a.price : null, missPct: a ? a.miss : null, inBand: a ? a.inBand : null, right: a ? a.right : null, pUp: f ? f.pUp : null, v5: this._check(r, 1), v15: this._check(r, 3) };
  }

  /* --------------------------------------------------------------------------- the check: was each forecast right? */
  /** One kept forecast at one horizon, with what happened and the verdict (null until its time has come). */
  _check(/** @type {Shape4} */ r, /** @type {number} */ h) {
    const f = (r.horizons || {})[h];
    const a = (r.actual || {})[h];
    const v = H.verdictOf(/** @type {Kept} */ (/** @type {unknown} */ (f)), a);
    return v ? { made: iso(r.anchorEnd), for: iso(/** @type {number} */ (f.at)), minutes: h * 5, from: r.price, ...v } : null;
  }

  /** The check's totals over every stock followed (kept until the record changes). */
  _tallyAll() {
    if (this._tally && this._tally.rev === (this._checkedRev || 0)) return this._tally.v; // only a check changes it, not each forecast kept
    /** @type {Record<string, Shape6>} */ const v = {};
    for (const h of H.HORIZONS) v[h] = { n: 0, ok: 0, checked: 0, inBand: 0, kinds: {}, bins: H.BINS.slice(0, -1).map((lo, b) => ({ lo, hi: Math.min(1, H.BINS[b + 1]), calls: 0, right: 0, days: /** @type {Set<string>} */ (new Set()) })) };
    for (const r of this._recs().values()) {
      if (!r.settled || !r.actual) continue;
      for (const h of H.HORIZONS) {
        const x = H.verdictOf((r.horizons || {})[h], r.actual[h]);
        if (!x) continue;
        const t = v[h];
        t.checked += 1;
        if (x.inBand) t.inBand += 1;
        if (r.kind) {
          const k = t.kinds[r.kind] || (t.kinds[r.kind] = { n: 0, inBand: 0, days: /** @type {Set<string>} */ (new Set()) });
          k.n += 1;
          k.inBand += x.inBand ? 1 : 0;
          /** @type {Set<string>} */ (k.days).add(r.date);
        }
        if (!x.side) continue;
        t.n += 1;
        if (x.ok) t.ok += 1;
        const b = t.bins.find((c) => x.p >= c.lo && x.p < (c.hi >= 1 ? 1.0001 : c.hi));
        if (b) {
          b.calls += 1;
          b.right += x.ok ? 1 : 0;
          /** @type {Set<string>} */ (b.days).add(r.date);
        }
      }
    }
    for (const t of Object.values(v)) for (const b of t.bins) Object.assign(b, { days: /** @type {Set<string>} */ (b.days).size, acc: b.calls ? r4(b.right / b.calls) : null });
    for (const t of Object.values(v)) for (const k of Object.values(t.kinds)) k.days = /** @type {Set<string>} */ (k.days).size;
    this._tally = { rev: this._checkedRev || 0, v };
    return v;
  }

  /**
   * For the screen: the last checked forecasts of a stock at 5 and at 15 minutes — correct or not, by the one rule —
   * the count of the last twenty, the count over every stock, and what the last check taught.
   * @param mine the stock's settled records, newest first
   */
  _checks(/** @type {string} */ symbol, /** @type {Shape4[]} */ mine) {
    const all = this._tallyAll();
    const side = (/** @type {number} */ h) => {
      const list = mine.map((r) => this._check(r, h)).filter(Boolean);
      const l20 = list.slice(0, 20);
      const leaned = l20.filter((x) => /** @type {Verdict} */ (x).side);
      const ok = leaned.filter((x) => /** @type {Verdict} */ (x).ok).length;
      const inBand = l20.filter((x) => /** @type {Verdict} */ (x).inBand).length;
      const t = all[h];
      return {
        minutes: h * 5,
        last: list[0] || null,
        recent: list.slice(0, 8),
        // of the last twenty: how many named a side, how many of those were right, and how many ended inside the band
        n: leaned.length,
        ok,
        pct: leaned.length ? r4(ok / leaned.length) : null,
        band: { n: l20.length, ok: inBand, pct: l20.length ? r4(inBand / l20.length) : null },
        all: { n: t.n, ok: t.ok, pct: t.n ? r4(t.ok / t.n) : null, band: { n: t.checked, ok: t.inBand, pct: t.checked ? r4(t.inBand / t.checked) : null } },
      };
    };
    const taught = mine.find((r) => r.learned);
    let learned = null;
    if (taught) {
      const L = /** @type {NonNullable<Shape4["learned"]>} */ (taught.learned);
      const sg = (/** @type {number} */ x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(3)}σ`;
      const moved = (/** @type {number[]} */ p) => (Math.abs(p[1] - p[0]) < 0.0005 ? `stays ${sg(p[1])}` : `moved ${sg(p[0])} → ${sg(p[1])}`);
      learned = {
        at: iso(taught.anchorEnd),
        n: L.n,
        b5: L.b5,
        b15: L.b15,
        text: `Learned from the last check (right or wrong, every check counts): ${symbol}'s own correction for 5 minutes ${moved(L.b5)}, for 15 minutes ${moved(L.b15)} — from ${L.n} checked forecast${L.n === 1 ? "" : "s"} of this stock. After the close the whole model learns today's bars of every NIFTY 100 stock again.`,
      };
    }
    return { rule: CHECK_RULE, h5: side(1), h15: side(3), learned };
  }

  /** Write what happened beside every forecast whose time has come. */
  async score() {
    const now = this.now();
    const due = [...this._recs().values()].filter((r) => !r.settled && !r.void && now >= r.anchorEnd - H.BAR + (H.MAXH + 1) * H.BAR + 20000);
    if (!due.length) return 0;
    /** @type {Map<string, Shape4[]>} */ const bySym = new Map();
    for (const r of due) /** @type {Shape4[]} */ (bySym.get(r.symbol) || bySym.set(r.symbol, []).get(r.symbol)).push(r);
    let scored = 0;
    const today = istDate(now);
    /** @type {Shape4[]} */ const just = []; // the records checked in this pass
    const m0 = this._usable();
    const was = JSON.parse(JSON.stringify((m0 && m0.live && m0.live.bias) || {})); // each stock's correction before this pass
    for (const [sym, list] of bySym) {
      let bars = null;
      const dates = [...new Set(list.map((r) => r.date))];
      for (const date of dates) {
        try {
          if (date === today && this._connected()) bars = (await this._todayBars(sym)).today;
          else bars = await this._storedDay(sym, date);
        } catch (_) {
          bars = null;
        }
        for (const r of list.filter((x) => x.date === date)) {
          if (!bars || !bars.length) {
            if (date < today && now - r.anchorEnd > 3 * 86400000) {
              r.void = true;
              this._pending = (this._pending || []).concat([r]);
            }
            continue;
          }
          const actual = H.settle(/** @type {Parameters<typeof H.settle>[0]} */ (/** @type {unknown} */ (r)), bars);
          if (Object.keys(actual).length) {
            r.actual = /** @type {Record<string, Actual>} */ (/** @type {unknown} */ (actual));
            r.settled = true;
            this._pending = (this._pending || []).concat([r]);
            just.push(r);
            scored += 1;
          } else if (date < today) {
            // a finished session without a bar after this call: it can never be checked, and is not asked for again
            r.void = true;
            this._pending = (this._pending || []).concat([r]);
          }
        }
      }
    }
    if (scored) {
      this._rev = (this._rev || 0) + 1;
      this._checkedRev = (this._checkedRev || 0) + 1;
      this._learnLive();
      // what each check taught: the stock's own correction before and after it (kept with the forecast)
      const m1 = this._usable();
      const is = (m1 && m1.live && m1.live.bias) || {};
      for (const r of just) {
        const a = was[r.symbol] || {};
        const b = is[r.symbol] || {};
        r.learned = { n: b.n || 0, b5: [a.b1 || 0, b.b1 || 0], b15: [a.bias || 0, b.bias || 0] };
      }
      const at15 = just.map((r) => H.verdictOf(/** @type {Kept} */ (/** @type {unknown} */ (r.horizons[3])), r.actual[3])).filter((x) => x && x.side);
      this.log.log(`[horizon] ${scored} forecasts checked (at 15 minutes ${at15.length} named a side, ${at15.filter((x) => /** @type {Verdict} */ (x).ok).length} right) and learned from`);
    }
    this._prune();
    this._flush();
    return scored;
  }

  _prune() {
    const cut = istDate(this.now() - KEEP_DAYS * 86400000);
    const old = [...this._recs().values()].filter((r) => r.date < cut).map((r) => r.id);
    if (old.length) {
      this._checkedRev = (this._checkedRev || 0) + 1;
      old.forEach((id) => this._recs().delete(id));
      this.docs.removeItems(COLLECTION, old);
    }
  }

  /**
   * Learn from the forecasts that were really made: each stock's own bias (how much its outcomes ran above or below the
   * forecasts, shrunk until there are many) and how much the news mood and the AI's live read are worth (a shrunk
   * regression of what was missed on each). Nothing here exists before the forecasts do: no history holds them.
   */
  _learnLive() {
    const m = this._usable();
    if (!m) return;
    const recs = [...this._recs().values()].filter((r) => r.settled && r.actual && r.actual[3] && r.horizons[3]);
    /** @type {Record<string, Bia>} */ const bias = {};
    /** @type {Map<string, Shape4[]>} */ const by = new Map();
    for (const r of recs) /** @type {Shape4[]} */ (by.get(r.symbol) || by.set(r.symbol, []).get(r.symbol)).push(r);
    for (const [s, list] of by) {
      let sum = 0;
      let sq = 0;
      // σ units: + the price went higher than the model alone said (the forecast shown also carried the bias and the tilt)
      /** @type {Map<string, { s: number, n: number }>} */ const days = new Map(); // session → { s: the sum of its misses, n }
      /** @type {Map<string, { s: number, n: number }>} */ const days1 = new Map();
      const into = (/** @type {Map<string, { s: number, n: number }>} */ m_, /** @type {string} */ date, /** @type {number} */ e) => {
        const d = m_.get(date) || { s: 0, n: 0 };
        d.s += e;
        d.n += 1;
        m_.set(date, d);
      };
      for (const r of list) {
        const e = (r.actual[3].pct - r.horizons[3].pct) / r.sigma + (r.bias || 0) + (r.tilt || 0) + (r.flowTilt || 0);
        sum += e;
        sq += e * e;
        into(days, r.date, e);
      }
      const n = list.length;
      // the same for the 5-minute forecasts: what the model alone missed at 5 minutes, shrunk until there are many
      let sum1 = 0;
      let sq1 = 0;
      let n1 = 0;
      for (const r of list) {
        if (!r.actual[1] || !r.horizons[1]) continue;
        const e = (r.actual[1].pct - r.horizons[1].pct) / r.sigma + (num(r.bias1) ? r.bias1 : r.bias || 0) + (r.tilt || 0) + (r.flowTilt1 || 0);
        sum1 += e;
        sq1 += e * e;
        n1 += 1;
        into(days1, r.date, e);
      }
      const raw = r4(Math.max(-0.4, Math.min(0.4, (sum / n) * (n / (n + 40)))));
      const raw1 = n1 ? r4(Math.max(-0.4, Math.min(0.4, (sum1 / n1) * (n1 / (n1 + 40))))) : 0;
      // 15 Dec 2026: a correction is used only when it is told apart from chance. Before, a stock followed for a morning got
      // a correction from a few dozen checks — mostly that morning's drift — and with it a lean made of noise. The test is the
      // mean miss against its own standard error (two of them, the usual 95% bar); the 15-minute checks overlap (one every
      // 5 minutes, each 15 minutes long), so three of them count as one.
      const t = BIAS_T(sum, sq, n, 3);
      const t1 = BIAS_T(sum1, sq1, n1, 1);
      const d15 = BIAS_DAY_TEST(days);
      const d5 = BIAS_DAY_TEST(days1);
      const on = Math.abs(t) >= BIAS_MIN_T && d15.days >= BIAS_MIN_DAYS && Math.abs(d15.t) >= BIAS_DAY_T;
      const on1 = Math.abs(t1) >= BIAS_MIN_T && d5.days >= BIAS_MIN_DAYS && Math.abs(d5.t) >= BIAS_DAY_T;
      bias[s] = { n, bias: on ? raw : 0, n1, b1: on1 ? raw1 : 0, raw, raw1, t: r4(t), t1: r4(t1), days: d15.days, tDays: r4(d15.t), tDays1: r4(d5.t) };
    }
    // 30 Dec 2026: a reading's worth is tested before it is used, on what it really varies over. The mood of the news is one value
    // per stock per day, and its 15-minute checks overlap: sixty checks are three stock-days. With no test at all, one stock
    // drifting for a day gave every stock with that mood +0.2 to +0.4 of a usual move (a stated lean) in seven worlds of ten
    // where news says nothing. Now each stock-day is one observation (its mean reading, its mean miss); thirty of them over five
    // sessions are the least, and the slope must stand three standard errors from zero. And the second reading is fitted on
    // what the first leaves over: fitted apart on the same miss, two readings that agree were each given the whole effect.
    /** @type {Record<string, number>} */ const tilt = {};
    /** @type {Record<string, News>} */ const tiltTest = {};
    /** @type {Map<string, number>} */ const explained = new Map(); // forecast id → what the readings fitted so far already account for
    for (const key of ["news", "aiLive"]) {
      let se = 0;
      let see = 0;
      let n = 0;
      /** @type {Map<string, { e: number, res: number, n: number }>} */ const cells = new Map(); // "stock|session" → { e, res, n }
      for (const r of recs) {
        const e = r.evidence && r.evidence[key];
        if (!num(e)) continue;
        // what the forecast missed, before the tilt was added, less what an earlier reading explains
        const res = (r.actual[3].pct - r.horizons[3].pct) / r.sigma + (r.tilt || 0) - (explained.get(r.id) || 0);
        se += e * res;
        see += e * e;
        n += 1;
        const ck = `${r.symbol}|${r.date}`;
        const c = cells.get(ck) || { e: 0, res: 0, n: 0 };
        c.e += e;
        c.res += res;
        c.n += 1;
        cells.set(ck, c);
      }
      let sxy = 0;
      let sxx = 0;
      const pts = [];
      for (const c of cells.values()) {
        const x = c.e / c.n;
        const y = c.res / c.n;
        pts.push([x, y]);
        sxy += x * y;
        sxx += x * x;
      }
      const k = pts.length;
      const slope = sxx > 0 ? sxy / sxx : 0;
      const rss = pts.reduce((a, [x, y]) => a + (y - slope * x) ** 2, 0);
      const err = k > 2 && sxx > 0 ? Math.sqrt(rss / (k - 1) / sxx) : 0;
      const t = err > 0 ? slope / err : 0;
      const sessions = new Set([...cells.keys()].map((ck) => ck.slice(ck.lastIndexOf("|") + 1))).size;
      const on = n >= 60 && k >= TILT_MIN_CELLS && sessions >= TILT_MIN_DAYS && Math.abs(t) >= TILT_T;
      tilt[key] = on ? r4(Math.max(-0.5, Math.min(0.5, se / (see + 30)))) : 0;
      tiltTest[key] = { checks: n, stockDays: k, sessions, t: r4(t), on };
      if (tilt[key]) {
        for (const r of recs) {
          const e = r.evidence && r.evidence[key];
          if (num(e)) explained.set(r.id, (explained.get(r.id) || 0) + tilt[key] * e);
        }
      }
    }
    m.live = { n: recs.length, bias, tilt, tiltTest, at: iso(this.now()) };
    this._saveModel(m);
  }

  /**
   * Counts from the forecasts that were really made (all stocks, or one).
   * @returns {LiveStatsResult}
   */
  _liveStats(/** @type {string | null} */ symbol = null) {
    const recs = [...this._recs().values()].filter((r) => r.settled && r.actual && r.actual[3] && (!symbol || r.symbol === symbol));
    if (!recs.length) return { n: 0 };
    let hit = 0;
    let dirN = 0;
    let band = 0;
    let miss = 0;
    let naive = 0;
    let sN = 0;
    let sHit = 0;
    for (const r of recs) {
      const a = r.actual[3];
      const f = r.horizons[3];
      if (a.right !== null && a.right !== undefined) {
        dirN += 1;
        hit += a.right ? 1 : 0;
        const side = Math.max(f.pUp, 1 - f.pUp);
        if (side >= 0.7) {
          sN += 1;
          sHit += a.right ? 1 : 0;
        }
      }
      band += a.inBand ? 1 : 0;
      miss += Math.abs(a.miss);
      naive += Math.abs(a.pct);
    }
    return { n: recs.length, dirAcc: dirN ? r4(hit / dirN) : null, coverage: r4(band / recs.length), missPct: r4(miss / recs.length), naivePct: r4(naive / recs.length), strongN: sN, strongAcc: sN ? r4(sHit / sN) : null };
  }

  /* --------------------------------------------------------------------------- the board */
  board() {
    const m = this._usable();
    const days = this.docs.items(DAYS).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 40);
    const h = this._historyStore();
    return {
      trained: Boolean(m),
      learning: this._learning(m),
      validation: m && m.validation ? m.validation : null,
      days: days.map((d) => ({ date: d.date, rows: d.rows, bandScale: d.bandScale, h15: d.horizons.find((/** @type {Shape3} */ x) => x.h === 3) || null, h30: d.horizons.find((/** @type {Shape3} */ x) => x.h === 6) || null })),
      live: this._liveStats(),
      job: this.jobView(),
      history: h ? { stocks: h.status().stocks, expected: h.status().expected, sessions: h.status().sessions, to: h.status().to } : null,
      error: this.lastError,
    };
  }

  /**
   * What is waiting: a (re)training, or sessions in the stored history that the model has not learned yet. For the supervisor.
   * @returns {PendingResult}
   */
  pending() {
    const busy = Boolean(this._job && !this._job.finishedAt);
    const h = this._historyStore();
    if (!h) return { busy, train: false, learn: false, to: null };
    let st;
    try {
      st = h.status();
    } catch (_) {
      return { busy, train: false, learn: false, to: null };
    }
    const m = this._usable();
    // 8 Dec 2026: learn only up to the session nine stocks in ten already hold (`fullTo`), not the newest of any one stock
    const to = learnTo(/** @type {St} */ (/** @type {unknown} */ (st)));
    return { busy, train: !m && st.stocks >= 30 && st.sessions >= 60, learn: Boolean(m && to && to > m.lastDate), to: to || null, lastDate: m ? m.lastDate : null };
  }

  /* --------------------------------------------------------------------------- the clock */
  _watch() {
    // the stocks opened last come first: theirs is the forecast someone is waiting for (29 Dec 2026)
    const since = this.now() - 3 * 3600000;
    const opened = [...this._opened].filter(([, at]) => at >= since).sort((a, b) => b[1] - a[1]);
    const set = new Set(opened.slice(0, 5).map(([s]) => s));
    try {
      (this.market.watchlist ? this.market.watchlist() : []).forEach((/** @type {string} */ s) => set.add(s));
    } catch (_) {
      /* no watchlist */
    }
    for (const [s] of opened) set.add(s);
    return [...set].filter((s) => SYMBOL_RE.test(s) && !/^DEMO/.test(s)).slice(0, MAX_LIVE);
  }

  /** One forecast per followed stock per finished bar: each is kept, so each is scored and taught from. */
  async sweep() {
    let made = 0;
    for (const s of this._watch()) {
      try {
        const r = await this._compute(s);
        if (r.fc) {
          r.kind = this._kind(s);
          this._keep(s, r, this.now());
          made += 1;
        }
      } catch (_) {
        /* one stock's failure does not stop the rest */
      }
    }
    this._flush();
    return made;
  }

  async tickOnce() {
    const now = this.now();
    const today = istDate(now);
    const min = minuteOfDay(now);
    const live = this._connected();
    const slot = `${today}|${Math.floor(min / 5)}`;
    if (live && this.isTradingDay(today) && min >= OPEN_FROM && min <= OPEN_TO && this._usable() && slot !== this._sweepSlot && now % H.BAR >= 10000) {
      this._sweepSlot = slot;
      const n = await this.sweep();
      if (n && min % 30 < 5) this.log.log(`[horizon] ${n} forecasts kept for ${today} ${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`);
    }
    if (now - this._scoreAt >= 5 * 60000) {
      this._scoreAt = now;
      await this.score();
    }
    // the evening: the day's bars are in the history → forecast it with the morning's model, score that, learn it
    if (this.isTradingDay(today) && min >= LEARN_FROM && this._dailyAt !== today && this._usable() && !(this._job && !this._job.finishedAt) && !(this.guard && this.guard.wait("horizon-learn", "itself"))) {
      const h = this._historyStore();
      if (h) {
        this._dailyAt = today;
        try {
          if (h.needs().length && live) await h.sync({ trigger: "the forecaster" });
          await this.learnDays({ trigger: "itself" });
        } catch (err) {
          this._dailyAt = "";
          this.log.error(`[horizon] evening learning: ${err.message}`);
        }
      }
    }
    // never trained: do it as soon as the history is there (and again every five weeks)
    if (now - this._tryAt >= 30 * 60000 && !(this._job && !this._job.finishedAt) && !(this.guard && this.guard.wait("horizon-train", "itself"))) {
      const m = this.model();
      const old = m && m.trainedAt && now - Date.parse(m.trainedAt) > RETRAIN_DAYS * 86400000 && !(m.kept && m.kept.at && now - Date.parse(m.kept.at) < RETRAIN_DAYS * 86400000);
      const h = this._historyStore();
      // `m.boost === undefined`: a model trained before the decision trees existed — trained again once, so it gets them
      // `recipe` older than H.RECIPE (8 Dec 2026): trained again once with the honest recipe; the old model serves meanwhile
      if ((!m || !m.W || m.version !== H.MODEL_VERSION || old || m.boost === undefined || (m.W && m.version === H.MODEL_VERSION && (m.recipe || 1) < H.RECIPE) || this._indexCame(m, /** @type {Shape5} */ (/** @type {unknown} */ (h)))) && h) {
        const st = h.status();
        if (st.stocks >= 30 && st.sessions >= 60) {
          this._tryAt = now;
          this.train({ trigger: "itself" }).catch(() => {});
        }
      }
    }
  }

  /** The index's year has arrived since a model was trained without it: it is trained once more, on the series it reads live. */
  _indexCame(/** @type {ReadOut} */ m, /** @type {Shape5} */ h) {
    if (!m || !m.W || m.market === INDEX || !this.index || typeof this.index.sessions !== "function") return false;
    const st = h.status();
    return st.sessions >= 60 && this.index.sessions() >= st.sessions * 0.95;
  }

  start() {
    if (this.timer) return;
    this.timer = barTimer(() => {
      // one round at a time (a sweep longer than its slot no longer starts a second beside it), and a round stuck for
      // 15 minutes is let go so the service carries on (server/heal.js)
      if (!this._heal) this._heal = guardedTick("horizon", () => this.tickOnce(), { ms: 15 * 60000, log: this.log });
      this._heal.tick();
    }, 10000); // the sweep is due this long after a bar ends (tickOnce)
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { Horizon, COLLECTION, DAYS, MODEL, LEARNING, SECTION, keepOldModel };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./robot/history").HistoryStore>} HistoryStore */
/** @typedef {import("./types/records").Stored} ReadOut */
/** @typedef {import("./market/boost").GrowTreeOut} GrowTreeOut */
/** @typedef {import("./market/boost").SummaryOfOut} SummaryOfOut */
/** @typedef {import("./market/boost").SummaryOfTarget} SummaryOfTarget */
/** @typedef {import("./market/flow").BookNowLean} BookNowLean */
/** @typedef {import("./market/horizon").CallOfOut} CallOfOut */
/** @typedef {import("./market/horizon").DayStatOut} DayStatOut */
/** @typedef {import("./market/horizon").EmptyEvalOut} EmptyEvalOut */
/** @typedef {import("./market/horizon").HeadlineOut} HeadlineOut */
/** @typedef {import("./market/horizon").ProfileOut} ProfileOut */
/** @typedef {import("./market/horizon").SummariseEvalRowBin} SummariseEvalRowBin */
/** @typedef {import("./market/horizon").SummariseEvalRow} SummariseEvalRow */
/** @typedef {import("./market/horizon").ToJSONOut} ToJSONOut */
/** @typedef {import("./market/horizon").TouchTableRow} TouchTableRow */
/** @typedef {import("./market/nowcast").SummaryLong} SummaryLong */
/** @typedef {import("./market/nowcast").SummaryOut} SummaryOut */
/** @typedef {import("./market/nowcast").SummaryShort} SummaryShort */
/** @typedef {import("./market/nowcast").UpdateOut} UpdateOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {Omit<Flow, "read">} FlowForRead */
/** @typedef {NonNullable<ReturnType<Horizon["_historyStore"]>>} HistoryStoreOut */
/** @typedef {ComputeResult} ComputeOut */
/** @typedef {{ stocks: number, expected?: number, sessions: number, to: string | null, current?: number, deep?: number, bars?: number, kb?: number, from?: string | null, fullTo?: string | null, asOf?: string, complete?: boolean, upToDate?: boolean, membership?: string, again?: number, jumps?: number, running?: boolean, job?: null, error?: string }} St */
/** @typedef {{ stocks: number, sessions: number, to: string, running?: boolean, expected?: number }} Status */
/** @typedef {{ version: number, champion: string, Wall: number[][][], arena: { n: number, se: number[][] }, stockCal: StockCal, trainedAt: string, lastDate: string, stats: ToJSONOut, W: number[][], resSd: number[][], z70: number[], slope: number[], bandScale: number, recipe: number, market: string, bandT?: number[][], bandK?: number[], temp?: number[], tempEv?: { n: number, ll: number[][] }, profiles: Record<string, Profile>, seg: Seg, live: Live, validation: Validation, learned: { days: number, lastAt: string | null, last?: string }, touch: number[][][][], rows: number, boost: Boost, changed?: null, stockStat?: Record<string, StockStat> }} Neu */
/** @typedef {{ on: boolean, recs: Record<string, { pp: number, pa: number }>, se: number[], n: number }} StockCal */
/** @typedef {{ sigma: number, day: number, beta: number, vol: number[], closes: ((string | number)[])[], n: number, lastDate: string }} Profile */
/** @typedef {{ stats: ToJSONOut[], W: (number[][] | null)[], alpha: number[], evidence: { n: number, se: number[][] } }} Seg */
/** @typedef {{ bias: Record<string, Bia>, tilt: { news?: number, aiLive?: number }, n: number, tiltTest?: { news: News, aiLive: News }, at: string }} Live */
/** @typedef {{ n: number, bias: number, n1: number, b1: number, raw: number, raw1: number, t: number, t1: number, days: number, tDays: number, tDays1: number }} Bia */
/** @typedef {{ checks: number, stockDays: number, sessions: number, t: number, on: boolean }} News */
/** @typedef {{ from: string, to: string, trainTo: string, sessions: number, stocks: number, examples: number, horizons: SummariseEvalRow[], pooled: { h: number, skill: number, dirAcc: number }[], recipe: number, split?: string, scales?: string, choose?: number, measure?: number, chooseSessions?: number, measureSessions?: number }} Validation */
/** @typedef {{ on: boolean[], trees: GrowTreeOut[][], record: RecordRow[], trainedRows: number, features: number, trainedAt: string, guard?: { n: number, se0: number[], se1: number[] } }} Boost */
/** @typedef {{ trees: number, gainPick: number, gainJudge: number, judged: number, on: boolean }} RecordRow */
/** @typedef {{ n: number, hit: number, miss: number, naive: number, moved: number }} StockStat */
/** @typedef {{ version: number, recipe: number, boost: Boost | null, W: number[][], validation: { horizons: { h: number, skill: number, dirAcc: number }[] } }} Shape */
/** @typedef {{ read?: FlowForRead, on?: boolean, tilts?: number[] | null, gain?: number | null, evidence: number, at: string, buyShare?: number, imb?: number, oi15Pct?: number, position?: string, inUse?: boolean, tilt?: number, gain15?: number | null, scored?: number, available?: boolean, pressure?: number, label?: string, buyTotal?: number, sellTotal?: number, deltaRatio60Pct?: number, volume60?: number, lean?: BookNowLean, wall?: null, spread?: number, bid?: number, ask?: number, spreadTicks?: number, snapshot?: () => unknown }} Flow */
/** @typedef {{ market: MarketService, docs: FileDocs, history: () => HistoryStore, universe: () => string[], ai?: AiService | null, playbook?: Playbook | null, flow?: (() => FlowSvc | null) | FlowSvc | null, guard?: TrainGuard | null, index?: ({ bars: () => Promise<Bar[]>, sync: () => Promise<void>, sessions: () => number }) | null, isTradingDay?: (d: string) => boolean, kindOf?: ((symbol: string) => string) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {import("./market/horizon").Row} Row2 */
/** @typedef {NonNullable<ReturnType<Horizon["model"]>>} ModelOut */
/** @typedef {{ sigma: number, day: number, beta: number, vol: number[], prevClose: number | null, prevDayRet: number | null, trend: number, mkt: Float64Array | null, prevHigh: number | null, prevLow: number | null, noise: Float64Array | null, tod: Float64Array | null, closeSlot?: number }} Ctx */
/** @typedef {{ anchor: Anchor, sigma: number, bucket: number, pace?: import("./market/pace").Pace, x: Shape2, horizons: Record<string, HorizonT2>, reach: Record<string, Reach>, levels: Level[], day: { high: number, low: number, vwap: number } }} Fc */
/** @typedef {{ t: number, end: number, price: number, slot: number }} Anchor */
/** @typedef {{ r1: number, r3: number, r6: number, r12: number, fromOpen: number, gap: number, vwap: number, pos: number, rsi: number, vol: number, volDir: number, vnow: number, tOpen: number, tClose: number, m3: number, m6: number, prevDay: number, trend: number, clv: number, clv3: number, wick: number, z20: number, orb: number, r1sq: number, rsiX: number, dHigh: number, dLow: number, orb5: number, noise: number, mom30: number, tod1: number, tod3: number, rs: number, ema: number, er: number, pivot: number, pdx: number, cpr: number, gapGo: number, vwSide: number, sqz: number }} Shape2 */
/** @typedef {{ h?: number, minutes?: number, at: string | number, pct: number, price: number, low: number, high: number, pUp?: number, sd?: number, z?: number }} HorizonT2 */
/** @typedef {{ h: number, minutes: number, up: { pct: number, price: number, sd: number }, down: { pct: number, price: number, sd: number } }} Reach */
/** @typedef {{ name: string, price: number, side: string, distPct: number, p15: number, p30: number }} Level */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<Horizon["_todayBars"]>>>["today"]>[number]} TodayBarsTodayRow */
/** @typedef {{ leads: boolean, available: boolean, reason: string, at?: string | null, price?: number | null, moveSincePct?: number | null, elapsedMin?: number | null, record?: import("./types/records").Stored, horizons: { minutes: number, price: number, high: number, low: number }[] }} NowcastShown the live update as the view carries it */
/** @typedef {{ symbol: string, trained?: boolean, live?: LiveStatsOut, own?: LiveStatsOut, stock?: BaseViewStock | null, history?: RowOut[], checks?: ChecksOut, learning?: Learning, rule?: string, available: boolean, reason: string, closed: boolean, studied?: boolean, asOf?: string, anchor: { at: string, price: number }, sigmaPct?: number, headline?: Headline, headline5?: Headline, horizons?: HorizonT2[], reach: Reach2[], levels?: Level[], day?: { high: number, low: number, vwap: number }, why?: WhyRow[], why5?: WhyRow[], evidence: Evidence, flow?: Flow | null, notes?: string[] , livePrice?: { price: number, at: string, tradeAt: string | null, streamed?: boolean, stale: boolean } | null, nowcast?: NowcastShown, barHeadline?: Headline | null, barHeadline5?: Headline | null }} View */
/** @typedef {NonNullable<ReturnType<Horizon["_liveStats"]>>} LiveStatsOut */
/** @typedef {NonNullable<NonNullable<ReturnType<Horizon["_baseView"]>>["stock"]>} BaseViewStock */
/** @typedef {NonNullable<ReturnType<Horizon["_row"]>>} RowOut */
/** @typedef {NonNullable<ReturnType<Horizon["_checks"]>>} ChecksOut */
/** @typedef {{ trained: boolean, trainedAt?: string, lastDate?: string, examples?: number, daysLearned?: number, lastLearnedAt?: string | null, stocks?: number | null, sessions?: number | null, testedFrom?: string, testedTo?: string, bandScale?: number, recipe?: number, bandK?: number[] | null, temp?: number[] | null, nowcast?: SummaryOut | null, experts?: ExpertsOut | null, contest?: ContestOut | null, trees?: SummaryOfOut | null, stockScales?: { on: boolean, stocks: number, gainPct: number } | null, market?: string, touch?: TouchTableRow[] | null, lessons?: string[], live?: Live2 | null }} Learning */
/** @typedef {NonNullable<ReturnType<Horizon["_experts"]>>} ExpertsOut */
/** @typedef {NonNullable<ReturnType<Horizon["_contest"]>>} ContestOut */
/** @typedef {{ n: number, tilt: { news?: number, aiLive?: number }, tiltTest: { news: News, aiLive: News } | null, corrected: Corrected }} Live2 */
/** @typedef {{ stocks: number, at15: number, at5: number, sessionsMost: number }} Corrected */
/** @typedef {{ minutesAhead: number, at: string, h: number, price: number, pct: number, low: number, high: number, pUp: number, sdPct: number, call: CallOfOut, reach: Reach2, grade: GradeLineOut, cost: CostOfOut, basis?: string, from?: { price: number, at: string } }} Headline */
/** @typedef {{ minutes: number, up: { pct: number, price: number, sd: number }, down: { pct: number, price: number, sd: number } }} Reach2 */
/** @typedef {NonNullable<ReturnType<Horizon["_gradeLine"]>>} GradeLineOut */
/** @typedef {NonNullable<ReturnType<typeof costOf>>} CostOfOut */
/** @typedef {NonNullable<ReturnType<Horizon["_why"]>>[number]} WhyRow */
/** @typedef {{ news: null, aiLive: null, tilt: number, bias: number }} Evidence */
/** @typedef {{ h: number, minutes: number, n: number, dirAcc: number, skill: number, missPct: number, naivePct: number, coverage: number, bins: Bin[] }} Shape3 */
/** @typedef {{ lo: number, hi: number, calls: number, right: number, acc?: number | null, days?: Set<string> | number }} Bin */
/** @typedef {{ id: string, date: string, symbol: string, anchorEnd: number, madeAt?: string, price?: number, sigma: number, bucket: number, horizons: Record<string, HorizonT2>, reach: Record<string, { up: number, down: number }>, evidence: { news?: number, aiLive?: number }, tilt?: number, bias?: number, bias1?: number, flowTilt?: number, flowTilt1?: number, flow?: Flow | null, settled?: boolean, actual: Record<string, Actual>, kind: string, learned?: { n: number, b5: number[], b15: number[] }, void?: boolean }} Shape4 */
/** @typedef {{ price: number, pct: number, high: number, low: number, miss: number, inBand: boolean, right: boolean }} Actual */
/** @typedef {{ record: (s: string) => { id: string }, bars: (s: string) => Bar[], status: () => Status, needs: () => unknown[], sync: () => Promise<unknown> }} Shape5 */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<Horizon["_compute"]>>>["ctx"]>} ComputeCtx */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<Horizon["model"]>>["seg"]>["evidence"]>} ModelSegEvidence */
/** @typedef {NonNullable<ReturnType<Horizon["_evidence"]>>} EvidenceOut */
/** @typedef {NonNullable<Awaited<ReturnType<Horizon["_livePrice"]>>>} LivePriceOut */
/** @typedef {NonNullable<NonNullable<ReturnType<Horizon["_experts"]>>["ready"]>[number]} ExpertsReadyRow */
/** @typedef {NonNullable<NonNullable<ReturnType<Horizon["_experts"]>>["horizons"]>[number]} ExpertsHorizon */
/** @typedef {NonNullable<ReturnType<Horizon["board"]>>} BoardOut */
/** @typedef {{ prevClose: number, prevHigh: number, prevLow: number, noise: Float64Array | null, tod: Float64Array }} Ctx2 */
/** @typedef {{ id: string, date: string, at: string, stocks: number, rows: number, bandScale: number, horizons: SummariseEvalRow[], bandK?: number[], asShown?: { h: number, coverage: number | null, bins: SummariseEvalRowBin[] }[] }} DayRecord */
/** @typedef {{ key: string, pushSigma: number, side: string, text: string }} OutRow */
/** @typedef {{ n: number, ok: number, checked: number, inBand: number, kinds: Record<string, { n: number, inBand: number, days: Set<string> | number }>, bins: Bin[] }} Shape6 */
/** @typedef {{ rows: number, sessions: number, stocks: number, validation: Validation, kept?: boolean, why?: string }} TrainResult */
/** @typedef {{ fc?: Fc, rows?: Row2[], bars?: TodayBarsTodayRow[], ctx?: Ctx, evidence?: EvidenceOut, tilt?: number, bias?: number, bias1?: number, prevClose?: number, now?: number, flow?: FlowForOut | null, flowTilt?: number, flowTilt1?: number, marketMissing?: boolean, late?: boolean, reason?: string, stale?: boolean, closed?: boolean, kind?: string }} ComputeResult */
/** @typedef {NonNullable<ReturnType<Horizon["_flowFor"]>>} FlowForOut */
/** @typedef {{ statedP: number, calls: number, acc: number | null, text: string, from?: string }} GradeLineResult */
/** @typedef {{ n: number, dirAcc?: number | null, coverage?: number, missPct?: number, naivePct?: number, strongN?: number, strongAcc?: number | null }} LiveStatsResult */
/** @typedef {{ busy: boolean, train: boolean, learn: boolean, to: string | null, lastDate?: string | null }} PendingResult */
/** @typedef {{ kind: string, trigger: string, phase: string, total: number, done: number, rows: number, startedAt: string, finishedAt: string | null, error: string }} Job */
/** @typedef {{ wait: (name: string, trigger: string) => string, track: <T>(name: string, trigger: string, run: Promise<T>) => Promise<T> }} TrainGuard server/train-guard.js */
/** @typedef {{ tiltFor?: (symbol: string, endMs: number) => Flow | null }} FlowSvc server/recorder.js, as far as it is used here */
/** @typedef {MarketService & { social?: { forSymbol: (symbol: string) => Stored | null } | null }} Feeds */
/** @typedef {import("./types/records").Stored} Stored */
/** @typedef {Parameters<typeof H.dayRows>[1]} HCtx */
/** @typedef {Parameters<typeof H.tempEvidence>[3]} TempArgs */
/** @typedef {Parameters<typeof B.trainBooster>[0]} Booster */
/** @typedef {Parameters<typeof H.headline>[0]} HeadIn */
/** @typedef {Required<NonNullable<ReturnType<typeof H.headline>>> | null} Head a forecast's headline with every field set, or none */
/** @typedef {{ side?: unknown, ok?: boolean, inBand?: boolean }} Verdict */
/** @typedef {{ minutes: number, at: number, price: number, pct: number, low: number, high: number, pUp: number, share?: number }} Ahead1 */
/** @typedef {{ promise?: (id: string) => Stored | null, nowcast?: Stored | (() => Stored | null) | null }} Given set on the object by server/app.js */
/** @typedef {View & { notes: string[], livePrice?: unknown, nowcast?: unknown, barHeadline?: unknown, barHeadline5?: unknown, headline?: any, headline5?: any }} Shown the view as sent, with the live-price update */
/** @typedef {Parameters<typeof H.verdictOf>[0]} Kept one horizon of a kept forecast */
