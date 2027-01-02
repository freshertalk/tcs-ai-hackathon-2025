"use strict";
// The models in use, and the versions before them (2 January 2027).
//
// Every learner saves its model over the last one, so a retrain that went wrong could only be undone from a whole backup. Once an evening,
// after the learning, each saved model that has changed is copied to one of five slots, with when and up to which session it had learned.
// Nothing here trains, chooses or changes a model: it only keeps what the learners saved.

const { createHash } = require("node:crypto");

const INDEX = "champions/index.json";
const CODE = "champions/code.json"; // the rules: which version of the code has run since when
const KEEP = 5;
// 2 Jan 2027: five versions are five evenings, and a fall is only known after weeks (market/accuracy.js drift). One version a month is kept
// beside them, the last three of these, so that there is something from before the fall to go back to.
const MONTHLY = 3;
const MONTH = 28 * 86400000;
const MODELS = {
  horizon: ["15-minute forecaster", "market/horizon-model.json"],
  bestcast: ["Desk forecast, 5 and 15 minutes", "market/bestcast-model.json"],
  consensus: ["How the forecasters are joined", "market/consensus-model.json"],
  volatility: ["Range for the next minutes", "market/vol-model.json"],
  nowcast: ["Forecast between the bars", "market/nowcast-model.json"],
  flow: ["Order book and open interest", "market/flow-model.json"],
  early: ["Early calls", "market/ahead-model.json"],
  evidence: ["Evidence desk", "market/evidence-model.json"],
  morning: ["Morning forecast", "market/morning-model.json"],
  daypicks: ["Stocks of the Day", "daypicks/model.json"],
  ten: ["Ten at 8 AM", "market/inplay-model.json"],
  ranking: ["Ranking of set-ups", "market/day-rank-model.json"],
};

/** The session a model has learned up to, as its learner wrote it. */
const upTo = (/** @type {Record<string, unknown>} */ m) => [m.to, m.through, m.trainedTo, m.learnedTo, m.lastDate, m.date].find((x) => typeof x === "string" && /^\d{4}-\d\d-\d\d/.test(x)) || null;

class Champions {
  constructor(/** @type {{ docs: InstanceType<typeof import("./docs").FileDocs>, now?: () => number }} */ { docs, now = Date.now }) {
    this.docs = docs;
    this.now = now;
  }

  /** @returns {Index} */
  _index() {
    return this.docs.read(INDEX, null) || { at: "", models: {} };
  }

  /** Copy every model that changed since its last copy. */
  keep() {
    const index = this._index();
    let kept = 0;
    for (const [id, [, doc]] of Object.entries(MODELS)) {
      const model = this.docs.read(doc, null);
      if (!model) continue;
      const hash = createHash("sha1").update(JSON.stringify(model)).digest("hex").slice(0, 12);
      const rows = index.models[id] || [];
      if (rows[0] && rows[0].hash === hash) continue;
      const slot = rows.length < KEEP ? rows.length : rows[rows.length - 1].slot; // the oldest makes room
      const at = new Date(this.now()).toISOString();
      this.docs.write(`champions/${id}-${slot}.json`, { at, hash, doc, model });
      const through = upTo(model);
      index.models[id] = [{ hash, slot, at, to: through ? String(through).slice(0, 10) : null }, ...rows.filter((r) => r.slot !== slot)];
      const old = (index.old || (index.old = {}))[id] || [];
      if (!old.length || this.now() - Date.parse(old[0].at) >= MONTH) {
        const place = old.length < MONTHLY ? old.length : old[old.length - 1].slot;
        this.docs.write(`champions/${id}-month-${place}.json`, { at, hash, doc, model });
        index.old[id] = [{ hash, slot: place, at, to: index.models[id][0].to }, ...old.filter((r) => r.slot !== place)];
      }
      kept += 1;
    }
    index.at = new Date(this.now()).toISOString();
    this.docs.write(INDEX, index);
    return { kept };
  }

  /** The server has started with this version of the code. Every call keeps its own moment, so this list says which rules made it. */
  started(/** @type {string} */ mark) {
    const rows = this.code();
    if (!mark || (rows[0] && rows[0].mark === mark)) return;
    this.docs.write(CODE, { rows: [{ mark, at: new Date(this.now()).toISOString() }, ...rows].slice(0, 500) });
  }

  /** @returns {{ mark: string, at: string }[]} newest first */
  code() {
    return (this.docs.read(CODE, null) || { rows: [] }).rows;
  }

  /** The version of the code in force at a moment, or "" from before the list began. */
  rulesAt(/** @type {number} */ t) {
    const row = this.code().find((x) => Date.parse(x.at) <= t);
    return row ? row.mark : "";
  }

  /** Was this session's learning copied? */
  behind(/** @type {string | null} */ session) {
    return Boolean(session && String(this._index().at).slice(0, 10) < session);
  }

  /** The list for the page: each model, its version in use and how many before it are kept. */
  list() {
    const { models } = this._index();
    return Object.entries(MODELS).flatMap(([id, [name]]) => (models[id] && models[id].length ? [{ id, name, version: models[id][0].hash.slice(0, 7), since: models[id][0].at, to: models[id][0].to, before: models[id].length - 1 }] : []));
  }
}

module.exports = { Champions, MODELS, INDEX, KEEP, MONTHLY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ hash: string, slot: number, at: string, to: string | null }} Kept */
/** @typedef {{ at: string, models: Record<string, Kept[]>, old?: Record<string, Kept[]> }} Index */
