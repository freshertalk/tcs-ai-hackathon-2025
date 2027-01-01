"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { tickPipe } = require("../market/tickpipe");

// a clock and queues moved by hand
function rig(gapMs = 100) {
  let t = 1000;
  /**
   * @type {any[]}
   */
  let soon = [];
  /**
   * @type {any[]}
   */
  let timers = [];
  /**
   * @type {any}
   */
  const out = [];
  const pipe = tickPipe((list) => out.push({ t, list }), {
    gapMs,
    now: () => t,
    soon: (/** @type {any} */ fn) => soon.push(fn),
    later: (/** @type {any} */ fn, /** @type {number} */ ms) => {
      const x = { fn, at: t + ms };
      timers.push(x);
      return x;
    },
    unlater: (/** @type {any} */ x) => (timers = timers.filter((y) => y !== x)),
  });
  const turn = () => {
    const l = soon;
    soon = [];
    l.forEach((f) => f());
  };
  const to = (/** @type {number} */ at) => {
    for (;;) {
      const x = timers.filter((y) => y.at <= at).sort((a, b) => a.at - b.at)[0];
      if (!x) break;
      timers = timers.filter((y) => y !== x);
      t = x.at;
      x.fn();
    }
    t = at;
  };
  return { pipe, out, turn, to, timers: () => timers.length };
}

test("a price after a quiet moment leaves at once, and one packet's prices share one write", () => {
  const r = rig();
  r.pipe.push("TCS", { last: 1 });
  r.pipe.push("INFY", { last: 2 });
  r.turn();
  assert.deepEqual(r.out, [{ t: 1000, list: [{ s: "TCS", last: 1 }, { s: "INFY", last: 2 }] }]);
  r.to(2000);
  assert.equal(r.out.length, 1, "nothing is sent twice");
});

test("a fast symbol is held to one message per gap, newest price last, without delaying the others", () => {
  const r = rig();
  r.pipe.push("TCS", { last: 1 });
  r.turn();
  for (const [at, last] of [[1020, 2], [1040, 3], [1060, 4]]) {
    r.to(at);
    r.pipe.push("TCS", { last });
    if (at === 1040) r.pipe.push("SBIN", { last: 9 });
    r.turn();
  }
  r.to(1500);
  assert.deepEqual(r.out.map((/** @type {any} */ o) => [o.t, o.list.map((/** @type {any} */ x) => `${x.s}:${x.last}`).join()]), [[1000, "TCS:1"], [1040, "SBIN:9"], [1100, "TCS:4"]]);
});

test("a closed stream sends nothing more and leaves no timer behind", () => {
  const r = rig();
  r.pipe.push("TCS", { last: 1 });
  r.turn();
  r.pipe.push("TCS", { last: 2 });
  r.turn();
  assert.equal(r.timers(), 1);
  r.pipe.push("TCS", { last: 3 });
  r.pipe.close();
  r.turn();
  r.to(3000);
  assert.equal(r.timers(), 0);
  assert.equal(r.out.length, 1);
});
