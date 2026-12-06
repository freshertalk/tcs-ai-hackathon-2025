"use strict";
// Server metrics (6 Dec 2026, real-time rebuild): counters, gauges and timing histograms in memory, read by the owner's
// Site health page (GET /api/admin/metrics) and by perf/run.js. Nothing leaves the server and nothing is written to disk.
//
// Histograms keep the last 2,048 values per name (a reservoir), so percentiles describe recent behaviour, not the whole uptime.
// Labels are folded into the name ("kite.calls{bucket=quote}") to keep the registry a plain map.

const { monitorEventLoopDelay } = require("node:perf_hooks");

const KEEP = 2048;
const r1 = (x) => Math.round(x * 10) / 10;

function nameOf(name, labels) {
  if (!labels) return name;
  const parts = Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`);
  return parts.length ? `${name}{${parts.join(",")}}` : name;
}

function summary(values, count, sum) {
  if (!values.length) return { n: count || 0 };
  const s = [...values].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  return { n: count, recent: s.length, p50: r1(at(50)), p95: r1(at(95)), p99: r1(at(99)), max: r1(s[s.length - 1]), mean: r1(sum / Math.max(1, count)) };
}

class Metrics {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.startedAt = now();
    this.counters = new Map();
    this.gauges = new Map(); // name → number or () => number
    this.hists = new Map(); // name → { values, i, count, sum }
    this.loop = null;
  }

  inc(name, n = 1, labels) {
    const k = nameOf(name, labels);
    this.counters.set(k, (this.counters.get(k) || 0) + n);
  }

  set(name, value, labels) {
    this.gauges.set(nameOf(name, labels), value);
  }

  /** A gauge read only when the snapshot is taken. */
  gauge(name, fn, labels) {
    this.gauges.set(nameOf(name, labels), fn);
  }

  observe(name, value, labels) {
    if (!Number.isFinite(value)) return;
    const k = nameOf(name, labels);
    let h = this.hists.get(k);
    if (!h) this.hists.set(k, (h = { values: [], i: 0, count: 0, sum: 0 }));
    h.count += 1;
    h.sum += value;
    if (h.values.length < KEEP) h.values.push(value);
    else {
      h.values[h.i] = value;
      h.i = (h.i + 1) % KEEP;
    }
  }

  /** Time an async job into a histogram (ms). */
  async time(name, fn, labels) {
    const t0 = process.hrtime.bigint();
    try {
      return await fn();
    } finally {
      this.observe(name, Number(process.hrtime.bigint() - t0) / 1e6, labels);
    }
  }

  /** Event-loop delay sampling (cheap: a native timer). */
  watchLoop() {
    if (this.loop) return;
    try {
      this.loop = monitorEventLoopDelay({ resolution: 20 });
      this.loop.enable();
    } catch (_) {
      this.loop = null;
    }
  }

  hitRatio(prefix) {
    const hit = this.counters.get(`${prefix}.hit`) || 0;
    const miss = this.counters.get(`${prefix}.miss`) || 0;
    return hit + miss ? Math.round((hit / (hit + miss)) * 1000) / 10 : null;
  }

  snapshot() {
    const gauges = {};
    for (const [k, v] of this.gauges) {
      try {
        gauges[k] = typeof v === "function" ? v() : v;
      } catch (_) {
        gauges[k] = null;
      }
    }
    const hist = {};
    for (const [k, h] of this.hists) hist[k] = summary(h.values, h.count, h.sum);
    const m = process.memoryUsage();
    const loop = this.loop
      ? { p50: r1(this.loop.percentile(50) / 1e6), p99: r1(this.loop.percentile(99) / 1e6), max: r1(this.loop.max / 1e6) }
      : null;
    return {
      at: this.now(),
      uptimeSec: Math.round((this.now() - this.startedAt) / 1000),
      memory: { rssMB: Math.round(m.rss / 1048576), heapUsedMB: Math.round(m.heapUsed / 1048576), heapTotalMB: Math.round(m.heapTotal / 1048576), externalMB: Math.round(m.external / 1048576) },
      eventLoopDelayMs: loop,
      counters: Object.fromEntries(this.counters),
      gauges,
      hist,
    };
  }
}

// one registry for the process; tests may build their own
const metrics = new Metrics();

module.exports = { Metrics, metrics, nameOf };
