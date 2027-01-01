"use strict";
// The Risk Guardian's in-depth review (6 Dec 2026): every defect the review reproduced, each as a test, and the interfaces the
// fixes build on — the trading lease (one server trades), reduce-only stops and exits, answers that never came ("uncertain"),
// and the Exit Guard's hand-over (exitInProgress / exitDone). Everything runs against the broker SIMULATOR in riskguardian/sim.js:
// no network, no real order. Each test turns the clock itself.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);

const { createApp } = require("../app");
const { BrokerSim } = require("../riskguardian/sim");
const { RiskGuardian, AUDIT, STATE, LIVE_WORDS } = require("../riskguardian/engine");
const { Feeds } = require("../riskguardian/feeds");
const PL = require("../riskguardian/plan");
const V = require("../riskguardian/venue");
const S = require("../riskguardian/synthetic");
const { SUPERADMIN_EMAIL } = require("../config");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";
const T0 = Date.parse("2026-12-07T05:00:00Z"); // Monday 10:30 AM IST: the market is open
const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST
const DAY = "2026-12-07";
const quiet = { log() {}, error() {}, warn() {} };

/**
 * @param {number} price
 */
function calmBars(price, { swing = 0.0012, wiggle = null, until = T0 } = {}) {
  const n = Math.floor((until - OPEN) / 60000);
  const closes = Array.from({ length: n }, (_, i) => Math.round(price * (1 + swing * Math.sin(i / 3)) * 20) / 20);
  return S.fromCloses(closes, { minutes: 1, start: OPEN, wiggle: wiggle === null ? price * 0.0004 : wiggle });
}

/** The whole app on the simulator, logged in to Kite (as in riskguardian-engine.test.js). */
async function boot({ live = false, stocks = { SBIN: 800, INFY: 1500 }, funds = 500000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-rgx-"));
  const clock = { t: T0 };
  const sim = new BrokerSim({ now: () => clock.t });
  sim.funds.opening = funds;
  for (const [sym, px] of Object.entries(stocks)) {
    sim.instrument("NSE", sym, { last: px, close: px });
    sim.history("NSE", sym, calmBars(px));
  }
  let nonce = "";
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "tok" },
    google: () => ({
      authUrl: ({ state, nonce: n }) => {
        nonce = n;
        return `https://accounts.google.com/fake?state=${state}`;
      },
      exchange: async (code) => ({ email: code, emailVerified: true, name: "T", picture: "", nonce }),
    }),
    holidayFetch: async () => {
      throw new Error("no network");
    },
    marketFetch: /** @type {any} */ (sim.fetch),
    marketGaps: { quote: 0, historical: 0, other: 0 },
    now: () => clock.t,
    log: quiet,
    flightWatch: false,
    alertWatch: false,
  });
  made.exitGuard.manual();
  made.riskGuardian.manual();
  const server = await new Promise((res) => {
    const x = made.app.listen(0, "127.0.0.1", () => res(x));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: any, body?: any }} */ { cookie, body } = {}) =>
    new Promise((resolve, reject) => {
      const h = {};
      if (cookie) h.cookie = cookie;
      if (method !== "GET") h["x-requested-with"] = "vpt";
      let payload;
      if (body !== undefined) {
        payload = JSON.stringify(body);
        h["content-type"] = "application/json";
        h["content-length"] = Buffer.byteLength(payload);
      }
      const r = http.request({ host: "127.0.0.1", port, method, path: url, headers: h }, (res) => {
        let text = "";
        res.on("data", (/** @type {any} */ c) => (text += c));
        res.on("end", () => {
          /** @type {any} */
          let j = null;
          try {
            j = JSON.parse(text);
          } catch (_) {
            /* not JSON */
          }
          const jar = (res.headers["set-cookie"] || []).map((/** @type {any} */ c) => c.split(";")[0]).filter((/** @type {any} */ c) => !/=$/.test(c)).join("; ");
          resolve({ status: res.statusCode, headers: res.headers, json: j, jar });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  await request("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const login = async (/** @type {string | number | boolean} */ email) => {
    const start = await request("GET", "/api/auth/google/start");
    const state = new URL(start.headers.location).searchParams.get("state");
    return (await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(email)}`, { cookie: start.jar })).jar;
  };
  const admin = await login(SUPERADMIN_EMAIL);
  await request("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
  let tokens = 123;
  const kiteLogin = async () => {
    const go = await request("GET", "/api/admin/market/kite/login", { cookie: admin });
    const st = new URLSearchParams(must(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
    await request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN${(tokens += 1)}&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  };
  await kiteLogin();
  const rg = made.riskGuardian;
  /**
   * @type {RiskGuardian[]}
   */
  /** @type {any[]} */
  const engines = [];
  const close = () =>
    new Promise((r) => {
      made.exitGuard.stop();
      rg.stop();
      for (const e of engines) e.stop();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  const RG = "/api/admin/trading/risk-guardian";
  const s = harness({ dir, sim, made, rg, request, admin, close, clock, RG, kiteLogin });
  s.switchOn = () => request("PUT", "/api/admin/trading/switch", { cookie: admin, body: { on: true } });
  s.goLive = async () => {
    await s.switchOn();
    const r = await request("PUT", `${RG}/mode`, { cookie: admin, body: { mode: "live", confirm: LIVE_WORDS } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };
  s.tick = async (ms = 3000) => {
    clock.t += ms;
    await rg.tick();
  };
  s.price = async (/** @type {string} */ symbol, /** @type {number} */ px, ms = 3000) => {
    sim.price("NSE", symbol, px);
    await s.tick(ms);
  };
  s.buy = (/** @type {any} */ symbol, /** @type {any} */ quantity, o = {}) => sim.manual({ symbol, side: "BUY", quantity, ...o });
  s.sell = (/** @type {any} */ symbol, /** @type {any} */ quantity, o = {}) => sim.manual({ symbol, side: "SELL", quantity, ...o });
  s.stops = (/** @type {string} */ symbol) => sim.live(symbol).filter((o) => o.status === "TRIGGER PENDING");
  s.qty = (/** @type {string} */ symbol, product = "MIS") => (sim.position(symbol, product) ? must(sim.position(symbol, product)).quantity : 0);
  s.pos = (/** @type {any} */ symbol, e = rg) => e.state().positions.find((/** @type {any} */ p) => p.symbol === symbol) || null;
  s.audit = (/** @type {any} */ kind) => made.store.docs.tail(AUDIT, 2000).filter((a) => !kind || a.kind === kind);
  s.ordersSent = () => sim.writes().filter((w) => /^\/(orders|gtt)\//.test(w.path));
  s.posts = () => sim.writes().filter((w) => w.method === "POST" && /^\/orders\//.test(w.path));
  s.gtts = () => sim.gtt.filter((g) => g.status === "active");
  /** A second engine on the same disk and broker: a restart (a new process). */
  s.newEngine = (o = {}) => {
    const e = new RiskGuardian({ trading: made.trading, feeds: new Feeds({ market: made.market, now: () => clock.t }), docs: made.store.docs, now: () => clock.t, log: quiet, ...o });
    e.manual();
    engines.push(e);
    return e;
  };
  /** Zerodha's holdings, as the simulator answers them from here on (raw Kite rows). */
  s.holdings = (/** @type {any} */ rows = []) => {
    const box = { rows };
    const route = sim._route.bind(sim);
    sim._route = async (u, method, form) => /** @type {any} */ ((method === "GET" && u.pathname === "/portfolio/holdings" ? { ok: true, status: 200, json: async () => ({ status: "success", data: box.rows }) } : route(u, method, form)));
    return box;
  };
  if (live) await s.goLive();
  return s;
}

const holding = (/** @type {string} */ symbol, /** @type {number} */ quantity, t1 = 0, average = 800) => ({ exchange: "NSE", tradingsymbol: symbol, instrument_token: 1, product: "CNC", quantity, t1_quantity: t1, average_price: average, last_price: average });

/* ------------------------------------------------------------------ r1: a reversed position */

test("r1 a position that reverses (long 100, 150 sold in Kite): the old SELL stop is withdrawn before the short gets its BUY stop — a fall never enlarges the short", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const old = s.stops("SBIN")[0];
  assert.equal(old.transaction_type, "SELL");
  s.sell("SBIN", 150); // Kite's own app
  await s.tick();
  assert.equal(s.qty("SBIN"), -50);
  assert.equal(must(s.sim.order(old.order_id)).status, "CANCELLED", "the stop facing the wrong way is gone");
  const now = s.stops("SBIN");
  assert.equal(now.length, 1);
  assert.equal(now[0].transaction_type, "BUY");
  assert.equal(now[0].pending_quantity, 50);
  assert.ok(now[0].trigger_price > 800, "a short's stop sits above the price");
  assert.equal(s.audit("exit").length, 0, "the new short was not closed on an inherited level");
  await s.price("SBIN", old.trigger_price - 0.5);
  await s.tick();
  assert.equal(s.qty("SBIN"), -50, "the fall through the old level sold nothing more");
});

test("r1 the planner: a stop of ours on the wrong side of the position is cancelled and never counted as cover", () => {
  const tag = V.tagFor("NSE:SBIN:MIS", DAY);
  const orders = [{ id: "9", status: "TRIGGER PENDING", side: "SELL", type: "SL-M", product: "MIS", quantity: 100, pending: 100, filled: 0, trigger: 794.8, tag }];
  const r = PL.plan({ pos: { exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: -50 }, orders: /** @type {any} */ (orders), want: /** @type {any} */ ({ type: "SL-M", trigger: 805.2, price: 0 }), tag, now: T0 });
  assert.equal(r.cover.covered, 0);
  assert.deepEqual(r.actions.map((a) => a.kind), ["place", "cancel"]);
  assert.equal(r.actions[0].side, "BUY");
  assert.equal(r.actions[1].wrongSide, true);
  assert.ok(!must(r.mem.ours).includes("9"));
});

/* ------------------------------------------------------------------ r2: an old note on a new trade */

test("r2 restart after the stop filled while the server was down: the remembered trail is dropped, and a later trade in the same stock gets a fresh one — not sold at once", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  for (const px of [804, 808, 812, 816]) await s.price("SBIN", px);
  const trig = s.stops("SBIN")[0].trigger_price;
  assert.ok(trig > 805);
  s.rg.stop(); // the process dies
  s.sim.price("NSE", "SBIN", trig - 0.2); // its stop fills at Zerodha meanwhile
  assert.equal(s.qty("SBIN"), 0);
  const again = s.newEngine();
  s.clock.t += 3000;
  await again.tick();
  assert.equal(again._saved.size, 0, "the note of a closed position is dropped");
  assert.ok(s.audit("forgotten").length >= 1);
  s.clock.t += 3600000;
  s.sim.price("NSE", "SBIN", 795);
  s.buy("SBIN", 100);
  s.clock.t += 3000;
  await again.tick();
  assert.equal(s.qty("SBIN"), 100, "the new trade is kept");
  const exitsAfter = s.audit("exit").filter((/** @type {any} */ a) => Date.parse(a.at) > T0 + 3600000);
  assert.equal(exitsAfter.length, 0);
  assert.ok(s.stops("SBIN")[0].trigger_price < 795, "its stop is worked out from the new entry");
});

test("r2 restart with a different trade already open (sold and bought again while down): the old trail is not laid over it", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  for (const px of [804, 808, 812, 816]) await s.price("SBIN", px);
  const stop = s.stops("SBIN")[0];
  s.rg.stop();
  // while it is down the owner closes it, cancels its stop, and buys again lower
  s.sell("SBIN", 100);
  Object.assign(must(s.sim.order(stop.order_id)), { status: "CANCELLED", cancelled_quantity: 100, pending_quantity: 0 });
  s.sim.price("NSE", "SBIN", 795);
  s.buy("SBIN", 100);
  const again = s.newEngine();
  s.clock.t += 3000;
  await again.tick();
  assert.equal(s.qty("SBIN"), 100, "not sold on the old trail's level");
  assert.equal(s.audit("not-restored").length, 1);
  assert.ok(s.stops("SBIN").length === 1 && s.stops("SBIN")[0].trigger_price < 795);
});

/* ------------------------------------------------------------------ r3, r4: the kill switch and a mode change mid-look */

test("r3 the Kill Switch pressed while a look is under way: the look sends nothing more, nothing is left resting, no short follows", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.clock.t += 3000;
  const look = s.rg.tick(); // in flight
  const out = await s.rg.kill("owner@test");
  await look;
  assert.equal(s.rg.settings().mode, "off");
  assert.equal(s.qty("SBIN"), 0);
  assert.equal(s.sim.live().length, 0, "no stop placed after Exit All read the book");
  s.clock.t += 60000;
  s.sim.price("NSE", "SBIN", 780);
  await s.rg.tick();
  assert.equal(s.qty("SBIN"), 0);
  assert.ok(out.results.some((/** @type {any} */ x) => x.kind === "exit" && x.ok));
});

test("r3 the Kill Switch: an engine stop that lands after Exit All has read the book (a request already on its way) is swept up", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const tag = V.tagFor("NSE:SBIN:MIS", DAY);
  const real = s.made.trading;
  // Exit All runs; right after it a stop of the engine's that was already on its way lands at Zerodha
  s.rg.trading = new Proxy(real, {
    get(target, k) {
      if (k === "exitAll")
        return async (/** @type {any} */ ...a) => {
          const r = await target.exitAll(.../** @type {[any, any]} */ (a));
          s.sim._place("regular", { exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "SL-M", product: "MIS", quantity: "100", trigger_price: "790", validity: "DAY", market_protection: "-1", tag }, { by: "api" });
          return r;
        };
      const v = target[/** @type {keyof typeof target} */ (k)];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const out = await s.rg.kill("owner@test");
  assert.equal(s.qty("SBIN"), 0);
  assert.equal(s.sim.live().length, 0, "the late stop was cancelled by the sweep");
  assert.equal(s.audit("kill-sweep").length, 1);
  assert.ok(out.results.some((/** @type {any} */ x) => x.kind === "cancel" && x.ok));
  s.sim.price("NSE", "SBIN", 780);
  assert.equal(s.qty("SBIN"), 0, "nothing left to open a short");
});

test("r4 the mode changed (Live → Paper) while a look is under way: nothing real is sent after the switch", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.clock.t += 3000;
  const look = s.rg.tick();
  await s.rg.setMode("paper", {}, "owner@test");
  await look;
  assert.equal(s.rg.settings().mode, "paper");
  assert.equal(s.ordersSent().length, 0, "the look in flight sent nothing in the old mode");
  s.sell("SBIN", 100);
  await s.tick();
  await s.tick();
  assert.equal(s.sim.live().length, 0, "nothing was left at Zerodha unmanaged");
});

/* ------------------------------------------------------------------ r5, r11: delivery shares and their GTTs */

test("r5 delivery shares carried overnight move to the holdings: their GTT stays, is cut when some are sold, and goes when all are", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 50, { product: "CNC" });
  await s.tick();
  const g = s.gtts()[0];
  assert.ok(g);
  const trig = g.condition.trigger_values[0];
  // the next morning Kite shows the shares in the holdings, not in the positions; the session is new
  s.clock.t += 24 * 3600000;
  s.sim.positions.delete("NSE:SBIN:CNC");
  const box = s.holdings([holding("SBIN", 0, 50)]);
  await s.kiteLogin();
  await s.rg.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === g.id)).status, "active", "the shares are still held: the GTT stays");
  assert.equal(s.audit("gtt-delete").length, 0);
  assert.equal(s.pos("SBIN").holding, 50);
  box.rows = [holding("SBIN", 0, 30)]; // 20 sold
  await s.tick();
  const cut = must(s.sim.gtt.find((x) => x.id === g.id));
  assert.equal(cut.status, "active");
  assert.equal(cut.orders[0].quantity, 30, "cut to what is held");
  assert.equal(cut.condition.trigger_values[0], trig, "at its own trigger: never loosened");
  box.rows = [];
  await s.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === g.id)).status, "deleted", "all sold: the GTT goes");
});

test("r5 a restart on the next morning: delivery shares in the holdings are looked after again from the saved note", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 50, { product: "CNC" });
  await s.tick();
  const g = s.gtts()[0];
  s.rg.stop();
  s.clock.t += 24 * 3600000;
  s.sim.positions.delete("NSE:SBIN:CNC");
  const box = s.holdings([holding("SBIN", 50, 0)]);
  await s.kiteLogin();
  const again = s.newEngine();
  await again.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === g.id)).status, "active");
  assert.equal(again.trackers.size, 1);
  box.rows = [];
  s.clock.t += 3000;
  await again.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === g.id)).status, "deleted");
});

test("r11 the owner's own GTT on delivery holdings is not taken over: the engine's GTT goes beside it and leaves with today's position", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.sim.gtt.push({ id: 9001, status: "active", type: "single", condition: { exchange: "NSE", tradingsymbol: "SBIN", trigger_values: [700], last_price: 800 }, orders: [{ exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", quantity: 200, order_type: "LIMIT", product: "CNC", price: 695 }], created_at: "2026-11-01 10:00:00", updated_at: "2026-11-01 10:00:00" });
  s.holdings([holding("SBIN", 200, 0, 600)]);
  s.buy("SBIN", 50, { product: "CNC" });
  await s.tick();
  const own = must(s.sim.gtt.find((x) => x.id === 9001));
  assert.equal(own.orders[0].quantity, 200, "the owner's GTT keeps its size");
  assert.equal(own.condition.trigger_values[0], 700, "and its trigger");
  const mine = s.gtts().filter((/** @type {any} */ x) => x.id !== 9001);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].orders[0].quantity, 50);
  s.sell("SBIN", 50, { product: "CNC" });
  await s.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === mine[0].id)).status, "deleted");
  assert.equal(must(s.sim.gtt.find((x) => x.id === 9001)).status, "active", "the owner's GTT is untouched");
});

test("suspected: a delivery sale out of the holdings shows as a negative CNC row — it is no short, and no BUY stop is put on it", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.holdings([{ ...holding("INFY", 10, 0, 1400), instrument_token: 2, last_price: 1500 }]);
  s.sell("INFY", 10, { product: "CNC" });
  assert.equal(s.qty("INFY", "CNC"), -10);
  await s.tick();
  await s.tick();
  assert.equal(s.ordersSent().length, 0, "nothing placed: a BUY stop would buy the shares back");
  assert.equal(s.gtts().length, 0);
  assert.equal(s.rg.trackers.size, 0);
});

test("r11 the GTT planner: another product's GTT is not this position's; the owner's other GTTs on an F&O position are left out of ours", () => {
  const pos = { exchange: "NSE", symbol: "SBIN", product: "CNC", quantity: 50 };
  const holdingsGtt = { id: 1, status: "active", exchange: "NSE", symbol: "SBIN", side: "SELL", legs: 1, quantity: 200, trigger: 700, price: 695, product: "CNC" };
  const r = PL.planGtt({ pos, gtts: [/** @type {any} */ (holdingsGtt)], want: /** @type {any} */ ({ trigger: 794.8, price: 790, ok: true }), now: T0 });
  assert.deepEqual(r.actions.map((a) => [a.kind, a.quantity]), [["gtt-place", 50]], "not adopted (another size), not rewritten");
  const mis = PL.planGtt({ pos: { ...pos, product: "NRML" }, gtts: [/** @type {any} */ ({ ...holdingsGtt, product: "CNC" })], want: /** @type {any} */ ({ trigger: 794.8, price: 790, ok: true }), now: T0 });
  assert.deepEqual(mis.actions.map((a) => a.kind), ["gtt-place"], "a CNC GTT is not an NRML position's");
  const fo = { exchange: "NFO", symbol: "NIFTYFUT", product: "NRML", quantity: 150 };
  const theirs = { id: 2, status: "active", exchange: "NFO", symbol: "NIFTYFUT", side: "SELL", legs: 1, quantity: 75, trigger: 23000, price: 22990, product: "NRML" };
  const f = PL.planGtt({ pos: fo, gtts: [/** @type {any} */ (theirs), { ...theirs, id: 3, quantity: 25 }], want: /** @type {any} */ ({ trigger: 23100, price: 23090, ok: true }), now: T0 });
  assert.deepEqual(f.actions.map((a) => [a.kind, a.quantity]), [["gtt-place", 50]], "ours covers only what the owner's two leave");
  const all = PL.planGtt({ pos: fo, gtts: [/** @type {any} */ (theirs), { ...theirs, id: 3, quantity: 75 }], want: /** @type {any} */ ({ trigger: 23100, price: 23090, ok: true }), mem: /** @type {any} */ ({ gtt: 9 }), now: T0 });
  assert.equal(all.actions.length, 0);
  assert.equal(all.cover.covered, 150);
});

/* ------------------------------------------------------------------ r6: positions behind the order book */

test("r6 Zerodha's positions lag behind a stop that has just filled: nothing is sold on the stale row — never a reverse position", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const trig = s.stops("SBIN")[0].trigger_price;
  const route = s.sim._route.bind(s.sim);
  const frozen = await (await route(new URL("https://api.kite.trade/portfolio/positions"), "GET", /** @type {any} */ (null))).json();
  const until = s.clock.t + 8000;
  s.sim._route = async (u, method, form) => /** @type {any} */ ((method === "GET" && u.pathname === "/portfolio/positions" && s.clock.t < until ? { ok: true, status: 200, json: async () => frozen } : route(u, method, form)));
  s.sim.price("NSE", "SBIN", trig - 0.3); // the stop fills at Zerodha; the positions still say 100
  assert.equal(s.qty("SBIN"), 0);
  const n = s.posts().length;
  await s.tick(1000);
  await s.tick(3000);
  assert.equal(s.posts().length, n, "no exit on the stale row");
  assert.ok(s.audit("lagging").length >= 1);
  assert.equal(s.rg._urgent(s.clock.t), true, "looked at again soon");
  await s.tick(5000); // the positions catch up
  assert.equal(s.qty("SBIN"), 0, "flat, not short");
  assert.equal(s.posts().length, n);
  assert.equal(s.rg.trackers.size, 0);
});

/* ------------------------------------------------------------------ r7: Paper's polling */

test("r7 Paper: once the pretend stop is hit (the real position kept) the engine is not 'unsettled' — it does not poll Zerodha every 0.7 s", async (t) => {
  const s = await boot({ live: false });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  await s.price("SBIN", s.pos("SBIN").stop - 0.5);
  const tr = [...s.rg.trackers.values()][0];
  assert.equal(tr.paper.qty, 0);
  assert.equal(tr.qty, 100);
  assert.equal(s.rg._urgent(s.clock.t), false);
  // and in Live an uncovered position is still urgent
  tr.cover = { qty: 100, covered: 0, stop: null, by: "none" };
  assert.equal(s.rg._urgent(s.clock.t, { ...s.rg.settings(), mode: "live" }), true);
});

/* ------------------------------------------------------------------ r8, r9: the pre-trade check and the capital */

test("r8 a locked day: a delivery SELL of shares already in the holdings is let through — it only reduces risk", async (t) => {
  const s = await boot({ live: true, funds: 100000 });
  t.after(s.close);
  // (27 Dec 2026: the Loss Shield locks the same day and would answer the second order first, with its own code; it is
  // switched off here to see the GUARDIAN's answer. The shield's own "more than you hold is a new position" is in trading.test.js)
  await s.made.trading.setShield({ enabled: false }, "test");
  s.holdings([{ ...holding("INFY", 10, 0, 1400), instrument_token: 2, last_price: 1500 }]);
  s.buy("SBIN", 100);
  await s.tick();
  for (const o of s.sim.live()) must(s.sim.order(o.order_id)).trigger_price = 100;
  await s.price("SBIN", 778);
  assert.equal(must(must(s.rg.state().day).lock).kind, "loss");
  const r = await s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "SELL", type: "LIMIT", product: "CNC", quantity: 10, price: 1500, confirm: true, clientRef: "rg-indepth-ref-0001" }, "owner@test");
  assert.ok(r.orderId);
  // more than is held is still a new position, and still refused
  await assert.rejects(s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "SELL", type: "LIMIT", product: "CNC", quantity: 11, price: 1500, confirm: true, clientRef: "rg-indepth-ref-0002" }, "owner@test"), (/** @type {any} */ e) => e.code === "rg_rejected");
});

test("r9 Zerodha's funds cannot be read and no capital is known: the owner is told the loss limit is not enforced, and Live refuses new entries", async (t) => {
  const s = await boot({ live: true, funds: 100000 });
  t.after(s.close);
  s.sim.fail({ method: "GET", path: /^\/user\/margins$/, times: 1e9, status: 403, message: "Insufficient permission for that call.", type: "PermissionException" });
  s.buy("SBIN", 100);
  await s.tick();
  await s.tick();
  const said = s.rg.state().alerts.filter((/** @type {any} */ a) => /Capital unknown/.test(a.title));
  assert.equal(said.length, 1, "said once");
  assert.equal(said[0].level, "danger");
  /** @type {any} filled by a callback below */ let err = null;
  // 31 Dec 2026: the Loss Shield speaks first now: with no capital it cannot measure the order either, and opens nothing new
  await s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: "rg-indepth-ref-0002" }, "owner@test").catch((e) => (err = e));
  assert.equal(err && err.code, "shield_unread");
  assert.match(must(err).message, /capital could not be read/);
  // and with the shield switched off the Guardian refuses it by its own rule, as before
  await s.made.trading.setShield({ enabled: false }, "owner@test");
  err = null;
  await s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: "rg-indepth-ref-0003" }, "owner@test").catch((e) => (err = e));
  assert.ok(err, "refused");
  assert.equal(err.code, "rg_rejected");
  assert.match(err.message, /Capital/);
  // closing what is held is never blocked
  const out = await s.made.trading.place({ exchange: "NSE", symbol: "SBIN", side: "SELL", type: "LIMIT", product: "MIS", quantity: 100, price: 800, confirm: true, clientRef: "rg-indepth-ref-0004" }, "owner@test");
  assert.ok(out.orderId);
});

test("r9 the last capital read stands in when the funds cannot be read: the daily loss limit still locks the day", async (t) => {
  const g = await boot({ live: true, funds: 250000 });
  t.after(g.close);
  await g.tick();
  assert.equal(g.made.store.docs.read(STATE, null).capitalGood.value, 250000, "a capital read is written down for the next time");

  const s = await boot({ live: true, funds: 100000 });
  t.after(s.close);
  s.rg._capitalGood = { value: 100000, at: s.clock.t - 3 * 3600000 }; // read the day before
  s.sim.fail({ method: "GET", path: /^\/user\/margins$/, times: 1e9, status: 403, message: "Insufficient permission for that call.", type: "PermissionException" });
  s.buy("SBIN", 100);
  await s.tick();
  for (const o of s.sim.live()) must(s.sim.order(o.order_id)).trigger_price = 100;
  await s.price("SBIN", 775);
  const d = must(s.rg.state().day);
  assert.equal(d.capital, 100000);
  assert.equal(d.lock && d.lock.kind, "loss");
  assert.equal(s.qty("SBIN"), 0, "closed by the lock");
  assert.equal(s.rg.state().alerts.filter((/** @type {any} */ a) => /last figure read stands in/.test(a.title)).length, 1);
});

/* ------------------------------------------------------------------ r10: the session lost */

test("r10 the Kite session is lost mid-session with a position open: one danger alert for the spell (Telegram too), and a word when it is back", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const told = [];
  s.rg.notify = (/** @type {any} */ line) => told.push(line);
  s.rg._settings = { ...s.rg.settings(), alerts: { ...s.rg.settings().alerts, telegram: true } };
  s.buy("SBIN", 100);
  await s.tick();
  s.sim.fail({ method: "GET", path: /^\/portfolio\/positions$/, times: 1, status: 403, message: "Incorrect api_key or access_token.", type: "TokenException" });
  for (let i = 0; i < 12; i++) await s.price("SBIN", 800 + i);
  await new Promise((r) => setImmediate(r));
  const lost = s.rg.state().alerts.filter((/** @type {any} */ a) => /not connected/.test(a.title));
  assert.equal(lost.length, 1, "one alert, not one a look");
  assert.equal(lost[0].level, "danger");
  assert.equal(told.filter((l) => /not connected/.test(l)).length, 1);
  await s.kiteLogin();
  await s.tick();
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => /connected again/.test(a.title)));
  assert.equal(s.rg.state().offline, null);
});

/* ------------------------------------------------------------------ suspected ones, reproduced */

test("suspected: a stop Zerodha will not change any more (its count lost in a restart) is replaced — not asked again and again", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const stop = s.stops("SBIN")[0];
  must(s.sim.order(stop.order_id))._mods = 25; // Zerodha's own count, which the engine no longer knows
  await s.price("SBIN", 806);
  await s.price("SBIN", 812);
  await s.price("SBIN", 816);
  const refused = s.sim.sent("modify").length;
  assert.ok(refused >= 1);
  assert.equal(must(s.sim.order(stop.order_id)).status, "CANCELLED", "replaced");
  const now = s.stops("SBIN");
  assert.equal(now.length, 1);
  assert.ok(now[0].trigger_price > stop.trigger_price);
  assert.equal(now[0].pending_quantity, 100);
  assert.ok(s.audit("mods-exhausted").length >= 1);
  assert.ok(s.sim.sent("modify").filter((w) => w.path.endsWith(stop.order_id)).length <= 2, "the refused order was not asked again and again");
});

test("suspected: a GTT placed a moment after the last save is written down at once — a restart right after still removes it with its position", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick(); // saved now
  s.buy("INFY", 10, { product: "CNC" });
  await s.tick(500); // inside the save throttle
  const g = s.gtts()[0];
  assert.ok(g);
  const saved = s.made.store.docs.read(STATE, null).trackers.find((/** @type {any} */ x) => x.key === "NSE:INFY:CNC");
  assert.ok(saved, "the position is on the disk");
  assert.equal(saved.gmem.gtt, g.id, "with its GTT");
  s.rg.stop(); // the process dies
  s.sell("INFY", 10, { product: "CNC" });
  const again = s.newEngine();
  s.clock.t += 3000;
  await again.tick();
  assert.equal(must(s.sim.gtt.find((x) => x.id === g.id)).status, "deleted", "not left behind to sell shares held elsewhere");
});

test("suspected: Zerodha's order budget nearly spent (exits only) — a stop that cannot be placed counts as failed, so the deadline still closes the position", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.rg._counts.day = DAY;
  s.rg._counts.minute = Array.from({ length: V.PER_MINUTE - 100 }, () => T0 + 10 * 60000);
  s.buy("SBIN", 100);
  await s.tick(0);
  assert.equal(s.stops("SBIN").length, 0);
  for (let i = 0; i < 6; i++) await s.tick(1000);
  assert.equal(s.qty("SBIN"), 0, "closed after the deadline (exits are still sent)");
  assert.match(s.audit("exit").filter((/** @type {any} */ a) => a.ok)[0].why, /could not be placed/);
});

/* ------------------------------------------------------------------ the trading lease */

test("lease: a second server stands by — nothing sent, ONE alert in the lease's own words; when it holds the lease again the stop already resting is adopted, never doubled", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  const WHY = "Another DrishtiAI server is running on this account (test host, process 1). This one stands by.";
  const box = { ok: false };
  s.rg.lease = /** @type {any} */ ({ held: () => box.ok, why: () => WHY });
  s.buy("SBIN", 100);
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(s.ordersSent().length, 0, "standing by: nothing sent");
  const said = () => s.rg.state().alerts.filter((/** @type {any} */ a) => `${a.title} ${a.text}`.includes(WHY));
  assert.equal(said().length, 1, "one alert a spell");
  assert.ok(s.rg.state().standby);
  // meanwhile the server that trades placed the stop
  s.sim._place("regular", { exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "SL-M", product: "MIS", quantity: "100", trigger_price: "790", validity: "DAY", market_protection: "-1", tag: V.tagFor("NSE:SBIN:MIS", DAY) }, { by: "api" });
  box.ok = true;
  await s.tick();
  assert.equal(said().length, 0, "the alert goes when the lease is held again");
  assert.equal(s.rg.state().standby, null);
  assert.equal(s.stops("SBIN").length, 1, "adopted");
  assert.equal(s.posts().length, 0, "nothing placed twice");
  assert.equal(s.pos("SBIN").cover.by, "ours");
  // the owner's own press does not ask the lease
  box.ok = false;
  await s.tick();
  await s.rg.kill("owner@test");
  assert.equal(s.qty("SBIN"), 0);
});

/* ------------------------------------------------------------------ reduce-only and uncertain answers */

test("reduce-only: a stop that would no longer close anything is refused by the trading service — taken as 'already closed', no refusal storm, no exit", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sell("SBIN", 100); // closed at Zerodha
  const stale = { exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 100, multiplier: 1, average: 800, last: 800, buyQty: 0, sellQty: 0, dayBuyQty: 0, daySellQty: 0 };
  const real = s.made.trading;
  s.rg.trading = new Proxy(real, {
    get(target, k) {
      if (k === "positions") return async () => ({ net: [stale], day: [stale] }); // the engine's own reading is behind
      const v = target[/** @type {keyof typeof target} */ (k)];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  for (let i = 0; i < 5; i++) await s.tick(1500);
  assert.equal(s.stops("SBIN").length, 0);
  assert.equal(s.qty("SBIN"), 0, "never short");
  assert.equal(s.audit("exit").length, 0, "no deadline exit");
  assert.equal(s.rg.state().alerts.filter((/** @type {any} */ a) => /refused/.test(a.title)).length, 0);
  assert.ok(s.audit("not-needed").length >= 1);
});

test("uncertain: a stop whose answer never came is looked for before it is placed again — exactly one stop, no exit", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, thrown: true, message: "socket hang up" }); // did NOT land
  await s.tick(0);
  assert.equal(s.stops("SBIN").length, 0);
  await s.tick(700);
  await s.tick(700);
  assert.equal(s.sim.sent("place").length, 1, "not sent again while it may still show");
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => /did not confirm the stop/.test(a.title)));
  await s.tick(1000);
  assert.equal(s.stops("SBIN").length, 1, "placed once it is clearly not there");
  assert.equal(s.sim.sent("place").length, 2);
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
  assert.equal(s.audit("exit").length, 0);
});

test("uncertain: an exit whose answer never came is looked for (about five seconds) before another is sent — never two exits", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const trig = s.stops("SBIN")[0].trigger_price;
  s.sim.locked.add("NSE:SBIN");
  await s.price("SBIN", trig - 12); // the stop fires and rests unfilled
  s.sim.locked.delete("NSE:SBIN");
  await s.tick(1000);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, thrown: true, message: "socket hang up" });
  await s.tick(2500); // stuck: withdrawn, and the exit's answer is lost
  const n = s.posts().length;
  assert.equal(s.qty("SBIN"), 100);
  await s.tick(1000);
  await s.tick(1000);
  await s.tick(1000);
  assert.equal(s.posts().length, n, "no second exit while the first may still show");
  await s.tick(2500);
  assert.equal(s.qty("SBIN"), 0, "closed once it was clearly not there");
  assert.equal(s.posts().length, n + 1);
  await s.tick();
  assert.equal(s.qty("SBIN"), 0, "never short");
});

test("uncertain: an exit whose answer was lost but which landed is found by the position's tag — not sent a second time", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const trig = s.stops("SBIN")[0].trigger_price;
  s.sim.locked.add("NSE:SBIN"); // nobody on the other side: the stop fires and rests, and so will the exit
  await s.price("SBIN", trig - 12);
  await s.tick(1000);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, after: true, thrown: true, message: "socket hang up" });
  await s.tick(2500); // stuck: withdrawn; the exit lands but its answer is lost
  const resting = s.sim.live("SBIN").filter((o) => o.order_type === "MARKET");
  assert.equal(resting.length, 1, "the exit is at Zerodha");
  const n = s.posts().length;
  await s.tick(1000);
  assert.equal(s.posts().length, n, "found: nothing sent again");
  assert.equal(s.audit("exit-found").length, 1);
  s.sim.locked.delete("NSE:SBIN");
  await s.price("SBIN", trig - 12.5);
  await s.tick();
  assert.equal(s.qty("SBIN"), 0, "it filled: flat, never short");
});

test("uncertain: a GTT whose answer never came but which landed is found and taken as the position's — none placed twice, removed with it", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.sim.fail({ method: "POST", path: /^\/gtt\/triggers$/, times: 1, after: true, thrown: true, message: "socket hang up" });
  s.buy("SBIN", 50, { product: "CNC" });
  await s.tick();
  assert.equal(s.gtts().length, 1, "it is at Zerodha");
  await s.tick();
  await s.tick();
  assert.equal(s.gtts().length, 1, "found, not placed again");
  assert.ok(s.audit("gtt-found").length === 1);
  s.sell("SBIN", 50, { product: "CNC" });
  await s.tick();
  assert.equal(s.gtts().length, 0, "known as the position's: removed with it");
});

/* ------------------------------------------------------------------ the Exit Guard's hand-over */

test("hand-over: the Guardian's stop turned into the Exit Guard's LIMIT is left alone (no cancel, no market exit, no new stop); after exitDone it is adopted back", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const stop = s.stops("SBIN")[0];
  const r = s.rg.exitInProgress({ exchange: "NSE", symbol: "SBIN", product: "MIS", orderId: stop.order_id, by: "exit guard" });
  assert.equal(r.ok, true);
  await s.made.trading.modify("regular", stop.order_id, { type: "LIMIT", price: 805, confirm: true, clientRef: "xg-indepth-0001" }, "owner@test");
  assert.equal(must(s.sim.order(stop.order_id)).status, "OPEN");
  const before = s.ordersSent().length;
  for (let i = 0; i < 4; i++) await s.tick(); // far past the few seconds a fired stop is given
  assert.equal(s.ordersSent().length, before, "nothing cancelled, changed, placed or sold");
  assert.equal(s.qty("SBIN"), 100);
  assert.equal(must(s.sim.order(stop.order_id)).status, "OPEN");
  assert.ok(s.pos("SBIN").handover);
  // the Exit Guard puts its stop back and is done
  Object.assign(must(s.sim.order(stop.order_id)), { order_type: "SL-M", status: "TRIGGER PENDING", price: 0 });
  assert.deepEqual(s.rg.exitDone(stop.order_id), { ok: true, found: true });
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
  assert.equal(s.posts().length, 1, "adopted back: no second stop");
  assert.equal(s.pos("SBIN").cover.by, "ours");
  assert.equal(s.pos("SBIN").handover, null);
});

test("hand-over: a new LIMIT exit for part of the position — nothing changes until its order is known, then our stop is kept to what it leaves", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const stop = s.stops("SBIN")[0];
  assert.equal(s.rg.exitInProgress({ exchange: "NSE", symbol: "SBIN", product: "MIS", orderId: null, by: "exit guard" }).ok, true);
  const n0 = s.ordersSent().length;
  await s.tick();
  assert.equal(s.ordersSent().length, n0, "its order is not known yet: nothing is changed");
  const lim = await s.made.trading.exit({ exchange: "NSE", symbol: "SBIN", product: "MIS", type: "LIMIT", price: 810, quantity: 40, confirm: true, clientRef: "xg-indepth-0002" }, "owner@test");
  s.rg.exitInProgress({ exchange: "NSE", symbol: "SBIN", product: "MIS", orderId: lim.orderId, by: "exit guard" });
  await s.tick();
  assert.equal(must(s.sim.order(stop.order_id)).pending_quantity, 60, "the stop beside it covers only what it leaves");
  await s.made.trading.cancel("regular", lim.orderId, { clientRef: "xg-indepth-0003" }, "owner@test"); // given up
  s.rg.exitDone(lim.orderId);
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
  assert.equal(s.stops("SBIN")[0].pending_quantity, 100, "the whole position again");
});

test("hand-over: outside Live it is a no-op that says so; bad input is refused; an unknown order id is harmless", async (t) => {
  const s = await boot({ live: false });
  t.after(s.close);
  const r = s.rg.exitInProgress({ exchange: "NSE", symbol: "SBIN", product: "MIS", orderId: "2612070002", by: "exit guard" });
  assert.equal(r.ok, true);
  assert.equal(r.noop, true);
  assert.equal(s.rg.exitInProgress({ exchange: "", symbol: "SBIN", product: "MIS" }).ok, false);
  assert.equal(s.rg.exitInProgress({ exchange: "NSE", symbol: "SBIN", product: "MIS", orderId: "not an id!" }).ok, false);
  assert.deepEqual(s.rg.exitDone("123456"), { ok: true, found: false });
  assert.equal(s.rg.exitDone("").ok, false);
  // a hand-over ends by itself
  s.clock.t += 11 * 60000;
  await s.tick();
  assert.deepEqual(s.rg.state().handovers, []);
});

/* ------------------------------------------------------------------ 31 Dec 2026: beside the owner's own target */

test("a target of the owner's waits: the stop covers the rest, moves with the price, and nothing is asked for in vain", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  await s.made.trading.exit({ exchange: "NSE", symbol: "SBIN", product: "MIS", type: "LIMIT", price: 812, quantity: 60, confirm: true, clientRef: "xg-indepth-0101" }, "owner@test");
  for (let i = 0; i < 6; i += 1) await s.tick(1000);
  assert.equal(s.stops("SBIN")[0].pending_quantity, 40);
  assert.equal(s.audit("not-needed").length, 0, "no stop is asked for on shares the target already closes");
  assert.equal(s.pos("SBIN").cover.leaving, 60);
  assert.equal(s.pos("SBIN").protected, false, "the page does not call them protected");
  // new shares fill while it waits: they get their stop
  s.buy("SBIN", 7);
  for (let i = 0; i < 3; i += 1) await s.tick(1000);
  assert.equal(s.stops("SBIN").reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0), 47);
  // the target is taken back: the whole position is covered again
  const lim = must(s.sim.live("SBIN").find((o) => o.order_type === "LIMIT"));
  await s.made.trading.cancel("regular", lim.order_id, { clientRef: "xg-indepth-0102" }, "owner@test");
  for (let i = 0; i < 3; i += 1) await s.tick(1000);
  assert.equal(s.stops("SBIN").reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0), 107);
});

test("a target for the whole position: when the price falls through the stop it is withdrawn and the position closed at that look", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const stop = s.pos("SBIN").stop;
  await s.made.trading.exit({ exchange: "NSE", symbol: "SBIN", product: "MIS", type: "LIMIT", price: 812, confirm: true, clientRef: "xg-indepth-0103" }, "owner@test");
  for (let i = 0; i < 8; i += 1) await s.tick(1000);
  assert.equal(s.qty("SBIN"), 100, "waiting for the target is not a reason to close");
  assert.equal(s.stops("SBIN").length, 0);
  await s.price("SBIN", stop - 1);
  assert.equal(s.qty("SBIN"), 0, "closed at once, not after the seconds an order at work is given");
  assert.equal(s.sim.live("SBIN").length, 0, "and the target is not left behind");
});

test("plan: a stop is wanted for what no exit of the owner's closes", () => {
  const pos = { exchange: "NSE", symbol: "SBIN", product: "MIS", quantity: 20 };
  /** @param {any} [x] */
  const order = (x) => ({ id: "1", exchange: "NSE", symbol: "SBIN", product: "MIS", side: "SELL", status: "OPEN", type: "LIMIT", quantity: 12, pending: 12, filled: 0, price: 812, variety: "regular", ...x });
  const want = { side: "SELL", type: "SL-M", trigger: 790 };
  const go = (/** @type {any[]} */ orders) => PL.plan({ pos, orders, want: /** @type {any} */ (want), now: 1000 });
  const some = go([order()]);
  assert.deepEqual(some.actions.map((a) => [a.kind, a.quantity]), [["place", 8]]);
  assert.equal(some.cover.leaving, 12);
  const all = go([order({ quantity: 20, pending: 20 })]);
  assert.deepEqual(all.actions, []);
  assert.equal(all.mem.unprotectedSince, null, "no countdown to a market exit runs");
  assert.deepEqual(go([]).actions.map((a) => [a.kind, a.quantity]), [["place", 20]]);
  assert.equal(go([order({ side: "BUY" })]).actions[0].quantity, 20, "an entry that waits closes nothing");
});

/* ------------------------------------------------------------------ 1 January 2027: who looks after the position now */

/** The owner approves an exit of 100 SBIN bought at 800, at 796. */
async function approved(/** @type {any} */ s, rule = "trade") {
  const eg = s.made.exitGuard;
  const pos = { key: "NSE:SBIN:MIS", symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", qty: 100, avg: 800, entryAt: s.clock.t };
  s.sim.price("NSE", "SBIN", 796);
  const w = { pos, mem: null, quote: { last: 796, bid: 795.95, ask: 796.05, at: s.clock.t }, last: null };
  eg.watch.set(pos.key, w);
  const p = eg._propose(w, { best: 800, bestAt: null, run: 0, pull: 4, need: 1, R: 4, spike: false, score: 0, wanted: 0, checks: [], reasons: [], mode: "x", givebackPct: 0 }, s.clock.t, null, { rule, reasons: ["x"], shield: { tradeCap: 100, stop: 797 } });
  return { eg, p, press: () => eg.approve(p.id, { clientRef: "press-0001-aa", seen: p.price.touch }, "owner@test") };
}

test("an approved exit that misses, with the price past the stop it was made from: the Risk Guardian closes the position at once", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  await s.tick();
  // as at Zerodha: a selling stop above the price is refused
  const route = s.sim._route.bind(s.sim);
  s.sim._route = async (/** @type {any} */ u, /** @type {any} */ m, /** @type {any} */ f) => (m === "PUT" && f && /^SL/.test(String(f.order_type || "")) && Number(f.trigger_price) >= must(s.sim.inst.get("NSE:SBIN")).last ? /** @type {any} */ ({ ok: false, status: 400, json: async () => ({ status: "error", message: "Trigger price for stoploss sell orders should be lower than the last traded price", error_type: "InputException" }) }) : route(u, m, f));
  const { eg, press } = await approved(s);
  s.sim.price("NSE", "SBIN", 795.5); // steps under the limit: the exit rests
  await press();
  s.sim.price("NSE", "SBIN", 789);
  for (let i = 0; i < 8 && s.qty("SBIN"); i += 1) {
    s.clock.t += 1500;
    await eg.tick();
    await s.rg.tick();
  }
  assert.equal(s.qty("SBIN"), 0, "it fell on with no stop while the old one was asked for again and again");
  assert.equal(s.sim.live("SBIN").length, 0);
});

test("an exit Zerodha refused is handed back at once: the position has its stop at the next look", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  await s.made.trading.cancel("regular", s.stops("SBIN")[0].order_id, { clientRef: "xg-indepth-0201" }, "owner@test");
  const { press } = await approved(s, "stop");
  s.sim.fail({ method: "POST", path: /^\/orders\/regular/, times: 1, status: 400, message: "Order rejected", type: "OrderException" });
  await assert.rejects(press());
  assert.equal(s.rg.state().handovers.length, 0);
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
});

test("the day's profit floor is kept when the engine is Off over a restart", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 600);
  await s.tick();
  for (const px of [804, 808, 812, 816, 820]) await s.price("SBIN", px);
  const peak = must(s.rg.state().day).peak;
  await s.rg.setMode("off", {}, "owner@test");
  s.rg.stop();
  const e = s.newEngine();
  await e.setMode("live", { confirm: LIVE_WORDS, owner: true }, "owner@test"); // the first thing asked of it
  s.sim.price("NSE", "SBIN", 806);
  s.clock.t += 3000;
  await e.tick();
  assert.equal(must(e.state().day).peak, peak);
});

test("the Kill Switch pressed while a switch to Live waits: the engine stays Off", async (t) => {
  const s = await boot({});
  t.after(s.close);
  await s.switchOn();
  let free = () => {};
  s.rg._busy = new Promise((r) => (free = () => r(undefined))).then(() => {
    s.rg._busy = null;
  });
  const live = s.rg.setMode("live", { confirm: LIVE_WORDS, owner: true }, "owner@test");
  const refused = assert.rejects(live, /was not changed/);
  const kill = s.rg.kill("owner@test");
  free();
  await Promise.all([refused, kill]);
  assert.equal(s.rg.settings().mode, "off");
});

test("a position above the risk limit whose reduction is refused once is reduced a little later, once; its stop is looked after in between", async (t) => {
  for (const answer of [{ status: 400, message: "Order rejected", type: "OrderException" }, { status: 503, message: "Gateway", type: "NetworkException" }]) {
    const s = await boot({ live: true, funds: 100000 });
    t.after(s.close);
    s.buy("SBIN", 900);
    await s.tick();
    s.sim.fail({ method: "POST", path: /^\/orders\/regular/, times: 1, ...answer });
    for (let i = 0; i < 20; i += 1) await s.tick(2000);
    const allowed = must(must(s.rg.trackers.get("NSE:SBIN:MIS")).risk).allowed;
    assert.ok(allowed < 900);
    assert.equal(s.qty("SBIN"), allowed, `after ${answer.status}`);
    assert.equal(s.stops("SBIN").reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0), allowed);
  }
});

test("a reduction waits for the owner's own target and never withdraws it", async (t) => {
  const s = await boot({ live: true, funds: 100000 });
  t.after(s.close);
  s.buy("SBIN", 900);
  await s.made.trading.exit({ exchange: "NSE", symbol: "SBIN", product: "MIS", type: "LIMIT", price: 812, quantity: 300, confirm: true, clientRef: "xg-indepth-0301" }, "owner@test");
  for (let i = 0; i < 20; i += 1) await s.tick(2000);
  const mine = s.sim.live("SBIN").filter((o) => o.order_type === "LIMIT");
  assert.equal(mine.length, 1);
  assert.equal(mine[0].pending_quantity, 300);
  assert.equal(s.stops("SBIN").reduce((/** @type {any} */ n, /** @type {any} */ o) => n + o.pending_quantity, 0) + 300, s.qty("SBIN"), "everything held is covered");
});

test("a closing exit Zerodha keeps refusing: asked again within five seconds, told once a minute, and sent as soon as it is taken", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  let told = 0;
  s.rg.notify = () => (told += 1);
  await s.rg.setSettings({ alerts: { telegram: true } }, "owner@test");
  s.sim.fail({ method: "POST", path: /^\/orders\/regular/, times: 1e6, status: 400, message: "IP not allowed", type: "PermissionException" });
  must(s.rg.trackers.get("NSE:SBIN:MIS")).closing = { how: "square-off", why: "x" };
  const before = s.posts().length;
  for (let i = 0; i < 171; i += 1) await s.tick(700);
  await new Promise((r) => setTimeout(r, 20));
  const sent = s.posts().length - before;
  assert.ok(sent >= 20 && sent <= 30, `${sent} orders in two minutes`);
  assert.ok(told <= 3, `${told} messages`);
  s.sim.faults = [];
  for (let i = 0; i < 9 && s.qty("SBIN"); i += 1) await s.tick(700);
  assert.equal(s.qty("SBIN"), 0);
});
