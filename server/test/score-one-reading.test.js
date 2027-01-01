"use strict";
// 11 Dec 2026, the owner: "make sure in both these screens the highlighted score should be correct and similar". The Desk's
// daily reading (GET /analysis/:symbol) and the Watchlist's (GET /watchboard) are read here through the real server, against a
// made-up Zerodha, in the two situations where they used to part:
//   1. after the close, with the saved daily bars last topped up in the afternoon and no quote in the Desk's memory — the
//      Desk scored the afternoon snapshot, the Watchlist the day's last price and full volume;
//   2. the index's saved bars one day behind the stock's — the "vs the index, 3 months" part of the score dropped out.
// No network, no real account. Made-up figures only.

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
const { SUPERADMIN_EMAIL } = require("../config");

const DAY = 86400000;
const TODAY = "2026-11-12"; // a Thursday
/** @type {Record<string, number>} */
const TOKENS = { ALPHA: 111, "NIFTY 50": 256265 };

function fakeKite() {
  const k = harness({
    // what "Zerodha" says of today: the daily bar it serves (a snapshot of the session so far) and the live quote
    bar: { ALPHA: null, "NIFTY 50": null },
    quote: { ALPHA: null, "NIFTY 50": null },
    asked: { quote: 0, day: 0 },
  });
  /** @type {(sym: string) => [string, ...number[]][]} */
  const series = (sym) => {
    /** @type {[string, ...number[]][]} */
    const out = [];
    let p = sym === "ALPHA" ? 300 : 20000;
    let i = 0;
    for (let t = Date.UTC(2019, 0, 1); t < Date.parse(`${TODAY}T00:00:00Z`); t += DAY) {
      const dow = new Date(t).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const o = p;
      // the stock wanders around its averages, so a few per cent on the day changes which side of them it is on
      p *= 1 + (Math.sin(i / (sym === "ALPHA" ? 11 : 17)) * 0.5 + (sym === "ALPHA" ? 0.0 : 0.03)) / 100;
      out.push([`${new Date(t).toISOString().slice(0, 10)}T00:00:00+0530`, o, Math.max(o, p) * 1.004, Math.min(o, p) * 0.996, p, 100000 + (i % 7) * 1000]);
      i += 1;
    }
    return out;
  };
  k.prevClose = (/** @type {any} */ sym) => {
    const s = series(sym);
    return s[s.length - 1][4];
  };
  const json = (/** @type {number} */ status, /** @type {any} */ body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  k.fetch = async (/** @type {any} */ url) => {
    const u = new URL(url);
    if (u.pathname === "/session/token") return json(200, { status: "success", data: { access_token: "T", user_id: "AB1234", user_name: "Made Up" } });
    if (u.pathname === "/instruments/NSE") {
      const rows = ["instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange"];
      rows.push("111,1,ALPHA,ALPHA LIMITED,0,,0,0.05,1,EQ,NSE,NSE");
      rows.push("256265,1001,NIFTY 50,NIFTY 50,0,,0,0,0,EQ,INDICES,NSE");
      for (let i = 0; i < 120; i += 1) rows.push(`${5000 + i},${i},ZZFILL${i},FILLER ${i},0,,0,0.05,1,EQ,NSE,NSE`);
      return { ok: true, status: 200, text: async () => rows.join("\n") };
    }
    if (/^\/instruments\/[A-Z]+$/.test(u.pathname)) return { ok: true, status: 200, text: async () => "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange" };
    if (u.pathname === "/quote") {
      k.asked.quote += 1;
      /** @type {Record<string, any>} */ const data = {};
      for (const key of u.searchParams.getAll("i")) {
        const sym = key.replace(/^NSE:/, "");
        const q = /** @type {Record<string, any>} */ (k.quote)[sym];
        if (q) data[key] = { instrument_token: TOKENS[sym], last_price: q.last, volume: q.volume, average_price: q.last, last_trade_time: q.time, ohlc: { open: q.open, high: q.high, low: q.low, close: k.prevClose(sym) } };
      }
      return json(200, { status: "success", data });
    }
    const m = u.pathname.match(/^\/instruments\/historical\/(\d+)\/(day|5minute|minute)$/);
    if (m) {
      if (m[2] !== "day") return json(200, { status: "success", data: { candles: [] } });
      k.asked.day += 1;
      const sym = Object.keys(TOKENS).find((s) => String(TOKENS[s]) === m[1]);
      if (!sym) return json(200, { status: "success", data: { candles: [] } });
      const from = must(u.searchParams.get("from")).slice(0, 10);
      const to = must(u.searchParams.get("to")).slice(0, 10);
      const all = series(sym);
      const b = /** @type {Record<string, any>} */ (k.bar)[sym];
      if (b) all.push([`${TODAY}T00:00:00+0530`, b.o, b.h, b.l, b.c, b.v]);
      return json(200, { status: "success", data: { candles: all.filter((c) => c[0].slice(0, 10) >= from && c[0].slice(0, 10) <= to) } });
    }
    if (u.pathname === "/portfolio/positions") return json(200, { status: "success", data: { net: [], day: [] } });
    return json(200, { status: "success", data: [] });
  };
  return k;
}

/**
 * @param {string} startIst
 */
async function boot(startIst) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-one-"));
  const kite = fakeKite();
  const clock = { ms: Date.parse(`${TODAY}T${startIst}:00+05:30`) };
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
    screenerIndex: "all",
    marketGaps: { quote: 0, historical: 0, other: 0 },
    flightWatch: false,
    liveBook: false,
    hours: false,
    now: () => clock.ms,
    log: { log() {}, error() {}, warn() {} },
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
        res.on("data", (/** @type {any} */ c) => (text += c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch (_) {
            /* not JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, json, jar: (res.headers["set-cookie"] || []).map((/** @type {any} */ c) => c.split(";")[0]).filter((/** @type {any} */ c) => !/=$/.test(c)).join("; ") });
        });
      });
      r.on("error", reject);
      if (payload) r.write(payload);
      r.end();
    });
  await request("POST", "/api/setup", { body: { token: "tok", googleClientId: "1234567890-abcdefgh.apps.googleusercontent.com", googleClientSecret: "GOCSPX-secret-secret" } });
  const start = await request("GET", "/api/auth/google/start");
  const state = new URL(start.headers.location).searchParams.get("state");
  const admin = (await request("GET", `/api/auth/google/callback?state=${state}&code=${encodeURIComponent(SUPERADMIN_EMAIL)}`, { cookie: start.jar })).jar;
  await request("PUT", "/api/admin/market/kite", { cookie: admin, body: { apiKey: "abcd1234efgh5678", apiSecret: "zyxw9876vuts5432" } });
  const go = await request("GET", "/api/admin/market/kite/login", { cookie: admin });
  const st = new URLSearchParams(must(new URL(go.headers.location).searchParams.get("redirect_params"))).get("state");
  await request("GET", `/api/admin/market/kite/callback?request_token=REQTOKEN123&action=login&status=success&state=${st}`, { cookie: `${admin}; ${go.jar}` });
  await request("PUT", "/api/admin/market/watchlist", { cookie: admin, body: { symbols: ["ALPHA"] } });
  const close = () =>
    new Promise((r) => {
      if (made.market.ticker) made.market.ticker.close();
      if (server.closeAllConnections) server.closeAllConnections();
      server.close(r);
    });
  const get = async (/** @type {string} */ url) => (await request("GET", url, { cookie: admin })).json;
  /** The Watchlist's row once its daily figures are read (they are read in the background). */
  const row = async () => {
    for (let i = 0; i < 20; i += 1) {
      const b = await get("/api/admin/market/watchboard");
      const r = b && b.rows && b.rows.find((/** @type {any} */ x) => x.symbol === "ALPHA");
      if (r && r.daily) return r;
      await new Promise((res) => setTimeout(res, 150));
    }
    return null;
  };
  return { kite, clock, made, get, row, close };
}

const at = (/** @type {string} */ ist) => `${TODAY} ${ist}`;

test("after the close the Desk and the Watchlist read the same daily score, though the saved bars are an afternoon snapshot and the Desk holds no quote", async () => {
  const t = await boot("14:00");
  try {
    const { kite, clock } = t;
    const pcA = kite.prevClose("ALPHA");
    const pcN = kite.prevClose("NIFTY 50");
    // 2:00 PM: the stock is down 4% on thin volume; the saved bars are topped up now
    kite.bar.ALPHA = /** @type {any} */ ({ o: pcA, h: pcA * 1.002, l: pcA * 0.955, c: pcA * 0.96, v: 40000 });
    kite.bar["NIFTY 50"] = /** @type {any} */ ({ o: pcN, h: pcN * 1.002, l: pcN * 0.998, c: pcN, v: 0 });
    kite.quote.ALPHA = /** @type {any} */ ({ last: pcA * 0.96, open: pcA, high: pcA * 1.002, low: pcA * 0.955, volume: 40000, time: at("14:00:00") });
    kite.quote["NIFTY 50"] = /** @type {any} */ ({ last: pcN, open: pcN, high: pcN * 1.002, low: pcN * 0.998, volume: 0, time: at("14:00:00") });
    const afternoon = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    assert.ok(afternoon.enoughData, "the made-up history is long enough to score");

    // 4:30 PM: the day ended 5% up on four times the usual volume. The saved bars are 2.5 hours old (kept for 3 hours
    // outside market hours), and the last quote the server held is long out of date.
    clock.ms = Date.parse(`${TODAY}T16:30:00+05:30`);
    kite.quote.ALPHA = /** @type {any} */ ({ last: pcA * 1.05, open: pcA, high: pcA * 1.055, low: pcA * 0.955, volume: 420000, time: at("15:29:58") });
    kite.quote["NIFTY 50"] = /** @type {any} */ ({ last: pcN * 1.004, open: pcN, high: pcN * 1.006, low: pcN * 0.998, volume: 0, time: at("15:29:59") });
    const dayAsked = kite.asked.day;

    const desk = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    const row = await t.row();
    assert.ok(row, "the Watchlist read the stock");
    // 30 Dec 2026: a copy saved while the session ran is read again once the day is over (one top-up for the stock, one for
    // the index). Here Zerodha still answers with the afternoon's bar, so the day's last price has to come from the quote.
    assert.equal(kite.asked.day, dayAsked + 2, "the afternoon's copy is read again once after the close");
    assert.equal(desk.price.last, Math.round(pcA * 1.05 * 100) / 100, "the Desk scores the day's last price, not the afternoon's");
    assert.notEqual(desk.score.value, afternoon.score.value, "the made-up day really changes the score");
    assert.deepEqual([row.daily.score, row.daily.label], [desk.score.value, desk.score.label], "one score and one word on both pages");
    assert.equal(row.daily.rsi, Math.round(desk.indicators.rsi14 * 100) / 100, "and the same RSI");

    // a minute later (every cache has lapsed) they still agree
    clock.ms += 61000;
    const desk2 = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    const row2 = await t.row();
    assert.deepEqual([row2.daily.score, row2.daily.label], [desk2.score.value, desk2.score.label]);
    assert.equal(kite.asked.day, dayAsked + 2, "…and the evening's copy is then kept: no third download");
  } finally {
    await t.close();
  }
});

test("the 'vs the index' part of the score stays counted when the index's saved bars are a day behind the stock's", async () => {
  const t = await boot("10:15");
  try {
    const { kite } = t;
    const pcA = kite.prevClose("ALPHA");
    const pcN = kite.prevClose("NIFTY 50");
    // the stock's saved bars have today's; the index's do not yet (its top-up has not come back) — only its quote is live
    kite.bar.ALPHA = /** @type {any} */ ({ o: pcA, h: pcA * 1.012, l: pcA * 0.998, c: pcA * 1.01, v: 90000 });
    kite.bar["NIFTY 50"] = null;
    kite.quote.ALPHA = /** @type {any} */ ({ last: pcA * 1.01, open: pcA, high: pcA * 1.012, low: pcA * 0.998, volume: 90000, time: at("10:14:58") });
    kite.quote["NIFTY 50"] = /** @type {any} */ ({ last: pcN * 1.003, open: pcN, high: pcN * 1.004, low: pcN * 0.999, volume: 0, time: at("10:14:59") });

    const desk = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    const groups = desk.score.factors.map((/** @type {any} */ f) => f.group);
    assert.ok(groups.includes("Relative strength"), "the index has a bar for today (its live value), so the factor is counted");
    const row = await t.row();
    assert.deepEqual([row.daily.score, row.daily.label], [desk.score.value, desk.score.label], "and the Watchlist counts it too");
    // the index itself is scored against nothing, as before
    const nifty = await t.get(`/api/admin/market/analysis/${encodeURIComponent("NIFTY 50")}?bars=260`);
    assert.ok(nifty.enoughData && !nifty.score.factors.some((/** @type {any} */ f) => f.group === "Relative strength"));
  } finally {
    await t.close();
  }
});

test("one reading a minute: whichever page asks first, both show the same score until the next minute begins", async () => {
  const t = await boot("10:15");
  try {
    const { kite, clock } = t;
    const pcA = kite.prevClose("ALPHA");
    const pcN = kite.prevClose("NIFTY 50");
    const quoteAt = (/** @type {number} */ mult, /** @type {number} */ vol, /** @type {string} */ time) => ({ last: pcA * mult, open: pcA, high: pcA * Math.max(1.002, mult), low: pcA * Math.min(0.998, mult), volume: vol, time: at(time) });
    kite.bar.ALPHA = /** @type {any} */ ({ o: pcA, h: pcA * 1.002, l: pcA * 0.998, c: pcA, v: 20000 });
    kite.bar["NIFTY 50"] = /** @type {any} */ ({ o: pcN, h: pcN * 1.002, l: pcN * 0.998, c: pcN, v: 0 });
    kite.quote["NIFTY 50"] = /** @type {any} */ ({ last: pcN, open: pcN, high: pcN * 1.002, low: pcN * 0.998, volume: 0, time: at("10:15:00") });
    kite.quote.ALPHA = /** @type {any} */ (quoteAt(0.96, 40000, "10:15:00"));

    // 10:15:00 — the Desk asks first; its reading says which minute it belongs to and when the next begins
    const desk = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    assert.equal(desk.reading.everyMs, 60000);
    assert.equal(desk.reading.nextInMs, 60000);
    // 10:15:20 — the price has jumped 9%; the Watchlist asks for the first time, the Desk again
    clock.ms += 20000;
    kite.quote.ALPHA = /** @type {any} */ (quoteAt(1.05, 420000, "10:15:19"));
    const row = await t.row();
    const desk2 = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    assert.deepEqual([row.daily.score, row.daily.label], [desk.score.value, desk.score.label], "the Watchlist shows the minute's reading, not its own later one");
    assert.equal(desk2.score.value, desk.score.value);
    assert.equal(desk2.reading.nextInMs, 40000);
    assert.ok(Math.abs(row.quote.last - pcA * 1.05) < 0.01, "the price itself is live as ever: only the score keeps to the minute");

    // 10:16:01 — the next minute: both move to the new bar together
    clock.ms += 41000;
    const desk3 = await t.get("/api/admin/market/analysis/ALPHA?bars=260");
    const row3 = await t.row();
    assert.equal(desk3.price.last, Math.round(pcA * 1.05 * 100) / 100);
    assert.notEqual(desk3.score.value, desk.score.value, "the made-up jump changes the score");
    assert.deepEqual([row3.daily.score, row3.daily.label], [desk3.score.value, desk3.score.label]);
  } finally {
    await t.close();
  }
});

test("the live call: the Watchlist shows the call the Desk made last for the stock it has open, not its own older one", async () => {
  const { WatchBoard } = require("../watchboard");
  const today = "2026-11-12";
  let now = Date.parse(`${today}T10:15:00+05:30`);
  let asked = 0;
  const day = (/** @type {number} */ score) => ({ available: true, state: "long", side: "long", headline: "Long — in play", score, threshold: 35, plan: { side: "long", entry: 100, stop: 99, riskPct: 1, targets: [{ label: "1", price: 101 }] }, movement: { vwap: 99.6, rsi5: 61.4 } });
  /**
   * @type {any}
   */
  let desk = null; // what the Desk's own poll made last
  const market = {
    mode: () => "kite",
    watchlist: () => ["ALPHA"],
    instruments: async () => [{ s: "ALPHA", n: "Alpha" }],
    quotes: async () => ({ quotes: { ALPHA: { last: 100, prevClose: 99, open: 99.5, high: 100.5, low: 99, volume: 1000, time: `${today} 10:14:59` } } }),
    index: async () => null,
    daily: async () => ({ candles: [], source: "kite" }),
    historyLite: async () => [],
    derivatives: async () => [],
    verdict: async () => {
      asked += 1;
      return { available: true, day: day(60) };
    },
    liveDay: () => desk,
    _call: async (/** @type {any} */ fn) => fn({ quotes: async () => ({}) }),
  };
  const wb = new WatchBoard({ market: /** @type {any} */ (market), now: () => now, casts: () => ({ rows: [{ symbol: "ALPHA", available: true, asOf: "x", h5: { price: 100.2 }, h15: { price: 100.6 } }] }) });
  const row = async () => (await wb.view({ show: ["ALPHA"] })).rows.find((r) => r.symbol === "ALPHA");
  await row();
  for (let i = 0; i < 20 && !must((await row())).live; i += 1) await new Promise((r) => setTimeout(r, 20));
  const first = must(await row());
  // its own call, with the prices to act on and the Desk's forecast beside it
  assert.equal(must(first.live).score, 60);
  assert.deepEqual(must(first.live).plan, { side: "long", entry: 100, stop: 99, riskPct: 1, target: 101, targetLabel: "1" });
  assert.deepEqual([must(first.live).vwap, must(first.live).rsi5], [99.6, 61]);
  assert.deepEqual(first.cast, { asOf: "x", h5: { price: 100.2 }, h15: { price: 100.6 } });
  // 20 seconds on, the Desk (open on this stock) has made a newer call: the row shows that one, without asking again
  now += 20000;
  desk = { at: now - 2000, day: day(78) };
  const n = asked;
  assert.equal(must(must((await row())).live).score, 78);
  assert.equal(asked, n);
  // a call from yesterday, or one older than the page's own refresh, is not used
  desk = { at: now - 26 * 3600000, day: day(11) };
  assert.equal(must(must((await row())).live).score, 60);
});
