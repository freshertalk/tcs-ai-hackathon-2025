"use strict";
// The Exit Guard end to end, against a FAKE Zerodha (docs/architecture/25-exit-guard.md). No network and no real order: the
// fake keeps its own positions and order book and records every request, so each test can see exactly what would have been
// sent — and, above all, that nothing is sent without an approval.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createApp } = require("../app");
const { ExitGuard, NAME } = require("../trading/exitguard");
const { SUPERADMIN_EMAIL } = require("../config");
const { FileDocs, COLLECTIONS } = require("../docs");
const { surely } = require("./helpers/surely");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";
const T0 = Date.parse("2026-12-07T05:00:00Z"); // Monday 10:30 AM IST: the market is open

/* ------------------------------------------------------------ a fake Zerodha with a memory */
function fakeKite() {
  const k = /** @type {any} */ ({
    log: [],
    orders: /** @type {any} */ ([]),
    net: [
      { tradingsymbol: "SBIN", exchange: "NSE", instrument_token: 779521, product: "MIS", quantity: 100, overnight_quantity: 0, multiplier: 1, average_price: 1200, close_price: 1195, last_price: 1220, pnl: 2000 },
      { tradingsymbol: "INFY", exchange: "NSE", instrument_token: 408065, product: "MIS", quantity: -100, overnight_quantity: 0, multiplier: 1, average_price: 1200, close_price: 1205, last_price: 1180, pnl: 2000 },
    ],
    nextId: 260000,
    fill: "complete", // what happens to a new order: complete | open | partial | reject
    fillOnModify: false,
  });
  const json = (/** @type {number} */ status, /** @type {{ status: string; data?: any; message?: string; error_type?: string; }} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const ok = (/** @type {never[]} */ data) => json(200, { status: "success", data });
  k.writes = () => k.log.filter((/** @type {{ method: string; path: string; }} */ l) => l.method !== "GET" && l.path !== "/session/token");
  k.posted = () => k.log.filter((/** @type {{ method: string; path: string; }} */ l) => l.method === "POST" && /^\/orders\//.test(l.path));
  k.puts = () => k.log.filter((/** @type {{ method: string; }} */ l) => l.method === "PUT");
  k.deletes = () => k.log.filter((/** @type {{ method: string; }} */ l) => l.method === "DELETE");
  const settle = (/** @type {any} */ o, /** @type {number} */ qty, /** @type {number} */ price) => {
    o.filled_quantity += qty;
    o.pending_quantity -= qty;
    o.average_price = price;
    const p = k.net.find((/** @type {{ tradingsymbol: any; product: any; }} */ x) => x.tradingsymbol === o.tradingsymbol && x.product === o.product);
    if (p) p.quantity += o.transaction_type === "BUY" ? qty : -qty;
    if (o.pending_quantity === 0) o.status = "COMPLETE";
  };
  k.fetch = async (/** @type {any} */ url, /** @type {{ method?: any, body?: any }} */ init = {}) => {
    const u = new URL(url);
    const method = init.method || "GET";
    const form = init.body ? Object.fromEntries(new URLSearchParams(init.body)) : null;
    k.log.push(/** @type {any} */ ({ method, path: u.pathname, form }));
    if (u.pathname === "/session/token") {
      const want = crypto.createHash("sha256").update(API_KEY + surely(form).request_token + API_SECRET).digest("hex");
      if (surely(form).checksum !== want) return json(403, { status: "error", message: "Invalid checksum", error_type: "TokenException" });
      return ok(/** @type {any} */ ({ access_token: "ACCESS-TOKEN-XYZ", user_id: "AB1234", user_name: "Test User" }));
    }
    if (method === "GET" && u.pathname === "/portfolio/positions") return ok(/** @type {any} */ ({ net: k.net, day: k.net }));
    if (method === "GET" && u.pathname === "/orders") return ok(k.orders);
    let m = u.pathname.match(/^\/orders\/(regular|amo)$/);
    if (method === "POST" && m) {
      k.nextId += 1;
      const qty = Number(surely(form).quantity);
      const o = /** @type {any} */ ({ order_id: String(k.nextId), status: "OPEN", status_message: "", variety: m[1], exchange: surely(form).exchange, tradingsymbol: surely(form).tradingsymbol, transaction_type: surely(form).transaction_type, order_type: surely(form).order_type, product: surely(form).product, validity: surely(form).validity, quantity: qty, pending_quantity: qty, filled_quantity: 0, cancelled_quantity: 0, price: Number(surely(form).price || 0), trigger_price: Number(surely(form).trigger_price || 0), average_price: 0, tag: surely(form).tag || "" });
      k.orders.push(o);
      if (k.fill === "complete") settle(o, qty, o.price);
      else if (k.fill === "partial") settle(o, 40, o.price);
      else if (k.fill === "reject") Object.assign(o, { status: "REJECTED", status_message: "Insufficient funds", pending_quantity: 0 });
      return ok(/** @type {any} */ ({ order_id: o.order_id }));
    }
    m = u.pathname.match(/^\/orders\/(regular|amo)\/(\w+)$/);
    if (m && method === "PUT") {
      const o = k.orders.find((/** @type {{ order_id: string; }} */ x) => x.order_id === m[2]);
      if (!o) return json(400, { status: "error", message: "Order not found", error_type: "OrderException" });
      if (surely(form).order_type) o.order_type = surely(form).order_type;
      if (surely(form).price) o.price = Number(surely(form).price);
      if (surely(form).trigger_price) o.trigger_price = Number(surely(form).trigger_price);
      o.status = o.order_type === "SL" || o.order_type === "SL-M" ? "TRIGGER PENDING" : "OPEN";
      if (k.fillOnModify && o.order_type === "LIMIT") settle(o, o.pending_quantity, o.price);
      return ok(/** @type {any} */ ({ order_id: o.order_id }));
    }
    if (m && method === "DELETE") {
      const o = k.orders.find((/** @type {{ order_id: string; }} */ x) => x.order_id === m[2]);
      if (o && o.status !== "COMPLETE") Object.assign(o, { status: "CANCELLED", cancelled_quantity: o.pending_quantity, pending_quantity: 0 });
      return ok(/** @type {any} */ ({ order_id: m[2] }));
    }
    return json(400, { status: "error", message: "Route not found", error_type: "GeneralException" });
  };
  return k;
}

/* --------------------------------------------------------------- harness */
async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-xg-"));
  const kite = fakeKite();
  const clock = { t: T0 };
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
    marketFetch: kite.fetch,
    marketGaps: { quote: 0, historical: 0, other: 0 },
    now: () => clock.t,
    log: quiet,
    flightWatch: false,
    alertWatch: false,
  });
  made.exitGuard.manual(); // no timer: each test turns the clock itself
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: string, body?: any }} */ { cookie, body } = {}) =>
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
          const jar = (res.headers["set-cookie"] || []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");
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
  const st = new URLSearchParams(surely(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  await request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  const close = () =>
    new Promise((r) => {
      made.exitGuard.stop();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  let refN = 0;
  const s = /** @type {any} */ ({ dir, kite, made, guard: made.exitGuard, request, admin, login, close, clock, port });
  s.ref = () => `xg-test-${Date.now()}-${(refN += 1)}`;
  s.switchOn = () => request("PUT", "/api/admin/trading/switch", { cookie: admin, body: { on: true } });
  /** One reading of one position, as the flight deck would hand it over. */
  s.look = (/** @type {any} */ symbol, /** @type {number} */ last, /** @type {{ side?: string, qty?: number, avg?: number, rsi?: number, peak?: number | null, bid?: number, ask?: number, step?: number, product?: string, state?: string, why?: string[] }} */ { side = "long", qty = 100, avg = 1200, rsi = 55, peak = null, bid, ask, step = 1000, product = "MIS", state = "hold", why = [] } = {}) => {
    clock.t += step;
    s.guard.onLook({ key: `NSE:${symbol}:${product}`, symbol, exchange: "NSE", product, side, qty, avg, entryAt: T0 - 30 * 60000, advice: { state, word: state === "exit-now" ? "Exit now" : "Hold", pressure: 20, reasons: { exit: why, hold: [] }, metrics: { last, bid: bid === undefined ? Math.round((last - 0.05) * 100) / 100 : bid, ask: ask === undefined ? Math.round((last + 0.05) * 100) / 100 : ask, unit: 2.5, rsi1: rsi, peak } } });
  };
  /** The owner's long example: 100 SBIN bought at 1,200, up to 1,220, then turning. Ends with the proposal raised. */
  s.turnLong = (symbol = "SBIN") => {
    s.look(symbol, 1220, { rsi: 76 });
    for (const px of [1219.6, 1219.2, 1218.5, 1218.45, 1218.4]) s.look(symbol, px, { rsi: 70 });
    return s.live(symbol);
  };
  /** The mirror: 100 INFY sold short at 1,200, down to 1,180, then turning up. */
  s.turnShort = (symbol = "INFY") => {
    s.look(symbol, 1180, { side: "short", rsi: 24 });
    for (const px of [1180.4, 1180.8, 1181.5, 1181.55, 1181.6]) s.look(symbol, px, { side: "short", rsi: 30 });
    return s.live(symbol);
  };
  s.live = (/** @type {string} */ symbol) => s.guard.state().proposals.find((/** @type {{ symbol: string; state: string; }} */ p) => p.symbol === symbol && p.state === "live") || null;
  s.get = (/** @type {string} */ id) => s.guard.state().proposals.find((/** @type {{ id: string; }} */ p) => p.id === id) || null;
  s.approve = (/** @type {any} */ id, body = {}) => request("POST", `/api/admin/trading/exit-guard/${id}/approve`, { cookie: admin, body: { clientRef: s.ref(), ...body } });
  s.tick = async (ms = 800) => {
    clock.t += ms;
    await s.guard.tick();
  };
  return s;
}

/* ------------------------------------------------------------------ tests */

test("the Exit Guard's routes are for superadmins only, and its settings stay inside their limits", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/trading/exit-guard")).status, 401);
  await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "helper@example.com" } });
  const helper = await s.login("helper@example.com");
  for (const [m, p] of [["GET", "/api/admin/trading/exit-guard"], ["GET", "/api/admin/trading/exit-guard/record"], ["PUT", "/api/admin/trading/exit-guard/settings"], ["POST", "/api/admin/trading/exit-guard/xgabc/approve"], ["POST", "/api/admin/trading/exit-guard/xgabc/not-now"]]) {
    assert.equal((await s.request(m, p, { cookie: helper, body: m === "GET" ? undefined : {} })).status, 403, `${m} ${p}`);
  }
  const st = (await s.request("GET", "/api/admin/trading/exit-guard", { cookie: s.admin })).json;
  assert.deepEqual(st.settings, { enabled: true, sensitivity: "balanced", minProfit: 250, approveSecs: 90, snoozeMins: 3, sound: true });
  assert.equal(st.active, false);
  assert.match(st.why, /Trading is switched OFF/);
  const put = await s.request("PUT", "/api/admin/trading/exit-guard/settings", { cookie: s.admin, body: { sensitivity: "patient", minProfit: 500, approveSecs: 9999, nonsense: true } });
  assert.deepEqual(put.json.settings, { enabled: true, sensitivity: "patient", minProfit: 500, approveSecs: 180, snoozeMins: 3, sound: true });
  assert.equal(s.kite.writes().length, 0);
  assert.ok(COLLECTIONS.includes(NAME), "the record is kept one item per proposal, and in the backup");
});

test("with the trading switch OFF the guard says nothing; with it ON it proposes — and still sends nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal(s.turnLong(), null, "switch OFF: a perfect turn raises no proposal");
  assert.equal(s.guard.state().proposals.length, 0);
  await s.switchOn();
  // the turn is still on: the next readings raise it
  for (const px of [1218.35, 1218.3, 1218.25]) s.look("SBIN", px, { rsi: 70 });
  const p = s.live("SBIN");
  assert.ok(p, "switch ON: the proposal is raised");
  assert.equal(p.action, "SELL");
  assert.equal(p.qty, 100);
  assert.equal(s.kite.writes().length, 0, "a proposal is words on a screen: no order, no change, nothing");
  // switching trading OFF again withdraws it on the next reading
  await s.request("PUT", "/api/admin/trading/switch", { cookie: s.admin, body: { on: false } });
  s.look("SBIN", 1218.2, { rsi: 70 });
  assert.equal(s.live("SBIN"), null);
  assert.match(s.get(p.id).why, /Trading is switched OFF/);
  const r = await s.approve(p.id);
  assert.equal(r.status, 409);
  assert.equal(s.kite.writes().length, 0);
});

test("LONG: bought 100 at 1,200, up to 1,220, turning — the popup's figures, then one SELL LIMIT at the best bid on approval", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  assert.ok(p);
  assert.equal(p.side, "long");
  assert.equal(p.trigger.best, 1220);
  assert.equal(p.trigger.run, 20);
  assert.equal(p.price.limit, 1218.35, "the best bid when the last price is 1,218.40");
  assert.equal(p.price.floor, 1200.9);
  assert.equal(p.price.band, 0.25);
  assert.equal(p.price.worst, 1218.1);
  assert.equal(p.money.gross, 1835);
  assert.deepEqual(Object.keys(p.money.charges), ["brokerage", "stt", "exchange", "sebi", "gst", "stamp", "dp", "total"]);
  assert.equal(p.money.net, Math.round((1835 - p.money.charges.total) * 100) / 100);
  assert.ok(p.money.bestNet > p.money.net && p.money.givenBack > 0);
  assert.equal(p.secondsLeft, 90);
  assert.match(p.reasons[0], /ran ₹20\.00 a share in your favour to ₹1,220\.00/);
  assert.equal(s.kite.writes().length, 0);

  const r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.state, "working");
  const sent = s.kite.posted();
  assert.equal(sent.length, 1, "exactly one order");
  assert.deepEqual(sent[0].form, { exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "LIMIT", product: "MIS", quantity: "100", validity: "DAY", tag: "vptdesk", price: "1218.35" });
  assert.equal(sent[0].path, "/orders/regular");

  await s.tick();
  const done = s.get(p.id);
  assert.equal(done.state, "filled");
  assert.equal(done.order.filled, 100);
  assert.equal(done.result.price, 1218.35);
  assert.equal(done.result.net, p.money.net);
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "SBIN")).quantity, 0, "the position is closed, not reversed");
  assert.equal(s.kite.writes().length, 1, "nothing else was sent");

  // the same press sent twice, or a second press: never a second order
  assert.equal((await s.approve(p.id)).status, 409);
  assert.equal(s.kite.posted().length, 1);
  // the audit log has the proposal, the approval, the order and the end
  const audit = (await s.request("GET", "/api/admin/trading/audit", { cookie: s.admin })).json.audit.map((/** @type {{ action: any; }} */ a) => a.action);
  for (const a of ["exit guard: proposed", "exit guard: approved", "exit", "exit guard: filled"]) assert.ok(audit.includes(a), a);
  const rec = (await s.request("GET", "/api/admin/trading/exit-guard/record", { cookie: s.admin })).json;
  assert.equal(rec.stats.approved, 1);
  assert.equal(rec.stats.booked, p.money.net);
  assert.equal(rec.proposals[0].id, p.id);
});

test("SHORT: sold 100 at 1,200, down to 1,180, turning up — one BUY LIMIT at the best offer on approval", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnShort();
  assert.ok(p);
  assert.equal(p.side, "short");
  assert.equal(p.action, "BUY");
  assert.equal(p.trigger.best, 1180);
  assert.equal(p.price.limit, 1181.65, "the best offer when the last price is 1,181.60");
  assert.equal(p.price.floor, 1199.1);
  assert.equal(p.price.worst, 1181.9, "it may follow the price UP by one band at most");
  assert.equal(p.money.gross, 1835);
  const r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const sent = s.kite.posted();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].form, { exchange: "NSE", tradingsymbol: "INFY", transaction_type: "BUY", order_type: "LIMIT", product: "MIS", quantity: "100", validity: "DAY", tag: "vptdesk", price: "1181.65" });
  await s.tick();
  assert.equal(s.get(p.id).state, "filled");
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "INFY")).quantity, 0);
  // the other position was never touched
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "SBIN")).quantity, 100);
});

test("only the position that turned is proposed and closed: there is no bulk square-off", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  // INFY (short) is still running in the owner's favour while SBIN (long) turns
  s.look("INFY", 1181, { side: "short", rsi: 30 });
  s.look("INFY", 1180.5, { side: "short", rsi: 28 });
  const p = s.turnLong();
  s.look("INFY", 1180, { side: "short", rsi: 26 });
  const st = s.guard.state();
  assert.deepEqual(st.proposals.map((/** @type {{ symbol: any; }} */ x) => x.symbol), ["SBIN"]);
  assert.deepEqual(st.watching.map((/** @type {{ symbol: any; }} */ w) => w.symbol).sort(), ["INFY", "SBIN"]);
  await s.approve(p.id);
  await s.tick();
  assert.deepEqual(s.kite.posted().map((/** @type {{ form: { tradingsymbol: any; }; }} */ l) => l.form.tradingsymbol), ["SBIN"]);
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "INFY")).quantity, -100);
  const src = fs.readFileSync(path.join(__dirname, "..", "trading", "exitguard.js"), "utf8");
  assert.doesNotMatch(src, /exitAll|exit-all/);
});

test("while you decide: a small move goes at the fresh best price", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  // the bid slipped 30 paise (inside the ₹1.00 drift): sent at the fresh bid, 1,218.05
  const p = s.turnLong();
  const seen = p.price.touch;
  s.look("SBIN", 1218.1, { rsi: 70, step: 300 });
  const r = await s.approve(p.id, { seen });
  assert.equal(r.status, 200);
  assert.equal(r.json.repriced, undefined);
  assert.equal(s.kite.posted()[0].form.price, "1218.05");
  assert.match(r.json.events[r.json.events.length - 1].text, /the best price had moved from ₹1,218\.35 to ₹1,218\.05/);
});

test("while you decide: the price moved more than slightly — nothing is sent, the new figures are shown, and a second press is needed", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  const seen = p.price.touch; // 1,218.35
  s.look("SBIN", 1216.9, { rsi: 66, step: 300 }); // the bid is now 1,216.85: ₹1.50 lower, the drift allowed is ₹1.00
  const r = await s.approve(p.id, { seen });
  assert.equal(r.status, 200);
  assert.equal(r.json.repriced, true);
  assert.equal(r.json.state, "live");
  assert.equal(r.json.price.limit, 1216.85);
  assert.equal(r.json.price.repricedFrom, 1218.35);
  assert.equal(s.kite.writes().length, 0, "nothing was sent");
  // he presses again on the new price
  const again = await s.approve(p.id, { seen: 1216.85 });
  assert.equal(again.json.state, "working");
  assert.equal(s.kite.posted().length, 1);
  assert.equal(s.kite.posted()[0].form.price, "1216.85");
});

test("28 Dec 2026 (audit L7): after a price moved and came back, Approve at the old price sends the order (it was answered from memory, for ever)", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  const shown = p.price.touch;
  // the page's own reference: the proposal and the price it shows, sent as the Idempotency-Key too
  const press = (/** @type {{ id: any; price: any; }} */ q) => {
    const clientRef = `xg-${q.id}-${Math.round(q.price.touch * 100)}`;
    return fetch(`http://127.0.0.1:${s.port}/api/admin/trading/exit-guard/${q.id}/approve`, { method: "POST", headers: { cookie: s.admin, "x-requested-with": "vpt", "content-type": "application/json", "Idempotency-Key": `ref-${clientRef}` }, body: JSON.stringify({ clientRef, seen: q.price.touch }) }).then((r) => r.json());
  };
  const first = { id: p.id, price: { touch: shown } };
  s.look("SBIN", 1217.0, { rsi: 68, step: 500 });
  assert.equal(/** @type {any} */ (await press(first)).repriced, true);
  s.look("SBIN", 1218.4, { rsi: 69, step: 500 });
  assert.equal(s.live("SBIN").price.touch, shown, "back where it was");
  assert.equal(/** @type {any} */ (await press(first)).state, "working");
  assert.equal(s.kite.posted().length, 1);
});

test("a better price while you decide is simply taken", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  s.look("SBIN", 1219.3, { rsi: 70, step: 300 }); // back up, but not to a new high: the bid is 1,219.25
  const r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.json.state, "working");
  assert.equal(s.kite.posted()[0].form.price, "1219.25");
});

test("never at a loss: once closing would not leave a profit after charges, the proposal is withdrawn and an approval sends nothing", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  s.look("SBIN", 1200.6, { rsi: 30, step: 300 }); // the bid is 1,200.55: under the 1,200.90 floor
  assert.equal(s.live("SBIN"), null);
  assert.equal(s.get(p.id).state, "withdrawn");
  assert.match(s.get(p.id).why, /no longer leave a profit after charges/);
  const r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.status, 409);
  assert.equal(s.kite.writes().length, 0);
  // and while the price stays there it does not propose again
  for (const px of [1200.5, 1200.4, 1200.3, 1200.2]) s.look("SBIN", px, { rsi: 30 });
  assert.equal(s.live("SBIN"), null);
});

test("a new high while the popup is open withdraws it: the turn did not hold", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  s.look("SBIN", 1220.4, { rsi: 78 });
  assert.equal(s.get(p.id).state, "withdrawn");
  assert.match(s.get(p.id).why, /new high \(₹1,220\.40\)/);
  assert.equal((await s.approve(p.id)).status, 409);
  assert.equal(s.kite.writes().length, 0);
  // the next turn from the new high is a new proposal
  for (const px of [1220.0, 1219.6, 1218.9, 1218.85, 1218.8, 1218.75]) s.look("SBIN", px, { rsi: 72 });
  const q = s.live("SBIN");
  assert.ok(q && q.id !== p.id);
  assert.equal(q.trigger.best, 1220.4);
});

test("Not now silences that position for the snooze time; an unanswered proposal expires; neither sends anything", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  const r = await s.request("POST", `/api/admin/trading/exit-guard/${p.id}/not-now`, { cookie: s.admin, body: {} });
  assert.equal(r.json.state, "dismissed");
  for (const px of [1218.3, 1218.2, 1218.1, 1218.0]) s.look("SBIN", px, { rsi: 68 });
  assert.equal(s.live("SBIN"), null, "quiet during the three minutes");
  assert.equal(surely(s.guard.state().watching.find((/** @type {{ symbol: string; }} */ w) => w.symbol === "SBIN")).muted, true);
  // three minutes later, still turning: it asks again
  s.clock.t += 3 * 60000;
  for (const px of [1217.9, 1217.8, 1217.7]) s.look("SBIN", px, { rsi: 66 });
  const q = s.live("SBIN");
  assert.ok(q && q.id !== p.id);
  // …and this one is left unanswered
  s.clock.t += 91000;
  await s.guard.tick();
  assert.equal(s.get(q.id).state, "expired");
  const late = await s.approve(q.id);
  assert.equal(late.status, 409);
  assert.equal(s.kite.writes().length, 0);
});

test("not filled: the order follows the best price inside the band, then gives up and cancels the rest — the position stays open", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  s.kite.fill = "open";
  const p = s.turnLong();
  await s.approve(p.id, { seen: p.price.touch });
  const id = s.kite.orders[0].order_id;
  // the bid steps down 10 paise: inside the band (1,218.10 at most) → the order is moved there
  s.look("SBIN", 1218.3, { rsi: 70, step: 100 });
  await s.tick(700);
  assert.deepEqual(s.kite.puts().map((/** @type {{ path: any; form: { price: any; }; }} */ l) => [l.path, l.form.price]), [[`/orders/regular/${id}`, "1218.25"]]);
  assert.equal(s.get(p.id).order.moves.length, 1);
  // the bid falls out of the band: it is not chased; the rest is cancelled
  s.look("SBIN", 1217.6, { rsi: 66, step: 100 });
  await s.tick(1500);
  assert.equal(s.kite.puts().length, 1, "no further move");
  assert.deepEqual(s.kite.deletes().map((/** @type {{ path: any; }} */ l) => l.path), [`/orders/regular/${id}`]);
  await s.tick(800);
  const done = s.get(p.id);
  assert.equal(done.state, "unfilled");
  // 7 Dec 2026: the reason follows as its own sentence (it read "cancelled (The price left … ₹1,217.55).)")
  assert.match(done.why, /^Not filled: the order was cancelled\. The price left the band you approved \(₹1,218\.10 at most; it is ₹1,217\.55\)\. The position is still open\.$/);
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "SBIN")).quantity, 100, "still open");
  assert.equal(s.kite.posted().length, 1, "and no second order was placed by itself");
  // a fresh proposal may follow, and needs a fresh approval
  s.clock.t += 16000;
  for (const px of [1217.5, 1217.45, 1217.4]) s.look("SBIN", px, { rsi: 64 });
  assert.ok(s.live("SBIN"));
  assert.equal(s.kite.posted().length, 1);
});

test("partly filled, or rejected by Zerodha: said as it is", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  s.kite.fill = "partial";
  const p = s.turnLong();
  await s.approve(p.id, { seen: p.price.touch });
  // 40 of 100 filled; the bid stays, so there is nowhere better to move: after four looks the rest is cancelled
  for (let i = 0; i < 5; i += 1) {
    s.look("SBIN", 1218.4, { rsi: 70, step: 100 });
    await s.tick(1500);
  }
  await s.tick(800);
  const part = s.get(p.id);
  assert.equal(part.state, "part");
  assert.equal(part.order.filled, 40);
  assert.equal(part.result.filled, 40);
  assert.match(part.alert, /60 SBIN are still open/);
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "SBIN")).quantity, 60);

  s.kite.fill = "reject";
  const q = s.turnShort();
  await s.approve(q.id, { seen: q.price.touch });
  await s.tick();
  const rej = s.get(q.id);
  assert.equal(rej.state, "rejected");
  assert.match(rej.why, /Zerodha rejected the order: Insufficient funds/);
  assert.equal(surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "INFY")).quantity, -100);
});

test("a stop-loss already waiting is CHANGED into the exit (never a second closing order), and put back if the exit is not filled", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const stop = /** @type {any} */ ({ order_id: "250777", status: "TRIGGER PENDING", status_message: "", variety: "regular", exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "SL", product: "MIS", validity: "DAY", quantity: 100, pending_quantity: 100, filled_quantity: 0, cancelled_quantity: 0, price: 1194, trigger_price: 1195, average_price: 0, tag: "" });
  s.kite.orders.push(stop);
  const p = s.turnLong();
  await new Promise((r) => setImmediate(r));
  assert.match(s.get(p.id).plan.notes[0], /Your waiting stop-loss \(SELL 100 SL, trigger ₹1,195\.00, price ₹1,194\.00\) will be changed into this exit/);
  await s.approve(p.id, { seen: p.price.touch });
  assert.equal(s.kite.posted().length, 0, "no new order");
  assert.deepEqual(s.kite.puts().map((/** @type {{ path: any; form: any; }} */ l) => [l.path, l.form]), [["/orders/regular/250777", { order_type: "LIMIT", price: "1218.35" }]]);
  // not filled, and the price leaves the band: the stop is put back exactly as it was
  s.look("SBIN", 1217.6, { rsi: 66, step: 100 });
  await s.tick(700);
  const done = s.get(p.id);
  assert.equal(done.state, "unfilled");
  assert.match(done.why, /Your stop-loss was put back as it was/);
  assert.deepEqual(s.kite.puts()[1].form, { order_type: "SL", price: "1194", trigger_price: "1195" });
  assert.deepEqual([stop.order_type, stop.price, stop.trigger_price, stop.status], ["SL", 1194, 1195, "TRIGGER PENDING"]);
  assert.equal(s.kite.deletes().length, 0, "the stop was never cancelled");
});

test("two closing orders waiting, a different quantity, or a changed position: the guard does not act", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const order = (/** @type {string} */ id, /** @type {number} */ qty, extra = {}) => (/** @type {any} */ ({ order_id: id, status: "OPEN", status_message: "", variety: "regular", exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "LIMIT", product: "MIS", validity: "DAY", quantity: qty, pending_quantity: qty, filled_quantity: 0, cancelled_quantity: 0, price: 1230, trigger_price: 0, average_price: 0, tag: "", ...extra }));
  s.kite.orders.push(order("250801", 100), order("250802", 100));
  let p = s.turnLong();
  let r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "orders_waiting");
  assert.match(r.json.message, /2 closing orders are already waiting.*Nothing was sent/);
  s.kite.orders.length = 0;
  s.kite.orders.push(order("250803", 40));
  r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.json.error, "orders_waiting");
  assert.match(r.json.message, /different quantity/);
  // the position was part-closed elsewhere (in Kite) a moment ago
  s.kite.orders.length = 0;
  surely(s.kite.net.find((/** @type {{ tradingsymbol: string; }} */ x) => x.tradingsymbol === "SBIN")).quantity = 60;
  r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.json.error, "position_changed");
  assert.equal(s.get(p.id).state, "withdrawn");
  assert.equal(s.kite.writes().length, 0, "in all three cases nothing reached Zerodha");
});

test("a stale price cannot price an order; a missing reference is refused", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  const p = s.turnLong();
  const bad = await s.request("POST", `/api/admin/trading/exit-guard/${p.id}/approve`, { cookie: s.admin, body: {} });
  assert.equal(bad.status, 400);
  s.clock.t += 11000; // no reading for eleven seconds, and the fake Zerodha has no quote to give
  const r = await s.approve(p.id, { seen: p.price.touch });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "stale");
  assert.equal(s.kite.writes().length, 0);
});

test("a CNC sale of holdings (a 'short' in CNC) and F&O are never the guard's business", () => {
  assert.equal(ExitGuard.eligible(/** @type {any} */ ({ exchange: "NSE", product: "MIS", side: "short" })), true);
  assert.equal(ExitGuard.eligible(/** @type {any} */ ({ exchange: "BSE", product: "CNC", side: "long" })), true);
  assert.equal(ExitGuard.eligible(/** @type {any} */ ({ exchange: "NSE", product: "CNC", side: "short" })), false);
  assert.equal(ExitGuard.eligible(/** @type {any} */ ({ exchange: "NFO", product: "NRML", side: "long" })), false);
  assert.equal(ExitGuard.eligible(/** @type {any} */ ({ exchange: "MCX", product: "MIS", side: "long" })), false);
});

test("afterwards the price is read and the proposal scored, whether it was approved or refused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-xg-score-"));
  const clock = { t: T0 };
  const bars = Array.from({ length: 17 }, (_, i) => ({ t: T0 + i * 60000, o: 1218, h: 1218.5 - i * 0.4, l: 1217.5 - i * 0.4, c: 1218 - i * 0.4 }));
  const trading = { status: () => ({ enabled: true, connected: true }), orders: async () => [], note() {} };
  const market = { minuteBarsBetween: async () => bars };
  const g = new ExitGuard(/** @type {any} */ ({ trading, market, docs: new FileDocs(dir), now: () => clock.t, log: { log() {}, error() {} } })).manual();
  const look = (/** @type {number} */ last, /** @type {number} */ rsi) => {
    clock.t += 1000;
    g.onLook({ key: "NSE:SBIN:MIS", symbol: "SBIN", exchange: "NSE", product: "MIS", side: "long", qty: 100, avg: 1200, entryAt: T0 - 1800000, advice: { state: "hold", word: "Hold", pressure: 10, metrics: { last, bid: Math.round((last - 0.05) * 100) / 100, ask: Math.round((last + 0.05) * 100) / 100, unit: 2.5, rsi1: rsi, peak: null } } });
  };
  look(1220, 76);
  for (const px of [1219.6, 1219.2, 1218.5, 1218.45, 1218.4]) look(px, 70);
  const p = g.state().proposals[0];
  g.dismiss(p.id, "owner@example.com");
  clock.t += 16 * 60000 + 1000;
  await g.tick();
  const rec = g.record();
  assert.equal(rec.proposals[0].state, "dismissed");
  assert.equal(rec.proposals[0].outcome.took, "wait");
  assert.equal(rec.proposals[0].outcome.verdict, "exit-better", "the price went on down: the exit would have kept more");
  assert.ok(rec.proposals[0].outcome.saved > 0);
  assert.deepEqual(rec.stats.waits, { scored: 1, right: 0, cost: rec.proposals[0].outcome.saved });
});

test("after a restart an unanswered proposal has expired and a followed order is flagged for a look in Kite", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-xg-restart-"));
  const docs = new FileDocs(dir);
  docs.putItems(NAME, [
    { id: "xgold1", symbol: "SBIN", state: "live", createdAt: T0 - 5000, price: { limit: 1218.35 }, order: null },
    { id: "xgold2", symbol: "INFY", state: "working", createdAt: T0 - 4000, price: { limit: 1181.65 }, order: { id: "260009" } },
    { id: "xgold3", symbol: "TCS", state: "filled", createdAt: T0 - 9000, price: { limit: 4000 }, order: { id: "260001" }, result: { net: 500 } },
  ]);
  const g = new ExitGuard(/** @type {any} */ ({ trading: { status: () => (/** @type {any} */ ({ enabled: false, connected: false })), note() {} }, docs, now: () => T0, log: { log() {}, error() {} } })).manual();
  const rec = g.record();
  const by = Object.fromEntries(rec.proposals.map((p) => [p.id, p]));
  assert.equal(by.xgold1.state, "expired");
  assert.match(by.xgold1.why, /restarted before this was answered. Nothing was sent/);
  assert.equal(by.xgold2.state, "unknown");
  assert.match(by.xgold2.alert, /Check order 260009 in Kite/);
  assert.equal(by.xgold3.state, "filled");
  assert.equal(g.state().proposals.length, 0, "nothing from the last run is offered for approval again");
});

test("a wide spread is no place for an automatic price", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  // the same turn, but the best bid is ₹4 under the last traded price
  s.look("SBIN", 1220, { rsi: 76 });
  for (const px of [1219.6, 1219.2, 1218.5, 1218.45, 1218.4, 1218.35]) s.look("SBIN", px, { rsi: 70, bid: Math.round((px - 4) * 100) / 100 });
  assert.equal(s.live("SBIN"), null);
  assert.equal(s.kite.writes().length, 0);
  // the book heals: it is proposed; then it breaks again just before the press: refused
  s.look("SBIN", 1218.3, { rsi: 70 });
  const p = s.live("SBIN");
  assert.ok(p);
  s.look("SBIN", 1218.3, { rsi: 70, bid: 1214, step: 200 });
  const r = await s.approve(p.id, { seen: 1218.25 });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "wide");
  assert.equal(s.kite.writes().length, 0);
});

test("the guard's file has no way to the broker of its own: every order goes through the trading service, as a LIMIT", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "trading", "exitguard.js"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(src, /fetch\(|api\.kite\.trade|KiteBroker|require\(["']\.\/broker["']\)|_client\(|\/orders/);
  assert.doesNotMatch(src, /"MARKET"|SL-M"\s*,\s*price|\.place\(/, "never a market order, never a fresh order of another kind");
  const calls = [...src.matchAll(/this\.trading\.([a-zA-Z_]+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ["cancel", "exit", "modify", "note", "orders", "positions", "status", "trades"]);
});

/* ------------------------------------------------------------------ the loss side: the Loss Shield's popups (27 Dec 2026) */

const shieldOn = (/** @type {{ request: (arg0: string, arg1: string, arg2: { cookie: any; body: { capital: number; }; }) => any; admin: any; }} */ s, patch = {}) => s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 500000, ...patch } });
/** The long 100 SBIN at 1,200 falling to `px`: three looks, so the breach has held. */
const fall = (/** @type {{ look: (arg0: string, arg1: number, arg2: {}) => void; live: (arg0: string) => any; }} */ s, /** @type {number} */ px, opts = {}) => {
  for (let i = 0; i < 3; i += 1) s.look("SBIN", px, opts);
  return s.live("SBIN");
};

test("LOSS SHIELD: a long down past the limit for one trade is offered for closing, and nothing is sent until the press", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  assert.equal((await shieldOn(s)).status, 200);
  // 1% of 5,00,000 = 5,000. At 1,160 the 100 shares are down 4,000 before charges: inside the limit, nothing is said
  assert.equal(fall(s, 1160), null);
  // at 1,149 the best bid is 1,148.95: down 5,105 before charges
  const p = fall(s, 1149);
  assert.ok(p, "the proposal is raised");
  assert.equal(p.kind, "protect");
  assert.equal(p.protect.rule, "cap");
  assert.equal(p.protect.cap, 5000);
  assert.equal(p.action, "SELL");
  assert.equal(p.qty, 100);
  assert.equal(p.price.limit, 1148.95, "the best bid");
  assert.equal(p.price.floor, null, "a losing position has no break-even floor");
  assert.ok(p.money.net < -5000);
  assert.ok(p.protect.loss > 5000);
  assert.match(p.reasons[0], /Your limit for one trade is ₹5,000\.00/);
  assert.equal(s.kite.writes().length, 0, "a proposal is words on a screen");
  // the press: ONE sell LIMIT at the best bid, through the trading service
  const r = await s.approve(p.id, { seen: 1148.95 });
  assert.equal(r.status, 200);
  const sent = s.kite.posted();
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].form.transaction_type, sent[0].form.order_type, sent[0].form.quantity, sent[0].form.price], ["SELL", "LIMIT", "100", "1148.95"]);
});

test("LOSS SHIELD: a short is bought back at the best offer, and one stray print is not a breach", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const short = { side: "short" };
  s.look("INFY", 1252, short); // one print over the limit…
  s.look("INFY", 1240, short); // …and back: the count starts again
  s.look("INFY", 1252, short);
  assert.equal(s.live("INFY"), null);
  s.look("INFY", 1252, short);
  s.look("INFY", 1252, short);
  const p = s.live("INFY");
  assert.ok(p);
  assert.equal(p.action, "BUY");
  assert.equal(p.price.limit, 1252.05, "the best offer");
  const r = await s.approve(p.id, { seen: 1252.05 });
  assert.equal(r.status, 200);
  assert.deepEqual([s.kite.posted()[0].form.transaction_type, s.kite.posted()[0].form.order_type], ["BUY", "LIMIT"]);
});

test("LOSS SHIELD: the stop named with the entry is remembered, and the price reaching it raises the popup", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  // 10 more SBIN at 1,220 with a stop at 1,205 named on the ticket (the stop itself is not an order)
  const placed = await s.request("POST", "/api/admin/trading/orders", { cookie: s.admin, body: { exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", type: "LIMIT", price: 1220, quantity: 10, validity: "DAY", confirm: true, clientRef: s.ref(), stop: 1205 } });
  assert.equal(placed.status, 200, JSON.stringify(placed.json));
  assert.deepEqual(s.made.trading.shieldFor("NSE:SBIN:MIS").stop, 1205);
  const pos = { qty: 110, avg: 1201.82 };
  assert.equal(fall(s, 1206, pos), null, "above the stop: nothing");
  // at the stop the position is down only a few hundred rupees, far inside the limit for one trade: the stop alone raises it
  s.look("SBIN", 1199, pos);
  s.look("SBIN", 1199, pos);
  s.look("SBIN", 1199, pos);
  const p = s.live("SBIN");
  assert.ok(p);
  assert.equal(p.protect.rule, "stop");
  assert.equal(p.protect.stop, 1205);
  assert.match(p.reasons[0], /reached the stop you named with this trade: ₹1,205\.00/);
  assert.equal(s.kite.posted().length, 1, "only the entry itself has gone to Zerodha");
});

test("LOSS SHIELD: the desk's own exit reading on a losing position raises the popup; on a small loss it does not", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const exit = { state: "exit-now", why: ["Sellers have been in control for five minutes."] };
  assert.equal(fall(s, 1192, exit), null, "down about 800: under a quarter of the limit, the reading alone is not enough");
  const p = fall(s, 1185, exit);
  assert.ok(p);
  assert.equal(p.protect.rule, "coach");
  assert.match(p.reasons[0], /exit reading says exit now/);
  assert.equal(p.reasons[1], "Sellers have been in control for five minutes.");
  // the same loss with the reading at "hold" is left alone
  const s2 = await boot();
  t.after(s2.close);
  await s2.switchOn();
  await shieldOn(s2);
  assert.equal(fall(s2, 1185), null);
});

test("LOSS SHIELD: Not now is respected for the snooze, then it asks again if the limit is still broken", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const p = fall(s, 1149);
  const no = await s.request("POST", `/api/admin/trading/exit-guard/${p.id}/not-now`, { cookie: s.admin, body: {} });
  assert.equal(no.status, 200);
  assert.match(s.get(p.id).why, /left alone for 3 minutes\. The Loss Shield asks again after that if it is still over the limit, and at once if the loss grows by another ₹2,500\.00\./);
  assert.equal(fall(s, 1148), null, "inside the snooze: silent");
  s.clock.t += 3 * 60000;
  const again = fall(s, 1148);
  assert.ok(again, "after the snooze the breach still holds: asked again");
  assert.notEqual(again.id, p.id);
  // a second Not now doubles the wait: three minutes on it is still silent, six minutes on it asks
  await s.request("POST", `/api/admin/trading/exit-guard/${again.id}/not-now`, { cookie: s.admin, body: {} });
  assert.match(s.get(again.id).why, /left alone for 6 minutes\./);
  s.clock.t += 3 * 60000;
  assert.equal(fall(s, 1148), null, "three minutes into a six-minute wait: silent");
  s.clock.t += 3 * 60000;
  const third = fall(s, 1148);
  assert.ok(third, "six minutes on: asked again");
  assert.equal(s.kite.writes().length, 0);
});

test("LOSS SHIELD: inside a wait, a loss that has grown by half the limit is asked about at once", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const p = fall(s, 1149);
  await s.request("POST", `/api/admin/trading/exit-guard/${p.id}/not-now`, { cookie: s.admin, body: {} });
  assert.equal(fall(s, 1140), null, "a little worse, inside the wait: silent");
  // from about ₹5,190 down to about ₹7,790 down
  const grown = fall(s, 1123);
  assert.ok(grown, "asked at once");
  assert.match(grown.reasons.join(" "), /The loss has grown from ₹5,[\d.]+ to ₹7,[\d.]+ since you were last asked\./);
  assert.equal(s.kite.writes().length, 0, "still nothing sent: a popup is words");
});

test("LOSS SHIELD: a loss that comes back inside the limit withdraws the popup", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const p = fall(s, 1149);
  assert.ok(p);
  s.look("SBIN", 1156);
  s.look("SBIN", 1157);
  assert.ok(s.live("SBIN"), "two looks back over the line are not a recovery yet");
  s.look("SBIN", 1158);
  assert.equal(s.live("SBIN"), null);
  assert.match(s.get(p.id).why, /back inside your limit/);
  const r = await s.approve(p.id);
  assert.equal(r.status, 409);
  assert.equal(s.kite.writes().length, 0);
});

test("LOSS SHIELD: its popups have their own switch, and the trading switch still rules both", async (t) => {
  const s = await boot();
  t.after(s.close);
  await shieldOn(s);
  assert.equal(fall(s, 1149), null, "trading switch OFF: nothing is proposed");
  await s.switchOn();
  // the profit side switched off does not switch protection off
  await s.request("PUT", "/api/admin/trading/exit-guard/settings", { cookie: s.admin, body: { enabled: false } });
  const p = fall(s, 1148);
  assert.ok(p, "the Exit Guard is off, the Loss Shield still protects");
  // 28 Dec 2026 (audit L17): switching the profit side off while such a popup is open does not take it away
  await s.request("PUT", "/api/admin/trading/exit-guard/settings", { cookie: s.admin, body: { enabled: true } });
  await s.request("PUT", "/api/admin/trading/exit-guard/settings", { cookie: s.admin, body: { enabled: false } });
  assert.equal(s.live("SBIN").id, p.id);
  await s.request("POST", `/api/admin/trading/exit-guard/${p.id}/not-now`, { cookie: s.admin, body: {} });
  // the shield's own popup switch
  assert.equal((await shieldOn(s, { exits: false })).status, 200);
  s.clock.t += 4 * 60000;
  assert.equal(fall(s, 1147), null);
  assert.equal(s.kite.writes().length, 0);
});

test("LOSS SHIELD: the record counts its exits apart from the profits the Exit Guard booked", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.switchOn();
  await shieldOn(s);
  const p = fall(s, 1149);
  await s.approve(p.id, { seen: 1148.95 });
  for (let i = 0; i < 4; i += 1) await s.tick();
  const rec = (await s.request("GET", "/api/admin/trading/exit-guard/record", { cookie: s.admin })).json;
  assert.equal(rec.stats.protect.proposed, 1);
  assert.equal(rec.stats.protect.approved, 1);
  assert.equal(rec.stats.proposed, 0, "not counted among the profit proposals");
  assert.equal(rec.stats.booked, 0);
  assert.ok(rec.stats.protect.closedAt < 0, "the loss it was closed at");
  assert.equal(rec.proposals[0].kind, "protect");
});
