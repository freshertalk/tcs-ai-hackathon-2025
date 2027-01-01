"use strict";
// Performance harness (6 Dec 2026). The whole DrishtiAI server (createApp, every service and timer) runs against the Zerodha
// SIMULATOR (riskguardian/sim.js through chattrade/mockkite.js) and a FAKE Kite ticker socket that streams binary ticks in
// Zerodha's own packet format (market/ticker.js encodeTicks), so the real parser, merger, listeners and streams do the work.
//
// Safety: it never talks to Zerodha or any AI company, never reads server/data (a temporary folder each run), and every order
// goes to the simulator. Used by perf/run.js; the browser-side clients run in a child process (perf/clients.js) so the
// server's CPU figure is not inflated by the clients' own parsing.

const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { performance } = require("node:perf_hooks");

const { createApp } = require("../app");
const { KiteMock } = require("../chattrade/mockkite");
const { encodeTicks } = require("../market/ticker");
const { SUPERADMIN_EMAIL } = require("../config");
const SNAP = require("../market/index-snapshots.json");

const API_KEY = "perfkey1234abcd5678";
const API_SECRET = "perfsecret9876zyxw5432";
// a Monday, mid-session: market-hours logic (live book, scanner, Risk Guardian's 2 s beat) is active
const ANCHOR = Date.parse("2026-12-07T10:30:00+05:30");
const abs = () => performance.timeOrigin + performance.now(); // a wall-clock time with sub-millisecond steps, comparable across processes

/** Zerodha's REST limits per API key (kite.trade/docs/connect/v3/exceptions, read 6 Dec 2026). */
/** @type {Record<string, number>} */ const KITE_LIMITS = { quote: 1, historical: 3, order: 10, other: 10 };
function bucketOf(/** @type {string} */ method, /** @type {string} */ pathname) {
  if (/^\/quote/.test(pathname)) return "quote";
  if (/^\/instruments\/historical\//.test(pathname)) return "historical";
  if (method !== "GET" && /^\/orders/.test(pathname)) return "order";
  return "other";
}

/** The made-up market: NIFTY 500 names first (so the screener and scanner find them), then PERFnnnn names up to `size`. */
function universe(/** @type {number} */ size) {
  const names = [...SNAP.indices.nifty500];
  for (let i = 1; names.length < size; i += 1) names.push(`PERF${String(i).padStart(4, "0")}`);
  return names.slice(0, size);
}

/** A stand-in for Zerodha's ticker socket. Every connection the server opens joins the feed; pump() sends ticks. */
class Feed {
  constructor() {
    /** @type {Set<{ tokens: Set<number>, emit: (event: string, ...args: any[]) => unknown }>} */ this.sockets = new Set();
    /** @type {Map<number, number>} */ this.price = new Map(); // token → current price
    /** @type {Map<number, number>} */ this.base = new Map(); // token → previous close
    /** @type {Map<string, number>} */ this.sent = new Map(); // "token|price" → when it was sent (abs ms)
    this.emitted = 0;
    this.slice = 0;
    this.subscribeMessages = 0;
    /** @type {Map<string, number>} */ this.modes = new Map(); // mode → count of mode requests
  }
  socketClass() {
    const feed = this;
    return class FakeKiteSocket extends EventEmitter {
      constructor(/** @type {string} */ url) {
        super();
        this.url = url;
        /** @type {Set<number>} */ this.tokens = new Set();
        /** @type {Map<number, string>} */ this.mode = new Map();
        feed.sockets.add(this);
        setImmediate(() => !this.closed && this.emit("open"));
      }
      send(/** @type {string} */ raw) {
        let m;
        try {
          m = JSON.parse(String(raw));
        } catch (_) {
          return;
        }
        feed.subscribeMessages += 1;
        if (m.a === "subscribe") for (const t of m.v) this.tokens.add(t);
        else if (m.a === "unsubscribe") for (const t of m.v) (this.tokens.delete(t), this.mode.delete(t));
        else if (m.a === "mode") {
          const [mode, toks] = m.v;
          feed.modes.set(mode, (feed.modes.get(mode) || 0) + toks.length);
          for (const t of toks) this.mode.set(t, mode);
        }
      }
      close() {
        this._end();
      }
      terminate() {
        this._end();
      }
      _end() {
        if (this.closed) return;
        this.closed = true;
        feed.sockets.delete(this);
        setImmediate(() => this.emit("close"));
      }
    };
  }
  /** Every socket's subscribed instruments in tenths: called ten times a second, each instrument ticks about once a second. */
  pump(/** @type {number} */ slices = 10) {
    const k = this.slice;
    this.slice = (this.slice + 1) % slices;
    for (const ws of this.sockets) {
      const ticks = [];
      for (const t of ws.tokens) {
        if (t % slices !== k) continue;
        const prev = this.base.get(t) || 100;
        const p = Math.round(((this.price.get(t) || prev) + 0.05) * 100) / 100;
        this.price.set(t, p);
        const now = Date.now();
        ticks.push({ token: t, last: p, lastQty: 1, avgPrice: p, volume: 1000 + this.emitted, buyQty: 5000, sellQty: 4800, open: prev, high: p, low: prev, prevClose: prev, lastTradeTime: now, exchangeTime: now, bid: p - 0.05, ask: p + 0.05, bidQty: 120, askQty: 110 });
        this.sent.set(`${t}|${p.toFixed(2)}`, abs());
      }
      for (let i = 0; i < ticks.length; i += 250) {
        const frame = encodeTicks(ticks.slice(i, i + 250));
        this.emitted += Math.min(250, ticks.length - i);
        ws.emit("message", frame, true);
      }
    }
  }
}

/** A server-sent-events reader. onEvent({ event, data, id, at }) with `at` the abs() arrival time. */
function sse(/** @type {number} */ port, /** @type {string} */ urlPath, /** @type {string} */ cookie, /** @type {(ev: Ev) => unknown} */ onEvent, /** @type {{ lastEventId?: string | number | null }} */ { lastEventId = null } = {}) {
  /** @type {Record<string, string>} */ const headers = { cookie, accept: "text/event-stream" };
  if (lastEventId != null) headers["last-event-id"] = String(lastEventId);
  let closed = false;
  const req = http.get({ host: "127.0.0.1", port, path: urlPath, headers }, (res) => {
    res.setEncoding("utf8");
    let buf = "";
    res.on("data", (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        /** @type {Ev} */ const ev = { event: "message", data: "", id: null, at: abs() };
        for (const line of block.split("\n")) {
          if (line.startsWith("event:")) ev.event = line.slice(6).trim();
          else if (line.startsWith("data:")) ev.data += line.slice(5).trim();
          else if (line.startsWith("id:")) ev.id = line.slice(3).trim();
        }
        if (ev.data || ev.event !== "message") onEvent(ev);
      }
    });
    res.on("end", () => !closed && onEvent({ event: "__end", data: "", at: abs() }));
  });
  req.on("error", () => !closed && onEvent({ event: "__error", data: "", at: abs() }));
  return {
    close() {
      closed = true;
      req.destroy();
    },
  };
}

function request(/** @type {number} */ port, /** @type {string} */ method, /** @type {string} */ url, /** @type {{ cookie?: string, body?: Body, headers?: Record<string, string> }} */ { cookie, body, headers: extra } = {}) {
  return new Promise((resolve, reject) => {
    /** @type {Record<string, string | number>} */ const h = { ...(extra || {}) };
    if (cookie) h.cookie = cookie;
    if (method !== "GET") h["x-requested-with"] = "vpt";
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      h["content-type"] = "application/json";
      h["content-length"] = Buffer.byteLength(payload);
    }
    const t0 = abs();
    // a connection of its own each time: a kept one is closed by the server after five idle seconds, and a day played without a
    // pause (sniper-day) does not see that before it sends the next request on it
    const r = http.request({ host: "127.0.0.1", port, method, path: url, headers: h, agent: false }, (res) => {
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
        resolve({ status: res.statusCode, headers: res.headers, json: j, jar, ms: abs() - t0, bytes: Buffer.byteLength(text) });
      });
    });
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}

/**
 * Boot the whole server on the simulator.
 * @param size       instruments in the made-up market
 * @param positions  open intraday positions to start with (they make the live book, flight deck and Risk Guardian read)
 * @param gaps       Kite queue spacing: undefined = the production spacing (quotes 1.05 s, history 0.35 s, other 0.11 s)
 */
async function boot(/** @type {{ size?: number, positions?: number, gaps?: { quote: number, historical: number, other: number }, extra?: Record<string, any> }} */ { size = 600, positions = 3, gaps, extra = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-perf-"));
  // made-up data only; removed when the process ends (not in close(): a debounced save may still be on its way then)
  process.once("exit", () => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      /* a file still open on Windows: the OS clears its temp folder in time */
    }
  });
  const started = Date.now();
  const clock = () => ANCHOR + (Date.now() - started);
  const sim = new KiteMock({ now: clock });
  const names = universe(size);
  // Zerodha's tokens carry the segment in their lowest byte (1 = NSE equity, 9 = an index); the parser scales prices by it
  names.forEach((s, i) => (sim.instrument("NSE", s, { last: 100 + (i % 400) * 2.5, name: `${s} LTD` }).token = (i + 1) * 256 + 1));
  // 7 Dec 2026: the made-up stocks are on the simulator's intraday (MIS) list, as most NSE stocks are on Zerodha's — before,
  // the simulator rejected the MIS buys below ("MIS is not allowed"), so the harness ran with no open positions at all and
  // the live book, the Risk Guardian and the Exit Guard had nothing to watch
  if (sim.mis instanceof Map) names.forEach((s) => sim.mis.set(s, 5));
  ["NIFTY 50", "NIFTY BANK", "INDIA VIX"].forEach((s, i) => (sim.instrument("NSE", s, { last: s === "INDIA VIX" ? 13 : 24000 }).token = (900 + i) * 256 + 9));
  // about 18 months of daily candles for every instrument, so history reads (screener, RSI, daily cache) find data as in production
  /** @type {number[]} */ const days = [];
  for (let t = Date.parse("2025-06-02T00:00:00+05:30"); t <= Date.parse("2026-12-04T00:00:00+05:30"); t += 86400000) {
    const w = new Date(t + 19800000).getUTCDay();
    if (w !== 0 && w !== 6) days.push(t);
  }
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const it of sim.inst.values()) {
    let c = it.last * 0.8;
    const bars = days.map((t) => {
      const o = c;
      c = Math.max(1, c * (1 + (rnd() - 0.48) * 0.03));
      return { t, o, h: Math.max(o, c) * 1.01, l: Math.min(o, c) * 0.99, c, v: 100000 + Math.floor(rnd() * 900000) };
    });
    sim.history("NSE", it.symbol, bars);
  }
  const feed = new Feed();
  for (const it of sim.inst.values()) feed.base.set(it.token, it.last);

  // every call the server makes to "Zerodha", for the rate-limit figures
  /** @type {Call[]} */ const calls = [];
  const fetch0 = sim.fetch;
  sim.fetch = (/** @type {string} */ url, /** @type {Init} */ init = {}) => {
    const u = new URL(url);
    const method = String(init.method || "GET").toUpperCase();
    calls.push({ t: Date.now(), method, path: u.pathname, bucket: bucketOf(method, u.pathname) });
    return fetch0(url, /** @type {Parameters<typeof fetch0>[1]} */ (init));
  };

  let nonce = "";
  const quiet = { log() {}, error() {}, warn() {} };
  const t0 = abs();
  const made = createApp({
    dataDir: dir,
    buildDir: path.join(dir, "no-build"),
    env: { SETUP_TOKEN: "tok" },
    google: () => ({
      authUrl: (/** @type {{ state: string, nonce: string }} */ { state, nonce: n2 }) => ((nonce = n2), `https://accounts.google.com/fake?state=${state}`),
      exchange: async (/** @type {string} */ code) => ({ email: code, emailVerified: true, name: "Perf", picture: "", nonce }),
    }),
    holidayFetch: async () => {
      throw new Error("no network");
    },
    marketFetch: /** @type {any} */ (sim.fetch), // the simulator's answer carries what the client reads, not every field of a Response
    marketWs: feed.socketClass(),
    ...(gaps ? { marketGaps: gaps } : {}),
    now: clock,
    log: quiet,
    aiFetch: async () => {
      throw new Error("perf harness: no AI company is called");
    },
    ...extra,
  });
  const built = abs() - t0;
  const server = /** @type {import("http").Server} */ (await new Promise((res) => {
    const s = made.app.listen(0, "127.0.0.1", () => res(s));
  }));
  const port = /** @type {import("net").AddressInfo} */ (server.address()).port;
  const listening = abs() - t0;
  const req = /** @param {string} method @param {string} url @param {{ body?: Body, cookie?: string }} [o] */ (method, url, o) => request(port, method, url, o);

  await req("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const start = await req("GET", "/api/auth/google/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const admin = (await req("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(SUPERADMIN_EMAIL)}`, { cookie: start.jar })).jar;
  await req("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: API_KEY, apiSecret: API_SECRET } });
  const go = await req("GET", "/api/admin/market/kite/login", { cookie: admin });
  const st = new URLSearchParams(/** @type {string} */ (new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  await req("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  const ticker = made.market.ticker;
  sim.onUpdate = (/** @type {{ type: string, data: Record<string, unknown> }} */ msg) => void (ticker && ticker.emit("text", msg));
  // open positions, bought in Zerodha's own app
  for (const s of names.slice(0, positions)) sim.manual({ symbol: s, side: "BUY", quantity: 10 });

  const tokenOf = new Map([...sim.inst.values()].map((x) => [x.symbol, x.token]));
  const close = () =>
    /** @type {Promise<void>} */ (new Promise((r) => {
      for (const k of ["exitGuard", "riskGuardian", "chatTrade"]) if (/** @type {Record<string, any>} */ (made)[k] && /** @type {Record<string, any>} */ (made)[k].stop) /** @type {Record<string, any>} */ (made)[k].stop();
      if (made.tradingLease) made.tradingLease.release();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(() => r());
    }));
  return { dir, sim, feed, made, server, port, admin, req, calls, names, tokenOf, clock, close, timings: { built, listening } };
}

/** Percentiles of a list of numbers (ms). */
function pct(/** @type {number[]} */ list) {
  if (!list.length) return { n: 0 };
  const s = [...list].sort((a, b) => a - b);
  const at = (/** @type {number} */ p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  const r = (/** @type {number} */ x) => Math.round(x * 10) / 10;
  return { n: s.length, p50: r(at(50)), p95: r(at(95)), p99: r(at(99)), max: r(s[s.length - 1]), mean: r(s.reduce((a, b) => a + b, 0) / s.length) };
}

/** The most calls made to each Zerodha bucket in any one second, against Zerodha's limit. */
function kiteUsage(/** @type {Call[]} */ calls, /** @type {number} */ from = 0, /** @type {number} */ to = Infinity) {
  /** @type {Record<string, unknown>} */ const out = {};
  const inRange = calls.filter((c) => c.t >= from && c.t <= to);
  for (const b of Object.keys(KITE_LIMITS)) {
    const ts = inRange.filter((c) => c.bucket === b).map((c) => c.t).sort((/** @type {number} */ a, /** @type {number} */ z) => a - z);
    let peak = 0;
    for (let i = 0, j = 0; i < ts.length; i += 1) {
      while (ts[i] - ts[j] >= 1000) j += 1;
      peak = Math.max(peak, i - j + 1);
    }
    const secs = Math.max(1, (Math.min(to, Date.now()) - Math.max(from, inRange.length ? inRange[0].t : from)) / 1000);
    out[b] = { calls: ts.length, perSecondAvg: Math.round((ts.length / secs) * 100) / 100, peakInOneSecond: peak, limit: /** @type {Record<string, number>} */ (KITE_LIMITS)[b], overLimit: peak > /** @type {Record<string, number>} */ (KITE_LIMITS)[b] };
  }
  /** @type {Record<string, number>} */ const paths = {};
  for (const c of inRange) paths[`${c.method} ${c.path.replace(/\d{5,}/g, "#")}`] = (paths[`${c.method} ${c.path.replace(/\d{5,}/g, "#")}`] || 0) + 1;
  out.byPath = paths;
  return out;
}

module.exports = { boot, sse, request, pct, kiteUsage, universe, Feed, abs, bucketOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ event: string, data: string, id?: string | null, at: number }} Ev */
/** @typedef {{ token?: string, googleClientId?: string, googleClientSecret?: string, apiKey?: string, apiSecret?: string, symbols?: string[], seq?: number, on?: boolean }} Body */
/** @typedef {{ method?: string, headers?: Record<string, string>, body?: string, signal?: AbortSignal }} Init */
/** @typedef {{ order_id: string, parent_order_id: null, status: string, status_message: string, variety: string, exchange: string, tradingsymbol: string, instrument_token: number, transaction_type: string, order_type: string, product: string, validity: string, quantity: number, pending_quantity: number, filled_quantity: number, cancelled_quantity: number, price: number, trigger_price: number, average_price: number, tag: string, order_timestamp: string, placed_by: string, market_protection: string }} Data */
/** @typedef {{ t: number, method: string, path: string, bucket: string }} Call */
