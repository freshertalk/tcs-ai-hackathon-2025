"use strict";
// The daily goal and profit protection (server/trading/discipline.js): target, stop, the guard
// against giving profits back, and the reminders it raises. No network, no clock.

const test = require("node:test");
const assert = require("node:assert/strict");

const { assess, cleanDiscipline, baseOf, DISCIPLINE_DEFAULTS } = require("../trading/discipline");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ hhmm) => Date.parse(`2026-11-16T${hhmm}:00+05:30`);
const funds = (opening = 100000, collateral = 0) => ({ equity: { net: 90000, available: { opening, collateral } } });
const pos = (/** @type {string} */ symbol, /** @type {number} */ quantity, /** @type {number} */ average, /** @type {number} */ pnl, m2m = pnl) => ({ exchange: "NSE", symbol, product: "MIS", quantity, average, pnl, m2m, multiplier: 1 });
const cfg = cleanDiscipline({});

/**
 * Run the day through a list of (time, positions) steps; returns every standing and every reminder.
 * @param {(string | { equity: { net: number; available: { opening: number; collateral: number; }; }; } | { exchange: string; symbol: any; product: string; quantity: any; average: any; pnl: any; m2m: any; multiplier: number; }[])[][]} steps
 */
function day(steps, c = cfg) {
  let rec = null;
  const all = [];
  for (const [t, net, f] of steps) {
    const out = assess(/** @type {any} */ ({ cfg: c, day: rec, now: at(/** @type {any} */ (t)), funds: f === undefined ? funds() : f, positions: { net } }));
    rec = out.day;
    all.push(out);
  }
  return all;
}

test("the target is 3% and the stop 1.5% of the morning's available margin, and they do not move during the day", () => {
  const [a, b] = day([
    ["09:20", [pos("SBIN", 100, 800, 0)], funds(100000, 20000)],
    ["11:00", [pos("SBIN", 100, 800, 500)], funds(5000, 0)], // margin used up later: the base stays
  ]);
  assert.equal(a.standing.base, 120000);
  assert.equal(a.standing.target, 3600);
  assert.equal(a.standing.stop, 1800);
  assert.equal(b.standing.base, 120000, "the target is fixed for the day");
  assert.equal(b.standing.state, "ok");
  assert.equal(baseOf(/** @type {any} */ ({ equity: { net: 50000, available: {} } })), 50000, "without an opening balance, the live margin");
  assert.equal(DISCIPLINE_DEFAULTS.targetPct, 3);
});

test("target reached: a success reminder to stop, told once when flat and repeated while positions stay open", () => {
  const steps = day([
    ["10:00", [pos("SBIN", 100, 800, 3100)]],
    ["10:01", [pos("SBIN", 0, 800, 3100)]],
    ["10:30", [pos("SBIN", 0, 800, 3100)]],
  ]);
  assert.equal(steps[0].standing.state, "target-hit");
  assert.equal(steps[0].standing.level, "success");
  assert.match(steps[0].standing.action, /Book the open positions and stop/);
  assert.equal(steps[0].fresh.length, 1);
  assert.equal(steps[2].fresh.length, 0, "flat after the target: not repeated");
  const open = day([
    ["10:00", [pos("SBIN", 100, 800, 3100)]],
    ["10:11", [pos("SBIN", 100, 800, 3200)]],
  ]);
  assert.equal(open[1].fresh.length, 1, "still holding after the target: repeated after ten minutes");
  assert.equal(open[1].fresh[0].repeat, true);
});

test("the daily stop: a danger reminder", () => {
  const [s] = day([["11:00", [pos("RELIANCE", -50, 1300, -1900)]]]);
  assert.equal(s.standing.state, "stop-hit");
  assert.equal(s.standing.level, "danger");
  assert.match(s.standing.action, /Close the open positions/);
});

test("giving profits back: once the day was up 1%, falling below half of the best raises a reminder, repeated while it holds", () => {
  const steps = day([
    ["09:40", [pos("SBIN", 100, 800, 1500)]], // up 1.5%: protection starts
    ["10:00", [pos("SBIN", 100, 800, 2400)]], // the day's best
    ["10:20", [pos("SBIN", 100, 800, 1500)]], // kept 62%: protect mode, no reminder
    ["10:40", [pos("SBIN", 100, 800, 1000)]], // kept 42%: giveback
    ["10:45", [pos("SBIN", 100, 800, 900)]], // still: no repeat yet
    ["10:51", [pos("SBIN", 100, 800, 900)]], // ten minutes later: repeated
  ]);
  assert.equal(steps[1].standing.peak, 2400);
  assert.equal(steps[2].standing.state, "protect");
  assert.equal(steps[2].standing.floor, 1200);
  assert.equal(steps[3].standing.state, "giveback");
  assert.equal(steps[3].standing.gaveBackPct, 58);
  assert.match(steps[3].fresh[0].text, /Keep at least ₹1,200/);
  assert.equal(steps[4].fresh.filter((e) => e.kind === "giveback").length, 0);
  assert.equal(steps[5].fresh.filter((e) => e.kind === "giveback").length, 1);
});

test("a green day turning red is called out — the habit the owner named", () => {
  const steps = day([
    ["10:00", [pos("SBIN", 100, 800, 2000)]],
    ["13:00", [pos("SBIN", 100, 800, -300)]],
  ]);
  assert.equal(steps[1].standing.state, "red-after-green");
  assert.match(steps[1].standing.text, /Today's best was \+₹2,000; now −₹300/);
  assert.match(steps[1].standing.action, /Do not trade to recover the loss/);
});

test("close to the target: a reminder to trail and book, not to add", () => {
  const [s] = day([["10:00", [pos("SBIN", 100, 800, 2500)]]]);
  assert.equal(s.standing.state, "near-target");
  assert.match(s.standing.action, /Do not add new trades/);
});

test("a position that gave back half its best gain: a reminder with the price that keeps the other half", () => {
  const steps = day([
    ["10:00", [pos("TATASTEEL", 1000, 150, 1200), pos("SBIN", 100, 800, 0)]],
    ["10:30", [pos("TATASTEEL", 1000, 150, 500), pos("SBIN", 100, 800, 0)]],
  ]);
  const a = steps[1].standing.positions;
  assert.equal(surely(a).length, 1);
  assert.equal(surely(a)[0].symbol, "TATASTEEL");
  assert.equal(surely(a)[0].peak, 1200);
  assert.equal(surely(a)[0].keepPrice, 150.6, "average 150 + half of ₹1,200 over 1,000 shares");
  assert.ok(steps[1].fresh.some((e) => e.kind === "position-giveback" && e.symbol === "TATASTEEL"));
  const short = surely(day([
    ["10:00", [pos("RELIANCE", -100, 1300, 1000)]],
    ["10:30", [pos("RELIANCE", -100, 1300, 300)]],
  ])[1].standing.positions)[0];
  assert.equal(short.keepPrice, 1295, "a short keeps half below its average");
});

test("a new day starts fresh; switched off, nothing is raised; settings are held within limits", () => {
  const off = cleanDiscipline({ enabled: false });
  const [s] = day([["10:00", [pos("SBIN", 100, 800, -2000)]]], off);
  assert.equal(s.standing.state, "stop-hit");
  assert.equal(s.fresh.length, 0);
  const odd = cleanDiscipline({ targetPct: 90, stopPct: -3, keepPct: 200 });
  assert.equal(odd.targetPct, 20);
  assert.equal(odd.stopPct, 0.25);
  assert.equal(odd.keepPct, 95);
  const first = assess(/** @type {any} */ ({ cfg, day: null, now: at("10:00"), funds: funds(), positions: { net: [pos("SBIN", 100, 800, 2000)] } }));
  const next = assess(/** @type {any} */ ({ cfg, day: first.day, now: Date.parse("2026-11-17T09:20:00+05:30"), funds: funds(200000), positions: { net: [] } }));
  assert.equal(next.standing.peak, 0);
  assert.equal(next.standing.base, 200000);
  const none = assess({ cfg, day: null, now: at("10:00"), funds: null, positions: { net: [] } });
  assert.equal(none.standing.available, false);
});

test("the watcher looks only in NSE hours while Zerodha is connected, and never trades", async () => {
  const { DisciplineWatch } = require("../discipline-watch");
  let asked = 0;
  const trading = { status: () => ({ connected: true }), _discipline: () => ({ enabled: true }), disciplineStatus: async () => (asked += 1, { state: "ok" }) };
  const night = new DisciplineWatch({ trading: /** @type {any} */ (trading), now: () => Date.parse("2026-11-16T20:00:00+05:30") });
  assert.equal(await night.tick(), null);
  const day = new DisciplineWatch({ trading: /** @type {any} */ (trading), now: () => Date.parse("2026-11-16T11:00:00+05:30") });
  assert.deepEqual(await day.tick(), { state: "ok" });
  assert.equal(asked, 1);
  const off = new DisciplineWatch(/** @type {any} */ ({ trading: { ...trading, status: () => (/** @type {any} */ ({ connected: false })) }, now: () => Date.parse("2026-11-16T11:00:00+05:30") }));
  assert.equal(await off.tick(), null);
  assert.equal(Object.keys(trading).some((k) => /place|order|exit/i.test(k)), false, "it is handed no way to trade");
});

test("9 Dec 2026: before 9:00 AM Zerodha's positions are still the last session's — they are not today's best", () => {
  const D = "2026-12-09";
  const t = (/** @type {string} */ hhmm) => Date.parse(`${D}T${hhmm}:00+05:30`);
  // 00:30 and 07:00: the last session's closed trades (+₹20,263) are still in Zerodha's positions
  const y = [pos("PAYTM", 0, 1700, 20263)];
  let out = assess(/** @type {any} */ ({ cfg, day: null, now: t("00:30"), funds: funds(), positions: { net: y } }));
  assert.equal(out.standing.available, false);
  assert.equal(out.standing.waiting, true);
  assert.match(out.standing.reason, /has not started.*9:00 AM/);
  assert.equal(out.fresh.length, 0);
  assert.equal(out.day.peak, 0, "nothing recorded");
  out = assess(/** @type {any} */ ({ cfg, day: out.day, now: t("07:00"), funds: funds(), positions: { net: y } }));
  assert.equal(out.day.peak, 0);
  // 9:20: Zerodha has reset; today's own trades
  out = assess(/** @type {any} */ ({ cfg, day: out.day, now: t("09:20"), funds: funds(200000), positions: { net: [pos("SBIN", 0, 800, 3218)] } }));
  assert.equal(out.standing.available, true);
  assert.equal(out.standing.peak, 3218);
  assert.equal(out.standing.state, "protect");
  assert.ok(!out.fresh.some((e) => e.kind === "giveback"), "no 'given back' from yesterday's best");
});

test("9 Dec 2026: an old record whose best was taken before 9:00 AM is cleared, with its reminders; the margin is read again", () => {
  const D = "2026-12-09";
  const t = (/** @type {string} */ hhmm) => Date.parse(`${D}T${hhmm}:00+05:30`);
  const old = { day: D, base: 50000, peak: 20263, peakAt: t("00:30"), trough: 0, pos: {}, events: [{ id: "x", at: new Date(t("10:00")).toISOString(), kind: "giveback" }, { id: "y", at: new Date(t("01:00")).toISOString(), kind: "giveback" }], last: { giveback: new Date(t("10:00")).toISOString() } };
  const out = assess(/** @type {any} */ ({ cfg, day: old, now: t("11:00"), funds: funds(200000), positions: { net: [pos("SBIN", 0, 800, 3218)] } }));
  assert.equal(out.standing.peak, 3218, "today's own best");
  assert.equal(out.standing.state, "protect", "not 'given back 84%'");
  assert.equal(out.standing.base, 200000, "the margin read in the session");
  assert.ok(!out.day.events.some((e) => e.id === "y"), "a reminder raised before 9:00 AM is dropped");
  // a later read with a failed funds call keeps the margin
  const again = assess(/** @type {any} */ ({ cfg, day: out.day, now: t("11:05"), funds: null, positions: { net: [pos("SBIN", 0, 800, 3300)] } }));
  assert.equal(again.standing.base, 200000);
  assert.equal(again.standing.peak, 3300);
});

test("9 Dec 2026: a day without an NSE session (a holiday, a weekend) records nothing", () => {
  const sat = Date.parse("2026-12-12T11:00:00+05:30");
  const a = assess(/** @type {any} */ ({ cfg, day: null, now: sat, funds: funds(), positions: { net: [pos("SBIN", 0, 800, 20263)] } }));
  assert.equal(a.standing.available, false);
  assert.equal(a.day.peak, 0);
  const hol = Date.parse("2026-12-25T11:00:00+05:30");
  const b = assess(/** @type {any} */ ({ cfg, day: null, now: hol, funds: funds(), positions: { net: [pos("SBIN", 0, 800, 20263)] }, session: false }));
  assert.match(surely(b.standing.reason), /No NSE session today/);
  assert.equal(b.fresh.length, 0);
});

test("the day's path: one point every three minutes from the first trade, never rewritten, session hours only", () => {
  const cfg = cleanDiscipline({});
  const run = (/** @type {{ day: string; base: number | null; peak: number; trough: number; pos: Record<string, { peak: number; at: string; }>; events: import("../trading/discipline").EventT[]; last: Record<string, string>; baseAt: number | undefined; path: number[][] | undefined; peakAt: number | null | undefined; cleared: string | undefined; } | null} */ day, /** @type {string} */ hhmm, /** @type {{ exchange: string; symbol: any; product: string; quantity: any; average: any; pnl: any; m2m: any; multiplier: number; }[]} */ net) => assess(/** @type {any} */ ({ cfg, day, now: at(hhmm), funds: funds(), positions: { net } }));
  let out = run(null, "09:20", []);
  assert.deepEqual(out.standing.path, [], "nothing traded, no path");
  out = run(/** @type {any} */ (out.day), "09:30", [pos("SBIN", 100, 800, 300)]);
  out = run(/** @type {any} */ (out.day), "09:31", [pos("SBIN", 100, 800, 900)]);
  out = run(/** @type {any} */ (out.day), "09:33", [pos("SBIN", 100, 800, -200)]);
  assert.deepEqual(out.standing.path, [[570, 300], [573, -200]]);
  assert.equal(out.standing.peak, 900, "the best is still the true best, between the points too");
  out = run(/** @type {any} */ (out.day), "15:45", [pos("SBIN", 0, 800, -500)]);
  assert.equal(surely(out.standing.path).length, 2, "nothing is added after the close");
});

test("28 Dec 2026: coming back from the target is said as that, once, not as “close to the target”", () => {
  const steps = day([
    ["10:00", [pos("SBIN", 100, 800, 2500)]], // on the way up: close to it
    ["10:20", [pos("SBIN", 100, 800, 3300)]], // reached (3% of ₹1,00,000)
    ["10:21", [pos("SBIN", 100, 800, 2600)]], // and slipping
    ["10:22", [pos("SBIN", 100, 800, 2550)]],
  ]);
  assert.equal(steps[0].standing.title, "Close to the target");
  assert.equal(steps[2].standing.title, "Slipping back from the target");
  assert.match(steps[2].standing.action, /book what is open now/);
  assert.equal(steps[2].fresh.length, 1, "told at once, though “close to it” was told on the way up");
  assert.equal(steps[3].fresh.length, 0, "and not every minute");
});

test("28 Dec 2026: the price that keeps half counts what was already booked today", () => {
  // 200 bought at 100 and at 110 up ₹2,000; 100 of them booked there (₹1,000 in hand), the rest now at 99
  const one = (/** @type {number} */ q, /** @type {number} */ last, /** @type {number} */ pnl) => ({ ...pos("X", q, 100, pnl), last });
  const a = surely(day([
    ["10:00", [one(200, 110, 2000)]],
    ["10:30", [one(100, 99, 900)]],
  ])[1].standing.positions)[0];
  assert.equal(a.keepPrice, 100, "₹1,000 booked and nothing on the rest is half of ₹2,000; it said 110, far above the market");
  assert.match(a.text, /already past it: book what is left/);
});

test("a P&L that hovers at a line is told of once in ten minutes, not at every look", () => {
  /**
   * @type {import("../trading/discipline").Day | null}
   */
  let rec = null;
  let t = at("10:00");
  /**
   * @type {never[]}
   */
  /** @type {any[]} */ const sent = [];
  const look = (/** @type {number} */ pnl) => {
    const o = assess(/** @type {any} */ ({ cfg, day: rec, now: t, funds: funds(), positions: { net: [pos("SBIN", 100, 800, pnl)] }, session: true }));
    rec = o.day;
    sent.push(...o.fresh.map((e) => e.kind));
    t += 15000;
  };
  look(0);
  for (let i = 0; i < 120; i += 1) look(i % 2 ? 2440 : 2360); // 80% of the target is ₹2,400
  assert.equal(sent.filter((k) => k === "near-target").length, 3, `${sent.length} messages in half an hour`);
  assert.ok(sent.length <= 6);
});
