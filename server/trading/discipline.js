"use strict";
// The daily goal and profit protection: a target, a stop and a guard against giving profits back.
//
//   daily target   3% of the morning's available margin (configurable): reach it and stop for the day
//   daily stop     1.5% of the same margin (half the target, configurable): reach it and stop
//   protection     once the day has been up by 1% of the margin, at least half of the day's best
//                  must be kept; falling below that — or back into a loss — raises a reminder
//   per position   an open position that was up and has given back half of its best gain raises a
//                  reminder with the price that would keep the other half
//
// Built for one habit the owner named: staying in a winning day for "the next, and the next", until
// the gain is gone and the principal follows. Every reminder says what happened in rupees and what
// to do. Nothing here places, changes or cancels an order — the trader acts. (An optional switch can
// copy the target and the stop into the risk guard, which then refuses NEW trades once either is
// reached; exits always go through.)
//
// Pure functions: the trading service supplies the numbers and keeps the day's record.
//
// 9 Dec 2026 (the owner: "Today's best data is wrong"): until Zerodha's beginning-of-day reset (early morning), its positions
// still carry the LAST session's trades and P&L. The day's record starts at midnight IST, so yesterday's figures were counted as
// today's best and a "given back" reminder followed. Now the day is counted only from 9:00 AM IST (the pre-open) on an NSE
// trading day; before that (and on a day without a session) the goal says it has not started, records nothing and raises
// nothing. A best recorded before 9:00 AM (an old record) is cleared, with the reminders it raised, and the morning margin read
// before then is read again.

const { onStep } = require("../market/ticks"); // a price on the step NSE trades the stock in

const IST = 5.5 * 3600 * 1000;
const istDay = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const SESSION_FROM = "09:00"; // IST: the pre-open; Zerodha's positions are today's by then
/** When the day's counting starts (ms): 9:00 AM IST on that date. */
const sessionStart = (/** @type {string} */ date) => Date.parse(`${date}T${SESSION_FROM}:00+05:30`);
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d >= 1 && d <= 5;
};
const { num } = require("../figures");
const r0 = (/** @type {number} */ x) => Math.round(x);
const rs = (/** @type {number} */ x) => `₹${Math.round(Math.abs(x)).toLocaleString("en-IN")}`;
const signed = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${rs(x)}`;

const DISCIPLINE_DEFAULTS = {
  enabled: true,
  targetPct: 3, // of the morning's available margin
  stopPct: 1.5, // of the same margin
  protectFromPct: 1, // protection starts once the day has been up this much
  keepPct: 50, // keep at least this share of the day's best
  posGivebackPct: 50, // a position that gives back this share of its best gain raises a reminder
  posMinGain: 500, // ₹: smaller gains are noise
  repeatMin: 10, // a reminder that still holds is repeated after this many minutes
  notify: true, // send reminders to Telegram / WhatsApp when they are set up
  applyToGuard: false, // copy the target and the stop into the risk guard (it refuses new trades)
  collectPct: 1, // ask to collect the profit from this share of the margin (1 Dec 2026)
  note: "", // your own words to yourself, shown when you are asked to collect
};

function cleanDiscipline(/** @type {Shape} */ c = {}) {
  const f = /** @param {number | undefined} x @param {number} lo @param {number} hi @param {number} d */ (x, lo, hi, d) => {
    const v = Number(x);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v * 100) / 100)) : d;
  };
  const D = DISCIPLINE_DEFAULTS;
  return {
    enabled: c.enabled === undefined ? D.enabled : Boolean(c.enabled),
    targetPct: f(c.targetPct, 0.25, 20, D.targetPct),
    stopPct: f(c.stopPct, 0.25, 20, D.stopPct),
    protectFromPct: f(c.protectFromPct, 0.1, 20, D.protectFromPct),
    keepPct: f(c.keepPct, 10, 95, D.keepPct),
    posGivebackPct: f(c.posGivebackPct, 10, 95, D.posGivebackPct),
    posMinGain: f(c.posMinGain, 0, 1e7, D.posMinGain),
    repeatMin: f(c.repeatMin, 2, 120, D.repeatMin),
    notify: c.notify === undefined ? D.notify : Boolean(c.notify),
    applyToGuard: Boolean(c.applyToGuard),
    collectPct: f(c.collectPct, 0.05, 20, D.collectPct),
    note: String(c.note || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 240),
  };
}

/**
 * The morning's available margin: Zerodha's opening balance plus collateral (steady through the
 * day), or the live available margin when the opening balance is not reported.
 */
function baseOf(/** @type {{ equity: Equity, commodity?: null } | null} */ funds) {
  const e = funds && funds.equity;
  if (!e) return null;
  /** @type {Partial<NonNullable<typeof e.available>>} */ const a = e.available || {};
  const open = (num(a.opening) ? a.opening : 0) + (num(a.collateral) ? a.collateral : 0);
  if (open > 0) return open;
  return num(e.net) && e.net > 0 ? e.net : null;
}

const PATH_FROM = 9 * 60 + 15;
const PATH_TO = 15 * 60 + 30;
const PATH_EVERY = 3;
const posKey = (/** @type {Shape2} */ p) => `${p.exchange}:${p.symbol}:${p.product}`;
const dayPnlOf = (/** @type {Shape2[]} */ net) => net.reduce((a, p) => a + (num(p.m2m) ? p.m2m : num(p.pnl) ? p.pnl : 0), 0);

/**
 * Today's standing and the reminders it raises.
 * @param a - { cfg, day (the stored record for today, or null), now, funds, positions: { net } }
 * Returns { standing, day (the record to store), fresh: [events raised now] }
 */
function assess(/** @type {AssessArgs} */ { cfg, day, now, funds, positions, session }) {
  const today = istDay(now);
  const rec = day && day.day === today ? { ...day, pos: { ...(day.pos || {}) }, events: [...(day.events || [])], last: { ...(day.last || {}) } } : { day: today, base: null, peak: 0, trough: 0, pos: {}, events: [], last: {} };
  // 9 Dec 2026: today counts only from 9:00 AM IST on a trading day (`session`: the caller's NSE calendar says; else weekdays)
  const start = sessionStart(today);
  const inSession = (typeof session === "boolean" ? session : weekday(today)) && now >= start;
  if (!inSession) {
    const reason = typeof session === "boolean" && !session && now >= start ? "No NSE session today: the daily goal starts with the next session." : "Today's session has not started: until Zerodha's morning reset its positions still show the last session. The daily goal counts from 9:00 AM.";
    return { standing: { enabled: cfg.enabled, available: false, waiting: true, day: today, reason, pnl: 0, open: 0 }, day: rec, fresh: [] };
  }
  // a best (and its reminders) recorded before the session began came from the last session's positions: cleared
  if (num(rec.peakAt) && rec.peakAt < start) {
    rec.peak = 0;
    rec.peakAt = null;
    rec.trough = 0;
    rec.pos = {};
    rec.last = {};
    rec.events = rec.events.filter((/** @type {{ id: string, at: string, kind: string }} */ e) => e && Date.parse(e.at) >= start);
    rec.cleared = new Date(now).toISOString();
  }
  // the morning margin read before the session may be the last session's: read once more in the session
  // (only when a new reading is at hand: a failed read keeps the old margin rather than none)
  const fresh0 = baseOf(funds);
  if ((!num(rec.baseAt) || rec.baseAt < start) && num(fresh0) && fresh0 > 0) rec.base = null;
  if (!num(rec.base) || rec.base <= 0) {
    rec.base = baseOf(funds);
    if (num(rec.base) && rec.base > 0) rec.baseAt = now;
  }
  const base = rec.base;
  const net = (positions && positions.net) || [];
  const pnl = dayPnlOf(net);
  const open = net.filter((p) => p.quantity !== 0);
  if (pnl > (rec.peak || 0)) rec.peakAt = now; // when the day stood at its best
  rec.peak = Math.max(rec.peak || 0, pnl);
  rec.trough = Math.min(rec.trough || 0, pnl);
  // 28 Dec 2026: the way the day went, one point every three minutes from the first trade on (about 125 a day). A point is
  // never rewritten, so the record is saved no more often than that; the page adds the P&L of this second at the end.
  rec.path = Array.isArray(rec.path) ? rec.path.filter((/** @type {number[]} */ [m]) => m >= PATH_FROM) : [];
  const minute = Math.floor((now - Date.parse(`${today}T00:00:00+05:30`)) / 60000);
  const lastPoint = rec.path[rec.path.length - 1];
  if (net.length && minute >= PATH_FROM && minute <= PATH_TO && (!lastPoint || minute - lastPoint[0] >= PATH_EVERY)) rec.path = [...rec.path, [minute, r0(pnl)]];

  if (!num(base) || base <= 0) {
    return { standing: { enabled: cfg.enabled, available: false, reason: "The available margin is not known yet (Zerodha has not reported funds).", pnl: r0(pnl), open: open.length }, day: rec, fresh: [] };
  }
  const target = (base * cfg.targetPct) / 100;
  const stop = (base * cfg.stopPct) / 100;
  const protectFrom = (base * cfg.protectFromPct) / 100;
  const protecting = rec.peak >= protectFrom;
  const floor = protecting ? (rec.peak * cfg.keepPct) / 100 : null;
  const gaveBackPct = rec.peak > 0 ? Math.round(((rec.peak - pnl) / rec.peak) * 100) : 0;

  let state = "ok";
  let level = "info";
  let title = "On plan";
  let text = `Today's target is ${rs(target)} (${cfg.targetPct}% of ${rs(base)}); the daily stop is ${rs(stop)}.`;
  let action = "Trade your plan. When the target is reached, stop.";
  if (pnl <= -stop) {
    state = "stop-hit";
    level = "danger";
    title = "Daily stop reached";
    text = `Today is ${signed(pnl)}: the daily stop of ${rs(stop)} (${cfg.stopPct}% of your margin) is reached.`;
    action = open.length ? "Close what is open and stop trading for today. Tomorrow is a new day." : "Stop trading for today. Tomorrow is a new day.";
  } else if (pnl >= target) {
    state = "target-hit";
    level = "success";
    title = "Target reached — stop here";
    text = `Today is ${signed(pnl)}: the target of ${rs(target)} (${cfg.targetPct}% of your margin) is reached.`;
    action = open.length ? "Book what is open now and stop for the day. More trades now put this gain at risk." : "Stop for the day. Walk away with it.";
  } else if (protecting && pnl <= 0) {
    state = "red-after-green";
    level = "danger";
    title = "A green day has turned red";
    text = `You were up ${rs(rec.peak)} today and are now ${signed(pnl)}.`;
    action = "Stop now. Do not try to win it back today — that is how the principal goes.";
  } else if (protecting && pnl < floor) {
    state = "giveback";
    level = "warning";
    title = `You have given back ${gaveBackPct}% of today's best`;
    text = `Today's best was ${signed(rec.peak)}; now ${signed(pnl)}. Keep at least ${rs(floor)} (${cfg.keepPct}% of the best).`;
    action = open.length ? "Book profits or tighten every stop now. Waiting for more is the habit that costs you." : "No more new trades today: keep what is left.";
  } else if (pnl >= 0.8 * target) {
    state = "near-target";
    level = "warning";
    if (rec.peak >= target) {
      // 28 Dec 2026: the target WAS reached and the day is coming back from it — not "close to it", still climbing
      title = "Slipping back from the target";
      text = `Today reached ${signed(rec.peak)}, past the ${rs(target)} target, and is now ${signed(pnl)}.`;
      action = open.length ? "Your plan was to stop at the target: book what is open now." : "Your plan was to stop at the target: no more trades today.";
    } else {
      title = "Close to the target";
      text = `Today is ${signed(pnl)} — ${Math.round((pnl / target) * 100)}% of the ${rs(target)} target.`;
      action = "Trail the stops on what is open; book at the target. Do not add new trades now.";
    }
  } else if (protecting) {
    state = "protect";
    level = "info";
    title = "Protect mode";
    text = `Today's best is ${signed(rec.peak)}. From here, keep at least ${rs(floor)}.`;
    action = `If the day falls to ${rs(floor)}, stop.`;
  }

  // in profit and still open: ask to collect it
  const collectFrom = (base * cfg.collectPct) / 100;
  const collecting = open.length > 0 && pnl >= collectFrom && (state === "ok" || state === "protect");

  // per position: a gain that has been given back by half
  const posAlerts = [];
  for (const p of open) {
    const k = posKey(p);
    const gain = num(p.pnl) ? p.pnl : 0;
    const prev = rec.pos[k] || { peak: 0 };
    const peak = Math.max(prev.peak || 0, gain);
    rec.pos[k] = { peak, at: prev.peak === peak ? prev.at : new Date(now).toISOString() };
    const minGain = Math.max(cfg.posMinGain, 0.1 * target);
    if (peak >= minGain && gain <= peak * (1 - cfg.posGivebackPct / 100)) {
      const qty = Math.abs(p.quantity) * (p.multiplier || 1);
      // the price at which this position's P&L is half its best, counted from the P&L and price of NOW: what was already
      // booked today is in the P&L, so counting from the average named a price far beyond the market (28 Dec 2026)
      const from = num(p.last) && p.last > 0 && num(p.pnl) ? [p.last, gain] : num(p.average) ? [p.average, 0] : null;
      const keepPx = qty > 0 && from ? onStep(from[0] + ((0.5 * peak - from[1]) / qty) * (p.quantity > 0 ? 1 : -1), p) : null;
      const past = gain < 0.5 * peak;
      posAlerts.push({
        key: k,
        symbol: p.symbol,
        side: p.quantity > 0 ? "long" : "short",
        peak: r0(peak),
        now: r0(gain),
        keepPrice: keepPx,
        text: `${p.symbol}: was ${signed(peak)}, now ${signed(gain)}.${num(keepPx) ? (past ? ` Half the best gain was at ₹${keepPx.toFixed(2)}, and the price is already past it${gain > 0 ? ": book what is left" : ": the gain is gone, close it at your stop"}.` : ` A stop at ₹${keepPx.toFixed(2)} keeps half the best gain.`) : ""}`,
      });
    }
  }
  // positions closed today drop out of the per-position record
  for (const k of Object.keys(rec.pos)) if (!open.some((p) => posKey(p) === k)) delete rec.pos[k];

  // reminders: raised when a state or a position alert first appears, and repeated while it holds
  /** @type {EventT[]} */ const fresh = [];
  const iso = new Date(now).toISOString();
  const repeatMs = cfg.repeatMin * 60000;
  const raise = (/** @type {string} */ key, /** @type {EventT} */ ev) => {
    const lastAt = rec.last[key] ? Date.parse(rec.last[key]) : 0;
    const first = !lastAt;
    if (first || now - lastAt >= repeatMs) {
      rec.last[key] = iso;
      const e = { id: `${today}-${key}-${now}`, at: iso, repeat: !first, ...ev };
      rec.events.unshift(e);
      fresh.push(e);
    }
  };
  if (cfg.enabled) {
    if (["stop-hit", "red-after-green", "giveback"].includes(state)) raise(state, { kind: state, level, title, text: `${text} ${action}` });
    // reaching the target or getting close are told once; they repeat only while positions stay open
    if (state === "target-hit" || state === "near-target") {
      // coming back from the target is news of its own, even when "close to it" was already said on the way up
      const key = state === "near-target" && rec.peak >= target ? "target-slip" : state;
      if (!rec.last[key] || open.length) raise(key, { kind: state, level, title, text: `${text} ${action}` });
    }
    if (collecting) raise("collect", { kind: "collect", level: "success", title: "Collect your profit", text: `Today is ${signed(pnl)} with ${open.length} position${open.length === 1 ? "" : "s"} still open. It is yours only after you exit.` });
    for (const a of posAlerts) raise(`pos:${a.key}`, { kind: "position-giveback", level: "warning", title: `${a.symbol} is giving back its gain`, text: a.text, symbol: a.symbol });
    // a condition that cleared may raise again later as if new: not sooner than a repeat would come (31 Dec 2026: a P&L hovering at a
    // line cleared and raised it every 15 seconds, 61 messages in half an hour where six were meant)
    const holding = new Set([state, ...(collecting ? ["collect"] : []), ...posAlerts.map((a) => `pos:${a.key}`)]);
    for (const k of Object.keys(rec.last)) if (!holding.has(k) && k !== "target-hit" && k !== "target-slip" && k !== "stop-hit" && now - Date.parse(rec.last[k]) >= repeatMs) delete rec.last[k];
  }
  rec.events = rec.events.slice(0, 30);

  return {
    standing: {
      enabled: cfg.enabled,
      available: true,
      day: today,
      base: r0(base),
      target: r0(target),
      stop: r0(stop),
      pnl: r0(pnl),
      peak: r0(rec.peak),
      trough: r0(rec.trough),
      floor: num(floor) ? r0(floor) : null,
      collectFrom: r0(collectFrom),
      peakAt: rec.peakAt || null,
      path: rec.path,
      protectFrom: r0(protectFrom),
      protecting,
      gaveBackPct: protecting ? gaveBackPct : 0,
      progressPct: Math.round((pnl / target) * 100),
      open: open.length,
      state,
      level,
      title,
      text,
      action,
      positions: posAlerts,
      events: rec.events.slice(0, 12),
      config: cfg,
    },
    day: rec,
    fresh,
  };
}

module.exports = { DISCIPLINE_DEFAULTS, cleanDiscipline, baseOf, assess, istDay, dayPnlOf, sessionStart };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./readcache").CopyEquityUsed} CopyEquityUsed */
/** @typedef {NonNullable<ReturnType<typeof cleanDiscipline>>} CleanDisciplineOut */
/** @typedef {{ enabled?: boolean, targetPct?: number, stopPct?: number, protectFromPct?: number, keepPct?: number, posGivebackPct?: number, posMinGain?: number, repeatMin?: number, notify?: boolean, applyToGuard?: boolean, collectPct?: number, note?: string }} Shape */
/** @typedef {{ enabled?: boolean, net: number, available: Available, used?: CopyEquityUsed }} Equity */
/** @typedef {{ cash?: number, opening: number, live?: number, payin?: number, collateral?: number, adhoc?: number }} Available */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number, average: number, pnl: number, m2m: number, multiplier: number, last: number, token?: number, overnight?: number, close?: number, realised?: number, unrealised?: number, buyQty?: number, buyPrice?: number, buyValue?: number, sellQty?: number, sellPrice?: number, sellValue?: number, dayBuyQty?: number, daySellQty?: number, live?: boolean }} Shape2 */
/** @typedef {{ day: string, base: number, peak: number, trough: number, pos: Record<string, { peak: number, at: string }>, events: EventT[], last: { collect?: string }, baseAt: number, path: number[][], peakAt?: number }} Day */
/** @typedef {{ id?: string, at?: string, repeat?: boolean, kind: string, level: string, title: string, text: string, symbol?: string }} EventT */
/** @typedef {{ cfg: CleanDisciplineOut, day: Day | null, now: number, funds: { equity: Equity, commodity?: null } | null, positions: { net: Shape2[], day?: unknown[] }, session?: boolean }} AssessArgs */
