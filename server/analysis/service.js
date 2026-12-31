"use strict";
// The Journal's Day book: one record per trading day, kept in the database, read back to the trader.
//
//   • At 3:45 PM IST on trading days (after the 3:30 PM close and the square-off) the day is captured
//     by itself: the day's closed round trips from the journal, the margin that is left, what is still
//     open, and the Nifty's move — built into the report in day.js. With an AI model switched on, one
//     more call writes the "why" in words (dayreview.js); without one, the report is the same arithmetic.
//   • Nothing is saved by hand: a day the server missed (it was down at 3:45, or the trades came later
//     from a Console tradebook) is saved by itself on the next hourly sweep — every day with closed
//     trades in the journal and no record yet, newest first. Each day can be given a note, a rating,
//     lessons and a mood. The figures themselves are never typed in: they come only from Zerodha's fills (the
//     journal reads them from Kite every day, and from Console tradebooks for the history). Figures
//     entered by hand in an earlier version are kept on the record ("formerOverrides") but not used.
//   • The records live in their own document, "analysis/days" (a collection of its own in MongoDB, a
//     file otherwise), apart from the journal, so a report survives whatever happens to the journal.
//
// It reads the trader's own figures through a narrow `source` the app hands in. It cannot place,
// change or cancel an order, and it holds the only timer (once a minute, started by the app).

const { buildDay, analytics } = require("./day");
const { labDay, labRange } = require("./lab");
const { compareDay } = require("./compare");
const SNAP = require("./snapshot");
const { wantAi } = require("../ai/spend"); // an automatic AI wish becomes an ask the owner can allow (23 Nov 2026)
const { retroDays, eventsByDate } = require("./retro-days");
const { insights } = require("./insights");
const { RetroDesk } = require("../ai/retrodesk");
const crypto = require("node:crypto");
const RETRO_AI = "analysis/retro-ai"; // the AI's retrospective reviews, by range, with the figures' signature they were written on
const RETRO_KEEP = 24;
const RETRO_RETRY_MS = 30 * 60000; // a free review that could not run is tried again after this
// Replay old days (6 Dec 2026, the owner: "Yes, add it" — a button on Exit timing that replays every day of the chosen period
// that has not been replayed): one day after another on Zerodha's 1-minute prices, in the background, with progress and a stop.
const REPLAY = "analysis/replay"; // the days the replay tried, and what came of each
const REPLAY_MAX = 400; // days in one run (more than a financial year of trading days)
const REPLAY_EMPTY_STOP = 5; // this many days in a row without a single price: stopped (the login or the data add-on, not the days)

const NAME = "analysis/days";
// three tables of their own (a collection each in MongoDB, one file each otherwise), apart from the day reports
const SNAPS = "analysis_snapshots"; // one record per day: the timeline of the day with its timestamps
const OUTS = "analysis_outcomes"; // one record per trade: what became of its peak
const LEARN = "analysis_learnings"; // the trader's status and notes on each learning, and their own lessons
const SNAP_KEEP = 800; // snapshots kept (about three years of trading days); the outcomes stay
const LAB = "analysis/lab"; // the Execution Lab, one replay per day (computed by itself on the sweep)
const LAB_DAYS = 60; // Zerodha keeps about 60 days of 1-minute bars
const LAB_VER = 2; // 2: the best exit with its time, the timing of each exit, the exit coach replayed
const IST = 5.5 * 3600 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const AUTO_AT = 15 * 60 + 45; // 3:45 PM IST
const AUTO_UNTIL = 23 * 60 + 30;
const RETRY_MS = 10 * 60000;
const MAX_ATTEMPTS = 4;
const MAX_NOTE = 4000;
const SWEEP_MS = 60 * 60000; // the sweep for missed days: once an hour
const SWEEP_DAYS = 400; // how far back it looks
const SWEEP_MAX = 20; // days saved per sweep (a long imported history fills in over a few hours)

const { num } = require("../figures");
const istParts = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
};
const str = /** @param {string | undefined} x @param {number} n */ (x, n) => String(x == null ? "" : x).trim().slice(0, n);

class AnalysisError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** A day's margin as it was kept, in the shape the broker gives it: a day built again keeps what was read when it closed. */
const fundsOf = (/** @type {Shape | null} */ m) => (m && m.source === "kite" ? { available: { opening: m.opening, live: m.available }, used: { debits: m.used }, net: m.net } : null);
/** What the journal says of a day, in one line: another line means the day's saved report is out of date. */
const sigOf = (/** @type {Shape2} */ d) => `${d.trades}|${d.gross}|${d.charges}|${d.net}`;

class DayAnalysis {
  /**
   * @param source - { closedTrips(date), funds(), positions(), market() } — each may reject; the report says what it could not read
   * @param ai      the AiService (optional): ai.dayReview.write(day), ai.configured()
   */
  constructor(/** @type {ConstructorArgs} */ { docs, source, ai = null, now = () => Date.now(), log = console, isHoliday = () => false }) {
    this.docs = docs;
    this.source = source;
    this.ai = ai;
    this.now = now;
    this.log = log;
    this.isHoliday = isHoliday;
    this.timer = null;
    /** @type {Map<string, unknown>} */ this._busy = new Map();
  }

  /* --------------------------------------------------------------------- storage */

  _doc() {
    const d = this.docs.read(NAME, null);
    return { days: (d && d.days && typeof d.days === "object" ? d.days : {}) || {}, settings: { withAi: true, ...((d && d.settings) || {}) }, auto: (d && d.auto) || {} };
  }

  _save(/** @type {DocOut} */ doc) {
    this.docs.write(NAME, doc);
  }

  settings() {
    const s = this._doc().settings;
    // every day is saved by itself at 3:45 PM; there is no switch for it (the old "auto" setting was removed on 3 Dec 2026)
    return { withAi: Boolean(s.withAi), at: "15:45", aiReady: Boolean(this.ai && this.ai.configured()) };
  }

  setSettings(/** @type {{ auto?: boolean, withAi?: boolean }} */ patch = {}) {
    const doc = this._doc();
    if (typeof patch.withAi === "boolean") doc.settings.withAi = patch.withAi;
    this._save(doc);
    return this.settings();
  }

  _check(/** @type {string} */ date) {
    if (!DATE_RE.test(String(date)) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new AnalysisError("That is not a valid date (use YYYY-MM-DD).");
    if (date > istParts(this.now()).date) throw new AnalysisError("That day has not happened yet.");
    return date;
  }

  /** The stored reports, newest first, light enough for a table. */
  list(/** @type {{ from?: string | null, to?: null }} */ { from = null, to = null } = {}) {
    const days = Object.values(this._doc().days).filter((d) => (!from || d.date >= from) && (!to || d.date <= to));
    return days
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((d) => ({ date: d.date, weekday: d.weekday, source: d.source, capturedAt: d.capturedAt, editedAt: d.editedAt || null, edited: Boolean(d.edited), summary: d.summary, margin: d.margin, market: d.market, score: d.score, good: d.practices ? d.practices.good.length : 0, bad: d.practices ? d.practices.bad.length : 0, hasAi: Boolean(d.ai), rating: d.notes ? d.notes.rating : null, hasNote: Boolean(d.notes && (d.notes.text || (d.notes.lessons || []).length)) }));
  }

  get(/** @type {string} */ date) {
    const d = this._doc().days[this._check(date)];
    if (!d) throw new AnalysisError("No report is saved for that day yet.", "not_found", 404);
    return d;
  }

  analytics(/** @type {{ from?: string | null, to?: null }} */ { from = null, to = null } = {}) {
    const doc = this._doc();
    return { ...analytics(Object.values(doc.days), { from, to }), count: Object.keys(doc.days).length, first: Object.keys(doc.days).sort()[0] || null };
  }

  /* ----------------------------------------------------------------------- capture */

  /**
   * Read the day and save its report. Notes, hand-entered figures and an earlier AI write-up on the
   * same day are kept. Reads only.
   * @param opts - { by: "auto" | "manual", withAi: bool (write the AI analysis now) }
   */
  capture(/** @type {string} */ date, /** @type {{ by: string }} */ opts = {}) {
    this._check(date);
    if (this._busy.has(date)) return this._busy.get(date);
    const p = this._capture(date, opts).finally(() => this._busy.delete(date));
    this._busy.set(date, p);
    return p;
  }

  async _read(/** @type {() => Promise<unknown>} */ fn, /** @type {string} */ what, /** @type {string[]} */ notes) {
    try {
      return await fn();
    } catch (err) {
      notes.push(`${what} could not be read (${err && err.message ? err.message : "failed"}).`);
      return null;
    }
  }

  /** @returns {Promise<Rec>} */
  async _capture(/** @type {string} */ date, /** @type {{ by?: string, withAi?: boolean }} */ { by = "manual", withAi = false } = {}) {
    const notes = [];
    const doc0 = this._doc();
    const old = doc0.days[date] || null;
    const isToday = date === istParts(this.now()).date;
    const trips = (await this._read(() => this.source.closedTrips(date), "The trades", notes)) || [];
    // funds and open positions are only meaningful for a day that has just closed
    const funds = isToday ? await this._read(() => this.source.funds(), "The margin", notes) : null;
    const positions = isToday ? await this._read(() => this.source.positions(), "The open positions", notes) : null;
    const market = isToday ? await this._read(() => this.source.market(), "The Nifty's move", notes) : null;
    const history = Object.values(doc0.days).map((d) => ({ date: d.date, summary: d.summary }));
    const day = buildDay({ date, trips, funds, market, history, openPositions: positions });
    const at = new Date(this.now()).toISOString();
    const rec = {
      ...day,
      source: by === "auto" ? "auto" : old && old.source === "auto" ? "auto" : "manual",
      capturedAt: at,
      editedAt: old ? old.editedAt || null : null,
      overrides: null,
      formerOverrides: old ? old.formerOverrides || old.overrides || null : null,
      // a margin read earlier the same day is kept when the broker cannot be read again
      margin: day.margin || (old ? old.margin : null),
      market: day.market || (old ? old.market : null),
      notes: old && old.notes ? old.notes : { text: "", rating: null, lessons: [], mood: "" },
      ai: old ? old.ai || null : null,
      readNotes: notes,
    };
    if (!trips.length && !old && by === "auto") return { skipped: "no trades", date, notes };
    if (withAi) await this._writeAi(rec);
    else if (by === "auto" && this.settings().withAi) await wantAi(this.ai, { key: "analysis-ai", feature: `Trade Analysis — the AI's write-up of ${date}`, why: "The day was saved after the close; the AI would write its review of the trades.", page: "analysis" }, () => this._writeAi(rec), () => this.writeAi(date));
    const doc = this._doc();
    // the AI (and the broker) took their time: a note saved meanwhile is newer than the one read at the start (28 Dec 2026)
    const cur = doc.days[date];
    if (cur && cur.notes) {
      rec.notes = cur.notes;
      rec.editedAt = cur.editedAt || null;
    }
    doc.days[date] = rec;
    this._save(doc);
    this.log.log(`[analysis] ${date} saved (${by}): ${rec.summary.trades} trades, net ${rec.summary.net}${rec.ai ? ", with AI analysis" : ""}`);
    return rec;
  }

  async _writeAi(/** @type {Rec} */ rec) {
    if (!this.ai || !this.ai.dayReview) {
      rec.aiError = "AI analysis is not available.";
      return;
    }
    if (!this.ai.configured()) {
      rec.aiError = "No AI key is saved, so the analysis below is the desk's own arithmetic.";
      return;
    }
    if (!rec.summary.trades) {
      rec.aiError = "There were no trades to analyse.";
      return;
    }
    try {
      rec.ai = await this.ai.dayReview.write(rec);
      rec.aiError = "";
    } catch (err) {
      rec.aiError = err && err.message ? err.message : "The AI analysis failed.";
    }
  }

  /** The AI's write-up for a stored day, on demand. */
  async writeAi(/** @type {string} */ date) {
    const rec = { ...this.get(date) };
    await this._writeAi(rec);
    // only the AI's own fields are written back: notes saved, or the day rebuilt, while it was writing are kept (28 Dec 2026)
    const doc = this._doc();
    const cur = doc.days[date];
    if (!cur) throw new AnalysisError("The report for that day was deleted while the AI was writing.", "not_found", 404);
    const out = { ...cur, ai: rec.ai || null, aiError: rec.aiError || "" };
    doc.days[date] = out;
    this._save(doc);
    return out;
  }

  /* -------------------------------------------------------------------------- notes */

  /**
   * Your notes on a day: a note, a rating, lessons and a mood. They change no figure. The figures
   * are never edited by hand — they come only from Zerodha's fills.
   */
  async edit(/** @type {string} */ date, /** @type {{ notes?: Notes, overrides?: { grossProfit: number } }} */ { notes, overrides } = {}) {
    this._check(date);
    if (overrides && typeof overrides === "object" && Object.keys(overrides).length) throw new AnalysisError("The figures come only from Zerodha's trades and cannot be edited by hand. Add the day's trades to the journal (Kite reads them each day; Console tradebooks for the history) and press Save this day.", "read_only", 400);
    if (!notes || typeof notes !== "object") throw new AnalysisError("Nothing to save: write a note, a rating, a lesson or a mood.");
    if (!this._doc().days[date]) {
      // a note on a day with nothing saved: build the day from the journal first so there is something to annotate
      const r = await this.capture(date, { by: "manual" });
      if (r && r.skipped) throw new AnalysisError("No closed trades are on record for that day, so there is no report to add a note to.", "no_trades", 404);
    }
    const lessons = (Array.isArray(notes.lessons) ? notes.lessons : []).map((x) => str(x, 300)).filter(Boolean).slice(0, 8);
    const doc = this._doc();
    const rec = { ...doc.days[date], notes: { text: str(notes.text, MAX_NOTE), rating: [1, 2, 3, 4, 5].includes(Number(notes.rating)) ? Number(notes.rating) : null, lessons, mood: str(notes.mood, 40) }, editedAt: new Date(this.now()).toISOString() };
    doc.days[date] = rec;
    this._save(doc);
    return rec;
  }

  /**
   * Days whose figures were entered by hand in an earlier version are rebuilt from the journal once:
   * the hand-entered figures are kept as "formerOverrides" (a record), notes and the AI write-up stay.
   * @returns the dates rebuilt
   */
  async dropHandFigures() {
    const dates = Object.values(this._doc().days).filter((d) => d.overrides && Object.keys(d.overrides).length).map((d) => d.date);
    for (const date of dates) {
      const doc = this._doc();
      const old = doc.days[date];
      const trips = (await this._read(() => this.source.closedTrips(date), "The trades", [])) || [];
      const history = Object.values(doc.days).filter((d) => d.date !== date).map((d) => ({ date: d.date, summary: d.summary }));
      const day = buildDay({ date, trips, funds: null, market: null, history, openPositions: null });
      const d2 = this._doc();
      d2.days[date] = { ...old, ...day, margin: old.margin && old.margin.source === "kite" ? old.margin : day.margin, market: old.market || day.market, overrides: null, formerOverrides: old.overrides, edited: false, source: old.source === "auto" ? "auto" : "manual", notes: old.notes, ai: old.ai || null };
      this._save(d2);
    }
    if (dates.length) this.log.log(`[analysis] rebuilt ${dates.length} day${dates.length === 1 ? "" : "s"} from the journal (hand-entered figures are no longer used): ${dates.join(", ")}`);
    return dates;
  }

  remove(/** @type {string} */ date) {
    this._check(date);
    const doc = this._doc();
    if (!doc.days[date]) throw new AnalysisError("No report is saved for that day.", "not_found", 404);
    delete doc.days[date];
    this._save(doc);
    return { removed: date };
  }

  /* ---------------------------------------------------------------------- the clock */

  /**
   * The days with closed trades in the journal but no record — saved by themselves, newest first, at
   * most SWEEP_MAX per call, without the AI write-up (it can be asked for on any day). Today is left to
   * the 3:45 PM capture. Returns the dates saved.
   */
  async backfill(/** @type {{ max?: number }} */ { max = SWEEP_MAX } = {}) {
    if (!this.source || typeof this.source.daysWithTrips !== "function") return [];
    const today = istParts(this.now()).date;
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - SWEEP_DAYS * 86400000).toISOString().slice(0, 10);
    let dates;
    try {
      dates = await this.source.daysWithTrips(from, today);
    } catch (_) {
      return [];
    }
    const have = this._doc().days;
    const missing = (dates || []).filter((/** @type {string} */ d) => d < today && !have[d]).sort().reverse().slice(0, max);
    /** @type {string[]} */ const saved = [];
    for (const d of missing) {
      try {
        const r = await this.capture(d, { by: "auto" });
        if (r && r.summary) saved.push(d);
      } catch (err) {
        this.log.log(`[analysis] could not save ${d}: ${err.message}`);
      }
    }
    if (saved.length) this.log.log(`[analysis] saved ${saved.length} missed day(s) by itself: ${saved.join(", ")}`);
    return saved;
  }

  /**
   * Saved days whose trades or charges have changed in the journal since (an import that added trades, a correction, a rule put
   * right) are built again from it (30 Dec 2026: only missing days were, so the Day book and the Journal could disagree for good).
   * What was read at that day's close, the notes and the AI's write-up stay. Newest first, `max` a round. @returns the dates
   */
  async refresh(/** @type {{ max?: number }} */ { max = SWEEP_MAX } = {}) {
    if (!this.source || typeof this.source.journalDays !== "function") return [];
    const today = istParts(this.now()).date;
    const saved = this._doc().days;
    const dates = Object.keys(saved).filter((d) => d < today).sort();
    if (!dates.length) return [];
    let rows;
    try {
      rows = await this.source.journalDays(dates[0], dates[dates.length - 1]);
    } catch (_) {
      return [];
    }
    const changed = (rows || []).filter((/** @type {Shape2} */ r) => saved[r.date] && r.trades && saved[r.date].src !== sigOf(r)).sort((/** @type {Shape2} */ a, /** @type {Shape2} */ b) => (a.date < b.date ? 1 : -1)).slice(0, max);
    /** @type {string[]} */ const done = [];
    for (const r of changed) {
      const trips = (await this._read(() => this.source.closedTrips(r.date, { stored: true }), "The trades", [])) || [];
      if (!trips.length) continue; // not readable now: the saved report stays
      const doc = this._doc();
      const old = doc.days[r.date];
      if (!old) continue;
      const history = Object.values(doc.days).filter((d) => d.date !== r.date).map((d) => ({ date: d.date, summary: d.summary }));
      const open = old.summary ? old.summary.openPositions : null;
      const day = buildDay({ date: r.date, trips, funds: fundsOf(old.margin), market: old.market || null, history, openPositions: open === 0 ? [] : null });
      day.summary.openPositions = open ?? null;
      const other = JSON.stringify(old.summary) !== JSON.stringify(day.summary);
      doc.days[r.date] = other ? { ...old, ...day, margin: old.margin || day.margin, edited: Boolean(old.edited), src: sigOf(r) } : { ...old, src: sigOf(r) };
      this._save(doc);
      if (other) done.push(r.date);
      await new Promise((res) => setImmediate(res)); // the desk's requests come in between
    }
    if (done.length) this.log.log(`[analysis] ${done.length} saved day(s) built again: the journal has changed since: ${done.join(", ")}`);
    return changed.map((/** @type {Shape2} */ r) => r.date);
  }

  /* ------------------------------------------------------------- the Execution Lab */

  _labDoc() {
    const d = this.docs.read(LAB, null);
    return { days: (d && d.days && typeof d.days === "object" ? d.days : {}) || {} };
  }

  /** The day's limits in ₹ from the daily-goal percentages and that morning's margin (when the Day book has it). */
  _limits(/** @type {string} */ date, /** @type {number} */ net) {
    if (!this.source || typeof this.source.discipline !== "function") return null;
    let cfg;
    try {
      cfg = this.source.discipline();
    } catch (_) {
      return null;
    }
    const rec = this._doc().days[date];
    const m = rec && rec.margin;
    const closeEquity = m ? (typeof m.net === "number" ? m.net : typeof m.available === "number" ? m.available + (m.used || 0) : null) : null;
    if (!cfg || !num(closeEquity)) return null;
    const base = closeEquity - (net || 0);
    if (!(base > 0)) return null;
    return { stop: (base * (cfg.stopPct || 0)) / 100, target: (base * (cfg.targetPct || 0)) / 100 };
  }

  /**
   * The lab for one day: its closed trades replayed on that day's 1-minute bars. Kept once worked out;
   * worked out again only when the day's trades change (or on refresh). Reads only.
   * @returns {Promise<Lab>}
   */
  async lab(/** @type {string} */ date, /** @type {{ refresh?: boolean, stored?: boolean }} */ { refresh = false, stored = false } = {}) {
    this._check(date);
    const trips = (await this.source.closedTrips(date, { stored })) || [];
    if (!trips.length) return { available: false, date, reason: "No closed trades in the journal for that day." };
    const sig = trips.map((/** @type {Trade} */ t) => `${t.key || t.symbol}:${t.exitAt}:${t.net}`).sort().join("|");
    const have = this._labDoc().days[date];
    if (!refresh && have && have.sig === sig && have.ver === LAB_VER && !(have.lab.notes || []).some((n) => /could not be read/.test(n))) return { available: true, ...have.lab, cachedAt: have.at };
    const bars = await this._bars(date, trips);
    const net = trips.reduce((/** @type {number} */ a, /** @type {Trade} */ t) => a + (num(t.net) ? t.net : 0), 0);
    const lab = labDay({ date, trips, bars, limits: this._limits(date, net) });
    const doc = this._labDoc();
    doc.days[date] = { ver: LAB_VER, sig, at: new Date(this.now()).toISOString(), lab };
    // only the last LAB_DAYS * 2 days are kept
    const keep = Object.keys(doc.days).sort().slice(-LAB_DAYS * 2);
    for (const k of Object.keys(doc.days)) if (!keep.includes(k)) delete doc.days[k];
    this.docs.write(LAB, doc);
    // the day's snapshot, its outcomes and the learnings are written from the same replay (the bars are in hand)
    await this._storeSnapshot(date, lab, bars, sig);
    return { available: true, ...lab, cachedAt: doc.days[date].at };
  }

  /** That day's 1-minute bars of every stock traded ({ SYMBOL: [bars] }); a stock whose bars cannot be read is left out. */
  async _bars(/** @type {string} */ date, /** @type {Trade[]} */ trips) {
    /** @type {Record<string, Bar[]>} */ const bars = {};
    const open = Date.parse(`${date}T03:45:00Z`);
    const close = Date.parse(`${date}T10:00:00Z`);
    if (typeof this.source.minuteBars === "function") {
      for (const sym of [...new Set(trips.map((t) => t.symbol))]) {
        try {
          bars[sym] = await this.source.minuteBars(sym, open, close);
        } catch (_) {
          /* that stock is counted without the replay */
        }
      }
    }
    return bars;
  }

  /* ------------------------------------------- snapshots, outcomes and learnings (snapshot.js) */

  _tbl(/** @type {string} */ name) {
    return typeof this.docs.items === "function" ? this.docs.items(name) : [];
  }

  _put(/** @type {string} */ name, /** @type {ListRow[]} */ list) {
    if (list.length && typeof this.docs.putItems === "function") this.docs.putItems(name, list);
  }

  _drop(/** @type {string} */ name, /** @type {string[]} */ ids) {
    if (ids.length && typeof this.docs.removeItems === "function") this.docs.removeItems(name, ids);
  }

  /** The recorded flights of a day (the live board's CCTV), when the app gave the door; never an error. */
  async _flights(/** @type {string} */ date) {
    if (!this.source || typeof this.source.flightDay !== "function") return [];
    try {
      const d = await this.source.flightDay(date);
      return d && d.available && Array.isArray(d.flights) ? d.flights : [];
    } catch (_) {
      return [];
    }
  }

  /** Build the day's snapshot and keep it, with one outcome row per trade (the day's old rows are replaced). A failure never breaks the lab. */
  async _storeSnapshot(/** @type {string} */ date, /** @type {Lab} */ lab, /** @type {BarsOut} */ bars, /** @type {string} */ sig) {
    try {
      const snap = SNAP.buildSnapshot({ date, lab, bars, flights: await this._flights(date) });
      this._put(SNAPS, [{ id: date, ver: SNAP.VER, sig, at: new Date(this.now()).toISOString(), snap }]);
      const rows = SNAP.outcomeRows(snap);
      const fresh = new Set(rows.map((/** @type {OutcomeRow} */ r) => r.id));
      this._drop(OUTS, this._tbl(OUTS).filter((r) => r.date === date && !fresh.has(r.id)).map((r) => r.id));
      this._put(OUTS, rows);
      const old = this._tbl(SNAPS).map((x) => x.id).sort();
      if (old.length > SNAP_KEEP) this._drop(SNAPS, old.slice(0, old.length - SNAP_KEEP));
      return snap;
    } catch (err) {
      this.log.log(`[analysis] could not record the snapshot of ${date}: ${err && err.message ? err.message : err}`);
      return null;
    }
  }

  /**
   * The snapshot of a day: its timeline with timestamps, the day's profit curve, and what became of each trade's
   * peak. Kept for good once worked out (the 1-minute bars it needs are gone from Zerodha after about 60 days).
   * @returns {Promise<Snap>}
   */
  async snapshot(/** @type {string} */ date, /** @type {{ refresh?: boolean }} */ { refresh = false } = {}) {
    this._check(date);
    const lab = await this.lab(date, { refresh });
    if (!lab.available) return { available: false, date, reason: lab.reason };
    const labRec = this._labDoc().days[date];
    let rec = this._tbl(SNAPS).find((x) => x.id === date) || null;
    if (!rec || rec.ver !== SNAP.VER || (labRec && rec.sig !== labRec.sig)) {
      const trips = (await this.source.closedTrips(date)) || [];
      await this._storeSnapshot(date, lab, await this._bars(date, trips), labRec ? labRec.sig : "");
      rec = this._tbl(SNAPS).find((x) => x.id === date) || null;
    }
    if (!rec) return { available: false, date, reason: "The snapshot could not be built for that day." };
    return { available: true, ...rec.snap, cachedAt: rec.at };
  }

  /** The recorded days, newest first, light enough for a list. */
  snapshots(/** @type {{ from?: string | null, to?: null }} */ { from = null, to = null } = {}) {
    return this._tbl(SNAPS)
      .filter((x) => (!from || x.id >= from) && (!to || x.id <= to))
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .map((x) => ({ date: x.id, at: x.at, headline: x.snap.headline, summary: x.snap.summary }));
  }

  /** The outcomes table: one row per trade, newest first, with what the outcomes add up to. */
  outcomes(/** @type {{ from?: string | null, to?: null, outcome?: string | null, symbol?: string | null, limit?: number }} */ { from = null, to = null, outcome = null, symbol = null, limit = 1500 } = {}) {
    const all = this._tbl(OUTS)
      .filter((r) => (!from || r.date >= from) && (!to || r.date <= to) && (!symbol || r.symbol === symbol))
      .sort((a, b) => (a.date === b.date ? b.entryAt - a.entryAt : a.date < b.date ? 1 : -1));
    const shown = outcome ? all.filter((r) => r.outcome === outcome) : all;
    return { rows: shown.slice(0, limit), total: shown.length, summary: SNAP.outcomeSummary(all), outcomes: Object.keys(SNAP.OUTCOMES).map((id) => ({ id, name: SNAP.OUTCOMES[id].name, tone: SNAP.OUTCOMES[id].tone })), days: new Set(all.map((r) => r.date)).size, from, to };
  }

  /** The register of learnings: what not to repeat (and what to keep), counted from every outcome, with the trader's own status on each. */
  learnings() {
    const rows = this._tbl(OUTS);
    const dates = this._tbl(SNAPS).map((x) => x.id);
    const list = SNAP.learnings(rows, this._tbl(LEARN), dates);
    return { learnings: list, days: new Set(rows.map((r) => r.date)).size, trades: rows.length, statuses: SNAP.STATUSES };
  }

  /** The trader's own lesson, written in words ("I will not …"). */
  addLearning(/** @type {{ text: string, rule?: string, title?: string }} */ { text, rule = "", title = "" } = {}) {
    const t = str(text, 600);
    if (t.length < 4) throw new AnalysisError("Write the lesson in a few words (at least four characters).");
    if (this._tbl(LEARN).filter((m) => m.kind === "own").length >= 100) throw new AnalysisError("You have 100 lessons of your own already: remove one before adding another.", "too_many", 400);
    const id = `own:${this.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    /** @type {ListRow} */ const rec = { id, kind: "own", title: str(title, 120) || str(t, 80), text: t, rule: str(rule, 600), status: "open", note: "", masteredAt: null, createdAt: new Date(this.now()).toISOString() };
    this._put(LEARN, [rec]);
    return this.learnings();
  }

  /** Your status and note on a learning (measured or your own); marking one "mastered" dates it, so a later repeat is flagged. */
  setLearning(/** @type {string} */ id, /** @type {{ status: string, note: string }} */ patch = {}) {
    const key = String(id || "");
    const pattern = SNAP.PATTERNS.find((p) => p.id === key);
    const own = this._tbl(LEARN).find((m) => m.id === key);
    if (!pattern && !(own && own.kind === "own")) throw new AnalysisError("There is no such learning.", "not_found", 404);
    const cur = own || { id: key, kind: "pattern", status: "open", note: "", masteredAt: null };
    const next = { ...cur };
    if (patch.status !== undefined) {
      if (!SNAP.STATUSES.includes(patch.status)) throw new AnalysisError(`The status is one of: ${SNAP.STATUSES.join(", ")}.`);
      next.status = patch.status;
      next.masteredAt = patch.status === "mastered" ? (cur.status === "mastered" && cur.masteredAt) || istParts(this.now()).date : null;
    }
    if (patch.note !== undefined) next.note = str(patch.note, 600);
    if (own && own.kind === "own") {
      if (patch.text !== undefined) {
        const t = str(patch.text, 600);
        if (t.length < 4) throw new AnalysisError("Write the lesson in a few words (at least four characters).");
        next.text = t;
        next.title = str(patch.title, 120) || str(t, 80);
      }
      if (patch.rule !== undefined) next.rule = str(patch.rule, 600);
    }
    next.updatedAt = new Date(this.now()).toISOString();
    this._put(LEARN, [next]);
    return this.learnings();
  }

  /** Remove a lesson of your own. The measured ones come from your trades and stay: mark them "ignored" to set them aside. */
  removeLearning(/** @type {string} */ id) {
    const key = String(id || "");
    const own = this._tbl(LEARN).find((m) => m.id === key);
    if (!own || own.kind !== "own") {
      if (SNAP.PATTERNS.some((p) => p.id === key)) throw new AnalysisError("A measured learning comes from your own trades and cannot be deleted: mark it ignored to set it aside.", "read_only", 400);
      throw new AnalysisError("There is no such lesson.", "not_found", 404);
    }
    this._drop(LEARN, [key]);
    return this.learnings();
  }

  /** The days with a replay but no snapshot yet (or an old one): snapshots built by themselves, a few per sweep. */
  async snapshotBackfill(/** @type {{ max?: number }} */ { max = 5 } = {}) {
    const have = new Map(this._tbl(SNAPS).map((x) => [x.id, x]));
    const todo = Object.keys(this._labDoc().days)
      .filter((d) => d <= istParts(this.now()).date && (!have.has(d) || have.get(d).ver !== SNAP.VER))
      .sort()
      .reverse()
      .slice(0, max);
    /** @type {string[]} */ const done = [];
    for (const d of todo) {
      try {
        const r = await this.snapshot(d);
        if (r && r.available) done.push(d);
      } catch (_) {
        /* the next sweep tries again */
      }
    }
    return done;
  }

  /**
   * One day set against the trader's own earlier days (the last LAB_DAYS on record): today against
   * the usual, the habits to prevent, what to keep, the days and the trades most like it.
   */
  async compare(/** @type {string} */ date) {
    const today = await this.lab(date);
    if (!today.available) return { available: false, date, reason: today.reason };
    const from = new Date(Date.parse(`${date}T00:00:00Z`) - LAB_DAYS * 86400000).toISOString().slice(0, 10);
    const history = Object.values(this._labDoc().days)
      .filter((x) => x.ver === LAB_VER)
      .map((x) => x.lab)
      .filter((l) => l && l.date < date && l.date >= from);
    return { available: true, ...compareDay(today, history) };
  }

  /** The lab added up over the days already worked out between `from` and `to`. */
  labRange(/** @type {{ from?: string | null, to?: string | null }} */ { from = null, to = null } = {}) {
    const doc = this._labDoc();
    const labs = Object.values(doc.days)
      .map((x) => x.lab)
      .filter((l) => l && (!from || l.date >= from) && (!to || l.date <= to));
    return { ...labRange(labs), from, to, worked: labs.length };
  }

  /** The days in the last LAB_DAYS with closed trades whose lab is missing: worked out by themselves (a few per sweep). */
  async labBackfill(/** @type {{ max?: number }} */ { max = 5 } = {}) {
    if (!this.source || typeof this.source.daysWithTrips !== "function") return [];
    const today = istParts(this.now()).date;
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - LAB_DAYS * 86400000).toISOString().slice(0, 10);
    let dates;
    try {
      dates = await this.source.daysWithTrips(from, today);
    } catch (_) {
      return [];
    }
    const have = this._labDoc().days;
    const todo = (dates || []).filter((/** @type {string} */ d) => !have[d] || (d === today && istParts(this.now()).mins >= AUTO_AT)).sort().reverse().slice(0, max);
    /** @type {string[]} */ const done = [];
    for (const d of todo) {
      try {
        const r = await this.lab(d);
        if (r && r.available) done.push(d);
      } catch (_) {
        /* the next sweep tries again */
      }
    }
    return done;
  }

  /** Called every minute: capture today once, after 3:45 PM IST on a weekday, with a few tries; and once an hour, the missed days. */
  async tick() {
    if (this._ticking) return null; // the one before is still at it (a sweep of missed days can take longer than a minute)
    this._ticking = true;
    try {
      return await this._tick();
    } finally {
      this._ticking = false;
    }
  }

  async _tick() {
    // every day is saved by itself now (the Journal's Day book has no manual save): the old switch is ignored
    if (this.now() - (this._sweptAt || 0) >= SWEEP_MS) {
      this._sweptAt = this.now();
      await this.backfill();
      await this.refresh();
      await this.labBackfill();
      await this.snapshotBackfill();
    }
    const t = istParts(this.now());
    if (t.dow === 0 || t.dow === 6 || t.mins < AUTO_AT || t.mins > AUTO_UNTIL) return null;
    if (this.isHoliday(t.date)) return null;
    const doc = this._doc(); // read here, after the sweep: read before it, the save below took back the days the sweep had just saved
    const a = doc.auto;
    if (a.done === t.date) return null;
    if (a.date === t.date && (a.attempts >= MAX_ATTEMPTS || this.now() - (a.lastTry || 0) < RETRY_MS)) return null;
    const attempts = a.date === t.date ? a.attempts + 1 : 1;
    doc.auto = { ...a, date: t.date, attempts, lastTry: this.now() };
    this._save(doc);
    /** @type {CaptureOut | undefined} */ let out;
    try {
      out = await this.capture(t.date, { by: "auto" });
    } catch (err) {
      this.log.log(`[analysis] automatic capture failed: ${err.message}`);
      return null;
    }
    // done for the day when a report was saved, or when there simply were no trades to report
    const after = this._doc();
    const noTrades = out && out.skipped === "no trades";
    const notRead = noTrades && (out.notes || []).some((/** @type {string} */ n) => /trades could not be read/i.test(n));
    if (!notRead) {
      after.auto = { ...after.auto, done: t.date };
      this._save(after);
    }
    // the saved report, to the owner's phone when notifications are set up (server/notify.js)
    if (out && out.summary && typeof this.onReport === "function") Promise.resolve().then(() => this.onReport(out)).catch(() => {});
    return out;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log.log(`[analysis] ${err.message}`));
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

/* ---------------------------------------------------------------- the Journal's Retrospective (28 Nov 2026) */

// the page's own filters on the days of a range
const ONLY = { red: (/** @type {string} */ d) => (d.booked || 0) < 0, leaky: (/** @type {string} */ d) => typeof d.capture === "number" && d.capture < 40, events: (/** @type {string} */ d) => d.events.length > 0 };
/** @type {Record<string, string>} */ const ONLY_WORDS = { red: "only the red days", leaky: "only the days that kept under 40% of what was on offer", events: "only the event days" };

/** The range's figures for the AI: compact, the desk's own numbers only (no trades' prices, no account figures). */
function retroFigures(/** @type {Shape3} */ r) {
  return {
    range: { from: r.from, to: r.to },
    daysShown: r.only ? ONLY_WORDS[r.only] : "every trading day in the range",
    totals: r.totals,
    // win rate, timings and groups already worked out by the journal
    analytics: r.insights ? { kpis: r.insights.kpis, byEntryTime: r.insights.groups.entry, bySide: r.insights.groups.side, byHoldingTime: r.insights.groups.hold, byTradesPerDay: r.insights.groups.perDay, bySymbol: r.insights.groups.symbol, doingWell: r.insights.keep, losingWith: r.insights.avoid } : null,
    habits: r.habits.map((h) => ({ habit: h.title, inRange: h.count, everInRecord: h.ever, days: h.days, lastDate: h.lastDate, netOfThoseTrades: h.net, cost: h.cost, repeating: h.repeating, rule: h.rule })),
    outcomes: r.outcomes.map((o) => ({ outcome: o.name, trades: o.count, net: o.net })),
    weekdays: r.weekdays.map((w) => ({ day: w.key, days: w.days, net: w.net, avg: w.avg, capture: w.capture })),
    eventDays: r.eventKinds.map((k) => ({ kind: k.key, days: k.days, net: k.net, avg: k.avg, capture: k.capture })),
    exitHours: r.hours,
    days: r.days.slice(0, 60).map((d) => ({
      date: d.date,
      weekday: d.weekday,
      events: d.events.map((e) => e.label),
      trades: d.trades,
      booked: d.booked,
      peakOnOffer: d.peak,
      leftOnTable: d.left,
      leastLossOnOffer: d.leastLoss,
      lossBeyondLeast: d.extraLoss,
      capturePct: d.capture,
      bestTrade: d.bestTrade ? { peak: d.bestTrade.pnl, peakAt: d.bestTrade.clock, booked: d.bestTrade.booked, bookedAt: d.bestTrade.bookedAt } : null,
      habits: d.habits.map((h) => `${h.title} (${h.upTo} times so far)`),
    })),
  };
}

Object.assign(DayAnalysis.prototype, {
  _retroDesk() {
    if (!this._retroAi) this._retroAi = new RetroDesk({ ai: this.ai });
    return this._retroAi;
  },

  _retroDoc() {
    const d = this.docs.read(RETRO_AI, null);
    return { items: (d && d.items && typeof d.items === "object" ? d.items : {}) || {} };
  },

  _retroPut(/** @type {string} */ key, /** @type {Value} */ value) {
    const doc = this._retroDoc();
    doc.items[key] = value;
    const keys = Object.keys(doc.items).sort((a, b) => String(doc.items[a].at || "").localeCompare(String(doc.items[b].at || "")));
    for (const k of keys.slice(0, Math.max(0, keys.length - RETRO_KEEP))) delete doc.items[k];
    this.docs.write(RETRO_AI, doc);
  },

  /** The Retrospective's figures for a range (default: everything on record). Reads only. */
  async retroRange(/** @type {{ from?: string | null, to?: string | null, only?: null }} */ { from = null, to = null, only = null } = {}) {
    const today = istParts(this.now()).date;
    const ok = (/** @type {string} */ x) => (x && DATE_RE.test(x) ? x : null);
    const f = ok(from);
    const t = ok(to) && ok(to) < today ? ok(to) : today;
    const rows = this._tbl(OUTS);
    let days = [];
    if (this.source && typeof this.source.journalDays === "function") {
      try {
        days = (await this.source.journalDays(f || "2014-01-01", t)) || [];
      } catch (_) {
        days = [];
      }
    }
    /** @type {{ expiries: Expiry[], custom: CustomRow[] }} */ let ev = { expiries: [], custom: [] };
    if (this.source && typeof this.source.events === "function") {
      try {
        ev = (await this.source.events()) || ev;
      } catch (_) {
        /* the days are shown without their events */
      }
    }
    const input = { rows, days, events: eventsByDate({ ...ev, from: f, to: t }), from: f, to: t };
    let r = retroDays(input);
    const test = ONLY[only];
    if (test) r = retroDays({ ...input, dates: new Set(r.days.filter(test).map((d) => d.date)) });
    return { ...r, only: test ? only : null, insights: insights(r.days) };
  },

  /**
   * The Retrospective with the AI's review. When no review was written on these very figures and NVIDIA's free AI is ready, a
   * free review is started by itself (never a paid one); the page reads it when it is done.
   */
  async retro(/** @type {{ from: string, to: string }} */ range = {}) {
    const r = await this.retroRange(range);
    const figures = retroFigures(r);
    const sig = crypto.createHash("sha1").update(JSON.stringify(figures)).digest("hex").slice(0, 16);
    const key = `${r.from || "all"}|${r.to || ""}${r.only ? `|${r.only}` : ""}`;
    const have = this._retroDoc().items[key] || null;
    const desk = this._retroDesk();
    const choices = desk.choices();
    const fresh = have && have.sig === sig && have.review;
    if (!this._retroBusy) this._retroBusy = new Set();
    const tried = have && have.sig === sig && have.error && Date.parse(have.at) > this.now() - RETRO_RETRY_MS;
    // not while old days are being replayed: the figures change with every day (the review follows once it is done)
    if (!fresh && !tried && r.totals.trades > 0 && choices.free && !this._retroBusy.has(key) && !(this._replay && this._replay.running)) {
      this._retroBusy.add(key);
      desk
        .review(figures)
        .then((/** @type {ReviewOut} */ x) => this._retroPut(key, { sig, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: true } }))
        .catch((err) => this._retroPut(key, { ...(have || {}), sig: have && have.review ? have.sig : sig, at: new Date(this.now()).toISOString(), error: err && err.message ? err.message : "The free AI could not answer." }))
        .finally(() => this._retroBusy.delete(key));
    }
    return {
      ...r,
      replay: this.replayInfo(r),
      ai: {
        review: have && have.review ? have.review : null,
        by: have && have.review ? have.by : null,
        at: have ? have.at : null,
        current: Boolean(fresh),
        running: this._retroBusy.has(key),
        error: have && have.sig === sig && !have.review ? have.error || null : null,
        choices,
      },
    };
  },

  /** A review on request (a press on the page): NVIDIA's free models by default, or the company and model chosen. */
  async retroAi(/** @type {{ from: string, to: string }} */ range = {}, /** @type {{ provider?: string, model?: string }} */ { provider = "", model = "" } = {}) {
    const r = await this.retroRange(range);
    if (!r.totals.trades) throw new AnalysisError("There are no trades in this range to review.", "empty", 400);
    const figures = retroFigures(r);
    const sig = crypto.createHash("sha1").update(JSON.stringify(figures)).digest("hex").slice(0, 16);
    const key = `${r.from || "all"}|${r.to || ""}${r.only ? `|${r.only}` : ""}`;
    const x = await this._retroDesk().review(figures, { provider: String(provider || "").slice(0, 20), model: String(model || "").slice(0, 120) });
    const rec = { sig, at: new Date(this.now()).toISOString(), review: x.data, by: { company: x.company, model: x.model, free: x.free, auto: false } };
    this._retroPut(key, rec);
    return { review: rec.review, by: rec.by, at: rec.at, current: true };
  },

  /* ------------------------------------------------------------- replay old days (6 Dec 2026) */

  _replayDoc() {
    const d = this.docs.read(REPLAY, null);
    return { tried: (d && d.tried) || {} };
  },

  /** Did any trade of the day get its best moment measured? */
  _measured(/** @type {string} */ date) {
    return this._tbl(OUTS).filter((/** @type {ListRow} */ r) => r.date === date && typeof r.peakPnl === "number" && r.outcome !== "unmeasured").length;
  },

  /**
   * The days of a Retrospective range that have no replay: never tried, and tried without a single price (Zerodha had none:
   * a renamed or delisted stock, delivery trades only, or no data add-on), plus the job when one is running or just ran.
   */
  replayInfo(/** @type {Shape3} */ r) {
    const today = istParts(this.now()).date;
    const tried = this._replayDoc().tried;
    const open = (r.days || []).filter((d) => d.peak === null && (d.trades || 0) > 0 && d.date < today);
    return {
      missing: open.filter((d) => !tried[d.date]).length,
      noPrices: open.filter((d) => tried[d.date]).length,
      job: this.replayStatus().job,
    };
  },

  /** The replay now: { job: { running, from, to, total, done, measured, noPrices, failed, current, startedAt, finishedAt, error } | null }. */
  replayStatus() {
    const j = this._replay;
    if (!j) return { job: null };
    const { stopAsked, ...shown } = j;
    return { job: { ...shown, stopping: Boolean(stopAsked && j.running) } };
  },

  /**
   * Replay every day of the range that has closed trades and no replay (newest first, at most REPLAY_MAX), one after another
   * in the background. retry: the days tried before without a price are tried again. Reads prices only — no AI, no order.
   */
  async startReplay(/** @type {{ from?: string | null, to?: string | null, retry?: boolean }} */ { from = null, to = null, retry = false } = {}) {
    if (this._replay && this._replay.running) return this.replayStatus();
    if (typeof this.source.minuteBars !== "function") throw new AnalysisError("Replays need Zerodha's 1-minute prices, which this server cannot read.", "unavailable", 409);
    if (typeof this.source.connected === "function" && !this.source.connected()) throw new AnalysisError("Zerodha is not connected: log in to Kite first — the replay reads its 1-minute prices.", "not_connected", 409);
    const r = await this.retroRange({ from, to });
    const today = istParts(this.now()).date;
    const tried = this._replayDoc().tried;
    const todo = (r.days || [])
      .filter((d) => d.peak === null && (d.trades || 0) > 0 && d.date < today && (retry || !tried[d.date]))
      .map((d) => d.date)
      .sort()
      .reverse()
      .slice(0, REPLAY_MAX);
    /** @type {Job} */ const job = { running: todo.length > 0, from: r.from, to: r.to, total: todo.length, done: 0, measured: 0, noPrices: 0, failed: 0, current: null, startedAt: new Date(this.now()).toISOString(), finishedAt: todo.length ? null : new Date(this.now()).toISOString(), error: "", stopAsked: false };
    this._replay = job;
    if (todo.length) this._runReplay(job, todo).catch((err) => this.log.log(`[analysis] replay: ${err && err.message ? err.message : err}`));
    return this.replayStatus();
  },

  /** Stop after the day being replayed now. */
  stopReplay() {
    if (this._replay && this._replay.running) this._replay.stopAsked = true;
    return this.replayStatus();
  },

  async _runReplay(/** @type {Job} */ job, /** @type {string[]} */ todo) {
    const pause = Number.isFinite(this.replayPauseMs) ? this.replayPauseMs : 800; // gentle on Zerodha's limits
    let empty = 0;
    /** @type {string[]} */ let emptyDays = [];
    try {
      for (const date of todo) {
        if (job.stopAsked) break;
        if (typeof this.source.connected === "function" && !this.source.connected()) {
          job.error = "The Zerodha session ended: log in to Kite again and press Replay to go on.";
          break;
        }
        job.current = date;
        const doc = this._replayDoc();
        try {
          await this.lab(date, { refresh: true, stored: true });
          const n = this._measured(date);
          doc.tried[date] = { at: new Date(this.now()).toISOString(), measured: n };
          if (n) {
            job.measured += 1;
            empty = 0;
            emptyDays = [];
          } else {
            job.noPrices += 1;
            empty += 1;
            emptyDays.push(date);
          }
        } catch (err) {
          job.failed += 1;
          doc.tried[date] = { at: new Date(this.now()).toISOString(), measured: 0, error: String((err && err.message) || err).slice(0, 200) };
        }
        this.docs.write(REPLAY, doc);
        job.done += 1;
        if (empty >= REPLAY_EMPTY_STOP) {
          // days in a row without a price: more likely the login or Zerodha's historical-data add-on than the days themselves —
          // those days are not marked as tried, so the next press tries them again
          const d2 = this._replayDoc();
          for (const k of emptyDays) delete d2.tried[k];
          this.docs.write(REPLAY, d2);
          job.noPrices -= emptyDays.length;
          job.done -= emptyDays.length;
          job.error = `Zerodha gave no 1-minute prices for ${REPLAY_EMPTY_STOP} days in a row, so the replay stopped. Check the Zerodha login (and that the account has Kite Connect's historical data), then press Replay again.`;
          break;
        }
        if (pause > 0) await new Promise((res) => setTimeout(res, pause));
      }
    } finally {
      job.running = false;
      job.current = null;
      job.finishedAt = new Date(this.now()).toISOString();
    }
  },
});

module.exports = { DayAnalysis, AnalysisError, NAME, retroFigures };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {import("../ai/retrodesk").ReviewOut} ReviewOut */
/** @typedef {import("../market/indices").SeasonalPathCurrentPathRow} SeasonalPathCurrentPathRow */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./insights").InsightsOut} InsightsOut */
/** @typedef {import("./retro-days").RetroDaysDay} RetroDaysDay */
/** @typedef {import("./retro-days").RetroDaysEventKind} RetroDaysEventKind */
/** @typedef {import("./retro-days").RetroDaysHabit} RetroDaysHabit */
/** @typedef {import("./retro-days").RetroDaysHour} RetroDaysHour */
/** @typedef {import("./retro-days").RetroDaysOutcome} RetroDaysOutcome */
/** @typedef {import("./retro-days").RetroDaysTotals} RetroDaysTotals */
/** @typedef {import("./retro-days").RetroDaysWeekday} RetroDaysWeekday */
/** @typedef {import("./snapshot").OutcomeRow} OutcomeRow */
/** @typedef {NonNullable<ReturnType<typeof retroFigures>>} RetroFiguresOut */
/** @typedef {NonNullable<Awaited<ReturnType<DayAnalysis["_read"]>>>} ReadOut */
/** @typedef {NonNullable<ReturnType<typeof fundsOf>>} FundsOfOut */
/** @typedef {NonNullable<Awaited<ReturnType<DayAnalysis["_bars"]>>>} BarsOut */
/** @typedef {{ available: number, opening: number, used: number, net: number, source: string }} Shape */
/** @typedef {{ date: string, net: number, gross: number, charges: number, trades: number }} Shape2 */
/** @typedef {{ closedTrips: Function, minuteBars: (symbol: string, fromMs: number, toMs: unknown) => unknown, connected: () => unknown, flightDay: (date: string) => unknown, journalDays: Function, events: Function, discipline: () => unknown, daysWithTrips: Function, funds: Function, positions: Function, market: Function }} Source */
/** @typedef {{ docs: FileDocs, source: Source, ai?: AiService | null, now?: () => number, log?: Log, isHoliday?: () => boolean }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<DayAnalysis["_doc"]>>} DocOut */
/** @typedef {{ date: string, weekday?: string, summary?: Summary, margin?: Shape | null, market?: MarketService | null, trades?: Trade[], hours?: Hour[], symbols?: SymbolT[], practices?: { good: { id: string, title: string, detail: string }[], bad: BadRow[] }, score?: number | null, why?: string[], advice?: string[], edited?: boolean, source?: string, capturedAt?: string, editedAt?: string | null, overrides?: { grossProfit: number, grossLoss?: number } | null, formerOverrides?: null, notes: string[] | Notes, ai?: Ai | null, readNotes?: unknown[], aiError?: string, skipped?: string }} Rec */
/** @typedef {{ trades: number, wins: number, losses: number, flat: number, winRatePct: number, grossProfit: number, grossLoss: number, gross: number, charges: Charges, other: number, net: number, netPctOfMargin: number | null, chargesPctOfGross: number, chargesPctOfProfit: number, avgWin: number, avgLoss: number, payoff: number | null, profitFactor: number | null, bestTrade: number, worstTrade: number, avgHoldMin: number, turnover: number, long: number, short: number, intraday: number, openPositions: number | null }} Summary */
/** @typedef {{ brokerage: number, stt: number, exchange: number, sebi: number, gst: number, stamp: number, dp: number, other?: number, total?: number, statutory?: number, brokerAndOther?: number }} Charges */
/** @typedef {{ key: string, symbol: string, side: string, qty: number, entryAt: string | number, exitAt: string | number, entryAvg: number, exitAvg: number, pnl: number, charges: number, net: number, holdMin: number, product: string, exchange?: string, intraday?: boolean, maxQty?: number, parts?: Charges }} Trade */
/** @typedef {{ hour: string, trades: number, wins: number, net: number }} Hour */
/** @typedef {{ symbol: string, trades: number, wins: number, net: number }} SymbolT */
/** @typedef {{ id: string, title: string, detail: string, advice: string, impact: number | null }} BadRow */
/** @typedef {{ text: string, rating?: number | null, lessons?: string[], mood?: string }} Notes */
/** @typedef {{ at: string, model: string, headline: string, why: string, worked: string[], hurt: unknown[], advice: string[], tomorrow: string[], caveat: string }} Ai */
/** @typedef {{ id: string, ver?: number, sig?: string, at?: string, snap?: Snap, date?: string, key?: string, symbol?: string, side?: string, qty?: number, entryAt?: number, exitAt?: number, entryClock?: string, exitClock?: string, entryAvg?: number, exitAvg?: number, holdMin?: number, net?: number, pnl?: number, peakClock?: string | null, peakPnl?: number | null, peakPct?: number | null, leftOnTable?: number | null, gapMin?: number | null, efficiency?: number | null, ranOn?: number | null, missed?: number, avoided?: number | null, outcome?: string, tone?: string, text?: string, flags?: string[], vsVwapPct?: number | null, opening?: string | null, minutesIn?: number | null, kind?: string, title?: string, rule?: string, status?: string, note?: string, masteredAt?: string | null, createdAt?: string, updatedAt?: string }} ListRow */
/** @typedef {{ ver?: number, date: string, summary?: Summary2, headline?: string[], day?: Day, trades?: Trade2[], moments?: Moment[], notes?: string[], available?: boolean, reason?: string, cachedAt?: string }} Snap */
/** @typedef {{ trades: number, net: number, leftOnTable: number, booked: number, gaveBack: number, leftEarly: number, neverPaid: number, cutInTime: number, score: number, peak: Peak | null, trough: Peak | null, givenBack: number | null }} Summary2 */
/** @typedef {{ at: number, clock: string, pnl: number, holding: string[] }} Peak */
/** @typedef {{ measured: boolean, peak: Peak, trough: Peak, close: number, givenBack: number, stopAt: number | null, targetAt: number | null, curve: number[][] }} Day */
/** @typedef {{ key: string, n: number, symbol: string, side: string, qty: number, entryAt: number, exitAt: number, entryClock: string, exitClock: string, entryAvg: number, exitAvg: number, holdMin: number, pnl: number, charges: number, net: number, peak?: Peak2 | null, worst?: Peak2 | null, booked?: number, leftOnTable?: number | null, gapMin?: number | null, efficiency?: number | null, ranOn?: number | null, avoided?: number | null, missed?: number, afterPeak?: Peak2 | null, coach?: Coach | null, context?: Context | null, flags: string[], outcome?: Outcome, intraday?: boolean, read?: Read | null, whatIf?: WhatIf }} Trade2 */
/** @typedef {{ at: number, clock: string, price: number, pnl: number, pct?: number, kind?: string }} Peak2 */
/** @typedef {{ at: number, clock: string, price: number, pnl: number, said: boolean, vsYours: number }} Coach */
/** @typedef {{ vsVwapPct: number, opening: string, rangePos: number, minutesIn: number }} Context */
/** @typedef {{ id: string, name: string, tone: string, text: string }} Outcome */
/** @typedef {{ bars: number, mfe: number, mae: number, mfePct: number, maePct: number, capture: number, ranOn: number, avoided: number, vwap: number, vsVwapPct: number, rangePos: number, opening: string, orBreak: boolean, minutesIn: number, bestExit: Peak2, bestExitDay: Peak2, worst: Peak2, timing: { gapMin: number, leftOnTable: number, efficiency: number }, path: number[][], coach: { exit: Peak2, changes: object[], gapMin: number, vsYours: number } }} Read */
/** @typedef {{ fixed?: Fixed, trail?: Fixed, breakeven?: Fixed, close?: Fixed, coach?: Fixed }} WhatIf */
/** @typedef {{ exit: number, how: string, at: number, pnl: number, net: number }} Fixed */
/** @typedef {{ at: number, clock: string, kind: string, key?: string, symbol?: string, side?: string, text: string, price?: number | null, flags?: string[], pnl?: number, outcome?: string, state?: string | null }} Moment */
/** @typedef {{ date: string, trades?: Trade2[], summary?: Summary3, rules?: Rule[], best?: Rule | null, flags?: Flag[], limits?: Limits | null, notes?: string[], available?: boolean, cachedAt?: string, reason?: string }} Lab */
/** @typedef {{ trades: number, replayed: number, gross: number, charges: number, net: number, capture: number | null, ranOn: number, avoided: number, score: number, label: string, bestPossible: number | null, efficiency: number | null, leftOnTable: number | null, early: number, late: number, onTime: number, avgGapMin: number | null, coachNet: number | null, coachVsYours: number | null }} Summary3 */
/** @typedef {{ id: string, name: string, net: number, trades: number, vsActual: number }} Rule */
/** @typedef {{ id: string, name: string, major: boolean, text: string, count: number, net: number }} Flag */
/** @typedef {{ maxQty?: number, maxValue?: number, riskPerTradePct?: number, dailyLossPct?: number, lockActivatePct?: number, lockKeepPct?: number, lockStepPct?: number, lockKeepStepPct?: number, maxOpen?: number, weeklyLossPct?: number, monthlyLossPct?: number, capitalSource?: string, capitalFixed?: number, maxSymbolPct?: number, maxSectorPct?: number, maxLots?: number, checkMargin?: boolean, targetPct?: number, targetAction?: string, targetTighten?: number, capitalFloor?: number }} Limits */
/** @typedef {{ from: string, to: string, days: RetroDaysDay[], totals: RetroDaysTotals, outcomes: RetroDaysOutcome[], habits: RetroDaysHabit[], weekdays: RetroDaysWeekday[], eventKinds: RetroDaysEventKind[], hours: RetroDaysHour[], only: null, insights: InsightsOut }} Shape3 */
/** @typedef {{ sig: string, at: string, review: Review, by: By }} Value */
/** @typedef {{ summary: string, repeating: unknown[], keep: unknown[], rules: unknown[], events: string, timing: string, next: unknown[] }} Review */
/** @typedef {{ company: string, model: string, free: boolean, auto: boolean }} By */
/** @typedef {{ running: boolean, from: string, to: string, total: number, done: number, measured: number, noPrices: number, failed: number, current: Current | null, startedAt: string, finishedAt: string | null, error: string, stopAsked: boolean }} Job */
/** @typedef {{ id?: string, label?: string, model?: string, company?: string, free?: boolean, attempt?: number, at?: string, provider?: string, by?: string, data?: Data, note?: string, verified?: { by: string, disputed: number }, y?: number, path?: SeasonalPathCurrentPathRow[] }} Current */
/** @typedef {{ introduction?: string, basics?: string[], sections?: Section[], examples?: { title: string, story: string, takeaway: string }[], summary: string[], terms?: Term[], tables?: { title: string, columns: string[], rows: unknown[][] }[], bullish?: string[], bearish?: string[], limitations?: string[], facts?: string[], interpretations?: string[], assumptions?: string[], applications?: string[], misconceptions?: { myth: string, truth: string }[], questions?: Question[], scenarios?: Scenario[], remember?: { term: string, why: string }[] }} Data */
/** @typedef {{ number: string, title: string, explanation: string, comparison: string, why: string, example: string }} Section */
/** @typedef {{ term: string, slug: string, full_form: string, simple_meaning: string, how_it_works: string, example: string, how_to_interpret: string, bullish_bearish: string, common_mistakes: string, related: string[] }} Term */
/** @typedef {{ question: string, answer: string | number, options?: string[], explanation?: string, chapter?: string }} Question */
/** @typedef {{ title: string, situation: string, question: string, answer: string, explanation: string, chapter: string }} Scenario */
/** @typedef {NonNullable<Awaited<ReturnType<DayAnalysis["_flights"]>>>[number]} Flight */
/** @typedef {NonNullable<Awaited<ReturnType<DayAnalysis["_capture"]>>>} CaptureOut */
/** @typedef {{ name?: string, date: string, kind: string, index?: boolean, exchange?: string, status?: string, what?: string }} Expiry */
/** @typedef {{ date: string, kind: string, title: string, symbols?: string[] }} CustomRow */
