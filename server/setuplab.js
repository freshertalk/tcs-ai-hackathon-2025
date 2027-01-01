"use strict";
// The set-up lab: every classic intraday set-up (market/setups.js) measured on the NIFTY 100's own
// recent sessions, after costs — so the desk knows which of the textbook's set-ups have actually paid
// here, at what time of day, and which have lost money.
//
//   WHEN    each weekday evening after the close (from 3:45 PM IST) while Zerodha is connected, once a
//           day; once at a quiet hour if it has never run; or on request (Run now).
//   HOW     each NIFTY 100 stock's 5-minute bars for about the last 30 sessions are read from Zerodha's
//           history, one stock at a time, well inside its limit of three requests a second. Every set-up
//           is traded by its rules on those bars — the signal at a bar's close, the entry at the next
//           bar's open, out at the stop (first, when both fall in one bar), the target or 3:15 PM — with
//           Zerodha-style intraday charges on ₹1 lakh taken off. One trade per set-up, side and stock a day.
//   PROVEN  (30 Dec 2026) thirty sessions choose and judge at once, so they prove nothing. Every session's sums are kept, a year of
//           them worked out once from the stored bars; the earlier sessions say what to ask of each set-up and the later ones, which
//           chose nothing, answer it with every try counted (market/labproof.js)
//   USE     only what is proven moves the live scanner's score: a set-up that pays adds weight its way, one that loses lowers its own
//           side. Everything else counts exactly nothing there. The skills file, TradeAI's agent and the scanner's AI review are told
//           the same words. The textbook proposes, the measurement decides.
//   STOCKS  each day on the stocks that counted that day (server/members.js), not on today's list
//
// It reads the market. It never trades. It lives outside server/ai (which holds no timers).

const SU = require("./market/setups");
const SNAP = require("./market/index-snapshots.json");
const LP = require("./market/labproof");
const A = require("./market/asof");
const { peek } = require("./docs");
const { chargeParts } = require("./trading/journal");
const COSTS = require("./market/costs");
const { VERSION: RULE } = require("./market/planner"); // a record made under other stops and targets is not this rule's record

/** The round trip's charges in rupees: Zerodha-style intraday equity on NSE (the journal's own calculation). */
function costOf(/** @type {number} */ entry, /** @type {number} */ exit, /** @type {number} */ qty, /** @type {boolean} */ long) {
  const buy = (long ? entry : exit) * qty;
  const sell = (long ? exit : entry) * qty;
  const p = chargeParts({ exchange: "NSE", turnoverBuy: buy, turnoverSell: sell, intraday: true });
  return p.brokerage + p.stt + p.exchange + p.sebi + p.gst + p.stamp;
}

const LAB = "setups/lab.json";
const PROOF = "setups/proof.json"; // { rule, days, choice, answer }: every session's sums and what they have proven
const SECTION = "## Intraday set-ups measured on this desk (written by itself)";
const DAYS = 45; // calendar days of 5-minute history: about 30 sessions
const GAP_MS = 400;
const MIN_TRADES = 30;
const WARM = 10; // sessions a stock needs behind it before its set-ups are read as they are live (its usual volume and bars by time of day)
const YEAR = 370; // calendar days of the stored bars the record starts from
const SLICE = 40; // sessions worked out in one go: about 50 ms of the server's one thread
const IST = 5.5 * 3600 * 1000;
const { num, istDate } = require("./figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST).getUTCDay();
  return d >= 1 && d <= 5;
};
const { sleep } = require("./heal");

/** @type {Record<string, number>} */ const RANK = { proven: 0, "not proven": 1, losing: 2 };

class SetupLabError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class SetupLab {
  /** @param members  server/members.js: who counts on which day   @param stored  async (symbol) → its stored year of 5-minute bars */
  constructor(/** @type {ConstructorArgs} */ { market, ai = null, docs, now = () => Date.now(), log = console, universe = null, gapMs = GAP_MS, members = null, stored = null }) {
    this.members = members;
    this.stored = stored;
    this.market = market;
    this.ai = ai;
    this.docs = docs;
    this.now = now;
    this.log = log;
    /** @type {(() => string[]) | null} */ this.fixedUniverse = universe;
    this.gapMs = gapMs;
    /** @type {Job | null} */ this.job = null; // { at, trigger, done, total, current, error }
    /** @type {NodeJS.Timeout[]} */ this.timers = [];
    this._edges = null;
  }

  universe() {
    if (Array.isArray(this.fixedUniverse)) return this.fixedUniverse;
    let list = null;
    try {
      list = this.market.indexList ? this.market.indexList.list("nifty100") : null;
    } catch (_) {
      list = null;
    }
    return (list && list.length ? list : SNAP.indices.nifty100 || []).slice(0, 100);
  }

  _live() {
    try {
      return this.market.mode() === "kite" && Boolean(this.market.kiteState().connected);
    } catch (_) {
      return false;
    }
  }

  /** Is the measurement older than the last finished session (the evening's run was missed)? For the supervisor. */
  behind(/** @type {string} */ lastSession) {
    if (!this._live() || (this.job && !this.job.finishedAt)) return false;
    const last = this.docs.read(LAB, null);
    return !last || !last.at || last.rule !== RULE || istDate(Date.parse(last.at)) < lastSession;
  }

  /**
   * The saved record, each set-up with what has been proven of it, or { available: false }.
   * @returns {Rec}
   */
  view() {
    const d = this.docs ? this.docs.read(LAB, null) : null;
    const job = this.job ? { ...this.job } : null;
    if (!d) return { available: false, running: Boolean(job && !job.finishedAt), job, reason: "Not measured yet: the lab runs by itself each weekday evening after the close while Zerodha is connected, or on Run now." };
    const p = this._proof();
    const row = (/** @type {Shape2} */ r) => ({ ...r, earlier: (p.choice && p.choice.claims[r.key]) || null, later: (p.answer && p.answer.rows[r.key]) || null, proof: this._standing(p, r.key), words: LP.words(p.answer && p.answer.rows[r.key]) });
    const summary = d.summary ? { ...d.summary, rows: (d.summary.rows || []).map(row).sort((/** @type {Shape2} */ x, /** @type {Shape2} */ y) => RANK[x.proof] - RANK[y.proof] || (y.later ? y.later.avgR || 0 : 0) - (x.later ? x.later.avgR || 0 : 0)) } : d.summary;
    return { available: true, ...d, summary, proof: this._told(p), running: Boolean(job && !job.finishedAt), job };
  }

  /** The proof record of the trading rule in force (an empty one before the first run); `own`: a copy that may be changed. */
  _proof(/** @type {{ own?: boolean }} */ { own = false } = {}) {
    const p = this.docs ? (own ? this.docs.read(PROOF, null) : peek(this.docs, PROOF)) : null;
    const slip = COSTS.slipPct();
    // days added up at another slippage are not this record's: once the desk's own orders say it is a hundredth of a percent or more
    // away, the next run reads its year again (31 Dec 2026)
    const other = own && p && Math.abs((p.slip ?? COSTS.SLIP_PCT) - slip) > 0.0099;
    return p && p.rule === RULE && p.days && !other ? p : { rule: RULE, slip, days: {}, choice: null, answer: null };
  }

  _standing(/** @type {PeekOut} */ p, /** @type {string} */ key) {
    const x = p.answer && p.answer.rows[key];
    return x ? x.proof : "not proven";
  }

  /**
   * How the proof was reached, in numbers and one sentence.
   * @returns {ToldResult}
   */
  _told(/** @type {PeekOut} */ p) {
    const n = Object.keys(p.days).length;
    const c = p.choice;
    const x = p.answer;
    const count = (/** @type {string} */ k) => (x ? Object.values(x.rows).filter((r) => r.proof === k).length : 0);
    const later = c ? Object.keys(p.days).filter((d) => d >= c.cut).length : 0;
    const base = { sessions: n, cut: c ? c.cut : null, earlier: c ? c.sessions : 0, later: x ? x.sessions : 0, look: x ? x.look : 0, tries: x ? x.tries : c ? c.tries : 0, pays: count("proven"), loses: count("losing"), membership: p.membership || null };
    if (!c) return { ...base, text: `Nothing is proven yet: ${n} of the ${LP.RULES.first} sessions the proof needs.` };
    if (!x) return { ...base, text: `Nothing is proven yet: ${later} of ${LP.RULES.minDays} later sessions.` };
    const next = Math.max(0, x.sessions + LP.RULES.again - later);
    return { ...base, text: `${base.earlier} earlier sessions chose what to ask of each of ${c.tries} set-ups and sides; ${x.sessions} later sessions, which chose nothing, answered: ${base.pays ? `${base.pays} pay` : "none pays"}, ${base.loses} lose, the rest is not proven. All ${x.tries} tries are counted. The next look is after ${next} more session${next === 1 ? "" : "s"}.` };
  }

  /** What each set-up and side has shown on the later sessions ({ "orb:long": { n, days, winPct, avgR, proof } }), for the live score. */
  edges() {
    // kept until the lab runs again: the scanner asks several times a second, and the record is large
    if (!this._edges) {
      /** @type {Record<string, unknown>} */ const map = {};
      const p = this._proof();
      for (const [key, r] of Object.entries((p.answer && p.answer.rows) || {})) if (r.n) map[key] = { n: r.n, days: r.days, winPct: r.winPct, avgR: r.avgR, proof: r.proof };
      this._edges = { map: Object.keys(map).length ? map : null };
    }
    return this._edges.map;
  }

  /**
   * A short form for the AI (TradeAI's agent, the scanner's review).
   * @returns {BriefResult}
   */
  brief() {
    const d = this.docs ? this.docs.read(LAB, null) : null;
    if (!d || !d.summary) return { available: false };
    const p = this._proof();
    return {
      available: true,
      at: d.at,
      basis: d.basis,
      proof: this._told(p).text,
      setups: (d.summary.rows || []).map((/** @type {Shape2} */ r) => ({ setup: r.name, side: r.side, standing: this._standing(p, r.key), record: LP.words(p.answer && p.answer.rows[r.key]) })),
    };
  }

  /** Run the lab now (one run at a time). Resolves when it is done. */
  run(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this.job && !this.job.finishedAt) throw new SetupLabError("The lab is already running.", "busy", 409);
    if (!this._live()) throw new SetupLabError("Connect Zerodha (live data) first: the lab reads its 5-minute history.", "not_connected", 409);
    const uni = this.universe();
    this.job = { at: new Date(this.now()).toISOString(), trigger, total: uni.length, done: 0, current: "", error: "", finishedAt: null };
    const p = this._run(uni).catch((err) => {
      const job = /** @type {Job} */ (this.job);
      job.error = err && err.message ? err.message : String(err);
      this.log.error(`[setuplab] ${job.error}`);
    }).finally(() => {
      /** @type {Job} */ (this.job).finishedAt = new Date(this.now()).toISOString();
    });
    return p;
  }

  async _run(/** @type {string[]} */ uni) {
    if (typeof this.market.instruments === "function") await this.market.instruments();
    const to = new Date(this.now());
    const from = new Date(this.now() - DAYS * 86400000);
    // 30 Dec 2026: a stock counts on the days it was in the NIFTY 100 (before the lists were dated: among the most traded of its month).
    // One that has left since is read too, one that has just joined is not given the weeks before
    const who = await this._who();
    if (who) uni = [...new Set([...uni, ...who.since(istDate(from.getTime()))])];
    const member = (/** @type {string} */ symbol, /** @type {string} */ date) => !who || who.member(symbol, date);
    const proof = await this._year(who);
    /** @type {Job} */ (this.job).total = uni.length;
    /** @type {Job} */ (this.job).done = 0;
    /** @type {Map<string, number>} */ const read = new Map(); // session → the stocks read for it, past their warm-up
    /** @type {Trade[]} */ const trades = [];
    /** @type {Set<string>} */ const days = new Set();
    let stocks = 0;
    /** @type {{ symbol: string, error: string }[]} */ const failed = [];
    for (const symbol of uni) {
      /** @type {Job} */ (this.job).current = symbol;
      try {
        const it = await this.market._instrument(symbol);
        const raw = await this.market._call((k) => k.historical(it.t, "5minute", from, to));
        const bars = (/** @type {Shape[]} */ (/** @type {unknown} */ (raw)) || []).map((b) => ({ t: msOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter((/** @type {Bar} */ b) => num(b.t));
        // today's unfinished session is left out: only whole sessions are measured
        const today = istDate(this.now());
        const whole = istMin(this.now()) < 930 ? bars.filter((b) => istDate(b.t) !== today) : bars;
        if (whole.length > 200) {
          stocks += 1;
          const own = [...new Set(whole.map((/** @type {Bar} */ b) => istDate(b.t)))];
          for (const d of own) days.add(d);
          for (const d of own.slice(WARM)) if (member(symbol, d)) read.set(d, (read.get(d) || 0) + 1);
          for (const t of SU.backtest(whole, { symbol, cost: costOf })) if (member(symbol, /** @type {string} */ (t.date))) trades.push(t);
        }
      } catch (err) {
        failed.push({ symbol, error: String(err && err.message ? err.message : err).slice(0, 80) });
      }
      /** @type {Job} */ (this.job).done += 1;
      if (this.gapMs) await sleep(this.gapMs);
    }
    // 1 Jan 2027: an evening when Zerodha does not answer is no measurement. It was written as the day's record all the same: the table
    // stood empty until the next evening, and nothing tried again. The last good record stays, and it is tried again (tick)
    if (stocks < uni.length / 2) throw new Error(`only ${stocks} of ${uni.length} stocks could be read${failed.length ? ` (${failed[0].error})` : ""}: the last record stays`);
    // the sessions the record does not have yet, or had for fewer stocks (Zerodha did not answer for some that evening)
    const sums = LP.addTrades({}, /** @type {Parameters<typeof LP.addTrades>[1]} */ (trades));
    for (const [d, s] of read) if (!proof.days[d] || proof.days[d].s < s) proof.days[d] = { s, k: sums[d] || {} };
    this._settle(proof, who);
    const summary = SU.summarize(trades);
    const sorted = [...days].sort();
    const rec = /** @type {Rec} */ (/** @type {unknown} */ ({
      rule: RULE,
      at: new Date(this.now()).toISOString(),
      trigger: /** @type {Job} */ (this.job).trigger,
      sessions: sorted.length,
      from: sorted[0] || null,
      to: sorted[sorted.length - 1] || null,
      stocks,
      trades: trades.length,
      failed: failed.slice(0, 20),
      membership: A.said(who, sorted).membership, // which stocks were measured: "as of each day", "today's list" or the most traded of the month
      caution: A.said(who, sorted).text,
      basis: "NIFTY 100, 5-minute bars, the signal at a bar's close, entry at the next bar's open, out at the stop (first when both fall in one bar), the target or the last bar before the broker's square-off (3:15 PM until July 2026, 3:10 PM since), one trade per set-up, side and stock a day, Zerodha-style intraday charges on ₹1 lakh and 0.02% slippage on each market order taken off",
      summary,
      // the best and worst stocks for each set-up are not kept: thirty sessions per stock are too few to rank stocks
    }));
    this.docs.write(LAB, rec);
    this._edges = null;
    this._lessons(/** @type {Rec} */ (/** @type {unknown} */ (rec)));
    this.log.log(`[setuplab] ${trades.length} trades over ${sorted.length} sessions of ${stocks} stocks`);
    return rec;
  }

  /** Who counts on which day (market/asof.js), or null when the stocks are fixed. */
  async _who() {
    if (this.fixedUniverse) return null;
    if (this.members) {
      await this.members.refresh().catch((/** @type {Error} */ err) => this.log.error(`[setuplab] the stocks of past months: ${err.message}`));
      return this.members.view();
    }
    const l = this.market.indexList;
    return l && typeof l.dated === "function" ? A.asOf({ dated: l.dated("nifty100") }) : null;
  }

  /** The proof record; when it does not reach back yet (the first run, a new trading rule), a year of it from the stored bars. */
  async _year(/** @type {AsOfOut | null} */ who) {
    const p = this._proof({ own: true });
    if (p.year || !who || typeof this.stored !== "function") return p;
    const today = istDate(this.now());
    const from = istDate(this.now() - YEAR * 86400000);
    const uni = [...new Set([...this.universe(), ...who.since(from)])];
    /** @type {Job} */ (this.job).total = uni.length;
    /** @type {Map<string, number>} */ const read = new Map();
    /** @type {Record<string, Record<string, number[]>>} */ const sums = {};
    for (const symbol of uni) {
      /** @type {Job} */ (this.job).current = `${symbol}, a year`;
      try {
        /** @type {Map<string, Bar[]>} */ const by = new Map(); // session → its bars; today's may not be whole
        for (const b of (await this.stored(symbol)) || []) {
          const d = istDate(b.t);
          if (d >= from && d < today) /** @type {Bar[]} */ (by.get(d) || by.set(d, []).get(d)).push(b);
        }
        const dates = [...by.keys()].sort();
        for (let i = WARM; i < dates.length; i += SLICE) {
          const mine = new Set(dates.slice(i, i + SLICE).filter((d) => who.member(symbol, d)));
          if (!mine.size) continue;
          for (const d of mine) read.set(d, (read.get(d) || 0) + 1);
          const bars = dates.slice(Math.max(0, i - 21), i + SLICE).flatMap((d) => /** @type {Bar[]} */ (by.get(d)));
          LP.addTrades(sums, /** @type {Parameters<typeof LP.addTrades>[1]} */ (SU.backtest(bars, { symbol, cost: costOf }).filter((t) => mine.has(/** @type {string} */ (t.date)))));
          await sleep(this.gapMs ? 5 : 0);
        }
      } catch (err) {
        this.log.error(`[setuplab] ${symbol}'s stored year: ${err && err.message ? err.message : err}`);
      }
      /** @type {Job} */ (this.job).done += 1;
    }
    // a session few stocks are stored for says little about a hundred: left out
    const most = Math.max(0, ...read.values());
    for (const [d, s] of read) if (s >= most / 2) p.days[d] = { s, k: sums[d] || {} };
    if (Object.keys(p.days).length) p.year = today;
    return p;
  }

  /** Decide what can be decided, and keep the record. */
  _settle(/** @type {ProofOut} */ p, /** @type {AsOfOut | null} */ who) {
    const dates = Object.keys(p.days).sort();
    for (const d of dates.slice(0, Math.max(0, dates.length - LP.RULES.keep))) delete p.days[d];
    const next = LP.decide(p);
    this.docs.write(PROOF, { ...next, rule: RULE, slip: p.slip ?? COSTS.SLIP_PCT, at: new Date(this.now()).toISOString(), membership: A.said(who, dates).text });
    this._edges = null;
  }

  /** What is proven to pay and to lose, written into the trading-skills file every AI feature reads. */
  _lessons(/** @type {Rec} */ rec) {
    if (!this.ai || !this.ai.playbook || !rec.summary) return;
    if (!rec.summary.rows.some((r) => r.n >= MIN_TRADES)) return;
    const p = this._proof();
    const of = (/** @type {string} */ proof) => /** @type {NonNullable<typeof rec.summary>} */ (rec.summary).rows.filter((r) => this._standing(p, r.key) === proof).map((r) => `- ${r.name}, ${r.side}: ${LP.words(p.answer && p.answer.rows[r.key])}.`);
    const pays = of("proven");
    const loses = of("losing");
    const body = [
      `Checked ${istDate(Date.parse(/** @type {string} */ (rec.at)))}: entry at the next 5-minute bar's open, out at the stop, the target or the last bar before the broker's square-off, after charges and slippage on ₹1 lakh. ${this._told(p).text}`,
      pays.length ? "Proven to pay here so far:" : "No set-up is proven to pay after costs. Do not call one an edge.",
      ...pays,
      ...(loses.length ? ["Proven to lose money here: leave these alone.", ...loses] : []),
    ].join("\n");
    try {
      this.ai.playbook.setSection(SECTION, body);
    } catch (err) {
      this.log.error(`[setuplab] the skills file was not updated: ${err.message}`);
    }
  }

  /** Once a minute: run after the close on a weekday (once a day), or once at a quiet hour if never run. */
  async tick() {
    if (this.job && !this.job.finishedAt) return;
    if (!this._live()) return;
    const now = this.now();
    // 8 Dec 2026: the owner's hours (set by the app): no download-and-backtest in market hours, not even the first one
    if (typeof /** @type {Held} */ (/** @type {unknown} */ (this)).downloadHold === "function" && /** @type {{ downloadHold: (now: number) => boolean }} */ (/** @type {unknown} */ (this)).downloadHold(now)) return;
    const m = istMin(now);
    const last = this.docs.read(LAB, null);
    const ranToday = last && istDate(Date.parse(last.at)) === istDate(now);
    const evening = weekday(now) && m >= 945 && m < 1260; // 3:45–9:00 PM
    const quiet = !weekday(now) || m < 540 || m >= 945; // never during the session
    if (this._failedAt && now - this._failedAt < 30 * 60000) return; // Zerodha did not answer: again in half an hour
    if ((evening && !ranToday) || (!last && quiet)) {
      const rec = await Promise.resolve()
        .then(() => this.run({ trigger: "itself" })) // nothing came back: the reason is in the job
        .catch(() => null);
      this._failedAt = rec ? 0 : this.now();
    }
  }

  start() {
    if (this.timers.length) return;
    const t = setInterval(() => this.tick().catch(() => {}), 60000);
    if (t.unref) t.unref();
    this.timers.push(t);
  }

  stop() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
  }
}

function msOf(/** @type {string | number} */ t) {
  if (num(t)) return t;
  const x = String(t || "").replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  return Date.parse(/[+-]\d{2}:\d{2}$|Z$/.test(x) ? x : `${x}+05:30`);
}

module.exports = { SetupLab, SetupLabError, SECTION, LAB, PROOF, costOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./types/records").Stored} PeekOut */
/** @typedef {import("./market/asof").AsOfOut} AsOfOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {NonNullable<ReturnType<SetupLab["_proof"]>>} ProofOut */
/** @typedef {{ t: string | number, o: number, h: number, l: number, c: number, v: number }} Shape */
/** @typedef {{ market: MarketService, ai?: AiService | null, docs: FileDocs, now?: () => number, log?: Log, universe?: (() => string[]) | null, gapMs?: number, members?: Members | null, stored?: Stored | null }} ConstructorArgs */
/** @typedef {{ key: string, id?: string, name?: string, side?: string, n: number, winPct?: number, avgR?: number, avgGrossR?: number, avgCostR?: number, totalR?: number, targets?: number, stops?: number, timed?: number, hours?: Shape2[], label?: string, earlier?: Earlier | null, later?: { avgR?: number } | null, proof: string, words?: string }} Shape2 */
/** @typedef {{ n?: number, sessions?: number, hitPct?: number, hitRange?: number[], avgR?: number, totalR?: number, profitFactor?: number | null, maxDrawdownR?: number, falsePct?: number, stopPct?: number, targetPct?: number, timePct?: number, t?: number | null, monthsUpPct?: number, tests?: number, levelTests?: number, mirrorTests?: number, holdPct?: number, mirrorPct?: number, edgePct?: number, undecidedPct?: number }} Earlier */
/** @typedef {{ rule?: string, at?: string, trigger?: string, sessions?: number, from?: string | null, to?: string | null, stocks?: number, trades?: number, failed?: unknown[], membership?: string, caution?: string, basis?: string, summary?: { all: Omit<Shape2, "key" | "proof">, rows: Shape2[] }, available?: boolean, running?: boolean, job?: Job | null, reason?: string, proof?: ToldOut }} Rec */
/** @typedef {{ at: string, trigger: string, total: number, done: number, current: string, error: string, finishedAt: string | null }} Job */
/** @typedef {NonNullable<ReturnType<SetupLab["_told"]>>} ToldOut */
/** @typedef {import("./market/setups").Trade} Trade */
/** @typedef {{ sessions: number, cut: string | null, earlier: number, later: number, look: number, tries: number, pays: number, loses: number, membership: string | null, text: string }} ToldResult */
/** @typedef {{ available: boolean, at?: string, basis?: string, proof?: string, setups?: Setup[] }} BriefResult */
/** @typedef {{ setup: string, side: string, standing: string, record: string }} Setup */
/** @typedef {InstanceType<typeof import("./members").Members>} Members */
/** @typedef {(symbol: string) => Bar[] | null | Promise<Bar[] | null>} Stored a stock's stored year of 5-minute bars */
/** @typedef {{ downloadHold?: (now: number) => boolean }} Held what app.js adds: true while nothing may be downloaded */
