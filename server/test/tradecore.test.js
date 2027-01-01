"use strict";
// The trading core: the grade, the plan, the gate's extras, settling a call, the review and self-demotion (market/tradecore.js),
// and the service that builds the card, records each graded call once, settles it and never sends an order (tradecore.js).
// No network: the market is a stand-in with a scripted live call and 1-minute bars.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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

const T = require("../market/tradecore");
const SU = require("../market/setups");
const { TradeCore, COLLECTION, costOf } = require("../tradecore");
const { FileDocs, COLLECTIONS } = require("../docs");

const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00Z`) - IST;
const DAY = "2026-12-28"; // a Monday

/* ------------------------------------------------------------------------------------------------ the grade */
test("the grade: no confirmation is never graded; hard rules give no trade with the reason", () => {
  const wait = T.gradeOf(/** @type {any} */ ({ state: "wait-long", detail: "Wait for a 5-minute close above ₹512." }));
  assert.equal(wait.grade, "none");
  assert.equal(wait.action, "wait");
  assert.match(wait.headline, /5-minute close/);
  assert.equal(T.gradeOf(/** @type {any} */ ({ state: "no-trade" })).action, "stand-aside");
  assert.match(T.gradeOf(/** @type {any} */ ({ state: "long", min: 14 * 60 + 50 })).headline, /2:45 PM/);
  assert.match(T.gradeOf(/** @type {any} */ ({ state: "short", event: { level: "block", text: "Results today: no new trade around it." } })).headline, /Results today/);
  assert.match(T.gradeOf(/** @type {any} */ ({ state: "long", gate: { allowed: false, reasons: [{ level: "block", text: "The risk guard has locked the day." }] } })).headline, /locked the day/);
  assert.match(T.gradeOf(/** @type {any} */ ({ state: "long", rr: 0.8 })).headline, /less than it costs/);
});

test("the grade: A is kept for a proven set-up; caps only ever lower a grade", () => {
  const facts = { state: "long", tide: 40, withDaily: true, volumePace: 1.6, rangeUsedPct: 40, rr: 2.1, spreadR: 0.02, min: 10 * 60 + 5, minsToSquareOff: 300 };
  const proven = T.gradeOf(/** @type {any} */ ({ ...facts, setup: { id: "orb", name: "Opening-range breakout", proof: "proven" } }));
  assert.equal(proven.grade, "A");
  assert.equal(proven.action, "enter");
  const unproven = T.gradeOf(/** @type {any} */ ({ ...facts, setup: { id: "orb", name: "Opening-range breakout", proof: "not proven" } }));
  assert.equal(unproven.grade, "B");
  assert.match(unproven.caps[0], /proven set-up/);
  const bare = T.gradeOf(/** @type {any} */ ({ ...facts, setup: null }));
  assert.equal(bare.grade, "B", "a level break alone can reach B, never A");
  // the AI can lower, never raise
  assert.equal(T.gradeOf(/** @type {any} */ ({ ...facts, setup: { id: "orb", name: "ORB", proof: "proven" }, ai: { action: "avoid", why: "results in an hour" } })).grade, "C");
  assert.equal(T.gradeOf(/** @type {any} */ ({ ...facts, setup: { id: "orb", name: "ORB", proof: "proven" }, ai: { action: "wait", why: "thin" } })).grade, "B");
  const weak = T.gradeOf(/** @type {any} */ ({ state: "short", tide: 40, withDaily: false, volumePace: 0.5, rangeUsedPct: 95, rr: 1.1, spreadR: 0.2, min: 12 * 60 }));
  assert.equal(weak.grade, "C");
  assert.equal(T.gradeOf(/** @type {any} */ ({ ...weak, state: "short", tide: 40, ai: { action: "take", why: "strong" } })).grade, "C", "a 'take' from the AI does not lift a weak call");
  // a stale price, a wide spread, an event and a late hour each cap at C
  for (const extra of [{ quoteAgeSec: 60 }, { spreadR: 0.3 }, { event: { level: "caution", text: "In the F&O ban." } }, { minsToSquareOff: 30 }]) {
    assert.equal(T.gradeOf(/** @type {any} */ ({ ...facts, setup: { id: "orb", name: "ORB", proof: "proven" }, ...extra })).grade, "C", JSON.stringify(extra));
  }
  // the same facts mirrored give the same grade on the short side
  const short = T.gradeOf(/** @type {any} */ ({ ...facts, state: "short", tide: -40, setup: { id: "orb", name: "ORB", proof: "proven" } }));
  assert.equal(short.grade, "A");
  assert.match(short.headline, /^Short/);
});

/* ------------------------------------------------------------------------------------------- plan and money */
test("the plan: the set-up's own levels when it fired on the call's side, else the live call's with its first target leading", () => {
  const day = { state: "long", plan: { entry: 500, stop: 496, targets: [{ label: "1", price: 508 }, { label: "2", price: 512 }] } };
  const live = must(T.planOf({ day: /** @type {any} */ (day) }));
  assert.equal(live.source, "live call");
  assert.equal(live.entry, 500, "the entry is the plan's own price, a limit: a price that has run past it is not chased");
  assert.equal(live.target, 508);
  assert.equal(live.protectAt, 504);
  assert.equal(live.rr, 2);
  const su = must(T.planOf({ day: /** @type {any} */ (day), setup: /** @type {any} */ ({ id: "orb", side: "long", entry: 500.2, stop: 497.2, target: 504.7 }) }));
  assert.equal(su.source, "set-up");
  assert.equal(su.stop, 497.2);
  assert.equal(su.rr, 1.5);
  assert.equal(must(T.planOf({ day: /** @type {any} */ (day), setup: /** @type {any} */ ({ id: "orb", side: "short", entry: 1, stop: 2, target: 0.5 }) })).source, "live call", "a set-up on the other side is not used");
  assert.equal(T.planOf({ day: /** @type {any} */ ({ state: "wait" }) }), null);
  const short = must(T.planOf({ day: /** @type {any} */ ({ state: "short", plan: { entry: 500, entryNote: "on a bounce", stop: 504, targets: [{ label: "1", price: 492 }, { label: "2", price: 488 }] } }) }));
  assert.equal(short.entry, 500);
  assert.equal(short.entryNote, "on a bounce");
  assert.equal(short.target, 492);
  const m = must(T.money(/** @type {NonNullable<typeof short>} */ (short), 100, costOf));
  assert.equal(m.riskRs, 400);
  assert.ok(m.charges > 0 && m.atTarget < 800 && m.atStop < -400, "charges are taken off the win and added to the loss");
  assert.ok(/** @type {NonNullable<typeof m.rrAfterCosts>} */ (m.rrAfterCosts) < short.rr);
});

test("the gate's extras: the clock, the order room and the loss room can only refuse or reduce", () => {
  const plan = { side: "long", entry: 500, stop: 495, target: 510, riskPerShare: 5 };
  const ok = { allowed: true, qty: 100, reasons: [{ level: "ok", text: "Inside every limit." }] };
  assert.equal(T.gateExtras({ gate: /** @type {any} */ (ok), plan: /** @type {any} */ (plan), min: 10 * 60 }).qty, 100);
  assert.equal(T.gateExtras({ gate: /** @type {any} */ (ok), plan: /** @type {any} */ (plan), min: 14 * 60 + 45 }).allowed, false);
  assert.equal(T.gateExtras({ gate: /** @type {any} */ (ok), plan: /** @type {any} */ (plan), standing: /** @type {any} */ ({ room: { orders: 0 } }), min: 600 }).allowed, false);
  const cut = T.gateExtras({ gate: /** @type {any} */ (ok), plan: /** @type {any} */ (plan), standing: /** @type {any} */ ({ room: { loss: 260, orders: 5 } }), min: 600 });
  assert.equal(cut.qty, 52);
  assert.equal(cut.riskRs, 260);
  assert.ok(cut.reasons.some((r) => r.level === "cut"));
  assert.equal(T.gateExtras({ gate: /** @type {any} */ (ok), plan: /** @type {any} */ (plan), standing: /** @type {any} */ ({ room: { loss: 4 } }), min: 600 }).allowed, false);
  const refused = { allowed: false, qty: 0, reasons: [{ level: "block", text: "No capital." }] };
  assert.equal(T.gateExtras({ gate: /** @type {any} */ (refused), plan: /** @type {any} */ (plan), min: 600 }).allowed, false, "a refusal is never undone");
});

/* ---------------------------------------------------------------------------------------- settle and review */
test("settling: the stop wins a minute that touches both; an open call exits at the square-off; R is after costs", () => {
  const call = { side: "long", entry: 500, stop: 495, target: 510, riskPerShare: 5, at: 1000 };
  const bar = (/** @type {number} */ t, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t, o, h, l, c });
  assert.equal(T.settle(/** @type {any} */ (call), [bar(1000, 500, 502, 499, 501)]), null, "still open");
  const both = must(T.settle(/** @type {any} */ (call), [bar(1000, 500, 511, 494, 500)]));
  assert.equal(both.how, "stop");
  // the entry is a limit: a price that never comes back to it is a missed call, not a win
  assert.equal(T.settle(/** @type {any} */ (call), [bar(1000, 503, 512, 501, 511)]), null);
  const missed = must(T.settle(/** @type {any} */ (call), [bar(1000, 503, 512, 501, 511)], { done: true }));
  assert.equal(missed.how, "missed");
  assert.equal(missed.r, null);
  assert.equal(T.settle(/** @type {any} */ (call), [bar(1000, 500, 511, 499, 510)]), null, "the target is not counted in the minute of the fill");
  assert.ok(/** @type {NonNullable<typeof both.r>} */ (both.r) < -1, "a full stop costs more than 1R once charges are counted");
  const win = must(T.settle(/** @type {any} */ (call), [bar(1000, 500, 503, 499, 502), bar(1060, 502, 510.5, 501, 510)], { cost: costOf }));
  assert.equal(win.how, "target");
  assert.ok(/** @type {NonNullable<typeof win.r>} */ (win.r) > 1.8 && /** @type {NonNullable<typeof win.r>} */ (win.r) < 2);
  assert.ok(/** @type {NonNullable<typeof win.mfeR>} */ (win.mfeR) >= 2 && /** @type {NonNullable<typeof win.maeR>} */ (win.maeR) < 1);
  const time = must(T.settle(/** @type {any} */ (call), [bar(1000, 500, 503, 499, 502), bar(1060, 502, 504, 501, 503)], { done: true }));
  assert.equal(time.how, "time");
  assert.equal(time.price, 502.9, "a market order at the close pays the slippage (30 Dec 2026)");
  const short = must(T.settle(/** @type {any} */ ({ side: "short", entry: 500, stop: 505, target: 490, riskPerShare: 5, at: 0 }), [bar(60, 500, 501, 498, 499), bar(120, 499, 499.5, 489, 490)]));
  assert.equal(short.how, "target");
  assert.equal(T.settle(/** @type {any} */ (call), [bar(10, 500, 520, 480, 500)]), null, "bars before the call are not read");
});

test("the review: expectancy by grade, set-up, side and time; a losing set-up demotes itself and is dropped from the core", () => {
  const mk = (/** @type {number} */ i, /** @type {string} */ setup, /** @type {number} */ r, grade = "B", side = "long", bucket = "open", date = `2026-10-${String((i % 20) + 1).padStart(2, "0")}`) => ({ id: `c${i}`, date, at: i, symbol: "X", side, setup, grade, bucket, outcome: { how: r > 0 ? "target" : "stop", r } });
  /** @type {any[]} */
  const calls = [];
  for (let i = 0; i < 24; i += 1) calls.push(mk(i, "vwap-fade", -1.05, "C", "short", "midday"));
  for (let i = 24; i < 64; i += 1) calls.push(mk(i, "orb", i % 5 === 0 ? -1.05 : 0.9 + (i % 3) * 0.3, "A", "long", "open"));
  calls.push({ id: "open", date: DAY, at: 99, symbol: "X", side: "long", setup: "orb", grade: "A", bucket: "open", outcome: null });
  const rv = T.review(calls, { names: SU.NAMES });
  assert.equal(rv.settled, 64);
  assert.equal(rv.open, 1);
  assert.deepEqual(rv.demoted, ["vwap-fade"]);
  const orb = must(rv.bySetup.find((s) => s.id === "orb"));
  assert.equal(orb.proof, "proven");
  assert.ok(/** @type {NonNullable<typeof orb.avgR>} */ (orb.avgR) > 0.5);
  assert.equal(rv.byGrade[0].id, "A");
  assert.equal(rv.gradesWork, "yes");
  const near = T.review(Array.from({ length: 24 }, (_, i) => mk(i, "orb", i % 2 ? 1 : -1 + (i < 12 ? 0.1 : 0), i < 12 ? "A" : "C")));
  assert.equal(near.gradesWork, "unknown", "twelve calls each, a hair apart, prove nothing");
  assert.match(near.gradesNote, /Not proven yet/);
  assert.ok(must(must(rv.bySide.find((s) => s.id === "short")).avgR) < 0);
  assert.ok(rv.byTime.find((s) => s.id === "midday"));
  // the core: the bench has not run; the record proves ORB and drops the fade
  const core = T.chooseCore({ names: SU.NAMES, bench: [], record: rv.record, recent: rv.recent });
  assert.ok(core.length <= T.MAX_CORE);
  assert.equal(must(core[0]).id, "orb");
  assert.equal(must(core[0]).proof, "proven");
  assert.ok(!core.some((c) => must(c).id === "vwap-fade"));
  assert.ok(/** @type {{ dropped: { id: string }[] }} */ (/** @type {unknown} */ (core)).dropped.some((d) => d.id === "vwap-fade"));
  // 28 Dec 2026: the same forty results on one day are one day, not a proof; and it says what is missing
  const oneDay = must(T.review(calls.map((c) => ({ ...c, date: DAY })), { names: SU.NAMES }).bySetup.find((s) => s.id === "orb"));
  assert.equal(oneDay.proof, "not proven");
  assert.match(oneDay.why, /over 1 session so far; 20 sessions are needed/);
  // twenty sessions, but good and bad days in turn: the calls look sure one by one, the sessions do not
  const swing = Array.from({ length: 120 }, (_, i) => mk(i, "orb", Math.floor(i / 6) % 2 ? 1.5 : -0.95, "A", "long", "open", `2026-10-${String(Math.floor(i / 6) + 1).padStart(2, "0")}`));
  assert.ok(must(T.stats(swing.map((c) => c.outcome.r)).t) > 2, "the old rule was satisfied");
  assert.equal(T.review(swing, { names: SU.NAMES }).bySetup[0].proof, "not proven");
});

test("the core six: a set-up that passes the bench takes a place, one that loses money is never in it, the rest are not proven", () => {
  const bench = [
    { id: "setup:gap-go", verdict: "passes the bench", avgR: 0.21, n: 400, strict: { pass: true } },
    { id: "setup:squeeze-break", verdict: "passes the bench", avgR: 0.3, n: 300, strict: { pass: false } },
    { id: "setup:orb", verdict: "loses money", avgR: -0.12, n: 900 },
    { id: "setups", verdict: "not proven", avgR: 0, n: 5000 },
  ];
  const core = T.chooseCore({ names: SU.NAMES, bench });
  assert.equal(core.length, 6);
  assert.equal(must(core[0]).id, "gap-go");
  assert.equal(must(core[0]).proof, "proven");
  assert.ok(!core.some((c) => must(c).id === "orb"), "a set-up the bench says loses money is out");
  assert.ok(!core.some((c) => must(c).id === "squeeze-break" && must(c).proof === "proven"), "a pass that does not survive the correction for luck is not proof");
  assert.ok(core.slice(1).every((c) => must(c).proof === "not proven"));
  const none = T.chooseCore({ names: SU.NAMES, bench: [] });
  assert.deepEqual(none.map((c) => must(c).id), T.DEFAULT_CORE);
  assert.ok(none.every((c) => must(c).proof === "not proven" && must(c).what));
});

/* ------------------------------------------------------------------------------------------------ the service */
function stand(/** @type {any} */ { state = "long", last = 500.4, setups = [], capital = 500000, tradingOn = false, funds = 300000, room = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "core-"));
  const docs = new FileDocs(dir);
  const clock = { t: at(DAY, "10:05") };
  /**
   * @type {string[]}
   */
  /** @type {any[]} */
  const orders = [];
  const world = { state, last, bars: /** @type {any[]} */ ([]) };
  const market = {
    mode: () => "kite",
    watchlist: () => ["SBIN", "INFY"],
    /**
     * @param {any} symbol
     */
    async verdict(symbol) {
      const day = {
        available: true,
        state: world.state,
        side: world.state === "long" ? "long" : world.state === "short" ? "short" : "none",
        detail: "Long only above ₹500.",
        withDaily: "with",
        session: { minutesToSquareOff: 320, squareOffClock: "3:25 PM", minutesToCutoff: 280 },
        plan: world.state === "long" ? { entry: 500, stop: 496, targets: [{ label: "1", price: 508 }, { label: "2", price: 512 }] } : null,
        movement: { last: world.last, volumePace: 1.5, rangeUsedPct: 45, quoteAgeSec: 1 },
      };
      return { symbol, available: true, last: world.last, day };
    },
    async context() {
      return { available: true, tide: { score: 30 } };
    },
    flowSnapshot: () => ({ spreadPct: 0.02 }),
    async minuteBarsBetween() {
      return world.bars;
    },
  };
  const trading = {
    async positions() {
      return { net: [] };
    },
    async riskStatus() {
      return { locked: false, room: room || { loss: null, orders: null, open: null }, dayPnl: 0 };
    },
    async funds() {
      return { equity: { net: funds } };
    },
    status: () => ({ enabled: tradingOn }),
    place: () => orders.push("place"),
    modify: () => orders.push("modify"),
    cancel: () => orders.push("cancel"),
  };
  const core = new TradeCore({
    market: /** @type {any} */ (market),
    scanner: /** @type {any} */ ({ detail: () => (({ setups })) }),
    bench: /** @type {any} */ ({ view: () => (({ rows: [] })) }),
    settings: () => ({ capital, riskPct: 0.5 }),
    guardian: /** @type {any} */ ({ settings: () => ({ mode: "paper" }) }),
    docs,
    now: () => clock.t,
    log: /** @type {any} */ ({ error() {} }),
  });
  return { core, docs, clock, world, trading, orders, dir };
}

test("the card: a graded, sized plan with a ready ticket; recorded once; nothing is ever sent", async () => {
  assert.ok(COLLECTIONS.includes(COLLECTION), "the calls are a kept collection");
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 };
  const s = stand({ setups: [orb, { id: "gap-go", name: SU.NAMES["gap-go"], side: "long", entry: 500, stop: 498, target: 503 }] });
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(c.available, true);
  assert.equal(c.grade, "B", "ORB is not proven here, so the best grade is B");
  assert.equal(must(c.setup).id, "orb");
  assert.equal(must(c.setup).proof, "not proven");
  assert.match(/** @type {NonNullable<typeof c.setupsNote>} */ (c.setupsNote), /Gap and go also fired/);
  assert.equal(must(c.plan).source, "set-up");
  assert.equal(must(c.plan).stop, 497.2);
  // size: 0.5% of ₹5 lakh = ₹2,500 of risk over ₹3 a share (the entry is the set-up's own, a limit at 500.20)
  // …but a position is never more than 25% of capital: ₹1.25 lakh at ₹500.20 is 249 shares, and the gate says so
  assert.equal(Math.floor(2500 / must(c.plan).riskPerShare), 833);
  assert.equal(must(c.size).qty, 249);
  assert.ok(must(c.gate).reasons.some((r) => r.level === "cut" && /25% of capital/.test(r.text)));
  assert.equal(must(c.size).capitalFrom, "settings");
  assert.ok(must(c.size).riskRs <= 2500 && must(c.size).charges > 0);
  assert.deepEqual({ side: must(c.ticket).side, product: must(c.ticket).product, type: must(c.ticket).type, quantity: must(c.ticket).quantity, price: must(c.ticket).price }, { side: "BUY", product: "MIS", type: "LIMIT", quantity: must(c.size).qty, price: must(c.plan).entry });
  assert.equal(must(c.ticket).plan.stop, 497.2);
  assert.equal(must(c.ticket).plan.source, "core");
  assert.equal(must(c.management).guardian, "paper");
  assert.equal(must(c.management).tradingOn, false);
  assert.equal(must(c.core).length, 6);
  // recorded once, however often the Desk asks
  await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  s.clock.t += 5000;
  await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(s.docs.items(COLLECTION).length, 1);
  const rec = s.docs.items(COLLECTION)[0];
  assert.equal(rec.id, `${DAY}|SBIN|long|orb`);
  assert.equal(rec.bucket, "morning");
  assert.equal(rec.took, false);
  // the press: on paper, with its size
  const took = s.core.opened(rec.id, "me@example.test", { paper: true, qty: must(c.size).qty });
  assert.equal(took.took, true);
  assert.equal(took.paper, true);
  assert.throws(() => s.core.opened("nope"), /no longer there/);
  assert.deepEqual(s.orders, [], "the core never places, changes or cancels an order");
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the card: the margin is Zerodha's own figure, read in the background and never an order; it never holds the card up", async () => {
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 };
  const s = stand({ setups: [orb] });
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const asked = [];
  let fail = false;
  /** @type {any} */ (s.trading).preview = async (/** @type {any} */ order) => {
    asked.push(order);
    if (fail) throw new Error("Zerodha's margin calculator did not answer");
    return { margin: 24910.5, available: 500000, leverage: 5, enough: true };
  };
  const first = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(first.margin, /** @type {typeof first.margin} */ (null), "the first card does not wait for the calculator");
  await new Promise((r) => setImmediate(r));
  const rev = s.core.fingerprint();
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.deepEqual(c.margin, { required: 24910.5, available: 500000, leverage: 5, enough: true });
  // asked once for this size: the plan's own order, as a preview (nothing sent, nothing reserved)
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], { symbol: "SBIN", exchange: "NSE", side: "BUY", product: "MIS", type: "LIMIT", quantity: must(c.size).qty, price: must(c.plan).entry, refPrice: must(c.plan).entry });
  for (let i = 0; i < 5; i += 1) await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(asked.length, 1, "kept five minutes");
  assert.equal(s.core.fingerprint(), rev, "and nothing changes while it is kept");
  // not enough margin is said, never hidden
  s.clock.t += 5 * 60000 + 1000;
  /** @type {any} */ (s.trading).preview = async (/** @type {any} */ order) => {
    asked.push(order);
    return { margin: 24910.5, available: 9000, leverage: 5, enough: false };
  };
  await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  await new Promise((r) => setImmediate(r));
  const poor = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(/** @type {{ enough: boolean, available: number }} */ (/** @type {unknown} */ (must(poor.margin))).enough, false);
  assert.equal(/** @type {{ enough: boolean, available: number }} */ (/** @type {unknown} */ (must(poor.margin))).available, 9000);
  // a calculator that does not answer: the last figure stays, it is not asked again for a minute, and the card still comes
  fail = true;
  /** @type {any} */ (s.trading).preview = async () => {
    asked.push("failed");
    throw new Error("down");
  };
  s.clock.t += 5 * 60000 + 1000;
  const n = asked.length;
  const still = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(still.available, true);
  await new Promise((r) => setImmediate(r));
  await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(asked.length, n + 1, "one try, then a minute's rest");
  // without an account there is no margin and nothing is asked
  const none = await s.core.card("SBIN", { trading: null });
  assert.equal(none.margin, null);
  assert.deepEqual(s.orders, [], "the core never places, changes or cancels an order");
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the card: without capital the person's funds size it; without an account there is a plan and no size; a wait is not recorded", async () => {
  const s = stand({ capital: 0 });
  const mine = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(must(mine.size).capitalFrom, "account");
  assert.equal(must(mine.size).capital, 300000);
  const anon = await s.core.card("INFY", {});
  assert.equal(anon.size, null);
  assert.equal(anon.ticket, null);
  assert.equal(must(anon.gate).allowed, null);
  assert.match(must(anon.gate).reasons[0].text, /Zerodha account/);
  assert.ok(anon.plan, "the plan and the grade are still shown");
  s.world.state = "wait-long";
  s.clock.t += 6000;
  const wait = await s.core.card("HDFCBANK", { trading: /** @type {any} */ (s.trading) });
  assert.equal(wait.grade, "none");
  assert.equal(wait.action, "wait");
  assert.equal(wait.ticket, null);
  assert.ok(!s.docs.items(COLLECTION).some((r) => r.symbol === "HDFCBANK"));
  await assert.rejects(() => s.core.card("bad symbol!"), /valid symbol/);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the card: the day's loss room cuts the size, and a locked day refuses", async () => {
  const s = stand({ room: { loss: 400, orders: 3, open: 2 } });
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(must(c.size).qty, Math.floor(400 / must(c.plan).riskPerShare));
  assert.ok(must(c.gate).reasons.some((r) => r.level === "cut" && /daily loss limit/.test(r.text)));
  s.trading.riskStatus = async () => /** @type {any} */ (({ locked: true, lock: { reason: "the daily loss limit" }, room: { loss: 0 } }));
  s.clock.t += 20000;
  const locked = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading), record: false });
  assert.equal(locked.grade, "none");
  assert.match(locked.headline, /locked the day/);
  assert.equal(locked.ticket, null);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the clock: the sweep records the followed stocks, calls are settled on 1-minute bars, and the board shows the record", async () => {
  const s = stand();
  s.clock.t = at(DAY, "10:06");
  await s.core.tickOnce();
  const recs = s.docs.items(COLLECTION);
  assert.deepEqual(recs.map((r) => r.symbol).sort(), ["INFY", "SBIN"]);
  assert.ok(recs.every((r) => r.source === "sweep" && r.setup === null && r.grade !== "none"));
  // five minutes later: the target is touched
  s.clock.t = at(DAY, "10:12");
  s.world.bars = [{ t: at(DAY, "10:07"), o: 500.4, h: 501, l: 499.8, c: 500.9 }, { t: at(DAY, "10:10"), o: 500.9, h: 508.2, l: 500.5, c: 508 }];
  // (the 10:07 bar trades at the entry, 500: the call is filled there; the 10:10 bar reaches the 2R target)
  await s.core.tickOnce();
  const done = s.docs.items(COLLECTION);
  assert.ok(done.every((r) => r.outcome && r.outcome.how === "target" && r.outcome.r > 1));
  const b = s.core.board();
  assert.equal(b.today.length, 2);
  assert.equal(b.review.settled, 2);
  assert.equal(b.review.bySetup[0].id, "level");
  assert.equal(b.core.length, 6);
  assert.match(b.review.rule, /not a promise/);
  // a second engine on the same records reads them back (a restart)
  const again = new TradeCore({ market: /** @type {any} */ ({}), docs: new FileDocs(s.dir), now: () => s.clock.t });
  assert.equal(again.review().settled, 2);
  // outside the entry window nothing new is recorded
  s.world.state = "long";
  s.clock.t = at(DAY, "14:50");
  s.core._sweepAt = 0;
  s.core.market.watchlist = () => ["TCS"];
  await s.core.tickOnce();
  assert.ok(!s.docs.items(COLLECTION).some((r) => r.symbol === "TCS"));
  assert.deepEqual(s.orders, []);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("the plan's prices stand on the stock's own price step (Zerodha's tick size), 5 paise when it is not known", () => {
  const day = { state: "long", plan: { entry: 3301.23, stop: 3288.77, targets: [{ price: 3326.16 }, { price: 3340 }] } };
  const five = must(T.planOf({ day: /** @type {any} */ (day) }));
  assert.deepEqual([five.entry, five.stop, five.target, five.tickSize], [3301.25, 3288.75, 3326.15, 0.05]);
  const ten = must(T.planOf({ day: /** @type {any} */ (day), tickSize: 0.1 }));
  assert.deepEqual([ten.entry, ten.stop, ten.target, ten.protectAt, ten.tickSize], [3301.2, 3288.8, 3326.2, 3313.6, 0.1]);
  const paisa = must(T.planOf({ day: /** @type {any} */ ({ state: "short", plan: { entry: 101.237, stop: 101.912, targets: [{ price: 99.884 }, { price: 98.9 }] } }), tickSize: 0.01 }));
  assert.deepEqual([paisa.entry, paisa.stop, paisa.target], [101.24, 101.91, 99.88]);
  // a step that is not a number falls back, never NaN
  assert.equal(must(T.planOf({ day: /** @type {any} */ (day), tickSize: NaN })).entry, 3301.25);
});

test("a short-lived set-up's time limit: the plan carries it, and the record closes the call when it runs out", () => {
  const day = { state: "long" };
  const plan = must(T.planOf({ day: /** @type {any} */ (day), setup: /** @type {any} */ ({ side: "long", entry: 500, stop: 495, target: 507.5, hold: 6 }) }));
  assert.equal(plan.holdMin, 30);
  assert.equal(must(T.planOf({ day: /** @type {any} */ (day), setup: /** @type {any} */ ({ side: "long", entry: 500, stop: 495, target: 507.5 }) })).holdMin, null);
  const t0 = Date.parse("2026-12-28T10:15:00+05:30");
  const m = (/** @type {number} */ k, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: t0 + k * 60000, o, h, l, c });
  const call = { at: t0, side: "long", entry: 500, stop: 495, target: 507.5, riskPerShare: 5, holdMin: 30 };
  const quiet = Array.from({ length: 40 }, (_, k) => m(k, 500.5, 501, 499.8, 500.6 + k * 0.01));
  const out = must(T.settle(/** @type {any} */ (call), quiet));
  assert.equal(out.how, "time");
  assert.equal(out.at, t0 + 29 * 60000, "the minute bar that ends half an hour after the fill");
  assert.ok(/** @type {NonNullable<typeof out.grossR>} */ (out.grossR) > 0 && /** @type {NonNullable<typeof out.grossR>} */ (out.grossR) < 0.3);
  // the stop and the target still come first
  assert.equal(must(T.settle(/** @type {any} */ (call), [m(0, 500.5, 501, 499.8, 500.6), m(1, 500.6, 508, 500.4, 507.8)])).how, "target");
  assert.equal(must(T.settle(/** @type {any} */ (call), [m(0, 500.5, 501, 499.8, 500.6), m(1, 500.6, 500.7, 494.5, 495.2)])).how, "stop");
  // without a limit the same quiet tape is still open
  assert.equal(T.settle(/** @type {any} */ ({ ...call, holdMin: null }), quiet), null);
});

test("the edge-to-cost floor and the order book's short life (from research on NSE)", () => {
  const facts = { state: "long", setup: { id: "orb", name: "Opening-range breakout", proof: "proven" }, tide: 40, withDaily: true, volumePace: 1.5, rangeUsedPct: 40, rr: 2, spreadR: 0.03, chaseR: 0.1, min: 615 };
  const base = T.gradeOf(/** @type {any} */ (facts));
  assert.equal(base.grade, "A");
  // charges of a quarter of the risk: no trade, said plainly
  const thin = T.gradeOf(/** @type {any} */ ({ ...facts, costR: 0.3 }));
  assert.equal(thin.grade, "none");
  assert.match(thin.headline || /** @type {{ reason?: string }} */ (thin).reason || JSON.stringify(thin), /charges alone are 30% of what this trade risks/);
  assert.equal(T.gradeOf(/** @type {any} */ ({ ...facts, costR: 0.1 })).grade, "A", "ordinary charges change nothing");
  // a fresh book reading is one small check; a stale one is not counted at all
  const names = (/** @type {any} */ g) => g.checks.map((/** @type {any} */ c) => c.id);
  assert.ok(names(T.gradeOf(/** @type {any} */ ({ ...facts, book: { pressure: 55, ageSec: 5 } }))).includes("book"));
  assert.ok(!names(T.gradeOf(/** @type {any} */ ({ ...facts, book: { pressure: 55, ageSec: 120 } }))).includes("book"));
  const against = T.gradeOf(/** @type {any} */ ({ ...facts, book: { pressure: -60, ageSec: 5 } }));
  assert.match(must(against.checks.find((c) => c.id === "book")).text, /pressing the other way/);
  assert.ok(against.score < T.gradeOf(/** @type {any} */ ({ ...facts, book: { pressure: 60, ageSec: 5 } })).score);
});

test("28 Dec 2026 (audit R2, R3): another person's card is never sized with the owner's capital, and the board keeps the owner's trades out", async () => {
  const s = stand({ setups: [{ id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 }] });
  const own = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(must(own.size).capitalFrom, "settings");
  const guest = await s.core.card("SBIN", { trading: null, owner: false });
  assert.equal(guest.size, null);
  assert.ok(!JSON.stringify(guest).includes(String(must(own.size).capital)), "the owner's capital is nowhere on it");
  s.core.opened(/** @type {NonNullable<typeof own.callId>} */ (own.callId), "owner@x.in", { qty: 12 });
  assert.equal(s.core.board().today[0].took, true);
  const seen = s.core.board({ owner: false }).today[0];
  assert.deepEqual([seen.took, seen.qty, seen.paper], [undefined, undefined, undefined]);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("28 Dec 2026: a set-up measured as losing does not come back as an unnamed call with an order ready", async () => {
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 };
  const s = stand({ setups: [orb] });
  s.core.bench = /** @type {any} */ ({ view: () => (({ rows: [{ id: "setup:orb", verdict: "loses money", avgR: -0.42, n: 900 }] })) });
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(c.grade, "none");
  assert.equal(c.action, "stand-aside");
  assert.equal(c.ticket, null, "no order is prepared");
  assert.match(c.headline, /Opening-range breakout has lost money here.*-0\.42R each after costs/);
  assert.equal(/** @type {{ id: string }} */ (/** @type {unknown} */ (must(c.losing))).id, "orb");
  assert.equal(must(c.plan).stop, 497.2, "its own levels, as they were measured");
  // it is still followed, so that a set-up that recovers can return; the desk's grades and lists leave it out
  const rec = s.docs.items(COLLECTION);
  assert.equal(rec.length, 1);
  assert.deepEqual([rec[0].setup, rec[0].grade, rec[0].proof], ["orb", "none", "losing"]);
  assert.equal(s.core.board({}).today.length, 0);
  const done = { ...rec[0], outcome: { how: "target", r: 1.4 } };
  const rv = T.review([done], { names: SU.NAMES });
  assert.equal(rv.settled, 0);
  assert.equal(rv.byGrade.length, 0);
  assert.equal(rv.record.orb.n, 1);
});

test("28 Dec 2026: bare level breaks that have lost lately are refused too; a trusted set-up beside a losing one still counts", async () => {
  const s = stand();
  for (let i = 0; i < 20; i += 1) s.core._save(/** @type {any} */ ({ id: `x${i}`, date: DAY, at: i, symbol: "TCS", side: "long", setup: null, grade: "B", bucket: "open", outcome: { how: "stop", r: -1.1 } }));
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(c.grade, "none");
  assert.match(c.headline, /level break with no set-up behind it has lost money here/i);
  const two = stand({ setups: [{ id: "gap-go", name: SU.NAMES["gap-go"], side: "long", entry: 500, stop: 497, target: 505 }, { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 }] });
  two.core.bench = /** @type {any} */ ({ view: () => (({ rows: [{ id: "setup:gap-go", verdict: "loses money", avgR: -0.2, n: 90 }] })) });
  assert.equal(must((await two.core.card("SBIN", { trading: /** @type {any} */ (two.trading) })).setup).id, "orb");
});

test("30 Dec 2026: a card taken after the day's first call of its kind has ended is kept as a call of its own, at its own prices", async () => {
  const s = stand();
  const c1 = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  const id = `${DAY}|SBIN|long|level`;
  assert.equal(c1.callId, id);
  // the first call (entry 500, stop 496) ends at its target; it was never taken
  s.clock.t = at(DAY, "10:12");
  s.world.bars = [{ t: at(DAY, "10:07"), o: 500.4, h: 501, l: 499.8, c: 500.9 }, { t: at(DAY, "10:10"), o: 500.9, h: 508.2, l: 500.5, c: 508 }];
  await s.core.tickOnce();
  const first = s.docs.items(COLLECTION).find((r) => r.id === id);
  assert.equal(first.outcome.how, "target");
  assert.equal(first.took, false);
  // an hour later the same kind of call stands again, the price now at 512: the card carries the same id
  s.clock.t = at(DAY, "11:15");
  s.world.last = 512.3;
  s.world.bars = [];
  const c2 = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(c2.callId, id);
  const took = s.core.opened(c2.callId, "me@example.test", { qty: 10 });
  // it used to mark the 10:05 call (ended, at ₹500) as taken; now the trade being taken is kept as its own call
  assert.equal(took.id, `${id}|2`);
  assert.deepEqual([took.took, took.again, took.entry, took.stop, took.outcome], [true, true, must(c2.plan).entry, must(c2.plan).stop, null]);
  assert.equal(took.at, at(DAY, "11:15"));
  assert.equal(s.docs.items(COLLECTION).find((r) => r.id === id).took, false, "the first call is not marked as acted on");
  // pressing again is the same call, not a third one
  assert.equal(s.core.opened(c2.callId, "me@example.test", { qty: 10 }).id, `${id}|2`);
  assert.equal(s.docs.items(COLLECTION).filter((r) => r.symbol === "SBIN").length, 2);
  // it is followed to its own outcome, counted among the calls acted on, and the kind's record stays one call a day
  s.clock.t = at(DAY, "11:30");
  s.world.bars = [{ t: at(DAY, "11:16"), o: 512.3, h: 512.6, l: took.entry - 0.1, c: 512 }, { t: at(DAY, "11:20"), o: 512, h: 512.2, l: took.stop - 1, c: took.stop - 0.5 }];
  await s.core.tickOnce();
  const second = s.docs.items(COLLECTION).find((r) => r.id === `${id}|2`);
  assert.equal(second.outcome.how, "stop");
  const rv = s.core.review();
  assert.equal(rv.taken.n, 1);
  assert.ok(/** @type {NonNullable<typeof rv.taken.avgR>} */ (rv.taken.avgR) < 0, "the loss that was taken is the one counted");
  const level = must(rv.bySetup.find((x) => x.id === "level"));
  assert.equal(level.n, s.docs.items(COLLECTION).filter((r) => !r.again && r.outcome && Number.isFinite(r.outcome.r)).length, "the kind's record holds the first calls only");
  // an open first call taken twice is still one call (as before)
  const t2 = stand();
  const o1 = await t2.core.card("SBIN", { trading: /** @type {any} */ (t2.trading) });
  t2.core.opened(/** @type {NonNullable<typeof o1.callId>} */ (o1.callId), "me@example.test", { qty: 5 });
  assert.equal(t2.core.opened(/** @type {NonNullable<typeof o1.callId>} */ (o1.callId), "me@example.test", { qty: 5 }).id, id);
  fs.rmSync(s.dir, { recursive: true, force: true });
  fs.rmSync(t2.dir, { recursive: true, force: true });
});

test("30 Dec 2026: a stock on NSE's surveillance list is no day trade, and the card says which list", async () => {
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 };
  const s = stand({ setups: [orb] });
  s.core.setup = /** @type {any} */ ({ forStock: () => (({ surveillance: { list: "ASM", stage: "II", text: "On NSE's surveillance list ASM (stage II): higher margin, and mostly no intraday (MIS) at the broker.", since: null } })) });
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.equal(c.grade, "none");
  assert.match(c.headline, /surveillance list ASM/);
  assert.equal(c.ticket, null);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("31 Dec 2026: a proven set-up makes the plan alone while the live call takes no side; an unproven one still waits", async () => {
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 509.2 };
  const core = (/** @type {string} */ proof) => () => Object.assign([{ id: "orb", name: SU.NAMES.orb, what: "", why: "", proof, avgR: 0.2 }], { dropped: [], level: null });
  const s = stand({ state: "wait", setups: [orb] });
  s.core.core = /** @type {any} */ (core("proven"));
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.deepEqual([c.alone, c.side, c.plan && c.plan.entry, c.plan && c.plan.stop, c.action], [true, "long", 500.2, 497.2, "enter"]);
  assert.notEqual(c.grade, "none");
  assert.equal(c.state, "wait", "the live call itself is still said as it is");

  const u = stand({ state: "wait", setups: [orb] });
  u.core.core = /** @type {any} */ (core("not proven"));
  const w = await u.core.card("SBIN", { trading: /** @type {any} */ (u.trading) });
  assert.deepEqual([w.grade, w.plan, Boolean(w.alone)], ["none", null, false]);

  // the live call on the other side stands against it: no plan is made from the set-up
  const o = stand({ state: "short", setups: [orb] });
  o.core.core = /** @type {any} */ (core("proven"));
  const x = await o.core.card("SBIN", { trading: /** @type {any} */ (o.trading) });
  assert.equal(Boolean(x.alone), false);
  assert.ok(!x.plan || x.plan.side === "short");
  for (const y of [s, u, o]) fs.rmSync(y.dir, { recursive: true, force: true });
});

test("31 Dec 2026: a stock off Zerodha's intraday list is no day trade either", async () => {
  const orb = { id: "orb", name: SU.NAMES.orb, side: "long", entry: 500.2, stop: 497.2, target: 504.7 };
  const s = stand({ setups: [orb] });
  s.core.setup = /** @type {any} */ ({ forStock: () => (({ surveillance: null, barred: { text: "Not on Zerodha's list of stocks for intraday (MIS) today: an intraday order in it would be refused." } })) });
  const c = await s.core.card("SBIN", { trading: /** @type {any} */ (s.trading) });
  assert.deepEqual([c.grade, c.ticket], ["none", null]);
  assert.match(c.headline, /Zerodha's list/);
  fs.rmSync(s.dir, { recursive: true, force: true });
});
