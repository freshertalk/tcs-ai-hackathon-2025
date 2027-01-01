"use strict";
// Risk Guardian · the capital rules, the broker's rules and the reconcile planner — pure functions, cases worked by hand.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const L = require("../riskguardian/limits");
const V = require("../riskguardian/venue");
const Pl = require("../riskguardian/plan");

const CAP = 500000;
const DAY = "2026-12-07";

/* ---------------------------------------------------------------- limits */

test("the day's charges are estimated from the day's trades: equity by the journal's rates, F&O by the published ones", () => {
  const eq = L.chargesOf([
    { exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", quantity: 100, price: 800, orderId: "a" },
    { exchange: "NSE", symbol: "SBIN", side: "SELL", product: "MIS", quantity: 100, price: 810, orderId: "b" },
  ]);
  assert.equal(eq.orders, 2);
  assert.equal(eq.brokerage, 40, "₹20 an order (0.03% of ₹80,000 is ₹24, capped at ₹20)");
  assert.equal(eq.stt, 20.25, "0.025% of the sell side");
  assert.ok(eq.total > 60 && eq.total < 90, `about ₹75 for the round trip (${eq.total})`);
  const opt = L.chargesOf([
    { exchange: "NFO", symbol: "NIFTY26DEC26000CE", side: "BUY", product: "NRML", quantity: 75, price: 200, orderId: "c" },
    { exchange: "NFO", symbol: "NIFTY26DEC26000CE", side: "SELL", product: "NRML", quantity: 75, price: 220, orderId: "d" },
  ]);
  assert.equal(opt.brokerage, 40, "a flat ₹20 an order");
  assert.equal(opt.stt, 24.75, "0.15% of the premium sold");
  const fut = L.chargesOf([{ exchange: "NFO", symbol: "RELIANCE26DECFUT", side: "SELL", product: "NRML", quantity: 500, price: 1500, orderId: "e" }]);
  assert.equal(fut.stt, 375, "0.05% of the sell side");
  assert.equal(L.chargesOf([]).total, 0);
  assert.equal(L.kindOf("NFO", "NIFTY26DEC26000PE"), "option");
  assert.equal(L.kindOf("NFO", "BANKNIFTY26DECFUT"), "future");
  assert.equal(L.kindOf("BSE", "RELIANCE"), "equity");
});

test("the profit floor switches on at 1% of capital, keeps half the best profit, 70% once past 2% — and only ever rises", () => {
  const step = (/** @type {any} */ prev, /** @type {number} */ gross, charges = 0) => L.dayStep(prev, /** @type {any} */ ({ day: DAY, now: 1, capital: CAP, gross, charges }));
  let d = step(null, 3000);
  assert.equal(d.activated, false);
  assert.equal(d.floor, null);
  assert.equal(d.activateAt, 5000);
  assert.equal(/** @type {Extract<typeof d, { lossLimit: unknown }>} */ (d).lossLimit, -10000);
  d = step(d, 6000);
  assert.equal(d.activated, true);
  assert.equal(d.floor, 3000);
  assert.equal(d.keepPct, 50);
  d = step(d, 4000);
  assert.equal(d.floor, 3000, "a smaller profit does not lower the floor");
  assert.equal(d.lock, null);
  d = step(d, 12000);
  assert.equal(d.floor, 8400, "past 2% of capital the floor is 70% of the best");
  d = step(d, 9000);
  assert.equal(d.floor, 8400);
  assert.equal(d.lock, null);
  d = step(d, 8300);
  assert.deepEqual({ kind: present(d.lock).kind, level: present(d.lock).level }, { kind: "floor", level: 8400 });
  assert.ok(d.fresh, "the step that set the lock says so, once");
  d = step(d, 20000);
  assert.equal(present(d.lock).kind, "floor", "a lock stays for the day");
  assert.equal(d.fresh, null);
  assert.equal(L.dayStep(/** @type {any} */ (d), /** @type {any} */ ({ day: "2026-12-08", now: 2, capital: CAP, gross: 0, charges: 0 })).lock, null, "a new day starts clean");
});

test("the day's figure is NET: charges paid, and the charges closing everything would add, come off first", () => {
  const d = L.dayStep(null, { day: DAY, now: 1, capital: CAP, gross: 5200, charges: 300, exitCharges: 100 });
  assert.equal(/** @type {Extract<typeof d, { net: unknown }>} */ (d).net, 4800);
  assert.equal(d.activated, false, "₹5,200 gross is not yet ₹5,000 net");
  const pos = [{ exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 100, last: 810, m2m: 1000 }, { exchange: "NSE", symbol: "INFY", product: "MIS", quantity: 0, last: 1500, m2m: -250 }];
  assert.equal(L.grossOf(/** @type {any} */ (pos)), 750);
  assert.ok(L.exitChargesOf(pos) > 20);
});

test("the daily loss limit locks the day; a target either tightens every trail or stops the day, as chosen", () => {
  const loss = L.dayStep(null, /** @type {any} */ ({ day: DAY, now: 1, capital: CAP, gross: -10050, charges: 0 }));
  assert.equal(present(loss.lock).kind, "loss");
  const tighten = L.dayStep(null, /** @type {any} */ ({ day: DAY, now: 1, capital: CAP, gross: 16000, charges: 0 }), L.clean(/** @type {any} */ ({ targetPct: 3 })));
  assert.equal(tighten.lock, null);
  assert.equal(tighten.tighten, true);
  const stop = L.dayStep(null, /** @type {any} */ ({ day: DAY, now: 1, capital: CAP, gross: 16000, charges: 0 }), L.clean(/** @type {any} */ ({ targetPct: 3, targetAction: "stop" })));
  assert.equal(present(stop.lock).kind, "target");
  const noCap = L.dayStep(null, /** @type {any} */ ({ day: DAY, now: 1, capital: null, gross: -99999, charges: 0 }));
  assert.equal(noCap.lock, null, "without a capital figure no percentage limit can be judged");
});

test("the week, the month and the capital floor block new entries — the floor until it is reset by hand", () => {
  const days = [{ day: "2026-11-30", net: -9000 }, { day: "2026-12-01", net: -8000 }, { day: "2026-12-02", net: -9000 }, { day: "2026-12-03", net: 2000 }, { day: "2026-12-04", net: -11000 }];
  const mon = L.periods({ today: DAY, todayNet: -1000, days, capital: CAP });
  assert.equal(mon.week.net, -1000, "Monday 7 Dec starts a new week");
  assert.equal(mon.month.net, -27000);
  assert.equal(mon.block, null);
  const fri = L.periods({ today: "2026-12-04", todayNet: -11000, days: days.slice(0, 4), capital: CAP });
  assert.equal(fri.week.net, -35000);
  assert.equal(fri.week.hit, true);
  assert.equal(present(fri.block).kind, "week");
  const month = L.periods({ today: DAY, todayNet: -24000, days, capital: CAP });
  assert.equal(present(month.block).kind, "month");
  const floor = L.periods({ today: DAY, todayNet: 0, days: [], capital: 380000 }, L.clean(/** @type {any} */ ({ capitalFloor: 400000 })));
  assert.equal(present(floor.block).kind, "capital-floor");
  assert.equal(present(L.periods({ today: DAY, days: [], capital: 900000, halted: /** @type {any} */ ({ at: 1 }) }, L.clean(/** @type {any} */ ({ capitalFloor: 400000 }))).block).until, "manual", "once halted it stays halted, whatever the capital");
  assert.equal(L.mondayOf("2026-12-06"), "2026-11-30");
});

test("the pre-trade check: reducing orders always pass; each limit that would break is named", () => {
  const positions = [
    { exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 500, last: 800, average: 790 },
    { exchange: "NSE", symbol: "HDFCBANK", product: "MIS", quantity: 200, last: 1700, average: 1690 },
  ];
  const snap = { capital: CAP, positions, lock: null, block: null, lot: 1, sector: "Banks", sectorOf: () => "Banks", stopDistance: 6, costPerShare: 0.5 };
  assert.equal(L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "SBIN", side: "SELL", product: "MIS", quantity: 500, price: 800 }), /** @type {any} */ ({ ...snap, lock: { kind: "loss" } })).ok, true, "an exit is never blocked, even on a locked day");
  const ok = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ICICIBANK", side: "BUY", product: "MIS", quantity: 300, price: 1200 }), /** @type {any} */ (snap));
  assert.equal(ok.ok, true);
  assert.equal(ok.maxQty, 769, "₹5,000 of risk ÷ ₹6.50 a share");
  const risky = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ICICIBANK", side: "BUY", product: "MIS", quantity: 900, price: 1200 }), /** @type {any} */ (snap));
  assert.equal(risky.ok, false);
  assert.match(risky.message, /Risk at the stop/);
  assert.match(risky.message, /at most 769 more would fit/);
  const sector = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ICICIBANK", side: "BUY", product: "MIS", quantity: 700, price: 1200 }), /** @type {any} */ (snap), L.clean(/** @type {any} */ ({ maxSectorPct: 300 })));
  assert.match(sector.message, /Exposure in Banks/);
  const full = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ITC", side: "BUY", product: "MIS", quantity: 10, price: 400 }), /** @type {any} */ (snap), L.clean(/** @type {any} */ ({ maxOpen: 2 })));
  assert.match(full.message, /Open positions — 2 positions are open; the limit is 2/);
  const locked = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ITC", side: "BUY", product: "MIS", quantity: 10, price: 400 }), /** @type {any} */ ({ ...snap, lock: { kind: "floor" } }));
  assert.match(locked.message, /profit floor was hit/);
  const lots = L.preTrade(/** @type {any} */ ({ exchange: "NFO", symbol: "NIFTY26DEC26000CE", side: "BUY", product: "NRML", quantity: 75 * 12, price: 200 }), /** @type {any} */ ({ ...snap, lot: 75, sector: "Other", stopDistance: null }));
  assert.match(lots.message, /Lots — 12 lots against a limit of 10/);
  const margin = L.preTrade(/** @type {any} */ ({ exchange: "NSE", symbol: "ITC", side: "BUY", product: "MIS", quantity: 10, price: 400 }), /** @type {any} */ ({ ...snap, stopDistance: null, marginRequired: 9000, marginAvailable: 5000 }));
  assert.match(margin.message, /Margin — needs ₹9,000, ₹5,000 is available/);
  assert.equal(L.clean(/** @type {any} */ ({ riskPerTradePct: 99, maxOpen: 0, lockKeepPct: 80, lockKeepStepPct: 60 })).riskPerTradePct, 5);
  assert.equal(L.clean(/** @type {any} */ ({ lockKeepPct: 80, lockKeepStepPct: 60 })).lockKeepStepPct, 80, "the floor's share never falls as profit grows");
});

/* ----------------------------------------------------------------- venue */

test("the stop order by segment: SL-M on NSE cash and futures; a limit stop on options and at BSE", () => {
  assert.deepEqual(V.stopOrder(/** @type {any} */ ({ exchange: "NSE", symbol: "SBIN", quantity: 100 }), 795.5, /** @type {any} */ ({ tick: 0.05 })).type, "SL-M");
  assert.equal(V.stopOrder(/** @type {any} */ ({ exchange: "NFO", symbol: "RELIANCE26DECFUT", quantity: -500 }), 1510, /** @type {any} */ ({})).type, "SL-M");
  const opt = V.stopOrder(/** @type {any} */ ({ exchange: "NFO", symbol: "NIFTY26DEC26000CE", quantity: 75 }), 180, /** @type {any} */ ({ tick: 0.05 }));
  assert.deepEqual({ type: opt.type, side: opt.side, trigger: opt.trigger, price: opt.price }, { type: "SL", side: "SELL", trigger: 180, price: 171 });
  const bse = V.stopOrder(/** @type {any} */ ({ exchange: "BSE", symbol: "RELIANCE", quantity: -10 }), 1500, /** @type {any} */ ({ tick: 0.05 }));
  assert.deepEqual({ type: bse.type, side: bse.side, price: bse.price }, { type: "SL", side: "BUY", price: 1507.5 });
  assert.equal(V.stopOrder(/** @type {any} */ ({ exchange: "BSE", symbol: "X", quantity: 10 }), 100, /** @type {any} */ ({ tick: 0.05, lowerCircuit: 99.8 })).price, 99.8, "the limit stays inside the circuit band");
  assert.equal(V.slmAllowed("MCX", "CRUDEOIL26DECFUT"), false, "not confirmed from a primary source: the safer order");
});

test("a GTT for a position that may be carried: refused when the trigger is within 0.25% of the last price", () => {
  assert.equal(V.carries("CNC"), true);
  assert.equal(V.carries("NRML"), true);
  assert.equal(V.carries("MIS"), false);
  const g = V.gttOrder(/** @type {any} */ ({ exchange: "NSE", symbol: "ITC", quantity: 100 }), 392, 400, /** @type {any} */ ({ tick: 0.05 }));
  assert.deepEqual({ side: g.side, trigger: g.trigger, price: g.price, ok: g.ok }, { side: "SELL", trigger: 392, price: 388.05, ok: true });
  assert.equal(V.gttOrder(/** @type {any} */ ({ exchange: "NSE", symbol: "ITC", quantity: 100 }), 399.5, 400, /** @type {any} */ ({})).ok, false);
  assert.equal(V.gttOrder(/** @type {any} */ ({ exchange: "NSE", symbol: "PENNY", quantity: 100 }), 19.95, 20, /** @type {any} */ ({})).ok, false, "under ₹50 the gap must be nine paise");
});

test("a position's tag is letters and digits, 9 long, the same all day and different across positions and days", () => {
  const a = V.tagFor("NSE:SBIN:MIS", DAY);
  assert.match(a, V.TAG_RE);
  assert.equal(a.length, 9);
  assert.equal(a, V.tagFor("NSE:SBIN:MIS", DAY));
  assert.notEqual(a, V.tagFor("NSE:SBIN:CNC", DAY));
  assert.notEqual(a, V.tagFor("NSE:SBIN:MIS", "2026-12-08"));
  assert.equal(V.isOurs(a), true);
  assert.equal(V.isOurs("vptdesk"), false);
});

/* ------------------------------------------------------------------ plan */

const POS = { exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 100 };
const TAG = V.tagFor("NSE:SBIN:MIS", DAY);
const WANT = { type: "SL-M", trigger: 795, price: null };
const stop = (/** @type {string} */ id, over = {}) => ({ id, status: "TRIGGER PENDING", variety: "regular", exchange: "NSE", symbol: "SBIN", product: "MIS", side: "SELL", type: "SL-M", quantity: 100, pending: 100, filled: 0, trigger: 790, price: 0, tag: TAG, ...over });
const run = (/** @type {any} */ a) => Pl.plan({ pos: POS, want: WANT, tag: TAG, now: 10000, ...a });

test("a new position with no stop: one protective order for its whole quantity", () => {
  const p = run({ orders: [] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.quantity, a.type, a.trigger, a.side]), [["place", 100, "SL-M", 795, "SELL"]]);
  assert.equal(p.mem.unprotectedSince, 10000);
  assert.deepEqual(p.cover, { qty: 100, covered: 0, stop: null, by: "none" });
});

test("idempotent: once the stop exists the same picture asks for nothing — even if the answer to placing it was lost", () => {
  const p = run({ orders: [stop("1", { trigger: 795 })], mem: Pl.newMemory() });
  assert.deepEqual(p.actions, []);
  assert.deepEqual(p.mem.ours, ["1"], "recognised by the position's tag");
  assert.equal(p.mem.unprotectedSince, null);
  assert.equal(p.cover.by, "ours");
});

test("the trail moves the stop only when the step is worth an order, and never backwards", () => {
  const up = run({ orders: [stop("1")] });
  assert.deepEqual(up.actions.map((a) => [a.kind, a.id, a.trigger]), [["modify", "1", 795]]);
  assert.deepEqual(run({ orders: [stop("1", { trigger: 794.95 })] }).actions, [], "five paise is not worth an order");
  assert.deepEqual(run({ orders: [stop("1", { trigger: 800 })] }).actions, [], "the stop in place is already higher: nothing moves back");
  const soon = run({ orders: [stop("1")], mem: { ...Pl.newMemory(), ours: ["1"], sentAt: { 1: 9500 } } });
  assert.deepEqual(soon.actions, [], "changed half a second ago: wait");
  const short = Pl.plan({ pos: { ...POS, quantity: -100 }, orders: [/** @type {any} */ (stop("1", { side: "BUY", trigger: 810 }))], want: /** @type {any} */ ({ type: "SL-M", trigger: 805 }), tag: TAG, now: 10000 });
  assert.deepEqual(short.actions.map((a) => [a.kind, a.trigger]), [["modify", 805]]);
});

test("after 24 changes the stop is cancelled and placed again (Zerodha allows 25 on one order)", () => {
  const p = run({ orders: [stop("1")], mem: { ...Pl.newMemory(), ours: ["1"], mods: { 1: 24 } } });
  assert.deepEqual(p.actions.map((a) => a.kind), ["cancel", "place"]);
  assert.equal(p.actions[1].quantity, 100);
});

test("the position closes by any route → every stop that guarded it is cancelled at once", () => {
  const mem = { ...Pl.newMemory(), ours: ["1"], adopted: ["7"] };
  const p = Pl.plan({ pos: null, orders: [/** @type {any} */ (stop("1")), stop("7", { tag: "" }), stop("9", { tag: "", status: "TRIGGER PENDING" })], mem, tag: TAG, now: 10000 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.id]), [["cancel", "1"], ["cancel", "7"]], "the owner's later, unrelated order 9 is left alone");
  assert.deepEqual(Pl.plan({ pos: { ...POS, quantity: 0 }, orders: [/** @type {any} */ (stop("1"))], mem, tag: TAG, now: 1 }).actions.length, 1);
});

test("a partial exit: the stop is cut to the position; a partial add: it is enlarged", () => {
  const cut = Pl.plan({ pos: { ...POS, quantity: 60 }, orders: [/** @type {any} */ (stop("1"))], want: /** @type {any} */ (WANT), tag: TAG, now: 10000 });
  assert.deepEqual(cut.actions.map((a) => [a.kind, a.id, a.quantity]), [["modify", "1", 60]]);
  const grow = Pl.plan({ pos: { ...POS, quantity: 150 }, orders: [/** @type {any} */ (stop("1"))], want: /** @type {any} */ (WANT), tag: TAG, now: 10000 });
  assert.deepEqual(grow.actions.map((a) => [a.kind, a.id, a.quantity]), [["modify", "1", 150]]);
  const two = Pl.plan({ pos: { ...POS, quantity: 100 }, orders: [/** @type {any} */ (stop("1")), stop("2")], want: /** @type {any} */ (WANT), tag: TAG, now: 10000 });
  assert.deepEqual(two.actions.map((a) => [a.kind, a.id]), [["cancel", "2"]], "a duplicate stop (a lost answer, a retry) is removed: never more stop than position");
});

test("the owner's own stop is adopted: it counts as cover, is only ever tightened, and is cut if the position shrinks", () => {
  const own = stop("7", { tag: "", trigger: 780 });
  const p = run({ orders: [own] });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.id, a.trigger]), [["modify", "7", 795]]);
  assert.equal(p.cover.by, "yours");
  assert.deepEqual(p.mem.adopted, ["7"]);
  assert.deepEqual(run({ orders: [stop("7", { tag: "", trigger: 799 })] }).actions, [], "his stop is tighter than the trail's: left as it is");
  const half = run({ orders: [stop("7", { tag: "", quantity: 40, pending: 40 })] });
  assert.deepEqual(half.actions.map((a) => [a.kind, a.quantity]), [["place", 60]], "his stop covers 40: the other 60 get one");
  const limit = run({ orders: [stop("7", { tag: "", type: "SL", trigger: 780, price: 778 })] });
  assert.deepEqual([limit.actions[0].trigger, limit.actions[0].price], [795, 793], "a limit stop keeps its own gap");
});

test("placing keeps failing: back off, and after five seconds unprotected get out of the uncovered part", () => {
  let mem = Pl.newMemory();
  let p = Pl.plan({ pos: POS, orders: [], want: /** @type {any} */ (WANT), mem, tag: TAG, now: 0 });
  assert.equal(p.actions[0].kind, "place");
  mem = /** @type {any} */ (Pl.settle(p.mem, p.actions[0], { ok: false, now: 0 }));
  assert.deepEqual([mem.failures, mem.retryAt], [1, 250]);
  p = Pl.plan({ pos: POS, orders: [], want: /** @type {any} */ (WANT), mem, tag: TAG, now: 100 });
  assert.deepEqual(p.actions, [], "backing off");
  p = Pl.plan({ pos: POS, orders: [], want: /** @type {any} */ (WANT), mem, tag: TAG, now: 300 });
  assert.equal(p.actions[0].kind, "place");
  mem = /** @type {any} */ (Pl.settle(p.mem, p.actions[0], { ok: false, now: 300 }));
  assert.equal(mem.retryAt, 800);
  p = Pl.plan({ pos: POS, orders: [], want: /** @type {any} */ (WANT), mem, tag: TAG, now: 5000 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.quantity, a.critical]), [["exit", 100, true]]);
  assert.match(present(p.actions[0].why), /could not be placed for 5 seconds/);
  const ok = Pl.settle(Pl.newMemory(), { kind: "place" }, { ok: true, orderId: "55", now: 1 });
  assert.deepEqual(ok.ours, ["55"]);
});

test("a stop that triggered and does not fill is cancelled and the position closed at the market", () => {
  const resting = stop("1", { status: "OPEN", type: "SL", price: 789, trigger: 790 });
  let p = run({ orders: [resting], mem: { ...Pl.newMemory(), ours: ["1"] } });
  assert.deepEqual(p.actions, [], "just triggered: a few seconds to fill");
  assert.equal(present(p.mem.triggeredAt)[1], 10000);
  p = Pl.plan({ pos: POS, orders: [/** @type {any} */ (resting)], want: /** @type {any} */ (WANT), mem: p.mem, tag: TAG, now: 13100 });
  assert.deepEqual(p.actions.map((a) => a.kind), ["cancel", "exit"]);
  assert.equal(p.actions[1].quantity, 100);
  const target = { ...stop("3", { tag: "" }), type: "LIMIT", status: "OPEN", price: 820, trigger: 0 };
  assert.deepEqual(run({ orders: [stop("1", { trigger: 795 }), target] }).actions, [], "the owner's own target order is not a stop and is not touched");
});

test("an order in mid-change is left alone until it settles", () => {
  assert.deepEqual(run({ orders: [stop("1", { status: "MODIFY PENDING" })] }).actions, []);
  assert.equal(run({ orders: [stop("1", { status: "PUT ORDER REQ RECEIVED" })] }).cover.covered, 100, "…and still counts as cover");
});

test("a carried position's stop is a GTT: placed, matched to the size, trailed, removed with the position", () => {
  const pos = { exchange: "NSE", symbol: "ITC", product: "CNC", quantity: 100 };
  const want = { trigger: 392, price: 388.05, ok: true, why: "" };
  let p = Pl.planGtt({ pos, gtts: [], want: /** @type {any} */ (want), now: 1000 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.quantity, a.trigger, a.price]), [["gtt-place", 100, 392, 388.05]]);
  const g = { id: 501, status: "active", exchange: "NSE", symbol: "ITC", side: "SELL", quantity: 100, trigger: 385, price: 381, legs: 1 };
  p = Pl.planGtt({ pos, gtts: [/** @type {any} */ (g)], want: /** @type {any} */ (want), mem: /** @type {any} */ ({ gtt: 501, sentAt: 0 }), now: 100000 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.id, a.trigger]), [["gtt-modify", 501, 392]]);
  p = Pl.planGtt({ pos, gtts: [/** @type {any} */ ({ ...g, trigger: 395 })], want: /** @type {any} */ (want), mem: /** @type {any} */ ({ gtt: 501 }), now: 100000 });
  assert.deepEqual(p.actions, [], "never moved back");
  p = Pl.planGtt({ pos: { ...pos, quantity: 60 }, gtts: [/** @type {any} */ ({ ...g, trigger: 395 })], want: /** @type {any} */ (want), mem: /** @type {any} */ ({ gtt: 501 }), now: 100000 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.quantity, a.trigger]), [["gtt-modify", 60, 395]]);
  p = Pl.planGtt({ pos: null, gtts: [/** @type {any} */ (g)], mem: /** @type {any} */ ({ gtt: 501 }), now: 1 });
  assert.deepEqual(p.actions.map((a) => [a.kind, a.id]), [["gtt-delete", 501]]);
  p = Pl.planGtt({ pos, gtts: [], want: /** @type {any} */ ({ ...want, ok: false, why: "too close" }), now: 1 });
  assert.equal(p.actions[0].kind, "alert");
  p = Pl.planGtt({ pos, gtts: [/** @type {any} */ ({ ...g, id: 77 })], want: /** @type {any} */ (want), mem: /** @type {any} */ ({ gtt: null }), now: 100000 });
  assert.equal(p.cover.by, "yours", "the owner's own single GTT is adopted");
});
