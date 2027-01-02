"use strict";
// The desk's own troubles, told to the owner (server/ops-watch.js): once when they begin, once when they are over, never a stream of
// messages, and never one that is not true. A made-up market, recorder, database and disk; the clock is set by hand.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { OpsWatch, NAME } = require("../ops-watch");
const { AlertWatch } = require("../alert-watch");
const { Notifier } = require("../notify");
const { FileDocs } = require("../docs");

const at = (/** @type {string} */ hms, day = "2026-12-30") => Date.parse(`${day}T${hms}+05:30`);
const quiet = { log() {}, error() {} };
const GB = 1073741824;

function desk(over = {}) {
  const w = harness({
    t: at("10:00:00"),
    kite: { configured: true, connected: true },
    ticker: { refs: new Map([[1, 1]]), tickAt: 0, state: "live" },
    rec: { state: "recording", today: { last: null }, error: "" },
    unsaved: null,
    free: 20 * GB,
    duties: /** @type {any[]} */ ([]),
    told: /** @type {any[]} */ ([]),
    saved: null,
    trading: (/** @type {string} */ d) => d !== "2026-12-26",
    ...over,
  });
  w.docs = { read: () => (w.saved ? JSON.parse(JSON.stringify(w.saved)) : null), write: (/** @type {any} */ n, /** @type {any} */ v) => (assert.equal(n, NAME), (w.saved = JSON.parse(JSON.stringify(v)))), unsaved: () => w.unsaved };
  w.make = () =>
    new OpsWatch({
      docs: w.docs,
      market: /** @type {any} */ ((w.market = { kiteState: () => (w.kite), mode: () => (w.kite.connected ? "kite" : "none"), ticker: w.ticker, ...(w.quotes ? { quotes: w.quotes } : {}) })),
      recorder: /** @type {any} */ ({ status: () => (w.rec) }),
      supervisor: /** @type {any} */ ({ status: () => (({ duties: w.duties })) }),
      freeBytes: /** @type {any} */ (() => w.free),
      falling: w.falling || null,
      answers: w.answers || null,
      isTradingDay: (d) => w.trading(d),
      tell: /** @type {any} */ ((/** @type {any} */ x) => w.told.push(x)),
      now: () => w.t,
      log: /** @type {any} */ (quiet),
    });
  w.ops = w.make();
  // every 15 seconds from now to `until`; the stream ticks and the recorder reads unless told otherwise
  w.run = async (/** @type {number} */ until, { ticks = true, reads = true } = {}) => {
    const from = w.told.length;
    for (; w.t <= until; w.t += 15000) {
      if (ticks) w.ticker.tickAt = w.t;
      if (reads) w.rec.today.last = /** @type {any} */ (new Date(w.t).toISOString());
      w.ops.look();
    }
    await new Promise((r) => setImmediate(r));
    return w.told.slice(from).map((x) => `${x.over ? "over" : x.level}: ${x.title}`);
  };
  return w;
}

test("the missing login is told at 8:30, 8:50 and 9:10, once each, not after the login and not on a holiday", async () => {
  const w = harness(desk({ t: at("08:00:00"), kite: { configured: true, connected: false } }));
  assert.deepEqual(await w.run(at("08:29:45")), []);
  await w.run(at("08:49:45"));
  assert.equal(w.told.length, 1);
  assert.match(w.told[0].body, /Open \/vdesk and log in before 9:15 \(45 minutes left\)/);
  // a restart does not repeat it
  w.ops = w.make();
  await w.run(at("08:55:00"));
  assert.deepEqual(
    w.told.map((x) => x.level),
    ["warn", "danger"]
  );
  await w.run(at("09:12:00"));
  assert.equal(w.told.length, 3);

  const early = desk({ t: at("08:00:00"), kite: { configured: true, connected: false } });
  await early.run(at("08:35:00"));
  early.kite.connected = true;
  await early.run(at("09:14:00"));
  assert.equal(early.told.length, 1);
  const shut = desk({ t: at("08:00:00", "2026-12-26"), kite: { configured: true, connected: false } });
  await shut.run(at("09:14:00", "2026-12-26"));
  assert.deepEqual(shut.told, []);
});

test("a silent stream is told after 30 seconds, its return once, and a flickering one at most every 30 minutes", async () => {
  const w = desk();
  assert.deepEqual(await w.run(at("10:05:00")), []);
  assert.deepEqual(await w.run(at("10:05:15"), { ticks: false }), []);
  assert.deepEqual(await w.run(at("10:06:30"), { ticks: false }), ["danger: Live prices have stopped"]);
  assert.match(w.told[0].body, /No price has come in for \d+ seconds/);
  assert.deepEqual(await w.run(at("10:07:00")), ["over: Live prices are back"]);
  assert.match(w.told[1].body, /It lasted \d+ seconds/);
  // on and off for twenty minutes: no more messages, not even an "over" for what was never told
  for (let m = 8; m < 28; m += 2) {
    await w.run(at(`10:${String(m).padStart(2, "0")}:00`));
    await w.run(at(`10:${String(m + 1).padStart(2, "0")}:00`), { ticks: false });
  }
  assert.equal(w.told.length, 2);
  await w.run(at("10:40:00"));
  assert.deepEqual(await w.run(at("10:42:00"), { ticks: false }), ["danger: Live prices have stopped"]);
});

test("nobody asks for prices, no session, or the bell at 3:30: a quiet stream is no trouble", async () => {
  const w = desk();
  w.ticker.refs = new Map();
  assert.deepEqual(await w.run(at("10:10:00"), { ticks: false }), []);
  const eve = desk({ t: at("15:29:00") });
  assert.deepEqual(await eve.run(at("16:30:00"), { ticks: false, reads: false }), ["danger: Live prices have stopped"], "silent before the bell; the bell itself is not called its end");
  // the first seconds of a session, with the last tick of the pre-open far behind
  const open = desk({ t: at("09:14:45") });
  open.ticker.tickAt = at("09:07:59");
  open.ops.look();
  open.t = at("09:15:00");
  open.ops.look();
  assert.deepEqual(open.told, []);
});

test("a save the database did not take is told after a minute, and forgotten by a new process that cannot know its end", async () => {
  const w = desk();
  await w.run(at("10:00:30"));
  w.unsaved = /** @type {any} */ ({ names: ["a.json", "b.json", "c.json", "d.json"], since: w.t, error: "connection closed" });
  assert.deepEqual(await w.run(at("10:01:00")), []);
  assert.deepEqual(await w.run(at("10:02:00")), ["danger: A record could not be saved"]);
  assert.match(w.told[0].body, /did not take a\.json, b\.json, c\.json and 1 more \(connection closed\)/);
  w.unsaved = null;
  const restarted = w.make();
  restarted.look();
  await new Promise((r) => setImmediate(r));
  assert.equal(w.told.length, 1, "the new process does not say all is saved");
  assert.deepEqual(await w.run(at("10:03:00")), ["over: Everything is saved again"]);
});

test("the disk, the recorder and the evening's work: what is wrong and what to do", async () => {
  const w = desk();
  w.free = 2.4 * GB;
  assert.deepEqual(await w.run(at("10:01:00")), ["danger: The server's disk is nearly full"]);
  assert.match(w.told[0].body, /2\.4 GB is free/);
  assert.deepEqual(
    w.ops.status().map((/** @type {any} */ x) => x.id),
    ["disk"]
  );
  w.rec.error = "2026-12-30T04:40:00Z Too many requests";
  assert.deepEqual(await w.run(at("10:12:00"), { reads: false }), ["warn: The market is not being recorded"]);
  assert.match(w.told[1].body, /No minute has been read for \d+ minutes \(Too many requests\)/);
  w.kite.connected = false;
  w.rec.state = "needs-zerodha";
  assert.match(w.ops._recorder(w.t, 612), /log in/);

  const e = desk({ t: at("18:00:00") });
  e.duties = [
    { id: "bench", name: "Market bench", state: "failed", lastError: "out of memory", reason: "not measured" },
    { id: "backup", name: "Backup", state: "waiting", reason: "due" },
  ];
  assert.deepEqual(await e.run(at("18:10:00")), ["warn: Learning or a backup did not finish"]);
  assert.match(e.told[0].body, /^Market bench: failed \(out of memory\)\./);
  // behind for half a day, across a night and a restart; what waits for the login is not counted
  const o = harness(desk({ t: at("19:00:00", "2026-12-29") }));
  o.duties = [
    { id: "backup", name: "Backup", state: "behind", reason: "the newest backup is old" },
    { id: "history", name: "History", state: "blocked", reason: "no login" },
  ];
  await o.run(at("19:01:00", "2026-12-29"));
  o.ops = o.make();
  o.t = at("07:30:00");
  assert.deepEqual(await o.run(at("07:31:00")), ["warn: Learning or a backup did not finish"]);
  assert.match(o.told[0].body, /^Backup: waiting since 19:00 \(the newest backup is old\)\. It is tried/);
});

test("it looks on the price alerts' own timer, and one that fails holds nothing up", async () => {
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const log = [];
  const w = new AlertWatch(/** @type {any} */ ({ market: { mode: () => "none" }, every: 5, log: { log() {}, error: (/** @type {any} */ e) => log.push(e) } }));
  let looks = 0;
  w.beside.push(() => {
    throw new Error("boom");
  });
  w.beside.push(() => (looks += 1));
  w.start();
  const until = Date.now() + 2000;
  while (looks < 2 && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
  w.stop();
  assert.ok(looks >= 2);
  assert.match(log[0], /boom/);
});

test("the switch for these messages holds for Telegram and WhatsApp, and an older page does not touch it", async () => {
  const n = harness(new Notifier({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ops-"))), secrets: { encrypt: (x) => x, decrypt: (x) => x }, log: /** @type {any} */ (quiet) }));
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const phone = [];
  n.also = (/** @type {any} */ text, /** @type {any} */ kind) => phone.push(kind);
  assert.equal(n.status().kinds.ops, true, "on until it is switched off");
  await n.send("x", "ops");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(phone, ["ops"]);
  n.set({ kinds: { alerts: true, risk: true, dayReport: true, ops: false } });
  assert.deepEqual(await n.send("x", "ops"), { sent: false, reason: "switched_off" });
  await new Promise((r) => setImmediate(r));
  assert.equal(phone.length, 1);
  assert.equal(n.set({ kinds: { alerts: false, risk: true, dayReport: true } }).kinds.ops, false);
  assert.equal(n.status().kinds.alerts, false);
});

test("a closure no calendar knew is said at 9:20 instead of a broken stream, and taken back by the first price", async () => {
  let time = "2026-12-29 15:30:00";
  const w = desk({ t: at("09:14:00"), quotes: async () => ({ quotes: { "NIFTY 50": { last: 26000, time } } }) });
  w.ticker.tickAt = at("15:29:59", "2026-12-29");
  /** @param {any} [how] */
  const step = async (/** @type {number} */ until, how) => {
    // one look at a time: the quote's answer comes between two looks
    const from = w.told.length;
    while (w.t <= until) await w.run(w.t, how);
    return w.told.slice(from).map((x) => `${x.over ? "over" : x.level}: ${x.title}`);
  };
  assert.deepEqual(await step(at("09:19:45"), { ticks: false }), []);
  assert.equal(w.market.looksClosed, "");
  assert.deepEqual(await step(at("09:21:00"), { ticks: false }), ["warn: The exchange looks closed"]);
  assert.equal(w.market.looksClosed, "2026-12-30");
  assert.match(w.told[0].body, /NIFTY 50 still stands at its last session/);
  assert.deepEqual(await step(at("09:45:00")), ["over: The exchange is trading"]);
  assert.equal(w.market.looksClosed, "");
  // the exchange trades and only our stream is silent: that is what is said, and at once
  time = "2026-12-30 09:15:40";
  const v = desk({ t: at("09:15:00"), quotes: async () => ({ quotes: { "NIFTY 50": { last: 26000, time } } }) });
  while (v.t <= at("09:16:30")) await v.run(v.t, { ticks: false });
  assert.deepEqual(
    v.told.map((x) => x.title),
    ["Live prices have stopped"]
  );
  // Zerodha does not answer at all: it cannot be known, so the stream's silence is told
  const u = desk({
    t: at("09:15:00"),
    quotes: async () => {
      throw new Error("no answer");
    },
  });
  while (u.t <= at("09:22:00")) await u.run(u.t, { ticks: false });
  assert.deepEqual(
    u.told.map((x) => x.title),
    ["Live prices have stopped"]
  );
});

test("2 Jan 2027: a drop in the evening's measure is told once, and its end; an unmeasured desk says nothing", async () => {
  /** @type {string[] | null} */ let names = null;
  const w = harness(desk({ t: at("09:20:00"), falling: () => names }));
  assert.deepEqual(await w.run(at("09:30:00")), []);
  names = ["Stocks of the Day"];
  assert.deepEqual(await w.run(at("09:45:00")), ["warn: Accuracy has dropped"]);
  assert.match(w.told[w.told.length - 1].body, /^Stocks of the Day: the last 20 sessions are below/);
  names = [];
  assert.deepEqual(await w.run(at("09:55:00")), ["over: Accuracy is back at its usual level"]);
});

test("2 Jan 2027: more than one request in twenty failing on the server is told; a few, or too few to say, are not", async () => {
  const n = { all: 0, bad: 0 };
  let rate = 0.02;
  const w = harness(desk({ t: at("09:20:00"), answers: () => ((n.all += 10), (n.bad += 10 * rate), { ...n }) }));
  assert.deepEqual(await w.run(at("09:40:00")), []);
  rate = 0.5;
  assert.deepEqual(await w.run(at("09:50:00")), ["danger: The server is failing requests"]);
  rate = 0;
  assert.deepEqual(await w.run(at("10:00:00")), ["over: The server answers normally again"]);
  n.all = 0; // a restart: counted afresh, not taken as a change
  n.bad = 0;
  assert.deepEqual(await w.run(at("10:10:00")), []);
});
