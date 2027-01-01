"use strict";
// 31 Dec 2026: the sector of a stock (market/sectors.js). The hand table named about 120 stocks and 17 of the NIFTY 100 were not
// among them, so the concentration checks counted nothing for those and their sector's index was not read.

const test = require("node:test");
const assert = require("node:assert/strict");
const { sectorOf, GROUPS } = require("../market/sectors");
const SNAP = require("../market/index-snapshots.json");

test("every stock of the NIFTY 200 has a sector", () => {
  for (const id of ["nifty50", "nifty100", "nifty200"]) {
    const none = SNAP.indices[/** @type {keyof typeof SNAP.indices} */ (id)].filter((/** @type {string} */ s) => sectorOf(s) === "Other");
    assert.deepEqual(none, [], `${id}: ${none.join(" ")}`);
  }
});

test("a new symbol after a change of name or a demerger keeps its sector, and the old one is still known", () => {
  assert.deepEqual(["ZOMATO", "ETERNAL", "LTIM", "LTM", "TATAMOTORS", "TMPV", "TMCV"].map(sectorOf), ["Consumer & retail", "Consumer & retail", "IT", "IT", "Auto", "Auto", "Auto"]);
});

test("the hand table goes first; NSE's own sector indices say the rest, the narrow ones before the wide", () => {
  // SIEMENS is in NIFTY Energy too: the table's capital goods stands
  assert.equal(sectorOf("SIEMENS"), "Infra & capital goods");
  // a bank is in NIFTY Financial Services as well: it stays a bank
  for (const s of SNAP.indices.niftybank) assert.equal(sectorOf(s), "Banks", s);
  // a stock no table names, from its index
  const fromIndex = SNAP.indices.niftypharma.filter((s) => !Object.values(GROUPS).join(" ").split(" ").includes(s));
  assert.ok(fromIndex.length > 5);
  for (const s of fromIndex) assert.equal(sectorOf(s), "Pharma", s);
  assert.equal(sectorOf("NOSUCHSTOCK"), "Other");
  assert.equal(sectorOf("sbin"), "Banks");
  assert.equal(sectorOf(/** @type {any} */ (null)), "Other");
});
