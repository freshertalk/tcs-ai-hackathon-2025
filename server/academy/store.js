"use strict";
// The Academy's written course, in the database: one record per writing unit in the collection "academy_content" (MongoDB on the
// VPS, a file otherwise — server/docs.js). Reading it never asks an AI.
//
// NOTHING GOOD IS LOST: only text that passed the quality gate is ever handed to save(). A new version becomes current; the one it
// replaces is kept in the record's history (up to KEEP_OLD), and any of them can be made current again. A failed or abandoned
// rewrite changes nothing at all.

const COLLECTION = "academy_content";
const KEEP_OLD = 4;

class ContentStore {
  constructor(/** @type {{ docs: FileDocs }} */ { docs }) {
    this.docs = docs;
    /** @type {Map<string, Rec> | null} */ this._map = null;
    this.stamp = 0; // goes up with every change: views and the search cache know when to rebuild
  }

  _load() {
    if (!this._map) this._map = new Map(this.docs.items(COLLECTION).map((r) => [r.id, /** @type {Rec} */ (r)]));
    return this._map;
  }

  /** The unit's record { id, current, history }, or null. Treat it as read-only. */
  record(/** @type {string} */ unitId) {
    return this._load().get(unitId) || null;
  }
  /** The current version { at, model, provider, company, free, by, data, notes }, or null. */
  current(/** @type {string} */ unitId) {
    const r = this.record(unitId);
    return r ? r.current : null;
  }
  has(/** @type {string} */ unitId) {
    return Boolean(this.current(unitId));
  }
  ids() {
    return [...this._load().keys()];
  }
  records() {
    return [...this._load().values()];
  }

  _put(/** @type {Rec} */ rec) {
    this.docs.putItems(COLLECTION, [rec]);
    this._load().set(rec.id, rec);
    this.stamp += 1;
    return rec;
  }

  /** Make `version` current; what was current moves to the history. */
  save(/** @type {string} */ unitId, /** @type {WriteUnitVersion} */ version) {
    const old = this.record(unitId);
    const history = old ? [old.current, ...(old.history || [])].filter(Boolean).slice(0, KEEP_OLD) : [];
    return this._put({ id: unitId, current: version, history });
  }

  /** Make an earlier version current again (the one it replaces goes to the history, so this can be undone too). */
  restore(/** @type {string} */ unitId, /** @type {string} */ at) {
    const rec = this.record(unitId);
    const pick = rec && (rec.history || []).find((/** @type {WriteUnitVersion} */ v) => v.at === at);
    if (!pick) return null;
    const history = [/** @type {Rec} */ (rec).current, .../** @type {Rec} */ (rec).history.filter((/** @type {WriteUnitVersion} */ v) => v !== pick)].filter(Boolean).slice(0, KEEP_OLD);
    return this._put({ id: unitId, current: pick, history });
  }

  /** The versions of a unit, newest first, without their text. */
  versions(/** @type {string} */ unitId) {
    const rec = this.record(unitId);
    if (!rec) return [];
    const brief = (/** @type {WriteUnitVersion} */ v, /** @type {boolean} */ current) => ({ at: v.at, model: v.model, company: v.company, free: Boolean(v.free), by: v.by || "", current });
    return [brief(rec.current, true), ...(rec.history || []).map((/** @type {WriteUnitVersion} */ v) => brief(v, false))];
  }
}

module.exports = { ContentStore, COLLECTION };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("./writer").WriteUnitVersion} WriteUnitVersion */
/** @typedef {{ id: string, current: WriteUnitVersion, history: WriteUnitVersion[] }} Rec */
