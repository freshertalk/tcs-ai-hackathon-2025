"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { barTimer } = require("../heal");

test("a clock lined up with the bars: every 30 seconds, and once as soon as the work after a bar is due", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: Date.parse("2026-12-07T10:29:17+05:30") });
  /**
   * @type {string[]}
   */
  const ran = [];
  const timer = barTimer(() => ran.push(new Date(Date.now() + 19800000).toISOString().slice(11, 19)), 10000);
  for (let i = 0; i < 6 * 60; i += 1) t.mock.timers.tick(1000);
  clearInterval(timer);
  // the first round after each bar's end starts within two seconds of being due, whatever second the server started in
  for (const bar of ["10:30", "10:35"]) {
    const first = ran.find((x) => x >= `${bar}:10`);
    assert.ok(first && first <= `${bar}:12`, `${bar}: ${first}`);
  }
  const s = ran.map((x) => x.split(":").reduce((/** @type {number} */ a, /** @type {any} */ b) => a * 60 + Number(b), 0));
  for (let i = 1; i < s.length; i += 1) assert.ok(s[i] - s[i - 1] <= 32, "never quieter than the old clock");
  const n = ran.length;
  for (let i = 0; i < 60; i += 1) t.mock.timers.tick(1000);
  assert.equal(ran.length, n, "stopped");
});

test("the stocks a person opened last are forecast first; a background round does not count as opening one", async () => {
  const { Horizon } = require("../horizon");
  let now = Date.parse("2026-12-07T10:00:00+05:30");
  const h = Object.create(Horizon.prototype);
  Object.assign(h, { market: { watchlist: () => ["TCS", "INFY"] }, now: () => now, _opened: new Map(), _last: new Map(), _compute: async () => ({}) });
  await h.inputs("SBIN");
  now += 60000;
  await h.inputs("INFY");
  now += 60000;
  await h.inputs("WIPRO", { background: true });
  assert.deepEqual(h._watch(), ["INFY", "SBIN", "TCS"]);
  now += 3 * 3600000;
  await h.inputs("SBIN", { background: true });
  assert.deepEqual(h._watch(), ["TCS", "INFY"], "let go three hours after the last look");
});
