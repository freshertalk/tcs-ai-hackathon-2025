"use strict";
// Page and tab opens (phase 4, 4 December 2026; agreed in the phase 2 audit, section 6): which parts of the private area are
// actually used, so that decisions about what to keep, merge or hide rest on use rather than on a guess.
//
//   WHAT    a count per day of each page and tab opened: "/vdesk/desk", "/vdesk/research#stocks-of-the-day". Nothing else:
//           no name, no e-mail, no address, no stock, no time of day. A count only.
//   WHERE   one record (usage/opens.json) on this server, sent nowhere. The last 90 days are kept.
//   HOW     counted in memory and written at most once a minute (and on shutdown), so a busy page costs nothing.

const DOC = "usage/opens.json";
const KEEP_DAYS = 90;
const MAX_KEYS_DAY = 400; // a guard: no more than this many different pages and tabs in one day
const IST = 5.5 * 3600 * 1000;
const { istDate } = require("./figures");

/** "/vdesk/research/x?y" + "Stocks of the Day" → "/vdesk/research#stocks-of-the-day" (or null when it is not a private page). */
/**
 * @param {string} page
 * @param {string} [tab]
 */
function keyOf(page, tab) {
  const p = String(page || "").split(/[?#]/)[0].toLowerCase();
  if (!/^\/vdesk(\/|$)/.test(p)) return null;
  // the first two levels only: an id or a symbol further down is never counted
  const parts = p.split("/").filter(Boolean).slice(0, 2).map((x) => x.replace(/[^a-z0-9-]/g, "").slice(0, 30)).filter(Boolean);
  if (parts.length > 1 && /\d{3,}/.test(parts[1])) parts.pop();
  let k = `/${parts.join("/")}`;
  const t = String(tab || "").toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/\s+/g, "-").slice(0, 40);
  if (t) k += `#${t}`;
  return k;
}

class Usage {
  constructor(/** @type {{ docs: FileDocs, now?: () => number, log?: Log, flushMs?: number }} */ { docs, now = () => Date.now(), log = console, flushMs = 60000 }) {
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.flushMs = flushMs;
    /** @type {Map<string, number>} */ this.pending = new Map(); // "date|key" → n
    this.timer = null;
  }

  /** Count one open. @returns the key counted, or null */
  open(/** @type {string} */ page, /** @type {string} */ tab = "") {
    const k = keyOf(page, tab);
    if (!k) return null;
    const id = `${istDate(this.now())}|${k}`;
    this.pending.set(id, (this.pending.get(id) || 0) + 1);
    if (!this.timer && this.flushMs > 0) {
      this.timer = setTimeout(() => this.flush(), this.flushMs);
      if (this.timer.unref) this.timer.unref();
    }
    return k;
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.pending.size) return;
    const rec = this.docs.read(DOC, null) || { days: {} };
    for (const [id, n] of this.pending) {
      const cut = id.indexOf("|");
      const date = id.slice(0, cut);
      const key = id.slice(cut + 1);
      const day = rec.days[date] || (rec.days[date] = {});
      if (!(key in day) && Object.keys(day).length >= MAX_KEYS_DAY) continue;
      day[key] = (day[key] || 0) + n;
    }
    const edge = istDate(this.now() - KEEP_DAYS * 86400000);
    for (const d of Object.keys(rec.days)) if (d < edge) delete rec.days[d];
    this.pending.clear();
    try {
      this.docs.write(DOC, rec);
    } catch (err) {
      this.log.error(`[usage] not saved: ${err.message}`);
    }
  }

  /**
   * Opens over the last `days` days, most used first, and the parts never opened among `known`.
   * @param known  pages and tabs that exist (so "never opened" can be said)
   */
  summary(/** @type {{ days?: number, known?: string[] }} */ { days = 14, known = [] } = {}) {
    this.flush();
    const rec = this.docs.read(DOC, null) || { days: {} };
    const edge = istDate(this.now() - (days - 1) * 86400000);
    const dates = Object.keys(rec.days).filter((d) => d >= edge).sort();
    /** @type {Map<string, number>} */ const tot = new Map();
    /** @type {Map<string, number>} */ const seen = new Map();
    for (const d of dates) {
      for (const [k, n] of Object.entries(rec.days[d])) {
        tot.set(k, (tot.get(k) || 0) + n);
        seen.set(k, (seen.get(k) || 0) + 1);
      }
    }
    const rows = [...tot.entries()].map(([key, n]) => ({ key, opens: n, daysUsed: seen.get(key) })).sort((a, z) => z.opens - a.opens);
    const used = new Set(rows.map((r) => r.key));
    const firstDay = Object.keys(rec.days).sort()[0] || null;
    return {
      days,
      countedSince: firstDay,
      daysCounted: dates.length,
      rows,
      neverOpened: known.map((k) => keyOf(k.split("#")[0], k.split("#")[1] || "")).filter((k) => k && !used.has(k)),
      note: "A count of page and tab opens only — no names, stocks or times — kept on this server for 90 days and sent nowhere.",
    };
  }
}

module.exports = { Usage, keyOf, DOC, KEEP_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
