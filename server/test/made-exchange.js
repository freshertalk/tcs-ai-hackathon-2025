"use strict";
// A MarketService over a made-up exchange, with a clock that is moved by hand. No network.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MarketService } = require("../market/service");
const H = require("../market/nse-holidays");

const ist = (s) => Date.parse(`${s.replace(" ", "T")}+05:30`);
const HEAD = "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";
const quiet = { log() {}, warn() {}, error() {} };

/** The trading days from one date to another. */
function sessions(from, to) {
  const out = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (H.isTradingDay(d)) out.push(d);
  }
  return out;
}

/**
 * @param at          "2026-12-17 09:05:00", Indian time
 * @param instruments [[symbol, token, isIndex]]   @param futures the F&O list's rows after the heading
 * @param quote       (key, now) → Kite's quote or null   @param bars (token, interval, from, to, now) → Kite's candles
 * @returns { market, clock, docs, dir, asked, fail }: set `fail` to a function (url) → a status code to break a request
 */
function made(t, { at, instruments, quote = () => null, bars = () => [], futures = () => [], watchlist = [] }) {
  const clock = { t: ist(at) };
  const X = { clock, fail: null, asked: [] };
  const answer = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    X.asked.push(u.pathname);
    const broken = X.fail && X.fail(u);
    if (broken) return answer(broken, { status: "error", message: "Gateway error", error_type: "NetworkException" });
    if (u.pathname === "/instruments/NSE") {
      const rows = instruments.map(([s, token, index]) => `${token},1,${s},${s},0,,0,0.05,1,EQ,${index ? "INDICES" : "NSE"},NSE`);
      for (let i = 0; i < 120; i += 1) rows.push(`${5000 + i},${i},ZZFILL${i}-BE,FILLER ${i},0,,0,0.05,1,EQ,NSE,NSE`);
      return answer(200, [HEAD, ...rows].join("\n"));
    }
    if (u.pathname === "/instruments/NFO") return answer(200, [HEAD, ...futures(clock.t)].join("\n"));
    if (u.pathname === "/quote") {
      const data = {};
      for (const k of u.searchParams.getAll("i")) {
        const q = quote(k, clock.t);
        if (q) data[k] = q;
      }
      return answer(200, { status: "success", data });
    }
    const m = u.pathname.match(/^\/instruments\/historical\/(\d+)\/(\w+)$/);
    if (m) return answer(200, { status: "success", data: { candles: bars(Number(m[1]), m[2], u.searchParams.get("from"), u.searchParams.get("to"), clock.t) } });
    return answer(404, { status: "error", message: "no" });
  };
  const kept = {};
  const docs = {
    read: (k, x) => (k in kept ? structuredClone(kept[k]) : x),
    write: (k, v) => (kept[k] = structuredClone(v)),
    remove: (k) => delete kept[k],
    peek: (k, x) => (k in kept ? kept[k] : x),
  };
  const store = {
    data: { settings: { kiteApiKey: "abcd1234efgh5678", kiteApiSecretEnc: "s", kiteAccessTokenEnc: "t", kiteLoginAt: "" }, market: { watchlist, demo: false } },
    update(f) {
      f(this.data);
    },
    docs,
  };
  const login = () => (store.data.settings.kiteLoginAt = new Date(clock.t).toISOString());
  login();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-made-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const market = new MarketService({ dir, store, secrets: { encrypt: (x) => x, decrypt: (x) => x }, fetchImpl, now: () => clock.t, log: quiet, gaps: { quote: 0, historical: 0, other: 0 }, wsImpl: null, screenerIndex: "all" });
  return Object.assign(X, { market, docs, dir, login });
}

module.exports = { made, ist, sessions, quiet };
