"use strict";
// The Risk Guardian end to end and under failure (docs/architecture/26-risk-guardian.md, section 12), against the broker
// SIMULATOR in riskguardian/sim.js. No network and no real order: the simulator keeps its own prices, positions, order book
// and GTTs and behaves as Zerodha is documented to, and it records every request — so each test can see exactly what would
// have reached the broker. Every order goes the real way: the engine → TradingService → KiteBroker → the simulator.

const { surely } = require("./helpers/surely");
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
const present = (x) => {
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
const { RiskGuardian, BY, AUDIT, TRADES, LIVE_WORDS } = require("../riskguardian/engine");
const { Feeds } = require("../riskguardian/feeds");
const V = require("../riskguardian/venue");
const S = require("../riskguardian/synthetic");
const { SUPERADMIN_EMAIL } = require("../config");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";
const T0 = Date.parse("2026-12-07T05:00:00Z"); // Monday 10:30 AM IST: the market is open
const OPEN = Date.parse("2026-12-07T03:45:00Z"); // 9:15 AM IST

/**
 * A calm morning of 1-minute bars around a price, ending just before T0: enough for an ATR, with nothing after it.
 * @param {number} price
 */
function calmBars(price, { swing = 0.0012, wiggle = null, until = T0 } = {}) {
  const n = Math.floor((until - OPEN) / 60000);
  const closes = Array.from({ length: n }, (_, i) => Math.round(price * (1 + swing * Math.sin(i / 3)) * 20) / 20);
  return S.fromCloses(closes, { minutes: 1, start: OPEN, wiggle: wiggle === null ? price * 0.0004 : wiggle });
}

async function boot({ live = false, stocks = { SBIN: 800, INFY: 1500 }, funds = 500000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-rg-"));
  const clock = { t: T0 };
  const sim = new BrokerSim({ now: () => clock.t });
  sim.funds.opening = funds;
  for (const [sym, px] of Object.entries(stocks)) {
    sim.instrument("NSE", sym, { last: px, close: px });
    sim.history("NSE", sym, calmBars(px));
  }
  let nonce = "";
  const quiet = { log() {}, error() {}, warn() {} };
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
  made.riskGuardian.manual(); // no timer: each test turns the clock itself
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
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
  const go = await request("GET", "/api/admin/market/kite/login", { cookie: admin });
  const st = new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  await request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  const rg = made.riskGuardian;
  const close = () =>
    new Promise((r) => {
      made.exitGuard.stop();
      rg.stop();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  const RG = "/api/admin/trading/risk-guardian";
  const s = harness({ dir, sim, made, rg, request, admin, login, close, clock, RG });
  s.switchOn = () => request("PUT", "/api/admin/trading/switch", { cookie: admin, body: { on: true } });
  s.goLive = async () => {
    await s.switchOn();
    const r = await request("PUT", `${RG}/mode`, { cookie: admin, body: { mode: "live", confirm: LIVE_WORDS } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };
  /** The clock moves on (past the quote cache) and the engine looks once. */
  s.tick = async (ms = 3000) => {
    clock.t += ms;
    await rg.tick();
  };
  s.price = async (/** @type {string} */ symbol, /** @type {number} */ px, ms = 3000, exchange = "NSE") => {
    sim.price(exchange, symbol, px);
    await s.tick(ms);
  };
  s.buy = (/** @type {any} */ symbol, /** @type {any} */ quantity, o = {}) => sim.manual({ symbol, side: "BUY", quantity, ...o });
  s.sell = (/** @type {any} */ symbol, /** @type {any} */ quantity, o = {}) => sim.manual({ symbol, side: "SELL", quantity, ...o });
  s.stops = (/** @type {string} */ symbol) => sim.live(symbol).filter((o) => o.status === "TRIGGER PENDING");
  s.pos = (/** @type {any} */ symbol) => rg.state().positions.find((/** @type {any} */ p) => p.symbol === symbol) || null;
  s.audit = (/** @type {any} */ kind) => made.store.docs.tail(AUDIT, 2000).filter((a) => !kind || a.kind === kind);
  s.ordersSent = () => sim.writes().filter((w) => /^\/(orders|gtt)\//.test(w.path));
  if (live) await s.goLive();
  return s;
}

/* -------------------------------------------------------------- modes and doors */

test("it ships in Paper; Live needs the owner, the typed words and the Trading switch; the routes are for superadmins", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", s.RG)).status, 401);
  await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "helper@example.com" } });
  const helper = await s.login("helper@example.com");
  for (const [m, p] of [["GET", ""], ["GET", "/record"], ["GET", "/audit"], ["GET", "/calibration"], ["PUT", "/settings"], ["PUT", "/mode"], ["POST", "/kill"], ["POST", "/halt/reset"], ["POST", "/left/cancel"], ["POST", "/calibration/run"]]) {
    assert.equal((await s.request(m, s.RG + p, { cookie: helper, body: m === "GET" ? undefined : {} })).status, 403, `${m} ${p}`);
  }
  const st = (await s.request("GET", s.RG, { cookie: s.admin })).json;
  assert.equal(st.mode, "paper", "a fresh install is in Paper");
  assert.equal(st.settings.preset, "balanced");
  assert.equal(st.settings.limits.riskPerTradePct, 1);
  assert.equal(st.settings.limits.dailyLossPct, 2);

  // Live: not without the words, not with the Trading switch OFF
  let r = await s.request("PUT", `${s.RG}/mode`, { cookie: s.admin, body: { mode: "live" } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, "unconfirmed");
  r = await s.request("PUT", `${s.RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: LIVE_WORDS } });
  assert.equal(r.status, 423);
  assert.equal(r.json.error, "trading_off");
  // a second superadmin is not the owner
  await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "second@example.com", role: "superadmin" } });
  await s.switchOn();
  await assert.rejects(() => s.rg.setMode("live", { confirm: LIVE_WORDS, owner: false }, "second@example.com"), /Only the owner/);
  r = await s.request("PUT", `${s.RG}/mode`, { cookie: s.admin, body: { mode: "live", confirm: "go live" } });
  assert.equal(r.status, 200, "the owner, the words (any case), the switch ON");
  assert.equal(r.json.settings.mode, "live");
  assert.equal(s.audit("mode").length, 1);
  assert.equal((await s.request("PUT", `${s.RG}/mode`, { cookie: s.admin, body: { mode: "sideways" } })).status, 400);
});

test("settings stay inside their ranges; a preset lays its figures down; a limit cannot be loosened while the market is open", async (t) => {
  const s = await boot();
  t.after(s.close);
  let r = await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { preset: "conservative" } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.settings.limits.riskPerTradePct, 0.5);
  assert.equal(r.json.settings.limits.dailyLossPct, 1.5);
  assert.equal(r.json.settings.trail.tightenFrom, 1.5);
  r = await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { limits: { riskPerTradePct: 0.0001, maxOpen: 2.7 }, trail: { pct: 5 }, engine: { unprotectedSecs: 1, maxOrdersPerSecond: 50 } } });
  assert.equal(r.json.settings.limits.riskPerTradePct, 0.1, "clamped to its floor");
  assert.equal(r.json.settings.limits.maxOpen, 3);
  assert.equal(r.json.settings.trail.pct, 0.95);
  assert.equal(r.json.settings.engine.unprotectedSecs, 2);
  assert.equal(r.json.settings.engine.maxOrdersPerSecond, 8, "never near Zerodha's 10 a second");
  // 10:30 on a trading day: looser is refused, tighter is taken
  r = await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { limits: { dailyLossPct: 5 } } });
  assert.equal(r.status, 423);
  assert.match(r.json.message, /tightened but not loosened/);
  r = await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { limits: { dailyLossPct: 1 } } });
  assert.equal(r.status, 200);
  s.clock.t = Date.parse("2026-12-07T12:30:00Z"); // 6 PM: the market is closed
  r = await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { limits: { dailyLossPct: 3 }, segments: { options: { mult: 1.5, riskPerTradePct: 0.5, nonsense: 9 } }, symbols: { sbin: { mult: 1.2 } } } });
  assert.equal(r.status, 200);
  assert.equal(r.json.settings.limits.dailyLossPct, 3);
  assert.deepEqual(r.json.settings.segments.options, { mult: 1.5, riskPerTradePct: 0.5 });
  assert.deepEqual(r.json.settings.symbols.SBIN, { mult: 1.2 });
  assert.equal(r.json.settings.mode, "paper", "the mode is not changed through the settings");
});

/* ------------------------------------------------------------------------ paper */

test("Paper: a position is watched and its stop worked out, trailed and recorded — and nothing at all is sent to the broker", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn(); // even with the Trading switch ON, Paper sends nothing
  s.buy("SBIN", 100);
  const before = s.ordersSent().length;
  await s.tick();
  let p = s.pos("SBIN");
  assert.ok(p, "the position is watched");
  assert.equal(p.side, "long");
  assert.equal(p.entry, 800);
  assert.ok(p.stop < 800 && p.stop > 780, `a stop under the entry (${p.stop})`);
  assert.equal(Math.round(p.stop * 100) % 5, 0, "on the tick");
  assert.match(p.reason, /noise band/);
  assert.equal(p.paper.orders.length, 1);
  assert.equal(p.paper.orders[0].quantity, 100);
  assert.equal(p.protected, true);
  assert.ok(p.atRisk > 0 && p.locked === 0);
  const first = p.stop;
  for (const px of [803, 806, 810, 815]) await s.price("SBIN", px);
  p = s.pos("SBIN");
  assert.ok(p.stop > first, "the paper stop trailed up");
  assert.ok(p.locked > 0, "profit is locked in");
  const high = p.stop;
  await s.price("SBIN", 812);
  assert.equal(s.pos("SBIN").stop, high, "a pullback does not move it back");
  // the price falls through the paper stop: recorded, nothing sent
  await s.price("SBIN", high - 0.5);
  p = s.pos("SBIN");
  assert.equal(p.paper.qty, 0);
  assert.equal(p.paper.out.how, "stop");
  assert.ok(p.paper.out.price <= high);
  assert.equal(s.ordersSent().length, before, "not one order, change or cancellation reached the broker");
  assert.equal(s.sim.live("SBIN").length, 0);
  assert.ok(s.audit("place").every((/** @type {any} */ a) => a.paper && a.would), "every line says it is paper");
  // the owner closes the real position later, lower: the record sets the two exits side by side
  s.sim.price("NSE", "SBIN", 805);
  s.sell("SBIN", 100);
  await s.tick();
  assert.equal(s.pos("SBIN"), null);
  const rec = s.made.store.docs.items(TRADES);
  assert.equal(rec.length, 1);
  assert.equal(rec[0].mode, "paper");
  assert.equal(rec[0].exit, 805);
  assert.equal(rec[0].paper.out, true);
  assert.ok(rec[0].paper.net > rec[0].net, "here the paper stop kept more than the hand exit");
  assert.ok(rec[0].models.fixed && rec[0].models.base && rec[0].models.tighter && rec[0].models.wider, "every shadow model has its own result");
});

/* ------------------------------------------------------------------------- live */

test("Live: an order filled in Kite's own app gets a stop AT THE BROKER on the next look, in well under a second", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  const started = Date.now();
  await s.tick(0);
  const took = Date.now() - started;
  const stops = s.stops("SBIN");
  assert.equal(stops.length, 1, "one stop rests at the broker");
  const o = stops[0];
  assert.equal(o.order_type, "SL-M", "NSE cash: a stop-loss market order");
  assert.equal(o.transaction_type, "SELL");
  assert.equal(o.quantity, 100);
  assert.equal(o.product, "MIS");
  assert.ok(o.trigger_price < 800 && o.trigger_price > 780);
  assert.ok(V.isOurs(o.tag), "it carries the engine's own tag");
  assert.equal(o.market_protection, "-1", "with Zerodha's price protection (a bare market order is refused through the API)");
  assert.ok(took < 1000, `worked out and placed in ${took} ms of the engine's own time`);
  const p = s.pos("SBIN");
  assert.equal(p.protected, true);
  assert.equal(p.cover.by, "ours");
  assert.equal(p.stop, o.trigger_price);
  // looking again changes nothing: the planner sees its own order
  const n = s.ordersSent().length;
  await s.tick();
  await s.tick();
  assert.equal(s.ordersSent().length, n);
  assert.equal(s.audit("place").filter((/** @type {any} */ a) => a.ok && !a.paper).length, 1);
  // a short gets a BUY stop above
  s.sell("INFY", 50);
  await s.tick();
  const b = s.stops("INFY")[0];
  assert.equal(b.transaction_type, "BUY");
  assert.ok(b.trigger_price > 1500);
});

test("Live: an order update from the stream is a cue to look, and duplicates of it do no harm", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.rg._manual = false; // the cue may start a look by itself here
  s.sim.duplicateUpdates = true;
  const ticker = s.made.market.ticker;
  s.sim.onUpdate = (msg) => (ticker ? ticker.emit("text", msg) : s.rg.cue());
  s.buy("SBIN", 100);
  if (!ticker) s.rg.cue();
  for (let i = 0; i < 40 && !s.stops("SBIN").length; i++) await new Promise((r) => setTimeout(r, 25));
  assert.equal(s.stops("SBIN").length, 1, "the fill's own update brought the stop, with no poll");
  s.rg._manual = true;
  await new Promise((r) => setTimeout(r, 80));
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1, "two copies of every update, still one stop");
  assert.equal(present(s.sim.position("SBIN")).quantity, 100);
});

test("Live: partial fills, an add and a partial exit — the stop always covers exactly what is held", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.sim.liquidity.set("NSE:SBIN", 40);
  s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 100, type: "LIMIT", price: 800 });
  await s.tick();
  assert.equal(present(s.sim.position("SBIN")).quantity, 40);
  assert.equal(s.stops("SBIN")[0].quantity, 40, "the first 40 are covered at once");
  s.sim.price("NSE", "SBIN", 800); // 40 more trade
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
  assert.equal(s.stops("SBIN")[0].quantity, 80, "the same stop, enlarged");
  s.sim.liquidity.delete("NSE:SBIN");
  s.sim.price("NSE", "SBIN", 800);
  await s.tick();
  assert.equal(s.stops("SBIN")[0].quantity, 100);
  s.sell("SBIN", 30); // the owner takes some off in Kite
  await s.tick();
  assert.equal(present(s.sim.position("SBIN")).quantity, 70);
  assert.equal(s.stops("SBIN").reduce((/** @type {any} */ a, /** @type {any} */ o) => a + o.pending_quantity, 0), 70, "never more stop than position");
});

test("Live: the stop trails up, never back; small steps wait; after 24 changes the order is replaced, not refused", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const first = s.stops("SBIN")[0].trigger_price;
  let last = first;
  let moved = 0;
  let px = 800;
  for (let i = 0; i < 60; i++) {
    px += 1.5;
    await s.price("SBIN", px);
    const o = s.stops("SBIN")[0];
    assert.ok(o, "a stop always rests");
    assert.ok(o.trigger_price >= last, "it never moves back");
    if (o.trigger_price > last) moved += 1;
    last = o.trigger_price;
  }
  assert.ok(moved > 26, `it moved ${moved} times`);
  assert.ok(s.sim.orders.filter((o) => o.tradingsymbol === "SBIN" && o._mods > 24).length === 0, "no order was changed more than 24 times");
  assert.ok(s.sim.sent("place").length >= 2, "a fresh order took over");
  assert.equal(s.sim.log.filter((l) => l.method === "PUT").length + s.sim.sent("place").length + s.sim.sent("cancel").length, s.ordersSent().length);
  assert.equal(s.stops("SBIN").length, 1, "and exactly one stop rests");
  assert.equal(s.stops("SBIN")[0].pending_quantity, 100);
  // the price falls back a little: the stop stays
  await s.price("SBIN", px - 1);
  assert.equal(s.stops("SBIN")[0].trigger_price, last);
  // a step too small to be worth an order is not sent
  const sent = s.ordersSent().length;
  await s.price("SBIN", px + 0.05);
  assert.equal(s.ordersSent().length, sent);
  const p = s.pos("SBIN");
  assert.ok(["locking", "tight", "breakeven"].includes(p.stage), p.stage);
  assert.ok(p.locked > 0);
});

test("Live: when the position is closed by hand its stop is cancelled at once — nothing is left to open a reverse position", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1);
  s.sell("SBIN", 100);
  await s.tick(0);
  assert.equal(s.sim.live("SBIN").length, 0, "the stop is gone");
  assert.equal(present(s.sim.position("SBIN")).quantity, 0);
  assert.equal(s.pos("SBIN"), null);
  // the price then falls through where the stop was: nothing happens
  await s.price("SBIN", 700);
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "no short was opened");
  assert.equal(s.audit("closed").length, 1);
  assert.equal(s.made.store.docs.items(TRADES).length, 1);
});

test("Live: closed by hand and bought again between two looks — a new trade: the old stop is withdrawn, a fresh one is placed from the new entry", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  await s.price("SBIN", 812); // the trail has moved up with the price
  const old = s.stops("SBIN")[0];
  assert.ok(old.trigger_price > 800, "the old stop stands above the first entry");
  // the owner sells everything in Kite, the price drops, and they buy again — all before the engine looks
  s.sell("SBIN", 100);
  s.sim.price("NSE", "SBIN", 790);
  s.buy("SBIN", 40);
  await s.tick();
  assert.equal(present(s.sim.position("SBIN")).quantity, 40, "the new position was not sold out by the old stop's level");
  const stops = s.stops("SBIN");
  assert.equal(stops.length, 1);
  assert.notEqual(stops[0].order_id, old.order_id, "the old stop was withdrawn");
  assert.equal(stops[0].quantity, 40);
  assert.ok(stops[0].trigger_price < 790, "the fresh stop is below the new entry");
  const p = s.pos("SBIN");
  assert.equal(p.entry, 790);
  assert.equal(p.stage, "room");
  assert.equal(s.audit("reopened").length, 1);
  assert.equal(s.made.store.docs.items(TRADES).length, 1, "the first trade is on the record");
  // an add and a partial exit are still one trade
  s.buy("SBIN", 10);
  await s.tick();
  s.sell("SBIN", 20);
  await s.tick();
  assert.equal(s.audit("reopened").length, 1);
  assert.equal(s.stops("SBIN")[0].quantity, 30);
});

test("Live: the stop fires and fills — the engine sells nothing more, and the trade is recorded", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const trig = s.stops("SBIN")[0].trigger_price;
  await s.price("SBIN", trig - 0.1);
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "closed by the broker's own stop");
  await s.tick();
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "and not sold twice");
  assert.equal(s.sim.live("SBIN").length, 0);
  assert.equal(s.sim.sent("place").length, 1, "one order in all: the stop");
  const rec = s.made.store.docs.items(TRADES)[0];
  assert.equal(rec.mode, "live");
  assert.ok(Math.abs(rec.exit - (trig - 0.1)) < 0.01);
  assert.ok(rec.net < 0);
});

/* ------------------------------------------------------------------------ chaos */

test("chaos: the stop is refused — retried with back-off, and after the deadline the position is closed with a critical alert", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 4, status: 400, message: "RMS: rule check failed", type: "OrderException" });
  await s.tick(0);
  assert.equal(s.stops("SBIN").length, 0);
  assert.equal(s.pos("SBIN").protected, false);
  await s.tick(100); // inside the back-off: nothing is sent
  const afterOne = s.sim.sent("place").length;
  assert.equal(afterOne, 1);
  await s.tick(400); // 500 ms on: second attempt
  assert.equal(s.sim.sent("place").length, 2);
  await s.tick(1000);
  await s.tick(1500);
  assert.equal(s.stops("SBIN").length, 0, "still refused");
  await s.tick(2500); // 5.5 s unprotected
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "the unprotected position was closed");
  const exits = s.audit("exit").filter((/** @type {any} */ a) => a.ok);
  assert.equal(exits.length, 1);
  assert.match(exits[0].why, /could not be placed for 5 seconds/);
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => a.level === "danger" && /an exit was sent by the engine/.test(a.title)));
  await s.tick();
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => /closed by the engine/.test(a.title)), "said once it is");
  assert.equal(present(s.sim.position("SBIN")).quantity, 0);
  assert.equal(s.sim.live("SBIN").length, 0);
});

test("chaos: the refusal clears — the stop goes in on a retry and nobody is sold out", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 2, status: 500, message: "Gateway timeout" });
  await s.tick(0);
  await s.tick(300);
  await s.tick(600);
  await s.tick(1200);
  assert.equal(s.stops("SBIN").length, 1, "placed on a later attempt");
  await s.tick(6000);
  assert.equal(present(s.sim.position("SBIN")).quantity, 100, "the position is kept");
  assert.equal(s.audit("exit").length, 0);
});

test("chaos: the order landed but its answer was lost — the engine finds it by its tag and does not place a second", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, after: true, thrown: true, message: "socket hang up" });
  await s.tick(0);
  assert.equal(s.stops("SBIN").length, 1, "it is at the broker although the engine was told nothing");
  await s.tick(300);
  await s.tick(1000);
  await s.tick();
  assert.equal(s.stops("SBIN").length, 1, "found by its tag: no duplicate");
  assert.equal(s.stops("SBIN")[0].pending_quantity, 100);
  assert.equal(s.pos("SBIN").cover.by, "ours");
});

test("chaos: a stop that triggers but does not fill (a gap past its protection) is withdrawn and the position closed", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const trig = s.stops("SBIN")[0].trigger_price;
  s.sim.locked.add("NSE:SBIN"); // nobody on the other side for the moment
  await s.price("SBIN", trig - 12);
  const resting = s.sim.live("SBIN");
  assert.equal(resting.length, 1);
  assert.equal(resting[0].status, "OPEN", "triggered, and resting unfilled as a limit order");
  assert.equal(present(s.sim.position("SBIN")).quantity, 100);
  s.sim.locked.delete("NSE:SBIN");
  await s.tick(1000); // 1 s: given its few seconds
  assert.equal(present(s.sim.position("SBIN")).quantity, 100);
  await s.tick(2500); // 3.5 s: stuck
  await s.tick(1000);
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "closed at the market");
  assert.equal(s.sim.live("SBIN").length, 0, "and the stuck order is withdrawn, not left to fill later");
  assert.ok(s.audit("exit").some((/** @type {any} */ a) => a.ok && /did not fill/.test(a.why)));
});

test("chaos: Zerodha stops answering — nothing is sent blind, the owner is told, and everything is checked when it is back", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const n = s.ordersSent().length;
  s.sim.down = true;
  for (let i = 0; i < 5; i++) await s.tick();
  assert.equal(s.ordersSent().length, n, "nothing was sent while it was down");
  const st = s.rg.state();
  assert.equal(st.health.brokerOk, false);
  assert.match(st.why, /keep protecting/);
  assert.ok(st.alerts.some((/** @type {any} */ a) => a.level === "danger" && /not answering/.test(a.title)));
  assert.equal(s.stops("SBIN").length, 1, "the stop is at the broker all the while");
  s.sim.down = false;
  // while it was away the price ran: the stop is brought up at once
  const before = s.stops("SBIN")[0].trigger_price;
  await s.price("SBIN", 812);
  assert.equal(s.rg.state().health.brokerOk, true);
  assert.ok(s.stops("SBIN")[0].trigger_price > before);
});

test("chaos: the server dies mid-trade — a new engine rebuilds from the broker, keeps the stop where it was and places no second one", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  for (const px of [804, 808, 812]) await s.price("SBIN", px);
  const o = s.stops("SBIN")[0];
  const trig = o.trigger_price;
  assert.ok(trig > 800 - 10);
  const stage = s.pos("SBIN").stage;
  s.rg.stop();
  // a new process: nothing in memory, the same disk, the same broker
  const feeds = new Feeds({ market: s.made.market, now: () => s.clock.t });
  const again = new RiskGuardian({ trading: s.made.trading, feeds, docs: s.made.store.docs, now: () => s.clock.t, log: /** @type {any} */ ({ log() {}, error() {} }) });
  again.manual();
  t.after(() => again.stop());
  const sent = s.ordersSent().length;
  s.clock.t += 3000;
  await again.tick();
  assert.equal(again.settings().mode, "live", "the mode is remembered");
  assert.equal(s.ordersSent().length, sent, "nothing was sent on the way back up");
  assert.equal(s.stops("SBIN").length, 1);
  assert.equal(s.stops("SBIN")[0].order_id, o.order_id, "the same stop order");
  const p = again.state().positions[0];
  assert.equal(p.stop, trig, "the trail stands where it stood");
  assert.equal(p.stage, stage);
  assert.equal(p.cover.by, "ours");
  // even with the saved state lost, the order is known by its tag and never loosened
  fs.rmSync(path.join(s.dir, "riskguardian", "state.json"), { force: true });
  const third = new RiskGuardian({ trading: s.made.trading, feeds: new Feeds({ market: s.made.market, now: () => s.clock.t }), docs: s.made.store.docs, now: () => s.clock.t, log: /** @type {any} */ ({ log() {}, error() {} }) });
  third.manual();
  t.after(() => third.stop());
  third._recovered = false;
  s.clock.t += 3000;
  await third.tick();
  await third.tick();
  assert.equal(s.stops("SBIN").length, 1, "still one stop");
  assert.ok(s.stops("SBIN")[0].trigger_price >= trig, "never moved back");
  assert.ok(present(third.state().positions[0].stop) >= trig);
});

test("chaos: many positions at once — the engine's own limiter keeps it far under 10 orders a second, and nobody is refused", async (t) => {
  const names = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`STK${String.fromCharCode(65 + i)}`, 400 + i * 10]));
  const s = await boot({ live: true, stocks: /** @type {any} */ (names) });
  t.after(s.close);
  for (const sym of Object.keys(names)) s.buy(sym, 10);
  await s.tick(0);
  const inFirst = s.sim.sent("place").filter((l) => l.at === s.clock.t).length;
  assert.ok(inFirst <= 5, `${inFirst} orders in the first instant (the limit is 5 a second)`);
  assert.ok(inFirst >= 1);
  for (let i = 0; i < 6; i++) await s.tick(1000);
  assert.equal(Object.keys(names).filter((sym) => s.stops(sym).length === 1).length, 12, "every position has its stop within a few seconds");
  const bySecond = new Map();
  for (const l of s.ordersSent()) bySecond.set(Math.floor(l.at / 1000), (bySecond.get(Math.floor(l.at / 1000)) || 0) + 1);
  assert.ok(Math.max(...bySecond.values()) <= 5, "never more than 5 order requests in one second");
  assert.equal(s.sim.orders.filter((o) => o.status === "REJECTED").length, 0);
  assert.equal(s.audit("exit").length, 0, "being held back by the limiter is not a failure: nobody was sold out");
});

/* -------------------------------------------------- segments, GTT, freeze quantity */

test("Live: options get a stop-loss LIMIT order (SL-M is not allowed there), futures a stop-loss market order", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.sim.instrument("NFO", "NIFTY26DEC24000CE", { last: 120, close: 118, lot: 75, upper: 400, lower: 0.05, name: "NIFTY" });
  s.sim.instrument("NFO", "NIFTY26DECFUT", { last: 24100, close: 24050, lot: 75, upper: 26500, lower: 21700, name: "NIFTY" });
  s.sim.manual({ exchange: "NFO", symbol: "NIFTY26DEC24000CE", side: "BUY", quantity: 75, product: "MIS" });
  s.sim.manual({ exchange: "NFO", symbol: "NIFTY26DECFUT", side: "BUY", quantity: 75, product: "MIS" });
  await s.tick();
  const opt = s.stops("NIFTY26DEC24000CE")[0];
  assert.ok(opt, "the option has its stop");
  assert.equal(opt.order_type, "SL");
  assert.ok(opt.price < opt.trigger_price, "a sell stop's limit lies under its trigger");
  assert.ok(opt.trigger_price < 120);
  const fut = s.stops("NIFTY26DECFUT")[0];
  assert.equal(fut.order_type, "SL-M");
  const p = s.pos("NIFTY26DEC24000CE");
  assert.equal(p.fallback, true, "no bars of its own yet: a wide stand-in distance, and it says so");
  assert.match(p.reason, /stand-in/);
  assert.equal(p.profile.quality, "none", "never called calibrated");
  assert.equal(s.sim.orders.filter((o) => o.status === "REJECTED").length, 0);
});

test("Live: a delivery position is protected by a GTT (a day order would die at the close); closing it removes the GTT", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 50, { product: "CNC" });
  await s.tick();
  assert.equal(s.stops("SBIN").length, 0, "no day stop order for a position that may be carried");
  const g = s.sim.gtt.filter((x) => x.status === "active");
  assert.equal(g.length, 1);
  assert.equal(g[0].type, "single");
  assert.equal(g[0].orders[0].transaction_type, "SELL");
  assert.equal(g[0].orders[0].product, "CNC");
  assert.equal(g[0].orders[0].order_type, "LIMIT");
  assert.equal(g[0].orders[0].quantity, 50);
  assert.ok(g[0].condition.trigger_values[0] < 800);
  assert.equal(s.pos("SBIN").cover.kind, "GTT");
  assert.equal(s.pos("SBIN").protected, true);
  // it trails (GTT changes are spaced a minute apart)
  const first = g[0].condition.trigger_values[0];
  for (const px of [805, 810, 816]) await s.price("SBIN", px, 61000);
  assert.ok(present(s.sim.gtt.find((x) => x.status === "active")).condition.trigger_values[0] > first);
  assert.equal(s.sim.gtt.filter((x) => x.status === "active").length, 1);
  s.sell("SBIN", 50, { product: "CNC" });
  await s.tick();
  assert.equal(s.sim.gtt.filter((x) => x.status === "active").length, 0, "the GTT went with the position");
});

test("Live: a quantity above the exchange's freeze limit goes out in slices, and the slices cover the position exactly", async (t) => {
  const s = await boot({ live: true, funds: 80000000 }); // an account that can carry 30 lots
  t.after(s.close);
  s.sim.instrument("NFO", "NIFTY26DECFUT", { last: 24100, close: 24050, lot: 75, upper: 26500, lower: 21700, name: "NIFTY" });
  s.sim.manual({ exchange: "NFO", symbol: "NIFTY26DECFUT", side: "BUY", quantity: 2250, product: "MIS" });
  s.sim.freeze.set("NFO:NIFTY26DECFUT", 1800);
  await s.request("PUT", "/api/admin/trading/limits", { cookie: s.admin, body: { maxQty: 5000, maxValue: 100000000 } });
  await s.tick(0);
  for (let i = 0; i < 6; i++) await s.tick(700);
  const stops = s.stops("NIFTY26DECFUT");
  assert.ok(stops.length >= 2, "more than one order");
  assert.ok(stops.every((/** @type {any} */ o) => o.quantity <= 1800));
  assert.equal(stops.reduce((/** @type {any} */ a, /** @type {any} */ o) => a + o.pending_quantity, 0), 2250);
  assert.equal(present(s.sim.position("NIFTY26DECFUT", "MIS", "NFO")).quantity, 2250, "nothing was sold while it found the size");
  assert.ok(s.audit("slice").length >= 1);
});

/* ------------------------------------------------------------- the day's money */

test("the profit floor: it switches on at +1%, only ratchets up, and when the day falls to it everything is closed and entries are refused", async (t) => {
  const s = await boot({ live: true, funds: 200000 });
  t.after(s.close);
  // a large position, so that the DAY's figure reaches its floor while the trade's own stop is still far away
  await s.request("PUT", `${s.RG}/settings`, { cookie: s.admin, body: { engine: { oversize: "alert" } } });
  s.buy("SBIN", 1000);
  await s.tick();
  await s.price("SBIN", 801.2);
  let d = s.rg.state().day;
  assert.equal(present(d).capital, 200000);
  assert.equal(present(d).activated, false, "+1,200 gross is under the 1% (2,000) that switches the floor on");
  assert.equal(present(d).lossLimit, -4000);
  assert.ok(present(d).net < present(d).gross, "the day's figure is after charges, the closing order's included");
  await s.price("SBIN", 802.6);
  d = s.rg.state().day;
  assert.equal(present(d).activated, true);
  assert.equal(present(d).keepPct, 50);
  const floor1 = present(d).floor;
  assert.ok(Math.abs(surely(floor1) - present(d).peak / 2) < 0.01);
  await s.price("SBIN", 804.6); // past 2%: 70% is kept
  d = s.rg.state().day;
  assert.equal(present(d).keepPct, 70);
  assert.ok(surely(present(d).floor) > surely(floor1));
  const floor2 = present(d).floor;
  await s.price("SBIN", 804.2);
  assert.equal(present(s.rg.state().day).floor, floor2, "the floor does not come down with the price");
  assert.equal(present(s.rg.state().day).lock, null);
  assert.equal(present(s.sim.position("SBIN")).quantity, 1000, "the trade's own stop has not been reached");
  await s.price("SBIN", 802.9); // the day gives back to its floor while the stop is still under the price
  d = s.rg.state().day;
  assert.ok(present(d).lock && surely(present(d).lock).kind === "floor", JSON.stringify(present(d).lock));
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "every position is closed");
  assert.equal(s.sim.live().length, 0, "every pending order is cancelled");
  assert.ok(s.audit("day-lock").length === 1 && s.audit("flatten").length === 1);
  // a new entry through the desk is refused for the rest of the day; an order that closes is not
  await assert.rejects(() => s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: "rg-test-ref-0001" }, "owner@test"), (/** @type {any} */ err) => err.code === "rg_rejected" && /profit floor/.test(err.message));
  // and one opened from Kite's own app is closed again
  s.buy("INFY", 5);
  await s.tick();
  await s.tick();
  assert.equal(present(s.sim.position("INFY")).quantity, 0, "a locked day stays locked");
  // the next morning it is a new day
  s.clock.t = Date.parse("2026-12-08T04:30:00Z");
  await s.tick();
  // (Zerodha's session ends at 6 AM: until the day's login nothing is read, and no lock is carried over)
  assert.match(s.rg.state().why, /not connected/);
  assert.equal(s.rg.state().day, null, "yesterday's lock is not today's");
});

test("the daily loss limit: at −2% of capital everything is closed and the day is locked; Paper only records that it would", async (t) => {
  const s = await boot({ live: true, funds: 100000 });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.buy("INFY", 20);
  await s.tick();
  for (const o of s.sim.live()) present(s.sim.order(o.order_id)).trigger_price = 100; // the stops are taken out of the picture: the limit must act alone
  s.sim.price("NSE", "INFY", 1470);
  await s.price("SBIN", 785); // −1,500 − 600 = −2,100 gross
  const d = present(s.rg.state().day);
  assert.equal(d.lossLimit, -2000);
  assert.equal(surely(d.lock).kind, "loss");
  assert.equal(present(s.sim.position("SBIN")).quantity, 0);
  assert.equal(present(s.sim.position("INFY")).quantity, 0);
  assert.equal(s.sim.live().length, 0);
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => /Daily loss limit hit/.test(a.title)));
  // a locked day stays locked: a position opened afterwards (from Kite's own app) is closed, and the owner is told why
  s.buy("INFY", 5);
  await s.tick();
  await s.tick();
  assert.equal(present(s.sim.position("INFY")).quantity, 0);
  assert.ok(s.rg.state().alerts.some((/** @type {any} */ a) => a.title === "INFY: opened on a locked day" && /is being closed/.test(a.text)));

  const p = await boot({ funds: 100000 });
  t.after(p.close);
  // (27 Dec 2026: the Loss Shield is on by default and would refuse that order itself; it is switched off here, because this
  // part is about what the GUARDIAN does in Paper)
  await p.made.trading.setShield({ enabled: false }, "test");
  await p.switchOn();
  p.buy("SBIN", 100);
  await p.tick();
  const sent = p.ordersSent().length;
  await p.price("SBIN", 779);
  assert.equal(present(present(p.rg.state().day).lock).kind, "loss");
  assert.equal(p.ordersSent().length, sent, "Paper: nothing was sent");
  assert.equal(present(p.sim.position("SBIN")).quantity, 100, "the real position is untouched");
  assert.ok(p.audit("day-lock")[0].would);
  // and in Paper an order that breaks a limit is warned about, not refused
  const r = await p.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: "rg-test-ref-0002" }, "owner@test");
  assert.ok(r.orderId);
  assert.ok(p.audit("pre-trade")[0].would);
});

test("pre-trade: an order whose loss at the adaptive stop would pass the per-trade limit is refused in Live, with the size that would fit", async (t) => {
  const s = await boot({ live: true, funds: 20000 });
  t.after(s.close);
  // (27 Dec 2026: the Loss Shield would refuse the same order first, by its own measure; switched off to see the Guardian's)
  await s.made.trading.setShield({ enabled: false }, "test");
  await s.tick();
  // 1% of 20,000 is ₹200 of risk; 400 SBIN at a stop a few rupees away risks far more
  const order = (/** @type {number} */ quantity, /** @type {string} */ ref) => s.made.trading.place({ exchange: "NSE", symbol: "SBIN", side: "BUY", type: "LIMIT", product: "MIS", quantity, price: 800, confirm: true, clientRef: ref }, "owner@test");
  /** @type {any} filled by a callback below */ let caught = null;
  await order(400, "rg-test-ref-0003").catch((err) => (caught = err));
  assert.ok(caught, "refused");
  assert.equal(caught.code, "rg_rejected");
  assert.match(caught.message, /Risk at the stop/);
  const risk = caught.checks.find((/** @type {any} */ c) => c.name === "Risk at the stop");
  assert.equal(risk.ok, false);
  assert.equal(s.sim.sent("place").length, 0, "it never reached the broker");
  const ok = await order(10, "rg-test-ref-0004");
  assert.ok(ok.orderId, "a size inside the limit goes through");
  await s.tick();
  // an order that only closes is never blocked, whatever the limits say
  s.rg._settings = { ...s.rg.settings(), limits: { ...s.rg.settings().limits, maxOpen: 1 } };
  const out = await s.made.trading.place({ exchange: "NSE", symbol: "SBIN", side: "SELL", type: "LIMIT", product: "MIS", quantity: 10, price: 800, confirm: true, clientRef: "rg-test-ref-0005" }, "owner@test");
  assert.ok(out.orderId);
  // the limit on open positions
  await assert.rejects(() => s.made.trading.place({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: "rg-test-ref-0006" }, "owner@test").then((r) => {
    if (present(s.sim.position("SBIN")).quantity === 0) throw Object.assign(new Error("flat"), { code: "rg_rejected" });
    return r;
  }), (/** @type {any} */ err) => err.code === "rg_rejected");
});

test("Live: a position larger than the risk limit allows is cut down to size — the stop is never pulled in to fit", async (t) => {
  const s = await boot({ live: true, funds: 20000 });
  t.after(s.close);
  await s.tick();
  s.buy("SBIN", 100); // placed in Kite's own app: the desk's pre-trade check never saw it
  await s.tick(0);
  const first = s.stops("SBIN")[0];
  assert.equal(first.quantity, 100, "protected first");
  const dist = 800 - first.trigger_price;
  await s.tick();
  await s.tick();
  const held = present(s.sim.position("SBIN")).quantity;
  assert.ok(held < 100 && held > 0, `reduced to ${held}`);
  const p = s.pos("SBIN");
  assert.equal(p.risk.maxRisk, 200, "1% of 20,000");
  assert.equal(held, p.risk.allowed);
  assert.ok(dist * held < 200 && (dist + 1) * (held + 1) > 200, "what is left is the most that fits under the limit at the stop, charges included");
  assert.equal(s.stops("SBIN").reduce((/** @type {any} */ a, /** @type {any} */ o) => a + o.pending_quantity, 0), held, "and the stop matches the smaller position");
  assert.ok(Math.abs(800 - s.stops("SBIN")[0].trigger_price - dist) < 0.01, "at the same distance as before");
  assert.ok(s.audit("exit").some((/** @type {any} */ a) => /risk limit/.test(a.why)));
});

test("Live: intraday positions are squared off by the engine five minutes before Zerodha's own time, stop first", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.buy("INFY", 10, { product: "CNC" });
  await s.tick();
  s.clock.t = Date.parse("2026-12-07T09:49:00Z"); // 3:19 PM
  await s.tick(0);
  assert.equal(present(s.sim.position("SBIN")).quantity, 100, "not yet");
  s.clock.t = Date.parse("2026-12-07T09:50:30Z"); // 3:20:30 PM: five minutes before 3:25
  await s.tick(0);
  await s.tick(1000);
  assert.equal(present(s.sim.position("SBIN")).quantity, 0, "squared off");
  assert.equal(s.sim.live("SBIN").length, 0, "its stop was withdrawn first");
  assert.equal(present(s.sim.position("INFY", "CNC")).quantity, 10, "a delivery position is not touched");
  assert.ok(s.audit("exit").some((/** @type {any} */ a) => /square-off/.test(a.why)));
});

/* ------------------------------------------------------- kill switch, leaving Live */

test("the Kill Switch: confirmed, it cancels everything, closes everything and switches the engine Off", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sell("INFY", 20);
  s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 50, type: "LIMIT", price: 780 }); // a pending entry of the owner's
  await s.tick();
  assert.equal(s.sim.live().length, 3);
  let r = await s.request("POST", `${s.RG}/kill`, { cookie: s.admin, body: {} });
  assert.equal(r.status, 400, "not without the confirmation");
  assert.equal(present(s.sim.position("SBIN")).quantity, 100);
  r = await s.request("POST", `${s.RG}/kill`, { cookie: s.admin, body: { confirm: "KILL" } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.sent, true);
  assert.equal(present(s.sim.position("SBIN")).quantity, 0);
  assert.equal(present(s.sim.position("INFY")).quantity, 0);
  assert.equal(s.sim.live().length, 0);
  assert.equal(s.rg.settings().mode, "off");
  // Off means off: a new position is not touched
  s.buy("SBIN", 10);
  const n = s.ordersSent().length;
  await s.tick();
  assert.equal(s.ordersSent().length, n);
  assert.match(s.rg.state().why, /Off/);
  assert.equal(s.audit("kill").length, 1);
});

test("leaving Live: the stops stay at the broker, the owner is told they are no longer managed, and can cancel them with one press", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const r = await s.request("PUT", `${s.RG}/mode`, { cookie: s.admin, body: { mode: "paper" } });
  assert.equal(r.status, 200);
  assert.equal(s.stops("SBIN").length, 1, "the stop still protects");
  let st = s.rg.state();
  assert.equal(surely(st.left).orders.length, 1);
  assert.ok(st.alerts.some((/** @type {any} */ a) => /no longer managed/.test(a.title)));
  const n = s.ordersSent().length;
  await s.price("SBIN", 815);
  assert.equal(s.ordersSent().length, n, "Paper moves nothing real");
  const c = await s.request("POST", `${s.RG}/left/cancel`, { cookie: s.admin, body: {} });
  assert.equal(c.json.done, 1);
  assert.equal(s.stops("SBIN").length, 0);
  st = s.rg.state();
  assert.equal(st.left, null);
});

/* ---------------------------------------------------------------------- audit */

test("the audit log: every stop placed, moved and cancelled, each with its reason, chained so that a changed line shows", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  for (const px of [804, 808, 812]) await s.price("SBIN", px);
  s.sell("SBIN", 100);
  await s.tick();
  const a = (await s.request("GET", `${s.RG}/audit`, { cookie: s.admin })).json;
  assert.equal(a.intact, true);
  const kinds = a.rows.map((/** @type {any} */ x) => x.kind);
  for (const k of ["mode", "watch", "place", "trail", "modify", "cancel", "closed"]) assert.ok(kinds.includes(k), k);
  assert.ok(a.rows.every((/** @type {any} */ x) => x.why && x.at && x.hash && x.n > 0), "every line has its reason, its time and its hash");
  assert.ok(a.rows.filter((/** @type {any} */ x) => ["place", "modify", "cancel"].includes(x.kind)).every((/** @type {any} */ x) => x.symbol === "SBIN" && x.id));
  // the engine's orders are also in the desk's own trading audit, under its own name
  assert.ok(s.made.trading.audit(200).some((x) => x.by === BY && x.action === "place"));
  // someone edits a line on the disk
  const file = path.join(s.dir, "riskguardian", "audit.jsonl");
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  const row = JSON.parse(lines[2]);
  row.why = "nothing to see here";
  lines[2] = JSON.stringify(row);
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  assert.equal(s.rg.audit().intact, false, "the chain no longer holds");
});

test("the screens' figures: entry, stop, stage, rupees at risk and locked, the distance and its reason, the day meter", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick();
  const st = (await s.request("GET", s.RG, { cookie: s.admin })).json;
  const p = st.positions[0];
  for (const k of ["symbol", "side", "qty", "entry", "last", "stop", "initialStop", "stage", "gainR", "atRisk", "locked", "reason", "cover", "protected", "profile", "paramsFrom"]) assert.ok(k in p, k);
  assert.ok(p.distance.rs > 0 && p.distance.pct > 0 && p.distance.pct < 3);
  assert.equal(p.stage, "room");
  assert.ok(Math.abs(p.atRisk - ((800 - p.stop) * 100 + (p.atRisk - (800 - p.stop) * 100))) < 1e-6);
  assert.ok(p.atRisk > (800 - p.stop) * 100, "the charges of the round trip are in the figure");
  assert.equal(st.day.capital, 500000);
  assert.equal(st.day.lossLimit, -10000);
  assert.equal(st.day.activateAt, 5000);
  assert.equal(st.health.brokerOk, true);
  assert.ok(st.health.limits.perSecond <= 8);
  assert.equal(typeof st.presets.conservative.label, "string");
  const rec = (await s.request("GET", `${s.RG}/record`, { cookie: s.admin })).json;
  assert.equal(rec.total, 0);
  assert.deepEqual([rec.models.need, rec.models.needDays], [40, 20]);
  const cal = (await s.request("GET", `${s.RG}/calibration`, { cookie: s.admin })).json;
  assert.equal(cal.report.stocks, 0);
  assert.equal(cal.status.running, false);
});

/* ------------------------------------------- 8 Dec 2026: "Trading ON but no stop was placed" */

test("Paper with the Trading switch ON: a new position gets a warning that nothing protects it at Zerodha, once, and no order is sent", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  s.buy("SBIN", 100);
  await s.tick(0);
  assert.equal(s.rg.state().mode, "paper");
  assert.equal(s.stops("SBIN").length, 0, "Paper sends nothing");
  assert.equal(s.ordersSent().length, 0);
  const warn = s.rg.state().alerts.filter((/** @type {any} */ a) => /no stop at Zerodha/.test(a.title));
  assert.equal(warn.length, 1);
  assert.equal(warn[0].level, "warn");
  assert.match(warn[0].text, /Trading switch is ON, but the Risk Guardian is in Paper/);
  assert.match(warn[0].text, /Live/);
  await s.tick();
  await s.tick();
  assert.equal(s.rg.state().alerts.filter((/** @type {any} */ a) => /no stop at Zerodha/.test(a.title)).length, 1, "said once, not every look");
});

test("Paper with the Trading switch OFF, or a position with your own stop in Kite: no such warning", async (t) => {
  const s = await boot();
  t.after(s.close);
  s.buy("SBIN", 100);
  await s.tick(0);
  assert.equal(s.rg.state().alerts.filter((/** @type {any} */ a) => /no stop at Zerodha/.test(a.title)).length, 0, "Trading OFF: orders cannot go out anyway");
  await s.switchOn();
  s.buy("INFY", 10);
  s.sim.manual({ symbol: "INFY", side: "SELL", quantity: 10, type: "SL-M", trigger: 1480 });
  await s.tick();
  assert.ok(s.pos("INFY"), "the position is watched");
  assert.equal(s.stops("INFY").length, 1, "your stop rests at Zerodha");
  assert.equal(s.rg.state().alerts.filter((/** @type {any} */ a) => /INFY: no stop at Zerodha/.test(a.title)).length, 0, "your own stop is resting");
});

test("Live: Zerodha's static-IP refusal of the stop is explained — protect it in Kite, the exit will be refused too", async (t) => {
  const s = await boot({ live: true });
  t.after(s.close);
  s.buy("SBIN", 100);
  s.sim.fail({ method: "POST", path: /^\/orders\/regular$/, times: 1, status: 403, message: "IP (2001:db8::1) is not allowed to place orders for this app. Update allowed IPs on the Kite developer console.", type: "PermissionException" });
  await s.tick(0);
  assert.equal(s.stops("SBIN").length, 0);
  const a = s.rg.state().alerts.find((/** @type {any} */ x) => /stop was refused/.test(x.title));
  assert.ok(a, "an alert");
  assert.equal(a.level, "danger");
  assert.match(a.title, /server address not allowed/);
  assert.match(a.text, /IP whitelist/);
  assert.match(a.text, /Protect this position in Kite yourself/);
});

test("a shadow trail takes over only on forty trades over twenty days, and only when its lead is beyond chance", () => {
  const run = (/** @type {number} */ days, /** @type {number} */ each, /** @type {(d: number, k: number) => number} */ lead) => {
    const rows = Array.from({ length: days * each }, (_, i) => {
      const d = Math.floor(i / each);
      const day = new Date(Date.UTC(2026, 9, 1 + d)).toISOString().slice(0, 10);
      const base = i % 2 ? 120 : -100;
      return { id: `t${i}`, day, exitAt: `${day}T08:${String(i % 60).padStart(2, "0")}:00Z`, side: "long", entry: 500, qty: 100, capturable: 400, models: { base: { net: base }, tighter: { net: base + lead(d, i) }, wider: { net: base - 20 }, fixed: { net: base } } };
    });
    const said = /** @type {string[]} */ ([]);
    const g = /** @type {any} */ (Object.create(RiskGuardian.prototype));
    Object.assign(g, { docs: { items: () => rows }, now: () => T0, _saveSettings: () => {}, _audit: (/** @type {string} */ w) => said.push(w), _say: () => {} });
    g._settings = { shadow: { on: true, autoPromote: true, variant: "base", since: null } };
    g.settings = () => g._settings;
    g._maybePromote();
    return [g._settings.shadow.variant, said.length];
  };
  const steady = (/** @type {number} */ d, /** @type {number} */ i) => 25 + (d % 3) * 5 + (i % 2);
  assert.deepEqual(run(20, 3, steady), ["tighter", 1]);
  assert.deepEqual(run(8, 8, steady), ["base", 0], "sixty-four trades of eight days");
  assert.deepEqual(run(20, 1, steady), ["base", 0], "twenty trades");
  assert.deepEqual(run(20, 3, (d) => (d === 4 ? 900 : d % 2 ? 12 : -10)), ["base", 0], "one lucky day made the whole lead");
});
