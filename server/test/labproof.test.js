"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const LP = require("../market/labproof");
const { rng } = require("../market/bench");

const dates = Array.from({ length: 100 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
/** Days on which a set-up traded `n` times with an average of `mean(i)` and some noise. */
function record(sets, { per = 6, seed = 5, noise = 0.6 } = {}) {
  const rnd = rng(seed);
  const trades = [];
  for (const [key, mean] of Object.entries(sets)) {
    const [id, side] = key.split(":");
    dates.forEach((date, i) => {
      const common = (rnd() - 0.5) * noise; // the day moves all of its trades together
      for (let k = 0; k < per; k += 1) trades.push({ id, side, date, R: mean(i) + common + (rnd() - 0.5) * noise, grossR: mean(i) + 0.1 });
    });
  }
  const sums = LP.addTrades({}, trades);
  return { days: Object.fromEntries(dates.map((d) => [d, { s: 50, k: sums[d] || {} }])), choice: null, answer: null };
}

test("the earlier sessions choose, the later ones answer: what paid only when it was chosen is not proven", () => {
  const p = LP.decide(record({ "good:long": () => 0.3, "bad:long": () => -0.3, "luck:long": (i) => (i < 60 ? 0.4 : -0.02), "turned:short": (i) => (i < 60 ? -0.3 : 0.3) }));
  assert.equal(p.choice.cut, dates[60]);
  assert.deepEqual(Object.fromEntries(Object.entries(p.choice.claims).map(([k, c]) => [k, c.claim])), { "good:long": "pays", "bad:long": "loses", "luck:long": "pays", "turned:short": "loses" });
  assert.deepEqual(Object.fromEntries(Object.entries(p.answer.rows).map(([k, r]) => [k, r.proof])), { "good:long": "proven", "bad:long": "losing", "luck:long": "not proven", "turned:short": "not proven" });
  assert.equal(p.answer.sessions, 40);
  assert.match(LP.words(p.answer.rows["good:long"]), /^has paid here: \+0\.\d+R a trade after costs, \d+% won \(240 trades, 40 later sessions\)$/);
  assert.match(LP.words(p.answer.rows["luck:long"]), /^not proven: /);
  assert.match(LP.words(undefined), /not yet measured/);
});

test("without any edge almost nothing passes, however many set-ups are tried", () => {
  let called = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const p = LP.decide(record(Object.fromEntries(Array.from({ length: 28 }, (_, k) => [`s${k}:long`, () => 0])), { per: 4, seed }));
    called += Object.values(p.answer.rows).filter((r) => r.proof !== "not proven").length;
  }
  assert.ok(called <= 4, `${called} of 1,120 set-ups without an edge were called proven`);
});

test("whole sessions are counted: a hundred trades of one day are one observation", () => {
  const one = { [dates[0]]: { s: 1, k: { "a:long": [100, 100, 100, 100] } } };
  assert.deepEqual([LP.figures(one, "a:long").days, LP.figures(one, "a:long").t], [1, null]);
  const few = record({ "a:long": () => 0.2 }, { per: 1 });
  const many = record({ "a:long": () => 0.2 }, { per: 50 });
  assert.ok(LP.figures(many.days, "a:long").t < LP.figures(few.days, "a:long").t * 2, "fifty times the trades on the same days is not seven times the certainty");
});

test("looked at once: the split stays, a new look waits for 20 sessions and counts as another round of tries", () => {
  const all = record({ "good:long": () => 0.3, "bad:long": () => -0.3 });
  const until = (n, p = {}) => ({ ...p, days: Object.fromEntries(Object.entries(all.days).slice(0, n)) });
  assert.equal(LP.decide(until(49)).choice, undefined, "too few sessions to split");
  const first = LP.decide(until(50));
  assert.deepEqual([first.choice.cut, first.answer.look, first.answer.sessions, first.answer.tries], [dates[30], 1, 20, 2]);
  const later = LP.decide(until(69, first));
  assert.equal(later.answer, first.answer, "nineteen sessions on: the same answer");
  const second = LP.decide(until(70, first));
  assert.equal(second.choice, first.choice);
  assert.deepEqual([second.answer.look, second.answer.sessions, second.answer.tries], [2, 40, 4]);
});
