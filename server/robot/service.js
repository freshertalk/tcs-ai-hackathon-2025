"use strict";
// The paper robot (Trade Analysis → Robot): a mock trader that takes the advisor's calls with play money,
// records everything it does like a flight recorder, is compared with the trader's real day after the
// close, corrects its own mistakes, and studies the whole NIFTY 100 every evening to learn which levels
// to suggest.
//
//   TRADE     while Zerodha is connected, every few seconds in NSE hours, the live scanner's eligible picks
//             (the advisor's calls on the NIFTY 100, with their entry, stop and targets) are passed through
//             the robot's gate (engine.js); one that passes is entered at the price seen with a little
//             slippage, sized from the paper capital and the risk to the stop, and run by the rulebook:
//             half at the first target, the stop to the entry, a trailing stop, out on the give-back, a flip
//             of the advisor's call, too long in it, or the broker's square-off (3:12 PM since August 2026).
//   RECORD    the flight recorder: a frame of every open position every 15 seconds (price, P&L, the
//             scanner's score), every event (entry, stop moved, target, exit) and every decision —
//             including each call it skipped and the first reason why — kept one record per day
//             (robot/day-DATE.json); every finished trade also joins the robot_trades table. After the exit
//             each trade's stock is followed for 45 minutes to see what the price did next.
//   COMPARE   from 3:50 PM the day is set against the trader's actual trades (compare.js): the stocks both
//             traded, the advisor's calls the trader skipped, the trader's trades the robot did not take and
//             why, the trader's habits and the rule that answers each. Kept in the robot_days table.
//   IMPROVE   after the comparison its mistakes are counted (improve.js). A change to its rulebook is put on trial only when
//             it gains on 20 trades over 8 sessions by twice its error, goes in only when it gains on later sessions
//             too, and is taken out by itself when it is not shown to help (30 Dec 2026). With an AI model saved, the AI
//             Engine reads the day once and may veto a proposed change by id (robotai.js); it cannot invent
//             one or move a number.
//   STUDY     from 4 PM it reads the NIFTY 100's 5-minute bars, trades every level's first test of every
//             session two ways (levels.js), and adds them to the Level Book (robot_study table). The book's
//             best levels for the next session are the robot's suggestions; its skill is counted out of
//             sample, session by session, and reaches "graduated" only after 15 sessions studied and the
//             suggestions beating the average level.
//
// It reads the scanner and the market and the trader's own records. It never places, changes or cancels an
// order, never reads or changes the real trading switch, and loads neither the broker nor the trading
// service. It holds its own timer, outside server/ai. Paper results leave out queue position and partial
// fills: it is not advice and it promises nothing.

const E = require("./engine");
const { squareOffAt } = require("../market/session");
const COSTS = require("../market/costs");
const L = require("./levels");
const I = require("./improve");
const T = require("./trial");
const C = require("./compare");
const P = require("./predict");
const { HistoryStore, sessions: wholeSessions } = require("./history");
const WARM_SESSIONS = 80; // the sessions whose trades an evening's look can reach (trial.js RULE: a window of 40, a check of up to 40)
const { levelled } = require("./rescale");
const SNAP = require("../market/index-snapshots.json");

const IST = 5.5 * 3600 * 1000;
const STATE = "robot/state.json";
const dayName = (/** @type {string} */ d) => `robot/day-${d}.json`;
const INDEX = "robot/index.json";
const TRADES = "robot_trades"; // one record per finished paper trade
const DAYS = "robot_days"; // one record per session: the comparison, the corrections, the AI's note
const STUDY = "robot_study"; // one record per studied session: the Level Book's rows
const SECTION_ROBOT = "## The paper robot (written by itself)";
const SECTION_LEVELS = "## Entry levels measured on the NIFTY 100 (written by itself)";
const SECTION_PRED = "## The day-trading predictor, measured on a year of the NIFTY 100 (written by itself)";
const PRED = "robot/predictor.json"; // the learned counts, the ranked stocks for the next session, the learning points, the out-of-sample record
const LEVEL_SESSIONS = 130; // sessions of the stored year the Level Book studies
const FRAME_MS = 15000;
const SAVE_MS = 30000;
const MAX_FRAMES = 2400;
const MAX_DECISIONS = 400;
const KEEP_DAYS = 90;
const STUDY_DAYS_FIRST = 45; // calendar days of 5-minute history on the first run: about 30 sessions
const STUDY_DAYS_DAILY = 9;
const SESSIONS_TARGET = 15;
const MAX_SHADOW = 6; // calls its corrections kept out that are followed at one time
const { num, r2 } = require("../figures");
const istParts = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const { sleep } = require("../heal");
const msOf = (/** @type {string | number} */ t) => {
  if (num(t)) return /** @type {number} */ (t);
  const x = String(t || "").replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  return Date.parse(/[+-]\d{2}:\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
};

class RobotError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class PaperRobot {
  /**
   * @param feed    the scanner's door: { live(): bool, picks(): [row], rowOf(sym), priceOf(sym), detail(sym), lean(): number|null }
   * @param market  the MarketService (the NIFTY 100 list and the 5-minute history), optional
   * @param actual  async (date) → the trader's trades of that day (the Trade Analysis snapshot's trades)
   * @param ai      the AiService (ai.robotCoach, ai.configured(), ai.playbook), optional
   */
  constructor(/** @type {ConstructorArgs} */ { docs, feed, market = null, actual = null, ai = null, now = () => Date.now(), log = console, isHoliday = () => false, gapMs = 400 }) {
    this.docs = docs;
    this.feed = feed;
    this.market = market;
    this.actual = actual;
    this.ai = ai;
    this.now = now;
    this.log = log;
    this.isHoliday = isHoliday;
    this.gapMs = gapMs;
    /** @type {ReturnType<typeof setInterval> | null} */ this.timer = null;
    /** @type {Job | null} */ this.job = null;
    /** @type {RecOut | null} */ this.rec = null;
    /** @type {State} */ this.s = this._load();
    this._frameAt = 0;
    this._saveAt = 0;
    this._dirty = false;
    this._afterBusy = false;
    /** @type {{ key: string, book: Book | null } | null} */ this._bookCache = null;
    /** @type {{ key: string, series: ReturnType<typeof L.skillSeries> } | null} */ this._skillCache = null;
    /** @type {Record<string, number>} */ this._lastClosed = {};
    /** @type {string | undefined} */ this._prunedOn = undefined;
    /** @type {Record<string, number | undefined> | undefined} */ this._shadowAt = undefined;
    /** @type {((now: number) => boolean) | undefined} */ this.heavyHold = undefined;
    // the one-year history of the NIFTY 100 and the learning that is built on it, kept current without anyone asking
    this.history = market ? new HistoryStore({ docs, market, universe: () => this.universe(), now: () => this.now(), log, gapMs }) : null;
    this._learnBusy = false;
    this._learnCheckAt = 0;
    /** @type {string | null} */ this._picksSeen = null;
    /** @type {Record<string, { rank: number, p: number, side: string }>} */ this._picksMap = {};
  }

  /* ------------------------------------------------------------------------------- storage */

  _load() {
    const d = this.docs.read(STATE, null) || {};
    return {
      on: "on" in d ? Boolean(d.on) : true,
      since: d.since || null,
      withAi: "withAi" in d ? Boolean(d.withAi) : true,
      rules: E.clampRules(d.rules || {}),
      corrections: Array.isArray(d.corrections) ? d.corrections : [],
      open: Array.isArray(d.open) ? d.open : [],
      shadow: Array.isArray(d.shadow) ? d.shadow : [], // calls only its own corrections kept out, followed but never counted as trades
      waiting: Array.isArray(d.waiting) ? d.waiting : [], // changes looked at last evening that are not proven
      finished: d.finished && typeof d.finished === "object" ? d.finished : {},
      backfilled: Boolean(d.backfilled),
      notes: Array.isArray(d.notes) ? d.notes : [],
      log: Array.isArray(d.log) ? d.log : [],
    };
  }

  _save(/** @type {boolean} */ force = true) {
    if (!force && this.now() - this._saveAt < SAVE_MS) return;
    this._saveAt = this.now();
    this._dirty = false;
    this.docs.write(STATE, this.s);
    if (this.rec) this.docs.write(dayName(this.rec.date), this.rec);
  }

  /** @returns {Stored[]} one of the tables, as it is kept */
  _tbl(/** @type {string} */ name) {
    return typeof this.docs.items === "function" ? this.docs.items(name) : [];
  }

  _put(/** @type {string} */ name, /** @type {Stored[]} */ list) {
    if (list.length && typeof this.docs.putItems === "function") this.docs.putItems(name, list);
  }

  _note(/** @type {string} */ text) {
    this.s.log = [{ at: new Date(this.now()).toISOString(), text }, ...this.s.log].slice(0, 60);
    this._dirty = true;
  }

  /** Today's flight record, from memory or from the database (a restart in the session keeps it). */
  /** @returns {RecOut} */
  _rec(/** @type {string} */ date) {
    if (this.rec && this.rec.date === date) return this.rec;
    if (this.rec) this.docs.write(dayName(this.rec.date), this.rec);
    const d = this.docs.read(dayName(date), null);
    this.rec = d && d.date === date ? d : { date, trades: {}, decisions: [], frames: {}, openedAt: null };
    const ix = this.docs.read(INDEX, null) || { days: [] };
    if (!ix.days.includes(date)) {
      const all = [...ix.days, date].sort();
      ix.days = all.slice(-KEEP_DAYS);
      this.docs.write(INDEX, ix);
      // the days that fell out of the index are deleted too (they used to stay, and every one was loaded at each start)
      for (const old of all.slice(0, Math.max(0, all.length - KEEP_DAYS))) if (typeof this.docs.remove === "function") this.docs.remove(dayName(old));
    }
    // once a day, day records left behind before this (older than the index keeps) are swept away too
    if (this._prunedOn !== date && typeof this.docs.remove === "function") {
      this._prunedOn = date;
      const t = Date.parse(`${date}T00:00:00Z`);
      for (let k = KEEP_DAYS + 31; k <= 500; k += 1) {
        const old = new Date(t - k * 86400000).toISOString().slice(0, 10);
        if (!ix.days.includes(old) && this.docs.read(dayName(old), null)) this.docs.remove(dayName(old));
      }
    }
    return /** @type {RecOut} */ (this.rec);
  }

  /* ----------------------------------------------------------------------------- settings */

  settings() {
    return { on: this.s.on, withAi: this.s.withAi, aiReady: Boolean(this.ai && typeof this.ai.configured === "function" && this.ai.configured() && this.ai.robotCoach), capital: this.s.rules.capital, riskPct: this.s.rules.riskPct, since: this.s.since };
  }

  setSettings(/** @type {{ on?: boolean, withAi?: boolean, capital?: number, riskPct?: number }} */ p = {}) {
    if (typeof p.on === "boolean") {
      this.s.on = p.on;
      if (p.on && !this.s.since) this.s.since = new Date(this.now()).toISOString();
      this._note(p.on ? "The robot is on." : "The robot is off: open positions are still managed to their exit.");
    }
    if (typeof p.withAi === "boolean") this.s.withAi = p.withAi;
    if (p.capital !== undefined || p.riskPct !== undefined) {
      const next = { ...this.s.rules };
      if (p.capital !== undefined) {
        const v = Number(p.capital);
        if (!(v >= 10000 && v <= 1e9)) throw new RobotError("The paper capital must be between ₹10,000 and ₹100 crore.");
        next.capital = Math.round(v);
      }
      if (p.riskPct !== undefined) {
        const v = Number(p.riskPct);
        if (!(v >= 0.1 && v <= 1)) throw new RobotError("The risk per trade must be between 0.1% and 1% of the capital.");
        next.riskPct = v;
      }
      this.s.rules = E.clampRules(next);
    }
    this._save();
    return this.settings();
  }

  /** The rulebook now, against the defaults it started from. */
  rules() {
    /** @type {Row2[]} */ const rows = [];
    const cur = this.s.rules;
    /** @type {(o: object, pre?: string) => [string, unknown][]} */
    const flat = (o, pre = "") => /** @type {[string, unknown][]} */ ( Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${pre}${k}.`) : [[`${pre}${k}`, v]])));
    const base = Object.fromEntries(flat(E.DEFAULTS));
    for (const [k, v] of flat(cur)) rows.push({ param: k, value: v, start: base[k] === undefined ? null : base[k], changed: JSON.stringify(v) !== JSON.stringify(base[k]) });
    return { rules: cur, rows, bounds: E.BOUNDS };
  }

  resetRules() {
    this.s.rules = E.clampRules({ capital: this.s.rules.capital, riskPct: /** @type {(r: Rules) => number} */ (DEFAULT_RISK)(this.s.rules) });
    for (const c of this.s.corrections) if (["active", "kept", "trial"].includes(c.status)) c.status = c.status === "trial" ? "dropped" : "reverted";
    this.s.shadow = [];
    this._note("The rulebook was set back to its starting values.");
    this._save();
    return this.rules();
  }

  /* --------------------------------------------------------------------------- the session */

  _live() {
    try {
      return Boolean(this.feed && this.feed.live());
    } catch (_) {
      return false;
    }
  }

  /** Called every few seconds by the timer (and directly by tests). */
  tick() {
    const now = this.now();
    this._learnAuto(now);
    const t = istParts(now);
    if (t.dow === 0 || t.dow === 6 || this.isHoliday(t.date)) return null;
    if (t.mins >= 9 * 60 + 15 && t.mins <= 15 * 60 + 31) {
      if (!this._live()) return null;
      if (!this.s.on && !this.s.open.length) return null;
      this._session(now);
      return "session";
    }
    if (t.mins > 15 * 60 + 31) {
      // the scanner stops at 3:40 PM: what happens after the close (the comparison, the corrections, the study) does not need it
      this._closeOut(now);
      this._watch(now);
      this._after(now).catch((err) => this.log.log(`[robot] ${err.message}`));
      return "after";
    }
    return null;
  }

  /** @returns {GateCtx} */
  _ctx(/** @type {number} */ now, /** @type {RecOut} */ rec) {
    const rules = this.s.rules;
    const openSymbols = new Set(this.s.open.map((/** @type {Open} */ p) => p.symbol));
    const today = Object.keys(rec.trades).length + this.s.open.length;
    const net = Object.values(rec.trades).reduce((a, t) => a + (t.net || 0), 0) + this.s.open.reduce((/** @type {number} */ a, /** @type {Open} */ p) => a + this._unreal(p), 0);
    return { now, openSymbols, open: this.s.open.length, today, dayNetPct: (net / rules.capital) * 100, lastClosed: this._lastClosed, date: istParts(now).date, lean: this._lean(), levelEdge: null };
  }

  _unreal(/** @type {Open} */ p) {
    const dir = p.side === "long" ? 1 : -1;
    return num(p.last) ? p.realised + dir * (p.last - p.entryAvg) * p.qty : p.realised;
  }

  _lean() {
    try {
      const v = this.feed.lean ? this.feed.lean() : null;
      return num(v) ? v : null;
    } catch (_) {
      return null;
    }
  }

  _decide(/** @type {RecOut} */ rec, /** @type {number} */ now, /** @type {Decision} */ d) {
    const key = `${d.symbol}|${d.action}|${d.why}`;
    const last = [...rec.decisions].reverse().find((x) => `${x.symbol}|${x.action}|${x.why}` === key);
    if (last && now - last.at < 10 * 60000) return;
    rec.decisions.push({ at: now, clock: E.clockOf(now), ...d });
    if (rec.decisions.length > MAX_DECISIONS) rec.decisions.splice(0, rec.decisions.length - MAX_DECISIONS);
    this._dirty = true;
  }

  _session(/** @type {number} */ now) {
    const rules = this.s.rules;
    const rec = this._rec(istParts(now).date);
    if (!rec.openedAt) rec.openedAt = new Date(now).toISOString();
    // run what is open
    for (const pos of [...this.s.open]) {
      const price = this.feed.priceOf(pos.symbol);
      if (num(price)) pos.last = price;
      const row = this.feed.rowOf ? this.feed.rowOf(pos.symbol) : null;
      const flip = Boolean(row && row.eligible && row.side && row.side !== pos.side && Math.abs(row.score || 0) >= rules.minScore);
      E.step(pos, /** @type {number} */ (num(price) ? price : null), now, rules, { flip, reason: "The scanner now has an eligible call on the other side" });
      if (pos.status === "closed") this._land(pos, now);
      else if (now - (pos.frameAt || 0) >= FRAME_MS && num(pos.last)) {
        pos.frameAt = now;
        const f = rec.frames[pos.id] || (rec.frames[pos.id] = []);
        if (f.length < MAX_FRAMES) f.push([now, pos.last, r2(this._unreal(pos)), row ? Math.round(row.score || 0) : null]);
      }
    }
    this._runShadow(now, rules);
    // take the advisor's calls
    if (this.s.on) {
      /** @type {PickT[]} */ let picks = [];
      try {
        picks = this.feed.picks() || [];
      } catch (_) {
        picks = [];
      }
      let taken = 0;
      const book = this._book();
      for (const pick of picks) {
        if (taken >= 1) break;
        const ctx = this._ctx(now, rec);
        let g = E.gate(pick, rules, ctx);
        if (!g.ok) {
          if (pick && pick.eligible) this._decide(rec, now, { symbol: pick.symbol, side: pick.side, action: "skip", why: g.why, score: Math.round(Math.abs(pick.score || 0)) });
          this._followSkipped(pick, rules, ctx, book, now);
          continue;
        }
        // the Level Book's word on the kind of level it is entering at
        const { level, edge } = this._levelAt(pick, book);
        ctx.levelEdge = edge;
        g = E.gate(pick, rules, ctx);
        if (!g.ok) {
          this._decide(rec, now, { symbol: pick.symbol, side: pick.side, action: "skip", why: g.why, score: Math.round(Math.abs(pick.score || 0)) });
          continue;
        }
        const id = `${rec.date}:${pick.symbol}:${Object.keys(rec.trades).length + this.s.open.length + 1}`;
        const pos = E.openPosition(pick, rules, { now, id, level, lean: ctx.lean });
        if (!pos) {
          this._decide(rec, now, { symbol: pick.symbol, side: pick.side, action: "skip", why: "could not be sized inside the risk and position limits", score: Math.round(Math.abs(pick.score || 0)) });
          continue;
        }
        pos.last = pos.entryAvg;
        pos.dayPick = this._pickOf(pos.symbol);
        pos.events.push({ at: now, clock: E.clockOf(now), kind: "entry", text: `${pos.side === "long" ? "Bought" : "Sold short"} ${pos.qty} ${pos.symbol} at ₹${pos.entryAvg.toFixed(2)}: score ${pos.score}, ${pos.agree}% of the engines agree. Stop ₹${pos.stop.toFixed(2)}, targets ₹${pos.t1.toFixed(2)} and ₹${pos.t2.toFixed(2)}${level ? `; at ${level.name}${level.ev !== null ? ` (the book: ${level.ev > 0 ? "+" : ""}${level.ev}R, ${level.hit}% won)` : ""}` : ""}.`, price: pos.entryAvg });
        this.s.open.push(pos);
        this._decide(rec, now, { symbol: pos.symbol, side: pos.side, action: "enter", why: pos.why[0] || "an eligible call", score: pos.score });
        this._frame(rec, pos, now);
        taken += 1;
        this._save();
      }
    }
    this._watch(now);
    if (this._dirty) this._save(false);
  }

  /** The level a pick is entering at, and the Level Book's edge there: { level, edge }, each null when there is none. */
  _levelAt(/** @type {PickT} */ pick, /** @type {Book | null} */ book) {
    try {
      const d = this.feed.detail ? this.feed.detail(pick.symbol) : null;
      const f = d && d.f ? d.f : null;
      const price = this.feed.priceOf(pick.symbol);
      const near = f ? L.nearestLevel(f, num(price) ? price : pick.plan.entry, f.atr5) : null;
      if (near) {
        const play = (pick.side === "long") === near.below ? "bounce" : "break";
        const e = book ? L.edge(book, pick.symbol, near.kind, play, pick.side) : null;
        return { level: { kind: near.kind, name: L.KINDS[near.kind], play, level: near.level, ev: e ? e.ev : null, hit: e ? e.hit : null, n: e ? e.pooledN : null }, edge: e };
      }
    } catch (_) {
      /* the Level Book is only an extra check */
    }
    return { level: null, edge: null };
  }

  /**
   * 30 Dec 2026: a call that only its own corrections kept out. It is followed to its exit like a trade, on the correction's account and
   * never in the book: what it would have made is the only way to know whether the correction helps (improve.js, CHECK).
   */
  _followSkipped(/** @type {PickT} */ pick, /** @type {Rules} */ rules, /** @type {GateCtx} */ ctx, /** @type {Book | null} */ book, /** @type {number} */ now) {
    if (!pick || !pick.eligible || !pick.plan || this.s.shadow.length >= MAX_SHADOW || this.s.shadow.some((p) => p.symbol === pick.symbol)) return;
    const u = I.unfiltered(rules, this.s.corrections);
    if (!u.mine.length || now - ((this._shadowAt || {})[pick.symbol] || 0) < rules.cooldownMin * 60000) return;
    if (!E.gate(pick, u.rules, { ...ctx, levelEdge: this._levelAt(pick, book).edge }).ok) return;
    const by = u.mine.filter((c) => !E.gate(pick, E.clampRules(I.applyChanges(u.rules, c.changes)), ctx).ok).map((c) => c.id);
    const pos = by.length ? E.openPosition(pick, u.rules, { now, id: `skipped:${ctx.date}:${pick.symbol}:${now}`, lean: ctx.lean }) : null;
    if (!pos) return;
    this.s.shadow.push({ ...pos, last: pos.entryAvg, by });
    this._dirty = true;
  }

  _runShadow(/** @type {number} */ now, /** @type {Rules} */ rules, /** @type {number | null} */ closeAt = null) {
    const today = istParts(now).date;
    if (this.s.shadow.some((/** @type {Stored} */ p) => p.date !== today)) this.s.shadow = this.s.shadow.filter((p) => p.date === today); // left by a stop in another session: no price of that day to end it at
    for (const pos of [...this.s.shadow]) {
      const price = this.feed.priceOf(pos.symbol);
      if (num(price)) pos.last = price;
      const row = this.feed.rowOf ? this.feed.rowOf(pos.symbol) : null;
      const flip = Boolean(row && row.eligible && row.side && row.side !== pos.side && Math.abs(row.score || 0) >= rules.minScore);
      E.step(pos, /** @type {number} */ (num(closeAt) ? pos.last : price), /** @type {number} */ (num(closeAt) ? closeAt : now), rules, { flip });
      if (pos.status !== "closed") continue;
      this.s.shadow = this.s.shadow.filter((/** @type {Stored} */ p) => p !== pos);
      this._shadowAt = { ...this._shadowAt, [pos.symbol]: pos.exitAt };
      const netR = E.finish(pos).netR;
      for (const c of this.s.corrections) if (pos.by.includes(c.id)) c.shadow = [...(c.shadow || []), { date: pos.date, symbol: pos.symbol, side: pos.side, netR }].slice(-300);
      this._dirty = true;
    }
  }

  _frame(/** @type {RecOut} */ rec, /** @type {Open} */ pos, /** @type {number} */ now) {
    pos.frameAt = now;
    (rec.frames[pos.id] || (rec.frames[pos.id] = [])).push([now, pos.last, r2(this._unreal(pos)), pos.score]);
  }

  /** A finished position: its figures, the table, the cooldown. */
  _land(/** @type {Open} */ pos, /** @type {number} */ now) {
    const rec = this._rec(pos.date);
    const t = E.finish(pos);
    t.after = { until: t.exitAt + 45 * 60000, best: null, worst: null };
    this.s.open = this.s.open.filter((/** @type {Open} */ p) => p.id !== pos.id);
    rec.trades[t.id] = t;
    this._lastClosed[t.symbol] = t.exitAt;
    this._put(TRADES, [this._flat(t)]);
    this._note(`${t.symbol} ${t.side}: ${t.why}, ${t.net >= 0 ? "+" : "−"}₹${Math.abs(Math.round(t.net))} (${t.netR}R) — ${t.outcome.name}.`);
    this._save();
    return t;
  }

  _flat(/** @type {Done} */ t) {
    return { ...t, events: (t.events || []).slice(0, 60), id: t.id };
  }

  /** Follow the stocks of trades closed in the last 45 minutes; then settle each trade's class. */
  _watch(/** @type {number} */ now) {
    const rec = this.rec;
    if (!rec) return;
    for (const t of Object.values(rec.trades)) {
      if (!t.after || t.after.done) continue;
      const price = this.feed.priceOf(t.symbol);
      if (num(price)) E.watchAfter(t, price, Math.min(now, t.after.until));
      if (now >= t.after.until || istParts(now).mins > 15 * 60 + 30) {
        t.after.done = true;
        t.outcome = E.outcomeOf(t);
        this._put(TRADES, [this._flat(t)]);
        this._dirty = true;
      }
    }
  }

  /** After 3:31 PM anything still open is out at the last price seen. */
  _closeOut(/** @type {number} */ now) {
    for (const pos of [...this.s.open]) {
      const price = num(pos.last) ? pos.last : pos.entryAvg;
      E.step(pos, price, Math.max(now, squareOffAt(Date.parse(`${pos.date}T05:00:00Z`))), this.s.rules, {}); // at or after that day's square-off
      if (pos.status === "closed") this._land(pos, now);
    }
    if (this.s.shadow.length) this._runShadow(now, this.s.rules, Math.max(now, squareOffAt(Date.parse(`${this.s.shadow[0].date}T05:00:00Z`))));
  }

  /* ----------------------------------------------------------------------------- the book */

  _book() {
    const rows = this._tbl(STUDY);
    const key = `${rows.length}|${rows.reduce((a, r) => (r.date > a ? r.date : a), "")}`;
    if (this._bookCache && this._bookCache.key === key) return this._bookCache.book;
    const built = rows.length ? L.buildBook(rows) : null;
    const book = built && built.sessions >= L.MIN_SESSIONS ? built : null; // too few sessions: the gate does not consult it
    this._bookCache = { key, book };
    return book;
  }

  /* -------------------------------------------------------------------------- after close */

  async _after(/** @type {number} */ now) {
    if (this._afterBusy) return;
    const t = istParts(now);
    const date = t.date;
    const f = (this.s.finished[date] = this.s.finished[date] || {});
    if (f.close && f.compare && f.improve) return;
    this._afterBusy = true;
    try {
      if (!f.close) {
        this._rec(date);
        this._save();
        f.close = true;
      }
      if (!f.compare && t.mins >= 15 * 60 + 50 && (f.compareTry || 0) < 4 && now - (f.compareAt || 0) > 10 * 60000) {
        f.compareTry = (f.compareTry || 0) + 1;
        f.compareAt = now;
        try {
          await this.compare(date);
          f.compare = true;
        } catch (err) {
          this.log.log(`[robot] comparison: ${err.message}`);
          if (f.compareTry >= 4) f.compare = true;
        }
        this._save();
      }
      if (f.compare && !f.improve && t.mins >= 15 * 60 + 55) {
        await this.improveDay(date, { by: "itself" });
        f.improve = true;
        this._save();
      }
    } finally {
      this._afterBusy = false;
    }
  }

  /** The robot's day against the trader's, kept in the robot_days table. */
  async compare(/** @type {string} */ date) {
    const trades = this._tbl(TRADES).filter((t) => t.date === date);
    const rec = this.docs.read(dayName(date), null);
    /** @type {Stored[]} */ let actual = [];
    if (typeof this.actual === "function") actual = (await this.actual(date)) || [];
    const c = C.compareDay({ date, robot: trades, actual, skips: rec ? rec.decisions : [] });
    const row = this._tbl(DAYS).find((x) => x.id === date) || { id: date, date };
    this._put(DAYS, [{ ...row, compare: c, comparedAt: new Date(this.now()).toISOString() }]);
    return c;
  }

  /**
   * Count the robot's mistakes, look at every correction again and put the changes that are proven so far on trial (improve.js);
   * ask the AI to review the day and veto a change if it finds a reason in the data.
   */
  async improveDay(/** @type {string} */ date, /** @type {{ by?: string }} */ { by = "manual" } = {}) {
    const trades = this._tbl(TRADES);
    const dates = this._tbl(DAYS).map((x) => x.id);
    const today = date;
    const barsOf = await this._barsReady(trades);
    // first, the corrections already made: out of the rulebook when they do not help, into it when their trial is passed
    const ev = I.evaluate({ corrections: this.s.corrections, trades, today, dates, rules: this.s.rules, barsOf });
    let rules = this.s.rules;
    const reverted = ev.reverts;
    const applied = ev.starts;
    for (const u of reverted) rules = E.clampRules(I.revertChanges(rules, u.changes));
    for (const u of applied) rules = E.clampRules(I.applyChanges(rules, u.changes));
    this.s.corrections = ev.corrections;
    // then the new ones
    const weighed = I.candidates({ trades, rules, corrections: this.s.corrections, dates, barsOf });
    const proposals = I.propose({ weighed, today });
    this.s.waiting = weighed.filter((/** @type {Candidate} */ x) => !x.ok).map((/** @type {Candidate} */ x) => ({ key: x.key, summary: x.summary, text: x.text }));
    /** @type {Stored | null} */ let aiNote = null;
    if (this.s.withAi && (!this.ai || !this.ai.guard || this.ai.guard.autoAllowed() || this.ai.guard.clicked()) && this.ai && this.ai.robotCoach && typeof this.ai.configured === "function" && this.ai.configured() && (proposals.length || trades.some((t) => t.date === date))) {
      try {
        aiNote = await this.ai.robotCoach.review(this._coachInput(date, trades, proposals));
      } catch (err) {
        aiNote = { failed: true, error: err && err.message ? err.message : "The AI review failed." };
      }
    }
    const vetoes = aiNote && !aiNote.failed ? aiNote.vetoes || [] : [];
    const vetoed = proposals.filter((p) => vetoes.some((/** @type {{ id: string, why: string }} */ v) => v.id === p.id)).map((p) => ({ ...p, status: "vetoed", vetoWhy: vetoes.find((/** @type {{ id: string, why: string }} */ v) => v.id === p.id)?.why || "" }));
    const trials = proposals.filter((p) => !vetoed.some((v) => v.id === p.id)).map((p) => ({ ...p, status: "trial" }));
    this.s.corrections.push(...trials, ...vetoed);
    this.s.corrections = this.s.corrections.slice(-300);
    this.s.rules = rules;
    const mine = trades.filter((t) => t.date === date);
    const row = this._tbl(DAYS).find((x) => x.id === date) || { id: date, date };
    this._put(DAYS, [{ ...row, improved: { at: new Date(this.now()).toISOString(), by, applied: applied.map((/** @type {Correction} */ c) => ({ id: c.id, title: c.title, summary: c.summary, why: c.why })), trials: trials.map((c) => ({ id: c.id, title: c.title, summary: c.summary, why: c.why })), vetoed: vetoed.map((c) => ({ id: c.id, title: c.title, why: c.vetoWhy })), reverted: reverted.map((c) => ({ id: c.id, title: c.title, result: c.result })), ai: aiNote }, summary: { trades: mine.length, net: r2(mine.reduce((a, t) => a + (t.net || 0), 0)), bad: mine.filter((t) => t.outcome && t.outcome.tone === "bad").length } }]);
    if (aiNote && !aiNote.failed) {
      this.s.notes = [{ date, at: new Date(this.now()).toISOString(), ...aiNote }, ...this.s.notes].slice(0, 30);
    }
    for (const c of trials) this._note(`On trial, not in use yet: ${c.summary}. ${c.why}`);
    for (const c of applied) this._note(`Correction in use: ${c.summary}. ${/** @type {NonNullable<Correction["result"]>} */ (c.result).text}`);
    for (const c of reverted) this._note(`Undone: ${c.summary}. ${/** @type {NonNullable<Correction["result"]>} */ (c.result).text}`);
    this._save();
    this._lessons();
    return { applied, trials, vetoed, reverted, proposals, ai: aiNote };
  }

  /** (trade) → the stored 5-minute bars of its session, or null: each stock's record is opened once for one evening's look. */
  _barsOf(/** @type {Map<string, Map<string, Bar[]> | null>} */ seen = new Map()) {
    return (/** @type {{ symbol: string, date: string }} */ t) => {
      if (!this.history) return null;
      if (!seen.has(t.symbol)) {
        let days = null;
        try {
          days = this.history.record(t.symbol) ? wholeSessions(this.history.bars(t.symbol)) : null;
        } catch (_) {
          days = null; // unreadable: this stock's trades are not weighed
        }
        seen.set(t.symbol, days);
      }
      const days = seen.get(t.symbol);
      return (days && days.get(t.date)) || null;
    };
  }

  /**
   * The same look-up with the records of the stocks traded lately opened beforehand, one stock at a time and a breath between them.
   * 1 Jan 2027: the first look at each stock opened a year of its bars in the middle of one pass over all the trades, so on that
   * evening the server answered nobody for 2.9 s. A stock traded only longer ago is still opened at its first look, as before.
   */
  async _barsReady(/** @type {{ symbol: string, date: string }[]} */ trades) {
    /** @type {Map<string, Map<string, Bar[]> | null>} */ const seen = new Map();
    const barsOf = this._barsOf(seen);
    if (!this.history) return barsOf;
    const from = [...new Set(trades.map((t) => t.date))].sort().slice(-WARM_SESSIONS)[0] || "";
    for (const symbol of new Set(trades.filter((t) => t.date >= from).map((t) => t.symbol))) {
      barsOf({ symbol, date: "" });
      await new Promise((r) => setImmediate(r));
    }
    return barsOf;
  }

  _coachInput(/** @type {string} */ date, /** @type {Stored[]} */ trades, /** @type {ProposeRow[]} */ proposals) {
    const mine = trades.filter((t) => t.date === date);
    const reg = I.register(trades, this.s.corrections, this._tbl(DAYS).map((x) => x.id));
    const cmp = this._tbl(DAYS).find((x) => x.id === date)?.compare || null;
    return {
      date,
      rules: this.s.rules,
      today: mine.map((t) => ({ symbol: t.symbol, side: t.side, score: t.score, entry: t.entryClock, exit: t.exitClock, why: t.why, netR: t.netR, net: t.net, peakR: t.peakR, outcome: t.outcome && t.outcome.id, hour: t.hour })),
      recent: { trades: trades.filter((t) => t.date <= date).slice(-80).length, avgR: r2(trades.slice(-80).filter((t) => num(t.netR)).reduce((a, t, _, xs) => a + t.netR / xs.length, 0)) },
      mistakes: reg.slice(0, 8).map((/** @type {Stored} */ m) => ({ id: m.id, title: m.title, count: m.count, recent: m.recent, cost: m.cost, state: m.state })),
      proposals: proposals.map((p) => ({ id: p.id, title: p.title, change: p.summary, why: p.why, evidence: p.evidence })),
      trialRule: { proposedAfter: T.RULE.found, entersAfter: T.RULE.trial, staysAfter: T.RULE.check, what: "trades and sessions needed; times: how often the gain must exceed its own error" },
      onTrial: this.s.corrections.filter((c) => c.status === "trial").map((c) => ({ id: c.id, summary: c.summary, since: c.date, soFar: (c.result && c.result.text) || "" })),
      activeCorrections: this.s.corrections.filter((c) => c.status === "active").map((c) => ({ id: c.id, summary: c.summary, since: c.date })),
      comparison: cmp ? { you: cmp.you, robot: cmp.robot, lessons: cmp.lessons } : null,
    };
  }

  /** What the robot has found, in plain words, for the trading-skills file every AI feature reads. */
  _lessons() {
    const pb = this.ai && this.ai.playbook;
    if (!pb || typeof pb.setSection !== "function") return;
    const trades = this._tbl(TRADES).filter((t) => num(t.netR));
    const active = this.s.corrections.filter((/** @type {Correction} */ c) => c.status === "active" || c.status === "kept").slice(-6);
    /** @type {string[]} */ const lines = [];
    lines.push(`Paper trades the advisor's calls with play money: ${trades.length} finished, ${trades.length ? r2(trades.reduce((a, t) => a + t.netR, 0) / trades.length) : 0}R a trade after costs.`);
    for (const c of active) lines.push(`- Corrected ${c.date}: ${c.summary} (${c.why})${c.status === "kept" ? " — measured in use, kept" : " — in use, not proven yet"}.`);
    for (const c of this.s.corrections.filter((/** @type {Correction} */ x) => x.status === "trial").slice(-3)) lines.push(`- On trial since ${c.date}, not in use: ${c.summary}.`);
    const rejected = this.s.corrections.filter((/** @type {Correction} */ c) => c.status === "reverted").slice(-3);
    for (const c of rejected) lines.push(`- Tried and undone ${c.date}: ${c.summary} — it did not help.`);
    try {
      pb.setSection(SECTION_ROBOT, lines.join("\n"));
    } catch (_) {
      /* the file is only a convenience */
    }
  }

  /* ------------------------------------------------------------------------------ the study */

  universe() {
    let list = null;
    try {
      list = this.market && this.market.indexList ? this.market.indexList.list("nifty100") : null;
    } catch (_) {
      list = null;
    }
    return (list && list.length ? list : SNAP.indices.nifty100 || []).slice(0, 100);
  }

  /**
   * Read the NIFTY 100's 5-minute bars, trade every level's first test of every whole session not yet studied,
   * and add the sessions to the Level Book. The first run goes back about 30 sessions.
   */
  study(/** @type {{ trigger?: string, days?: number | null, universe?: string[] | null }} */ { trigger = "manual", days = null, universe = null } = {}) {
    if (!this.market) return Promise.reject(new RobotError("The study needs the market connection.", "no_market", 409));
    if (this.job && !this.job.finishedAt) return Promise.reject(new RobotError("The study is already running.", "busy", 409));
    const uni = universe || this.universe();
    const first = this._tbl(STUDY).length < 10;
    this.job = { trigger, total: uni.length, done: 0, current: "", error: "", startedAt: new Date(this.now()).toISOString(), finishedAt: null, sessions: 0, backfill: first };
    return this._study(uni, days || (first ? STUDY_DAYS_FIRST : STUDY_DAYS_DAILY))
      .catch((/** @type {Error | undefined} */ err) => {
        /** @type {Job} */ (this.job).error = err && err.message ? err.message : String(err);
        this.log.log(`[robot] study: ${/** @type {Job} */ (this.job).error}`);
        throw err;
      })
      .finally(() => {
        /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
      });
  }

  async _study(/** @type {string[]} */ uni, /** @type {number} */ days) {
    const market = /** @type {MarketService} */ (this.market); // study() refuses without one
    const job = /** @type {Job} */ (this.job);
    const history = /** @type {History} */ (this.history);
    if (typeof market.instruments === "function") await market.instruments();
    const now = this.now();
    // a session studied under another fill rule is studied again (30 Dec 2026: the stop was filled at its own price through a gap)
    const have = new Set(this._tbl(STUDY).filter((r) => r.rule === L.RULE).map((r) => r.id));
    const todayDone = istParts(now).mins >= 15 * 60 + 35;
    const today = istParts(now).date;
    /** @type {Map<string, BySession>} */ const bySession = new Map(); // date → { trials: {SYM: [..]}, lasts: {}, own: {} }
    /** @type {{ symbol: string, error: string }[]} */ const failed = [];
    let bars5 = 0;
    for (const symbol of uni) {
      job.current = symbol;
      let fromStore = false;
      try {
        // the stored year when there is one (no network); Zerodha's history otherwise
        fromStore = Boolean(this.history && this.history.record(symbol));
        let bars;
        if (fromStore) bars = history.bars(symbol);
        else {
          const it = await market._instrument(symbol);
          const raw = await market._call((/** @type {any} */ k) => k.historical(it.t, "5minute", new Date(now - days * 86400000), new Date(now)));
          bars = (raw || []).map((/** @type {DayBar} */ b) => ({ t: msOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter((/** @type {Bar} */ b) => num(b.t));
        }
        bars5 += bars.length;
        /** @type {Map<string, Bar[]>} */ const byDate = new Map();
        for (const b of bars) {
          const d = istParts(b.t).date;
          /** @type {Bar[]} */ (byDate.get(d) || byDate.set(d, []).get(d)).push(b);
        }
        const dates = [...byDate.keys()].sort().filter((d) => d < today || todayDone).slice(-(LEVEL_SESSIONS + 1));
        dates.forEach((d, i) => {
          const day = /** @type {Bar[]} */ (byDate.get(d));
          if (!i || day.length < 60) return;
          const pd = /** @type {Bar[]} */ (byDate.get(dates[i - 1]));
          if (pd.length < 60 || have.has(d)) return;
          const prev = { h: Math.max(...pd.map((b) => b.h)), l: Math.min(...pd.map((b) => b.l)), c: pd[pd.length - 1].c };
          const atrPrev = L.meanRange(pd);
          const r = L.studySession(day, prev, { costPct: COSTS.roundTripPct(), atr5: atrPrev });
          const slot = /** @type {BySession} */ (bySession.get(d) || bySession.set(d, { trials: {}, lasts: {}, own: {} }).get(d));
          slot.trials[symbol] = r.trials;
          slot.lasts[symbol] = { h: prev.h, l: prev.l, c: prev.c, atr5: r2(atrPrev) };
          slot.own[symbol] = { h: Math.max(...day.map((b) => b.h)), l: Math.min(...day.map((b) => b.l)), c: day[day.length - 1].c, atr5: r2(L.meanRange(day)) };
        });
      } catch (err) {
        failed.push({ symbol, error: String(err && err.message ? err.message : err).slice(0, 80) });
      }
      job.done += 1;
      if (fromStore) await new Promise((r) => setImmediate(r)); // let the server breathe between stocks
      else if (this.gapMs) await sleep(this.gapMs);
    }
    /** @type {Stored[]} */ const rows = [];
    for (const [date, slot] of bySession) {
      if (Object.keys(slot.trials).length < Math.min(10, Math.ceil(uni.length / 2))) continue; // a day most stocks lack is not a session
      const agg = L.aggregate(slot.trials);
      rows.push({ id: date, date, rule: L.RULE, source: date === today ? "live" : "backfill", at: new Date(now).toISOString(), stocks: Object.keys(slot.trials).length, tests: Object.values(slot.trials).reduce((a, t) => a + t.length, 0), pooled: agg.pooled, stock: agg.stock, lasts: slot.lasts, own: slot.own });
    }
    this._put(STUDY, rows);
    // the Level Book keeps its newest 120 sessions (each row holds the NIFTY 100's levels; older ones only grew memory)
    const study = this._tbl(STUDY).map((r) => r.id).sort();
    if (study.length > 120 && typeof this.docs.removeItems === "function") this.docs.removeItems(STUDY, study.slice(0, study.length - 120));
    this._bookCache = null;
    this._skillCache = null;
    job.sessions = rows.length;
    job.failed = failed.length;
    this.s.backfilled = true;
    this._note(`Studied ${rows.length} session${rows.length === 1 ? "" : "s"} of the NIFTY 100 (${bars5} five-minute bars, ${failed.length} stocks failed).`);
    this._save();
    this._levelLessons();
    return { sessions: rows.length, failed };
  }

  /** The Level Book's findings in plain words, for the trading-skills file. */
  _levelLessons() {
    const pb = this.ai && this.ai.playbook;
    const book = this._book();
    if (!pb || typeof pb.setSection !== "function" || !book || book.sessions < 5) return;
    const rows = Object.entries(book.pooled)
      .filter(([, v]) => v[0] >= L.MIN_POOLED)
      .map(([k, v]) => ({ k, n: v[0], hit: Math.round((v[1] / v[0]) * 100), avg: v[2] / v[0] }));
    const name = (/** @type {string} */ k) => {
      const [kind, play, side] = k.split("|");
      return `${L.KINDS[kind]} ${play === "bounce" ? "holds" : "breaks"} (${side})`;
    };
    const best = rows.filter((r) => r.avg > 0.03).sort((a, b) => b.avg - a.avg).slice(0, 5);
    const worst = rows.filter((r) => r.avg < -0.03).sort((a, b) => a.avg - b.avg).slice(0, 4);
    const sk = this.learning().skill;
    const body = [
      `Measured on the NIFTY 100's last ${book.sessions} sessions (${book.from} to ${book.to}), the first test of each level traded on 5-minute bars after costs (stop 0.6 ATR, target 1.5R).`,
      best.length ? "Has paid:" : "No kind of level has paid after costs over this period.",
      ...best.map((r) => `- ${name(r.k)}: ${r.n} tests, ${r.hit}% won, ${r.avg > 0 ? "+" : ""}${r2(r.avg)}R a test`),
      ...(worst.length ? ["Has lost money:", ...worst.map((r) => `- ${name(r.k)}: ${r.n} tests, ${r.hit}% won, ${r2(r.avg)}R a test`)] : []),
      `Its own suggestions: ${sk.graduation.text}`,
    ].join("\n");
    try {
      pb.setSection(SECTION_LEVELS, body);
    } catch (_) {
      /* the file is only a convenience */
    }
  }

  /* ------------------------------------------------------------- learning by itself, all year */

  _connected() {
    try {
      return Boolean(this.market && this.market.mode() === "kite");
    } catch (_) {
      return false;
    }
  }

  /** The predictor's counts are older than the newest stored session (or there are none). */
  _stale() {
    const st = /** @type {History} */ (this.history).status();
    if (!st.stocks) return false;
    const d = this.docs.read(PRED, null);
    return !d || !d.lastDate || d.lastDate < st.to;
  }

  /**
   * Learning needs no one. Whenever Zerodha is connected: a year of 5-minute bars for every NIFTY 100 stock is
   * read and saved (resuming where it stopped), topped up after each close, and, once the history is current,
   * the Level Book and the predictor are rebuilt from every stored session and the learning points saved.
   * Never in the half hour the scanner fills its buffer; in the session only a few stocks at a time.
   */
  _learnAuto(/** @type {number} */ now) {
    if (this._learnBusy || !this.history || !this._connected()) return;
    // 8 Dec 2026: the owner's hours (set by the app, market/hours.js): no history download or relearning in market hours
    if (typeof this.heavyHold === "function" && this.heavyHold(now)) return;
    if (now - this._learnCheckAt < 30000) return;
    this._learnCheckAt = now;
    const t = istParts(now);
    const weekday = t.dow >= 1 && t.dow <= 5;
    if (weekday && t.mins >= 8 * 60 + 55 && t.mins < 9 * 60 + 40) return;
    const inSession = weekday && t.mins >= 9 * 60 + 40 && t.mins <= 15 * 60 + 35;
    const needs = this.history.needs();
    if (!needs.length && !this._stale()) return;
    this._learnBusy = true;
    (async () => {
      try {
        if (needs.length) await /** @type {History} */ (this.history).sync({ trigger: "itself", max: inSession ? 25 : Infinity });
        if (!/** @type {History} */ (this.history).needs().length) await this._relearn();
      } catch (err) {
        this.log.log(`[robot] learning: ${err && err.message ? err.message : err}`);
      } finally {
        this._learnBusy = false;
      }
    })();
  }

  /** Rebuild everything learned from the stored year: the Level Book's sessions, the predictor, the points. */
  async _relearn() {
    await this.study({ trigger: "itself", universe: this.universe() }).catch((err) => {
      if (!(err && err.code === "busy")) throw err;
    });
    await this.learnPredictor();
    this.s.learned = { at: new Date(this.now()).toISOString(), to: /** @type {History} */ (this.history).status().to };
    this._note(`Learned from ${/** @type {History} */ (this.history).status().sessions} sessions of the NIFTY 100 (history to ${/** @type {NonNullable<State["learned"]>} */ (this.s.learned).to}).`);
    this._save();
  }

  /** The predictor: samples from every stored session, walk-forward skill, tomorrow's ranking, the learning points. */
  async learnPredictor() {
    if (!this.history) return null;
    // 30 Dec 2026: one stock at a time, the server breathing in between. A year of all hundred used to be opened, held and worked
    // through in one go: some seconds in which nothing else was answered.
    /** @type {Sample[]} */ const samples = [];
    /** @type {ReturnType<typeof P.buildSamples>["latest"]} */ const latest = {};
    /** @type {string | null} */ let lastDate = null;
    let stocks = 0;
    for (const sym of this.universe()) {
      if (!this.history.record(sym)) continue;
      const sess = wholeSessions(levelled(this.history.bars(sym)));
      if (sess.size >= 25) {
        const one = P.buildSamples(new Map([[sym, sess]]));
        for (const s of one.samples) samples.push(s);
        Object.assign(latest, one.latest);
        if (one.lastDate && (!lastDate || one.lastDate > lastDate)) lastDate = one.lastDate;
        stocks += 1;
      }
      await new Promise((r) => setImmediate(r));
    }
    if (stocks < 10) return null;
    if (!lastDate || samples.length < 500) return null;
    const tr = P.train(samples);
    const before = this.docs.read(PRED, null);
    const dp = P.diffPoints(P.points(tr.counts, samples).slice(0, 40), before ? before.points : []);
    const doc = {
      ver: 1,
      at: new Date(this.now()).toISOString(),
      lastDate,
      nextDate: P.nextWeekday(lastDate),
      stocks,
      samples: samples.length,
      counts: tr.counts,
      series: tr.series,
      summary: tr.summary,
      picks: P.rank(tr.counts, latest, { limit: 25 }),
      points: dp.points.map((p) => ({ ...p, firstSeen: p.firstSeen || lastDate })),
      gone: dp.gone,
    };
    this.docs.write(PRED, doc);
    this._picksSeen = null;
    this._predLessons(doc);
    return doc;
  }

  /** What the predictor has found, in plain words, for the trading-skills file every AI feature reads. */
  _predLessons(/** @type {Stored} */ doc) {
    const pb = this.ai && this.ai.playbook;
    if (!pb || typeof pb.setSection !== "function") return;
    const top = doc.points.filter((/** @type {Stored} */ p) => p.kind === "market").slice(0, 4).map((/** @type {Stored} */ p) => `- ${p.text}`);
    const body = [`Measured on ${doc.stocks} NIFTY 100 stocks over a stored year (${doc.samples} stock-sessions; history to ${doc.lastDate}). A clean directional day is a move of 0.6 times the stock's average daily range before 0.3 times against it, from the 9:30 price.`, `Its own record: ${doc.summary.text}`, ...top].join("\n");
    try {
      pb.setSection(SECTION_PRED, body);
    } catch (_) {
      /* the file is only a convenience */
    }
  }

  /** The tag a trade carries for the predictor's ranking of its stock for the day (rank, chance, side). */
  _pickOf(/** @type {string} */ symbol) {
    const d = this.docs.read(PRED, null);
    if (!d) return null;
    if (this._picksSeen !== d.at) {
      this._picksSeen = d.at;
      this._picksMap = Object.fromEntries((d.picks || []).map((/** @type {Stored} */ p) => [p.symbol, { rank: p.rank, p: p.p, side: p.side }]));
    }
    return this._picksMap[symbol] || null;
  }

  /** Look again now (it does so every half minute by itself): the same loop, without waiting. */
  learnNow() {
    this._learnCheckAt = 0;
    this._learnAuto(this.now());
    return this.historyView();
  }

  /**
   * The year of history: how much is stored, how current it is, and whether the learning is running.
   * @returns {HistoryViewResult}
   */
  historyView() {
    if (!this.history) return { available: false, reason: "The history needs the market connection." };
    return { available: true, ...this.history.status(), learned: this.s.learned || null, busy: this._learnBusy, connected: this._connected() };
  }

  /**
   * The predictor's page: the ranked stocks for the next session with their best levels, the points, the skill.
   * @returns {Stored}
   */
  predictor() {
    const d = this.docs.read(PRED, null);
    const history = this.historyView();
    if (!d) return { available: false, reason: "Not learned yet. As soon as Zerodha is connected the robot reads a year of the NIFTY 100's 5-minute bars into the database and learns from all of it by itself.", history };
    const study = this._tbl(STUDY).sort((a, b) => (a.date < b.date ? -1 : 1));
    const book = study.length >= L.MIN_SESSIONS ? L.buildBook(study) : null;
    const own = study.length ? study[study.length - 1].own : {};
    const picks = (d.picks || []).map((/** @type {Stored} */ p) => ({ ...p, levels: book && own[p.symbol] ? L.suggestFor(book, p.symbol, own[p.symbol], { top: 2 }) : [] }));
    const { counts, ...rest } = d;
    return { available: true, ...rest, picks, graduated: d.summary.state === "graduated", base: counts.g.n ? Math.round((counts.g.k / counts.g.n) * 100) : null, history };
  }

  /* --------------------------------------------------------------------------- the views */

  _row(/** @type {Open} */ p) {
    const dir = p.side === "long" ? 1 : -1;
    const last = num(p.last) ? p.last : p.entryAvg;
    const pnl = r2(this._unreal(p));
    return { id: p.id, symbol: p.symbol, side: p.side, qty: p.qty, qty0: p.qty0, entryAt: p.entryAt, entryClock: p.entryClock, entryAvg: p.entryAvg, last, stop: p.stop, stop0: p.stop0, t1: p.t1, t2: p.t2, risk: p.risk, pnl, r: p.riskRs ? r2(pnl / p.riskRs) : null, peak: p.peak, trough: p.trough, peakR: r2((dir * (p.peak.price - p.entryAvg)) / p.risk), score: p.score, agree: p.agree, why: p.why, level: p.level, t1Hit: p.t1Hit, events: p.events.slice(-12) };
  }

  /** The live board: what is open, what finished today, what was skipped, the rulebook and the day. */
  board() {
    const now = this.now();
    const date = istParts(now).date;
    const rec = this.rec && this.rec.date === date ? this.rec : this.docs.read(dayName(date), null) || { date, trades: {}, decisions: [], frames: {} };
    const closed = Object.values(rec.trades).sort((a, b) => b.exitAt - a.exitAt);
    const open = this.s.open.map((/** @type {Open} */ p) => this._row(p));
    const net = closed.reduce((a, t) => a + (t.net || 0), 0) + open.reduce((/** @type {number} */ a, /** @type {{ pnl: number }} */ p) => a + p.pnl, 0);
    const wins = closed.filter((t) => t.net > 0).length;
    return {
      at: new Date(now).toISOString(),
      date,
      paperOnly: true,
      settings: this.settings(),
      live: this._live(),
      open,
      closed: closed.map((t) => ({ id: t.id, symbol: t.symbol, side: t.side, qty: t.qty0, entryClock: t.entryClock, exitClock: t.exitClock, entryAvg: t.entryAvg, exitAvg: t.exitAvg, net: t.net, netR: t.netR, why: t.why, peakClock: t.peak.clock, peakPnl: t.peakPnl, outcome: t.outcome, score: t.score })),
      decisions: rec.decisions.slice(-40).reverse(),
      day: { trades: closed.length + open.length, net: r2(net), wins, winPct: closed.length ? Math.round((wins / closed.length) * 100) : null, netPct: r2((net / this.s.rules.capital) * 100) },
      log: this.s.log.slice(0, 12),
    };
  }

  /**
   * One day's flight record: every trade with its frames and events, and every decision.
   * @returns {DayResult}
   */
  day(/** @type {string} */ date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new RobotError("That is not a valid date (use YYYY-MM-DD).");
    const d = this.rec && this.rec.date === date ? this.rec : this.docs.read(dayName(date), null);
    if (!d) return { available: false, date, reason: "The robot recorded nothing on that day (it records while Zerodha is connected in market hours)." };
    const trades = Object.values(d.trades).concat(this.s.open.filter((p) => p.date === date)).sort((a, b) => a.entryAt - b.entryAt);
    return { available: true, date, trades: trades.map((t) => ({ ...t, frames: (d.frames || {})[t.id] || [] })), decisions: d.decisions || [] };
  }

  days() {
    const ix = this.docs.read(INDEX, null) || { days: [] };
    const rows = new Map(this._tbl(DAYS).map((r) => [r.id, r]));
    const trades = this._tbl(TRADES);
    return ix.days
      .slice()
      .reverse()
      .map((/** @type {string} */ date) => {
        const mine = trades.filter((t) => t.date === date);
        const r = rows.get(date) || {};
        const open = this.s.open.filter((p) => p.date === date).length;
        return { date, trades: mine.length, open, net: r2(mine.reduce((a, t) => a + (t.net || 0), 0)), compared: Boolean(r.compare), you: r.compare ? r.compare.you.net : null, gap: r.compare ? r.compare.gap : null, corrected: r.improved ? r.improved.applied.length : 0 };
      });
  }

  /**
   * The comparison of a day, worked out if it has not been (or when asked again).
   * @returns {Promise<Compare>}
   */
  async comparison(/** @type {string} */ date, /** @type {{ refresh?: boolean }} */ { refresh = false } = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new RobotError("That is not a valid date (use YYYY-MM-DD).");
    const row = this._tbl(DAYS).find((x) => x.id === date);
    if (row && row.compare && !refresh) return { ...row.compare, comparedAt: row.comparedAt };
    const c = await this.compare(date);
    return { ...c, comparedAt: new Date(this.now()).toISOString() };
  }

  comparisons() {
    const list = this._tbl(DAYS).map((r) => r.compare).filter(Boolean);
    return C.compareRange(list);
  }

  /**
   * The Level Book's skill session by session, worked out once for each state of the study table. The learning page, the
   * Level Book and the robot's note for the AI all ask for it, and each used to work it out again (31 Dec 2026: 4.5 s
   * with every page and price waiting, each time). Nothing that reads it changes it.
   */
  _skill(/** @type {Stored[]} */ study) {
    const end = study.length ? study[study.length - 1] : null;
    const key = `${L.RULE}|${study.length}|${study.length ? study[0].date : ""}|${end ? end.date : ""}|${end ? end.at || "" : ""}`;
    if (!this._skillCache || this._skillCache.key !== key) this._skillCache = { key, series: L.skillSeries(study) };
    return this._skillCache.series;
  }

  /** What the robot has learned: its mistakes, its corrections, its rulebook, its curve and the Level Book's skill. */
  learning() {
    const trades = this._tbl(TRADES).filter((t) => t.outcome);
    const dates = this._tbl(DAYS).map((x) => x.id);
    const study = this._tbl(STUDY).sort((a, b) => (a.date < b.date ? -1 : 1));
    const series = this._skill(study);
    const grad = L.graduation(series, study.length, { sessions: SESSIONS_TARGET });
    return {
      trades: trades.length,
      sessions: dates.length,
      curve: I.progress(trades),
      mistakes: I.register(trades, this.s.corrections, dates),
      corrections: this.s.corrections.slice().reverse().slice(0, 40).map((/** @type {Correction} */ { shadow, ...c }) => c),
      waiting: this.s.waiting,
      rules: this.rules(),
      notes: this.s.notes.slice(0, 5),
      skill: { series, graduation: grad, studied: study.length, live: study.filter((r) => r.source === "live").length, backfilled: study.filter((r) => r.source !== "live").length, from: study.length ? study[0].date : null, to: study.length ? study[study.length - 1].date : null },
      job: this.job ? { ...this.job } : null,
      auto: { history: this.historyView(), learned: this.s.learned || null },
    };
  }

  /**
   * The Level Book: the best levels for the next session, one stock's levels, and the record by kind of level.
   * @returns {LevelsResult}
   */
  levels(/** @type {{ symbol?: string | null, limit?: number }} */ { symbol = null, limit = 40 } = {}) {
    const study = this._tbl(STUDY).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!study.length) return { available: false, reason: "Not studied yet: the robot reads the NIFTY 100's 5-minute bars each weekday evening from 4 PM while Zerodha is connected, or press Study now.", job: this.job ? { ...this.job } : null };
    const book = L.buildBook(study);
    const latest = study[study.length - 1];
    const sym = symbol ? String(symbol).toUpperCase() : null;
    const grad = L.graduation(this._skill(study), study.length, { sessions: SESSIONS_TARGET });
    const gated = book.sessions < L.MIN_SESSIONS;
    const rows = gated ? [] : sym ? L.suggestFor(book, sym, latest.own[sym] || {}, { top: 6 }) : L.suggestAll(book, latest.own, { top: 2, limit });
    const kinds = Object.entries(book.pooled)
      .map(([k, v]) => {
        const [kind, play, side] = k.split("|");
        return { key: k, kind, name: L.KINDS[kind], play, side, n: v[0], hitPct: Math.round((v[1] / v[0]) * 100), avgR: r2(v[2] / v[0]) };
      })
      .filter((r) => r.n >= L.MIN_POOLED)
      .sort((a, b) => b.avgR - a.avgR);
    return { available: true, gated, minSessions: L.MIN_SESSIONS, provisional: grad.state !== "graduated", basedOn: latest.date, sessions: book.sessions, from: book.from, to: book.to, graduation: grad, forSession: "the next session", rows, kinds, symbol: sym, stock: sym ? { own: latest.own[sym] || null, records: Object.entries(book.stock[sym] || {}).map(([k, v]) => ({ key: k, n: v[0], hitPct: v[0] ? Math.round((v[1] / v[0]) * 100) : null, avgR: v[0] ? r2(v[2] / v[0]) : null })).sort((a, b) => Number(b.avgR) - Number(a.avgR)) } : null, symbols: Object.keys(latest.own).sort(), job: this.job ? { ...this.job } : null };
  }

  /** A short form for the AI features. */
  brief() {
    const l = this.learning();
    return { on: this.s.on, trades: l.trades, sessions: l.sessions, mistakes: l.mistakes.slice(0, 5).map((m) => ({ title: m.title, count: m.count, state: m.state })), corrections: this.s.corrections.filter((c) => c.status === "active").map((c) => c.summary), levelSkill: l.skill.graduation.text };
  }

  /* --------------------------------------------------------------------------------- timer */

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.log.log(`[robot] ${err.message}`);
      }
    }, 5000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(/** @type {NonNullable<typeof this.timer>} */ (this.timer));
    this.timer = null;
  }
}

const DEFAULT_RISK = () => E.DEFAULTS.riskPct;

module.exports = { PaperRobot, RobotError };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../types/records").Stored} Stored */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("../types/market").DayBar} DayBar */
/** @typedef {import("./engine").Rules} Rules */
/** @typedef {import("./engine").PickT} PickT */
/** @typedef {import("./engine").GateCtx} GateCtx */
/** An open position with what the robot adds while it runs it. @typedef {import("./engine").Position & { last?: number | null, frameAt?: number, dayPick?: unknown, by?: any }} Open */
/** A closed one, with what the price did next. @typedef {import("./engine").Finished & { after?: any, outcome?: any }} Done */
/** @typedef {import("./improve").Correction} Correction */
/** @typedef {import("./improve").Candidate} Candidate */
/** @typedef {import("./improve").ProposeRow} ProposeRow */
/** @typedef {NonNullable<ReturnType<typeof L.buildBook>>} Book */
/** @typedef {{ symbol: string, action: string, why: string, side?: string, score?: number, at?: number, clock?: string }} Decision */
/** A day's flight record. @typedef {{ date: string, trades: Record<string, Done>, decisions: (Decision & { at: number })[], frames: Record<string, any[][]>, openedAt: string | null }} RecOut */
/** @typedef {{ on: boolean, since: string | null, withAi: boolean, rules: Rules, corrections: Correction[], open: Open[], shadow: Open[], waiting: { key: string, summary?: string, text?: string }[], finished: Record<string, Stored>, backfilled: boolean, notes: Stored[], log: { at: string, text: string }[], learned?: { at: string, to: string | null } }} State */
/** The study under way or the last one. @typedef {{ trigger: string, total: number, done: number, current: string, error: string, startedAt: string, finishedAt: string | null, sessions: number, backfill: boolean, failed?: number }} Job */
/** The scanner's door. @typedef {{ live: () => boolean, picks: () => PickT[], rowOf?: (symbol: string) => any, priceOf: (symbol: string) => any, detail?: (symbol: string) => any, lean?: () => number | null }} Feed */
/** @typedef {{ docs: FileDocs, feed: Feed, market?: MarketService | null, actual?: ((date: string) => any) | null, ai?: AiService | null, now?: () => number, log?: Log, isHoliday?: (date: string) => boolean, gapMs?: number }} ConstructorArgs */
/** @typedef {{ trials: Record<string, any>, lasts: Record<string, any>, own: Record<string, any> }} BySession */
/** @typedef {Parameters<typeof P.train>[0][number]} Sample */
/** @typedef {{ param: string, value: unknown, start: unknown, changed: boolean }} Row2 */
/** The level a trade is entered at. @typedef {{ kind: string, name: string, play: string, level: number, ev: number | null, hit: number | null, n: number | null }} LevelAtLevel */
/** @typedef {InstanceType<typeof HistoryStore>} History */
/** @typedef {any} HistoryViewResult */
/** @typedef {any} DayResult */
/** @typedef {any} Compare */
/** @typedef {any} LevelsResult */
