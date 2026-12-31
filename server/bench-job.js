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
//   ENDS   with the server: when the channel closes (a deploy, a restart), so does it (apart.js, which runs the process).

const { runBeside, serve, barsPart, HandedStore } = require("./apart");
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
  const m = bench.members;
  if (m) await m.refresh().catch((err) => bench.log.error(`[bench] the stocks of past months: ${err.message}`));
  for (const name of [DOC, SB.DOC, LAB.DOC, SLIP]) docs[name] = quietly(() => bench.docs.read(name, null), null);
  yield { k: "start", at: bench.now(), trigger: bench.job.trigger, held: bench.heldAt || "", where: bench.where, uni, who: m ? quietly(() => m.plain(), null) : null, store: Boolean(h), lab: Boolean(bench.lab), docs, holidays: NH.officialLists(), expiries: EXP.learned() };
  if (h) for (const s of uni) yield barsPart(h, s);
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
  let learned = false;
  let rec = null;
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
  const on = {
    job: (m) => Object.assign(bench.job, m.job),
    write: (m) => Object.hasOwn(write, m.name) && write[m.name](m.v),
  };
  await runBeside({ file, parts: parts(bench, h, uni), on, log: bench.log, label: "the bench", heapMB, maxMs });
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

/** @param messages what parts() yields   @param send (message) → void */
async function work(messages, send, log) {
  const { Bench } = require("./bench");
  const bars = new HandedStore();
  const long = new Map();
  const wide = new Map();
  const items = new Map();
  let start = null;
  let t0 = 0;
  for await (const m of messages) {
    if (m.k === "start") {
      start = m;
      t0 = Date.now();
    } else if (m.k === "bars") bars.take(m);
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
  const now = () => start.at + (Date.now() - t0);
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
  b.who = start.who;
  if (start.lab) b.lab = new LAB.GradeLab({ docs, now, log }); // no AI here: it learns from the replayed trades only
  b.heldAt = start.held || ""; // what the store held when it started: without it on the record the bench would look due again after every run
  b.job = { trigger: start.trigger, pass: 1, total: start.uni.length, done: 0, current: "" };
  let told = "";
  const tell = setInterval(() => {
    const { pass, total, done, current } = b.job;
    const say = JSON.stringify({ pass, total, done, current });
    if (say !== told) send({ k: "job", job: JSON.parse((told = say)) });
  }, 500);
  try {
    await b._run(start.store ? bars : null, start.uni);
  } finally {
    clearInterval(tell);
  }
}

if (require.main === module) serve(work);

module.exports = { runApart, work, parts, DOC, HEAP_MB };
