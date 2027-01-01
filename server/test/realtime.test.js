"use strict";
// The real-time rebuild (6 Dec 2026): warm start + readiness, critical alerts, once-only actions, exact catch-up after sleep, the
// hub's backpressure. Fake steps and a fake Zerodha (the perf harness's simulator); never Zerodha, never an AI company.

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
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
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const express = require("express");
const http = require("node:http");

const { Warmup } = require("../warmup");
const { CriticalAlerts, alertForOrder } = require("../critical");
const { Idempotency } = require("../idempotency");
const { LiveHub } = require("../live");
const { Flags } = require("../flags");
const { Metrics } = require("../metrics");

const sleep = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { log() {}, warn() {}, error() {} };
const memDocs = () => {
  const m = new Map();
  return { read: (/** @type {any} */ k, /** @type {any} */ d) => (m.has(k) ? JSON.parse(m.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => m.set(k, JSON.stringify(v)), _m: m };
};

/* ------------------------------------------------------------------------------------------------ warm start */

test("warm-up: foreground steps in order, ready when they end, background after; a step that fails does not stop the rest", async () => {
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const order = [];
  const w = new Warmup({
    log: quiet,
    metrics: new Metrics(),
    kite: () => ({ configured: true, connected: true }),
    steps: [
      { id: "a", name: "A", run: async () => (order.push("a"), "one") },
      { id: "b", name: "B", run: async () => (order.push("b"), Promise.reject(new Error("down"))) },
      { id: "c", name: "C", run: async () => (order.push("c"), "three") },
      { id: "bg", name: "BG", background: true, run: async () => (await sleep(30), order.push("bg"), "late") },
    ],
  });
  assert.deepEqual(w.probe(), { ready: true, state: "idle", partial: false }, "not started: nothing is held (tests, tools)");
  const st = await w.start();
  assert.equal(st.ready, true);
  assert.equal(st.state, "ready");
  assert.deepEqual(order, ["a", "b", "c"], "ready before the background step finished");
  await w._running;
  assert.deepEqual(order, ["a", "b", "c", "bg"]);
  const run = w.status().runs[0];
  assert.deepEqual(run.steps.map((s) => [s.id, s.ok]), [["a", true], ["b", false], ["c", true], ["bg", true]]);
  assert.match(run.steps[1].note, /down/);
  w.stop();
});

test("warm-up: the budget runs out → ready anyway (marked partial), the slow step carries on; a step past its own limit fails", async () => {
  let finished = false;
  const w = new Warmup({
    log: quiet,
    budgetMs: 60,
    steps: [
      { id: "slow", name: "Slow", limitMs: 1000, run: async () => (await sleep(150), (finished = true), "done") },
      { id: "stuck", name: "Stuck", limitMs: 40, run: () => new Promise(() => {}) },
    ],
  });
  const t0 = Date.now();
  const st = await w.start();
  assert.ok(Date.now() - t0 < 140, "did not wait for the slow step");
  assert.equal(st.partial, true);
  assert.equal(finished, false);
  const rec = present(await w._running);
  assert.equal(finished, true, "the slow step carried on");
  assert.equal(present(rec.steps.find((/** @type {any} */ s) => s.id === "stuck")).ok, false);
  assert.match(present(rec.steps.find((/** @type {any} */ s) => s.id === "stuck")).note, /no answer within/);
  w.stop();
});

test("warm-up gate: private requests wait while it runs and go through when ready; past holdMs they get 503 + Retry-After", async () => {
  /** @type {((v?: any) => void) | undefined} */
  let release;
  const gate = new Promise((r) => (release = r));
  const w = new Warmup({ log: quiet, holdMs: 120, budgetMs: 5000, steps: [{ id: "x", name: "X", limitMs: 5000, run: () => gate }] });
  const app = express();
  app.use("/api/admin", w.gate((req) => req.path.startsWith("/live")));
  app.get("/api/admin/thing", (req, res) => res.json({ ok: true }));
  app.get("/api/admin/live", (req, res) => res.json({ live: true }));
  const server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  const get = (/** @type {string} */ p) =>
    new Promise((resolve) => {
      http.get({ host: "127.0.0.1", port: server.address().port, path: p }, (res) => {
        let t = "";
        res.on("data", (c) => (t += c));
        res.on("end", () => resolve({ status: res.statusCode, retry: res.headers["retry-after"], body: JSON.parse(t) }));
      });
    });
  try {
    w.start();
    assert.equal((await get("/api/admin/live")).status, 200, "the live channel is never held");
    const late = await get("/api/admin/thing");
    assert.equal(late.status, 503);
    assert.equal(late.retry, "2");
    assert.equal(late.body.error, "warming_up");
    const waiting = get("/api/admin/thing");
    await sleep(30);
    must(release)("ok");
    const r = await waiting;
    assert.equal(r.status, 200, "released the moment the warm-up ended");
  } finally {
    w.stop();
    server.close();
  }
});

test("warm-up: no Zerodha session → the owner is told once a day; a login runs the steps that need Zerodha; pre-market runs once 8:45–9:10", async () => {
  let t = Date.parse("2026-12-07T08:00:00+05:30");
  const events = new EventEmitter();
  let connected = false;
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const told = [];
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const ran = [];
  const w = new Warmup({
    log: quiet,
    now: () => t,
    events: /** @type {any} */ (events),
    kite: () => ({ configured: true, connected }),
    alert: /** @type {any} */ ((/** @type {any} */ a) => told.push(a)),
    steps: [
      { id: "local", name: "Local", run: async () => ran.push("local") },
      { id: "kiteonly", name: "Needs Zerodha", needsKite: true, run: async () => ran.push("kite") },
    ],
  });
  const st = await w.start();
  await w._running;
  assert.equal(st.state, "waiting-login");
  assert.equal(told.length, 1);
  assert.equal(told[0].kind, "kite-login");
  assert.deepEqual(ran, ["local"], "the Zerodha step waited");
  assert.equal(present(w.status().runs[0].steps.find((s) => s.id === "kiteonly")).note, "waiting for the Zerodha login");
  await w.run({ reason: "manual" });
  assert.equal(told.length, 1, "not told twice the same day");
  // the login: the Zerodha steps run (only those)
  connected = true;
  ran.length = 0;
  events.emit("kite");
  await sleep(80);
  await (w._running || Promise.resolve());
  assert.deepEqual(ran, ["kite"]);
  assert.equal(w.state, "ready");
  // the next morning: the token died at 6 AM; at 8:50 the pre-market warm-up runs and tells again (a different alert)
  connected = false;
  t = Date.parse("2026-12-08T08:50:00+05:30");
  w._clock();
  await (w._running || Promise.resolve());
  assert.equal(w.lastPremarket, "2026-12-08");
  assert.equal(told.length, 2);
  assert.match(told[1].title, /before 9:15/);
  w._clock();
  assert.equal(told.length, 2, "once per day");
  // a Saturday: nothing
  t = Date.parse("2026-12-12T08:50:00+05:30");
  w.isTradingDay = /** @type {any} */ ((/** @type {any} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  w._clock();
  assert.equal(w.lastPremarket, "2026-12-08");
  w.stop();
});

test("warm-up switched off: ready at once, nothing run, nothing held", async () => {
  let n = 0;
  const w = new Warmup({ log: quiet, flags: /** @type {any} */ (new Flags({ env: { FLAG_WARMUP: "off" } })), steps: [{ id: "a", name: "A", run: async () => (n += 1) }] });
  const st = await w.start();
  assert.equal(st.ready, true);
  assert.equal(n, 0);
  w.stop();
});

/* ------------------------------------------------------------------------------------------------ critical alerts */

test("critical alerts: numbered, kept, added once per id, read after a number, seen once across tabs; switch off adds nothing", () => {
  const docs = memDocs();
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const pokes = [];
  const c = new CriticalAlerts({ docs: /** @type {any} */ (docs), publish: (a) => pokes.push(a.seq), now: () => Date.parse("2026-12-07T10:00:00+05:30") });
  const a = present(c.add({ id: "order:1:REJECTED", kind: "rejected", level: "danger", title: "SBIN: order rejected", body: "margin" }));
  assert.equal(a.seq, 1);
  assert.equal(a.notify, true);
  assert.equal(c.add({ id: "order:1:REJECTED", kind: "rejected", level: "danger", title: "again" }), null, "a repeat is a no-op");
  c.add({ kind: "fill", level: "ok", title: "TCS: bought 5", notify: false });
  assert.deepEqual(pokes, [1, 2]);
  assert.deepEqual(c.since(1).items.map((/** @type {any} */ x) => x.seq), [2]);
  assert.equal(c.since(99).reset, true, "a number from a wiped list: re-read everything");
  // kept across a restart (a new object on the same records)
  const again = new CriticalAlerts({ docs: /** @type {any} */ (docs) });
  assert.equal(again.since(0).items.length, 2);
  assert.equal(present(again.add({ title: "next" })).seq, 3);
  assert.equal(c.markSeen("Owner@x.com", 2), 2);
  assert.equal(c.seen("owner@x.com"), 2);
  assert.equal(c.markSeen("owner@x.com", 1), 2, "never goes backwards");
  const off = new CriticalAlerts({ docs: /** @type {any} */ (memDocs()), flags: new Flags({ env: { FLAG_CRITICAL_ALERTS: "0" } }) });
  assert.equal(off.add({ title: "x" }), null);
});

test("critical alerts from Zerodha's order updates: rejected and stop-loss fills alarm, other fills are quiet, the rest are not alerts", () => {
  assert.equal(alertForOrder(/** @type {any} */ ({ order_id: "1", status: "OPEN" })), null);
  assert.equal(alertForOrder(/** @type {any} */ ({ order_id: "1", status: "TRIGGER PENDING", order_type: "SL" })), null);
  const rej = present(alertForOrder({ order_id: "1", status: "REJECTED", tradingsymbol: "SBIN", transaction_type: "BUY", quantity: 10, status_message: "Insufficient funds" }));
  assert.equal(rej.kind, "rejected");
  assert.match(/** @type {NonNullable<typeof rej.body>} */ (rej.body), /Insufficient funds/);
  const order = { order_id: "2", status: "COMPLETE", order_type: "SL-M", tradingsymbol: "TCS", transaction_type: "SELL", filled_quantity: 5, average_price: 3500 };
  const sl = present(alertForOrder(/** @type {any} */ (order), "long"));
  assert.equal(sl.kind, "stop-hit");
  assert.equal(sl.level, "danger");
  assert.equal(present(alertForOrder(/** @type {any} */ ({ ...order, transaction_type: "BUY" }), "short")).kind, "stop-hit");
  // a stop order that OPENS a trade ("sell below the day's low"), or one with nothing held, is no stop-loss
  for (const held of ["", "short"]) {
    const entry = present(alertForOrder(/** @type {any} */ (order), held));
    assert.equal(entry.kind, "fill");
    assert.match(/** @type {NonNullable<typeof entry.title>} */ (entry.title), /TCS: stop order filled, sold 5/);
    assert.equal(entry.notify, true, "it is still told");
  }
  const fill = present(alertForOrder(/** @type {any} */ ({ order_id: "3", status: "COMPLETE", order_type: "MARKET", tradingsymbol: "TCS", transaction_type: "BUY", filled_quantity: 5, average_price: 3500 })));
  assert.equal(fill.kind, "fill");
  assert.equal(fill.notify, false);
});

/* ------------------------------------------------------------------------------------------------ once-only actions */

/**
 * @param {any} handler
 */
async function idemApp(handler, opts = {}) {
  const idem = new Idempotency({ docs: /** @type {any} */ (memDocs()), userOf: /** @type {any} */ (() => ({ email: "owner@x.com" })), ...opts });
  const app = express();
  app.use(express.json());
  app.use("/api/admin/trading", idem.middleware());
  app.post("/api/admin/trading/exit-all", handler);
  const server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  /** @param {any} [key] */
  const post = (/** @type {any} */ body, key) =>
    new Promise((resolve) => {
      const data = JSON.stringify(body);
      /** @type {Record<string, string | number>} */
      const h = { "content-type": "application/json", "content-length": Buffer.byteLength(data) };
      if (key) h["idempotency-key"] = key;
      const r = http.request({ host: "127.0.0.1", port: server.address().port, method: "POST", path: "/api/admin/trading/exit-all", headers: h }, (res) => {
        let t = "";
        res.on("data", (c) => (t += c));
        res.on("end", () => resolve({ status: res.statusCode, replay: res.headers["idempotent-replay"] === "true", body: JSON.parse(t) }));
      });
      r.end(data);
    });
  return { idem, post, close: () => server.close() };
}

test("once-only: the same key twice (two tabs, a double press) runs once; the second gets the first answer; at the same moment it waits", async () => {
  let runs = 0;
  const s = await idemApp(async (/** @type {any} */ req, /** @type {any} */ res) => {
    runs += 1;
    await sleep(60);
    res.json({ closed: 3, run: runs });
  });
  try {
    const [a, b] = await Promise.all([s.post({ confirm: true }, "exitall-tab-key-0001"), s.post({ confirm: true }, "exitall-tab-key-0001")]);
    assert.equal(runs, 1, "carried out once");
    assert.deepEqual(a.body, b.body);
    assert.equal([a.replay, b.replay].filter(Boolean).length, 1);
    const later = await s.post({ confirm: true }, "exitall-tab-key-0001");
    assert.equal(runs, 1);
    assert.equal(later.replay, true);
    const other = await s.post({ confirm: false }, "exitall-tab-key-0001");
    assert.equal(other.status, 422, "same key, different details: refused, nothing done");
    await s.post({ confirm: true });
    await s.post({ confirm: true });
    assert.equal(runs, 3, "without the header: exactly as before");
  } finally {
    s.close();
  }
});

test("once-only: only successes are kept — a refused request (4xx) or a busy one (429, 503) can be corrected and sent again with the same key; switch off runs every time", async () => {
  let tries = 0;
  const refuse = await idemApp((/** @type {any} */ req, /** @type {any} */ res) => {
    tries += 1;
    if (req.body.quantity !== 10) return res.status(400).json({ error: "invalid", message: "Quantity must be 10." });
    return res.json({ orderId: "1" });
  });
  try {
    assert.equal((await refuse.post({ quantity: 7 }, "corrected-key-0001")).status, 400);
    const fixed = await refuse.post({ quantity: 10 }, "corrected-key-0001");
    assert.equal(fixed.status, 200, "the corrected order went through with the same reference");
    assert.equal(tries, 2);
    const again = await refuse.post({ quantity: 10 }, "corrected-key-0001");
    assert.equal(again.replay, true);
    assert.equal(tries, 2);
  } finally {
    refuse.close();
  }
  let runs = 0;
  const s = await idemApp((/** @type {any} */ req, /** @type {any} */ res) => {
    runs += 1;
    if (runs === 1) return res.status(503).json({ error: "busy" });
    return res.json({ ok: true });
  });
  try {
    assert.equal((await s.post({}, "retry-key-000001")).status, 503);
    const r = await s.post({}, "retry-key-000001");
    assert.equal(r.status, 200);
    assert.equal(runs, 2);
  } finally {
    s.close();
  }
  let n = 0;
  const off = await idemApp((/** @type {any} */ req, /** @type {any} */ res) => res.json({ n: ++n }), { flags: new Flags({ env: { FLAG_IDEMPOTENCY: "false" } }) });
  try {
    await off.post({}, "same-key-0000001");
    await off.post({}, "same-key-0000001");
    assert.equal(n, 2);
  } finally {
    off.close();
  }
});

/* ------------------------------------------------------------------------------------------------ the hub */

test("hub backpressure: a client that stopped reading is let go (it reconnects and catches up), the others are not held", () => {
  const hub = new LiveHub({ log: quiet });
  /**
   * @type {string[]}
   */
  /** @type {any[]} */
  const writes = [];
  const slow = { res: { writableLength: 2 * 1024 * 1024, write: () => true, end: () => writes.push("ended") }, at: 0 };
  const fine = { res: { writableLength: 0, write: (/** @type {any} */ t) => writes.push(t), end() {} }, at: 0 };
  hub.clients.add(/** @type {any} */ (slow));
  hub.clients.add(/** @type {any} */ (fine));
  hub.publish("trading");
  assert.equal(hub.clients.has(/** @type {any} */ (slow)), false);
  assert.equal(hub.clients.has(/** @type {any} */ (fine)), true);
  assert.equal(hub.status().dropped, 1);
  assert.ok(writes.includes("ended"));
  assert.ok(writes.some((w) => String(w).includes('"topic":"trading"')));
  for (let i = 0; i < 6000; i += 1) hub.publish("x");
  assert.equal(hub.status().kept, 5000, "5,000 kept for tabs that slept");
});

/* ------------------------------------------------------------------------------------------------ the live-price planner */

test("planner: the most important first within Zerodha's 3,000; parked ones come back when room frees; each in the lightest mode it needs", async () => {
  const { KiteTicker } = require("../market/ticker");
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const sockets = [];
  class FakeWS extends EventEmitter {
    constructor() {
      super();
      /**
       * @type {any[]}
       */
      this.sent = [];
      sockets.push(this);
      setImmediate(() => this.emit("open"));
    }
    /**
     * @param {string} m
     */
    send(m) {
      this.sent.push(JSON.parse(m));
    }
    terminate() {}
  }
  const tk = new KiteTicker({ WebSocketImpl: FakeWS });
  tk.cap = 5; // small, so the test reads easily (Zerodha's is 3,000)
  tk.setCredentials("k", "t");
  tk.subscribe([1, 2, 3, 4], { mode: "quote", priority: "universe" });
  await sleep(10);
  const ws = sockets[0];
  assert.deepEqual(ws.sent, [{ a: "subscribe", v: [1, 2, 3, 4] }, { a: "mode", v: ["quote", [1, 2, 3, 4]] }]);
  ws.sent.length = 0;
  // a page and two open positions arrive: 7 wanted, 5 fit — the universe gives way
  tk.subscribe([10], { priority: "page" });
  tk.subscribe([20, 21], { mode: "full", priority: "position" });
  const st = tk.status();
  assert.equal(st.wanted, 7);
  assert.equal(st.subscribed, 5);
  assert.equal(st.parked, 2);
  assert.deepEqual(st.byMode, { full: 3, quote: 2, ltp: 0 });
  assert.ok(ws.sent.some((/** @type {any} */ m) => m.a === "unsubscribe"), "parked universe tokens were let go at Zerodha");
  // a full need on a quote token upgrades its mode; when it goes, the token drops back to quote
  ws.sent.length = 0;
  const keptUniverse = [...tk.active.entries()].filter(([, m]) => m === "quote").map(([t]) => t);
  tk.subscribe([keptUniverse[0]], { mode: "full", priority: "page" });
  assert.deepEqual(ws.sent, [{ a: "mode", v: ["full", [keptUniverse[0]]] }]);
  ws.sent.length = 0;
  tk.unsubscribe([keptUniverse[0]], { mode: "full", priority: "page" });
  assert.deepEqual(ws.sent, [{ a: "mode", v: ["quote", [keptUniverse[0]]] }]);
  // the positions close: the parked universe tokens come back
  ws.sent.length = 0;
  tk.unsubscribe([20, 21], { mode: "full", priority: "position" });
  assert.equal(tk.status().parked, 0);
  assert.equal(tk.status().subscribed, 5);
  assert.ok(ws.sent.some((/** @type {any} */ m) => m.a === "subscribe"));
  tk.close();
});

test("planner switched off: everything in full mode as before", async () => {
  const { setCurrent, getCurrent } = require("../flags");
  const { KiteTicker } = require("../market/ticker");
  const prev = getCurrent();
  setCurrent(new Flags({ env: { FLAG_TICK_PLANNER: "0" } }));
  try {
    /**
     * @type {any}
     */
    /** @type {any[]} */
    const sockets = [];
    class FakeWS extends EventEmitter {
      constructor() {
        super();
        /**
         * @type {any[]}
         */
        this.sent = [];
        sockets.push(this);
        setImmediate(() => this.emit("open"));
      }
      /**
       * @param {string} m
       */
      send(m) {
        this.sent.push(JSON.parse(m));
      }
      terminate() {}
    }
    const tk = new KiteTicker({ WebSocketImpl: FakeWS });
    tk.setCredentials("k", "t");
    tk.subscribe([1, 2], { mode: "quote", priority: "universe" });
    await sleep(10);
    assert.deepEqual(sockets[0].sent, [{ a: "subscribe", v: [1, 2] }, { a: "mode", v: ["full", [1, 2]] }]);
    tk.close();
  } finally {
    setCurrent(prev);
  }
});

/* ------------------------------------------------------------------------------------------------ end to end on the simulator */

test("end to end: hidden, frozen and offline tabs catch up exactly; the trading stream replays what a tab missed; alerts and once-only on the real routes", { timeout: 120000 }, async () => {
  const { boot, sse } = require("../perf/harness");
  const s = await boot({ size: 40, positions: 2 });
  try {
    // the warm start on the real app: ready, the account read through the simulator, the probe says so. (The background screener
    // step — the NIFTY 500's daily candles at Zerodha's 3 history calls a second — takes minutes; the load test measures it.)
    s.made.warmup.steps = s.made.warmup.steps.filter((/** @type {any} */ x) => !x.background);
    const st = await s.made.warmup.start();
    assert.equal(st.ready, true);
    const ready = await s.req("GET", "/api/ready");
    assert.equal(ready.status, 200);
    assert.equal(ready.json.ready, true);
    const steps = s.made.warmup.status().runs.length ? s.made.warmup.status().runs[0].steps : [];
    const acct = present(steps.find((x) => x.id === "account"));
    assert.equal(acct.ok, true, acct.note);
    // 1 Jan 2027: the held stocks by name (they were read from a field the rows do not have, so none was warmed)
    assert.match(acct.note, /^2 open positions/);
    const held = (await s.made.trading.positions()).net.filter((x) => x.quantity !== 0).map((x) => x.symbol);
    assert.deepEqual([.../** @type {{ _positions: Set<string> }} */ (/** @type {unknown} */ (s.made.warmup))._positions].sort(), held.sort());

    // three tabs on the live hub
    const tabs = /** @type {any[][]} */ ([[], [], []]);
    /** @param {number | null | undefined} [last] */
    const open = (/** @type {number} */ i, last) => sse(s.port, "/api/admin/live", s.admin, (ev) => tabs[i].push(ev), last != null ? { lastEventId: last } : {});
    const conns = [open(0), open(1), open(2)];
    await sleep(150);
    for (let i = 0; i < 5; i += 1) s.made.live.publish("system", "e2e");
    await sleep(100);
    const lastOf = (/** @type {number} */ i) => Number(present([...tabs[i]].reverse().find((e) => e.event === "change")).id);
    // tab 1 freezes / goes offline for a while (its connection is gone); tab 2 stays (hidden tabs keep the shared connection)
    const frozenAt = lastOf(1);
    conns[1].close();
    for (let i = 0; i < 120; i += 1) s.made.live.publish("trading", "e2e");
    await sleep(100);
    tabs[1].length = 0;
    conns[1] = open(1, frozenAt);
    await sleep(200);
    const got = tabs[1].filter((e) => e.event === "change").map((e) => Number(e.id));
    const want = tabs[2].filter((e) => e.event === "change" && Number(e.id) > frozenAt).map((e) => Number(e.id));
    assert.ok(want.length >= 120);
    assert.deepEqual(got.slice(0, want.length), want, "exactly what it missed, in order, no gaps, no repeats");
    // a tab from before a restart (another boot) is told to read everything again
    tabs[0].length = 0;
    conns[0].close();
    conns[0] = sse(s.port, `/api/admin/live?boot=deadbeef00&last=3`, s.admin, (ev) => tabs[0].push(ev));
    await sleep(150);
    assert.ok(tabs[0].some((e) => e.event === "resync"));
    conns.forEach((c) => c.close());

    // the trading stream: a tab that slept is sent the order updates and notices it missed
    /**
     * @type {import("../perf/harness").Ev[]}
     */
    /** @type {any[]} */
    const ts = [];
    let tconn = sse(s.port, "/api/admin/trading/stream", s.admin, (ev) => ts.push(ev));
    await sleep(150);
    const ticker = present(s.made.market.ticker);
    const upd = (/** @type {string} */ id, /** @type {string} */ status, extra = {}) => ticker.emit("text", { type: "order", data: { order_id: id, status, tradingsymbol: s.names[0], transaction_type: "SELL", quantity: 10, ...extra } });
    upd("E2E1", "OPEN");
    await sleep(80);
    const lastId = present([...ts].reverse().find((e) => e.event === "order")).id;
    assert.match(/** @type {NonNullable<typeof lastId>} */ (lastId), /^[0-9a-f]{8}\.\d+$/);
    tconn.close();
    upd("E2E1", "COMPLETE", { order_type: "SL-M", filled_quantity: 10, average_price: 101 });
    upd("E2E2", "REJECTED", { status_message: "RMS: margin" });
    s.made.trading.notice({ level: "danger", title: "Risk Guardian: test notice", text: "e2e" });
    /**
     * @type {import("../perf/harness").Ev[]}
     */
    /** @type {any[]} */
    const ts2 = [];
    tconn = sse(s.port, "/api/admin/trading/stream", s.admin, (ev) => ts2.push(ev), { lastEventId: lastId });
    await sleep(200);
    tconn.close();
    const replayed = ts2.filter((e) => e.event === "order" || e.event === "notice").map((e) => JSON.parse(e.data));
    assert.deepEqual(replayed.map((e) => (e.update ? `${e.update.id}:${e.update.status}` : `notice:${e.notice.title}`)), ["E2E1:COMPLETE", "E2E2:REJECTED", "notice:Risk Guardian: test notice"]);
    assert.ok(replayed.every((e) => e.replay === true));

    // those became critical alerts: the stop order's fill (nothing was held, so no "stop hit"), rejection, the danger notice — read by number, marked seen once for every tab
    const crit = await s.req("GET", "/api/admin/alerts/critical?after=0", { cookie: s.admin });
    assert.equal(crit.status, 200);
    const kinds = crit.json.items.map((/** @type {any} */ x) => x.kind);
    for (const k of ["fill", "rejected", "notice"]) assert.ok(kinds.includes(k), `${k} in ${kinds}`);
    assert.ok(crit.json.items.some((/** @type {any} */ x) => x.id === "order:E2E1:COMPLETE"));
    const top = crit.json.seq;
    const seen = await s.req("POST", "/api/admin/alerts/critical/seen", { cookie: s.admin, body: { seq: top } });
    assert.equal(seen.json.seen, top);
    assert.equal((await s.req("GET", "/api/admin/alerts/critical?after=0", { cookie: s.admin })).json.seen, top);

    // once-only on a real trading route: the same switch press from two tabs
    const k = { "idempotency-key": "switch-e2e-000001" };
    const p1 = await s.req("PUT", "/api/admin/trading/switch", /** @type {any} */ ({ cookie: s.admin, body: { on: false }, headers: k }));
    const p2 = await s.req("PUT", "/api/admin/trading/switch", /** @type {any} */ ({ cookie: s.admin, body: { on: false }, headers: k }));
    assert.equal(p1.status, p2.status);
    assert.equal(p2.headers["idempotent-replay"], "true");

    // the metrics a superadmin sees
    const m = await s.req("GET", "/api/admin/metrics", { cookie: s.admin });
    assert.equal(m.status, 200);
    assert.ok(Array.isArray(m.json.kite));
    assert.ok(m.json.live.keep >= 5000);
    assert.equal(m.json.warmup.ready, true);
  } finally {
    s.made.warmup.stop();
    await s.close();
  }
});
