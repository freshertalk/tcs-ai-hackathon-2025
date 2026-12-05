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
const M = require("./math");
const T = require("./trail");
const L = require("./limits");
const V = require("./venue");
const PL = require("./plan");
const { sectorOf } = require("../market/sectors");
const { baseOf } = require("../trading/discipline");

const VERSION = "rg-1";
const BY = "risk-guardian";
const SETTINGS = "riskguardian/settings.json";
const STATE = "riskguardian/state.json";
const AUDIT = "riskguardian/audit";
const TRADES = "rg_trades";
const DAYS = "rg_days";
const CALIBRATION = "rg_calibration";
const MODES = ["off", "paper", "live"];
const LIVE_WORDS = "GO LIVE";
const TICK_MS = 2000;
const FAST_MS = 700;
const IDLE_MS = 60000;
const FUNDS_MS = 60000;
const TRADES_MS = 20000;
const ALERT_GAP_MS = 60000;
const KEEP_TRADES = 2000;
const PROMOTE_MIN = 40;

const ENGINE = { unprotectedSecs: 5, stuckSecs: 3, minImproveTicks: 2, minImprovePct: 0.05, minGapSecs: 1.5, squareOffLeadMin: 5, oversize: "reduce", limitBufferPct: 0.5, optionBufferPct: 5, gttBufferPct: 1, maxOrdersPerSecond: 5, fallbackPct: 2 };
const ENGINE_RANGE = { unprotectedSecs: [2, 60], stuckSecs: [1, 30], minImproveTicks: [1, 50], minImprovePct: [0.01, 1], minGapSecs: [0.5, 60], squareOffLeadMin: [1, 60], limitBufferPct: [0.1, 5], optionBufferPct: [1, 25], gttBufferPct: [0.25, 10], maxOrdersPerSecond: [1, 8], fallbackPct: [0.5, 10] };

// A preset sets the money limits and how eagerly a winning trade is tightened. The four dials the weekly calibration tunes
// per stock (the band's multiplier and percentile, break-even, how far the tightening goes) are left to it.
const PRESETS = {
  conservative: { label: "Conservative", note: "Half a percent a trade, an early profit floor that keeps more, quicker tightening.", limits: { riskPerTradePct: 0.5, dailyLossPct: 1.5, lockActivatePct: 0.75, lockKeepPct: 60, lockStepPct: 1.5, lockKeepStepPct: 75, maxOpen: 3, weeklyLossPct: 4, monthlyLossPct: 8 }, trail: { tightenFrom: 1.5, fade: 0.7, lastMult: 0.6 } },
  balanced: { label: "Balanced", note: "One percent a trade, the floor from +1% keeping half (70% above +2%), a 2% daily loss limit.", limits: {}, trail: {} },
  aggressive: { label: "Aggressive", note: "One and a half percent a trade, a later floor that keeps less, more room for a running trade.", limits: { riskPerTradePct: 1.5, dailyLossPct: 3, lockActivatePct: 1.5, lockKeepPct: 40, lockStepPct: 3, lockKeepStepPct: 60, maxOpen: 8, weeklyLossPct: 7, monthlyLossPct: 12 }, trail: { tightenFrom: 3, fade: 0.85, lastMult: 0.8 } },
};
const SEGMENTS = { intraday: "Stocks, intraday (MIS)", delivery: "Stocks, delivery (CNC)", futures: "Futures", options: "Options" };
// the two alternatives that run in shadow beside the model in use, and the plain trail everything is measured against
const VARIANTS = {
  base: { label: "As calibrated", apply: (p) => p },
  tighter: { label: "Tighter", apply: (p) => T.cleanParams({ ...p, mult: p.mult * 0.8, tightenFrom: p.tightenFrom - 0.5 }) },
  wider: { label: "Wider", apply: (p) => T.cleanParams({ ...p, mult: p.mult * 1.25, pct: p.pct + 0.1 }) },
};
const FIXED_PCT = 0.5;
// which way is "looser" for each limit: while the market is open a limit may be tightened, never loosened
const LOOSER = { riskPerTradePct: 1, dailyLossPct: 1, lockActivatePct: 1, lockStepPct: 1, weeklyLossPct: 1, monthlyLossPct: 1, maxOpen: 1, maxSymbolPct: 1, maxSectorPct: 1, maxLots: 1, lockKeepPct: -1, lockKeepStepPct: -1, capitalFloor: -1 };

class GuardianError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const keyOf = (p) => `${p.exchange}:${p.symbol}:${p.product}`;
const segmentOf = (p) => (L.kindOf(p.exchange, p.symbol) === "option" ? "options" : L.kindOf(p.exchange, p.symbol) === "future" ? "futures" : p.product === "MIS" ? "intraday" : "delivery");
const rs = (x) => `${x < 0 ? "−" : ""}₹${(Math.round(Math.abs(x) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const better = (side, a, b) => (side === "short" ? a < b : a > b);

function defaults() {
  return { v: VERSION, mode: "paper", preset: "balanced", limits: L.clean({}), trail: T.cleanParams({}), segments: {}, symbols: {}, engine: { ...ENGINE }, alerts: { app: true, telegram: false, email: false }, shadow: { on: true, autoPromote: true, variant: "base", since: null }, halt: null };
}

function cleanEngine(input, base) {
  const out = { ...base };
  for (const k of Object.keys(ENGINE_RANGE)) {
    const v = input && input[k] !== undefined && input[k] !== "" && input[k] !== null ? Number(input[k]) : NaN;
    if (Number.isFinite(v)) out[k] = M.clamp(v, ENGINE_RANGE[k][0], ENGINE_RANGE[k][1]);
  }
  out.maxOrdersPerSecond = Math.round(out.maxOrdersPerSecond);
  if (input && (input.oversize === "reduce" || input.oversize === "alert")) out.oversize = input.oversize;
  return out;
}

/** An override holds only the dials it names, each inside its range. */
function cleanOverride(input) {
  const out = {};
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
function cleanSettings(input = {}, prev = null) {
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
  if (input.alerts && typeof input.alerts === "object") for (const k of ["app", "telegram", "email"]) if (input.alerts[k] !== undefined) out.alerts[k] = Boolean(input.alerts[k]);
  if (input.shadow && typeof input.shadow === "object") for (const k of ["on", "autoPromote"]) if (input.shadow[k] !== undefined) out.shadow[k] = Boolean(input.shadow[k]);
  if (input.segments && typeof input.segments === "object") for (const k of Object.keys(SEGMENTS)) if (input.segments[k] !== undefined) out.segments[k] = cleanOverride(input.segments[k]);
  if (input.symbols && typeof input.symbols === "object") {
    for (const [sym, o] of Object.entries(input.symbols).slice(0, 200)) {
      const s = String(sym).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9&_.-]{0,39}$/.test(s)) continue;
      const c = cleanOverride(o);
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
  constructor({ trading, feeds, docs, publish = null, notify = null, mail = null, isTradingDay = null, journalDays = null, now = () => Date.now(), log = console } = {}) {
    super();
    Object.assign(this, { trading, feeds, docs, publish, notify, mail, isTradingDay, journalDays, now, log });
    this.trackers = new Map();
    this.dayRec = null;
    this.periods = null;
    this.alerts = [];
    this._alertAt = new Map();
    this._settings = null;
    this._seq = 0;
    this._bucket = { tokens: 0, at: 0 };
    this._counts = { day: "", sent: 0, placed: 0, modified: 0, cancelled: 0, exits: 0, held: 0, minute: [] };
    this._health = { brokerOk: true, downSince: null, lastOkAt: null, lastTickAt: null, lastUpdateAt: null, error: "" };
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

  settings() {
    if (!this._settings) {
      let saved = null;
      try {
        saved = this.docs.read(SETTINGS, null);
      } catch (_) {
        saved = null;
      }
      const s = saved && saved.settings ? saved.settings : null;
      this._settings = s ? cleanSettings({ limits: s.limits, trail: s.trail, engine: s.engine, alerts: s.alerts, shadow: s.shadow, segments: s.segments, symbols: s.symbols }, { ...defaults(), mode: MODES.includes(s.mode) ? s.mode : "paper", preset: PRESETS[s.preset] ? s.preset : "balanced", halt: s.halt || null, left: s.left || null, shadow: { ...defaults().shadow, ...(s.shadow || {}) } }) : defaults();
    }
    return this._settings;
  }

  _saveSettings(by) {
    this.docs.write(SETTINGS, { settings: this._settings, changedAt: new Date(this.now()).toISOString(), changedBy: by });
  }

  setSettings(patch = {}, by = "") {
    const before = this.settings();
    const next = cleanSettings(patch, before);
    // a limit that is about to bite cannot be argued with in the heat of the session: it can be loosened after the close
    if (before.mode !== "off" && this._marketHours(this.now())) {
      const looser = Object.keys(LOOSER).filter((k) => (next.limits[k] - before.limits[k]) * LOOSER[k] > 1e-9);
      if (before.limits.checkMargin && !next.limits.checkMargin) looser.push("checkMargin");
      if (looser.length) throw new GuardianError(`While the market is open a limit can be tightened but not loosened (${looser.join(", ")}). Change it after the close.`, "market_hours", 423);
    }
    next.mode = before.mode; // the mode has its own door (setMode)
    next.halt = before.halt;
    next.left = before.left || null;
    this._settings = next;
    this._saveSettings(by);
    this._audit("settings", { by, preset: next.preset, limits: next.limits, trail: next.trail, engine: next.engine, why: "the owner changed the settings" });
    this._changed();
    return next;
  }

  /**
   * Off / Paper / Live. Live needs the owner (the route checks who), the typed words, and the Trading switch ON.
   */
  async setMode(mode, { confirm = "", owner = false } = {}, by = "") {
    if (!MODES.includes(mode)) throw new GuardianError("Choose Off, Paper or Live.");
    const s = this.settings();
    if (mode === s.mode) return s;
    if (mode === "live") {
      if (!owner) throw new GuardianError("Only the owner can switch the Risk Guardian to Live.", "owner_only", 403);
      if (String(confirm).trim().toUpperCase() !== LIVE_WORDS) throw new GuardianError(`Type ${LIVE_WORDS} to confirm. In Live the engine places, changes and cancels real stop orders, and closes positions, by itself.`, "unconfirmed");
      const st = this.trading.status();
      if (!st.connected) throw new GuardianError("Zerodha is not connected. Log in to Kite first.", "not_connected", 409);
      if (!st.enabled) throw new GuardianError("The Trading switch is OFF. Turn it on first: without it no stop can be placed.", "trading_off", 423);
    }
    const from = s.mode;
    this._settings = { ...s, mode };
    this._saveSettings(by);
    this._audit("mode", { by, from, to: mode, why: mode === "live" ? `the owner switched to Live and typed ${LIVE_WORDS}` : `the owner switched to ${mode}` });
    this._say(null, { level: mode === "live" ? "warn" : "info", title: `Risk Guardian: ${mode === "live" ? "LIVE" : mode === "paper" ? "Paper" : "Off"}`, text: mode === "live" ? "Real protective orders are now placed, moved and cancelled by the engine." : mode === "paper" ? "Everything is worked out and recorded; no order is sent." : "Nothing is watched and nothing is sent. Stops already at Zerodha stay there.", key: "mode", force: true });
    if (from === "live") {
      // the stops the engine placed stay at Zerodha and keep protecting — but nobody moves or cancels them from now on
      let book = this._orders || [];
      try {
        book = await this.trading.orders();
      } catch (_) {
        /* the last reading stands in */
      }
      const orders = book.filter((o) => V.isOurs(o.tag) && PL.LIVE.has(o.status) && PL.isStop(o)).map((o) => ({ id: o.id, variety: o.variety || "regular", symbol: o.symbol, side: o.side, quantity: PL.pendingOf(o), trigger: o.trigger }));
      const gtts = [...this.trackers.values()].filter((t) => t.gmem && t.gmem.gtt).map((t) => ({ id: t.gmem.gtt, symbol: t.symbol }));
      if (orders.length || gtts.length) {
        this._settings = { ...this._settings, left: { at: new Date(this.now()).toISOString(), orders, gtts } };
        this._saveSettings(by);
        this._say(null, { level: "danger", title: "Stops left at Zerodha are no longer managed", text: `${orders.length + gtts.length} stop${orders.length + gtts.length === 1 ? "" : "s"} placed by the engine stay at Zerodha. They still protect, but they are not moved any more and are NOT cancelled when you close those positions: cancel them yourself, or switch back to Live.`, key: "left", force: true });
      }
    } else if (mode === "live" && this._settings.left) {
      this._settings = { ...this._settings, left: null };
      this._saveSettings(by);
    }
    for (const tr of this.trackers.values()) tr.closing = null;
    this.trackers.clear(); // each mode starts from what Zerodha shows, not from the other mode's notes
    this._saved = new Map();
    this._changed();
    this._ensureTimer();
    if (!this._manual) this.tick();
    return this._settings;
  }

  /** Outside Live: which of the stops the engine once placed are still resting (they are nobody's to move now). */
  _leftNow(orders) {
    const s = this.settings();
    if (!s.left || s.mode === "live") return;
    const still = s.left.orders.filter((x) => orders.some((o) => o.id === x.id && PL.LIVE.has(o.status)));
    if (still.length === s.left.orders.length) return;
    this._settings = { ...s, left: still.length || s.left.gtts.length ? { ...s.left, orders: still } : null };
    this._saveSettings(BY);
  }

  /** The owner's press: the stops the engine left behind when it was taken out of Live are cancelled. */
  async cancelLeft(by = "") {
    const s = this.settings();
    if (!s.left) return { done: 0, failed: [] };
    const failed = [];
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
  resetHalt(by = "") {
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
  _audit(kind, data = {}) {
    try {
      if (this._lastHash === undefined) {
        const last = this.docs.tail(AUDIT, 1)[0];
        this._lastHash = last && last.hash ? last.hash : "";
        this._auditN = last && Number.isFinite(last.n) ? last.n : 0;
      }
      const entry = { n: (this._auditN += 1), at: new Date(this.now()).toISOString(), v: VERSION, mode: this.settings().mode, kind, ...data, prev: this._lastHash };
      entry.hash = crypto.createHash("sha256").update(JSON.stringify(entry)).digest("hex");
      this._lastHash = entry.hash;
      this.docs.append(AUDIT, entry);
    } catch (err) {
      this.log.error("[risk guardian] could not write the audit log:", err && err.message ? err.message : err);
    }
  }

  /** The newest lines first, and whether the chain of hashes holds across them. */
  audit({ limit = 200 } = {}) {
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

  _say(tr, { level = "info", title, text, key = "", force = false }) {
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
      if (s.alerts.telegram && this.notify) Promise.resolve().then(() => this.notify(line)).catch(() => {});
      if (s.alerts.email && this.mail && level === "danger") Promise.resolve().then(() => this.mail({ subject: `Risk Guardian: ${a.title}`, text: a.text })).catch(() => {});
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
  _take(now) {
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

  /** Carries out one action. Live: through TradingService. Paper: in the tracker's own pretend order book. */
  async _do(tr, a, env) {
    const now = this.now();
    const paper = env.mode === "paper";
    const base = { key: tr.key, symbol: tr.symbol, exchange: tr.exchange, product: tr.product, action: a.kind, why: a.why || "", paper };
    if (a.kind === "alert") {
      this._say(tr, { level: a.level || "warn", title: a.title, text: a.text, key: a.key || a.title });
      return { ok: true };
    }
    if (paper) return this._paper(tr, a, base, now);
    if (!env.canSend) {
      this._say(null, { level: "danger", title: "Live, but the Trading switch is OFF", text: "The Risk Guardian cannot place, move or cancel any order while the Trading switch is OFF. Positions are NOT being protected by it. Turn the switch on, or protect them in Kite.", key: "live-off" });
      return { ok: false, blocked: true };
    }
    const urgent = a.kind === "exit" || a.kind === "cancel" || a.kind === "place" || a.kind === "gtt-place" || a.kind === "gtt-delete";
    const token = this._take(now);
    if (token === false || (token === "exits-only" && a.kind !== "exit" && a.kind !== "cancel")) {
      this._counts.held += 1;
      return { ok: false, held: true, urgent };
    }
    const pos = { exchange: tr.exchange, symbol: tr.symbol, product: tr.product };
    try {
      let r = null;
      if (a.kind === "place") r = await this.trading.place({ ...pos, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, ...(a.type === "SL" ? { price: a.price } : {}), validity: "DAY", variety: "regular", tag: tr.tag, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "modify") r = await this.trading.modify(a.variety || "regular", a.id, { ...(a.trigger !== undefined ? { trigger: a.trigger } : {}), ...(a.price !== undefined ? { price: a.price } : {}), ...(a.quantity !== undefined ? { quantity: a.quantity } : {}), confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "cancel") r = await this.trading.cancel(a.variety || "regular", a.id, { clientRef: this._ref() }, BY);
      else if (a.kind === "exit") r = await this.trading.exit({ ...pos, quantity: a.quantity, type: "MARKET", tag: tr.tag, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-place") r = await this.trading.placeGtt({ ...pos, side: a.side, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-modify") r = await this.trading.modifyGtt(a.id, { ...pos, side: a.side, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, confirm: true, clientRef: this._ref() }, BY);
      else if (a.kind === "gtt-delete") r = await this.trading.deleteGtt(a.id, { clientRef: this._ref() }, BY);
      const c = this._counts;
      if (a.kind === "place" || a.kind === "gtt-place") c.placed += 1;
      else if (a.kind === "modify" || a.kind === "gtt-modify") c.modified += 1;
      else if (a.kind === "cancel" || a.kind === "gtt-delete") c.cancelled += 1;
      else if (a.kind === "exit") c.exits += 1;
      const id = r && (r.orderId || r.gttId) ? String(r.orderId || r.gttId) : a.id ? String(a.id) : "";
      this._audit(a.kind, { ...base, id, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, stop: tr.state ? tr.state.stop : null, last: tr.last, ok: true });
      return { ok: true, orderId: r && r.orderId ? String(r.orderId) : "", gttId: r && r.gttId ? r.gttId : null };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      this._audit(a.kind, { ...base, id: a.id ? String(a.id) : "", side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, last: tr.last, ok: false, error: message.slice(0, 300) });
      return { ok: false, error: message, code: err && err.code ? err.code : "" };
    }
  }

  /** Paper: the same action against a pretend order book. Nothing leaves this process. */
  _paper(tr, a, base, now) {
    const pb = tr.paper;
    const note = (extra) => this._audit(a.kind, { ...base, ...extra, side: a.side, type: a.type, quantity: a.quantity, trigger: a.trigger, price: a.price, stop: tr.state ? tr.state.stop : null, last: tr.last, ok: true, would: true });
    if (a.kind === "place") {
      const id = `P${(pb.seq += 1)}`;
      pb.orders.push({ id, status: "TRIGGER PENDING", variety: "paper", exchange: tr.exchange, symbol: tr.symbol, side: a.side, type: a.type, product: tr.product, quantity: a.quantity, pending: a.quantity, filled: 0, cancelled: 0, trigger: a.trigger, price: a.price || 0, tag: tr.tag });
      note({ id });
      return { ok: true, orderId: id };
    }
    if (a.kind === "modify" || a.kind === "cancel") {
      const o = pb.orders.find((x) => x.id === a.id);
      if (o) {
        if (a.kind === "cancel") Object.assign(o, { status: "CANCELLED", cancelled: o.pending, pending: 0 });
        else {
          if (a.trigger !== undefined) o.trigger = a.trigger;
          if (a.price !== undefined) o.price = a.price;
          if (a.quantity !== undefined) Object.assign(o, { quantity: a.quantity, pending: Math.max(0, a.quantity - o.filled) });
        }
      } else pb.over[a.id] = a.kind === "cancel" ? { cancelled: true } : { ...(pb.over[a.id] || {}), ...(a.trigger !== undefined ? { trigger: a.trigger } : {}), ...(a.price !== undefined ? { price: a.price } : {}), ...(a.quantity !== undefined ? { quantity: a.quantity } : {}) }; // the owner's own order: what would have been done to it
      note({ id: String(a.id) });
      return { ok: true };
    }
    if (a.kind === "exit") {
      this._paperFill(tr, Math.min(a.quantity, pb.qty), tr.last, a.how || "exit", now, a.why);
      note({});
      return { ok: true };
    }
    if (a.kind === "gtt-place") {
      pb.gtt = { id: -1, status: "active", legs: 1, exchange: tr.exchange, symbol: tr.symbol, side: a.side, quantity: a.quantity, trigger: a.trigger, price: a.price };
      note({ id: "paper-gtt" });
      return { ok: true, gttId: -1 };
    }
    if (a.kind === "gtt-modify" && pb.gtt) Object.assign(pb.gtt, { quantity: a.quantity, trigger: a.trigger, price: a.price });
    if (a.kind === "gtt-delete") pb.gtt = null;
    note({ id: "paper-gtt" });
    return { ok: true };
  }

  _paperFill(tr, qty, price, how, now, why = "") {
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

  calibrationOf(symbol) {
    try {
      if (!this._cal || this.now() - this._cal.at > 60000) this._cal = { at: this.now(), map: new Map(this.docs.items(CALIBRATION).map((r) => [r.id, r])) };
      return this._cal.map.get(symbol) || null;
    } catch (_) {
      return null;
    }
  }

  /** The dials for one position: defaults → preset → the stock's accepted calibration → its segment → its own override → the model in use. */
  paramsFor(p, variant = null) {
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

  _costPerShare(p, qty, price) {
    if (!(qty > 0) || !(price > 0)) return 0;
    const mult = p.multiplier > 0 ? p.multiplier : 1;
    const leg = (side, id) => ({ exchange: p.exchange, symbol: p.symbol, product: p.product, side, quantity: qty, price, multiplier: mult, orderId: id });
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
    if (!this._unsub && this.trading && typeof this.trading.stream === "function") this._unsub = this.trading.stream((ev) => ev && ev.type === "order" && this.cue());
    this._ensureTimer();
  }

  manual() {
    this._manual = true;
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
    if (!this._unsub && this.trading && typeof this.trading.stream === "function") this._unsub = this.trading.stream((ev) => ev && ev.type === "order" && this.cue());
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
      if (s.mode === "off") return;
      const urgent = [...this.trackers.values()].some((t) => t.cover && t.cover.covered < t.qty);
      const hours = this._marketHours(now);
      const gap = urgent ? FAST_MS : hours ? TICK_MS : IDLE_MS;
      if (now - last < gap) return;
      last = now;
      this.tick();
    }, 350);
    if (this._timer.unref) this._timer.unref();
  }

  _marketHours(now) {
    const day = M.istDay(now);
    const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) return false;
    if (typeof this.isTradingDay === "function" && !this.isTradingDay(day)) return false;
    const m = M.istMinute(now);
    return m >= 9 * 60 && m <= 15 * 60 + 45;
  }

  _brokerDown(now, err) {
    const h = this._health;
    if (h.brokerOk) h.downSince = now;
    h.brokerOk = false;
    h.error = err && err.message ? String(err.message).slice(0, 200) : "no answer";
    this._why = "Zerodha cannot be reached. Stops already resting at Zerodha keep protecting; nothing can be moved until it answers.";
    if (now - h.downSince >= 10000) this._say(null, { level: "danger", title: "Zerodha is not answering", text: `No answer for ${Math.round((now - h.downSince) / 1000)} seconds (${h.error}). The stop orders already at Zerodha still protect your positions; the engine cannot move them or place new ones until the connection is back. Check Kite directly.`, key: "broker-down" });
    this._changed();
  }

  async _tick() {
    const now = this.now();
    const s = this.settings();
    this._health.lastTickAt = now;
    this._rollDay(now);
    if (s.mode === "off") {
      this._why = "The engine is Off: nothing is watched and nothing is sent.";
      return;
    }
    const st = this.trading.status();
    this._tradingOn = Boolean(st.enabled);
    this._connected = Boolean(st.connected);
    if (!st.connected) {
      this._why = "Zerodha is not connected. Log in to Kite: until then nothing can be read or protected from here.";
      this._changed();
      return;
    }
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
    const env = { now, s, mode: s.mode, canSend: s.mode === "live" && Boolean(st.enabled), orders, gtts: null };
    const open = net.filter((p) => p.quantity !== 0);
    if (s.mode === "live" && (open.some((p) => V.carries(p.product)) || [...this.trackers.values()].some((t) => t.gmem && t.gmem.gtt))) {
      try {
        env.gtts = await this.trading.gtts();
      } catch (_) {
        env.gtts = null; // without the list no GTT is touched this tick
      }
    }
    const seen = new Set();
    for (const p of open) {
      seen.add(keyOf(p));
      try {
        await this._track(p, env);
      } catch (err) {
        this.log.error(`[risk guardian] ${keyOf(p)}:`, err && err.stack ? err.stack : err);
      }
    }
    for (const tr of [...this.trackers.values()]) {
      if (seen.has(tr.key)) continue;
      try {
        await this._gone(tr, env, net.find((p) => keyOf(p) === tr.key) || null);
      } catch (err) {
        this.log.error(`[risk guardian] ${tr.key}:`, err && err.stack ? err.stack : err);
      }
    }
    // the day's money comes after the stops: a new position is protected before anything else is read
    const fresh = await this._money(now, net, s);
    if (fresh) await this._lockDay(fresh, env);
    this._leftNow(orders);
    this._persist(now);
    this._changed();
  }

  /* ------------------------------------------------------- one open position */

  _newTracker(p, now) {
    const key = keyOf(p);
    const day = M.istDay(now);
    const saved = this._saved && this._saved.get(key);
    const side = p.quantity > 0 ? "long" : "short";
    const qty = Math.abs(p.quantity);
    const tr = { key, exchange: p.exchange, symbol: p.symbol, product: p.product, side, qty, multiplier: p.multiplier > 0 ? p.multiplier : 1, entry: p.average, entryAt: now, seenAt: now, tag: V.tagFor(key, day), state: null, mem: PL.newMemory(), gmem: { gtt: null, sentAt: 0, unprotectedSince: null, failures: 0, retryAt: 0 }, cover: null, sized: false, closing: null, last: p.last, shadows: null, paper: { seq: 0, orders: [], over: {}, gtt: null, qty, fills: [], outAt: null }, recovered: false, mfePeak: p.average, slice: 0, exitAt: 0, hitSince: null };
    if (saved && saved.side === side && saved.state) {
      // after a restart: the trail picks up where it stood (its stop, its stage, what it had learned about the orders)
      Object.assign(tr, { entryAt: saved.entryAt || now, seenAt: saved.seenAt || now, state: { ...saved.state, qty }, mem: { ...PL.newMemory(), ...(saved.mem || {}) }, gmem: { ...tr.gmem, ...(saved.gmem || {}) }, sized: Boolean(saved.sized), shadows: saved.shadows || null, mfePeak: M.num(saved.mfePeak) ? saved.mfePeak : p.average, recovered: true, slice: saved.slice || 0 });
      if (saved.paper && this.settings().mode === "paper") tr.paper = { ...tr.paper, ...saved.paper };
      if (saved.day === day && saved.tag) tr.tag = saved.tag;
    }
    if (this._saved) this._saved.delete(key);
    this.trackers.set(key, tr);
    return tr;
  }

  async _track(p, env) {
    const { now, s } = env;
    const key = keyOf(p);
    const paper = env.mode === "paper";
    let tr = this.trackers.get(key);
    const side = p.quantity > 0 ? "long" : "short";
    if (tr && tr.side !== side) {
      this._say(tr, { level: "danger", title: `${p.symbol}: the position has REVERSED`, text: `It was ${tr.side} and is now ${side} ${Math.abs(p.quantity)}. Two closing orders may both have filled. The new position is being protected like any other; check it in Kite.`, key: "reversed", force: true });
      this._audit("reversed", { key, symbol: p.symbol, from: tr.side, to: side, quantity: Math.abs(p.quantity), why: "the position changed sides" });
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
      tr = null;
    }
    const isNew = !tr;
    if (!tr) tr = this._newTracker(p, now);
    if (M.num(outNow)) tr.outSeen = outNow;
    const qty = Math.abs(p.quantity);
    const feed = await this.feeds.read({ key, exchange: p.exchange, symbol: p.symbol, product: p.product, quantity: p.quantity, average: p.average, last: p.last, readAt: now, entryAt: tr.entryAt });
    tr.last = feed.last;
    tr.feed = { stale: feed.stale, age: Number.isFinite(feed.age) ? feed.age : null, tick: feed.tick, tickFrom: feed.tickFrom, lot: feed.lot, kind: feed.kind, source: feed.source, bid: feed.bid, ask: feed.ask, squareOffAt: feed.squareOffAt, minutesLeft: feed.minutesLeft };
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
    const extra = { costPerShare: cost, fallbackPct: s.engine.fallbackPct, tightenAll: this.dayRec && this.dayRec.tighten ? s.limits.targetTighten : null };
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
    }
    tr.entry = p.average;

    if (!tr.state) {
      tr.state = T.start({ side, entry: p.average, qty, entryAt: tr.entryAt }, ctx, tr.params);
      // an order of ours already resting (a restart with no saved state): its level is the stop reached so far
      const mine = env.orders.filter((o) => o.tag === tr.tag && PL.isStop(o) && PL.LIVE.has(o.status) && o.symbol === p.symbol && o.product === p.product);
      for (const o of mine) if (better(side, o.trigger, tr.state.stop)) tr.state.stop = o.trigger;
      this._audit("watch", { key, symbol: p.symbol, side, quantity: qty, entry: p.average, stop: tr.state.stop, distance: M.round2(Math.abs(p.average - tr.state.stop)), reason: tr.state.reason, profile: tr.profile.quality, params: tr.paramsFrom, tick: feed.tick, why: tr.recovered ? "picked up again after a restart" : mine.length ? "found with its stop already resting: adopted" : "a new position was seen" });
      tr.shadows = this._newShadows(p, tr, ctx);
    } else if (!feed.stale) {
      const before = tr.state.stop;
      tr.state = T.step(tr.state, ctx, tr.params);
      if (tr.state.stop !== before) this._audit("trail", { key, symbol: p.symbol, from: before, to: tr.state.stop, stage: tr.state.stage, gainR: M.round2(tr.state.gainR), last: feed.last, reason: tr.state.reason, why: "the trail's level moved (the order follows when the step is worth one)" });
      this._stepShadows(tr, ctx, feed.last, now);
    } else {
      tr.state = { ...tr.state, stale: true, held: true };
    }
    if (better(side, tr.state.peak, tr.mfePeak)) tr.mfePeak = tr.state.peak;
    if (!feed.stale) tr.mfePeak = better(side, feed.last, tr.mfePeak) ? feed.last : tr.mfePeak;

    // paper: the pretend stop fires when the price reaches it
    if (paper && !feed.stale) {
      for (const o of tr.paper.orders.filter((x) => x.status === "TRIGGER PENDING" && x.pending > 0)) {
        if (o.side === "SELL" ? feed.last <= o.trigger : feed.last >= o.trigger) {
          const px = o.side === "SELL" ? Math.min(o.trigger, feed.last) : Math.max(o.trigger, feed.last);
          const q = Math.min(o.pending, tr.paper.qty);
          Object.assign(o, { status: "COMPLETE", filled: o.filled + o.pending, pending: 0 });
          this._paperFill(tr, q, px, "stop", now, "the paper stop was reached");
          this._audit("stop-hit", { key, symbol: p.symbol, quantity: q, price: px, stop: o.trigger, last: feed.last, paper: true, would: true, why: "the price reached the paper stop: the position would have been closed here" });
          this._say(tr, { level: "warn", title: `${p.symbol}: the paper stop was reached`, text: `The stop at ${rs(o.trigger)} would have closed ${q} at about ${rs(px)}. Nothing was sent (Paper).`, key: "paper-hit", force: true });
        }
      }
    }
    const held = paper ? tr.paper.qty : qty;
    const pos = { exchange: p.exchange, symbol: p.symbol, product: p.product, quantity: side === "long" ? held : -held };
    if (paper && held === 0) {
      tr.cover = { qty: 0, covered: 0, stop: tr.state.stop, by: "none" };
      return; // the paper position is out; the record is written when the real one closes
    }

    const cfg = { unprotectedSecs: s.engine.unprotectedSecs, stuckSecs: s.engine.stuckSecs, minImproveTicks: s.engine.minImproveTicks, minImprovePct: s.engine.minImprovePct, minGapMs: s.engine.minGapSecs * 1000, tick: feed.tick, slice: tr.slice };
    const actions = [];
    const through = !feed.stale && T.hit(tr.state, feed.last);
    if (through && tr.hitSince === null) tr.hitSince = now;
    if (!through) tr.hitSince = null;
    const carry = V.carries(p.product);
    const mineOrders = (paper ? this._overlay(tr, env.orders) : env.orders).filter((o) => o.exchange === p.exchange && o.symbol === p.symbol && o.product === p.product);

    // the square-off time, the day's lock or the kill switch: this position is being closed
    if (!tr.closing && p.product === "MIS" && this._marketHours(now) && now >= feed.squareOffAt - s.engine.squareOffLeadMin * 60000 && now < feed.squareOffAt + 30 * 60000) {
      tr.closing = { how: "square-off", why: `the engine's own square-off, ${s.engine.squareOffLeadMin} minutes before Zerodha's (which costs ₹50 + GST an order)` };
    }
    // a locked day stays locked: a position still open, or opened after the lock (from Kite's own app, say), is closed
    if (!tr.closing && this.dayRec && this.dayRec.lock && this.dayRec.day === M.istDay(now)) {
      tr.closing = { how: "lock", why: this._lockWhy || "the day is locked" };
      // opened after the lock: the owner is told why a position taken a moment ago is being closed
      if (tr.seenAt >= this.dayRec.lock.at) this._say(tr, { level: "danger", title: `${p.symbol}: opened on a locked day`, text: `The day is locked. ${paper ? "In Live this position would now be closed. Paper: nothing was sent." : "This position is being closed."} New entries stay blocked until the next session.`, key: "lock-entry", force: true });
    }
    if (tr.closing) {
      await this._close(tr, pos, mineOrders, env);
      return;
    }

    // the size against the per-trade risk limit: the size gives way, never the stop
    if (!tr.sized && !tr.state.fallback && this._capital > 0 && tr.cover && tr.cover.covered >= held) {
      const maxRisk = (this._capital * pf.riskPct) / 100;
      const allowed = T.sizeFor({ entry: p.average, stop: tr.state.initialStop, maxRisk: maxRisk / tr.multiplier, costPerShare: cost, lot: feed.lot });
      tr.risk = { maxRisk: M.round2(maxRisk), allowed, pct: pf.riskPct };
      if (held > allowed) {
        const cut = held - allowed;
        const text = `${held} ${p.symbol} risk about ${rs((Math.abs(p.average - tr.state.initialStop) + cost) * held * tr.multiplier)} at the adaptive stop; the limit is ${rs(maxRisk)} (${pf.riskPct}% of capital), which allows ${allowed}.`;
        if (s.engine.oversize === "reduce") actions.push({ kind: "exit", quantity: cut, how: "resize", why: `larger than the risk limit allows at the adaptive stop: reduced by ${cut}. The stop is not pulled in to fit.` });
        this._say(tr, { level: "warn", title: `${p.symbol}: larger than the risk limit allows`, text: `${text} ${s.engine.oversize === "reduce" ? (paper ? `It would be reduced by ${cut} (Paper: nothing sent).` : `It is being reduced by ${cut}.`) : "Reduce it yourself, or raise the limit (the setting is on ‘alert only’)."}`, key: "oversize", force: true });
      }
      tr.sized = true;
    }
    if (tr.state.book && !actions.length) {
      actions.push({ kind: "exit", quantity: Math.min(tr.state.book.qty, held - 1), how: "book", why: `partial booking at +${tr.params.bookAt}R: ${tr.state.book.qty} booked, the rest trailed` });
      delete tr.state.book;
    }

    if (!actions.length) {
      let res;
      if (carry) {
        const want = through ? null : V.gttOrder(pos, tr.state.stop, feed.last, { tick: feed.tick, gttBufferPct: s.engine.gttBufferPct, optionBufferPct: s.engine.optionBufferPct });
        const gtts = paper ? (tr.paper.gtt ? [tr.paper.gtt] : []) : env.gtts;
        if (gtts === null) return; // the GTT list could not be read: nothing is touched blind
        res = PL.planGtt({ pos, gtts, want, mem: tr.gmem, cfg, now });
        tr.gmem = res.mem;
        tr.want = want ? { kind: "GTT", trigger: want.trigger, price: want.price, why: want.why, ok: want.ok } : null;
      } else {
        const order = V.stopOrder(pos, tr.state.stop, { tick: feed.tick, limitBufferPct: s.engine.limitBufferPct, optionBufferPct: s.engine.optionBufferPct, upperCircuit: feed.upperCircuit, lowerCircuit: feed.lowerCircuit });
        // a stop cannot rest on the wrong side of the price, and it is never moved on a stale one
        const want = through || feed.stale ? null : order;
        res = PL.plan({ pos, orders: mineOrders, want: want || (feed.stale ? order : null), mem: tr.mem, tag: tr.tag, cfg: feed.stale ? { ...cfg, minImproveTicks: 1e9 } : cfg, now });
        tr.mem = res.mem;
        tr.want = { kind: order.type, trigger: order.trigger, price: order.price, why: order.why, ok: true };
      }
      tr.cover = res.cover;
      const uncovered = held - res.cover.covered;
      if (through && uncovered > 0) {
        const closeSide = side === "long" ? "SELL" : "BUY";
        // a stop of ours that has fired and is working: the planner gives it its few seconds, then withdraws it and closes
        const fired = res.actions.some((a) => a.kind === "exit" || a.kind === "cancel");
        const working = mineOrders.some((o) => PL.LIVE.has(o.status) && PL.pendingOf(o) > 0 && o.side === closeSide && o.variety !== "paper" && !(o.status === "TRIGGER PENDING" && PL.isStop(o)));
        const waited = now - tr.hitSince >= s.engine.stuckSecs * 1000;
        if (fired) actions.push(...res.actions);
        // otherwise the price is past the stop and nothing at the broker stands in the way (a gap, a late start, a GTT that
        // could not be placed): there is no order to wait for
        else if (working ? waited : !carry || waited) actions.push({ kind: "exit", quantity: uncovered, how: "through", critical: true, why: `the price (${rs(feed.last)}) is already through the stop (${rs(tr.state.stop)}) and no stop order stands: closing` });
      } else actions.push(...res.actions);
    }
    await this._run(tr, pos, actions, mineOrders, env);
  }

  /** In Paper the planner sees the real order book as the engine WOULD have left it, plus the pretend orders. */
  _overlay(tr, orders) {
    const over = tr.paper.over;
    const real = orders
      .filter((o) => !(over[o.id] && over[o.id].cancelled))
      .map((o) => (over[o.id] ? { ...o, ...(over[o.id].trigger !== undefined ? { trigger: over[o.id].trigger } : {}), ...(over[o.id].price !== undefined ? { price: over[o.id].price } : {}), ...(over[o.id].quantity !== undefined ? { quantity: over[o.id].quantity, pending: Math.max(0, over[o.id].quantity - o.filled) } : {}) } : o));
    return real.concat(tr.paper.orders);
  }

  /** Carries a list of actions out, in the planner's order, and remembers what happened. */
  async _run(tr, pos, actions, orders, env) {
    const { now, s } = env;
    const gone = new Set(); // orders cancelled a moment ago: the list read at the start of the tick still shows them
    for (const a of actions) {
      if (a.kind === "exit") {
        const done = await this._exit(tr, pos, a, orders.filter((o) => !gone.has(o.id)), env);
        if (!done) break;
        continue;
      }
      const r = await this._do(tr, a, env);
      if (r.ok && a.kind === "cancel") gone.add(a.id);
      if (r.ok && tr.cover) {
        const c = tr.cover;
        if (a.kind === "place") tr.cover = { ...c, covered: Math.min(c.qty, c.covered + a.quantity), stop: c.stop === null ? a.trigger : c.stop, by: c.by === "yours" || c.by === "both" ? "both" : "ours" };
        else if (a.kind === "modify") tr.cover = { ...c, ...(a.trigger !== undefined ? { stop: a.trigger } : {}), ...(a.quantity !== undefined && a.quantity > c.covered ? { covered: Math.min(c.qty, a.quantity) } : {}) };
        else if (a.kind === "gtt-place" || a.kind === "gtt-modify") tr.cover = { ...c, covered: Math.min(c.qty, a.quantity), stop: a.trigger, by: c.by === "yours" && a.kind === "gtt-modify" ? "yours" : "ours" };
      }
      if (r.blocked) break;
      if (r.held) {
        if (!r.urgent) continue; // a trail step waits for the next tick; nothing is lost
        break;
      }
      if (a.kind.startsWith("gtt-")) {
        if (r.ok) Object.assign(tr.gmem, { failures: 0, retryAt: 0, sentAt: now, ...(a.kind === "gtt-place" ? { gtt: r.gttId } : {}), ...(a.kind === "gtt-delete" ? { gtt: null } : {}) });
        else if (a.kind !== "gtt-delete") {
          tr.gmem.failures = (tr.gmem.failures || 0) + 1;
          tr.gmem.retryAt = now + [1000, 2000, 5000, 15000, 60000][Math.min(tr.gmem.failures - 1, 4)];
          this._say(tr, { level: tr.gmem.failures >= 3 ? "danger" : "warn", title: `${tr.symbol}: the GTT was refused`, text: `${r.error || "No answer."} The engine watches the price itself and closes the position if the stop is crossed while the desk is running — but nothing protects it at Zerodha. Place a GTT in Kite.`, key: "gtt-refused" });
        }
        continue;
      }
      tr.mem = PL.settle(tr.mem, a, { ok: r.ok, orderId: r.orderId || "", now });
      if (!r.ok) {
        // an order above the exchange's freeze quantity: the size of one order is halved and the stop goes out in slices
        if ((a.kind === "place" || (a.kind === "modify" && a.quantity)) && /freeze|maximum allowed quantity|quantity exceeds/i.test(r.error || "")) {
          const lot = tr.feed && tr.feed.lot > 1 ? tr.feed.lot : 1;
          tr.slice = Math.max(lot, Math.floor((a.quantity || tr.qty) / 2 / lot) * lot);
          this._audit("slice", { key: tr.key, symbol: tr.symbol, slice: tr.slice, why: "Zerodha refused the quantity as above the freeze limit: orders are cut into slices" });
        }
        if (a.kind === "place") this._say(tr, { level: tr.mem.failures >= 2 ? "danger" : "warn", title: `${tr.symbol}: the stop was refused`, text: `${r.error || "No answer."} Attempt ${tr.mem.failures}; trying again. If it is still unprotected after ${s.engine.unprotectedSecs} seconds the position is closed.`, key: "stop-refused" });
        if (a.kind === "cancel") this._say(tr, { level: "danger", title: `${tr.symbol}: a stop could not be cancelled`, text: `${r.error || "No answer."} Order ${a.id} may still be resting at Zerodha. Check Kite: a stop left behind can open a new position.`, key: "cancel-failed" });
        break; // what follows depended on this one
      }
    }
  }

  /**
   * Closes (part of) a position at the market. Never while another closing order of any kind is still working for it:
   * two closing orders that both fill would open a position the other way. Returns true when the exit was sent.
   */
  async _exit(tr, pos, a, orders, env) {
    const { now } = env;
    const paper = env.mode === "paper";
    const closeSide = pos.quantity > 0 ? "SELL" : "BUY";
    const working = orders.filter((o) => PL.LIVE.has(o.status) && PL.pendingOf(o) > 0 && o.side === closeSide && o.variety !== "paper" && !(o.status === "TRIGGER PENDING" && PL.isStop(o)));
    if (!paper && working.length) {
      // a closing order is already in the market (ours a moment ago, a stop that fired, the owner's own): it gets a few seconds
      if (!tr.waitSince) tr.waitSince = now;
      const old = working.filter((o) => now - tr.waitSince >= this.settings().engine.stuckSecs * 1000 || (tr.mem.triggeredAt[o.id] !== undefined && now - tr.mem.triggeredAt[o.id] >= this.settings().engine.stuckSecs * 1000));
      for (const o of old) await this._do(tr, { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "a closing order that is not filling is withdrawn before another is sent" }, env);
      return false;
    }
    tr.waitSince = 0;
    const whole = a.quantity >= Math.abs(pos.quantity);
    if (whole && !paper) {
      // the stops that guard it are withdrawn first; if one cannot be, the exit waits (it would otherwise be sold twice)
      for (const o of orders.filter((x) => PL.LIVE.has(x.status) && PL.pendingOf(x) > 0 && x.side === closeSide && PL.isStop(x) && (tr.mem.ours.includes(x.id) || tr.mem.adopted.includes(x.id) || x.tag === tr.tag))) {
        const r = await this._do(tr, { kind: "cancel", id: o.id, variety: o.variety || "regular", why: "the position is being closed: its stop is withdrawn first" }, env);
        if (!r.ok) return false;
      }
    }
    if (!whole && !paper) {
      const keep = Math.abs(pos.quantity) - a.quantity;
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
    const slice = tr.slice > 0 ? tr.slice : Infinity;
    let left = Math.min(a.quantity, Math.abs(pos.quantity));
    let sent = false;
    let guard = 0;
    while (left > 0 && guard++ < 10) {
      const q = Math.min(left, slice);
      const r = await this._do(tr, { ...a, quantity: q }, env);
      if (!r.ok) {
        if (r.held || r.blocked) break;
        if (/freeze|maximum allowed quantity|quantity exceeds/i.test(r.error || "") && q > 1) {
          const lot = tr.feed && tr.feed.lot > 1 ? tr.feed.lot : 1;
          tr.slice = Math.max(lot, Math.floor(q / 2 / lot) * lot);
          continue;
        }
        this._say(tr, { level: "danger", title: `${tr.symbol}: the exit was refused`, text: `${r.error || "No answer."} ${a.why} — the position is still open. Close it in Kite.`, key: "exit-refused", force: true });
        break;
      }
      sent = true;
      left -= q;
    }
    if (sent) {
      tr.exitAt = now;
      if (a.critical || a.how === "through") this._say(tr, { level: "danger", title: `${tr.symbol}: closed by the engine`, text: `${a.why}.${paper ? " (Paper: nothing was sent.)" : ""}`, key: `exit-${a.how || "critical"}`, force: true });
    }
    return sent && left === 0;
  }

  /** A position on its way out (square-off, lock, kill): its stops are withdrawn, then it is closed. Retried until it is flat. */
  async _close(tr, pos, orders, env) {
    tr.cover = { qty: Math.abs(pos.quantity), covered: 0, stop: tr.state ? tr.state.stop : null, by: "closing" };
    await this._exit(tr, pos, { kind: "exit", quantity: Math.abs(pos.quantity), how: tr.closing.how, why: tr.closing.why }, orders, env);
  }

  /* --------------------------------------------------------- a position gone */

  async _gone(tr, env, row) {
    const { now } = env;
    const paper = env.mode === "paper";
    const orders = (paper ? tr.paper.orders : env.orders).filter((o) => o.symbol === tr.symbol && o.product === tr.product);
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
      const r = await this._do(tr, a, env);
      if (!r.ok) {
        clean = false;
        tr.cancelFails = (tr.cancelFails || 0) + 1;
        if (!r.held) this._say(tr, { level: "danger", title: `${tr.symbol}: a stop is still resting after the position closed`, text: `${r.error || "It could not be cancelled yet."} Cancel order ${a.id} in Kite now: if it triggers it opens a new position.`, key: "leftover" });
      } else if (a.kind === "gtt-delete") tr.gmem.gtt = null;
    }
    if (!clean) return;
    try {
      this._trades = await this.trading.trades(); // the fills that closed it, for the record
    } catch (_) {
      /* the position row's own average stands in */
    }
    this._record(tr, row, now, env);
    this.feeds.forget(tr.key);
    this.trackers.delete(tr.key);
    this._audit("closed", { key: tr.key, symbol: tr.symbol, quantity: tr.qty, why: actions.length ? "the position is closed: what guarded it was withdrawn" : "the position is closed: nothing was left resting" });
  }

  /* ----------------------------------------------------------- shadow models */

  _newShadows(p, tr, ctx) {
    const s = this.settings();
    if (!s.shadow.on) return null;
    const out = {};
    for (const v of Object.keys(VARIANTS)) {
      const params = this.paramsFor(p, v).params;
      out[v] = { kind: "adaptive", state: T.start({ side: tr.side, entry: tr.entry, qty: tr.qty, entryAt: tr.entryAt }, ctx, params), out: null };
    }
    const stop = tr.side === "long" ? tr.entry * (1 - FIXED_PCT / 100) : tr.entry * (1 + FIXED_PCT / 100);
    out.fixed = { kind: "fixed", state: { side: tr.side, stop, peak: tr.entry }, out: null };
    return out;
  }

  _stepShadows(tr, ctx, last, now) {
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
    const rows = this.docs.items(TRADES).filter((r) => r.models && (!since || r.exitAt >= since));
    const out = {};
    for (const name of [...Object.keys(VARIANTS), "fixed"]) {
      let run = 0;
      let top = 0;
      let dd = 0;
      let net = 0;
      let cap = 0;
      let n = 0;
      for (const r of rows.sort((a, b) => (a.exitAt < b.exitAt ? -1 : 1))) {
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
    return { since: since || null, need: PROMOTE_MIN, models: out };
  }

  /** A shadow model takes over only when it kept more of the available move AND had the smaller drawdown, over enough trades. */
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
      if (c.capture > cur.capture && c.maxDrawdown < cur.maxDrawdown && c.net > cur.net && (!best || c.capture > m[best].capture)) best = name;
    }
    if (!best) return;
    this._settings = { ...s, shadow: { ...s.shadow, variant: best, since: new Date(this.now()).toISOString() } };
    this._saveSettings(BY);
    this._audit("model-promoted", { from: cur.name, to: best, over: cur.n, capture: { from: cur.capture, to: m[best].capture }, maxDrawdown: { from: cur.maxDrawdown, to: m[best].maxDrawdown }, why: `over ${m[best].n} closed trades the “${m[best].label}” model kept more of the move and had the smaller drawdown` });
    this._say(null, { level: "info", title: `Trail model changed to “${m[best].label}”`, text: `Over ${m[best].n} closed trades it kept ${Math.round(m[best].capture * 100)}% of the available move against ${Math.round(cur.capture * 100)}%, with a smaller drawdown. New positions use it; the count starts again.`, key: "promoted", force: true });
  }

  /* ----------------------------------------------------------------- record */

  _record(tr, row, now, env) {
    if (!tr.state) return;
    try {
      const s = tr.side === "long" ? 1 : -1;
      const mult = tr.multiplier;
      let exit = null;
      if (row) exit = tr.side === "long" ? row.sellPrice || (row.sellQty ? row.sellValue / row.sellQty : null) : row.buyPrice || (row.buyQty ? row.buyValue / row.buyQty : null);
      const trades = (this._trades || []).filter((t) => t.symbol === tr.symbol && t.product === tr.product && t.side === (tr.side === "long" ? "SELL" : "BUY"));
      const after = trades.filter((t) => {
        const at = Date.parse(`${String(t.at || "").replace(" ", "T")}+05:30`);
        return Number.isFinite(at) && at >= tr.entryAt - 1000;
      });
      if (after.length) exit = M.sum(after.map((t) => t.price * t.quantity)) / M.sum(after.map((t) => t.quantity));
      if (!(exit > 0)) exit = tr.last;
      const qty = tr.state.qty;
      const cost = this._costPerShare(tr, qty, tr.entry) * qty * mult;
      const netAt = (px) => M.round2((px - tr.entry) * s * qty * mult - cost);
      const capturable = Math.max(0, (tr.mfePeak - tr.entry) * s * qty * mult);
      const pb = tr.paper;
      const paperQty = M.sum(pb.fills.map((f) => f.qty));
      const paperExit = paperQty > 0 ? M.sum(pb.fills.map((f) => f.price * f.qty)) / paperQty : null;
      const models = {};
      if (tr.shadows) for (const [name, m] of Object.entries(tr.shadows)) models[name] = { exit: m.out ? m.out.price : M.round2(exit), stopped: Boolean(m.out), net: netAt(m.out ? m.out.price : exit) };
      const rec = { id: `${tr.key}:${tr.seenAt}`, key: tr.key, symbol: tr.symbol, exchange: tr.exchange, product: tr.product, side: tr.side, qty, entry: tr.entry, entryAt: new Date(tr.entryAt).toISOString(), exitAt: new Date(now).toISOString(), day: M.istDay(now), mode: env.mode, exit: M.round2(exit), net: netAt(exit), charges: M.round2(cost), peak: tr.mfePeak, capturable: M.round2(capturable), capture: capturable > 0 ? Math.round((netAt(exit) / capturable) * 1000) / 1000 : null, initialStop: tr.state.initialStop, lastStop: tr.state.stop, R: M.round2(tr.state.R), stage: tr.state.stage, fallback: Boolean(tr.state.fallback), profile: tr.profile ? tr.profile.quality : "none", calibrated: Boolean(tr.calibrated && tr.calibrated.accepted), variant: this.settings().shadow.variant, models, paper: env.mode === "paper" ? { exit: paperExit !== null ? M.round2(paperExit) : null, out: paperQty > 0, net: paperExit !== null ? netAt(paperExit) : null, fills: pb.fills, would: paperExit !== null ? M.round2(netAt(paperExit) - netAt(exit)) : null } : null };
      this.docs.putItems(TRADES, [rec]);
      const all = this.docs.items(TRADES);
      if (all.length > KEEP_TRADES) this.docs.removeItems(TRADES, all.sort((a, b) => (a.exitAt < b.exitAt ? -1 : 1)).slice(0, all.length - KEEP_TRADES).map((r) => r.id));
      this._maybePromote();
    } catch (err) {
      this.log.error("[risk guardian] the trade record could not be written:", err && err.message ? err.message : err);
    }
  }

  /* -------------------------------------------------------------- the money */

  _rollDay(now) {
    const day = M.istDay(now);
    if (this._counts.day !== day) this._counts = { day, sent: 0, placed: 0, modified: 0, cancelled: 0, exits: 0, held: 0, minute: [] };
    if (this.dayRec && this.dayRec.day !== day) {
      this._saveDay();
      this.dayRec = null;
      this._capital = null;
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

  _finishedDays(today) {
    if (this._daysCache && this._daysCache.day === today) return this._daysCache.days;
    const from = `${today.slice(0, 7)}-01`;
    const start = L.mondayOf(today) < from ? L.mondayOf(today) : from;
    const by = new Map();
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
  async _money(now, net, s) {
    const day = M.istDay(now);
    if (s.limits.capitalSource === "fixed" && s.limits.capitalFixed > 0) this._capital = s.limits.capitalFixed;
    else if (!(this._capital > 0) || now - this._fundsAt > FUNDS_MS) {
      try {
        const funds = await this.trading.funds();
        this._funds = funds;
        const base = baseOf(funds);
        if (base > 0 && !(this._capital > 0)) this._capital = base; // the morning's figure stands for the day
        this._marginAvailable = funds && funds.equity ? funds.equity.net : null;
      } catch (_) {
        /* the last figure stands */
      }
      this._fundsAt = now;
    }
    if (this._tradesDirty || now - this._tradesAt > TRADES_MS) {
      try {
        const trades = await this.trading.trades();
        const mult = new Map(net.map((p) => [keyOf(p), p.multiplier > 0 ? p.multiplier : 1]));
        this._trades = trades;
        this._charges = L.chargesOf(trades.map((t) => ({ ...t, multiplier: mult.get(keyOf(t)) || 1 })));
        this._tradesDirty = false;
      } catch (_) {
        /* the last estimate stands */
      }
      this._tradesAt = now;
    }
    const gross = L.grossOf(net);
    const exitCharges = L.exitChargesOf(net);
    const prev = this.dayRec && this.dayRec.day === day ? this.dayRec : this._savedDay && this._savedDay.day === day ? this._savedDay : null;
    this.dayRec = L.dayStep(prev, { day, now, capital: this._capital, gross, charges: this._charges.total, exitCharges }, s.limits);
    this.dayRec.chargeParts = this._charges;
    this.periods = L.periods({ today: day, todayNet: this.dayRec.net, days: this._finishedDays(day), capital: this._capital, halted: s.halt }, s.limits);
    if (this.periods.floor.hit && !s.halt) {
      this._settings = { ...s, halt: { at: new Date(now).toISOString(), capital: this._capital, floor: s.limits.capitalFloor } };
      this._saveSettings(BY);
      this._audit("halt", { capital: this._capital, floor: s.limits.capitalFloor, why: "capital is below the floor: new entries are blocked until the owner resets this by hand" });
      this._say(null, { level: "danger", title: "Capital is below the floor", text: this.periods.block.text, key: "capital-floor", force: true });
    } else if (this.periods.block && this._blockKind !== this.periods.block.kind) {
      this._audit("block", { block: this.periods.block.kind, why: this.periods.block.text });
      this._say(null, { level: "danger", title: "New entries are blocked", text: this.periods.block.text, key: `block-${this.periods.block.kind}`, force: true });
    }
    this._blockKind = this.periods.block ? this.periods.block.kind : null;
    if (this.dayRec.activated && !this._floorSaid) {
      this._floorSaid = day;
      this._say(null, { level: "ok", title: "The day's profit floor is on", text: `Day profit reached ${rs(this.dayRec.peak)}. From here ${this.dayRec.keepPct}% of the best figure is kept: if the day falls back to ${rs(this.dayRec.floor)}, everything is closed and the day is locked.`, key: "floor-on", force: true });
    }
    if (this._floorSaid && this._floorSaid !== day) this._floorSaid = null;
    return this.dayRec.fresh || null;
  }

  /** The profit floor, the loss limit or the "stop at the target" rule was hit: everything is closed and the day is locked. */
  async _lockDay(lock, env) {
    const words = lock.kind === "loss" ? `The day's loss reached the limit (${rs(lock.net)} against ${rs(lock.level)})` : lock.kind === "floor" ? `The day's profit fell back to its floor (${rs(lock.net)} against ${rs(lock.level)})` : `The day's target was reached (${rs(lock.net)})`;
    const paper = env.mode === "paper";
    this._audit("day-lock", { lock: lock.kind, net: lock.net, level: lock.level, paper, would: paper, why: `${words}: every pending order is cancelled, every position is closed and new entries are blocked for the rest of the day` });
    this._say(null, { level: lock.kind === "target" ? "ok" : "danger", title: lock.kind === "loss" ? "Daily loss limit hit: day locked" : lock.kind === "floor" ? "Profit floor hit: day locked" : "Target reached: day locked", text: `${words}. ${paper ? "In Live every pending order would now be cancelled and every position closed. Paper: nothing was sent." : "Every pending order is being cancelled and every position closed. No new entries today."}`, key: "day-lock", force: true });
    const why = `${words}`;
    for (const tr of this.trackers.values()) tr.closing = { how: "lock", why };
    this._lockWhy = why;
    if (paper) return;
    if (!env.canSend) {
      this._say(null, { level: "danger", title: "The day is locked but nothing can be sent", text: "The Trading switch is OFF, so the engine cannot close anything. Close your positions in Kite now.", key: "lock-off", force: true });
      return;
    }
    try {
      const r = await this.trading.exitAll({ confirm: "EXIT ALL", cancelOpen: true, clientRef: this._ref() }, BY);
      this._counts.sent += r.results.length;
      this._counts.exits += r.results.filter((x) => x.kind === "exit" && x.ok).length;
      this._audit("flatten", { ok: r.ok, results: r.results.map((x) => ({ kind: x.kind, symbol: x.symbol, quantity: x.quantity, ok: x.ok, error: x.error })), why });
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
  async kill(by = "") {
    const st = this.trading.status();
    const out = { sent: false, results: [], mode: "off", text: "" };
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
    this._settings = { ...s, mode: "off" };
    this._saveSettings(by);
    this.trackers.clear();
    this._say(null, { level: "danger", title: "Kill Switch pressed", text: `${out.text} The Risk Guardian is now Off.`, key: "kill", force: true });
    this._persist(this.now(), true);
    this._changed();
    return out;
  }

  /* ---------------------------------------------------------- pre-trade check */

  /**
   * Hung on TradingService.place(): would this order break a limit? Live: an order that does is refused. Paper: it is let
   * through with a warning. Orders that only close or reduce, and the engine's own orders, are never touched.
   */
  async preTrade(order, by) {
    const s = this.settings();
    if (by === BY || s.mode === "off") return null;
    const res = await this._limitsFor(order, s);
    if (res.ok || res.reduces) return res;
    this._audit("pre-trade", { symbol: order.symbol, exchange: order.exchange, side: order.side, quantity: order.quantity, by, refused: s.mode === "live", would: s.mode !== "live", checks: res.checks.filter((c) => !c.ok), why: res.message });
    if (s.mode === "live") {
      const err = new GuardianError(res.message, "rg_rejected", 423);
      err.checks = res.checks;
      throw err;
    }
    this._say(null, { level: "warn", title: `${order.symbol}: this order breaks a limit`, text: `${res.message} In Live it would have been refused. Paper: it was let through.`, key: `pre-${order.symbol}`, force: true });
    return res;
  }

  /**
   * 5 Dec 2026, for Chat Trade (docs/architecture/28-chat-trade.md): the same pre-trade limits as preTrade(), asked BEFORE a
   * confirmation card is shown, so the card can say what the Guardian would decide. Side-effect free: nothing is written to
   * the audit, nothing is said, nothing is refused. The order itself still meets preTrade() when it is sent.
   * @returns { mode, ok, reduces, message, checks } — or { mode: "off" } when the Guardian is off
   */
  async check(order) {
    const s = this.settings();
    if (s.mode === "off") return { mode: "off", ok: true, checks: [] };
    const res = await this._limitsFor(order, s);
    return { mode: s.mode, ...res };
  }

  /** The pre-trade limits for one order (shared by preTrade and check). Reads only. */
  async _limitsFor(order, s) {
    const now = this.now();
    let net = this._net && now - this._readAt < 3000 ? this._net : null;
    if (!net) {
      try {
        net = (await this.trading.positions()).net;
      } catch (_) {
        net = this._net || [];
      }
    }
    const px = order.price > 0 ? order.price : order.trigger > 0 ? order.trigger : order.refPrice > 0 ? order.refPrice : null;
    const snap = { capital: this._capital, positions: net, lock: this.dayRec && this.dayRec.day === M.istDay(now) ? this.dayRec.lock : null, block: this.periods ? this.periods.block : null, sector: sectorOf(order.symbol), sectorOf, lot: 1, multiplier: 1, stopDistance: null, costPerShare: 0, marginRequired: null, marginAvailable: null };
    let price = px;
    try {
      const side = order.side === "SELL" ? "short" : "long";
      const feed = await this.feeds.read({ key: `${keyOf(order)}:pre`, exchange: order.exchange, symbol: order.symbol, product: order.product, quantity: order.side === "SELL" ? -order.quantity : order.quantity, average: px, last: px, readAt: now, entryAt: now });
      this.feeds.forget(`${keyOf(order)}:pre`);
      if (!price && feed.last > 0) price = feed.last;
      snap.lot = feed.lot;
      if (price > 0) {
        snap.costPerShare = this._costPerShare(order, order.quantity, price);
        const st = T.start({ side, entry: price, qty: order.quantity, entryAt: now }, feed.ctx(side, { costPerShare: snap.costPerShare, fallbackPct: s.engine.fallbackPct }), this.paramsFor(order).params);
        if (!st.fallback) snap.stopDistance = st.R;
      }
    } catch (_) {
      /* without a reading the distance-based check is left out, and says so below */
    }
    const pf = this.paramsFor(order);
    return L.preTrade({ ...order, price }, snap, { ...s.limits, riskPerTradePct: pf.riskPct });
  }

  /* ------------------------------------------------------- state on the disk */

  _persist(now, force = false) {
    if (!force && now - this._savedAt < 1500) return;
    this._savedAt = now;
    try {
      const trackers = [...this.trackers.values()].map((t) => ({ key: t.key, day: M.istDay(now), tag: t.tag, side: t.side, entryAt: t.entryAt, seenAt: t.seenAt, state: t.state, mem: t.mem, gmem: t.gmem, sized: t.sized, shadows: t.shadows, mfePeak: t.mfePeak, slice: t.slice, paper: t.paper }));
      const { fresh, ...day } = this.dayRec || {};
      this.docs.write(STATE, { v: VERSION, at: new Date(now).toISOString(), trackers, day: this.dayRec ? day : null, capital: this._capital });
    } catch (err) {
      this.log.error("[risk guardian] the state could not be saved:", err && err.message ? err.message : err);
    }
  }

  /** Once, before anything else is done after a start: what was known is read back, to be checked against the broker. */
  _recover(now) {
    if (this._recovered) return;
    this._recovered = true;
    this._saved = new Map();
    try {
      const st = this.docs.read(STATE, null);
      if (!st || !Array.isArray(st.trackers)) return;
      for (const t of st.trackers) if (t && t.key) this._saved.set(t.key, t);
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
      const out = t.paper.fills.length ? { qty: M.sum(t.paper.fills.map((f) => f.qty)), price: M.round2(M.sum(t.paper.fills.map((f) => f.price * f.qty)) / M.sum(t.paper.fills.map((f) => f.qty))), how: t.paper.fills[t.paper.fills.length - 1].how, at: t.paper.fills[t.paper.fills.length - 1].at } : null;
      return {
        key: t.key, symbol: t.symbol, exchange: t.exchange, product: t.product, segment: segmentOf(t), side: t.side, qty: t.qty, entry: t.entry, last: t.last,
        stop: stt ? stt.stop : null, initialStop: stt ? stt.initialStop : null, stage: stt ? stt.stage : "none", gainR: stt ? M.round2(stt.gainR) : null, k: stt ? M.round2(stt.k) : null,
        atRisk: money.atRisk, locked: money.locked, distance: dist !== null ? { rs: M.round2(dist), pct: Math.round((dist / t.last) * 10000) / 100 } : null,
        reason: stt ? stt.reason : "", fallback: Boolean(stt && stt.fallback), illiquid: Boolean(stt && stt.illiquid), clamped: Boolean(stt && stt.clamped), stale: Boolean(t.feed && t.feed.stale),
        profile: t.profile || null, calibrated: t.calibrated || null, paramsFrom: t.paramsFrom || [], params: t.params || null,
        cover: { ...cover, kind: V.carries(t.product) ? "GTT" : "stop order" }, protected: s.mode === "paper" ? cover.covered >= (t.paper.qty || 0) && t.paper.qty > 0 : cover.covered >= t.qty,
        want: t.want || null, closing: t.closing ? t.closing.why : "", risk: t.risk || null, tick: t.feed ? t.feed.tick : null, source: t.feed ? t.feed.source : "",
        paper: s.mode === "paper" ? { qty: t.paper.qty, out, orders: t.paper.orders.filter((o) => o.pending > 0).map((o) => ({ id: o.id, type: o.type, trigger: o.trigger, price: o.price, quantity: o.pending })) } : null,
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
    };
  }

  /** Closed trades, newest first, with what each model would have done. */
  record({ limit = 100 } = {}) {
    const all = this.docs.items(TRADES).sort((a, b) => (a.exitAt < b.exitAt ? 1 : -1));
    return { total: all.length, trades: all.slice(0, Math.max(1, Math.min(500, Number(limit) || 100))), models: this.models(), days: this.docs.items(DAYS).sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, 60) };
  }

  /** For the live channel: changes exactly when a page should read again. */
  fingerprint() {
    const s = this.settings();
    const d = this.dayRec;
    return [s.mode, s.preset, s.halt ? 1 : 0, s.shadow.variant, this._why, this._health.brokerOk, this.alerts.length ? this.alerts[this.alerts.length - 1].at : 0, d ? [Math.round(d.net), d.floor, d.lock ? d.lock.kind : 0] : 0, [...this.trackers.values()].map((t) => [t.key, t.qty, t.state ? [t.state.stop, t.state.stage] : 0, t.cover ? [t.cover.covered, t.cover.by] : 0, t.paper.qty, t.closing ? 1 : 0])];
  }
}

module.exports = { RiskGuardian, GuardianError, VERSION, BY, SETTINGS, STATE, AUDIT, TRADES, DAYS, CALIBRATION, MODES, LIVE_WORDS, PRESETS, SEGMENTS, VARIANTS, ENGINE, FIXED_PCT, PROMOTE_MIN, defaults, cleanSettings, keyOf, segmentOf };
