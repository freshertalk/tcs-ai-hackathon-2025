"use strict";
// Zerodha Kite Connect v3 — READ-ONLY client.
//
// This file can log in, read quotes, read historical candles and read the
// instrument list. It deliberately contains NO order, GTT, margin or funds calls:
// the Analyzer looks at the market, it never trades.
//
// Docs: https://kite.trade/docs/connect/v3/
//   login      https://kite.zerodha.com/connect/login?v=3&api_key=…
//   session    POST /session/token  (checksum = SHA-256(api_key + request_token + api_secret))
//   auth       Authorization: token api_key:access_token   (expires 6 AM IST next day)
//   limits     quote 1 req/s · historical 3 req/s · everything else 10 req/s

const crypto = require("crypto");
// 6 Dec 2026: one shared budget per API key with priority lanes (kite-governor.js), behind the "kiteGovernor" switch
const { governorFor, currentPriority, shared, PRIORITIES } = require("../kite-governor");
const { getCurrent: currentFlags } = require("../flags");
const { metrics: processMetrics } = require("../metrics");
const BARS = require("./bars");
const governed = () => currentFlags().on("kiteGovernor");

const API = "https://api.kite.trade";
const LOGIN = "https://kite.zerodha.com/connect/login";

class KiteError extends Error {
  constructor(/** @type {string} */ message, /** @type {{ type?: string | null, status?: number }} */ { type = "GeneralException", status = 0 } = {}) {
    super(message);
    this.name = "KiteError";
    this.type = type;
    this.status = status;
    // the daily token has expired or was invalidated → the user must log in again.
    // 3 Dec 2026 (safety review): Zerodha also answers 403 for a call the account has no permission for
    // ("PermissionException": a segment or an API that is not enabled). That is not an expired login, and treating it as
    // one logged the whole site out of Zerodha. Every other 403 is read as before.
    this.permissionDenied = status === 403 && type === "PermissionException";
    this.tokenExpired = type === "TokenException" || (status === 403 && !this.permissionDenied);
  }
}

/**
 * Runs tasks one at a time, at least `gapMs` apart — the API's per-second limits.
 * BOUNDED (robustness review, 23 Nov 2026): when Zerodha slows down, callers used to pile up behind a slow call without limit and
 * every service waiting on them stalled. Now at most `maxQueue` tasks wait (more are refused at once, "busy"), and a task that has
 * waited `maxWaitMs` by the time its turn comes is refused instead of being sent late — its caller has moved on anyway.
 */
class Throttle {
  constructor(/** @type {number} */ gapMs, /** @type {{ maxQueue?: number, maxWaitMs?: number }} */ { maxQueue = 40, maxWaitMs = 30000 } = {}) {
    this.gapMs = gapMs;
    this.last = 0;
    /** @type {Promise<unknown>} */ this.chain = Promise.resolve();
    this.maxQueue = maxQueue;
    this.maxWaitMs = maxWaitMs;
    this.waiting = 0;
    this.refused = 0;
  }

  /** @template T @param {() => T | Promise<T>} fn @returns {Promise<T>} */
  run(fn) {
    if (this.waiting >= this.maxQueue) {
      this.refused += 1;
      return Promise.reject(Object.assign(new Error("Zerodha is answering slowly and too many requests are waiting; this one is skipped (it is asked again on the next round)."), { code: "busy", busy: true }));
    }
    this.waiting += 1;
    const queuedAt = Date.now();
    const next = this.chain.then(async () => {
      this.waiting -= 1;
      if (Date.now() - queuedAt > this.maxWaitMs) {
        this.refused += 1;
        throw Object.assign(new Error("This request waited too long for its turn with Zerodha and was skipped."), { code: "busy", busy: true });
      }
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      return fn();
    });
    this.chain = next.catch(() => {});
    return next;
  }
}

function loginUrl(/** @type {string} */ apiKey, /** @type {string} */ state) {
  const q = new URLSearchParams({ v: "3", api_key: apiKey });
  // redirect_params is handed back, untouched, on the redirect — used as a CSRF state
  if (state) q.set("redirect_params", `state=${state}`);
  return `${LOGIN}?${q}`;
}

async function parse(/** @type {Res} */ res) {
  let body = null;
  try {
    body = await res.json();
  } catch (_) {
    /* not JSON */
  }
  if (!res.ok || !body || body.status !== "success") {
    throw new KiteError((body && body.message) || `Kite answered HTTP ${res.status}`, {
      type: body && body.error_type,
      status: res.status,
    });
  }
  return body.data;
}

/** Swap the one-time request_token for the day's access_token. */
async function exchangeToken(/** @type {{ apiKey: string, apiSecret: string, requestToken: string, fetchImpl?: (url: string, init?: any) => Promise<Res> }} */ { apiKey, apiSecret, requestToken, fetchImpl = globalThis.fetch }) {
  const checksum = crypto.createHash("sha256").update(apiKey + requestToken + apiSecret).digest("hex");
  const res = await fetchImpl(`${API}/session/token`, {
    method: "POST",
    headers: { "X-Kite-Version": "3", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ api_key: apiKey, request_token: requestToken, checksum }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const d = await parse(res);
  if (!d || !d.access_token) throw new KiteError("Kite did not return an access token");
  return { accessToken: d.access_token, userId: d.user_id || "", userName: d.user_name || d.user_shortname || "" };
}

/** Minimal CSV reader (handles quoted fields with commas). */
function parseCsv(/** @type {string} */ text) {
  /** @type {string[][]} */ const rows = [];
  /** @type {string[]} */ let row = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cur);
      cur = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

const stamp = (/** @type {Date} */ d) => {
  // "yyyy-mm-dd hh:mm:ss" in IST, which is what the API expects
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString();
  return `${ist.slice(0, 10)} ${ist.slice(11, 19)}`;
};

const quotePath = (/** @type {string[]} */ keys) => `/quote?${keys.map((k) => `i=${encodeURIComponent(k)}`).join("&")}`;

class KiteClient {
  constructor(/** @type {ConstructorArgs} */ { apiKey, accessToken, fetchImpl = globalThis.fetch, gaps = { quote: 1050, historical: 350, other: 110 }, governor }) {
    this.apiKey = apiKey;
    this.accessToken = accessToken;
    this.fetch = fetchImpl;
    // the key's shared budget (with the broker's calls on the same key); the throttles below stay for when the switch is off
    // (zero gaps = a simulator or a test that asked for no spacing: no budget either)
    const noSpacing = gaps && !gaps.quote && !gaps.historical && !gaps.other;
    this.governor = governor !== undefined ? governor : noSpacing ? null : governorFor(apiKey);
    /** @type {BatchRow[]} */ this._quoteWait = [];
    /** @type {Map<string, any>} */ this._candlesOnWay = new Map();
    /** @type {Record<string, Throttle>} */ this.throttles = {
      quote: new Throttle(gaps.quote),
      historical: new Throttle(gaps.historical),
      other: new Throttle(gaps.other),
    };
  }

  _headers() {
    return { "X-Kite-Version": "3", Authorization: `token ${this.apiKey}:${this.accessToken}` };
  }

  _get(/** @type {string} */ bucket, /** @type {string} */ path, /** @type {{ timeout?: number }} */ { timeout = 15000 } = {}) {
    const send = () => this.fetch(`${API}${path}`, { headers: this._headers(), signal: AbortSignal.timeout(timeout) });
    if (this.governor && governed()) return this.governor.run(bucket, send);
    return this.throttles[bucket].run(send);
  }

  /**
   * Full quotes for up to 500 instruments ("NSE:INFY").
   * Returns { "INFY": { last, prevClose, change, changePct, open, high, low, volume, … } }.
   */
  async quotes(/** @type {string[]} */ keys) {
    if (!keys.length) return {};
    const want = keys.slice(0, 500);
    const data = this.governor && governed() ? await this._quoteTogether(want) : await parse(await this._get("quote", quotePath(want)));
    /** @type {Record<string, Out>} */ const out = {};
    for (const key of data ? new Set(want) : []) {
      const v = data[key];
      if (!v) continue;
      const prev = v.ohlc ? v.ohlc.close : null;
      // 1 Jan 2027: a last price that is no number is not known; it went on as it came, and the change worked out from it was NaN
      const last = Number.isFinite(v.last_price) ? v.last_price : null;
      out[key] = {
        // the instrument's token (28 Nov 2026): lets the live stream follow an instrument read by its exchange key (MCX, CDS…)
        token: v.instrument_token ?? null,
        last,
        prevClose: prev,
        change: prev && last !== null ? last - prev : null,
        changePct: prev && last !== null ? ((last - prev) / prev) * 100 : null,
        open: v.ohlc ? v.ohlc.open : null,
        high: v.ohlc ? v.ohlc.high : null,
        low: v.ohlc ? v.ohlc.low : null,
        volume: v.volume ?? null,
        avgPrice: v.average_price ?? null,
        buyQty: v.buy_quantity ?? null,
        sellQty: v.sell_quantity ?? null,
        upperCircuit: v.upper_circuit_limit ?? null,
        lowerCircuit: v.lower_circuit_limit ?? null,
        time: v.last_trade_time || v.timestamp || null,
        // futures and options: open interest (contracts) and the day's range of it
        oi: v.oi ?? null,
        oiHigh: v.oi_day_high ?? null,
        oiLow: v.oi_day_low ?? null,
        // the order book: the 5 best bids and offers, each [price, shares, orders] (the evidence desk reads it, server/evidence.js)
        depth: v.depth && (Array.isArray(v.depth.buy) || Array.isArray(v.depth.sell)) ? { b: (v.depth.buy || []).map((/** @type {{ price: number, quantity: number, orders: number }} */ l) => [l.price, l.quantity, l.orders]), a: (v.depth.sell || []).map((/** @type {{ price: number, quantity: number, orders: number }} */ l) => [l.price, l.quantity, l.orders]) } : null,
      };
    }
    return out;
  }

  /**
   * One request for everyone who is waiting (28 Dec 2026). Zerodha answers ONE quote request a second, for up to 500 instruments;
   * opening a stock asked for a handful of prices one by one and waited a second for each. Now, when a turn comes, the request
   * carries every price that is waiting at that moment. A request led by the protection logic or an order ("trade") takes at most
   * 100 others with it, so its answer is not made slower by a long list. Nothing is answered from memory: the request leaves
   * after everybody in it has asked. @returns the raw answer, by key (it may hold other callers' keys too)
   */
  _quoteTogether(/** @type {string[]} */ keys) {
    const waiting = this._quoteWait;
    /** @type {BatchRow} */ const me = { keys, lane: currentPriority(), sent: false, resolve: () => {}, reject: () => {} };
    const answer = new Promise((resolve, reject) => {
      me.resolve = resolve;
      me.reject = reject;
    });
    waiting.push(me);
    /** @type {BatchRow[] | null} */ let batch = null;
    /** @type {string[]} */ let asked = [];
    const leave = () => {
      const i = waiting.indexOf(me);
      if (i >= 0) waiting.splice(i, 1);
    };
    const send = () => {
      if (!batch) {
        const room = me.lane === "trade" ? keys.length + 100 : 500;
        const all = new Set(keys);
        const taken = (batch = [me]);
        for (const x of [...waiting].sort((a, b) => PRIORITIES.indexOf(a.lane) - PRIORITIES.indexOf(b.lane))) {
          if (x === me) continue;
          const more = x.keys.filter((/** @type {string} */ k) => !all.has(k));
          if (all.size + more.length > room) continue;
          more.forEach((/** @type {string} */ k) => all.add(k));
          taken.push(x);
        }
        for (const x of taken) {
          x.sent = true;
          waiting.splice(waiting.indexOf(x), 1);
        }
        asked = [...all];
      }
      return this.fetch(`${API}${quotePath(asked)}`, { headers: this._headers(), signal: AbortSignal.timeout(8000) });
    };
    /** @type {Governor} */ (this.governor)
      // given up only when ANOTHER request carries it: this one, sent and told "too many requests", is asked again (1 Jan 2027: it was
      // thrown away then, and everybody in it was answered with no prices at all)
      .run("quote", send, { drop: () => me.sent && !batch })
      .then(/** @param {Res} [res] */ (res) => (res === undefined ? undefined : parse(res)))
      .then(
        /** @param {ParseOut} [data] */ (data) => {
          if (batch) batch.forEach((x) => x.resolve(data || {}));
        },
        (/** @type {KiteError | Error} */ err) => {
          if (!batch && me.sent) return; // another request already carries this answer: it settles there
          leave();
          // a refusal of the request itself may be about somebody else's instrument: the others ask again on their own
          const alone = batch && batch.length > 1 && err instanceof KiteError && err.status === 400;
          for (const x of batch || [me]) {
            if (alone) this._get("quote", quotePath(x.keys)).then(parse).then((/** @type {ParseOut} */ d) => x.resolve(d || {}), x.reject);
            else x.reject(err);
          }
        }
      );
    return answer;
  }

  /**
   * Historical candles, asked once: callers who want the same candles while they are on the way share the answer (each gets its
   * own copy), and a caller in a better lane lifts the request to it.
   */
  async historical(/** @type {number} */ token, /** @type {string} */ interval, /** @type {Date} */ from, /** @type {Date} */ to, /** @type {{ oi?: boolean, continuous?: boolean }} */ opts = {}) {
    if (!(this.governor && governed())) return this._historical(token, interval, from, to, opts);
    const minute = (/** @type {Date} */ d) => Math.floor(d.getTime() / 60000);
    const key = `${token}|${interval}|${minute(from)}|${minute(to)}|${opts.oi ? 1 : 0}${opts.continuous ? "c" : ""}`;
    let job = this._candlesOnWay.get(key);
    if (!job) {
      job = shared(() => this._historical(token, interval, from, to, opts).finally(() => this._candlesOnWay.delete(key)));
      this._candlesOnWay.set(key, job);
      const rows = await job.promise;
      return job.joined ? rows.map((/** @type {HistoricalRow} */ b) => ({ ...b })) : rows;
    }
    job.joined = true;
    return (await job.join()).map((/** @type {HistoricalRow} */ b) => ({ ...b }));
  }

  /**
   * Historical candles. `interval`: "day", "5minute", …
   * Daily bars are keyed by date ("YYYY-MM-DD"); intraday bars keep the full timestamp.
   */
  async _historical(/** @type {number} */ token, /** @type {string} */ interval, /** @type {Date} */ from, /** @type {Date} */ to, /** @type {{ oi?: boolean, continuous?: boolean }} */ { oi = false, continuous = false } = {}) {
    const q = new URLSearchParams({ from: stamp(from), to: stamp(to) });
    if (oi) q.set("oi", "1"); // futures and options: each candle's open interest (the 7th column)
    if (continuous) q.set("continuous", "1"); // futures, daily only: the expired front months joined before this contract
    const data = await parse(await this._get("historical", `/instruments/historical/${encodeURIComponent(token)}/${interval}?${q}`, { timeout: 25000 }));
    const rows = (data && data.candles) || [];
    const bars = rows
      .filter((/** @type {any[]} */ r) => Array.isArray(r) && r.length >= 6 && r.slice(1, 5).every((x) => Number.isFinite(x) && x > 0))
      .map((/** @type {any[]} */ r) => ({
        t: interval === "day" ? String(r[0]).slice(0, 10) : String(r[0]),
        o: r[1],
        h: r[2],
        l: r[3],
        c: r[4],
        v: Number.isFinite(r[5]) ? r[5] : 0,
        ...(oi && Number.isFinite(r[6]) ? { oi: r[6] } : {}),
      }));
    // 1 Jan 2027: what cannot be right is put right here, before anything is worked out from it (market/bars.js)
    const t = BARS.tidy(/** @type {HistoricalRow[]} */ (bars));
    const p = interval === "day" || oi ? { rows: t.rows, fixed: 0 } : BARS.possible(t.rows);
    if (t.fixed + p.fixed) processMetrics.inc("data.candles_put_right", t.fixed + p.fixed);
    return p.rows;
  }

  /** The exchange's instrument list (a large CSV), reduced to what the Analyzer needs. */
  async instruments(/** @type {string} */ exchange = "NSE") {
    const res = await this._get("other", `/instruments/${exchange}`, { timeout: 40000 });
    if (!res.ok) throw new KiteError(`Kite answered HTTP ${res.status} for the instrument list`, { status: res.status });
    const rows = parseCsv(await res.text());
    const head = rows.shift() || [];
    const col = (/** @type {string} */ name) => head.indexOf(name);
    const c = {
      token: col("instrument_token"),
      symbol: col("tradingsymbol"),
      name: col("name"),
      type: col("instrument_type"),
      segment: col("segment"),
      exchange: col("exchange"),
      tick: col("tick_size"),
    };
    if (c.token < 0 || c.symbol < 0) throw new KiteError("The instrument list has an unexpected format");
    /** @type {OutRow[]} */ const out = [];
    for (const r of rows) {
      if (r[c.exchange] !== exchange) continue;
      const isIndex = r[c.segment] === "INDICES";
      if (!isIndex && r[c.type] !== "EQ") continue;
      /** @type {OutRow} */ const row = { s: r[c.symbol], n: r[c.name] || "", t: Number(r[c.token]), k: isIndex ? "INDEX" : "EQ" };
      // Tick size (added for Chat Trade, which puts every price on the stock's own tick). Kept only when the list has it.
      const z = c.tick >= 0 ? Number(r[c.tick]) : NaN;
      if (!isIndex && Number.isFinite(z) && z > 0) row.z = z;
      out.push(row);
    }
    return out;
  }

  /**
   * The NFO contract list (futures and options on NSE stocks and indices), reduced to what the option
   * chain needs: { s: tradingsymbol, n: underlying name, t: token, e: expiry "YYYY-MM-DD", k: strike,
   * y: "CE" | "PE" | "FUT", l: lot size }.
   */
  async derivatives() {
    const res = await this._get("other", "/instruments/NFO", { timeout: 60000 });
    if (!res.ok) throw new KiteError(`Kite answered HTTP ${res.status} for the NFO instrument list`, { status: res.status });
    const rows = parseCsv(await res.text());
    const head = rows.shift() || [];
    const col = (/** @type {string} */ name) => head.indexOf(name);
    const c = { token: col("instrument_token"), symbol: col("tradingsymbol"), name: col("name"), expiry: col("expiry"), strike: col("strike"), lot: col("lot_size"), type: col("instrument_type"), exchange: col("exchange") };
    if (c.token < 0 || c.symbol < 0 || c.type < 0) throw new KiteError("The NFO instrument list has an unexpected format");
    /** @type {OutRow[]} */ const out = [];
    for (const r of rows) {
      const y = r[c.type];
      if (y !== "CE" && y !== "PE" && y !== "FUT") continue;
      if (c.exchange >= 0 && r[c.exchange] && r[c.exchange] !== "NFO") continue;
      out.push({ s: r[c.symbol], n: r[c.name] || "", t: Number(r[c.token]), e: String(r[c.expiry] || "").slice(0, 10), k: Number(r[c.strike]) || 0, y, l: Number(r[c.lot]) || 1 });
    }
    return out;
  }
}

module.exports = { KiteClient, KiteError, Throttle, loginUrl, exchangeToken, parseCsv, API };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ oi?: number, t: string, o: number, h: number, l: number, c: number, v: number }} HistoricalRow */
/** @typedef {{ ok: boolean, status: number, json: () => Promise<any>, text: () => Promise<string>, headers?: any }} Res */
/** @typedef {{ apiKey: string, accessToken: string, fetchImpl?: (url: string, init?: any) => Promise<Res>, gaps?: { quote: number, historical: number, other: number }, governor?: Governor | null }} ConstructorArgs */
/** @typedef {NonNullable<Awaited<ReturnType<typeof parse>>>} ParseOut */
/** @typedef {NonNullable<Awaited<ReturnType<KiteClient["quotes"]>>>} QuotesOut */
/** @typedef {NonNullable<Awaited<ReturnType<KiteClient["instruments"]>>>[number]} Instrument */
/** @typedef {{ token: number | null, last: number, prevClose?: number, change: number | null, changePct: number | null, open?: number, high?: number, low?: number, volume: number | null, avgPrice: number | null, buyQty: number | null, sellQty: number | null, upperCircuit: number | null, lowerCircuit: number | null, time: string | null, oi: number | null, oiHigh: null, oiLow: null, depth: { b: number[][], a: number[][] } | null }} Out */
/** @typedef {{ keys: string[], lane: string, sent: boolean, resolve: (v: any) => void, reject: (e: any) => void }} BatchRow */
/** @typedef {{ s: string, n: string, t: number, k: string | number, z?: number, e?: string, y?: string, l?: number }} OutRow */
/** @typedef {InstanceType<typeof import("../kite-governor").KiteGovernor>} Governor */
