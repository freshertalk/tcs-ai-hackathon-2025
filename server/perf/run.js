"use strict";
// Load and latency measurements for DrishtiAI (6 Dec 2026), on the Zerodha simulator — see perf/harness.js for the safety notes.
//
//   node server/perf/run.js --label baseline --out docs/architecture/perf/baseline.json [--seconds 30] [--tabs 10] [--size 600]
//
// Scenarios: boot · API latency · live-hub fan-out · peak load (every tab streaming ticks for its page, Zerodha ticking about
// once a second per instrument, open positions) with Zerodha REST usage per bucket against Zerodha's limits · screener board.
// Figures from this machine and the simulator: they show change between builds, not what the VPS does at 9:15 with real Kite.

const fs = require("node:fs");
const path = require("node:path");
const { fork } = require("node:child_process");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { boot, pct, kiteUsage, abs } = require("./harness");

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((a) => {
      const [k, ...v] = a.trim().split(/\s+/);
      return [k, v.join(" ") || "1"];
    }),
);
const LABEL = args.label || "run";
const SECONDS = Number(args.seconds || 30);
const TABS = Number(args.tabs || 10);
const SIZE = Number(args.size || 600);
const UNIVERSE_STREAM = args.universe === "1"; // ask the server to stream the whole screener universe too (the warm tier, when built)
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

function clients() {
  const child = fork(path.join(__dirname, "clients.js"), [], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
  /** @type {any[]} */ const events = [];
  /** @type {((m: any) => void)[]} */ const waiters = [];
  child.on("message", (/** @type {any} */ m) => {
    if (m.type === "events") events.push(...m.events);
    else for (const w of waiters.splice(0)) w(m);
  });
  const next = () => new Promise((r) => waiters.push(r));
  return {
    events,
    async open(/** @type {number} */ port, /** @type {string} */ cookie, /** @type {unknown} */ streams) {
      child.send({ type: "open", port, cookie, streams });
      await next();
    },
    async close() {
      child.send({ type: "close" });
      await next();
    },
  };
}

async function main() {
  /** @type {Record<string, any>} */ const out = { label: LABEL, at: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, config: { seconds: SECONDS, tabs: TABS, size: SIZE, universeStream: UNIVERSE_STREAM } };
  const s = await boot({ size: SIZE, positions: 3 });
  out.boot = { createAppMs: Math.round(s.timings.built), listeningMs: Math.round(s.timings.listening) };
  // 6 Dec 2026 (after the rebuild): the warm start, as index.js runs it (its background screener step is left to the screener
  // section below, so the API figures compare with the baseline's)
  if (s.made.warmup && /** @type {any} */ (s.made.warmup).start) {
    const warm = /** @type {any} */ (s.made.warmup); // app.js types the option (warmup?: boolean), not the service it becomes
    warm.steps = warm.steps.filter((/** @type {any} */ x) => !x.background);
    const w0 = abs();
    const st = await warm.start();
    out.boot.warmup = { readyMs: Math.round(abs() - w0), state: st.state, partial: st.partial, steps: (warm.status().runs[0] || { steps: [] }).steps.map((/** @type {any} */ x) => ({ id: x.id, ok: x.ok, ms: x.ms, note: x.note })) };
  }
  const ready = await s.req("GET", "/api/ready");
  out.boot.readyRoute = ready.status === 404 ? "none" : ready.json;
  await wait(3000);
  const m0 = process.memoryUsage();
  out.boot.afterBoot = { rssMB: Math.round(m0.rss / 1048576), heapMB: Math.round(m0.heapUsed / 1048576) };

  // ---------------------------------------------------------------- API latency (each route 15 times, one at a time)
  const sym = s.names.slice(0, 20).join(",");
  const routes = [
    "/api/auth/status",
    "/api/admin/market/status",
    "/api/admin/market/watchlist",
    `/api/admin/market/quotes?symbols=${sym}`,
    "/api/admin/market/context",
    "/api/admin/trading/status",
    "/api/admin/trading/positions",
    "/api/admin/trading/orders",
    "/api/admin/trading/summary",
    "/api/admin/trading/journal",
    "/api/admin/health",
  ];
  out.api = {};
  for (const r of routes) {
    const times = [];
    let status = 0;
    let bytes = 0;
    for (let i = 0; i < 15; i += 1) {
      const res = await s.req("GET", r, { cookie: s.admin });
      times.push(res.ms);
      status = res.status;
      bytes = res.bytes;
    }
    out.api[r.split("?")[0]] = { status, bytes, firstMs: Math.round(times[0] * 10) / 10, rest: pct(times.slice(1)) };
  }

  // ---------------------------------------------------------------- live-hub fan-out: 20 tabs, 100 events
  {
    const c = clients();
    await c.open(
      s.port,
      s.admin,
      Array.from({ length: 20 }, (_, i) => ({ tab: i, path: "/api/admin/live" })),
    );
    await wait(800);
    const pub = new Map();
    for (let i = 0; i < 100; i += 1) {
      s.made.live.publish("system", "perf");
      pub.set(String(s.made.live.seq), abs());
      await wait(30);
    }
    await wait(800);
    await c.close();
    const lat = c.events.filter((e) => e[0] === "change" && pub.has(String(e[2]))).map((e) => e[4] - pub.get(String(e[2])));
    out.hub = { tabs: 20, events: 100, delivered: lat.length, expected: 2000, latencyMs: pct(lat) };
  }

  // ---------------------------------------------------------------- peak load
  {
    const c = clients();
    const streams = [];
    const pick = (/** @type {number} */ i) => {
      const list = [];
      for (let k = 0; k < 80; k += 1) list.push(s.names[(i * 37 + k * 7) % s.names.length]);
      return [...new Set(list)];
    };
    for (let i = 0; i < TABS; i += 1) {
      const list = pick(i);
      streams.push({ tab: i, path: `/api/admin/market/stream?symbols=${encodeURIComponent(list.join(","))}&focus=${encodeURIComponent(list[0])}${i === 0 ? "&scan=1" : ""}` });
      streams.push({ tab: i, path: "/api/admin/trading/stream" });
      streams.push({ tab: i, path: "/api/admin/live" });
    }
    if (UNIVERSE_STREAM && s.made.warmTier && s.made.warmTier.start) {
      if (s.made.flags) s.made.flags.set("warmTier", true, "perf");
      out.warmTierStart = await s.made.warmTier.start({ index: "nifty500" });
    }
    // the warm tier's own subscriber: one page watching the whole universe's deltas
    if (UNIVERSE_STREAM) streams.push({ tab: 0, path: "/api/admin/market/warm/stream" });
    await c.open(s.port, s.admin, streams);
    await wait(2500);
    const subscribed = new Set();
    for (const ws of s.feed.sockets) for (const t of ws.tokens) subscribed.add(t);
    const eld = monitorEventLoopDelay({ resolution: 10 });
    eld.enable();
    const cpu0 = process.cpuUsage();
    const t0 = Date.now();
    const w0 = abs();
    let peakRss = 0;
    let peakHeap = 0;
    const timer = setInterval(() => s.feed.pump(10), 100);
    const memT = setInterval(() => {
      const m = process.memoryUsage();
      peakRss = Math.max(peakRss, m.rss);
      peakHeap = Math.max(peakHeap, m.heapUsed);
    }, 500);
    await wait(SECONDS * 1000);
    clearInterval(timer);
    clearInterval(memT);
    const wall = abs() - w0;
    const cpu = process.cpuUsage(cpu0);
    eld.disable();
    await wait(1500);
    const t1 = Date.now();
    await c.close();
    const lat = [];
    let unmatched = 0;
    const perTab = new Map();
    for (const e of c.events) {
      if (e[0] !== "tick") continue;
      const tok = s.tokenOf.get(e[2]);
      const key = `${tok}|${Number(e[3]).toFixed(2)}`;
      const sent = s.feed.sent.get(key);
      perTab.set(e[1], (perTab.get(e[1]) || 0) + 1);
      if (sent) lat.push(e[4] - sent);
      else unmatched += 1;
    }
    const ends = c.events.filter((e) => e[0] === "__end" || e[0] === "__error").length;
    out.peak = {
      tabs: TABS,
      streamsOpen: streams.length,
      instrumentsSubscribed: subscribed.size,
      zerodhaConnections: s.feed.sockets.size,
      tickModes: Object.fromEntries(s.feed.modes),
      ticksSentByZerodha: s.feed.emitted,
      ticksDeliveredToTabs: lat.length + unmatched,
      tickLatencyMs: pct(lat),
      streamsDropped: ends,
      cpuPercentOfOneCore: Math.round(((cpu.user + cpu.system) / 1000 / wall) * 1000) / 10,
      eventLoopDelayMs: { p50: Math.round(eld.percentile(50) / 1e4) / 100, p99: Math.round(eld.percentile(99) / 1e4) / 100, max: Math.round(eld.max / 1e4) / 100 },
      peakRssMB: Math.round(peakRss / 1048576),
      peakHeapMB: Math.round(peakHeap / 1048576),
      kite: kiteUsage(s.calls, t0, t1),
      warmTier: s.made.warmTier ? s.made.warmTier.status() : null,
    };
  }

  // ---------------------------------------------------------------- screener board
  {
    const cold = await s.req("GET", "/api/admin/market/screener/board?index=nifty500", { cookie: s.admin });
    const warm = await s.req("GET", "/api/admin/market/screener/board?index=nifty500", { cookie: s.admin });
    const n50 = await s.req("GET", "/api/admin/market/screener/board?index=nifty50", { cookie: s.admin });
    out.screener = { nifty500: { status: cold.status, coldMs: Math.round(cold.ms), warmMs: Math.round(warm.ms), rows: cold.json && cold.json.rows ? cold.json.rows.length : null }, nifty50: { status: n50.status, ms: Math.round(n50.ms) } };
  }
  out.kiteWholeRun = kiteUsage(s.calls);
  // the server's own view (GET /api/admin/metrics): Zerodha budget per bucket, shared-read hit ratio, the hub, the planner
  const met = await s.req("GET", "/api/admin/metrics", { cookie: s.admin });
  if (met.status === 200 && met.json) {
    const g = (met.json.kite || [])[0] || null;
    out.serverMetrics = { cache: met.json.cache, kiteGovernor: g, live: { clients: met.json.live.clients, kept: met.json.live.kept, dropped: met.json.live.dropped || 0, replayed: met.json.live.replayed, resyncs: met.json.live.resyncs }, ticker: met.json.streams && met.json.streams.market, warmTier: met.json.warmTier, warmup: { readyMs: met.json.warmup.readyMs, state: met.json.warmup.state } };
  }
  const m1 = process.memoryUsage();
  out.end = { rssMB: Math.round(m1.rss / 1048576), heapMB: Math.round(m1.heapUsed / 1048576) };
  await s.close();

  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(args.out), JSON.stringify(out, null, 2) + "\n");
  }
  console.log(JSON.stringify({ boot: out.boot, hub: out.hub, peak: { ...out.peak, kite: undefined }, kitePeak: Object.fromEntries(Object.entries(out.peak.kite).filter(([k]) => k !== "byPath")), screener: out.screener }, null, 1));
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
