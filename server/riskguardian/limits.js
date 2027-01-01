"use strict";
// Risk Guardian · the day's money and the limits around it (docs/architecture/26-risk-guardian.md, sections 6 and 7).
//
// Pure arithmetic: the day's mark-to-market after every charge, the profit floor that only ratchets up, the daily loss
// limit, the week's and the month's drawdown, the capital floor, and the pre-trade check. Nothing here sends an order or
// reads a clock; the engine acts on what these functions return.

const M = require("./math");
const { chargeParts } = require("../trading/journal");

const DEFAULTS = {
  capitalSource: "margin", // "margin": the morning's available margin (opening balance + collateral) · "fixed": the figure below
  capitalFixed: 0,
  riskPerTradePct: 1, // the most one trade may lose at its stop, charges included
  maxOpen: 5, // open positions at once
  maxSymbolPct: 200, // one symbol's exposure, % of capital (intraday leverage makes exposure larger than capital)
  maxSectorPct: 300, // one sector's exposure, % of capital
  maxLots: 10, // F&O lots in one order
  checkMargin: true,
  dailyLossPct: 2, // the day's loss at which everything is flattened and the day is locked
  lockActivatePct: 1, // day profit at which the profit floor switches on
  lockKeepPct: 50, // the floor: this share of the day's best profit …
  lockStepPct: 2, // … rising, once the best profit passes this …
  lockKeepStepPct: 70, // … to this share
  targetPct: 0, // optional daily target (0 = none)
  targetAction: "tighten", // "tighten": every trail is tightened · "stop": everything is closed and the day is locked
  targetTighten: 0.6,
  weeklyLossPct: 5,
  monthlyLossPct: 10,
  capitalFloor: 0, // rupees; below it new entries stay blocked until the owner resets it by hand (0 = none)
};
/** @type {Record<string, number[]>} */ const RANGE = { capitalFixed: [0, 1e9], riskPerTradePct: [0.1, 5], maxOpen: [1, 50], maxSymbolPct: [10, 1000], maxSectorPct: [10, 2000], maxLots: [1, 500], dailyLossPct: [0.25, 10], lockActivatePct: [0.1, 20], lockKeepPct: [10, 95], lockStepPct: [0.2, 40], lockKeepStepPct: [10, 95], targetPct: [0, 50], targetTighten: [0.35, 1], weeklyLossPct: [0.5, 30], monthlyLossPct: [1, 50], capitalFloor: [0, 1e9] };

function clean(/** @type {Input | null | undefined} */ input, /** @type {CleanOut} */ base = DEFAULTS) {
  /** @type {Input} */ const c = input || {};
  const out = { ...base };
  for (const k of Object.keys(RANGE)) {
    const v = c[k] === "" || c[k] === null || c[k] === undefined ? NaN : Number(c[k]);
    if (Number.isFinite(v)) /** @type {Record<string, unknown>} */ (out)[k] = M.clamp(v, RANGE[k][0], RANGE[k][1]);
  }
  out.maxOpen = Math.round(out.maxOpen);
  out.maxLots = Math.round(out.maxLots);
  if (c.capitalSource === "margin" || c.capitalSource === "fixed") out.capitalSource = c.capitalSource;
  if (c.targetAction === "tighten" || c.targetAction === "stop") out.targetAction = c.targetAction;
  if (c.checkMargin !== undefined) out.checkMargin = Boolean(c.checkMargin);
  if (out.lockKeepStepPct < out.lockKeepPct) out.lockKeepStepPct = out.lockKeepPct; // the floor never falls as the profit grows
  if (out.lockStepPct < out.lockActivatePct) out.lockStepPct = out.lockActivatePct;
  return out;
}

const isOption = (/** @type {string} */ symbol) => /\d(CE|PE)$/.test(String(symbol || ""));
const isFuture = (/** @type {string} */ symbol) => /FUT$/.test(String(symbol || ""));
/** equity | future | option | other, from the exchange and the trading symbol. */
function kindOf(/** @type {string} */ exchange, /** @type {string} */ symbol) {
  if (exchange === "NSE" || exchange === "BSE") return "equity";
  if (isOption(symbol)) return "option";
  if (isFuture(symbol)) return "future";
  return "other";
}

/**
 * An ESTIMATE of the day's charges from the day's trades (Zerodha's published rates; the contract note is the truth).
 * Equity uses the journal's own estimate; futures and options use the published F&O rates: STT on the sell side of 0.05% for
 * futures and 0.15% of the premium for options (Budget 2026, from 1 April 2026; 0.02% and 0.1% before it).
 * @param trades - [{ exchange, symbol, side, product, quantity, price, orderId, multiplier? }]
 * Returns { total, brokerage, stt, exchange, sebi, gst, stamp, orders }
 */
function chargesOf(/** @type {Trade[]} */ trades) {
  /** @type {Record<string, number>} */ const sum = { brokerage: 0, stt: 0, exchange: 0, sebi: 0, gst: 0, stamp: 0, dp: 0 };
  /** @type {Map<string, Group>} */ const groups = new Map();
  for (const t of trades || []) {
    if (!(t.quantity > 0) || !(t.price > 0)) continue;
    const key = `${t.exchange}:${t.symbol}:${t.product}`;
    const g = groups.get(key) || { exchange: t.exchange, symbol: t.symbol, product: t.product, buy: 0, sell: 0, buyQty: 0, sellQty: 0, orders: new Map() };
    const value = t.quantity * t.price * (t.multiplier && t.multiplier > 0 ? t.multiplier : 1);
    if (t.side === "BUY") {
      g.buy += value;
      g.buyQty += t.quantity;
    } else {
      g.sell += value;
      g.sellQty += t.quantity;
    }
    const id = t.orderId || `${key}:${t.side}`;
    g.orders.set(id, (g.orders.get(id) || 0) + value);
    groups.set(key, g);
  }
  let orders = 0;
  for (const g of groups.values()) {
    orders += g.orders.size;
    const kind = kindOf(g.exchange, g.symbol);
    const turnover = g.buy + g.sell;
    let p;
    if (kind === "equity") {
      // bought AND sold the same day is an intraday trade whatever the product (28 Dec 2026, finding N5): in CNC the quantity that
      // matches pays intraday rates, and only the rest pays delivery rates (and the DP charge when shares left the account)
      const same = g.product === "MIS" ? null : Math.min(g.buyQty, g.sellQty);
      const orderBrokerage = M.sum([...g.orders.values()].map((v) => Math.min(20, v * 0.0003)));
      if (same === null) p = chargeParts({ exchange: g.exchange, turnoverBuy: g.buy, turnoverSell: g.sell, intraday: true, orderBrokerage });
      else {
        const buyIn = g.buyQty ? (g.buy * same) / g.buyQty : 0;
        const sellIn = g.sellQty ? (g.sell * same) / g.sellQty : 0;
        const share = turnover > 0 ? (buyIn + sellIn) / turnover : 0;
        p = chargeParts({ exchange: g.exchange, turnoverBuy: g.buy - buyIn, turnoverSell: g.sell - sellIn, intraday: false });
        if (!(g.sellQty > same)) p.dp = 0; // everything sold was bought today: no delivery left the account
        if (same > 0) {
          const q = chargeParts({ exchange: g.exchange, turnoverBuy: buyIn, turnoverSell: sellIn, intraday: true, orderBrokerage: orderBrokerage * share });
          for (const k of Object.keys(p)) /** @type {Record<string, number>} */ (p)[k] += /** @type {Record<string, number>} */ (q)[k] || 0;
        }
      }
    } else if (kind === "option") {
      const brokerage = 20 * g.orders.size;
      const exchange = turnover * 0.0003553;
      const sebi = turnover * 0.000001;
      p = { brokerage, stt: g.sell * 0.0015, exchange, sebi, gst: 0.18 * (brokerage + exchange + sebi), stamp: g.buy * 0.00003, dp: 0 };
    } else {
      const brokerage = M.sum([...g.orders.values()].map((v) => Math.min(20, v * 0.0003)));
      const exchange = turnover * 0.0000183;
      const sebi = turnover * 0.000001;
      p = { brokerage, stt: g.sell * 0.0005, exchange, sebi, gst: 0.18 * (brokerage + exchange + sebi), stamp: g.buy * 0.00002, dp: 0 };
    }
    for (const k of Object.keys(sum)) sum[k] += /** @type {Record<string, number>} */ (p)[k] || 0;
  }
  const total = sum.brokerage + sum.stt + sum.exchange + sum.sebi + sum.gst + sum.stamp + sum.dp;
  // `stamp` keeps the DP charge inside it, as before; `dp` (8 Dec 2026, added) says how much of it is the DP charge
  return { total: M.round2(total), brokerage: M.round2(sum.brokerage), stt: M.round2(sum.stt), exchange: M.round2(sum.exchange), sebi: M.round2(sum.sebi), gst: M.round2(sum.gst), stamp: M.round2(sum.stamp + sum.dp), dp: M.round2(sum.dp), orders };
}

/** What closing a position now would add in charges (one more order a position), for an honest "net if flattened" figure. */
function exitChargesOf(/** @type {Position[]} */ positions) {
  return chargesOf((positions || []).filter((p) => p.quantity !== 0 && p.last > 0).map((p) => ({ exchange: p.exchange, symbol: p.symbol, product: p.product, side: p.quantity > 0 ? "SELL" : "BUY", quantity: Math.abs(p.quantity), price: p.last, multiplier: p.multiplier, orderId: `x:${p.symbol}` }))).total;
}

/** The day's gross mark-to-market: Zerodha's own m2m per position (realised and unrealised together). */
const grossOf = (/** @type {CopyNetRow[]} */ net) => M.round2((net || []).reduce((a, p) => a + (M.num(p.m2m) ? p.m2m : M.num(p.pnl) ? p.pnl : 0), 0));

/**
 * One step of the day's standing. The floor only ever rises; a lock, once set, stays for the day.
 * @param prev   yesterday's or the last step's record (or null)
 * @param input - { day: "YYYY-MM-DD", now, capital, gross, charges, exitCharges }
 * the record: { day, capital, gross, charges, net, peak, floor, activated, keepPct, lossLimit, activateAt, targetAt,
 *          tighten, lock: null | { kind: "loss" | "floor" | "target", at, net, level }, fresh: the lock set by THIS step }
 * @returns {Prev}
 */
function dayStep(/** @type {Prev | null} */ prev, /** @type {Input2} */ input, /** @type {CleanOut} */ cfg = DEFAULTS) {
  const same = prev && prev.day === input.day;
  const r = /** @type {Prev} */ (same ? { ...prev } : { day: input.day, capital: null, peak: 0, floor: null, activated: false, keepPct: null, tighten: false, lock: null });
  r.fresh = null;
  if (!(Number(r.capital) > 0) && Number(input.capital) > 0) r.capital = input.capital; // the morning's figure stands for the whole day
  r.gross = M.round2(input.gross || 0);
  r.charges = M.round2(input.charges || 0);
  // net is what would be left if everything were closed now: charges paid so far, and those the closing orders would add
  r.net = M.round2(r.gross - r.charges - (input.exitCharges || 0));
  r.at = input.now;
  if (!(Number(r.capital) > 0)) return { ...r, lossLimit: null, activateAt: null, targetAt: null };
  const pctOf = (/** @type {number} */ p) => (Number(r.capital) * p) / 100;
  r.lossLimit = M.round2(-pctOf(cfg.dailyLossPct));
  r.activateAt = M.round2(pctOf(cfg.lockActivatePct));
  r.targetAt = cfg.targetPct > 0 ? M.round2(pctOf(cfg.targetPct)) : null;
  if (r.net > r.peak) {
    r.peak = r.net;
    r.peakAt = input.now;
  }
  if (r.peak >= r.activateAt) {
    const keep = r.peak >= pctOf(cfg.lockStepPct) ? cfg.lockKeepStepPct : cfg.lockKeepPct;
    const floor = M.round2((r.peak * keep) / 100);
    if (r.floor === null || floor > r.floor) {
      r.floor = floor;
      r.keepPct = keep;
    }
    r.activated = true;
  }
  if (!r.lock) {
    if (r.net <= r.lossLimit) r.lock = { kind: "loss", at: input.now, net: r.net, level: r.lossLimit };
    else if (r.activated && r.net <= Number(r.floor)) r.lock = { kind: "floor", at: input.now, net: r.net, level: /** @type {number} */ (r.floor) };
    else if (r.targetAt !== null && r.net >= r.targetAt) {
      if (cfg.targetAction === "stop") r.lock = { kind: "target", at: input.now, net: r.net, level: r.targetAt };
      else r.tighten = true;
    }
    if (r.lock) r.fresh = r.lock;
  }
  return r;
}

const mondayOf = (/** @type {string} */ day) => {
  const d = new Date(`${day}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86400000).toISOString().slice(0, 10);
};

/**
 * The longer limits: this week's and this month's net result against capital, and the capital floor.
 * @param a - { today, todayNet, days: [{ day, net }] (finished days), capital, halted (a capital-floor halt already in force) }
 * Returns { week: { net, limit, hit }, month: { net, limit, hit }, floor: { level, capital, hit }, block: null | { kind, text, until } }
 */
function periods(/** @type {{ today: string, todayNet?: number, days?: DayNet[], capital: number | null, halted?: unknown }} */ { today, todayNet = 0, days = [], capital, halted = null }, /** @type {CleanOut} */ cfg = DEFAULTS) {
  const wk = mondayOf(today);
  const mo = today.slice(0, 7);
  const add = (/** @type {(d: string) => boolean} */ pred) => M.round2(days.filter((d) => d.day < today && pred(d.day)).reduce((a, d) => a + (M.num(d.net) ? d.net : 0), 0) + todayNet);
  const weekNet = add((d) => d >= wk);
  const monthNet = add((d) => d.slice(0, 7) === mo);
  const lim = (/** @type {number} */ p) => (Number(capital) > 0 ? M.round2((-Number(capital) * p) / 100) : null);
  const week = { net: weekNet, limit: lim(cfg.weeklyLossPct), hit: Number(capital) > 0 && weekNet <= Number(lim(cfg.weeklyLossPct)) };
  const month = { net: monthNet, limit: lim(cfg.monthlyLossPct), hit: Number(capital) > 0 && monthNet <= Number(lim(cfg.monthlyLossPct)) };
  const floor = { level: cfg.capitalFloor, capital: capital || null, hit: Boolean(halted) || (cfg.capitalFloor > 0 && Number(capital) > 0 && Number(capital) < cfg.capitalFloor) };
  let block = null;
  if (floor.hit) block = { kind: "capital-floor", text: `Capital is below the floor of ₹${Math.round(cfg.capitalFloor).toLocaleString("en-IN")}. New entries stay blocked until you reset this by hand.`, until: "manual" };
  else if (month.hit) block = { kind: "month", text: `This month's loss has reached the limit of ${cfg.monthlyLossPct}% of capital. New entries are blocked until next month.`, until: "month" };
  else if (week.hit) block = { kind: "week", text: `This week's loss has reached the limit of ${cfg.weeklyLossPct}% of capital. New entries are blocked until Monday.`, until: "week" };
  return { week, month, floor, block };
}

/**
 * The pre-trade check: would this order break a limit?
 * @param order - { exchange, symbol, side, product, quantity, price (a reference price) }
 * @param snap - { capital, positions: [net rows], lock, block, lot (of this symbol), sector, sectorOf(symbol),
 *                stopDistance (₹ a share, the adaptive first distance, or null), costPerShare, marginRequired, marginAvailable }
 * Returns { ok, code, message, checks: [{ name, ok, text }], maxQty (the largest quantity the risk limit allows, when known) }
 */
function preTrade(/** @type {Order} */ order, /** @type {Snap} */ snap, /** @type {CleanOut} */ cfg = DEFAULTS) {
  /** @type {{ name: string, ok: boolean, text: string }[]} */ const checks = [];
  const say = (/** @type {string} */ name, /** @type {boolean} */ ok, /** @type {string} */ text) => checks.push({ name, ok, text });
  const qty = Number(order.quantity) || 0;
  const px = Number(order.price) || 0;
  const mult = Number(snap.multiplier) > 0 ? snap.multiplier : 1;
  const positions = (snap.positions || []).filter((p) => p.quantity !== 0);
  const mine = positions.find((p) => p.exchange === order.exchange && p.symbol === order.symbol && p.product === order.product);
  const reduces = mine && ((mine.quantity > 0 && order.side === "SELL") || (mine.quantity < 0 && order.side === "BUY")) && qty <= Math.abs(mine.quantity);
  if (reduces) return { ok: true, code: "", message: "", checks: [{ name: "Reduces a position", ok: true, text: "An order that only closes or reduces a position is never blocked." }], maxQty: null, reduces: true };
  if (snap.lock) say("Day lock", false, snap.lock.kind === "loss" ? "The daily loss limit was hit: no new entries until the next session." : snap.lock.kind === "floor" ? "The day's profit floor was hit: no new entries for the rest of the day." : "The day's target was reached and trading is stopped for the day.");
  if (snap.block) say("Longer limits", false, snap.block.text);
  const cap = snap.capital;
  if (!(Number(cap) > 0)) say("Capital", true, "Capital is not known yet (Zerodha has not reported funds): the percentage limits cannot be checked.");
  const opening = !mine;
  if (opening && positions.length >= cfg.maxOpen) say("Open positions", false, `${positions.length} positions are open; the limit is ${cfg.maxOpen}.`);
  else say("Open positions", true, `${positions.length} of ${cfg.maxOpen}`);
  if (Number(cap) > 0 && px > 0) {
    const value = (/** @type {Position} */ p) => Math.abs(p.quantity) * (p.last > 0 ? p.last : Number(p.average)) * (Number(p.multiplier) > 0 ? Number(p.multiplier) : 1);
    const sym = (mine ? value(mine) : 0) + qty * px * Number(mult);
    const symMax = (Number(cap) * cfg.maxSymbolPct) / 100;
    say("Exposure in this symbol", sym <= symMax, `₹${Math.round(sym).toLocaleString("en-IN")} against a limit of ₹${Math.round(symMax).toLocaleString("en-IN")} (${cfg.maxSymbolPct}% of capital)`);
    if (snap.sector && snap.sector !== "Other" && typeof snap.sectorOf === "function") {
      const sec = positions.filter((p) => /** @type {(symbol: string) => string} */ (snap.sectorOf)(p.symbol) === snap.sector).reduce((a, p) => a + value(p), 0) + qty * px * Number(mult);
      const secMax = (Number(cap) * cfg.maxSectorPct) / 100;
      say(`Exposure in ${snap.sector}`, sec <= secMax, `₹${Math.round(sec).toLocaleString("en-IN")} against a limit of ₹${Math.round(secMax).toLocaleString("en-IN")} (${cfg.maxSectorPct}% of capital)`);
    }
  }
  if (Number(snap.lot) > 1) {
    const lots = qty / Number(snap.lot);
    say("Lots", lots <= cfg.maxLots, `${Math.round(lots * 100) / 100} lots against a limit of ${cfg.maxLots}`);
  }
  let maxQty = null;
  if (Number(cap) > 0 && Number(snap.stopDistance) > 0) {
    const maxRisk = (Number(cap) * cfg.riskPerTradePct) / 100;
    const per = (Number(snap.stopDistance) + (Number(snap.costPerShare) > 0 ? Number(snap.costPerShare) : 0)) * Number(mult);
    const have = mine ? Math.abs(mine.quantity) : 0;
    const lot = Number(snap.lot) > 1 ? snap.lot : 1;
    maxQty = Math.max(0, Math.floor(Math.floor(maxRisk / per + 1e-9) / Number(lot)) * Number(lot) - have);
    const risk = (qty + have) * per;
    say("Risk at the stop", risk <= maxRisk + 1e-6, `about ₹${Math.round(risk).toLocaleString("en-IN")} at the adaptive stop against a limit of ₹${Math.round(maxRisk).toLocaleString("en-IN")} (${cfg.riskPerTradePct}% of capital)${risk > maxRisk ? ` — at most ${maxQty} more would fit` : ""}`);
  }
  if (cfg.checkMargin && M.num(snap.marginRequired) && M.num(snap.marginAvailable)) say("Margin", snap.marginRequired <= snap.marginAvailable, `needs ₹${Math.round(Number(snap.marginRequired)).toLocaleString("en-IN")}, ₹${Math.round(Number(snap.marginAvailable)).toLocaleString("en-IN")} is available`);
  const bad = checks.filter((/** @type {{ name: string, ok: boolean, text: string }} */ c) => !c.ok);
  return { ok: bad.length === 0, code: bad.length ? "rg_rejected" : "", message: bad.length ? `Risk Guardian: ${bad.map((/** @type {{ name: string, ok: boolean, text: string }} */ c) => `${c.name} — ${c.text}`).join(" ")}` : "", checks, maxQty, reduces: false };
}

module.exports = { DEFAULTS, RANGE, clean, kindOf, isFuture, chargesOf, exitChargesOf, grossOf, dayStep, periods, preTrade, mondayOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../trading/readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("./engine").FinishedDay} FinishedDay */
/** @typedef {typeof DEFAULTS} CleanOut */
/** @typedef {Record<string, unknown>} Input */
/** @typedef {{ exchange: string, symbol: string, product: string, side: string, quantity: number, price: number, orderId?: string, multiplier?: number, at?: string | number | null }} Trade */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number, last: number, m2m?: number, average?: number, multiplier?: number }} Position */
/** @typedef {{ day: string, capital: number | null, peak: number, peakAt?: number, floor: number | null, activated: boolean, keepPct: number | null, tighten: boolean, lock: Lock | null, fresh?: Lock | null, gross: number, charges: number, net: number, at: number, lossLimit: number | null, activateAt: number | null, targetAt: number | null, chargeParts?: object }} Prev */
/** @typedef {{ kind: string, at: number, net: number, level: number }} Lock */
/** @typedef {NonNullable<ReturnType<typeof chargesOf>>} ChargesOfOut */
/** @typedef {{ day: string, now: number, capital: number | null, gross: number, charges: number, exitCharges: number }} Input2 */
/** @typedef {{ exchange: string, symbol: string, side: string, product: string, quantity: number, type?: string, price: number, trigger?: number | null, refPrice?: number | null }} Order */
/** @typedef {{ capital: number | null, positions?: Position[] | null, lock?: Lock | null, block?: { text: string } | null, sector?: string, sectorOf?: (symbol: string) => string, lot?: number, multiplier?: number, stopDistance?: number | null, costPerShare?: number, marginRequired?: number | null, marginAvailable?: number | null }} Snap */
/** @typedef {{ exchange: string, symbol: string, product: string, buy: number, sell: number, buyQty: number, sellQty: number, orders: Map<string, number> }} Group */
/** @typedef {{ day: string, net?: number }} DayNet one finished day's result */
