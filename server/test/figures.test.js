"use strict";
// The small number helpers (figures.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const { upTo2, with2 } = require("../figures");

test("money reads exactly as toLocaleString wrote it, and what is no number is a dash", () => {
  const few = [0, -0, 0.005, 1, -1, 12.5, 999.995, 1000, 99999.999, 100000, 1234567.891, -2500000.5, 1e10, 0.1 + 0.2];
  for (let i = 0; i < 3000; i += 1) few.push(Math.sin(i) * 10 ** (i % 9));
  for (const x of few) {
    assert.equal(upTo2(x), x.toLocaleString("en-IN", { maximumFractionDigits: 2 }), String(x));
    assert.equal(with2(x), x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }), String(x));
  }
  for (const x of [null, undefined, NaN, Infinity]) assert.deepEqual([upTo2(x), with2(x)], ["—", "—"]);
});
