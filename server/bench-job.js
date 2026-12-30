"use strict";
// The nightly bench (server/bench.js) in a process of its own (30 December 2026).
//
//   WHY    It measures a hundred stocks for six minutes. Inside the web server it let other work through only between its steps,
//          and a step holds everything for half a second to several seconds: on 30 December a page waited seven. Here the desk
//          only hands the stored bars over, one stock at a time; the arithmetic runs beside it, at a lower priority, with its own
//          memory. If it runs out of memory or hangs, only it ends.
//   HOW    server → its standard input, one JSON line each: the start (what the bench reads of the records, NSE's own holiday and
//          expiry dates), each stock's bars, the kept forecasts, "go". Back over the IPC channel: progress, log lines, the records
//          to write, "done". The very same Bench runs there on these, so the record is the same as from a run inside the server.
//   TOUCHES nothing itself: it opens no database and no file, and asks nobody anything. The server writes the records it sends, and
//          only the three the bench keeps. An AI question about the grade is put by the server afterwards, as before.
//   ENDS   with the server: when the channel closes (a deploy, a restart), so does it.

const { spawn } = require("child_process");
const { deadline } = require("./heal");
const FB = require("./market/forecastbench");
const NH = require("./market/nse-holidays");
const EXP = require("./market/expiryday");
const SB = require("./shotbench");
const LAB = require("./gradelab");

const DOC = "market/bench.json"; // bench.js DOC (that file does not load this one)
const SLIP = "trading/slippage.json";
const HEAP_MB = 2048;
const JOB_MS = 45 * 60000;
const AT_ONCE = 200; // kept forecasts to a line
const WIDE = 450; // as many NIFTY 500 stocks as the bench tries (bench.js _dailyLong)
const pause = () => new Promise((r) => setImmediate(r));
const quietly = (fn, other) => {
  try {
    return fn();
  } catch (_) {
    return other;
  }
};

/* ------------------------------------------------------------------- in the server */

/** Everything the bench reads, one small piece at a time. @returns an async iterator of messages */
async function* parts(bench, h, uni) {
  const docs = {};
  for (const name of [DOC, SB.DOC, LAB.DOC, SLIP]) docs[name] = quietly(() => bench.docs.read(name, null), null);
  yield { k: "start", at: bench.now(), trigger: bench.job.trigger, where: bench.where, uni, store: Boolean(h), lab: Boolean(bench.lab), docs, holidays: NH.officialLists(), expiries: EXP.learned() };
  if (h)
    for (const s of uni) {
      // the store's own packed record when it has one (a string already: nothing to work out here)
      const rec = typeof h.record === "function" ? h.record(s) : null;
      yield rec && rec.z ? { k: "bars", s, z: rec.z } : { k: "bars", s, bars: h.bars(s) || [] };
    }
  const have = new Set();
  if (typeof bench.long === "function")
    for (const s of uni) {
      const days = quietly(() => bench.long(s), null);
      if (!days || !days.length) continue;
      have.add(s);
      yield { k: "long", s, days };
    }
  if (have.size && typeof bench.wide === "function" && typeof bench.wideSymbols === "function")
    for (const s of quietly(() => (bench.wideSymbols() || []).filter((x) => x && !have.has(x)).slice(0, WIDE), [])) {
      const days = quietly(() => bench.wide(s), null);
      if (days && days.length) yield { k: "wide", s, days };
    }
  if (typeof bench.docs.items === "function")
    for (const c of new Set(FB.SOURCES.map((x) => x.collection))) {
      const list = quietly(() => bench.docs.items(c), null) || [];
      for (let i = 0; i < list.length; i += AT_ONCE) yield { k: "items", c, list: list.slice(i, i + AT_ONCE) };
    }
  yield { k: "go" };
}

/**
 * Run `bench` in a process of its own. The records it sends are written here, by the server.
 * @param bench  the server's Bench (its job is running)   @param h its history store or null   @param uni the stocks
 * @returns the bench's record
 */
async function runApart(bench, h, uni, { heapMB = HEAP_MB, maxMs = JOB_MS, file = __filename } = {}) {
  const p = spawn(process.execPath, [`--max-old-space-size=${heapMB}`, file], { stdio: ["pipe", "ignore", "pipe", "ipc"], windowsHide: true });
  let said = "";
  let over = false;
  let learned = false;
  let rec = null;
  p.stderr.on("data", (x) => (said = (said + x).slice(-2000)));
  p.stdin.on("error", () => {}); // it ended while it was being written to: "close" below says so
  const write = {
    [DOC]: (v) => {
      rec = v;
      bench.docs.write(DOC, v);
    },
    [SB.DOC]: (v) => {
      bench.docs.write(SB.DOC, v);
      if (typeof bench.onShots === "function") bench.onShots(v);
    },
    [LAB.DOC]: (v) => {
      learned = true;
      if (bench.lab) bench.lab.adopt(v);
    },
  };
  const done = new Promise((resolve, reject) => {
    p.on("message", (m) => {
      try {
        if (m.k === "job") Object.assign(bench.job, m.job);
        else if (m.k === "log") bench.log[m.level === "error" ? "error" : "log"](m.text);
        else if (m.k === "write" && write[m.name]) write[m.name](m.v);
        else if (m.k === "failed") reject(new Error(m.message));
        else if (m.k === "done") resolve();
      } catch (err) {
        reject(err);
      }
    });
    p.on("error", reject);
    p.on("close", (code, signal) => {
      over = true;
      const line = said.split("\n").find((l) => /FATAL|Error/.test(l)) || said.trim().split("\n").pop() || "";
      reject(new Error(`the bench's own process ended early (${signal || `code ${code}`})${line ? `: ${line.trim().slice(0, 160)}` : ""}`));
    });
  });
  const feed = async () => {
    for await (const m of parts(bench, h, uni)) {
      if (over) return;
      if (!p.stdin.write(`${JSON.stringify(m)}\n`)) await Promise.race([new Promise((r) => p.stdin.once("drain", r)), done]);
      await pause(); // whoever waits goes first
    }
    p.stdin.end();
  };
  try {
    await deadline(Promise.all([feed(), done]), maxMs, "the bench");
  } finally {
    if (!over) p.kill("SIGKILL"); // it has said all it had to say, or it hangs
  }
  if (!rec) throw new Error("the bench's own process sent no record");
  if (learned && bench.lab) {
    try {
      await bench.lab.consult();
    } catch (err) {
      bench.log.error(`[bench] the grade's learning: ${err && err.message ? err.message : err}`);
    }
  }
  return rec;
}

/* ------------------------------------------------------------------- in the bench's own process */

/** @param lines an async iterator of JSON lines   @param send (message) → void */
async function work(lines, send) {
  const { Bench } = require("./bench");
  const { unpack } = require("./robot/history");
  const bars = new Map();
  const long = new Map();
  const wide = new Map();
  const items = new Map();
  let start = null;
  let t0 = 0;
  for await (const line of lines) {
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.k === "start") {
      start = m;
      t0 = Date.now();
    } else if (m.k === "bars") bars.set(m.s, m);
    else if (m.k === "long") long.set(m.s, m.days);
    else if (m.k === "wide") wide.set(m.s, m.days);
    else if (m.k === "items") items.set(m.c, (items.get(m.c) || []).concat(m.list));
    else if (m.k === "go") break;
  }
  if (!start) throw new Error("nothing was handed over");
  NH.setOfficial(start.holidays);
  EXP.learn(start.expiries);
  const docs = {
    read: (name, other) => (start.docs[name] === undefined || start.docs[name] === null ? other : start.docs[name]),
    write: (name, v) => {
      start.docs[name] = v;
      send({ k: "write", name, v });
    },
    items: (name) => items.get(name) || [],
  };
  const log = { log: (text) => send({ k: "log", level: "log", text }), error: (text) => send({ k: "log", level: "error", text }) };
  const now = () => start.at + (Date.now() - t0);
  const barsOf = (s) => {
    const m = bars.get(s);
    return !m ? [] : m.z ? unpack(m) : m.bars;
  };
  const b = new Bench({
    docs,
    now,
    log,
    history: null, // handed to the run below
    universe: () => start.uni,
    long: long.size ? (s) => long.get(s) || null : null,
    wide: wide.size ? (s) => wide.get(s) || null : null,
    wideSymbols: () => [...wide.keys()],
  });
  b.where = start.where;
  if (start.lab) b.lab = new LAB.GradeLab({ docs, now, log }); // no AI here: it learns from the replayed trades only
  b.job = { trigger: start.trigger, pass: 1, total: start.uni.length, done: 0, current: "" };
  let told = "";
  const tell = setInterval(() => {
    const { pass, total, done, current } = b.job;
    const say = JSON.stringify({ pass, total, done, current });
    if (say !== told) send({ k: "job", job: JSON.parse((told = say)) });
  }, 500);
  try {
    await b._run(start.store ? { bars: barsOf } : null, start.uni);
  } finally {
    clearInterval(tell);
  }
}

if (require.main === module) {
  quietly(() => require("os").setPriority(10)); // the desk comes first
  let ending = false;
  process.on("disconnect", () => process.exit(ending ? 0 : 1)); // the server is gone: nobody waits for this any more
  const send = (m) => process.connected && process.send(m);
  const finish = (m) => {
    ending = true;
    if (process.connected) process.send(m, () => process.disconnect());
  };
  work(require("readline").createInterface({ input: process.stdin, crlfDelay: Infinity }), send).then(
    () => finish({ k: "done" }),
    (err) => finish({ k: "failed", message: err && err.message ? err.message : String(err) })
  );
}

module.exports = { runApart, work, parts, DOC, HEAP_MB };
