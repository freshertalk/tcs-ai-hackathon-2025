"use strict";
// The printable trading calendar (server/calendar-print.js). Made-up sources only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { calendarYear } = require("../calendar-print");
const cal = require("../market/nse-holidays");

test("one year day by day: closures, the session before each, month-ends, expiries (listed or worked out) and the owner's events", () => {
  const y = calendarYear({
    year: 2026,
    today: "2026-11-28",
    cal,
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
  assert.equal(y.days["2026-12-01"].events.find((e) => e.kind === "expiry-weekly").scheduled, false);
  assert.equal(y.days["2026-12-10"].events.find((e) => e.kind === "results").label, "Results · TCS");
  const dec = y.months[11];
  assert.deepEqual([dec.weekly, dec.monthly, dec.events], [1, 1, 2]);
  assert.equal(dec.tradingDays, 22, "23 weekdays in December 2026 less Christmas");
  assert.equal(y.totals.tradingDays, y.months.reduce((a, m) => a + m.tradingDays, 0));
  assert.match(y.notes.join(" "), /worked out from their rule/);
});
