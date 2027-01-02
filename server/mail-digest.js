"use strict";
// The e-mail of the hour (2 Jan 2027, the owner: "send email with consolidated all the news … must trigger 8 AM, 9 AM on each hour till
// 4 PM … may send email anytime when it feels to send … if any email will be unable to send, in next retry include all and send together").
//
//   WHAT     every message that goes to the phone is also kept here (notify.js); the mail holds all of them since the last one, with the
//            market, the positions, the news, NSE's filings and what comes next (mail-facts.js), written by rule (mail-words.js).
//   WHEN     a trading day: 8 AM, 9 AM … 4 PM, and 7:30 PM with the day's flows, deals and results. A day without trading: 9 AM when
//            something came in, 7:30 PM also before a session. In between, at once (within a minute) when something is urgent: a guard, a
//            rejected exit, the desk needing its owner, bad news on an open position; or when eight messages wait for twenty minutes.
//   NEVER LOST  a message leaves the list only once the mail server has taken the mail it is in, also through a restart. A mail that fails
//            is tried again after 1, 2, 5, 10 and then every 15 minutes, and at each full hour; the one that gets through holds everything.
//   CLOCK    no timer of its own: it is asked every 15 seconds by the price alerts' watch (alert-watch.js `beside`).
//
// It sends to the owner's own address through the owner's own mail server (mailer.js). Nothing here can trade.

const { istDate } = require("./figures");
const { ACTION } = require("./messages");
const { clockAt } = require("./market/session");
const { mailFacts, worthIt } = require("./mail-facts");
const { compose } = require("./mail-words");

const NAME = "notify/mail-digest.json";
const IST = 5.5 * 3600000;
const MIN = 60000;
const KEEP = 500;
const KEEP_MS = 4 * 86400000; // a mail that cannot go out for four days: the oldest messages are given up, and it is said how many
const GATHER_MS = 40000; // what belongs to one moment goes in one mail
const URGENT_GAP_MS = 5 * MIN;
const MANY = 8;
const MANY_GAP_MS = 20 * MIN;
const AGAIN = [1, 2, 5, 10, 15].map((m) => m * MIN);
const EVENING = 19 * 60 + 30;
const hourName = (/** @type {number} */ h) => (h === 12 ? "12 noon" : h < 12 ? `${h} AM` : `${h - 12} PM`);

/** @type {[number, number, string][]} from (minutes of the day), until, what the mail is called */
const SESSION_DAY = [...Array.from({ length: 9 }, (_, i) => /** @type {[number, number, string]} */ ([(8 + i) * 60, (9 + i) * 60, `${hourName(8 + i)} update`])), [EVENING, 23 * 60, "evening summary"]];
/** @type {[number, number, string][]} */
const QUIET_DAY = [[9 * 60, 12 * 60, "morning note"], [EVENING, 23 * 60, "evening note"]];

class MailDigest {
  /**
   * @param mailer  mailer.js · @param to the owner's address · @param name () => the name to speak to · @param sources what mail-facts.js reads
   * @param alerts  (seq) => the bell's list after that number, for what was shown in the app and not on the phone
   */
  constructor(/** @type {ConstructorArgs} */ { docs, mailer, to, name = () => "", sources, alerts = null, url = () => "", now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.mailer = mailer;
    this.to = to;
    this.name = name;
    this.sources = sources;
    this.alerts = alerts;
    this.url = url;
    this.now = now;
    this.log = log;
    /** @type {() => string} */ this.parked = () => ""; // set by the app: why this server is not the live one (server/clone/standby.js)
    /** @type {Promise<Sent> | null} */ this.busy = null;
    /** @type {State | null} */ this._s = null;
  }

  /** @returns {State} */
  _state() {
    if (!this._s) {
      const d = this.docs.read(NAME, null);
      this._s = { on: !d || d.on !== false, seq: (d && Number(d.seq)) || 0, items: d && Array.isArray(d.items) ? d.items : [], dropped: (d && d.dropped) || 0, slot: (d && d.slot) || "", sentAt: (d && d.sentAt) || 0, subject: (d && d.subject) || "", bell: d && Number.isFinite(d.bell) ? d.bell : null, fail: (d && d.fail) || null };
    }
    return this._s;
  }
  _save() {
    this.docs.write(NAME, this._s);
  }

  /** Will mail go out: switched on, and the mail server filled in under Email & sign-in? */
  on() {
    return this._state().on && this.mailer.configured() && !this.parked();
  }

  set(/** @type {{ on?: boolean }} */ { on } = {}) {
    if (typeof on === "boolean") this._state().on = on;
    this._save();
    return this.status();
  }

  status() {
    const s = this._state();
    return {
      on: s.on,
      ready: this.mailer.configured(),
      waiting: s.items.length,
      lastSent: s.sentAt ? new Date(s.sentAt).toISOString() : null,
      lastSubject: s.subject,
      lastError: s.fail ? s.fail.error : "",
      tryAgain: s.fail ? new Date(s.fail.next).toISOString() : null,
      next: this._next(this.now()),
    };
  }

  /** One message, as it went to the phone: its first line is the title, the time line at its end is left out. */
  note(/** @type {unknown} */ said, /** @type {string} */ kind = "alerts") {
    const s = this._state();
    if (!s.on) return;
    const now = this.now();
    const lines = String(said).replace(/\*(\S[^*\n]*\S|\S)\*/g, "$1").split("\n").map((l) => l.trim()).filter((l) => l && !/^DrishtiAI · \d/.test(l));
    if (!lines.length) return;
    const mark = lines[0];
    const title = mark.replace(/^[^\p{L}\p{N}₹+−(]+/u, "").slice(0, 200);
    const badNews = lines.includes(ACTION["news-held-bad"]);
    const level = mark.startsWith("🛑") ? "danger" : badNews || /^(⚠|🔴|🔑)/u.test(mark) ? "warn" : "info";
    if (s.items.some((i) => i.title === title && now - i.at < 2 * MIN)) return; // the same, said on a second way
    const hot = level !== "info" && (kind === "ops" || badNews || mark.startsWith("🔑"));
    s.items.push({ id: (s.seq += 1), at: now, kind, level, title, body: lines.slice(1).join("\n").slice(0, 600), ...(hot ? { hot: true } : {}) });
    const old = s.items.filter((i) => i.at < now - KEEP_MS).length;
    const cut = Math.max(old, s.items.length - KEEP);
    if (cut > 0) {
      s.items.splice(0, cut);
      s.dropped += cut;
    }
    this._save();
  }

  /** The mail that is due at this moment, or null. @returns {Due | null} */
  _due(/** @type {number} */ now) {
    const s = this._state();
    const t = new Date(now + IST);
    const day = istDate(now);
    const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
    const trading = this.sources.isTradingDay(day);
    const slot = (trading ? SESSION_DAY : QUIET_DAY).find(([from, until]) => mins >= from && mins < until);
    if (slot && s.slot !== `${day}|${slot[0]}`) return { kind: "hour", label: slot[2], slot: `${day}|${slot[0]}`, soft: !trading };
    if (s.fail) return now >= s.fail.next ? { kind: s.fail.kind, label: s.fail.label, slot: "", soft: false, again: true } : null;
    const hot = s.items.filter((i) => i.level === "danger" || i.hot);
    if (hot.length && now - hot[0].at >= GATHER_MS && now - s.sentAt >= URGENT_GAP_MS) return { kind: "urgent", label: "urgent update", slot: "", soft: false };
    if (s.items.length >= MANY && now - s.sentAt >= MANY_GAP_MS && now - s.items[0].at >= MANY_GAP_MS) return { kind: "many", label: `${clockAt(now)} update`, slot: "", soft: false };
    return null;
  }

  /** When the next mail of the clock comes: "11 AM", "7:30 PM", "8 AM on Mon, 4 Jan". */
  _next(/** @type {number} */ now) {
    const t = new Date(now + IST);
    const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
    const say = (/** @type {number} */ m) => (m === EVENING ? "7:30 PM" : hourName(m / 60));
    for (let i = 0; i < 12; i += 1) {
      const at = now + i * 86400000;
      const day = istDate(at);
      const slot = (this.sources.isTradingDay(day) ? SESSION_DAY : QUIET_DAY.slice(1)).find(([from]) => i > 0 || from > mins);
      if (slot && (this.sources.isTradingDay(day) || this.sources.isTradingDay(istDate(at + 86400000)))) return `${say(slot[0])}${i ? ` on ${new Date(at + IST).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })}` : ""}`;
    }
    return "";
  }

  /** Asked every 15 seconds. */
  look() {
    if (this.busy || !this.on()) return null;
    const due = this._due(this.now());
    return due ? this._run(due).catch(() => null) : null;
  }

  /** The owner's press on "Send now": the same mail, at once. */
  async sendNow() {
    if (this.busy) await this.busy.catch(() => null);
    const now = this.now();
    if (!this.mailer.configured()) throw Object.assign(new Error("E-mail is not set up yet: fill in the mail server under Email & sign-in first."), { code: "mail_not_sent", status: 409 });
    const r = await this._run({ kind: "now", label: `${clockAt(now)} update`, slot: "", soft: false });
    if (!r.sent) throw Object.assign(new Error(r.reason || "The e-mail could not be sent."), { code: "mail_not_sent", status: 502 });
    return this.status();
  }

  _run(/** @type {Due} */ due) {
    this.busy = this._send(due).finally(() => (this.busy = null));
    return this.busy;
  }

  /** What the bell showed and the phone was not told (a kind that is switched off): told in the mail all the same. @returns {{ seq: number | null, items: Item[] }} */
  _bell(/** @type {State} */ s, /** @type {number} */ now) {
    if (!this.alerts) return { seq: s.bell, items: [] };
    const r = this.alerts(s.bell || 0);
    const since = Math.max(s.sentAt, now - 86400000);
    const items = r.items.map((a) => ({ id: 0, at: Date.parse(a.at), kind: a.kind, level: a.level === "ok" ? "info" : a.level, title: a.title, body: a.body, symbol: a.symbol }));
    return {
      seq: r.seq,
      items: items.filter((a) => a.at > since && !s.items.some((i) => Math.abs(i.at - a.at) < 3 * MIN && (a.symbol ? i.title.includes(a.symbol) || i.body.includes(a.symbol) : i.title === a.title))),
    };
  }

  /** @returns {Promise<Sent>} */
  async _send(/** @type {Due} */ due) {
    const s = this._state();
    const now = this.now();
    // the hour is taken before the mail is written: whatever happens next, the same hour is not begun twice
    if (due.slot) {
      s.slot = due.slot;
      this._save();
    }
    const upTo = s.seq;
    const late = s.fail ? s.fail.late : [];
    try {
      const facts = await mailFacts(this.sources, { since: s.sentAt ? Math.max(s.sentAt, now - KEEP_MS) : now - 86400000, now });
      const bell = this._bell(s, now);
      const items = [...s.items.filter((i) => i.id <= upTo), ...bell.items].sort((a, b) => a.at - b.at);
      if (due.soft && !late.length && !items.length && !worthIt(facts) && !(due.label === "evening note" && this.sources.isTradingDay(istDate(now + 86400000)))) return { sent: false, reason: "nothing_new" };
      if (s.dropped) items.unshift({ id: 0, at: now, kind: "ops", level: "warn", title: `${s.dropped} older messages are not in this e-mail`, body: "They waited longer than the list holds; they are under Alerts in the app." });
      const m = compose(facts, items, { name: this.name(), label: due.label, kind: due.kind, at: now, late: late.filter((l) => l !== due.label), url: this.url(), next: this._next(now) });
      await this.mailer.send({ to: this.to, ...m });
      s.items = s.items.filter((i) => i.id > upTo); // what came while it was on its way waits for the next
      Object.assign(s, { sentAt: now, subject: m.subject, fail: null, dropped: 0, bell: bell.seq });
      this._save();
      return { sent: true };
    } catch (err) {
      const n = s.fail ? s.fail.n + 1 : 1;
      const error = String((err && err.message) || err).replace(this.to, "your address").slice(0, 200);
      s.fail = { n, next: now + AGAIN[Math.min(n, AGAIN.length) - 1], error, label: due.label, kind: due.kind, late: [...new Set([...late, due.label])].slice(-24) };
      this._save();
      this.log.log(`[mail] the ${due.label} could not be sent (try ${n}): ${error}`);
      return { sent: false, reason: error };
    }
  }
}

module.exports = { MailDigest };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./mail-words").Item} Item */
/** @typedef {{ on: boolean, seq: number, items: Item[], dropped: number, slot: string, sentAt: number, subject: string, bell: number | null, fail: { n: number, next: number, error: string, label: string, kind: string, late: string[] } | null }} State */
/** @typedef {{ kind: string, label: string, slot: string, soft: boolean, again?: boolean }} Due */
/** @typedef {{ sent: boolean, reason?: string }} Sent */
/** @typedef {{ docs: FileDocs, mailer: { configured: () => boolean, send: (m: { to: string, subject: string, text: string, html: string }) => Promise<unknown> }, to: string, name?: () => string, sources: import("./mail-facts").Sources, alerts?: ((seq: number) => { seq: number, items: { at: string, kind: string, level: string, title: string, body: string, symbol: string }[] }) | null, url?: () => string, now?: () => number, log?: Log }} ConstructorArgs */
