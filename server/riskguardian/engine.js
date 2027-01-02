"use strict";
// Risk Guardian · the engine (docs/architecture/26-risk-guardian.md, sections 4 and 8–11). VERSION rg-1, 5 Dec 2026.
//
// WHAT IT IS FOR: every open position has a protective stop resting AT THE BROKER, at a distance worked out from how that
// instrument is moving now (trail.js); the stop only ever moves in the position's favour; the day's profit is locked behind
// a floor that only rises; the day's, week's and month's losses are capped; one press flattens everything.
//
// THREE MODES — the owner's choice, kept on disk:
//   · off    nothing is watched, nothing is sent;
//   · paper  (how it ships) everything is worked out and RECORDED as "would have": no order, no change, no cancellation is
//            ever sent, and an order that breaks a limit is warned about, not refused;
//   · live   switched on only by the owner, in the UI, with a typed confirmation, while the Trading switch is ON. Only then
//            may this file send orders by itself, and only these: a protective stop (or GTT) for a position that exists, a
//            change that TIGHTENS it, its cancellation when the position is gone, and an order that CLOSES or REDUCES a
//            position (unprotected past the deadline, a stop that fired without filling, the size above the risk limit, the
//            profit floor, the loss limit, the square-off time). It can never open or enlarge a position: every order goes
//            through TradingService (the switch, the audit, Zerodha's own checks), exits are refused there when they exceed
//            the position, and a GTT that would open a position is refused there too.
// The Kill Switch is the owner's own press and works in any mode: it closes everything through the same service.
// No AI model is used anywhere in this module.
//
// HOW IT STAYS RIGHT: the broker's order book and positions are the only truth. Every tick reads both and asks the pure
// planner (plan.js) what is missing; an order update from the stream is only a cue to read again. So a duplicate update, a
// dropped socket, a lost answer or a restart cannot make it act twice: it looks first, every time.

const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const { with2 } = require("../figures");
const M = require("./math");
const T = require("./trail");
const L = require("./limits");
const V = require("./venue");
const PL = require("./plan");
const { sleep } = require("../heal");
const { sectorOf } = require("../market/sectors");
const { recordOf } = require("../market/onelist");
const { baseOf } = require("../trading/discipline");
const { closingLegs } = require("../trading/daycharges");
const { withPriority } = require("../kite-governor"); // 6 Dec 2026: this loop's Zerodha calls go first (the "trade" lane)

const VERSION = "rg-1";
const BY = "risk-guardian";
const SETTINGS = "riskguardian/settings.json";
const STATE = "riskguardian/state.json";
const AUDIT = "riskguardian/audit";
const TRADES = "rg_trades";
const DAYS = "rg_days";
const CALIBRATION = "rg_calibration";
const MODES = ["off", "paper", "trail", "live"];
// 1 Jan 2027, the owner: a trailing stop behind EVERY open intraday position, also one opened in Kite's own app. "trail" is that and
// nothing else: the stop is placed, tightened and withdrawn at Zerodha. It cuts no size, books no part, locks no day, squares nothing
// off and refuses no entry: those are Live's (docs/architecture/69-trailing-stops-and-controls.md).
const sends = (/** @type {string} */ mode) => mode === "live" || mode === "trail";
// Cancelled by Zerodha or the exchange, which give their reason; the owner's own cancel carries none, or says so.
const byExchange = (/** @type {{ message?: string | null }} */ o) => Boolean(o.message) && !/\b(user|client|customer)\b/i.test(String(o.message));
// A stop DrishtiAI placed (the ticket's, the chat's, this engine's) carries its tag.
const placedHere = (/** @type {{ id: string, tag?: string | null }[]} */ orders, /** @type {string | number | undefined} */ id) => orders.some((o) => String(o.id) === String(id) && o.tag);
const TRAILS = (/** @type {{ exchange: string, product: string }} */ p) => p.product === "MIS" && (p.exchange === "NSE" || p.exchange === "BSE");
const ASKED = "2027-01-01 stops"; // the owner's word that every new intraday position gets a trailing stop, acted on once (trailAsAsked)
const OFF_MS = 10000; // how often an Off engine looks whether a position stands with no stop
const OWN_WAIT_MS = 6000; // a stop DrishtiAI itself is about to send (the ticket's, Chat Trade's, the sniper's) is given this long
const NAMES = { off: "Off", paper: "Paper", trail: "Trailing stops", live: "LIVE" };
const LIVE_WORDS = "GO LIVE";
const TICK_MS = 2000;
const FAST_MS = 700;
const IDLE_MS = 60000;
const FUNDS_MS = 60000;
const TRADES_MS = 20000;
const ALERT_GAP_MS = 60000;
/** 8 Dec 2026: Zerodha's answer when the order came from an address not on the Kite app's static-IP whitelist. */
function ipRefused(/** @type {string} */ text) {
  return /IP[^.]*not allowed|allowed IPs|static[ -]?ip/i.test(String(text || ""));
}
const KEEP_TRADES = 2000;
const PROMOTE_MIN = 40;
const PROMOTE_DAYS = 20; // 2 Jan 2027: trades of one day share that day's market, so forty of a week were a handful of observations…
const PROMOTE_T = 2; // …and the difference between the two models must lie beyond chance, judged by whole days

const ENGINE = { unprotectedSecs: 5, stuckSecs: 3, minImproveTicks: 2, minImprovePct: 0.05, minGapSecs: 1.5, squareOffLeadMin: 5, oversize: "reduce", limitBufferPct: 0.5, optionBufferPct: 5, gttBufferPct: 1, maxOrdersPerSecond: 5, fallbackPct: 2 };
/** @type {Record<string, number[]>} */ const ENGINE_RANGE = { unprotectedSecs: [2, 60], stuckSecs: [1, 30], minImproveTicks: [1, 50], minImprovePct: [0.01, 1], minGapSecs: [0.5, 60], squareOffLeadMin: [1, 60], limitBufferPct: [0.1, 5], optionBufferPct: [1, 25], gttBufferPct: [0.25, 10], maxOrdersPerSecond: [1, 8], fallbackPct: [0.5, 10] };

// A preset sets the money limits and how eagerly a winning trade is tightened. The four dials the weekly calibration tunes
// per stock (the band's multiplier and percentile, break-even, how far the tightening goes) are left to it.
/** @type {Record<string, Conservative>} */ const PRESETS = {
  conservative: { label: "Conservative", note: "Half a percent a trade, an early profit floor that keeps more, quicker tightening.", limits: { riskPerTradePct: 0.5, dailyLossPct: 1.5, lockActivatePct: 0.75, lockKeepPct: 60, lockStepPct: 1.5, lockKeepStepPct: 75, maxOpen: 3, weeklyLossPct: 4, monthlyLossPct: 8 }, trail: { tightenFrom: 1.5, fade: 0.7, lastMult: 0.6 } },
  balanced: { label: "Balanced", note: "One percent a trade, the floor from +1% keeping half (70% above +2%), a 2% daily loss limit.", limits: {}, trail: {} },
  aggressive: { label: "Aggressive", note: "One and a half percent a trade, a later floor that keeps less, more room for a running trade.", limits: { riskPerTradePct: 1.5, dailyLossPct: 3, lockActivatePct: 1.5, lockKeepPct: 40, lockStepPct: 3, lockKeepStepPct: 60, maxOpen: 8, weeklyLossPct: 7, monthlyLossPct: 12 }, trail: { tightenFrom: 3, fade: 0.85, lastMult: 0.8 } },
};
/** @type {Record<string, string>} */ const SEGMENTS = { intraday: "Stocks, intraday (MIS)", delivery: "Stocks, delivery (CNC)", futures: "Futures", options: "Options" };
// the two alternatives that run in shadow beside the model in use, and the plain trail everything is measured against
/** @type {Record<string, { label: string, apply: (p: CleanParamsOut) => CleanParamsOut }>} */ const VARIANTS = {
  base: { label: "As calibrated", apply: (/** @type {CleanParamsOut} */ p) => p },
  tighter: { label: "Tighter", apply: (/** @type {CleanParamsOut} */ p) => T.cleanParams({ ...p, mult: p.mult * 0.8, tightenFrom: p.tightenFrom - 0.5 }) },
  wider: { label: "Wider", apply: (/** @type {CleanParamsOut} */ p) => T.cleanParams({ ...p, mult: p.mult * 1.25, pct: p.pct + 0.1 }) },
};
const FIXED_PCT = 0.5;
// which way is "looser" for each limit: while the market is open a limit may be tightened, never loosened
/** @type {Record<string, number>} */ const LOOSER = { riskPerTradePct: 1, dailyLossPct: 1, lockActivatePct: 1, lockStepPct: 1, weeklyLossPct: 1, monthlyLossPct: 1, maxOpen: 1, maxSymbolPct: 1, maxSectorPct: 1, maxLots: 1, lockKeepPct: -1, lockKeepStepPct: -1, capitalFloor: -1 };

class GuardianError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const keyOf = (/** @type {{ exchange: string, symbol: string, product: string }} */ p) => `${p.exchange}:${p.symbol}:${p.product}`;

/**
 * 6 Dec 2026: what is held of one stock in the HOLDINGS (settled + T1; an equity sells on either exchange). Counted generously:
 * a delivery sale beyond what is held is refused by the exchange, while a GTT removed from shares still held protects nothing.
 */
const heldOf = (/** @type {HoldingRows} */ holdings, /** @type {{ exchange: string, symbol: string }} */ x) => {
  const eq = (/** @type {unknown} */ e) => e === "NSE" || e === "BSE";
  const rows = (holdings || []).filter((h) => h && h.symbol === x.symbol && (h.exchange === x.exchange || (eq(h.exchange) && eq(x.exchange))));
  const qty = rows.reduce((n, h) => n + Math.max(0, (Number(h.quantity) || 0) + (Number(h.t1) || 0)), 0);
  return { qty, average: rows.length ? rows[0].average : null, last: rows.length ? rows[0].last : null };
};

const LAG_ALERT_MS = 10000; // positions behind the order book for longer than this: the owner is told
const EXIT_UNSURE_MS = 5000; // an exit whose answer never came is looked for this long before another may be sent
const HAND_DEFAULT_MS = 60000; // a hand-over (exitInProgress) that names no end lasts this long
const HAND_MAX_MS = 10 * 60000; // and none lasts longer than this
const HAND_MAX = 200; // hand-overs in force at once
const FUNDS_RETRY_MS = 60000; // with a stand-in capital, Zerodha's funds are asked again this often
const KILL_SETTLE_MS = 3000; // the Kill Switch waits at most this long for the look in flight before it acts
const OWNER_KINDS = new Set(["kill", "flatten", "mode", "settings", "halt-reset", "left-cancelled", "pre-trade", "kill-sweep"]); // written even while standing by

/**
 * 6 Dec 2026: is this position row behind today's fills in the order book? Today's filled quantity on each side (child legs of
 * an order in the book left out) against the most the row shows for that side. A row that carries no buy/sell figures at all
 * cannot be compared and is taken as it is. Returns null, or what disagrees.
 * @returns {LagOfResult | null}
 */
const lagOf = (/** @type {CopyNetRow} */ p, /** @type {CopyRow[]} */ orders) => {
  const shownBuy = Math.max(Number(p.dayBuyQty) || 0, Number(p.buyQty) || 0);
  const shownSell = Math.max(Number(p.daySellQty) || 0, Number(p.sellQty) || 0);
  if (!(shownBuy > 0 || shownSell > 0)) return null;
  const mine = (orders || []).filter((o) => o && o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product && Number(o.filled) > 0 && o.variety !== "paper");
  const ids = new Set((orders || []).map((o) => String(o.id)));
  let buy = 0;
  let sell = 0;
  for (const o of mine) {
    if (o.parentId && ids.has(String(o.parentId))) continue;
    if (o.side === "BUY") buy += Number(o.filled);
    else if (o.side === "SELL") sell += Number(o.filled);
  }
  return buy > shownBuy || sell > shownSell ? { buy, sell, shownBuy, shownSell } : null;
};
const segmentOf = (/** @type {InstrumentRow} */ p) => (L.kindOf(p.exchange, p.symbol) === "option" ? "options" : L.kindOf(p.exchange, p.symbol) === "future" ? "futures" : p.product === "MIS" ? "intraday" : "delivery");
const rs = (/** @type {number} */ x) => `${x < 0 ? "−" : ""}₹${with2(Math.round(Math.abs(x) * 100) / 100)}`;
const better = (/** @type {string} */ side, /** @type {number} */ a, /** @type {number} */ b) => (side === "short" ? a < b : a > b);

/** @returns {Settings} */
function defaults() {
  return { v: VERSION, mode: "paper", preset: "balanced", limits: L.clean({}), trail: T.cleanParams({}), segments: {}, symbols: {}, engine: { ...ENGINE }, alerts: { app: true, telegram: false, email: false }, shadow: { on: true, autoPromote: true, variant: "base", since: null }, halt: null };
}

function cleanEngine(/** @type {Input} */ input, /** @type {typeof ENGINE} */ base) {
  const out = { ...base };
  for (const k of Object.keys(ENGINE_RANGE)) {
    const given = /** @type {Record<string, unknown>} */ (input);
    const v = given && given[k] !== undefined && given[k] !== "" && given[k] !== null ? Number(given[k]) : NaN;
    if (Number.isFinite(v)) /** @type {Record<string, unknown>} */ (out)[k] = M.clamp(v, ENGINE_RANGE[k][0], ENGINE_RANGE[k][1]);
  }
  out.maxOrdersPerSecond = Math.round(out.maxOrdersPerSecond);
  if (input && (input.oversize === "reduce" || input.oversize === "alert")) out.oversize = input.oversize;
  return out;
}

/** An override holds only the dials it names, each inside its range. */
function cleanOverride(/** @type {Record<string, unknown>} */ input) {
  /** @type {Record<string, number>} */ const out = {};
  if (!input || typeof input !== "object") return out;
  for (const k of Object.keys(T.DEFAULT_PARAMS)) {
    const v = input[k] === "" || input[k] === null || input[k] === undefined ? NaN : Number(input[k]);
    if (Number.isFinite(v)) out[k] = M.clamp(v, T.LIMITS[k][0], T.LIMITS[k][1]);
  }
  const r = input.riskPerTradePct === "" || input.riskPerTradePct === null || input.riskPerTradePct === undefined ? NaN : Number(input.riskPerTradePct);
  if (Number.isFinite(r)) out.riskPerTradePct = M.clamp(r, L.RANGE.riskPerTradePct[0], L.RANGE.riskPerTradePct[1]);
  return out;
}

/** The settings after a change: a preset named in the change is laid down first, then the change's own figures over it. */
/** @returns {Settings} */
function cleanSettings(/** @type {Input2} */ input = {}, /** @type {Settings | null} */ prev = null) {
  const base = prev || defaults();
  const out = { ...base, limits: { ...base.limits }, trail: { ...base.trail }, engine: { ...base.engine }, alerts: { ...base.alerts }, shadow: { ...base.shadow }, segments: { ...base.segments }, symbols: { ...base.symbols } };
  if (input.preset && PRESETS[input.preset]) {
    out.preset = input.preset;
    const p = PRESETS[input.preset];
    out.limits = L.clean({ ...L.DEFAULTS, ...p.limits, capitalSource: base.limits.capitalSource, capitalFixed: base.limits.capitalFixed, capitalFloor: base.limits.capitalFloor, targetPct: base.limits.targetPct, targetAction: base.limits.targetAction });
    out.trail = T.cleanParams({ ...T.DEFAULT_PARAMS, ...p.trail });
  }
  if (input.limits) out.limits = L.clean(input.limits, out.limits);
  if (input.trail) out.trail = T.cleanParams(input.trail, out.trail);
  if (input.engine) out.engine = cleanEngine(input.engine, out.engine);
  if (input.alerts && typeof input.alerts === "object") for (const k of /** @type {const} */ (["app", "telegram", "email"])) if (input.alerts[k] !== undefined) out.alerts[k] = Boolean(input.alerts[k]);
  if (input.shadow && typeof input.shadow === "object") for (const k of /** @type {const} */ (["on", "autoPromote"])) if (input.shadow[k] !== undefined) out.shadow[k] = Boolean(input.shadow[k]);
  if (input.segments && typeof input.segments === "object") for (const k of Object.keys(SEGMENTS)) if (input.segments[k] !== undefined) out.segments[k] = cleanOverride(/** @type {Record<string, unknown>} */ (input.segments[k]));
  if (input.symbols && typeof input.symbols === "object") {
    for (const [sym, o] of Object.entries(input.symbols).slice(0, 200)) {
      const s = String(sym).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s)) continue;
      const c = cleanOverride(/** @type {Record<string, unknown>} */ (o));
      if (Object.keys(c).length) out.symbols[s] = c;
      else delete out.symbols[s];
    }
  }
  if (!MODES.includes(out.mode)) out.mode = "paper";
  if (!VARIANTS[out.shadow.variant]) out.shadow.variant = "base";
  return out;
}

class RiskGuardian extends EventEmitter {
  /**
   * @param trading  the TradingService of the owner's account (the ONLY way to the broker from here)
   * @param feeds    Feeds (feeds.js): prices, bars, tick, lot and the stock's profile — reads only
   * @param docs     the document store: settings, state, the audit log and the records
   * @param notify   (text) → Telegram/WhatsApp, optional · mail ({ subject, text }) → email, optional
   * @param journalDays ({ fromDay, toDay }) → [{ day, net }] finished days, for the week's and the month's limits
   */
  constructor(/** @type {ConstructorArgs} */ { trading, feeds, docs, publish = null, notify = null, mail = null, isTradingDay = null, journalDays = null, lease = null, now = () => Date.now(), log = console } = /** @type {ConstructorArgs} */ ({})) {
    super();
    this.trading = trading;
    this.feeds = feeds;
    this.docs = docs;
    this.publish = publish;
    this.notify = notify;
    this.mail = mail;
    this.isTradingDay = isTradingDay;
    this.journalDays = journalDays;
    this.lease = lease;
    this.now = now;
    this.log = log;
    // 6 Dec 2026 (in-depth review): the doors that change what the engine may send (the Kill Switch, a mode change) first stop
    // the look in flight from sending anything more (`_epoch`, `_halt`); a second server on the same data stands by
    // (`_standby`, server/trading/lease.js); an exit the Exit Guard is working is left to it (`_handover`); the last capital
    // that could be read stands in when Zerodha's funds cannot be (`_capitalGood`).
    this._epoch = 0;
    /** @type {{ at: number, why: string } | null} */ this._halt = null;
    /** @type {{ since: number, why: string } | null} */ this._standby = null;
    /** @type {Alert | null} */ this._standbyAlert = null;
    /** @type {{ since: number } | null} */ this._offline = null;
    /** @type {Map<string, Handover2>} */ this._handover = new Map();
    this._capitalGood = null;
    this._fundsFailedAt = 0;
    this._capitalSaid = "";
    /** @type {Map<string, Tracker>} */ this.trackers = new Map();
    /** @type {import("./limits").Prev | null} */ this.dayRec = null;
    /** @type {ReturnType<typeof L.periods> | null} */ this.periods = null;
    /** @type {Alert[]} */ this.alerts = [];
    /** @type {Map<string, number>} */ this._alertAt = new Map();
    /** @type {Settings | null} */ this._settings = null;
    this._seq = 0;
    this._bucket = { tokens: 0, at: 0 };
    /** @type {CountsState} */ this._counts = { day: "", sent: 0, placed: 0, modified: 0, cancelled: 0, exits: 0, held: 0, minute: [] };
    /** @type {Set<string>} */ this._bare = new Set(); // Off: the positions said to stand with no stop
    this._offAt = -Infinity;
    /** The last stop that could not be placed, by its kind only. @type {{ at: number, code: string } | null} */ this._refused = null;
    /** What was done, without a stock's name, for the live report. @type {((what: string, code: string) => void) | null} */ this.onAct = null;
    /** @type {HealthState} */ this._health = { brokerOk: true, downSince: null, lastOkAt: null, lastTickAt: null, lastUpdateAt: null, error: "" };
    this._charges = { total: 0 };
    this._capital = null;
    this._fundsAt = 0;
    this._tradesAt = 0;
    this._tradesDirty = true;
    this._why = "";
    this._recovered = false;
    this._timer = null;
    this._manual = false;
    this._savedAt = 0;
    this._busy = null;
    this._again = false;
  }

  /* --------------------------------------------------------------- settings */

  /** @returns {Settings} */
  settings() {
    if (!this._settings) {
      let saved = null;
      try {
        saved = this.docs.read(SETTINGS, null);
      } catch (_) {
        saved = null;
      }
      const s = saved && saved.settings ? saved.settings : null;
      this._settings = s ? cleanSettings({ limits: s.limits, trail: s.trail, engine: s.engine, alerts: s.alerts, shadow: s.shadow, segments: s.segments, symbols: s.symbols }, { ...defaults(), mode: MODES.includes(s.mode) ? s.mode : "paper", preset: PRESETS[s.preset] ? s.preset : "balanced", halt: s.halt || null, left: s.left || null, ...(s.asked ? { asked: String(s.asked) } : {}), shadow: { ...defaults().shadow, ...(s.shadow || {}) } }) : defaults();
    }
    return /** @type {Settings} */ (this._settings);
  }

  _saveSettings(/** @type {string} */ by) {
    this.docs.write(SETTINGS, { settings: this._settings, changedAt: new Date(this.now()).toISOString(), changedBy: by });
  }

  setSettings(/** @type {Input2} */ patch = {}, /** @type {string} */ by = "") {
    const before = this.settings();
    const next = cleanSettings(patch, before);
    // a limit that is about to bite cannot be argued with in the heat of the session: it can be loosened after the close
    if (before.mode !== "off" && this._marketHours(this.now())) {
      const looser = Object.keys(LOOSER).filter((k) => (/** @type {Record<string, number>} */ (/** @type {unknown} */ (next.limits))[k] - /** @type {Record<string, number>} */ (/** @type {unknown} */ (before.limits))[k]) * LOOSER[k] > 1e-9);
      if (before.limits.checkMargin && !next.limits.checkMargin) looser.push("checkMargin");
      if (looser.length) throw new GuardianError(`While the market is open a limit can be tightened but not loosened (${looser.join(", ")}). Change it after the close.`, "market_hours", 423);
    }
    next.mode = before.mode; // the mode has its own door (setMode)
    next.halt = before.halt;
    next.left = before.left || null;
    next.asked = before.asked;
    this._settings = next;
    this._saveSettings(by);
    this._audit("settings", { by, preset: next.preset, limits: next.limits, trail: next.trail, engine: next.engine, why: "the owner changed the settings" });
    this._changed();
    return next;
  }

  /**
   * Off / Paper / Trailing stops / Live. Live needs the owner (the route checks who), the typed words, and the Trading switch ON.
   */
  async setMode(/** @type {string} */ mode, /** @type {{ confirm?: string, owner?: boolean }} */ { confirm = "", owner = false } = {}, /** @type {string} */ by = "") {
    if (!MODES.includes(mode)) throw new GuardianError("Choose Off, Paper, Trailing stops or Live.");
    const s = this.settings();
    if (mode === s.mode) return s;
    // it sends real stop orders too, and nothing wider than what is held can come of it: the owner's press is enough, no words are typed
    if (mode === "trail" && !owner) throw new GuardianError("Only the owner can switch trailing stops on.", "owner_only", 403);
    if (mode === "live") {
      if (!owner) throw new GuardianError("Only the owner can switch the Risk Guardian to Live.", "owner_only", 403);
      if (String(confirm).trim().toUpperCase() !== LIVE_WORDS) throw new GuardianError(`Type ${LIVE_WORDS} to confirm. In Live the engine places, changes and cancels real stop orders, and closes positions, by itself.`, "unconfirmed");
      const st = this.trading.status();
      if (!st.connected) throw new GuardianError("Zerodha is not connected. Log in to Kite first.", "not_connected", 409);
      if (!st.enabled) throw new GuardianError("The Trading switch is OFF. Turn it on first: without it no stop can be placed.", "trading_off", 423);
    }
    // 6 Dec 2026 (in-depth review): a look already under way used to carry on sending in the old mode after the switch (a real
    // stop placed after "Paper" was chosen, missing from the list of stops left behind). From here it sends nothing more, and
    // it is let finish before the mode changes.
    this._epoch += 1;
    const mine = this._epoch;
    const halt = { at: this.now(), why: `the mode is changing to ${mode}` };
    this._halt = halt;
    let settled = true;
    try {
      settled = await this._settle(16000);
      // 1 Jan 2027: the Kill Switch pressed while this waited stays pressed (the engine was Live again a moment after it)
      if (this._epoch !== mine) throw new GuardianError("The Risk Guardian was switched again (or the Kill Switch was pressed) while this was waiting: the mode was not changed. Look at it, and choose again.", "superseded", 409);
      return await this._switchMode(mode, by, settled);
    } finally {
      if (this._halt === halt) this._halt = null;
      this._ensureTimer();
      if (!this._manual) this.tick();
    }
  }

  /** setMode() after the look in flight has finished (or the wait ran out: `settled` false). */
  async _switchMode(/** @type {string} */ mode, /** @type {string} */ by, /** @type {boolean} */ settled) {
    const s = this.settings();
    if (mode === s.mode) return s;
    const from = s.mode;
    this._recover(this.now()); // 1 Jan 2027: what a restart left unread is read first: the day's lock and its profit floor were written over with nothing
    this._settings = { ...s, mode };
    this._saveSettings(by);
    this._audit("mode", { by, from, to: mode, why: mode === "live" ? `the owner switched to Live and typed ${LIVE_WORDS}` : `the owner switched to ${mode}` });
    this._say(null, { level: mode === "live" ? "warn" : "info", title: `Risk Guardian: ${/** @type {Record<string, string>} */ (NAMES)[mode]}`, text: mode === "trail" ? "A trailing stop is now placed, tightened and withdrawn at Zerodha for every open intraday position, also one opened in Kite." : mode === "live" ? "Real protective orders are now placed, moved and cancelled by the engine." : mode === "paper" ? "Everything is worked out and recorded; no order is sent." : "Nothing is watched and nothing is sent. Stops already at Zerodha stay there.", key: "mode", force: true });
    const leaves = from === "live" ? mode !== "live" : from === "trail" && !sends(mode);
    const stays = (/** @type {{ exchange: string, product: string }} */ x) => mode === "trail" && TRAILS(x); // Live → trailing stops only: those carry on
    if (leaves) {
      // the stops the engine placed stay at Zerodha and keep protecting — but nobody moves or cancels them from now on
      let book = this._orders || [];
      try {
        book = await this.trading.orders();
      } catch (_) {
        /* the last reading stands in */
      }
      const orders = book.filter((/** @type {CopyRow} */ o) => V.isOurs(o.tag) && PL.LIVE.has(o.status) && PL.isStop(o) && !stays(o)).map((/** @type {CopyRow} */ o) => ({ id: o.id, variety: o.variety || "regular", product: o.product, symbol: o.symbol, side: o.side, quantity: PL.pendingOf(o), trigger: o.trigger }));
      const gtts = [...this.trackers.values()].filter((t) => t.gmem && t.gmem.gtt).map((t) => ({ id: /** @type {number} */ (t.gmem.gtt), symbol: t.symbol }));
      if (orders.length || gtts.length) {
        this._settings = { ...this._settings, left: { at: new Date(this.now()).toISOString(), orders, gtts } };
        this._saveSettings(by);
        this._say(null, { level: "danger", title: "Stops left at Zerodha are no longer managed", text: `${orders.length + gtts.length} stop${orders.length + gtts.length === 1 ? "" : "s"} placed by the engine stay at Zerodha. They still protect, but they are not moved any more and are NOT cancelled when you close those positions: cancel them yourself, or switch back to Live.`, key: "left", force: true });
      }
    } else if (sends(mode) && this._settings.left) {
      // what this mode looks after from now on is no longer "left": all of it in Live, the intraday stops in "trail"
      const kept = mode === "trail" ? { ...this._settings.left, orders: this._settings.left.orders.filter((o) => o.product !== "MIS") } : null;
      this._settings = { ...this._settings, left: kept && (kept.orders.length || kept.gtts.length) ? kept : null };
      this._saveSettings(by);
    }
    for (const tr of this.trackers.values()) tr.closing = null;
    this._saved = this._wishes(); // what the owner decided about a position's stop holds in every mode
    this.trackers.clear(); // each mode starts from what Zerodha shows, not from the other mode's notes
    // 6 Dec 2026: the cleared notes are written at once — left on disk, a restart days later picked old trails up again
    this._persist(this.now(), true);
    // the look in flight did not finish in time: whatever it still sends is added to the list of stops left at Zerodha
    if (!settled && leaves && !sends(mode) && this._busy) this._busy.then(() => this._refreshLeft(by)).catch(() => {});
    this._changed();
    this._ensureTimer();
    if (!this._manual) this.tick();
    return this._settings;
  }

  /** Waits for the look in flight, at most `ms`. True when it has finished. */
  async _settle(/** @type {number} */ ms) {
    const busy = this._busy;
    if (!busy) return true;
    /** @type {NodeJS.Timeout | null} */ let timer = null;
    const done = await Promise.race([
      busy.then(
        () => true,
        () => true
      ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
        if (timer.unref) timer.unref();
      }),
    ]);
    if (timer) clearTimeout(timer);
    return done;
  }

  /** Outside Live, after a late look: the engine's stops still resting are added to the list of those left behind. */
  async _refreshLeft(/** @type {string} */ by) {
    const s = this.settings();
    if (sends(s.mode)) return;
    let book;
    try {
      book = await this.trading.orders();
    } catch (_) {
      return;
    }
    const have = new Set(((s.left && s.left.orders) || []).map((o) => o.id));
    const more = book.filter((o) => V.isOurs(o.tag) && PL.LIVE.has(o.status) && PL.isStop(o) && !have.has(o.id)).map((o) => ({ id: o.id, variety: o.variety || "regular", product: o.product, symbol: o.symbol, side: o.side, quantity: PL.pendingOf(o), trigger: o.trigger }));
    if (!more.length) return;
    const left = s.left || { at: new Date(this.now()).toISOString(), orders: [], gtts: [] };
    this._settings = { ...s, left: { ...left, orders: left.orders.concat(more) } };
    this._saveSettings(by || BY);
    this._say(null, { level: "danger", title: "Stops left at Zerodha are no longer managed", text: `${/** @type {Left} */ (/** @type {Settings} */ (this._settings).left).orders.length + /** @type {Left} */ (/** @type {Settings} */ (this._settings).left).gtts.length} stop(s) placed by the engine stay at Zerodha. They still protect, but they are not moved any more and are NOT cancelled when you close those positions: cancel them yourself, or switch back to Live.`, key: "left", force: true });
    this._changed();
  }

  /** Outside Live: which of the stops the engine once placed are still resting (they are nobody's to move now). */
  _leftNow(/** @type {CopyRow[]} */ orders) {
    const s = this.settings();
    if (!s.left) return;
    const still = s.left.orders.filter((/** @type {LeftOrder} */ x) => orders.some((o) => o.id === x.id && PL.LIVE.has(o.status)));
    if (still.length === s.left.orders.length) return;
    this._settings = { ...s, left: still.length || s.left.gtts.length ? { ...s.left, orders: still } : null };
    this._saveSettings(BY);
  }

  /** The owner's press: the stops the engine left behind when it was taken out of Live are cancelled. */
  async cancelLeft(/** @type {string} */ by = "") {
    const s = this.settings();
    if (!s.left) return { done: 0, failed: [] };
    /** @type {{ id: string | number, symbol: string, error: string }[]} */ const failed = [];
    let done = 0;
    for (const o of s.left.orders) {
      try {
        await this.trading.cancel(o.variety || "regular", o.id, { clientRef: this._ref() }, by || BY);
        done += 1;
      } catch (err) {
        failed.push({ id: o.id, symbol: o.symbol, error: err && err.message ? err.message : String(err) });
      }
    }
    for (const g of s.left.gtts) {
      try {
        await this.trading.deleteGtt(g.id, { clientRef: this._ref() }, by || BY);
        done += 1;
      } catch (err) {
        failed.push({ id: g.id, symbol: g.symbol, error: err && err.message ? err.message : String(err) });
      }
    }
    this._audit("left-cancelled", { by, done, failed, why: "the owner cancelled the stops the engine had left at Zerodha" });
    this._settings = { ...s, left: failed.length ? { ...s.left, orders: s.left.orders.filter((o) => failed.some((f) => f.id === o.id)), gtts: s.left.gtts.filter((g) => failed.some((f) => f.id === g.id)) } : null };
    this._saveSettings(by);
    this._changed();
    return { done, failed };
  }

  /** The capital-floor halt is lifted only by hand. */
  resetHalt(/** @type {string} */ by = "") {
    const s = this.settings();
    if (!s.halt) return s;
    this._settings = { ...s, halt: null };
    this._saveSettings(by);
    this._audit("halt-reset", { by, why: "the owner reset the capital-floor halt by hand" });
    this._changed();
    return this._settings;
  }

  /* ------------------------------------------------------------------ audit */

  /** One line in the append-only log. Each line carries the hash of the one before it, so a changed or missing line shows. */
  _audit(/** @type {string} */ kind, /** @type {Data} */ data = {}) {
    // 6 Dec 2026: a server standing by shares the data folder with the one that trades; its own lines would break the chain of
    // hashes. Only the owner's own presses are written while standing by.
    if (this._standby && !OWNER_KINDS.has(kind)) return;
    try {
      if (this._lastHash === undefined) {
        const last = this.docs.tail(AUDIT, 1)[0];
        /** @type {string | undefined} */ this._lastHash = last && last.hash ? last.hash : "";
        this._auditN = last && Number.isFinite(last.n) ? last.n : 0;
      }
      /** @type {Record<string, unknown>} */ const entry = { n: (this._auditN += 1), at: new Date(this.now()).toISOString(), v: VERSION, mode: this.settings().mode, kind, ...data, prev: this._lastHash };
      entry.hash = crypto.createHash("sha256").update(JSON.stringify(entry)).digest("hex");
      this._lastHash = /** @type {string} */ (entry.hash);
      this.docs.append(AUDIT, entry);
    } catch (err) {
      this.log.error("[risk guardian] could not write the audit log:", err && err.message ? err.message : err);
    }
  }

  /** The newest lines first, and whether the chain of hashes holds across them. */
  audit(/** @type {{ limit?: number }} */ { limit = 200 } = {}) {
    const rows = this.docs.tail(AUDIT, Math.max(1, Math.min(2000, Number(limit) || 200)));
    let intact = true;
    for (let i = 0; i < rows.length; i++) {
      const { hash, ...rest } = rows[i];
      if (crypto.createHash("sha256").update(JSON.stringify(rest)).digest("hex") !== hash) intact = false;
      if (i > 0 && rows[i].prev !== rows[i - 1].hash) intact = false;
    }
    return { intact, total: rows.length ? rows[rows.length - 1].n : 0, rows: rows.slice().reverse() };
  }

  /* ----------------------------------------------------------------- alerts */

  _say(/** @type {Tracker | null} */ tr, /** @type {{ level?: string, title: string, text: string, key?: string, force?: boolean }} */ { level = "info", title, text, key = "", force = false }) {
    const now = this.now();
    const k = `${tr ? tr.key : ""}|${key || title}`;
    if (!force && now - (this._alertAt.get(k) || -Infinity) < ALERT_GAP_MS) return;
    if (this._alertAt.size > 500) this._alertAt.clear();
    this._alertAt.set(k, now);
    const s = this.settings();
    const paper = s.mode === "paper";
    const a = { at: new Date(now).toISOString(), level, title: String(title || "").slice(0, 120), text: String(text || "").slice(0, 400), symbol: tr ? tr.symbol : "", paper };
    this.alerts.push(a);
    if (this.alerts.length > 60) this.alerts.splice(0, this.alerts.length - 60);
    if (s.alerts.app) {
      try {
        this.trading.notice({ level, title: `${paper ? "Paper · " : ""}${a.title}`, text: a.text, symbol: a.symbol });
      } catch (_) {
        /* a popup that could not be shown must not stop the engine */
      }
    }
    if (level === "danger" || level === "warn") {
      const line = `${level === "danger" ? "🛑" : "⚠️"} Risk Guardian${paper ? " (paper)" : ""}: ${a.title}\n${a.text}`;
      if (s.alerts.telegram && this.notify) Promise.resolve().then(() => /** @type {(text: string, a?: Said) => unknown} */ (this.notify)(line, a)).catch(() => {});
      if (s.alerts.email && this.mail && level === "danger") Promise.resolve().then(() => /** @type {(o: unknown) => unknown} */ (this.mail)({ subject: `Risk Guardian: ${a.title}`, text: a.text })).catch(() => {});
    }
  }

  _changed() {
    if (this.publish) {
      try {
        this.publish();
      } catch (_) {
        /* the pages read again on their own timer */
      }
    }
    this.emit("change");
  }

  /* ---------------------------------------------------------- order sending */

  _ref() {
    return `rg-${this.now().toString(36)}-${(this._seq += 1).toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
  }

  /** One global limiter for every order request this engine makes: well under the 10 a second a client may send. */
  _take(/** @type {number} */ now) {
    const cap = this.settings().engine.maxOrdersPerSecond;
    const b = this._bucket;
    if (now < b.at) b.at = now; // a clock set back must not freeze the limiter
    b.tokens = Math.min(cap, b.tokens + ((now - b.at) / 1000) * cap);
    b.at = now;
    const c = this._counts;
    c.minute = c.minute.filter((t) => now - t < 60000);
    if (c.minute.length >= V.PER_MINUTE - 100 || c.sent >= V.PER_DAY - 500) {
      this._say(null, { level: "danger", title: "Order budget nearly used up", text: `${c.minute.length} order requests in the last minute and ${c.sent} today. Zerodha allows ${V.PER_MINUTE} a minute and ${V.PER_DAY} a day; only exits are sent from here.`, key: "budget" });
      return "exits-only";
    }
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    c.minute.push(now);
    c.sent += 1;
    return true;
  }

  /** One request counted that never went to Zerodha. */
  _untake() {
    const c = this._counts;
    c.sent = Math.max(0, c.sent - 1);
    c.minute.pop();
  }

  /**
   * Carries out one action. Live: through TradingService. Paper: in the tracker's own pretend order book.
   * @returns {Promise<DoResult>}
   */
  async _do(/** @type {Tracker} */ tr, /** @type {Act} */ a, /** @type {Env} */ env) {
    const now = this.now();
    const paper = env.mode === "paper";
    const base = { key: tr.key, symbol: tr.symbol, exchange: tr.exchange, product: tr.product, action: a.kind, why: a.why || "", paper };
    if (a.kind === "alert") {
      this._say(tr, { level: a.level || "warn", title: /** @type {string} */ (a.title), text: /** @type {string} */ (a.text), key: a.key || a.title });
      return { ok: true };
    }
    if (paper) return this._paper(tr, a, base, now);
    // 6 Dec 2026 (in-depth review): the Kill Switch or a mode change happened while this look was running — nothing more is
    // sent on the look's old picture (a stop placed after Exit All had read the book was left on a flat position)
    if (env.epoch !== undefined && (env.epoch !== this._epoch || this._halt || this.settings().mode !== env.mode)) return { ok: false, blocked: true, halted: true };
    // a second server on the same data holds the trading lease: this one sends nothing by itself, and says so once a spell
    if (!this._leaseHeld()) {
      this._leaseSpell(false, now);
      return { ok: false, held: true, standby: true, urgent: true };
    }
    if (!env.canSend && env.mode === "trail") {
      // said once for each position, not every minute: with the switch OFF nothing here sends, and the owner knows why
      const rests = tr.cover && tr.cover.covered > 0 ? tr.cover.stop : null;
      if (!tr.offSaid && !env.over) this._say(tr, { level: "warn", title: rests ? `${tr.symbol}: its stop is not trailed, the Trading switch is OFF` : `${tr.symbol}: no trailing stop, the Trading switch is OFF`, text: rests ? `The stop at ${rs(rests)} stays at Zerodha and still protects. It is trailed again when the Trading switch is ON (Controls, on the home page).` : "A trailing stop is placed for this position the moment the Trading switch is ON (Controls, on the home page). Until then protect it in Kite.", key: "trail-off", force: true });
      if (!env.over) tr.offSaid = true; // a position that has just closed needs no word about its trail
      return { ok: false, blocked: true };
    }
    if (!env.canSend) {
      this._say(null, { level: "danger", title: "Live, but the Trading switch is OFF", text: "The Risk Guardian cannot place, move or cancel any order while the Trading switch is OFF. Positions are NOT being protected by it. Turn the switch on, or protect them in Kite.", key: "live-off" });
      return { ok: false, blocked: true };
    }
    const urgent = a.kind === "exit" || a.kind === "cancel" || a.kind === "place" || a.kind === "gtt-place" || a.kind === "gtt-delete";
    let token = this._take(now);
    // 1 Jan 2027: an exit whose stop was withdrawn for it a moment ago is not left for the next look by this engine's own limit per second
    if (token === false && a.kind === "exit" && a.follows) {
      this._counts.minute.push(now);
      this._counts.sent += 1;
      token = true;
    }
    if (token === false || (token === "exits-only" && a.kind !== "exit" && a.kind !== "cancel")) {
      this._counts.held += 1;
      return { ok: false, held: true, urgent, budget: token === "exits-only" };
    }
    const pos = { exchange: tr.exchange, symbol: tr.symbol, product: tr.product };
    try {
      /** @type {{ orderId?: string, gttId?: number | null } | null | undefined} */ let r = null;
      // 6 Dec 2026: reduceOnly — the trading service reads the position once more and refuses ("would_open") a stop that would
      // no longer close anything, so a stop worked out a moment ago can never land on a closed position
      if (a.kind === "place") r = await this.trading.place({ ...pos, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, ...(a.type === "SL" ? { price: a.price } : {}), validity: "DAY", variety: "regular", tag: tr.tag, confirm: true, reduceOnly: true, clientRef: this._ref() }, BY);
      else if (a.kind === "modify") r = await this.trading.modify(a.variety || "regular", /** @type {string} */ (a.id), { ...(a.trigger !== undefined ? { trigger: a.trigger } : {}), ...(a.price !== undefined ? { price: a.price } : {}), ...(a.quantity !== undefined ? { quantity: a.quantity } : {}), confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "cancel") r = await this.trading.cancel(a.variety || "regular", /** @type {string} */ (a.id), { clientRef: this._ref() }, BY);
      else if (a.kind === "exit") r = await this.trading.exit({ ...pos, quantity: a.quantity, type: "MARKET", tag: tr.tag, confirm: true, reduceOnly: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-place") r = await this.trading.placeGtt({ ...pos, side: a.side, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-modify") r = await this.trading.modifyGtt(/** @type {number} */ (a.id), { ...pos, side: a.side, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-delete") r = await this.trading.deleteGtt(/** @type {number} */ (a.id), { clientRef: this._ref() }, BY);
      const c = this._counts;
      if (a.kind === "place" || a.kind === "gtt-place") c.placed += 1;
      else if (a.kind === "modify" || a.kind === "gtt-modify") c.modified += 1;
      else if (a.kind === "cancel" || a.kind === "gtt-delete") c.cancelled += 1;
      else if (a.kind === "exit") c.exits += 1;
      const id = r && (r.orderId || r.gttId) ? String(r.orderId || r.gttId) : a.id ? String(a.id) : "";
      this._audit(a.kind, { ...base, id, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, stop: tr.state ? tr.state.stop : null, last: tr.last, ok: true });
      if (a.kind === "place") this._refused = null;
      this._told(a.kind);
      if (a.kind === "cancel" && env.cancelled) env.cancelled.add(String(a.id));
      return { ok: true, orderId: r && r.orderId ? String(r.orderId) : "", gttId: r && r.gttId ? r.gttId : null };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      this._audit(a.kind, { ...base, id: a.id ? String(a.id) : "", side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, ok: false, error: message.slice(0, 300) });
      // 6 Dec 2026: "uncertain" = no definite answer (a timeout, a 5xx): the order may be at Zerodha. A network-level failure
      // (no HTTP answer at all) is given longer to show in the order book than a gateway's 5xx.
      const uncertain = Boolean(err && (err.uncertain || err.code === "uncertain"));
      const slow = uncertain && !(err.kiteStatus >= 500);
      const code = `${(err && err.code) || "error"}${err && err.kiteStatus ? ` ${err.kiteStatus}` : ""}`;
      if (a.kind === "place") this._refused = { at: now, code };
      // turned down here, before anything went to Zerodha: not one of the day's orders (1 Jan 2027: a stop asked for at every look used them up)
      if (err && ["would_open", "no_position", "exit_waiting"].includes(err.code)) this._untake();
      this._told(`${a.kind} refused`, code);
      return { ok: false, error: message, code: err && err.code ? err.code : "", ...(uncertain ? { uncertain: true, waitMs: slow ? 2000 : 250 } : {}) };
    }
  }

  /**
   * Paper: the same action against a pretend order book. Nothing leaves this process.
   * @returns {{ ok: boolean, orderId?: string, gttId?: number }}
   */
  _paper(/** @type {Tracker} */ tr, /** @type {Act} */ a, /** @type {Data} */ base, /** @type {number} */ now) {
    const pb = tr.paper;
    const note = (/** @type {{ id?: string }} */ extra) => this._audit(a.kind, { ...base, ...extra, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, stop: tr.state ? tr.state.stop : null, last: tr.last, ok: true, would: true });
    if (a.kind === "place") {
      const id = `P${(pb.seq += 1)}`;
      pb.orders.push({ id, status: "TRIGGER PENDING", variety: "paper", exchange: tr.exchange, symbol: tr.symbol, side: /** @type {string} */ (a.side), type: /** @type {string} */ (a.type), product: tr.product, quantity: /** @type {number} */ (a.quantity), pending: /** @type {number} */ (a.quantity), filled: 0, cancelled: 0, trigger: /** @type {number} */ (a.trigger), price: a.price || 0, tag: tr.tag });
      note({ id });
      return { ok: true, orderId: id };
    }
    if (a.kind === "modify" || a.kind === "cancel") {
      const o = pb.orders.find((x) => x.id === a.id);
      if (o) {
        if (a.kind === "cancel") Object.assign(o, { status: "CANCELLED", cancelled: o.pending, pending: 0 });
        else {
          if (a.trigger !== undefined) o.trigger = a.trigger;
          if (a.price !== undefined) o.price = /** @type {number} */ (a.price);
          if (a.quantity !== undefined) Object.assign(o, { quantity: a.quantity, pending: Math.max(0, a.quantity - o.filled) });
        }
      } else pb.over[/** @type {string} */ (a.id)] = a.kind === "cancel" ? { cancelled: true } : { ...(pb.over[/** @type {string} */ (a.id)] || {}), ...(a.trigger !== undefined ? { trigger: a.trigger } : {}), ...(a.price !== undefined ? { price: a.price } : {}), ...(a.quantity !== undefined ? { quantity: a.quantity } : {}) }; // the owner's own order: what would have been done to it
      note({ id: String(a.id) });
      return { ok: true };
    }
    if (a.kind === "exit") {
      this._paperFill(tr, Math.min(/** @type {number} */ (a.quantity), pb.qty), tr.last, a.how || "exit", now, a.why);
      note({});
      return { ok: true };
    }
    if (a.kind === "gtt-place") {
      pb.gtt = { id: -1, status: "active", legs: 1, exchange: tr.exchange, symbol: tr.symbol, side: /** @type {string} */ (a.side), quantity: /** @type {number} */ (a.quantity), trigger: /** @type {number} */ (a.trigger), price: /** @type {number | null} */ (a.price) };
      note({ id: "paper-gtt" });
      return { ok: true, gttId: -1 };
    }
    if (a.kind === "gtt-modify" && pb.gtt) Object.assign(pb.gtt, { quantity: a.quantity, trigger: a.trigger, price: a.price });
    if (a.kind === "gtt-delete") pb.gtt = null;
    note({ id: "paper-gtt" });
    return { ok: true };
  }

  _paperFill(/** @type {Tracker} */ tr, /** @type {number} */ qty, /** @type {number} */ price, /** @type {string} */ how, /** @type {number} */ now, /** @type {string} */ why = "") {
    if (!(qty > 0) || !(price > 0)) return;
    const pb = tr.paper;
    pb.fills.push({ at: now, qty, price: M.round2(price), how, why });
    pb.qty = Math.max(0, pb.qty - qty);
    if (pb.qty === 0) {
      for (const o of pb.orders) if (o.pending > 0) Object.assign(o, { status: "CANCELLED", cancelled: o.pending, pending: 0 });
      pb.gtt = null;
      pb.outAt = now;
    }
  }

  /* ----------------------------------------------------------------- params */

  calibrationOf(/** @type {string} */ symbol) {
    try {
      if (!this._cal || this.now() - this._cal.at > 60000) this._cal = { at: this.now(), map: new Map(this.docs.items(CALIBRATION).map((r) => [r.id, r])) };
      return this._cal.map.get(symbol) || null;
    } catch (_) {
      return null;
    }
  }

  /** The dials for one position: defaults → preset → the stock's accepted calibration → its segment → its own override → the model in use. */
  paramsFor(/** @type {InstrumentRow} */ p, /** @type {string | null} */ variant = null) {
    const s = this.settings();
    const cal = p.exchange === "NSE" ? this.calibrationOf(p.symbol) : null;
    const accepted = Boolean(cal && cal.verdict && cal.verdict.accepted && cal.params);
    const seg = s.segments[segmentOf(p)] || {};
    const own = s.symbols[p.symbol] || {};
    const from = ["the " + PRESETS[s.preset].label + " preset"];
    let params = { ...s.trail };
    if (accepted) {
      params = { ...params, mult: cal.params.mult, pct: cal.params.pct, tightenTo: cal.params.tightenTo, beAt: cal.params.beAt };
      from.push("this stock's accepted calibration");
    }
    if (Object.keys(seg).length) from.push(`the override for ${SEGMENTS[segmentOf(p)]}`);
    if (Object.keys(own).length) from.push("this stock's own override");
    params = T.cleanParams({ ...params, ...seg, ...own });
    const v = variant || s.shadow.variant;
    if (v !== "base") from.push(`the “${VARIANTS[v].label}” model`);
    return { params: VARIANTS[v].apply(params), base: params, from, accepted, cal, riskPct: M.num(own.riskPerTradePct) ? own.riskPerTradePct : M.num(seg.riskPerTradePct) ? seg.riskPerTradePct : s.limits.riskPerTradePct };
  }

  _costPerShare(/** @type {InstrumentRow} */ p, /** @type {number} */ qty, /** @type {number} */ price) {
    if (!(qty > 0) || !(price > 0)) return 0;
    const mult = Number(p.multiplier) > 0 ? Number(p.multiplier) : 1;
    const leg = (/** @type {string} */ side, /** @type {string} */ id) => ({ exchange: p.exchange, symbol: p.symbol, product: p.product, side, quantity: qty, price, multiplier: mult, orderId: id });
    return L.chargesOf([leg("BUY", "a"), leg("SELL", "b")]).total / (qty * mult);
  }

  /* ------------------------------------------------------------------- tick */

  tick() {
    if (this._busy) {
      this._again = true;
      return this._busy;
    }
    this._busy = this._tick()
      .catch((err) => this.log.error("[risk guardian] tick failed:", err && err.stack ? err.stack : err))
      .finally(() => {
        this._busy = null;
        if (this._again) {
          this._again = false;
          this.tick();
        }
      });
    return this._busy;
  }

  /** An order update arrived: it says "look again", nothing more. */
  cue() {
    this._health.lastUpdateAt = this.now();
    this._tradesDirty = true;
    if (this._manual) return;
    if (this._cueTimer) return;
    this._cueTimer = setTimeout(() => {
      this._cueTimer = null;
      this.tick();
    }, 30);
    if (this._cueTimer.unref) this._cueTimer.unref();
  }

  start() {
    if (!this._unsub && this.trading && typeof this.trading.stream === "function") this._unsub = this.trading.stream((/** @type {StreamEvent} */ ev) => ev && ev.type === "order" && this.cue());
    this._ensureTimer();
  }

  manual() {
    this._manual = true;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (!this._unsub && this.trading && typeof this.trading.stream === "function") this._unsub = this.trading.stream((/** @type {StreamEvent} */ ev) => ev && ev.type === "order" && this.cue());
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    if (this._cueTimer) clearTimeout(this._cueTimer);
    this._timer = null;
    this._cueTimer = null;
    if (this._unsub) this._unsub();
    this._unsub = null;
  }

  _ensureTimer() {
    if (this._manual || this._timer) return;
    let last = 0;
    this._timer = setInterval(() => {
      const now = this.now();
      const s = this.settings();
      const urgent = s.mode !== "off" && this._urgent(now, s);
      const hours = this._marketHours(now);
      const gap = s.mode === "off" ? OFF_MS : urgent ? FAST_MS : hours ? TICK_MS : IDLE_MS;
      if (now - last < gap) return;
      last = now;
      withPriority("trade", () => this.tick());
    }, 350);
    if (this._timer.unref) this._timer.unref();
  }

  /**
   * Is a position not yet settled (looked at every 0.7 s instead of every 2)? 6 Dec 2026: in Paper a position whose pretend stop
   * was hit (the real one kept) is not "unprotected" — it polled Zerodha every 0.7 s for the rest of the session. A position row
   * behind the order book is looked at again soon.
   */
  _urgent(/** @type {number} */ now, /** @type {Settings} */ s = this.settings()) {
    return [...this.trackers.values()].some((t) => (t.cover && t.cover.covered + (t.cover.leaving || 0) < (s.mode === "paper" ? t.paper.qty : t.qty)) || Boolean(t.lagging && now - t.lagging < 15000));
  }

  _marketHours(/** @type {number} */ now) {
    const day = M.istDay(now);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) return false;
    if (typeof this.isTradingDay === "function" && !this.isTradingDay(day)) return false;
    const m = M.istMinute(now);
    return m >= 9 * 60 && m <= 15 * 60 + 45;
  }

  _brokerDown(/** @type {number} */ now, /** @type {Error | TradingError} */ err) {
    const h = this._health;
    if (h.brokerOk) h.downSince = now;
    h.brokerOk = false;
    h.error = err && err.message ? String(err.message).slice(0, 200) : "no answer";
    this._why = "Zerodha cannot be reached. Stops already resting at Zerodha keep protecting; nothing can be moved until it answers.";
    if (now - Number(h.downSince) >= 10000) this._say(null, { level: "danger", title: "Zerodha is not answering", text: `No answer for ${Math.round((now - Number(h.downSince)) / 1000)} seconds (${h.error}). The stop orders already at Zerodha still protect your positions; the engine cannot move them or place new ones until the connection is back. Check Kite directly.`, key: "broker-down" });
    this._changed();
  }

  /** May this server send orders by itself? No lease given (one engine alone): yes. A lease that fails to answer: yes. */
  _leaseHeld() {
    if (!this.lease || typeof this.lease.held !== "function") return true;
    try {
      return Boolean(this.lease.held());
    } catch (_) {
      return true;
    }
  }

  /**
   * 6 Dec 2026: standing by while another server holds the trading lease — ONE alert a spell, with the lease's own words. When
   * the lease is held again the alert goes, the deadlines start afresh and the next look adopts what rests at Zerodha.
   */
  _leaseSpell(/** @type {boolean} */ held, /** @type {number} */ now) {
    if (!held) {
      if (this._standby) return;
      const why = (this.lease && typeof this.lease.why === "function" && this.lease.why()) || "Another DrishtiAI server is running on this account. This one stands by and sends no automatic orders while the other is alive.";
      this._standby = { since: now, why };
      this._audit("standby", { why });
      this._say(null, { level: "warn", title: "Standing by: another DrishtiAI server is trading this account", text: why, key: "standby", force: true });
      this._standbyAlert = this.alerts[this.alerts.length - 1] || null;
      this._changed();
      return;
    }
    if (!this._standby) return;
    const since = this._standby.since;
    this._standby = null;
    if (this._standbyAlert) this.alerts = this.alerts.filter((a) => a !== this._standbyAlert);
    this._standbyAlert = null;
    for (const tr of this.trackers.values()) {
      tr.mem = { ...tr.mem, unprotectedSince: null, failures: 0, retryAt: 0 };
      tr.gmem = { ...tr.gmem, unprotectedSince: null, failures: 0, retryAt: 0 };
    }
    this._tradesDirty = true;
    this._audit("standby-over", { since: new Date(since).toISOString(), why: "this server holds the trading lease again: positions and orders are read afresh and the stops already resting are adopted" });
    this._say(null, { level: "ok", title: "This server sends the protective orders again", text: "The other server has stopped. Positions and orders are read afresh; the stops already at Zerodha are adopted, never placed twice.", key: "standby-over", force: true });
    this._changed();
  }

  /** 6 Dec 2026: the Kite session went away while positions were being looked after — said once a spell, never silently. */
  _offlineSpell(/** @type {number} */ now, /** @type {Settings} */ s) {
    if (this._offline) return;
    const open = [...this.trackers.values()];
    if (!open.length) return;
    this._offline = { since: now };
    const live = sends(s.mode);
    this._audit("offline", { positions: open.map((t) => t.key), why: "the Kite session is gone while positions are open: nothing can be read, trailed or closed from here" });
    this._say(null, { level: live ? "danger" : "warn", title: "Zerodha is not connected: positions are not being looked after", text: `${open.length} position${open.length === 1 ? "" : "s"} (${open.map((t) => t.symbol).slice(0, 6).join(", ")}) ${open.length === 1 ? "is" : "are"} open and the Kite session is gone. Stops already at Zerodha still protect, but nothing is trailed${live ? ", squared off or closed on a locked day" : ""} until you log in to Kite again.`, key: "offline", force: true });
  }

  /**
   * 1 Jan 2027: switched Off while the Trading switch is ON, a new position stood with no stop and nothing said so. It is said once for each
   * position, on every page; nothing is worked out and nothing is sent.
   */
  async _offLook(/** @type {number} */ now) {
    if (!this._marketHours(now) || now - this._offAt < OFF_MS) return;
    const st = this.trading.status();
    if (!st.connected || !st.enabled) return;
    this._offAt = now;
    try {
      const [{ net }, orders] = await Promise.all([this.trading.positions(), this.trading.orders()]);
      const open = net.filter((/** @type {CopyNetRow} */ p) => p.quantity !== 0 && TRAILS(p));
      const keys = new Set(open.map(keyOf));
      for (const k of this._bare) if (!keys.has(k)) this._bare.delete(k);
      for (const p of open) {
        const side = p.quantity > 0 ? "SELL" : "BUY";
        if (this._bare.has(keyOf(p)) || orders.some((/** @type {CopyRow} */ o) => PL.isStop(o) && PL.LIVE.has(o.status) && o.side === side && o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product)) continue;
        this._bare.add(keyOf(p));
        this._say(/** @type {Tracker} */ (/** @type {unknown} */ ({ key: keyOf(p), symbol: p.symbol })), { level: "danger", title: `${p.symbol}: no stop, trailing stops are switched OFF`, text: "Nothing limits the loss of this position at Zerodha. Switch trailing stops on under Controls, on the home page, or place a stop in Kite.", key: "off-bare", force: true });
      }
    } catch (_) {
      /* not read just now: looked at again in a moment */
    }
  }

  /** For the health page and the live report: whether it works, never a stock, a quantity or a price. */
  pulse() {
    const now = this.now();
    const s = this.settings();
    const open = [...this.trackers.values()].filter((t) => t.qty > 0 && !t.holding);
    return {
      mode: s.mode,
      sends: sends(s.mode),
      market: this._marketHours(now),
      lookedAt: this._health.lastTickAt,
      standby: Boolean(this._standby),
      bare: s.mode === "off" ? this._bare.size : open.filter((t) => !t.waived && (!t.cover || t.cover.covered + (t.cover.leaving || 0) < t.qty)).length,
      refused: this._refused && now - this._refused.at < 15 * 60000 ? this._refused : null,
    };
  }

  _told(/** @type {string} */ what, code = "") {
    try {
      if (this.onAct) this.onAct(what, code);
    } catch (_) {
      /* counting never stops a stop */
    }
  }

  async _tick() {
    const now = this.now();
    const s = this.settings();
    this._health.lastTickAt = now;
    this._rollDay(now);
    if (s.mode === "off") {
      this._why = "The engine is Off: nothing is watched and nothing is sent.";
      await this._offLook(now);
      return;
    }
    // 6 Dec 2026 (in-depth review): the Kill Switch or a mode change is under way — this look stays out of its way
    if (this._halt) return;
    const epoch = this._epoch;
    const st = this.trading.status();
    this._tradingOn = Boolean(st.enabled);
    this._connected = Boolean(st.connected);
    if (!st.connected) {
      this._why = "Zerodha is not connected. Log in to Kite: until then nothing can be read or protected from here.";
      // 6 Dec 2026: the session lost in the middle of the day used to be silent — the trail froze, nothing was squared off
      if (this._marketHours(now)) this._offlineSpell(now, s);
      this._changed();
      return;
    }
    if (this._offline) {
      this._audit("online", { since: new Date(this._offline.since).toISOString(), why: "the Kite session is back: every position and stop is read again" });
      this._say(null, { level: "ok", title: "Zerodha is connected again", text: "Positions and orders are read again; every stop is checked now.", key: "online", force: true });
      this._offline = null;
    }
    // a second server on the same data: only the one holding the trading lease sends anything by itself (Live only)
    const leased = !sends(s.mode) || this._leaseHeld();
    if (sends(s.mode)) this._leaseSpell(leased, now);
    else if (this._standby) this._standbyQuiet();
    let net;
    let orders;
    try {
      const [p, o] = await Promise.all([this.trading.positions(), this.trading.orders()]);
      net = p.net;
      orders = o;
    } catch (err) {
      this._brokerDown(now, err);
      return;
    }
    const h = this._health;
    if (!h.brokerOk) this._say(null, { level: "ok", title: "Zerodha is answering again", text: "Positions and orders are being read again; every stop is checked now.", key: "broker-up", force: true });
    Object.assign(h, { brokerOk: true, downSince: null, lastOkAt: now, error: "" });
    this._why = "";
    this._recover(now);
    this._net = net;
    this._orders = orders;
    this._readAt = now;
    /** @type {Env} */ const env = { now, s, mode: s.mode, canSend: sends(s.mode) && Boolean(st.enabled), orders, book: orders, gtts: null, epoch, leased, cancelled: new Set() };
    // 6 Dec 2026: a delivery sale out of HOLDINGS shows in Kite's positions as a negative CNC row. Equity cannot be shorted for
    // delivery, so that row is no short to protect: a BUY "stop" on it would buy the shares back.
    const open = net.filter((/** @type {CopyNetRow} */ p) => p.quantity !== 0 && !(p.product === "CNC" && p.quantity < 0 && (p.exchange === "NSE" || p.exchange === "BSE")) && (s.mode !== "trail" || TRAILS(p)));
    for (const [k, h] of this._handover) if (!(now < h.until)) this._handover.delete(k); // a hand-over that was never closed ends by itself
    const savedGtt = this._saved && [...this._saved.values()].some((t) => t && t.gmem && t.gmem.gtt);
    if (s.mode === "live" && (open.some((/** @type {CopyNetRow} */ p) => V.carries(p.product)) || [...this.trackers.values()].some((t) => t.gmem && (t.gmem.gtt || t.gmem.unsure)) || savedGtt)) {
      try {
        env.gtts = await this.trading.gtts();
      } catch (_) {
        env.gtts = null; // without the list no GTT is touched this tick
      }
    }
    /** @type {Set<string>} */ const seen = new Set();
    for (const p of open) {
      seen.add(keyOf(p));
      try {
        await this._track(p, env);
      } catch (err) {
        this.log.error(`[risk guardian] ${keyOf(p)}:`, err && err.stack ? err.stack : err);
      }
    }
    // 6 Dec 2026: delivery shares carried overnight leave Kite's positions for its HOLDINGS the next morning — they are still
    // held, so their GTT stays (it was deleted as if the shares had been sold). Read once a look, only when needed.
    /** @type {HoldingRows | null | undefined} */ let holdings;
    const holdingOf = async (/** @type {Tracker} */ tr) => {
      if (holdings === undefined) {
        try {
          holdings = await this.trading.holdings();
        } catch (_) {
          holdings = null;
        }
      }
      return holdings ? heldOf(holdings, tr) : null;
    };
    for (const tr of [...this.trackers.values()]) {
      if (seen.has(tr.key)) continue;
      try {
        const row = net.find((/** @type {CopyNetRow} */ p) => keyOf(p) === tr.key) || null;
        if (tr.product === "CNC" && !row && (tr.exchange === "NSE" || tr.exchange === "BSE")) {
          const h = await holdingOf(tr);
          if (h === null) continue; // the holdings could not be read: nothing is decided blind
          if (h.qty > 0) {
            await this._keepHolding(tr, env, h);
            continue;
          }
        }
        await this._gone(tr, env, row);
      } catch (err) {
        this.log.error(`[risk guardian] ${tr.key}:`, err && err.stack ? err.stack : err);
      }
    }
    // 6 Dec 2026: positions remembered from before a restart that are no longer open — their stops and GTTs are withdrawn and
    // the note is dropped (left in place, it was laid over an unrelated later trade in the same stock)
    if (s.mode === "paper" || (sends(s.mode) && leased)) {
      try {
        await this._forgetSaved(env, seen, net, holdingOf);
      } catch (err) {
        this.log.error("[risk guardian] the remembered positions:", err && err.stack ? err.stack : err);
      }
    }
    // the Kill Switch or a mode change came while this look was running: nothing more of it is acted on or written down
    if (epoch !== this._epoch || this._halt) return;
    // the day's money comes after the stops: a new position is protected before anything else is read
    // "trail" looks after stops alone: the day's floor, loss limit and target lock nothing and say nothing there
    if (s.mode !== "trail") {
      const fresh = await this._money(now, net, s);
      if (fresh) await this._lockDay(fresh, env);
    }
    this._leftNow(orders);
    if (leased) this._persist(now);
    this._changed();
  }

  /** Out of Live while standing by: the standby note goes quietly (nothing is sent outside Live anyway). */
  _standbyQuiet() {
    if (this._standbyAlert) this.alerts = this.alerts.filter((a) => a !== this._standbyAlert);
    this._standby = null;
    this._standbyAlert = null;
  }

  /**
   * 6 Dec 2026: delivery shares carried into HOLDINGS keep their tracker and their GTT. A GTT of ours larger than what is held
   * now (some were sold) is cut to it, at its own trigger and price — it is never loosened, never removed while shares remain.
   */
  async _keepHolding(/** @type {Tracker} */ tr, /** @type {Env} */ env, /** @type {HeldOfOut} */ h) {
    const { now } = env;
    if (!tr.holding) this._audit("holding", { key: tr.key, symbol: tr.symbol, quantity: h.qty, gtt: tr.gmem.gtt, why: "the delivery position moved to the holdings overnight: the shares are still held, so their GTT stays" });
    tr.holding = { qty: h.qty, at: now };
    tr.seenAt = tr.seenAt || now;
    const cover = { qty: h.qty, covered: 0, stop: tr.state ? tr.state.stop : null, by: "none" };
    if (env.mode !== "live") {
      tr.cover = cover;
      return;
    }
    if (env.gtts === null) return; // the GTT list could not be read: nothing is touched blind
    const g = tr.gmem.gtt ? (env.gtts || []).find((x) => x.id === tr.gmem.gtt && x.status === "active") : null;
    if (!g) {
      tr.cover = cover;
      return;
    }
    tr.cover = { ...cover, covered: Math.min(h.qty, g.quantity), stop: g.trigger, by: "ours" };
    if (g.quantity > h.qty && env.leased) {
      const a = { kind: "gtt-modify", id: g.id, side: g.side, quantity: h.qty, trigger: g.trigger, price: g.price, why: "fewer shares are held than its GTT would sell: the GTT is cut to what is held" };
      const r = await this._do(tr, a, env);
      if (r.ok) {
        tr.gmem.sentAt = now;
        tr.cover = { ...tr.cover, covered: h.qty };
      }
    }
  }

  /**
   * 6 Dec 2026: what was remembered from before a restart and is no longer open. Delivery shares now in the holdings are looked
   * after again; for everything else the stops and the GTT the engine had placed are withdrawn and the note is dropped.
   */
  async _forgetSaved(/** @type {Env} */ env, /** @type {Set<string>} */ seen, /** @type {CopyNetRow[]} */ net, /** @type {(tr: Tracker) => Promise<HeldOfOut | null>} */ holdingOf) {
    if (!this._saved || !this._saved.size) return;
    const day = M.istDay(env.now);
    for (const [key, saved] of [...this._saved.entries()]) {
      if (seen.has(key) || this.trackers.has(key)) {
        this._saved.delete(key);
        continue;
      }
      if (!saved || !saved.side) {
        this._saved.delete(key);
        continue;
      }
      const tr = this._fromSaved(key, saved, env.now);
      if (env.mode === "trail" && !TRAILS(tr)) {
        this._saved.delete(key); // a holding or a contract Live looked after: what rests there was listed for the owner when Live ended
        continue;
      }
      if (tr.product === "CNC" && (tr.exchange === "NSE" || tr.exchange === "BSE") && !net.some((p) => keyOf(p) === key)) {
        const h = await holdingOf(tr);
        if (h === null) continue; // the holdings could not be read: decided on a later look
        if (h.qty > 0) {
          this._saved.delete(key);
          tr.qty = h.qty;
          this.trackers.set(key, tr);
          await this._keepHolding(tr, env, h);
          continue;
        }
      }
      tr.noRecord = saved.day !== day; // a trade of an earlier day is not written down as closed today
      const nothing = !(tr.gmem && tr.gmem.gtt) && !(tr.mem && tr.mem.ours && tr.mem.ours.length);
      if (nothing) {
        this._saved.delete(key);
        continue;
      }
      await this._gone(tr, env, net.find((p) => keyOf(p) === key) || null);
      if (!this.trackers.has(key)) {
        this._saved.delete(key);
        this._audit("forgotten", { key, symbol: tr.symbol, day: saved.day || null, why: "remembered from before a restart but no longer open: what the engine had placed for it was withdrawn and the note dropped" });
      }
    }
  }

  /** A tracker rebuilt from a saved note alone (no position row).
   *  @returns {Tracker} */
  _fromSaved(/** @type {string} */ key, /** @type {ReadTracker} */ saved, /** @type {number} */ now) {
    const parts = String(key).split(":");
    const exchange = parts[0];
    const product = parts[parts.length - 1];
    const symbol = parts.slice(1, -1).join(":");
    const day = M.istDay(now);
    const qty = saved.state && saved.state.qty > 0 ? saved.state.qty : 0;
    const entry = saved.state && M.num(saved.state.entry) ? saved.state.entry : 0;
    return { key, exchange, symbol, product, side: saved.side, qty, multiplier: 1, entry, entryAt: saved.entryAt || now, seenAt: saved.seenAt || now, tag: saved.day === day && saved.tag ? saved.tag : V.tagFor(key, day), state: saved.state || null, mem: { ...PL.newMemory(), ...(saved.mem || {}) }, gmem: { gtt: null, sentAt: 0, unprotectedSince: null, failures: 0, retryAt: 0, ...(saved.gmem || {}) }, cover: null, sized: Boolean(saved.sized), closing: null, last: entry, shadows: saved.shadows || null, paper: { seq: 0, orders: [], over: {}, gtt: null, qty, fills: [], outAt: null, ...(saved.paper || {}) }, recovered: true, mfePeak: M.num(saved.mfePeak) ? saved.mfePeak : entry, slice: saved.slice || 0, exitAt: 0, hitSince: null };
  }

  /* ------------------------------------------------------- one open position */

  _newTracker(/** @type {CopyNetRow} */ p, /** @type {number} */ now) {
    const key = keyOf(p);
    const day = M.istDay(now);
    const saved = this._saved && this._saved.get(key);
    const side = p.quantity > 0 ? "long" : "short";
    const qty = Math.abs(p.quantity);
    /** @type {Tracker} */ const tr = { key, exchange: p.exchange, symbol: p.symbol, product: p.product, side, qty, multiplier: p.multiplier > 0 ? p.multiplier : 1, entry: p.average, entryAt: now, seenAt: now, tag: V.tagFor(key, day), state: null, mem: PL.newMemory(), gmem: { gtt: null, sentAt: 0, unprotectedSince: null, failures: 0, retryAt: 0 }, cover: null, sized: false, closing: null, last: p.last, shadows: null, paper: { seq: 0, orders: [], over: {}, gtt: null, qty, fills: [], outAt: null }, recovered: false, mfePeak: p.average, slice: 0, exitAt: 0, hitSince: null };
    // 6 Dec 2026 (in-depth review): a saved trail is the SAME trade only if it is today's (or one that carries over), at the
    // same entry and the same size. A note left from a trade that closed while the server was down was laid over a new trade
    // in the same stock — its stop stood above the new price and the new position was sold at once.
    const tol = Math.max(0.01, Math.abs(p.average) * 0.0001);
    const same = saved && !saved.wish && saved.state && (saved.day === day || V.carries(p.product)) && M.num(saved.state.entry) && Math.abs(saved.state.entry - p.average) <= tol && saved.state.qty === qty;
    if (saved && !saved.wish && saved.side === side && saved.state && !same) {
      this._audit("not-restored", { key, symbol: p.symbol, saved: { day: saved.day || null, entry: saved.state.entry, qty: saved.state.qty }, now: { entry: p.average, qty }, why: "the remembered trail belongs to another trade (another day, entry or size): a fresh trail starts from this position" });
      // the GTT the engine placed is still known as its own (it is never loosened from here, and goes when the position does)
      if (saved.gmem && saved.gmem.gtt) tr.gmem = { ...tr.gmem, gtt: saved.gmem.gtt, sentAt: saved.gmem.sentAt || 0 };
      if (saved.day === day && saved.mem && saved.mem.mods) tr.mem.mods = { ...saved.mem.mods };
    }
    if (saved && saved.side === side && saved.state && same) {
      // after a restart: the trail picks up where it stood (its stop, its stage, what it had learned about the orders)
      Object.assign(tr, { entryAt: saved.entryAt || now, seenAt: saved.seenAt || now, state: { ...saved.state, qty }, mem: { ...PL.newMemory(), ...(saved.mem || {}) }, gmem: { ...tr.gmem, ...(saved.gmem || {}) }, sized: Boolean(saved.sized), shadows: saved.shadows || null, mfePeak: M.num(saved.mfePeak) ? saved.mfePeak : p.average, recovered: true, slice: saved.slice || 0 });
      if (saved.paper && this.settings().mode === "paper") tr.paper = { ...tr.paper, ...saved.paper };
      if (saved.day === day && saved.tag) tr.tag = saved.tag;
      // a cut sent just before the restart may still be rejected: it is known as ours, and due again then
      if (saved.day === day) Object.assign(tr, { exitIds: saved.exitIds || [], exitHow: saved.exitHow || {}, bookDue: saved.bookDue || null });
    }
    // the owner's word about this position's stop outlives a restart, also when shares were added or sold meanwhile; not when it was closed
    const outNow = side === "long" ? p.sellQty : p.buyQty;
    const over = saved && !same && M.num(outNow) && M.num(saved.outSeen) && saved.state && outNow - saved.outSeen >= saved.state.qty;
    if (saved && saved.side === side && saved.day === day && !over) Object.assign(tr, { waived: saved.waived || null, forgiven: saved.forgiven || [] });
    if (this._saved) this._saved.delete(key);
    this.trackers.set(key, tr);
    return tr;
  }

  async _track(/** @type {CopyNetRow} */ p, /** @type {Env} */ env) {
    const { now, s } = env;
    const key = keyOf(p);
    const paper = env.mode === "paper";
    /** @type {Tracker | null | undefined} */ let tr = this.trackers.get(key);
    const side = p.quantity > 0 ? "long" : "short";
    // 6 Dec 2026 (in-depth review): orders cancelled earlier in this look still show in the book read at its start
    if (env.cancelled && env.cancelled.size) env = { ...env, orders: env.orders.filter((o) => !env.cancelled.has(String(o.id))) };
    // 6 Dec 2026: Zerodha's positions can lag a moment behind a fill the order book already shows (a stop that has just filled
    // while the position still reads as held). Nothing is decided on such a row — an exit sent on it opened a reverse position.
    if (!paper) {
      const lag = lagOf(p, env.orders);
      if (lag) {
        if (tr) {
          if (!tr.lagging) tr.lagging = now;
          if (now - tr.lagging >= LAG_ALERT_MS) this._say(tr, { level: "danger", title: `${p.symbol}: Zerodha's positions and order book disagree`, text: `The order book shows ${lag.buy} bought and ${lag.sell} sold today; the position shows ${lag.shownBuy} and ${lag.shownSell}. Nothing is sent for this position until the two agree. Check it in Kite.`, key: "lagging" });
        }
        this._audit("lagging", { key, symbol: p.symbol, ...lag, why: "the position row is behind the fills in the order book: this look waits for it" });
        return;
      }
      if (tr && tr.lagging) tr.lagging = null;
    }
    if (tr && tr.side !== side) {
      this._say(tr, { level: "danger", title: `${p.symbol}: the position has REVERSED`, text: `It was ${tr.side} and is now ${side} ${Math.abs(p.quantity)}. Two closing orders may both have filled. The new position is being protected like any other; check it in Kite.`, key: "reversed", force: true });
      this._audit("reversed", { key, symbol: p.symbol, from: tr.side, to: side, quantity: Math.abs(p.quantity), why: "the position changed sides" });
      // 6 Dec 2026 (in-depth review): the old side's stops are withdrawn FIRST — they now face the wrong way, and if one fired it
      // would enlarge the new position (a SELL stop left under a short sells more). The old trade is recorded on the way.
      await this._gone(tr, env, p);
      if (this.trackers.has(key)) return; // a stop could not be withdrawn yet: tried again on the next look, nothing new meanwhile
      if (env.cancelled && env.cancelled.size) env = { ...env, orders: env.orders.filter((o) => !env.cancelled.has(String(o.id))) };
      this.feeds.forget(key);
      this.trackers.delete(key);
      tr = null;
    }
    // closed in full and opened again between two looks, on the same side: everything held at the last look has been
    // sold (or bought back) since, so what is held now is a NEW trade. The old trail is closed out (its stop withdrawn,
    // the trade recorded) and a fresh one starts from the new entry — an inherited stop could stand on the wrong side
    // of the price and close a position taken a moment ago.
    const outNow = side === "long" ? p.sellQty : p.buyQty;
    if (tr && tr.qty > 0 && M.num(outNow) && M.num(tr.outSeen) && outNow - tr.outSeen >= tr.qty) {
      this._audit("reopened", { key, symbol: p.symbol, from: tr.qty, to: Math.abs(p.quantity), why: "the position was closed in full and opened again between two looks: the old trail ends here and a new one starts from the new entry" });
      await this._gone(tr, env, p);
      if (this.trackers.has(key)) return; // its old stop could not be withdrawn yet: tried again on the next look
      if (env.cancelled && env.cancelled.size) env = { ...env, orders: env.orders.filter((o) => !env.cancelled.has(String(o.id))) };
      tr = null;
    }
    const isNew = !tr;
    if (!tr) tr = this._newTracker(p, now);
    if (M.num(outNow)) tr.outSeen = outNow;
    const qty = Math.abs(p.quantity);
    const feed = await this.feeds.read({ key, exchange: p.exchange, symbol: p.symbol, product: p.product, quantity: p.quantity, average: p.average, last: p.last, readAt: now, entryAt: tr.entryAt });
    tr.last = /** @type {number} */ (feed.last);
    tr.feed = { stale: feed.stale, age: Number.isFinite(feed.age) ? feed.age : null, tick: feed.tick, tickFrom: feed.tickFrom, lot: feed.lot, kind: feed.kind, source: feed.source, bid: feed.bid, ask: feed.ask, squareOffAt: feed.squareOffAt, minutesLeft: feed.minutesLeft, lowerCircuit: feed.lowerCircuit, upperCircuit: feed.upperCircuit };
    const pf = this.paramsFor(p);
    tr.params = pf.params;
    tr.paramsFrom = pf.from;
    tr.calibrated = pf.cal ? { accepted: pf.accepted, at: pf.cal.at || null, reasons: pf.cal.verdict ? pf.cal.verdict.reasons || [] : [], trades: pf.cal.oos && pf.cal.oos.adaptive ? pf.cal.oos.adaptive.n : null } : null;
    tr.profile = feed.profile ? { quality: feed.profile.quality, sessions: feed.profile.sessions || null, asOf: feed.profile.asOf || null, pullbacks: feed.profile.noise && feed.profile.noise.all ? feed.profile.noise.all.n : null } : { quality: "none", sessions: null, asOf: null, pullbacks: null };
    if (!feed.ok) {
      tr.cover = { qty, covered: 0, stop: null, by: "none" };
      this._say(tr, { level: "danger", title: `${p.symbol}: no price`, text: "Zerodha gave no price for this position, so no stop level can be worked out. Protect it in Kite.", key: "no-price" });
      return;
    }
    const cost = this._costPerShare(p, qty, p.average);
    const only = env.mode === "trail"; // trailing stops and nothing else
    const extra = { costPerShare: cost, fallbackPct: s.engine.fallbackPct, tightenAll: !only && this.dayRec && this.dayRec.tighten ? s.limits.targetTighten : null };
    const ctx = feed.ctx(side, extra);

    // the position's size changed (a partial fill, an add, a partial exit): the trail carries on with the new size
    if (!isNew && qty !== tr.qty) {
      const delta = qty - tr.qty;
      this._audit("size", { key, symbol: p.symbol, from: tr.qty, to: qty, why: delta > 0 ? "the position grew (another fill)" : "the position was reduced" });
      tr.paper.qty = Math.max(0, tr.paper.qty + delta);
      tr.qty = qty;
      if (tr.state) {
        tr.state.qty = qty;
        if (delta > 0) tr.state.entry = p.average;
      }
      if (delta > 0) tr.sized = false;
      tr.cutFails = 0;
    }
    tr.entry = p.average;

    if (!tr.state) {
      tr.state = T.start({ side, entry: p.average, qty, entryAt: tr.entryAt }, ctx, tr.params);
      // seen for the first time with the price already past the stop it would have begun with (opened in Kite a while ago, or this was
      // switched on late): in "trail" the stop begins behind the price of now. Closing it at first sight is not what was asked for
      if (only && !tr.recovered && T.hit(tr.state, /** @type {number} */ (feed.last))) tr.state = T.startLate(tr.state, ctx, tr.params);
      // an order of ours already resting (a restart with no saved state): its level is the stop reached so far
      // 6 Dec 2026 (in-depth review): only a stop on the CLOSING side, resting on the protective side of the price, is a level
      // reached so far — a stop of ours left from before the position reversed lay above the price and closed it at once
      const closing = side === "long" ? "SELL" : "BUY";
      const mine = env.orders.filter((o) => o.tag === tr.tag && PL.isStop(o) && PL.LIVE.has(o.status) && o.symbol === p.symbol && o.product === p.product && o.side === closing && (!(Number(feed.last) > 0) || (side === "long" ? o.trigger < Number(feed.last) : o.trigger > Number(feed.last))));
      for (const o of mine) if (better(side, o.trigger, tr.state.stop)) tr.state.stop = o.trigger;
      this._audit("watch", { key, symbol: p.symbol, side, quantity: qty, entry: p.average, stop: tr.state.stop, distance: M.round2(Math.abs(p.average - tr.state.stop)), reason: tr.state.reason, profile: tr.profile.quality, params: tr.paramsFrom, tick: feed.tick, why: tr.recovered ? "picked up again after a restart" : mine.length ? "found with its stop already resting: adopted" : "a new position was seen" });
      tr.shadows = this._newShadows(p, tr, ctx);
      // 8 Dec 2026 (additive): the Trading switch is ON but the engine is in Paper — the owner expected a real stop the moment
      // the order filled and saw none. Said once per new position: nothing protects it at Zerodha until Live or a stop in Kite.
      if (env.mode === "paper" && this._tradingOn && !tr.recovered && !env.orders.some((o) => PL.isStop(o) && PL.LIVE.has(o.status) && o.symbol === p.symbol && o.product === p.product && o.side === closing)) {
        this._say(tr, { level: "warn", title: `${p.symbol}: no stop at Zerodha`, text: `The Trading switch is ON, but the Risk Guardian is in Paper: its stop at ${M.round2(tr.state.stop)} is worked out and recorded only, nothing is sent. Place a stop in Kite yourself, or switch the Risk Guardian to Live on the Positions page (owner, typed ${LIVE_WORDS}).`, key: "paper-unprotected" });
      }
    } else if (!feed.stale) {
      const before = tr.state.stop;
      tr.state = T.step(tr.state, ctx, tr.params);
      if (tr.state.stop !== before) this._audit("trail", { key, symbol: p.symbol, from: before, to: tr.state.stop, stage: tr.state.stage, gainR: M.round2(/** @type {number} */ (tr.state.gainR)), last: feed.last, reason: tr.state.reason, why: "the trail's level moved (the order follows when the step is worth one)" });
      this._stepShadows(tr, ctx, /** @type {number} */ (feed.last), now);
    } else {
      tr.state = { ...tr.state, stale: true, held: true };
    }
    if (better(side, tr.state.peak, tr.mfePeak)) tr.mfePeak = tr.state.peak;
    if (!feed.stale) tr.mfePeak = better(side, /** @type {number} */ (feed.last), tr.mfePeak) ? /** @type {number} */ (feed.last) : tr.mfePeak;

    // paper: the pretend stop fires when the price reaches it
    if (paper && !feed.stale) {
      for (const o of tr.paper.orders.filter((/** @type {PaperOrder} */ x) => x.status === "TRIGGER PENDING" && x.pending > 0)) {
        if (o.side === "SELL" ? Number(feed.last) <= o.trigger : Number(feed.last) >= o.trigger) {
          const px = o.side === "SELL" ? Math.min(o.trigger, /** @type {number} */ (feed.last)) : Math.max(o.trigger, /** @type {number} */ (feed.last));
          const q = Math.min(o.pending, tr.paper.qty);
          Object.assign(o, { status: "COMPLETE", filled: o.filled + o.pending, pending: 0 });
          this._paperFill(tr, q, px, "stop", now, "the paper stop was reached");
          this._audit("stop-hit", { key, symbol: p.symbol, quantity: q, price: px, stop: o.trigger, last: feed.last, paper: true, would: true, why: "the price reached the paper stop: the position would have been closed here" });
          this._say(tr, { level: "warn", title: `${p.symbol}: the paper stop was reached`, text: `The stop at ${rs(o.trigger)} would have closed ${q} at about ${rs(px)}. Nothing was sent (Paper).`, key: "paper-hit", force: true });
        }
      }
    }
    if (!paper) this._lateRefusals(tr, env, now);
    if (!paper) this._ownerCancelled(tr, env.orders.filter((o) => o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product), now);
    if (only && !tr.waived) this._ownStop(tr, env.orders);
    // guarded again with none of its exits at work: that spell is over, and the next exit is told with its own reason (1 Jan 2027)
    if (!paper && tr.exitWhy && tr.cover && tr.cover.by !== "closing" && tr.cover.covered >= qty && now - (tr.exitAt || 0) > 5000 && !(tr.exitIds || []).some((id) => env.orders.some((o) => String(o.id) === id && PL.LIVE.has(o.status)))) Object.assign(tr, { exitWhy: "", exitIds: [], exitHow: {} });
    const held = paper ? tr.paper.qty : qty;
    const pos = { exchange: p.exchange, symbol: p.symbol, product: p.product, quantity: side === "long" ? held : -held };
    if (paper && held === 0) {
      tr.cover = { qty: 0, covered: 0, stop: tr.state.stop, by: "none" };
      return; // the paper position is out; the record is written when the real one closes
    }

    // "trail" never closes a position because a stop was refused: it goes on trying, says so, and closes only when the price passes the stop
    const cfg = { unprotectedSecs: only ? Infinity : s.engine.unprotectedSecs, moveAll: only, stuckSecs: s.engine.stuckSecs, minImproveTicks: s.engine.minImproveTicks, minImprovePct: s.engine.minImprovePct, minGapMs: s.engine.minGapSecs * 1000, tick: feed.tick, slice: tr.slice, queued: (/** @type {{ side: string, type: string, price?: number }} */ o) => this._queued(/** @type {Tracker} */ (tr), o) };
    /** @type {Act[]} */ const actions = [];
    const through = !feed.stale && T.hit(tr.state, /** @type {number} */ (feed.last));
    if (through && tr.hitSince === null) tr.hitSince = now;
    if (!through) tr.hitSince = null;
    const carry = V.carries(p.product);
    const mineOrders = (paper ? this._overlay(tr, env.orders) : env.orders).filter((o) => o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product);

    // 6 Dec 2026: an exit the Exit Guard is working for this position (exitInProgress). Its order is not this engine's to cancel,
    // change or take for a stop that fired and did not fill; what it will sell is left out of the size of any stop of ours.
    const hand = this._handFor(key, now);
    let handPending = 0;
    if (hand) {
      let unseen = !hand.ids.size; // its order is about to be sent: nothing is changed until it can be seen
      for (const id of hand.ids) {
        const o = mineOrders.find((x) => String(x.id) === id);
        if (!o) {
          unseen = true;
          continue;
        }
        if (tr.mem.triggeredAt && tr.mem.triggeredAt[o.id] !== undefined) {
          tr.mem = { ...tr.mem, triggeredAt: { ...tr.mem.triggeredAt } };
          delete tr.mem.triggeredAt[o.id];
        }
        if (PL.LIVE.has(o.status)) handPending += PL.pendingOf(o);
      }
      tr.handover = { by: hand.by, until: hand.until, ids: [...hand.ids], pending: handPending };
      if (unseen) return;
    } else if (tr.handover) tr.handover = null;

    // the square-off time, the day's lock or the kill switch: this position is being closed
    if (!only && !tr.closing && p.product === "MIS" && this._marketHours(now) && now >= feed.squareOffAt - s.engine.squareOffLeadMin * 60000 && now < feed.squareOffAt + 30 * 60000) {
      tr.closing = { how: "square-off", why: `the engine's own square-off, ${s.engine.squareOffLeadMin} minutes before Zerodha's (which costs ₹50 + GST an order)` };
    }
    // a locked day stays locked: a position still open, or opened after the lock (from Kite's own app, say), is closed
    if (!only && !tr.closing && this.dayRec && this.dayRec.lock && this.dayRec.day === M.istDay(now)) {
      tr.closing = { how: "lock", why: this._lockWhy || "the day is locked" };
      // opened after the lock: the owner is told why a position taken a moment ago is being closed
      if (tr.seenAt >= this.dayRec.lock.at) this._say(tr, { level: "danger", title: `${p.symbol}: opened on a locked day`, text: `The day is locked. ${paper ? "In Live this position would now be closed. Paper: nothing was sent." : "This position is being closed."} New entries stay blocked until the next session.`, key: "lock-entry", force: true });
    }
    if (tr.closing) {
      await this._close(tr, pos, mineOrders, env);
      return;
    }

    // the trail says a booking is due at one look only: kept here until it has gone out (1 Jan 2027: one refusal, and it was never tried again)
    if (tr.state.book) tr.bookDue = tr.state.book;
    if (tr.bookDue && (held < 2 || (tr.book && held < tr.book.held))) {
      // it went out after all (an answer that never came), or the owner took some off
      tr.bookDue = null;
      tr.book = null;
    }
    // the size against the per-trade risk limit: the size gives way, never the stop (not while an exit is handed over)
    const cutNow = now >= (tr.cutAt || 0); // between two tries the stop is looked after as usual
    if (!only && !hand && cutNow && !tr.sized && !tr.state.fallback && this._capital > 0 && tr.cover && tr.cover.covered >= held) {
      const maxRisk = (this._capital * pf.riskPct) / 100;
      const allowed = T.sizeFor({ entry: p.average, stop: /** @type {number} */ (tr.state.initialStop), maxRisk: maxRisk / tr.multiplier, costPerShare: cost, lot: feed.lot });
      tr.risk = { maxRisk: M.round2(maxRisk), allowed, pct: pf.riskPct };
      if (held > allowed) {
        const cut = held - allowed;
        const text = `${held} ${p.symbol} risk about ${rs((Math.abs(p.average - /** @type {number} */ (tr.state.initialStop)) + cost) * held * tr.multiplier)} at the adaptive stop; the limit is ${rs(maxRisk)} (${pf.riskPct}% of capital), which allows ${allowed}.`;
        if (s.engine.oversize === "reduce") actions.push({ kind: "exit", quantity: cut, how: "resize", why: `larger than the risk limit allows at the adaptive stop: reduced by ${cut}. The stop is not pulled in to fit.` });
        if (!tr.cutFails) this._say(tr, { level: "warn", title: `${p.symbol}: larger than the risk limit allows`, text: `${text} ${s.engine.oversize === "reduce" ? (paper ? `It would be reduced by ${cut} (Paper: nothing sent).` : `It is being reduced by ${cut}.`) : "Reduce it yourself, or raise the limit (the setting is on ‘alert only’)."}`, key: "oversize", force: true });
      }
      if (!actions.length) tr.sized = true; // else once the cut has gone out (1 Jan 2027: one refusal, and the position stayed five times the limit all day)
    }
    if (!only && !hand && cutNow && tr.bookDue && !actions.length) {
      if (!tr.book) tr.book = { held };
      actions.push({ kind: "exit", quantity: Math.min(tr.bookDue.qty, held - 1), how: "book", why: `partial booking at +${tr.params.bookAt}R: ${tr.bookDue.qty} booked, the rest trailed` });
    }

    if (!actions.length) {
      let res;
      // 6 Dec 2026: during a hand-over the planner sees the position less what the handed-over exit will sell, and not that order
      let heldEff = hand ? Math.max(0, held - handPending) : held;
      let planOrders = hand ? mineOrders.filter((o) => !hand.ids.has(String(o.id))) : mineOrders;
      const waived = Boolean(tr.waived) && !carry;
      const resting = waived ? planOrders.filter((o) => PL.LIVE.has(o.status) && PL.isStop(o) && o.side === (side === "long" ? "SELL" : "BUY") && PL.pendingOf(o) > 0) : [];
      if (waived) {
        // the owner cancelled a stop here: only what of ours still rests is looked after (moved closer, cut when shares are sold), and the
        // planner sees no more shares than it guards, so nothing is placed, enlarged or closed for the rest. Theirs are left as they stand
        planOrders = resting.filter((o) => tr.mem.ours.includes(String(o.id)) || o.tag === tr.tag);
        heldEff = Math.min(heldEff, planOrders.reduce((n, o) => n + PL.pendingOf(o), 0));
      }
      const posEff = hand || waived ? { ...pos, quantity: side === "long" ? heldEff : -heldEff } : pos;
      // 6 Dec 2026: a place or a GTT whose answer never came may have landed — it is looked for before anything is sent again
      if (carry && tr.gmem.unsure && !paper) {
        const u = tr.gmem.unsure;
        if (env.gtts === null) return;
        const taken = new Set([...this.trackers.values()].filter((t) => t !== tr && t.gmem && t.gmem.gtt).map((t) => t.gmem.gtt));
        const g = (env.gtts || []).find((x) => x.status === "active" && !taken.has(x.id) && x.exchange === p.exchange && x.symbol === p.symbol && x.side === u.side && x.quantity === u.quantity && Math.abs(x.trigger - u.trigger) < 0.011);
        if (g) {
          tr.gmem = { ...tr.gmem, gtt: g.id, unsure: null, failures: 0, retryAt: 0, sentAt: now };
          this._audit("gtt-found", { key, symbol: p.symbol, id: g.id, why: "the GTT whose answer never came was found at Zerodha: it is this position's, and none is placed again" });
          this._persist(now, true);
        } else if (now < u.clearAt) return;
        else tr.gmem = { ...tr.gmem, unsure: null };
      }
      if (hand && heldEff === 0 && !carry) {
        // everything held is being sold by the handed-over exit: no stop of ours stays beside it (both filling would reverse it)
        const closeSide = side === "long" ? "SELL" : "BUY";
        const extra = planOrders.filter((o) => PL.LIVE.has(o.status) && o.status === "TRIGGER PENDING" && PL.isStop(o) && o.side === closeSide && PL.pendingOf(o) > 0 && (tr.mem.ours.includes(o.id) || o.tag === tr.tag));
        res = { actions: extra.map((o) => ({ kind: "cancel", id: o.id, variety: o.variety || "regular", why: "an exit handed over by the Exit Guard sells all that is held: the stop beside it is withdrawn" })), mem: tr.mem, cover: { qty: 0, covered: 0, stop: tr.state.stop, by: "none" } };
      } else if (carry) {
        const want = through ? null : V.gttOrder(pos, tr.state.stop, /** @type {number} */ (feed.last), { tick: feed.tick, gttBufferPct: s.engine.gttBufferPct, optionBufferPct: s.engine.optionBufferPct });
        const gtts = paper ? (tr.paper.gtt ? [tr.paper.gtt] : []) : env.gtts;
        if (gtts === null) return; // the GTT list could not be read: nothing is touched blind
        res = PL.planGtt({ pos: posEff, gtts, want, mem: tr.gmem, cfg, now });
        tr.gmem = res.mem;
        tr.want = want ? { kind: "GTT", trigger: want.trigger, price: want.price, why: want.why, ok: want.ok } : null;
      } else {
        const order = V.stopOrder(pos, tr.state.stop, { tick: feed.tick, limitBufferPct: s.engine.limitBufferPct, optionBufferPct: s.engine.optionBufferPct, upperCircuit: feed.upperCircuit, lowerCircuit: feed.lowerCircuit });
        // a stop cannot rest on the wrong side of the price, and it is never moved on a stale one
        const want = through || feed.stale ? null : order;
        res = PL.plan({ pos: posEff, orders: planOrders, want: want || (feed.stale ? order : null), mem: tr.mem, tag: tr.tag, cfg: feed.stale ? { ...cfg, minImproveTicks: 1e9 } : cfg, now });
        // the stop DrishtiAI itself is about to send for this entry comes first: it is the one the trade was planned with
        if (only && res.actions.some((a) => a.kind === "place") && this._ownComing(tr, p, now)) res = { ...res, actions: res.actions.filter((a) => a.kind !== "place") };
        tr.mem = res.mem;
        tr.want = { kind: order.type, trigger: order.trigger, price: order.price, why: order.why, ok: true };
      }
      tr.cover = hand ? { ...res.cover, qty: held, covered: Math.min(held, res.cover.covered + handPending), by: res.cover.by === "none" ? "exit" : res.cover.by } : res.cover;
      const uncovered = heldEff - res.cover.covered;
      if (waived && !hand) tr.cover = { qty: held, covered: Math.min(held, resting.reduce((n, o) => n + PL.pendingOf(o), 0)), stop: resting.length ? resting[0].trigger : null, by: planOrders.length ? "ours" : resting.length ? "yours" : "none" };
      if (through && uncovered > 0) {
        const closeSide = side === "long" ? "SELL" : "BUY";
        // a stop of ours that has fired and is working: the planner gives it its few seconds, then withdraws it and closes.
        // 6 Dec 2026: a cancel of a stop on the wrong side (left from before a reversal) is not a stop that fired.
        const fired = res.actions.some((/** @type {Act} */ a) => a.kind === "exit" || (a.kind === "cancel" && !a.wrongSide));
        const working = mineOrders.some((o) => PL.LIVE.has(o.status) && PL.pendingOf(o) > 0 && o.side === closeSide && o.variety !== "paper" && !(o.status === "TRIGGER PENDING" && PL.isStop(o)) && !this._restsAway(tr, o));
        const waited = now - Number(tr.hitSince) >= s.engine.stuckSecs * 1000;
        if (fired) actions.push(...res.actions);
        // otherwise the price is past the stop and nothing at the broker stands in the way (a gap, a late start, a GTT that
        // could not be placed): there is no order to wait for
        else if (working ? waited : !carry || waited) actions.push({ kind: "exit", quantity: uncovered, how: "through", critical: true, why: `the price (${rs(/** @type {number} */ (feed.last))}) is already through the stop (${rs(tr.state.stop)}) and no stop order stands: closing` });
        // the wrong-side stops are withdrawn all the same (after the exit, which must not wait for them)
        if (!fired) actions.push(...res.actions.filter((/** @type {Act} */ a) => a.kind === "cancel" && a.wrongSide));
      } else actions.push(...res.actions);
    }
    await this._run(tr, pos, actions, mineOrders, env);
  }

  /**
   * "trail": the stop that came with the trade (the ticket's, Chat Trade's, the sniper's, or one the owner placed in Kite) is the one it
   * was planned with. It is the first stop, as it stands, until the trade is one risk in front; from there on it is trailed like any other.
   */
  _ownStop(/** @type {Tracker} */ tr, /** @type {CopyRow[]} */ orders) {
    const st = tr.state;
    if (!st || !tr.params || Number(st.gainR) >= tr.params.beAt) return;
    const closing = tr.side === "long" ? "SELL" : "BUY";
    const rest = orders.filter((o) => o.exchange === tr.exchange && o.symbol === tr.symbol && o.product === tr.product && o.side === closing && o.status === "TRIGGER PENDING" && PL.isStop(o) && PL.pendingOf(o) > 0);
    const mine = rest.some((o) => o.tag === tr.tag || tr.mem.ours.includes(o.id));
    if (mine && !st.own) return;
    const at = [...new Set(rest.filter((o) => o.tag !== tr.tag && !tr.mem.ours.includes(o.id)).map((o) => o.trigger))];
    // nothing of the owner's rests: the stop named on DrishtiAI's own ticket, if there was one, before this engine has placed any
    const named = !rest.length && !st.own && !Object.keys(tr.mem.triggeredAt || {}).length && typeof this.trading.namedStop === "function" ? this.trading.namedStop(tr.key) : null;
    if (named && named.side === (tr.side === "long" ? "BUY" : "SELL")) at.push(named.stop);
    if (at.length !== 1 || at[0] === st.own) return;
    const next = T.withOwn(st, at[0]);
    if (next && named && T.hit(next, tr.last)) return; // the price is past it already: not a level to begin from
    if (!next) return; // it stands beyond the entry already, or on the wrong side: the trail's own level serves
    tr.state = next;
    this._audit("own-stop", { key: tr.key, symbol: tr.symbol, stop: at[0], why: "the stop that came with the trade is its first stop: it is trailed once the trade is one risk in front" });
  }

  /** Is a stop of DrishtiAI's own about to go for this position? It is waited for a few seconds, once. */
  _ownComing(/** @type {Tracker} */ tr, /** @type {CopyNetRow} */ p, /** @type {number} */ now) {
    let coming = false;
    try {
      coming = typeof this.trading.stopComing === "function" && this.trading.stopComing({ exchange: p.exchange, symbol: p.symbol, product: p.product });
    } catch (_) {
      coming = false;
    }
    if (!coming) {
      tr.ownSince = 0;
      return false;
    }
    if (!tr.ownSince) tr.ownSince = now;
    return now - tr.ownSince < OWN_WAIT_MS;
  }

  /**
   * The owner asked for it on 1 Jan 2027: what ran in Paper, or stood Off, becomes "trail", once. Live has the same stops and more, and stays.
   * Off was left alone at first, and the first trade after it had no stop ("you must ensure that … it must be placed"): an Off from before
   * the ask, also the one an old Kill Switch left behind, is no word about trailing stops. An Off chosen from here on is, and stays.
   */
  trailAsAsked() {
    const s = this.settings();
    if (s.asked === ASKED) return s;
    this._recover(this.now());
    this._settings = { ...s, asked: ASKED, mode: s.mode === "live" ? "live" : "trail" };
    this._saveSettings(BY);
    this._audit("mode", { from: s.mode, to: this._settings.mode, why: "the owner asked for a trailing stop on every open intraday position, Kite's own orders included" });
    if (s.mode === "paper") {
      this.trackers.clear();
      this._saved = new Map();
      this._persist(this.now(), true);
    }
    return this._settings;
  }

  /** The hand-over in force for one position (exitInProgress), or null. */
  _handFor(/** @type {string} */ key, /** @type {number} */ now) {
    const h = this._handover.get(key);
    if (!h) return null;
    if (!(now < h.until)) {
      this._handover.delete(key);
      return null;
    }
    return h;
  }

  /**
   * 1 Jan 2027: an order Zerodha accepts can be REJECTED a moment later (its risk checks, the exchange), and then no call fails. Such a stop
   * was placed again at every look, without a word and shown as standing; such an exit was sent again twice a second, each time with "closed
   * by the engine" on the phone. Both now count as the refusals they are: said with Zerodha's reason, and tried again with growing gaps.
   */
  _lateRefusals(/** @type {Tracker} */ tr, /** @type {Env} */ env, /** @type {number} */ now) {
    // never filled, and not by the owner's wish or DrishtiAI's own: rejected, or cancelled by the exchange itself ("out of the execution range")
    const ownDoing = (/** @type {CopyRow} */ o) => typeof this.trading.cancelledHere === "function" && this.trading.cancelledHere(String(o.id));
    const gone = (/** @type {string} */ id) => env.orders.find((o) => String(o.id) === String(id) && !(Number(o.filled) > 0) && (o.status === "REJECTED" || (o.status === "CANCELLED" && !ownDoing(o))));
    const said = (/** @type {CopyRow} */ o) => (o.message ? `${String(o.message).replace(/[.\s]+$/, "")}.` : "Zerodha gave no reason.");
    for (const id of tr.exitIds || []) {
      const o = gone(id);
      if (!o) continue;
      const how = (tr.exitHow || {})[id] || "";
      this._exitDone(tr, id);
      this._audit("exit-rejected", { key: tr.key, symbol: tr.symbol, id, status: o.status, tries: tr.exitFails, error: String(o.message || "") });
      if (how === "resize" || how === "book") {
        // a cut: due again, a little later each time; it never holds an exit back
        if (how === "resize") tr.sized = false;
        else tr.bookDue = { qty: (tr.bookDue ? tr.bookDue.qty : 0) + (Number(o.quantity) || 0) }; // what this order was for, not what its other slices sold
        this._cutFailed(tr, now);
        this._say(tr, { level: "warn", title: `${tr.symbol}: the reduction was ${o.status}`, text: `${said(o)} The position keeps its size for now and the reduction is tried again.`, key: "cut-refused" });
        continue;
      }
      this._exitFailed(tr, now);
      this._say(tr, { level: "danger", title: `${tr.symbol}: the exit was ${o.status}, still open`, text: `${said(o)} The position is still open and the exit is tried again. Close it in Kite.`, key: "exit-refused" });
    }
    const closing = tr.side === "long" ? "SELL" : "BUY";
    const rests = env.orders.some((o) => o.exchange === tr.exchange && o.symbol === tr.symbol && o.product === tr.product && o.side === closing && PL.isStop(o) && PL.LIVE.has(o.status) && PL.pendingOf(o) > 0);
    /** @type {CopyRow | null} */ let last = null;
    for (const id of tr.mem.ours) {
      const o = gone(id);
      if (!o || (o.status === "CANCELLED" && !byExchange(o))) continue; // cancelled with no such reason: the owner's wish (_ownerCancelled)
      // counted once, by being no longer ours: a list of those counted ran over after fifty, and no stop was ever placed again (1 Jan 2027)
      tr.mem = { ...tr.mem, ours: tr.mem.ours.filter((x) => x !== id) };
      last = o;
      this._audit("stop-rejected", { key: tr.key, symbol: tr.symbol, id, status: o.status, tries: (tr.mem.failures || 0) + 1, error: String(o.message || "") });
    }
    if (!last) return;
    tr.mem = PL.settle(tr.mem, { kind: "place" }, { ok: false, now }); // one try, in however many slices it went
    // a stop the exchange took away is put back in this same look, as it always was; only one that does not hold waits longer each time
    if (last.status === "CANCELLED" && tr.mem.failures === 1) tr.mem.retryAt = now;
    if (!tr.waived) this._say(tr, { level: tr.mem.failures >= 2 ? "danger" : "warn", title: `${tr.symbol}: the stop was ${last.status}`, text: `${said(last)} ${rests ? "Another stop order still rests at Zerodha." : "No stop rests at Zerodha for this position."} Attempt ${tr.mem.failures}; it is tried again, and this server watches the price itself. Check Kite.`, key: tr.mem.failures >= 2 ? "stop-refused-again" : "stop-refused" });
  }

  /** An exit order that is over, one way or the other. */
  _exitDone(/** @type {Tracker} */ tr, /** @type {string} */ id) {
    tr.exitIds = (tr.exitIds || []).filter((x) => x !== id);
    if (!tr.exitHow) return;
    tr.exitHow = { ...tr.exitHow };
    delete tr.exitHow[id];
  }

  /** An exit that did not go: the first tries follow at once, then the gaps grow (171 orders and as many messages in two minutes, 1 Jan 2027). */
  _exitFailed(/** @type {Tracker} */ tr, /** @type {number} */ now) {
    if (tr.exitFailAt === now) return; // one try, in however many slices it went
    tr.exitFailAt = now;
    tr.exitFails = now - (tr.exitRetryAt || 0) > 60000 ? 1 : (tr.exitFails || 0) + 1; // another exit, much later, starts afresh
    tr.exitRetryAt = now + (tr.exitFails > 20 ? 15000 : [0, 0, 1000, 2000, 5000][Math.min(tr.exitFails - 1, 4)]);
  }

  /**
   * Does this closing order already wait at the best price there is, the circuit limit itself? Nothing sent in its place can fill sooner; it
   * only goes to the end of the queue (docs/architecture/68). 1 Jan 2027: this engine withdrew the circuit guard's exit every few seconds.
   */
  _queued(/** @type {Tracker} */ tr, /** @type {{ side: string, type: string, price?: number }} */ o) {
    const f = tr.feed;
    if (!f) return false;
    const sell = o.side === "SELL";
    const limit = Number(sell ? f.lowerCircuit : f.upperCircuit);
    if (!(limit > 0)) return false;
    const half = (f.tick > 0 ? f.tick : 0.05) / 2;
    const at = (/** @type {number} */ x) => x > 0 && (sell ? x <= limit + half : x >= limit - half);
    return Number(o.price) > 0 ? at(Number(o.price)) : (o.type === "MARKET" || o.type === "SL-M") && at(Number(tr.last));
  }

  /** In Paper the planner sees the real order book as the engine WOULD have left it, plus the pretend orders. */
  _overlay(/** @type {Tracker} */ tr, /** @type {CopyRow[]} */ orders) {
    const over = tr.paper.over;
    const real = orders
      .filter((o) => !(over[o.id] && over[o.id].cancelled))
      .map((o) => (over[o.id] ? { ...o, ...(over[o.id].trigger !== undefined ? { trigger: over[o.id].trigger } : {}), ...(over[o.id].price !== undefined ? { price: /** @type {number} */ (over[o.id].price) } : {}), ...(over[o.id].quantity !== undefined ? { quantity: over[o.id].quantity, pending: Math.max(0, Number(over[o.id].quantity) - o.filled) } : {}) } : o));
    return real.concat(/** @type {CopyRow[]} */ (/** @type {unknown} */ (tr.paper.orders)));
  }

  /**
   * 1 Jan 2027, the owner: "if owner cancels any Trailing Stop Loss Order manually from any place either from DrishtiAI or Kite app … dont put
   * any further Trailing Stop Loss order again as this is understood that this has been done for a purpose". A stop that guarded this
   * position, seen CANCELLED, and not withdrawn by DrishtiAI itself: from there on nothing more is placed for the position, and it is not
   * closed by this engine at the stop either, until it is over or the owner asks for the trail again.
   */
  _ownerCancelled(/** @type {Tracker} */ tr, /** @type {CopyRow[]} */ orders, /** @type {number} */ now) {
    if (tr.waived) return;
    const known = new Set([...tr.mem.ours, ...tr.mem.adopted]);
    const o = orders.find((x) => x.status === "CANCELLED" && known.has(String(x.id)) && !(tr.forgiven || []).includes(String(x.id)) && !(typeof this.trading.cancelledHere === "function" && this.trading.cancelledHere(String(x.id))));
    if (!o) return;
    // Zerodha or the exchange can cancel too, and gives its reason: the stop is then placed again, as ever
    if (byExchange(o)) return;
    tr.waived = { at: now, id: String(o.id) };
    this._audit("waived", { key: tr.key, symbol: tr.symbol, id: String(o.id), stop: o.trigger, why: "the owner cancelled the stop of this position: no further one is placed for it" });
    this._say(tr, { level: "warn", title: `${tr.symbol}: you cancelled its stop`, text: "No further trailing stop is placed for this position, and it is not closed at the stop's level. A new position is trailed as usual. To have this one trailed again: Risk Guardian, on the Positions page.", key: "waived", force: true });
    this._persist(now, true);
  }

  /**
   * Has the owner cancelled the stop of this position ("NSE:SBIN:MIS")? No part of DrishtiAI then places another by itself.
   * @param side  "long" | "short", when the caller knows it: shares bought or sold the other way since are another position
   */
  waived(/** @type {string} */ key, /** @type {string} */ side = "") {
    const tr = this.trackers.get(key);
    return Boolean(tr && tr.waived && (!side || side === tr.side)) && sends(this.settings().mode);
  }

  /** The owner's press: a position whose stop they had cancelled is trailed again. */
  trailAgain(/** @type {string} */ key, /** @type {string} */ by = "") {
    const tr = this.trackers.get(String(key));
    if (!tr || !tr.waived) throw new GuardianError("That position is not waiting to be trailed again.", "not_waived", 409);
    tr.forgiven = [...(tr.forgiven || []), ...tr.mem.ours, ...tr.mem.adopted]; // those cancelled until now are not read as a new wish
    tr.waived = null;
    this._audit("trail-again", { by, key: tr.key, symbol: tr.symbol, why: "the owner asked for the trailing stop again" });
    this._persist(this.now(), true);
    this._changed();
    this.cue();
    return { ok: true };
  }

  /** Carries a list of actions out, in the planner's order, and remembers what happened. */
  async _run(/** @type {Tracker} */ tr, /** @type {Pos} */ pos, /** @type {Act[]} */ actions, /** @type {CopyRow[]} */ orders, /** @type {Env} */ env) {
    const { now, s } = env;
    /** @type {Set<string>} */ const gone = new Set(); // orders cancelled a moment ago: the list read at the start of the tick still shows them
    for (const a of actions) {
      if (a.kind === "exit") {
        const done = await this._exit(tr, pos, a, orders.filter((o) => !gone.has(o.id)), env);
        if (a.how === "resize" || a.how === "book") this._cutDone(tr, a.how, done, now);
        if (!done) break;
        continue;
      }
      const r = await this._do(tr, a, env);
      if (r.ok && a.kind === "cancel") gone.add(/** @type {string} */ (a.id));
      // an order of the owner's own is not changed in silence
      if (r.ok && a.trim && env.mode !== "paper") this._say(tr, { level: "warn", title: `${tr.symbol}: ${placedHere(orders, a.id) ? "a" : "your own"} stop order was ${a.kind === "cancel" ? "cancelled" : "reduced"}`, text: `The stop orders came to more than the ${Math.abs(pos.quantity)} held. ${a.kind === "cancel" ? `Order ${a.id} was cancelled` : `Order ${a.id} is now for ${a.quantity}`}, so that a stop cannot open a position the other way.`, key: `trim-${a.id}` });
      if (r.ok && tr.cover) {
        const c = tr.cover;
        if (a.kind === "place") tr.cover = { ...c, covered: Math.min(c.qty, c.covered + /** @type {number} */ (a.quantity)), stop: c.stop === null ? /** @type {number} */ (a.trigger) : c.stop, by: c.by === "yours" || c.by === "both" ? "both" : "ours" };
        else if (a.kind === "modify") tr.cover = { ...c, ...(a.trigger !== undefined ? { stop: a.trigger } : {}), ...(a.quantity !== undefined && a.quantity > c.covered ? { covered: Math.min(c.qty, a.quantity) } : {}) };
        else if (a.kind === "gtt-place" || a.kind === "gtt-modify") tr.cover = { ...c, covered: Math.min(c.qty, /** @type {number} */ (a.quantity)), stop: /** @type {number} */ (a.trigger), by: c.by === "yours" && a.kind === "gtt-modify" ? "yours" : "ours" };
      }
      if (r.halted) break; // 6 Dec 2026: the Kill Switch or a mode change: nothing more of this look is sent
      if (r.blocked) break;
      if (r.held) {
        if (r.standby) break; // another server holds the trading lease
        // 6 Dec 2026: Zerodha's order budget is nearly used up and only exits go out. A stop that cannot be placed for that
        // reason counts as a failed attempt, so the deadline still closes the unprotected position (exits are still sent).
        if (r.budget && a.kind === "place") {
          tr.mem = PL.settle(tr.mem, a, { ok: false, now });
          break;
        }
        if (!r.urgent) continue; // a trail step waits for the next tick; nothing is lost
        break;
      }
      // 6 Dec 2026: reduce-only — the stop would no longer close anything (the position closed a moment ago). Not a failure: the
      // next look reads the position afresh and withdraws what guarded it.
      if (!r.ok && r.code === "would_open") {
        this._audit("not-needed", { key: tr.key, symbol: tr.symbol, action: a.kind, quantity: a.quantity, why: "Zerodha's positions show nothing left for this stop to close: it was not sent" });
        break;
      }
      // 6 Dec 2026: no definite answer (a timeout, a 5xx): the order may be at Zerodha. It is looked for by this position's tag
      // before anything is placed again — never sent twice.
      if (!r.ok && r.uncertain && (a.kind === "place" || a.kind === "gtt-place")) {
        if (a.kind === "place") {
          tr.mem = PL.settle(tr.mem, a, { ok: false, now });
          tr.mem.unsure = { at: now, clearAt: now + (r.waitMs || 2000), quantity: /** @type {number} */ (a.quantity), trigger: /** @type {number} */ (a.trigger) };
        } else {
          tr.gmem.failures = (tr.gmem.failures || 0) + 1;
          tr.gmem.unsure = { at: now, clearAt: now + ((r.waitMs || 2000) >= 2000 ? 5000 : 1000), side: a.side, quantity: /** @type {number} */ (a.quantity), trigger: /** @type {number} */ (a.trigger) };
        }
        this._say(tr, { level: "warn", title: `${tr.symbol}: Zerodha did not confirm the ${a.kind === "place" ? "stop" : "GTT"}`, text: `${r.error || "No answer."} It may have reached Zerodha: the order book is read for it before anything is sent again.`, key: "unsure" });
        break;
      }
      // 6 Dec 2026: a stop Zerodha will not change any more (its modification limit, also after a restart that lost the count)
      // is replaced on the next look instead of being asked again and again
      if (!r.ok && a.kind === "modify" && /maximum allowed order modifications|modifications exceeded|modification limit/i.test(r.error || "")) {
        tr.mem = { ...tr.mem, mods: { ...(tr.mem.mods || {}), [/** @type {string} */ (a.id)]: PL.DEFAULTS.maxMods } };
        this._audit("mods-exhausted", { key: tr.key, symbol: tr.symbol, id: String(a.id), why: "Zerodha refused another change of this stop: it is replaced instead" });
        break;
      }
      if (a.kind.startsWith("gtt-")) {
        if (r.ok) {
          Object.assign(tr.gmem, { failures: 0, retryAt: 0, sentAt: now, unsure: null, ...(a.kind === "gtt-place" ? { gtt: r.gttId } : {}), ...(a.kind === "gtt-delete" ? { gtt: null } : {}) });
          // 6 Dec 2026: the new GTT's id is written down at once (lost in the save throttle, the GTT outlived its position)
          if (a.kind === "gtt-place") this._persist(now, true);
        } else if (a.kind !== "gtt-delete") {
          tr.gmem.failures = (tr.gmem.failures || 0) + 1;
          tr.gmem.retryAt = now + [1000, 2000, 5000, 15000, 60000][Math.min(tr.gmem.failures - 1, 4)];
          this._say(tr, { level: tr.gmem.failures >= 3 ? "danger" : "warn", title: `${tr.symbol}: the GTT was refused`, text: `${r.error || "No answer."} The engine watches the price itself and closes the position if the stop is crossed while the desk is running — but nothing protects it at Zerodha. Place a GTT in Kite.`, key: "gtt-refused" });
        }
        continue;
      }
      tr.mem = PL.settle(tr.mem, a, { ok: r.ok, orderId: r.orderId || "", now });
      // 6 Dec 2026: a new stop's id is written down at once — a restart a moment later must know it as the engine's own
      if (r.ok && a.kind === "place") this._persist(now, true);
      if (!r.ok) {
        // an order above the exchange's freeze quantity: the size of one order is halved and the stop goes out in slices
        if ((a.kind === "place" || (a.kind === "modify" && a.quantity)) && /freeze|maximum allowed quantity|quantity exceeds/i.test(r.error || "")) {
          const lot = tr.feed && tr.feed.lot > 1 ? tr.feed.lot : 1;
          const before = tr.slice || Infinity;
          tr.slice = Math.max(lot, Math.floor((a.quantity || tr.qty) / 2 / lot) * lot);
          // finding the size Zerodha takes is no failed try: the smaller order goes at the next look (1 Jan 2027: in Live, three halvings came to the deadline and a sound position was closed)
          if (tr.slice < before) tr.mem = { ...tr.mem, failures: Math.max(0, (tr.mem.failures || 0) - 1), retryAt: now };
          this._audit("slice", { key: tr.key, symbol: tr.symbol, slice: tr.slice, why: "Zerodha refused the quantity as above the freeze limit: orders are cut into slices" });
        }
        // 8 Dec 2026 (additive): Zerodha's static-IP refusal says nothing about what it means here — every order from this server
        // is refused, the stop and the exit after the deadline alike — so the owner is told to protect the position in Kite.
        if (a.kind === "place" && ipRefused(/** @type {string} */ (r.error))) this._say(tr, { level: "danger", title: `${tr.symbol}: the stop was refused (server address not allowed)`, text: `${r.error} Until this server's address is on the Kite app's IP whitelist (developers.kite.trade), Zerodha refuses every order from here: no stop can be placed and the exit after ${s.engine.unprotectedSecs} seconds is refused too. Protect this position in Kite yourself.`, key: "stop-refused" });
        else if (a.kind === "place") this._say(tr, { level: tr.mem.failures >= 2 ? "danger" : "warn", title: `${tr.symbol}: the stop was refused`, text: `${r.error || "No answer."} Attempt ${tr.mem.failures}; trying again. ${env.mode === "trail" ? "Until one rests at Zerodha this server watches the price itself and closes the position if it passes the stop. Check Kite." : `If it is still unprotected after ${s.engine.unprotectedSecs} seconds the position is closed.`}`, key: tr.mem.failures >= 2 ? "stop-refused-again" : "stop-refused" });
        else if (a.kind === "modify" && a.quantity) this._say(tr, { level: "danger", title: `${tr.symbol}: the stop does not cover all the shares`, text: `${r.error || "No answer."} The stop could not be changed to ${a.quantity} shares. It is tried again, and this server watches the price itself. Check Kite.`, key: "stop-short" });
        if (a.kind === "cancel") this._say(tr, { level: "danger", title: `${tr.symbol}: a stop could not be cancelled`, text: `${r.error || "No answer."} Order ${a.id} may still be resting at Zerodha. Check Kite: a stop left behind can open a new position.`, key: "cancel-failed" });
        break; // what follows depended on this one
      }
    }
  }

  /**
   * Closes (part of) a position at the market. Never while another closing order of any kind is still working for it:
   * two closing orders that both fill would open a position the other way. Returns true when the exit was sent.
   */
  /** A cut (to the risk limit, or the partial booking): done once it went out, tried again a little later when it did not. */
  _cutDone(/** @type {Tracker} */ tr, /** @type {string} */ how, /** @type {boolean} */ done, /** @type {number} */ now) {
    if (!done) return this._cutFailed(tr, now);
    tr.cutAt = 0;
    if (how === "resize") tr.sized = true;
    else {
      tr.bookDue = null; // due again if Zerodha rejects it a moment later (_lateRefusals)
      tr.book = null;
    }
  }

  /**
   * 1 Jan 2027: between two tries of an exit Zerodha keeps refusing, the stop that was withdrawn for it stands again: a stop is often taken
   * where a market order is not, and for the whole of those tries nothing rested at Zerodha.
   */
  async _standIn(/** @type {Tracker} */ tr, /** @type {Pos} */ pos, /** @type {CopyRow[]} */ orders, /** @type {Env} */ env) {
    const w = tr.pulled;
    if (!w || env.now < (tr.standAt || 0) || !(Number(w.trigger) > 0) || tr.exitUnsure || this._handFor(tr.key, env.now)) return;
    const side = pos.quantity > 0 ? "SELL" : "BUY";
    if (!(side === "SELL" ? Number(w.trigger) < Number(tr.last) : Number(w.trigger) > Number(tr.last))) return; // the price is past it already
    if (orders.some((o) => PL.LIVE.has(o.status) && !(env.cancelled && env.cancelled.has(String(o.id))) && PL.pendingOf(o) > 0 && o.side === side && o.exchange === tr.exchange && o.symbol === tr.symbol && o.product === tr.product)) return;
    /** @type {Act} */ const a = { kind: "place", side, type: w.type, quantity: tr.slice > 0 ? Math.min(tr.slice, Math.abs(pos.quantity)) : Math.abs(pos.quantity), trigger: w.trigger, price: w.price, why: "the exit was refused: the stop stands again until the next try" };
    const r = await this._do(tr, a, env);
    if (!r.ok && !r.held) tr.standAt = env.now + 60000; // refused too, as all orders are (an address not allowed): not asked beside every try
    if (r.ok) {
      tr.pulled = null;
      tr.mem = PL.settle(tr.mem, a, { ok: true, orderId: r.orderId || "", now: env.now });
      this._persist(env.now, true);
    }
  }

  _cutFailed(/** @type {Tracker} */ tr, /** @type {number} */ now) {
    tr.cutFails = (tr.cutFails || 0) + 1;
    tr.cutAt = now + [2000, 5000, 15000, 30000, 60000][Math.min(tr.cutFails - 1, 4)];
  }

  async _exit(/** @type {Tracker} */ tr, /** @type {Pos} */ pos, /** @type {Act} */ a, /** @type {CopyRow[]} */ orders, /** @type {Env} */ env) {
    const { now } = env;
    const paper = env.mode === "paper";
    const closeSide = pos.quantity > 0 ? "SELL" : "BUY";
    if (!paper && now < (tr.exitRetryAt || 0)) {
      await this._standIn(tr, pos, orders, env);
      return false; // refused again and again: a moment between two tries (below)
    }
    if (!paper) {
      // 6 Dec 2026: an exit the Exit Guard is working for this position is left to it — nothing is cancelled or sent beside it
      const hand = this._handFor(tr.key, now);
      if (hand && (!hand.ids.size || [...hand.ids].some((id) => {
        const o = orders.find((x) => String(x.id) === id);
        return !o || PL.LIVE.has(o.status);
      }))) return false;
      // 6 Dec 2026: an exit of ours whose answer never came may be in the market: it is looked for (by this position's tag)
      // for a few seconds before another is sent — two exits that both fill reverse the position
      if (tr.exitUnsure) {
        const u = tr.exitUnsure;
        const known = new Set(u.known || []);
        const landed = (env.book || orders).some((o) => o.tag === tr.tag && o.side === u.side && !known.has(String(o.id)) && !(tr.mem.ours || []).includes(o.id) && !(PL.isStop(o) && o.status === "TRIGGER PENDING"));
        if (landed) {
          tr.exitUnsure = null;
          this._audit("exit-found", { key: tr.key, symbol: tr.symbol, why: "the exit whose answer never came is in the order book: nothing is sent again, the next look reads the position afresh" });
          return false;
        }
        if (now < u.clearAt) return false;
        tr.exitUnsure = null;
        this._audit("exit-not-found", { key: tr.key, symbol: tr.symbol, why: `the exit whose answer never came is not in the order book after ${Math.round((now - u.at) / 1000)} seconds: it is taken as not sent` });
      }
    }
    const atWork = orders.filter((o) => PL.LIVE.has(o.status) && PL.pendingOf(o) > 0 && o.side === closeSide && o.variety !== "paper" && !(o.status === "TRIGGER PENDING" && PL.isStop(o)));
    // 1 Jan 2027: at a locked circuit an order that already waits at the limit keeps its place, and the exit goes for the shares it does not
    // close. (A limit for 4 of 10 waited there, and the other 6 had no exit at all.)
    const inQueue = paper || a.how === "resize" || a.how === "book" ? [] : atWork.filter((o) => this._queued(tr, o));
    const working = atWork.filter((o) => !inQueue.includes(o));
    const held = Math.abs(pos.quantity) - inQueue.reduce((n, o) => n + PL.pendingOf(o), 0);
    if (!(held > 0)) return false;
    if (inQueue.length) orders = orders.filter((o) => !inQueue.includes(o));
    const urgent = a.critical || a.how === "through" || Boolean(tr.closing);
    if (!paper && urgent && working.length && working.every((o) => this._restsAway(tr, o))) {
      for (const o of working) {
        const r = await this._do(tr, { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "a target the price is not at: withdrawn, so that the position can be closed now" }, env);
        if (!r.ok) return false;
      }
    } else if (!paper && working.length && (a.how === "resize" || a.how === "book")) {
      return false; // a target or an exit of the owner's is at work: a cut waits for it and never withdraws it
    } else if (!paper && working.length) {
      // a closing order is already in the market (ours a moment ago, a stop that fired, the owner's own): it gets a few seconds
      if (!tr.waitSince) tr.waitSince = now;
      const old = working.filter((o) => now - Number(tr.waitSince) >= this.settings().engine.stuckSecs * 1000 || (tr.mem.triggeredAt[o.id] !== undefined && now - tr.mem.triggeredAt[o.id] >= this.settings().engine.stuckSecs * 1000));
      for (const o of old) await this._do(tr, { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "a closing order that is not filling is withdrawn before another is sent" }, env);
      return false;
    }
    tr.waitSince = 0;
    const whole = /** @type {number} */ (a.quantity) >= held;
    if (whole && !paper) {
      // the stops that guard it are withdrawn first; if one cannot be, the exit waits (it would otherwise be sold twice)
      for (const o of orders.filter((x) => PL.LIVE.has(x.status) && PL.pendingOf(x) > 0 && x.side === closeSide && PL.isStop(x) && (tr.mem.ours.includes(x.id) || tr.mem.adopted.includes(x.id) || x.tag === tr.tag))) {
        const r = await this._do(tr, { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "the position is being closed: its stop is withdrawn first" }, env);
        if (!r.ok) return false;
      }
    }
    if (!whole && !paper) {
      const keep = held - /** @type {number} */ (a.quantity);
      const stops = orders.filter((x) => PL.LIVE.has(x.status) && PL.pendingOf(x) > 0 && x.side === closeSide && PL.isStop(x) && x.status === "TRIGGER PENDING");
      let excess = stops.reduce((n, x) => n + PL.pendingOf(x), 0) - keep;
      for (const o of [...stops].reverse()) {
        if (excess <= 0) break;
        const p = PL.pendingOf(o);
        const act = p <= excess ? { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "the position is being reduced: its stop is cut first" } : { kind: "modify", id: o.id, variety: o.variety || "regular", quantity: (o.quantity || p) - excess, why: "the position is being reduced: its stop is cut to what will be left" };
        const r = await this._do(tr, act, env);
        if (!r.ok) return false;
        if (act.kind === "modify") tr.mem = PL.settle(tr.mem, act, { ok: true, now });
        excess -= Math.min(p, excess);
      }
    }
    // 6 Dec 2026: the cancels of this look are confirmed by one read of the order book before the exit goes — a cancel that
    // has not taken yet, or a stop that filled while it was being cancelled, would make the exit a second sale
    if (!paper && !(await this._cancelsSettled(tr, env))) return false;
    const pulled = paper || !env.cancelled ? null : (env.book || []).find((o) => env.cancelled.has(String(o.id)) && o.exchange === tr.exchange && o.symbol === tr.symbol && o.product === tr.product && o.side === closeSide);
    if (pulled) {
      a = { ...a, follows: true };
      if (whole && PL.isStop(pulled)) tr.pulled = { type: pulled.type, trigger: pulled.trigger, price: pulled.price };
    }
    const slice = tr.slice > 0 ? tr.slice : Infinity;
    let left = Math.min(/** @type {number} */ (a.quantity), held);
    let sent = false;
    let guard = 0;
    // the engine's orders already known (by id) when this exit goes: an order of ours that shows later is this exit
    const knownIds = (env.book || orders).filter((o) => o.tag === tr.tag).map((o) => String(o.id));
    /** @type {string[]} */ const sentIds = [];
    while (left > 0 && guard++ < 10) {
      const q = Math.min(left, slice);
      const r = await this._do(tr, { ...a, quantity: q }, env);
      if (!r.ok) {
        if (r.held || r.blocked) break;
        // 6 Dec 2026: the trading service found nothing left to close, or another exit already waiting for these shares — the
        // position is (being) closed by someone else: no alarm, the next look reads it afresh
        if (r.code === "would_open" || r.code === "no_position" || r.code === "exit_waiting") {
          this._audit("exit-not-sent", { key: tr.key, symbol: tr.symbol, quantity: q, code: r.code, why: r.code === "exit_waiting" ? "another exit for these shares is already waiting at Zerodha" : "Zerodha's positions show nothing left to close" });
          break;
        }
        if (r.uncertain) {
          tr.exitUnsure = { at: now, clearAt: now + EXIT_UNSURE_MS, side: closeSide, known: knownIds.concat(sentIds), quantity: q };
          this._say(tr, { level: "warn", title: `${tr.symbol}: Zerodha did not confirm the exit`, text: `${r.error || "No answer."} It may be in the market: the order book is read for it, and no second exit is sent until it is clear.`, key: "exit-unsure", force: true });
          break;
        }
        if (/freeze|maximum allowed quantity|quantity exceeds/i.test(r.error || "") && q > 1) {
          const lot = tr.feed && tr.feed.lot > 1 ? tr.feed.lot : 1;
          tr.slice = Math.max(lot, Math.floor(q / 2 / lot) * lot);
          continue;
        }
        if (a.how !== "resize" && a.how !== "book") this._exitFailed(tr, now); // a cut keeps its own time (_cutDone)
        this._say(tr, { level: "danger", title: `${tr.symbol}: the exit was refused`, text: `${r.error || "No answer."} ${a.why} — the position is still open. Close it in Kite.`, key: "exit-refused" });
        if (whole && !sent) await this._standIn(tr, pos, orders, env);
        break;
      }
      sent = true;
      if (r.orderId) sentIds.push(String(r.orderId));
      left -= q;
    }
    if (sent) {
      tr.exitAt = now;
      tr.exitIds = [...(tr.exitIds || []), ...sentIds].slice(-20);
      const ids = tr.exitIds;
      const engines = a.critical || a.how === "through";
      tr.exitHow = Object.fromEntries([...Object.entries(tr.exitHow || {}), ...sentIds.map((id) => [id, engines ? "engine" : a.how || ""])].filter(([id]) => ids.includes(id)));
      // sent is not filled: "closed" is said when the position is gone (_gone), and a repeat after a rejection is not news
      if (engines && paper) this._say(tr, { level: "danger", title: `${tr.symbol}: closed by the engine`, text: `${a.why}. (Paper: nothing was sent.)`, key: `exit-${a.how || "critical"}`, force: true });
      else if (engines && !tr.exitWhy) {
        tr.exitWhy = a.why;
        this._say(tr, { level: "danger", title: `${tr.symbol}: an exit was sent by the engine`, text: `${a.why}. Sent at the market price.`, key: `exit-${a.how || "critical"}`, force: true });
      }
    }
    return sent && left === 0;
  }

  /**
   * 31 Dec 2026: a closing limit order resting on the far side of the price (a target) cannot fill now, so there is nothing to wait for:
   * a long that fell through its stop with a target waiting was closed 8 seconds later, twice the few seconds an order at work is given.
   * A stop that fired is not one of these, whatever Zerodha calls it by then.
   */
  _restsAway(/** @type {Tracker} */ tr, /** @type {CopyRow} */ o) {
    if (o.type !== "LIMIT" || o.status !== "OPEN" || !(o.price > 0) || !(tr.last > 0) || !tr.feed || tr.feed.stale) return false;
    if (o.tag === tr.tag || tr.mem.ours.includes(o.id) || tr.mem.adopted.includes(o.id) || tr.mem.triggeredAt[o.id] !== undefined) return false;
    return o.side === "SELL" ? o.price > tr.last : o.price < tr.last;
  }

  /** A position on its way out (square-off, lock, kill): its stops are withdrawn, then it is closed. Retried until it is flat. */
  async _close(/** @type {Tracker} */ tr, /** @type {Pos} */ pos, /** @type {CopyRow[]} */ orders, /** @type {Env} */ env) {
    tr.cover = { qty: Math.abs(pos.quantity), covered: 0, stop: tr.state ? tr.state.stop : null, by: "closing" };
    await this._exit(tr, pos, { kind: "exit", quantity: Math.abs(pos.quantity), how: /** @type {{ how: string, why: string }} */ (tr.closing).how, why: /** @type {{ how: string, why: string }} */ (tr.closing).why }, orders, env);
  }

  /**
   * 6 Dec 2026: the orders of this position cancelled in this look — are they really out, with nothing more filled? Zerodha
   * accepts a cancel before the exchange has acted on it, and a stop can fill in that moment. True when an exit may go.
   */
  async _cancelsSettled(/** @type {Tracker} */ tr, /** @type {Env} */ env) {
    if (!env.cancelled || !env.cancelled.size) return true;
    const mine = (env.book || []).filter((o) => env.cancelled.has(String(o.id)) && o.exchange === tr.exchange && o.symbol === tr.symbol && o.product === tr.product);
    if (!mine.length) return true;
    let book;
    try {
      book = await this.trading.orders();
    } catch (_) {
      return false; // not confirmed: the exit waits a look
    }
    for (const was of mine) {
      const o = book.find((/** @type {CopyRow} */ x) => String(x.id) === String(was.id));
      const filled = o ? Number(o.filled) || 0 : 0;
      if (!o || PL.LIVE.has(o.status) || filled > (Number(was.filled) || 0)) {
        this._audit("cancel-unsettled", { key: tr.key, symbol: tr.symbol, id: String(was.id), status: o ? o.status : "missing", filled, was: Number(was.filled) || 0, why: "a cancel of this look has not taken yet, or the order filled while it was being cancelled: the exit waits for the next look" });
        return false;
      }
    }
    return true;
  }

  /* --------------------------------------------------------- a position gone */

  async _gone(/** @type {Tracker} */ tr, /** @type {Env} */ env, /** @type {CopyNetRow | null} */ row) {
    const { now } = env;
    const paper = env.mode === "paper";
    // 6 Dec 2026: orders already cancelled earlier in this look are not cancelled twice (the book read at its start shows them)
    const orders = /** @type {CopyRow[]} */ (/** @type {unknown} */ (paper ? tr.paper.orders : env.orders)).filter((/** @type {CopyRow} */ o) => o.symbol === tr.symbol && o.product === tr.product && !(env.cancelled && env.cancelled.has(String(o.id))));
    const res = PL.plan({ pos: null, orders, mem: tr.mem, tag: tr.tag, now });
    const actions = [...res.actions];
    if (tr.gmem.gtt && !paper) {
      if (env.gtts === null && env.mode === "live") return; // cannot see the GTTs: try again next tick
      const g = PL.planGtt({ pos: null, gtts: env.gtts || [], mem: tr.gmem, now });
      actions.push(...g.actions);
      if (!g.actions.length) tr.gmem.gtt = null;
    }
    let clean = true;
    for (const a of actions) {
      let r = await this._do(tr, a, { ...env, over: true });
      // 1 Jan 2027: the closing rule or the clean-up of a closed trade (trading/service.js) may have withdrawn it a moment before
      if (!r.ok && a.kind === "cancel" && !r.held && !r.halted && !r.blocked) {
        const o = (await this.trading.orders().catch(() => [])).find((/** @type {CopyRow} */ x) => String(x.id) === String(a.id));
        if (o && !PL.LIVE.has(o.status)) r = { ok: true };
      }
      if (!r.ok) {
        clean = false;
        tr.cancelFails = (tr.cancelFails || 0) + 1;
        // 6 Dec 2026: standing by (another server sends) or halted (the Kill Switch, a mode change) is not a stop left behind
        // after the schedule's OFF the clean-up of a closed trade still cancels it, a moment later: only what stays is said (1 Jan 2027)
        const tidied = r.blocked && Number(tr.cancelFails) < 4 && typeof this.trading.tidies === "function" && this.trading.tidies();
        if (!r.held && !r.halted && !tidied) this._say(tr, { level: "danger", title: `${tr.symbol}: a stop is still resting after the position closed`, text: `${r.error || "It could not be cancelled yet."} Cancel order ${a.id} in Kite now: if it triggers it opens a new position.`, key: "leftover" });
        if (r.halted || r.standby) break;
      } else if (a.kind === "gtt-delete") tr.gmem.gtt = null;
    }
    if (!clean) return;
    try {
      this._trades = await this.trading.trades(); // the fills that closed it, for the record
    } catch (_) {
      /* the position row's own average stands in */
    }
    // 6 Dec 2026: the server standing by does not write the trade (the one holding the lease does), nor a trade of an earlier day
    if (env.leased !== false && !tr.noRecord) this._record(tr, row, now, env);
    // by the engine only if an exit of the engine's filled: one that was rejected, and then the owner's own, is the owner's
    const byEngine = (tr.exitIds || []).some((id) => (tr.exitHow || {})[id] === "engine" && env.orders.some((o) => String(o.id) === id && Number(o.filled) > 0));
    if (tr.exitWhy && byEngine) this._say(tr, { level: "ok", title: `${tr.symbol}: closed by the engine`, text: `${tr.exitWhy}.`, key: "exit-done", force: true });
    this.feeds.forget(tr.key);
    this.trackers.delete(tr.key);
    this._audit("closed", { key: tr.key, symbol: tr.symbol, quantity: tr.qty, why: actions.length ? "the position is closed: what guarded it was withdrawn" : "the position is closed: nothing was left resting" });
  }

  /* ----------------------------------------------------------- shadow models */

  _newShadows(/** @type {CopyNetRow} */ p, /** @type {Tracker} */ tr, /** @type {Ctx} */ ctx) {
    const s = this.settings();
    if (!s.shadow.on) return null;
    /** @type {Record<string, { kind: string, state: State, out: { at: number, price: number } | null }>} */ const out = {};
    for (const v of Object.keys(VARIANTS)) {
      const params = this.paramsFor(p, v).params;
      out[v] = { kind: "adaptive", state: T.start({ side: tr.side, entry: tr.entry, qty: tr.qty, entryAt: tr.entryAt }, ctx, params), out: null };
    }
    const stop = tr.side === "long" ? tr.entry * (1 - FIXED_PCT / 100) : tr.entry * (1 + FIXED_PCT / 100);
    out.fixed = { kind: "fixed", state: /** @type {State} */ ({ side: tr.side, stop, peak: tr.entry }), out: null };
    return out;
  }

  _stepShadows(/** @type {Tracker} */ tr, /** @type {Ctx} */ ctx, /** @type {number} */ last, /** @type {number} */ now) {
    if (!tr.shadows) return;
    for (const [name, m] of Object.entries(tr.shadows)) {
      if (m.out) continue;
      if (m.kind === "fixed") {
        const st = m.state;
        st.peak = tr.side === "long" ? Math.max(st.peak, last) : Math.min(st.peak, last);
        const cand = tr.side === "long" ? st.peak * (1 - FIXED_PCT / 100) : st.peak * (1 + FIXED_PCT / 100);
        if (better(tr.side, cand, st.stop)) st.stop = cand;
      } else {
        const p = this.paramsFor(tr, name).params;
        m.state = T.step(m.state, ctx, p);
      }
      if (T.hit(m.state, last)) m.out = { at: now, price: M.round2(tr.side === "long" ? Math.min(m.state.stop, last) : Math.max(m.state.stop, last)) };
    }
  }

  /** How each model has done over the closed trades since the model in use was chosen. */
  models() {
    const s = this.settings();
    const since = s.shadow.since || "";
    const rows = this.docs.items(TRADES).filter((/** @type {Shape5} */ r) => r.models && (!since || r.exitAt >= since));
    /** @type {Record<string, Out>} */ const out = {};
    for (const name of [...Object.keys(VARIANTS), "fixed"]) {
      let run = 0;
      let top = 0;
      let dd = 0;
      let net = 0;
      let cap = 0;
      let n = 0;
      for (const r of rows.sort((/** @type {Shape5} */ a, /** @type {Shape5} */ b) => (a.exitAt < b.exitAt ? -1 : 1))) {
        const m = r.models[name];
        if (!m) continue;
        n += 1;
        net += m.net;
        cap += r.capturable > 0 ? r.capturable : 0;
        run += m.net;
        top = Math.max(top, run);
        dd = Math.max(dd, top - run);
      }
      out[name] = { name, label: name === "fixed" ? `Fixed ${FIXED_PCT}% trail` : VARIANTS[name].label, n, net: M.round2(net), capture: cap > 0 ? Math.round((net / cap) * 1000) / 1000 : null, maxDrawdown: M.round2(dd), inUse: name === s.shadow.variant };
    }
    return { since: since || null, need: PROMOTE_MIN, needDays: PROMOTE_DAYS, models: out };
  }

  /** What a model made more than the one in use on the same trades, % of each trade's value, and how sure that is over whole days. */
  _moreThan(/** @type {string} */ name, /** @type {string} */ cur) {
    const since = this.settings().shadow.since || "";
    const rows = this.docs.items(TRADES).filter((/** @type {Shape5} */ r) => r.models && name in r.models && cur in r.models && (!since || r.exitAt >= since) && r.entry * r.qty > 0);
    const net = (/** @type {Shape5} */ r, /** @type {string} */ m) => /** @type {Record<string, { net: number }>} */ (/** @type {unknown} */ (r.models))[m].net;
    return recordOf(rows.map((/** @type {Shape5} */ r) => ({ date: r.day, side: r.side, net: ((net(r, name) - net(r, cur)) / (r.entry * r.qty)) * 100 })), "%");
  }

  /** A shadow model takes over only when it kept more of the available move AND had the smaller drawdown, over enough trades and days, beyond chance. */
  _maybePromote() {
    const s = this.settings();
    if (!s.shadow.on || !s.shadow.autoPromote) return;
    const m = this.models().models;
    const cur = m[s.shadow.variant];
    let best = null;
    for (const name of Object.keys(VARIANTS)) {
      if (name === s.shadow.variant) continue;
      const c = m[name];
      if (c.n < PROMOTE_MIN || cur.n < PROMOTE_MIN || c.capture === null || cur.capture === null) continue;
      const more = this._moreThan(name, s.shadow.variant);
      if (more.days < PROMOTE_DAYS || !(Number(more.t) >= PROMOTE_T)) continue;
      if (c.capture > cur.capture && c.maxDrawdown < cur.maxDrawdown && c.net > cur.net && (!best || c.capture > Number(m[best].capture))) best = name;
    }
    if (!best) return;
    this._settings = { ...s, shadow: { ...s.shadow, variant: best, since: new Date(this.now()).toISOString() } };
    this._saveSettings(BY);
    this._audit("model-promoted", { from: cur.name, to: best, over: cur.n, capture: { from: cur.capture, to: m[best].capture }, maxDrawdown: { from: cur.maxDrawdown, to: m[best].maxDrawdown }, why: `over ${m[best].n} closed trades the “${m[best].label}” model kept more of the move and had the smaller drawdown` });
    this._say(null, { level: "info", title: `Trail model changed to “${m[best].label}”`, text: `Over ${m[best].n} closed trades it kept ${Math.round(Number(m[best].capture) * 100)}% of the available move against ${Math.round(Number(cur.capture) * 100)}%, with a smaller drawdown. New positions use it; the count starts again.`, key: "promoted", force: true });
  }

  /* ----------------------------------------------------------------- record */

  _record(/** @type {Tracker} */ tr, /** @type {CopyNetRow | null} */ row, /** @type {number} */ now, /** @type {Env} */ env) {
    if (!tr.state) return;
    try {
      const s = tr.side === "long" ? 1 : -1;
      const mult = tr.multiplier;
      let exit = null;
      if (row) exit = tr.side === "long" ? row.sellPrice || (row.sellQty ? row.sellValue / row.sellQty : null) : row.buyPrice || (row.buyQty ? row.buyValue / row.buyQty : null);
      const trades = (this._trades || []).filter((/** @type {Fill2} */ t) => t.symbol === tr.symbol && t.product === tr.product && t.side === (tr.side === "long" ? "SELL" : "BUY"));
      const after = trades.filter((/** @type {Fill2} */ t) => {
        const at = Date.parse(`${String(t.at || "").replace(" ", "T")}+05:30`);
        return Number.isFinite(at) && at >= tr.entryAt - 1000;
      });
      if (after.length) exit = M.sum(after.map((/** @type {Fill2} */ t) => t.price * t.quantity)) / M.sum(after.map((/** @type {Fill2} */ t) => t.quantity));
      if (!(Number(exit) > 0)) exit = tr.last;
      const qty = tr.state.qty;
      const cost = this._costPerShare(tr, qty, tr.entry) * qty * mult;
      const netAt = (/** @type {number} */ px) => M.round2((px - tr.entry) * s * qty * mult - cost);
      const capturable = Math.max(0, (tr.mfePeak - tr.entry) * s * qty * mult);
      const pb = tr.paper;
      const paperQty = M.sum(pb.fills.map((/** @type {Fill} */ f) => f.qty));
      const paperExit = paperQty > 0 ? M.sum(pb.fills.map((/** @type {Fill} */ f) => f.price * f.qty)) / paperQty : null;
      /** @type {Record<string, { exit: number, stopped: boolean, net: number }>} */ const models = {};
      if (tr.shadows) for (const [name, m] of Object.entries(tr.shadows)) models[name] = { exit: m.out ? m.out.price : M.round2(/** @type {number} */ (exit)), stopped: Boolean(m.out), net: netAt(m.out ? m.out.price : /** @type {number} */ (exit)) };
      const rec = { id: `${tr.key}:${tr.seenAt}`, key: tr.key, symbol: tr.symbol, exchange: tr.exchange, product: tr.product, side: tr.side, qty, entry: tr.entry, entryAt: new Date(tr.entryAt).toISOString(), exitAt: new Date(now).toISOString(), day: M.istDay(now), mode: env.mode, exit: M.round2(/** @type {number} */ (exit)), net: netAt(/** @type {number} */ (exit)), charges: M.round2(cost), peak: tr.mfePeak, capturable: M.round2(capturable), capture: capturable > 0 ? Math.round((netAt(/** @type {number} */ (exit)) / capturable) * 1000) / 1000 : null, initialStop: tr.state.initialStop, lastStop: tr.state.stop, R: M.round2(tr.state.R), stage: tr.state.stage, fallback: Boolean(tr.state.fallback), profile: tr.profile ? tr.profile.quality : "none", calibrated: Boolean(tr.calibrated && tr.calibrated.accepted), variant: this.settings().shadow.variant, models, paper: env.mode === "paper" ? { exit: paperExit !== null ? M.round2(paperExit) : null, out: paperQty > 0, net: paperExit !== null ? netAt(paperExit) : null, fills: pb.fills, would: paperExit !== null ? M.round2(netAt(paperExit) - netAt(/** @type {number} */ (exit))) : null } : null };
      this.docs.putItems(TRADES, [rec]);
      const all = this.docs.items(TRADES);
      if (all.length > KEEP_TRADES) this.docs.removeItems(TRADES, all.sort((/** @type {Shape5} */ a, /** @type {Shape5} */ b) => (a.exitAt < b.exitAt ? -1 : 1)).slice(0, all.length - KEEP_TRADES).map((r) => r.id));
      this._maybePromote();
    } catch (err) {
      this.log.error("[risk guardian] the trade record could not be written:", err && err.message ? err.message : err);
    }
  }

  /* -------------------------------------------------------------- the money */

  _rollDay(/** @type {number} */ now) {
    const day = M.istDay(now);
    // 1 Jan 2027: an intraday trade ends with its day. Kept in memory over the night (the Kite session lost before the close), yesterday's
    // stop and the owner's "no stop" were applied to the next morning's trade in the same stock.
    if (this._counts.day && this._counts.day !== day) {
      for (const [key, tr] of [...this.trackers]) {
        if (V.carries(tr.product) || M.istDay(tr.seenAt) === day) continue;
        this._audit("day-over", { key, symbol: tr.symbol, why: "an intraday trade of an earlier day: its trail ends here" });
        this.trackers.delete(key);
        this.feeds.forget(key);
      }
    }
    if (this._counts.day !== day) this._counts = { day, sent: 0, placed: 0, modified: 0, cancelled: 0, exits: 0, held: 0, minute: [] };
    if (this.dayRec && this.dayRec.day !== day) {
      this._saveDay();
      this.dayRec = null;
      this._capital = null;
      this._capitalFrom = null;
      this._fundsAt = 0;
      this._daysCache = null;
    }
  }

  _saveDay() {
    if (!this.dayRec || !this.dayRec.day) return;
    try {
      const { fresh, ...rest } = this.dayRec;
      this.docs.putItems(DAYS, [{ id: rest.day, ...rest }]);
    } catch (err) {
      this.log.error("[risk guardian] the day's record could not be written:", err && err.message ? err.message : err);
    }
  }

  _finishedDays(/** @type {string} */ today) {
    if (this._daysCache && this._daysCache.day === today) return this._daysCache.days;
    const from = `${today.slice(0, 7)}-01`;
    const start = L.mondayOf(today) < from ? L.mondayOf(today) : from;
    /** @type {Map<string, FinishedDay>} */ const by = new Map();
    try {
      if (this.journalDays) for (const d of this.journalDays({ fromDay: start, toDay: today }) || []) if (d && d.day && M.num(d.net)) by.set(d.day, { day: d.day, net: d.net });
    } catch (_) {
      /* the engine's own records still count */
    }
    try {
      for (const d of this.docs.items(DAYS)) if (d.day >= start && d.day < today && M.num(d.net)) by.set(d.day, { day: d.day, net: d.net });
    } catch (_) {
      /* none yet */
    }
    const days = [...by.values()];
    this._daysCache = { day: today, days };
    return days;
  }

  /** The day's standing after every charge, and the limits around it. Returns a lock set by THIS reading, or null. */
  async _money(/** @type {number} */ now, /** @type {CopyNetRow[]} */ net, /** @type {Settings} */ s) {
    const day = M.istDay(now);
    if (s.limits.capitalSource === "fixed" && s.limits.capitalFixed > 0) this._capital = s.limits.capitalFixed;
    else if (!(this._capital > 0) || this._capitalFrom === "fallback" || now - this._fundsAt > FUNDS_MS) {
      if (!(this._capital > 0) || this._capitalFrom !== "fallback" || now - this._fundsAt > FUNDS_RETRY_MS) {
        try {
          const funds = await this.trading.funds();
          this._funds = funds;
          const base = baseOf(funds);
          if (Number(base) > 0 && !(this._capital > 0)) this._capital = base; // the morning's figure stands for the day
          // 6 Dec 2026: a figure read from Zerodha replaces the stand-in, and is kept (with its time) as the next stand-in
          if (Number(base) > 0 && this._capitalFrom === "fallback") this._capital = base;
          if (Number(base) > 0) {
            this._capitalFrom = "funds";
            this._capitalGood = { value: base, at: now };
            this._fundsFailedAt = 0;
          }
          this._marginAvailable = funds && funds.equity ? funds.equity.net : null;
        } catch (_) {
          /* the last figure stands */
          this._fundsFailedAt = now;
        }
        this._fundsAt = now;
      }
    }
    // 6 Dec 2026 (in-depth review): Zerodha's funds could not be read (a permission error, say) and no capital was known — the
    // day's loss limit and profit floor were silently not enforced. The last capital read stands in, and the owner is told.
    if (!(this._capital > 0) && this._fundsFailedAt && !(s.limits.capitalSource === "fixed" && s.limits.capitalFixed > 0)) {
      const g = this._capitalGood;
      if (g && Number(g.value) > 0) {
        this._capital = g.value;
        this._capitalFrom = "fallback";
        if (this._capitalSaid !== `${day}:fallback`) {
          this._capitalSaid = `${day}:fallback`;
          const hours = Math.max(0, Math.round((now - g.at) / 3600000));
          this._audit("capital-fallback", { capital: g.value, readAt: new Date(g.at).toISOString(), why: "Zerodha's funds could not be read: the last capital read stands in for the day's limits" });
          this._say(null, { level: "warn", title: "Capital: the last figure read stands in", text: `Zerodha's funds could not be read. The day's loss limit and profit floor use the last capital read, ${rs(/** @type {number} */ (g.value))} (${hours < 1 ? "less than an hour" : `${hours} hour${hours === 1 ? "" : "s"}`} ago), until Zerodha answers. Set a fixed capital in the settings if this persists.`, key: "capital-fallback", force: true });
        }
      } else if (this._capitalSaid !== `${day}:none`) {
        this._capitalSaid = `${day}:none`;
        this._audit("capital-unknown", { why: "Zerodha's funds could not be read and no capital was ever read: the percentage limits cannot be enforced" });
        this._say(null, { level: "danger", title: "Capital unknown: the day's loss limit is NOT enforced", text: "Zerodha's funds could not be read and no earlier figure is known, so the daily loss limit, the profit floor and the per-trade risk cannot be worked out. New entries are refused in Live until Zerodha answers. Set a fixed capital in the settings, or watch your positions in Kite.", key: "capital-unknown", force: true });
      }
    }
    if (this._tradesDirty || now - this._tradesAt > TRADES_MS) {
      try {
        const trades = await this.trading.trades();
        const mult = new Map(net.map((p) => [keyOf(p), p.multiplier > 0 ? p.multiplier : 1]));
        this._trades = trades;
        this._charges = L.chargesOf(trades.map((/** @type {Fill2} */ t) => ({ ...t, multiplier: mult.get(keyOf(t)) || 1 })));
        this._tradesDirty = false;
      } catch (_) {
        /* the last estimate stands */
      }
      this._tradesAt = now;
    }
    const gross = L.grossOf(net);
    // closing now: the day's charges with the closing orders in, less the day's own (as the top bar works it out). Counted alone, a CNC
    // share bought today was charged as delivery on its way out: ₹1,795 where the sale cost ₹331 (31 Dec 2026)
    const mults = new Map(net.map((p) => [keyOf(p), p.multiplier > 0 ? p.multiplier : 1]));
    const exitCharges = M.round2(L.chargesOf([...(this._trades || []).map((/** @type {Fill2} */ t) => ({ ...t, multiplier: mults.get(keyOf(t)) || 1 })), ...closingLegs(net)]).total - this._charges.total);
    const prev = this.dayRec && this.dayRec.day === day ? this.dayRec : this._savedDay && this._savedDay.day === day ? this._savedDay : null;
    this.dayRec = L.dayStep(prev, { day, now, capital: this._capital, gross, charges: this._charges.total, exitCharges }, s.limits);
    this.dayRec.chargeParts = this._charges;
    this.periods = L.periods({ today: day, todayNet: this.dayRec.net, days: this._finishedDays(day), capital: this._capital, halted: s.halt }, s.limits);
    if (this.periods.floor.hit && !s.halt) {
      this._settings = { ...s, halt: { at: new Date(now).toISOString(), capital: this._capital, floor: s.limits.capitalFloor } };
      this._saveSettings(BY);
      this._audit("halt", { capital: this._capital, floor: s.limits.capitalFloor, why: "capital is below the floor: new entries are blocked until the owner resets this by hand" });
      this._say(null, { level: "danger", title: "Capital is below the floor", text: /** @type {{ text: string }} */ (this.periods.block).text, key: "capital-floor", force: true });
    } else if (this.periods.block && this._blockKind !== this.periods.block.kind) {
      this._audit("block", { block: this.periods.block.kind, why: this.periods.block.text });
      this._say(null, { level: "danger", title: "New entries are blocked", text: /** @type {{ text: string }} */ (this.periods.block).text, key: `block-${this.periods.block.kind}`, force: true });
    }
    this._blockKind = this.periods.block ? this.periods.block.kind : null;
    if (this.dayRec.activated && !this._floorSaid) {
      this._floorSaid = day;
      this._say(null, { level: "ok", title: "The day's profit floor is on", text: `Day profit reached ${rs(this.dayRec.peak)}. From here ${this.dayRec.keepPct}% of the best figure is kept: if the day falls back to ${rs(/** @type {number} */ (this.dayRec.floor))}, everything is closed and the day is locked.`, key: "floor-on", force: true });
    }
    if (this._floorSaid && this._floorSaid !== day) this._floorSaid = null;
    return this.dayRec.fresh || null;
  }

  /** The profit floor, the loss limit or the "stop at the target" rule was hit: everything is closed and the day is locked. */
  async _lockDay(/** @type {Lock} */ lock, /** @type {Env} */ env) {
    const words = lock.kind === "loss" ? `The day's loss reached the limit (${rs(lock.net)} against ${rs(lock.level)})` : lock.kind === "floor" ? `The day's profit fell back to its floor (${rs(lock.net)} against ${rs(lock.level)})` : `The day's target was reached (${rs(lock.net)})`;
    const paper = env.mode === "paper";
    this._audit("day-lock", { lock: lock.kind, net: lock.net, level: lock.level, paper, would: paper, why: `${words}: every pending order is cancelled, every position is closed and new entries are blocked for the rest of the day` });
    this._say(null, { level: lock.kind === "target" ? "ok" : "danger", title: lock.kind === "loss" ? "Daily loss limit hit: day locked" : lock.kind === "floor" ? "Profit floor hit: day locked" : "Target reached: day locked", text: `${words}. ${paper ? "In Live every pending order would now be cancelled and every position closed. Paper: nothing was sent." : "Every pending order is being cancelled and every position closed. No new entries today."}`, key: "day-lock", force: true });
    const why = `${words}`;
    for (const tr of this.trackers.values()) tr.closing = { how: "lock", why };
    this._lockWhy = why;
    if (paper) return;
    // 6 Dec 2026: a server standing by (another holds the trading lease) or a look overtaken by the Kill Switch / a mode change
    // sends nothing: the server that trades closes everything
    if (env.leased === false || (env.epoch !== undefined && env.epoch !== this._epoch) || this._halt) return;
    if (!env.canSend) {
      this._say(null, { level: "danger", title: "The day is locked but nothing can be sent", text: "The Trading switch is OFF, so the engine cannot close anything. Close your positions in Kite now.", key: "lock-off", force: true });
      return;
    }
    try {
      const r = await this.trading.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: this._ref() }, BY);
      this._counts.sent += r.results.length;
      this._counts.exits += r.results.filter((/** @type {OnceResult} */ x) => x.kind === "exit" && x.ok).length;
      this._audit("flatten", { ok: r.ok, results: r.results.map((/** @type {OnceResult} */ x) => ({ kind: x.kind, symbol: x.symbol, quantity: x.quantity, ok: x.ok, error: x.error })), why });
      if (!r.ok) this._say(null, { level: "danger", title: "Not everything could be closed", text: `${r.results.filter((x) => !x.ok).map((x) => `${x.symbol}: ${x.error}`).join(" · ").slice(0, 300)} — the engine keeps trying; check Kite.`, key: "flatten-part", force: true });
    } catch (err) {
      this._audit("flatten", { ok: false, error: err && err.message ? err.message : String(err), why });
      this._say(null, { level: "danger", title: "The positions could not be closed", text: `${err && err.message ? err.message : err} The engine keeps trying each position; close them in Kite if this persists.`, key: "flatten-failed", force: true });
    }
  }

  /**
   * The Kill Switch: the owner's own press. Every pending order is cancelled, every position is closed at the market, the
   * engine's GTTs are removed, and the engine is switched Off. It works in any mode, because it is the owner acting.
   */
  async kill(/** @type {string} */ by = "") {
    // 6 Dec 2026 (in-depth review): the look in flight stops sending at once (a stop it placed after Exit All had read the book
    // was left on a flat position with the engine Off). It is given a moment to finish, and what it still sent is swept up after.
    this._epoch += 1;
    const halt = { at: this.now(), why: "the Kill Switch" };
    this._halt = halt;
    try {
      await this._settle(KILL_SETTLE_MS);
      const out = await this._killNow(by);
      await this._settle(16000);
      await this._killSweep(by, out);
      return out;
    } finally {
      if (this._halt === halt) this._halt = null;
    }
  }

  /** After the Kill Switch: any order of the engine's still resting (sent by a look that was already in flight) is cancelled. */
  async _killSweep(/** @type {string} */ by, /** @type {KillNowOut} */ out) {
    let st = { connected: false, enabled: false };
    try {
      st = this.trading.status();
    } catch (_) {
      return;
    }
    if (!st.connected || !st.enabled) return;
    let book;
    try {
      book = await this.trading.orders();
    } catch (_) {
      return;
    }
    let left = book.filter((/** @type {CopyRow} */ o) => V.isOurs(o.tag) && PL.LIVE.has(o.status) && !o.parentId);
    if (!left.length) return;
    // 1 Jan 2027: but not the stop of a position that is still open: its exit was refused and the stop put back a moment ago, and with the
    // engine Off nothing else guards it
    const guarding = await this._stillGuarding(left);
    left = left.filter((/** @type {CopyRow} */ o) => !guarding.has(String(o.id)));
    if (guarding.size) this._audit("kill-kept", { by, ids: [...guarding], why: "the stop of a position that could not be closed stays" });
    if (!left.length) return;
    /** @type {Result[]} */ const results = [];
    for (const o of left) {
      try {
        await this.trading.cancel(o.variety || "regular", o.id, { clientRef: this._ref() }, by || BY);
        results.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: true });
      } catch (err) {
        results.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, error: err && err.message ? err.message : String(err) });
      }
    }
    out.results = (out.results || []).concat(results);
    this._audit("kill-sweep", { by, results, why: "orders of the engine still resting after the Kill Switch (sent by a look already under way) are cancelled" });
    const failed = results.filter((x) => !x.ok);
    if (failed.length) this._say(null, { level: "danger", title: "Kill Switch: an order of the engine is still resting", text: `${failed.map((x) => `${x.symbol} order ${x.orderId}`).join(", ").slice(0, 300)} could not be cancelled. Cancel it in Kite now.`, key: "kill-sweep", force: true });
  }

  /** Which of these orders are the stops of positions still open, and not being closed right now? Unreadable positions: every resting stop. */
  async _stillGuarding(/** @type {CopyRow[]} */ rows) {
    /** @type {Set<string>} */ const keep = new Set();
    const stops = rows.filter((o) => PL.isStop(o) && o.status === "TRIGGER PENDING");
    if (!stops.length) return keep;
    for (let n = 0; n < 4; n += 1) {
      if (n) await sleep(300 * n);
      /** @type {CopyNetRow[]} */ let net;
      /** @type {CopyRow[]} */ let book;
      try {
        const [p, o] = await Promise.all([this.trading.positions(), this.trading.orders()]);
        net = /** @type {CopyNetRow[]} */ (/** @type {unknown} */ (p.net));
        book = /** @type {CopyRow[]} */ (o);
      } catch (_) {
        if (n < 3) continue;
        for (const o of stops) keep.add(String(o.id));
        return keep;
      }
      let moving = false; // the positions are behind the fills, or an exit is at work: read once more
      keep.clear();
      for (const p of net) {
        if (!p.quantity) continue;
        const side = p.quantity > 0 ? "SELL" : "BUY";
        const same = (/** @type {{ exchange: string, symbol: string, product: string }} */ o) => o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product;
        const mine = stops.filter((o) => same(o) && o.side === side);
        if (!mine.length) continue;
        if (lagOf(p, book)) {
          moving = true;
          continue;
        }
        const closing = book.filter((o) => same(o) && o.side === side && PL.LIVE.has(o.status) && !(PL.isStop(o) && o.status === "TRIGGER PENDING") && o.type === "MARKET").reduce((a, o) => a + PL.pendingOf(o), 0);
        if (closing > 0) moving = true;
        let room = Math.abs(p.quantity) - closing;
        for (const o of mine) {
          if (PL.pendingOf(o) > room) continue;
          room -= PL.pendingOf(o);
          keep.add(String(o.id));
        }
      }
      if (!moving) break;
    }
    return keep;
  }

  async _killNow(/** @type {string} */ by = "") {
    const st = this.trading.status();
    /** @type {Out2} */ const out = { sent: false, results: [], mode: "off", text: "" };
    this._audit("kill", { by, why: "the owner pressed the Kill Switch" });
    if (st.connected && st.enabled) {
      try {
        const r = await this.trading.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: this._ref() }, by || BY);
        out.sent = true;
        out.results = r.results;
        for (const tr of this.trackers.values()) {
          if (tr.gmem && tr.gmem.gtt) {
            try {
              await this.trading.deleteGtt(tr.gmem.gtt, { clientRef: this._ref() }, by || BY);
            } catch (_) {
              out.results.push({ kind: "gtt", symbol: tr.symbol, ok: false, error: "the GTT could not be removed: delete it in Kite" });
            }
          }
        }
        const failed = out.results.filter((x) => !x.ok);
        out.text = failed.length ? `${out.results.length - failed.length} done, ${failed.length} refused: ${failed.map((x) => `${x.symbol} (${x.error})`).join("; ").slice(0, 300)}. Check Kite.` : out.results.length ? `${out.results.filter((x) => x.kind === "cancel").length} orders cancelled, ${out.results.filter((x) => x.kind === "exit").length} positions closed.` : "There was nothing open.";
        this._audit("flatten", { by, ok: r.ok, results: out.results.map((x) => ({ kind: x.kind, symbol: x.symbol, quantity: x.quantity, ok: x.ok, error: x.error })), why: "the Kill Switch" });
      } catch (err) {
        out.text = `The orders could not be sent: ${err && err.message ? err.message : err}. Close your positions in Kite.`;
        this._audit("flatten", { by, ok: false, error: err && err.message ? err.message : String(err), why: "the Kill Switch" });
      }
    } else {
      out.text = st.connected ? "The Trading switch is OFF, so nothing could be sent. The engine is Off. Close your positions in Kite." : "Zerodha is not connected, so nothing could be sent. The engine is Off. Close your positions in Kite.";
    }
    const s = this.settings();
    this._recover(this.now());
    // trailing stops stay on: there is nothing left to trail, and what could not be closed still has its stop
    const stays = s.mode === "trail";
    this._settings = { ...s, mode: stays ? "trail" : "off" };
    this._saveSettings(by);
    this._saved = this._wishes();
    this.trackers.clear();
    this._say(null, { level: "danger", title: "Kill Switch pressed", text: `${out.text} ${stays ? "Trailing stops stay on for whatever is still open." : "The Risk Guardian is now Off."}`, key: "kill", force: true });
    this._persist(this.now(), true);
    this._changed();
    return out;
  }

  /* ------------------------------------------------- the Exit Guard's hand-over */

  /**
   * 6 Dec 2026: the Exit Guard is closing a position with one order of its own (a stop of this engine's turned into a closing
   * LIMIT, or a new LIMIT exit). Until exitDone(orderId) or `until`: that order is not cancelled, changed, replaced or taken for
   * a stop that fired and did not fill; any stop of this engine's for the position is kept to what is held less what that order
   * will sell (none when it sells everything); nothing else is sent to close the position beside it. orderId may be null for a
   * moment (the order is about to be sent): then nothing is changed for the position until it is known or the hand-over ends.
   * Outside Live nothing real is sent by this engine, so there is nothing to hand over (it is noted all the same).
   * Returns { ok: true, until } | { ok: false, reason }
   * @returns {ExitInProgressResult}
   */
  exitInProgress(/** @type {{ exchange: string, symbol: string, product: string, orderId?: string | null, by?: string, until?: number | null }} */ { exchange, symbol, product, orderId = null, by = "", until = null } = /** @type {{ exchange: string, symbol: string, product: string }} */ ({})) {
    const now = this.now();
    const ex = String(exchange || "").trim().toUpperCase();
    const sym = String(symbol || "").trim().toUpperCase();
    const prod = String(product || "").trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(ex) || !sym || sym.length > 60 || !/^[A-Z]{2,5}$/.test(prod)) return { ok: false, reason: "Name the position: its exchange, symbol and product." };
    const id = orderId === null || orderId === undefined || orderId === "" ? null : String(orderId).trim();
    if (id !== null && !/^[0-9A-Za-z_-]{1,40}$/.test(id)) return { ok: false, reason: "That is not an order id." };
    const asked = Number(until);
    const end = Math.min(now + HAND_MAX_MS, Number.isFinite(asked) && asked > now ? asked : now + HAND_DEFAULT_MS);
    const key = `${ex}:${sym}:${prod}`;
    /** @type {Handover2 | null | undefined} */ let h = this._handover.get(key);
    if (h && !(now < h.until)) {
      this._handover.delete(key);
      h = null;
    }
    if (!h) {
      for (const [k, x] of this._handover) if (!(now < x.until)) this._handover.delete(k);
      if (this._handover.size >= HAND_MAX) return { ok: false, reason: "Too many exits are being handed over at once." };
      h = { key, ids: new Set(), by: String(by || "").slice(0, 80), at: now, until: end };
      this._handover.set(key, h);
    }
    if (id && !h.ids.has(id)) {
      if (h.ids.size >= 20) return { ok: false, reason: "Too many orders are handed over for this position." };
      h.ids.add(id);
    }
    h.until = Math.min(now + HAND_MAX_MS, Math.max(h.until, end));
    const live = sends(this.settings().mode);
    this._audit("handover", { key, orderId: id, by: h.by, until: new Date(h.until).toISOString(), live, why: "the Exit Guard is closing this position with its own order: that order is left to it and any stop of ours is kept to what it leaves" });
    return live ? { ok: true, until: h.until } : { ok: true, until: h.until, noop: true, reason: "The Risk Guardian is not Live: it sends nothing real, so nothing needs handing over." };
  }

  /**
   * 6 Dec 2026: the Exit Guard is done with that order — the position is looked after as usual again (an order that is again a resting stop is adopted).
   * @returns {{ ok: boolean, found?: boolean, reason?: string }}
   */
  exitDone(/** @type {string | { exchange: string, symbol: string, product: string }} */ orderId) {
    if (orderId && typeof orderId === "object") {
      // the exit never went out, so there is no id: the hand-over of that position ends if nothing of it is at work (1 Jan 2027)
      const k = `${String(orderId.exchange).toUpperCase()}:${String(orderId.symbol).toUpperCase()}:${String(orderId.product).toUpperCase()}`;
      const h = this._handover.get(k);
      if (!h || h.ids.size) return { ok: true, found: false };
      this._handover.delete(k);
      this._audit("handover-done", { key: k, why: "the Exit Guard sent nothing: the position is looked after as usual again" });
      this.cue();
      return { ok: true, found: true };
    }
    const id = orderId === null || orderId === undefined ? "" : String(orderId).trim();
    if (!id) return { ok: false, reason: "No order id." };
    let found = false;
    for (const [k, h] of this._handover) {
      if (!h.ids.has(id)) continue;
      found = true;
      h.ids.delete(id);
      if (!h.ids.size) this._handover.delete(k);
      this._audit("handover-done", { key: k, orderId: id, why: "the Exit Guard is done with its order: the position is looked after as usual again" });
    }
    if (found) this.cue();
    return { ok: true, found };
  }

  /* ---------------------------------------------------------- pre-trade check */

  /**
   * Hung on TradingService.place(): would this order break a limit? Live: an order that does is refused. Paper: it is let
   * through with a warning. Orders that only close or reduce, and the engine's own orders, are never touched.
   */
  async preTrade(/** @type {AskOrder} */ order, /** @type {string} */ by) {
    const s = this.settings();
    if (by === BY || s.mode === "off" || s.mode === "trail") return null;
    const res = await this._limitsFor(order, s);
    if (res.ok || res.reduces) return res;
    this._audit("pre-trade", { symbol: order.symbol, exchange: order.exchange, side: order.side, quantity: order.quantity, by, refused: s.mode === "live", would: s.mode !== "live", checks: res.checks.filter((/** @type {{ name: string, ok: boolean, text: string }} */ c) => !c.ok), why: res.message });
    if (s.mode === "live") {
      const err = new GuardianError(/** @type {string} */ (res.message), "rg_rejected", 423);
      /** @type {GuardianError & { checks?: unknown }} */ (err).checks = res.checks;
      throw err;
    }
    this._say(null, { level: "warn", title: `${order.symbol}: this order breaks a limit`, text: `${res.message} In Live it would have been refused. Paper: it was let through.`, key: `pre-${order.symbol}`, force: true });
    return res;
  }

  /**
   * 5 Dec 2026, for Chat Trade (docs/architecture/28-chat-trade.md): the same pre-trade limits as preTrade(), asked BEFORE a
   * confirmation card is shown, so the card can say what the Guardian would decide. Side-effect free: nothing is written to
   * the audit, nothing is said, nothing is refused. The order itself still meets preTrade() when it is sent.
   * Returns { mode, ok, reduces, message, checks } — or { mode: "off" } when the Guardian is off
   * @returns {Promise<Res>}
   */
  async check(/** @type {AskOrder} */ order) {
    const s = this.settings();
    if (s.mode === "off" || s.mode === "trail") return { mode: "off", ok: true, checks: [] }; // no limit of its own on an entry
    const res = await this._limitsFor(order, s);
    return { mode: s.mode, ...res };
  }

  /**
   * The pre-trade limits for one order (shared by preTrade and check). Reads only.
   * @returns {Promise<Res>}
   */
  async _limitsFor(/** @type {AskOrder} */ order, /** @type {Settings} */ s) {
    const now = this.now();
    let net = this._net && now - Number(this._readAt) < 3000 ? this._net : null;
    if (!net) {
      try {
        net = (await this.trading.positions()).net;
      } catch (_) {
        net = this._net || [];
      }
    }
    const px = Number(order.price) > 0 ? order.price : Number(order.trigger) > 0 ? order.trigger : Number(order.refPrice) > 0 ? order.refPrice : null;
    /** @type {Snap} */ const snap = { capital: this._capital, positions: net, lock: this.dayRec && this.dayRec.day === M.istDay(now) ? this.dayRec.lock : null, block: this.periods ? this.periods.block : null, sector: sectorOf(order.symbol), sectorOf, lot: 1, multiplier: 1, stopDistance: null, costPerShare: 0, marginRequired: null, marginAvailable: null };
    let price = px;
    try {
      const side = order.side === "SELL" ? "short" : "long";
      const feed = await this.feeds.read({ key: `${keyOf(order)}:pre`, exchange: order.exchange, symbol: order.symbol, product: order.product, quantity: order.side === "SELL" ? -order.quantity : order.quantity, average: /** @type {number | null} */ (px), last: /** @type {number | null} */ (px), readAt: now, entryAt: now });
      this.feeds.forget(`${keyOf(order)}:pre`);
      if (!price && Number(feed.last) > 0) price = feed.last;
      snap.lot = feed.lot;
      if (Number(price) > 0) {
        snap.costPerShare = this._costPerShare(order, order.quantity, /** @type {number} */ (price));
        const st = T.start({ side, entry: /** @type {number} */ (price), qty: order.quantity, entryAt: now }, feed.ctx(side, { costPerShare: snap.costPerShare, fallbackPct: s.engine.fallbackPct }), this.paramsFor(order).params);
        if (!st.fallback) snap.stopDistance = st.R;
      }
    } catch (_) {
      /* without a reading the distance-based check is left out, and says so below */
    }
    const pf = this.paramsFor(order);
    const res = L.preTrade({ ...order, price: /** @type {number} */ (price) }, snap, { ...s.limits, riskPerTradePct: pf.riskPct });
    if (res.reduces) return res;
    // 6 Dec 2026 (in-depth review): a delivery SELL of shares already held in the HOLDINGS only reduces risk — on a locked day it
    // was refused as a "new entry" (the holdings are not in Kite's positions)
    if (order.product === "CNC" && order.side === "SELL" && (order.exchange === "NSE" || order.exchange === "BSE") && (!res.ok || this._fundsFailedAt)) {
      try {
        const h = heldOf(await this.trading.holdings(), order);
        if (h.qty > 0 && Number(order.quantity) <= h.qty) return { ok: true, code: "", message: "", checks: [{ name: "Reduces a position", ok: true, text: `A sale of shares already held (${h.qty} in the holdings) is never blocked.` }], maxQty: null, reduces: true };
      } catch (_) {
        /* the holdings could not be read: the order is judged as it stands */
      }
    }
    return this._capitalCheck(res, s);
  }

  /**
   * 6 Dec 2026: Zerodha's funds could not be read and no capital is known — a new entry cannot be checked against the limits.
   * @returns {Res}
   */
  _capitalCheck(/** @type {Res} */ res, /** @type {Settings} */ s) {
    if (!res || res.ok === undefined || res.reduces) return res;
    if (this._capital > 0 || !this._fundsFailedAt || (s.limits.capitalSource === "fixed" && s.limits.capitalFixed > 0)) return res;
    const text = "Zerodha's funds could not be read and no capital is known, so the loss limit and the risk per trade cannot be checked. New entries wait until Zerodha answers (or set a fixed capital in the settings).";
    const checks = (res.checks || []).filter((/** @type {{ name: string, ok: boolean, text: string }} */ c) => c.name !== "Capital").concat([{ name: "Capital", ok: false, text }]);
    const bad = checks.filter((/** @type {{ name: string, ok: boolean, text: string }} */ c) => !c.ok);
    return { ...res, ok: false, code: "rg_rejected", checks, message: `Risk Guardian: ${bad.map((/** @type {{ name: string, ok: boolean, text: string }} */ c) => `${c.name} — ${c.text}`).join(" ")}` };
  }

  /* ------------------------------------------------------- state on the disk */

  _persist(/** @type {number} */ now, /** @type {boolean} */ force = false) {
    if (!force && now - this._savedAt < 1500) return;
    this._savedAt = now;
    try {
      const trackers = [...this.trackers.values()].map((t) => ({ key: t.key, day: M.istDay(now), tag: t.tag, side: t.side, entryAt: t.entryAt, seenAt: t.seenAt, state: t.state, mem: t.mem, gmem: t.gmem, sized: t.sized, shadows: t.shadows, mfePeak: t.mfePeak, slice: t.slice, exitIds: t.exitIds || [], exitHow: t.exitHow || {}, bookDue: t.bookDue || null, paper: t.paper, outSeen: t.outSeen, waived: t.waived || null, forgiven: t.forgiven || [] })).concat(/** @type {any[]} */ ([...(this._saved || new Map()).values()].filter((t) => t && t.wish && !this.trackers.has(t.key))));
      /** @type {Partial<NonNullable<typeof this.dayRec>>} */ const { fresh, ...day } = this.dayRec || {};
      this.docs.write(STATE, { v: VERSION, at: new Date(now).toISOString(), trackers, day: this.dayRec ? day : this._savedDay || null, capital: this._capital, capitalGood: this._capitalGood || null });
    } catch (err) {
      this.log.error("[risk guardian] the state could not be saved:", err && err.message ? err.message : err);
    }
  }

  /**
   * 1 Jan 2027: a stop the owner cancelled stays cancelled for as long as the position is open, also over a change of mode or the Kill Switch:
   * the rest of a position's notes goes, and a fresh trail began with a new stop.
   * @returns {Map<string, ReadTracker>}
   */
  _wishes() {
    const day = M.istDay(this.now());
    /** @type {Map<string, ReadTracker>} */ const keep = new Map();
    for (const [k, t] of this._saved || []) if (t && t.waived && t.day === day && !this.trackers.has(k)) keep.set(k, { ...t, wish: true });
    for (const t of this.trackers.values()) if (t.waived) keep.set(t.key, { key: t.key, day, side: t.side, outSeen: t.outSeen, waived: t.waived, forgiven: t.forgiven || [], wish: true, state: { qty: t.qty } });
    return keep;
  }

  /** Once, before anything else is done after a start: what was known is read back, to be checked against the broker. */
  _recover(/** @type {number} */ now) {
    if (this._recovered) return;
    this._recovered = true;
    this._saved = new Map();
    try {
      const st = this.docs.read(STATE, null);
      if (!st || !Array.isArray(st.trackers)) return;
      for (const t of st.trackers) if (t && t.key) this._saved.set(t.key, t);
      // 6 Dec 2026: the last capital read from Zerodha (any day) — the stand-in when the funds cannot be read
      if (st.capitalGood && st.capitalGood.value > 0 && !this._capitalGood) this._capitalGood = { value: Number(st.capitalGood.value), at: Number(st.capitalGood.at) || 0 };
      if (st.day && st.day.day === M.istDay(now)) {
        this._savedDay = st.day;
        if (!(this._capital > 0) && st.capital > 0) this._capital = st.capital;
      }
      if (this._saved.size) this._audit("recover", { positions: [...this._saved.keys()], why: "the engine started: its last known state is checked against Zerodha's positions and orders before anything is sent" });
    } catch (err) {
      this.log.error("[risk guardian] the saved state could not be read:", err && err.message ? err.message : err);
    }
  }

  /* ------------------------------------------------------------- the screens */

  state() {
    const now = this.now();
    const s = this.settings();
    let st = { enabled: false, connected: false };
    try {
      st = this.trading.status();
    } catch (_) {
      /* shown as not connected */
    }
    const positions = [...this.trackers.values()].map((t) => {
      const stt = t.state;
      const cost = this._costPerShare(t, t.qty, t.entry);
      const money = stt ? T.money({ ...stt, qty: t.qty * t.multiplier }, cost) : { atRisk: null, locked: null };
      const dist = stt && t.last > 0 ? Math.abs(t.last - stt.stop) : null;
      const cover = t.cover || { qty: t.qty, covered: 0, stop: null, by: "none" };
      const out = t.paper.fills.length ? { qty: M.sum(t.paper.fills.map((/** @type {Fill} */ f) => f.qty)), price: M.round2(M.sum(t.paper.fills.map((/** @type {Fill} */ f) => f.price * f.qty)) / M.sum(t.paper.fills.map((/** @type {Fill} */ f) => f.qty))), how: t.paper.fills[t.paper.fills.length - 1].how, at: t.paper.fills[t.paper.fills.length - 1].at } : null;
      return {
        key: t.key, symbol: t.symbol, exchange: t.exchange, product: t.product, segment: segmentOf(t), side: t.side, qty: t.qty, entry: t.entry, last: t.last,
        stop: stt ? stt.stop : null, initialStop: stt ? stt.initialStop : null, stage: stt ? stt.stage : "none", gainR: stt ? M.round2(/** @type {number} */ (stt.gainR)) : null, k: stt ? M.round2(/** @type {number} */ (stt.k)) : null,
        atRisk: money.atRisk, locked: money.locked, distance: dist !== null ? { rs: M.round2(dist), pct: Math.round((dist / t.last) * 10000) / 100 } : null,
        reason: stt ? stt.reason : "", fallback: Boolean(stt && stt.fallback), illiquid: Boolean(stt && stt.illiquid), clamped: Boolean(stt && stt.clamped), stale: Boolean(t.feed && t.feed.stale),
        profile: t.profile || null, calibrated: t.calibrated || null, paramsFrom: t.paramsFrom || [], params: t.params || null,
        cover: { ...cover, kind: V.carries(t.product) ? "GTT" : "stop order" }, protected: s.mode === "paper" ? cover.covered >= (t.paper.qty || 0) && t.paper.qty > 0 : cover.covered >= t.qty,
        want: t.want || null, closing: t.closing ? t.closing.why : "", risk: t.risk || null, tick: t.feed ? t.feed.tick : null, source: t.feed ? t.feed.source : "",
        paper: s.mode === "paper" ? { qty: t.paper.qty, out, orders: t.paper.orders.filter((/** @type {PaperOrder} */ o) => o.pending > 0).map((/** @type {Order} */ o) => ({ id: o.id, type: o.type, trigger: o.trigger, price: o.price, quantity: o.pending })) } : null,
        // 6 Dec 2026 (additive): a row behind the order book, shares carried in the holdings, an exit handed over to the Exit Guard
        lagging: t.lagging ? new Date(t.lagging).toISOString() : null, holding: t.holding ? t.holding.qty : null, handover: t.handover || null,
        waived: t.waived ? new Date(t.waived.at).toISOString() : null, // the owner cancelled its stop: none is placed again
      };
    });
    const d = this.dayRec && this.dayRec.day === M.istDay(now) ? this.dayRec : null;
    return {
      at: new Date(now).toISOString(), now, version: VERSION, mode: s.mode, liveWords: LIVE_WORDS, why: this._why,
      tradingOn: Boolean(st.enabled), connected: Boolean(st.connected), settings: s,
      presets: Object.fromEntries(Object.entries(PRESETS).map(([k, v]) => [k, { label: v.label, note: v.note }])), segments: SEGMENTS,
      ranges: { limits: L.RANGE, trail: T.LIMITS, engine: ENGINE_RANGE }, defaults: { limits: L.DEFAULTS, trail: T.DEFAULT_PARAMS, engine: ENGINE },
      health: { ...this._health, counts: { ...this._counts, minute: this._counts.minute.length }, limits: { perSecond: s.engine.maxOrdersPerSecond, zerodhaPerSecond: V.PER_SECOND, perMinute: V.PER_MINUTE, perDay: V.PER_DAY, modsPerOrder: V.MAX_MODS }, rulesAsOf: V.AS_OF },
      day: d ? { day: d.day, capital: d.capital, gross: d.gross, charges: d.charges, chargeParts: d.chargeParts || null, net: d.net, peak: d.peak, floor: d.floor, activated: d.activated, keepPct: d.keepPct, lossLimit: d.lossLimit, activateAt: d.activateAt, targetAt: d.targetAt, tighten: d.tighten, lock: d.lock } : null,
      periods: this.periods, halt: s.halt, left: s.left || null, positions, alerts: this.alerts.slice(-20).reverse(),
      // 6 Dec 2026 (additive): standing by for another server, the Kite session gone, the stand-in capital, hand-overs in force
      standby: this._standby ? { since: new Date(this._standby.since).toISOString(), why: this._standby.why } : null,
      offline: this._offline ? { since: new Date(this._offline.since).toISOString() } : null,
      capitalFrom: this._capitalFrom || null,
      handovers: [...this._handover.values()].filter((h) => now < h.until).map((h) => ({ key: h.key, ids: [...h.ids], by: h.by, until: new Date(h.until).toISOString() })),
    };
  }

  /** Closed trades, newest first, with what each model would have done. */
  record(/** @type {{ limit?: number }} */ { limit = 100 } = {}) {
    const all = this.docs.items(TRADES).sort((/** @type {Shape5} */ a, /** @type {Shape5} */ b) => (a.exitAt < b.exitAt ? 1 : -1));
    return { total: all.length, trades: all.slice(0, Math.max(1, Math.min(500, Number(limit) || 100))), models: this.models(), days: this.docs.items(DAYS).sort((/** @type {{ day: string }} */ a, /** @type {{ day: string }} */ b) => (a.day < b.day ? 1 : -1)).slice(0, 60) };
  }

  /** For the live channel: changes exactly when a page should read again. */
  fingerprint() {
    const s = this.settings();
    const d = this.dayRec;
    return [s.mode, s.preset, s.halt ? 1 : 0, s.shadow.variant, this._why, this._health.brokerOk, this._standby ? 1 : 0, this._offline ? 1 : 0, this.alerts.length ? this.alerts[this.alerts.length - 1].at : 0, d ? [Math.round(d.net), d.floor, d.lock ? d.lock.kind : 0] : 0, [...this.trackers.values()].map((t) => [t.key, t.qty, t.state ? [t.state.stop, t.state.stage] : 0, t.cover ? [t.cover.covered, t.cover.by] : 0, t.paper.qty, t.closing ? 1 : 0])];
  }
}

module.exports = { RiskGuardian, GuardianError, VERSION, BY, SETTINGS, STATE, AUDIT, TRADES, DAYS, MODES, LIVE_WORDS, PRESETS, SEGMENTS, VARIANTS, ENGINE, defaults, cleanSettings, keyOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../trading/lease").TradingLease>} TradingLease */
/** @typedef {InstanceType<typeof import("../trading/service").TradingError>} TradingError */
/** @typedef {InstanceType<typeof import("../trading/service").TradingService>} TradingService */
/** @typedef {InstanceType<typeof import("./feeds").Feeds>} Feeds */
/** @typedef {import("../types/records").Stored} ReadTracker */
/** @typedef {import("../live").PublishOut} PublishOut */
/** @typedef {import("../trading/broker").GttOut} GttOut */
/** @typedef {import("../trading/readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("../trading/readcache").CopyRow} CopyRow */
/** @typedef {import("../trading/service").OnceResult} OnceResult */
/** @typedef {import("../trading/service").StatusOut} StatusOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./context").AtOut} AtOut */
/** @typedef {import("./limits").CleanOut} CleanOut */
/** @typedef {import("./profile").NoiseAtOut} NoiseAtOut */
/** @typedef {import("./profile").TableOut} TableOut */
/** @typedef {import("./trail").CleanParamsOut} CleanParamsOut */
/** @typedef {import("./trail").FloorOfOut} FloorOfOut */
/** @typedef {Record<string, number>} CleanOverrideOut */
/** @typedef {NonNullable<NonNullable<ReturnType<RiskGuardian["state"]>>["presets"]>} StatePresets */
/** @typedef {NonNullable<NonNullable<ReturnType<RiskGuardian["state"]>>["segments"]>} StateSegments */
/** @typedef {NonNullable<NonNullable<ReturnType<RiskGuardian["state"]>>["ranges"]>} StateRanges */
/** @typedef {NonNullable<NonNullable<ReturnType<RiskGuardian["state"]>>["defaults"]>} StateDefaults */
/** @typedef {NonNullable<NonNullable<ReturnType<RiskGuardian["state"]>>["health"]>} StateHealth */
/** @typedef {NonNullable<ReturnType<RiskGuardian["_overlay"]>>[number]} OverlayRow */
/** @typedef {{ key: string, exchange: string, symbol: string, product: string, side: string, qty: number, multiplier: number, entry: number, entryAt: number, seenAt: number, tag: string, pulled?: { type: string, trigger: number, price: number } | null, standAt?: number, state: State | null, mem: Mem, gmem: Gmem, cover?: Cover | null, sized: boolean, closing: { how: string, why: string } | null, last: number, shadows?: NewShadowsOut | null, paper: Paper, recovered?: boolean, offSaid?: boolean, waived?: { at: number, id: string } | null, forgiven?: string[], ownSince?: number, mfePeak: number, slice: number, exitAt?: number, hitSince: number | null, outSeen?: number, feed?: TrackerFeed, params?: CleanParamsOut, paramsFrom?: string[], calibrated?: Calibrated | null, profile?: TrackerProfile, want?: Want | null, holding?: { qty: number, at: number }, risk?: { maxRisk: number, allowed: number, pct: number }, waitSince?: number, exitUnsure?: Unsure | null, noRecord?: boolean, handover?: Handover | null, lagging?: number | null, cancelFails?: number, cutAt?: number, cutFails?: number, book?: { held: number } | null, exitFails?: number, exitRetryAt?: number, exitIds?: string[], exitWhy?: string, exitHow?: Record<string, string>, exitFailAt?: number, bookDue?: { qty: number } | null }} Tracker */
/** @typedef {import("./trail").State} State */
/** @typedef {import("./plan").Memory} Mem */
/** @typedef {{ at: number, clearAt: number, quantity: number, trigger?: number, side?: string, known?: string[] }} Unsure */
/** @typedef {import("./plan").GttMem} Gmem */
/** @typedef {import("./plan").Cover} Cover */
/** @typedef {NonNullable<ReturnType<RiskGuardian["_newShadows"]>>} NewShadowsOut */
/** @typedef {{ seq: number, orders: PaperOrder[], over: Record<string, OverRow>, gtt: PaperGtt | null, qty: number, fills: Fill[], outAt: number | null }} Paper */
/** @typedef {{ id?: string | number, status?: string, variety?: string, exchange?: string, symbol: string, side: string, type?: string, product?: string, quantity: number, pending: number, filled: number, cancelled?: number, trigger: number | null, price?: number | null, tag?: string, legs?: number, refPrice?: number | null }} Order */
/** @typedef {{ at: number, qty: number, price: number, how: string, why: string }} Fill */
/** @typedef {import("./feeds").Feed} Feed */
/** @typedef {import("./profile").Profile} Profile */
/** @typedef {{ kind: string, trigger: number, price: number | null, why: string, ok: boolean }} Want */
/** @typedef {{ by: string, until: number, ids: string[], pending: number }} Handover */
/** @typedef {Partial<Omit<typeof ENGINE, 'oversize'>> & { oversize?: string }} Input */
/** @typedef {Partial<Omit<Settings, 'limits' | 'trail' | 'engine' | 'alerts' | 'shadow' | 'segments' | 'symbols' | 'preset'>> & { preset?: string, limits?: Partial<CleanOut>, trail?: import("./trail").Input, engine?: Input, alerts?: Partial<Settings['alerts']>, shadow?: Partial<Shadow>, segments?: Record<string, object>, symbols?: Record<string, object> }} Input2 */
/** @typedef {{ on: boolean, autoPromote: boolean, variant: string, since: string | null }} Shadow */
/** One thing said: what the pages, the phone and the mail are given. @typedef {{ at: string, level: string, title: string, text: string, symbol: string, paper: boolean }} Said */
/** @typedef {{ trading: TradingService, feeds: Feeds, docs: FileDocs, publish?: (() => PublishOut) | null, notify?: ((text: string, a?: Said) => unknown) | null, mail?: ((o: unknown) => unknown) | null, isTradingDay?: ((d: string) => boolean) | null, journalDays?: ((o: { fromDay: string, toDay: string }) => FinishedDay[]) | null, lease?: TradingLease | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {Record<string, unknown>} Data */
/** @typedef {Partial<import("./limits").CleanOut>} Limits */
/** @typedef {import("./trail").Input} Trail */
/** @typedef {{ kind: string, symbol: string, quantity?: number, ok: boolean, error?: string, orderId?: string, product?: string, side?: string, stopsWithdrawn?: string[] }} Result */
/** @typedef {{ now: number, s: Settings, mode: string, canSend: boolean, orders: CopyRow[], book: CopyRow[], gtts: GttOut[] | null, epoch: number, leased: boolean, cancelled: Set<string>, over?: boolean }} Env */
/** @typedef {{ at: string, id: string, status: string, symbol: string, side: string, filled: number, quantity: number, average: number, message: string, exchange: string, product: string, seq: number }} Update */
/** @typedef {NonNullable<ReturnType<typeof heldOf>>} HeldOfOut */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number }} Pos */
/** @typedef {import("./trail").Ctx} Ctx */
/** @typedef {import("./profile").Profile} Profile2 */
/** @typedef {import("./profile").Profile["noise"]} Noise */
/** @typedef {{ id: string, key: string, symbol: string, exchange: string, product: string, side: string, qty: number, entry: number, entryAt: string, exitAt: string, day: string, mode: string, exit: number, net: number, charges: number, peak: number, capturable: number, capture: number | null, initialStop: number, lastStop: number, R: number, stage: string, fallback: boolean, profile: string, calibrated: boolean, variant: string, models: Models, paper: Paper2 | null }} Shape5 */
/** @typedef {{ base: { exit: number, stopped: boolean, net: number }, tighter: { exit: number, stopped: boolean, net: number }, wider: { exit: number, stopped: boolean, net: number }, fixed: { exit: number, stopped: boolean, net: number } }} Models */
/** @typedef {{ exit: number | null, out: boolean, net: number | null, fills: Fill[], would: number | null }} Paper2 */
/** @typedef {import("./limits").Lock} Lock */
/** @typedef {NonNullable<Awaited<ReturnType<RiskGuardian["_killNow"]>>>} KillNowOut */
/** @typedef {{ ok: boolean, code?: string, message?: string, checks: { name: string, ok: boolean, text: string }[], maxQty?: number | null, reduces?: boolean, mode?: string }} Res */
/** @typedef {import("./limits").DayNet} FinishedDay */
/** @typedef {{ label: string, note: string, limits: Limits, trail: { tightenFrom?: number, fade?: number, lastMult?: number } }} Conservative */
/** @typedef {{ key: string, ids: Set<string>, by: string, at: number, until: number }} Handover2 */
/** @typedef {{ at: string, level: string, title: string, text: string, symbol: string, paper: boolean }} Alert */
/** @typedef {{ day: string, sent: number, placed: number, modified: number, cancelled: number, exits: number, held: number, minute: number[] }} CountsState */
/** @typedef {{ brokerOk: boolean, downSince: number | null, lastOkAt: number | null, lastTickAt: number | null, lastUpdateAt: number | null, error: string }} HealthState */
/** @typedef {{ name: string, label: string, n: number, net: number, capture: number | null, maxDrawdown: number, inUse: boolean }} Out */
/** @typedef {{ sent: boolean, results: Result[], mode: string, text: string }} Out2 */
/** @typedef {import("./limits").Snap} Snap */
/** @typedef {{ buy: number, sell: number, shownBuy: number, shownSell: number }} LagOfResult */
/** @typedef {{ ok: boolean, orderId?: string, gttId?: number | null, held?: boolean, standby?: boolean, urgent?: boolean, budget?: boolean, blocked?: boolean, halted?: boolean, error?: string, code?: string, uncertain?: boolean, waitMs?: number }} DoResult */
/** @typedef {{ ok: boolean, until?: number, noop?: boolean, reason?: string }} ExitInProgressResult */
/** @typedef {{ v: string, mode: string, preset: string, limits: CleanOut, trail: CleanParamsOut, segments: Record<string, CleanOverrideOut>, symbols: Record<string, CleanOverrideOut>, engine: typeof ENGINE, alerts: { app: boolean, telegram: boolean, email: boolean }, shadow: Shadow, halt?: Halt | null, left?: Left | null, asked?: string }} Settings the whole of the stored settings */
/** @typedef {{ at: string, capital: number | null, floor: number }} Halt the capital-floor halt, lifted only by hand */
/** @typedef {{ at: string, orders: LeftOrder[], gtts: { id: number, symbol: string }[] }} Left the stops left at Zerodha when the engine was taken out of Live */
/** @typedef {{ id: string, variety: string, symbol: string, side: string, quantity: number, trigger: number, product?: string }} LeftOrder */
/** @typedef {import("./plan").Action & { how?: string, follows?: boolean }} Act one thing the planner asks to be done */
/** @typedef {{ id: string, status: string, variety: string, exchange: string, symbol: string, side: string, type: string, product: string, quantity: number, pending: number, filled: number, cancelled: number, trigger: number, price: number, tag: string }} PaperOrder an order of the pretend book */
/** @typedef {{ cancelled?: boolean, trigger?: number, price?: number | null, quantity?: number }} OverRow what Paper would have done to a real order */
/** @typedef {{ id: number, status: string, legs: number, exchange: string, symbol: string, side: string, quantity: number, trigger: number, price: number | null }} PaperGtt */
/** @typedef {Awaited<ReturnType<TradingService["holdings"]>>} HoldingRows */
/** @typedef {Parameters<Parameters<TradingService["stream"]>[0]>[0]} StreamEvent */
/** @typedef {{ exchange: string, symbol: string, product: string, multiplier?: number }} InstrumentRow */
/** @typedef {{ accepted: boolean, at: number | string | null, reasons: string[], trades: number | null }} Calibrated what the calibration said of this stock */
/** @typedef {{ quality: string, sessions: number | null, asOf: number | string | null, pullbacks: number | null }} TrackerProfile */
/** @typedef {{ stale: boolean, age: number | null, tick: number, tickFrom: string, lot: number, kind: string, source: string, bid: number | null, ask: number | null, squareOffAt: number, minutesLeft: number, lowerCircuit?: number | null, upperCircuit?: number | null }} TrackerFeed */
/** @typedef {{ exchange: string, symbol: string, side: string, product: string, quantity: number, type?: string, price?: number | null, trigger?: number | null, refPrice?: number | null }} AskOrder the order a person asks to place */
/** @typedef {import("../types/trading").Trade} Fill2 one fill at the broker */
