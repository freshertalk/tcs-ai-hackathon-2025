"use strict";
// One budget per Zerodha API key (6 Dec 2026, real-time rebuild). It lives outside market/ on purpose: that folder must never
// name an order endpoint (test/trading.test.js), and this file counts Zerodha's order budget — it never sends anything itself.
//
// Zerodha's limits belong to the API KEY, not to a client object (kite.trade/docs/connect/v3/exceptions, read 6 Dec 2026):
// quote 1 request/s · historical candles 3/s · order placement 10/s, 400/min, 5,000/day · every other endpoint 10/s; a call over
// the limit is answered HTTP 429. Before this file the market client (market/kite.js) and the broker (trading/broker.js) kept
// separate queues on the same key, so together they could pass the limit, and the broker's price lookups (/quote/ltp) skipped the
// 1/s quote budget. Every queue was also first-come: a page someone is looking at waited behind a nightly history download.
//
// The governor:
//   · keeps every bucket of every key under Zerodha's limit (a sliding one-second window, a small margin under the figure);
//   · serves three lanes in order: "trade" (orders and the protection logic's reads), "interactive" (a request from a page),
//     "background" (scheduled jobs). The lane comes from AsyncLocalStorage: withPriority("trade", fn) around a loop, or the
//     request middleware for pages. Orders are always "trade";
//   · on HTTP 429 pauses that bucket (1 s, doubling to 10 s) and asks a read once or twice more; a write is never repeated;
//   · bounds the wait like the old Throttle did: at most `maxQueue` waiting, and a job that waited `maxWaitMs` is refused "busy";
//   · a circuit breaker per key: after 5 network failures or 5xx answers in a row, background and page READS fail at once for
//     15 s (doubling to 60 s) instead of piling up; orders and the protection logic's reads ALWAYS go through.
// It never changes a request and never sends one on its own. The old throttles stay in place for when the switch is off
// (flags.js "kiteGovernor").

const { AsyncLocalStorage } = require("node:async_hooks");
const { metrics: processMetrics } = require("./metrics");

const PRIORITIES = ["trade", "interactive", "background"];
const als = new AsyncLocalStorage();

/**
 * Run fn in a lane; every Zerodha call made inside it (however deep, across awaits) uses that lane.
 * @param extra - { display: true } marks a plain page view (a GET): only such a read may be served a stored answer
 *               (trading/readcache.js). Anything that changes something, or decides on an order, reads fresh.
 */
/**
 * @template T
 * @param {string} priority
 * @param {() => T} fn
 * @param {{ display?: boolean }} [extra]
 * @returns {T}
 */
function withPriority(priority, fn, extra = {}) {
  return als.run({ priority: PRIORITIES.includes(priority) ? priority : "background", display: extra.display === true }, fn);
}
/**
 * The best lane of a store and of everything that started it (see shared()).
 * @param {Store} [store]
 */
function laneOf(store) {
  let best = "background";
  for (let s = store; s; s = s.up) if (PRIORITIES.indexOf(s.priority) < PRIORITIES.indexOf(best)) best = s.priority;
  return best;
}
function currentPriority() {
  return laneOf(als.getStore());
}
/**
 * One piece of work that several callers may wait for (28 Dec 2026). A page used to wait at the BACKGROUND's speed whenever it
 * asked for something a background job had already begun. `join()` lifts the work, and what it has waiting at Zerodha, to the
 * lane of whoever joins it. Every caller gets the same promise.
 */
function shared(/** @type {() => Promise<unknown>} */ fn) {
  const up = als.getStore();
  const store = { priority: laneOf(up), display: Boolean(up && up.display), up };
  const promise = als.run(store, fn);
  return {
    promise,
    join() {
      const lane = currentPriority();
      if (PRIORITIES.indexOf(lane) < PRIORITIES.indexOf(laneOf(store))) {
        store.priority = lane;
        for (const g of registry.values()) g.lift(store, lane);
      }
      return promise;
    },
  };
}
function currentDisplay() {
  const s = als.getStore();
  return Boolean(s && s.display);
}

/** @type {Record<string, { perSecond: number, inFlight: number, tradeExtra?: number, perMinute?: number, perDay?: number }>} */ const LIMITS = {
  // 30 Dec 2026: one more may be on its way for the "trade" lane: a hung page quote held up an exit's own quote for 15 seconds
  quote: { perSecond: 1, inFlight: 1, tradeExtra: 1 },
  historical: { perSecond: 3, inFlight: 3 },
  other: { perSecond: 10, inFlight: 5 },
  order: { perSecond: 10, perMinute: 400, perDay: 5000, inFlight: 5 },
};
const MARGIN_MS = 60; // a little under the limit: clocks and networks are not exact
const IST = 19800000;

class GovernorError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code, /** @type {number} */ status = 503) {
    super(message);
    this.name = "GovernorError";
    this.code = code;
    this.status = status;
    this.busy = code === "busy";
    this.type = code === "circuit_open" ? "NetworkException" : "GeneralException";
  }
}

const isNetwork = (/** @type {(Error & { code?: string, cause?: { code?: string } }) | null} */ err) => {
  if (!err) return false;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  const c = err.code || (err.cause && err.cause.code);
  return /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR/.test(String(c || "")) || err.name === "TypeError";
};

class KiteGovernor {
  constructor(/** @type {ConstructorArgs} */ { key = "", now = () => Date.now(), metrics = processMetrics, limits = LIMITS, maxQueue = 200, maxWaitMs = 30000, breaker = {} } = {}) {
    this.key = key;
    this.now = now;
    this.metrics = metrics;
    this.maxQueue = maxQueue;
    this.maxWaitMs = maxWaitMs;
    /** @type {Record<string, Bucket>} */ this.buckets = {};
    for (const [name, lim] of Object.entries(limits)) {
      this.buckets[name] = { name, lim, sent: [], minute: [], window: [], day: "", dayCount: 0, inFlight: 0, queues: { trade: [], interactive: [], background: [] }, pausedUntil: 0, coolMs: 0, timer: null, stats: { sent: 0, r429: 0, refused: 0, failed: 0 } };
    }
    const bk = { failures: 5, openMs: 15000, maxOpenMs: 60000, ...breaker };
    this.breaker = { state: "closed", fails: 0, openUntil: 0, openMs: bk.openMs, baseOpenMs: bk.openMs, maxOpenMs: bk.maxOpenMs, threshold: bk.failures, opens: 0, failFast: 0 };
  }

  /**
   * Run `fn` — which makes ONE request to Zerodha and resolves with the fetch Response — inside the bucket's budget.
   * @param write  an order or other change: never retried here, never stopped by the breaker
   * @param drop   () → true when the job is no longer needed (another request already carries its answer): it leaves the queue
   *               without using any budget and resolves to undefined
   * @template T
   * @param {string} bucket
   * @param {() => Promise<T>} fn
   * @param {{ priority?: string | null, write?: boolean, drop?: (() => boolean) | null }} [opts]
   * @returns {Promise<T>}
   */
  run(bucket, fn, opts = {}) {
    const { priority, write = false, drop = null } = opts;
    const b = this.buckets[bucket] || this.buckets.other;
    let lane = priority || currentPriority();
    if (b.name === "order") lane = "trade";
    if (!PRIORITIES.includes(lane)) lane = "background";
    if (!write && lane !== "trade" && !this._breakerAllows()) {
      this.breaker.failFast += 1;
      this._count("kite.circuit_fail_fast", b.name);
      const secs = Math.max(1, Math.ceil((this.breaker.openUntil - this.now()) / 1000));
      return Promise.reject(new GovernorError(`Zerodha is not answering; reads are paused for ${secs} s so requests do not pile up (orders and the protection logic still go through).`, "circuit_open", 503));
    }
    const waiting = b.queues.trade.length + b.queues.interactive.length + b.queues.background.length;
    if (waiting >= this.maxQueue && lane !== "trade") {
      b.stats.refused += 1;
      this._count("kite.refused", b.name);
      return Promise.reject(new GovernorError("Zerodha is answering slowly and too many requests are waiting; this one is skipped (it is asked again on the next round).", "busy", 503));
    }
    return new Promise((resolve, reject) => {
      b.queues[lane].push({ fn, resolve, reject, at: this.now(), lane, write, tries: 0, drop, store: priority ? null : als.getStore() });
      this._pump(b);
    });
  }

  /** Move what this piece of work has waiting into a better lane (behind what already waits there). */
  lift(/** @type {Store} */ store, /** @type {string} */ lane) {
    const within = (/** @type {Store} */ s) => {
      for (let x = /** @type {Store | undefined} */ (s); x; x = x.up) if (x === store) return true;
      return false;
    };
    for (const b of Object.values(this.buckets)) {
      let moved = false;
      for (const from of PRIORITIES.slice(PRIORITIES.indexOf(lane) + 1)) {
        const stay = [];
        for (const job of b.queues[from]) {
          if (job.store && within(job.store)) {
            job.lane = lane;
            job.at = this.now(); // its wait starts anew: a page that joined a background read was told it had "waited too long" after a second (1 Jan 2027)
            b.queues[lane].push(job);
            moved = true;
          } else stay.push(job);
        }
        b.queues[from] = stay;
      }
      if (moved) this._pump(b);
    }
  }

  _peek(/** @type {Bucket} */ b) {
    for (const p of PRIORITIES) if (b.queues[p].length) return b.queues[p][0];
    return null;
  }

  _shift(/** @type {Bucket} */ b) {
    for (const p of PRIORITIES) if (b.queues[p].length) return b.queues[p].shift();
    return null;
  }

  _nextSlot(/** @type {Bucket} */ b, /** @type {number} */ t) {
    let at = Math.max(t, b.pausedUntil);
    if (b.sent.length >= b.lim.perSecond) at = Math.max(at, b.sent[b.sent.length - b.lim.perSecond] + 1000 + MARGIN_MS);
    if (b.lim.perMinute && b.minute.length >= b.lim.perMinute) at = Math.max(at, b.minute[b.minute.length - b.lim.perMinute] + 60000 + MARGIN_MS);
    return at;
  }

  _pump(/** @type {Bucket} */ b) {
    if (b.timer) {
      clearTimeout(b.timer);
      b.timer = null;
    }
    for (;;) {
      const job = this._peek(b);
      if (!job) return;
      if (job.drop && job.drop()) {
        this._shift(b);
        job.resolve(undefined);
        continue;
      }
      if (b.inFlight >= b.lim.inFlight + (job.lane === "trade" ? b.lim.tradeExtra || 0 : 0)) return; // a finishing call pumps again
      const t = this.now();
      if (t - job.at > this.maxWaitMs && job.lane !== "trade") {
        this._shift(b);
        b.stats.refused += 1;
        this._count("kite.refused", b.name);
        job.reject(new GovernorError("This request waited too long for its turn with Zerodha and was skipped.", "busy", 503));
        continue;
      }
      if (b.lim.perDay) {
        const day = new Date(t + IST).toISOString().slice(0, 10);
        if (b.day !== day) {
          b.day = day;
          b.dayCount = 0;
        }
        if (b.dayCount >= b.lim.perDay) {
          this._shift(b);
          job.reject(new GovernorError(`Zerodha's limit of ${b.lim.perDay.toLocaleString("en-IN")} orders a day has been reached; no more orders can be sent today.`, "daily_cap", 429));
          continue;
        }
      }
      const at = this._nextSlot(b, t);
      if (at > t) {
        b.timer = setTimeout(() => this._pump(b), at - t);
        return;
      }
      this._shift(b);
      this._start(b, job, t);
    }
  }

  _start(/** @type {Bucket} */ b, /** @type {PeekOut} */ job, /** @type {number} */ t) {
    b.sent.push(t);
    if (b.sent.length > b.lim.perSecond) b.sent.shift();
    if (b.lim.perMinute) {
      b.minute.push(t);
      while (b.minute.length && t - b.minute[0] > 60000) b.minute.shift();
    }
    if (b.lim.perDay) b.dayCount += 1;
    b.window.push(t);
    while (b.window.length && t - b.window[0] > 60000) b.window.shift();
    b.inFlight += 1;
    b.stats.sent += 1;
    this._count("kite.calls", b.name, job.lane);
    if (this.metrics) this.metrics.observe("kite.wait_ms", t - job.at, { bucket: b.name, lane: job.lane });
    let p;
    try {
      p = Promise.resolve(job.fn());
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      (res) => {
        b.inFlight -= 1;
        const status = res && typeof res.status === "number" ? res.status : 200;
        if (status === 429) {
          b.stats.r429 += 1;
          this._count("kite.429", b.name);
          this._cool(b);
          if (!job.write && job.tries < 2) {
            job.tries += 1;
            b.queues[job.lane].unshift(job); // first in its lane once the pause ends
            this._pump(b);
            return;
          }
        } else b.coolMs = 0;
        if (status >= 500) this._fail();
        else this._ok();
        job.resolve(res);
        this._pump(b);
      },
      (err) => {
        b.inFlight -= 1;
        b.stats.failed += 1;
        if (isNetwork(err)) this._fail();
        job.reject(err);
        this._pump(b);
      },
    );
  }

  _cool(/** @type {Bucket} */ b) {
    b.coolMs = Math.min(10000, b.coolMs ? b.coolMs * 2 : 1000);
    b.pausedUntil = this.now() + b.coolMs;
  }

  _breakerAllows() {
    const br = this.breaker;
    if (br.state === "closed" || br.state === "half") return true;
    if (this.now() >= br.openUntil) {
      br.state = "half"; // let requests try again; the first answer decides
      return true;
    }
    return false;
  }

  /** Zerodha has failed several times in a row and has not answered since (the breaker is open, or trying again). */
  silent() {
    return this.breaker.state !== "closed";
  }

  _ok() {
    const br = this.breaker;
    br.fails = 0;
    if (br.state !== "closed") {
      br.state = "closed";
      br.openMs = br.baseOpenMs;
    }
  }

  _fail() {
    const br = this.breaker;
    br.fails += 1;
    if (br.state === "half") {
      br.openMs = Math.min(br.maxOpenMs, br.openMs * 2);
      this._open();
    } else if (br.state === "closed" && br.fails >= br.threshold) this._open();
  }

  _open() {
    const br = this.breaker;
    br.state = "open";
    br.openUntil = this.now() + br.openMs;
    br.opens += 1;
    this._count("kite.circuit_open", "all");
  }

  /** @param {string} name @param {string} bucket @param {string} [lane] */
  _count(name, bucket, lane) {
    if (this.metrics) this.metrics.inc(name, 1, lane ? { bucket, lane } : { bucket });
  }

  /** For Site health and perf/run.js. */
  snapshot() {
    const t = this.now();
    /** @type {Record<string, BucketView>} */ const buckets = {};
    for (const b of Object.values(this.buckets)) {
      const lastMinute = b.window.filter((/** @type {number} */ x) => t - x <= 60000).length;
      const lastSecond = b.window.filter((/** @type {number} */ x) => t - x <= 1000).length;
      buckets[b.name] = {
        limitPerSecond: b.lim.perSecond,
        ...(b.lim.perMinute ? { limitPerMinute: b.lim.perMinute, limitPerDay: b.lim.perDay, today: b.dayCount } : {}),
        lastSecond,
        lastMinute,
        usePercent: Math.round((lastMinute / 60 / b.lim.perSecond) * 1000) / 10,
        waiting: { trade: b.queues.trade.length, interactive: b.queues.interactive.length, background: b.queues.background.length },
        inFlight: b.inFlight,
        pausedMs: Math.max(0, b.pausedUntil - t),
        ...b.stats,
      };
    }
    const br = this.breaker;
    return { key: this.key ? `${String(this.key).slice(0, 4)}…` : "", buckets, breaker: { state: br.state === "open" && t >= br.openUntil ? "half" : br.state, failuresInARow: br.fails, opens: br.opens, failFast: br.failFast, openForMs: br.state === "open" ? Math.max(0, br.openUntil - t) : 0 } };
  }
}

/** @type {Map<string, KiteGovernor>} */ const registry = new Map();
/** The one governor of an API key, made on first use. */
function governorFor(/** @type {string} */ key, /** @type {Record<string, never>} */ opts = {}) {
  const k = String(key || "");
  if (!registry.has(k)) registry.set(k, new KiteGovernor({ key: k, ...opts }));
  return registry.get(k);
}
const governors = () => [...registry.values()];

/** Which bucket a request to Zerodha belongs to. */
function bucketFor(/** @type {string} */ method, /** @type {string} */ p) {
  if (/^\/quote/.test(p)) return "quote";
  if (/^\/instruments\/historical\//.test(p)) return "historical";
  if (String(method).toUpperCase() !== "GET" && /^\/orders/.test(p)) return "order";
  return "other";
}

module.exports = { KiteGovernor, governorFor, governors, withPriority, shared, currentPriority, currentDisplay, bucketFor, LIMITS, PRIORITIES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./metrics").Metrics>} Metrics */
/** @typedef {{ priority: string, display: boolean, up?: Store }} Store */
/** @typedef {{ perSecond: number, perMinute?: number, perDay?: number, inFlight: number, tradeExtra?: number }} Budget */
/** @typedef {{ key?: string, now?: () => number, metrics?: Metrics, limits?: Record<string, Budget>, maxQueue?: number, maxWaitMs?: number, breaker?: { failures?: number, openMs?: number } }} ConstructorArgs */
/** @typedef {{ name: string, lim: Budget, sent: number[], minute: number[], window: number[], day: string, dayCount: number, inFlight: number, queues: Record<string, Job[]>, pausedUntil: number, coolMs: number, timer: NodeJS.Timeout | null, stats: Stats }} Bucket */
/** @typedef {{ fn: () => Promise<any>, resolve: Function, reject: Function, at: number, lane: string, write: boolean, tries: number, drop: (() => boolean) | null, store?: Store | null }} Job */
/** @typedef {{ sent: number, r429: number, refused: number, failed: number }} Stats */
/** @typedef {NonNullable<ReturnType<KiteGovernor["_peek"]>>} PeekOut */
/** @typedef {{ limitPerSecond: number, lastSecond: number, lastMinute: number, usePercent: number, waiting: { trade: number, interactive: number, background: number }, inFlight: number, pausedMs: number, sent: number, r429: number, refused: number, failed: number, limitPerMinute?: number, limitPerDay?: number, today?: number }} BucketView */
/** @typedef {NonNullable<ReturnType<typeof shared>>} SharedOut */
