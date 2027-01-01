"use strict";
// Heavy work in a process of its own, beside the web server (30 December 2026). Used by the nightly bench (bench-job.js) and the
// evening learners (learn-job.js).
//
//   WHY    Node does one thing at a time: a calculation of four seconds inside the server is four seconds in which no page and no
//          price moves. Here the server only hands the data over, piece by piece; the work has its own memory and a lower priority.
//   HOW    server → the process: JSON lines on its standard input, one piece at a time, waiting whenever the pipe is full.
//          Process → server: messages over the IPC channel ({ k: "log" }, the job's own kinds, then "done" or "failed").
//   ENDS   A process that runs out of memory, hangs or cannot start is an error of that run only. When the server stops, it stops.

const { spawn } = require("child_process");
const { deadline } = require("./heal");
const COSTS = require("./market/costs");

const pause = () => new Promise((r) => setImmediate(r));

/**
 * In the server: run `file` beside it.
 * @param file    a script that calls serve()        @param parts  an (async) iterator of the messages to hand over
 * @param on - { kind: (message) → void } for the job's own messages      @param label  "the bench": names it in errors
 * @returns {Promise<any>} what the work returned (its own JSON)
 */
async function runBeside(/** @type {{ file: string, parts: Iterable<unknown> | AsyncIterable<unknown>, on?: On, log?: Log, label?: string, heapMB?: number, maxMs?: number }} */ { file, parts, on = {}, log = console, label = "the job", heapMB = 1536, maxMs = 15 * 60000 }) {
  const slip = COSTS.slipSource(); // the costs there are the costs here (30 Dec 2026)
  const p = spawn(process.execPath, [`--max-old-space-size=${heapMB}`, file], { stdio: ["pipe", "ignore", "pipe", "ipc"], windowsHide: true, env: { ...process.env, DESK_SLIP_PCT: slip.measured ? String(slip.pct) : "", DESK_SPREADS: JSON.stringify(COSTS.spreadBook()) } });
  let said = "";
  let over = false;
  /** @type {import("stream").Readable} */ (p.stderr).on("data", (x) => (said = (said + x).slice(-2000)));
  /** @type {import("stream").Writable} */ (p.stdin).on("error", () => {}); // it ended while it was being written to: "close" below says so
  const done = new Promise((resolve, reject) => {
    p.on("message", (/** @type {Msg} */ m) => {
      try {
        if (m.k === "log") log[m.level === "error" ? "error" : "log"](m.text);
        else if (m.k === "failed") reject(new Error(m.message));
        else if (m.k === "done") resolve(m.v);
        else if (Object.hasOwn(on, m.k)) on[m.k](m);
      } catch (err) {
        reject(err);
      }
    });
    p.on("error", reject);
    p.on("close", (code, signal) => {
      over = true;
      const line = said.split("\n").find((l) => /FATAL|Error/.test(l)) || said.trim().split("\n").pop() || "";
      reject(new Error(`${label}'s own process ended early (${signal || `code ${code}`})${line ? `: ${line.trim().slice(0, 160)}` : ""}`));
    });
  });
  const feed = async () => {
    for await (const m of parts) {
      if (over) return;
      const to = /** @type {import("stream").Writable} */ (p.stdin);
      if (!to.write(`${JSON.stringify(m)}\n`)) await Promise.race([new Promise((r) => to.once("drain", r)), done]);
      await pause(); // whoever waits goes first
    }
    /** @type {import("stream").Writable} */ (p.stdin).end();
  };
  try {
    const [, v] = await deadline(Promise.all([feed(), done]), maxMs, label);
    return v;
  } finally {
    if (!over) p.kill("SIGKILL"); // it has said all it had to say, or it hangs
  }
}

/** In the process: `work(messages, send, log)` gets what the server hands over; what it returns goes back. */
function serve(/** @type {Work} */ work) {
  if (process.env.DESK_SLIP_PCT) COSTS.useSlip(Number(process.env.DESK_SLIP_PCT));
  try {
    if (process.env.DESK_SPREADS) COSTS.useSpreads(JSON.parse(process.env.DESK_SPREADS)); // each stock's own spread, as in the server
  } catch (_) {
    /* unreadable: every stock is costed alike, as before */
  }
  try {
    require("os").setPriority(10); // the desk comes first
  } catch (_) {
    /* not allowed here: it runs at the usual priority */
  }
  let ending = false;
  process.on("disconnect", () => process.exit(ending ? 0 : 1)); // the server is gone: nobody waits for this any more
  const send = (/** @type {unknown} */ m) => process.connected && /** @type {NonNullable<typeof process.send>} */ (process.send)(m);
  const finish = (/** @type {unknown} */ m) => {
    ending = true;
    if (process.connected) /** @type {NonNullable<typeof process.send>} */ (process.send)(m, () => process.disconnect());
  };
  const log = { log: (/** @type {string} */ text) => send({ k: "log", level: "log", text }), error: (/** @type {string} */ text) => send({ k: "log", level: "error", text }) };
  async function* messages() {
    for await (const line of require("readline").createInterface({ input: process.stdin, crlfDelay: Infinity })) if (line) yield JSON.parse(line);
  }
  work(messages(), send, log).then(
    (v) => finish({ k: "done", v }),
    (err) => finish({ k: "failed", message: err && err.message ? err.message : String(err) })
  );
}

/**
 * One stock's stored bars as a message: the store's own packed record when it has one (a string already: nothing to work out).
 * @returns {BarsPartResult}
 */
function barsPart(/** @type {Store} */ store, /** @type {string} */ s) {
  const rec = typeof store.record === "function" ? store.record(s) : null;
  return rec && rec.z ? { k: "bars", s, z: rec.z } : { k: "bars", s, bars: store.bars(s) || [] };
}

/** The history store made of such messages, on the other side. */
class HandedStore {
  constructor() {
    /** @type {Map<string, BarsPartResult>} */
    this.got = new Map();
  }
  take(/** @type {BarsPartResult} */ m) {
    this.got.set(m.s, m);
  }
  record(/** @type {string} */ s) {
    return this.got.get(s) || null;
  }
  bars(/** @type {string} */ s) {
    const m = this.got.get(s);
    return !m ? [] : m.z ? require("./robot/history").unpack(/** @type {Parameters<typeof import("./robot/history").unpack>[0]} */ (/** @type {unknown} */ (m))) : m.bars;
  }
}

module.exports = { runBeside, serve, barsPart, HandedStore };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {Record<string, (m: any) => unknown>} On */
/** @typedef {{ id: string, n: number, from: string, to: string, z: string }} Result */
/** @typedef {{ record?: (s: string) => Result, bars: (s: string) => Bar[] | null, status?: () => { stocks: number, running: boolean, fullTo: string | null } }} Store */
/** @typedef {{ k: string, s: string, z?: string, bars?: Bar[] }} BarsPartResult */
/** @typedef {{ k: string, level?: string, text?: string, message?: string, v?: unknown }} Msg */
/** @typedef {(messages: AsyncGenerator<any>, send: (m: unknown) => unknown, log: Pick<Log, "log" | "error">) => Promise<unknown>} Work what comes over the pipe is each job's own JSON */
