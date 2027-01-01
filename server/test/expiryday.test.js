"use strict";
// The monthly expiry: which day it is, and that the 99% range and the chance of a touch widen on it and on no other day.
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../market/expiryday");
const W = require("../market/wall");
const { surely } = require("./helpers/surely");

test("the day: last Tuesday, Thursday before September 2025, moved back over holidays, also in a year not listed yet", () => {
  assert.deepEqual(["2025-08", "2026-10", "2026-11", "2026-12", "2027-01"].map(E.byRule), ["2025-08-28", "2026-10-27", "2026-11-23", "2026-12-29", "2027-01-25"]);
  assert.ok(E.isMonthlyExpiry("2026-12-29") && !E.isMonthlyExpiry("2026-12-22") && !E.isMonthlyExpiry("") && !E.isMonthlyExpiry(/** @type {any} */ (undefined)));
});

test("the exchange's own date takes the rule's place", () => {
  E.learn(["2028-03-27", "nonsense", null]);
  assert.ok(E.isMonthlyExpiry("2028-03-27") && !E.isMonthlyExpiry(E.byRule("2028-03")));
});

test("the range and the reach: the same in the morning, wider in the afternoon of the expiry, never the next session's", () => {
  const S = Array.from({ length: 25 }, (_, i) => ({ date: `d${i}`, o: 100, h: 101, l: 99, c: 100 }));
  const at = (/** @type {string} */ date, /** @type {number} */ min) => W.wallNow(/** @type {any} */ ([...S, { date, o: 100, h: 101, l: 99, c: 100 }]), null, { today: date, min, price: 100 });
  const wide = (/** @type {number} */ min) => Math.log(surely(at("2026-12-29", min).high) / 100) / Math.log(surely(at("2026-12-30", min).high) / 100);
  assert.ok(Math.abs(wide(555) - 1) < 0.01);
  assert.ok(Math.abs(wide(855) - 1.32) < 0.02);
  assert.equal(at("2026-12-29", 855).expiry, 1.32);
  assert.equal(at("2026-12-30", 855).expiry, undefined);
  assert.ok(Math.abs(surely(at("2026-12-29", 855).reach) / surely(at("2026-12-30", 855).reach) - 1.32) < 0.001);
  assert.equal(at("2026-12-29", 940).high, at("2026-12-30", 940).high);
});

test("the warning: on the day, until the close, and in the risk gate without changing the size", () => {
  const { gate } = require("../risk-gate");
  const at = (/** @type {string} */ x) => E.noteAt(Date.parse(`${x}:00+05:30`));
  assert.match(at("2026-12-29T09:20"), /2:15 PM.*30%.*50%/);
  assert.equal(at("2026-12-29T15:31"), "");
  assert.equal(at("2026-12-30T09:20"), "");
  const a = /** @type {any} */ ({ symbol: "TCS", side: "long", entry: 100, stop: 99, targets: [103], settings: { capital: 100000 } });
  const plain = gate(a);
  const day = gate(/** @type {any} */ ({ ...a, note: E.NOTE }));
  assert.ok(plain.allowed && day.allowed && plain.qty === day.qty);
  assert.ok(day.reasons.some((r) => r.level === "warn" && r.text === E.NOTE) && !plain.reasons.some((r) => r.level === "warn"));
});
