"use strict";
// The exit coach keeps a word for a while after it rises (no flicker). 7 Dec 2026: while it is KEPT and nothing argues for it any
// more, it says why it rose and when, instead of borrowing a reason to stay ("EXIT NOW — … Holding near its best", seen in the
// simulator after a break-even stop was hit and the price came back). The decision itself is unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { coach } = require("../trading/exitcoach");

const D = "2026-11-13"; // a Friday
const at = (/** @type {string} */ hhmm, sec = 0) => Date.parse(`${D}T${hhmm}:00+05:30`) + sec * 1000;
const flat = (/** @type {string} */ until) => {
  const out = [];
  for (let t = at("09:15"); t <= at(until); t += 60000) out.push({ t, o: 100, h: 100, l: 100, c: 100, v: 1000 });
  return out;
};
const POS = { symbol: "SBIN", side: "long", qty: 100, avg: 100, entryAt: at("10:00"), product: "MIS" };

test("a kept EXIT NOW says why it rose and when; it never borrows a reason to stay; it eases after three calm minutes", () => {
  const bars = flat("10:05");
  let memory = coach(POS, bars, { last: 100.6 }, { now: at("10:06", 30) }).memory; // up 0.6%: the break-even stop arms
  const hit = coach(POS, bars, { last: 100 }, { now: at("10:06", 40), memory });
  assert.equal(hit.word, "EXIT NOW");
  assert.equal(hit.hard, true);
  assert.match(hit.headline, /The break-even at ₹100\.15 is hit\./);
  memory = hit.memory;
  assert.equal(memory.why, "The break-even at ₹100.15 is hit.");

  // twenty seconds later the price is back near its best: the word is kept, and says why
  const back = coach(POS, bars, { last: 100.5 }, { now: at("10:07", 0), memory });
  assert.equal(back.word, "EXIT NOW", "the decision is unchanged: kept for three minutes");
  assert.equal(back.reasons.exit.length, 0);
  assert.ok(back.reasons.hold.some((r) => /Holding near its best/.test(r)), "the reasons to stay are still listed as reasons to stay");
  assert.doesNotMatch(back.headline, /Holding near its best/);
  assert.match(back.headline, /^EXIT NOW — about ₹100\.50\. Since 10:06: The break-even at ₹100\.15 was hit\. The word eases after a calm three minutes\.$/);

  // three calm minutes on, it steps down by itself, exactly as before
  const later = coach(POS, bars, { last: 100.5 }, { now: at("10:10", 0), memory: back.memory });
  assert.equal(later.word, "HOLD");
  assert.doesNotMatch(later.headline, /Since 10:06/);
});

test("a word with reasons of its own still leads with them, and a fresh reason replaces the remembered one", () => {
  const bars = flat("10:05");
  let memory = coach(POS, bars, { last: 100.6 }, { now: at("10:06", 30) }).memory;
  memory = coach(POS, bars, { last: 100 }, { now: at("10:06", 40), memory }).memory;
  const again = coach(POS, bars, { last: 99.9 }, { now: at("10:06", 50), memory }); // still below the stop: a reason of its own
  assert.equal(again.word, "EXIT NOW");
  assert.match(again.headline, /is hit\./);
  assert.doesNotMatch(again.headline, /^EXIT NOW — about ₹[\d.]+\. Since/);
});

test("28 Dec 2026: what the entry minute did BEFORE the entry is not a gain given back; the break-even stop covers this order's charges", () => {
  const T = Date.parse("2026-12-28T05:00:00Z");
  /**
   * @type {{ t: number; o: number; h: number; l: number; c: number; v: number; }[]}
   */
  const bars = [];
  for (let i = 20; i > 0; i -= 1) bars.push({ t: T - i * 60000, o: 1000, h: 1001, l: 999, c: 1000, v: 1000 });
  bars.push({ t: T, o: 1000, h: 1009, l: 999, c: 1003, v: 5000 }); // it ran to 1,009 first, and came back
  const at = (/** @type {string} */ side, /** @type {number} */ avg, /** @type {number} */ last, more = /** @type {any[]} */ ([]), qty = 50) => coach({ symbol: "X", side, qty, avg, entryAt: T + 45000, product: "MIS" }, [...bars, ...more], { last, bid: last, ask: last }, { now: T + 70000 + more.length * 60000 });
  const long = at("long", 1003, 1003.1);
  assert.notEqual(long.state, "exit-now", long.headline);
  assert.equal(long.metrics.peak.price, 1003.1);
  assert.notEqual(at("short", 1003, 1002.9).state, "exit-now");
  // the next minute is wholly after the entry: its high counts, and the stop is at break-even AFTER charges
  const up = at("long", 1003, 1006, [{ t: T + 60000, o: 1003, h: 1008, l: 1003, c: 1006, v: 1000 }]);
  assert.equal(up.metrics.peak.price, 1008);
  const { money } = require("../trading/exitguard-rules");
  const pos = { side: "long", qty: 50, avg: 1003, exchange: "NSE", product: "MIS" };
  assert.ok(money(pos, up.stop).net > 0, `leaving at ${up.stop} is not a loss after charges`);
  assert.ok(money(pos, 1003.6).net < 0, "the old flat 0.06% was");
});

test("31 Dec 2026: the stop the owner named with the entry is the coach's first stop, nearer or wider than its own", () => {
  const bars = flat("10:05");
  // without one: the coach's own first stop, half a percent from the entry
  const own = coach(POS, bars, { last: 99.9 }, { now: at("10:06", 30) });
  assert.deepEqual([own.stop, own.stopKind], [99.5, "first stop"]);
  // a wider stop of the owner's (₹99 rests at the exchange): the coach no longer says EXIT NOW at ₹99.45, where nothing has fired
  const wide = coach(POS, bars, { last: 99.9 }, { now: at("10:06", 30), ownStop: 99 });
  assert.deepEqual([wide.stop, wide.stopKind, wide.hard, wide.word], [99, "your stop", false, "HOLD"]);
  const lower = coach(POS, bars, { last: 99.45 }, { now: at("10:06", 30), ownStop: 99 });
  assert.deepEqual([lower.hard, lower.word], [false, "TIGHTEN"], "advice to move the stop up, not a stop that is hit");
  assert.equal(coach(POS, bars, { last: 99.45 }, { now: at("10:06", 30) }).hard, true, "it was EXIT NOW before");
  const hit = coach(POS, bars, { last: 98.95 }, { now: at("10:06", 40), ownStop: 99, memory: wide.memory });
  assert.equal(hit.word, "EXIT NOW");
  assert.match(hit.headline, /Your stop at ₹99\.00 is hit\./);
  // a nearer one: EXIT NOW where the owner's order fires, not 30 paise later
  const near = coach(POS, bars, { last: 99.75 }, { now: at("10:06", 30), ownStop: 99.8 });
  assert.deepEqual([near.stop, near.stopKind, near.hard], [99.8, "your stop", true]);
  // the coach's own guess from a look before the stop was known gives way to it
  const late = coach(POS, bars, { last: 99.9 }, { now: at("10:06", 50), ownStop: 99, memory: own.memory });
  assert.deepEqual([late.stop, late.stopKind], [99, "your stop"]);
  // once the trade has paid, break-even and the trail move it towards the price exactly as before
  const paid = coach(POS, bars, { last: 100.6 }, { now: at("10:07", 0), ownStop: 99 });
  assert.equal(paid.stopKind, "break-even");
  assert.ok(paid.stop > 100);
  // a "stop" on the winning side of the entry, or one for a short, is not a stop for this long
  assert.equal(coach(POS, bars, { last: 99.9 }, { now: at("10:06", 30), ownStop: 100.4 }).stopKind, "first stop");
});
