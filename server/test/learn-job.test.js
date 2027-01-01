"use strict";
// Three evening learners in a process of their own (server/learn-job.js, 30 December 2026): the same numbers as inside the server,
// nothing kept when the forecaster changed meanwhile or the process failed.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const L = require("../learn-job");
const T = require("../market/tapeflow");
const { Horizon } = require("../horizon");
const { Recorder } = require("../recorder");
const { Nowcast } = require("../nowcast");
const { Morning } = require("../morning");
const { FileDocs } = require("../docs");
const { pack, unpack } = require("../robot/history");
const { surely } = require("./helpers/surely");

const IST = 5.5 * 3600 * 1000;
const NOW = Date.parse("2026-12-30T12:00:00Z");
const quiet = { log() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-learnjob-"));
const rng = (/** @type {number} */ seed) => {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
};
const g = (/** @type {(...args: any[]) => any} */ r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/**
 * @type {any[]}
 */
const DAYS = [];
for (let t = Date.parse("2026-12-30T00:00:00Z"); DAYS.length < 90; t -= 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) DAYS.unshift(new Date(t).toISOString().slice(0, 10));
const LAST = DAYS[DAYS.length - 1];
const STOCKS = ["AAA", "BBB", "M&M", "DDD", "EEE", "FFF", "GGG", "HHH", "III", "JJJ"];
const bars = (/** @type {number} */ k) => {
  const r = rng(100 + k);
  let c = 100 + k * 40;
  return DAYS.flatMap((d) => {
    c *= 1 + 0.003 * g(r);
    return Array.from({ length: 75 }, (_, j) => {
      const o = c;
      c *= 1 + 0.0012 * g(r);
      return { t: Date.parse(`${d}T03:45:00Z`) + j * 300000, o, h: Math.max(o, c) * 1.0004, l: Math.min(o, c) * 0.9996, c, v: 1000 + Math.round(r() * 900) };
    });
  });
};
const RECS = new Map(STOCKS.map((s, i) => [s, { id: s, ...pack(bars(i)) }]));
const store = /** @type {any} */ ({ record: (/** @type {string} */ s) => RECS.get(s) || null, bars: (/** @type {string} */ s) => (RECS.has(s) ? unpack(/** @type {any} */ (RECS.get(s))) : []), status: () => ({ stocks: STOCKS.length, running: false, to: LAST, fullTo: LAST, sessions: DAYS.length }) });

/** A recorded session, every minute read. */
const tape = (/** @type {string} */ date, /** @type {number} */ seed) => {
  const r = rng(seed);
  const day = T.emptyDay(date, STOCKS, Object.fromEntries(STOCKS.map((s) => [s, `${s}FUT`])));
  const by = new Map(STOCKS.map((s) => [s, unpack(/** @type {any} */ (RECS.get(s))).filter((b) => new Date(b.t + IST).toISOString().slice(0, 10) === date)]));
  for (let i = 0; i < T.SLOTS; i += 1) {
    const eq = /** @type {any} */ ({});
    const fu = /** @type {any} */ ({});
    for (const s of STOCKS) {
      const b = surely(by.get(s))[Math.min(74, Math.floor(i / 5))];
      const p = b.o + (b.c - b.o) * ((i % 5) / 5);
      eq[s] = { last: p, volume: 1000 * i, avgPrice: p, buyQty: 1e5 * r(), sellQty: 1e5 * r() };
      fu[s] = { last: p, volume: 100 * i, oi: 1e6 + 2e4 * g(r) };
    }
    T.putSnapshot(day, i, eq, fu, new Date(Date.parse(`${date}T03:45:05Z`) + i * 60000).toISOString());
  }
  return day;
};
const SHELF = T.packDay(tape(DAYS[DAYS.length - 2], 5)); // yesterday, on the shelf
const TODAY = tape(LAST, 6); // today, still in the recorder's memory

/**
 * @type {string | null}
 */
let trained = null; // one forecaster for every test here
async function model() {
  if (!trained) {
    const h = new Horizon(/** @type {any} */ ({ market: {}, docs: new FileDocs(tmp()), history: () => store, universe: () => STOCKS, now: () => NOW, log: quiet }));
    await h.train({ trigger: "test" });
    trained = JSON.stringify(h.model());
  }
  return JSON.parse(trained);
}

async function desk(log = quiet) {
  const docs = new FileDocs(tmp());
  docs.coldGet = async (c, d) => (d === DAYS[DAYS.length - 2] ? SHELF : null);
  const horizon = new Horizon(/** @type {any} */ ({ market: {}, docs, history: () => store, universe: () => STOCKS, now: () => NOW, log }));
  horizon._model = await model();
  const recorder = new Recorder(/** @type {any} */ ({ market: {}, docs, universe: () => STOCKS, horizon, now: () => NOW, log }));
  recorder._idx = { days: Object.fromEntries([DAYS[DAYS.length - 2], LAST].map((d) => [d, { date: d, taken: 375 }])) };
  recorder.day = TODAY;
  const nowcast = new Nowcast({ docs, recorder, horizon, now: () => NOW, log: /** @type {any} */ (log) });
  const morning = new Morning(/** @type {any} */ ({ market: {}, docs, history: () => store, universe: () => [...STOCKS, "NOBARS"], now: () => NOW, log }));
  return /** @type {any} */ ({ docs, horizon, recorder, nowcast, morning });
}
const plain = (/** @type {any[]} */ x) => JSON.stringify(x, (k, v) => (k === "at" || k === "trainedAt" ? undefined : v));

test("the three learners in their own process learn exactly what they learn inside the server", async () => {
  const here = await desk();
  const there = await desk();
  Object.assign(there.morning, { apart: L.morning });
  Object.assign(there.recorder, { apart: L.flow });
  Object.assign(there.nowcast, { apart: L.live });
  const run = async (/** @type {{ docs?: InstanceType<typeof FileDocs>; horizon?: InstanceType<typeof Horizon>; recorder: any; nowcast: any; morning: any; }} */ d) => [await d.morning.train({ trigger: "t" }), ...(await Promise.all([d.recorder.learn({ trigger: "t" }), d.nowcast.learn({ trigger: "t" })]))];
  const [a, b] = await Promise.all([run(here), run(there)]);
  assert.equal(a[0].ok, true);
  assert.equal(a[1].days, 2, "yesterday from the shelf, today from memory");
  assert.equal(a[2].days, 2);
  assert.equal(plain(b), plain(a));
  for (const name of ["market/morning-model.json", "market/flow-model.json", "market/nowcast-model.json"]) {
    const x = there.docs.read(name, null);
    assert.ok(x, `${name} was written by the server`);
    assert.equal(plain(x), plain(here.docs.read(name, null)), name);
  }
  assert.equal(there.docs.items("tape_learning").length, 1);
  for (const x of ["recorder", "nowcast"]) {
    const { done, rows, phase, error, finishedAt } = there[x].jobView();
    const w = here[/** @type {keyof typeof here} */ (x)].jobView();
    assert.deepEqual([done, rows, phase, error], [w.done, w.rows, "done", ""], `${x}'s progress`);
    assert.ok(rows > 1000 && finishedAt);
    assert.equal(there[x].behind(), 0);
  }
  assert.equal(there.morning.behind(), "");
});

test("the forecaster was trained again meanwhile: nothing is kept, and the sessions wait for the next run", async () => {
  const d = await desk();
  const fresh = await model();
  d.nowcast.apart = async (/** @type {any} */ ...a) => {
    const run = /** @type {any} */ (L).live(...a);
    setTimeout(() => (d.horizon._model = fresh), 5);
    return run;
  };
  const r = await d.nowcast.learn({ trigger: "t" });
  assert.equal(/** @type {import("./helpers/surely").Having<typeof r, "days">} */ (r).days, 0);
  assert.match(r.reason, /trained again meanwhile/);
  assert.equal(d.docs.read("market/nowcast-model.json", null), null);
  assert.equal(d.nowcast.behind(), 2);
});

test("a process that fails is an error of that run only: the old record stays, and it may run again", async () => {
  const file = path.join(tmp(), "dies.js");
  fs.writeFileSync(file, 'process.stdin.resume(); console.error("FATAL ERROR: Reached heap limit"); setTimeout(() => process.exit(134), 30);');
  const d = await desk();
  const want = /own process ended early \(code 134\): FATAL ERROR: Reached heap limit/;
  d.morning.apart = (/** @type {any} */ ...a) => /** @type {any} */ (L).morning(...a, { file });
  d.recorder.apart = (/** @type {any} */ ...a) => /** @type {any} */ (L).flow(...a, { file });
  d.nowcast.apart = (/** @type {any} */ ...a) => /** @type {any} */ (L).live(...a, { file });
  await Promise.all([assert.rejects(d.morning.train({ trigger: "t" }), want), assert.rejects(d.recorder.learn({ trigger: "t" }), want), assert.rejects(d.nowcast.learn({ trigger: "t" }), want)]);
  assert.match(d.morning.status().error, want);
  assert.match(surely(d.recorder.jobView()).error, want);
  assert.equal(d.docs.read("market/morning-model.json", null), null);
  assert.equal(d.recorder.behind(), 2, "still to be learned");
  assert.equal(d.nowcast.behind(), 2);
  assert.match(d.morning.behind(), /no model yet|^$/);
  // too little history is said in the same words from the other process
  const few = await desk();
  few.morning.universe = () => STOCKS.slice(0, 2);
  few.morning.apart = L.morning;
  await assert.rejects(few.morning.train({ trigger: "t" }), /Too little stored history to learn from: \d+ sessions and \d+ stock-sessions/);
});
