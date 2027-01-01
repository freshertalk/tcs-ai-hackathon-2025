"use strict";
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
const { trustBoard } = require("../market/trustboard");

const bench = () => ({
  rows: [
    { id: "setups", name: "Set-ups, all together", n: 900, sessions: 60, avgR: -0.1, t: -5 },
    { id: "setup:orb", name: "Set-up: Opening-range breakout", n: 300, sessions: 60, avgR: -0.1, t: -5 },
    { id: "setup:gap-go", name: "Set-up: Gap and go", n: 111, sessions: 66, avgR: 0.24, t: 1.7 },
  ],
  forecasts: { rows: [{ id: "best:15", judged: 27, sessions: 24, hitPct: 63, netPct: 0.3, netT: 7 }, { id: "open", judged: 214, sessions: 30, hitPct: 64, netPct: -0.03, netT: -0.8 }, { id: "consensus:5", judged: 300, sessions: 30, netPct: 1, netT: 9 }] },
});
const all = {
  call: () => ({ calls: 4265, sessions: 28, net: -0.11, t: -2.4 }),
  bench,
  daypicks: () => ({ longs: { n: 232, days: 17, avgR: -0.219, t: -1.7 }, shorts: { n: 108, days: 17, avgR: 0.233, t: 2.05 } }),
  ten: () => ({ fill: { calls: 8793, dates: 270, netPct: -0.024, t: -0.47 } }),
  autopilot: () => ({ overall: { n: 72, sessions: 24, net: -0.146, t: -0.95 } }),
};

test("one line an engine with its result after charges, the losing ones last, and plain words when nothing is proven", () => {
  const t = trustBoard(all);
  const by = Object.fromEntries(t.rows.map((r) => [r.id, r]));
  assert.equal(by.call.proof, "losing");
  assert.equal(by["day:shorts"].proof, "not proven"); // 17 sessions: too few, whatever they made
  assert.equal(by["best:15"].proof, "not proven"); // 27 judged calls are no record, at any t
  assert.equal(by["best:15"].note, "too few to judge"); // and their hit rate is not shown as if it were one
  assert.equal(must(t.rows.filter((r) => r.proof === "not proven").pop()).id, "best:15"); // nor do they stand above a real record
  assert.equal(by.open.note, "right 64% of the time");
  assert.equal(by.setups.note, "none of the 2 proven on its own");
  assert.equal(by["consensus:5"], undefined); // not a figure anybody sees on its own
  const order = t.rows.map((r) => r.proof);
  assert.deepEqual(order, [...order].sort((a, b) => Number(a === "losing") - Number(b === "losing")));
  assert.equal(t.proven, 0);
  assert.match(t.text, /^Nothing here is proven to make money after charges yet, and \d of 8 have lost\. .*do not enter on it alone\.$/);
});

test("a proven engine stands first and is named; a proven set-up gets a line of its own", () => {
  const t = trustBoard({ ...all, bench: () => ({ rows: [{ id: "setups", name: "x", n: 9, sessions: 60, avgR: -0.1, t: -5 }, { id: "setup:gap-go", name: "Set-up: Gap and go", n: 300, sessions: 66, avgR: 0.24, t: 3.4 }] }) });
  assert.equal(t.rows[0].name, "Set-up: Gap and go");
  assert.equal(t.rows[0].proof, "proven");
  assert.match(t.text, /^Proven after charges: Set-up: Gap and go\. /);
});

test("a record that cannot be read leaves its line out; none at all says so", () => {
  const t = trustBoard({ ...all, call: () => { throw new Error("no"); }, autopilot: () => null });
  assert.ok(!t.rows.some((r) => r.id === "call" || r.id === "autopilot"));
  assert.deepEqual(trustBoard({}), { rows: [], proven: 0, of: 0, text: "No record has been read yet.", rule: t.rule });
});
