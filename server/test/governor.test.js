"use strict";
// The Zerodha budget per API key (kite-governor.js, 6 Dec 2026). Small limits so the tests run in seconds; a fake fetch,
// never Zerodha.

const test = require("node:test");
const assert = require("node:assert/strict");

const { KiteGovernor, withPriority, shared, governorFor, currentPriority, bucketFor } = require("../kite-governor");
const { KiteClient } = require("../market/kite");
const { KiteBroker } = require("../trading/broker");
const { Flags, setCurrent, getCurrent } = require("../flags");
const { Metrics } = require("../metrics");

const sleep = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));
const resp = (status = 200, data = {}) => ({ ok: status < 300, status, json: async () => (status < 300 ? { status: "success", data } : { status: "error", message: `HTTP ${status}`, error_type: status === 429 ? "GeneralException" : "NetworkException" }) });
const small = { quote: { perSecond: 2, inFlight: 1 }, historical: { perSecond: 3, inFlight: 3 }, other: { perSecond: 4, inFlight: 4 }, order: { perSecond: 4, perMinute: 400, perDay: 3, inFlight: 4 } };

test("lanes: orders and protection first, then pages, then background jobs; the window never passes the limit", async () => {
  const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
  /**
   * @type {any[]}
   */
  const order = [];
  /**
   * @type {number[]}
   */
  const starts = [];
  const job = (/** @type {string} */ name) => () => {
    order.push(name);
    starts.push(Date.now());
    return Promise.resolve(resp());
  };
  const all = [];
  for (let i = 0; i < 6; i += 1) all.push(g.run("other", job(`bg${i}`), { priority: "background" }));
  all.push(g.run("other", job("page"), { priority: "interactive" }));
  all.push(withPriority("trade", () => g.run("other", job("guard"))));
  await Promise.all(all);
  // the first four went at once (the window was empty); then the protection read, then the page, before the rest
  assert.deepEqual(order.slice(0, 4), ["bg0", "bg1", "bg2", "bg3"]);
  assert.deepEqual(order.slice(4, 6), ["guard", "page"]);
  for (let i = 4; i < starts.length; i += 1) assert.ok(starts[i] - starts[i - 4] >= 1000, "no more than 4 starts in any second");
  assert.equal(currentPriority(), "background", "outside a lane: background");
  assert.equal(bucketFor("GET", "/quote/ltp"), "quote");
  assert.equal(bucketFor("POST", "/orders/regular"), "order");
  assert.equal(bucketFor("POST", "/margins/orders"), "other");
  assert.equal(bucketFor("GET", "/instruments/historical/256265/day"), "historical");
});

test("the market client and the broker on one API key share one budget, quotes included", async () => {
  const prev = getCurrent();
  setCurrent(new Flags({ docs: null, env: {} }));
  try {
    const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
    /**
     * @type {{ t: number; path: string; }[]}
     */
    const seen = [];
    const fetchImpl = async (/** @type {any} */ url) => {
      seen.push({ t: Date.now(), path: new URL(url).pathname });
      if (url.includes("/quote/ltp")) return resp(200, { "NSE:SBIN": { last_price: 800 } });
      if (url.includes("/quote")) return resp(200, { "NSE:SBIN": { last_price: 800, ohlc: {} } });
      return resp(200, { net: [], day: [] });
    };
    const client = new KiteClient({ apiKey: "k", accessToken: "t", fetchImpl: /** @type {any} */ (fetchImpl), governor: g });
    const broker = new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl: /** @type {any} */ (fetchImpl), governor: g });
    await Promise.all([client.quotes(["NSE:SBIN"]), broker.ltp(["NSE:SBIN"]), client.quotes(["NSE:SBIN"]), broker.ltp(["NSE:SBIN"])]);
    const q = seen.filter((x) => x.path.startsWith("/quote")).map((x) => x.t);
    assert.equal(q.length, 4);
    for (let i = 2; i < q.length; i += 1) assert.ok(q[i] - q[i - 2] >= 1000, "both clients together: at most 2 quote calls a second");
    assert.equal(g.snapshot().buckets.quote.sent, 4);
  } finally {
    setCurrent(prev);
  }
});

test("HTTP 429 pauses the bucket and repeats a READ; a WRITE is never repeated", async () => {
  const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
  let n = 0;
  const t0 = Date.now();
  const r = await g.run("other", () => Promise.resolve(++n === 1 ? resp(429) : resp(200)), { priority: "interactive" });
  assert.equal(r.status, 200);
  assert.equal(n, 2);
  assert.ok(Date.now() - t0 >= 950, "waited the pause before asking again");
  let w = 0;
  const wr = await g.run("order", () => Promise.resolve((w += 1, resp(429))), { write: true });
  assert.equal(wr.status, 429);
  assert.equal(w, 1, "an order is never sent twice by the governor");
  const s = g.snapshot().buckets;
  assert.equal(s.other.r429, 1);
  assert.equal(s.order.r429, 1);
});

test("circuit breaker: after failures in a row, page and background reads fail at once; orders and protection still go; it heals", async () => {
  const g = new KiteGovernor({ limits: small, metrics: new Metrics(), breaker: { failures: 3, openMs: 300 } });
  const boom = () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }));
  for (let i = 0; i < 3; i += 1) await assert.rejects(g.run("other", boom, { priority: "background" }));
  assert.equal(g.snapshot().breaker.state, "open");
  assert.equal(g.silent(), true, "said as: Zerodha is not answering");
  let sent = 0;
  const ok = () => Promise.resolve((sent += 1, resp(200)));
  await assert.rejects(g.run("other", ok, { priority: "interactive" }), (/** @type {Error & { code?: string, status?: number }} */ e) => e.code === "circuit_open" && e.status === 503);
  await assert.rejects(g.run("other", ok, { priority: "background" }), (/** @type {Error & { code?: string }} */ e) => e.code === "circuit_open");
  assert.equal(sent, 0, "nothing was sent for those reads");
  assert.equal((await g.run("other", ok, { priority: "trade" })).status, 200, "a protection read still goes");
  // that success closed the breaker again (a working answer is proof enough)
  assert.equal(g.snapshot().breaker.state, "closed");
  assert.equal(g.silent(), false);
  for (let i = 0; i < 3; i += 1) await assert.rejects(g.run("other", boom, { priority: "background" }));
  assert.equal((await g.run("order", ok, { write: true })).status, 200, "an order always goes");
  await sleep(320);
  assert.equal((await g.run("other", ok, { priority: "background" })).status, 200, "after the pause a read tries again and heals it");
  assert.equal(g.snapshot().breaker.state, "closed");
});

test("Zerodha's daily order cap; a background job that waited too long is skipped, a protection job never is", async () => {
  const g = new KiteGovernor({ limits: small, metrics: new Metrics(), maxWaitMs: 150 });
  const ok = () => Promise.resolve(resp(200));
  for (let i = 0; i < 3; i += 1) await g.run("order", ok, { write: true });
  await assert.rejects(g.run("order", ok, { write: true }), (/** @type {Error & { code?: string }} */ e) => e.code === "daily_cap");
  assert.equal(g.snapshot().buckets.order.today, 3);
  // fill the quote window, then queue a background read behind it: it waits past maxWaitMs and is refused
  await g.run("quote", ok);
  await g.run("quote", ok);
  const late = g.run("quote", ok, { priority: "background" });
  const guard = g.run("quote", ok, { priority: "trade" });
  await assert.rejects(late, (/** @type {Error & { code?: string }} */ e) => e.code === "busy");
  assert.equal((await guard).status, 200);
});

test("switch off: both clients go back to their own throttles, the governor sees nothing", async () => {
  const prev = getCurrent();
  setCurrent(new Flags({ docs: null, env: { FLAG_KITE_GOVERNOR: "0" } }));
  try {
    const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
    const fetchImpl = async () => resp(200, { net: [], day: [] });
    const broker = new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl: /** @type {any} */ (fetchImpl), governor: g, gapMs: 1 });
    await broker.positions();
    assert.equal(g.snapshot().buckets.other.sent, 0);
  } finally {
    setCurrent(prev);
  }
});

/* 28 Dec 2026: opening a stock on the Desk asked for its prices one by one, a second apart, and behind background jobs */

const withFlags = async (/** @type {(...args: any[]) => any} */ fn) => {
  const prev = getCurrent();
  setCurrent(new Flags({ docs: null, env: {} }));
  try {
    await fn();
  } finally {
    setCurrent(prev);
  }
};
const slow = { quote: { perSecond: 1, inFlight: 1 }, historical: { perSecond: 1, inFlight: 1 }, other: small.other, order: small.order };
const keysOf = (/** @type {any} */ url) => new URL(url).searchParams.getAll("i");
const quoteFetch = (/** @type {any[]} */ seen, refuse = (/** @type {unknown[]} */ ..._args) => false) => async (/** @type {any} */ url) => {
  const keys = keysOf(url);
  seen.push(keys);
  if (refuse(keys)) return resp(400);
  return resp(200, Object.fromEntries(keys.map((k, i) => [k, { last_price: 100 + i, ohlc: {} }])));
};

test("prices that wait for the same turn go in one request, and each caller gets only its own", () =>
  withFlags(async () => {
    /**
     * @type {string | any[]}
     */
    const seen = [];
    const client = new KiteClient(/** @type {any} */ ({ apiKey: "m", accessToken: "t", fetchImpl: quoteFetch(seen), governor: new KiteGovernor({ limits: slow, metrics: new Metrics() }) }));
    const t0 = Date.now();
    const out = await Promise.all(["A", "B", "C", "D", "B"].map((s) => client.quotes([`NSE:${s}`])));
    assert.ok(Date.now() - t0 < 2000, "five callers no longer take five seconds");
    assert.equal(seen.length, 2, "the first left at once; the four that waited went together");
    assert.deepEqual(seen[1], ["NSE:B", "NSE:C", "NSE:D"], "an instrument is asked once");
    assert.deepEqual(out.map((o) => Object.keys(o)), [["NSE:A"], ["NSE:B"], ["NSE:C"], ["NSE:D"], ["NSE:B"]]);
    assert.notEqual(out[1]["NSE:B"], out[4]["NSE:B"], "nobody shares an object somebody else may change");
  }));

test("a long background list never rides with the protection logic's price, and no request passes 500 instruments", () =>
  withFlags(async () => {
    /**
     * @type {any[]}
     */
    const seen = [];
    const client = new KiteClient(/** @type {any} */ ({ apiKey: "m2", accessToken: "t", fetchImpl: quoteFetch(seen), governor: new KiteGovernor({ limits: slow, metrics: new Metrics() }) }));
    const list = (/** @type {string} */ p, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => `NSE:${p}${i}`);
    await Promise.all([client.quotes(["NSE:FIRST"]), client.quotes(list("X", 450)), client.quotes(list("Y", 80)), withPriority("trade", () => client.quotes(["NSE:GUARD"]))]);
    assert.equal(seen[1][0], "NSE:GUARD", "protection goes first");
    assert.equal(seen[1].length, 81, "with the short list, not the long one");
    assert.equal(seen[2].length, 450);
    assert.ok(seen.every((k) => k.length <= 500));
  }));

test("a request Zerodha refuses because of one caller's instrument does not fail the others", () =>
  withFlags(async () => {
    /**
     * @type {never[]}
     */
    const seen = [];
    const fast = { ...slow, quote: { perSecond: 4, inFlight: 1 } };
    const client = new KiteClient(/** @type {any} */ ({ apiKey: "m3", accessToken: "t", fetchImpl: quoteFetch(seen, /** @type {any} */ ((/** @type {string | string[]} */ k) => k.includes("NSE:BAD"))), governor: new KiteGovernor({ limits: fast, metrics: new Metrics() }) }));
    const [first, bad, good] = await Promise.allSettled([client.quotes(["NSE:A"]), client.quotes(["NSE:BAD"]), client.quotes(["NSE:GOOD"])]);
    assert.equal(first.status, "fulfilled");
    assert.equal(bad.status, "rejected");
    assert.equal(good.status, "fulfilled");
    assert.ok(good.value["NSE:GOOD"]);
  }));

test("a price already on its way in another request is not reported as skipped when its own place in the queue is given up", () =>
  withFlags(async () => {
    /**
     * @type {string | any[]}
     */
    const seen = [];
    /**
     * @type {any[]}
     */
    const jobs = /** @type {any} */ ([]);
    const governor = { run: (/** @type {any} */ bucket, /** @type {any} */ send) => new Promise((resolve, reject) => jobs.push({ send, resolve, reject })) };
    const client = new KiteClient(/** @type {any} */ ({ apiKey: "m9", accessToken: "t", fetchImpl: quoteFetch(seen), governor }));
    const both = [client.quotes(["NSE:A"]), client.quotes(["NSE:B"])];
    const answer = await jobs[0].send(); // the first request carries both
    jobs[1].reject(new Error("busy"));
    await new Promise((r) => setImmediate(r));
    jobs[0].resolve(answer);
    assert.deepEqual((await Promise.all(both)).map((o) => Object.keys(o)), [["NSE:A"], ["NSE:B"]]);
    assert.equal(seen.length, 1);
  }));

test("the same candles are fetched once, and a page that wants them lifts the request over other background work", () =>
  withFlags(async () => {
    /**
     * @type {unknown}
     */
    /** @type {any[]} */ const seen = [];
    const fetchImpl = async (/** @type {any} */ url) => {
      seen.push(new URL(url).pathname.split("/")[3]);
      return resp(200, { candles: [["2026-12-07T09:15:00+0530", 1, 2, 1, 2, 5]] });
    };
    const client = new KiteClient({ apiKey: "h", accessToken: "t", fetchImpl: /** @type {any} */ (fetchImpl), governor: governorFor("h-test", /** @type {any} */ ({ limits: { ...slow, historical: { perSecond: 2, inFlight: 1 } }, metrics: new Metrics() })) });
    const from = new Date(1765000000000);
    const to = new Date(1765080000000);
    const ask = (/** @type {number} */ token) => client.historical(token, "5minute", from, to);
    const jobs = [ask(1), ask(2), ask(3), ask(4)]; // all in the background lane
    const page = await withPriority("interactive", () => ask(4));
    assert.deepEqual(seen, ["1", "4"], "the page's candles came before the background's second and third");
    const rows = await Promise.all(jobs);
    assert.equal(seen.length, 4, "asked five times, fetched four");
    /** @type {any} */ (page)[0].c = 99;
    assert.equal(rows[3][0].c, 2, "each caller has its own copy");
  }));

test("shared work: a caller in a better lane lifts what the work asks from then on; one in a worse lane changes nothing", async () => {
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const lanes = [];
  /** @type {((v?: any) => void) | null | undefined} */ let go;
  const gate = new Promise((r) => (go = r));
  const work = shared(async () => {
    lanes.push(currentPriority());
    await gate;
    await shared(async () => lanes.push(currentPriority())).promise; // nested work follows
    return 7;
  });
  work.join();
  assert.equal(await Promise.race([work.promise, sleep(5)]), undefined);
  withPriority("interactive", () => work.join());
  /** @type {(v?: any) => void} */ (/** @type {unknown} */ (go))();
  assert.equal(await work.promise, 7);
  assert.deepEqual(lanes, ["background", "interactive"]);
  assert.equal(currentPriority(), "background");
});
