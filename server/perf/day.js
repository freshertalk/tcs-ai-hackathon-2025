"use strict";
// A made-up trading day, end to end (27 Dec 2026). The whole DrishtiAI server (createApp and its services) runs on the
// Zerodha SIMULATOR with a scripted market: three stocks with a day each (one breaks out upward, one breaks down, one
// goes nowhere), minute by minute, and a clock this file moves. Used by server/test/tradingday.test.js, and by hand:
//     node server/perf/day.js            prints what the desk said through the day
//
// Safety: it never talks to Zerodha, an AI company or any outside site; it never reads server/data (a temporary folder);
// the Trading switch stays OFF, so every "take" is on paper, and it counts the orders that reach the simulator (none).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createApp } = require("../app");
const { KiteMock } = require("../chattrade/mockkite");
const { request, Feed } = require("./harness");
const { SUPERADMIN_EMAIL } = require("../config");

const IST = 19800000;
const DAY = process.env.SIM_DAY || "2026-12-07"; // a Monday, an ordinary session; SIM_DAY=2027-01-01 plays the same day on another date
const at = (/** @type {string} */ hm) => Date.parse(`${DAY}T${hm}:00+05:30`);
const OPEN = at("09:15");
const { round2: r2 } = require("../figures");

/** A repeatable random stream. */
function rng(/** @type {number} */ seed) {
  let s = seed % 2147483647 || 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// how far the made-up stocks move in a normal day, against a quiet large company: about 2.9%. On a quieter one the desk's plan rule finds no day
// trade after the first hour (docs/architecture/52-one-plan.md), and the day has nothing to show
const LIVELY = 1.75;

/**
 * One stock's session as 375 one-minute bars. `shape` gives the price as a share of the day's usual move at a few
 * times of day (minutes from 9:15); between them the price is drawn straight, with a little noise on top.
 */
function session(/** @type {number} */ prevClose, /** @type {number[][]} */ shape, /** @type {{ seed?: number, usualPct?: number, volume?: number, noise?: number, wick?: number }} */ { seed = 1, usualPct = 1.4 * LIVELY, volume = 4000, noise = 0.03, wick = 0.01 } = {}) {
  const rand = rng(seed);
  const unit = (prevClose * usualPct) / 100;
  const px = (/** @type {number} */ m) => {
    let i = 0;
    while (i < shape.length - 2 && m >= shape[i + 1][0]) i += 1;
    const [m0, v0] = shape[i];
    const [m1, v1] = shape[i + 1];
    return prevClose + unit * (v0 + ((v1 - v0) * Math.min(1, Math.max(0, (m - m0) / (m1 - m0)))));
  };
  /** @type {Bar[]} */ const bars = [];
  let c = px(0);
  for (let m = 0; m < 375; m += 1) {
    const o = c;
    c = r2(px(m + 1) + (rand() - 0.5) * unit * noise);
    const busy = shape.find((p) => p[2] && m >= p[0] && m < p[0] + p[2]); // [minute, level, minutes of heavy volume]
    const v = Math.round(volume * (m < 15 ? 3 : busy ? 3.2 : 1) * (0.7 + rand() * 0.6));
    bars.push({ t: OPEN + m * 60000, o: r2(o), h: r2(Math.max(o, c) + unit * wick), l: r2(Math.min(o, c) - unit * wick), c, v });
  }
  return bars;
}

// level = share of the usual day's move from yesterday's close; third figure = minutes of heavy volume from there
/** @type {Record<string, number[][]>} */ const SHAPES = {
  // opens a little up, a 15-minute range, an hour inside it, then a clean break upward on volume that carries on
  SBIN: [[0, 0.15], [7, 0.5], [15, 0.3], [55, 0.45], [62, 0.62, 25], [75, 0.8], [165, 1.5], [300, 1.7], [375, 1.6]],
  // the mirror: breaks its opening low late in the first hour and keeps falling
  INFY: [[0, -0.1], [6, -0.5], [15, -0.25], [55, -0.42], [62, -0.6, 25], [75, -0.78], [165, -1.45], [300, -1.7], [375, -1.6]],
  // nowhere: a small range all day
  TCS: [[0, 0.05], [15, -0.1], [90, 0.1], [200, -0.08], [375, 0.02]],
};
const STOCKS = { SBIN: { close: 800, drift: 0.0012, name: "STATE BANK OF INDIA" }, INFY: { close: 1500, drift: -0.0012, name: "INFOSYS" }, TCS: { close: 3300, drift: 0, name: "TATA CONSULTANCY SERVICES" } };
const INDICES = { "NIFTY 50": 24000, "NIFTY BANK": 51000, "INDIA VIX": 13 };

/** Minute bars joined into bars of `mins` minutes. */
function join(/** @type {Bar[]} */ bars, /** @type {number} */ mins) {
  if (mins <= 1) return bars;
  /** @type {Bar[]} */ const out = [];
  for (const b of bars) {
    const start = OPEN + Math.floor((b.t - OPEN) / (mins * 60000)) * mins * 60000;
    const last = out[out.length - 1];
    if (last && last.t === start) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else out.push({ ...b, t: start });
  }
  return out;
}
/** @type {Record<string, number>} */ const MINS = { minute: 1, "3minute": 3, "5minute": 5, "10minute": 10, "15minute": 15, "30minute": 30, "60minute": 60 };

/**
 * Boot the server on the made-up day.
 * @param extra  options for createApp, over the ones set here
 * @param noise  how much each minute jumps about, and `wick` how far it reaches past its ends (shares of the usual day's move)
 * @param shapes other days for some of the stocks, as SHAPES above
 * @param port   a fixed port to listen on (this computer only); 0 = any free one
 * @param faults what goes wrong at Zerodha, changed while the day runs (server/test/dayfaults.test.js): { call(url, method) → an answer in
 *               place of the simulator's, bars(candles) → candles, quote(q) }
 * Returns { made, req, admin, clock, setTime(hm), orders (order requests the simulator received), close(), sim }
 */
async function bootDay(/** @type {BootDayArgs} */ { extra = {}, port: wanted = 0, noise, wick, shapes = SHAPES, faults = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-day-"));
  process.once("exit", () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      /* the OS clears its temp folder in time */
    }
  });
  const clock = { t: at("09:00") };
  const sim = new KiteMock({ now: () => clock.t });
  /** @type {Map<number, Bar[]>} */ const today = new Map(); // token → the day's minute bars
  /** @type {Map<number, Bar[]>} */ const daily = new Map(); // token → daily bars before today
  let n = 0;
  const add = (/** @type {string} */ symbol, /** @type {number} */ close, /** @type {{ drift?: number, name?: string, index?: boolean }} */ { drift = 0, name = symbol, index = false } = {}) => {
    n += 1;
    const it = sim.instrument("NSE", symbol, { last: close, close, name });
    it.token = n * 256 + (index ? 9 : 1);
    if (!index && sim.mis instanceof Map) sim.mis.set(symbol, 5);
    // about 15 months of daily bars that end at yesterday's close
    const rand = rng(n * 7919);
    /** @type {number[]} */ const days = [];
    for (let t = Date.parse("2025-09-01T00:00:00+05:30"); t < Date.parse(`${DAY}T00:00:00+05:30`); t += 86400000) {
      const w = new Date(t + IST).getUTCDay();
      if (w !== 0 && w !== 6) days.push(t);
    }
    let c = close;
    const k = index ? 1 : LIVELY;
    /** @type {Bar[]} */ const rows = [];
    for (let i = days.length - 1; i >= 0; i -= 1) {
      const prev = c / (1 + drift + (rand() - 0.5) * 0.02 * k);
      rows.unshift({ t: days[i], o: r2(prev), h: r2(Math.max(prev, c) * (1 + 0.006 * k)), l: r2(Math.min(prev, c) * (1 - 0.006 * k)), c: r2(c), v: 9000000 + Math.floor(rand() * 4000000) });
      c = prev;
    }
    daily.set(it.token, rows);
    const shape = shapes[symbol] || SHAPES[symbol] || [[0, 0.05], [120, 0.25], [375, 0.3]];
    today.set(it.token, session(close, shape, { seed: n * 104729, usualPct: index ? 0.7 : 1.4 * LIVELY, volume: index ? 0 : 24000, noise, wick }));
    return it;
  };
  for (const [s, o] of Object.entries(STOCKS)) add(s, o.close, o);
  for (const [s, v] of Object.entries(INDICES)) add(s, v, { index: true });

  const sofar = (/** @type {number} */ token) => (today.get(token) || []).filter((b) => b.t + 60000 <= clock.t);
  /** @type {string[]} */ const orders = [];
  const answer = (/** @type {{ candles: ((string | number)[])[] }} */ body) => ({ ok: true, status: 200, json: async () => ({ status: "success", data: body }), text: async () => JSON.stringify({ status: "success", data: body }) });
  const candle = (/** @type {Bar} */ b) => [`${new Date(b.t + IST).toISOString().slice(0, 19)}+0530`, b.o, b.h, b.l, b.c, b.v];
  /** @returns {Promise<FetchImplResult>} */
  const fetchImpl = async (/** @type {string} */ url, /** @type {Init} */ init = {}) => {
    const u = new URL(url);
    const method = String(init.method || "GET").toUpperCase();
    const instead = faults.call ? faults.call(u, method) : null;
    if (instead) return instead;
    if (method !== "GET" && /^\/orders/.test(u.pathname)) orders.push(`${method} ${u.pathname}`);
    const m = u.pathname.match(/^\/instruments\/historical\/(\d+)\/(\w+)$/);
    if (method === "GET" && m) {
      const token = Number(m[1]);
      const from = Date.parse(`${/** @type {string} */ (u.searchParams.get("from")).replace(" ", "T")}+05:30`);
      const to = Date.parse(`${/** @type {string} */ (u.searchParams.get("to")).replace(" ", "T")}+05:30`);
      const mins = sofar(token);
      if (m[2] === "day") {
        const rows = (daily.get(token) || []).slice();
        // like Zerodha, the day's own candle is there once the session has begun
        if (mins.length) rows.push({ t: Date.parse(`${DAY}T00:00:00+05:30`), o: mins[0].o, h: Math.max(...mins.map((b) => b.h)), l: Math.min(...mins.map((b) => b.l)), c: mins[mins.length - 1].c, v: mins.reduce((s, b) => s + b.v, 0) });
        return answer({ candles: rows.filter((b) => b.t >= from && b.t <= to).map(candle) });
      }
      const rows = join(mins, MINS[m[2]] || 1).filter((/** @type {Bar} */ b) => b.t >= from && b.t <= to).map(candle);
      return answer({ candles: faults.bars ? faults.bars(/** @type {(string | number)[][]} */ (rows)) : rows });
    }
    const res = await sim.fetch(url, /** @type {Parameters<typeof sim.fetch>[1]} */ (init));
    if (method === "GET" && u.pathname === "/quote") {
      // the day's own volume and average price so far, in place of the simulator's fixed figures
      const body = await res.json();
      for (const q of Object.values((body && /** @type {any} */ (body).data) || {})) {
        const mins = sofar(q.instrument_token);
        if (!mins.length) continue;
        const vol = mins.reduce((s, b) => s + b.v, 0);
        q.volume = vol;
        q.average_price = vol ? r2(mins.reduce((s, b) => s + ((b.h + b.l + b.c) / 3) * b.v, 0) / vol) : q.last_price;
        if (faults.quote) faults.quote(q);
      }
      return { ...res, json: async () => body, text: async () => JSON.stringify(body) };
    }
    return res;
  };

  /** Move the clock to a time of this day ("10:30") and the prices with it. */
  const setTime = (/** @type {string} */ hm) => {
    clock.t = at(hm);
    for (const it of sim.inst.values()) {
      const mins = sofar(it.token);
      if (!mins.length) continue;
      it.open = mins[0].o;
      it.high = Math.max(...mins.map((b) => b.h));
      it.low = Math.min(...mins.map((b) => b.l));
      sim.price(it.exchange, it.symbol, mins[mins.length - 1].c);
    }
  };

  let nonce = "";
  const quiet = { log() {}, error() {}, warn() {} };
  const feed = new Feed();
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "tok" },
    google: () => ({
      authUrl: (/** @type {{ state: string, nonce: string }} */ { state, nonce: n2 }) => ((nonce = n2), `https://accounts.google.com/fake?state=${state}`),
      exchange: async (/** @type {string} */ code) => ({ email: code, emailVerified: true, name: "Day", picture: "", nonce }),
    }),
    holidayFetch: async () => {
      throw new Error("no network");
    },
    marketFetch: fetchImpl,
    marketWs: feed.socketClass(),
    marketGaps: { quote: 0, historical: 0, other: 0 },
    now: () => clock.t,
    log: quiet,
    aiFetch: async () => {
      throw new Error("made-up day: no AI company is called");
    },
    // every timer that would act by itself is off: this file moves the clock and asks
    alertWatch: false,
    tradeCoreWatch: false,
    ...extra,
  });
  const server = /** @type {import("http").Server} */ (await new Promise((res) => {
    const s = made.app.listen(wanted, "127.0.0.1", () => res(s)); // this computer only
  }));
  const port = /** @type {import("net").AddressInfo} */ (server.address()).port;
  const req = /** @param {string} method @param {string} url @param {{ body?: Body, cookie?: string }} [o] */ (method, url, o) => request(port, method, url, o);
  await req("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const start = await req("GET", "/api/auth/google/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const admin = (await req("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(SUPERADMIN_EMAIL)}`, { cookie: start.jar })).jar;
  await req("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: "daykey1234abcd5678", apiSecret: "daysecret9876zyxw5432" } });
  const go = await req("GET", "/api/admin/market/kite/login", { cookie: admin });
  const st = new URLSearchParams(/** @type {string} */ (new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  await req("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  const close = () =>
    /** @type {Promise<void>} */ (new Promise((r) => {
      for (const k of ["exitGuard", "riskGuardian", "chatTrade", "filings"]) if (/** @type {Record<string, any>} */ (made)[k] && /** @type {Record<string, any>} */ (made)[k].stop) /** @type {Record<string, any>} */ (made)[k].stop();
      if (made.tradingLease) made.tradingLease.release();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(() => r());
    }));
  return { made, req, admin, clock, setTime, orders, close, sim, port, dir, symbols: Object.keys(STOCKS) };
}

/** Walk the day: at each time ask the Desk's card for each stock, take a graded plan on paper once, and settle. */
async function runDay(/** @type {{ boot?: BootDayArgs, times?: string[], log?: ((line: string) => void) | null }} */ { boot = {}, times = ["09:20", "09:40", "10:00", "10:20", "10:30", "10:45", "11:15", "12:00", "13:00", "14:00", "14:50", "15:20", "15:35"], log = null } = {}) {
  const d = await bootDay(boot);
  if (boot.extra && boot.extra.filingsFetch && d.made.filings) await d.made.filings.poll({ force: true });
  const get = async (/** @type {string} */ url) => (await d.req("GET", url, { cookie: d.admin })).json;
  const post = async (/** @type {string} */ url, /** @type {Body} */ body) => (await d.req("POST", url, { cookie: d.admin, body: body || {} })).json;
  /** @type {{ at: string, symbol: string, grade: string, side?: string, headline: string, caps: string[], event?: unknown, setup: string | null, [k: string]: unknown }[]} */ const seen = [];
  const taken = new Set();
  try {
    for (const hm of times) {
      d.setTime(hm);
      for (const s of d.symbols) {
        const c = await get(`/api/admin/market/core/${s}`);
        const row = { at: hm, symbol: s, grade: c && c.grade, side: c && c.side, headline: c && c.headline, caps: (c && c.caps) || [], event: c && c.event, setup: c && c.setup ? c.setup.id : null, qty: c && c.size ? c.size.qty : null, ticket: Boolean(c && c.ticket), callId: c && c.callId, error: c && c.error };
        seen.push(row);
        if (log) log(`${hm} ${s.padEnd(5)} ${String(row.grade).padEnd(5)} ${String(row.side || "").padEnd(6)} ${row.setup || "-"} | ${row.headline || row.error || ""}`.slice(0, 190));
        // the press: with Trading OFF the Desk's button is "Take on paper"
        if (c && c.ticket && c.callId && !taken.has(c.callId)) {
          taken.add(c.callId);
          await post(`/api/admin/market/core/calls/${encodeURIComponent(c.callId)}/opened`, { paper: true, qty: c.size.qty });
        }
      }
      await d.made.tradeCore.settle();
    }
    const board = await get("/api/admin/market/core?days=5");
    const status = await get("/api/admin/trading/status").catch(() => null);
    const need = await get("/api/admin/ai/need");
    /** @type {Record<string, { symbol: string, official: unknown, connected: unknown, ai: unknown, aiState: { ready: boolean }, flag: unknown }>} */ const news = {};
    for (const s of d.symbols) news[s] = await get(`/api/admin/market/news/${s}`);
    return { seen, taken: [...taken], board, status, need, news, orders: d.orders.slice() };
  } finally {
    await d.close();
  }
}

module.exports = { bootDay, runDay, session, join, DAY };

if (require.main === module) {
  runDay({ log: (/** @type {string} */ line) => console.log(line) })
    .then((r) => {
      console.log(`\ntaken on paper: ${r.taken.length} | orders that reached the simulator: ${r.orders.length}`);
      for (const c of r.board.today) console.log(`  ${c.symbol} ${c.side} grade ${c.grade} ${c.setup}: ${c.outcome ? `${c.outcome.how} ${c.outcome.r}R` : "open"}${c.took ? " (taken on paper)" : ""}`);
      const rv = r.board.review;
      console.log(`  record: ${rv.settled} finished of ${rv.calls}, all ${JSON.stringify(rv.all)}`);
      console.log(`  paid AI today: ${JSON.stringify(r.need && r.need.today ? { calls: r.need.today.calls, usd: r.need.today.usd } : r.need)}`);
      process.exit(0);
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar & { v: number }} Bar */
/** @typedef {{ extra?: Record<string, any>, port?: number, noise?: number, wick?: number, shapes?: Record<string, number[][]>, faults?: { call?: (u: URL, method: string) => any, quote?: (q: any) => void, bars?: (rows: (string | number)[][]) => (string | number)[][] } }} BootDayArgs */
/** @typedef {{ method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }} Init */
/** @typedef {{ token?: string, googleClientId?: string, googleClientSecret?: string, apiKey?: string, apiSecret?: string, paper?: boolean, qty?: number }} Body */
/** @typedef {{ ok: boolean, status: number, json: () => Promise<any>, text: () => Promise<string> }} FetchImplResult */
/** @typedef {{ status: string, data?: DataRow[] | Data, message?: string, error_type?: string }} Json */
/** @typedef {{ order_id: string, parent_order_id?: null, status?: string, status_message?: string, variety?: string, exchange: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price?: number, trigger_price?: number, average_price: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string, trade_id?: string, fill_timestamp?: string }} DataRow */
/** @typedef {{ tradingsymbol: string, exchange: string, instrument_token: number, product: string, quantity: number, overnight_quantity: number, multiplier: number, average_price: number, close_price: number, last_price: number, buy_quantity: number, buy_value: number, sell_quantity: number, sell_value: number, day_buy_quantity: number, day_sell_quantity: number, buy_price: number, sell_price: number, pnl: number, m2m: number, unrealised: number, realised: number }} NetRow */
/** @typedef {{ instrument_token: number, last_price: number, ohlc?: { open: number, high: number, low: number, close: number }, volume?: number, average_price?: number, buy_quantity?: number, sell_quantity?: number, upper_circuit_limit?: number, lower_circuit_limit?: number, timestamp?: string, depth?: { buy: object[], sell: object[] } }} NSESBIN */
/** @typedef {{ cash: number, opening_balance: number, live_balance: number, collateral: number, intraday_payin: number, adhoc_margin: number }} Available */
/** @typedef {{ debits: number, exposure: number, span: number, option_premium: number, holding_sales: number, delivery: number, m2m_realised: number, m2m_unrealised: number, payout: number }} Utilised */
/** @typedef {{ instrument_token: number, last_price: number, ohlc: { open: number, high: number, low: number, close: number }, volume: number, average_price: number, buy_quantity: number, sell_quantity: number, upper_circuit_limit: number, lower_circuit_limit: number, timestamp: string, depth: { buy: object[], sell: object[] } }} NSENIFTY50 */
/** @typedef {{ access_token?: string, user_id?: string, user_name?: string, net?: NetRow[], day?: NetRow[], "NSE:SBIN"?: NSESBIN, equity?: { enabled: boolean, net: number, available: Available, utilised: Utilised }, commodity?: null, candles?: ((string | number)[])[], "NSE:INFY"?: NSESBIN, order_id?: string, "NSE:HDFCBANK"?: NSESBIN, "NSE:ICICIBANK"?: { instrument_token: number, last_price: number }, "NSE:ITC"?: { instrument_token: number, last_price: number }, "NSE:NIFTY 50"?: NSENIFTY50, "NSE:NIFTY BANK"?: NSENIFTY50, "NSE:INDIA VIX"?: NSENIFTY50, "NSE:TCS"?: NSENIFTY50 }} Data */
