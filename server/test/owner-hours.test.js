"use strict";
// The owner's hours (8 Dec 2026): no historical download from 7:45 AM to 3:45 PM and no heavy learning from 7:45 AM to 3:35 PM
// on an NSE trading day; a press by the owner is never held back. And the stock groups behind the "pick from" dropdowns.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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
const hours = require("../market/hours");
const { groupsOf, oneSector, cleanGroup } = require("../market/groups");
const { TrainGuard, guardHeavyDuties, HEAVY } = require("../train-guard");
const { Supervisor } = require("../supervisor");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {} };
const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00Z`) - IST;
const TUE = "2026-12-08";
const HOLIDAY = "2026-12-09"; // taken as a holiday here
const cal = (/** @type {string} */ d) => {
  const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
  return wd !== 0 && wd !== 6 && d !== HOLIDAY;
};

test("heavy learning waits 7:45 AM–3:35 PM, downloads until 3:45 PM, on trading days only", () => {
  hours.setCalendar(cal);
  try {
    assert.equal(hours.heavyHold(at(TUE, "07:44")), "");
    assert.match(hours.heavyHold(at(TUE, "07:45")), /market hours \(7:45 AM to 3:35 PM/);
    assert.match(hours.heavyHold(at(TUE, "15:34")), /waits until 3:35 PM/);
    assert.equal(hours.heavyHold(at(TUE, "15:35")), "");
    assert.equal(hours.downloadHold(at(TUE, "07:30")), "");
    assert.match(hours.downloadHold(at(TUE, "12:00")), /wait until 3:45 PM/);
    assert.match(hours.downloadHold(at(TUE, "15:40")), /3:45 PM/, "heavy work may start at 3:35, downloads not yet");
    assert.equal(hours.downloadHold(at(TUE, "15:45")), "");
    assert.equal(hours.heavyHold(at(HOLIDAY, "11:00")), "", "an NSE holiday has no such hours");
    assert.equal(hours.downloadHold(at("2026-12-12", "11:00")), "", "nor a Saturday");
    // a calendar that throws falls back to weekdays
    hours.setCalendar(() => { throw new Error("no calendar"); });
    assert.notEqual(hours.heavyHold(at(TUE, "11:00")), "");
  } finally {
    hours.setCalendar(null);
  }
});

test("the training guard holds automatic runs in those hours; downloads by the download rule; a press always runs", () => {
  hours.setCalendar(cal);
  try {
    let now = at(TUE, "11:00");
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-hours-")));
    const g = new TrainGuard({ docs, now: () => now, startedAt: now - 3600000, log: /** @type {any} */ (quiet), hold: hours.heavyHold, downloadHold: hours.downloadHold });
    assert.match(g.wait("horizon-train", "itself"), /heavy learning waits/);
    assert.match(g.wait("horizon-learn", "the supervisor"), /historical downloads wait/);
    assert.equal(g.wait("horizon-train", "you asked"), "", "the owner's press is never held");
    now = at(TUE, "15:40");
    assert.equal(g.wait("horizon-train", "itself"), "");
    assert.match(g.wait("horizon-learn", "itself"), /3:45 PM/);
    now = at(TUE, "15:50");
    assert.equal(g.wait("horizon-learn", "itself"), "");
    // without the rule (tests, old installs) nothing changes
    const plain = new TrainGuard({ docs, now: () => at(TUE, "11:00"), startedAt: at(TUE, "09:00"), log: /** @type {any} */ (quiet) });
    assert.equal(plain.wait("horizon-train", "itself"), "");
  } finally {
    hours.setCalendar(null);
  }
});

test("guarded heavy duties are held by the hours rule, the new ten-groups duty among them", async () => {
  hours.setCalendar(cal);
  try {
    assert.equal(HEAVY["ten-groups"], "ten-groups");
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-hours-")));
    const now = at(TUE, "11:00");
    const g = new TrainGuard({ docs, now: () => now, startedAt: now - 3600000, log: /** @type {any} */ (quiet), hold: hours.heavyHold });
    let ran = 0;
    /** @type {{ id: string, name: string, due: () => string, run: () => Promise<number>, waitFor?: any }[]} */
    const duties = [{ id: "ten-groups", name: "Ten groups", due: () => "behind", run: async () => (ran += 1) }];
    guardHeavyDuties(duties, g);
    assert.match(duties[0].waitFor(), /^waits because .*heavy learning waits/);
    await assert.equal(ran, 0);
  } finally {
    hours.setCalendar(null);
  }
});

test("the supervisor's quiet hours can follow the owner's hours", () => {
  const s = new Supervisor({ isTradingDay: cal, log: /** @type {any} */ (quiet), quietFrom: hours.HEAVY_FROM, quietTo: hours.HEAVY_TO });
  assert.equal(s.quiet(at(TUE, "07:40")), true);
  assert.equal(s.quiet(at(TUE, "07:50")), false, "7:45 on is kept for the desk");
  assert.equal(s.quiet(at(TUE, "15:36")), true);
  const old = new Supervisor({ isTradingDay: cal, log: /** @type {any} */ (quiet) });
  assert.equal(old.quiet(at(TUE, "08:00")), true, "the old quiet hours unchanged when not asked");
});

test("stock groups: broad indices first, then sectors by name; small lists left out; ids cleaned", () => {
  const lists = {
    niftyit: ["TCS", "INFY", "WIPRO", "HCLTECH", "TECHM"],
    nifty500: ["A", "B", "C", "D", "E", "F"],
    nifty50: ["a", "b", "c", "d", "e"],
    niftybank: ["HDFCBANK", "ICICIBANK", "SBIN", "AXISBANK", "KOTAKBANK"],
    niftyauto: ["M&M", "TATAMOTORS", "MARUTI", "BAJAJ-AUTO", "EICHERMOT"],
    tiny: ["X", "Y"],
  };
  const indexList = {
    catalog: () => [
      { id: "niftyit", name: "NIFTY IT", group: "Sectoral indices" },
      { id: "niftyauto", name: "NIFTY AUTO", group: "Sectoral indices" },
      { id: "nifty500", name: "NIFTY 500", group: "Broad market indices" },
      { id: "niftybank", name: "NIFTY BANK", group: "Indices eligible in derivatives" },
      { id: "nifty50", name: "NIFTY 50", group: "Broad market indices" },
      { id: "tiny", name: "TINY", group: "Broad market indices" },
    ],
    list: (/** @type {keyof typeof lists} */ id) => lists[id],
  };
  const gs = groupsOf(/** @type {any} */ (indexList));
  assert.deepEqual(gs.map((g) => g.id), ["nifty50", "nifty500", "niftybank", "niftyauto", "niftyit"]);
  assert.deepEqual(gs[0].symbols, ["A", "B", "C", "D", "E"], "symbols upper-cased");
  assert.equal(oneSector(must(gs.find((g) => g.id === "niftyit"))), true);
  assert.equal(oneSector(must(gs.find((g) => g.id === "niftybank"))), true);
  assert.equal(oneSector(gs[0]), false);
  assert.deepEqual(groupsOf(/** @type {any} */ (null)), []);
  assert.deepEqual(groupsOf(/** @type {any} */ ({ catalog: () => { throw new Error("x"); } })), []);
  assert.equal(cleanGroup("NIFTYIT"), "niftyit");
  assert.equal(cleanGroup("nifty it"), "");
  assert.equal(cleanGroup("../etc"), "");
  assert.equal(cleanGroup(""), "");
});
