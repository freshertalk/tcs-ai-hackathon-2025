"use strict";
// The exit coach keeps a word for a while after it rises (no flicker). 7 Dec 2026: while it is KEPT and nothing argues for it any
// more, it says why it rose and when, instead of borrowing a reason to stay ("EXIT NOW — … Holding near its best", seen in the
// simulator after a break-even stop was hit and the price came back). The decision itself is unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { coach } = require("../trading/exitcoach");

const D = "2026-11-13"; // a Friday
const at = (hhmm, sec = 0) => Date.parse(`${D}T${hhmm}:00+05:30`) + sec * 1000;
const flat = (until) => {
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
  assert.match(hit.headline, /The break-even at ₹100\.05 is hit\./);
  memory = hit.memory;
  assert.equal(memory.why, "The break-even at ₹100.05 is hit.");

  // twenty seconds later the price is back near its best: the word is kept, and says why
  const back = coach(POS, bars, { last: 100.5 }, { now: at("10:07", 0), memory });
  assert.equal(back.word, "EXIT NOW", "the decision is unchanged: kept for three minutes");
  assert.equal(back.reasons.exit.length, 0);
  assert.ok(back.reasons.hold.some((r) => /Holding near its best/.test(r)), "the reasons to stay are still listed as reasons to stay");
  assert.doesNotMatch(back.headline, /Holding near its best/);
  assert.match(back.headline, /^EXIT NOW — about ₹100\.50\. Since 10:06: The break-even at ₹100\.05 was hit\. The word eases after a calm three minutes\.$/);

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
