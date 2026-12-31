"use strict";
// Every opinion of the AI, and what it was worth after costs (30 Dec 2026).
//
// WHY: the decision desk, the research notes, the Research page's analyst, the exit advisor and the list reviewers have been
// saying "buy", "short" or "leave it" for months, and none of it was ever counted. A reader could not tell a model that helps
// from one that sounds sure. From now on every opinion with a direction is written down when it is given and followed after the
// close, by arithmetic, on that session's 1-minute bars:
//
//   THE AI'S TRADE      in at the next bar's open (or when its entry price is reached), out at its stop, its target, the end of its
//                       own horizon or the broker's square-off; a bar that holds both the stop and the target counts as the stop
//   AFTER COSTS         Zerodha's charges on Rs 1 lakh a trade (the journal's own calculation, handed in by the app: AI code never
//                       loads the trading folder) and the slippage every cost on the desk uses (market/costs.js)
//   BESIDE IT           the same moment's answer without AI (the desk's live call, followed under the same rules), and doing
//                       nothing, which is zero. "Leave it" earns nothing and is right when the desk's own trade there lost.
//
// Under 30 scored opinions it says "not enough yet". From 30 over at least 10 sessions, a feature or a model whose average is
// below doing nothing is shown as "has not helped so far", and its weight in the ensemble goes to the floor.
//
// No clock of its own: the supervisor's evening duty calls score(). Nothing here can ask a model or place an order.

const { exitHmFor } = require("../market/session");
const NH = require("../market/nse-holidays");
const COSTS = require("../market/costs");

const IST = 5.5 * 3600000;
const RECORD = "ai/opinions/record.json";
const dayDoc = (/** @type {string} */ date) => `ai/opinions/${date}.json`;
const NOTIONAL = 100000;
const CHARGES_PCT = 0.08; // charges of an intraday round trip of Rs 1 lakh, when no calculation was handed in
const KEEP_DAYS = 180; // sessions kept in the record
const ENOUGH = 30; // scored opinions before anything is concluded
const ENOUGH_DAYS = 10;
const GIVE_UP_DAYS = 6; // sessions whose bars never came are closed after this many days
const MAX_A_DAY = 500;
const REVIEWS = ["picks", "scanner"]; // a stock kept on the desk's list is the desk's trade: it says nothing about the model elsewhere
const NEAR_PCT = 0.15; // an entry this close to the price is taken at the next bar's open

/** @type {Record<string, string>} */ const NAMES = {
  strategist: "AI strategist",
  decision: "AI decision",
  research: "Research notes",
  "stock-research": "Research, one stock",
  "ensemble-live": "AI Live",
  "ensemble-research": "AI Research",
  exit: "Exit advisor",
  picks: "Top 10 review",
  scanner: "Live scanner review",
  tradeai: "TradeAI",
};

const { num, r3, istDate } = require("../figures");
const px = /** @param {number | null} [x] */ (x) => (num(Number(x)) && Number(x) > 0 ? Number(x) : null);
const minOf = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / 60000);
const hm = (/** @type {string} */ s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const at = (/** @type {string} */ date, /** @type {number} */ min) => Date.parse(`${date}T00:00:00Z`) - IST + min * 60000;
const OPEN_MIN = 555;

/** What a round trip costs, in % of the money put in: the charges of an intraday share trade and the slippage of both legs. */
function costPct(/** @type {number} */ entry, /** @type {number} */ exit = entry, /** @type {boolean} */ long = true, /** @type {((t: FinishOut) => number) | null} */ charges = null) {
  if (!charges) return CHARGES_PCT + 2 * COSTS.slipPct();
  const qty = Math.max(1, Math.floor(NOTIONAL / entry));
  const rs = charges({ exchange: "NSE", turnoverBuy: (long ? entry : exit) * qty, turnoverSell: (long ? exit : entry) * qty, intraday: true });
  return (rs / (entry * qty)) * 100 + 2 * COSTS.slipPct();
}

/** The session an opinion given at `ms` is about: today until the last entry minutes, else the next one. */
function sessionOf(/** @type {number} */ ms) {
  const date = istDate(ms);
  if (NH.isTradingDay(date) && minOf(ms) < hm(exitHmFor(date)) - 10) return date;
  return NH.nextTradingDay(date);
}

/**
 * Follow one trade on the session's bars. Pure.
 * @param t - { side: "long"|"short", entry?, stop?, target? }
 * @param bars - [{ t (ms), o, h, l, c }] of the session, oldest first
 * @param fromMs the moment of the opinion; `untilMs` the end of its horizon; `charges` the journal's calculation
 * Returns { status: "stop"|"target"|"time", net (% after costs) } | { status: "never reached" } | null without bars
 * @returns {{ status: string, net?: number } | null}
 */
function follow(/** @type {Shape} */ t, /** @type {Bar[]} */ bars, /** @type {number} */ fromMs, /** @type {number} */ untilMs, /** @type {number | null} */ charges = null) {
  const s = t.side === "short" ? -1 : 1;
  const run = bars.filter((b) => b.t > fromMs && b.t < untilMs);
  if (!run.length) return null;
  const { stop, target } = t;
  let i = 0;
  let entry = run[0].o;
  if (px(t.entry) && Math.abs(t.entry / run[0].o - 1) * 100 > NEAR_PCT) {
    const above = t.entry > run[0].o; // the price has to come up to it, or down to it
    i = run.findIndex((b) => (above ? b.h >= t.entry : b.l <= t.entry));
    if (i < 0) return { status: "never reached" };
    entry = above ? Math.max(t.entry, run[i].o) : Math.min(t.entry, run[i].o);
  }
  // a stop or a target already behind the entry is no longer a plan
  if ((px(stop) && (entry - stop) * s <= 0) || (px(target) && (target - entry) * s <= 0)) return { status: "never reached" };
  let exit = null;
  let status = "time";
  for (let k = i; k < run.length; k += 1) {
    const b = run[k];
    if (px(stop) && (s > 0 ? b.l <= stop : b.h >= stop)) {
      // a later bar that opens beyond the stop is filled at its open
      exit = k === i ? stop : s > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop);
      status = "stop";
      break;
    }
    if (px(target) && (s > 0 ? b.h >= target : b.l <= target)) {
      exit = target;
      status = "target";
      break;
    }
    exit = b.c;
  }
  return { status, net: r3((((exit - entry) * s) / entry) * 100 - costPct(entry, exit, s > 0, charges)) };
}

/** A verdict's live call as a trade, or null when the desk has none in play. */
function engineTrade(/** @type {Shape2} */ v) {
  const d = v && v.day;
  if (!d || !d.available || (d.state !== "long" && d.state !== "short") || !d.plan) return null;
  const t0 = (d.plan.targets || [])[0];
  return { side: d.state, entry: null, stop: px(d.plan.stop), target: px(t0 && typeof t0 === "object" ? t0.price : t0) };
}

const blank = () => ({ n: 0, right: 0, trades: 0, net: 0, deskN: 0, desk: 0 });
const addTo = (/** @type {BlankOut} */ a, /** @type {Shape3} */ b) => {
  for (const k of Object.keys(b)) a[k] = (a[k] || 0) + b[k];
  return a;
};

class Opinions {
  constructor(/** @type {ConstructorArgs} */ { docs, market, charges = null, now = () => Date.now(), log = console }) {
    this.charges = charges; // (trade) => rupees, of server/trading/journal.js
    this.docs = docs;
    this.market = market;
    this.now = now;
    this.log = log;
  }
  /** The round-trip cost at a price, in %: what a move has to beat to have been right. */
  cost(/** @type {number} */ price) {
    return costPct(price, price, true, this.charges);
  }

  _record() {
    const d = this.docs.read(RECORD, null) || {};
    return { open: Array.isArray(d.open) ? d.open : [], days: d.days && typeof d.days === "object" ? d.days : {} };
  }

  /**
   * Write one opinion down. Never throws and never holds an answer up.
   * @param o - { feature, by ("provider|model"), symbol, side: "long"|"short"|"avoid", entry, stop, target, price (at the time),
   *            minutes (its horizon; without it: to the square-off), engine: the desk's own trade at that moment (null: none;
   *            leave it out and the live call is read from the market) }
   */
  async add(/** @type {Shape} */ o) {
    try {
      if (!o || !o.symbol || !["long", "short", "avoid"].includes(o.side)) return null;
      if (typeof this.market.mode === "function" && this.market.mode() !== "kite") return null; // demo prices are evidence of nothing
      const ms = this.now();
      const session = sessionOf(ms);
      let engine = o.engine;
      let price = px(o.price);
      if (engine === undefined) {
        const v = session === istDate(ms) && typeof this.market.verdict === "function" ? await Promise.resolve(this.market.verdict(o.symbol)).catch(() => null) : null;
        engine = engineTrade(v);
        if (!price && v) price = px(v.last);
      }
      /** @type {Shape} */ const row = {
        id: `${ms}-${o.symbol}-${o.feature}`.slice(0, 80),
        at: ms,
        feature: String(o.feature || "other").slice(0, 40),
        by: String(o.by || "?|?").slice(0, 120),
        symbol: o.symbol,
        side: o.side,
        entry: px(o.entry),
        stop: px(o.stop),
        target: px(o.target),
        price,
        minutes: num(o.minutes) && o.minutes > 0 ? o.minutes : null,
        engine: engine && (engine.side === "long" || engine.side === "short") ? { side: engine.side, entry: px(engine.entry), stop: px(engine.stop), target: px(engine.target) } : null,
        out: null,
      };
      const doc = this.docs.read(dayDoc(session), null) || { date: session, rows: [] };
      // the same model asked again about the same stock within ten minutes is one opinion, the first, not two
      const before = doc.rows.find((/** @type {ReadRow2} */ r) => r.feature === row.feature && r.by === row.by && r.symbol === row.symbol && !r.out && ms - r.at < 10 * 60000);
      if (before || doc.rows.length >= MAX_A_DAY) return before || null;
      doc.rows.push(row);
      this.docs.write(dayDoc(session), doc);
      const rec = this._record();
      if (!rec.open.includes(session)) this.docs.write(RECORD, { ...rec, open: [...rec.open, session].sort() });
      return row;
    } catch (err) {
      if (this.log && this.log.log) this.log.log(`[ai] an opinion could not be written down: ${err && err.message}`);
      return null;
    }
  }

  /** Sessions that are over and hold opinions without a result. */
  due() {
    const ms = this.now();
    const today = istDate(ms);
    return this._record().open.filter((/** @type {string} */ d) => d < today || (d === today && minOf(ms) >= 935));
  }

  /** Follow what was said about the sessions that are over. One request for bars per stock and session. */
  async score() {
    let scored = 0;
    for (const date of this.due()) {
      const doc = this.docs.read(dayDoc(date), null) || { date, rows: [] };
      const last = this.now() > at(date, 0) + GIVE_UP_DAYS * 86400000;
      const end = at(date, hm(exitHmFor(date)));
      for (const symbol of [...new Set(doc.rows.filter((/** @type {Shape} */ r) => !r.out).map((/** @type {Shape} */ r) => r.symbol))]) {
        let bars = null;
        try {
          bars = (await this.market.minuteBarsBetween(symbol, at(date, OPEN_MIN), end)) || [];
        } catch (_) {
          bars = null; // tried again the next evening
        }
        for (const r of doc.rows) {
          if (r.symbol !== symbol || r.out) continue;
          if (!bars || !bars.length) {
            if (last) r.out = { status: "no prices" };
            continue;
          }
          const from = Math.max(r.at, at(date, OPEN_MIN) - 1);
          const until = r.minutes ? Math.min(end, from + r.minutes * 60000 + 60000) : end;
          const desk = r.engine ? follow(r.engine, bars, from, until, this.charges) : null;
          const ai = r.side === "avoid" ? { status: "left alone", net: 0 } : follow(r, bars, from, until, this.charges);
          r.out = { ...(ai || { status: "no prices" }), desk: desk && num(desk.net) ? desk.net : null };
          scored += 1;
        }
      }
      this.docs.write(dayDoc(date), doc);
      const rec = this._record();
      rec.days[date] = this._sums(doc.rows);
      if (doc.rows.every((/** @type {Shape} */ r) => r.out)) rec.open = rec.open.filter((/** @type {string} */ d) => d !== date);
      for (const d of Object.keys(rec.days).sort().slice(0, -KEEP_DAYS)) delete rec.days[d];
      this.docs.write(RECORD, rec);
    }
    if (scored && this.log && this.log.log) this.log.log(`[ai] ${scored} AI opinions scored after costs`);
    return { scored };
  }

  /** One day's rows, added up by feature and model. "Leave it" counts when there was a desk trade to leave. */
  _sums(/** @type {Shape[]} */ rows) {
    /** @type {Record<string, BlankOut>} */ const out = {};
    for (const r of rows) {
      const o = r.out;
      if (!o || !num(o.net) || (r.side === "avoid" && !num(o.desk))) continue;
      const k = `${r.feature}|${r.by}`;
      const right = r.side === "avoid" ? o.desk <= 0 : o.net > 0;
      out[k] = addTo(out[k] || blank(), { n: 1, right: right ? 1 : 0, trades: r.side === "avoid" ? 0 : 1, net: o.net, deskN: num(o.desk) ? 1 : 0, desk: num(o.desk) ? o.desk : 0 });
    }
    return out;
  }

  /**
   * The record of a feature, of a model, or of both together.
   * Returns { n, days, rightPct, net, deskNet, helps: true|false|null, text }
   */
  track(/** @type {{ feature?: string | null, by?: string | null }} */ { feature = null, by = null } = {}) {
    const sum = blank();
    let days = 0;
    for (const day of Object.values(this._record().days)) {
      let had = false;
      for (const [k, g] of Object.entries(day)) {
        const cut = k.indexOf("|");
        if ((feature ? k.slice(0, cut) !== feature : REVIEWS.includes(k.slice(0, cut))) || (by && k.slice(cut + 1) !== by)) continue;
        addTo(sum, g);
        had = true;
      }
      if (had) days += 1;
    }
    return describe(sum, days);
  }

  /**
   * The note beside an answer: the feature's record with this model, or what the model does elsewhere when that is already clear.
   * @returns {Out}
   */
  noteFor(/** @type {string | null} */ feature, /** @type {string} */ by) {
    const own = this.track({ feature, by });
    if (own.helps !== null || !by) return own;
    const model = this.track({ by });
    return model.helps === false ? { ...own, helps: false, text: `This model's opinions elsewhere on the desk have not helped so far (${model.text.replace(/^Has not helped so far: /, "")})` } : own;
  }

  /** The record page's rows: every feature with every model, the most opinions first. */
  record(/** @type {(by: string) => unknown} */ nameOf = (x) => x) {
    const { days } = this._record();
    const keys = new Set(Object.values(days).flatMap((d) => Object.keys(d)));
    const rows = [...keys].map((k) => {
      const cut = k.indexOf("|");
      const [feature, by] = [k.slice(0, cut), k.slice(cut + 1)];
      return { feature, title: NAMES[feature] || feature, by, name: nameOf(by), ...this.track({ feature, by }) };
    });
    rows.sort((a, b) => b.n - a.n);
    return { rows, enough: ENOUGH, enoughDays: ENOUGH_DAYS, all: this.track(), rule: "Each opinion is followed after the close on 1-minute bars, after Zerodha's charges and slippage. Doing nothing earns 0. \"Leave it\" is right when the desk's own trade at that moment lost." };
  }
}

const pct = (/** @type {number} */ x) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}%`;

/**
 * Sums to the figures shown, and the one line said beside an answer.
 * @returns {Out}
 */
function describe(/** @type {BlankOut} */ sum, /** @type {number} */ days) {
  const n = sum.n;
  const net = sum.trades ? r3(sum.net / sum.trades) : null;
  /** @type {Out} */ const out = { n, trades: sum.trades, days, rightPct: n ? Math.round((sum.right / n) * 100) : null, net, deskNet: sum.deskN ? r3(sum.desk / sum.deskN) : null, helps: null };
  if (n < ENOUGH || days < ENOUGH_DAYS) return { ...out, text: `Not enough yet: ${n} opinion${n === 1 ? "" : "s"} scored after costs${n >= ENOUGH ? ` over ${days} session${days === 1 ? "" : "s"}` : ` of the ${ENOUGH} needed`}.` };
  // "leave it" only: judged by whether leaving was right; otherwise by what its trades earned against doing nothing
  const helps = net === null ? out.rightPct >= 50 : net >= 0;
  const words = `right after costs ${out.rightPct}% of ${n}${net === null ? "" : `, average ${pct(net)} a trade`}${out.deskNet === null ? "" : ` (the desk's own calls then: ${pct(out.deskNet)})`}.`;
  return { ...out, helps, text: helps ? `${words[0].toUpperCase()}${words.slice(1)}` : `Has not helped so far: ${words}` };
}

/** For the features: one opinion written down (a stand-in service in a test has no store). */
const tell = (/** @type {AiService} */ ai, /** @type {Shape} */ o) => (ai && ai.opinions ? ai.opinions.add(o) : Promise.resolve(null));
/**
 * A reviewer's list: a stock it keeps is the desk's own trade, a stock it drops is left alone. Beside each: the desk's trade, so
 * the two averages say whether the review earned anything.
 */
function tellPicks(/** @type {{ opinions: Opinions }} */ ai, /** @type {string} */ feature, /** @type {string} */ by, /** @type {{ picks: { symbol: string, keep: boolean }[] }} */ answer, /** @type {{ candidates: Candidate[] }} */ input) {
  const kept = new Map((Array.isArray(answer.picks) ? answer.picks : []).map((p) => [String((p && p.symbol) || "").toUpperCase(), Boolean(p && p.keep)]));
  /** @type {Promise<unknown>[]} */ const jobs = [];
  for (const c of (input && input.candidates) || []) {
    if (!kept.has(c.symbol) || (c.side !== "long" && c.side !== "short") || c.eligible === false) continue;
    const engine = { side: c.side, ...(c.plan && c.plan.kind && c.plan.kind !== c.side ? {} : planOf(c.plan)) }; // a plan for the other side is not this trade's
    jobs.push(tell(ai, { feature, by, symbol: c.symbol, price: c.last || (c.data && c.data.last), ...(kept.get(c.symbol) ? engine : { side: "avoid" }), engine }));
  }
  return Promise.all(jobs);
}
/** The record shown beside an answer, or null. */
const trackOf = (/** @type {AiService} */ ai, /** @type {string | null} */ feature, /** @type {string | null} */ by) => (ai && ai.opinions ? ai.opinions.noteFor(feature, by) : null);
/** A plan as this store wants it. */
const planOf = (/** @type {{ entry?: number | null, stop?: number | null, targets?: number[], target?: number | null, t1?: number } | null} */ p) => (p ? { entry: p.entry, stop: p.stop, target: Array.isArray(p.targets) ? p.targets[0] : (p.target ?? p.t1) } : {});

module.exports = { tell, tellPicks, trackOf, planOf, Opinions, follow, costPct, sessionOf, describe, ENOUGH, RECORD, dayDoc };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("../market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../types/records").Stored} ReadRow2 */
/** @typedef {import("../market/intraday").TapeBar} TapeBar */
/** @typedef {import("../market/picture").PictureOfLadderRow} PictureOfLadderRow */
/** @typedef {import("../market/standing").StandingOut} StandingOut */
/** @typedef {import("../market/verdict").FrameOut} FrameOut */
/** @typedef {import("../market/verdict").VerdictCircuit} VerdictCircuit */
/** @typedef {import("../market/verdict").VerdictIntraday} VerdictIntraday */
/** @typedef {import("../market/verdict").VerdictMovement} VerdictMovement */
/** @typedef {import("../market/verdict").VerdictPicture} VerdictPicture */
/** @typedef {import("../market/verdict").VerdictSwing} VerdictSwing */
/** @typedef {import("../trading/journal").FinishOut} FinishOut */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {import("./ensemble").CleanVoteLong} CleanVoteLong */
/** @typedef {import("./journal").AddPlan} AddPlan */
/** @typedef {{ side: string, entry?: number | null, stop?: number | null, target?: number | null, id?: string, at?: number, feature?: string, by?: string | null, symbol?: string, price?: number, minutes?: number | null, engine?: Engine | null, out?: { status: string, net?: number, desk: number } | null }} Shape */
/** @typedef {{ side: string, entry?: number | null, stop?: number | null, target?: number | null }} Engine */
/** @typedef {{ symbol?: string, source?: string, stale?: boolean, staleReason?: string, at?: string, quoteLive?: boolean, quoteNote?: string, tape?: Tape, available?: boolean, direction?: string, stance?: string, composite?: number, conviction?: number, convictionLabel?: string, summary?: string, live?: boolean, last?: number, asOf?: string, completedSession?: string, frames?: FrameOut[], dailyScore?: number, swing?: VerdictSwing, intraday?: VerdictIntraday, day: Day, longTerm?: LongTerm, circuit?: VerdictCircuit | null, movement?: VerdictMovement, ladder?: PictureOfLadderRow[], picture?: VerdictPicture, against?: string[], activeSetups?: string[], warnings?: unknown[] }} Shape2 */
/** @typedef {{ date: string, bars: TapeBar[], orHigh: number, orLow: number, prevClose: number, today: boolean }} Tape */
/** @typedef {{ available: boolean, session?: Session, state: string, side?: string, headline?: string, detail?: string, score?: number, tapeScore?: number, marketAdj?: number, marketFactors?: MarketFactor[], threshold?: number, bias?: string, withDaily?: string, factors?: MarketFactor[], early?: unknown[], weakening?: boolean, tapeSpeed?: null, fast?: Fast | null, plan: { stop: number, targets: { price: number }[] } | null, triggers?: Triggers, movement?: Movement, notes?: string[], stand?: StandingOut, reach?: number, touchReach?: number }} Day */
/** @typedef {{ ist: string, phase: string, label: string, note?: string, open: boolean, entries: boolean, elapsedPct?: number, minutesToCutoff: number, minutesToSquareOff: number, squareOffClock?: string, minutesToClose?: number }} Session */
/** @typedef {{ name: string, reading: string, pts: number, max: number }} MarketFactor */
/** @typedef {{ available: boolean, trend: string, structure: string, swingLow: number, swingHigh: number }} Fast */
/** @typedef {{ long: number, short: number, rangeSet: boolean, closedAbove: boolean, closedBelow: boolean, shut: string }} Triggers */
/** @typedef {{ last: number, changePct?: number, gapPct?: number, fromOpenPct?: number, open?: number, vwap: number, vsVwapPct: number, dayHigh?: number, dayLow?: number, dayPosPct?: number, rangeUsedPct?: number, atr: number, m15Pct: number, m30Pct: number, orHigh: number, orLow: number, orSet?: boolean, rsi5: number, volume?: number, volumePace: number, volumeSurge?: number, bars?: number, lastBarAt: string, quoteAgeSec: number | null }} Movement */
/** @typedef {{ available: boolean, trend: string, stance: string, met: number, total: number, checks: { name: string, ok: boolean, reading: string }[], rule: string, notes: string[], levels: Levels, returns: Returns, risk: { maxDrawdownPct: number, currentDrawdownPct: number, volatilityPct: number }, caveat: string }} LongTerm */
/** @typedef {{ ema200: number, ema50: number, week30: number, week40: number, line: number, lineName: string, zoneLow: number, zoneHigh: number, week52High: number, week52Low: number, peak: number, peakDate: string, fromPeakPct: number, stretchPct: number }} Levels */
/** @typedef {{ y1: number, cagr3: null, cagr5: null, cagrAll: number, years: number, since: string, vsIndex1y: null, indexName: null }} Returns */
/** @typedef {NonNullable<ReturnType<typeof blank>>} BlankOut */
/** @typedef {{ n: number, right: number, trades: number, net: number, deskN: number, desk: number }} Shape3 */
/** @typedef {{ docs: FileDocs, market: MarketService, charges: ((t: FinishOut) => number) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ symbol: string, side: string, last?: number, plan: Plan, eligible?: boolean }} Candidate */
/** @typedef {{ entry: number, stop?: number, t1?: number, kind?: string }} Plan */
/** @typedef {{ n: number, trades: number, days: number, rightPct: number | null, net: number | null, deskNet: number | null, helps: boolean | null, text?: string }} Out */
