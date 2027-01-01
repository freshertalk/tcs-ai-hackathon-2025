"use strict";
// Three evening learners in a process of their own (30 December 2026; server/apart.js runs it):
//
//   morning   the morning call (server/morning.js): fitted again on the whole stored history. Inside the server this was one
//             piece of work of four to eight seconds, in which no page and no price moved.
//   flow      the order book and open interest (server/recorder.js)  } each replays the recorded sessions through the forecaster;
//   live      the live-price update (server/nowcast.js)              } they gave way between stocks, but kept the server busy
//
// The server hands over the stored bars (packed, as they are kept), the forecaster's model and the recorded minutes. The very same
// code of the learner works on them here. What it learned goes back to the server, which alone writes records, and only if the
// forecaster has not been trained again meanwhile.

const { runBeside, serve, barsPart, HandedStore } = require("./apart");

const COLS_AT_ONCE = 12; // stocks of a recorded session to a line

/* ------------------------------------------------------------------- in the server */

/** For Morning.apart. Returns { model, sessions, rows } (see morning.js fitFrom) */
function morning(/** @type {Morning} */ me, /** @type {HistoryStoreOut} */ store, /** @type {string[]} */ symbols, /** @type {Record<string, never>} */ opts = {}) {
  function* parts() {
    yield { k: "start", kind: "morning", at: me.now(), stocks: symbols };
    for (const s of symbols) yield barsPart(store, s);
    yield { k: "go" };
  }
  return runBeside({ file: __filename, parts: parts(), log: me.log, label: "the morning call's learning", ...opts });
}

/** A recorded session as messages: the packed record as it is stored, or today's from memory, a few stocks at a time. */
async function* sessionParts(/** @type {Recorder2} */ rec, /** @type {string} */ date) {
  const day = rec.day;
  if (!day || day.date !== date) {
    const packed = await rec.packedDay(date);
    if (packed) yield { k: "tape", date, rec: packed };
    return;
  }
  const { cols, ...head } = day;
  yield { k: "day", date, head };
  const names = Object.keys(cols);
  for (let i = 0; i < names.length; i += COLS_AT_ONCE) yield { k: "cols", date, cols: Object.fromEntries(names.slice(i, i + COLS_AT_ONCE).map((s) => [s, cols[s]])) };
}

/** For Recorder.apart and Nowcast.apart. Returns { m, learned, done, rows }, or null when the forecaster changed meanwhile */
async function replayed(/** @type {string} */ kind, /** @type {Recorder2 | Nowcast2} */ me, /** @type {Recorder2} */ rec, /** @type {string[]} */ dates, /** @type {{ file?: string }} */ opts) {
  const horizon = /** @type {Horizon2} */ (me.horizon);
  const needs = horizon.replayNeeds();
  if (!needs) return null;
  async function* parts() {
    yield { k: "start", kind, at: me.now(), stocks: /** @type {NonNullable<typeof needs>} */ (needs).stocks, dates, own: me.model(), days: Object.fromEntries(rec.recordedDates().filter((d) => dates.includes(d.date)).map((d) => [d.date, d])) };
    for (const [key, v] of Object.entries(/** @type {NonNullable<typeof needs>} */ (needs).model)) yield { k: "model", key, v };
    for (const s of /** @type {NonNullable<typeof needs>} */ (needs).stocks) yield barsPart(/** @type {HistoryStoreOut} */ (/** @type {NonNullable<typeof needs>} */ (needs).store), s);
    yield { k: "index", bars: await /** @type {NonNullable<typeof needs>} */ (needs).index(new Set(dates)) };
    for (const date of dates) yield* sessionParts(rec, date);
    yield { k: "go" };
  }
  const on = {
    job: (/** @type {{ k: string, job: { phase: string, done: number, rows: number } }} */ m) => {
      Object.assign(/** @type {object} */ (me._job), m.job);
      me._rev += 1;
    },
  };
  const label = kind === "flow" ? "the order book's learning" : "the live-price update's learning";
  const r = await runBeside({ file: __filename, parts: parts(), on, log: me.log, label, ...opts });
  const now = /** @type {Horizon2} */ (me.horizon);
  return now.ready() && now.model() === needs.model ? r : null;
}
const flow = (/** @type {Recorder2} */ me, /** @type {string[]} */ dates, /** @type {Record<string, never>} */ opts = {}) => replayed("flow", me, me, dates, opts);
const live = (/** @type {Nowcast2} */ me, /** @type {string[]} */ dates, /** @type {Record<string, never>} */ opts = {}) => replayed("live", me, /** @type {Recorder2} */ (me._rec()), dates, opts);

/* ------------------------------------------------------------------- in the process of its own */

/** @param messages what the parts above yield   @param send (message) → void */
async function work(/** @type {Parameters<Work>[0]} */ messages, /** @type {Parameters<Work>[1]} */ send, /** @type {Parameters<Work>[2]} */ log) {
  const store = new HandedStore();
  /** @type {Record<string, unknown>} */ const model = {};
  const tapes = new Map();
  let index = [];
  let start = null;
  let t0 = 0;
  for await (const m of messages) {
    if (m.k === "start") {
      start = m;
      t0 = Date.now();
    } else if (m.k === "bars") store.take(m);
    else if (m.k === "model") model[m.key] = m.v;
    else if (m.k === "index") index = m.bars;
    else if (m.k === "tape") tapes.set(m.date, m.rec);
    else if (m.k === "day") tapes.set(m.date, { day: { ...m.head, cols: {} } });
    else if (m.k === "cols") Object.assign(tapes.get(m.date).day.cols, m.cols);
    else if (m.k === "go") break;
  }
  if (!start) throw new Error("nothing was handed over");
  const now = () => start.at + (Date.now() - t0);
  if (start.kind === "morning") return require("./morning").fitFrom(/** @type {Parameters<typeof import("./morning").fitFrom>[0]} */ (/** @type {unknown} */ (store)), start.stocks, start.at);

  const { Horizon } = require("./horizon");
  const { Recorder } = require("./recorder");
  const { Nowcast } = require("./nowcast");
  const { unpackDay } = require("./market/tapeflow");
  const docs = { read: (/** @type {string} */ name, /** @type {unknown} */ other) => other, items: () => [], write: () => {}, putItems: () => {} }; // the server writes, not this
  // stand-ins: only what a replay asks of them
  const market = /** @type {MarketService} */ (/** @type {unknown} */ ({}));
  const records = /** @type {FileDocs} */ (/** @type {unknown} */ (docs));
  const out = /** @type {Log} */ (log);
  const horizon = new Horizon(/** @type {ConstructorParameters<typeof Horizon>[0]} */ (/** @type {unknown} */ ({ market, docs: records, history: () => store, universe: () => start.stocks, index: { bars: async () => index }, now, log: out })));
  horizon._model = model;
  const dayOf = async (/** @type {string} */ date) => {
    const t = tapes.get(date);
    return !t ? null : t.day || unpackDay(t);
  };
  let me;
  if (start.kind === "flow") {
    me = new Recorder({ market, docs: records, universe: () => start.stocks, horizon, now, log: out });
    me._idx = { days: start.days };
    me.dayOf = dayOf;
  } else me = new Nowcast({ docs: records, recorder: /** @type {Recorder2} */ (/** @type {unknown} */ ({ dayOf })), horizon, now, log: out });
  me._model = start.own;
  me._job = /** @type {Run} */ ({ phase: "", total: start.dates.length, done: 0, rows: 0 });
  let told = "";
  const tell = setInterval(() => {
    const { phase, done, rows } = /** @type {Run} */ (me._job);
    const say = JSON.stringify({ phase, done, rows });
    if (say !== told) send({ k: "job", job: JSON.parse((told = say)) });
  }, 500);
  try {
    const r = await me._work(start.dates);
    return { ...r, done: /** @type {Run} */ (me._job).done, rows: /** @type {Run} */ (me._job).rows };
  } finally {
    clearInterval(tell);
  }
}

if (require.main === module) serve(work);

module.exports = { morning, flow, live, work };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./morning").Morning>} Morning */
/** @typedef {InstanceType<typeof import("./nowcast").Nowcast>} Nowcast2 */
/** @typedef {InstanceType<typeof import("./recorder").Recorder>} Recorder2 */
/** @typedef {import("./horizon").HistoryStoreOut} HistoryStoreOut */
/** @typedef {import("./apart").Work} Work */
/** @typedef {InstanceType<typeof import("./horizon").Horizon>} Horizon2 */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ trigger: string, phase: string, total: number, done: number, rows: number, startedAt: string, finishedAt: string | null, error: string }} Run how a run stands */
