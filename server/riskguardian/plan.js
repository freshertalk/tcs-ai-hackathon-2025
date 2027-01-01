"use strict";
// Risk Guardian · the reconcile planner (docs/architecture/26-risk-guardian.md, section 8).
//
// Given one position, the orders that exist for it at the broker and the stop the trail wants, it answers: what has to be
// done NOW so that the position is covered by exactly its own quantity of stop, at the best stop reached so far?
// It is pure — it reads no clock and sends nothing — so every case can be tested, and it is idempotent: run twice on the
// same picture it asks for the same thing, and run after its own actions were carried out it asks for nothing.
//
// The order of concern is fixed, safest first:
//   1. no position            → cancel every stop that guarded it (a leftover stop would open a reverse position);
//   2. a stop that triggered and is not filling → cancel it and get out;
//   3. more stop than position → shrink the stops (the excess would open a reverse position);
//   4. less stop than position → cover the rest; if that keeps failing past the deadline → get out of the uncovered part;
//   5. covered exactly        → move the stop up to the trail's level, when the step is worth an order.

const V = require("./venue");

const LIVE = new Set(["OPEN", "TRIGGER PENDING", "AMO REQ RECEIVED", "OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "MODIFY VALIDATION PENDING"]);
const SETTLING = new Set(["OPEN PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED", "MODIFY PENDING", "MODIFY VALIDATION PENDING"]);
const DEFAULTS = { unprotectedSecs: 5, stuckSecs: 3, minImproveTicks: 2, minImprovePct: 0.05, minGapMs: 1500, maxMods: V.MAX_MODS - 1, tick: 0.05, slice: 0, moveAll: false, queued: /** @type {((o: Shape) => boolean) | null} */ (null) };

const BACKOFF = [250, 500, 1000, 2000, ...Array(16).fill(4000), 15000]; // about a minute of tries, then four a minute: the day's orders are not used up on one stop

const pendingOf = (/** @type {Shape} */ o) => (o.pending > 0 ? o.pending : Math.max(0, (o.quantity || 0) - (o.filled || 0) - (o.cancelled || 0)));
const isStop = (/** @type {Shape} */ o) => o.type === "SL" || o.type === "SL-M";
/** @returns {Memory} */
const newMemory = () => ({ ours: [], adopted: [], mods: {}, sentAt: {}, triggeredAt: {}, unprotectedSince: null, failures: 0, retryAt: 0 });

/**
 * @param a - { pos: { exchange, symbol, product, quantity (signed) } | null, orders: [today's orders in this symbol and product],
 *            want: { type, trigger, price } | null, mem (newMemory), tag (this position's order tag), cfg, now }
 * Returns { actions: [{ kind: "place" | "modify" | "cancel" | "exit" | "alert", … }], mem, cover: { qty, covered, stop, by } }
 * @returns {{ actions: Action[], mem: Memory, cover: Cover }}
 */
function plan(/** @type {PlanArgs} */ { pos, orders = [], want = null, mem: given = null, tag = "", cfg: c = {}, now }) {
  const cfg = { ...DEFAULTS, ...c };
  const mem = /** @type {Memory} */ ({ ...newMemory(), ...(given || {}) });
  mem.ours = [...new Set(mem.ours)];
  mem.adopted = [...new Set(mem.adopted)];
  mem.mods = { ...mem.mods };
  mem.sentAt = { ...mem.sentAt };
  mem.triggeredAt = { ...mem.triggeredAt };
  /** @type {Action[]} */ const actions = [];
  const live = orders.filter((o) => LIVE.has(o.status) && pendingOf(o) > 0);
  // 6 Dec 2026 (in-depth review): with a position open, only a stop on its CLOSING side is taken as ours by the tag. A stop of
  // ours on the other side (left from before the position reversed) protects nothing and would ENLARGE the position if it
  // fired: it is cancelled, after what this look does for the position itself.
  const sideNow = pos && pos.quantity ? (pos.quantity > 0 ? "SELL" : "BUY") : null;
  const wrongSide = sideNow ? live.filter((o) => tag && o.tag === tag && isStop(o) && o.side !== sideNow) : [];
  // an order carrying this position's tag is ours even if the answer to placing it never arrived
  for (const o of live) if (tag && o.tag === tag && isStop(o) && !mem.ours.includes(o.id) && (!sideNow || o.side === sideNow)) mem.ours.push(o.id);
  const ours = (/** @type {Shape} */ o) => mem.ours.includes(o.id);
  const known = (/** @type {Shape} */ o) => ours(o) || mem.adopted.includes(o.id);

  // 1. no position: nothing of what guarded it may stay
  if (!pos || !pos.quantity) {
    for (const o of live.filter(known)) actions.push({ kind: "cancel", id: o.id, variety: o.variety || "regular", why: "the position is closed: a stop left behind could open a new position" });
    return { actions, mem: { ...mem, unprotectedSince: null, failures: 0, retryAt: 0, unsure: null }, cover: { qty: 0, covered: 0, stop: null, by: "none" } };
  }

  const closeSide = pos.quantity > 0 ? "SELL" : "BUY";
  const qty = Math.abs(pos.quantity);
  const closing = live.filter((o) => o.side === closeSide && o.product === pos.product);
  const waiting = closing.filter((o) => isStop(o) && o.status !== "OPEN");
  for (const o of waiting) if (!ours(o) && !mem.adopted.includes(o.id)) mem.adopted.push(o.id); // the owner's own stop, seen while the position is open
  const mine = waiting.filter(ours);
  const theirs = waiting.filter((o) => !ours(o));
  const covered = waiting.reduce((a, o) => a + pendingOf(o), 0);
  const nearest = (/** @type {Shape[]} */ list) => (list.length ? list.reduce((/** @type {number} */ a, o) => (closeSide === "SELL" ? Math.max(a, o.trigger) : Math.min(a, o.trigger)), closeSide === "SELL" ? -Infinity : Infinity) : null);
  /** @type {Cover} */ const cover = { qty, covered: Math.min(covered, qty), stop: nearest(waiting), by: mine.length && theirs.length ? "both" : mine.length ? "ours" : theirs.length ? "yours" : "none" };
  const tail = wrongSide.map((o) => ({ kind: "cancel", wrongSide: true, id: o.id, variety: o.variety || "regular", why: "a stop of ours on the wrong side of the position (left from before it reversed): it would enlarge the position if it fired" }));
  const done = () => ({ actions: tail.length ? actions.concat(tail) : actions, mem, cover });
  // a stop is found again once it shows: the doubt about an unanswered place is over
  if (mem.unsure && covered >= qty) mem.unsure = null;

  // 2. a stop that has triggered and rests unfilled (the price ran past its limit or its protection)
  const triggered = closing.filter((o) => o.status === "OPEN" && known(o));
  for (const o of triggered) if (mem.triggeredAt[o.id] === undefined) mem.triggeredAt[o.id] = now;
  // 1 Jan 2027: one that waits at a locked circuit is at the best price there is: cancelled and sent again, it lost its place in the queue
  const stuck = triggered.filter((o) => now - mem.triggeredAt[o.id] >= cfg.stuckSecs * 1000 && !(cfg.queued && cfg.queued(o)));
  if (stuck.length) {
    for (const o of stuck) actions.push({ kind: "cancel", id: o.id, variety: o.variety || "regular", why: "the stop was triggered but has not filled" });
    actions.push({ kind: "exit", quantity: qty, critical: true, why: `the stop was triggered and did not fill within ${cfg.stuckSecs} seconds: closing at the market` });
    return done();
  }
  if (triggered.length) return done(); // triggered a moment ago: it is given its few seconds to fill

  // 31 Dec 2026: what the owner's own exit already waits to close (a limit at a target, say). Zerodha's book cannot hold a stop for the same
  // shares beside it (both filling would reverse the position), so a stop is wanted for the rest only. Asked for all of it, the stop was
  // refused at every look, and the one that guards the rest was never moved up while the target waited.
  const leaving = Math.min(
    closing.filter((o) => !isStop(o)).reduce((a, o) => a + pendingOf(o), 0),
    Math.max(0, qty - covered),
  );
  if (leaving > 0) cover.leaving = leaving;

  // 3. more stop than position
  if (covered > qty) {
    let excess = covered - qty;
    for (const o of [...mine].reverse().concat([...theirs].reverse())) {
      if (excess <= 0) break;
      if (SETTLING.has(o.status)) continue; // an order in mid-change is left until it settles
      const p = pendingOf(o);
      if (p <= excess) {
        actions.push({ kind: "cancel", id: o.id, variety: o.variety || "regular", trim: !ours(o), why: "the position is smaller than the stops that guard it" });
        excess -= p;
      } else {
        actions.push({ kind: "modify", id: o.id, variety: o.variety || "regular", quantity: (o.quantity || p) - excess, trim: !ours(o), why: "the position is smaller than its stop: the stop is cut to match" });
        excess = 0;
      }
    }
    return done();
  }

  // 4. less stop than position
  if (covered < qty - leaving) {
    if (mem.unprotectedSince === null || mem.unprotectedSince === undefined) mem.unprotectedSince = now;
    const need = qty - leaving - covered;
    const late = now - mem.unprotectedSince >= cfg.unprotectedSecs * 1000;
    if (!want) {
      actions.push({ kind: "alert", level: "danger", title: "A position has no stop", text: `${need} of ${qty} ${pos.symbol} are not covered by a stop and no stop level could be worked out.` });
      return done();
    }
    // 6 Dec 2026: a place whose answer never came (a timeout, a 5xx) may have reached Zerodha. Nothing more is placed until a
    // look made after `clearAt` has read the order book without it (an order that landed carries this position's tag and is
    // found above); only then is it taken as not sent, and the usual retry and deadline carry on.
    if (mem.unsure) {
      if (!(now >= mem.unsure.clearAt)) return done();
      mem.unsure = null;
    }
    if (late && mem.failures > 0) {
      actions.push({ kind: "exit", quantity: need, critical: true, why: `a stop could not be placed for ${cfg.unprotectedSecs} seconds (${mem.failures} attempt${mem.failures === 1 ? "" : "s"} failed): closing the unprotected part` });
      return done();
    }
    if (now < mem.retryAt) return done(); // backing off after a failure
    // an order may not be larger than the exchange's freeze quantity: above it the stop goes out in slices (cfg.slice)
    const cap = cfg.slice > 0 ? cfg.slice : Infinity;
    const one = mine.length === 1 && !SETTLING.has(mine[0].status) ? mine[0] : null;
    if (one && (mem.mods[one.id] || 0) < cfg.maxMods && (one.quantity || pendingOf(one)) + need <= cap) actions.push({ kind: "modify", id: one.id, variety: one.variety || "regular", quantity: (one.quantity || pendingOf(one)) + need, why: "the position grew: its stop is enlarged to match" });
    else {
      let left = need;
      for (let n = 0; left > 0 && n < 10; n++) {
        const q = Math.min(left, cap);
        actions.push({ kind: "place", quantity: q, side: closeSide, type: want.type, trigger: want.trigger, price: want.price, why: covered || left < need ? "part of the position has no stop" : "a new position: its protective stop" });
        left -= q;
      }
    }
    return done();
  }
  // 1 Jan 2027: one still on its way to the exchange can yet be rejected: the tries before it count until it really rests. (Seen for a moment
  // between two rejections it set the count back, and 41 stops went out in 42 seconds.)
  if (!waiting.some((o) => SETTLING.has(o.status) && !(mem.mods[o.id] > 0))) {
    mem.unprotectedSince = null;
    mem.failures = 0;
    mem.retryAt = 0;
  }

  // 5. covered exactly: trail
  if (!want) return done();
  const movable = mine.length ? (cfg.moveAll ? waiting : mine) : theirs.length === 1 || cfg.moveAll ? theirs : []; // the owner's single stop is adopted — and only ever tightened
  for (const o of movable) {
    if (SETTLING.has(o.status)) continue;
    const better = closeSide === "SELL" ? want.trigger > o.trigger : want.trigger < o.trigger;
    if (!better) continue;
    const step = Math.abs(want.trigger - o.trigger);
    if (step < Math.max(cfg.minImproveTicks * cfg.tick, (o.trigger * cfg.minImprovePct) / 100) - 1e-9) continue; // not worth an order
    if (now - (mem.sentAt[o.id] || 0) < cfg.minGapMs) continue;
    // a limit stop keeps its own gap between trigger and limit
    const price = o.type === "SL" ? (ours(o) && Number(want.price) > 0 ? want.price : Math.round((o.price + (want.trigger - o.trigger)) * 100) / 100) : undefined;
    if (ours(o) && (mem.mods[o.id] || 0) >= cfg.maxMods) {
      actions.push({ kind: "cancel", id: o.id, variety: o.variety || "regular", why: `the stop has been changed ${mem.mods[o.id]} times (Zerodha allows ${V.MAX_MODS}): it is replaced` });
      actions.push({ kind: "place", quantity: pendingOf(o), side: closeSide, type: want.type, trigger: want.trigger, price: want.price, why: "the replacement stop" });
    } else if (!ours(o) && (mem.mods[o.id] || 0) >= cfg.maxMods) {
      continue; // the owner's own order is never cancelled to make room
    } else {
      actions.push({ kind: "modify", id: o.id, variety: o.variety || "regular", trigger: want.trigger, ...(price ? { price } : {}), why: closeSide === "SELL" ? "the trail moved up" : "the trail moved down" });
    }
  }
  return done();
}

/** What the memory looks like after an action was carried out (ok) or refused (not ok). Pure. */
function settle(/** @type {Mem} */ mem, /** @type {Action} */ action, /** @type {{ ok: boolean, orderId?: string, now: number, backoffMs?: number[] }} */ { ok, orderId = "", now, backoffMs = BACKOFF } = /** @type {{ ok: boolean, now: number }} */ ({})) {
  const m = /** @type {Memory} */ ({ ...newMemory(), ...mem, ours: [...(mem.ours || [])], mods: { ...(mem.mods || {}) }, sentAt: { ...(mem.sentAt || {}) } });
  if (!ok) {
    if (action.kind === "place" || (action.kind === "modify" && action.quantity)) {
      m.failures = (m.failures || 0) + 1;
      m.retryAt = now + backoffMs[Math.min(m.failures - 1, backoffMs.length - 1)];
    }
    return m;
  }
  if (action.kind === "place" && orderId && !m.ours.includes(orderId)) m.ours.push(orderId);
  if (action.kind === "place" && orderId) m.sentAt[orderId] = now;
  if (action.kind === "modify") {
    m.mods[/** @type {string} */ (action.id)] = (m.mods[/** @type {string} */ (action.id)] || 0) + 1;
    m.sentAt[/** @type {string} */ (action.id)] = now;
  }
  return m;
}

/**
 * The same question for a position that may be carried overnight, whose stop is a GTT.
 * @param a - { pos, gtts: [{ id, status, exchange, symbol, side, quantity, trigger, price }], want: { trigger, price, ok, why } | null,
 *            mem: { gtt: id | null, sentAt, unprotectedSince, failures, retryAt }, cfg, now, last }
 * @returns {{ actions: Action[], mem: GttMem, cover: Cover }}
 */
function planGtt(/** @type {{ pos: Pos | null, gtts?: GttRow[], want?: GttOrderOut | null, mem?: GttMem | null, cfg?: Cfg, now: number }} */ { pos, gtts = [], want = null, mem: given = null, cfg: c = {}, now }) {
  const cfg = { ...DEFAULTS, minGapMs: 60000, ...c };
  const mem = /** @type {GttMem} */ ({ gtt: null, sentAt: 0, unprotectedSince: null, failures: 0, retryAt: 0, ...(given || {}) });
  /** @type {Action[]} */ const actions = [];
  const active = gtts.filter((g) => g.status === "active");
  if (!pos || !pos.quantity) {
    const g = active.find((x) => x.id === mem.gtt);
    if (g) actions.push({ kind: "gtt-delete", id: g.id, why: "the position is closed: its GTT is removed" });
    return { actions, mem: { ...mem, gtt: g ? mem.gtt : null, unprotectedSince: null, failures: 0 }, cover: { qty: 0, covered: 0, stop: null, by: "none" } };
  }
  const side = pos.quantity > 0 ? "SELL" : "BUY";
  const qty = Math.abs(pos.quantity);
  // 6 Dec 2026 (in-depth review): a GTT of another product is not this position's (the owner's stop on delivery HOLDINGS beside
  // a position bought today was taken over and rewritten to the position's size). A GTT that names no product is still read.
  const same = active.filter((g) => g.exchange === pos.exchange && g.symbol === pos.symbol && g.side === side && g.legs === 1 && (!g.product || !pos.product || g.product === pos.product));
  const mine = same.find((g) => g.id === mem.gtt) || null;
  const theirs = same.filter((g) => g.id !== mem.gtt);
  // the owner's own GTT is adopted only when it is exactly this position's size: its quantity is never changed from here
  const guard = mine || (theirs.length === 1 && theirs[0].quantity === qty ? theirs[0] : null);
  // the owner's other GTTs on a position that can be shorted (F&O): what they cover is left out of ours, so the two together
  // never sell more than is held. A delivery sale beyond what is held is refused by the exchange, so there nothing is taken off.
  const foreign = pos.product === "CNC" ? 0 : Math.min(qty, theirs.filter((g) => g !== guard).reduce((n, g) => n + (g.quantity > 0 ? g.quantity : 0), 0));
  const target = guard && guard !== mine ? guard.quantity : qty - foreign;
  const cover = { qty, covered: Math.min(qty, (guard ? Math.min(qty, guard.quantity) : 0) + foreign), stop: guard ? guard.trigger : null, by: mine ? "ours" : guard ? "yours" : foreign > 0 ? "yours" : "none" };
  const done = () => ({ actions, mem, cover });
  if (!guard && target <= 0) {
    mem.unprotectedSince = null; // the owner's own GTTs cover all of it
    return done();
  }
  if (!guard) {
    if (mem.unprotectedSince === null || mem.unprotectedSince === undefined) mem.unprotectedSince = now;
    if (!want) return done();
    if (!want.ok) {
      actions.push({ kind: "alert", level: "warn", title: `${pos.symbol}: no GTT possible right now`, text: `${want.why}. The engine watches the price itself and closes the position if the stop is crossed while the desk is running.`, key: "gtt-close" });
      return done();
    }
    if (now < Number(mem.retryAt)) return done();
    actions.push({ kind: "gtt-place", side, quantity: target, trigger: want.trigger, price: want.price, why: "a position that may be carried overnight: its stop is a GTT (a day order would die at the close)" });
    return done();
  }
  mem.unprotectedSince = null;
  if (guard === mine && target <= 0) {
    actions.push({ kind: "gtt-delete", id: guard.id, why: "the owner's own GTTs now cover the whole position: ours is removed so the two never sell more than is held" });
    return done();
  }
  if (!want || !want.ok) return done();
  const better = side === "SELL" ? want.trigger > guard.trigger : want.trigger < guard.trigger;
  const wrongQty = guard.quantity !== target;
  const step = Math.abs(want.trigger - guard.trigger);
  const worth = better && step >= Math.max(cfg.minImproveTicks * cfg.tick, (guard.trigger * cfg.minImprovePct) / 100) - 1e-9 && now - (mem.sentAt || 0) >= cfg.minGapMs;
  if (wrongQty || worth) {
    const trigger = better ? want.trigger : guard.trigger;
    const price = better ? want.price : guard.price;
    actions.push({ kind: "gtt-modify", id: guard.id, side, quantity: target, trigger, price, why: wrongQty ? "the position's size changed: its GTT is matched to it" : side === "SELL" ? "the trail moved up" : "the trail moved down" });
  }
  return done();
}

module.exports = { LIVE, DEFAULTS, newMemory, pendingOf, isStop, plan, settle, planGtt };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../trading/readcache").CopyRow} CopyRow */
/** @typedef {import("./venue").GttOrderOut} GttOrderOut */
/** @typedef {import("./venue").StopOrderOut} StopOrderOut */
/** @typedef {import("../types/trading").Order} Shape */
/** @typedef {{ exchange: string, symbol: string, product: string, quantity: number }} Pos */
/** @typedef {{ ours?: string[], adopted?: string[], mods?: Record<string, number>, sentAt?: Record<string, number>, triggeredAt?: Record<string, number>, unprotectedSince?: number | null, failures?: number, retryAt?: number, unsure?: Unsure | null }} Mem */
/** @typedef {{ at: number, clearAt: number, quantity: number, trigger: number, side?: string }} Unsure */
/** @typedef {Partial<typeof DEFAULTS>} Cfg */
/** @typedef {{ pos: Pos | null, orders?: CopyRow[], want?: StopOrderOut | null, mem?: Mem | null, tag?: string, cfg?: Cfg, now: number }} PlanArgs */
/** @typedef {{ kind: string, quantity?: number, side?: string, type?: string, trigger?: number, price?: number | null, why?: string, id?: string | number, variety?: string, critical?: boolean, level?: string, title?: string, text?: string, key?: string, wrongSide?: boolean, trim?: boolean }} Action */
/** @typedef {{ qty: number, covered: number, stop: number | null, by: string, leaving?: number }} Cover */
/** @typedef {Mem & { ours: string[], adopted: string[], mods: Record<string, number>, sentAt: Record<string, number>, triggeredAt: Record<string, number>, failures: number, retryAt: number }} Memory a memory with every list present */
/** @typedef {{ gtt?: number | null, sentAt?: number, unprotectedSince?: number | null, failures?: number, retryAt?: number, unsure?: Unsure | null }} GttMem the memory of a position guarded by a GTT */
/** @typedef {{ id: number, status: string, legs: number, exchange: string, symbol: string, side: string, quantity: number, trigger: number, price: number | null, product?: string }} GttRow what of a GTT the planner reads */
