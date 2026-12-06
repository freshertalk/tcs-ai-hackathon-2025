"use strict";
// The Zerodha budget per API key (kite-governor.js, 6 Dec 2026). Small limits so the tests run in seconds; a fake fetch,
// never Zerodha.

const test = require("node:test");
const assert = require("node:assert/strict");

const { KiteGovernor, withPriority, currentPriority, bucketFor } = require("../kite-governor");
const { KiteClient } = require("../market/kite");
const { KiteBroker } = require("../trading/broker");
const { Flags, setCurrent, getCurrent } = require("../flags");
const { Metrics } = require("../metrics");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const resp = (status = 200, data = {}) => ({ ok: status < 300, status, json: async () => (status < 300 ? { status: "success", data } : { status: "error", message: `HTTP ${status}`, error_type: status === 429 ? "GeneralException" : "NetworkException" }) });
const small = { quote: { perSecond: 2, inFlight: 1 }, historical: { perSecond: 3, inFlight: 3 }, other: { perSecond: 4, inFlight: 4 }, order: { perSecond: 4, perMinute: 400, perDay: 3, inFlight: 4 } };

test("lanes: orders and protection first, then pages, then background jobs; the window never passes the limit", async () => {
  const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
  const order = [];
  const starts = [];
  const job = (name) => () => {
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
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push({ t: Date.now(), path: new URL(url).pathname });
      if (url.includes("/quote/ltp")) return resp(200, { "NSE:SBIN": { last_price: 800 } });
      if (url.includes("/quote")) return resp(200, { "NSE:SBIN": { last_price: 800, ohlc: {} } });
      return resp(200, { net: [], day: [] });
    };
    const client = new KiteClient({ apiKey: "k", accessToken: "t", fetchImpl, governor: g });
    const broker = new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl, governor: g });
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
  let sent = 0;
  const ok = () => Promise.resolve((sent += 1, resp(200)));
  await assert.rejects(g.run("other", ok, { priority: "interactive" }), (e) => e.code === "circuit_open" && e.status === 503);
  await assert.rejects(g.run("other", ok, { priority: "background" }), (e) => e.code === "circuit_open");
  assert.equal(sent, 0, "nothing was sent for those reads");
  assert.equal((await g.run("other", ok, { priority: "trade" })).status, 200, "a protection read still goes");
  // that success closed the breaker again (a working answer is proof enough)
  assert.equal(g.snapshot().breaker.state, "closed");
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
  await assert.rejects(g.run("order", ok, { write: true }), (e) => e.code === "daily_cap");
  assert.equal(g.snapshot().buckets.order.today, 3);
  // fill the quote window, then queue a background read behind it: it waits past maxWaitMs and is refused
  await g.run("quote", ok);
  await g.run("quote", ok);
  const late = g.run("quote", ok, { priority: "background" });
  const guard = g.run("quote", ok, { priority: "trade" });
  await assert.rejects(late, (e) => e.code === "busy");
  assert.equal((await guard).status, 200);
});

test("switch off: both clients go back to their own throttles, the governor sees nothing", async () => {
  const prev = getCurrent();
  setCurrent(new Flags({ docs: null, env: { FLAG_KITE_GOVERNOR: "0" } }));
  try {
    const g = new KiteGovernor({ limits: small, metrics: new Metrics() });
    const fetchImpl = async () => resp(200, { net: [], day: [] });
    const broker = new KiteBroker({ apiKey: "k", accessToken: "t", fetchImpl, governor: g, gapMs: 1 });
    await broker.positions();
    assert.equal(g.snapshot().buckets.other.sent, 0);
  } finally {
    setCurrent(prev);
  }
});
