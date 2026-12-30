"use strict";
// The daily check (28 December 2026): two short reports by themselves, no page open. — docs/architecture/45-the-daily-check.md
//
//   8:50 AM   READY TO TRADE?  the login, last session's data, the learning, the loss limits, forecasts that broke their promise; and what is special
//             today: an expiry, ex-dates, stocks in the F&O ban. If something was missing, it looks again from 9:05 and says whether it is fixed
//   7:00 PM   DID THE FORECASTS KEEP THEIR PROMISES?  (market/promises.js), and which changed since the evening before
//
// To the phone (the "day report" messages) and to Site health; no popup. It reads only: it cannot place an order and asks no AI.

const { judge } = require("./market/promises");

const DOC = "automation/daily-check.json"; // { morning: { date, at, look, ready, checks, notes }, evening: { date, at, rows }, past: [{ date, broken }] }
const IST = 5.5 * 3600000;
const FIRST = 530; // 8:50
const AGAIN = 545; // 9:05
const UNTIL = 560; // 9:20: after that it is no morning report
const EVENING = 1140; // 19:00, once the evening's learning is over
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minuteOf = (ms) => Math.floor(((ms + IST) % 86400000) / 60000);

class DailyCheck {
  /**
   * @param checks   () → [{ id, name, read: () => { ok, text, fix? } }]      @param notes () → [() => string or ""] what is special today
   * @param promises () → [{ id, name, promise, days }]                       @param tell  (text) → sends it to the phone
   */
  constructor({ docs, checks = () => [], notes = () => [], promises = () => [], lastSession, isTradingDay = () => true, tell = () => {}, now = () => Date.now(), log = console }) {
    Object.assign(this, { docs, checks, notes, promises, lastSession, isTradingDay, tell, now, log });
  }
  view() {
    return this.docs.read(DOC, null) || { morning: null, evening: null, past: [] };
  }
  /** The last evening's verdict on one forecast's promise (market/promises.js judge), or null. */
  promise(id) {
    return ((this.view().evening || {}).rows || []).find((r) => r.id === id) || null;
  }
  /** This morning's report in short, for the Desk: { ready, missing: [text], notes }, or null before it is made. */
  today() {
    const m = this.view().morning;
    if (!m || m.date !== istDate(this.now())) return null;
    return { at: m.at, ready: m.ready, missing: m.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.text}`), notes: m.notes };
  }
  /** Why the morning report should be made now, or "". */
  morningDue() {
    const t = this.now();
    const today = istDate(t);
    const m = minuteOf(t);
    if (m < FIRST || m >= UNTIL || !this.isTradingDay(today)) return "";
    const s = this.view().morning;
    if (!s || s.date !== today) return "this morning's check has not been made";
    return !s.ready && s.look < 2 && m >= AGAIN ? "something was missing at the first look" : "";
  }
  /** Why the evening report should be made now, or "". */
  eveningDue() {
    const t = this.now();
    const last = this.lastSession();
    const s = this.view().evening;
    if (!last || (s && s.date >= last)) return "";
    return istDate(t) > last || minuteOf(t) >= EVENING ? `the forecasts of ${last} have not been held to their promise` : "";
  }

  morning() {
    const t = this.now();
    const today = istDate(t);
    const rec = this.view();
    const second = Boolean(rec.morning && rec.morning.date === today);
    const checks = this.checks().map((c) => {
      try {
        const r = c.read();
        return { id: c.id, name: c.name, ok: Boolean(r.ok), text: r.text, fix: r.ok ? "" : r.fix || "" };
      } catch (err) {
        return { id: c.id, name: c.name, ok: false, text: "could not be read", fix: "" };
      }
    });
    const notes = this.notes()
      .map((f) => {
        try {
          return f() || "";
        } catch (_) {
          return "";
        }
      })
      .filter(Boolean);
    const bad = checks.filter((c) => !c.ok);
    const ready = bad.length === 0;
    this.docs.write(DOC, { ...rec, morning: { date: today, at: new Date(t).toISOString(), look: second ? 2 : 1, ready, checks, notes } });
    const head = ready ? (second ? "✅ Now ready to trade" : "✅ Ready to trade") : `⚠️ Not ready yet: ${bad.length} to look at`;
    this._send([head, ...bad.map((c) => `• ${c.name}: ${c.text}${c.fix ? `. ${c.fix}` : ""}`), ...(second ? [] : notes.map((n) => `📌 ${n}`))]);
    return { ready, missing: bad.length };
  }

  evening() {
    const rec = this.view();
    const date = this.lastSession();
    const was = new Map(((rec.evening && rec.evening.rows) || []).map((r) => [r.id, r.verdict]));
    const rows = this.promises().map(judge);
    const broken = rows.filter((r) => r.verdict === "broken");
    const back = rows.filter((r) => was.get(r.id) === "broken" && r.verdict !== "broken");
    this.docs.write(DOC, { ...rec, evening: { date, at: new Date(this.now()).toISOString(), rows }, past: [{ date, broken: broken.map((r) => r.id) }, ...(rec.past || []).filter((p) => p.date !== date)].slice(0, 250) });
    const judged = rows.filter((r) => r.verdict !== "learning");
    const head = !judged.length ? "📏 Forecast check: too few sessions to judge any forecast yet" : broken.length ? `📏 Forecast check: ${broken.length} of ${judged.length} broke ${broken.length === 1 ? "its" : "their"} promise` : `📏 Forecast check: all ${judged.length} kept their promise`;
    this._send([head, ...judged.map((r) => `${r.verdict === "broken" ? "✕" : "✓"} ${r.name}: ${r.text}`), ...back.map((r) => `↩ ${r.name} is back within its promise.`)]);
    return { judged: judged.length, broken: broken.length };
  }

  _send(lines) {
    try {
      Promise.resolve(this.tell(lines.join("\n"))).catch(() => {});
    } catch (err) {
      this.log.error(`[daily-check] ${err.message}`);
    }
  }
}

module.exports = { DailyCheck, DOC };
