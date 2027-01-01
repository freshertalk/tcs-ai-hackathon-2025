"use strict";
// Zerodha's answer reaches the one who asked (1 January 2027): a refusal for asking too fast, a request that hangs, a read that began
// before a bar ended, a price that comes late. Each of these failed before. No network.

const test = require("node:test");
const assert = require("node:assert/strict");
const { KiteClient } = require("../market/kite");
const { KiteGovernor, governorFor, withPriority } = require("../kite-governor");
const { Flags, getCurrent, setCurrent } = require("../flags");
const S = require("../market/scan");
const { made, ist } = require("./made-exchange");

/** @typedef {any} Any */

// the governor's own timers never keep a process alive: this one does, while the tests run
const awake = setInterval(() => undefined, 1000);
test.after(() => clearInterval(awake));

const withFlags = async (/** @type {() => Promise<void>} */ fn) => {
  const prev = getCurrent();
  setCurrent(new Flags({ docs: null, env: {} }));
  try {
    await fn();
  } finally {
    setCurrent(prev);
  }
};
const resp = (/** @type {number} */ status, /** @type {Any} */ data) => ({ ok: status < 300, status, json: async () => (status < 300 ? { status: "success", data } : { status: "error", message: "Too many requests", error_type: "NetworkException" }), text: async () => "" });
const price = (/** @type {number} */ x) => ({ instrument_token: 1, last_price: x, ohlc: { open: x, high: x, low: x, close: x - 1 } });

test("a quote refused for asking too fast is asked again, for everyone in it: no empty answer", () =>
  withFlags(async () => {
    let n = 0;
    const fetchImpl = async (/** @type {Any} */ url) => {
      n += 1;
      return n === 1 ? resp(429, null) : resp(200, Object.fromEntries(new URL(url).searchParams.getAll("i").map((k) => [k, price(100)])));
    };
    const client = new KiteClient(/** @type {Any} */ ({ apiKey: "late1", accessToken: "t", fetchImpl, governor: new KiteGovernor(/** @type {Any} */ ({ key: "late1" })) }));
    const [a, b] = await Promise.all([withPriority("trade", () => client.quotes(["NSE:A"])), withPriority("interactive", () => client.quotes(["NSE:B"]))]);
    assert.equal(a["NSE:A"].last, 100);
    assert.equal(b["NSE:B"].last, 100);
    assert.ok(n >= 2);
  }));

test("an exit's price does not wait for a page's request of the same stock that hangs", () =>
  withFlags(async () => {
    const X = /** @type {Any} */ (made({ after() {} }, { at: "2026-12-17 10:00:00", instruments: [["INFY", 408065]], quote: () => price(100) }));
    const m = X.market;
    m.gaps = undefined; // the real limits, one quote a second, as live
    const inner = m.fetch;
    /** @type {(e: Error) => void} */ let fail = () => undefined;
    let quotes = 0;
    m.fetch = (/** @type {Any} */ u, /** @type {Any} */ i) => {
      if (new URL(u).pathname !== "/quote") return inner(u, i);
      quotes += 1;
      return quotes === 1 ? new Promise((_, rej) => (fail = rej)) : inner(u, i);
    };
    await m.instruments();
    const page = withPriority("interactive", () => m.quotes(["INFY"])).catch(() => "failed");
    await new Promise((r) => setTimeout(r, 30));
    const r = await withPriority("trade", () => m.quotes(["INFY"]));
    assert.equal(r.quotes.INFY.last, 100);
    assert.equal(quotes, 2);
    fail(new Error("timeout"));
    await page;
  }));

test("a page that joins a background read waits from then on, not from when the background asked", () =>
  withFlags(async () => {
    let t = 1e12;
    /** @type {Any[]} */ const held = [];
    const client = new KiteClient(/** @type {Any} */ ({ apiKey: "late2", accessToken: "t", governor: governorFor("late2", /** @type {Any} */ ({ now: () => t })), fetchImpl: () => new Promise((r) => held.push(r)) }));
    const from = new Date(1.7e12);
    const to = new Date(1.7e12 + 1e6);
    const back = (/** @type {number} */ i) => withPriority("background", () => client.historical(i, "5minute", from, to)).catch(() => null);
    for (let i = 0; i < 3; i += 1) back(i);
    back(99);
    t += 29500;
    const page = withPriority("interactive", () => client.historical(99, "5minute", from, to));
    t += 1000;
    const ok = resp(200, { candles: [["2026-12-17T10:00:00+0530", 1, 1, 1, 1, 1]] });
    const go = () => held.splice(0).forEach((r) => r(ok));
    go();
    const beat = setInterval(go, 10);
    try {
      assert.equal((await page).length, 1);
    } finally {
      clearInterval(beat);
    }
  }));

test("candles asked for after a bar has closed are not those of a read begun before it closed", async () => {
  const iso = (/** @type {number} */ ms) => `${new Date(ms + 19800000).toISOString().slice(0, 19)}+0530`;
  const bars = (/** @type {Any} */ _t, /** @type {Any} */ _i, /** @type {Any} */ _f, /** @type {Any} */ _to, /** @type {number} */ now) => {
    const out = [];
    for (let t = ist("2026-12-17 09:15:00"); t <= now; t += 300000) out.push([iso(t), 100, 101, 100, 101, Math.round((Math.min(now, t + 300000) - t) / 1000)]);
    return out;
  };
  const X = /** @type {Any} */ (made({ after() {} }, { at: "2026-12-17 10:04:58", instruments: [["INFY", 408065]], bars }));
  const m = X.market;
  await m.instruments();
  m._client = null;
  const inner = m.fetch;
  /** @type {() => void} */ let open = () => undefined;
  const gate = new Promise((r) => (open = () => r(null)));
  let n = 0;
  m.fetch = async (/** @type {Any} */ u, /** @type {Any} */ i) => {
    const r = await inner(u, i);
    n += /historical/.test(String(u)) ? 1 : 0;
    if (/historical/.test(String(u)) && n === 1) await gate;
    return r;
  };
  const first = m.candles("INFY", "5minute", { days: 1 });
  await new Promise((r) => setTimeout(r, 20));
  X.clock.t = ist("2026-12-17 10:05:04");
  const second = m.candles("INFY", "5minute", { days: 1 });
  open();
  await first;
  const rows = (await second).candles;
  assert.match(rows[rows.length - 1].t, /T10:05/);
  assert.equal(rows[rows.length - 2].v, 300);
});

test("the scanner: a price asked for before the bar changed does not bring the old bar back", () => {
  const at = (/** @type {string} */ hms) => ist(`2026-12-17 ${hms}`);
  const st = /** @type {Any} */ (S.newState("X", 1));
  const bars = [];
  for (let t = at("09:15:00"); t <= at("10:05:00"); t += 300000) bars.push({ t, o: 100, h: 101, l: 99, c: 100, v: 1000 });
  S.addTick(st, /** @type {Any} */ ({ last: 100, volume: 9000, at: at("10:04:30") }), at("10:04:30"));
  S.seed(st, /** @type {Any} */ (bars), at("10:05:01"), at("10:05:00"));
  S.addTick(st, /** @type {Any} */ ({ last: 100.5, volume: 9500, at: at("10:04:58") }), at("10:05:02"));
  S.addTick(st, /** @type {Any} */ ({ last: 100.6, volume: 9900, at: at("10:05:06") }), at("10:05:06"));
  const times = [...st.bars, st.forming].map((b) => b.t);
  assert.equal(new Set(times).size, times.length);
  assert.equal(st.forming.t, at("10:05:00"));
  assert.ok(st.forming.v >= 1000, String(st.forming.v));
});
