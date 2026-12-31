"use strict";
// Lessons on trial (30 Dec 2026).
//
// WHY: "Score & learn" drew a lesson from as few as three finished plans, and the trader could add one from a single day. Every
// lesson then went into every AI request for good: nothing ever checked whether the plans made with it were any better, and a
// wrong one could only be taken out by hand.
//
// Now a lesson is tried, not believed:
//   - It starts only when the strategist has at least 20 scored plans over 10 different days to compare with, and at most five
//     are tried at a time. The others wait their turn.
//   - While it is tried it goes into about half of the strategist's requests, picked by stock and day, and each plan remembers which
//     lessons it was given. So plans with it and plans without it come from the same market.
//   - After 20 scored plans with it over 10 days, it is dropped when they were not better on average than the plans without it.
//     When they were better it stays on trial, and is looked at again every evening.
//   - The written record is the "Lessons" part of the trading-skills file, as before. A line there with no trial here (the lessons
//     from before today) stays in the file and is not sent. A lesson taken out of the file is taken out of the trial too.
//
// Arithmetic on the plan journal only: nothing here asks a model or can place an order.

const crypto = require("node:crypto");

const DOC = "ai/lessons.json";
const PLANS = 20;
const DAYS = 10;
const LIVE = 5;
const KEEP = 200;
const LOOK_BACK_DAYS = 90; // plans without the lesson: from this long before its start
const GIVE_UP_DAYS = 120; // a lesson with too few plans to judge by then is dropped too
const DAY = 86400000;
const IST = 5.5 * 3600000;
const TRADED = new Set(["target", "stop", "expired"]);

const { num, istDate } = require("../figures");
// a lesson goes into AI requests: the rupees a review shows beside its R figures (private.js) are taken out of it
const oneLine = (/** @type {string} */ x) =>
  String(x || "")
    .replace(/\s*\([+\-−]?₹[\d,]+\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
const rText = (/** @type {number} */ r) => `${r > 0 ? "+" : ""}${r.toFixed(2)}R`;

/** Is a lesson part of this request? About half of the stock-days, and always the same half. */
const inThisHalf = (/** @type {string} */ id, /** @type {string} */ key) => (crypto.createHash("sha1").update(`${id}|${key}`).digest()[0] & 1) === 1;

/** How many plans, over how many days, and what they averaged in R. */
function groupOf(/** @type {Plan[]} */ plans) {
  const sum = plans.reduce((s, p) => s + p.r, 0);
  return { n: plans.length, days: new Set(plans.map((p) => p.day)).size, avgR: plans.length ? Math.round((sum / plans.length) * 100) / 100 : null };
}
const enough = (/** @type {GroupOfOut} */ g) => g.n >= PLANS && g.days >= DAYS;

class Lessons {
  /** @param playbook the trading-skills file (the written record); journal the strategist's plans */
  constructor(/** @type {ConstructorArgs} */ { docs, playbook, journal, now = () => Date.now() }) {
    this.docs = docs;
    this.playbook = playbook;
    this.journal = journal;
    this.now = now;
  }

  _list() {
    const all = this.docs.read(DOC, []);
    return Array.isArray(all) ? all : [];
  }
  _save(/** @type {ListRow[]} */ list) {
    this.docs.write(DOC, list.slice(-KEEP));
  }
  _inFile(/** @type {ListRow[]} */ list) {
    const lines = new Set(this.playbook.lessons());
    return list.filter((l) => lines.has(l.line));
  }

  /** The strategist's plans that were really traded out on Zerodha's prices, with the lessons each was given. */
  _plans() {
    /** @type {Plan[]} */ const out = [];
    for (const e of this.journal.all()) {
      if (e.source !== "kite") continue;
      const at = Date.parse(e.at);
      for (const p of e.plans || []) if (p.checkStatus === "passed" && p.outcome && TRADED.has(p.outcome.status) && num(p.outcome.r)) out.push({ at, day: istDate(at), r: p.outcome.r, lessons: e.lessons || [] });
    }
    return out;
  }
  _compare(/** @type {ListRow} */ l, /** @type {Plan[]} */ plans) {
    const from = (l.startedAt || this.now()) - LOOK_BACK_DAYS * DAY;
    return { with: groupOf(plans.filter((p) => p.lessons.includes(l.id))), without: groupOf(plans.filter((p) => p.at >= from && !p.lessons.includes(l.id))) };
  }

  /** The lessons on trial now; with a key (stock and day), the ones this request is given. */
  live(/** @type {string | null} */ key = null) {
    return this._inFile(this._list().filter((l) => l.state === "trying")).filter((l) => key === null || inThisHalf(l.id, key));
  }

  /** The lessons as they are written into a prompt, or "". */
  block(/** @type {string | null} */ key = null) {
    const list = this.live(key);
    if (!list.length) return "";
    return `\n\n## Lessons being tried (not proven)\nEach is on trial: plans made with it are being compared with plans made without it. Weigh it as a hint; the rules above come first.\n${list.map((l) => `- ${l.text}`).join("\n")}`;
  }

  /** Write new lessons down. They wait here until judge() starts them. @returns the ones that were new */
  add(/** @type {string[]} */ texts, /** @type {{ date?: string, by?: string }} */ { date = istDate(this.now()), by = "ai" } = {}) {
    const list = this._list();
    const known = new Set(list.map((l) => l.text.toLowerCase()));
    /** @type {string[]} */ const fresh = [];
    for (const text of (texts || []).map(oneLine)) {
      if (!text || known.has(text.toLowerCase())) continue;
      known.add(text.toLowerCase());
      fresh.push(text);
    }
    if (!fresh.length) return [];
    this.playbook.appendLessons(fresh, date);
    fresh.forEach((text) => list.push({ id: crypto.randomBytes(6).toString("hex"), text, line: `${date}: ${text}`, by, at: this.now(), state: "waiting", startedAt: null, endedAt: null, why: "" }));
    this._save(list);
    return fresh;
  }

  /** Drop what did not help, and start the next ones waiting when there is something to compare them with. */
  judge() {
    const list = this._list();
    if (!list.length) return { started: 0, dropped: 0 };
    const now = this.now();
    const plans = this._plans();
    const written = new Set(this._inFile(list).map((l) => l.id));
    let started = 0;
    let dropped = 0;
    const drop = (/** @type {ListRow} */ l, /** @type {string} */ why) => {
      Object.assign(l, { state: "dropped", endedAt: now, why });
      dropped += 1;
    };
    for (const l of list) {
      if (l.state === "dropped") continue;
      if (!written.has(l.id)) {
        drop(l, "Taken out of the skills file.");
        continue;
      }
      if (l.state !== "trying") continue;
      const c = this._compare(l, plans);
      if (enough(c.with) && enough(c.without)) {
        if (/** @type {number} */ (c.with.avgR) <= /** @type {number} */ (c.without.avgR)) drop(l, `Not better: ${c.with.n} plans with it averaged ${rText(/** @type {number} */ (c.with.avgR))}, ${c.without.n} without it ${rText(/** @type {number} */ (c.without.avgR))}.`);
      } else if (now - /** @type {number} */ (l.startedAt) > GIVE_UP_DAYS * DAY) drop(l, `Only ${c.with.n} scored plan${c.with.n === 1 ? "" : "s"} with it in ${GIVE_UP_DAYS} days: too few to judge.`);
    }
    const waiting = list.filter((l) => l.state === "waiting");
    let room = LIVE - list.filter((l) => l.state === "trying").length;
    if (waiting.length && room > 0 && enough(groupOf(plans.filter((/** @type {Plan} */ p) => p.at >= now - LOOK_BACK_DAYS * DAY)))) {
      for (const l of waiting) {
        if (room <= 0) break;
        Object.assign(l, { state: "trying", startedAt: now });
        started += 1;
        room -= 1;
      }
    }
    if (started || dropped) this._save(list);
    return { started, dropped };
  }

  /** For the page: what is tried, what waits, what was dropped and why, and how many older lessons are only kept. */
  status() {
    const list = this._list();
    const plans = this._plans();
    const written = this._inFile(list);
    const row = (/** @type {ListRow} */ l) => ({ text: l.text, by: l.by, at: l.at, since: l.startedAt });
    return {
      rule: `A lesson is tried only when there are ${PLANS} scored plans over ${DAYS} days to compare with, at most ${LIVE} at a time. It goes into about half of the strategist's requests, and is dropped when ${PLANS} plans with it were not better than the plans without it.`,
      trying: written.filter((l) => l.state === "trying").map((l) => ({ ...row(l), ...this._compare(l, plans) })),
      waiting: written.filter((l) => l.state === "waiting").map(row),
      dropped: list
        .filter((l) => l.state === "dropped")
        .slice(-15)
        .reverse()
        .map((l) => ({ ...row(l), endedAt: l.endedAt, why: l.why })),
      older: this.playbook.lessons().filter((line) => !list.some((l) => l.line === line)).length,
    };
  }
}

module.exports = { Lessons, groupOf, inThisHalf, PLANS, DAYS, LIVE };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./journal").Journal>} Journal */
/** @typedef {InstanceType<typeof import("./playbook").Playbook>} Playbook */
/** @typedef {{ at: number, day: string, r: number, lessons: string[] }} Plan */
/** @typedef {NonNullable<ReturnType<typeof groupOf>>} GroupOfOut */
/** @typedef {{ docs: FileDocs, playbook: Playbook, journal: Journal, now?: () => number }} ConstructorArgs */
/** @typedef {{ id: string, text: string, line: string, by: string, at: number, state: string, startedAt: number | null, endedAt: number | null, why: string }} ListRow */
