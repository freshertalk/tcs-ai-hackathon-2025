"use strict";
// Paper trading: the desk's own live call, followed with play money — never real money.
//
//   • Live market: every 5-minute close today, the live call is asked what it says (the same
//     engine and rules as the Desk and the Debrief: enter on a fresh "in play" call at the bar's
//     close, the call's stop, its first target, out on the opposite call or at the 3:15 PM
//     square-off). Each call becomes a paper trade, sized from the paper capital and the risk
//     per trade, and marked to the latest price while it is open.
//   • History: the same engine replayed over the last N finished sessions for the same stocks,
//     each session judged only on what was known before it.
//   • Auto mode: once switched on it does both by itself — today's paper trades every five
//     minutes in market hours, and after the close a fresh run over history — and keeps count
//     of how many paper trades the current setup has been tested on.
//
// Findings strong enough to trust (findings.js) are written into the trading-skills file, the
// file every AI request reads, so the desk learns from its own measured results.
//
// What it can never do: place, change or cancel an order. It is a separate system: nothing here
// loads the broker or the trading service, and it never reads or changes the real trading switch.
// Real trading on the desk works exactly as it does without it, whether paper mode is on or off.
// It is not advice and it promises nothing: a paper result leaves out slippage, partial fills
// and the feeling of real money.

const crypto = require("crypto");
const { findingsOf, stats } = require("./findings");

const NAME = "paper/state.json";
const IST = 5.5 * 3600 * 1000;
const SECTION = "## Paper-test findings (written automatically)";
const MAX_LEDGER = 3000;
const COSTS = require("../market/costs");
const DEFAULTS = { capital: 1000000, riskPct: 1, costPct: COSTS.roundTripPct(), sessions: 20 };
/** @type {Record<string, number[]>} */ const LIMITS = { capital: [10000, 1e9], riskPct: [0.1, 5], costPct: [0, 1], sessions: [5, 60] };

const { num, r2 } = require("../figures");
const istParts = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
};

/**
 * The rules that decide every call (market/replay, verdict, intraday, planner, costs, analyze, indicators), numbered. Raise it when
 * their ANSWERS change: server/test/paper-rules.test.js plays the same days through them and says when that is so. Until 1 Jan 2027 this
 * was a hash of the files' bytes, so a comment or a renamed variable began the record again.
 */
const ENGINE_RULES = 1;
/** The count's name under rules 1 at the measured cost, as it was before: the record under it goes on. */
const RULES_1 = "a2847fbd";

/**
 * The current setup's fingerprint: the engine's rules, and the cost assumed. A change to either starts a new count, so the
 * numbers shown are always for the setup that is running now.
 */
function setupId(/** @type {string | number} */ costPct) {
  if (ENGINE_RULES === 1 && costPct === "measured") return RULES_1;
  return crypto.createHash("sha1").update(`rules ${ENGINE_RULES}|${costPct}`).digest("hex").slice(0, 8);
}

/** The measured cost moves a little from day to day: that is the same set-up, not a new count each time. */
const costKey = (/** @type {StateSettings} */ settings) => (settings.costOwn ? settings.costPct : "measured");

/** Shares and rupees for one engine trade, from the paper capital and the risk per trade. @param cash what of the capital is free */
function sizeTrade(/** @type {Shape} */ t, /** @type {{ capital: number, riskPct: number, costPct: number, cash?: number }} */ { capital, riskPct, costPct, cash = capital }) {
  const riskRs = (capital * riskPct) / 100;
  const per = num(t.riskPerShare) && t.riskPerShare > 0 ? t.riskPerShare : null;
  if (!per || !num(t.entry) || t.entry <= 0) return { qty: 0, pnl: null };
  // never more shares than the paper capital can pay for
  const most = Math.floor(cash / t.entry);
  const qty = most < 1 && cash < capital ? 0 : Math.max(1, Math.min(Math.floor(riskRs / per), most));
  const dir = t.side === "long" ? 1 : -1;
  const pnl = num(t.exit) ? r2((dir * (t.exit - t.entry) - (costPct / 100) * t.entry) * qty) : null;
  return { qty, pnl };
}

/**
 * One day's trades sized in the order they were taken (31 Dec 2026): what earlier trades still hold is not there to be spent again. Six
 * calls at 10:15 on ₹10 lakh bought ₹60 lakh of stock. A trade the capital could not pay for keeps its R and has no shares.
 */
function sizeDay(/** @type {Shape[]} */ rows, /** @type {StateSettings} */ settings) {
  /** @type {{ exitAt: string | null, value: number }[]} */ const held = [];
  /** @type {Map<Shape, SizeTradeOut>} */ const by = new Map();
  for (const t of [...rows].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    const used = held.filter((x) => !x.exitAt || x.exitAt > t.at).reduce((a, x) => a + x.value, 0);
    const size = sizeTrade(t, { ...settings, cash: Math.max(0, settings.capital - used) });
    if (size.qty) held.push({ exitAt: t.exitAt || null, value: size.qty * /** @type {number} */ (t.entry) }); // a size was given, so the entry is there
    by.set(t, size);
  }
  return rows.map((t) => ({ ...t, qty: /** @type {SizeTradeOut} */ (by.get(t)).qty, pnl: /** @type {SizeTradeOut} */ (by.get(t)).pnl }));
}

/** One line of totals for a list of paper trades, in the order they were taken (stock by stock, the deepest fall read half of what it was). */
function summarize(/** @type {Shape[]} */ trades) {
  const when = (/** @type {Shape} */ t) => `${t.date || ""} ${t.at || ""}`;
  const done = trades.filter((t) => t.why !== "open" && num(t.netR)).sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
  const s = stats(done.map((t) => /** @type {number} */ (t.netR)), done.map((t) => t.date || ""));
  let run = 0;
  let peak = 0;
  let dip = 0;
  for (const t of done) {
    run += t.pnl || 0;
    peak = Math.max(peak, run);
    dip = Math.min(dip, run - peak);
  }
  const wins = done.filter((t) => Number(t.netR) > 0);
  const losses = done.filter((t) => Number(t.netR) < 0);
  const gain = wins.reduce((a, t) => a + (t.pnl || 0), 0);
  const loss = -losses.reduce((a, t) => a + (t.pnl || 0), 0);
  return {
    trades: trades.length,
    finished: done.length,
    open: trades.length - done.length,
    wins: wins.length,
    losses: losses.length,
    winPct: s.winPct,
    netR: s.sum,
    avgR: s.avg,
    t: s.t,
    pnl: r2(done.reduce((a, t) => a + (t.pnl || 0), 0)),
    profitFactor: loss > 0 ? r2(gain / loss) : null,
    deepestDip: r2(dip),
    target: done.filter((t) => t.why === "target").length,
    stop: done.filter((t) => t.why === "stop").length,
  };
}

class PaperError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The history run's trades that the live record does not hold already: a session followed live is in both, and counted once (30 Dec 2026). */
const tradeKey = (/** @type {Shape} */ t) => `${t.symbol}|${t.date}|${t.at}|${t.side}`;
const apartFrom = (/** @type {Shape[]} */ live, /** @type {Shape[]} */ hist) => {
  const have = new Set(live.map(tradeKey));
  return have.size ? hist.filter((t) => !have.has(tradeKey(t))) : hist;
};

class PaperService {
  /**
   * @param market    the MarketService (prices, the replay engine) — read only
   * @param playbook  the trading-skills file (server/ai/playbook.js)
   */
  constructor(/** @type {ConstructorArgs} */ { market, playbook = null, docs, now = () => Date.now(), log = console, isHoliday = () => false }) {
    this.market = market;
    this.playbook = playbook;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.isHoliday = isHoliday;
    /** @type {ReturnType<typeof setInterval> | undefined | null} */ this.timer = null;
    /** @type {{ by: string, total: number, done: number, symbol: string, startedAt: string, finishedAt: string | null, error?: string } | null} */ this.job = null; // the history run in progress
    this._liveAt = 0;
  }

  /* --------------------------------------------------------------- state */

  _state() {
    const d = this.docs.read(NAME, null);
    const s = d && typeof d === "object" ? d : {};
    return {
      auto: false,
      autoSince: null,
      // the cost is the app's measured one until the owner sets their own (31 Dec 2026: saving any setting froze the day's figure)
      settings: { ...DEFAULTS, ...(s.settings || {}), ...(s.settings && s.settings.costOwn ? {} : { costOwn: false, costPct: COSTS.roundTripPct() }) },
      symbols: Array.isArray(s.symbols) ? s.symbols : null, // null: the watchlist
      day: s.day && s.day.date ? s.day : { date: null, trades: [] },
      ledger: Array.isArray(s.ledger) ? s.ledger : [],
      history: s.history || null,
      findings: s.findings || null,
      lastRuns: s.lastRuns || {},
      log: Array.isArray(s.log) ? s.log : [],
      ...("auto" in s ? { auto: Boolean(s.auto), autoSince: s.autoSince || null } : {}),
    };
  }

  _save(/** @type {StateOut} */ s) {
    this.docs.write(NAME, s);
  }

  _note(/** @type {StateOut} */ s, /** @type {string} */ text) {
    s.log = [{ at: new Date(this.now()).toISOString(), text }, ...s.log].slice(0, 40);
  }

  _symbols(/** @type {StateOut} */ s) {
    const list = s.symbols && s.symbols.length ? s.symbols : this.market.watchlist();
    return list.slice(0, 15);
  }

  status() {
    const s = this._state();
    const id = setupId(costKey(s.settings));
    const mine = (/** @type {Shape} */ t) => t.setup === id;
    const live = [...s.ledger.filter(mine), ...s.day.trades.filter(mine)];
    const hist = apartFrom(live, s.history && s.history.setup === id ? s.history.trades : []);
    return {
      paperOnly: true,
      auto: s.auto,
      autoSince: s.autoSince,
      settings: s.settings,
      symbols: this._symbols(s),
      customSymbols: Boolean(s.symbols && s.symbols.length),
      setup: id,
      connected: this.market.mode() === "kite",
      // how many paper trades the current setup has been tested on, and how they went
      tested: { total: live.length + hist.length, live: summarize(live), history: summarize(hist), all: summarize([...hist, ...live]) },
      today: { date: s.day.date, trades: s.day.trades.slice().reverse(), summary: summarize(s.day.trades) },
      recentLive: s.ledger.filter(mine).slice(-60).reverse(),
      history: s.history
        ? { at: s.history.at, setup: s.history.setup, current: s.history.setup === id, sessions: s.history.sessions, symbols: s.history.symbols, from: s.history.from, to: s.history.to, failures: s.history.failures || [], summary: summarize(s.history.trades), bySymbol: s.history.bySymbol || [], byDay: s.history.byDay || [], trades: s.history.trades.slice(-80).reverse() }
        : null,
      job: this.job ? { running: !this.job.finishedAt, done: this.job.done, total: this.job.total, symbol: this.job.symbol, startedAt: this.job.startedAt, error: this.job.error || "" } : null,
      findings: s.findings,
      lastRuns: s.lastRuns,
      log: s.log.slice(0, 15),
    };
  }

  /* ------------------------------------------------------------ settings */

  /** @param {{ capital?: number, costPct?: number, sessions?: number }} [patch] @param {unknown} [symbols] */
  setSettings(patch = {}, symbols) {
    const s = this._state();
    for (const k of Object.keys(LIMITS)) {
      if (/** @type {Record<string, any>} */ (patch)[k] === undefined || /** @type {Record<string, any>} */ (patch)[k] === null || /** @type {Record<string, any>} */ (patch)[k] === "") continue;
      const v = Number(/** @type {Record<string, any>} */ (patch)[k]);
      if (!Number.isFinite(v) || v < LIMITS[k][0] || v > LIMITS[k][1]) throw new PaperError(`"${k}" must be between ${LIMITS[k][0]} and ${LIMITS[k][1]}.`);
      if (k === "costPct") {
        s.settings.costOwn = Math.abs(v - COSTS.roundTripPct()) >= 0.0005;
        s.settings.costPct = Math.round(v * 1000) / 1000;
      } else s.settings[k] = k === "sessions" || k === "capital" ? Math.round(v) : r2(v);
    }
    if (symbols !== undefined) {
      const list = Array.isArray(symbols) ? symbols : String(symbols || "").split(/[,\s]+/);
      const clean = [...new Set(list.map((x) => String(x || "").trim().toUpperCase()).filter((x) => /^[A-Z0-9][A-Z0-9&._-]{0,24}$/.test(x)))].slice(0, 15);
      s.symbols = clean.length ? clean : null;
    }
    this._save(s);
    return this.status();
  }

  /**
   * Auto mode on or off. On: today's paper trades start at once if the market is open. It has no
   * effect of any kind on real trading.
   */
  setAuto(/** @type {boolean} */ on) {
    const s = this._state();
    if (on) {
      s.auto = true;
      s.autoSince = new Date(this.now()).toISOString();
      this._note(s, "Auto mode ON.");
    } else {
      s.auto = false;
      this._note(s, "Auto mode OFF.");
    }
    this._save(s);
    if (on) this.liveStep({ force: true }).catch((err) => this.log.log(`[paper] ${err.message}`));
    return this.status();
  }

  /* ------------------------------------------------------- live market */

  /**
   * Today's paper trades: the live call replayed on today's 5-minute bars so far, for every
   * stock, turned into sized paper trades. Called every few minutes in market hours.
   * @returns {Promise<{ ran: boolean, trades?: number, reason?: string }>}
   */
  async liveStep(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    if (this.market.mode() !== "kite") return { ran: false, reason: "Zerodha is not connected." };
    const now = this.now();
    if (!force && now - this._liveAt < 4 * 60000) return { ran: false, reason: "Ran a moment ago." };
    this._liveAt = now;
    let s = this._state();
    const today = istParts(now).date;
    const id = setupId(costKey(s.settings));
    /** @type {Shape[]} */ const fresh = [];
    /** @type {Set<string>} */ const read = new Set();
    for (const symbol of this._symbols(s)) {
      try {
        const r = await this.market.replay(symbol, { costPct: s.settings.costPct });
        if (!r.available || r.date !== today) continue;
        read.add(symbol);
        for (const t of r.trades) fresh.push({ ...t, symbol, date: r.date, setup: id, source: "live" });
      } catch (err) {
        this.log.log(`[paper] ${symbol}: ${err.message}`);
      }
    }
    s = this._state(); // the record may have changed while the prices were read
    // a new session: the last one's finished paper trades go to the ledger first
    if (s.day.date && s.day.date !== today) this._closeDay(s);
    // a stock that could not be read just now keeps what it had (30 Dec 2026: one failed read wiped its paper trades of the day)
    const kept = s.day.date === today ? s.day.trades.filter((/** @type {ReadDayTrade | StateDayTrade} */ t) => !read.has(t.symbol)) : [];
    s.day = { date: today, trades: sizeDay([...kept, ...fresh], s.settings), at: new Date(now).toISOString() };
    this._save(s);
    return { ran: true, trades: fresh.length };
  }

  /** At the close: today's paper trades are final; they join the ledger. */
  _closeDay(/** @type {StateOut} */ s) {
    if (!s.day.date) return;
    const done = s.day.trades.filter((/** @type {ReadDayTrade | StateDayTrade} */ t) => t.why !== "open");
    const key = (/** @type {ReadDayTrade | StateDayTrade} */ t) => `${t.symbol}|${t.date}|${t.at}|${t.side}`;
    const have = new Set(s.ledger.map(key));
    s.ledger = [...s.ledger, ...done.filter((/** @type {ReadDayTrade | StateDayTrade} */ t) => !have.has(key(t)))].slice(-MAX_LEDGER);
    this._note(s, `${s.day.date}: ${done.length} paper trade${done.length === 1 ? "" : "s"} in the live market, ${summarize(done).pnl ?? 0} rupees on paper.`);
    s.day = { date: null, trades: [] };
  }

  /* ------------------------------------------------------------ history */

  /** Start a run over history (one at a time). The page follows status().job. */
  startHistory(/** @type {{ by?: string }} */ { by = "manual" } = {}) {
    if (this.market.mode() !== "kite") throw new PaperError("Paper trading on history needs the Zerodha connection: the 5-minute bars come from it.", "not_connected", 409);
    if (this.job && !this.job.finishedAt) throw new PaperError("A paper test is already running. Wait for it to finish.", "busy", 409);
    const s = this._state();
    const symbols = this._symbols(s);
    if (!symbols.length) throw new PaperError("Add stocks to the watchlist (or list them here) first.", "invalid");
    this.job = { by, total: symbols.length, done: 0, symbol: "", startedAt: new Date(this.now()).toISOString(), finishedAt: null };
    this._runHistory(symbols, s.settings).catch((err) => {
      /** @type {NonNullable<PaperService["job"]>} */ (this.job).error = err.message;
      /** @type {NonNullable<PaperService["job"]>} */ (this.job).finishedAt = new Date(this.now()).toISOString();
    });
    return this.status();
  }

  async _runHistory(/** @type {string[]} */ symbols, /** @type {StateSettings} */ settings) {
    const job = /** @type {NonNullable<PaperService["job"]>} */ (this.job); // startHistory sets it just before
    const id = setupId(costKey(settings));
    /** @type {SizeDayRow[]} */ const trades = [];
    const failures = [];
    /** @type {{ symbol: string, sessions: number }[]} */ const read = [];
    /** @type {Map<string, Shape[]>} */ const days = new Map();
    for (const symbol of symbols) {
      job.symbol = symbol;
      try {
        const r = await this.market.replayHistory(symbol, { sessions: settings.sessions, costPct: settings.costPct });
        if (!r.available) failures.push(`${symbol}: ${r.reason}`);
        read.push({ symbol, sessions: (r.sessions || []).length });
        for (const sess of r.sessions || []) {
          for (const t of /** @type {NonNullable<typeof sess.trades>} */ (sess.trades)) {
            if (t.why === "open") continue;
            const row = { ...t, symbol, date: sess.date, setup: id, source: "history" };
            const d = days.get(sess.date) || [];
            d.push(row);
            days.set(sess.date, d);
          }
        }
      } catch (err) {
        failures.push(`${symbol}: ${err.message}`);
      }
      job.done += 1;
    }
    // the capital is one for all the stocks of a day, so a day is sized when every stock's calls are known
    for (const [date, list] of days) {
      const sized = sizeDay(list, settings);
      days.set(date, sized);
      trades.push(...sized);
    }
    const bySymbol = read.map((x) => ({ ...x, ...summarize(trades.filter((t) => t.symbol === x.symbol)) }));
    trades.sort((a, b) => (a.date + a.at < b.date + b.at ? -1 : 1));
    const byDay = [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, list]) => ({ date, ...summarize(list) }));
    const s = this._state();
    s.history = { at: new Date(this.now()).toISOString(), setup: id, sessions: settings.sessions, symbols, from: byDay.length ? byDay[0].date : null, to: byDay.length ? byDay[byDay.length - 1].date : null, trades, bySymbol, byDay, failures: failures.slice(0, 10) };
    s.lastRuns.history = istParts(this.now()).date;
    this._note(s, `Paper test on history: ${trades.length} trades over ${byDay.length} sessions × ${symbols.length} stocks (setup ${id}).`);
    this._learn(s, id);
    this._save(s);
    job.finishedAt = new Date(this.now()).toISOString();
    this.log.log(`[paper] history run: ${trades.length} paper trades, ${failures.length} failures`);
  }

  /* -------------------------------------------------------------- learn */

  /**
   * Work out what the current setup's paper trades show, and write the findings that pass the
   * bar into the trading-skills file. The section is rewritten each time — never appended to —
   * so it always says what the latest evidence says, and an old finding the data no longer
   * supports disappears.
   */
  _learn(/** @type {StateOut} */ s, /** @type {string} */ id) {
    const live = s.ledger.filter((/** @type {ReadLedgerRow} */ t) => t.setup === id);
    const all = [...apartFrom(live, s.history && s.history.setup === id ? s.history.trades : []), ...live];
    const f = findingsOf(all);
    const date = istParts(this.now()).date;
    s.findings = { at: new Date(this.now()).toISOString(), setup: id, total: f.total, minTrades: f.minTrades, minT: f.minT, slices: f.slices, findings: f.findings, written: false };
    if (!this.playbook || typeof this.playbook.setSection !== "function") return;
    const intro = `Measured by following the desk's live call with paper money — on past sessions and in the live market — under setup ${id}, ${f.total} finished paper trades, results after an assumed ${s.settings.costPct}% cost per round trip. Rewritten after every paper test (${date}); only slices with ${f.minTrades}+ trades and |t| ≥ ${f.minT} appear. Paper results leave out slippage and partial fills.`;
    const lines = f.findings.length ? f.findings.map((x) => `- ${x.text}`) : [`- Nothing measured strongly enough yet (${f.total} finished paper trades). No rule is changed by this test.`];
    try {
      this.playbook.setSection(SECTION, `${intro}\n${lines.join("\n")}`);
      s.findings.written = true;
    } catch (err) {
      s.findings.error = err.message;
    }
  }

  /* --------------------------------------------------------------- auto */

  /** Called every minute. Live paper trades in market hours; after the close, a run over history. */
  tick() {
    const s = this._state();
    if (!s.auto || this.market.mode() !== "kite") return null;
    const t = istParts(this.now());
    if (t.dow === 0 || t.dow === 6 || this.isHoliday(t.date)) return null;
    if (t.mins >= 9 * 60 + 20 && t.mins <= 15 * 60 + 31) {
      this.liveStep().catch((err) => this.log.log(`[paper] ${err.message}`));
      return "live";
    }
    if (t.mins >= 15 * 60 + 40 && t.mins <= 20 * 60) {
      if (s.day.date === t.date && s.lastRuns.closed !== t.date) {
        // one last look at the finished session, then it is final
        this.liveStep({ force: true })
          .then(() => {
            const x = this._state();
            this._closeDay(x);
            x.lastRuns.closed = t.date;
            this._save(x);
          })
          .catch((err) => this.log.log(`[paper] ${err.message}`));
        return "close";
      }
      if (s.lastRuns.history !== t.date && !(this.job && !this.job.finishedAt)) {
        try {
          this.startHistory({ by: "auto" });
          return "history";
        } catch (err) {
          this.log.log(`[paper] ${err.message}`);
        }
      }
    }
    return null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.log.log(`[paper] ${err.message}`);
      }
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(/** @type {ReturnType<typeof setInterval>} */ (this.timer));
    this.timer = null;
  }

  /** Forget the paper record (settings stay). */
  reset() {
    const s = this._state();
    s.day = { date: null, trades: [] };
    s.ledger = [];
    s.history = null;
    s.findings = null;
    s.lastRuns = {};
    this._note(s, "Paper record cleared.");
    this._save(s);
    return this.status();
  }
}

module.exports = { PaperService, PaperError, sizeTrade, sizeDay, summarize, setupId, SECTION, DEFAULTS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/records").Stored} ReadDayTrade */
/** @typedef {import("../types/records").Stored} ReadLedgerRow */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<typeof sizeDay>>[number]} SizeDayRow */
/** @typedef {NonNullable<NonNullable<ReturnType<PaperService["_state"]>>["settings"]>} StateSettings */
/** @typedef {{ side?: string, at: string, entry?: number, stop?: number, target?: number | null, riskPerShare?: number, exit?: number | null, exitAt?: string | null, why: string | null, r?: number | null, netR: number | null, withDaily?: boolean | string, date?: string, symbol?: string, setup?: string, source?: string, qty?: number, pnl?: number | null, riskPct?: number, score?: number, phase?: string, costR?: number }} Shape */
/** @typedef {{ market: MarketService, playbook?: Playbook | null, docs: FileDocs, now?: () => number, log?: Log, isHoliday?: (date?: string) => boolean }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<PaperService["_state"]>>} StateOut */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<PaperService["_state"]>>["day"]>["trades"]>[number]} StateDayTrade */
/** @typedef {NonNullable<ReturnType<typeof sizeTrade>>} SizeTradeOut */
