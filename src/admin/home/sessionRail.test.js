import { liveHours, moneyTiles, pageOrder, railOf, readOrder, saveOrder, ORDER_KEY } from "./sessionRail";

// 11 Dec 2026, the owner: "redesign /vdesk … best for day trading". The session rail, the money tiles and the page's order.

const at = (date, hm) => Date.parse(`${date}T${hm}:00+05:30`);
const PH = [
  ["preopen", "Before the open", "09:00", "09:15", false],
  ["opening", "Opening range forming", "09:15", "09:30", false],
  ["morning", "Morning session", "09:30", "11:30", true],
  ["midday", "Midday lull", "11:30", "13:30", true],
  ["afternoon", "Afternoon session", "13:30", "14:45", true],
  ["late", "Last hour — no fresh entries", "14:45", "15:25", false],
  ["squareoff", "Square-off window", "15:25", "15:30", false],
];
const clock = (hm) => {
  const [h, m] = hm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
const day = (date) => ({
  date,
  short: "Fri 11 Dec",
  trading: true,
  preOpenAt: at(date, "09:00"),
  opensAt: at(date, "09:15"),
  closesAt: at(date, "15:30"),
  preOpenClock: "9:00 AM",
  openClock: "9:15 AM",
  closeClock: "3:30 PM",
  squareOffAt: at(date, "15:25"),
  squareOffClock: "3:25 PM",
  phases: PH.map(([id, label, a, b, entries]) => ({ id, label, entries, from: clock(a), to: clock(b), fromAt: at(date, a), toAt: at(date, b) })),
});
const D = { today: day("2026-12-11"), next: { ...day("2026-12-14"), short: "Mon 14 Dec", daysAway: 3 } };

test("the page's order: live market first in trading hours, your review first at every other time, unless you chose", () => {
  const t = D.today;
  expect(liveHours(t, at("2026-12-11", "08:14"))).toBe(false);
  expect(liveHours(t, at("2026-12-11", "08:15"))).toBe(true);
  expect(liveHours(t, at("2026-12-11", "12:00"))).toBe(true);
  expect(liveHours(t, at("2026-12-11", "15:44"))).toBe(true);
  expect(liveHours(t, at("2026-12-11", "15:45"))).toBe(false);
  expect(liveHours({ trading: false }, at("2026-12-12", "12:00"))).toBe(false);
  expect(liveHours(null, 0)).toBe(false);
  expect(pageOrder("auto", t, at("2026-12-11", "12:00"))).toBe("live");
  expect(pageOrder("auto", t, at("2026-12-11", "19:00"))).toBe("review");
  expect(pageOrder("review", t, at("2026-12-11", "12:00"))).toBe("review");
  expect(pageOrder("live", t, at("2026-12-11", "19:00"))).toBe("live");
  expect(pageOrder("nonsense", t, at("2026-12-11", "19:00"))).toBe("review");
  // the choice is kept on this device; Auto keeps nothing
  window.localStorage.clear();
  expect(readOrder()).toBe("auto");
  saveOrder("live");
  expect([readOrder(), window.localStorage.getItem(ORDER_KEY)]).toEqual(["live", "live"]);
  saveOrder("auto");
  expect([readOrder(), window.localStorage.getItem(ORDER_KEY)]).toEqual(["auto", null]);
  window.localStorage.setItem(ORDER_KEY, "sideways");
  expect(readOrder()).toBe("auto");
});

test("the session rail while the day runs: the phase now, how far the day has run, and what comes next by the clock", () => {
  const r = railOf(D, at("2026-12-11", "11:40"));
  expect(r.state).toBe("running");
  expect([r.phase.id, r.phase.label, r.entries]).toEqual(["midday", "Midday lull", true]);
  // 9:00 → 3:30 is 390 minutes; 11:40 is 160 minutes in
  expect(r.pct).toBeCloseTo((160 / 390) * 100, 5);
  expect(r.segments.map((s) => s.id)).toEqual(PH.map((p) => p[0]));
  expect(r.segments.reduce((a, s) => a + s.width, 0)).toBeCloseTo(100, 5);
  expect(r.segments.filter((s) => s.now).map((s) => s.id)).toEqual(["midday"]);
  expect(r.segments.filter((s) => s.done).map((s) => s.id)).toEqual(["preopen", "opening", "morning"]);
  expect(r.events.map((e) => [e.label, e.clock])).toEqual([
    ["Afternoon session from", "1:30 PM"],
    ["No new entries from", "2:45 PM"],
    ["MIS square-off", "3:25 PM"],
  ]);
  expect(r.ticks.map((t) => t.clock)).toEqual(["9:15", "11:30", "1:30", "2:45", "3:30"]);
  // in the afternoon the next phase IS the cut-off: it is named once
  expect(railOf(D, at("2026-12-11", "14:00")).events.map((e) => e.label)).toEqual(["No new entries from", "MIS square-off", "Close"]);
  // in the last stretch: the square-off, then the close
  const late = railOf(D, at("2026-12-11", "15:00"));
  expect([late.phase.id, late.entries]).toEqual(["late", false]);
  expect(late.events.map((e) => e.label)).toEqual(["MIS square-off", "Close"]);
  expect(railOf(D, at("2026-12-11", "15:27")).events.map((e) => e.label)).toEqual(["Close"]);
  // the pre-open belongs to the day
  expect(railOf(D, at("2026-12-11", "09:05")).phase.id).toBe("preopen");
});

test("the session rail outside the day: why the market is shut and when the next session comes", () => {
  const early = railOf(D, at("2026-12-11", "07:30"));
  expect([early.state, early.label, early.day]).toEqual(["idle", "Before the open", "today"]);
  expect(early.events.map((e) => [e.label, e.at])).toEqual([
    ["Pre-open", at("2026-12-11", "09:00")],
    ["Opens", at("2026-12-11", "09:15")],
    ["MIS square-off", at("2026-12-11", "15:25")],
  ]);
  const after = railOf(D, at("2026-12-11", "16:10"));
  expect([after.state, after.label, after.day]).toEqual(["idle", "Closed for the day", "Mon 14 Dec"]);
  expect(after.events[1].at).toBe(at("2026-12-14", "09:15"));
  expect(after.events.map((e) => e.label)).toEqual(["Pre-open", "Opens"]);
  const hol = railOf({ today: { trading: false, status: "holiday", holiday: "Christmas" }, next: { ...D.next, daysAway: 1 } }, at("2026-12-25", "11:00"));
  expect([hol.label, hol.day]).toEqual(["Market holiday · Christmas", "tomorrow"]);
  expect(railOf({ today: { trading: false, status: "weekend" }, next: D.next }, 0).label).toBe("Weekend · market closed");
  expect(railOf(null, 0)).toBeNull();
});

test("the money tiles come from the account the page already shows: the same figures, and what needs care is marked", () => {
  const account = {
    numbers: { total: 1250.5, booked: 900, unrealised: 350.5, open: 2, closed: 1, noStop: ["SBIN"], partStop: [] },
    charges: { total: 180.25 },
    room: { on: true, locked: false, loss: 2200, lossUsedPct: 56 },
    equity: { available: 250000, usedPct: 82.4 },
    trading: true,
  };
  const tiles = moneyTiles(account, { goal: { available: true, enabled: true, progressPct: 41.6, target: 3000 } });
  expect(tiles.map((t) => t.id)).toEqual(["pnl", "goal", "risk", "open", "margin", "switch"]);
  const by = Object.fromEntries(tiles.map((t) => [t.id, t]));
  expect([by.pnl.v, by.pnl.tone, by.pnl.sub]).toEqual(["+₹1,250.50", "is-up", "Net +₹1,070.25 after charges ₹180"]);
  expect([by.goal.v, by.goal.sub, by.goal.meter]).toEqual(["42%", "of the ₹3,000 target", 41.6]);
  expect([by.risk.v, by.risk.level, by.risk.meter]).toEqual(["₹2,200", "warn", 56]);
  expect([by.open.v, by.open.sub, by.open.level]).toEqual(["2", "1 without a stop-loss order", "danger"]);
  expect([by.margin.v, by.margin.sub, by.margin.level]).toEqual(["₹2,50,000", "82% in use", "danger"]);
  expect([by.switch.v, by.switch.level]).toEqual(["ON", "warn"]);
  // a locked day, no goal, no charges yet, nothing open
  const quiet = moneyTiles({ numbers: { total: -400, booked: -400, unrealised: 0, open: 0, closed: 3, noStop: [], partStop: [] }, charges: null, room: { on: true, locked: true, reason: "Daily loss limit reached." }, equity: null, trading: false }, { goal: { available: true, enabled: false } });
  expect(quiet.map((t) => t.id)).toEqual(["pnl", "risk", "open", "switch"]);
  expect([quiet[0].v, quiet[0].tone, quiet[0].sub]).toEqual(["−₹400.00", "is-down", "Booked −₹400.00 · open ₹0.00"]);
  expect([quiet[1].v, quiet[1].level, quiet[1].sub]).toEqual(["Locked", "danger", "Daily loss limit reached."]);
  expect(quiet[2].sub).toBe("3 closed today");
  expect(quiet[3].v).toBe("OFF");
  // no limit set; part-covered positions
  const loose = moneyTiles({ numbers: { total: 0, booked: 0, unrealised: 0, open: 1, closed: 0, noStop: [], partStop: ["ITC"] }, room: { on: false }, trading: false }, null);
  expect(loose.find((t) => t.id === "risk").v).toBe("Not set");
  expect([loose.find((t) => t.id === "open").sub, loose.find((t) => t.id === "open").level]).toEqual(["1 only part covered by a stop", "warn"]);
  expect(moneyTiles(null, null)).toEqual([]);
});
