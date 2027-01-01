"use strict";
// 28 Dec 2026: a trade is judged only on what happened while it was open.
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
const { barsSince, stopFill } = require("../market/since");
const { excursion } = require("../trading/journal");
const { settle } = require("../trading/exitlevels");
const { outcome } = require("../market/daypicks");

const T = Date.parse("2026-12-28T10:00:00+05:30");
const bar = (/** @type {number} */ m, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: T + m * 60000, o, h, l, c, v: 100 });
// it ran to 110 and fell to 90 in the entry's minute BEFORE the entry at 10:00:40, and did it again in the exit's minute AFTER the exit
const BARS = [bar(-1, 100, 101, 99, 100), bar(0, 100, 110, 90, 100), bar(1, 100, 103, 99, 102), bar(2, 102, 104, 101, 103), bar(3, 103, 120, 80, 100)];

test("the entry's minute gives only its close, the exit's minute only its open and the exit", () => {
  const xs = barsSince(BARS, T + 40000, { to: T + 3 * 60000 + 10000, exit: 102.5 });
  assert.deepEqual(xs.map((b) => [b.h, b.l]), [[100, 100], [103, 99], [104, 101], [103, 102.5]]);
  assert.deepEqual(barsSince(BARS, T).map((b) => b.h), [110, 103, 104, 120], "an entry at the minute itself lived the whole of it");
  assert.deepEqual(barsSince(BARS, T + 5000, { to: T + 20000, exit: 100.5 }).map((b) => [b.h, b.l]), [[100.5, 100.5]], "in and out inside one minute: only the exit is known");
  assert.equal(stopFill(/** @type {any} */ ({ o: 95 }), 98, true), 95, "a price that jumped past the stop fills at the open");
  assert.equal(stopFill(/** @type {any} */ ({ o: 99 }), 98, true), 98);
  assert.equal(stopFill(/** @type {any} */ ({ o: 105 }), 102, false), 105);
});

test("the Journal's best and worst, the AI's levels and a day pick are not judged on another trade's minute", () => {
  const e = must(excursion({ side: "long", entryAt: T + 40000, exitAt: T + 3 * 60000 + 10000, entryAvg: 100, exitAvg: 102.5, qty: 10, pnl: 25 }, BARS));
  assert.equal(e.mfe, 40, "4 a share on 10, not 20");
  assert.equal(e.mae, -10);
  const set = { at: T + 40000, targets: [{ n: 1, level: 103.5, status: "open" }], stop: { price: 95, status: "open" } };
  assert.equal(settle(/** @type {any} */ (set), /** @type {any} */ ({ side: "long" }), BARS.slice(0, 4)).t1, "reached", "the fall to 90 was before the levels were set");
  const o = outcome(BARS.slice(0, 4), { side: 1, entry: 100, stop: 95, target: 103.5, at: T + 40000 }, { len: 60000 });
  assert.equal(o.result, "target");
  const gap = outcome([bar(1, 90, 91, 89, 90)], { side: 1, entry: 100, stop: 95, target: 105, at: T + 40000 }, { len: 60000 });
  assert.equal(gap.exit, 90, "filled where it opened, not at the stop it jumped");
});

test("28 Dec 2026: no AI prompt gives the square-off time of before 7 December; a kept skills file is read with today's", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { Playbook, SEED } = require("../ai/playbook");
  const dir = path.join(__dirname, "..", "ai");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "playbook.js")) assert.ok(!/3:12 PM/.test(fs.readFileSync(path.join(dir, f), "utf8")), f);
  assert.match(SEED, /\(3:25 PM in every stock\)/);
  const kept = "- Mine: out by 3:12 PM.\n- Be flat before the broker's auto square-off (3:12 PM in a stock with a closing auction — every stock with futures and options; 3:25 PM in any other).\n";
  assert.equal(new Playbook({ docs: /** @type {any} */ ({ read: () => kept }) }).read(), "- Mine: out by 3:12 PM.\n- Be flat before the broker's auto square-off (3:25 PM in every stock).\n");
});
