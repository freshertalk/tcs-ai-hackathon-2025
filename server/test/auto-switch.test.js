"use strict";
// The Trading switch's schedule (9 Dec 2026, the owner): ON at 9:15 AM and OFF at 3:25 PM on each NSE trading day, OFF on weekends
// and market holidays, and a change by hand is the person's choice (never undone the same day). No order is sent by any of it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TradingService } = require("../trading/service");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00+05:30`);
const WED = "2026-12-09";
const HOL = "2026-12-25"; // Christmas, an NSE holiday (taken so here)

function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-auto-"));
  const store = { data: {}, /**
     * @param {(arg0: {}) => void} fn
     */
 /**
     * @param {(arg0: {}) => void} fn
     */
 update(fn) { fn(this.data); } };
  const market = { ticker: null, kiteState: () => ({ connected: true, user: null }), kiteAuth: () => null };
  const clock = { ms: at(WED, "08:00") };
  const t = new TradingService(/** @type {any} */ ({ dir, store, market, now: () => clock.ms, log: { log() {}, error() {} } }));
  t.isTradingDay = (d) => d !== HOL && ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
  /**
   * @type {import("../trading/service").Notice[]}
   */
  const notes = [];
  t.onNotice = (n) => notes.push(n);
  return { t, clock, notes };
}

test("ON at 9:15 AM and OFF at 3:25 PM on a trading day, each once, with a note to every page", () => {
  const { t, clock, notes } = boot();
  assert.equal(t.status().enabled, false);
  assert.equal(t.status().auto.enabled, true, "on by default, as the owner asked");
  assert.match(t.status().auto.words, /ON at 9:15 AM and OFF at 3:25 PM on NSE trading days/);
  assert.equal(t.autoSwitchTick(), "", "before 9:15 nothing moves");
  clock.ms = at(WED, "09:15");
  assert.equal(t.autoSwitchTick(), "on");
  assert.equal(t.status().enabled, true);
  assert.equal(t.status().changedBy, "the automatic schedule");
  assert.equal(t.autoSwitchTick(), "", "once a day");
  clock.ms = at(WED, "15:24");
  assert.equal(t.autoSwitchTick(), "");
  clock.ms = at(WED, "15:25");
  assert.equal(t.autoSwitchTick(), "off");
  assert.equal(t.status().enabled, false);
  assert.deepEqual(notes.map((n) => n.title), ["Trading is ON", "Trading is OFF"]);
  assert.match(surely(notes[1].text), /Kite itself still works/);
  assert.ok(t.audit(10).some((a) => a.action === "switch-on" && a.by === "the automatic schedule"));
});

test("a change by hand is the person's choice: OFF by hand after 9:15 stays off; ON by hand after 3:25 stays on", () => {
  const { t, clock } = boot();
  clock.ms = at(WED, "09:15");
  t.autoSwitchTick();
  clock.ms = at(WED, "10:00");
  t.setSwitch(false, "owner@example.com");
  clock.ms = at(WED, "10:00") + 20000;
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, false, "not turned back on");
  clock.ms = at(WED, "15:26");
  assert.equal(t.autoSwitchTick(), "", "already off: nothing to do");
  t.setSwitch(true, "owner@example.com");
  clock.ms = at(WED, "15:30");
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, true, "the owner's ON after 3:25 stays");
  // the next morning the schedule acts again
  clock.ms = at("2026-12-10", "15:25");
  assert.equal(t.autoSwitchTick(), "off");
});

test("a restart in the window catches up; a switch by hand inside the window before the restart is kept", () => {
  const a = boot();
  a.clock.ms = at(WED, "11:30"); // the server was down at 9:15
  assert.equal(a.t.autoSwitchTick(), "on");
  const b = boot();
  b.clock.ms = at(WED, "09:40");
  b.t.setSwitch(false, "owner@example.com"); // turned off by hand at 9:40 while the schedule had not run
  b.clock.ms = at(WED, "09:41");
  assert.equal(b.t.autoSwitchTick(), "");
  assert.equal(b.t.status().enabled, false);
  // down all day: after 3:25 only the OFF applies
  const c = boot();
  c.t.setSwitch(true, "owner@example.com");
  c.clock.ms = at(WED, "08:30");
  c.t.setSwitch(true, "owner@example.com");
  c.clock.ms = at(WED, "16:00");
  assert.equal(c.t.autoSwitchTick(), "off");
});

test("weekends and NSE holidays: OFF once at the start of the day; ON by hand that day stays", () => {
  const { t, clock } = boot();
  t.setSwitch(true, "owner@example.com");
  clock.ms = at(HOL, "00:01");
  assert.equal(t.autoSwitchTick(), "off");
  assert.equal(t.status().auto.today.trading, false);
  clock.ms = at(HOL, "09:15");
  assert.equal(t.autoSwitchTick(), "", "no 9:15 ON on a holiday");
  t.setSwitch(true, "owner@example.com");
  clock.ms = at(HOL, "15:25");
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, true, "the owner's own choice on a holiday");
  clock.ms = at("2026-12-26", "10:00"); // a Saturday
  assert.equal(t.autoSwitchTick(), "off");
});

test("the schedule can be switched off and its times changed; bad times are refused", () => {
  const { t, clock } = boot();
  assert.equal(t.setAutoSwitch({ enabled: false }, "owner@example.com").auto.enabled, false);
  clock.ms = at(WED, "09:15");
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, false);
  assert.throws(() => t.setAutoSwitch({ on: "9.15" }, "x"), /HH:MM/);
  assert.throws(() => t.setAutoSwitch({ on: "15:30", off: "15:25" }, "x"), /before the OFF time/);
  const s = t.setAutoSwitch({ enabled: true, on: "09:20", off: "15:10" }, "owner@example.com");
  assert.match(s.auto.words, /ON at 9:20 AM and OFF at 3:10 PM/);
  clock.ms = at(WED, "09:19");
  assert.equal(t.autoSwitchTick(), "");
  clock.ms = at(WED, "09:20");
  assert.equal(t.autoSwitchTick(), "on");
});

test("1 Jan 2027: an OFF time of 3:15 kept from before is the old default and becomes 3:25; one chosen now is kept", () => {
  const { t } = boot();
  t.store.update((/** @type {any} */ d) => {
    d.trading = { ...(d.trading || {}), autoSwitch: { enabled: true, on: "09:15", off: "15:15" } };
  });
  assert.equal(t.autoSwitch().off, "15:25");
  assert.equal(t.setAutoSwitch({ off: "15:15" }, "owner@example.com").auto.off, "15:15");
});

test("2 Jan 2027: a standby copy never turns Trading on by itself; made live in the middle of the day, the owner turns it on", () => {
  const { t, clock } = boot();
  t.parked = () => "not live";
  clock.ms = at(WED, "09:15");
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, false);
  t.parked = () => "";
  clock.ms = at(WED, "11:00");
  assert.equal(t.autoSwitchTick(), "");
  assert.equal(t.status().enabled, false);
  clock.ms = at("2026-12-10", "09:15");
  assert.equal(t.autoSwitchTick(), "on", "the next trading day as always");
});
