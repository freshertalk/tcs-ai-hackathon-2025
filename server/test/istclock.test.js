"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { istDate, istMin } = require("../market/istclock");

test("the kept Indian date and minute are what Date itself says, at every edge of a day", () => {
  const date = (/** @type {number} */ ms) => new Date(ms + 19800000).toISOString().slice(0, 10);
  const min = (/** @type {number} */ ms) => {
    const d = new Date(ms + 19800000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  };
  const midnight = Date.parse("2026-12-31T18:30:00Z"); // 1 January 2027 in India
  for (const t of [0, -1, -19800001, midnight - 1, midnight, midnight + 1, Date.parse("2026-12-31T03:45:00Z"), Date.parse("2024-02-28T18:30:00Z"), Date.parse("1969-06-01T00:00:30Z")]) {
    assert.equal(istDate(t), date(t));
    assert.equal(istDate(t), date(t)); // the kept one
    assert.equal(istMin(t), min(t));
  }
  assert.throws(() => istDate(NaN), RangeError);
  assert.ok(Number.isNaN(istMin(/** @type {any} */ (undefined))));
});
