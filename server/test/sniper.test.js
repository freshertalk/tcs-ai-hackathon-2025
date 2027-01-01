"use strict";
// The sniper: its rules (market/sniper.js) on plain facts, and its service (server/sniper.js) inside the whole app with a made-up
// scanner and trade plan, the MOCK Zerodha server and the paper book. No network, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const S = require("../market/sniper");
const O = require("../market/shotodds");
const { boot, T0, at } = require("./chattrade-helpers");
const { SUPERADMIN_EMAIL: ME } = require("../config");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const PLAN = { side: "long", entry: 800, stop: 792, target: 816, riskPerShare: 8, rr: 2, tickSize: 0.05, source: "set-up", holdMin: null };
const facts = (o = {}) => ({
  side: "long", lean: true, key: "orb", setup: { id: "orb", name: "Opening range break" }, triggered: true, grade: "A", plan: PLAN,
  at: S.priceOf({ plan: PLAN, bid: 799.95, ask: 800, last: 800 }), marketPct: 0.4, sectorPct: 0.3, sector: "Banks", levels: [], spreadR: 0.01, depth: 5000, qty: 100,
  event: null, min: 630, minsLeft: 280, shield: { ok: true, text: "Allowed." }, odds: { enough: true, clears: true, words: "Of the last 200 shots like this one, 104 reached the target.", why: "Enough." }, taken: 0, stoppedOut: false, open: false, quoteAgeSec: 1, ...o,
});
const reading = (/** @type {any} */ o) => {
  const x = facts(o);
  return { ...x, checks: S.check(x) };
};
const failing = (/** @type {any} */ o) => reading(o).checks.filter((/** @type {{ ok: boolean }} */ c) => !c.ok).map((c) => c.id);

/* ------------------------------------------------------------------------------------------- the rules */

test("every check holds only when all of them do, and each one can stop the shot by itself", () => {
  assert.deepEqual(failing({}), []);
  for (const [o, id] of [
    [{ quoteAgeSec: 40 }, "fresh"],
    [{ quoteAgeSec: null }, "fresh"],
    [{ setup: { id: "vwap-pullback", name: "VWAP pullback" }, min: 565 }, "time"],
    [{ min: 14 * 60 + 45 }, "time"],
    [{ minsLeft: 30 }, "time"],
    [{ marketPct: -0.4 }, "backdrop"],
    [{ marketPct: 0.02 }, "backdrop"],
    [{ sectorPct: -0.5 }, "backdrop"],
    [{ event: { level: "caution", text: "In the F&O ban today." } }, "event"],
    [{ taken: 3 }, "limit"],
    [{ stoppedOut: true }, "limit"],
    [{ open: true }, "limit"],
    [{ triggered: false }, "setup"],
    [{ grade: "B" }, "grade"],
    [{ at: S.priceOf(/** @type {any} */ ({ plan: PLAN, ask: 802.05, bid: 802 })) }, "price"],
    [{ at: S.priceOf(/** @type {any} */ ({ plan: PLAN, ask: 795.9, bid: 795.8 })) }, "price"],
    [{ levels: [{ name: "yesterday's high", price: 806 }] }, "room"],
    [{ spreadR: 0.2 }, "book"],
    [{ depth: 60 }, "book"],
    [{ depth: null }, "book"],
    [{ shield: { ok: false, text: "Loss Shield: no.", standing: true } }, "shield"],
    [{ shield: null }, "shield"],
    [{ odds: { enough: true, clears: false, words: "x", why: "y" } }, "odds"],
    [{ odds: null }, "odds"],
  ]) assert.deepEqual(failing(o), [id], JSON.stringify(o));
});

test("an opening set-up may go before 9:30, never before 9:20; a level past 90% of the way does not block", () => {
  assert.deepEqual(failing({ min: 562 }), []);
  assert.deepEqual(failing({ min: 559 }), ["time"]);
  assert.deepEqual(failing({ levels: [{ name: "R1", price: 815 }] }), []);
  assert.deepEqual(failing({ levels: [{ name: "the opening range's high", price: 799 }] }), [], "a level behind the price is not in the way");
});

test("the short side is the exact mirror of the long side", () => {
  const plan = { ...PLAN, side: "short", stop: 808, target: 784 };
  const base = { side: "short", plan, marketPct: -0.4, sectorPct: -0.3, at: S.priceOf(/** @type {any} */ ({ plan, bid: 800, ask: 800.05 })) };
  assert.equal(must(base.at).price, 798, "the most it may give away: a quarter of the risk below the entry");
  assert.deepEqual(failing(base), []);
  assert.deepEqual(failing({ ...base, at: S.priceOf(/** @type {any} */ ({ plan, bid: 797.95, ask: 798 })) }), ["price"]);
  assert.deepEqual(failing({ ...base, marketPct: 0.4 }), ["backdrop"]);
  assert.deepEqual(failing({ ...base, levels: [{ name: "yesterday's low", price: 795 }] }), ["room"]);
});

test("the limit never passes the chase line, sits on the price step, and the plan is measured at it", () => {
  const p = must(S.priceOf({ plan: { ...PLAN, entry: 800.3, stop: 792.35, riskPerShare: 7.95, tickSize: 0.1 }, ask: 800.4, bid: 800.3, last: 800.3 }));
  assert.equal(p.price, 802.2); // 800.3 + 0.25 × 7.95 = 802.2875, rounded down to the step
  assert.equal(p.touch, 800.4);
  const a = must(S.planAt(PLAN, 802));
  assert.deepEqual([a.riskPerShare, a.rr], [10, 1.4]);
  assert.equal(S.planAt(PLAN, 791), null, "a price beyond the stop is no plan");
});

test("no measured odds yet: practice only when practice is allowed, and the words say so", () => {
  const odds = { enough: false, clears: false, words: "Not enough history", why: "Only 12 shots of this kind." };
  assert.deepEqual(failing({ odds }), []);
  assert.match(must(reading({ odds }).checks.find((/** @type {{ id: string }} */ c) => c.id === "odds")).text, /Practice only/);
  assert.deepEqual(S.check(facts({ odds }), S.clean({ practice: false })).filter((c) => !c.ok).map((c) => c.id), ["odds"]);
});

test("the states: two good readings make it ready, one bad soft reading does not break it, a hard one does at once", () => {
  const cfg = S.DEFAULTS;
  let t = 1000;
  let r = S.step(/** @type {any} */ (null), reading({ lean: false, triggered: false, plan: null, at: null }), t);
  assert.equal(r.state, "idle");
  r = S.step(r.memory, reading({ triggered: false, marketPct: 0 }), (t += 2000));
  assert.equal(r.state, "forming");
  assert.match(r.missing, /market/i);
  r = S.step(r.memory, reading({ triggered: false }), (t += 2000));
  assert.equal(r.state, "armed");
  assert.match(r.missing, /No proven long set-up/);
  r = S.step(r.memory, reading({}), (t += 2000));
  assert.equal(r.state, "armed", "one good reading is not enough");
  r = S.step(r.memory, reading({}), (t += 2000));
  assert.deepEqual([r.state, r.became], ["ready", "ready"]);
  const ready = r.memory;
  r = S.step(ready, reading({ spreadR: 0.3 }), (t += 2000));
  assert.equal(r.state, "ready", "one wide spread is not the end of it");
  r = S.step(r.memory, reading({}), (t += 2000));
  assert.equal(r.memory.badN, 0);
  assert.equal(S.step(ready, reading({ event: { text: "Results today" } }), t + 1).became, "lost");
  const two = S.step(S.step(ready, reading({ spreadR: 0.3 }), t).memory, reading({ spreadR: 0.3 }), t + 1);
  assert.equal(two.became, "lost");
  // the countdown ends it, and the same shot is not offered again for a quarter of an hour
  const over = S.step(ready, reading({}), ready.until);
  assert.equal(over.became, "expired");
  let m = over.memory;
  for (let i = 1; i < 6; i += 1) {
    const q = S.step(m, reading({}), ready.until + i * 2000, cfg);
    assert.notEqual(q.state, "ready");
    m = q.memory;
  }
  const later = S.step(S.step(m, reading({}), ready.until + 16 * 60000).memory, reading({}), ready.until + 16 * 60000 + 2000);
  assert.equal(later.state, "ready");
  // another set-up in the same stock is another shot
  const other = S.step(S.step(over.memory, reading({ key: "pd-break" }), t + 9e4).memory, reading({ key: "pd-break" }), t + 9.2e4);
  assert.equal(other.state, "ready");
});

test("settings are kept inside their range, and rubbish changes nothing", () => {
  const c = S.clean({ maxShots: 99, chaseR: 9, stocks: ["sbin", "SBIN", "<x>", "M&M", /** @type {any} */ (5)], fromMin: /** @type {any} */ ("abc"), toMin: 1, grade: "Z", enabled: /** @type {any} */ ("no") });
  assert.deepEqual([c.maxShots, c.chaseR, c.stocks, c.fromMin, c.toMin, c.grade, c.enabled], [10, 0.5, ["SBIN", "M&M", "5"], 570, 600, "A", true]);
});

test("slippage is worse when a buy pays more or a sell gets less", () => {
  assert.equal(S.slipOf({ side: "BUY", expected: 100, filled: 100.05 }), 0.05);
  assert.equal(S.slipOf({ side: "SELL", expected: 100, filled: 100.05 }), -0.05);
  assert.equal(S.slipOf({ side: "SELL", expected: 0, filled: 100 }), null);
});

/* ------------------------------------------------------------------------------------------- the service, in the whole app */

/**
 * The app with a made-up scanner reading and trade plan of SBIN: everything after them (shield, chat, paper, Zerodha) is real.
 * @param {test.TestContext} t
 */
async function desk(t, { odds = "good", on = false } = {}) {
  const s = harness(await boot({ clockAt: at("10:30") }));
  t.after(s.close);
  const { sniper, scanner, tradeCore, trading } = s.made;
  /**
   * @type {number[]}
   */
  const told = [];
  sniper.tell = (/** @type {any} */ a) => told.push(a);
  const bars = Array.from({ length: 60 }, (_, i) => ({ t: T0 - (60 - i) * 300000, o: 799, h: 800, l: 798, c: 799 + i / 60, v: 1000 }));
  const row = { ready: true, f: { last: 800, dayOpen: 797, vwap: 798, tickAge: 1, chgPct: 0.5, orh: 799.5, orl: 795, pdh: 798, pdl: 780, dayHigh: 800, dayLow: 795, pivots: {}, setups: [{ id: "orb", name: "Opening range break", side: "long", entry: 800, stop: 792, target: 816, quality: 80 }] } };
  const ground = (/** @type {number} */ pct) => {
    scanner.rows.clear();
    for (let i = 0; i < 30; i += 1) scanner.rows.set(`X${i}`, /** @type {any} */ ({ ready: true, f: { last: 100 + pct, dayOpen: 100 } }));
    scanner.rows.set("SBIN", /** @type {any} */ (row));
  };
  ground(0.4);
  scanner.states.set("SBIN", /** @type {any} */ ({ symbol: "SBIN", bars, tick: null }));
  const card = { symbol: "SBIN", grade: "A", side: "long", plan: PLAN, setup: { id: "orb", name: "Opening range break", why: "A close beyond the opening range." }, size: { qty: 20, riskRs: 160, charges: 20 }, gate: { allowed: true, reasons: [] }, event: null, margin: null };
  tradeCore.card = async () => /** @type {any} */ (card);
  if (odds === "good") {
    const cells = new Map();
    const day = { n: 5, k: 3, sum: 3.5, time: 0, timeSum: 0, cost: 0.2 };
    for (const key of O.chainOf({ setup: "orb", side: "long", backdrop: "with", bucket: S.bucketOf(630), band: S.bandOf(80) })) cells.set(key, { n: 600, k: 380, sum: 420, time: 0, timeSum: 0, cost: 20, days: 120, kk: 1300, kn: 1950, nn: 3100, ss: 1700, sn: 2150 });
    void day;
    s.made.store.docs.write("market/shots.json", { at: "2026-12-06T20:00:00.000Z", where: "test", sessions: 120, shots: 600, table: O.pack(cells) });
  }
  sniper.setSettings({ stocks: ["SBIN"] });
  const step = async (n = 1) => {
    for (let i = 0; i < n; i += 1) {
      await sniper.read();
      s.later(2000);
    }
  };
  if (on) await s.switchOn();
  return Object.assign(s, { sniper, trading, told, step, row, card, ground, view: () => sniper.view() });
}
const shown = (/** @type {any} */ a) => ({ quantity: a.order.quantity, price: a.order.price, stop: a.order.stop, mode: a.mode });
/** @param {any} [body] */
const route = (/** @type {any} */ s, /** @type {string} */ id, /** @type {string} */ action, body) => s.request("POST", `/api/admin/market/sniper/${id}/${action}`, { cookie: s.admin, body });
const settled = async (/** @type {any} */ fn) => {
  for (let i = 0; i < 300 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 5));
};

test("a stock goes from idle to ready, one popup is offered, and nothing is sent by itself", async (t) => {
  const s = await desk(t);
  s.ground(0);
  await s.step();
  assert.equal(s.view().rows[0].state, "forming");
  assert.equal(s.view().asks.length, 0);
  s.ground(0.4);
  await s.step(3);
  const v = s.view();
  assert.equal(v.rows[0].state, "ready", JSON.stringify(v.rows[0].checks.filter((/** @type {{ ok: boolean }} */ c) => !c.ok)));
  assert.equal(v.asks.length, 1);
  const a = v.asks[0];
  assert.deepEqual([a.kind, a.symbol, a.side, a.mode, a.practice], ["ready", "SBIN", "long", "paper", false]);
  assert.deepEqual([must(a.order).price, must(a.order).stop, must(a.order).target, must(a.order).quantity], [802, 792, 816, 16], "sized at the most it may pay: ₹160 of risk over ₹10 a share");
  assert.equal(must(a.order).riskRs, 160);
  assert.match(must(a.odds).words, /Of the last 600 shots like this one, 380 reached the target/);
  assert.equal(s.told.length, 1);
  assert.match(/** @type {{ title: string }} */ (/** @type {unknown} */ (s.told[0])).title, /SBIN: a long shot is ready \(simulated\)/);
  assert.equal(s.placed().length, 0);
  assert.equal(s.ct.paper.s ? s.ct.paper.s.orders.length : 0, 0);
});

test("one press (simulated): entry and stop on the paper book, then half, then the record of what it was worth", async (t) => {
  const s = await desk(t);
  await s.step(2);
  const a = s.view().asks[0];
  const r = await route(s, a.shotId, "take", shown(a));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await settled(() => s.sniper._get(a.shotId).view && [...s.ct._cards.values()].some((c) => c.shot && must(c.legs[0].stop).orderId));
  await s.step(3);
  let rec = s.sniper._get(a.shotId);
  assert.equal(rec.status, "taken");
  assert.equal(rec.view.stop.state, "resting");
  assert.equal(rec.fill, 800, "filled at the price on offer, not at the limit");
  assert.equal(must(s.view().rows[0].checks.find((/** @type {{ id: string }} */ c) => c.id === "limit")).ok, false, "a stock that is held is not a new shot");
  // a second press finds the first
  assert.equal((await route(s, a.shotId, "take", shown(a))).status, 409);
  // 1R ahead: half is proposed, and sent only by its press
  s.sim.price("NSE", "SBIN", 809);
  s.row.f.last = 809;
  await s.step(3);
  const half = s.view().asks.find((/** @type {{ kind: string }} */ x) => x.kind === "half");
  assert.ok(half, JSON.stringify(s.view().asks));
  assert.match(/** @type {NonNullable<typeof half.text>} */ (half.text), /Book half \(8 of 16\)/);
  assert.equal((await route(s, a.shotId, "half")).status, 200);
  await s.step(3);
  rec = s.sniper._get(a.shotId);
  assert.equal(rec.view.half.done, "booked", JSON.stringify(rec.view));
  assert.equal(rec.view.stop.trigger, 800);
  assert.equal(rec.view.left, 8);
  // the target is reached: closing is proposed
  s.sim.price("NSE", "SBIN", 817);
  s.row.f.last = 817;
  await s.step(3);
  assert.equal(s.view().asks[0].kind, "target");
  assert.equal((await route(s, a.shotId, "close")).status, 200);
  await s.step(3);
  rec = s.sniper._get(a.shotId);
  assert.equal(rec.live, false);
  assert.equal(rec.endWhy, "You closed it.");
  assert.ok(rec.real.net > 80, JSON.stringify(rec.real));
  assert.equal(s.placed().length, 0, "nothing reached Zerodha");
  assert.equal(s.view().slippage.real.n, 0, "a simulated fill never moves the real figure");
});

test("live: one press, the stop rests at Zerodha; a stop-out ends it and the stock gets no second shot today", async (t) => {
  const s = await desk(t, { on: true });
  await s.step(2);
  const a = s.view().asks[0];
  assert.equal(a.mode, "live");
  const r = await route(s, a.shotId, "take", shown(a));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await settled(() => s.sim.orders.some((/** @type {any} */ o) => o.order_type === "SL-M" && o.status === "TRIGGER PENDING"));
  await s.step(2);
  assert.equal(s.sniper._get(a.shotId).view.stop.state, "resting");
  s.sim.price("NSE", "SBIN", 791.9);
  s.row.f.last = 791.9;
  await s.step(3);
  const rec = s.sniper._get(a.shotId);
  assert.equal(rec.live, false);
  assert.equal(rec.stopped, true);
  s.row.f.last = 800;
  s.sim.price("NSE", "SBIN", 800);
  await s.step(8);
  assert.match(must(s.view().rows[0].checks.find((/** @type {{ id: string }} */ c) => c.id === "limit")).text, /stopped out/);
  assert.equal(s.view().asks.length, 0);
});

test("live with odds that are not measured: no popup, no message, no order; it is still recorded", async (t) => {
  const s = await desk(t, { on: true, odds: "none" });
  await s.step(3);
  assert.equal(s.view().asks.length, 0);
  assert.equal(s.told.length, 0);
  const [rec] = s.sniper.shots({ days: 1 });
  assert.equal(rec.practice, true);
  const r = await route(s, rec.id, "take", { quantity: rec.qty, price: rec.entry, stop: rec.stop, mode: "live" });
  assert.equal(r.status, 409);
  assert.match(r.json.message, /practice only/);
  assert.equal(s.placed().length, 0);
});

test("a press on something else than what is ready sends nothing: changed figures, checks gone, time over, not the owner", async (t) => {
  const s = await desk(t, { on: true });
  await s.step(2);
  const a = s.view().asks[0];
  assert.match((await route(s, a.shotId, "take", { ...shown(a), quantity: 999 })).json.message, /not the one ready now/);
  assert.match((await route(s, a.shotId, "take", { ...shown(a), mode: "paper" })).json.message, /switch changed/);
  assert.match((await route(s, "nope", "take", shown(a))).json.message, /no such shot/);
  assert.equal((await s.request("POST", `/api/admin/market/sniper/${a.shotId}/take`, { body: shown(a) })).status, 401);
  assert.equal((await s.request("GET", "/api/admin/market/sniper")).status, 401);
  s.card.event = /** @type {any} */ ({ level: "block", text: "Results today." });
  await s.step(1);
  assert.equal(s.view().asks.length, 0, "news ends it at once");
  assert.match((await route(s, a.shotId, "take", shown(a))).json.message, /over/);
  assert.equal(s.sniper._get(a.shotId).status, "lost");
  assert.equal(s.placed().length, 0);
});

test("passing on a shot costs nothing and it is graded all the same", async (t) => {
  const s = await desk(t);
  await s.step(2);
  const a = s.view().asks[0];
  assert.equal((await route(s, a.shotId, "pass")).status, 200);
  assert.equal(s.view().asks.length, 0);
  await s.step(3);
  assert.equal(s.view().asks.length, 0, "not offered again at once");
  const from = s.clock.t;
  s.made.market.minuteBarsBetween = async () => Array.from({ length: 30 }, (_, i) => ({ t: from + i * 60000, o: 800 + i, h: 801 + i, l: 799.5 + i, c: 800.8 + i, v: 100 }));
  s.later(40 * 60000);
  await s.sniper.minute();
  const rec = s.sniper._get(a.shotId);
  assert.equal(rec.status, "passed");
  assert.equal(rec.outcome.how, "target");
  const rc = s.view().record;
  assert.deepEqual([rc.left.graded, rc.left.hits, rc.taken.graded], [1, 1, 0]);
});

test("the Loss Shield's size wins: a smaller quantity is offered, and a locked day offers none", async (t) => {
  const s = await desk(t);
  s.card.size = { qty: 5000, riskRs: 50000, charges: 100 };
  await s.step(2);
  const fit = await s.trading.shieldFit({ symbol: "SBIN", side: "BUY", quantity: 5000, price: 802, stop: 792 });
  assert.equal(fit.ok, true);
  assert.ok(fit.qty < 5000);
  assert.equal(must(s.view().asks[0].order).quantity, fit.qty);
  s.trading.shieldFit = async () => ({ ok: false, qty: 1, text: "Loss Shield: today's limit is used up.", standing: true });
  s.later(5000);
  await s.step(1);
  assert.equal(s.view().asks.length, 0);
  assert.match(s.view().rows[0].missing, /limit is used up/);
});

test("a proved early exit reaches the Exit Guard for a losing real shot, and says which rule", async (t) => {
  const s = await desk(t, { on: true });
  const rec = { id: "r1", date: "2026-12-07", at: s.clock.t, symbol: "SBIN", side: "long", live: true, simulated: false, status: "taken", leave: { rule: "vwap", text: "VWAP crossed back: a close on the wrong side." } };
  s.sniper._save(/** @type {any} */ (rec));
  assert.deepEqual(s.sniper.leaveFor("NSE:SBIN:MIS"), { rule: "vwap", text: rec.leave.text });
  assert.equal(s.sniper.leaveFor("NSE:INFY:MIS"), null);
  const R = require("../trading/exitguard-rules");
  const pos = { key: "NSE:SBIN:MIS", symbol: "SBIN", side: "long", qty: 10, avg: 800, overnight: 0 };
  let mem = null;
  let out;
  for (let i = 0; i < 4; i += 1) {
    out = R.protect(pos, { now: 1e6 + i * 1000, last: 797, bid: 796.95, ask: 797 }, { on: true, tradeCap: 5000, lock: null, stop: 792, stopSide: "BUY", leave: s.sniper.leaveFor(pos.key) }, /** @type {NonNullable<typeof mem>} */ (mem));
    mem = out.memory;
  }
  assert.equal(must(out).fire, true);
  assert.equal(must(out).rule, "shot");
  assert.match(must(out).reasons[0], /VWAP crossed back/);
  assert.equal(R.protect(pos, { now: 2e6, last: 797, bid: 796.95, ask: 797 }, { on: true, tradeCap: 5000, lock: null, stop: 792, stopSide: "BUY", leave: null }, /** @type {any} */ (null)).breach, false);
});

test("the shots' fills are shown real beside simulated; the figure in the costs is the one measured on every real order", async (t) => {
  const s = await desk(t);
  for (let i = 0; i < 30; i += 1) s.sniper.slip({ symbol: "SBIN", side: "BUY", kind: "entry", expected: 100, filled: 100.2, paper: true });
  assert.equal(s.view().slippage.measured, false);
  for (let i = 0; i < 20; i += 1) s.sniper.noteOrder(/** @type {any} */ ({ order_id: `o${i}`, status: "COMPLETE", order_type: "SL-M", trigger_price: 100, average_price: 99.95, transaction_type: "SELL", tradingsymbol: "SBIN", filled_quantity: 10 }));
  s.sniper.noteOrder(/** @type {any} */ ({ order_id: "o19", status: "COMPLETE", order_type: "SL-M", trigger_price: 100, average_price: 90, transaction_type: "SELL", tradingsymbol: "SBIN" }));
  const x = s.view().slippage;
  assert.deepEqual([x.measured, x.used, x.from, x.real.n, x.real.stop.n, x.real.avgPct], [false, 0.02, "assumed", 20, 20, 0.05]);
  // 30 Dec 2026: server/realfeedback.js measures it on all the owner's orders, not on the shots alone
  const COSTS = require("../market/costs");
  t.after(() => COSTS.useSlip(null));
  COSTS.useSlip(0.06, "measured on 42 of your own orders over 9 sessions");
  const y = s.view().slippage;
  assert.deepEqual([y.measured, y.used, y.from], [true, 0.06, "measured on 42 of your own orders over 9 sessions"]);
});

test("today's own high is a level only once it is a quarter of an hour old: a break does not stop itself", () => {
  const now = at("10:30");
  const start = at("00:00");
  const bar = (/** @type {string} */ hm, /** @type {number} */ h, /** @type {number} */ l) => ({ t: at(hm), h, l });
  const bars = [{ t: start - 3600000, h: 900, l: 700 }, bar("09:15", 803, 797), bar("10:00", 801, 798), bar("10:15", 806, 800), bar("10:25", 808, 804)];
  assert.deepEqual(S.settledRange(/** @type {any} */ (bars), now, start), { high: 803, low: 797 }, "yesterday's bars and the last quarter of an hour are left out");
  const f = { dayHigh: 808.1, dayLow: 797, pdh: 811 };
  const way = (/** @type {any} */ own) => S.firstLevel({ side: "long", price: 808, target: 816, levels: S.levelsOf(/** @type {any} */ (f), own) });
  assert.equal(must(way(undefined)).name, "today's high", "the fault: the high the break had just made refused it");
  assert.equal(must(way(S.settledRange(/** @type {any} */ (bars), now, start))).name, "yesterday's high", "a real level ahead still counts");
  assert.deepEqual(S.settledRange([/** @type {any} */ (bar("10:25", 808, 804))], now, start), { high: null, low: null });
});

test("a simulated shot stays simulated when Trading is switched ON under it, and a close by something else still gets its result", async (t) => {
  const s = await desk(t);
  await s.step(2);
  const a = s.view().asks[0];
  assert.equal((await route(s, a.shotId, "take", shown(a))).status, 200);
  await s.step(2);
  const mine = () => s.sniper.shots({ days: 1 })[0];
  assert.equal(mine().live, true);
  await s.switchOn();
  s.later(30000);
  await s.step(3);
  assert.equal(mine().live, true, "the paper position is still there; the empty real account says nothing about it");
  const paper = s.made.chatTrade.paper;
  await paper.flatten("day end");
  s.later(30000);
  await s.step(3);
  const r = mine();
  assert.equal(r.live, false);
  assert.match(r.endWhy, /closed elsewhere/);
  assert.ok(r.real && Number.isFinite(r.real.net) && r.real.exit > 0, JSON.stringify(r.real));
});

test("30 Dec 2026: a set-up firing a second time in a day is not a shot, and the row says why", () => {
  // the first fire: a shot, as before
  assert.deepEqual(failing({}), []);
  // a later fire of the same set-up (the scanner marks it; the service passes its name): never ready, with the reason
  const x = facts({ triggered: false, again: "Pullback to VWAP" });
  const c = must(S.check(x, S.DEFAULTS).find((k) => k.id === "setup"));
  assert.equal(c.ok, false);
  assert.match(c.text, /Pullback to VWAP fired again, but it already fired here earlier today: its odds count only the first one of a day/);
  let r = S.step(/** @type {any} */ (null), reading({ triggered: false, again: "Pullback to VWAP" }), 1000);
  for (let t = 3000; t < 20000; t += 2000) r = S.step(r.memory, reading({ triggered: false, again: "Pullback to VWAP" }), t);
  assert.notEqual(r.state, "ready");
  assert.match(r.missing, /fired again/);
});

test("a shot whose checks fail and come back is offered once: one alert, one record; and a restart does not offer it again", async (t) => {
  const s = await desk(t);
  await s.step(2);
  assert.equal(s.told.length, 1);
  for (let k = 0; k < 3; k += 1) {
    s.sim.price("NSE", "SBIN", 803); // past the chase line for two readings
    s.row.f.last = 803;
    await s.step(2);
    s.sim.price("NSE", "SBIN", 800);
    s.row.f.last = 800;
    s.later(50000);
    await s.step(3);
  }
  assert.deepEqual([s.told.length, s.sniper.shots({ days: 1 }).length], [1, 1]);
  assert.match(s.view().rows[0].missing, /already offered/);
  const { Sniper } = require("../sniper");
  const o = s.sniper;
  const again = new Sniper({ core: o.core, scanner: o.scanner, chat: o.chat, trading: o.trading, market: o.market, docs: o.docs, tell: (a) => s.told.push(a), now: o.now, isTradingDay: o.isTradingDay });
  for (let i = 0; i < 3; i += 1) {
    await again.read();
    s.later(2000);
  }
  assert.deepEqual([s.told.length, again.shots({ days: 1 }).length], [1, 1]);
});
