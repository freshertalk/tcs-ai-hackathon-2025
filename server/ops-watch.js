"use strict";
// The desk's own troubles, told to the owner (30 Dec 2026). A missing login, a silent stream, a save the database did not take,
// a full disk, a failed evening of learning: each used to stand on a page nobody had open, and was found by its consequences.
//
//   WHEN    on a trading day from 7:00 AM to 11:00 PM; one look every 15 seconds, on the price alerts' timer (alert-watch.js)
//   WHAT    the exchange itself, when nothing trades on a presumed trading day; the Zerodha login at 8:30, 8:50 and 9:10; the live prices; saves; free disk; learning and backups; the recorder
//   HOW OFTEN  once when it begins and once when it is over; one that comes and goes is told at most every 30 minutes
//   WHERE   `tell` (app.js): the bell in the app, Telegram and WhatsApp when they are set up, and e-mail when it is
//
// It reads only. What it has told is kept, so a restart in the middle of a trouble neither repeats it nor forgets its end.

const fs = require("node:fs");

const NAME = "system/ops-watch.json"; // { login: { date, told: [510, …] }, kinds: { feed: { since, saidAt, told } }, behind: { duty: since } }
const IST = 5.5 * 3600000;
const MIN = 60000;
const FROM = 7 * 60;
const TO = 23 * 60;
const AGAIN_MS = 30 * MIN;
const LOGIN_AT = [8 * 60 + 30, 8 * 60 + 50, 9 * 60 + 10];
const LOGIN_FOR = 20; // minutes: a server that starts a little late still says it
const OPEN = 9 * 60 + 15;
const CLOSE = 15 * 60 + 30;
const SILENT_MS = 30000;
const DISK_GB = 3;
const OVERDUE_MS = 12 * 3600000;
const RECORDER_MS = 5 * MIN;

const { istDate } = require("./figures");
const minuteOf = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / MIN);
const ago = (/** @type {number} */ ms) => (ms < 90000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / MIN)} minutes`);

class OpsWatch {
  /**
   * @param tell       ({ id, level, title, body, over }) → the message goes out on every channel there is
   * @param page       the private area's address, for "open … and log in"
   * @param freeBytes  () → free bytes where the data is kept
   * @param falling    () → the names of what has dropped in the evening's measure, or null before there is one
   * @param answers    () → { all, bad }: requests answered since the start, and those with a server error
   */
  constructor(/** @type {ConstructorArgs} */ { docs = null, market = null, recorder = null, supervisor = null, dataDir = "", freeBytes = null, falling = null, answers = null, isTradingDay = () => true, tell = () => {}, page = "/vdesk", now = () => Date.now(), log = console } = /** @type {ConstructorArgs} */ ({})) {
    this.docs = docs;
    this.market = market;
    this.recorder = recorder;
    this.supervisor = supervisor;
    this.isTradingDay = isTradingDay;
    this.falling = falling;
    this.answers = answers;
    this.tell = tell;
    this.page = page;
    this.now = now;
    this.log = log;
    this.freeBytes =
      freeBytes ||
      (() => {
        const s = fs.statfsSync(dataDir);
        return s.bavail * s.bsize;
      });
    /** @type {Index | null} */ this.index = null; // { day, traded, at }: has NIFTY 50 moved since 9:15, by its own quote? traded is null when it could not be read
    this.seenFrom = 0; // the first look of this session with stocks asked for: a stream that never spoke is counted from here
    // each check: undefined = cannot be said now, "" = in order, else what is wrong. `hold`: it must last this long before it is told
    /** @type {Check[]} */ this.checks = [
      { id: "closed", title: "The exchange looks closed", over: "The exchange is trading", level: "warn", read: (/** @type {number} */ t, /** @type {number} */ m) => this._closed(t, m) },
      { id: "feed", title: "Live prices have stopped", over: "Live prices are back", level: "danger", read: (/** @type {number} */ t, /** @type {number} */ m) => this._feed(t, m) },
      { id: "recorder", title: "The market is not being recorded", over: "The market is being recorded again", level: "warn", hold: RECORDER_MS, read: (/** @type {number} */ t, /** @type {number} */ m) => this._recorder(t, m) },
      { id: "save", title: "A record could not be saved", over: "Everything is saved again", level: "danger", hold: MIN, read: () => this._save() },
      { id: "disk", title: "The server's disk is nearly full", over: "The server has disk space again", level: "danger", read: () => this._disk() },
      { id: "duty", title: "Learning or a backup did not finish", over: "Learning and backups are up to date again", level: "warn", read: (/** @type {number} */ t) => this._duty(t) },
      // 2 Jan 2027: the evening's measure set beside the one before (market/accuracy.js), and the share of requests the server failed
      { id: "accuracy", title: "Accuracy has dropped", over: "Accuracy is back at its usual level", level: "warn", read: (/** @type {number} */ t) => this._accuracy(t) },
      { id: "errors", title: "The server is failing requests", over: "The server answers normally again", level: "danger", hold: 2 * MIN, read: (/** @type {number} */ t) => this._errors(t) },
    ];
    this.s = (docs && docs.read(NAME, null)) || {};
    this.s.kinds = this.s.kinds || {};
    this.s.behind = this.s.behind || {};
    delete this.s.kinds.save; // what waited to be saved left with the process before this one: its end cannot be known
  }

  /** One look. @returns the messages sent */
  look() {
    const t = this.now();
    const m = minuteOf(t);
    if (!this.isTradingDay(istDate(t)) || m < FROM || m >= TO) return [];
    /** @type {Said[]} */ this.out = [];
    this.changed = false;
    this._login(t, m);
    for (const c of this.checks) this._one(c, t, m);
    if (this.changed && this.docs) this.docs.write(NAME, this.s);
    return this.out;
  }

  _one(/** @type {Check} */ c, /** @type {number} */ t, /** @type {number} */ m) {
    let wrong;
    try {
      wrong = c.read(t, m);
    } catch (err) {
      return; // a check that cannot be made says nothing
    }
    const k = this.s.kinds[c.id];
    if (!wrong) {
      if (!k || !k.since) return;
      // told and over: say so. Not told (it passed in a moment), or not to be known any more (the session ended): no word
      if (k.told && wrong === "") this._say({ id: c.id, level: "ok", title: c.over, body: `It lasted ${ago(t - k.since)}.`, over: true }, t);
      this.s.kinds[c.id] = { saidAt: k.saidAt || 0 };
      this.changed = true;
      return;
    }
    const cur = k && k.since ? k : { since: t, saidAt: (k && k.saidAt) || 0, told: false };
    if (cur !== k) {
      this.s.kinds[c.id] = cur;
      this.changed = true;
    }
    if (cur.told || t - cur.since < (c.hold || 0) || t - cur.saidAt < AGAIN_MS) return;
    cur.told = true;
    cur.saidAt = t;
    this.changed = true;
    this._say({ id: c.id, level: c.level, title: c.title, body: wrong, over: false }, t);
  }

  _say(/** @type {Msg} */ msg, /** @type {number} */ t) {
    const x = { ...msg, at: new Date(t).toISOString() };
    this.out.push(x);
    this.log.log(`[ops] ${x.title}: ${x.body}`);
    Promise.resolve()
      .then(() => this.tell(x))
      .catch((err) => this.log.error(`[ops] could not tell: ${err && err.message ? err.message : err}`));
  }

  /* ---------------------------------------------------------------- the checks */
  /** Not logged in at 8:30, 8:50 and 9:10: once each. */
  _login(/** @type {number} */ t, /** @type {number} */ m) {
    const at = [...LOGIN_AT].reverse().find((x) => m >= x && m < x + LOGIN_FOR);
    if (!at) return;
    const k = this.market && this.market.kiteState ? this.market.kiteState() : null;
    if (!k || !k.configured || k.connected) return;
    const date = istDate(t);
    if (!this.s.login || this.s.login.date !== date) this.s.login = { date, told: [] };
    if (this.s.login.told.includes(at)) return;
    this.s.login.told.push(at);
    this.changed = true;
    const left = OPEN - m;
    this._say({ id: "login", level: at === LOGIN_AT[0] ? "warn" : "danger", title: "Zerodha is not logged in", body: `Open ${this.page} and log in${left > 0 ? ` before 9:15 (${left} minutes left)` : " now"}: every live price, the recorder and the guards wait for it.`, over: false }, t);
  }

  _live(/** @type {number} */ m) {
    return m >= OPEN && m < CLOSE && Boolean(this.market) && /** @type {MarketService} */ (this.market).mode() === "kite";
  }

  /**
   * A closure no calendar knew (30 Dec 2026): not one price on the stream since 9:15, and NIFTY 50's own quote still stands at
   * the last session's time. Only said: nothing is switched off by it, and the first price takes it back.
   * "ask" while the quote is on its way, "closed", or "" (it trades, or it cannot be known)
   */
  _exchange(/** @type {number} */ t, /** @type {number} */ m) {
    const tk = this.market && this.market.ticker;
    const day = istDate(t);
    if (!tk || !this._live(m) || typeof (/** @type {MarketService} */ (this.market).quotes) !== "function" || (tk.tickAt || 0) >= Date.parse(`${day}T09:15:00+05:30`)) return "";
    if (!this.index || this.index.day !== day || t - this.index.at >= MIN) {
      const was = this.index && this.index.day === day ? this.index : null;
      const mine = (this.index = { day, at: t, traded: was ? was.traded : undefined });
      Promise.resolve()
        .then(() => /** @type {MarketService} */ (this.market).quotes(["NIFTY 50"]))
        .then((r) => {
          const when = String(r.quotes["NIFTY 50"]?.time || "");
          mine.traded = when ? when.slice(0, 10) === day && when.slice(11, 16) >= "09:15" : null;
        })
        .catch(() => (mine.traded = null));
    }
    if (this.index.traded === undefined) return "ask";
    return this.index.traded === false ? "closed" : "";
  }

  _closed(/** @type {number} */ t, /** @type {number} */ m) {
    if (!this._live(m)) return undefined;
    const shut = m >= OPEN + 5 && this._exchange(t, m) === "closed";
    /** @type {MarketService} */ (this.market).looksClosed = shut ? istDate(t) : "";
    return shut ? "Nothing has traded since 9:15 and NIFTY 50 still stands at its last session, though the calendar has a trading day today. Look at nseindia.com. The desk goes on by itself when prices move." : "";
  }

  /** No tick on the stream for 30 seconds while stocks are asked for. */
  _feed(/** @type {number} */ t, /** @type {number} */ m) {
    const tk = this.market && this.market.ticker;
    if (!tk || !this._live(m) || !tk.refs || !tk.refs.size) {
      this.seenFrom = 0;
      return undefined;
    }
    if (!this.seenFrom || istDate(this.seenFrom) !== istDate(t)) this.seenFrom = t;
    const quiet = t - Math.max(tk.tickAt || 0, this.seenFrom);
    if (quiet < SILENT_MS) return "";
    if (tk.state !== "denied" && this._exchange(t, m)) return undefined; // the exchange itself is silent, or that is being asked
    if (tk.state === "denied") return `Zerodha refused the stream. Open ${this.page} and log in to Kite again.`;
    return `No price has come in for ${ago(quiet)}. What the screen shows is old: use Kite until prices move again. The desk reconnects by itself.`;
  }

  _recorder(/** @type {number} */ t, /** @type {number} */ m) {
    if (!this.recorder || m < OPEN + 2 || m >= CLOSE) return undefined;
    const st = this.recorder.status();
    if (st.state === "needs-zerodha") return `Zerodha is not logged in. Open ${this.page} and log in: minutes missed cannot be read afterwards.`;
    if (st.state !== "recording") return undefined;
    const last = st.today && st.today.last ? Date.parse(st.today.last) : 0;
    if (t - last < RECORDER_MS) return "";
    return `No minute has been read ${last ? `for ${ago(t - last)}` : "yet today"}${
      st.error
        ? ` (${String(st.error)
            .replace(/^\S+Z /, "")
            .slice(0, 120)})`
        : ""
    }. Minutes missed cannot be read afterwards: see ${this.page} → Automation.`;
  }

  _save() {
    if (!this.docs || typeof this.docs.unsaved !== "function") return undefined;
    const u = this.docs.unsaved();
    if (!u) return "";
    return `The database did not take ${u.names.slice(0, 3).join(", ")}${u.names.length > 3 ? ` and ${u.names.length - 3} more` : ""} (${String(u.error).slice(0, 100)}). It is tried again every minute. Do not restart the server before it is saved; check that MongoDB runs.`;
  }

  _disk() {
    const gb = this.freeBytes() / 1073741824;
    if (!Number.isFinite(gb)) return undefined;
    return gb >= DISK_GB ? "" : `${gb.toFixed(1)} GB is free. Delete old backups under ${this.page} → Data & backups, or logs with "pm2 flush": a full disk stops every save.`;
  }

  /** A duty of the supervisor that failed, or has been behind for half a day (what waits for the login or the close is not counted). */
  _duty(/** @type {number} */ t) {
    if (!this.supervisor) return undefined;
    if (this._dutyAt && t - this._dutyAt < 5 * MIN) return this._dutyWas; // asking every duty takes a moment
    this._dutyAt = t;
    const duties = this.supervisor.status().duties;
    const was = this.s.behind;
    this.s.behind = Object.fromEntries(duties.filter((/** @type {Duty} */ d) => d.state === "behind").map((/** @type {Duty} */ d) => [d.id, was[d.id] || t]));
    if (JSON.stringify(was) !== JSON.stringify(this.s.behind)) this.changed = true;
    const bad = duties.filter((/** @type {Duty} */ d) => d.state === "failed" || t - (this.s.behind[d.id] || t) > OVERDUE_MS);
    this._dutyWas = bad.length
      ? `${bad
          .slice(0, 3)
          .map((/** @type {Duty} */ d) => `${d.name}: ${d.state === "failed" ? `failed (${String(d.lastError).slice(0, 100)})` : `waiting since ${new Date(this.s.behind[d.id] + IST).toISOString().slice(11, 16)} (${d.reason})`}`)
          .join("; ")}${bad.length > 3 ? `; and ${bad.length - 3} more` : ""}. It is tried again by itself: see ${this.page} → Automation.`
      : "";
    return this._dutyWas;
  }

  _accuracy(/** @type {number} */ t) {
    if (!this.falling) return undefined;
    if (!this._fell || t - this._fell.t >= 5 * MIN) this._fell = { t, names: this.falling() }; // it changes once an evening
    const falling = this._fell.names;
    if (!falling) return undefined; // not measured yet
    return falling.length ? `${falling.join(", ")}: the last 20 sessions are below the ones before by more than chance. Nothing was changed by itself: see ${this.page} → Record → Health and accuracy.` : "";
  }

  /** More than one request in twenty answered with a server error, over the last five minutes or more. */
  _errors(/** @type {number} */ t) {
    if (!this.answers) return undefined;
    const now = { t, ...this.answers() };
    const seen = (this._answers = [...(this._answers || []).filter((/** @type {{ t: number, all: number, bad: number }} */ x) => x.all <= now.all), now]); // smaller: counted afresh after a restart
    while (seen.length > 2 && t - seen[1].t >= 5 * MIN) seen.shift();
    const all = now.all - seen[0].all;
    const bad = now.bad - seen[0].bad;
    if (t - seen[0].t < 5 * MIN || all < 40) return undefined;
    return bad / all > 0.05 ? `${bad} of the last ${all} requests failed on the server.` : "";
  }

  /** What is wrong now, for Site health. */
  status() {
    return Object.entries(this.s.kinds)
      .filter(([, k]) => k.since && k.told)
      .map(([id, k]) => ({ id, title: /** @type {Check} */ (this.checks.find((c) => c.id === id)).title, since: new Date(k.since).toISOString() }));
  }
}

module.exports = { OpsWatch, NAME };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./recorder").Recorder>} Recorder */
/** @typedef {InstanceType<typeof import("./supervisor").Supervisor>} Supervisor */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ docs?: (FileDocs & { unsaved?: () => { names: string[], error: unknown } | null }) | null, market?: MarketService | null, recorder?: Recorder | null, supervisor?: Supervisor | null, dataDir?: string, freeBytes?: (() => number) | null, falling?: (() => string[] | null) | null, answers?: (() => { all: number, bad: number }) | null, isTradingDay?: (d: string) => boolean, tell?: (x: Said) => unknown, page?: string, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ id: string, title: string, over: string, level: string, read: (t: number, m: number) => string | undefined, hold?: number }} Check */
/** @typedef {{ id: string, level: string, title: string, body: string, over: boolean }} Msg */
/** @typedef {Msg & { at: string }} Said  a message as it is told */
/** @typedef {{ day: string, at: number, traded: boolean | null | undefined }} Index */
/** @typedef {{ id: string, name: string, state: string, lastError?: string, reason: string }} Duty */
