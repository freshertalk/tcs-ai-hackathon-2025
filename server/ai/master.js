"use strict";
// The AI switch (1 Jan 2027, the owner: "strictly after 3:35 PM on each trading day the AI will be turned off automatically without
// fail … weekends … market holidays … Zerodha is not connected … no activity … a new switch in the AI page, a super button").
//
// One switch over every AI feature of DrishtiAI that trades, researches or reviews. It is OFF until the owner turns it ON, and while it
// is OFF no request of these features reaches any AI company, free or paid, pressed or automatic (ai/engine.js asks here first). An
// answer already held is still shown. The desk's own engines, stops, trailing stops and exits use no AI and never look at this switch.
// The Academy, Vinaypedia, Loans and the Kundali pages are not trading and keep their own rule.
//
// IT TURNS ITSELF OFF   at 3:35 PM of a trading day; when a new day begins (so weekends and holidays start OFF); when Zerodha was
//                       connected and has been lost for five minutes; after thirty minutes in which the owner did nothing in DrishtiAI.
//                       Desk AI watching a stock the owner holds counts as use: a position is not left unwatched because the mouse rests.
// Nothing but the owner's press turns it ON, and a press counts on any day and at any hour; the rules above then end it again.
//
// No timer: the rules are worked out from the time of the press and the time of the last activity each time the switch is read, so a
// restart, a sleeping server or a missed tick cannot leave it ON.

const { AiError } = require("./client");
const { num, istDate } = require("../figures");

const NAME = "ai/master.json";
const IST = 5.5 * 3600000;
const CUT_MIN = 15 * 60 + 35;
const IDLE_MIN = 30;
const LOST_MS = 5 * 60000;
const WHY = {
  never: "It has not been switched on today.",
  hand: "You switched it off.",
  close: "It switched itself off at 3:35 PM, after the market closed.",
  day: "A new day begins with the AI off.",
  zerodha: "It switched itself off because Zerodha is not connected.",
  idle: `It switched itself off after ${IDLE_MIN} minutes without any activity.`,
};

class AiMaster {
  /**
   * @param isTradingDay  (YYYY-MM-DD) => boolean   @param zerodha  () => boolean: is Zerodha connected now?
   */
  constructor(/** @type {{ docs: FileDocs, now?: () => number, log?: Log, isTradingDay?: (date: string) => boolean, zerodha?: () => boolean, enforce?: boolean }} */ { docs, now = () => Date.now(), log = console, isTradingDay = () => true, zerodha = () => true, enforce = false }) {
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this.zerodha = zerodha;
    this.enforce = enforce; // false until the app turns it on: tests and tools that call the AI service directly are not held
    /** @type {() => string} */ this.parked = () => ""; // set by the app: why this server is not the live one (server/clone/standby.js)
    /** @type {Rec | null} */ this._rec = null;
  }

  _load() {
    if (!this._rec) {
      const r = this.docs.read(NAME, null);
      // a record that says ON without the times it is judged by is not obeyed: every read threw, and the switch could not be pressed
      const whole = r && typeof r === "object" && typeof r.on === "boolean" && (!r.on || (Number.isFinite(r.at) && Number.isFinite(r.seen)));
      this._rec = whole ? r : { on: false, at: 0, seen: 0, offAt: 0, why: "never", kite: false };
    }
    return /** @type {Rec} */ (this._rec);
  }
  _save() {
    this.docs.write(NAME, this._rec);
  }

  /** 3:35 PM of the day `ms` lies in, or null on a day without a session. */
  _cut(/** @type {number} */ ms) {
    const date = istDate(ms);
    return this.isTradingDay(date) ? Date.parse(`${date}T00:00:00Z`) - IST + CUT_MIN * 60000 : null;
  }

  /** Is it ON now? The rules that end it are applied here. */
  on() {
    const r = this._load();
    if (!r.on || this.parked()) return false;
    const now = this.now();
    const cut = this._cut(r.at);
    const idle = Math.max(r.at, r.seen) + IDLE_MIN * 60000;
    if (num(cut) && r.at < cut && now >= cut && cut <= idle) return this._end("close", cut);
    if (now >= idle) return this._end("idle", idle);
    if (istDate(now) !== istDate(r.at)) return this._end("day", now);
    let kite = true;
    try {
      kite = this.zerodha();
    } catch (_) {
      kite = false;
    }
    // since when Zerodha is missing is kept in the record: a restart began the five minutes again (1 Jan 2027)
    if (kite) {
      if (!r.kite || r.lost) {
        Object.assign(r, { kite: true, lost: 0 });
        this._save();
      }
    } else if (r.kite) {
      if (!(Number(r.lost) > 0)) {
        r.lost = now;
        this._save();
      }
      if (now - Number(r.lost) >= LOST_MS) return this._end("zerodha", now);
    }
    return true;
  }
  _end(/** @type {Why} */ why, /** @type {number} */ at) {
    const r = this._load();
    Object.assign(r, { on: false, offAt: at, why, lost: 0 });
    this._save();
    this.log.log(`[ai] the AI switch is OFF (${why})`);
    return false;
  }

  /** The owner's press. */
  set(/** @type {boolean} */ on) {
    const now = this.now();
    if (!on) {
      if (this.on()) this._end("hand", now);
      return this.status();
    }
    if (!this.on()) {
      this._rec = { on: true, at: now, seen: now, offAt: 0, why: "", kite: false };
      this._save();
      this.log.log("[ai] the AI switch is ON");
      this.on(); // notes whether Zerodha is connected
    }
    return this.status();
  }

  /** The owner did something in DrishtiAI just now. Written at most once a minute. */
  touch() {
    const r = this._load();
    const now = this.now();
    if (!r.on || now - r.seen < 60000 || !this.on()) return;
    r.seen = now;
    this._save();
  }

  /** May an AI request of a trading feature go out? */
  allows() {
    return !this.enforce || this.on();
  }
  /** Throws while it is OFF. */
  check() {
    if (this.allows()) return;
    throw new AiError("The AI is switched off. Turn it on with the AI switch at the top of the AI page (/vdesk/ai), then ask again. Prices, levels, stops and exits need no AI and go on as always.", "ai_off", 409);
  }

  /** What the pages show; it changes only when the switch does (the live channel compares it). */
  status() {
    const on = this.allows();
    const r = this._load();
    const cut = on && r.on ? this._cut(r.at) : null;
    return {
      on,
      since: r.on ? new Date(r.at).toISOString() : null,
      offAt: !r.on && r.offAt ? new Date(r.offAt).toISOString() : null,
      why: on ? "" : WHY[/** @type {Why} */ (r.why)] || WHY.never,
      closes: num(cut) && r.at < cut, // will 3:35 PM of today end it?
      idleMin: IDLE_MIN,
    };
  }
}

module.exports = { AiMaster, IDLE_MIN };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {keyof typeof WHY} Why */
/** on; when it was pressed ON; the owner's last activity; when it went OFF and why; was Zerodha connected while it was ON? (times in ms) @typedef {{ on: boolean, at: number, seen: number, offAt: number, why: string, kite: boolean, lost?: number }} Rec */
