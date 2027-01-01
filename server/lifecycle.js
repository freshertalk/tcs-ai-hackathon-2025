"use strict";
// Staying up: what the server process does when something goes wrong, and how it leaves.
//
// Three layers keep the site running (README → "Staying up"):
//   1. this file, inside the process — a crash is logged, written down (data/last-crash.json, shown
//      by the site health check after the restart) and the process exits at once, so pm2 starts a
//      clean one instead of letting it limp on in an unknown state; a stop or restart (SIGTERM /
//      SIGINT) closes the HTTP server and the database properly, with a hard deadline so a stuck
//      connection can never hold a restart up; a blocked event loop is noticed and logged.
//   2. pm2 (deploy/ecosystem.config.cjs) — restarts the process when it exits or grows too big,
//      backing off if it keeps failing; started again by systemd when the machine reboots.
//   3. the watchdog (deploy/watchdog.sh, every minute) — restarts the app when it is up but no
//      longer answers (a hang pm2 cannot see), and revives it if pm2 gave up on it.
//
// Decisions:
//   - uncaughtException: always fatal. Node's own advice: the process state is unknown afterwards.
//   - unhandledRejection: logged and counted, not fatal on its own (a forgotten .catch on a network
//     call is not worth dropping every open page and the live price stream). A burst — more than 20
//     in a minute — means something is badly wrong, so the process exits and pm2 restarts it.
// Nothing here starts work on its own except the stall timer, which is unref'd.

const fs = require("node:fs");
const path = require("node:path");
const { performance, PerformanceObserver } = require("node:perf_hooks");

/** @type {Stats} */ const stats = {
  startedAt: new Date().toISOString(),
  rejections: { count: 0, last: null },
  stalls: { count: 0, maxMs: 0, maxAt: null, date: "" },
  shuttingDown: false,
};

const { istDate } = require("./figures");
const msgOf = (/** @type {Error} */ err) => (err && err.stack ? String(err.stack) : String(err));

/** Write the crash down so the next process can show it (best effort, synchronous). */
function recordCrash(/** @type {string | null} */ file, /** @type {Error} */ err, /** @type {string} */ kind = "uncaughtException") {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), kind, message: String((err && err.message) || err).slice(0, 500), stack: msgOf(err).slice(0, 2000), pid: process.pid }, null, 2));
  } catch (_) {
    /* the log line is the record then */
  }
}

/** The last crash written down, or null. */
function lastCrash(/** @type {string} */ file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return null;
  }
}

/**
 * Install the crash handlers.
 * @param opts - { log, exit, crashFile, beforeExit: async () => {} (best-effort flush, at most flushMs),
 *               flushMs = 1500, burst = 20 rejections in burstMs = 60000 }
 * @returns uninstall()
 */
function installCrashHandlers(/** @type {InstallCrashHandlersArgs} */ { log = console, exit = (c) => process.exit(c), crashFile = null, beforeExit = null, flushMs = 1500, burst = 20, burstMs = 60000, proc = process } = {}) {
  let dying = false;
  /** @type {number[]} */ const recent = [];
  const die = (/** @type {Error} */ err, /** @type {string} */ kind) => {
    if (dying) return;
    dying = true;
    log.error(`[lifecycle] ${kind} — the process exits now and pm2 starts a clean one:\n${msgOf(err)}`);
    recordCrash(crashFile, err, kind);
    const done = () => exit(1);
    const t = setTimeout(done, flushMs);
    if (t.unref) t.unref();
    if (typeof beforeExit === "function") {
      Promise.resolve()
        .then(beforeExit)
        .catch(() => {})
        .finally(() => {
          clearTimeout(t);
          done();
        });
    }
  };
  const onException = (/** @type {Error} */ err) => die(err, "uncaughtException");
  const onRejection = (/** @type {Error} */ reason) => {
    const now = Date.now();
    stats.rejections.count += 1;
    stats.rejections.last = { at: new Date(now).toISOString(), message: String((reason && reason.message) || reason).slice(0, 300) };
    log.error(`[lifecycle] unhandled promise rejection (logged, not fatal):\n${msgOf(reason)}`);
    recent.push(now);
    while (recent.length && now - recent[0] > burstMs) recent.shift();
    if (recent.length > burst) die(reason, `unhandledRejection burst (${recent.length} in ${Math.round(burstMs / 1000)} s)`);
  };
  proc.on("uncaughtException", onException);
  proc.on("unhandledRejection", onRejection);
  return () => {
    proc.removeListener("uncaughtException", onException);
    proc.removeListener("unhandledRejection", onRejection);
  };
}

/**
 * Write down how this process is leaving — the signal, its memory and how long it ran — so the next one can tell a
 * restart for memory (pm2's max_memory_restart sends SIGINT) from a deploy (best effort, synchronous).
 */
function recordStop(/** @type {string | null} */ file, /** @type {string} */ signal, /** @type {Pick<NodeJS.Process, "memoryUsage" | "uptime" | "pid">} */ proc = process) {
  if (!file) return;
  try {
    const m = proc.memoryUsage();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), signal: String(signal), rssMB: Math.round(m.rss / 1048576), heapMB: Math.round(m.heapUsed / 1048576), upS: Math.round(proc.uptime()), pid: proc.pid }, null, 2));
  } catch (_) {
    /* nothing to do: it is only a note */
  }
}

/** The last stop written down, or null. */
function lastStop(/** @type {string} */ file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (_) {
    return null;
  }
}

/**
 * Was this stop asked for while memory was fine (a deploy, a restart by hand), and made at or after `since` (ms)? The memory governor
 * (memory.js) and pm2's limit send the same signals, so both the heap and the resident size must be below the governor's "tight" 72%.
 * It must also be the stop of the very process that was running at `since`: a job lost to memory in one process must not be excused by a
 * deploy of the next one.
 */
function plainStop(/** @type {Stopped | null} */ stop, /** @type {unknown} */ since = 0, /** @type {{ limitMB?: number, heapLimitMB?: number }} */ { limitMB = memoryLimitMB() || 1024, heapLimitMB = require("node:v8").getHeapStatistics().heap_size_limit / 1048576 } = {}) {
  const at = stop && stop.at ? Date.parse(stop.at) : NaN;
  const fits = (/** @type {unknown} */ used, /** @type {number} */ limit) => Number.isFinite(used) && /** @type {number} */ (used) < limit * 0.72;
  const born = at - Number(stop && stop.upS) * 1000; // when that process started (whole seconds, so 2 s of room below)
  return Number.isFinite(at) && at >= /** @type {number} */ (since) && born <= /** @type {number} */ (since) + 2000 && /SIGINT|SIGTERM|shutdown/.test(String(/** @type {Stopped} */ (stop).signal)) && fits(/** @type {Stopped} */ (stop).rssMB, limitMB) && fits(/** @type {Stopped} */ (stop).heapMB, heapLimitMB);
}

/** pm2's memory limit for this app in MB (pm2 passes max_memory_restart in bytes), or null when not run by pm2 with one. */
function memoryLimitMB(/** @type {Partial<Record<string, string>>} */ env = process.env) {
  const n = Number(env.max_memory_restart);
  return Number.isFinite(n) && n > 0 ? Math.round(n / 1048576) : null;
}

/**
 * Leave properly: stop accepting connections, end the live streams at once (they never end by themselves and the browser
 * opens them again), let requests in flight finish within a grace, run the closers (the database), then exit. A hard deadline makes sure
 * a restart never hangs on a stuck connection (pm2's kill_timeout is a little longer).
 * @param opts - { server, closers: [async fn], log, exit, graceMs = 3000, deadlineMs = 8000, stopFile }
 * @returns a function (signal) → Promise
 */
function makeShutdown(/** @type {MakeShutdownArgs} */ { server = null, closers = [], log = console, exit = (c) => process.exit(c), graceMs = 3000, deadlineMs = 8000, stopFile = null } = {}) {
  /** @type {Promise<unknown> | null} */ let closing = null;
  // 29 Dec 2026: every deploy waited the whole grace for the live streams, and nginx answered 502 meanwhile
  /** @type {Set<Answering>} */ const open = new Set();
  if (server && typeof server.on === "function")
    server.on("request", (req, res) => {
      open.add(res);
      res.once("close", () => open.delete(res));
    });
  const endStreams = () => {
    for (const res of open) if (res.headersSent && /event-stream/.test(String(res.getHeader("content-type") || /** @type {{ _header?: string }} */ (/** @type {unknown} */ (res))._header || ""))) res.end();
  };
  return (signal = "shutdown") => {
    if (closing) return closing;
    stats.shuttingDown = true;
    recordStop(stopFile, signal);
    log.log(`[lifecycle] ${signal}: closing — new connections refused, requests in flight finishing…`);
    const hard = setTimeout(() => {
      log.error(`[lifecycle] still closing after ${deadlineMs / 1000} s: leaving anyway`);
      exit(1);
    }, deadlineMs);
    if (hard.unref) hard.unref();
    closing = (async () => {
      if (server) {
        /** @type {Promise<void>} */
        const closed = new Promise((resolve) => server.close(() => resolve()));
        const tidy = () => {
          endStreams();
          if (typeof server.closeIdleConnections === "function") server.closeIdleConnections(); // a kept-alive line whose answer is done
        };
        tidy();
        const sweep = setInterval(tidy, 100);
        // whatever is still open after the grace is cut
        const cut = setTimeout(() => {
          if (typeof server.closeAllConnections === "function") server.closeAllConnections();
        }, graceMs);
        if (cut.unref) cut.unref();
        await closed;
        clearTimeout(cut);
        clearInterval(sweep);
      }
      for (const fn of closers) {
        try {
          await fn();
        } catch (err) {
          log.error(`[lifecycle] while closing: ${err && err.message ? err.message : err}`);
        }
      }
      clearTimeout(hard);
      log.log("[lifecycle] closed cleanly");
      exit(0);
    })();
    return closing;
  };
}

/**
 * What a stall was made of (31 Dec 2026). Two stalls after the scanner had been cut into slices named functions that take a few
 * milliseconds: they only happened to run when the whole process stood still. So each stall also says how much of it went to
 * clearing memory, and how much processor time the process was given at all; when that is little, something else on the
 * machine had the processor.
 * Returns { mark (), made (lateMs) → words, stop () }
 */
function stallCause(/** @type {{ perf?: { now: () => number }, cpu?: () => { user: number, system: number }, Observer?: ObserverType }} */ { perf = performance, cpu = () => process.cpuUsage(), Observer = /** @type {ObserverType} */ (/** @type {unknown} */ (PerformanceObserver)) } = {}) {
  /** @type {{ from: number, ms: number }[]} */ let cleared = []; // [{ from, ms }] the long memory clearings of the last minute
  /** @type {InstanceType<ObserverType> | null} */ let watch = null;
  try {
    watch = new Observer((list) => {
      for (const e of list.getEntries()) if (e.duration >= 20) cleared.push({ from: e.startTime, ms: e.duration });
      if (cleared.length > 200) cleared = cleared.slice(-100);
    });
    /** @type {InstanceType<ObserverType>} */ (watch).observe({ entryTypes: ["gc"] });
  } catch (_) {
    watch = null; // a Node without it: the processor time alone is said
  }
  let last = { at: perf.now(), cpu: cpu() };
  /** @type {{ from: number, to: number, cpuMs: number } | null} */ let span = null;
  return {
    /** Call at every beat: remembers the time and the processor time since the one before. */
    mark() {
      const now = { at: perf.now(), cpu: cpu() };
      span = { from: last.at, to: now.at, cpuMs: (now.cpu.user - last.cpu.user + now.cpu.system - last.cpu.system) / 1000 };
      last = now;
      return span;
    },
    made(/** @type {{ from: number, to: number, cpuMs: number } | null} */ s) {
      if (!s) return "";
      const gc = cleared.reduce((a, c) => a + Math.max(0, Math.min(s.to, c.from + c.ms) - Math.max(s.from, c.from)), 0);
      const whole = s.to - s.from;
      /** @type {string[]} */ const say = [];
      if (gc >= 100) say.push(`${(gc / 1000).toFixed(1)} s of it clearing memory`);
      if (whole > 0 && s.cpuMs < whole * 0.6) say.push(`only ${(s.cpuMs / 1000).toFixed(1)} s of processor time in ${(whole / 1000).toFixed(1)} s: the machine was busy with something else`);
      return say.join("; ");
    },
    stop() {
      if (watch) watch.disconnect();
    },
  };
}

/**
 * Notice a blocked event loop: a timer that should fire every `everyMs` arriving much later means
 * something held the loop (a huge synchronous job). Logged, and kept for the health check; a true
 * hang is the watchdog's job.
 * @param namer  stall-watch.js: names the function that held the loop. Its word arrives just after the stall, so the line is
 *               written one beat later.
 * @returns stop()
 */
function watchStalls(/** @type {WatchStallsArgs} */ { everyMs = 500, warnMs = 1500, log = console, now = () => Date.now(), during = () => "", namer = null, cause = null } = {}) {
  let expected = now() + everyMs;
  /** @type {{ late: number, job: string, span: Span | null } | null} */ let held = null; // the stall just seen, waiting for its name
  const say = () => {
    const by = namer ? namer.take() : "";
    const { late, job, span } = /** @type {NonNullable<typeof held>} */ (held);
    const made = cause ? cause.made(span) : "";
    held = null;
    if (by && late >= stats.stalls.maxMs) stats.stalls.maxIn = job ? `${job}, ${by}` : by;
    log.error(`[lifecycle] the event loop was blocked for ${(late / 1000).toFixed(1)} s${job ? ` while ${job} ran` : ""}${by ? `, held by ${by}` : ""}${made ? ` (${made})` : ""}`);
    if (made && late >= stats.stalls.maxMs) stats.stalls.maxMade = made;
  };
  const t = setInterval(() => {
    const at = now();
    const late = at - expected;
    expected = at + everyMs;
    const span = cause ? cause.mark() : null;
    if (namer) namer.beat();
    if (held) say();
    if (late < warnMs) return;
    const day = istDate(at);
    if (stats.stalls.date !== day) Object.assign(stats.stalls, { count: 0, maxMs: 0, maxAt: null, maxIn: "", maxMade: "", date: day });
    stats.stalls.count += 1;
    let job = ""; // the background job that was running (30 Dec 2026): without it nobody could say what to mend
    try {
      job = String(during() || "");
    } catch (_) {
      job = "";
    }
    if (late > stats.stalls.maxMs) Object.assign(stats.stalls, { maxMs: late, maxAt: new Date(at).toISOString(), maxIn: job, maxMade: "" });
    held = { late, job, span };
    if (!namer && !cause) say();
  }, everyMs);
  if (t.unref) t.unref();
  return () => {
    clearInterval(t);
    if (cause) cause.stop();
  };
}

/** pm2's process facts, when pm2 runs this process (it passes them in the environment). */
function pm2Facts(/** @type {Partial<Record<string, string>>} */ env = process.env) {
  if (env.pm_id === undefined) return null;
  const n = Number(env.restart_time);
  return { id: env.pm_id, name: env.name || null, restarts: Number.isFinite(n) ? n : null };
}

module.exports = { stats, installCrashHandlers, makeShutdown, watchStalls, stallCause, lastCrash, pm2Facts, recordStop, lastStop, plainStop, memoryLimitMB };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./stall-watch").NameStallsOut} NameStallsOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("node:events").EventEmitter} EventEmitter */
/** @typedef {import("node:http").Server} Server */
/** @typedef {{ log?: Log, exit?: (c: number) => number, crashFile?: string | null, beforeExit?: (() => Promise<boolean>) | null, flushMs?: number, burst?: number, burstMs?: number, proc?: EventEmitter }} InstallCrashHandlersArgs */
/** @typedef {{ server?: Server | null, closers?: (() => Promise<number>)[], log?: Log, exit?: (c: number) => number, graceMs?: number, deadlineMs?: number, stopFile?: string | null }} MakeShutdownArgs */
/** @typedef {{ everyMs?: number, warnMs?: number, log?: Log, now?: () => number, during?: () => string, namer?: NameStallsOut | null, cause?: { mark: () => Span | null, made: (s: Span | null) => string, stop: () => void } | null }} WatchStallsArgs */
/** @typedef {{ startedAt: string, rejections: { count: number, last: { at: string, message: string } | null }, stalls: Stalls, shuttingDown: boolean }} Stats */
/** @typedef {{ count: number, maxMs: number, maxAt: string | null, date: string, maxIn?: string, maxMade?: string }} Stalls */
/** @typedef {{ from: number, to: number, cpuMs: number }} Span the time and processor time between two beats */
/** @typedef {{ at?: string, signal?: string, rssMB?: number, heapMB?: number, upS?: number }} Stopped what recordStop wrote down */
/** @typedef {import("node:http").ServerResponse} Answering */
/** @typedef {new (seen: (list: { getEntries: () => { startTime: number, duration: number }[] }) => void) => { observe: (o: { entryTypes: string[] }) => void, disconnect: () => void }} ObserverType */
