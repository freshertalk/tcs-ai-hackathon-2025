"use strict";
// The account and trading routes, against a FAKE Zerodha. No network, no real order —
// the fake records every request so the tests can see exactly what would have been sent.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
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
const { TradingService } = require("../trading/service");
const { Coach } = require("../ai/coach");
const { Research } = require("../ai/research");
const { SUPERADMIN_EMAIL } = require("../config");
const { FileDocs, MongoDocs } = require("../docs");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";

/* ------------------------------------------------------------ fake Kite */
function fakeKite() {
  const k = harness({
    log: /** @type {any[]} */ ([]),
    orders: [
      { order_id: "250001", status: "OPEN", variety: "regular", exchange: "NSE", tradingsymbol: "INFY", transaction_type: "BUY", order_type: "LIMIT", product: "CNC", validity: "DAY", quantity: 5, pending_quantity: 5, filled_quantity: 0, price: 1400, trigger_price: 0, average_price: 0, order_timestamp: "2026-11-12 09:20:00", tag: "" },
      { order_id: "250002", status: "COMPLETE", variety: "regular", exchange: "NSE", tradingsymbol: "TCS", transaction_type: "BUY", order_type: "MARKET", product: "MIS", validity: "DAY", quantity: 10, pending_quantity: 0, filled_quantity: 10, price: 0, trigger_price: 0, average_price: 3950, order_timestamp: "2026-11-12 09:30:00", tag: "" },
    ],
    net: [
      { tradingsymbol: "TCS", exchange: "NSE", instrument_token: 2953217, product: "MIS", quantity: 10, overnight_quantity: 0, multiplier: 1, average_price: 3950, close_price: 4000, last_price: 3960, value: -39500, pnl: 100, m2m: 100, unrealised: 100, realised: 0, buy_quantity: 10, buy_price: 3950, buy_value: 39500, sell_quantity: 0, sell_price: 0, sell_value: 0 },
      { tradingsymbol: "SBIN", exchange: "NSE", instrument_token: 779521, product: "MIS", quantity: -20000, overnight_quantity: 0, multiplier: 1, average_price: 800, close_price: 805, last_price: 798, value: 16000000, pnl: 40000, m2m: 40000, unrealised: 40000, realised: 0, buy_quantity: 0, sell_quantity: 20000, sell_price: 800, sell_value: 16000000 },
      { tradingsymbol: "ITC", exchange: "NSE", instrument_token: 424961, product: "MIS", quantity: 0, overnight_quantity: 0, multiplier: 1, average_price: 0, close_price: 400, last_price: 402, pnl: 50, realised: 50, buy_quantity: 100, sell_quantity: 100 },
    ],
    holdings: [{ tradingsymbol: "INFY", exchange: "NSE", instrument_token: 408065, isin: "INE009A01021", product: "CNC", quantity: 40, t1_quantity: 2, used_quantity: 0, average_price: 1300, last_price: 1512.5, close_price: 1500, pnl: 8925, day_change: 12.5, day_change_percentage: 0.83 }],
    nextId: 260000,
    expired: false,
    ltp: /** @type {Record<string, any>} */ ({}), // "NSE:INFY" → last price; anything not listed trades at 1,512.50
    ltpDown: false,
  });
  const json = (/** @type {number} */ status, /** @type {any} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  k.writes = () => k.log.filter((l) => l.method !== "GET" && l.path !== "/session/token");
  k.fetch = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const u = new URL(url);
    const method = init.method || "GET";
    const form = /** @type {any} */ (init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null);
    k.log.push({ method, path: u.pathname, form });
    if (u.pathname === "/session/token") {
      const want = crypto.createHash("sha256").update(API_KEY + form.request_token + API_SECRET).digest("hex");
      if (form.checksum !== want) return json(403, { status: "error", message: "Invalid checksum", error_type: "TokenException" });
      return json(200, { status: "success", data: { access_token: "ACCESS-TOKEN-XYZ", user_id: "AB1234", user_name: "Test User" } });
    }
    if (k.expired) return json(403, { status: "error", message: "Incorrect api_key or access_token", error_type: "TokenException" });
    // the last traded price (a read): what the server judges a market order's value by
    if (method === "GET" && u.pathname === "/quote/ltp") {
      if (k.ltpDown) return json(503, { status: "error", message: "The quote service is not reachable", error_type: "NetworkException" });
      return json(200, { status: "success", data: Object.fromEntries(u.searchParams.getAll("i").map((i) => [i, { instrument_token: 1, last_price: k.ltp[i] || 1512.5 }])) });
    }
    if (method === "GET" && u.pathname === "/user/margins") return json(200, { status: "success", data: { equity: { enabled: true, net: 99725.05, available: { cash: 245431.6, opening_balance: 245431.6, live_balance: 99725.05, collateral: 0, intraday_payin: 0 }, utilised: { debits: 145706.55, exposure: 38981.25, span: 101989, option_premium: 0, holding_sales: 0, m2m_realised: 0, m2m_unrealised: 0 } }, commodity: { enabled: false, net: 0, available: {}, utilised: {} } } });
    if (method === "GET" && u.pathname === "/portfolio/positions") return json(200, { status: "success", data: { net: k.net, day: k.net } });
    if (method === "GET" && u.pathname === "/portfolio/holdings") return json(200, { status: "success", data: k.holdings });
    if (method === "GET" && u.pathname === "/orders") return json(200, { status: "success", data: k.orders });
    if (method === "GET" && u.pathname === "/trades") return json(200, { status: "success", data: [{ trade_id: "T1", order_id: "250002", exchange: "NSE", tradingsymbol: "TCS", transaction_type: "BUY", product: "MIS", quantity: 10, average_price: 3950, fill_timestamp: "2026-11-12 09:30:01" }] });
    if (method === "GET" && /^\/orders\/\w+$/.test(u.pathname)) return json(200, { status: "success", data: k.orders.filter((o) => o.order_id === u.pathname.split("/")[2]) });
    let m = u.pathname.match(/^\/orders\/(regular|amo)$/);
    if (method === "POST" && m) {
      if (form.quantity === "999") return json(400, { status: "error", message: "Insufficient funds", error_type: "MarginException" });
      if (form.order_type === "MARKET" && !form.market_protection) return json(400, { status: "error", message: "Market orders need market protection", error_type: "InputException" });
      k.nextId += 1;
      return json(200, { status: "success", data: { order_id: String(k.nextId) } });
    }
    m = u.pathname.match(/^\/orders\/(regular|amo)\/(\w+)$/);
    if (m && (method === "PUT" || method === "DELETE")) return json(200, { status: "success", data: { order_id: m[2] } });
    // the margin calculator: a JSON list in, one figure per order out — it places nothing
    if (method === "POST" && u.pathname === "/margins/orders") {
      if (k.marginsDown) return json(500, { status: "error", message: "calculator down", error_type: "GeneralException" });
      const legs = JSON.parse(init.body);
      k.marginLegs = legs;
      return json(200, { status: "success", data: legs.map((/** @type {any} */ l) => {
        const total = l.quantity * (l.price || 1500) * (l.product === "MIS" ? 0.2 : 1);
        return { type: "equity", tradingsymbol: l.tradingsymbol, exchange: l.exchange, var: total, span: 0, exposure: 0, option_premium: 0, leverage: l.product === "MIS" ? 5 : 1, charges: { transaction_tax: 1.5, transaction_tax_type: "stt", exchange_turnover_charge: 0.05, sebi_turnover_charge: 0.01, brokerage: 20, stamp_duty: 0.2, gst: { igst: 3.6, total: 3.6 }, total: 25.36 }, total };
      }) });
    }
    return json(400, { status: "error", message: "Route not found", error_type: "GeneralException" });
  };
  return k;
}

/* --------------------------------------------------------------- harness */
async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-trade-"));
  const kite = fakeKite();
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
    marketFetch: kite.fetch,
    marketGaps: { quote: 0, historical: 0, other: 0 },
    now: () => Date.parse("2026-11-12T04:45:00Z"),
  });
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
        res.on("data", (c) => (text += c));
        res.on("end", () => {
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
  const connectKite = async () => {
    await request("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
    const go = await request("GET", "/api/admin/market/kite/login", { cookie: admin });
    const st = new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
    await request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  };
  const close = () =>
    new Promise((r) => {
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  let refN = 0;
  const ref = () => `test-ref-${Date.now()}-${(refN += 1)}`;
  return { dir, kite, made, request, admin, login, connectKite, close, ref, port };
}

const on = (/** @type {any} */ s) => s.request("PUT", "/api/admin/trading/switch", { cookie: s.admin, body: { on: true } });
// a Console tradebook sent the way the Journal page sends it: announced, sent in one part, then finished
/**
 * @param {string} csv
 */
async function uploadCsv(/** @type {any} */ s, csv, name = "tradebook.csv") {
  const buf = Buffer.from(csv);
  const st = await s.request("POST", "/api/admin/trading/journal/upload", { cookie: s.admin, body: { name, size: buf.length } });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const part = await fetch(`http://127.0.0.1:${s.port}/api/admin/trading/journal/upload/${st.json.id}/0`, { method: "PUT", headers: { cookie: s.admin, "x-requested-with": "vpt", "content-type": "application/octet-stream" }, body: buf });
  assert.equal(part.status, 200, await part.text());
  return s.request("POST", `/api/admin/trading/journal/upload/${st.json.id}/finish`, { cookie: s.admin, body: {} });
}

/* ------------------------------------------------------------------ tests */

test("trading routes are for the superadmin only", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/trading/summary")).status, 401);
  await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "helper@example.com" } });
  const helper = await s.login("helper@example.com");
  for (const [m, p] of [["GET", "/api/admin/trading/summary"], ["GET", "/api/admin/trading/status"], ["PUT", "/api/admin/trading/switch"], ["POST", "/api/admin/trading/orders"], ["POST", "/api/admin/trading/exit-all"]]) {
    const r = await s.request(m, p, { cookie: helper, body: m === "GET" ? undefined : { on: true } });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
});

test("the account can be read while trading is switched off", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/trading/summary", { cookie: s.admin })).status, 409, "not connected yet");
  await s.connectKite();
  const r = await s.request("GET", "/api/admin/trading/summary", { cookie: s.admin });
  assert.equal(r.status, 200);
  const d = r.json;
  assert.equal(d.status.enabled, false, "the switch starts OFF");
  assert.equal(d.funds.equity.available.cash, 245431.6);
  assert.equal(d.positions.net[0].symbol, "TCS");
  assert.equal(d.positions.net[0].pnl, 100);
  assert.equal(d.holdings[0].t1, 2);
  assert.equal(d.orders.length, 2);
  assert.equal(d.trades[0].orderId, "250002");
  assert.equal(s.kite.writes().length, 0, "reading sends nothing that changes the account");
});

test("while the switch is OFF every write is refused and nothing reaches Zerodha", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const tries = [
    ["POST", "/api/admin/trading/orders", { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 1, price: 1500, confirm: true, clientRef: s.ref() }],
    ["PUT", "/api/admin/trading/orders/regular/250001", { price: 1401, confirm: true, clientRef: s.ref() }],
    ["DELETE", "/api/admin/trading/orders/regular/250001", { clientRef: s.ref() }],
    ["POST", "/api/admin/trading/exit", { exchange: "NSE", symbol: "TCS", product: "MIS", confirm: true, clientRef: s.ref() }],
    ["POST", "/api/admin/trading/exit-all", { confirm: "EXIT ALL", clientRef: s.ref() }],
  ];
  for (const [m, p, body] of tries) {
    const r = await s.request(/** @type {any} */ (m), /** @type {any} */ (p), { cookie: s.admin, body });
    assert.equal(r.status, 423, `${m} ${p}`);
    assert.equal(r.json.error, "trading_off");
  }
  assert.equal(s.kite.writes().length, 0);
});

test("with the switch ON an order goes out once, with Kite's own parameters", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  assert.equal((await on(s)).json.enabled, true);
  const ref = s.ref();
  const body = { exchange: "NSE", symbol: "infy", side: "BUY", type: "LIMIT", product: "CNC", quantity: 3, price: 1499.999, confirm: true, clientRef: ref };
  const r = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.orderId, /^\d+$/);
  const sent = s.kite.writes();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/orders/regular");
  assert.deepEqual(sent[0].form, { exchange: "NSE", tradingsymbol: "INFY", transaction_type: "BUY", order_type: "LIMIT", product: "CNC", quantity: "3", validity: "DAY", tag: "vptdesk", price: "1500" });

  // a double click (same reference) gets the same answer and sends nothing more
  const again = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body });
  assert.equal(again.json.orderId, r.json.orderId);
  assert.equal(again.json.repeated, true);
  assert.equal(s.kite.writes().length, 1);

  // a market order always carries market protection
  const mk = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 2, confirm: true, clientRef: s.ref() } });
  assert.equal(mk.status, 200, JSON.stringify(mk.json));
  assert.equal(s.kite.writes()[1].form.market_protection, "-1");
  assert.equal(s.kite.writes()[1].form.price, undefined);

  // SL-M carries its trigger
  await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "SL-M", product: "MIS", quantity: 2, trigger: 3900, confirm: true, clientRef: s.ref() } });
  assert.equal(s.kite.writes()[2].form.trigger_price, "3900");
});

test("doubtful orders are refused before they reach Zerodha", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  const base = { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 1, price: 1500, confirm: true };
  const bad = [
    [{ confirm: false }, "unconfirmed"],
    [{ clientRef: "" }, "invalid"],
    [{ type: "SL", price: 1500, trigger: 1510 }, "invalid"], // a buy stop with its trigger above its limit
    [{ exchange: "NFO", symbol: "INFY26NOVFUT" }, "invalid"], // CNC is not for F&O
    [{ product: "NRML" }, "invalid"], // NRML is not for stocks
    [{ quantity: 1.5 }, "invalid"],
    [{ type: "LIMIT", price: 0 }, "invalid"],
    [{ symbol: "INFY; DROP" }, "invalid"],
    [{ type: "MARKET", protection: 150 }, "invalid"],
  ];
  for (const [patch, code] of bad) {
    const r = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { ...base, clientRef: s.ref(), .../** @type {object} */ (patch) } });
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.json.error, code, JSON.stringify(patch));
  }
  assert.equal(s.kite.writes().length, 0);
});

test("per-order limits stop a fat finger, but never an exit", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  await s.request("PUT", "/api/admin/trading/limits", { cookie: s.admin, body: { maxQty: 1000, maxValue: 200000 } });
  const big = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "SBIN", side: "SELL", type: "LIMIT", product: "MIS", quantity: 5000, price: 800, confirm: true, clientRef: s.ref() } });
  assert.equal(big.status, 422, "a fresh 5000-share short is over both limits");
  const value = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 200, price: 1500, confirm: true, clientRef: s.ref() } });
  assert.equal(value.status, 422, "₹3 lakh is over the ₹2 lakh limit");
  assert.equal(s.kite.writes().length, 0);
  // buying back the 20,000-share short is an exit: allowed whatever the limits
  const exit = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "SBIN", product: "MIS", confirm: true, clientRef: s.ref() } });
  assert.equal(exit.status, 200, JSON.stringify(exit.json));
  const sent = s.kite.writes()[0].form;
  assert.equal(sent.transaction_type, "BUY");
  assert.equal(sent.quantity, "20000");
  assert.equal(sent.order_type, "MARKET");
  assert.equal(sent.market_protection, "-1");
});

test("a market order is valued at Zerodha's own price: the page's word alone never passes the limit", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  await s.request("PUT", "/api/admin/trading/limits", { cookie: s.admin, body: { maxQty: 1000, maxValue: 50000 } });
  const market = (/** @type {any} */ extra) => s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "MARKET", product: "CNC", confirm: true, clientRef: s.ref(), ...extra } });
  // 40 × ₹1,512.50 = ₹60,500: over the ₹50,000 limit, with no price from the page, and with one that understates it
  const bare = await market({ quantity: 40 });
  assert.equal(bare.status, 422, JSON.stringify(bare.json));
  assert.match(bare.json.message, /60,500/);
  assert.equal((await market({ quantity: 40, refPrice: 100 })).status, 422, "a low reference price from the page does not lower the value");
  // the page's figure still counts when it is the higher one
  assert.equal((await market({ quantity: 30, refPrice: 2000 })).status, 422);
  assert.equal(s.kite.writes().length, 0);
  // 30 × ₹1,512.50 = ₹45,375: inside the limit
  assert.equal((await market({ quantity: 30 })).status, 200);
  // a stop order is valued at its trigger, with no extra request
  const reads = () => s.kite.log.filter((l) => l.path === "/quote/ltp").length;
  const before = reads();
  const stop = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "SL-M", product: "CNC", quantity: 40, trigger: 1600, confirm: true, clientRef: s.ref() } });
  assert.equal(stop.status, 422);
  assert.equal(reads(), before);
  // no price to be had: a new position is refused (nothing is sent unchecked), an exit still goes
  s.kite.ltpDown = true;
  const blind = await market({ quantity: 1 });
  assert.equal(blind.status, 503, JSON.stringify(blind.json));
  assert.equal(blind.json.error, "no_price");
  assert.equal(s.kite.writes().length, 1, "only the 30-share order went out");
  const exit = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 10, confirm: true, clientRef: s.ref() } });
  assert.equal(exit.status, 200, JSON.stringify(exit.json));
});

test("a change to a waiting order is held to the value limit; making it smaller is always allowed", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  // order 250001 waits at Zerodha: BUY 5 INFY at ₹1,400 = ₹7,000
  await s.request("PUT", "/api/admin/trading/limits", { cookie: s.admin, body: { maxQty: 1000, maxValue: 10000 } });
  const change = (/** @type {any} */ body) => s.request("PUT", "/api/admin/trading/orders/regular/250001", { cookie: s.admin, body: { confirm: true, clientRef: s.ref(), ...body } });
  assert.equal((await change({ quantity: 6, price: 1401 })).status, 200, "₹8,406 is inside ₹10,000");
  const more = await change({ quantity: 8 });
  assert.equal(more.status, 422, "8 × ₹1,400 = ₹11,200 is over the limit");
  assert.match(more.json.message, /11,200/);
  assert.equal((await change({ price: 2100 })).status, 422, "5 × ₹2,100 = ₹10,500");
  // turned into a market order it is valued at Zerodha's last price: 5 × ₹2,400 = ₹12,000
  s.kite.ltp["NSE:INFY"] = 2400;
  assert.equal((await change({ type: "MARKET" })).status, 422);
  // the limit is lowered under the order as it stands: it may still be made smaller or cheaper
  await s.request("PUT", "/api/admin/trading/limits", { cookie: s.admin, body: { maxQty: 1000, maxValue: 5000 } });
  assert.equal((await change({ price: 1390 })).status, 200);
  assert.equal((await change({ quantity: 4 })).status, 200);
  assert.deepEqual(s.kite.writes().map((/** @type {any} */ w) => w.method), ["PUT", "PUT", "PUT"]);
});

test("exit, partial exit, modify and cancel send the right requests", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  const part = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", product: "MIS", quantity: 4, type: "LIMIT", price: 3965, confirm: true, clientRef: s.ref() } });
  assert.equal(part.status, 200, JSON.stringify(part.json));
  assert.deepEqual([part.json.side, part.json.quantity], ["SELL", 4]);
  const tooMany = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", product: "MIS", quantity: 11, confirm: true, clientRef: s.ref() } });
  assert.equal(tooMany.status, 400);
  const none = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "ITC", product: "MIS", confirm: true, clientRef: s.ref() } });
  assert.equal(none.status, 409, "a closed position cannot be exited");

  const mod = await s.request("PUT", "/api/admin/trading/orders/regular/250001", { cookie: s.admin, body: { price: 1405, quantity: 6, confirm: true, clientRef: s.ref() } });
  assert.equal(mod.status, 200, JSON.stringify(mod.json));
  const can = await s.request("DELETE", "/api/admin/trading/orders/regular/250001", { cookie: s.admin, body: { clientRef: s.ref() } });
  assert.equal(can.status, 200);
  const w = s.kite.writes();
  assert.deepEqual(w.map((/** @type {any} */ x) => `${x.method} ${x.path}`), ["POST /orders/regular", "PUT /orders/regular/250001", "DELETE /orders/regular/250001"]);
  assert.deepEqual(w[1].form, { quantity: "6", price: "1405" });
});

test("exit all asks for the words, cancels pending orders when told, then exits every open position", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  assert.equal((await s.request("POST", "/api/admin/trading/exit-all", { cookie: s.admin, body: { confirm: true, clientRef: s.ref() } })).status, 400);
  const r = await s.request("POST", "/api/admin/trading/exit-all", { cookie: s.admin, body: { confirm: "EXIT ALL", cancelOpen: true, clientRef: s.ref() } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.deepEqual(r.json.results.map((/** @type {any} */ x) => `${x.kind} ${x.symbol}`), ["cancel INFY", "exit TCS", "exit SBIN"], "the flat ITC position and the finished TCS order are left alone");
  const w = s.kite.writes();
  assert.equal(w[0].method, "DELETE");
  assert.equal(w[1].form.transaction_type, "SELL");
  assert.equal(w[2].form.transaction_type, "BUY");
});

test("every change and every order is written to the audit log, those Zerodha refuses too", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 1, price: 1500, confirm: true, clientRef: s.ref() } });
  await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "MARKET", product: "CNC", quantity: 1, confirm: true, clientRef: s.ref(), protection: 0.5 } });
  const refused = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 999, price: 10, confirm: true, clientRef: s.ref() } });
  assert.equal(refused.status, 422);
  assert.match(refused.json.message, /Insufficient funds/);
  await s.request("PUT", "/api/admin/trading/switch", { cookie: s.admin, body: { on: false } });
  const a = (await s.request("GET", "/api/admin/trading/audit", { cookie: s.admin })).json.audit;
  assert.deepEqual(a.map((/** @type {any} */ x) => x.action), ["switch-off", "place", "place", "place", "switch-on"]);
  assert.equal(a[1].result.ok, false);
  assert.match(a[1].result.error, /Insufficient funds/);
  assert.equal(a[0].by, SUPERADMIN_EMAIL);
  assert.equal(a[3].result.ok, true);
  assert.ok(!JSON.stringify(a).includes("ACCESS-TOKEN"), "no secret in the log");
});

test("a dead Kite session is forgotten and asks for a fresh login", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  s.kite.expired = true;
  const r = await s.request("GET", "/api/admin/trading/summary", { cookie: s.admin });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_connected");
  assert.equal((await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json.kite.connected, false);
});

test("order updates from Zerodha's stream reach the trading status", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-trade-u-"));
  const ticker = harness(new EventEmitter());
  ticker.isLive = () => true;
  const store = { data: {}, /**
     * @param {any} fn
     */
 update(/** @type {any} */ fn) { fn(this.data); } };
  const market = { ticker, kiteState: () => ({ connected: true, user: "X" }), kiteAuth: () => null };
  const t = new TradingService({ dir, store: /** @type {any} */ (store), market: /** @type {any} */ (market), log: /** @type {any} */ ({ log() {}, error() {} }) });
  /**
   * @type {any}
   */
  const seen = [];
  const off = t.stream((ev) => seen.push(ev.type));
  ticker.emit("text", { type: "message", data: "hello" });
  ticker.emit("text", { type: "order", data: { order_id: "77", status: "COMPLETE", tradingsymbol: "INFY", transaction_type: "BUY", filled_quantity: 3, quantity: 3, average_price: 1500 } });
  off();
  assert.deepEqual(seen, ["hello", "order"]);
  const u = t.status().updates[0];
  assert.deepEqual([u.id, u.status, u.filled], ["77", "COMPLETE", 3]);
});

test("only server/trading/broker.js can send an order; the AI and market folders cannot reach it", () => {
  const root = path.join(__dirname, "..");
  const strip = (/** @type {string} */ src) => src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const folder of ["ai", "market"]) {
    for (const f of fs.readdirSync(path.join(root, folder)).filter((x) => x.endsWith(".js"))) {
      const src = strip(fs.readFileSync(path.join(root, folder, f), "utf8"));
      assert.doesNotMatch(src, /require\(["'][./]*trading/, `${folder}/${f} must not load the trading module`);
      assert.doesNotMatch(src, /\/orders|\/portfolio|\/user\/margins|KiteBroker/, `${folder}/${f} must not name a trading endpoint`);
    }
  }
  for (const f of fs.readdirSync(path.join(root, "trading")).filter((x) => x !== "broker.js")) {
    const src = strip(fs.readFileSync(path.join(root, "trading", f), "utf8"));
    assert.doesNotMatch(src, /fetch\(|api\.kite\.trade/, `trading/${f} must go through the broker`);
  }
});

/* -------------------------------------------------- AI: coach and research */

/**
 * @param {any[]} answers
 */
function aiStub(answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ai-c-"));
  /**
   * @type {any[]}
   */
  const asked = [];
  return {
    asked,
    dir,
    docs: new FileDocs(dir),
    now: () => Date.parse("2026-11-12T04:45:00Z"),
    log: { log() {}, error() {} },
    configured: () => true,
    worldSummary: () => null,
    playbook: { forPrompt: () => "(skills)" },
    _client: () => ({ ask: async (/** @type {any} */ q) => { asked.push(q); return { data: answers.shift(), usage: { inputTokens: 10, outputTokens: 5 }, model: "claude-opus-5-5" }; } }),
    market: {
      watchlist: () => ["TCS", "INFY"],
      context: async () => ({ available: false }),
      verdict: async (/** @type {string} */ s) => ({ available: true, last: s === "TCS" ? 3960 : 1512.5, movement: { atr: 40 }, stance: "neutral", composite: 0, ladder: [{ label: "S1", price: 3900, awayPct: -1.5 }], day: { available: true, headline: "Wait", state: "wait", score: -10 } }),
    },
  };
}

test("the coach reads the book as plain data and flags a stop on the wrong side", async () => {
  const ai = aiStub([{ overview: "o", positions: [{ symbol: "TCS", product: "MIS", action: "hold", urgency: "watch", confidence: "low", reasoning: "r", stop: 3990, target: 4000, invalidation: "i" }], holdings: [{ symbol: "INFY", action: "hold", reasoning: "r" }], risk_note: "x", caveat: "c" }]);
  const c = new Coach(/** @type {any} */ (ai));
  const account = { positions: { net: [{ exchange: "NSE", symbol: "TCS", product: "MIS", quantity: 10, average: 3950, last: 3960, pnl: 100, multiplier: 1 }, { exchange: "NSE", symbol: "ITC", product: "MIS", quantity: 0, last: 402 }] }, holdings: [{ exchange: "NSE", symbol: "INFY", quantity: 40, t1: 2, average: 1300, last: 1512.5, pnl: 1, dayChangePct: 0.8 }], funds: null, orders: [] };
  const r = await c.read(/** @type {any} */ (account));
  const facts = JSON.parse(ai.asked[0].user.split("The book now:\n\n")[1].split("\n\n---")[0]);
  assert.deepEqual(facts.positions.map((/** @type {any} */ p) => p.symbol), ["TCS"], "flat positions are left out");
  assert.equal(facts.positions[0].engine.available, true);
  assert.equal(r.positions[0].stop, null, "a long's stop above the price is dropped");
  assert.match(r.positions[0].notes[0], /wrong side/);
  assert.equal(c.list().readings.length, 1);
});

test("research without an AI key still produces a data sheet for each stock", async () => {
  const ai = harness(aiStub([]));
  ai.configured = () => false;
  ai.brief = async (/** @type {any} */ s) => ({ brief: { price: { last: 1 }, atr: 2, daily: { indicators: { rsi14: 55 }, levels: { pivots: { p: 1 }, supports: [], resistances: [] }, setups: [] }, ruleEngine: {}, backtestsOnThisStock: [] }, verdict: { circuit: null } });
  const r = new Research(/** @type {any} */ (ai));
  r.start({ symbols: ["TCS", "INFY", "bad symbol!"], phase: "post" });
  while (!present(r.job).finishedAt) await new Promise((res) => setImmediate(res));
  assert.equal(present(r.job).error, "");
  const rep = r.report(present(present(r.job).reportId));
  assert.deepEqual(rep.stocks.map((x) => x.symbol), ["TCS", "INFY"]);
  assert.equal(present(rep.stocks[0].sheet).indicators.rsi14, 55);
  assert.equal(rep.stocks[0].note, null);
  assert.equal(rep.model, null);
});

test("the trading switch and limits survive a server restart", () => {
  const { Store } = require("../store");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-trade-r-"));
  const market = { ticker: null, kiteState: () => ({ connected: false }), kiteAuth: () => null };
  const quiet = { log() {}, error() {} };
  const a = new TradingService({ dir, store: new Store(dir), market: /** @type {any} */ (market), log: /** @type {any} */ (quiet) });
  a.setSwitch(true, "me");
  a.setLimits({ maxQty: 250, maxValue: 75000 }, "me");
  const b = new TradingService({ dir, store: new Store(dir), market: /** @type {any} */ (market), log: /** @type {any} */ (quiet) });
  assert.equal(b.status().enabled, true);
  assert.deepEqual(b.status().limits, { maxQty: 250, maxValue: 75000 });
});

/* ------------------------------------------------------------- risk guard */

test("risk guard through the routes: a breach locks the day, blocks new risk, still lets you exit", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  // today's mark-to-market: a ₹6,000 loss
  s.kite.net[0].m2m = -6000;
  s.kite.net[1].m2m = 0;
  const set = await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: true, dailyLoss: 5000, maxOpen: 5 } });
  assert.equal(set.status, 200);
  const st = (await s.request("GET", "/api/admin/trading/risk", { cookie: s.admin })).json;
  assert.equal(st.standing.locked, true);
  assert.equal(st.lock.kind, "loss");
  // a fresh buy is refused…
  const buy = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500, confirm: true, clientRef: s.ref() } });
  assert.equal(buy.status, 423);
  assert.equal(buy.json.error, "risk_locked");
  // …an exit is not
  const exit = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", product: "MIS", confirm: true, clientRef: s.ref() } });
  assert.equal(exit.status, 200, JSON.stringify(exit.json));
  // and selling part of the TCS long through the normal ticket counts as an exit too
  const sell = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 2, confirm: true, clientRef: s.ref() } });
  assert.equal(sell.status, 200, JSON.stringify(sell.json));
  // while locked the limits can tighten, not loosen
  assert.equal((await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: true, dailyLoss: 8000, maxOpen: 5 } })).status, 409);
  assert.equal((await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: false } })).status, 409);
  assert.equal((await s.request("PUT", "/api/admin/trading/risk", { cookie: s.admin, body: { enabled: true, dailyLoss: 4000, maxOpen: 3 } })).status, 200);
  const audit = (await s.request("GET", "/api/admin/trading/audit", { cookie: s.admin })).json.audit.map((/** @type {any} */ a) => a.action);
  assert.ok(audit.includes("risk-lock"));
});

test("journal through the routes: today's fills are captured, a Console CSV imports, trips can be tagged", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const v = (await s.request("GET", "/api/admin/trading/journal?range=all", { cookie: s.admin })).json;
  assert.equal(v.fills, 1, "today's TCS fill from Zerodha");
  assert.equal(v.stats.open, 1);
  const csv = "symbol,exchange,trade_type,quantity,price,trade_id,order_id,order_execution_time\nRELIANCE,NSE,buy,5,1280,A1,O1,2026-11-03T09:20:00\nRELIANCE,NSE,sell,5,1290,A2,O2,2026-11-03T11:20:00\n";
  const res = await uploadCsv(s, csv);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.added, 2);
  const after = (await s.request("GET", "/api/admin/trading/journal?range=all", { cookie: s.admin })).json;
  const rel = after.trips.find((/** @type {any} */ x) => x.symbol === "RELIANCE");
  assert.equal(rel.pnl, 50);
  assert.ok(rel.charges > 0 && rel.net < 50);
  const tag = await s.request("PUT", "/api/admin/trading/journal/tags", { cookie: s.admin, body: { key: rel.key, setup: "Opening range", mistakes: ["Exited too early"] } });
  assert.equal(tag.status, 200, JSON.stringify(tag.json));
  assert.equal((await s.request("PUT", "/api/admin/trading/journal/tags", { cookie: s.admin, body: { key: "nonsense" } })).status, 400);
  const tagged = (await s.request("GET", "/api/admin/trading/journal?range=all&setup=Opening%20range", { cookie: s.admin })).json;
  assert.equal(tagged.stats.trades, 1);
  assert.equal(tagged.stats.by.setup[0].key, "Opening range");
});

test("the pre-trade check gives margin, charges and the desk's verdict, and places nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("POST", "/api/admin/trading/preview", { body: {} })).status, 401);
  await s.connectKite();
  const ask = (/** @type {any} */ body) => s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body });

  // the switch is off: the check still answers, and says the order would be refused
  const off = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 10, price: 1500 });
  assert.equal(off.status, 200, JSON.stringify(off.json));
  assert.equal(off.json.margin, 15000);
  assert.equal(off.json.charges.total, 25.36);
  assert.equal(off.json.charges.brokerage, 20);
  assert.equal(off.json.available, 99725.05);
  assert.equal(off.json.enough, true);
  assert.equal(off.json.value, 15000);
  assert.equal(off.json.ok, false);
  assert.match(off.json.checks.find((/** @type {any} */ c) => c.id === "switch").text, /OFF/);
  assert.deepEqual(s.kite.marginLegs, [{ exchange: "NSE", tradingsymbol: "INFY", transaction_type: "BUY", variety: "regular", product: "CNC", order_type: "LIMIT", quantity: 10, price: 1500, trigger_price: 0 }]);

  await on(s);
  const fine = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 10, price: 1500 });
  assert.equal(fine.json.ok, true, JSON.stringify(fine.json.checks));
  // 27 Dec 2026: the Loss Shield's verdict is the fifth check (on by default)
  assert.deepEqual(fine.json.checks.map((/** @type {any} */ c) => c.id), ["switch", "funds", "limits", "risk", "shield"]);

  // more than the account has
  const poor = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 100, price: 1500 });
  assert.equal(poor.json.enough, false);
  assert.match(poor.json.checks.find((/** @type {any} */ c) => c.id === "funds").text, /Not enough margin/);
  assert.equal(poor.json.ok, false);

  // above the per-order limit
  const fat = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "MARKET", product: "MIS", quantity: 6000, refPrice: 1500 });
  assert.equal(fat.json.checks.find((/** @type {any} */ c) => c.id === "limits").ok, false);
  assert.equal(fat.json.value, 9000000);

  // an order that only closes what is held is never short of funds
  const exit = await ask({ exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 10, refPrice: 3960 });
  assert.equal(exit.json.reduces, true);
  assert.equal(exit.json.enough, true);

  // a doubtful order is refused the same way the real one would be
  const bad = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 0, price: 1500 });
  assert.equal(bad.status, 400);

  // the calculator failing leaves the rest of the check standing
  s.kite.marginsDown = true;
  const blind = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 10, price: 1500 });
  assert.equal(blind.status, 200);
  assert.equal(blind.json.margin, null);
  assert.match(blind.json.marginNote, /did not answer/);
  assert.ok(blind.json.checks.some((/** @type {any} */ c) => c.id === "limits" && c.ok));

  // nothing was placed, changed or cancelled by any of it
  assert.ok(s.kite.writes().every((/** @type {any} */ w) => w.path === "/margins/orders"), JSON.stringify(s.kite.writes().map((/** @type {any} */ w) => w.path)));
  assert.equal(s.kite.writes().length, 6);
});

test("measured odds and alerts are behind the sign-in like every other reading", async (t) => {
  const s = await boot();
  t.after(s.close);
  for (const [m, p] of [["GET", "/api/admin/market/edge"], ["GET", "/api/admin/market/edge/INFY"], ["GET", "/api/admin/market/signals"], ["GET", "/api/admin/market/alerts"], ["POST", "/api/admin/market/alerts"], ["DELETE", "/api/admin/market/alerts/x"]]) {
    assert.equal((await s.request(m, p, m === "POST" ? { body: {} } : {})).status, 401, `${m} ${p}`);
  }
  const board = await s.request("GET", "/api/admin/market/edge", { cookie: s.admin });
  assert.equal(board.status, 200);
  assert.ok(Array.isArray(board.json.rows));
  assert.equal(board.json.proof.A.t, 2.5);
  assert.deepEqual((await s.request("GET", "/api/admin/market/signals", { cookie: s.admin })).json.signals, []);
  assert.equal((await s.request("GET", "/api/admin/market/edge/bad%20symbol!", { cookie: s.admin })).status, 400);

  const made = await s.request("POST", "/api/admin/market/alerts", { cookie: s.admin, body: { symbol: "infy", price: 1600, dir: "above", note: "breakout" } });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  assert.equal(made.json.alert.symbol, "INFY");
  assert.equal(made.json.alert.by, SUPERADMIN_EMAIL);
  const id = made.json.alert.id;
  assert.equal((await s.request("POST", "/api/admin/market/alerts", { cookie: s.admin, body: { symbol: "INFY", price: -1, dir: "above" } })).status, 400);
  const fired = await s.request("POST", `/api/admin/market/alerts/${id}/fired`, { cookie: s.admin, body: { price: 1600.5 } });
  assert.equal(fired.json.first, true);
  assert.equal((await s.request("GET", "/api/admin/market/alerts", { cookie: s.admin })).json.alerts[0].firedPrice, 1600.5);
  assert.equal((await s.request("DELETE", `/api/admin/market/alerts/${id}`, { cookie: s.admin })).json.alerts.length, 0);
  // none of it reaches Zerodha's order endpoints
  assert.equal(s.kite.writes().length, 0);
});

test("flood control: a visitor who is not signed in gets a small budget, the owner a large one", async (t) => {
  const s = await boot();
  t.after(s.close);
  // the boot above has already spent a few anonymous requests; keep going until refused
  let refused = null;
  for (let i = 0; i < 120 && !refused; i += 1) {
    const r = await s.request("GET", "/api/auth/status");
    if (r.status === 429) refused = r;
  }
  assert.ok(refused, "an anonymous flood is refused");
  assert.match(refused.headers["retry-after"], /^\d+$/);
  assert.equal(refused.json.error, "rate_limited");
  // the signed-in owner is not affected by the anonymous budget
  for (let i = 0; i < 30; i += 1) assert.equal((await s.request("GET", "/api/admin/trading/status", { cookie: s.admin })).status, 200);
});

test("security headers on the private area, and request text cannot forge a log line", () => {
  const { logSafe } = require("../app");
  assert.equal(logSafe("/api/x\r\n[slow] GET /fake took 0 s"), "/api/x  [slow] GET /fake took 0 s");
  assert.equal(logSafe("a".repeat(500)).length, 200);
});

// 1 Jan 2027: "[slow] GET /api/admin/tradeai/job/… took 8.0 s" stood in the live report: the page was waiting for the answer's next step
test("a slow answer is logged; a stream, and a page waiting for TradeAI's next step, are not slow", () => {
  const { isSlow } = require("../app");
  const at = (/** @type {string} */ path, query = {}) => ({ path, query });
  assert.equal(isSlow(2999, at("/admin/market/board")), false);
  assert.equal(isSlow(3000, at("/admin/market/board")), true);
  assert.equal(isSlow(9e6, at("/admin/live"), "text/event-stream; charset=utf-8"), false);
  assert.equal(isSlow(8100, at("/admin/tradeai/job/ab12", { wait: "1" })), false);
  assert.equal(isSlow(11000, at("/admin/tradeai/job/ab12", { wait: "1" })), true, "longer than it is ever held");
  assert.equal(isSlow(4000, at("/admin/tradeai/job/ab12")), true);
  assert.equal(isSlow(4000, at("/admin/market/board", { wait: "1" })), true);
});

test("the pre-trade check adds nudges — the breakeven after charges — and still places nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const ask = (/** @type {any} */ body) => s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body });
  const r = await ask({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "CNC", quantity: 10, price: 1500 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(Array.isArray(r.json.nudges));
  const be = r.json.nudges.find((/** @type {any} */ n) => /Breakeven after charges/.test(n.text));
  assert.ok(be, JSON.stringify(r.json.nudges));
  assert.match(be.text, /₹2\.54 a share/); // 25.36 of charges over 10 shares
  // an order that only closes what you hold gets no nudges: nothing should slow an exit
  assert.ok(r.json.nudges.every((/** @type {any} */ n) => n.level === "info" || n.level === "warn"));
  assert.ok(s.kite.writes().every((/** @type {any} */ w) => w.path === "/margins/orders"), "nothing but the margin calculator was asked");
});

test("tradebook upload in parts: .xlsx and .csv read into the journal, the files kept as they came", async (t) => {
  const s = await boot();
  t.after(s.close);
  const { makeXlsx } = require("./helpers/xlsx-maker");
  const base = `http://127.0.0.1:${s.port}`;
  const H = { cookie: s.admin, "x-requested-with": "vpt" };
  const upload = async (/** @type {string} */ name, /** @type {Buffer<ArrayBuffer>} */ buf, partSize = null) => {
    const st = await s.request("POST", "/api/admin/trading/journal/upload", { cookie: s.admin, body: { name, size: buf.length } });
    assert.equal(st.status, 200, JSON.stringify(st.json));
    const size = partSize || st.json.partSize;
    for (let i = 0, k = 0; i < buf.length; i += size, k += 1) {
      const r = await fetch(`${base}/api/admin/trading/journal/upload/${st.json.id}/${k}`, { method: "PUT", headers: { ...H, "content-type": "application/octet-stream" }, body: buf.subarray(i, i + size) });
      assert.equal(r.status, 200, await r.text());
    }
    return s.request("POST", `/api/admin/trading/journal/upload/${st.json.id}/finish`, { cookie: s.admin, body: {} });
  };
  const head = ["Symbol", "ISIN", "Trade Date", "Exchange", "Segment", "Series", "Trade Type", "Auction", "Quantity", "Price", "Trade ID", "Order ID", "Order Execution Time"];
  const rows = [["Tradebook for Equity"], [], head];
  for (let d = 1; d <= 20; d += 1) {
    const day = `2025-05-${String(d).padStart(2, "0")}`;
    rows.push(["ITC", "INE154A01025", day, "NSE", "EQ", "EQ", "buy", "false", /** @type {any} */ (100), 400, `TX${d}a`, `OX${d}a`, `${day}T09:40:00`]);
    rows.push(["ITC", "INE154A01025", day, "NSE", "EQ", "EQ", "sell", "false", /** @type {any} */ (100), 402, `TX${d}b`, `OX${d}b`, `${day}T13:10:00`]);
  }
  const xlsx = makeXlsx(rows);
  // in small parts, to go through the joining
  const a = await upload("tradebook-EQ-2025.xlsx", xlsx, /** @type {any} */ (700));
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.deepEqual([a.json.kind, a.json.added, a.json.read, a.json.duplicate], ["xlsx", 40, 40, false]);
  assert.match(a.json.file.id, /^[a-f0-9]{16}$/);
  // the same file again: nothing new, kept once
  const again = await upload("copy.xlsx", xlsx);
  assert.deepEqual([again.json.added, again.json.duplicate], [0, true]);
  // a CSV too
  const csv = `${head.join(",")}\nTCS,INE467B01029,2025-06-02,NSE,EQ,EQ,buy,false,2,3900,TC1,OC1,2025-06-02T10:00:00\nTCS,INE467B01029,2025-06-02,NSE,EQ,EQ,sell,false,2,3950,TC2,OC2,2025-06-02T14:00:00\n`;
  const c = await upload("tradebook-EQ-jun.csv", Buffer.from(csv));
  assert.deepEqual([c.json.kind, c.json.added], ["csv", 2]);
  // the journal has them, each counted once
  const fy = (await s.request("GET", "/api/admin/trading/journal?period=fy-2025", { cookie: s.admin })).json;
  assert.equal(fy.stats.trades, 21);
  // the kept files: listed, downloadable byte for byte, readable again, and deletable (the trades stay)
  const list = (await s.request("GET", "/api/admin/trading/journal/files", { cookie: s.admin })).json;
  assert.equal(list.files.length, 2);
  const dl = await fetch(`${base}/api/admin/trading/journal/files/${a.json.file.id}`, { headers: H });
  assert.equal(dl.status, 200);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(xlsx), "the original bytes");
  assert.match(present(dl.headers.get("content-disposition")), /tradebook-EQ-2025\.xlsx/);
  const re = await s.request("POST", `/api/admin/trading/journal/files/${a.json.file.id}/reimport`, { cookie: s.admin, body: {} });
  assert.deepEqual([re.status, re.json.added, re.json.read], [200, 0, 40]);
  const del = await s.request("DELETE", `/api/admin/trading/journal/files/${c.json.file.id}`, { cookie: s.admin });
  assert.deepEqual([del.json.removed, del.json.files.length], [true, 1]);
  assert.equal((await s.request("GET", "/api/admin/trading/journal?period=fy-2025", { cookie: s.admin })).json.stats.trades, 21, "deleting the kept file leaves its trades");
  // refusals: wrong type, too big, out of order, not a tradebook, not the owner
  assert.equal((await s.request("POST", "/api/admin/trading/journal/upload", { cookie: s.admin, body: { name: "x.pdf", size: 10 } })).status, 400);
  assert.equal((await s.request("POST", "/api/admin/trading/journal/upload", { cookie: s.admin, body: { name: "x.csv", size: 99 * 1024 * 1024 } })).status, 400);
  const st = (await s.request("POST", "/api/admin/trading/journal/upload", { cookie: s.admin, body: { name: "bad.csv", size: 12 } })).json;
  assert.equal((await fetch(`${base}/api/admin/trading/journal/upload/${st.id}/1`, { method: "PUT", headers: H, body: Buffer.from("123456789012") })).status, 400);
  await fetch(`${base}/api/admin/trading/journal/upload/${st.id}/0`, { method: "PUT", headers: H, body: Buffer.from("name,age\nA,3") });
  const bad = await s.request("POST", `/api/admin/trading/journal/upload/${st.id}/finish`, { cookie: s.admin, body: {} });
  assert.equal(bad.status, 400);
  assert.match(bad.json.message, /does not look like a Zerodha Console tradebook/);
  assert.equal((await s.request("GET", "/api/admin/trading/journal/files")).status, 401);
});

test("the Retrospective through the routes: for the period shown, saved, listed, opened and removed", async (t) => {
  const s = await boot();
  t.after(s.close);
  let csv = "symbol,exchange,trade_type,quantity,price,trade_id,order_id,order_execution_time\n";
  for (let d = 3; d <= 14; d += 1) {
    const day = `2025-11-${String(d).padStart(2, "0")}`;
    csv += `SBIN,NSE,buy,100,800,R${d}a,O${d}a,${day}T10:00:00\nSBIN,NSE,sell,100,${d % 3 ? 806 : 795},R${d}b,O${d}b,${day}T10:30:00\n`;
  }
  const res = await uploadCsv(s, csv);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const r = await s.request("POST", "/api/admin/trading/journal/retro", { cookie: s.admin, body: { period: "custom", from: "2025-11-01", to: "2025-11-30" } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.period.label, "1 Nov 2025 – 30 Nov 2025");
  assert.ok(["good", "mixed", "bad"].includes(r.json.verdict));
  assert.ok(r.json.wentWell.length + r.json.wentWrong.length >= 2);
  const list = (await s.request("GET", "/api/admin/trading/journal/retros", { cookie: s.admin })).json.retros;
  assert.equal(list[0].id, r.json.id);
  assert.equal((await s.request("GET", `/api/admin/trading/journal/retros/${r.json.id}`, { cookie: s.admin })).json.headline, r.json.headline);
  assert.equal((await s.request("DELETE", `/api/admin/trading/journal/retros/${r.json.id}`, { cookie: s.admin })).json.retros.length, 0);
  assert.equal((await s.request("GET", "/api/admin/trading/journal/retros/zzz", { cookie: s.admin })).status, 404);
  const an = (await s.request("GET", "/api/admin/trading/journal?period=custom&from=2025-11-01&to=2025-11-30", { cookie: s.admin })).json.analytics;
  assert.equal(an.days.length, 12, "every day with a closed trade");
  assert.ok(an.health && an.costs.stt > 0 && an.holding.length === 1);
});

test("the live book: one read gives every position with the day's totals, for the superadmin only", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const r = await s.request("GET", "/api/admin/trading/live", { cookie: s.admin });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.available, true);
  assert.equal(r.json.positions.length, 3);
  assert.equal(r.json.open, 2);
  assert.equal(r.json.pnl, 40150); // Zerodha's own P&L on each: 100 + 40 000 + 50
  assert.equal(r.json.day, 40100); // the day's M2M, as the daily goal counts it (ITC reports no M2M)
  assert.ok(r.json.positions.every((/** @type {any} */ p) => p.key && p.live === false), "no stream in the test: Zerodha's prices stand");
  // the same figures feed the daily goal's check
  const g = await s.request("GET", "/api/admin/trading/discipline", { cookie: s.admin });
  assert.equal(g.status, 200);
  if (g.json.available) assert.equal(g.json.pnl, 40100);
  // the owner only
  await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "helper2@example.com" } });
  const helper = await s.login("helper2@example.com");
  assert.equal((await s.request("GET", "/api/admin/trading/live", { cookie: helper })).status, 403);
  // nothing here sends anything to Zerodha's order endpoints
  assert.equal(s.kite.writes().length, 0);
});

test("every open page is told at once: the switch and the session (status), the exit coach's warnings (notice), price alerts", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  /**
   * @type {any}
   */
  const pushed = [];
  const off = s.made.trading.watchPush((ev) => pushed.push(ev));
  t.after(off);
  await on(s);
  await new Promise((r) => setImmediate(r));
  const st = pushed.filter((/** @type {any} */ e) => e.type === "status");
  assert.ok(st.length >= 1, "a status push after the switch changed");
  assert.equal(st[st.length - 1].status.enabled, true);
  // the Zerodha session ending changes every page's status too
  const n0 = pushed.length;
  s.made.market.disconnect();
  await new Promise((r) => setImmediate(r));
  assert.ok(pushed.length > n0);
  assert.equal(pushed[pushed.length - 1].status.connected, false);
  // a notice: cleaned, with a level
  s.made.trading.notice({ level: "danger", title: "EXIT NOW — SBIN long 10", text: "x".repeat(1000), symbol: "SBIN" });
  const n = pushed.find((/** @type {any} */ e) => e.type === "notice");
  assert.equal(n.notice.level, "danger");
  assert.equal(n.notice.text.length, 400);
  s.made.trading.notice({ level: "weird", title: "", text: "" });
  assert.equal(pushed.filter((/** @type {any} */ e) => e.type === "notice").length, 1, "an empty note is not sent");
  // price alerts: set and removed, told on the market's events
  /**
   * @type {any}
   */
  const alerts = [];
  s.made.market.events.on("alerts", (e) => alerts.push(e.what));
  const made = await s.request("POST", "/api/admin/market/alerts", { cookie: s.admin, body: { symbol: "INFY", price: 1600, dir: "above" } });
  await s.request("POST", `/api/admin/market/alerts/${made.json.alert.id}/fired`, { cookie: s.admin, body: { price: 1600.5 } });
  await s.request("DELETE", `/api/admin/market/alerts/${made.json.alert.id}`, { cookie: s.admin });
  assert.deepEqual(alerts, ["added", "fired", "removed"]);
  assert.equal(s.kite.writes().length, 0);
});

/* ------------------------------------------------------------- loss shield (27 Dec 2026) */

const buyInfy = (/** @type {any} */ s, patch = {}) => ({ exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 300, price: 1500, confirm: true, clientRef: s.ref(), ...patch });

test("loss shield through the routes: on by default, it refuses an entry that could lose too much and says the size that fits", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  const first = (await s.request("GET", "/api/admin/trading/risk", { cookie: s.admin })).json;
  assert.equal(first.shield.config.enabled, true, "in force without being switched on");
  assert.ok(first.shield.standing.capital > 0, "the morning's margin, read from Zerodha");
  assert.equal((await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 500000 } })).status, 200);
  // 300 × ₹1,500 with no stop named: measured 2% away = ₹9,000, over the ₹5,000 for one trade
  const before = s.kite.log.length;
  const no = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: buyInfy(s) });
  assert.equal(no.status, 423);
  assert.equal(no.json.error, "shield_loss");
  assert.match(no.json.message, /^Loss Shield: no stop is named, so the loss is measured 2% from the price: about ₹9,000.*140 or fewer would fit/);
  assert.equal(s.kite.log.slice(before).filter((l) => l.method !== "GET").length, 0, "nothing reached Zerodha");
  // the ticket's check says the same before the press, with the size that fits
  const pre = (await s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body: buyInfy(s) })).json;
  const check = pre.checks.find((/** @type {any} */ c) => c.id === "shield");
  assert.equal(check.ok, false);
  assert.equal(pre.shield.risk.maxQty, 140); // 28 Dec 2026: room is left for what TCS and SBIN, held without a stop, can still lose
  assert.equal(pre.ok, false);
  // with the stop named ₹10 away the same 300 shares can lose ₹3,000: allowed, and the check says so
  const named = (await s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body: buyInfy(s, { stop: 1490 }) })).json;
  assert.match(named.checks.find((/** @type {any} */ c) => c.id === "shield").text, /^Loss Shield: At your stop it would lose about ₹3,000 of the ₹4,208 allowed\./);
  const yes = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: buyInfy(s, { stop: 1490 }) });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  // the refusal is in the audit, in words
  const audit = (await s.request("GET", "/api/admin/trading/audit", { cookie: s.admin })).json;
  assert.ok(JSON.stringify(audit).includes("shield-refused"));
});

test("loss shield: no adding to a losing position", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  // the TCS long (10 at 3,950) is now at 3,900: adding one more is refused
  s.kite.net[0].last_price = 3900;
  await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 500000 } });
  const add = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 3900, confirm: true, clientRef: s.ref() } });
  assert.equal(add.status, 423);
  assert.equal(add.json.error, "shield_add");
  assert.match(add.json.message, /your long in TCS is losing/);
  // selling part of it is a way out: never refused
  const sell = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 2, confirm: true, clientRef: s.ref() } });
  assert.equal(sell.status, 200, JSON.stringify(sell.json));
});

test("loss shield: a day down to its limit stops new positions, still lets you out, and cannot be loosened", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  // the day is ₹10,950 down: 2% of 5,00,000 is reached
  s.kite.net[0].m2m = -11000;
  s.kite.net[1].m2m = 0;
  await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 500000 } });
  const st = (await s.request("GET", "/api/admin/trading/risk", { cookie: s.admin })).json;
  assert.equal(st.shield.lock.kind, "day");
  assert.equal(st.shield.standing.day.left, 0);
  const buy = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: buyInfy(s, { quantity: 1 }) });
  assert.equal(buy.status, 423);
  assert.equal(buy.json.error, "shield_day");
  assert.match(buy.json.message, /until tomorrow\. Closing what you hold is always allowed\./);
  // selling MORE than is held is not a way out: the extra share would be a new short
  const over = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 11, confirm: true, clientRef: s.ref() } });
  assert.equal(over.status, 423);
  assert.equal(over.json.error, "shield_day");
  // out is never blocked: the exit button, and a sell of part through the ticket
  const exit = await s.request("POST", "/api/admin/trading/exit", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", product: "MIS", quantity: 5, confirm: true, clientRef: s.ref() } });
  assert.equal(exit.status, 200, JSON.stringify(exit.json));
  const sell = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "TCS", side: "SELL", type: "MARKET", product: "MIS", quantity: 2, confirm: true, clientRef: s.ref() } });
  assert.equal(sell.status, 200, JSON.stringify(sell.json));
  // while it holds, the limits tighten but do not loosen, and the shield cannot be switched off
  for (const body of [{ dayLossPct: 5 }, { enabled: false }, { tradeLossPct: 0 }, { exits: false }]) {
    const r = await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body });
    assert.equal(r.status, 409, JSON.stringify(body));
    assert.equal(r.json.error, "shield_locked");
  }
  assert.equal((await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { dayLossPct: 1, tradeLossPct: 0.5 } })).status, 200);
  // the lock is stored: it outlives a recovery of the P&L the same day (the rules test shows a recovered P&L against a lock)
  const later = (await s.request("GET", "/api/admin/trading/risk", { cookie: s.admin })).json;
  assert.equal(later.shield.lock.kind, "day");
});

test("loss shield: switched off by the owner it refuses nothing, and only a trader may change it", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  assert.equal((await s.request("PUT", "/api/admin/trading/shield", { body: { enabled: false } })).status, 401);
  const off = await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { enabled: false } });
  assert.equal(off.status, 200);
  assert.equal(off.json.config.enabled, false);
  const yes = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: buyInfy(s) });
  assert.equal(yes.status, 200, JSON.stringify(yes.json));
  const pre = (await s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body: buyInfy(s) })).json;
  assert.equal(pre.checks.find((/** @type {any} */ c) => c.id === "shield"), undefined);
});

test("30 Dec 2026: a price between two of NSE's steps goes on the step: never a worse limit, never a later stop, and it says so", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await on(s);
  const steps = { INFY: 0.1, TCS: 0.1, MRF: 5, SBIN: 0.05, IDEA: 0.01 };
  s.made.trading.market.tickOf = async (symbol) => /** @type {Record<string, any>} */ (steps)[symbol] || null;
  const send = async (/** @type {any} */ body) => (await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", product: "MIS", confirm: true, clientRef: s.ref(), ...body } })).json;
  const last = () => s.kite.writes().filter((/** @type {any} */ w) => /^\/orders/.test(w.path)).slice(-1)[0].form;

  // a buy limit goes down to the step, a protective sell stop goes up to it
  const buy = await send({ symbol: "INFY", side: "BUY", type: "LIMIT", quantity: 1, price: 1500.05 });
  assert.equal(last().price, "1500");
  assert.deepEqual(buy.stepped, { step: 0.1, moved: [{ field: "price", from: 1500.05, to: 1500 }] });
  await send({ symbol: "TCS", side: "SELL", type: "SL-M", quantity: 10, trigger: 3920.05, reduceOnly: true });
  assert.equal(last().trigger_price, "3920.1");
  // trigger and limit move the same way, so the pair stays in order
  await send({ symbol: "TCS", side: "SELL", type: "SL", quantity: 10, trigger: 3920.04, price: 3918.01, reduceOnly: true });
  assert.deepEqual([last().trigger_price, last().price], ["3920.1", "3918.1"]);
  // already on the step: nothing is moved or said
  const plain = await send({ symbol: "SBIN", side: "BUY", type: "LIMIT", quantity: 1, price: 800.05 });
  assert.equal(last().price, "800.05");
  assert.equal(plain.stepped, undefined);

  // the check before the press names the price that will go
  const check = (await s.request("POST", "/api/admin/trading/preview", { cookie: s.admin, body: { exchange: "NSE", symbol: "INFY", side: "BUY", type: "LIMIT", product: "MIS", quantity: 1, price: 1500.05 } })).json;
  assert.match(check.checks.find((/** @type {any} */ c) => c.id === "step").text, /steps of ₹0\.10: the price goes as ₹1,500, not ₹1,500\.05/);
  assert.equal(s.kite.marginLegs[0].price, 1500);

  // a change to a waiting order follows the same rule, by the order's own side (INFY 250001 is a buy)
  await s.request("PUT", "/api/admin/trading/orders/regular/250001", { cookie: s.admin, body: { confirm: true, price: 1398.17, clientRef: s.ref() } });
  assert.equal(last().price, "1398.1");

  // the step is not known, or its reading fails: the price goes as it was asked, as before
  delete /** @type {Record<string, unknown>} */ (steps).TCS;
  await send({ symbol: "TCS", side: "SELL", type: "LIMIT", quantity: 1, price: 3970.03 });
  assert.equal(last().price, "3970.03");
  s.made.trading.market.tickOf = () => {
    throw new Error("no list");
  };
  await send({ symbol: "TCS", side: "SELL", type: "LIMIT", quantity: 1, price: 3971.05 });
  assert.equal(last().price, "3971.05");
});
