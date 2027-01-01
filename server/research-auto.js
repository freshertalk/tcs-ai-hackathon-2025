"use strict";
// Research that runs by itself: before the open (08:45 IST) and after the close (16:00 IST),
// on weekdays, for the watchlist. It is the listener the desk keeps while nobody is looking —
// prices, history, the measured odds, the stock's habits and the market's state are read and
// weighed into each stock's direction, and the report is waiting when the trader arrives.
//
// Without AI it costs nothing and needs no key. With "AI notes" on, the same run also checks
// company news and the world markets and has the model write a note per stock — that uses
// Anthropic tokens, so it is off until switched on.
//
// It lives outside server/ai on purpose: the AI folder holds no timers (a test enforces it),
// and nothing here can place an order.

const NAME = "research/auto.json";
const IST = 5.5 * 3600 * 1000;
const WINDOWS = {
  pre: { from: 8 * 60 + 45, to: 9 * 60 + 14, label: "08:45" },
  post: { from: 16 * 60, to: 18 * 60, label: "16:00" },
};

function istParts(/** @type {number} */ ms) {
  const d = new Date(ms + IST);
  return { date: d.toISOString().slice(0, 10), dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Which run, if any, is due at this moment. Pure, for tests. */
function dueRun(/** @type {number} */ ms, /** @type {ReadLastRuns | StateLastRuns} */ lastRuns = {}) {
  const t = istParts(ms);
  if (t.dow === 0 || t.dow === 6) return null;
  for (const phase of /** @type {("pre" | "post")[]} */ (["pre", "post"])) {
    const w = WINDOWS[phase];
    if (t.mins >= w.from && t.mins <= w.to && lastRuns[phase] !== t.date) return { phase, date: t.date };
  }
  return null;
}

class ResearchAuto {
  constructor(/** @type {ConstructorArgs} */ { ai, market, docs, now = () => Date.now(), log = console, isHoliday = () => false }) {
    this.ai = ai;
    this.market = market;
    this.docs = docs;
    this.now = now;
    this.log = log;
    this.isHoliday = isHoliday;
    this.timer = null;
  }

  _state() {
    const d = this.docs.read(NAME, null);
    return { enabled: true, withAi: false, lastRuns: {}, history: [], ...(d && typeof d === "object" ? d : {}) };
  }

  status() {
    const s = this._state();
    return { enabled: s.enabled, withAi: s.withAi && (!this.ai.guard || this.ai.guard.autoAllowed()), aiHeld: Boolean(s.withAi && this.ai.guard && !this.ai.guard.autoAllowed()), times: { pre: WINDOWS.pre.label, post: WINDOWS.post.label }, lastRuns: s.lastRuns, history: s.history.slice(0, 10), aiConfigured: this.ai.configured() };
  }

  set(/** @type {{ enabled?: boolean, withAi?: boolean }} */ { enabled, withAi } = {}) {
    const s = this._state();
    if (typeof enabled === "boolean") s.enabled = enabled;
    if (typeof withAi === "boolean") s.withAi = withAi;
    this.docs.write(NAME, s);
    return this.status();
  }

  /**
   * The day's run that ended without a report — an error, or the server restarted in the middle of it — may start again while its
   * window lasts (30 Dec 2026: it counted as done, and the morning had no research). Three tries in all; two with AI notes.
   */
  _again(/** @type {StateOut} */ s) {
    const r = s.run;
    if (!r || r.over || s.lastRuns[r.phase] !== r.date) return;
    const job = this.ai.research.job;
    const mine = job && job.id === r.id ? job : null;
    if (mine && !mine.finishedAt) return; // still going
    const kept = (mine && mine.reportId) || (typeof this.ai.research._all === "function" && this.ai.research._all().some((x) => x.id === r.id));
    if (kept || r.tries >= (r.withAi ? 2 : 3)) s.run = { ...r, over: true };
    else delete s.lastRuns[r.phase];
    this.docs.write(NAME, s);
  }

  /** Called every minute. Starts a run when one is due; never two at once, never twice a day (but see _again). */
  tick() {
    const s = this._state();
    if (!s.enabled) return null;
    this._again(s);
    const due = dueRun(this.now(), s.lastRuns);
    if (!due) return null;
    if (this.market.mode() !== "kite") return null; // no live data: nothing worth a report
    if (this.isHoliday(due.date)) {
      s.lastRuns[due.phase] = due.date;
      this.docs.write(NAME, s);
      return null;
    }
    // AI notes written by the morning/evening run would spend credit nobody asked for: held back unless the owner lifted AI credit protection
    const withAi = s.withAi && this.ai.configured() && (!this.ai.guard || this.ai.guard.autoAllowed());
    try {
      this.ai.research.start({ phase: due.phase, useAi: withAi, news: withAi, world: withAi && due.phase === "pre" });
    } catch (err) {
      if (err && err.code === "busy") return null; // a run the trader started is going: try next minute
      this.log.log(`[research] automatic ${due.phase}-market run could not start: ${err.message}`);
    }
    s.lastRuns[due.phase] = due.date;
    const job = this.ai.research.job;
    const before = s.run && s.run.phase === due.phase && s.run.date === due.date ? s.run.tries : 0;
    s.run = job && job.id ? { id: job.id, phase: due.phase, date: due.date, withAi, tries: before + 1 } : null;
    s.history = [{ at: new Date(this.now()).toISOString(), phase: due.phase, withAi }, ...s.history].slice(0, 30);
    this.docs.write(NAME, s);
    this.log.log(`[research] automatic ${due.phase}-market research started${withAi ? " with AI notes" : " (data and direction)"}`);
    return due;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        this.log.log(`[research] ${err.message}`);
      }
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    clearInterval(this.timer || undefined);
    this.timer = null;
  }
}

module.exports = { ResearchAuto, dueRun, WINDOWS, NAME };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./types/records").Stored} ReadLastRuns */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<NonNullable<ReturnType<ResearchAuto["_state"]>>["lastRuns"]>} StateLastRuns */
/** @typedef {{ ai: AiService, market: MarketService, docs: FileDocs, now?: () => number, log?: Log, isHoliday?: (date: string) => boolean }} ConstructorArgs */
/** @typedef {NonNullable<ReturnType<ResearchAuto["_state"]>>} StateOut */
