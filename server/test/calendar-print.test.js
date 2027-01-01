"use strict";
// The printable trading calendar (server/calendar-print.js). Made-up sources only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { calendarYear } = require("../calendar-print");
const cal = require("../market/nse-holidays");
const { surely } = require("./helpers/surely");

test("one year day by day: closures, the session before each, month-ends, expiries (listed or worked out) and the owner's events", () => {
  const y = calendarYear({
    year: 2026,
    today: "2026-11-28",
    cal: /** @type {any} */ (cal),
    expiries: [
      { date: "2026-12-01", kind: "weekly", exchange: "NSE", status: "listed", what: "NIFTY weekly" },
      { date: "2026-12-29", kind: "monthly", exchange: "NSE", status: "scheduled", what: "NIFTY monthly" },
      { date: "2026-12-29", kind: "monthly", exchange: "NSE", status: "scheduled" }, // the same line twice is kept once
    ],
    custom: [{ date: "2026-12-05", kind: "rbi", title: "RBI policy" }, { date: "2026-12-10", kind: "results", title: "Results", symbols: ["TCS"] }],
  });
  assert.equal(y.days["2026-12-25"].holiday.length > 0, true, "Christmas is an NSE closure");
  assert.equal(y.days["2026-12-25"].trading, false);
  assert.ok(y.days["2026-12-24"].events.some((e) => e.kind === "pre-holiday"), "the session before it");
  assert.ok(y.days["2026-12-31"].events.some((e) => e.kind === "month-end"));
  assert.deepEqual(y.days["2026-12-29"].events.filter((e) => e.kind === "expiry-monthly").map((e) => [e.label, e.scheduled]), [["NSE monthly", true]]);
  assert.equal(surely(y.days["2026-12-01"].events.find((e) => e.kind === "expiry-weekly")).scheduled, false);
  assert.equal(surely(y.days["2026-12-10"].events.find((e) => e.kind === "results")).label, "Results · TCS");
  const dec = y.months[11];
  assert.deepEqual([dec.weekly, dec.monthly, dec.events], [1, 1, 2]);
  assert.equal(dec.tradingDays, 22, "23 weekdays in December 2026 less Christmas");
  assert.equal(y.totals.tradingDays, y.months.reduce((a, m) => a + m.tradingDays, 0));
  assert.match(y.notes.join(" "), /worked out from their rule/);
});

test("a new year opens by itself the day NSE publishes its holiday list, and its pages say the list is NSE's own", () => {
  const { calendarYears } = require("../calendar-print");
  // before NSE publishes 2028: this year and next only
  let y = calendarYears({ thisYear: 2026, nseYears: { 2026: { entries: [{ date: "2026-12-25" }], changedAt: "2026-01-02T10:00:00Z" } } });
  assert.equal(y.max, 2027);
  assert.equal(y.years[0].year, 2027);
  assert.equal(y.years[y.years.length - 1].year, 2014);
  assert.deepEqual(y.newest, { year: 2026, since: "2026-01-02T10:00:00Z" });
  // NSE's list now carries 2028 as well: it is offered at once, and named the newest
  y = calendarYears({ thisYear: 2026, nseYears: { 2026: { entries: [{}], changedAt: "a" }, 2028: { entries: [{ date: "2028-01-26" }], changedAt: "2027-12-15T16:00:00Z" } }, sourceOf: (yr) => (yr === 2028 || yr === 2026 ? "nse" : "table") });
  assert.equal(y.max, 2028);
  assert.deepEqual(y.years.slice(0, 2).map((x) => [x.year, x.source, x.nseListSince]), [
    [2028, "nse", "2027-12-15T16:00:00Z"],
    [2027, "table", null],
  ]);
  assert.equal(surely(y.newest).year, 2028);
  // an empty or nonsensical entry never opens a year
  assert.equal(calendarYears({ thisYear: 2026, nseYears: { 2099: { entries: [{}] }, 2029: { entries: [] } } }).max, 2027);
  // the year's own page carries where its holidays come from
  const page = calendarYear({ year: 2026, today: "2026-11-28", cal: /** @type {any} */ (cal), nseList: { changedAt: "2026-01-02T10:00:00Z" } });
  assert.ok(["nse", "table"].includes(page.holidaySource));
  assert.equal(page.nseListSince, "2026-01-02T10:00:00Z");
});
