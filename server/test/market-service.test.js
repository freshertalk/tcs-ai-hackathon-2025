"use strict";
// The Analyzer's data layer and API, against a FAKE Zerodha. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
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
const { tokenExpiry, isMarketHours } = require("../market/service");
const { parseCsv, loginUrl } = require("../market/kite");
const { SUPERADMIN_EMAIL } = require("../config");

const API_KEY = "abcd1234efgh5678";
const API_SECRET = "zyxw9876vuts5432";
const DAY = 86400000;

/* ------------------------------------------------------------ fake Kite */
function fakeKite() {
  const k = harness({
    log: /** @type {any[]} */ ([]), // every request made to "Zerodha"
    failWith: /** @type {Record<string, any> | null} */ (null), // { status, body } → every data call fails this way
    networkDown: false,
    scale: 1, // multiply all historical prices (simulates a split re-adjustment)
    extraBars: 0,
    wick: 0.004, // how far each day reaches past its open and close
    today: "2026-11-12",
    extra: /** @type {Record<string, any>} */ ({}), // "EXCHANGE:SYMBOL" → a raw Kite quote, for instruments a test adds
    failNext: 0, // answer this many data calls with "too many requests"
  });
  const iso = (/** @type {string | number | Date} */ ms) => new Date(ms).toISOString().slice(0, 10);

  // a deterministic daily series: weekdays from 2014 up to "today"
  /**
   * @param {string} today
   */
  function series(today) {
    /** @type {[string, number, number, number, number, number][]} */
    const out = [];
    let p = 500;
    let i = 0;
    for (let t = Date.UTC(2014, 0, 1); t <= Date.parse(`${today}T00:00:00Z`); t += DAY) {
      const dow = new Date(t).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const o = p;
      p = p * (1 + (Math.sin(i / 9) * 0.6 + 0.05) / 100);
      out.push([`${iso(t)}T00:00:00+0530`, o * k.scale, Math.max(o, p) * (1 + k.wick) * k.scale, Math.min(o, p) * (1 - k.wick) * k.scale, p * k.scale, 100000 + (i % 7) * 1000]);
      i += 1;
    }
    return out;
  }

  const json = (/** @type {number} */ status, /** @type {any} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

  k.fetch = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const u = new URL(url);
    k.log.push({ method: init.method || "GET", path: u.pathname, search: u.search, auth: (init.headers || {}).Authorization || "" });
    if (k.networkDown) throw new Error("getaddrinfo ENOTFOUND api.kite.trade");

    if (u.pathname === "/session/token") {
      const f = new URLSearchParams(init.body);
      const want = crypto.createHash("sha256").update(API_KEY + f.get("request_token") + API_SECRET).digest("hex");
      if (f.get("api_key") !== API_KEY || f.get("checksum") !== want) return json(403, { status: "error", message: "Invalid checksum", error_type: "TokenException" });
      return json(200, { status: "success", data: { access_token: "ACCESS-TOKEN-XYZ", user_id: "AB1234", user_name: "Vinay Kumar Tiwari" } });
    }

    if (k.failWith) return json(k.failWith.status, k.failWith.body);
    if (k.failNext > 0) {
      k.failNext -= 1;
      return json(429, { status: "error", message: "Too many requests", error_type: "NetworkException" });
    }
    if (!/^token abcd1234efgh5678:ACCESS-TOKEN-XYZ$/.test((init.headers || {}).Authorization || "")) {
      return json(403, { status: "error", message: "Incorrect api_key or access_token", error_type: "TokenException" });
    }

    if (u.pathname === "/instruments/NSE") {
      const rows = ["instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange"];
      rows.push('408065,1594,INFY,INFOSYS,0,,0,0.05,1,EQ,NSE,NSE');
      rows.push('2953217,11536,TCS,TATA CONSULTANCY SERV LT,0,,0,0.05,1,EQ,NSE,NSE');
      rows.push('738561,2885,RELIANCE,RELIANCE INDUSTRIES,0,,0,0.05,1,EQ,NSE,NSE');
      rows.push('519937,2031,M&M,"MAHINDRA & MAHINDRA, LTD",0,,0,0.05,1,EQ,NSE,NSE');
      rows.push('256265,1001,NIFTY 50,NIFTY 50,0,,0,0,0,EQ,INDICES,NSE');
      rows.push('999,3,INFY26NOVFUT,INFY,0,2026-11-26,0,0.05,400,FUT,NFO-FUT,NFO');
      for (let i = 0; i < 120; i += 1) rows.push(`${5000 + i},${i},ZZFILL${i},FILLER ${i},0,,0,0.05,1,EQ,NSE,NSE`);
      return { ok: true, status: 200, text: async () => rows.join("\n") };
    }

    if (u.pathname === "/quote") {
      /** @type {Record<string, any>} */ const data = {};
      for (const key of u.searchParams.getAll("i")) {
        if (k.extra[key]) data[key] = k.extra[key];
        if (key === "NSE:INFY") data[key] = { instrument_token: 408065, last_price: 1512.5, volume: 4200000, average_price: 1508.2, buy_quantity: 1000, sell_quantity: 800, net_change: 12.5, lower_circuit_limit: 1350, upper_circuit_limit: 1650, last_trade_time: "2026-11-12 10:15:00", ohlc: { open: 1503, high: 1515, low: 1499, close: 1500 } };
        if (key === "NSE:M&M") {
          // a quote that agrees with the price history: up 1.2% on the day, trading above its average price
          const hist = series(k.today);
          const pc = hist[hist.length - 2][4];
          data[key] = { instrument_token: 519937, last_price: Math.round(pc * 1.012 * 20) / 20, volume: 300000, average_price: pc * 1.006, lower_circuit_limit: pc * 0.9, upper_circuit_limit: pc * 1.1, last_trade_time: `${k.today} 10:14:58`, ohlc: { open: pc * 1.001, high: pc * 1.013, low: pc * 0.999, close: pc } };
        }
        if (key === "NSE:TCS") data[key] = { instrument_token: 2953217, last_price: 3960, volume: 900000, ohlc: { open: 4000, high: 4010, low: 3950, close: 4000 } };
      }
      return json(200, { status: "success", data });
    }

    const m = u.pathname.match(/^\/instruments\/historical\/(\d+)\/(day|5minute|minute)$/);
    if (m) {
      const from = present(u.searchParams.get("from")).slice(0, 10);
      const to = present(u.searchParams.get("to")).slice(0, 10);
      if (m[2] === "minute") {
        // forty 1-minute bars from 09:15, climbing a little each minute
        const hist = series(to);
        const pc = hist[hist.length - 2][4];
        const bars = [];
        for (let i = 0; i < 40; i += 1) {
          const mins = 15 + i;
          const o = pc * (1.001 + 0.0003 * i);
          bars.push([`${to}T${mins < 60 ? "09" : "10"}:${String(mins % 60).padStart(2, "0")}:00+0530`, o, o * 1.0006, o * 0.9997, o * 1.0003, 3000 + i * 10]);
        }
        return json(200, { status: "success", data: { candles: bars } });
      }
      if (m[2] === "5minute") {
        const bars = [];
        if (m[1] === "519937") {
          // M&M: a steady morning climb from yesterday's close
          const hist = series(to);
          const pc = hist[hist.length - 2][4];
          for (let i = 0; i < 12; i += 1) {
            const mins = 15 + i * 5;
            const o = pc * (1.001 + 0.001 * i);
            bars.push([`${to}T${mins < 60 ? "09" : "10"}:${String(mins % 60).padStart(2, "0")}:00+0530`, o, o * 1.0015, o * 0.9995, o * 1.001, 20000 + i * 500]);
          }
        } else for (let i = 0; i < 6; i += 1) bars.push([`${to}T09:${15 + i * 5}:00+0530`, 100 + i, 101 + i, 99.5 + i, 100.5 + i, 1000]);
        return json(200, { status: "success", data: { candles: bars } });
      }
      const all = series(to);
      return json(200, { status: "success", data: { candles: all.filter((c) => c[0].slice(0, 10) >= from && c[0].slice(0, 10) <= to) } });
    }
    return json(400, { status: "error", message: "Route not found", error_type: "GeneralException" });
  };
  return k;
}

/* --------------------------------------------------------------- harness */
async function boot(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mkt-"));
  const kite = fakeKite();
  const clock = { ms: Date.parse("2026-11-12T04:45:00Z") }; // Thu 10:15 IST — market open
  let nonce = "";
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    // the front guard turns visitors away while the event loop is behind (test/shield.test.js has its own tests): on a busy machine
    // it did so in the middle of this file's sign-in, and a test about candles failed (1 Jan 2027)
    env: { SETUP_TOKEN: "tok", SHIELD_LAG_MS: "600000", SHIELD_HARD_LAG_MS: "600000" },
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
    screenerIndex: "all", // the fake exchange lists made-up names; the Nifty 100 scope has its own test
    marketGaps: { quote: 0, historical: 0, other: 0 },
    // the flight deck and the live book (server/flight.js, server/trading/livebook.js: the trading side) read the positions every
    // two seconds once Zerodha is connected; these tests are about the market module, and a test that happened to run longer
    // than two seconds (a busy machine) would see that read in its log of what was sent to Zerodha
    flightWatch: false,
    liveBook: false,
    disciplineWatch: false, // the same: its first look comes after five seconds
    now: () => clock.ms,
    ...extra,
  });
  const server = await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  });
  const port = server.address().port;

  const request = (/** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: any, body?: any, csrf?: any }} */ { cookie, body, csrf = true } = {}) =>
    new Promise((resolve, reject) => {
      const h = {};
      if (cookie) h.cookie = cookie;
      if (csrf && method !== "GET") h["x-requested-with"] = "vpt";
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
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            /* not JSON */
          }
          const jar = (res.headers["set-cookie"] || []).map((/** @type {any} */ c) => c.split(";")[0]).filter((/** @type {any} */ c) => !/=$/.test(c)).join("; ");
          resolve({ status: res.statusCode, headers: res.headers, json, text, jar });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });

  await request("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const start = await request("GET", "/api/auth/google/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const cb = await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(SUPERADMIN_EMAIL)}`, { cookie: start.jar });
  const admin = cb.jar;

  // the full Zerodha login round trip
  async function connectKite() {
    await request("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
    const go = await request("GET", "/api/admin/market/kite/login", { cookie: admin });
    const st = new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
    return request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  }

  const close = () =>
    new Promise((r) => {
      if (made.market.ticker) made.market.ticker.close();
      if (server.closeAllConnections) server.closeAllConnections(); // an open event stream would keep it alive
      server.close(r);
    });
  return { dir, kite, clock, made, request, admin, connectKite, port, close };
}

const dataCalls = (/** @type {any} */ kite) => kite.log.filter((/** @type {any} */ l) => l.path !== "/session/token");

/* ----------------------------------------------------------------- units */

test("a Kite token expires at 6 AM IST on the day after login", () => {
  const at = (/** @type {string} */ s) => Date.parse(s);
  // logged in Thu 12 Nov 10:00 IST → dies Fri 13 Nov 06:00 IST (00:30 UTC)
  assert.equal(new Date(tokenExpiry(at("2026-11-12T04:30:00Z"))).toISOString(), "2026-11-13T00:30:00.000Z");
  // logged in at 02:00 IST → dies the same morning at 06:00 IST
  assert.equal(new Date(tokenExpiry(at("2026-11-11T20:30:00Z"))).toISOString(), "2026-11-12T00:30:00.000Z");
  // logged in exactly at 06:00 IST → the next day
  assert.equal(new Date(tokenExpiry(at("2026-11-12T00:30:00Z"))).toISOString(), "2026-11-13T00:30:00.000Z");
});

test("market hours are judged in IST, on weekdays", () => {
  assert.equal(isMarketHours(Date.parse("2026-11-12T04:45:00Z")), true); // Thu 10:15 IST
  assert.equal(isMarketHours(Date.parse("2026-11-12T12:00:00Z")), false); // Thu 17:30 IST
  assert.equal(isMarketHours(Date.parse("2026-11-14T04:45:00Z")), false); // Saturday
  assert.equal(isMarketHours(Date.parse("2026-11-11T23:00:00Z")), false); // Thu 04:30 IST
});

test("CSV parsing copes with quoted commas", () => {
  assert.deepEqual(parseCsv('a,b\n1,"x, y"\r\n2,"he said ""hi"""\n'), [["a", "b"], ["1", "x, y"], ["2", 'he said "hi"']]);
});

test("the login URL carries the key and a state, nothing secret", () => {
  const u = new URL(loginUrl(API_KEY, "STATE1"));
  assert.equal(u.origin + u.pathname, "https://kite.zerodha.com/connect/login");
  assert.equal(u.searchParams.get("api_key"), API_KEY);
  assert.equal(u.searchParams.get("redirect_params"), "state=STATE1");
  assert.ok(!u.href.includes(API_SECRET));
});

/* ------------------------------------------------------------ connection */

test("every market route needs a signed-in admin", async (t) => {
  const s = await boot();
  t.after(s.close);
  for (const p of ["/api/admin/market/status", "/api/admin/market/quotes", "/api/admin/market/scan", "/api/admin/market/analysis/INFY", "/api/admin/market/backtest/INFY", "/api/admin/market/search?q=IN", "/api/admin/market/watchlist"]) {
    assert.equal((await s.request("GET", p)).status, 401, p);
  }
  assert.equal((await s.request("PUT", "/api/admin/market/kite", { body: { apiKey: API_KEY, apiSecret: API_SECRET } })).status, 401);
  // not signed in → the Kite login/callback just go back to the sign-in page
  assert.equal((await s.request("GET", "/api/admin/market/kite/login")).headers.location, "/vdesk");
  assert.equal((await s.request("GET", "/api/admin/market/kite/callback?request_token=x&state=y")).headers.location, "/vdesk");
});

test("Kite credentials: validated, stored encrypted, never sent back", async (t) => {
  const s = await boot();
  t.after(s.close);
  let r = await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: "bad key!", apiSecret: API_SECRET } });
  assert.equal(r.status, 400);
  r = await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: API_KEY, apiSecret: "" } });
  assert.equal(r.status, 400, "a secret is required the first time");

  r = await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
  assert.equal(r.status, 200);
  assert.equal(r.json.kite.configured, true);
  assert.equal(r.json.kite.connected, false);
  assert.ok(!r.text.includes(API_SECRET) && !r.text.includes(API_KEY), "neither the key nor the secret is echoed");
  assert.equal(r.json.kite.apiKeyHint, "abc…78");

  const disk = fs.readFileSync(path.join(s.dir, "db.json"), "utf8");
  assert.ok(!disk.includes(API_SECRET), "secret is encrypted at rest");
});

test("the daily login: state-checked round trip, checksum-signed exchange, token encrypted", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });

  const go = await s.request("GET", "/api/admin/market/kite/login", { cookie: s.admin });
  assert.equal(go.status, 302);
  assert.match(go.headers.location, /^https:\/\/kite\.zerodha\.com\/connect\/login\?/);
  const st = new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");

  // forged state → refused, nothing exchanged
  let cb = await s.request("GET", "/api/admin/market/kite/callback?request_token=REQTOKEN123&status=success&state=forged", { cookie: `${s.admin}; ${go.jar}` });
  assert.match(cb.headers.location, /kite=error/);
  assert.equal(s.kite.log.filter((l) => l.path === "/session/token").length, 0);

  // no state cookie → refused
  cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&status=success&state=${st}`, { cookie: s.admin });
  assert.match(cb.headers.location, /kite=error/);

  // the real thing
  cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&status=success&state=${st}`, { cookie: `${s.admin}; ${go.jar}` });
  assert.equal(cb.headers.location, "/vdesk/stock-report?kite=connected");

  const status = (await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json;
  assert.equal(status.mode, "kite");
  assert.equal(status.kite.user, "Vinay Kumar Tiwari");
  assert.equal(status.kite.expiresAt, "2026-11-13T00:30:00.000Z");
  assert.match(status.redirectUrl, /\/api\/admin\/market\/kite\/callback$/);

  const disk = fs.readFileSync(path.join(s.dir, "db.json"), "utf8");
  assert.ok(!disk.includes("ACCESS-TOKEN-XYZ"), "the access token is encrypted at rest");
});

test("a wrong secret is reported, not swallowed", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: API_KEY, apiSecret: "wrongsecret12345" } });
  const go = await s.request("GET", "/api/admin/market/kite/login", { cookie: s.admin });
  const st = new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  const cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&status=success&state=${st}`, { cookie: `${s.admin}; ${go.jar}` });
  assert.match(decodeURIComponent(cb.headers.location), /Zerodha said: Invalid checksum/);
  assert.equal((await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json.mode, "none");
});

test("the session ends by itself at 6 AM IST and the page is told to log in again", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  s.clock.ms = Date.parse("2026-11-13T00:29:00Z");
  assert.equal((await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json.mode, "kite");
  s.clock.ms = Date.parse("2026-11-13T00:31:00Z");
  const st = (await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json;
  assert.equal(st.mode, "none");
  assert.equal(st.kite.connected, false);
  assert.equal(st.kite.configured, true, "the key and secret are kept — only the day's token is gone");
});

/* ------------------------------------------------------------------ data */

test("instrument search finds equities and indices, and nothing from other exchanges", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  let r = await s.request("GET", "/api/admin/market/search?q=inf", { cookie: s.admin });
  assert.deepEqual(r.json.results.map((/** @type {any} */ x) => x.symbol), ["INFY"]);
  r = await s.request("GET", "/api/admin/market/search?q=mahindra", { cookie: s.admin });
  assert.deepEqual(r.json.results[0], { symbol: "M&M", name: "MAHINDRA & MAHINDRA, LTD", kind: "EQ" });
  r = await s.request("GET", "/api/admin/market/search?q=NIFTY", { cookie: s.admin });
  assert.equal(r.json.results[0].kind, "INDEX");

  // the list is fetched once a day, not once per search
  assert.equal(s.kite.log.filter((l) => l.path === "/instruments/NSE").length, 1);
});

test("live quotes are mapped correctly and change is measured from the previous close", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "TCS"] } });
  const r = await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  assert.equal(r.json.live, true);
  const q = r.json.quotes;
  assert.equal(q.INFY.last, 1512.5);
  assert.equal(q.INFY.prevClose, 1500);
  assert.equal(q.INFY.change, 12.5);
  assert.ok(Math.abs(q.INFY.changePct - 0.8333) < 0.001);
  assert.equal(q.INFY.upperCircuit, 1650);
  assert.equal(q.TCS.changePct, -1);

  // a burst of page polls becomes one upstream call
  await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  assert.equal(s.kite.log.filter((l) => l.path === "/quote").length, 1);
  s.clock.ms += 3000;
  await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  assert.equal(s.kite.log.filter((l) => l.path === "/quote").length, 2);
});

test("history: downloaded once, cached, then topped up — not re-downloaded", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const hist = () => s.kite.log.filter((l) => l.path.includes("/historical/408065/day")).length;

  let a = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  assert.equal(a.enoughData, true);
  assert.equal(a.source, "kite");
  assert.equal(a.stale, false);
  assert.ok(a.bars > 2000, `${a.bars} bars`);
  assert.equal(a.asOf, "2026-11-12");
  assert.equal(a.barInProgress, true, "it is 10:15 IST on a trading day: today's bar is still forming");
  const first = hist();
  assert.equal(first, 3, "~10 years in 3 requests");
  assert.ok(a.relative && a.relative.name === "NIFTY 50", "the index was loaded for relative strength");

  await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(hist(), first, "inside the cache window: no new request");

  s.clock.ms += 6 * 60 * 1000; // cache window (5 min in market hours) passed
  await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(hist(), first + 1, "one small top-up request");

  s.clock.ms = Date.parse("2026-11-13T05:00:00Z"); // next day (token expired at 00:30 UTC)
  a = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  assert.equal(a.stale, true, "not connected any more → saved data, clearly marked");
  assert.match(a.staleReason, /not connected/i);
});

test("30 Dec 2026: after the close, a copy of the daily bars saved during the session is read again (its last bar was still forming)", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const hist = () => s.kite.log.filter((l) => l.path.includes("/historical/408065/day")).length;
  s.clock.ms = Date.parse("2026-11-12T09:00:00Z"); // 2:30 PM IST: the session is running
  const mid = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  assert.equal(mid.barInProgress, true);
  const n0 = hist();
  s.clock.ms = Date.parse("2026-11-12T11:00:00Z"); // 4:30 PM IST: two hours later, inside the three-hour window of the evening
  const eve = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  assert.equal(eve.barInProgress, false);
  assert.equal(hist(), n0 + 1, "the 2:30 PM copy was served as the finished day: its close was the 2:30 PM price");
  await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(hist(), n0 + 1, "the evening's copy is then good for its three hours");
});

test("a split/bonus re-adjustment of past prices triggers a full re-download", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const hist = () => s.kite.log.filter((l) => l.path.includes("/historical/408065/day")).length;
  const before = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  const n0 = hist();

  s.kite.scale = 0.5; // the exchange halves every historical price (1:1 bonus)
  s.clock.ms += 6 * 60 * 1000;
  const after = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;
  assert.equal(hist(), n0 + 1 + 3, "the top-up disagreed with the cache → whole history fetched again");
  assert.ok(Math.abs(after.price.last - before.price.last / 2) < 0.02);
  assert.ok(Math.abs(after.levels.week52.high - before.levels.week52.high / 2) < 0.02, "no half-old, half-new history");
});

test("Zerodha down → the last good data is served and marked stale; nothing saved → a clear error", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const ok = (await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin })).json;

  s.kite.networkDown = true;
  s.clock.ms += 10 * 60 * 1000;
  let r = await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(r.status, 200);
  assert.equal(r.json.stale, true);
  assert.match(r.json.staleReason, /Could not refresh from Kite/);
  assert.equal(r.json.price.last, ok.price.last, "same numbers as before the outage");

  r = await s.request("GET", "/api/admin/market/analysis/RELIANCE", { cookie: s.admin });
  assert.equal(r.status, 502);
  assert.equal(typeof r.json.message, "string");

  r = await s.request("GET", "/api/admin/market/quotes?symbols=INFY", { cookie: s.admin });
  assert.equal(r.status, 502, "quotes cannot be invented");
});

test("a token killed early (403 TokenException) ends the session cleanly", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });

  s.kite.failWith = ({ status: 403, body: { status: "error", message: "Token is invalid or has expired.", error_type: "TokenException" } });
  s.clock.ms += 10 * 60 * 1000;
  const r = await s.request("GET", "/api/admin/market/quotes?symbols=INFY", { cookie: s.admin });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "not_connected");

  const st = (await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json;
  assert.equal(st.mode, "none");
  assert.match(st.kite.lastError, /Log in again/);
  // saved history still works
  const a = await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(a.json.stale, true);
});

test("unknown symbols and bad input are refused with a reason", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  let r = await s.request("GET", "/api/admin/market/analysis/NOSUCHSTOCK", { cookie: s.admin });
  assert.equal(r.status, 404);
  r = await s.request("GET", "/api/admin/market/analysis/%3Cscript%3E", { cookie: s.admin });
  assert.equal(r.status, 400);
  r = await s.request("GET", "/api/admin/market/backtest/INFY?strategy=nope", { cookie: s.admin });
  assert.equal(r.status, 400);
  r = await s.request("GET", "/api/admin/market/analysis/DEMO-UPTREND", { cookie: s.admin });
  assert.equal(r.status, 404, "demo symbols do not exist outside demo mode");
});

test("watchlist: cleaned, de-duplicated, capped, and saved", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  let r = await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: [" infy ", "TCS", "INFY", "<bad>", "M&M"] } });
  assert.deepEqual(r.json.watchlist, ["INFY", "TCS", "M&M"]);
  r = await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: Array.from({ length: 41 }, (_, i) => `SYM${i}`) } });
  assert.equal(r.status, 400);
  r = await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: "INFY" } });
  assert.equal(r.status, 400);
  assert.deepEqual((await s.request("GET", "/api/admin/market/watchlist", { cookie: s.admin })).json.watchlist, ["INFY", "TCS", "M&M"]);
});

test("scan: one bad symbol does not sink the rest", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "GHOST", "TCS"] } });
  const r = (await s.request("GET", "/api/admin/market/scan", { cookie: s.admin })).json;
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].enoughData, true);
  assert.equal(typeof r.rows[0].score, "number");
  assert.equal(r.rows[1].enoughData, false);
  assert.match(r.rows[1].error, /not in the NSE instrument list/);
  assert.equal(r.rows[2].enoughData, true);
});

test("backtests run over the saved history, one strategy or all of them", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  let r = (await s.request("GET", "/api/admin/market/backtest/INFY", { cookie: s.admin })).json;
  assert.equal(r.rows.length, 7);
  r.rows.forEach((/** @type {any} */ row) => assert.equal(row.stats.enoughData, true));
  r = (await s.request("GET", "/api/admin/market/backtest/INFY?strategy=supertrend_flip&cost=0.5", { cookie: s.admin })).json;
  assert.equal(r.costPct, 0.5);
  assert.ok(r.equity.length > 10 && r.equity.length <= 401);
  assert.ok(Array.isArray(r.trades));
});

test("intraday levels: VWAP and the first-15-minute range from 5-minute bars", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const r = (await s.request("GET", "/api/admin/market/intraday/INFY", { cookie: s.admin })).json;
  assert.equal(r.available, true);
  assert.equal(r.bars, 6);
  assert.deepEqual(r.openingRange, { high: 103, low: 99.5 });
  assert.equal(r.dayHigh, 106);
  assert.ok(r.vwap > 100 && r.vwap < 106);
});

/* ------------------------------------------------------------------ demo */

test("demo mode: made-up symbols only, clearly labelled, no Zerodha calls at all", async (t) => {
  const s = await boot();
  t.after(s.close);
  let r = await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: true } });
  assert.equal(r.json.mode, "demo");
  assert.ok(r.json.watchlist.every((/** @type {string} */ x) => x.startsWith("DEMO-")));

  const a = (await s.request("GET", "/api/admin/market/analysis/DEMO-UPTREND", { cookie: s.admin })).json;
  assert.equal(a.source, "demo");
  assert.equal(a.enoughData, true);
  assert.equal(a.barInProgress, false);
  assert.ok(a.setups.length === 7 && a.score.factors.length >= 10);

  r = await s.request("GET", "/api/admin/market/analysis/INFY", { cookie: s.admin });
  assert.equal(r.status, 404, "no real tickers in demo mode — a fake INFY price must be impossible");

  const q = (await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin })).json;
  assert.equal(q.live, false);
  assert.equal(Object.keys(q.quotes).length, 5);

  assert.equal(s.kite.log.length, 0, "demo mode never talks to Zerodha");

  // deterministic: the same history every time
  const again = (await s.request("GET", "/api/admin/market/analysis/DEMO-UPTREND", { cookie: s.admin })).json;
  assert.equal(again.price.last, a.price.last);
});

/* -------------------------------------------------- the read-only promise */

test("READ-ONLY: the market module only ever reads from Zerodha — trading lives apart, in server/trading", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "TCS"] } });
  for (const p of ["/api/admin/market/quotes", "/api/admin/market/scan", "/api/admin/market/analysis/INFY", "/api/admin/market/backtest/INFY", "/api/admin/market/intraday/INFY", "/api/admin/market/search?q=TC"]) {
    await s.request("GET", p, { cookie: s.admin });
  }
  // 1. everything sent to Zerodha after login is a GET to a market-data path
  const calls = dataCalls(s.kite);
  assert.ok(calls.length >= 6);
  for (const c of calls) {
    assert.equal(c.method, "GET", `${c.method} ${c.path}`);
    assert.match(c.path, /^\/(quote|instruments\/NSE|instruments\/historical\/\d+\/(day|5minute|minute))$/, c.path);
  }
  assert.equal(s.kite.log.filter((l) => l.method !== "GET").length, 1, "the only non-GET is the login token exchange");

  // 2. the code contains no order, GTT, portfolio or funds endpoint at all
  const dir = path.join(__dirname, "..", "market");
  // every file of the folder, its subfolders included (the knowledge base in market/kb is text about markets)
  /** @type {(d: string) => string[]} */
  const files = (d) => fs.readdirSync(d).flatMap((f) => (fs.statSync(path.join(d, f)).isDirectory() ? files(path.join(d, f)).map((/** @type {string} */ x) => path.join(f, x)) : [f]));
  for (const f of files(dir)) {
    const src = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(src, /["'`/](orders|gtt|portfolio|margins|mf\/|positions|holdings)\b/i, `${f} must not reference trading endpoints`);
  }
});

/* ---------------------------------------------------------------- verdict */

test("verdict: live quote, circuits, today's 5-minute bars and yesterday's pivots come together", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  // the fake series ends near 500-ish prices; ask what it closed at so the quote can sit beside it
  const a = (await s.request("GET", "/api/admin/market/analysis/TCS", { cookie: s.admin })).json;
  assert.equal(a.barInProgress, true, "10:15 IST on a weekday: today's bar is unfinished");
  assert.equal(a.levels.lastBar.date, "2026-11-12");
  assert.equal(a.levels.pivots.basedOn, "2026-11-11", "pivots come from the last completed session");

  const r = await s.request("GET", "/api/admin/market/verdict/INFY", { cookie: s.admin });
  assert.equal(r.status, 200);
  const v = r.json;
  // INFY's fake quote (1512.5) is nowhere near the fake history → refused, not guessed
  assert.equal(v.available, false);
  assert.match(v.reason, /corporate action/);
  assert.equal(v.symbol, "INFY");
});

test("verdict: a symbol with no quote still gets a full reading, and says the quote is missing", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const v = (await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin })).json;
  assert.equal(v.available, true);
  assert.equal(v.quoteLive, false);
  assert.match(v.quoteNote, /no quote/);
  assert.equal(v.live, false);
  assert.equal(v.circuit, null);
  assert.ok(["bullish", "bearish", "neutral"].includes(v.direction));
  // market is open, so the 5-minute bars were fetched and the intraday frame has a reading
  assert.ok(v.frames[2].dir, "intraday frame is filled from today's bars");
  assert.match(v.intraday.basedOn, /opening range/);
  assert.ok(v.intraday.long.entry > v.intraday.short.entry);
  assert.ok(v.ladder.length > 8);
  // 1 Jan 2027: how often a level of its kind held stands beside the level on the Desk's ladder; a kind nobody studies has nothing
  assert.ok(v.ladder.every((/** @type {{ held?: unknown }} */ r) => r.held === undefined), "no record yet, nothing said");
  s.made.market.levelHold = (/** @type {string} */ _sym, /** @type {string[]} */ src) => (src[0] === "pivot" ? { pct: 44, n: 40, scope: "this stock" } : src[0] === "prev-close" ? { pct: 58, n: 212, scope: "all stocks" } : null);
  const rungs = (await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin })).json.ladder;
  const held = (/** @type {string} */ l) => rungs.find((/** @type {{ label: string }} */ r) => r.label === l).held;
  assert.deepEqual(held("R1"), { pct: 44, n: 40, own: true });
  assert.deepEqual(held("Previous close"), { pct: 58, n: 212, own: false });
  assert.equal(held("R3"), undefined);
  assert.equal(held("Previous day high"), undefined);

  // polled again at once: the 5-minute bars are not downloaded twice
  await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin });
  await s.request("GET", "/api/admin/market/intraday/RELIANCE", { cookie: s.admin });
  assert.equal(s.kite.log.filter((l) => /\/738561\/5minute$/.test(l.path)).length, 1);
  s.clock.ms += 31000;
  await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin });
  assert.equal(s.kite.log.filter((l) => /\/738561\/5minute$/.test(l.path)).length, 2);
});

test("verdict: when Zerodha goes down it degrades to saved data and says so — it does not fail", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const first = (await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin })).json;
  assert.equal(first.stale, false);

  s.kite.networkDown = true;
  s.clock.ms += 10 * 60 * 1000; // past the cache window, so a refresh is attempted and fails
  const r = await s.request("GET", "/api/admin/market/verdict/RELIANCE", { cookie: s.admin });
  assert.equal(r.status, 200);
  assert.equal(r.json.available, true);
  assert.equal(r.json.stale, true);
  assert.match(r.json.quoteNote, /unavailable/);
  assert.ok(r.json.against.some((/** @type {string} */ x) => /saved data/.test(x)));
  assert.ok(r.json.conviction <= first.conviction);
});

test("verdict: needs a signed-in admin, a valid symbol, and a known one", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/verdict/INFY")).status, 401);
  await s.connectKite();
  assert.equal((await s.request("GET", "/api/admin/market/verdict/NOPE", { cookie: s.admin })).status, 404);
  assert.equal((await s.request("GET", "/api/admin/market/verdict/%3Cscript%3E", { cookie: s.admin })).status, 400);
});

test("verdict in demo mode: works without Zerodha, with a labelled demo price band", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: true } });
  for (const sym of ["DEMO-UPTREND", "DEMO-DOWNTREND", "DEMO-RANGE", "DEMO-VOLATILE", "DEMO-CYCLES"]) {
    const v = (await s.request("GET", `/api/admin/market/verdict/${sym}`, { cookie: s.admin })).json;
    assert.equal(v.available, true, sym);
    assert.equal(v.source, "demo");
    assert.equal(v.quoteLive, false);
    assert.ok(v.circuit && v.circuit.upper > v.last && v.circuit.lower < v.last, sym);
  }
  assert.equal(dataCalls(s.kite).length, 0, "demo mode never calls Zerodha");
});

test("quotes are cached per symbol: a single-stock poll does not evict the watchlist's answers", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "TCS"] } });
  const calls = () => s.kite.log.filter((l) => l.path === "/quote");
  await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  await s.request("GET", "/api/admin/market/quotes?symbols=RELIANCE", { cookie: s.admin });
  await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin });
  assert.equal(calls().length, 2);
  assert.equal(new URLSearchParams(calls()[1].search).getAll("i").join(), "NSE:RELIANCE", "only the new symbol was asked for");
});

test("verdict: in market hours it carries a live intraday call from the quote and today's bars, plus the long-term view", async (t) => {
  const s = await boot();
  t.after(s.close);
  s.kite.wick = 0.012; // a stock with room in its day: on a quiet one there is no day trade (market/planner.js)
  await s.connectKite();
  const get = async () => (await s.request("GET", "/api/admin/market/verdict/M%26M", { cookie: s.admin })).json;
  const v = await get();
  assert.equal(v.available, true);
  assert.equal(v.quoteLive, true);
  assert.equal(v.live, true);

  // the live call
  assert.equal(v.day.available, true);
  assert.equal(v.day.session.ist, "10:15");
  assert.equal(v.day.session.phase, "morning");
  assert.ok(["long", "wait-long"].includes(v.day.state), v.day.state);
  assert.ok(v.day.score > 0);
  assert.equal(v.day.movement.last, v.last);
  assert.ok(v.day.movement.vsVwapPct > 0, "above the exchange's average traded price");
  assert.equal(v.day.movement.quoteAgeSec, 2);
  assert.equal(v.day.movement.bars, 12);
  if (v.day.plan) assert.ok(v.day.plan.stop < v.day.plan.entry);

  // the tape for the intraday chart
  assert.equal(v.tape.today, true);
  assert.equal(v.tape.bars.length, 12);
  assert.equal(v.tape.bars[0].t, "09:15");
  assert.ok(v.tape.orHigh > v.tape.orLow);

  // the long-term view and the circuit limits ride along
  assert.equal(v.longTerm.available, true);
  assert.ok(v.longTerm.returns.cagr5 !== null, "the fake history is more than five years long");
  assert.ok(v.circuit.upper > v.last && v.circuit.lower < v.last);

  // the 5-minute request reaches back several days, to warm up the intraday averages
  /**
   * @type {string | any[]}
   */
  const five = s.kite.log.filter((l) => /\/519937\/5minute$/.test(l.path));
  assert.equal(five.length, 1);
  assert.ok(present(new URLSearchParams(five[0].search).get("from")).slice(0, 10) < "2026-11-10");

  // polled every 5 seconds: quotes refresh, but nothing heavy is fetched again
  const daily = () => s.kite.log.filter((l) => /\/519937\/day$/.test(l.path)).length;
  const before = daily();
  s.clock.ms += 5000;
  const again = await get();
  assert.equal(again.day.available, true);
  assert.equal(daily(), before, "the daily history is not downloaded again");
  // the first read was made in the very second a bar ended (10:15:00): it is read once more, settled (29 Dec 2026) …
  const fives = () => s.kite.log.filter((l) => /\/519937\/5minute$/.test(l.path)).length;
  assert.equal(fives(), 2, "the bar that had just ended is read again");
  assert.equal(s.kite.log.filter((l) => l.path === "/quote" && /M%26M/.test(l.search)).length, 2, "only the quote is asked for again");
  // … and then kept, inside 20 seconds
  s.clock.ms += 5000;
  await get();
  assert.equal(fives(), 2);

  // after the close: the same stock, no live call
  s.clock.ms = Date.parse("2026-11-12T12:30:00Z"); // 6:00 PM IST
  const evening = await get();
  assert.equal(evening.available, true);
  assert.equal(evening.day.available, false);
  assert.match(evening.day.reason, /closed/);
});

test("verdict in demo mode says plainly that there is no live tape", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: true } });
  const v = (await s.request("GET", "/api/admin/market/verdict/DEMO-UPTREND", { cookie: s.admin })).json;
  assert.equal(v.day.available, false);
  assert.match(v.day.reason, /Demo prices have no live tape/);
  assert.equal(v.longTerm.available, true);
});

/* ------------------------------------------- live stream and market context */

const { fakeSocket, openStream, until } = require("./helpers/fake-socket");

test("live stream: ticks reach the page as server-sent events, and every quote uses them at once", async (t) => {
  const WS = fakeSocket();
  const s = await boot({ marketWs: WS, tickerOptions: { retryMs: 5, idleMs: 40 } });
  t.after(s.close);
  await s.connectKite();
  const stream = await openStream(s.port, "/api/admin/market/stream?symbols=INFY,TCS,NIFTY%2050,NOPE", s.admin);
  t.after(stream.close);
  assert.equal(stream.status, 200);
  assert.match(stream.headers["content-type"], /text\/event-stream/);
  assert.match(stream.headers["cache-control"], /no-transform/, "so a proxy or compression layer cannot buffer it");

  const sock = await until(() => WS.sockets[0]);
  await until(() => sock.sent.length >= 2);
  assert.equal(sock.url, "wss://ws.kite.trade?api_key=abcd1234efgh5678&access_token=ACCESS-TOKEN-XYZ");
  assert.deepEqual(sock.sent[0], { a: "subscribe", v: [408065, 2953217, 256265] });
  assert.deepEqual(sock.sent[1], { a: "mode", v: ["full", [408065, 2953217, 256265]] });
  await stream.next((/** @type {any} */ e) => e.event === "status" && e.data.state === "live");

  sock.push([
    { token: 408065, last: 1520.5, lastQty: 10, avgPrice: 1511.2, volume: 4300000, buyQty: 900, sellQty: 700, open: 1503, high: 1521, low: 1499, prevClose: 1500, lastTradeTime: Date.parse("2026-11-12T04:45:07Z"), bid: 1520.45, bidQty: 50, ask: 1520.55, askQty: 80 },
    { token: 256265, last: 24120.5, high: 24150, low: 23980, open: 24000, prevClose: 23950 },
  ]);
  const tick = await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.s === "INFY");
  assert.equal(tick.data.last, 1520.5);
  assert.equal(tick.data.bid, 1520.45);
  assert.equal(tick.data.ask, 1520.55);
  assert.equal(tick.data.time, "2026-11-12 10:15:07");
  assert.ok(Math.abs(tick.data.changePct - 1.36667) < 0.001);
  const idx = await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.s === "NIFTY 50");
  assert.equal(idx.data.last, 24120.5);
  assert.equal(idx.data.volume, undefined, "an index has no volume");

  // the polled quote now carries the streamed price, and keeps what only the poll knows
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "TCS"] } });
  const q = (await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin })).json;
  assert.equal(q.streaming, true);
  assert.equal(q.quotes.INFY.last, 1520.5);
  assert.equal(q.quotes.INFY.upperCircuit, 1650, "circuit limits still come from the poll");
  assert.equal(q.quotes.TCS.last, 3960, "no tick yet for TCS: the polled price stands");

  // while the stream is live, the poll for a streamed symbol relaxes from 2.5 s to 30 s
  const polls = () => s.kite.log.filter((l) => l.path === "/quote" && /INFY/.test(l.search)).length;
  const before = polls();
  s.clock.ms += 5000;
  sock.push([{ token: 408065, last: 1522, prevClose: 1500, open: 1503, high: 1522, low: 1499, avgPrice: 1511.4, volume: 4310000 }]);
  await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.last === 1522);
  const q2 = (await s.request("GET", "/api/admin/market/quotes", { cookie: s.admin })).json;
  assert.equal(q2.quotes.INFY.last, 1522);
  assert.equal(polls(), before, "INFY was not polled again");

  // a dropped connection reconnects and resubscribes by itself; meanwhile the polled price is used
  sock.terminate();
  await stream.next((/** @type {any} */ e) => e.event === "status" && e.data.state === "down");
  const sock2 = await until(() => WS.sockets[1]);
  await until(() => sock2.sent.length >= 2);
  assert.deepEqual([...sock2.sent[0].v].sort(), [256265, 2953217, 408065].sort());

  // when the page goes away, the subscription is released and the socket is closed
  stream.close();
  await until(() => sock2.closed);
  // the stream never asked Zerodha for anything except market data
  for (const m of [...sock.sent, ...sock2.sent]) assert.ok(["subscribe", "unsubscribe", "mode"].includes(m.a));
});

test("the stream needs a signed-in admin, and says plainly when there is nothing to stream", async (t) => {
  const s = await boot({ marketWs: fakeSocket() });
  t.after(s.close);
  const anon = await openStream(s.port, "/api/admin/market/stream?symbols=INFY", "");
  assert.equal(anon.status, 401);
  anon.close();

  const idle = await openStream(s.port, "/api/admin/market/stream?symbols=INFY", s.admin);
  const off = await idle.next((/** @type {any} */ e) => e.event === "status");
  assert.equal(off.data.state, "off");
  assert.match(off.data.reason, /not connected/);
  idle.close();

  await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: true } });
  const demo = await openStream(s.port, "/api/admin/market/stream?symbols=DEMO-UPTREND", s.admin);
  assert.match((await demo.next((/** @type {any} */ e) => e.event === "status")).data.reason, /Demo prices do not stream/);
  demo.close();

  // a server built without a socket (as the other tests are) says so instead of failing
  const plain = await boot();
  t.after(plain.close);
  await plain.connectKite();
  const none = await openStream(plain.port, "/api/admin/market/stream?symbols=INFY", plain.admin);
  assert.match((await none.next((/** @type {any} */ e) => e.event === "status")).data.reason, /not available on this server/);
  none.close();
});

test("market context: the Nifty's tide, VIX, sectors and overseas-linked futures — and the live call shows what the market did to the score", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  /** @type {(last: number, open: number, high: number, low: number, close: number, volume?: number) => { last_price: number, volume: number | undefined, ohlc: Record<string, number> }} */
  const idx = (last, open, high, low, close, volume) => ({ last_price: last, volume, ohlc: { open, high, low, close } });
  Object.assign(s.kite.extra, {
    "NSE:NIFTY 50": idx(24140, 24000, 24150, 23980, 23950),
    "NSE:NIFTY BANK": idx(52300, 52000, 52350, 51950, 51900),
    "NSE:INDIA VIX": idx(13.2, 13.9, 14, 13.1, 14),
    "NSE:NIFTY IT": idx(40200, 40000, 40250, 39900, 39800),
    "NSE:NIFTY AUTO": idx(23100, 23000, 23150, 22950, 22900),
    "NSE:NIFTY PHARMA": idx(21900, 22000, 22050, 21850, 22000),
    "NSEIX:GIFT NIFTY": { ...idx(24210, 24100, 24230, 24080, 24050), instrument_token: 1001 },
    "CDS:USDINR26NOVFUT": { ...idx(88.4, 88.2, 88.45, 88.15, 88.1, 5000), instrument_token: 2002 },
    "CDS:USDINR26DECFUT": idx(88.6, 88.4, 88.65, 88.35, 88.3, 300),
    "MCX:CRUDEOIL26NOVFUT": idx(5820, 5700, 5830, 5690, 5680, 9000),
  });
  const r = await s.request("GET", "/api/admin/market/context", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  const c = r.json;
  assert.equal(c.available, true);
  assert.equal(c.tide.label, "Rising");
  assert.equal(c.tide.score, 76);
  assert.equal(c.tide.factors.reduce((/** @type {any} */ a, /** @type {any} */ f) => a + f.max, 0), 100);
  assert.equal(c.nifty.changePct, 0.79);
  assert.equal(c.nifty.fromOpenPct, 0.58);
  assert.equal(c.vix.level, "normal");
  const by = Object.fromEntries(c.items.map((/** @type {any} */ x) => [x.id, x]));
  assert.equal(by.gift.available, true);
  assert.equal(by.usdinr.last, 88.4, "the contract with the volume is the front month");
  assert.equal(by.crude.changePct, 2.46);
  assert.equal(by.gold.available, false, "no gold quote → shown as unavailable, not invented");
  // 28 Nov 2026: the world instruments whose quote carries a token are followed on the live stream under a short name
  assert.equal(by.gift.symbol, "GIFT NIFTY");
  assert.equal(by.usdinr.symbol, "USDINR FUT", "the front month's token");
  assert.equal(by.crude.symbol, undefined, "no token in the quote → not streamed, the context's re-read keeps it");
  assert.equal(by.nifty.prevClose, 23950);
  assert.deepEqual(c.sectors.map((/** @type {any} */ x) => x.name), ["IT", "Auto", "Pharma"]);
  assert.deepEqual(c.breadth, { up: 2, down: 1, flat: 0, total: 3 });
  assert.ok(c.notes.some((/** @type {string} */ n) => /Crude oil/.test(n)));
  assert.equal(c.world, null, "no world brief has been made");

  // one upstream call for everything, shared for five seconds
  const calls = () => s.kite.log.filter((l) => l.path === "/quote" && /NIFTY/.test(l.search)).length;
  assert.equal(calls(), 1);
  await s.request("GET", "/api/admin/market/context", { cookie: s.admin });
  assert.equal(calls(), 1);

  const v = (await s.request("GET", "/api/admin/market/verdict/M%26M", { cookie: s.admin })).json;
  const d = v.day;
  assert.equal(d.available, true);
  assert.deepEqual(d.marketFactors.map((/** @type {any} */ f) => f.name), ["Market tide (Nifty)", "Strength vs Nifty since the open"]);
  assert.equal(d.marketFactors[0].pts, 6);
  assert.match(d.marketFactors[0].reading, /^Rising tide \(\+76\)/);
  assert.equal(d.marketAdj, d.marketFactors[0].pts + d.marketFactors[1].pts);
  assert.equal(d.tapeScore, d.factors.reduce((/** @type {any} */ a, /** @type {any} */ f) => a + f.pts, 0));
  assert.equal(d.score, Math.max(-100, Math.min(100, d.tapeScore + d.marketAdj)));

  // if Zerodha stops answering, the last reading is served for a while, marked stale — then it is an error
  s.kite.networkDown = true;
  s.clock.ms += 20000;
  const stale = (await s.request("GET", "/api/admin/market/context", { cookie: s.admin })).json;
  assert.equal(stale.stale, true);
  assert.equal(stale.tide.score, 76);
  s.clock.ms += 3 * 60000;
  assert.equal((await s.request("GET", "/api/admin/market/context", { cookie: s.admin })).status, 502);
});

test("market context needs an admin and a Zerodha session", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/context")).status, 401);
  const c = (await s.request("GET", "/api/admin/market/context", { cookie: s.admin })).json;
  assert.equal(c.available, false);
  assert.match(c.reason, /not connected/);
});

/* ---------------------------------------------------------------- screener */

const Ind = require("../market/indicators");

/** Start the background download and wait for it to end. */
async function syncUniverse(/** @type {any} */ s, body = {}) {
  const started = await s.request("POST", "/api/admin/market/screener/sync", { cookie: s.admin, body });
  for (let i = 0; i < 600; i += 1) {
    const st = (await s.request("GET", "/api/admin/market/screener/status", { cookie: s.admin })).json;
    if (!st.job.running) return { started, st };
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("the download did not finish");
}
const fillerCalls = (/** @type {any} */ s) => s.kite.log.filter((/** @type {any} */ l) => /\/5\d{3}\/day$/.test(l.path)).length;

test("screener: the first use downloads every NSE stock once, in the background, and an interrupted run resumes", async (t) => {
  const s = await boot();
  t.after(s.close);
  /** @type {any} */ (s.made.market).universePauseMs = 5;
  // nothing without Zerodha
  assert.equal((await s.request("GET", "/api/admin/market/screener/rsi?max=30", { cookie: s.admin })).status, 409);
  assert.equal((await s.request("POST", "/api/admin/market/screener/sync", { cookie: s.admin, body: {} })).status, 409);
  assert.equal((await s.request("GET", "/api/admin/market/screener/status")).status, 401);
  await s.connectKite();

  let st = (await s.request("GET", "/api/admin/market/screener/status", { cookie: s.admin })).json;
  assert.equal(st.ready, false);
  assert.equal(st.symbols, 0);
  assert.equal(st.connected, true);
  // a search before the download says so, rather than returning an empty list as if nothing matched
  const early = (await s.request("GET", "/api/admin/market/screener/rsi?max=30", { cookie: s.admin })).json;
  assert.equal(early.ready, false);

  await s.request("GET", "/api/admin/market/search?q=IN", { cookie: s.admin }); // the stock list is now in memory
  s.kite.failNext = 1; // one "too many requests" on the way: retried after a pause, not counted as a failure
  const run = await syncUniverse(s);
  assert.equal(run.started.json.job.running, true, "the request returns at once; the work goes on behind it");
  assert.equal(run.started.json.connected, true, "the same shape as the status call, so the page does not lose track of the connection");
  st = run.st;
  assert.equal(st.ready, true);
  assert.equal(st.symbols, 124, "INFY, TCS, RELIANCE, M&M and 120 others — the index and the future are not stocks");
  assert.deepEqual([st.job.done, st.job.total, st.job.failed, st.job.error], [124, 124, 0, ""]);
  assert.equal(st.through, "2026-11-11", "10:15 AM on the 12th: today's bar is still forming, so the closes end on the 11th (30 Dec 2026)");
  assert.equal(st.wanted, "2026-11-11");
  assert.equal(fillerCalls(s), 120, "one request per stock");
  assert.equal(s.kite.log.filter((l) => /\/408065\/day$/.test(l.path)).length, 2, "the rate-limited request was made again");
  assert.ok(fs.existsSync(path.join(s.dir, "market", "universe.json")));

  // starting it again the same day downloads nothing — this is how an interrupted run carries on
  await syncUniverse(s);
  assert.equal(fillerCalls(s), 120);
  // …unless a fresh copy is asked for
  await syncUniverse(s, { force: true });
  assert.equal(fillerCalls(s), 240);

  // Zerodha going away mid-download stops it with a reason instead of grinding through 2,000 failures
  s.kite.networkDown = true;
  const broken = await syncUniverse(s, { force: true });
  assert.match(broken.st.job.error, /stopped answering/);
  assert.equal(broken.st.symbols, 124, "what was already downloaded is kept");
});

test("screener: RSI for every stock at this moment, filtered — checked against an independent calculation", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await syncUniverse(s);

  // M&M's expected RSI, worked out here from the same history and the same quote
  const res = await s.kite.fetch("https://api.kite.trade/instruments/historical/519937/day?from=2025-06-01+00%3A00%3A00&to=2026-11-12+10%3A15%3A00", { headers: { Authorization: "token abcd1234efgh5678:ACCESS-TOKEN-XYZ" } });
  const candles = (await res.json()).data.candles;
  const r2 = (/** @type {number} */ x) => Math.round(x * 100) / 100;
  const closes = candles.filter((/** @type {any} */ c) => c[0].slice(0, 10) <= "2026-11-11").map((/** @type {any[]} */ c) => r2(c[4])).slice(-259);
  const pc = candles[candles.length - 2][4];
  const last = Math.round(pc * 1.012 * 20) / 20;
  const series = Ind.rsi([...closes, last], 14);
  const expected = Math.round(series[series.length - 1] * 10) / 10;
  const before = Math.round(series[series.length - 2] * 10) / 10;
  const last20 = candles.filter((/** @type {any} */ c) => c[0].slice(0, 10) <= "2026-11-11").slice(-20); // finished sessions: today's part of a volume is not one
  const turnover = r2(last20.reduce((/** @type {number} */ a, /** @type {number[]} */ c) => a + c[4] * c[5], 0) / 20 / 1e7);

  const scan = async (/** @type {string | RegExp} */ q) => s.request("GET", `/api/admin/market/screener/rsi?${q}`, { cookie: s.admin });
  const hit = (await scan(`min=${expected - 1}&max=${expected + 1}`)).json;
  assert.equal(hit.ready, true);
  assert.equal(hit.period, 14);
  assert.equal(hit.session, "2026-11-11", "the previous close is the 11th's");
  assert.equal(hit.live, true);
  assert.equal(hit.considered, 124);
  assert.equal(hit.matched, 1);
  assert.deepEqual(hit.rows[0], { symbol: "M&M", name: "MAHINDRA & MAHINDRA, LTD", last, changePct: r2(((last - pc) / pc) * 100), rsi: expected, rsiPrev: before, volume: 300000, avgTurnoverCr: turnover, fund: false });
  assert.ok(hit.rows[0].rsi > hit.rows[0].rsiPrev, "the stock is up today, so its RSI is above yesterday's");
  // INFY and TCS have quotes that disagree with their stored history: left out, and queued for a fresh download
  assert.deepEqual(hit.skipped, { noQuote: 121, outOfDate: 2, tooShort: 0 });
  assert.equal(hit.mending, 2);

  // the range is what decides
  assert.equal((await scan(`min=${expected + 2}`)).json.matched, 0);
  assert.equal((await scan(`max=${expected - 2}`)).json.matched, 0);
  assert.equal((await scan("min=0&max=100")).json.matched, 1);
  assert.equal((await scan("max=100&minPrice=99999999")).json.matched, 0);
  assert.equal((await scan(`max=100&minTurnover=${turnover + 1}`)).json.matched, 0);
  assert.equal((await scan(`max=100&minTurnover=${Math.max(0.01, turnover - 0.01)}`)).json.matched, 1);
  const seven = (await scan("max=100&period=7")).json;
  assert.equal(seven.period, 7);
  assert.notEqual(seven.rows[0].rsi, expected);

  // every stock's price came in one batched request, shared for 20 seconds
  const batches = () => s.kite.log.filter((l) => l.path === "/quote" && /ZZFILL0/.test(l.search));
  assert.equal(batches().length, 1);
  assert.equal(new URLSearchParams(batches()[0].search).getAll("i").length, 125, "124 stocks and the Nifty");
  s.clock.ms += 21000;
  await scan("max=100");
  assert.equal(batches().length, 2);

  // bad input is refused with a reason
  for (const [q, why] of /** @type {[string, RegExp][]} */ ([["", /Enter an RSI value/], ["min=120", /0 to 100/], ["max=-1", /0 to 100/], ["min=60&max=40", /lower RSI value is above/], ["max=30&period=1", /between 2 and 50/], ["max=abc", /0 to 100/]])) {
    const bad = await scan(q);
    assert.equal(bad.status, 400, q);
    assert.match(bad.json.message, why);
  }
  assert.equal((await s.request("GET", "/api/admin/market/screener/rsi?max=30")).status, 401);
});

test("screener: the market board — gainers, losers, RSI, VWAP and the day's range for every stock", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/screener/board", { cookie: s.admin })).status, 409, "needs Zerodha");
  await s.connectKite();
  // before the history download: prices are there, RSI is not yet
  let b = (await s.request("GET", "/api/admin/market/screener/board", { cookie: s.admin })).json;
  assert.equal(b.ready, false, "the test exchange has no fixed index list, so the board waits for the download");
  await syncUniverse(s);
  b = (await s.request("GET", "/api/admin/market/screener/board", { cookie: s.admin })).json;
  assert.equal(b.ready, true);
  assert.equal(b.live, true);
  assert.equal(b.session, s.kite.today, "the market is trading: today's session");
  const mm = b.rows.find((/** @type {any} */ r) => r.symbol === "M&M");
  const scan = (await s.request("GET", "/api/admin/market/screener/rsi?min=0&max=100", { cookie: s.admin })).json.rows.find((/** @type {any} */ r) => r.symbol === "M&M");
  assert.equal(mm.rsi, scan.rsi, "the same RSI as the RSI search");
  assert.equal(mm.name, "MAHINDRA & MAHINDRA, LTD");
  const pc = mm.prevClose;
  assert.ok(Math.abs(mm.vwap - pc * 1.006) < 0.011, "VWAP is the exchange's average traded price");
  assert.ok(mm.vsVwapPct > 0.5 && mm.vsVwapPct < 0.7);
  assert.ok(Math.abs(mm.changePct - 1.2) < 0.02);
  assert.equal(mm.volume, 300000);
  assert.ok(mm.high52 >= mm.last && mm.low52 <= mm.last);
  assert.ok(mm.relTurnover > 0);
  // a stock with a quote that disagrees with its history still shows its price, with no RSI
  const infy = b.rows.find((/** @type {any} */ r) => r.symbol === "INFY");
  assert.equal(infy.last, 1512.5);
  assert.equal(infy.vwap, 1508.2);
  assert.equal(infy.rsi, null);
  assert.deepEqual(b.breadth, { advances: b.rows.filter((/** @type {any} */ r) => r.changePct > 0).length, declines: b.rows.filter((/** @type {any} */ r) => r.changePct < 0).length, unchanged: b.rows.filter((/** @type {any} */ r) => !(r.changePct > 0) && !(r.changePct < 0)).length });
  assert.equal((await s.request("GET", "/api/admin/market/screener/board?period=1", { cookie: s.admin })).status, 400);
  assert.equal((await s.request("GET", "/api/admin/market/screener/board")).status, 401);
});

test("screener: a series one session behind rolls forward from the quote, with no download", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  await syncUniverse(s);
  const u = s.made.market.universe;
  // pretend M&M was last downloaded two sessions ago: its stored series ends on the 10th
  const rec = u._load().symbols["M&M"];
  const full = rec.c.slice();
  rec.c = full.slice(0, -1); // drop the 11th (today's forming bar was never stored)
  rec.d = "2026-11-10";
  const mmCalls = () => s.kite.log.filter((l) => /\/519937\/day$/.test(l.path)).length;
  const calls = mmCalls();
  const out = (await s.request("GET", "/api/admin/market/screener/rsi?max=100", { cookie: s.admin })).json;
  assert.equal(out.matched, 1);
  assert.equal(mmCalls(), calls, "no history was fetched");
  // the 11th's close came from the quote's previous close, and was kept
  assert.equal(rec.d, "2026-11-11");
  assert.equal(rec.c.length, full.length);
  assert.ok(Math.abs(rec.c[rec.c.length - 1] - full[full.length - 1]) < 0.011);
  // and it gives the same RSI as the fully downloaded series did
  rec.c = full.slice();
  s.clock.ms += 21000;
  const again = (await s.request("GET", "/api/admin/market/screener/rsi?max=100", { cookie: s.admin })).json;
  assert.equal(again.rows[0].rsi, out.rows[0].rsi);
  // …and so does a copy from before 30 Dec 2026, which still holds today's bar as it stood when it was read
  rec.c = [...full, full[full.length - 1] * 1.04];
  rec.d = "2026-11-12";
  s.clock.ms += 21000;
  assert.equal((await s.request("GET", "/api/admin/market/screener/rsi?max=100", { cookie: s.admin })).json.rows[0].rsi, out.rows[0].rsi);
});

/* ------------------------------------------------- 1-minute tape, order flow */

test("the 1-minute tape: bars for the chart, the opening range, and a quick read of trend and structure", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/tape/M%26M?interval=1")).status, 401);
  assert.equal((await s.request("GET", "/api/admin/market/tape/M%26M?interval=1", { cookie: s.admin })).json.available, false, "nothing without Zerodha");
  await s.connectKite();
  const r = await s.request("GET", "/api/admin/market/tape/M%26M?interval=1", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  const out = r.json;
  assert.equal(out.available, true);
  assert.equal(out.step, 1);
  assert.equal(out.tape.step, 1);
  assert.equal(out.tape.today, true);
  assert.equal(out.tape.bars.length, 40);
  assert.deepEqual([out.tape.bars[0].t, out.tape.bars[39].t], ["09:15", "09:54"]);
  assert.ok(out.tape.orHigh > out.tape.orLow, "the opening range is the first fifteen 1-minute bars");
  const firstFifteen = out.tape.bars.slice(0, 15);
  assert.equal(out.tape.orHigh, Math.max(...firstFifteen.map((/** @type {any} */ b) => b.h)));
  assert.ok(out.tape.bars[39].w > out.tape.bars[0].w, "VWAP is carried on every bar");
  // the quick read
  assert.equal(out.fast.available, true);
  assert.equal(out.fast.bars, 40);
  assert.equal(out.fast.trend, "up");
  assert.ok(out.fast.rsi > 60);
  assert.ok(out.fast.m5Pct > 0 && out.fast.m15Pct > out.fast.m5Pct);
  assert.match(out.fast.summary, /^1-minute trend up/);

  // shared for ten seconds, then fetched again
  const calls = () => s.kite.log.filter((l) => /\/519937\/minute$/.test(l.path)).length;
  assert.equal(calls(), 1);
  await s.request("GET", "/api/admin/market/tape/M%26M?interval=1", { cookie: s.admin });
  assert.equal(calls(), 1);
  s.clock.ms += 11000;
  await s.request("GET", "/api/admin/market/tape/M%26M?interval=1", { cookie: s.admin });
  assert.equal(calls(), 2);

  // the 5-minute tape through the same door, with no quick read
  const five = (await s.request("GET", "/api/admin/market/tape/M%26M?interval=5", { cookie: s.admin })).json;
  assert.equal(five.step, 5);
  assert.equal(five.tape.bars.length, 12);
  assert.equal(five.fast, null);
});

test("order flow: the stock in focus gets its order book and the flow reading with every tick; the others do not", async (t) => {
  const WS = fakeSocket();
  const s = await boot({ marketWs: WS, tickerOptions: { retryMs: 5, idleMs: 40 } });
  t.after(s.close);
  await s.connectKite();
  const stream = await openStream(s.port, "/api/admin/market/stream?symbols=INFY,TCS&focus=INFY", s.admin);
  t.after(stream.close);
  const sock = await until(() => WS.sockets[0]);
  await stream.next((/** @type {any} */ e) => e.event === "status" && e.data.state === "live");
  const depth = {
    b: [[1520, 900, 20], [1519.95, 800, 18], [1519.9, 700, 15], [1519.85, 600, 12], [1519.8, 500, 10]],
    a: [[1520.05, 100, 5], [1520.1, 100, 5], [1520.15, 100, 5], [1520.2, 100, 5], [1520.25, 100, 5]],
  };
  sock.push([
    { token: 408065, last: 1520.05, prevClose: 1500, volume: 1000, buyQty: 90000, sellQty: 20000, depth },
    { token: 2953217, last: 3961, prevClose: 4000, volume: 500, depth: { b: [[3960.95, 10, 1]], a: [[3961, 10, 1]] } },
  ]);
  const infy = await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.s === "INFY");
  assert.deepEqual(infy.data.depth, depth);
  assert.equal(infy.data.flow.available, true);
  assert.equal(infy.data.flow.label, "Buyers pressing");
  assert.ok(infy.data.flow.pressure >= 50);
  assert.equal(infy.data.flow.imbalanceTotalPct, 64);
  assert.equal(infy.data.flow.lean.dir, "learning");
  assert.equal(infy.data.flow.spreadTicks, 1);
  const tcs = await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.s === "TCS");
  assert.equal(tcs.data.depth, undefined, "only the stock in focus carries the book");
  assert.equal(tcs.data.flow, undefined);
  assert.equal(tcs.data.bid, 3960.95);

  // a second tick with more volume traded at the offer: buying
  sock.push([{ token: 408065, last: 1520.05, prevClose: 1500, volume: 1600, buyQty: 90000, sellQty: 20000, depth }]);
  const next = await stream.next((/** @type {any} */ e) => e.event === "tick" && e.data.s === "INFY" && e.data.flow.delta30 === 600);
  assert.equal(next.data.flow.delta30, 600);
  // when the page leaves, the model for that stock is dropped
  stream.close();
  await until(() => s.made.market.flow.snapshot(408065) === null);
});

test("verdict: the 1-minute read rides along with the live call, and the chart is told whether its newest bar is still forming", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const v = (await s.request("GET", "/api/admin/market/verdict/M%26M", { cookie: s.admin })).json;
  assert.equal(v.day.available, true);
  assert.equal(v.day.fast.available, true);
  assert.equal(v.day.fast.bars, 40);
  assert.match(v.day.fast.summary, /^1-minute trend /);
  assert.equal(v.tape.step, 5);
  assert.equal(typeof v.tape.forming, "boolean");
  // the minute bars are fetched once and shared with the chart's own request
  assert.equal(s.kite.log.filter((l) => /\/519937\/minute$/.test(l.path)).length, 1);
  await s.request("GET", "/api/admin/market/tape/M%26M?interval=1", { cookie: s.admin });
  assert.equal(s.kite.log.filter((l) => /\/519937\/minute$/.test(l.path)).length, 1);

  // "forming" is judged against the clock: a bar is settled the instant its time is up
  const m = s.made.market;
  s.clock.ms = Date.parse("2026-11-12T10:14:30+05:30");
  assert.equal(m._forming([{ t: "2026-11-12T10:14:00+0530" }], 1), true);
  assert.equal(m._forming([{ t: "2026-11-12T10:10:00+0530" }], 5), true);
  s.clock.ms = Date.parse("2026-11-12T10:15:00+05:30");
  assert.equal(m._forming([{ t: "2026-11-12T10:14:00+0530" }], 1), false);
  assert.equal(m._forming([{ t: "2026-11-12T10:10:00+0530" }], 5), false);
  assert.equal(m._forming([], 1), false);
  s.clock.ms = Date.parse("2026-11-12T18:00:00+05:30");
  assert.equal(m._forming([{ t: "2026-11-12T15:29:00+0530" }], 1), false, "nothing is forming after the close");
  // the company's name comes from the instrument list; an unknown symbol has none
  assert.equal(typeof (await m.nameOf("INFY")), "string");
  assert.ok((await m.nameOf("INFY")).length > 0);
  assert.equal(await m.nameOf("NOSUCHSYMBOL"), "");
});

/* ----------------------------------------------------- day replay, scorecard */

test("day replay and scorecard: the watchlist's session replayed through the live call, by arithmetic", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/scorecard")).status, 401);
  // without Zerodha there are no intraday bars to replay, and it says so
  let r = await s.request("GET", "/api/admin/market/scorecard", { cookie: s.admin });
  assert.equal(r.status, 200);
  assert.equal(r.json.available, false);
  assert.match(r.json.reason, /Zerodha/);
  // one stock's replay is read by the scorecard and the paper robot (no page asks for it alone)
  assert.equal((await s.made.market.replay("INFY")).available, false);

  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: [] } });
  assert.match((await s.request("GET", "/api/admin/market/scorecard", { cookie: s.admin })).json.reason, /watchlist is empty/);
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "M&M"] } });

  // one stock
  const one = await s.made.market.replay("M&M");
  assert.equal(one.available, true);
  assert.equal(one.symbol, "M&M");
  assert.equal(one.date, "2026-11-12");
  assert.equal(one.today, true);
  assert.equal(one.costPct, 0.123, "the charges and slippage every page counts (market/costs.js)");
  assert.equal(one.steps.length, 12, "twelve 5-minute bars have printed by 10:15");
  assert.deepEqual([one.steps[0].t, one.steps[11].t], ["09:20", "10:15"]);
  assert.equal(one.day.complete, false);
  assert.equal(one.day.bars, 12);
  assert.ok(one.day.prevClose > 0 && one.day.open > 0);
  for (const tr of one.trades) assert.ok(tr.side === "long" ? tr.stop < tr.entry : tr.stop > tr.entry);
  // the daily picture is the one from BEFORE the session: today's own bar is not used
  const quoted = (await s.request("GET", "/api/admin/market/quotes?symbols=M%26M", { cookie: s.admin })).json.quotes["M&M"];
  assert.equal(one.day.prevClose, Math.round(quoted.prevClose * 100) / 100, "measured from yesterday's close, as the exchange quotes it");

  // a different cost assumption is honoured and bounded
  const dear = await s.made.market.replay("M&M", { costPct: "0.3" });
  assert.equal(dear.costPct, 0.3);
  assert.deepEqual(dear.steps, one.steps);
  assert.equal((await s.made.market.replay("M&M", { costPct: "50" })).costPct, 1);
  assert.equal((await s.made.market.replay("M&M", { costPct: "abc" })).costPct, 0.123);

  // the whole watchlist
  const before = s.kite.log.length;
  r = await s.request("GET", "/api/admin/market/scorecard", { cookie: s.admin });
  assert.equal(r.status, 200, r.text);
  const card = r.json;
  assert.equal(card.available, true);
  assert.equal(card.date, "2026-11-12");
  assert.equal(card.today, true);
  assert.equal(card.complete, false);
  assert.deepEqual(card.rows.map((/** @type {any} */ x) => [x.symbol, x.available]), [["INFY", true], ["M&M", true]]);
  assert.equal(card.totals.stocks, 2);
  assert.equal(card.skipped, 0);
  assert.equal(card.totals.calls, card.rows.reduce((/** @type {any} */ a, /** @type {any} */ x) => a + x.summary.calls, 0));
  assert.equal(card.curve.length, card.rows.reduce((/** @type {any} */ a, /** @type {any} */ x) => a + x.summary.finished, 0));
  // asked again inside a minute: nothing is fetched from Zerodha again
  const mid = s.kite.log.length;
  assert.ok(mid > before, "INFY's bars had to be fetched once");
  await s.request("GET", "/api/admin/market/scorecard", { cookie: s.admin });
  assert.equal(s.kite.log.length, mid);

  // a stock Zerodha does not know does not sink the others
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "NOSUCH"] } });
  const mixed = (await s.request("GET", "/api/admin/market/scorecard", { cookie: s.admin })).json;
  assert.equal(mixed.available, true);
  assert.deepEqual(mixed.rows.map((/** @type {any} */ x) => [x.symbol, x.available]), [["INFY", true], ["NOSUCH", false]]);
  assert.ok(mixed.rows[1].reason.length > 0);
  assert.equal(mixed.totals.stocks, 1);

  // only read-only Zerodha routes were used for all of this
  for (const l of s.kite.log) assert.match(l.path, /^\/(session\/token|quote|instruments\/NSE|instruments\/historical\/\d+\/(day|5minute|minute))$/, l.path);
});

test("the weekly grouping is remembered between readings and still gives the same weeks", () => {
  const { toWeekly, weekStart } = require("../market/longterm");
  assert.equal(weekStart("2026-11-12"), "2026-11-09", "a Thursday belongs to the week of its Monday");
  assert.equal(weekStart("2026-11-09"), "2026-11-09");
  assert.equal(weekStart("2026-11-15"), "2026-11-09", "Sunday closes the week");
  assert.equal(weekStart("2026-11-16T09:15:00+0530"), "2026-11-16");
  assert.equal(weekStart("2026-11-12"), "2026-11-09", "asked twice, answered the same");
  const days = ["2026-11-09", "2026-11-10", "2026-11-13", "2026-11-16", "2026-11-17"].map((t, i) => ({ t, o: 10 + i, h: 12 + i, l: 9 + i, c: 11 + i, v: 100 }));
  const wk = toWeekly(days);
  assert.deepEqual(wk, [
    { t: "2026-11-09", o: 10, h: 14, l: 9, c: 13, v: 300 },
    { t: "2026-11-16", o: 13, h: 16, l: 12, c: 15, v: 200 },
  ]);
  assert.deepEqual(toWeekly(days), wk);
  assert.throws(() => weekStart("not a date"));
});

test("the evidence desk's routes: the board, a stock's board and the positions' reading are read-only; opening a stock asks the AI only through its own gate", async (t) => {
  const asks = [];
  const s = await boot({
    evidenceAsk: async (/** @type {any} */ req) => {
      asks.push(req);
      return { data: { lean: "none", confidence: "low", why: "w", watch: "x", invalid: 0, risk: "r" }, by: ["Test model"] };
    },
  });
  t.after(s.close);
  await s.connectKite();
  assert.equal((await s.request("GET", "/api/admin/market/evidence")).status, 401, "a stranger sees nothing");
  const board = (await s.request("GET", "/api/admin/market/evidence", { cookie: s.admin })).json;
  assert.deepEqual([board.techniques.length, board.live.length, board.trained, board.ai.mode, board.ai.perDay], [40, 20, false, "need", 40]);
  // the forecaster has not learned on this made-up exchange: the board says why instead of guessing
  const v = await s.request("GET", "/api/admin/market/evidence/INFY", { cookie: s.admin });
  assert.equal(v.status, 200);
  assert.equal(v.json.available, false);
  assert.match(v.json.reason, /forecaster/i);
  const pos = (await s.request("GET", "/api/admin/market/evidence/positions?list=INFY:long,TCS:short,:long", { cookie: s.admin })).json;
  assert.deepEqual(pos.rows.map((/** @type {any} */ r) => [r.symbol, r.side, r.available]), [["INFY", "long", false], ["TCS", "short", false]]);
  // the AI page reads the rule for opened stocks with the rest of the credit protection
  const spend = (await s.request("GET", "/api/admin/ai/spend", { cookie: s.admin })).json;
  assert.deepEqual([spend.open.mode, spend.open.usedToday, spend.open.everyone], ["need", 0, false]);
  // opening a stock is a state-changing request like any other: it needs the site's own header
  assert.equal((await s.request("POST", "/api/admin/market/evidence/INFY/open", { cookie: s.admin, csrf: false })).status, 403);
  // even set to read every opened stock, a stock with no board is not sent to the AI, and nothing is counted
  assert.equal((await s.request("PUT", "/api/admin/market/evidence/ai", { cookie: s.admin, body: { mode: "always", perDay: 5 } })).json.perDay, 5);
  const opened = (await s.request("POST", "/api/admin/market/evidence/INFY/open", { cookie: s.admin })).json;
  assert.equal(opened.asked, false);
  assert.equal(asks.length, 0);
  assert.equal((await s.request("GET", "/api/admin/ai/spend", { cookie: s.admin })).json.open.usedToday, 0);
  assert.equal((await s.request("POST", "/api/admin/market/evidence/bad%20symbol!/open", { cookie: s.admin })).status, 400);
  // everything it sent to Zerodha is a read of market data
  for (const c of dataCalls(s.kite)) {
    assert.equal(c.method, "GET", `${c.method} ${c.path}`);
    assert.match(c.path, /^\/(quote|instruments\/NSE|instruments\/historical\/\d+\/(day|5minute|minute))$/, c.path);
  }
});

test("AI credit: opening a stock reaches the server as “opened”, never as a click; the button on the board is a click", async (t) => {
  /**
   * @type {any}
   */
  const seen = [];
  const holder = {};
  let mode = "need";
  const fake = {
    opened: async () => {
      seen.push({ what: "open", ctx: { ...holder.made.ai.guard.context() }, allowed: holder.made.ai.guard.allowed() });
      return { asked: false, why: "test" };
    },
    askNow: async () => {
      seen.push({ what: "ask", ctx: { ...holder.made.ai.guard.context() }, allowed: holder.made.ai.guard.allowed() });
      return {};
    },
    aiSettings: () => ({ mode }),
    aiStatus: () => ({ mode }),
    board: () => ({ trained: false, learning: {}, techniques: [], live: [], ai: { usedToday: 0, perDay: 40 } }),
    view: async () => ({ available: false, reason: "test" }),
    forPositions: async () => [],
    brief: async () => null,
    pending: () => ({ busy: false, train: false, learn: false }),
    fingerprint: () => "",
    start() {},
  };
  const s = await boot({ evidence: fake });
  holder.made = s.made;
  t.after(s.close);
  await s.request("POST", "/api/admin/market/evidence/INFY/open", { cookie: s.admin });
  await s.request("POST", "/api/admin/market/evidence/INFY/ai", { cookie: s.admin });
  mode = "off";
  await s.request("POST", "/api/admin/market/evidence/INFY/open", { cookie: s.admin });
  const [open, ask, off] = seen;
  assert.deepEqual([open.ctx.click, open.ctx.opened, open.allowed.ok], [false, true, true]);
  assert.match(open.allowed.why, /a stock was opened, and the owner allowed one AI read of it/);
  assert.deepEqual([ask.ctx.click, ask.ctx.opened, ask.allowed.why], [true, undefined, "a click"]);
  assert.deepEqual([off.ctx.click, off.ctx.opened, off.allowed.ok], [false, true, false], "with the switch off an opened stock cannot reach the AI");
  // a page that is only being read is neither
  await s.request("GET", "/api/admin/market/evidence/INFY", { cookie: s.admin });
  assert.equal(seen.length, 3);
});

test("the expiry calendar's routes: a stranger sees nothing; under test no network is touched; with a fetch it reads the public lists and nothing else", async (t) => {
  const s = await boot();
  t.after(s.close);
  assert.equal((await s.request("GET", "/api/admin/market/expiries")).status, 401);
  const v = (await s.request("GET", "/api/admin/market/expiries", { cookie: s.admin })).json;
  assert.deepEqual(v.exchanges.map((/** @type {any} */ x) => [x.id, x.weekday, x.fromList]), [["NSE", "Tuesday", false], ["BSE", "Thursday", false]]);
  assert.deepEqual([v.today, v.until, v.source.on, v.source.checkedAt], ["2026-11-12", "2026-12-31", false, null]);
  assert.ok(v.exchanges[0].rows.length === 52 && v.exchanges[0].next.date === "2026-11-17");
  // "Check now" needs the site's header like any button, and with no network says so instead of failing
  assert.equal((await s.request("POST", "/api/admin/market/expiries/refresh", { cookie: s.admin, csrf: false })).status, 403);
  const r = (await s.request("POST", "/api/admin/market/expiries/refresh", { cookie: s.admin })).json;
  assert.deepEqual(r.refreshed, { ok: false, skipped: "no network here", changed: 0 });
  assert.equal(s.kite.log.length, 0, "nothing was asked of Zerodha's trading API for it");

  // with a fetch: two GETs of the public instrument file, and the calendar is the exchange's own
  /**
   * @type {any}
   */
  const asked = [];
  const head = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
  const file = (/** @type {string[][] | [any, any, any][]} */ rows) => [head, ...rows.map(([name, date, type], i) => `${i},${i},X,"${name}",0,${date},0,0.05,50,${type},S,E`)].join("\n");
  const lists = {
    NFO: file([["NIFTY", "2026-11-23", "FUT"], ["NIFTY", "2026-11-17", "CE"], ["NIFTY", "2026-11-23", "CE"], ["NIFTY", "2026-12-01", "CE"], ["NIFTY", "2026-12-08", "CE"], ["NIFTY", "2026-12-29", "FUT"], ["RELIANCE", "2026-11-23", "FUT"], ["RELIANCE", "2026-12-29", "FUT"]]),
    BFO: file([["SENSEX", "2026-11-26", "FUT"], ["SENSEX", "2026-11-19", "CE"], ["SENSEX", "2026-11-26", "CE"], ["SENSEX", "2026-12-03", "CE"], ["BANKEX", "2026-11-26", "FUT"]]),
  };
  const w = await boot({
    expiryFetch: async (/** @type {string} */ url, /** @type {any} */ init) => {
      asked.push(`${init.method} ${url}`);
      return { ok: true, status: 200, text: async () => lists[/** @type {"NFO" | "BFO"} */ (url.slice(-3))] };
    },
  });
  t.after(w.close);
  const got = (await w.request("POST", "/api/admin/market/expiries/refresh", { cookie: w.admin })).json;
  assert.deepEqual(asked, ["GET https://api.kite.trade/instruments/NFO", "GET https://api.kite.trade/instruments/BFO"]);
  assert.deepEqual(got.refreshed, { ok: true, changed: 0, error: "" });
  const nseRows = got.exchanges[0].rows.filter((/** @type {any} */ x) => !x.past);
  assert.deepEqual(nseRows.slice(0, 4).map((/** @type {any} */ x) => [x.date, x.kind, x.status]), [["2026-11-17", "weekly", "listed"], ["2026-11-23", "monthly", "listed"], ["2026-12-01", "weekly", "listed"], ["2026-12-08", "weekly", "listed"]]);
  assert.equal(nseRows[1].what, "Monthly: NIFTY 50 and 1 stock");
  assert.ok(got.source.checkedAt && w.made.expiryCal.status().changes === 0);
});

test("the daily behaviour refresh is a supervisor duty: it waits out the session, then rebuilds the watchlist's profiles with no page open (4 Dec 2026)", async (t) => {
  const s = await boot();
  t.after(s.close);
  const sup = s.made.supervisor;
  const duty = sup.duties.find((d) => d.id === "behaviour");
  assert.ok(duty && duty.quietOnly, "a heavy duty: quiet hours only");
  assert.equal(duty.due(), "", "without Zerodha there is nothing to do");
  await s.connectKite();
  await s.request("PUT", "/api/admin/market/watchlist", { cookie: s.admin, body: { symbols: ["INFY", "TCS"] } });
  assert.equal(duty.due(), "2 watchlist stocks without today's profile");
  assert.equal(sup.quiet(), false, "10:15 on a trading day: it waits for the close");
  s.clock.ms = Date.parse("2026-11-12T10:45:00Z"); // 4:15 PM IST
  assert.equal(sup.quiet(), true, "after the close it may run");
  const r = /** @type {any} */ (await duty.run());
  assert.deepEqual(r.learned.map((/** @type {any} */ x) => x.symbol), ["INFY", "TCS"]);
  assert.deepEqual(Object.keys(s.made.store.docs.read("market/behaviour.json", {})).sort(), ["INFY", "TCS"]);
  assert.equal(duty.due(), "", "both built today: not behind any more");
  s.clock.ms += 86400000;
  assert.equal(duty.due(), "", "the next day Zerodha's session has ended: nothing runs before the morning login");
  await s.connectKite();
  assert.equal(duty.due(), "2 watchlist stocks without today's profile", "after the login both are due again");
});

test("demo mode is refused on the live site (phase 8, F17): made-up prices never show there", async (t) => {
  const s = await boot({ allowDemo: false });
  t.after(s.close);
  const r = await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: true } });
  assert.equal(r.status, 403);
  assert.match(JSON.stringify(r.json), /demo_off|Demo mode is off on the live site/);
  const st = (await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json;
  assert.notEqual(st.mode, "demo");
  assert.equal(st.demoAllowed, false);
  const off = await s.request("PUT", "/api/admin/market/demo", { cookie: s.admin, body: { on: false } });
  assert.equal(off.status, 200, "switching it off always works");
});

test("13 Dec 2026 · a Kite login started on the home page comes back to the home page; from anywhere else, to the Desk as before", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.request("PUT", "/api/admin/market/kite", { cookie: s.admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
  const stateOf = (/** @type {any} */ go) => new URLSearchParams(present(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");

  // from the home page: a forged state fails back to the home page, and a good one lands there connected
  let go = await s.request("GET", "/api/admin/market/kite/login?from=home", { cookie: s.admin });
  assert.match(go.headers.location, /^https:\/\/kite\.zerodha\.com\/connect\/login\?/);
  let cb = await s.request("GET", "/api/admin/market/kite/callback?request_token=REQTOKEN123&status=success&state=forged", { cookie: `${s.admin}; ${go.jar}` });
  assert.match(cb.headers.location, /^\/vdesk\?kite=error&reason=/);
  go = await s.request("GET", "/api/admin/market/kite/login?from=home", { cookie: s.admin });
  cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${stateOf(go)}`, { cookie: `${s.admin}; ${go.jar}` });
  assert.equal(cb.headers.location, "/vdesk?kite=connected");
  assert.equal(s.made.market.mode(), "kite");

  // any other word is not a place: the login goes back to the Desk, as it always has
  go = await s.request("GET", "/api/admin/market/kite/login?from=https://example.com", { cookie: s.admin });
  cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${stateOf(go)}`, { cookie: `${s.admin}; ${go.jar}` });
  assert.equal(cb.headers.location, "/vdesk/stock-report?kite=connected");
  // and the address Zerodha sends back cannot choose the place either
  go = await s.request("GET", "/api/admin/market/kite/login", { cookie: s.admin });
  cb = await s.request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&from=home&state=${stateOf(go)}`, { cookie: `${s.admin}; ${go.jar}` });
  assert.equal(cb.headers.location, "/vdesk/stock-report?kite=connected");
});

test("the instruments list: one read just after midnight is yesterday's, and the day's own is asked for after 8:30 AM (31 Dec 2026)", async (t) => {
  const s = await boot();
  t.after(s.close);
  await s.connectKite();
  const reads = () => s.kite.log.filter((l) => l.path === "/instruments/NSE").length;
  const market = s.made.market;
  s.clock.ms = Date.parse("2026-11-13T00:05:00+05:30");
  await market.instruments();
  const n = reads();
  await market.instruments();
  assert.equal(reads(), n, "kept while it is the newest there is");
  // the token of the morning's login, as after a real one
  market.mode = () => "kite";
  market._call = async (fn) => fn(/** @type {any} */ ({ instruments: async () => ((s.kite.log.push({ path: "/instruments/NSE" }), Array.from({ length: 120 }, (_, i) => ({ symbol: `S${i}`, token: i + 1 })))) }));
  s.clock.ms = Date.parse("2026-11-13T08:31:00+05:30");
  await market.instruments();
  assert.equal(reads(), n + 1);
  s.clock.ms = Date.parse("2026-11-13T15:00:00+05:30");
  await market.instruments();
  assert.equal(reads(), n + 1, "once a day");
});

test("a second lock on the same day rings again; the same lock rings once (31 Dec 2026)", async (t) => {
  const s = await boot();
  t.after(s.close);
  const { trading, critical } = s.made;
  const seen = () => critical._state().items.filter((/** @type {any} */ x) => x.kind === "risk-lock").length;
  await /** @type {NonNullable<typeof trading.onLock>} */ (trading.onLock)({ kind: "loss", reason: "The day's loss limit was reached.", at: "2026-11-12T04:50:00.000Z" });
  await /** @type {NonNullable<typeof trading.onLock>} */ (trading.onLock)({ kind: "loss", reason: "The day's loss limit was reached.", at: "2026-11-12T04:50:00.000Z" });
  assert.equal(seen(), 1);
  // unlocked by the owner, and locked again an hour later
  await /** @type {NonNullable<typeof trading.onLock>} */ (trading.onLock)({ kind: "orders", reason: "The day's number of orders was reached.", at: "2026-11-12T05:50:00.000Z" });
  assert.equal(seen(), 2);
});

test("31 Dec 2026: a screen's first reads in one request: each as the same person, reads of the market only", async (t) => {
  const { cleaned, MOST } = require("../reads");
  const ok = ["/api/admin/market/verdict/M%26M", "/api/admin/market/analysis/INFY?bars=260", "/api/admin/research/stock/INFY", "/api/admin/ai/forecast", "/api/admin/market/status"];
  const no = ["/api/admin/trading/positions", "/api/admin/trading/orders", "/api/admin/vault/backup", "/api/admin/market/../trading/orders", "/api/admin/market/watchlist", "http://example.com/", "/api/admin/reads?p=x", "/api/admin/market/core/INFY/ai", ""];
  assert.deepEqual(cleaned([...ok, ...ok, ...no]), ok);
  assert.equal(cleaned(Array.from({ length: 60 }, (_, i) => `/api/admin/market/verdict/S${i}`)).length, MOST);
  const s = await boot();
  t.after(s.close);
  const q = ["/api/admin/market/status", "/api/admin/trading/status", "/api/admin/market/next-session"].map((p) => `p=${encodeURIComponent(p)}`).join("&");
  assert.equal((await s.request("GET", `/api/admin/reads?${q}`)).status, 401);
  // a read that is not ready in reads.js WAIT_MS is left out, and the page asks again: so does this test on a busy machine
  let r = await s.request("GET", `/api/admin/reads?${q}`, { cookie: s.admin });
  for (let i = 0; i < 5 && r.status === 200 && Object.keys(r.json.reads).length < 2; i += 1) r = await s.request("GET", `/api/admin/reads?${q}`, { cookie: s.admin });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.reads).sort(), ["/api/admin/market/next-session", "/api/admin/market/status"]);
  const alone = (await s.request("GET", "/api/admin/market/status", { cookie: s.admin })).json;
  assert.deepEqual(Object.keys(r.json.reads["/api/admin/market/status"]).sort(), Object.keys(alone).sort());
  assert.deepEqual((await s.request("GET", "/api/admin/reads", { cookie: s.admin })).json, { reads: {} });
});
