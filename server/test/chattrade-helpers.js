"use strict";
// Shared by the Chat Trade tests: the whole app against the MOCK Kite server (chattrade/mockkite.js), with the model replaced
// by a SCRIPT (each test says what the "model" answers). No network, no real model, no real order: every order goes the real
// way (chat engine → TradingService → KiteBroker → the mock), and the mock records every request.

const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");

const { createApp } = require("../app");
const { KiteMock } = require("../chattrade/mockkite");
const { SUPERADMIN_EMAIL } = require("../config");
const { surely } = require("./helpers/surely");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";
const T0 = Date.parse("2026-12-07T05:00:00Z"); // Monday 10:30 AM IST: the market is open
const at = (/** @type {any} */ hhmm) => Date.parse(`2026-12-07T${hhmm}:00+05:30`);

const clone = (/** @type {any} */ v) => JSON.parse(JSON.stringify(v));

/** A market-data socket that never connects: the ticker exists, so order updates reach the trading service as in production. */
class QuietSocket extends EventEmitter {
  send() {}
  close() {}
  terminate() {}
}

/** A stand-in for the model: answers come from a queue the test fills. */
function scripted() {
  /**
   * @type {any[]}
   */
  const queue = [];
  /**
   * @type {{ system: any; transcript: any; tools: any; }[]}
   */
  const seen = [];
  let n = 0;
  const client = {
    spec: { providerId: "anthropic", model: "scripted-model", name: "Script" },
    /**
     * @param {{ system: any; transcript: any; tools: any[]; }} args
     */
    async turn(args) {
      seen.push({ system: args.system, transcript: clone(args.transcript), tools: args.tools.map((/** @type {{ name: any; }} */ t) => t.name) });
      const next = queue.shift();
      if (!next) throw Object.assign(new Error("the script has no answer"), { code: "script_empty" });
      const a = typeof next === "function" ? await next(args) : next;
      if (a.error) throw a.error;
      n += 1;
      const calls = (a.calls || []).map((/** @type {{ name: any; input: any; }} */ c, /** @type {any} */ i) => ({ id: `tu_${n}_${i}`, name: c.name, input: c.input }));
      return { stop: calls.length ? "tools" : "text", text: a.text || "", calls, raw: null, provider: "script", usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0 }, model: "scripted-model", servedBy: "scripted-model" };
    },
  };
  return { client, queue, seen, say: (/** @type {any} */ ...answers) => queue.push(...answers) };
}

/** The place_order arguments, every field present as strict mode sends them. */
const placeCall = (o = {}) => ({ name: "place_order", input: { symbol: "SBIN", side: "BUY", purpose: "open_or_add", quantity_mode: "shares", quantity_value: 100, order_type: "MARKET", price: null, trigger_price: null, iceberg_legs: null, stop_loss_trigger: null, inferred_fields: [], ...o } });

/**
 * @param realModel  the evaluation's real-model run: the AI service's own tool client (the owner's key) instead of a script.
 *                   Orders still reach only the mock Kite server.
 * @param again      6 Dec 2026, for the restart tests: { dir, sim, clock } of an earlier boot — a fresh server on the same data
 *                   folder, the same mock Zerodha (its orders and positions as they stand) and the same clock.
 */
async function boot(/** @type {{ stocks?: any, funds?: number, script?: any, clockAt?: number, realModel?: boolean, again?: any }} */ { stocks = { SBIN: [800, 5], INFY: [1500, 5], TATASTEEL: [150, 5], ILLIQ: [42, null] }, funds = 500000, script = scripted(), clockAt = T0, realModel = false, again = null } = {}) {
  const dir = again ? again.dir : fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ct-"));
  const clock = again ? again.clock : { t: clockAt };
  const sim = again ? again.sim : new KiteMock({ now: () => clock.t });
  if (!again) {
    sim.funds.opening = funds;
    for (const [sym, [px, lev, name, tick]] of Object.entries(stocks)) sim.stock(sym, px, { leverage: lev, name: name || `${sym} LIMITED`, ...(tick ? { tick } : {}) });
  }
  let nonce = "";
  const quiet = { log() {}, error() {}, warn() {} };
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "tok" },
    google: () => ({
      authUrl: ({ state, nonce: n2 }) => {
        nonce = n2;
        return `https://accounts.google.com/fake?state=${state}`;
      },
      exchange: async (code) => ({ email: code, emailVerified: true, name: "T", picture: "", nonce }),
    }),
    holidayFetch: async () => {
      throw new Error("no network");
    },
    marketFetch: sim.fetch,
    marketWs: QuietSocket,
    marketGaps: { quote: 0, historical: 0, other: 0 },
    chatTradeClient: realModel ? undefined : () => script.client,
    now: () => clock.t,
    log: quiet,
    flightWatch: false,
    alertWatch: false,
  });
  made.exitGuard.manual();
  made.riskGuardian.manual();
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;
  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: string, body?: any, headers?: Record<string, string>, csrf?: boolean }} */ { cookie, body } = {}) =>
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
  // order updates reach the server the way Zerodha's websocket sends them
  const ticker = made.market.ticker;
  sim.onUpdate = (/** @type {any} */ msg) => ticker && ticker.emit("text", msg);
  const ct = made.chatTrade;
  const CT = "/api/admin/chattrade";
  const s = /** @type {any} */ ({ dir, sim, made, ct, request, admin, login, clock, CT, script });
  s.close = () =>
    new Promise((r) => {
      made.exitGuard.stop();
      made.riskGuardian.stop();
      ct.stop();
      if (made.tradingLease) made.tradingLease.release(); // as index.js does on a clean shutdown (6 Dec 2026)
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  s.switchOn = () => request("PUT", "/api/admin/trading/switch", { cookie: admin, body: { on: true } });
  s.switchOff = () => request("PUT", "/api/admin/trading/switch", { cookie: admin, body: { on: false } });
  /** The owner types a message; the script answers it. */
  s.say = async (/** @type {any} */ text, /** @type {any} */ ...answers) => {
    script.say(...answers);
    const r = await request("POST", `${CT}/message`, { cookie: admin, body: { chatId: s.chatId || "", text } });
    if (r.json && r.json.chat) s.chatId = r.json.chat.id;
    return r;
  };
  s.confirm = (/** @type {any} */ cardId, ack = false) => request("POST", `${CT}/cards/${cardId}/confirm`, { cookie: admin, body: { ack } });
  s.placed = () => sim.sent("place");
  s.later = (ms = 3000) => {
    clock.t += ms;
  };
  s.audit = (/** @type {any} */ kind) => made.store.docs.tail("chattrade/audit", 2000).filter((a) => !kind || a.kind === kind);
  return s;
}

module.exports = { boot, scripted, placeCall, T0, at };
