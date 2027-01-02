"use strict";
// The evening review (2 January 2027) — docs/architecture/83-the-evening-review.md. The owner: "build some automation tool so that it will
// read all the data and it will keep improving".
//
// Once an evening, after the learning, it reads the whole report (every record, duty, health check and error), says what needs work first and
// what changed since the session before (market/findings.js), and keeps how each figure went, with the version of the code that was running.
// So every improvement run starts from a list made of fresh figures, and the next evening says whether its change helped.
//
// It reads and writes its own record. No model, score, list or order is changed here; no request leaves the server and no AI is asked.

const F = require("./market/findings");
const { istDate } = require("./figures");

const DOC = "improve/ledger.json";
const IST = 5.5 * 3600000;
const FROM = 18.5 * 60; // 6:30 PM: once nothing else is left to do
const LATEST = 22 * 60; // 10 PM: with what there is
const SHOWN = 21; // days of changes in the view

class Improver {
  /**
   * @param report async () → the whole report (ops-report.js)   @param session () → the last finished session   @param mark () → the version of the code
   * @param busy () → whether other evening work is still to be done
   */
  constructor(/** @type {ConstructorArgs} */ { docs, report, session, mark, busy = () => false, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.report = report;
    this.session = session;
    this.mark = mark;
    this.busy = busy;
    this.now = now;
    this.log = log;
  }
  /** @returns {Kept | null} */
  _rec() {
    return this.docs.read(DOC, null);
  }

  due() {
    const rec = this._rec();
    const now = this.now();
    if (!rec) return "the records have not been reviewed yet";
    const today = istDate(now);
    const min = Math.floor(((now + IST) % 86400000) / 60000);
    const day = istDate(Date.parse(rec.at));
    if (day === today && Math.floor(((Date.parse(rec.at) + IST) % 86400000) / 60000) >= FROM) return "";
    if (min >= LATEST || (min >= FROM && !this.busy())) return "this evening's records have not been reviewed";
    return "";
  }

  async run() {
    const report = await this.report();
    const list = F.read(report);
    if (!list.length) throw new Error("The report had nothing measured in it.");
    const rec = this._rec();
    const ledger = F.settle(rec && rec.ledger, list, { date: this.session() || istDate(this.now()), mark: this.mark() });
    this.docs.write(DOC, { at: new Date(this.now()).toISOString(), list, ledger });
    const open = list.filter((f) => !f.of && ["broken", "falling", "losing"].includes(f.state)).length;
    this.log.log(`[review] ${list.length} figures read, ${open} need work`);
    return { read: list.length, open };
  }

  /** For the page and the report: every finding with how long it has been so and where its figure went, and the latest changes. */
  view() {
    const rec = this._rec();
    if (!rec) return { at: null, session: null, list: [], changes: [] };
    const { at, list, ledger } = rec;
    const since = new Date(this.now() - SHOWN * 86400000).toISOString().slice(0, 10);
    return {
      at,
      session: ledger.date,
      list: list.map((f) => ({ ...f, since: ledger.items[f.id] ? ledger.items[f.id].since : null, went5: F.went(f, ledger.items[f.id], 5), went20: F.went(f, ledger.items[f.id], 20) })),
      changes: ledger.changes.filter((c) => c.date >= since),
    };
  }
}

module.exports = { Improver, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ at: string, list: import("./market/findings").Finding[], ledger: import("./market/findings").Ledger }} Kept */
/** @typedef {{ docs: { read: (name: string, other: any) => any, write: (name: string, v: any) => unknown }, report: () => Promise<unknown>, session: () => string | null, mark: () => string, busy?: () => boolean, now?: () => number, log?: Pick<Console, "log" | "error"> }} ConstructorArgs */
