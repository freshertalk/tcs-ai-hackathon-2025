"use strict";
// One clear picture of a stock (server/market/picture.js): the sentence for each moment of the day, both sides' plans, the odds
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
const { pictureOf, withOptions } = require("../market/picture");
const { BUILT_IN } = require("../market/callproof");
const { bootDay } = require("../perf/day");

const next = { long: { entry: 805.65, stop: 798.75 }, short: { entry: 801.5, stop: 808.4 }, forSession: "today" };
const dayOf = (x = {}) => ({
  available: true, state: "wait", plan: null, reach: 0.022, marketAdj: 9, session: { entries: true }, triggers: { long: 805.65, short: 801.5, rangeSet: true },
  movement: { last: 803, vsVwapPct: 0.4, orSet: true, orHigh: 805.6, orLow: 801.57, volumePace: 1.1, dayHigh: 806, dayLow: 801.57 }, ...x,
});
const frames = [{ name: "Weekly", dir: "up" }, { name: "Daily", dir: "down" }, { name: "Intraday (5 min)", dir: null }];

test("no call: both sides wait at their triggers, each with how often it is reached, its stop on the losing side and two targets", () => {
  const p = pictureOf({ day: /** @type {any} */ (dayOf()), next, frames: /** @type {any} */ (frames), last: 803, ladder: [{ label: "R1", price: 808, kind: "pivot" }, { label: "Last price", price: 803, kind: "price" }] });
  assert.match(p.say, /^Of 6 readings 3 point up and 1 down\. No trade now: the next one is a buy above ₹805\.65 or a sell below ₹801\.50/);
  assert.equal(must(p.buy).state, "waits");
  assert.ok(must(must(p.buy).chance) > 50 && must(must(p.sell).chance) > must(must(p.buy).chance), "the nearer trigger is reached more often");
  assert.ok(must(p.buy).stop < must(p.buy).entry && must(p.sell).stop > must(p.sell).entry);
  assert.ok(must(p.buy).targets[0].price > must(p.buy).entry && must(p.buy).targets[1].price > must(p.buy).targets[0].price && must(p.sell).targets[1].price < must(p.sell).targets[0].price);
  assert.ok(must(must(p.buy).targets[0].first) > must(must(p.buy).targets[1].first), "the farther target is reached less often");
  assert.ok(must(p.likely).low < 803 && must(p.likely).high > 806);
  assert.ok(must(p.ladder[0].chance) > 0 && must(p.ladder[0].chance) < 100 && p.ladder[1].chance === undefined);
});

test("in play, run past, too late, before 9:30 and after the close: each says what it is", () => {
  const plan = { side: "long", entry: 809.11, stop: 801.05, entryNote: "at the current price", targets: [{ label: "1", price: 823.35 }, { label: "2", price: 830.45 }] };
  const on = pictureOf({ day: /** @type {any} */ (dayOf({ state: "long", plan })), next, last: 809.11 });
  assert.ok(must(on.buy).state === "in play" && must(on.buy).entry === 809.11 && must(on.buy).chance === null);
  // 30 Dec 2026: the record decides the words. The built-in record loses after charges, so it says watch; a proven one says "in play"
  assert.match(on.say, /The buy side has triggered near ₹809\.11\. Watch only: such calls have lost money after charges\. Wrong below ₹801\.05\.$/);
  assert.ok(must(must(on.buy).targets[0].first) > 0, "how often each target comes first is said beside it, once");
  assert.deepEqual(must(on.buy).targets.map((t) => t.price), [823.35, 830.45], "the call's own targets, not worked out again");
  assert.deepEqual([on.trust.proof, on.trust.act], ["losing", false]);
  const sure = pictureOf({ day: /** @type {any} */ (dayOf({ state: "long", plan })), next, last: 809.11, trust: { ...BUILT_IN, net: 0.08, t: 3.4 } });
  assert.match(sure.say, /The buy is in play near ₹809\.11: wrong below ₹801\.05\./);
  assert.equal(must(pictureOf({ day: /** @type {any} */ (dayOf()), next, last: 809 }).buy).state, "past", "past the trigger without the call: not a buy");
  const wait = pictureOf({ day: /** @type {any} */ (dayOf({ state: "wait-long", plan: { side: "long", entry: 800, stop: 796, entryNote: "on a pullback" } })), next, last: 803 });
  assert.match(wait.say, /Wait: buy at ₹800\.00 on a pullback, reached about \d+ times in 100/);
  // after 2:45 PM: no entry is offered, so no entry price is drawn; the likely range and the levels stay
  const late = pictureOf({ day: /** @type {any} */ (dayOf({ session: { entries: false, phase: "late", squareOffClock: "3:25 PM" } })), next, last: 803, ladder: [{ label: "R1", price: 808, kind: "pivot" }] });
  assert.match(late.say, /No new intraday trade now: after 2:45 PM .* squares off at 3:25 PM\. If you hold a position, keep to its stop\./);
  assert.ok(late.buy === null && late.sell === null && late.likely && must(late.ladder[0].chance) >= 0);
  const sq = pictureOf({ day: /** @type {any} */ (dayOf({ session: { entries: false, phase: "squareoff", squareOffClock: "3:12 PM" } })), next, last: 803 });
  assert.match(sq.say, /closing intraday positions from 3:12 PM\. Be flat\./);
  assert.ok(sq.buy === null && sq.sell === null);
  // the morning of a trading day: the session ahead is today's
  const ahead = { ...next, forSession: "the next session" };
  assert.match(pictureOf({ day: /** @type {any} */ ({ available: false, session: { phase: "preopen" } }), next: ahead, last: 803, opensToday: true }).say, /^The market opens at 9:15 AM\. From the last session's high and low: a buy above ₹805\.65 or a sell below ₹801\.50\. Today's own prices are set at 9:30 AM; no entry before then\.$/);
  assert.match(pictureOf({ day: /** @type {any} */ ({ available: false, session: { phase: "closed" } }), next: ahead, last: 803 }).say, /^Market closed\. From the last session's high and low: .* The next session sets its own prices at 9:30 AM\.$/);
  const forming = pictureOf({ day: /** @type {any} */ (dayOf({ session: { entries: false }, triggers: { rangeSet: false } })), next, last: 803 });
  assert.match(forming.say, /opening range is set at 9:30 AM/);
  assert.ok(forming.buy === null && forming.sell === null, "two prices that still move are not drawn");
  const shut = pictureOf({ day: /** @type {any} */ ({ available: false }), next, last: 803, ladder: [{ label: "R1", price: 808, kind: "pivot" }] });
  assert.ok(shut.buy === null && shut.sell === null && shut.likely === null && shut.ladder[0].chance === undefined);
  assert.match(shut.say, /The session is over/);
  const eve = pictureOf({ day: null, next: { ...next, forSession: "the next session" }, last: 803 });
  assert.match(eve.say, /^Market closed\. From the last session's high and low: a buy above ₹805\.65/);
  assert.equal(must(eve.buy).targets[0].first, null, "no odds without a live reading");
  assert.equal(pictureOf().say, "The session is over. The next one sets new prices from 9:30 AM.");
});

test("the market is open and there is no live reading: it never says closed, and gives no prices to trade on", () => {
  for (const [phase, says] of [["opening", /just opened/], ["morning", /No live reading right now/]]) {
    const p = pictureOf({ day: /** @type {any} */ ({ available: false, session: { phase: phase } }), next: { ...next, forSession: "the next session" }, last: 803, trading: true });
    assert.match(p.say, /** @type {RegExp} */ (says));
    assert.doesNotMatch(p.say, /closed|next session/i);
    assert.ok(p.buy === null && p.sell === null && p.likely === null);
  }
  assert.match(pictureOf({ day: /** @type {any} */ (dayOf()), next, last: 803, trading: true }).say, /readings|All/, "with a live reading nothing changes");
});

const chain = { available: true, future: { changePct: 0.8, oiChange: 1200, buildup: "long build-up" }, support: { strike: 800 }, resistance: { strike: 820 }, pcr: 0.92 };
test("open interest joins the picture as facts and the ladder as two levels in their place; without a chain nothing changes", () => {
  const p = pictureOf({ day: /** @type {any} */ (dayOf()), next, last: 803, ladder: [{ label: "R2", price: 825, kind: "pivot" }, { label: "Last price", price: 803, kind: "price" }] });
  const v = { last: 803, day: dayOf(), ladder: p.ladder, picture: p };
  const w = withOptions(/** @type {any} */ (v), /** @type {any} */ (chain));
  assert.deepEqual(must(w.ladder).map((r) => r.label), ["R2", "Most calls open", "Last price", "Most puts open"]);
  assert.ok(must(w.ladder)[3].chance > must(w.ladder)[1].chance);
  assert.deepEqual(must(w.picture).signs.slice(-2).map((s) => [s.name, s.dir]), [["Futures", null], ["Options", null]]);
  assert.match(must(must(w.picture).signs.at(-1)).text, /most puts at ₹800, most calls at ₹820, put-call ratio 0\.92/);
  assert.equal(must(w.picture).say, v.picture.say, "a fact, not a vote");
  assert.equal(withOptions(/** @type {any} */ (v), /** @type {any} */ ({ available: false })), v);
  assert.equal(v.ladder.length, 2, "the verdict itself is not changed");
});

test("the Desk's verdict never waits for the chain, asks for it at most every two minutes, and drops an old one", async () => {
  const d = await bootDay();
  try {
    d.setTime("10:30");
    let asks = 0;
    d.made.market.optionChain = async () => ((asks += 1), { ...chain, at: new Date(d.clock.t).toISOString() });
    const get = async () => (await d.req("GET", "/api/admin/market/verdict/SBIN", { cookie: d.admin })).json;
    const has = (/** @type {any} */ v) => v.picture.signs.some((/** @type {any} */ s) => s.name === "Futures");
    assert.ok(!has(await get()));
    assert.ok(has(await get()));
    assert.equal(asks, 1);
    d.made.market.optionChain = async () => ((asks += 1), Promise.reject(new Error("down")));
    d.setTime("10:40");
    assert.ok(!has(await get()), "ten minutes old: not shown as now's");
    assert.equal(asks, 2);
  } finally {
    await d.close();
  }
});

test("on the made-up day the Desk's verdict carries it, and its prices are the trade plan's", async () => {
  const d = await bootDay();
  try {
    d.setTime("10:30");
    const get = async (/** @type {string} */ u) => (await d.req("GET", `/api/admin/market/${u}`, { cookie: d.admin })).json;
    const [v, core] = [await get("verdict/SBIN"), await get("core/SBIN")];
    assert.equal(v.picture.buy.state, "in play");
    assert.ok(Math.abs(v.picture.buy.stop - core.plan.stop) < 0.06 && Math.abs(v.picture.buy.targets[0].price - core.plan.target) < 0.11);
    assert.ok(Math.abs(v.picture.buy.targets[0].first - core.odds.target) <= 1, "one set of odds on one screen");
    assert.ok(v.ladder.filter((/** @type {any} */ r) => r.kind !== "price").every((/** @type {any} */ r) => Number.isInteger(r.chance)));
  } finally {
    await d.close();
  }
});
