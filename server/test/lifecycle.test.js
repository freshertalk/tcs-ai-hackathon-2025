"use strict";
// Staying up (server/lifecycle.js): a crash is written down and the process leaves; a burst of
// unhandled rejections does too, a single one does not; a stop closes the server, its streams and
// the database within a deadline; a blocked event loop is noticed. Nothing here really exits.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { EventEmitter } = require("node:events");

const { stats, installCrashHandlers, makeShutdown, watchStalls, stallCause, lastCrash, pm2Facts } = require("../lifecycle");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-life-"));
const wait = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));

test("an uncaught exception is written down, the database flushed, and the process exits with 1", async () => {
  const proc = new EventEmitter();
  const file = path.join(tmp(), "last-crash.json");
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const exits = [];
  let flushed = false;
  installCrashHandlers(/** @type {any} */ ({ proc, log: quiet, exit: (/** @type {any} */ c) => exits.push(c), crashFile: file, beforeExit: async () => (flushed = true) }));
  proc.emit("uncaughtException", new Error("boom in a handler"));
  proc.emit("uncaughtException", new Error("a second one while leaving")); // ignored: already leaving
  await wait(20);
  assert.deepEqual(exits, [1]);
  assert.equal(flushed, true);
  const c = lastCrash(file);
  assert.equal(c.kind, "uncaughtException");
  assert.equal(c.message, "boom in a handler");
  assert.match(c.stack, /boom in a handler/);
});

test("a flush that hangs cannot keep a crashed process alive", async () => {
  const proc = new EventEmitter();
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const exits = [];
  installCrashHandlers(/** @type {any} */ ({ proc, log: quiet, exit: (/** @type {any} */ c) => exits.push(c), beforeExit: () => new Promise(() => {}), flushMs: 30 }));
  proc.emit("uncaughtException", new Error("x"));
  await wait(80);
  assert.deepEqual(exits, [1]);
});

test("one unhandled rejection is logged and counted, not fatal; a burst exits", async () => {
  const proc = new EventEmitter();
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const exits = [];
  const before = stats.rejections.count;
  installCrashHandlers(/** @type {any} */ ({ proc, log: quiet, exit: (/** @type {any} */ c) => exits.push(c), burst: 3, burstMs: 1000 }));
  proc.emit("unhandledRejection", new Error("forgot a catch"));
  await wait(10);
  assert.deepEqual(exits, []);
  assert.equal(stats.rejections.count, before + 1);
  assert.match(surely(stats.rejections.last).message, /forgot a catch/);
  for (let i = 0; i < 3; i += 1) proc.emit("unhandledRejection", new Error(`again ${i}`));
  await wait(1600);
  assert.deepEqual(exits, [1], "more than 3 within a second: leave and let pm2 restart");
});

test("a stop closes the server — a live stream included — runs the closers, and exits with 0", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/stream") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: hello\ndata: {}\n\n"); // never ends by itself
      return;
    }
    res.end("ok");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", /** @type {() => void} */ (r)));
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  await new Promise((resolve) => {
    http.get(`http://127.0.0.1:${port}/stream`, (res) => res.once("data", resolve));
  });
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const exits = [];
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const closed = [];
  const shutdown = makeShutdown(/** @type {any} */ ({ server, closers: [async () => closed.push("db")], log: quiet, exit: (/** @type {any} */ c) => exits.push(c), graceMs: 50, deadlineMs: 3000 }));
  const p = shutdown("SIGTERM");
  assert.equal(shutdown("SIGTERM"), p, "a second signal waits for the same close");
  await p;
  assert.deepEqual(closed, ["db"]);
  assert.deepEqual(exits, [0]);
  assert.equal(server.listening, false);
});

test("a closer that never finishes cannot hold a restart: the deadline exits with 1", async () => {
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const exits = [];
  const shutdown = makeShutdown(/** @type {any} */ ({ server: null, closers: [() => new Promise(() => {})], log: quiet, exit: (/** @type {any} */ c) => exits.push(c), deadlineMs: 60 }));
  shutdown("SIGTERM");
  await wait(120);
  assert.deepEqual(exits, [1]);
});

test("a blocked event loop is noticed and kept for the health check", async () => {
  const before = stats.stalls.count;
  /**
   * @type {any[]}
   */
  const said = [];
  stats.stalls.maxMs = 0;
  const stop = watchStalls(/** @type {any} */ ({ everyMs: 20, warnMs: 100, log: { log() {}, error: (/** @type {any} */ m) => said.push(m) }, during: () => "bench" }));
  await wait(40);
  const until = Date.now() + 250;
  while (Date.now() < until) {
    /* hold the loop, as a huge synchronous job would */
  }
  await wait(60);
  stop();
  assert.ok(stats.stalls.count > before);
  assert.ok(stats.stalls.maxMs >= 100);
  assert.match(said[0], /blocked for \d+\.\d s while bench ran/);
  assert.equal(stats.stalls.maxIn, "bench");
});

test("31 Dec 2026: a stall says what it was made of: memory clearing, or a machine busy with something else", async () => {
  let at = 0;
  let used = 0;
  /** @type {((v?: any) => void) | null | undefined} */ let tell = null;
  class Observer {
    /**
     * @param {(arg0: { getEntries: () => any; }) => any} fn
     */
    constructor(fn) {
      tell = (/** @type {any} */ entries) => fn({ getEntries: () => entries });
    }
    observe() {}
    disconnect() {}
  }
  const c = stallCause({ perf: { now: () => at }, cpu: () => ({ user: used * 1000, system: 0 }), Observer });
  const beat = (/** @type {number} */ ms, /** @type {number} */ cpuMs) => ((at += ms), (used += cpuMs), c.mark());
  // it worked all the while, and 0.9 s of the 2 s went to clearing memory; one clearing half inside counts for its half
  /** @type {(v?: any) => void} */ (/** @type {unknown} */ (tell))([{ startTime: 500, duration: 800 }, { startTime: 1900, duration: 200 }, { startTime: 100, duration: 5 }]);
  assert.equal(c.made(beat(2000, 1950)), "0.9 s of it clearing memory");
  // it was given 0.3 s of processor time in 2 s
  /** @type {(v?: any) => void} */ (/** @type {unknown} */ (tell))([]);
  assert.match(c.made(beat(2000, 300)), /^0\.1 s of it clearing memory; only 0\.3 s of processor time in 2\.0 s: the machine was busy with something else$/);
  // its own long work: nothing to add, the function that held it is the answer
  assert.equal(c.made(beat(2000, 2000)), "");
  assert.equal(c.made(null), "");
  // in the log line, with the real clock: held by its own work
  /**
   * @type {unknown[]}
   */
  const said = /** @type {any} */ ([]);
  const stop = watchStalls(/** @type {any} */ ({ everyMs: 20, warnMs: 100, log: { error: (/** @type {unknown} */ m) => said.push(m) }, cause: { mark: () => 1, made: () => "why", stop: () => said.push("stopped") } }));
  await wait(40);
  const until = Date.now() + 200;
  while (Date.now() < until) {
    /* hold the loop */
  }
  await wait(60);
  stop();
  assert.match(/** @type {string} */ (said[0]), /blocked for \d+\.\d s \(why\)$/);
  assert.equal(said[said.length - 1], "stopped");
  const real = stallCause();
  real.mark();
  assert.equal(typeof real.made(real.mark()), "string");
  real.stop();
});

test("pm2's facts come from its environment; none outside pm2", () => {
  assert.equal(pm2Facts({}), null);
  assert.deepEqual(pm2Facts({ pm_id: "0", name: "vinaytiwari", restart_time: "3" }), { id: "0", name: "vinaytiwari", restarts: 3 });
});

test("a restart does not wait for the live streams: they end at once, a request in flight still finishes", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/live") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      return res.write("data: 1\n\n");
    }
    return setTimeout(() => res.end("done"), 250);
  });
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const left = [];
  const shutdown = makeShutdown(/** @type {any} */ ({ server, log: { log() {}, error() {} }, exit: (/** @type {any} */ c) => left.push(c), graceMs: 3000, deadlineMs: 8000 }));
  await new Promise((r) => server.listen(0, "127.0.0.1", /** @type {() => void} */ (r)));
  const { port } = /** @type {import("node:net").AddressInfo} */ (server.address());
  const agent = new http.Agent({ keepAlive: true });
  const get = (/** @type {string} */ url) => new Promise((resolve, reject) => http.get({ port, host: "127.0.0.1", path: url, agent }, (res) => { let t = ""; res.on("data", (d) => { t += d; if (url === "/live") resolve({ res }); }); res.on("end", () => resolve(t)); }).on("error", reject));
  await get("/live");
  const order = get("/order");
  await new Promise((r) => setTimeout(r, 60));
  const from = Date.now();
  await shutdown("SIGINT");
  assert.ok(Date.now() - from < 1500, `took ${Date.now() - from} ms`);
  assert.equal(await order, "done");
  assert.deepEqual(left, [0]);
  agent.destroy();
});
