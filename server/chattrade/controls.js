"use strict";
// Chat Trade · the desk's controls, asked for in chat (11 Dec 2026, the owner: "centrally we can do everything what we are
// doing through different screens, like placing orders, stoploss, Trading ON or OFF etc.").
//
// The same rule as for an order: THE MODEL UNDERSTANDS, THE CODE DECIDES. A control tool (tools.js, `control: true`) only asks.
// This file checks the request against what is true right now and answers with a confirmation card, or a refusal with its
// reason. Nothing changes before the owner's own press on the card; at the press the same check runs again on fresh facts
// (engine.js, _confirmControl), and only then is the one existing function of the desk called that the screen's own button
// calls: the Trading switch, the Risk Guardian's per-stock setting, a price alert, the watchlist, the day's goal.
//
// What is deliberately NOT here: the Risk Guardian's mode (Off / Paper / Live). Live lets the engine send protective orders
// by itself, and the owner decided that this is switched on by them, on its own screen, with the typed words (5 Dec 2026).
// Chat reads the mode and points at that screen; it never changes it.
//
// Pure: no clock, no network, no store. Everything it needs is handed in as facts.

const crypto = require("node:crypto");

/** @type {{ tighter: number, standard: null, looser: number }} */ const TIGHT = { tighter: 0.7, standard: null, looser: 1.4 }; // × the Guardian's usual trailing distance for the stock
const MULT_RANGE = [0.5, 2.5]; // riskguardian/trail.js LIMITS.mult
const GOAL_RANGE = [0.25, 20]; // trading/discipline.js

const newId = () => `c${crypto.randomBytes(6).toString("hex")}`;
const rs = (/** @type {number} */ x) => `₹${(Math.round(Number(x) * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const { num: isNum } = require("../figures");
const refusal = (/** @type {string} */ code, /** @type {string} */ text) => ({ type: "refusal", code, text });
const clamp = (/** @type {number} */ x, /** @type {number[]} */ [lo, hi]) => Math.min(hi, Math.max(lo, x));
const pctText = (/** @type {number} */ x) => `${Math.round(x * 100) / 100}%`;
const list = (/** @type {string[]} */ xs, /** @type {number} */ max = 6) => (xs.length > max ? `${xs.slice(0, max).join(", ")} and ${xs.length - max} more` : xs.join(", "));

/** A control card, in the shape the order cards have (so the store, the audit log and the page treat it the same way). */
function card(/** @type {CardArgs} */ { control, title, lines = [], flags = [], notes = [], full = false, why = [], confirmText, link = null }, /** @type {Shape} */ f) {
  const now = f.now || Date.now();
  /** @type {Partial<NonNullable<typeof f.settings>>} */ const s = f.settings || {};
  const reasons = [...why];
  if (flags.some((x) => x.level === "danger") && !reasons.length) reasons.push("it carries a warning");
  const isFull = full || reasons.length > 0;
  return {
    type: "card",
    card: {
      id: newId(),
      tag: "",
      kind: "control",
      control,
      title,
      lines,
      legs: [],
      flags,
      notes,
      defaults: [],
      inferred: [],
      short: false,
      simulated: false, // a control is the real thing in both modes: a switch is a switch
      value: 0,
      confirm: isFull ? "full" : "fast",
      confirmWhy: reasons,
      confirmText: confirmText || `I confirm: ${title.charAt(0).toLowerCase()}${title.slice(1)}.`,
      checks: [],
      link,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + (s.cardSeconds || 60) * 1000).toISOString(),
      status: "waiting",
    },
  };
}

/* ───────────────────────────────────────────────────────────────── the Trading switch ───────────────────────────────── */
function prepareSwitch(/** @type {{ on: boolean }} */ input, /** @type {Shape} */ f) {
  const want = input.on === true;
  /** @type {Partial<NonNullable<typeof f.trading>>} */ const t = f.trading || {};
  if (Boolean(t.enabled) === want) return refusal("no_change", `The Trading switch is already ${want ? "ON" : "OFF"}${t.changedBy ? ` (set by ${t.changedBy})` : ""}. Nothing to change.`);
  /** @type {CardCardFlag[]} */ const flags = [];
  /** @type {string[]} */ const notes = [];
  const auto = t.auto && t.auto.enabled ? t.auto : null;
  if (want) {
    flags.push({ level: "danger", text: "From this press, an order card you confirm goes to Zerodha with real money. Chat orders stop being SIMULATED." });
    if (!t.connected) flags.push({ level: "warn", text: "Zerodha is not connected: log in to Kite first. Until then no order can be sent, whatever the switch says." });
    if (f.clock && f.clock.tradingDay === false) flags.push({ level: "warn", text: `The market is closed today${f.clock.holiday ? ` (${f.clock.holiday})` : ""}.` });
    if (auto) notes.push(`The automatic schedule turns it OFF at ${auto.offClock || auto.off || "3:15 PM"}; a change made by hand wins for today.`);
    notes.push("The Risk Guardian's mode does not change with this switch: Live is switched on by you, on Positions.");
    return card({ control: { type: "switch", on: true }, title: "TURN TRADING ON", lines: ["Confirmed order cards will go to Zerodha (NSE, intraday)."], flags, notes, full: true, why: ["it lets real orders out"], confirmText: "I confirm: turn the Trading switch ON. Orders I confirm will go to Zerodha with real money." }, f);
  }
  const open = (f.positions || []).filter((p) => Number(p.quantity) !== 0);
  const pending = f.pending || [];
  if (open.length) flags.push({ level: "danger", text: `You have ${open.length} open position${open.length === 1 ? "" : "s"} (${list(open.map((p) => p.symbol))}). With Trading OFF the site refuses every order, exits and cancels included: close them first, or close them in Kite.` });
  if (pending.length) flags.push({ level: "warn", text: `${pending.length} order${pending.length === 1 ? " is" : "s are"} still waiting at Zerodha (${list([...new Set(pending.map((o) => o.symbol))])}). They stay there; the site cannot cancel them while Trading is OFF.` });
  if (f.guardian && f.guardian.mode === "live") flags.push({ level: "warn", text: "The Risk Guardian is Live: with Trading OFF it cannot place or move its stops." });
  if (auto) notes.push(`The automatic schedule turns it ON at ${auto.onClock || auto.on || "9:15 AM"} on the next trading day; a change made by hand wins for today.`);
  notes.push("After this, chat orders are SIMULATED (a paper book) until the switch is ON again.");
  return card({ control: { type: "switch", on: false }, title: "TURN TRADING OFF", lines: ["No order can leave the site. Chat orders become SIMULATED."], flags, notes, confirmText: "I confirm: turn the Trading switch OFF. The site will send no order, exits included." }, f);
}

/* ───────────────────────────────────────────────────────────────── the Guardian's trailing stop ─────────────────────── */
function prepareTrailing(/** @type {{ symbol: string | null, tightness: string }} */ input, /** @type {Shape} */ f) {
  const g = f.guardian;
  const tight = input.tightness;
  if (!(tight in TIGHT)) return refusal("bad_setting", "Choose tighter, standard or looser.");
  if (!g) return refusal("guardian_missing", "The Risk Guardian is not available here, so nothing trails a stop by itself. I can place a fixed stop-loss order, or move one: say the price.");
  if (g.mode === "off") return refusal("guardian_off", "Nothing trails stops right now: the Risk Guardian is Off. It is switched to Paper or Live by you, on Positions → Risk → Risk Guardian. From here I can place a fixed stop-loss order or move an existing stop: say the price.");
  const tracked = g.positions || [];
  let symbols;
  if (input.symbol) {
    const e = f.resolved && f.resolved.entry;
    if (!e) return refusal("unknown_symbol", (f.resolved && f.resolved.message) || `"${String(input.symbol).slice(0, 40)}" is not an NSE symbol.`);
    symbols = [e.s];
  } else {
    symbols = [...new Set(tracked.filter((p) => p.exchange === "NSE").map((p) => p.symbol))];
    if (!symbols.length) return refusal("nothing_open", "There is no open position for the Risk Guardian to trail. Name a stock and the setting waits for its next position.");
  }
  if (symbols.length > 20) symbols = symbols.slice(0, 20);
  /** @type {Record<string, number | null>} */ const set = {};
  /** @type {string[]} */ const lines = [];
  let changes = 0;
  for (const sym of symbols) {
    const base = isNum((f.baseMult || {})[sym]) ? f.baseMult[sym] : 1;
    const now = isNum((f.ownMult || {})[sym]) ? f.ownMult[sym] : null;
    const next = TIGHT[tight] === null ? null : Math.round(clamp(base * TIGHT[tight], MULT_RANGE) * 100) / 100;
    if (next !== now) changes += 1;
    set[sym] = next;
    const p = tracked.find((x) => x.symbol === sym);
    const where = p && isNum(p.stop) ? ` Its stop is at ${rs(p.stop)} now${p.distance && isNum(p.distance.rs) ? ` (${rs(p.distance.rs)} behind ${rs(p.last)})` : ""}.` : p ? "" : " No open position now: the setting waits for the next one.";
    lines.push(`${sym}: ${next === null ? "the Guardian's own distance" : `${next}× the noise band (${tight}; its usual is ${Math.round(base * 100) / 100}×)`}.${where}`);
  }
  if (!changes) return refusal("no_change", `${list(symbols)} ${symbols.length === 1 ? "is" : "are"} already trailed ${tight === "standard" ? "at the Guardian's own distance" : tight}. Nothing to change.`);
  /** @type {CardCardFlag[]} */ const flags = [];
  const notes = ["The Guardian works the distance out from the stock's own noise; it moves a stop only in your favour, never away."];
  if (g.mode === "paper") flags.push({ level: "warn", text: "The Risk Guardian is in PAPER: it works each stop out and records it, and nothing rests at Zerodha. Live is switched on by you, on Positions → Risk → Risk Guardian." });
  if (g.mode === "live" && !g.tradingOn) flags.push({ level: "warn", text: "The Trading switch is OFF: the Guardian cannot place or move a stop until it is ON." });
  const title = `TRAIL ${list(symbols, 4)} ${tight === "standard" ? "AT THE USUAL DISTANCE" : tight.toUpperCase()}`;
  return card({ control: { type: "trailing", tightness: tight, set }, title, lines, flags, notes, full: tight === "looser" && g.mode === "live", why: tight === "looser" && g.mode === "live" ? ["it gives live stops more room"] : [], link: { label: "Risk Guardian", href: "/vdesk/stock-report?view=account" } }, f);
}

/* ───────────────────────────────────────────────────────────────── a price alert ────────────────────────────────────── */
/** @returns {PrepareAlertResult} */
function prepareAlert(/** @type {{ symbol: string, price: number, direction: string | null }} */ input, /** @type {Shape} */ f) {
  const e = f.resolved && f.resolved.entry;
  if (!e) return refusal("unknown_symbol", (f.resolved && f.resolved.message) || `"${String(input.symbol).slice(0, 40)}" is not an NSE symbol.`);
  const price = Number(input.price);
  if (!(price > 0 && price < 1e7)) return refusal("bad_price", "Say the price to be told about.");
  const last = f.quote && isNum(f.quote.last) ? f.quote.last : null;
  let dir = input.direction === "above" || input.direction === "below" ? input.direction : null;
  /** @type {string[]} */ const defaults = [];
  if (!dir) {
    if (last === null) return { type: "question", about: "price", text: `The price of ${e.s} could not be read just now. Tell you when it rises to ${rs(price)}, or when it falls to it?`, options: [`When ${e.s} rises to ${price}`, `When ${e.s} falls to ${price}`] };
    dir = price >= last ? "above" : "below";
    defaults.push(`"${dir}" (the price is ${rs(last)} now)`);
  }
  const flags = [];
  if (last !== null && ((dir === "above" && last >= price) || (dir === "below" && last <= price))) flags.push({ level: "warn", text: `${e.s} is at ${rs(last)}, already ${dir === "above" ? "at or above" : "at or below"} ${rs(price)}: the alert would ring at once.` });
  if ((f.alerts || []).some((a) => a.symbol === e.s && Number(a.price) === price && a.dir === dir && !a.firedAt)) return refusal("no_change", `There is already an alert for ${e.s} ${dir} ${rs(price)}.`);
  const out = card({ control: { type: "alert", symbol: e.s, price, dir }, title: `ALERT: ${e.s} ${dir === "above" ? "at or above" : "at or below"} ${rs(price)}`, lines: [`${e.n || e.s}${last !== null ? ` is at ${rs(last)} now` : ""}. You are told once, when it gets there.`], flags, notes: ["An alert is not an order: nothing is bought or sold when it rings."] }, f);
  out.card.defaults = defaults;
  return out;
}

/* ───────────────────────────────────────────────────────────────── the watchlist ────────────────────────────────────── */
function prepareWatchlist(/** @type {{ action: string, symbol: string }} */ input, /** @type {Shape} */ f) {
  const e = f.resolved && f.resolved.entry;
  if (!e) return refusal("unknown_symbol", (f.resolved && f.resolved.message) || `"${String(input.symbol).slice(0, 40)}" is not an NSE symbol.`);
  const have = (f.watchlist || []).includes(e.s);
  const name = f.watchlistName ? `“${f.watchlistName}”` : "your open watchlist";
  if (input.action === "add") {
    if (have) return refusal("no_change", `${e.s} is already on ${name}.`);
    if (f.watchlistMax && (f.watchlist || []).length >= f.watchlistMax) return refusal("full", `${name} is full (${f.watchlistMax} stocks). Remove one first.`);
    return card({ control: { type: "watchlist", action: "add", symbol: e.s }, title: `ADD ${e.s} TO THE WATCHLIST`, lines: [`${e.n || e.s} goes on ${name}; the Watchlist and the Desk read it from the next minute.`] }, f);
  }
  if (input.action === "remove") {
    if (!have) return refusal("no_change", `${e.s} is not on ${name}.`);
    return card({ control: { type: "watchlist", action: "remove", symbol: e.s }, title: `REMOVE ${e.s} FROM THE WATCHLIST`, lines: [`${e.n || e.s} leaves ${name}. Its positions, orders and alerts are not touched.`] }, f);
  }
  return refusal("bad_action", "Say add or remove.");
}

/* ───────────────────────────────────────────────────────────────── the day's goal ───────────────────────────────────── */
function prepareGoal(/** @type {{ target_percent: number | null, stop_percent: number | null }} */ input, /** @type {Shape} */ f) {
  /** @type {Partial<NonNullable<typeof f.goal>>} */ const cur = f.goal || {};
  const t = input.target_percent;
  const st = input.stop_percent;
  if (t === null && st === null) return refusal("nothing", "Say the target, the stop, or both, as a percent of the morning's margin.");
  for (const [name, v] of [["target", t], ["stop", st]]) {
    if (v === null) continue;
    if (!isNum(v) || v < GOAL_RANGE[0] || v > GOAL_RANGE[1]) return refusal("out_of_range", `The day's ${name} is a percent of the morning's margin between ${GOAL_RANGE[0]} and ${GOAL_RANGE[1]}. ${isNum(v) && v > GOAL_RANGE[1] ? "If you meant rupees, say the percent instead." : ""}`.trim());
  }
  const next = { targetPct: t === null ? cur.targetPct : Math.round(t * 100) / 100, stopPct: st === null ? cur.stopPct : Math.round(st * 100) / 100 };
  if (next.targetPct === cur.targetPct && next.stopPct === cur.stopPct) return refusal("no_change", `The day's goal is already a target of ${pctText(cur.targetPct)} and a stop of ${pctText(cur.stopPct)}.`);
  /** @type {string[]} */ const parts = [];
  /** @type {string[]} */ const lines = [];
  if (next.targetPct !== cur.targetPct) {
    parts.push(`TARGET ${pctText(next.targetPct)}`);
    lines.push(`Profit target: ${pctText(next.targetPct)} of the morning's margin (it was ${pctText(cur.targetPct)})${isNum(f.capital) && f.capital > 0 ? `, about ${rs(Math.round((f.capital * next.targetPct) / 100))}` : ""}.`);
  }
  if (next.stopPct !== cur.stopPct) {
    parts.push(`STOP ${pctText(next.stopPct)}`);
    lines.push(`Loss stop: ${pctText(next.stopPct)} of the morning's margin (it was ${pctText(cur.stopPct)})${isNum(f.capital) && f.capital > 0 ? `, about ${rs(Math.round((f.capital * next.stopPct) / 100))}` : ""}.`);
  }
  /** @type {CardCardFlag[]} */ const flags = [];
  const looser = isNum(cur.stopPct) && next.stopPct > cur.stopPct;
  if (looser && f.marketOpen) flags.push({ level: "warn", text: "This lets today's loss run further than you had set, in the middle of the session." });
  if (cur.enabled === false) flags.push({ level: "warn", text: "The daily goal is switched off on the Positions page: the figures are saved, but no reminder is raised until it is on." });
  return card({ control: { type: "goal", targetPct: next.targetPct, stopPct: next.stopPct }, title: `SET THE DAY'S GOAL: ${parts.join(", ")}`, lines, flags, notes: ["The goal raises reminders; it places no order by itself."], full: looser && Boolean(f.marketOpen), why: looser && f.marketOpen ? ["it loosens today's loss stop while the market is open"] : [] }, f);
}

/** One control request → { type: "card", card } | { type: "refusal", code, text } | { type: "question", … } */
function prepareControl(/** @type {string} */ name, /** @type {Input} */ input, /** @type {ControlFactsOut} */ f) {
  if (name === "set_trading_switch") return prepareSwitch(input, f);
  if (name === "set_trailing_stop") return prepareTrailing(input, f);
  if (name === "set_price_alert") return prepareAlert(input, f);
  if (name === "change_watchlist") return prepareWatchlist(input, f);
  if (name === "set_daily_goal") return prepareGoal(input, f);
  return refusal("unknown", "Not a control.");
}

/** The part of a control card that must not change between showing it and doing it. */
const essence = (/** @type {CardCard} */ c) => JSON.stringify([c.control, c.confirm]);

/* ───────────────────────────────────────────────────────────────── the screens a button can open ────────────────────── */
const DESK = "/vdesk/stock-report";
const SCREEN_LINKS = {
  desk: (/** @type {string} */ sym) => ({ label: sym ? `${sym} on the Desk` : "the Desk", href: sym ? `${DESK}?s=${encodeURIComponent(sym)}` : DESK }),
  watchlist: () => ({ label: "the Watchlist", href: `${DESK}?view=watchlist` }),
  positions: () => ({ label: "Positions", href: `${DESK}?view=account` }),
  orders: () => ({ label: "Orders", href: `${DESK}?view=account` }),
  now: () => ({ label: "Now", href: `${DESK}?view=now` }),
  screener: () => ({ label: "the Screener", href: `${DESK}?view=screener` }),
  trade_setup: () => ({ label: "Trade setup", href: `${DESK}?view=setup` }),
  research: (/** @type {string} */ sym) => ({ label: sym ? `Research on ${sym}` : "Research", href: sym ? `${DESK}?view=research&s=${encodeURIComponent(sym)}` : `${DESK}?view=research` }),
  journal: () => ({ label: "the Journal", href: `${DESK}?view=journal` }),
  calendar: () => ({ label: "the Calendar", href: `${DESK}?view=calendar` }),
  risk_guardian: () => ({ label: "the Risk Guardian (on Positions)", href: `${DESK}?view=account` }),
  home: () => ({ label: "the home page", href: "/vdesk" }),
};
/** { screen, symbol } → { label, href } | null. The symbol is used only when it is a plain NSE symbol. */
function screenLink(/** @type {{ screen: string, symbol: string }} */ input) {
  const make = SCREEN_LINKS[input && input.screen];
  if (!make) return null;
  const sym = input.symbol && /^[A-Z0-9][A-Z0-9&_.-]{0,24}$/.test(String(input.symbol).toUpperCase()) ? String(input.symbol).toUpperCase() : "";
  return make(sym);
}

module.exports = { prepareControl, essence, screenLink, TIGHT };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../trading/service").TradingService>} TradingService */
/** @typedef {import("../riskguardian/engine").CleanOverrideOut} CleanOverrideOut */
/** @typedef {import("../riskguardian/engine").StateDefaults} StateDefaults */
/** @typedef {import("../riskguardian/engine").StateHealth} StateHealth */
/** @typedef {import("../riskguardian/engine").StatePresets} StatePresets */
/** @typedef {import("../riskguardian/engine").StateRanges} StateRanges */
/** @typedef {import("../riskguardian/engine").StateSegments} StateSegments */
/** @typedef {import("./clock").ClockForEntryCutoff} ClockForEntryCutoff */
/** @typedef {import("./clock").ClockForMarketClose} ClockForMarketClose */
/** @typedef {import("./clock").ClockForOpen} ClockForOpen */
/** @typedef {import("./clock").ClockForOurSquareOff} ClockForOurSquareOff */
/** @typedef {import("./clock").ClockForWarn} ClockForWarn */
/** @typedef {import("./clock").ClockForZerodhaSquareOff} ClockForZerodhaSquareOff */
/** @typedef {import("./engine").ControlFactsOut} ControlFactsOut */
/** @typedef {import("./master").EntriesMis} EntriesMis */
/** @typedef {NonNullable<ReturnType<typeof screenLink>>} ScreenLinkOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof card>>["card"]> & { calls?: { name: string, input: object }[], chatId?: string, message?: string, by?: string, confirmedAt?: string, confirmedBy?: string, result?: string, failure?: string, leverage?: number, exchange?: string, product?: string, margin?: { needed: number, available: number, source: string }, stopHint?: { price: number, from: string, risk: number } }} CardCard */
/** @typedef {{ type: string, on?: boolean, tightness?: string, set?: Record<string, number | null>, symbol?: string, price?: number, dir?: string, action?: string, targetPct?: number, stopPct?: number }} Control */
/** @typedef {{ control: Control, title: string, lines?: string[], flags?: { level: string, text: string }[], notes?: string[], full?: boolean, why?: string[], confirmText?: string, link?: { label: string, href: string } | null }} CardArgs */
/** @typedef {{ now: number, settings: Settings, clock: Clock, trading: TradingService, guardian: Guardian, positions?: Position2[], pending?: PendingRow[], resolved?: Resolved, baseMult: Record<string, number>, ownMult: Record<string, number | null>, quote?: Quote | null, alerts?: { symbol: string, price: number, dir: string }[], watchlist?: string[], watchlistMax?: number, goal?: Goal, capital?: number, marketOpen?: boolean, mode?: string, watchlistName?: string }} Shape */
/** @typedef {{ cardSeconds: number, provider?: string, model?: string, effort?: string, etfs?: boolean, entryType?: string, exitType?: string, fastConfirm?: boolean, fastMax?: number, largeValue?: number, largeTimesUsual?: number, limitFarPct?: number, entryCutoffMin?: number, warnMin?: number, squareOffMin?: number, autoSquareOff?: boolean, paperCapital?: number, modelTimeoutSec?: number }} Settings */
/** @typedef {{ tradingDay: boolean, exitsOpen: boolean, date?: string, holiday?: string, nowClock?: string, open?: ClockForOpen, entryCutoff?: ClockForEntryCutoff, warn?: ClockForWarn, ourSquareOff?: ClockForOurSquareOff, zerodhaSquareOff?: ClockForZerodhaSquareOff, marketClose?: ClockForMarketClose, phase?: string, entriesOpen?: boolean, message?: string }} Clock */
/** @typedef {{ mode: string, positions: Position[], tradingOn?: boolean, at?: string, now?: number, version?: string, liveWords?: string, why?: string, connected?: boolean, settings?: Settings2, presets?: StatePresets, segments?: StateSegments, ranges?: StateRanges, defaults?: StateDefaults, health?: StateHealth, day?: null, periods?: null, halt?: null, left?: number | null, alerts?: unknown[], standby?: null, offline?: null, capitalFrom?: string | null, handovers?: unknown[] }} Guardian */
/** @typedef {{ symbol: string, exchange: string, stop: number, last: number, distance: { rs: number } }} Position */
/** @typedef {{ v: string, mode: string, preset: string, limits: Limits, trail: Trail, segments: Record<string, never>, symbols: Record<string, CleanOverrideOut>, engine: Engine, alerts: { app: boolean, telegram: boolean, email: boolean }, shadow: Shadow, halt: null, left?: number | null }} Settings2 */
/** @typedef {{ capitalSource: string, capitalFixed: number, riskPerTradePct: number, maxOpen: number, maxSymbolPct: number, maxSectorPct: number, maxLots: number, checkMargin: boolean, dailyLossPct: number, lockActivatePct: number, lockKeepPct: number, lockStepPct: number, lockKeepStepPct: number, targetPct: number, targetAction: string, targetTighten: number, weeklyLossPct: number, monthlyLossPct: number, capitalFloor: number }} Limits */
/** @typedef {{ pct: number, mult: number, buffer: number, snap: number, beAt: number, tightenFrom: number, tightenFull: number, tightenTo: number, fade: number, lastMin: number, lastMult: number, minTicks: number, spreadMult: number, slipTicks: number, minK: number, bookAt: number, bookFraction: number }} Trail */
/** @typedef {{ unprotectedSecs: number, stuckSecs: number, minImproveTicks: number, minImprovePct: number, minGapSecs: number, squareOffLeadMin: number, oversize: string, limitBufferPct: number, optionBufferPct: number, gttBufferPct: number, maxOrdersPerSecond: number, fallbackPct: number }} Engine */
/** @typedef {{ on: boolean, autoPromote: boolean, variant: string, since: null }} Shadow */
/** @typedef {{ symbol: string, quantity: number, exchange?: string, token?: number, product?: string, overnight?: number, multiplier?: number, average?: number, last?: number, close?: number, pnl?: number, m2m?: number, realised?: number, unrealised?: number, buyQty?: number, buyPrice?: number, buyValue?: number, sellQty?: number, sellPrice?: number, sellValue?: number, dayBuyQty?: number, daySellQty?: number }} Position2 */
/** @typedef {{ symbol: string, id?: string, parentId?: null, exchangeId?: null, status?: string, message?: string, variety?: string, exchange?: string, token?: number, side?: string, type?: string, product?: string, validity?: string, quantity?: number, pending?: number, filled?: number, cancelled?: number, price?: number, trigger?: number, average?: number, tag?: string, placedAt?: string, exchangeAt?: null, placedBy?: string }} PendingRow */
/** @typedef {{ entry: Entry | null, message?: string, ok?: boolean, mis?: EntriesMis }} Resolved */
/** @typedef {{ s: string, n: string, t?: number, z?: number, lev?: number, marginPct?: number, fund?: boolean, tradable?: boolean, reason?: string, why?: string }} Entry */
/** @typedef {{ last: number, token?: number, prevClose?: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, volume?: number, avgPrice?: number, buyQty?: number, sellQty?: number, upperCircuit?: number, lowerCircuit?: number, time?: string, oi?: number | null, oiHigh?: null, oiLow?: null, depth?: { b: number[][], a: number[][] }, asOf?: string }} Quote */
/** @typedef {{ targetPct: number, stopPct: number, enabled: boolean, protectFromPct?: number, keepPct?: number, posGivebackPct?: number, posMinGain?: number, repeatMin?: number, notify?: boolean, applyToGuard?: boolean, collectPct?: number, note?: string }} Goal */
/** @typedef {{ on?: boolean, symbol?: string, price?: number, direction?: string | null, action?: string, target_percent?: number | null, stop_percent?: number | null, tightness?: string }} Input */
/** @typedef {NonNullable<NonNullable<NonNullable<NonNullable<ReturnType<typeof card>>["card"]>["control"]>["set"]> & { RELIANCE?: number, TCS?: number, ITC?: number }} CardCardControlSet */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof card>>["card"]>["control"]>} CardCardControl */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<typeof card>>["card"]>["flags"]>[number]} CardCardFlag */
/** @typedef {{ type: string, card?: CardCard, about?: string, text?: string, options?: string[], code?: string }} PrepareAlertResult */
