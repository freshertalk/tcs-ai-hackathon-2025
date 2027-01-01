"use strict";
// A MarketService over a made-up exchange, with a clock that is moved by hand. No network.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MarketService } = require("../market/service");
const H = require("../market/nse-holidays");

const ist = (/** @type {string} */ s) => Date.parse(`${s.replace(" ", "T")}+05:30`);
const HEAD = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
const quiet = { log() {}, warn() {}, error() {} };

/**
 * The trading days from one date to another.
 * @param {string} from
 * @param {string} to
 */
function sessions(from, to) {
  const out = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (H.isTradingDay(d)) out.push(d);
  }
  return out;
}

/**
 * @param at "2026-12-17 09:05:00", Indian time
 * @param instruments [[symbol, token, isIndex]]
 * @param futures the F&O list's rows after the heading
 * @param quote (key, now) → Kite's quote or null
 * @param bars (token, interval, from, to, now) → Kite's candles
 * @returns market, clock, docs, dir, asked and fail: set `fail` to a function (url) → a status code to break a request
 * @param {any} t
 */
function made(t, /** @type {any} */ { at, instruments, quote = () => null, bars = () => [], futures = () => [], watchlist = [] }) {
  const clock = { t: ist(at) };
  const X = { clock, fail: /** @type {((u: URL) => number | null | undefined | false) | null} */ (null), asked: /** @type {any[]} */ ([]) };
  const answer = (/** @type {number} */ status, /** @type {string} */ body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
  const fetchImpl = async (/** @type {any} */ url) => {
    const u = new URL(url);
    X.asked.push(u.pathname);
    const broken = X.fail && X.fail(u);
    if (broken) return answer(broken, /** @type {any} */ ({ status: "error", message: "Gateway error", error_type: "NetworkException" }));
    if (u.pathname === "/instruments/NSE") {
      const rows = instruments.map((/** @type {any} */ [s, token, index]) => `${token},1,${s},${s},0,,0,0.05,1,EQ,${index ? "INDICES" : "NSE"},NSE`);
      for (let i = 0; i < 120; i += 1) rows.push(`${5000 + i},${i},ZZFILL${i}-BE,FILLER ${i},0,,0,0.05,1,EQ,NSE,NSE`);
      return answer(200, [HEAD, ...rows].join("\n"));
    }
    if (u.pathname === "/instruments/NFO") return answer(200, [HEAD, ...futures(clock.t)].join("\n"));
    if (u.pathname === "/quote") {
      /** @type {Record<string, any>} */ const data = {};
      for (const k of u.searchParams.getAll("i")) {
        const q = quote(k, clock.t);
        if (q) data[k] = q;
      }
      return answer(200, /** @type {any} */ ({ status: "success", data }));
    }
    const m = u.pathname.match(/^\/instruments\/historical\/(\d+)\/(\w+)$/);
    if (m) return answer(200, /** @type {any} */ ({ status: "success", data: { candles: bars(Number(m[1]), m[2], u.searchParams.get("from"), u.searchParams.get("to"), clock.t) } }));
    return answer(404, /** @type {any} */ ({ status: "error", message: "no" }));
  };
  /** @type {Record<string, any>} */ const kept = {};
  const docs = {
    read: (/** @type {string} */ k, /** @type {any} */ x) => (k in kept ? structuredClone(kept[k]) : x),
    write: (/** @type {string | number} */ k, /** @type {any} */ v) => (kept[k] = structuredClone(v)),
    remove: (/** @type {string | number} */ k) => delete kept[k],
    peek: (/** @type {string} */ k, /** @type {any} */ x) => (k in kept ? kept[k] : x),
  };
  const store = {
    data: { settings: { kiteApiKey: "abcd1234efgh5678", kiteApiSecretEnc: "s", kiteAccessTokenEnc: "t", kiteLoginAt: "" }, market: { watchlist, demo: false } },
    /**
     * @param {any} f
     */
    update(f) {
      f(this.data);
    },
    docs,
  };
  const login = () => (store.data.settings.kiteLoginAt = new Date(clock.t).toISOString());
  login();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-made-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const market = new MarketService({ dir, store: /** @type {any} */ (store), secrets: { encrypt: (x) => x, decrypt: (x) => x }, fetchImpl, now: () => clock.t, log: quiet, gaps: { quote: 0, historical: 0, other: 0 }, wsImpl: null, screenerIndex: "all" });
  return Object.assign(X, { market, docs: /** @type {any} */ (docs), dir, login });
}

module.exports = { made, ist, sessions, quiet };
