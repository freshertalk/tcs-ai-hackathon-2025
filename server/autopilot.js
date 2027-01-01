"use strict";
// The autopilot: the research desk that works by itself, from the evening before to the close.
//
//   PREPARES     from 8:45 every trading morning: for each stock being followed — the regime, the day's script, the events that
//                apply and every scenario (market/scenarios.js), each with its trigger, entry, stop, targets and size
//   WATCHES      from 9:30 to 2:45 PM, every 30 seconds: live prices and the 1-minute bars against every scenario's trigger.
//                A scenario passes through four states — armed, breaking, held (triggered), or spoiled/late/expired
//   PROPOSES     when a scenario fires it runs through the risk gate (risk-gate.js: the risk guard, capital, reward-to-risk,
//                sector and correlation limits, event windows) and becomes an ORDER PROPOSAL: the trade, the size, the stop, the
//                reasons — or a recorded refusal with its reason. You press Review and the order ticket opens ready-filled; the
//                autopilot itself never sends an order
//   PRACTISES    while no trading capital is set, the proposals are worked out on play money (settings.practice, ₹20,000 unless changed):
//                they open no order ticket, send no message, and touch no other size on the desk
//   GRADES       every trigger that fired is followed on the 1-minute bars to its stop, its first target or the broker's square-off, in R
//                after costs, whether it was proposed, refused or taken (pilotrecord.js). The record is kept per scenario; a setup whose
//                last triggers lost money, or that has lost over 20 sessions, is paused for real money until its record recovers
//   CALIBRATES   after the close, the outlook is graded against a year of history (market/calibrate.js): how reliable has the
//                lean been, and which of its voices has paid
//   TELLS YOU    a Telegram message for each new proposal (when the notifier is set up)
//
// It reads the market and the account. It cannot place, change or cancel an order.

const { Voice } = require("./messages");
const { onBand } = require("./market/ticks");
const { regimeOf, scriptFor, buildScenarios, evaluate, openingRange } = require("./market/scenarios");
const { sessionFor, squareOffAt } = require("./market/session");
const { autoEvents, cleanCustom, filedEvents, fromCustom, eventsOn, upcoming, expiriesFrom } = require("./market/events");
const { gradeStock, summarise, sentenceFor } = require("./market/calibrate");
const { gate, cleanSettings, correlation, DEFAULTS } = require("./risk-gate");
const REC = require("./pilotrecord");
const { noteAt: expiryNote } = require("./market/expiryday");
const nse = require("./market/nse-holidays");
const { sectorOf } = require("./market/sectors");
const { randomToken } = require("./crypto");

const IST = 5.5 * 3600 * 1000;
const SETTINGS = "autopilot/settings.json";
const EVENTS = "autopilot/events.json";
const STATE = "autopilot/state.json";
const CALIB = "autopilot/calibration.json";
const LEARN = "autopilot/learn.json";
const COLLECTION = "autopilot_proposals";
const SECTION = "## What the autopilot has measured (written by itself after every close)";
const MAX_UNIVERSE = 20;
const PAUSE_AFTER = 12; // settled proposals before a setup can be paused
/** Why a setup is paused, in the figures that paused it: its latest proposals, or its whole record over twenty sessions and more. */
const pausedFor = (/** @type {Shape} */ x) =>
  x.proof === "losing" && !(x.recent && x.recent.n >= PAUSE_AFTER && x.recent.avgR < -0.15)
    ? `this setup has lost money over ${x.sessions} sessions: ${x.n} proposals averaged ${x.avgR}R after costs.`
    : `this setup's last ${x.recent ? x.recent.n : x.n} proposals averaged ${x.recent ? x.recent.avgR : x.avgR}R after costs.`;
const KEEP_DAYS = 200;
const REFUSED_A_PASS = 12; // stock-days of refused triggers graded in one pass: one request each
const { num, r2, istDate } = require("./figures");
const minuteOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const dayStart = (/** @type {string} */ date) => Date.parse(`${date}T00:00:00Z`) - IST;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._ -]{0,24}$/;

class AutopilotError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "autopilot", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class Autopilot {
  /**
   * @param market   the MarketService (intraday plan, quotes, bars, daily bars, the NFO list, the watchlist)
   * @param docs     the record store
   * @param trading  the TradingService (positions and the risk guard), optional
   * @param notifier the Telegram notifier, optional
   * @param playbook the trading-skills file, optional
   */
  constructor(/** @type {ConstructorArgs} */ { market, docs, trading = null, notifier = null, playbook = null, now = () => Date.now(), log = console }) {
    this.market = market;
    this.docs = docs;
    this.trading = trading;
    this.notifier = notifier;
    this.playbookFile = playbook;
    this.now = now;
    this.log = log;
    this.timer = null;
    this._map = null;
    /** @type {Map<string, Prep>} */ this._prep = new Map(); // symbol -> { date, at, plan, regime, scenarios, events }
    /** @type {Map<string, Live>} */ this._live = new Map(); // symbol -> { at, price, states: { id: {state, note} } }
    /** @type {Map<string, { at: number, bars: Bar[] }>} */ this._bars = new Map(); // symbol -> { at, bars }
    this._busy = null;
    this._prepAt = 0;
    this._calibAt = 0;
    this._lastTick = null;
    /** @type {Map<string, number>} */ this._gradeTries = new Map(); // symbol|date, or a proposal's id -> reads that failed
    this._lastError = "";
    this._cal = null;
    this._learn = null;
    /** @type {unknown} */ this._nfo = null;
    /** @type {(() => string) | null} */
    this.kindSaid = null; // () → what choosing set-ups by the kind of day has been worth (pilotrecord.js), set by app.js
    /** @type {(() => NearIdea[]) | null} */
    this.near = null; // () → the ideas nearest to an edge (pilotrecord.js nearIdeas), set by app.js: what practice money is put on
    /** @type {(() => Parameters<typeof filedEvents>[0]) | null} */
    this.filed = null; // () → the companies' board meetings (server/filings.js meetings()), set by app.js
  }

  /* ----------------------------------------------------------------------------------------- settings */
  settings() {
    const s = this.docs.read(SETTINGS, null) || {};
    return { ...DEFAULTS, on: true, notify: true, exclude: [], ...s };
  }
  setSettings(/** @type {Patch} */ patch = {}, /** @type {string} */ by = "") {
    const cur = this.settings();
    const risk = cleanSettings(patch, cur);
    const next = {
      ...risk,
      on: patch.on === undefined ? cur.on : Boolean(patch.on),
      notify: patch.notify === undefined ? cur.notify : Boolean(patch.notify),
      exclude: Array.isArray(patch.exclude) ? [...new Set(patch.exclude.map((s) => String(s).toUpperCase().trim()).filter((s) => SYMBOL_RE.test(s)))].slice(0, 40) : cur.exclude,
      by,
      at: new Date(this.now()).toISOString(),
    };
    this.docs.write(SETTINGS, next);
    this._prep.clear(); // sizes and gates are worked out again
    return this.settings();
  }

  /* ------------------------------------------------------------------------------------------ events */
  customEvents() {
    return (this.docs.read(EVENTS, null)?.items || []).filter((/** @type {ReadItem} */ e) => e && e.date);
  }
  /** The results days and board meetings the companies announced, in the same shape (market/events.js filedEvents). */
  filedEvents() {
    try {
      return this.filed ? filedEvents(this.filed(), { typed: this.customEvents() }) : [];
    } catch (_) {
      return [];
    }
  }
  addEvent(/** @type {Input} */ input, /** @type {string} */ by = "") {
    const c = cleanCustom(input);
    if (c.error) throw new AutopilotError(c.error, "invalid");
    const items = this.customEvents();
    if (items.length >= 200) throw new AutopilotError("Too many events: delete the old ones first.", "full");
    const rec = { ...c, id: `c-${randomToken(6)}`, by, addedAt: new Date(this.now()).toISOString() };
    this.docs.write(EVENTS, { items: [...items, rec] });
    this._prep.clear();
    return rec;
  }
  removeEvent(/** @type {string} */ id) {
    const items = this.customEvents();
    if (!items.some((/** @type {ReadItem} */ e) => e.id === id)) throw new AutopilotError("No such event.", "not_found", 404);
    this.docs.write(EVENTS, { items: items.filter((/** @type {ReadItem} */ e) => e.id !== id) });
    this._prep.clear();
  }

  async _expiries(/** @type {string} */ today, /** @type {string[]} */ symbols) {
    try {
      const list = typeof this.market.derivatives === "function" ? await this.market.derivatives() : [];
      return expiriesFrom(list, { today, days: 45, symbols });
    } catch (_) {
      return [];
    }
  }

  /** Every event from today for `days` days: the automatic ones, the owner's, and the companies' own (of `symbols` when some are named). */
  async events(/** @type {{ days?: number, symbols?: string[] }} */ { days = 30, symbols = [] } = {}) {
    const today = istDate(this.now());
    const auto = autoEvents({ today, days, expiries: await this._expiries(today, symbols), typed: this.customEvents() });
    const own = /** @type {Autopilot & { resultsSaid?: () => Parameters<typeof fromCustom>[2] }} */ (this); // the app gives it resultsSaid
    const said = typeof own.resultsSaid === "function" ? own.resultsSaid() : null; // what a results session has been like here, once measured
    const mine = this.customEvents().filter((/** @type {ReadItem} */ c) => c.date >= today).map((/** @type {ReadItem} */ c) => fromCustom(c, today, said));
    const filed = this.filedEvents().filter((c) => c.date >= today && (!symbols.length || symbols.includes(c.symbols[0]))).map((c) => fromCustom(c, today, said));
    return [...auto, ...mine, ...filed];
  }

  /* ---------------------------------------------------------------------------------------- the universe */
  universe() {
    const s = this.settings();
    /** @type {string[]} */ let list = [];
    try {
      list = this.market.watchlist ? this.market.watchlist() : [];
    } catch (_) {
      list = [];
    }
    return [...new Set(list)].filter((x) => SYMBOL_RE.test(x) && !/^DEMO/.test(x) && !s.exclude.includes(x)).slice(0, MAX_UNIVERSE);
  }

  /* ------------------------------------------------------------------------------------------- proposals */
  _recs() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((r) => [r.id, r]));
    return this._map;
  }
  _save(/** @type {Shape2} */ r) {
    this._rev = (this._rev || 0) + 1;
    this._recs().set(r.id, r);
    this.docs.putItems(COLLECTION, [r]);
  }
  /** Changes whenever a proposal or the day's state is written (the live hub compares it). */
  fingerprint() {
    return `${this._rev || 0}|${this.settings().on}`;
  }
  _state() {
    const s = this.docs.read(STATE, null) || {};
    const today = istDate(this.now());
    return s.date === today ? s : { date: today, fired: {}, orb: {} };
  }
  _saveState(/** @type {ReadOut | StateOut} */ s) {
    this._rev = (this._rev || 0) + 1;
    this.docs.write(STATE, s);
  }

  proposals(/** @type {{ days?: number }} */ { days = 7 } = {}) {
    const since = istDate(this.now() - days * 86400000);
    return [...this._recs().values()].filter((r) => r.date >= since).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  /** The user's answer to a proposal: "opened" (pressed Review), "ignored". The autopilot never sends anything. */
  decide(/** @type {string} */ id, /** @type {string} */ action, /** @type {string} */ by = "") {
    const r = this._recs().get(id);
    if (!r) throw new AutopilotError("That proposal is no longer there.", "not_found", 404);
    if (!["opened", "ignored"].includes(action)) throw new AutopilotError("Unknown action.", "invalid");
    if (r.status === "blocked") throw new AutopilotError("A refused proposal cannot be acted on.", "invalid");
    this._save({ ...r, response: { action, by, at: new Date(this.now()).toISOString() } });
    return this._recs().get(id);
  }

  /* ----------------------------------------------------------------------------------------- the account */
  /**
   * What the gate works with: the owner's capital and account, or play money and the practice trades still open.
   * @returns {Promise<MoneyResult>}
   */
  async _money() {
    const s = this.settings();
    if (s.capital > 0 || !(s.practice > 0)) return /** @type {MoneyResult} */ ({ practice: false, settings: s, ...(await this._account()) });
    const open = this.proposals({ days: 0 }).filter((p) => p.practice && p.status === "new" && !p.outcome);
    return { practice: true, settings: { ...s, capital: s.practice }, positions: open.map((p) => ({ symbol: p.symbol, side: p.side, qty: p.side === "long" ? p.qty : -p.qty, avg: p.entry, last: p.price })), standing: null };
  }
  async _account() {
    /** @type {Out} */ const out = { positions: [], standing: null };
    if (!this.trading) return out;
    try {
      const p = await this.trading.positions();
      out.positions = ((p && p.net) || []).filter((/** @type {Held} */ x) => Number(x.quantity) !== 0).map((/** @type {Held} */ x) => ({ symbol: x.symbol, side: Number(x.quantity) > 0 ? "long" : "short", qty: Number(x.quantity), avg: x.average_price ?? x.average ?? x.avg, last: x.last_price ?? x.last })); // positions carry `average` (trading/broker.js)
    } catch (_) {
      /* the gate works with what it has */
    }
    try {
      const s = /** @type {(Standing & { standing?: Standing }) | null} */ (/** @type {unknown} */ (typeof this.trading.riskStatus === "function" ? await this.trading.riskStatus() : null));
      out.standing = s && s.standing ? s.standing : s || null;
    } catch (_) {
      /* no standing known */
    }
    return out;
  }

  async _closes(/** @type {string} */ symbol) {
    try {
      const d = await this.market.daily(symbol);
      return new Map((d.candles || []).map((/** @type {DayBar} */ c) => [String(c.t).slice(0, 10), c.c]));
    } catch (_) {
      return new Map();
    }
  }

  /** A correlation function over the symbols the gate asks about, from daily closes read ahead of time. */
  async _corrFor(/** @type {string} */ symbol, /** @type {string[]} */ others) {
    /** @type {Map<string, Map<string, number>>} */ const cache = new Map();
    cache.set(symbol, await this._closes(symbol));
    for (const o of others) if (!cache.has(o)) cache.set(o, await this._closes(o));
    // day against the same day (31 Dec 2026): counted from the end, one copy a session behind made two stocks that move as one look unrelated
    return (/** @type {string} */ a, /** @type {string} */ b) => {
      if (!cache.has(a) || !cache.has(b)) return null;
      const [x, y] = /** @type {Map<string, number>[]} */ ([cache.get(a), cache.get(b)]);
      const days = [...x.keys()].filter((t) => y.has(t)).sort();
      return correlation(days.map((t) => /** @type {number} */ (x.get(t))), days.map((t) => /** @type {number} */ (y.get(t))));
    };
  }

  /* ----------------------------------------------------------------------------------------- the playbook */
  async _prepare(/** @type {string} */ symbol, /** @type {boolean} */ force = false) {
    const now = this.now();
    const today = istDate(now);
    const hit = this._prep.get(symbol);
    if (hit && hit.date === today && !force && now - hit.at < 10 * 60000) return hit;
    const plan = await this.market.intradayPlan(symbol);
    if (!plan || !plan.available) {
      /** @type {Prep} */ const rec = { date: today, at: now, plan: plan || null, regime: null, scenarios: [], events: null, script: [] };
      this._prep.set(symbol, rec);
      return rec;
    }
    const d = await this.market.daily(symbol);
    const done = (d.candles || []).filter((/** @type {DayBar} */ c) => String(c.t).slice(0, 10) < plan.nextSession);
    const regime = regimeOf(done);
    const date = plan.nextSession || today;
    const evs = await this.events({ days: 20, symbols: [symbol] });
    const ev = eventsOn(evs, date, symbol);
    const dayRs = plan.dayRangePct && plan.last ? (plan.dayRangePct / 100) * plan.last : null;
    const scenarios = buildScenarios({ symbol, plan, regime, events: ev, dayRs });
    const rec = { date, at: now, plan, regime, scenarios, events: ev, script: scriptFor({ open: plan.open, habits: plan.habits, plan, events: ev }), upcoming: upcoming(evs, today, { symbol, days: 14 }) };
    if (this._prep.size > 60) this._prep.clear();
    this._prep.set(symbol, rec);
    return rec;
  }

  /**
   * The playbook of one stock for the page: regime, script, scenarios with where each stands now, events, and the size.
   * @returns {Promise<PlaybookResult>}
   */
  async playbook(/** @type {string} */ symbol, /** @type {{ withAccount?: boolean }} */ { withAccount = false } = {}) {
    if (!SYMBOL_RE.test(symbol)) throw new AutopilotError("That is not a valid symbol.", "invalid");
    const now = this.now();
    const prep = await this._prepare(symbol);
    if (!prep.plan || !prep.plan.available) return /** @type {PlaybookResult} */ ({ available: false, symbol, reason: (prep.plan && prep.plan.reason) || "Too little history for a playbook." });
    const live = this._live.get(symbol);
    const state = this._state();
    const minute = minuteOf(now);
    const open = istDate(now) === prep.date && minute >= 9 * 60 + 15 && minute < 15 * 60 + 30;
    const learn = this.learned();
    const cal = this.calibration();
    /** @type {Partial<NonNullable<typeof prep.plan.lean>>} */ const lean = prep.plan.lean || {};
    const scenarios = prep.scenarios.map((/** @type {Sc} */ sc) => {
      const st = sc.kind === "entry" ? (live && live.states[sc.id]) || (state.fired[`${symbol}|${sc.id}`] ? { state: "triggered", note: "It fired today." } : { state: open ? "armed" : "waiting", note: open ? "Watching." : "Not before 9:30." }) : null;
      const rec = learn.byScenario[sc.id];
      return { ...sc, status: st, learned: rec ? { n: rec.n, avgR: rec.avgR, winRate: rec.winRate, paused: Boolean(rec.paused) } : null };
    });
    let sizing = null;
    if (withAccount) {
      const entry = scenarios.find((/** @type {Sc} */ s) => s.kind === "entry" && s.id.startsWith("break-") && (lean.call === "short-bias" ? s.side === "short" : s.side === "long"));
      if (entry && entry.plan) {
        const acct = await this._money();
        const corr = await this._corrFor(symbol, acct.positions.map((p) => p.symbol));
        sizing = { scenario: entry.id, label: entry.label, practice: acct.practice, ...gate(/** @type {GateAsk} */ ({ symbol, side: entry.side, entry: entry.plan.entry, stop: entry.plan.stop, targets: entry.plan.targets, sizeFactor: entry.sizeFactor, settings: acct.settings, positions: acct.positions, standing: acct.standing, events: prep.events, note: expiryNote(this.now()), proposalsToday: this.proposals({ days: 0 }).filter((p) => p.status === "new" && Boolean(p.practice) === Boolean(acct.practice)).length, corr })) };
      }
    }
    return /** @type {PlaybookResult} */ (/** @type {unknown} */ ({
      available: true,
      symbol,
      date: prep.date,
      open,
      at: new Date(prep.at).toISOString(),
      last: prep.plan.last,
      lean: { call: lean.call, score: lean.score, agreement: lean.agreement, reliability: sentenceFor(cal, lean.score) },
      regime: prep.regime ? { ...prep.regime, said: this.kindSaid ? this.kindSaid() : "" } : null,
      script: prep.script,
      scenarios,
      events: { today: prep.events, upcoming: prep.upcoming },
      sizing,
      proposals: this.proposals({ days: 0 }).filter((p) => p.symbol === symbol),
      watching: Boolean(this.timer),
      rule: "A playbook is what a disciplined trader writes before the open: the kind of day, what usually happens when, and for every situation a trigger, an action, a size, a stop and a way out. Probabilities are shown only where they were measured (the plan's replayed record on this stock's past sessions, its opening-range habits, the outlook's graded history). Nothing here places an order.",
    }));
  }

  /* ------------------------------------------------------------------------------------------ the watch */
  async _bars1(/** @type {string} */ symbol, /** @type {number} */ now) {
    const hit = this._bars.get(symbol);
    if (hit && now - hit.at < 45000) return hit.bars;
    const today = istDate(now);
    let bars = [];
    try {
      bars = await this.market.minuteBarsBetween(symbol, dayStart(today) + 9 * 3600000, now);
    } catch (_) {
      bars = hit ? hit.bars : [];
    }
    // the minute still forming is left out: a hold is judged on closed minutes
    bars = bars.filter((/** @type {Bar} */ b) => b.t + 60000 <= now);
    if (this._bars.size > 60) this._bars.clear();
    this._bars.set(symbol, { at: now, bars });
    return bars;
  }

  /**
   * One pass: prices against every armed scenario; fired ones become proposals.
   * @returns {Promise<{ watched: number, created?: number }>}
   */
  async watch() {
    const now = this.now();
    const today = istDate(now);
    const minute = minuteOf(now);
    const s = this.settings();
    if (!s.on || !nse.isTradingDay(today) || minute < 9 * 60 + 30 || minute >= 15 * 60 + 20) return { watched: 0 };
    if (typeof this.market.mode === "function" && this.market.mode() !== "kite") return { watched: 0 };
    const symbols = this.universe();
    const tried = await this._practiseNear(minute);
    if (!symbols.length) return { watched: 0, created: tried };
    const q = ((await this.market.quotes(symbols)).quotes) || {};
    const state = this._state();
    let created = tried;
    for (const symbol of symbols) {
      const prep = this._prep.get(symbol);
      const price = q[symbol] && num(q[symbol].last) ? q[symbol].last : null;
      if (!prep || prep.date !== today || !prep.scenarios.length || !num(price)) continue;
      const entries = prep.scenarios.filter((/** @type {Sc} */ sc) => sc.kind === "entry");
      // the 1-minute bars are fetched only when something is close enough to matter
      const near = entries.some((/** @type {Sc} */ sc) => {
        const trigger = /** @type {Trigger} */ (sc.trigger); // the built scenarios each have one
        const lvl = trigger.type === "break" ? trigger.level : null;
        return lvl === null || Math.abs(price / /** @type {number} */ (lvl) - 1) < 0.012;
      });
      const bars1 = near || minute === 9 * 60 + 30 ? await this._bars1(symbol, now) : (this._bars.get(symbol) || { bars: [] }).bars;
      let orb = state.orb[symbol] || null;
      if (!orb && minute >= 9 * 60 + 30) {
        orb = openingRange(bars1, dayStart(today));
        // kept for the day once its last minute (9:29) is in it, or from 9:33 on: a bar that comes late is not left out of it (1 Jan 2027)
        if (orb && (minute >= 9 * 60 + 33 || bars1.some((/** @type {Bar} */ b) => b.t === dayStart(today) + (9 * 60 + 29) * 60000))) state.orb[symbol] = orb;
      }
      /** @type {Record<string, { state: string, note: string, distancePct?: number }>} */ const states = {};
      for (const sc of entries) {
        const key = `${symbol}|${sc.id}`;
        const fired = state.fired[key] || null;
        const res = evaluate(/** @type {Parameters<typeof evaluate>[0]} */ (sc), { minute, price, bars1, orb, fired: Boolean(fired), firedPlan: fired && fired.plan });
        states[sc.id] = { state: res.state, note: res.note, distancePct: res.distancePct };
        if (res.state === "triggered" && !fired) {
          state.fired[key] = { at: now, plan: res.plan };
          this._saveState(state);
          if (await this._propose(symbol, sc, /** @type {Plan2} */ (res.plan), price, prep)) created += 1;
        }
      }
      this._live.set(symbol, { at: now, price, states });
    }
    this._saveState(state);
    return { watched: symbols.length, created };
  }

  /** While on play money: one proposal for each fresh idea that is nearest to an edge, once a stock and side a day. */
  async _practiseNear(/** @type {number} */ minute) {
    const s = this.settings();
    if (!this.near || s.capital > 0 || !(s.practice > 0) || minute >= 14 * 60 + 45) return 0;
    /** @type {NearIdea[]} */ let list = [];
    try {
      list = this.near() || [];
    } catch (err) {
      this.log.error(`[autopilot] the ideas nearest to an edge could not be read: ${err.message}`);
    }
    const today = istDate(this.now());
    let created = 0;
    for (const x of list) {
      if (this._recs().has(`${today}|${x.symbol}|${x.id}`)) continue;
      // the price is already through the idea's own stop: there is no trade left (1 Jan 2027)
      if (num(x.price) && (x.side === "long" ? x.price <= x.stop : x.price >= x.stop)) continue;
      const events = eventsOn(await this.events({ days: 2, symbols: [x.symbol] }), today, x.symbol);
      /** @type {Sc} */ const sc = { id: x.id, label: x.label, side: x.side, sizeFactor: events && num(events.sizeFactor) ? events.sizeFactor : 1, sizeNotes: [], why: x.why, measured: x.why, edge: null, near: true };
      const plan = { entry: x.entry, stop: x.stop, targets: [x.target], riskPerShare: r2(Math.abs(x.entry - x.stop)) };
      if (await this._propose(x.symbol, sc, plan, x.price, /** @type {Prep} */ ({ events, regime: null }))) created += 1;
    }
    return created;
  }

  async _propose(/** @type {string} */ symbol, /** @type {Sc} */ sc, /** @type {Plan2} */ plan0, /** @type {number} */ price, /** @type {Prep} */ prep) {
    const now = this.now();
    // 30 Dec 2026: the trade is made at the price NOW, not at the trigger. A break is proposed once it has held, so the price is
    // already past the level (by up to half the risk); the ticket was at the live price while the size, the reward-to-risk and
    // later the grade were worked out from the trigger. Bought at ₹502.50 on a ₹502 trigger with the stop at ₹497, the real
    // risk is ₹5.50 a share, not ₹5: the day's risk budget was overshot by up to half, the "1.6×" was 1.36×, and every graded
    // result was flattered by up to half an R (which is also what the pause rule read). The stop and the targets are levels
    // and stay; the entry, the risk a share and everything that follows from them are those of the price the order would get.
    const longSide = sc.side === "long";
    const live = onBand(price);
    const worse = num(live) && (longSide ? live > plan0.entry : live < plan0.entry);
    const entryNow = worse ? live : plan0.entry;
    const plan = worse ? { ...plan0, trigger: plan0.entry, entry: entryNow, riskPerShare: Math.round(Math.abs(entryNow - plan0.stop) * 100) / 100 } : { ...plan0, trigger: plan0.entry };
    const learn = this.learned().byScenario[sc.id];
    const acct = await this._money();
    const { practice } = acct;
    const corr = await this._corrFor(symbol, acct.positions.map((p) => p.symbol));
    // play-money proposals and real ones each have their own count: practice in the morning must not use up the day once capital is set
    const today = this.proposals({ days: 0 }).filter((p) => Boolean(p.practice) === Boolean(practice));
    let g = gate(/** @type {GateAsk} */ ({ symbol, side: sc.side, entry: plan.entry, stop: plan.stop, targets: plan.targets, sizeFactor: sc.sizeFactor, settings: sc.near ? { ...acct.settings, minRR: 1 } : acct.settings, positions: acct.positions, standing: acct.standing, events: prep.events, note: expiryNote(this.now()), proposalsToday: today.filter((p) => p.status === "new").length, corr }));
    if (worse) g = { ...g, reasons: [...g.reasons, { level: "warn", text: `Priced at ₹${entryNow}, the price now: ₹${Math.round(Math.abs(entryNow - plan.trigger) * 100) / 100} past the ₹${plan.trigger} trigger. The risk is ₹${plan.riskPerShare} a share (₹${plan0.riskPerShare} from the trigger); the size and the reward-to-risk are worked out from that.` }] };
    // 30 Dec 2026: two levels a stock clears in one move (its opening range, yesterday's high) are one trade, not two: the second would double
    // the risk on the same idea
    const same = today.find((p) => p.symbol === symbol && p.side === sc.side && p.status !== "blocked" && p.status !== "ignored" && !p.outcome && p.scenario !== sc.id);
    if (g.allowed && same) g = { ...g, allowed: false, qty: 0, reasons: [{ level: "block", code: "same", text: `Already proposed on this side today (${same.label}, stop ₹${same.stop}): a second one would double the risk on one move.` }, ...g.reasons] };
    // 31 Dec 2026: play money goes only where the record is nearest to an edge; the rest of the triggers are followed and graded all the same
    if (g.allowed && practice && this.near && !sc.near) g = { ...g, allowed: false, qty: 0, reasons: [{ level: "block", code: "watch", text: "Practice money goes only to the ideas nearest to an edge. This one is followed and graded without it." }, ...g.reasons] };
    if (g.allowed && learn && learn.paused) {
      const text = pausedFor(learn);
      // play money goes on, so that the record can recover; real money does not
      if (practice) g = { ...g, reasons: [...g.reasons, { level: "warn", text: `With real capital it would be paused: ${text}` }] };
      else g = { ...g, allowed: false, qty: 0, reasons: [{ level: "block", code: "paused", text: `Paused: ${text}` }, ...g.reasons] };
    }
    if (g.allowed && sc.sizeFactor <= 0) g = { ...g, allowed: false, qty: 0, reasons: [{ level: "block", code: "zero", text: (sc.sizeNotes || []).join("; ") || "Its size is zero today." }, ...g.reasons] };
    /** @type {Shape2} */ const rec = {
      id: `${istDate(now)}|${symbol}|${sc.id}`,
      date: istDate(now),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 30 * 60000).toISOString(),
      symbol,
      scenario: sc.id,
      label: sc.label,
      side: /** @type {string} */ (sc.side),
      status: g.allowed ? "new" : "blocked",
      practice, // sized on play money: no ticket, no message
      price,
      entry: plan.entry,
      trigger: plan.trigger,
      stop: plan.stop,
      targets: plan.targets,
      riskPerShare: plan.riskPerShare,
      qty: g.qty,
      riskRs: g.riskRs,
      valueRs: g.valueRs,
      rr: g.rr,
      sizeFactor: g.sizeFactor,
      reasons: g.reasons,
      why: sc.why,
      measured: sc.measured,
      edge: sc.edge,
      sizeNotes: sc.sizeNotes || [],
      regime: prep.regime ? prep.regime.kind : null,
      ticket: g.allowed && !practice ? { symbol, exchange: "NSE", side: sc.side === "long" ? "BUY" : "SELL", product: "MIS", quantity: g.qty, price, plan: { stop: plan.stop, target: plan.targets[0], risk: g.riskRs, source: `Autopilot · ${sc.label}` } } : null,
      outcome: null,
    };
    this._save(rec);
    if (g.allowed && !practice && this.notifier && this.settings().notify) {
      const text = new Voice({ now: this.now }).say([`🔔 *AUTOPILOT PROPOSAL · ${sc.side === "long" ? "BUY" : "SELL"} ${g.qty} ${symbol}* near ₹${price}`, `Stop ₹${plan.stop} · target ₹${plan.targets[0]} (${g.rr}×) · risk ₹${g.riskRs}`, `${sc.label}. Open the terminal and press Review; no order is sent until it is placed there.`], { next: "call" });
      this.notifier.send(text, "alerts").catch(() => {});
    }
    return g.allowed;
  }

  /* ----------------------------------------------------------------------------------------- the grading */
  /** Follow every open proposal on the 1-minute bars to its stop, its first target or the broker's square-off (market/session.js). */
  async grade() {
    const now = this.now();
    const today = istDate(now);
    const open = [...this._recs().values()].filter((r) => r.status !== "blocked" && !r.outcome);
    let n = 0;
    for (const r of open) {
      const past = r.date < today;
      // 1 Jan 2027: a past day without bars (a stock renamed since) was asked for every 30 seconds, for ever
      if (past && (this._gradeTries.get(r.id) || 0) >= 3) continue;
      let bars = [];
      try {
        bars = await this.market.minuteBarsBetween(r.symbol, Date.parse(r.createdAt) - 60000, Math.min(now, squareOffAt(dayStart(r.date) + 6 * 3600000)));
      } catch (_) {
        if (past) this._gradeTries.set(r.id, (this._gradeTries.get(r.id) || 0) + 1);
        continue;
      }
      const res = REC.follow(r, bars, { over: past || minuteOf(now) >= sessionFor(today).squareOffMin });
      if (!res) {
        if (past) this._gradeTries.set(r.id, (this._gradeTries.get(r.id) || 0) + 1);
        continue;
      }
      this._save({ ...r, outcome: { ...res, at: new Date(now).toISOString() } });
      n += 1;
    }
    if (n) this.relearn();
    return n;
  }

  /**
   * What the refused triggers would have made (31 Dec 2026). Once their session is over, the newest first, a few stock-days a pass and one
   * request for each. A day whose bars cannot be read twice is left alone until the next start; one without any bars is written off.
   */
  async gradeRefused(/** @type {number} */ limit = REFUSED_A_PASS) {
    const now = this.now();
    const today = istDate(now);
    const over = (/** @type {string} */ d) => d < today || (d === today && minuteOf(now) >= sessionFor(today).squareOffMin + 5);
    /** @type {Map<string, Shape2[]>} */ const groups = new Map();
    for (const r of this._recs().values()) {
      if (r.status !== "blocked" || r.would || !over(r.date) || !r.targets || !num(r.stop)) continue;
      const key = `${r.date}|${r.symbol}`;
      if ((this._gradeTries.get(key) || 0) >= 2) continue;
      /** @type {Shape2[]} */ (groups.get(key) || groups.set(key, []).get(key)).push(r);
    }
    let n = 0;
    for (const key of [...groups.keys()].sort().reverse().slice(0, limit)) {
      const list = /** @type {Shape2[]} */ (groups.get(key));
      const start = dayStart(list[0].date);
      let bars;
      try {
        bars = await this.market.minuteBarsBetween(list[0].symbol, start + 9 * 3600000, squareOffAt(start + 6 * 3600000));
      } catch (_) {
        this._gradeTries.set(key, (this._gradeTries.get(key) || 0) + 1);
        continue;
      }
      for (const r of list) this._save({ ...r, would: { ...(REC.follow(/** @type {Rows[number]} */ (/** @type {unknown} */ (r)), bars, { over: true }) || { how: "none" }), at: new Date(now).toISOString() } });
      n += list.length;
    }
    if (n) this.relearn();
    return n;
  }

  /** The record per scenario, and the pause rule. */
  relearn() {
    const all = [...this._recs().values()].filter((r) => REC.resultOf(r));
    const done = all.filter(REC.counts).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    /** @type {Record<string, Shape2[]>} */ const by = {};
    for (const r of done) (by[r.scenario] = by[r.scenario] || []).push(r);
    /** @type {Shape3} */ const out = { byScenario: {}, overall: REC.stats(REC.apart(done)), refused: /** @type {any} */ (REC.stats(all.filter((r) => !REC.counts(r)))), practice: null, updatedAt: new Date(this.now()).toISOString() };
    for (const [id, list] of Object.entries(by)) {
      const s = /** @type {Stats} */ (REC.stats(/** @type {Rows} */ (/** @type {unknown} */ (list))));
      // a setup that has lost money over its last proposals, or over twenty sessions, is paused until its record recovers
      const recent = /** @type {Stats} */ (REC.stats(/** @type {Rows} */ (/** @type {unknown} */ (list.slice(-PAUSE_AFTER)))));
      out.byScenario[id] = { ...s, recent: { n: recent.n, avgR: recent.avgR }, paused: (list.length >= PAUSE_AFTER && recent.avgR < -0.15) || s.proof === "losing" };
    }
    const s = this.settings();
    if (s.practice > 0) out.practice = /** @type {Practice} */ (/** @type {unknown} */ ({ amount: s.practice, ...REC.practise(/** @type {Rows} */ (/** @type {unknown} */ (done)), { ...s, capital: s.practice }) }));
    const near = done.filter((r) => String(r.scenario).startsWith("near-"));
    // the targets are the ones the idea was measured with, so the gate's own reward-to-risk floor does not judge them
    if (s.practice > 0 && near.length) out.near = /** @type {Practice} */ (/** @type {unknown} */ ({ amount: s.practice, all: REC.stats(REC.apart(near)), ...REC.practise(/** @type {Rows} */ (/** @type {unknown} */ (near)), { ...s, capital: s.practice, minRR: 1 }) }));
    this.docs.write(LEARN, out);
    this._learn = out;
    const lines = this._lessons(out);
    if (this.playbookFile && lines.length) {
      try {
        this.playbookFile.setSection(SECTION, lines.map((l) => `- ${l}`).join("\n"));
      } catch (err) {
        this.log.error(`[autopilot] the skills file was not updated: ${err.message}`);
      }
    }
    return out;
  }

  /** The record in figures, for the live report (advice-report.js): no stock, no price, no amount. */
  record() {
    const L = this.learned();
    const all = [...this._recs().values()];
    /** @type {Record<string, number>} */ const why = {};
    for (const r of all) for (const c of /** @type {string[]} */ (/** @type {unknown} */ (REC.refusals(r)))) why[c] = (why[c] || 0) + 1;
    const p = L.practice;
    return { fired: all.length, graded: all.filter((r) => REC.resultOf(r)).length, toGrade: all.filter((r) => r.status === "blocked" && !r.would).length, from: all.reduce((a, r) => (!a || r.date < a ? r.date : a), null), refusedFor: why, overall: L.overall, byScenario: L.byScenario, rejected: L.refused || null, practice: p && p.trades ? { trades: p.trades, sessions: p.sessions, winRate: p.winRate, pct: p.pct, worstDayPct: p.worstDayPct, fallPct: p.fallPct, left: p.left } : null, near: L.near ? { n: L.near.all.n, sessions: L.near.sessions, avgR: L.near.all.avgR, proof: L.near.all.proof, trades: L.near.trades, pct: L.near.pct } : null };
  }

  _lessons(/** @type {Shape3} */ L) {
    /** @type {string[]} */ const lines = [];
    if (!L.overall || L.overall.n < 8) return lines;
    const o = L.overall;
    lines.push(`Autopilot proposals graded so far: ${o.n}; ${o.winRate}% reached target 1 or finished in profit, average ${o.avgR}R after costs${o.profitFactor ? `, profit factor ${o.profitFactor}` : ""} (counted whether or not they were proposed or taken). ${{ proven: "Proven", losing: "Over 20 sessions or more they LOST money: a trigger is no reason to enter" }[o.proof] || "Not proven yet: a trigger alone is no reason to enter"}.`);
    for (const [id, s] of Object.entries(L.byScenario).filter(([, s]) => s.n >= 5).sort((a, b) => b[1].n - a[1].n).slice(0, 6)) lines.push(`${id}: ${s.n} proposals, ${s.winRate}% won, average ${s.avgR}R${s.paused ? " — paused until its record recovers" : ""}.`);
    const cal = this.calibration();
    if (cal && cal.available && cal.overall.hitPct !== null) lines.push(`The next-session outlook, graded on ${cal.overall.n} past sessions across ${cal.overall.stocks} stocks: its call (lean ±22 or more) pointed the right way ${cal.overall.hitPct}% of ${cal.overall.called} times, against ${cal.overall.baseUpPct}% for any next session closing higher.`);
    return lines;
  }

  learned() {
    if (!this._learn) this._learn = this.docs.read(LEARN, null) || { byScenario: {}, overall: null, updatedAt: null };
    return this._learn;
  }

  /* ------------------------------------------------------------------------------------ the calibration */
  calibration() {
    if (!this._cal) this._cal = this.docs.read(CALIB, null);
    return this._cal;
  }

  /** Grade the outlook on a year of the followed stocks' history (arithmetic only; a second or two). */
  async recalibrate() {
    const symbols = [...new Set([...this.universe(), "NIFTY 50"])].slice(0, 30);
    /** @type {Row2[]} */ const rows = [];
    for (const symbol of symbols) {
      try {
        const d = await this.market.daily(symbol);
        if (d && d.candles) rows.push(...gradeStock({ symbol, daily: d.candles }));
      } catch (_) {
        /* one stock's failure does not stop the rest */
      }
      await new Promise((r) => setImmediate(r)); // 30 Dec 2026: thirty stocks in one go held every page for two seconds
    }
    const cal = { ...summarise(rows), at: new Date(this.now()).toISOString() };
    this._cal = cal;
    this.docs.write(CALIB, cal);
    this.relearn();
    return cal;
  }

  /* ------------------------------------------------------------------------------------------ the board */
  async board(/** @type {{ withAccount?: boolean }} */ { withAccount = false } = {}) {
    const now = this.now();
    const all = this.proposals({ days: 7 });
    const today = istDate(now);
    const symbols = this.universe();
    const s = this.settings();
    const evs = await this.events({ days: 21, symbols });
    return {
      on: s.on,
      watching: Boolean(this.timer),
      lastTick: this._lastTick,
      error: this._lastError,
      universe: symbols,
      settings: withAccount ? { capital: s.capital, practice: s.practice, riskPct: s.riskPct, maxPositionPct: s.maxPositionPct, maxSectorPct: s.maxSectorPct, maxGrossPct: s.maxGrossPct, minRR: s.minRR, maxProposals: s.maxProposals, on: s.on, notify: s.notify, exclude: s.exclude } : { on: s.on },
      proposals: withAccount ? all : [],
      today: { date: today, tradingDay: nse.isTradingDay(today), holiday: nse.holidayName(today), known: nse.known(today) },
      learned: this.learned(),
      calibration: this.calibration(),
      events: upcoming(evs, today, { days: 21 }),
      custom: this.customEvents(),
      lessons: this._lessons(this.learned()),
    };
  }

  /* ------------------------------------------------------------------------------------------ the clock */
  async tick() {
    const now = this.now();
    const today = istDate(now);
    const minute = minuteOf(now);
    const live = typeof this.market.mode !== "function" || this.market.mode() === "kite";
    this._lastTick = new Date(now).toISOString();
    const trading = nse.isTradingDay(today);
    if (!this.settings().on) return;
    if (trading && live) {
      // the morning: every ten minutes from 8:45, so levels follow the gap forecast as it settles
      if (minute >= 8 * 60 + 45 && minute < 15 * 60 && now - this._prepAt >= 10 * 60000) {
        this._prepAt = now;
        for (const sym of this.universe()) {
          try {
            await this._prepare(sym, true);
          } catch (_) {
            /* the stock simply has no playbook today */
          }
        }
      }
      if (minute >= 9 * 60 + 30 && minute < 15 * 60 + 20) {
        await this.watch();
        await this.grade();
      }
      if (minute >= sessionFor(today).squareOffMin && minute < 17 * 60) await this.grade();
    }
    if (live) await this.gradeRefused(); // whatever the hour: past days wait for nothing
    // after the close, once a day: how good has the research been?
    if (!this._calibAt) {
      // a server that has just started does not grade again what it graded an hour ago
      const was = this.calibration();
      this._calibAt = (was && was.available && Date.parse(was.at)) || 0;
    }
    if ((minute >= 15 * 60 + 45 || !trading) && now - this._calibAt >= 12 * 3600000 && live) {
      this._calibAt = now;
      await this.recalibrate();
    }
    // old records go
    if (minute === 20 * 60) {
      const cut = istDate(now - KEEP_DAYS * 86400000);
      const old = [...this._recs().values()].filter((r) => r.date < cut).map((r) => r.id);
      if (old.length) {
        old.forEach((id) => this._recs().delete(id));
        this.docs.removeItems(COLLECTION, old);
      }
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this._busy) return;
      this._busy = this.tick()
        .catch((err) => {
          this._lastError = err.message;
          this.log.error(`[autopilot] ${err.message}`);
        })
        .finally(() => {
          this._busy = null;
        });
    }, 30000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { Autopilot, SECTION, COLLECTION, sectorOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./notify").Notifier>} Notifier */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./chattrade/validate").MisPosition} MisPosition */
/** @typedef {import("./types/records").Stored} ReadItem */
/** @typedef {import("./types/records").Stored} ReadOut */
/** @typedef {import("./market/events").EventsOnOut} EventsOnOut */
/** @typedef {import("./market/events").UpcomingRow} UpcomingRow */
/** @typedef {import("./market/scenarios").EdgeOfOut} EdgeOfOut */
/** @typedef {import("./market/scenarios").RegimeOfOut} RegimeOfOut */
/** @typedef {import("./market/scenarios").ScriptForRow} ScriptForRow */
/** @typedef {import("./pilotrecord").PractiseLeft} PractiseLeft */
/** @typedef {import("./pilotrecord").StatsHow} StatsHow */
/** @typedef {import("./pilotrecord").StatsOut} StatsOut */
/** @typedef {import("./trading/livebook").PricedRow} PricedRow */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {{ n: number, wins?: number, winRate?: number, avgR: number, totalR?: number, profitFactor?: number | null, how?: StatsHow, sessions?: number, net?: number | null, t?: number | null, proof?: string, recent?: { n: number, avgR: number }, paused: boolean }} Shape */
/** @typedef {{ market: MarketService, docs: FileDocs, trading?: TradingService | null, notifier?: ({ send: (text: string, kind: string) => Promise<number> } | Notifier) | null, playbook?: Playbook | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ capital?: number, riskPct?: number, practice?: number, exclude?: string[], on?: boolean, notify?: boolean, maxPositionPct?: number, maxSectorPct?: number, maxGrossPct?: number, minRR?: number, maxProposals?: number, by?: string, at?: string }} Patch */
/** @typedef {{ date: string, kind: string, symbols?: string[], time?: string }} Input */
/** @typedef {{ id: string, date: string, createdAt: string, expiresAt?: string, symbol: string, scenario: string, label: string, side: string, status: string, practice: boolean, price?: number, entry: number, trigger: number, stop: number, targets: number[], riskPerShare: number, qty: number, riskRs?: number, valueRs?: number, rr?: number | null, sizeFactor?: number, reasons?: { level: string, text: string, code?: string }[], why?: string, measured?: string, edge?: EdgeOfOut | null, sizeNotes?: string[], regime?: string | null, ticket?: Ticket | null, outcome: Outcome | null, response?: { action: string, by: string, at: string }, would?: Outcome }} Shape2 */
/** @typedef {{ symbol: string, exchange: string, side: string, product: string, quantity: number, price: number, plan: Plan }} Ticket */
/** @typedef {{ stop: number, target: number, risk: number, source: string }} Plan */
/** @typedef {{ how: string, price?: number, gross?: number, net?: number, r?: number, end?: number, at: string }} Outcome */
/** @typedef {NonNullable<ReturnType<Autopilot["_state"]>>} StateOut */
/** @typedef {{ id: string, label: string, kind?: string, side?: string, trigger?: Trigger, plan?: Plan2 | null, sizeFactor: number, sizeNotes?: string[], with?: boolean | null, measured: string, edge?: EdgeOfOut | null, why: string, cancels?: string[], tags?: string[], then?: string[], event?: boolean, status?: { state: string, note: string, distancePct?: number } | null, learned?: { n: number, avgR: number, winRate?: number | null, paused: boolean } | null, near?: boolean }} Sc */
/** @typedef {{ type: string, side: string, level?: number, after: string, before: string, hold: number, dayRs?: number }} Trigger */
/** @typedef {{ entry: number, stop: number, targets: number[], riskPerShare: number, riskPct?: number, rewardToRisk?: number, side?: string }} Plan2 */
/** @typedef {{ date: string, at: number, plan?: Plan3, regime: RegimeOfOut | null, scenarios: Sc[], events: EventsOnOut | null, script?: ScriptForRow[], upcoming?: UpcomingRow[] }} Prep */
/** @typedef {{ available: boolean, nextSession?: string, last?: number, lean?: Lean2, plans?: { long: Plan2, short: Plan2 }, open?: Open, habits?: Habits, record?: { lean: Lean3, orb: Lean3, both: Record<string, never> }, options?: Options, dayRangePct?: number, reason?: string }} Plan3 */
/** @typedef {{ call: string, score: number, agreement: number, chartBucket: string }} Lean2 */
/** @typedef {{ expected: number, low: number, high: number, gapPct: number }} Open */
/** @typedef {{ gapFillPct: number, gaps: number, openingRange: { note: string }, firstHourExtremePct: number, trendDayPct: number, vwapHoldPct: number }} Habits */
/** @typedef {{ trades: number, avgR: number, winRate: number, verdict: string, long?: Lean3, short?: Lean3 }} Lean3 */
/** @typedef {{ resistance: number, support: number, maxPain: number, pcr: number, label: string }} Options */
/** @typedef {{ byScenario: Record<string, Shape>, overall: StatsOut | null, refused: number | null, practice: Practice | null, updatedAt: string, near?: Practice }} Shape3 */
/** @typedef {{ amount: number, trades?: number, sessions?: number, winRate?: number, rs?: number, pct?: number | null, worstDayPct?: number | null, fallPct?: number | null, left?: PractiseLeft, all?: StatsOut }} Practice */
/** @typedef {NonNullable<ReturnType<Autopilot["settings"]>>} SettingsOut */
/** @typedef {{ at: number, price: number, states: Record<string, { state: string, note: string, distancePct?: number }> }} Live */
/** @typedef {{ locked: boolean, dayPnl?: number, room?: { loss: number, open: number }, lock?: { reason: string } }} Standing */
/** @typedef {{ positions: Position[], standing: Standing | null }} Out */
/** @typedef {{ symbol: string, date: string, score: number, comps: { id: string, vote: number }[], cc: number }} Row2 */
/** @typedef {{ practice: boolean, settings: Patch, positions: Position[], standing: Standing | null }} MoneyResult */
/** @typedef {{ symbol: string, side: string, qty: number, avg?: number, last?: number }} Position */
/** @typedef {{ available: boolean, symbol: string, date?: string, open?: boolean, at?: string, last?: number, lean?: Lean4, regime?: Regime, script?: ScriptForRow[], scenarios: Sc[], events?: Events, sizing?: Sizing | null, proposals?: Proposal[], watching?: boolean, rule?: string, reason?: string }} PlaybookResult */
/** @typedef {{ call: string, score: number, agreement: number, reliability: string }} Lean4 */
/** @typedef {{ kind: string, word: string, er: number, atrPct: number, atrRank: number, bbRank: number, doThis: string[], said: string }} Regime */
/** @typedef {{ today: EventsOnOut, upcoming: UpcomingRow[] }} Events */
/** @typedef {{ scenario: string, label: string, practice: boolean, allowed: boolean, qty: number, riskRs: number, riskOfCapitalPct: number, valueRs: number, capitalPct: number, rr: number, sizeFactor: number, reasons: { level: string, text: string, code?: string }[], exposure: Exposure }} Sizing */
/** @typedef {{ grossRs: number, sector: string, sectorRs: number, open: number }} Exposure */
/** @typedef {NonNullable<ReturnType<Autopilot["proposals"]>>[number]} Proposal */
/** @typedef {NonNullable<ReturnType<typeof REC.stats>>} Stats */
/** @typedef {Parameters<typeof REC.stats>[0]} Rows */
/** @typedef {{ id: string, symbol: string, label: string, side: string, why: string, entry: number, stop: number, target: number, price: number }} NearIdea */
/** @typedef {{ symbol: string, quantity: number, average_price?: number, average?: number, avg?: number, last_price?: number, last?: number }} Held a position as the broker gives it */
/** @typedef {Parameters<typeof gate>[0]} GateAsk */
