"use strict";
// Ten at 8 AM (4 December 2026, the owner: "a nightly job which analyses all the data and the other inputs like GIFT Nifty
// and open interest … and at 8 AM on each trading day gives 10 stocks for the day with their trading levels, the trend and
// the reason"). The arithmetic of "which stocks" is server/market/inplay.js ("inplay-v2"); this runs it. It is a NEW list
// beside Stocks of the Day (live, from 9:30) and the Top 10, which are both unchanged.
//
//   EVENING   once the day's histories are in (the NIFTY 500's daily bars and 5-minute bars, filled by their own duties):
//             · SCORE   the list that was published this morning: each stock's range, its move from the open, whether the
//                       lean was right, against every liquid NIFTY 500 stock that day
//             · LEARN   the model is fitted again on up to five years of every NIFTY 500 stock and scored walk-forward
//                       (inplay.js); the result is saved with the model and shown beside the list
//             · PREPARE every liquid stock is ranked for the next session; the first ten (no more than three from one
//                       sector) get their levels and likely high and low (the call card's level map and range lines, from
//                       the stored 5-minute bars), the trend as it stands, delivery, the futures' open interest build-up
//                       and the reasons in plain words. Saved as a draft.
//   8:00 AM   on every trading day the draft is PUBLISHED with the morning's cues: where the Nifty is expected to open and
//             which way the day leans (GIFT Nifty when Zerodha is connected, else the overseas closes), and what that means
//             for each stock (its usual move against the market's). If Zerodha connects later, before 9:15, the cues are
//             read once more. If the evening run was missed, the list is prepared then, from what is stored.
//   KEPT      one record per session (collection "morning_ten"); the session's extra inputs (every F&O stock's open
//             interest, the overnight cues) are kept on the cold shelf "day_inputs" so that they can be learned from once
//             enough sessions exist. They are NOT used by the model yet: there is no history of them to test on.
//
// ZERODHA   A Zerodha session ends early every morning, so everything that needs Zerodha is done the evening before; the
//           8 AM step needs none. A list is never invented: without stored bars there is no list, and the page says why.
// It reads the market. It never places, changes or cancels an order, and asks no AI model.

const IP = require("./market/inplay");
const CC = require("./market/callcard");
const TF = require("./market/trendfc");
const H = require("./robot/history");
const A = require("./market/asof");
const { sound } = require("./robot/rescale");
const { sectorOf } = require("./market/sectors");
const { eventsOn } = require("./market/events");
const G = require("./market/groups");
const O = require("./market/onelist");
const COSTS = require("./market/costs");
const { markWith } = require("./onelist");

const VERSION = "ten-v1";
const MODEL = "market/inplay-model.json";
const LISTS = "morning_ten";
const INPUTS = "day_inputs";
const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const PUBLISH_MIN = 8 * 60; // 8:00 AM
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 35;
const PICKS = 10;
const RESERVES = 5;
const PER_SECTOR = 3;
const KEEP_FULL = 5; // sessions kept with every detail; older lists keep each pick's essentials and its outcome
const KEEP_LISTS = 260; // about a year of lists
const BETA_DAYS = 120;
const NOTE = "A ranking of evidence with its measured record. Not advice, never a promise. Nothing here places an order.";

const { num, r2, r1, istDate } = require("./figures");
const istMin = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
const breathe = () => new Promise((r) => setImmediate(r));
const signed = (/** @type {number} */ x, /** @type {number} */ d = 2) => (num(x) ? `${x > 0 ? "+" : ""}${x.toFixed(d)}%` : "—");
const times = (/** @type {number} */ x) => (num(x) ? `${x.toFixed(1)} times` : "—");
const { rolling } = require("./market/expiryday");
const { onBand: tick } = require("./market/ticks"); // the step of the stock's price band

/**
 * What the futures' open interest did against the price, in the words traders use. `near` = sessions to the expiry.
 * @returns {{ label: string, note: string, side?: string } | null}
 */
function buildUp(/** @type {{ pricePct: number, oiPct: number, near?: number }} */ { pricePct, oiPct, near = 99 }) {
  if (!num(pricePct) || !num(oiPct)) return null;
  if (near <= 3) return { label: "near expiry", note: "The contract expires within three sessions: positions rolling to the next month distort the open interest." };
  if (Math.abs(oiPct) < 2) return { label: "little change", note: "Open interest hardly changed." };
  const up = pricePct > 0;
  const label = oiPct > 0 ? (up ? "long build-up" : "short build-up") : up ? "short covering" : "long unwinding";
  const note = oiPct > 0 ? (up ? "new long positions were added as the price rose" : "new short positions were added as the price fell") : up ? "shorts closed as the price rose (a rise that may not last)" : "longs closed as the price fell (a fall that may not last)";
  return { label, note, side: label === "long build-up" || label === "short covering" ? "up" : "down" };
}

/** The levels a daily bar gives by itself: yesterday's range and the floor pivots, the 20-session range. */
function basicLevels(/** @type {Day[]} */ days) {
  const n = days.length;
  if (n < 21) return null;
  const d = days[n - 1];
  const p = (d.h + d.l + d.c) / 3;
  let hi = -Infinity;
  let lo = Infinity;
  for (let k = n - 20; k < n; k += 1) {
    if (days[k].h > hi) hi = days[k].h;
    if (days[k].l < lo) lo = days[k].l;
  }
  return { high: r2(d.h), low: r2(d.l), close: r2(d.c), pivot: tick(p), r1: tick(2 * p - d.l), s1: tick(2 * p - d.h), r2: tick(p + (d.h - d.l)), s2: tick(p - (d.h - d.l)), high20: r2(hi), low20: r2(lo) };
}

/** How much the stock has moved for each 1% of the market (the average NIFTY 500 stock), over the latest sessions. */
function betaOf(/** @type {Day[]} */ days, /** @type {Map<string, number>} */ market) {
  let sxy = 0;
  let sxx = 0;
  let n = 0;
  for (let i = Math.max(1, days.length - BETA_DAYS); i < days.length; i += 1) {
    const m = market.get(days[i].date);
    if (!num(m)) continue;
    const r = Math.log(days[i].c / days[i - 1].c);
    sxy += r * m;
    sxx += m * m;
    n += 1;
  }
  return n >= 40 && sxx > 0 ? Math.max(0, Math.min(3, sxy / sxx)) : null;
}

/** The reasons in plain words, each from a reading with its number. */
function reasonsOf(/** @type {Shape} */ x) {
  /** @type {Partial<NonNullable<typeof x.facts>>} */ const f = x.facts || {};
  const out = [`Expected to move about ${x.expRangePct}% from high to low, ${times(/** @type {number} */ (x.rangeX))} its usual ${x.usualRangePct}% (two sessions in three: ${x.low68Pct}% to ${x.high68Pct}%).`];
  if (num(f.rangeX) && f.rangeX >= 1.3) out.push(`The last session's range was ${times(f.rangeX)} its usual${num(f.volumeX) && f.volumeX >= 1.3 ? `, on ${times(f.volumeX)} its usual volume` : ""}.`);
  else if (num(f.volumeX) && f.volumeX >= 1.5) out.push(`The last session's volume was ${times(f.volumeX)} its usual.`);
  if (f.narrow7) out.push("Its narrowest range in seven sessions: a squeeze is often followed by a wider day.");
  else if (f.inside) out.push("An inside day (inside the session before): the range has tightened.");
  if (f.breakout) out.push(`Closed ${f.breakout === "up" ? "above its 20-session high" : "below its 20-session low"}.`);
  if (num(f.closeAt) && f.closeAt >= 0.85) out.push("Closed near the session's high.");
  else if (num(f.closeAt) && f.closeAt <= 0.15) out.push("Closed near the session's low.");
  if (num(f.gapPct) && Math.abs(f.gapPct) >= 1) out.push(`Opened the last session with a gap of ${signed(f.gapPct)}.`);
  if (num(f.movePct) && Math.abs(f.movePct) >= 2) out.push(`Moved ${signed(/** @type {number} */ (f.movePct))} in the last session; ${signed(/** @type {number} */ (f.weekPct))} over the week.`);
  if (x.oi && x.oi.label && x.oi.label !== "little change" && x.oi.label !== "near expiry") out.push(`Futures open interest ${signed(/** @type {number} */ (x.oi.oiPct), 1)} with the price ${signed(/** @type {number} */ (x.oi.pricePct))}: ${x.oi.label} (${x.oi.note}).${x.oi.worth ? ` ${x.oi.worth}` : ""}`);
  if (x.delivery && num(x.delivery.vsAvg) && x.delivery.vsAvg >= 1.3) out.push(`Delivery was ${times(x.delivery.vsAvg)} its average (${x.delivery.pct}% of the volume was taken for delivery).`);
  if (x.trend && x.trend.state) out.push(`The trend as it stands: ${x.trend.state} (${x.trend.agree} of ${x.trend.of} readings), for ${x.trend.age} session${x.trend.age === 1 ? "" : "s"}.`);
  if (x.shapeUsed) out.push("The shape of the last session (its last hour, the close against the average price) is counted.");
  return out;
}

class MorningTen {
  /**
   * @param docs      the store (the model record, the kept lists, the cold shelf of the day's inputs)
   * @param market    the MarketService (marketForecast, futuresBoard, futureDaily) — reads only
   * @param daily     the NIFTY 500 daily history (LongHistory: days(symbol))
   * @param wide      the NIFTY 500 5-minute history (WideHistory: bars(symbol))
   * @param universe  () → the NIFTY 500's symbols (what the model learns from and ranks)
   * @param pickFrom  () → the symbols the ten may be chosen from (5 Dec 2026, the owner: "Ten at 8 AM stocks should be from
   *                  NIFTY 100"); null or an empty list = any stock of the universe
   * @param pickName  that list's name, said on the page
   * @param bench     () → the saved bench record or null (the call card's levels and range lines read it)
   */
  constructor(/** @type {ConstructorArgs} */ { docs, market = null, daily, wide = null, universe, pickFrom = null, pickName = "NIFTY 100", pickId = "nifty100", groups = null, bench = () => null, delivery = null, events = null, isTradingDay = weekday, kiteOn = () => false, onChange = null, now = () => Date.now(), log = console }) {
    // 8 Dec 2026 (additive): () → [{ id, name, group, symbols }] (market/groups.js): a ten is prepared for each group too
    this.groups = groups;
    this.pickId = pickId;
    this.docs = docs;
    /** @type {Parameters<typeof markWith>[0] | null} */ this.oneList = null; // server/onelist.js: what the other two lists say of a stock, set by app.js
    /** @type {((symbol: string) => unknown) | null} */ this.flagOf = null; // (symbol) → { text } for a stock under the exchange's surveillance (market/surveillance.js), set by app.js
    /** @type {((label: string) => { text?: string, verdict?: string } | null) | null} */ this.oiWorth = null; // (label) → what it has been worth the next day (server/oistudy.js), set by app.js
    this.market = market;
    this.daily = daily;
    this.wide = wide;
    this.universe = universe;
    /** @type {Members | null} */ this.members = null; // server/members.js, set by the app: which stocks counted on which day
    this.pickFrom = pickFrom;
    this.pickName = pickName;
    this.bench = bench;
    this.delivery = delivery;
    this.events = events;
    this.isTradingDay = isTradingDay;
    this.kiteOn = kiteOn;
    this.onChange = onChange;
    this.now = now;
    this.log = log;
    /** @type {{ what: string, at: string, step: string } | null} */ this.job = null; // { what, at, step }
    this.lastError = "";
    this.timer = null;
  }

  /* --------------------------------------------------------------------------- the calendar */
  /** The first trading day after `date`. */
  nextSession(/** @type {string} */ date) {
    let t = Date.parse(`${date}T00:00:00Z`);
    for (let k = 0; k < 20; k += 1) {
      t += DAY;
      const d = new Date(t).toISOString().slice(0, 10);
      if (this.isTradingDay(d)) return d;
    }
    return new Date(t).toISOString().slice(0, 10);
  }

  /** The last session that is over: today after 3:35 PM on a trading day, else the trading day before. */
  lastSession(/** @type {number} */ now = this.now()) {
    let t = now;
    if (!(this.isTradingDay(istDate(t)) && istMin(t) >= CLOSE_MIN)) t -= DAY;
    for (let k = 0; k < 20 && !this.isTradingDay(istDate(t)); k += 1) t -= DAY;
    return istDate(t);
  }

  /** The session the list on the page is for: today until its close on a trading day, else the next trading day. */
  target(/** @type {number} */ now = this.now()) {
    const today = istDate(now);
    return this.isTradingDay(today) && istMin(now) < CLOSE_MIN ? today : this.nextSession(today);
  }

  /* --------------------------------------------------------------------------- the records */
  record() {
    return this.docs.read(MODEL, null);
  }

  _lists() {
    return typeof this.docs.items === "function" ? this.docs.items(LISTS) : [];
  }

  list(/** @type {string} */ session) {
    return this._lists().find((r) => r.id === session) || null;
  }

  _tell() {
    if (!this.onChange) return;
    try {
      this.onChange();
    } catch (_) {
      /* telling the pages is never worth failing a save */
    }
  }

  _save(/** @type {Rec} */ rec) {
    this.docs.putItems(LISTS, [rec]);
    this._tell();
  }

  running() {
    return Boolean(this.job);
  }

  fingerprint() {
    const rec = this.list(this.target());
    const m = this.record();
    return `${rec ? `${rec.id}|${rec.stage}|${rec.publishedAt || ""}|${rec.cues ? rec.cues.at : ""}|${rec.preparedAt}` : "none"}|${m ? m.at : ""}|${this.job ? this.job.step : ""}`;
  }

  /* --------------------------------------------------------------------------- the data */
  _symbols() {
    try {
      return [...new Set((this.universe() || []).map((s) => String(s || "").toUpperCase()).filter(Boolean))];
    } catch (_) {
      return [];
    }
  }

  /** The symbols the ten may come from, or null when any stock of the universe may. */
  _pickable() {
    if (typeof this.pickFrom !== "function") return null;
    try {
      const l = (this.pickFrom() || []).map((s) => String(s || "").toUpperCase()).filter(Boolean);
      return l.length ? new Set(l) : null;
    } catch (_) {
      return null;
    }
  }

  /** The ranked stocks that may be picked: those under the exchange's surveillance are left out (30 Dec 2026). */
  /** @template {{ symbol: string }} T @param {T[]} ranked @returns {T[]} */
  _open(ranked) {
    return this.flagOf ? ranked.filter((x) => !(/** @type {(symbol: string) => unknown} */ (this.flagOf))(x.symbol)) : ranked;
  }

  /**
   * Every stock's daily bars (the latest five years), and, when asked, the shape of each session the 5-minute history
   * holds. One stock at a time, giving way to the server between stocks.
   */
  async _load(/** @type {{ shapes?: boolean }} */ { shapes = true } = {}) {
    const keep = IP.MAX_SESSIONS + IP.WARM + 2;
    /** @type {Stock[]} */ const out = [];
    let withShapes = 0;
    for (const symbol of this._symbols()) {
      let days = null;
      try {
        days = this.daily.days(symbol);
      } catch (_) {
        days = null;
      }
      if (days && days.length >= IP.WARM + 2) {
        /** @type {Stock} */ const s = { symbol, days: days.length > keep ? days.slice(-keep) : days, shapes: null, lastShape: null };
        if (shapes && this.wide) {
          try {
            const bars = await this.wide.bars(symbol);
            if (bars && bars.length >= 60) {
              /** @type {Map<string, number[]>} */ const map = new Map();
              s.moves = new Map();
              for (const [date, list] of H.sessions(sound(bars))) {
                const sh = IP.shapeOf(list);
                if (sh) map.set(date, sh);
                const move = IP.dayMove(list);
                if (move !== null) s.moves.set(date, move);
              }
              if (map.size) {
                s.shapes = map;
                s.lastShape = map.get(s.days[s.days.length - 1].date) || null;
                withShapes += 1;
              }
            }
          } catch (_) {
            /* no 5-minute bars for this stock yet: the daily model still covers it */
          }
        }
        out.push(s);
      }
      await breathe();
    }
    return { stocks: out, withShapes };
  }

  /** Each session's market move: the average log return of the stocks (for each stock's usual move against the market). */
  _marketMoves(/** @type {Stock[]} */ stocks) {
    /** @type {Map<string, number>} */ const sum = new Map();
    /** @type {Map<string, number>} */ const cnt = new Map();
    for (const s of stocks) {
      const d = s.days;
      for (let i = Math.max(1, d.length - BETA_DAYS - 5); i < d.length; i += 1) {
        const r = Math.log(d[i].c / d[i - 1].c);
        if (!num(r) || Math.abs(r) > 0.25) continue;
        sum.set(d[i].date, (sum.get(d[i].date) || 0) + r);
        cnt.set(d[i].date, (cnt.get(d[i].date) || 0) + 1);
      }
    }
    /** @type {Map<string, number>} */ const out = new Map();
    for (const [date, v] of sum) if (Number(cnt.get(date)) >= 20) out.set(date, v / Number(cnt.get(date)));
    return out;
  }

  /* --------------------------------------------------------------------------- the evening */
  /** Fit and score the model again (inplay.js) and save it. @returns the saved record */
  async learn(/** @type {{ trigger?: string, loaded?: LoadOut | null }} */ { trigger = "itself", loaded = null } = {}) {
    const t0 = Date.now();
    const data = loaded || (await this._load());
    // the ten come from the NIFTY 100, so past tens are picked from the stocks that counted on each of those days (server/members.js)
    const view = this.members && this._pickable() ? await this.members.ready() : null;
    const rep = await IP.bench(/** @type {Parameters<typeof IP.bench>[0]} */ (/** @type {unknown} */ (data.stocks)), { pause: breathe, member: view && view.member });
    const longest = data.stocks.reduce((a, s) => (s.days.length > a.length ? s.days : a), /** @type {Day[]} */ ([]));
    const who = view ? A.said(view, longest.slice(-IP.MAX_SESSIONS).map((d) => d.date)) : null;
    let dataTo = "";
    for (const s of data.stocks) if (s.days[s.days.length - 1].date > dataTo) dataTo = s.days[s.days.length - 1].date;
    const rec = { at: new Date(this.now()).toISOString(), trigger, ms: Date.now() - t0, layer: VERSION, dataTo, data: { stocks: data.stocks.length, withShapes: data.withShapes }, ...(who ? { peopled: { membership: who.membership, text: who.text } } : {}), ...rep };
    // a run that could not be measured never replaces a model that could
    const old = this.record();
    if (!rep.available && old && old.available) {
      this.lastError = rep.reason || "The model could not be fitted.";
      return old;
    }
    this.docs.write(MODEL, rec);
    this.log.log(`[ten] learned on ${data.stocks.length} stocks: ${rep.available ? /** @type {HolmRow[]} */ (/** @type {unknown} */ (rep.rows)).map((r) => `${/** @type {string} */ (r.id).split(":")[1]} ${r.verdict}`).join("; ") : rep.reason}`);
    return rec;
  }

  /** The open interest of every stock future now, and what it did for the given stocks. Needs Zerodha; null without it. */
  async _openInterest(/** @type {string[]} */ symbols, /** @type {string} */ session) {
    if (!this.market || typeof this.market.futuresBoard !== "function" || !this.kiteOn()) return null;
    let board = null;
    try {
      board = await this.market.futuresBoard();
    } catch (_) {
      board = null;
    }
    if (!board || !board.available) return null;
    const bySym = new Map(/** @type {Shape2[]} */ (/** @type {unknown} */ (board.rows)).map((r) => /** @type {[string, Shape2]} */ ([r.symbol, r])));
    /** @type {Map<string, Oi>} */ const out = new Map();
    for (const symbol of symbols) {
      const f = bySym.get(symbol);
      if (!f || !f.token || typeof this.market.futureDaily !== "function") continue;
      try {
        const c = (await this.market.futureDaily(f.token, { days: 14 })).filter((/** @type {{ t: string, c: number, oi: number }} */ b) => num(b.oi) && num(b.c));
        if (c.length < 2) continue;
        const a = c[c.length - 1];
        const b = c[c.length - 2];
        const w = c[Math.max(0, c.length - 6)];
        const near = rolling(session) ? 0 : 99;
        const oiPct = b.oi > 0 ? ((a.oi - b.oi) / b.oi) * 100 : null;
        const pricePct = b.c > 0 ? ((a.c - b.c) / b.c) * 100 : null;
        const bu = buildUp({ pricePct: /** @type {number} */ (pricePct), oiPct: /** @type {number} */ (oiPct), near });
        out.set(symbol, { future: f.future, expiry: f.expiry, oi: a.oi, oiPct: r1(oiPct), oiWeekPct: w.oi > 0 ? r1(((a.oi - w.oi) / w.oi) * 100) : null, pricePct: r2(pricePct), ...(bu || {}), ...(bu && bu.side && this.oiWorth ? { worth: this.oiWorth(bu.label)?.text || "" } : {}) });
      } catch (_) {
        /* one contract that cannot be read costs nothing */
      }
      await breathe();
    }
    return { board: /** @type {Shape2[]} */ (/** @type {unknown} */ (board.rows)).filter((r) => num(r.oi)).map((r) => [r.symbol, r.oi, r.last, r.expiry]), picks: out, at: board.at };
  }

  /** Everything known about one pick: its levels, likely high and low, trend, delivery and the reasons. */
  async _detail(/** @type {RankNowListRow} */ x, /** @type {Stock} */ s, /** @type {DetailArgs} */ { bench, oi, market, evs, session }) {
    const days = s.days;
    /** @type {Shape} */ const pick = { ...x, sector: sectorOf(x.symbol), levels: null, range: null, zones: null, trend: null, next: null, delivery: null, oi: oi && oi.picks.get(x.symbol) ? oi.picks.get(x.symbol) : null, beta: /** @type {number | undefined} */ (r2(betaOf(days, market))), events: [] };
    pick.levels = basicLevels(days);
    pick.plan = pick.levels ? { upAbove: pick.levels.high, downBelow: pick.levels.low, note: "Reference levels (the last session's high and low), not signals: wait for the price to hold beyond one." } : null;
    // the trend as it stands: the plain rule of five trend readings, from the long daily bars
    try {
      const long = this.daily.days(x.symbol) || days;
      const rec = TF.readings(long);
      const i = rec.n - 1;
      if (i >= 0 && rec.ok[i]) {
        const t = TF.trendAt(rec, i, null);
        pick.trend = { state: t.state, agree: t.agree, of: t.of, age: t.age, changePct: t.change.pct, change: t.change.level };
      }
    } catch (_) {
      pick.trend = null;
    }
    if (!pick.trend) pick.trend = { state: x.facts.above50 && x.facts.monthPct > 0 ? "up" : !x.facts.above50 && x.facts.monthPct < 0 ? "down" : "sideways", agree: null, of: null, age: null, changePct: null, change: "none", plain: true };
    // the call card's level map and likely high and low, from the stored 5-minute bars
    if (this.wide) {
      try {
        const bars = await this.wide.bars(x.symbol);
        if (bars && bars.length >= 80) {
          const card = CC.compose({ symbol: x.symbol, bars, days: null, bench, now: this.now() });
          if (card.available) {
            const zone = (/** @type {MapNowResistance | MapNowSupport} */ z) => ({ price: z.price, awayPct: z.awayPct, names: (z.names || []).slice(0, 3), proven: Boolean(z.proven), holdPct: z.proven ? z.holdPct : null, mirrorPct: z.proven ? z.mirrorPct : null });
            if (card.levels && card.levels.available) pick.zones = { resistances: (card.levels.resistances || []).slice(0, 3).map(zone), supports: (card.levels.supports || []).slice(0, 3).map(zone), measured: Boolean(card.levels.measured) };
            if (card.range && card.range.available) pick.range = { from: card.range.from, fromWhat: card.range.fromWhat, high: card.range.high, low: card.range.low, proven: Boolean(card.range.proven), method: card.range.method || card.range.methodId || "" };
            const d1 = (card.horizons || []).find((h) => h.h === 1);
            if (d1) pick.next = { direction: d1.direction || null, probability: num(d1.probability) ? d1.probability : null, proven: Boolean(d1.proven), layer: d1.layer || "" };
          }
        }
      } catch (_) {
        /* without 5-minute bars the daily levels above still stand */
      }
    }
    if (this.delivery && typeof this.delivery.forSymbol === "function") {
      try {
        const d = this.delivery.forSymbol(x.symbol, { days: 5 });
        if (d && d.available) {
          const last = /** @type {NonNullable<typeof d.last>} */ (d.last);
          // 1 Jan 2027: the reading's own name is `word`; `label` was asked for, which it never had, so no stock showed one
          pick.delivery = { pct: last.delivPct, avgPct: d.avgDelivPct, vsAvg: last.vsAvgDelivery, asOf: d.asOf, reading: d.reading ? d.reading.word : null };
        }
      } catch (_) {
        pick.delivery = null;
      }
    }
    if (evs) {
      try {
        pick.events = eventsOn(evs, session, x.symbol).events.slice(0, 2).map((e) => e.title);
      } catch (_) {
        pick.events = [];
      }
    }
    pick.reasons = reasonsOf(pick);
    const events = /** @type {string[]} */ (pick.events);
    if (events.length) /** @type {string[]} */ (pick.reasons).push(`On the calendar that day: ${events.join("; ")}.`);
    return pick;
  }

  /**
   * 8 Dec 2026: a ten for every stock group, cut from the same ranking (no more than three from one sector, except inside a
   * one-sector group). The default group's ten are the list's own picks; any other stock gets its details once, however many
   * groups it is in. Returns { groups: { id: { name, group, members, ranked, symbols } }, details: { symbol: pick } } or null
   */
  async _groupLists(/** @type {RankNowListRow[]} */ ranked, /** @type {Map<string, LoadStock>} */ bySym, /** @type {Shape[]} */ own, /** @type {Omit<DetailArgs, 'oi'>} */ { bench, market, evs, session, leanProven }) {
    /** @type {GroupDef[]} */ let list = [];
    try {
      list = typeof this.groups === "function" ? this.groups() || [] : [];
    } catch (_) {
      list = [];
    }
    if (!list.length) return null;
    const have = new Map(own.map((p) => [p.symbol, p]));
    /** @type {Record<string, Group>} */ const groups = {};
    /** @type {Set<string>} */ const want = new Set();
    for (const g of list) {
      const members = new Set(g.symbols);
      const pool = ranked.filter((x) => members.has(x.symbol));
      const cap = !G.oneSector(g);
      /** @type {Map<string, number>} */ const perSector = new Map();
      /** @type {RankNowListRow[]} */ const chosen = [];
      for (const x of pool) {
        const sec = sectorOf(x.symbol);
        const n = perSector.get(sec) || 0;
        if (cap && sec !== "Other" && n >= PER_SECTOR) continue;
        perSector.set(sec, n + 1);
        chosen.push(x);
        if (chosen.length >= PICKS) break;
      }
      groups[g.id] = { name: g.name, group: g.group, members: members.size, ranked: pool.length, symbols: chosen.map((x) => x.symbol) };
      for (const x of chosen) if (!have.has(x.symbol)) want.add(x.symbol);
    }
    const byRank = new Map(ranked.map((x) => [x.symbol, x]));
    const extra = [...want].filter((sym) => byRank.has(sym) && bySym.has(sym));
    const oi = extra.length ? await this._openInterest(extra, session) : null;
    /** @type {Record<string, Shape>} */ const details = {};
    for (const sym of extra) {
      const p = await this._detail(/** @type {RankNowListRow} */ (byRank.get(sym)), /** @type {LoadStock} */ (bySym.get(sym)), { bench, oi, market, evs, session });
      p.leanProven = leanProven;
      details[sym] = p;
      await breathe();
    }
    return { groups, details };
  }

  /** 8 Dec 2026: the coming session's list was prepared without the group lists (before they existed): what is missing, or "". */
  groupsBehind() {
    const rec = this.list(this.target());
    if (!rec || rec.slim || rec.groups || this.running()) return "";
    let n = 0;
    try {
      n = typeof this.groups === "function" ? (this.groups() || []).length : 0;
    } catch (_) {
      n = 0;
    }
    return n ? `the list for ${rec.session} has no ten for the ${n} stock groups yet` : "";
  }

  /** Add the group lists to the coming session's saved list, from the same stored bars and model (outside market hours). */
  async fillGroups(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    const rec = this.list(this.target());
    if (!rec || rec.groups || this.running()) return rec;
    const m = this.record();
    if (!m || !m.available || !m.model) return rec;
    this.job = { what: "groups", at: new Date(this.now()).toISOString(), step: "a ten for each stock group" };
    try {
      const data = await this._load({ shapes: true });
      const rank = IP.rankNow(data.stocks.map((x) => ({ symbol: x.symbol, days: x.days, shape: /** @type {null} */ (x.lastShape) })), m.model);
      if (!rank.available || rank.date !== rec.barsTo) return rec; // the bars moved on: tonight's run prepares a new list anyway
      let evs = null;
      if (this.events) {
        try {
          evs = await this.events();
        } catch (_) {
          evs = null;
        }
      }
      const g = await this._groupLists(this._open(rank.list), new Map(data.stocks.map((x) => [x.symbol, x])), rec.picks, { bench: this.bench(), market: this._marketMoves(data.stocks), evs, session: rec.session, leanProven: Boolean(m.model.d && m.model.d.leads) });
      if (!g) return rec;
      const now = this.list(rec.session) || rec; // re-read: the 8 AM publish may have added the cues meanwhile
      now.groups = g.groups;
      now.details = g.details;
      if (now.cues) this._applyCues(now, now.cues);
      this._save(now);
      this.log.log(`[ten] group lists added for ${now.session} (${trigger}): ${Object.keys(g.groups).length} groups`);
      return now;
    } finally {
      this.job = null;
      this._tell();
    }
  }

  /** The ten of one group from a saved list (each with its rank in the group), or null when the list has no such group. */
  groupPicks(/** @type {List} */ rec, /** @type {string} */ id) {
    if (!rec || !id || !rec.groups || !rec.groups[id]) return null;
    const own = new Map((rec.picks || []).map((/** @type {ListPick} */ p) => [p.symbol, p]));
    /** @type {Partial<NonNullable<typeof rec.details>>} */ const det = rec.details || {};
    const picks = rec.groups[id].symbols.map((/** @type {string} */ sym, /** @type {number} */ k) => {
      const p = own.get(sym) || det[sym];
      return p ? { ...p, rank: k + 1 } : null;
    }).filter(Boolean);
    return { id, ...rec.groups[id], picks };
  }

  /** The groups a page may choose from: the default first, each with whether today's list holds it. */
  groupChoices(/** @type {Rec | null} */ rec) {
    /** @type {GroupDef[]} */ let list = [];
    try {
      list = typeof this.groups === "function" ? this.groups() || [] : [];
    } catch (_) {
      list = [];
    }
    const held = (rec && rec.groups) || {};
    const out = list.map((g) => ({ id: g.id, name: g.name, group: g.group, members: g.symbols.length, ready: Boolean(held[g.id]) || g.id === this.pickId, default: g.id === this.pickId }));
    if (!out.some((g) => g.default)) out.unshift({ id: this.pickId, name: this.pickName, group: "Broad market indices", members: /** @type {number} */ (/** @type {unknown} */ (null)), ready: true, default: true });
    return out;
  }

  /**
   * Rank every liquid stock for the session after the last stored bar and save the first ten as a draft.
   * @returns the saved list, or throws with the reason there is none
   */
  async prepare(/** @type {{ trigger?: string, loaded?: LoadOut | null, forSession?: string }} */ { trigger = "itself", loaded = null, forSession = "" } = {}) {
    const m = this.record();
    if (!m || !m.available || !m.model) throw new Error("The model has not been learned yet: the nightly run fits it once the NIFTY 500's daily history is in.");
    const data = loaded || (await this._load({ shapes: true }));
    const rank = IP.rankNow(data.stocks.map((s) => ({ symbol: s.symbol, days: s.days, shape: /** @type {null} */ (s.lastShape) })), m.model);
    if (!rank.available) throw new Error(rank.reason);
    // the session the list is for comes from the clock; bars that end before the last session are said to be old
    const session = forSession || this.target();
    if (/** @type {string} */ (rank.date) >= session) throw new Error(`The stored bars already include ${session}.`);
    const old = this.list(session);
    if (old && old.stage === "final" && old.barsTo === rank.date) return old; // already published from these bars
    const bySym = new Map(data.stocks.map((s) => [s.symbol, s]));
    // the model ranks every stock it learned from (the NIFTY 500); the ten are chosen only from the NIFTY 100
    const allowed = this._pickable();
    const open = this._open(rank.list);
    const pool = allowed ? open.filter((x) => allowed.has(x.symbol)) : open;
    if (allowed && !pool.length) throw new Error(`None of the ${this.pickName} stocks could be ranked: their daily history is not stored yet.`);
    // the first ten, no more than three from one sector; the next five are kept as reserves
    /** @type {Map<string, number>} */ const perSector = new Map();
    /** @type {RankNowListRow[]} */ const chosen = [];
    for (const x of pool) {
      const sec = sectorOf(x.symbol);
      const n = perSector.get(sec) || 0;
      if (sec !== "Other" && n >= PER_SECTOR) continue;
      perSector.set(sec, n + 1);
      chosen.push(x);
      if (chosen.length >= PICKS + RESERVES) break;
    }
    const market = this._marketMoves(data.stocks);
    const oi = await this._openInterest(chosen.map((x) => x.symbol), session);
    let evs = null;
    if (this.events) {
      try {
        evs = await this.events();
      } catch (_) {
        evs = null;
      }
    }
    const bench = this.bench();
    /** @type {Shape[]} */ const picks = [];
    for (let k = 0; k < chosen.length; k += 1) {
      const p = await this._detail(chosen[k], /** @type {LoadStock} */ (bySym.get(chosen[k].symbol)), { bench, oi, market, evs, session });
      p.rank = k + 1;
      p.leanProven = Boolean(m.model.d && m.model.d.leads);
      p.leanPays = Boolean(m.model.d && m.model.d.pays);
      picks.push(p);
      await breathe();
    }
    /** @type {Rec} */ const rec = {
      id: session,
      session,
      layer: VERSION,
      model: m.model.version,
      stage: "draft",
      preparedAt: new Date(this.now()).toISOString(),
      trigger,
      barsTo: rank.date,
      stale: /** @type {string} */ (rank.date) < this.lastSession(), // the bars end before the last session: Zerodha was not connected after it
      universe: { stocks: rank.stocks, eligible: rank.eligible, market: rank.market, pickFrom: allowed ? { name: this.pickName, members: allowed.size, ranked: pool.length } : null },
      proven: { activity: Boolean(m.model.a && m.model.a.leads), direction: Boolean(m.model.d && m.model.d.leads), pays: Boolean(m.model.d && m.model.d.pays) },
      picks: picks.slice(0, PICKS),
      reserves: picks.slice(PICKS).map((p) => ({ symbol: p.symbol, sector: p.sector, close: p.close, expRangePct: p.expRangePct, usualRangePct: p.usualRangePct, lean: p.lean })),
      cues: null,
      publishedAt: null,
      outcome: null,
    };
    // 8 Dec 2026: the same ranking cut to each stock group (NIFTY 50, NIFTY 200, NIFTY IT …), prepared now so that choosing a
    // group on the page needs no work during market hours
    try {
      const g = await this._groupLists(open, bySym, rec.picks, { bench, market, evs, session, leanProven: Boolean(m.model.d && m.model.d.leads) });
      if (g) {
        rec.groups = g.groups;
        rec.details = g.details;
      }
    } catch (err) {
      this.log.error(`[ten] group lists: ${err && err.message ? err.message : err}`);
    }
    this._save(rec);
    // the session's extra inputs, kept for learning later (not used by the model yet)
    if (oi && typeof this.docs.coldPut === "function") {
      try {
        await this.docs.coldPut(INPUTS, /** @type {string} */ (rank.date), { date: rank.date, at: rec.preparedAt, futures: oi.board });
      } catch (_) {
        /* a log that could not be written costs the list nothing */
      }
    }
    this.log.log(`[ten] prepared for ${session} from bars to ${rank.date}: ${rec.picks.map((p) => p.symbol).join(", ")}`);
    return rec;
  }

  /** Score every published list whose session is over, against every liquid stock that day. */
  score(/** @type {{ loaded: LoadOut }} */ { loaded }) {
    // what an order could have had (9:20 to 3:20, IP.dayMove): the record of a side is counted on it, as on Home's table (1 Jan 2027)
    const fillOf = (/** @type {string} */ symbol, /** @type {string} */ date) => {
      const s = loaded.stocks.find((x) => x.symbol === symbol);
      const m = s && s.moves ? s.moves.get(date) : null;
      return num(m) ? r2(m) : null;
    };
    for (const rec of this._lists()) {
      if (!rec.outcome || !rec.picks.some((/** @type {ListPick} */ p) => p.outcome && p.outcome.fillPct === undefined)) continue;
      let got = 0;
      for (const p of rec.picks) {
        const f = p.outcome && p.outcome.fillPct === undefined ? fillOf(p.symbol, rec.session) : null;
        if (f !== null) {
          p.outcome.fillPct = f;
          got += 1;
        }
      }
      if (got) this._save(rec);
    }
    const todo = this._lists().filter((r) => r.stage === "final" && !r.outcome);
    if (!todo.length) return 0;
    let done = 0;
    for (const rec of todo) {
      const barOf = (/** @type {string} */ symbol) => {
        const s = loaded.stocks.find((x) => x.symbol === symbol);
        const d = s ? s.days.find((b) => b.date === rec.session) : null;
        return d || null;
      };
      /** @type {Outcome[]} */ const rows = [];
      for (const p of rec.picks) {
        const d = barOf(p.symbol);
        if (!d) continue;
        const rangePct = ((d.h - d.l) / d.o) * 100;
        const ocPct = (d.c / d.o - 1) * 100;
        p.outcome = { open: r2(d.o), high: r2(d.h), low: r2(d.l), close: r2(d.c), rangePct: r2(rangePct), ocPct: r2(ocPct), ...(fillOf(p.symbol, rec.session) === null ? {} : { fillPct: fillOf(p.symbol, rec.session) }), leanRight: p.lean && ocPct !== 0 ? (ocPct > 0) === (p.lean === "up") : null, inBand: rangePct >= p.low68Pct && rangePct <= p.high68Pct, upBroke: p.plan ? d.h > p.plan.upAbove : null, downBroke: p.plan ? d.l < p.plan.downBelow : null };
        rows.push(p.outcome);
      }
      if (rows.length < Math.ceil(rec.picks.length / 2)) continue; // that session's bars are not in yet
      // every liquid stock that day: the list's yardstick
      let sum = 0;
      let n = 0;
      for (const s of loaded.stocks) {
        const i = s.days.findIndex((b) => b.date === rec.session);
        if (i < 21) continue;
        const d = s.days[i];
        let tv = 0;
        for (let k = i - 20; k < i; k += 1) tv += s.days[k].c * s.days[k].v;
        if (s.days[i - 1].c < IP.MIN_PRICE || tv / 20 < IP.MIN_TURNOVER) continue;
        sum += ((d.h - d.l) / d.o) * 100;
        n += 1;
      }
      const leans = rows.filter((o) => o.leanRight !== null);
      rec.outcome = {
        scoredAt: new Date(this.now()).toISOString(),
        picks: rows.length,
        rangePct: r2(rows.reduce((a, o) => a + o.rangePct, 0) / rows.length),
        allRangePct: n ? r2(sum / n) : null,
        all: n,
        inBand: rows.filter((o) => o.inBand).length,
        leanCalls: leans.length,
        leanRight: leans.filter((o) => o.leanRight).length,
      };
      this._save(rec);
      done += 1;
    }
    return done;
  }

  /** Older lists keep each pick's essentials and outcome only; lists beyond a year are dropped. */
  _tidy() {
    const all = [...this._lists()].sort((a, b) => (a.id < b.id ? 1 : -1));
    /** @type {import("./types/records").Item[]} */ const slim = [];
    all.slice(KEEP_FULL, KEEP_LISTS).forEach((rec) => {
      if (rec.slim) return;
      slim.push({ ...rec, groups: undefined, details: undefined, slim: true, cues: rec.cues ? { headline: rec.cues.headline, gapPct: rec.cues.gapPct, lean: rec.cues.lean, at: rec.cues.at } : null, reserves: [], picks: rec.picks.map((/** @type {ListPick} */ p) => ({ symbol: p.symbol, sector: p.sector, rank: p.rank, close: p.close, expRangePct: p.expRangePct, usualRangePct: p.usualRangePct, low68Pct: p.low68Pct, high68Pct: p.high68Pct, lean: p.lean, leanProven: p.leanProven, plan: p.plan, outcome: p.outcome || null })) });
    });
    if (slim.length) this.docs.putItems(LISTS, slim);
    const gone = all.slice(KEEP_LISTS).map((r) => r.id);
    if (gone.length && typeof this.docs.removeItems === "function") this.docs.removeItems(LISTS, gone);
  }

  /** What the evening run still has to do, in words ("" when nothing). */
  behind() {
    if (this.running()) return "";
    // everything is measured against what is actually stored, so a night without Zerodha is not run again and again
    let st = null;
    try {
      st = this.daily.status();
    } catch (_) {
      st = null;
    }
    const have = st && st.kept >= IP.MIN_STOCKS ? st.to : "";
    if (!have) return "";
    const m = this.record();
    if (!m || !m.available) return m && m.dataTo === have ? "" : "the model has not been learned yet";
    if (m.model && m.model.version !== IP.VERSION) return "the model reads the history in a new way and has to be learned again";
    if (!m.to || m.to < have) return `the bars to ${have} have not been learned from`;
    const next = this.target();
    const rec = this.list(next);
    if (!rec) return have < next ? `no list prepared for ${next}` : "";
    if (rec.barsTo < have && rec.stage !== "final") return `the list for ${next} rests on bars to ${rec.barsTo}`;
    if (this._lists().some((r) => r.stage === "final" && !r.outcome && r.session <= have)) return "a published list has not been scored";
    return "";
  }

  /**
   * The nightly job: score, learn, prepare. One run at a time.
   * @returns {Promise<NightResult>}
   */
  async night(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this.running()) return { busy: true };
    this.job = { what: "night", at: new Date(this.now()).toISOString(), step: "reading the stored history" };
    try {
      const loaded = await this._load();
      if (loaded.stocks.length < IP.MIN_STOCKS) throw new Error(`Only ${loaded.stocks.length} NIFTY 500 stocks have a stored daily history yet: it fills itself in the evening while Zerodha is connected.`);
      this.job.step = "scoring the published list";
      const scored = this.score({ loaded });
      this.job.step = "learning";
      await this.learn({ trigger, loaded });
      this.job.step = "preparing the next list";
      const rec = await this.prepare({ trigger, loaded });
      this._tidy();
      this.lastError = "";
      return { scored, session: rec.session, picks: rec.picks.length };
    } catch (err) {
      this.lastError = String(err && err.message ? err.message : err).slice(0, 200);
      throw err;
    } finally {
      this.job = null;
      this._tell();
    }
  }

  /* --------------------------------------------------------------------------- 8:00 AM */
  /**
   * The morning's cues: where the Nifty is expected to open and which way the day leans. Never throws.
   * @returns {Promise<CuesResult>}
   */
  async _cues() {
    const at = new Date(this.now()).toISOString();
    if (!this.market || typeof this.market.marketForecast !== "function") return { available: false, at, reason: "No market forecast is wired in." };
    try {
      const f = await this.market.marketForecast({});
      if (!f || !f.available) return { available: false, at, kite: this.kiteOn(), reason: (f && f.cautions && f.cautions[0]) || "No overnight cue could be read." };
      return {
        available: true,
        at,
        kite: this.kiteOn(),
        headline: f.headline,
        lean: f.lean ? { word: f.lean.word, agreement: f.lean.agreement, firm: Boolean(f.lean.firm) } : null,
        gapPct: f.open ? f.open.gapPct : null,
        open: f.open ? { label: f.open.label, basis: f.open.basis, expected: f.open.expected } : null,
        gift: /GIFT Nifty [+\-−]?\d/.test((f.open && f.open.basis) || ""),
        sectors: (f.sectors || []).slice(0, 4),
        cautions: (f.cautions || []).slice(0, 3),
        markets: (f.markets || []).filter((/** @type {{ id: string, name: string, changePct: number }} */ x) => num(x.changePct)).slice(0, 8).map((/** @type {{ id: string, name: string, changePct: number }} */ x) => ({ id: x.id, name: x.name, changePct: x.changePct })),
      };
    } catch (err) {
      return { available: false, at, kite: this.kiteOn(), reason: String(err && err.message ? err.message : err).slice(0, 160) };
    }
  }

  /** What the morning's cues mean for each pick: where it is likely to open, from its usual move against the market's. */
  _applyCues(/** @type {Rec} */ rec, /** @type {CuesOut} */ cues) {
    rec.cues = cues;
    for (const p of [...rec.picks, ...Object.values(rec.details || {})]) {
      p.reasons = (p.reasons || []).filter((/** @type {string} */ s) => !s.startsWith("This morning:"));
      p.expOpen = null;
      if (!cues.available || !num(cues.gapPct)) continue;
      const b = num(p.beta) ? p.beta : 1;
      const gap = cues.gapPct * b;
      p.expOpen = { price: tick(p.close * (1 + gap / 100)), gapPct: r2(gap), beta: r2(b) };
      if (Math.abs(cues.gapPct) >= 0.2) p.reasons.push(`This morning: the Nifty is expected to open ${signed(cues.gapPct)}; this stock has moved about ${times(b)} the market, so near ₹${p.expOpen.price} (${signed(gap)}).`);
    }
    return rec;
  }

  /** NSE names the next day's surveillance stocks in the evening, often after the draft was made: a draft that holds one is made again,
   * and if that fails it goes out without them.
   * @returns {Promise<Rec>}
   */
  async _withoutFlagged(/** @type {List} */ rec, /** @type {string} */ trigger, /** @type {string} */ today) {
    const flagged = (/** @type {string[]} */ list) => list.filter((s) => this.flagOf && this.flagOf(s));
    if (!flagged([...rec.picks.map((/** @type {ListPick} */ p) => p.symbol), ...Object.keys(rec.details || {})]).length) return rec;
    /** @type {NonNullable<MorningTen["job"]>} */ (this.job).step = "preparing again (a stock came under surveillance)";
    try {
      return await this.prepare({ trigger, forSession: today });
    } catch (err) {
      this.log.error(`[ten] ${err && err.message ? err.message : err}`);
      const keep = (/** @type {ListPick} */ x) => !flagged([x.symbol || x]).length;
      const groups = rec.groups && Object.fromEntries(Object.entries(rec.groups).map(([id, g]) => [id, { ...g, symbols: g.symbols.filter(keep) }]));
      return { ...rec, picks: rec.picks.filter(keep).map((/** @type {ListPick} */ p, /** @type {number} */ i) => ({ ...p, rank: i + 1 })), ...(groups ? { groups } : {}) };
    }
  }

  /**
   * Publish today's list with the morning's cues. If the evening run was missed, the list is prepared now from what is
   * stored. @returns the published list, or null on a day without a session
   */
  async publish(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    const today = istDate(this.now());
    if (!this.isTradingDay(today)) return null;
    if (this.running()) return this.list(today);
    this.job = { what: "publish", at: new Date(this.now()).toISOString(), step: "publishing" };
    try {
      let rec = this.list(today);
      if (!rec) {
        this.job.step = "preparing (the evening run was missed)";
        const loaded = await this._load({ shapes: true });
        if (!this.record() || !this.record().available || !this.record().model || this.record().model.version !== IP.VERSION) await this.learn({ trigger, loaded });
        rec = await this.prepare({ trigger, loaded, forSession: today });
      } else if (rec.stage === "draft") rec = await this._withoutFlagged(rec, trigger, today);
      const cues = await this._cues();
      this._applyCues(rec, cues);
      rec.stage = "final";
      rec.publishedAt = rec.publishedAt || new Date(this.now()).toISOString();
      this._save(rec);
      if (typeof this.docs.coldPut === "function") {
        try {
          const kept = (await this.docs.coldGet(INPUTS, rec.barsTo)) || { date: rec.barsTo };
          await this.docs.coldPut(INPUTS, rec.barsTo, { ...kept, forSession: today, cues: { at: cues.at, available: cues.available, gapPct: cues.gapPct ?? null, lean: cues.lean || null, gift: Boolean(cues.gift), markets: cues.markets || [] } });
        } catch (_) {
          /* the log is for later learning only */
        }
      }
      this.lastError = "";
      this.log.log(`[ten] published for ${today}: ${rec.picks.map((/** @type {Shape} */ p) => p.symbol).join(", ")}${cues.available ? ` · ${cues.headline}` : " · no overnight cue"}`);
      return rec;
    } catch (err) {
      this.lastError = String(err && err.message ? err.message : err).slice(0, 200);
      throw err;
    } finally {
      this.job = null;
      this._tell();
    }
  }

  /** Whether today's list still has to be published (8:00 AM to the close on a trading day). */
  publishDue(/** @type {number} */ now = this.now()) {
    const today = istDate(now);
    if (!this.isTradingDay(today)) return "";
    const m = istMin(now);
    if (m < PUBLISH_MIN || m >= CLOSE_MIN) return "";
    const rec = this.list(today);
    return rec && rec.stage === "final" ? "" : "today's list has not been published";
  }

  /** Read the cues once more before the open when the 8 AM reading had no GIFT Nifty and Zerodha has connected since. */
  async refreshCues(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    const today = istDate(this.now());
    const rec = this.list(today);
    if (!rec || rec.stage !== "final" || this.running()) return null;
    const m = istMin(this.now());
    if (!force && !(m < OPEN_MIN && this.kiteOn() && rec.cues && !rec.cues.gift)) return null;
    const cues = await this._cues();
    if (!cues.available && rec.cues && rec.cues.available) return rec; // a failed reading never replaces a good one
    this._applyCues(rec, { ...cues, refreshed: true });
    this._save(rec);
    return rec;
  }

  /** Once a minute: publish at 8:00 AM, and read the cues again if Zerodha connects before the open. */
  async tick() {
    if (this.publishDue()) await this.publish({ trigger: "the 8:00 AM clock" });
    else await this.refreshCues();
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((err) => this.log.error(`[ten] ${err && err.message ? err.message : err}`));
    }, 60000);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /* --------------------------------------------------------------------------- for the page */
  /**
   * How the published lists have done, over the scored sessions.
   * @returns {SummaryResult}
   */
  summary() {
    const done = this._lists().filter((r) => r.outcome).sort((a, b) => (a.id < b.id ? 1 : -1));
    if (!done.length) return { sessions: 0, note: "No published list has been scored yet. The first is scored on the evening of its session." };
    const avg = (/** @type {(r: List) => number} */ f) => r2(done.reduce((a, r) => a + f(r), 0) / done.length);
    const picks = done.reduce((a, r) => a + r.outcome.picks, 0);
    const calls = done.reduce((a, r) => a + r.outcome.leanCalls, 0);
    const right = done.reduce((a, r) => a + r.outcome.leanRight, 0);
    const withAll = done.filter((r) => num(r.outcome.allRangePct));
    // the yardstick of the leans (31 Dec 2026): how often ANY of that day's ten went the way a lean said. On a day on which
    // most stocks fell, "down" was right without knowing anything
    let any = 0;
    for (const r of done) {
      const moved = r.picks.filter((/** @type {ListPick} */ p) => p.outcome && num(p.outcome.ocPct) && p.outcome.ocPct !== 0);
      const up = moved.filter((/** @type {ListPick} */ p) => p.outcome.ocPct > 0).length / (moved.length || 1);
      for (const p of moved) if (p.lean && p.outcome.leanRight !== null && p.outcome.leanRight !== undefined) any += p.lean === "up" ? up : 1 - up;
    }
    return {
      sessions: done.length,
      from: done[done.length - 1].session,
      to: done[0].session,
      rangePct: avg((r) => r.outcome.rangePct),
      allRangePct: withAll.length ? r2(withAll.reduce((a, r) => a + r.outcome.allRangePct, 0) / withAll.length) : null,
      wider: withAll.filter((r) => r.outcome.rangePct > r.outcome.allRangePct).length,
      compared: withAll.length,
      inBandPct: picks ? r1((done.reduce((a, r) => a + r.outcome.inBand, 0) / picks) * 100) : null,
      leanCalls: calls,
      leanRightPct: calls ? r1((right / calls) * 100) : null,
      leanAnyPct: calls ? r1((any / calls) * 100) : null,
      days: done.slice(0, 20).map((r) => ({ session: r.session, rangePct: r.outcome.rangePct, allRangePct: r.outcome.allRangePct, leanCalls: r.outcome.leanCalls, leanRight: r.outcome.leanRight, picks: r.picks.map((/** @type {ListPick} */ p) => ({ symbol: p.symbol, lean: p.lean, rangePct: p.outcome ? p.outcome.rangePct : null, ocPct: p.outcome ? p.outcome.ocPct : null, leanRight: p.outcome ? p.outcome.leanRight : null })) })),
      note: "A live record: lists as they were published, scored on the session's own prices. A few sessions prove nothing.",
    };
  }

  /** What the direction model has measured of itself, for the read-only report. */
  measured() {
    const m = this.record();
    const d = ((m && m.rows) || []).find((/** @type {HolmRow} */ r) => r.id === "inplay:direction");
    if (!d) return null;
    return { version: m.version, at: m.at, dates: d.dates, hitPct: d.hitPct, driftHitPct: d.driftHitPct, netPct: d.netPct, tNet: d.tNet, overPct: d.overPct ?? null, tOver: d.tOver ?? null, picks: Boolean(d.picks), verdict: d.verdict, fill: d.fill || null, weakest: d.weakest || null };
  }

  /** This list and the record of its leans for the one list (server/onelist.js): only a pick with a lean says a side. */
  asList(/** @type {string} */ session) {
    const rec = this.list(session);
    if (!rec) return null;
    const sideOf = (/** @type {ListPick} */ p) => (p.lean === "up" ? "long" : p.lean === "down" ? "short" : null);
    const rows = rec.picks.map((/** @type {Shape} */ p) => ({ symbol: p.symbol, side: sideOf(p), rank: p.rank }));
    for (const p of Object.values(rec.details || {})) rows.push({ symbol: p.symbol, side: sideOf(p), more: true });
    /** @type {{ date: string, side: string | null, net: number }[]} */ const done = [];
    for (const l of this._lists())
      if (l.outcome) for (const p of l.picks) if (p.outcome && sideOf(p) && num(p.outcome.fillPct)) done.push({ date: l.session, side: sideOf(p), net: (p.lean === "up" ? 1 : -1) * p.outcome.fillPct - COSTS.roundTripPct() });
    const of = (/** @type {(x: { date: string, side: string | null, net: number }) => boolean} */ f) => O.recordOf(/** @type {Parameters<typeof O.recordOf>[0]} */ (done.filter(f)), "%");
    return { id: "ten", name: "Ten at 8 AM", rows, record: { all: of(() => true), long: of((/** @type {{ date: string, side: string | null, net: number }} */ x) => x.side === "long"), short: of((/** @type {{ date: string, side: string | null, net: number }} */ x) => x.side === "short") } };
  }

  view(/** @type {{ group?: string }} */ { group = "" } = {}) {
    const now = this.now();
    const today = istDate(now);
    const session = this.target(now);
    const full = this.list(session);
    // 8 Dec 2026: a chosen stock group shows its own ten from the same list (the default group is the list itself)
    const gid = G.cleanGroup(group);
    const gp = full && gid && gid !== this.pickId ? this.groupPicks(full, gid) : null;
    const own = gp ? { ...full, picks: gp.picks, reserves: [], group: { id: gp.id, name: gp.name, members: gp.members, ranked: gp.ranked } } : full;
    const marked = own ? markWith(this.oneList, own.picks, session) : null; // the kept record stays as it was published
    const rec = own ? { ...own, picks: /** @type {NonNullable<typeof marked>} */ (marked).rows } : own;
    const m = this.record();
    const trading = this.isTradingDay(today);
    const min = istMin(now);
    const safe = (/** @type {() => unknown} */ f) => {
      try {
        return f();
      } catch (_) {
        return null;
      }
    };
    return {
      layer: VERSION,
      at: new Date(now).toISOString(),
      today,
      session,
      forToday: session === today,
      phase: !trading ? "closed" : min < PUBLISH_MIN ? "before 8" : min < OPEN_MIN ? "before the open" : min < CLOSE_MIN ? "open" : "after the close",
      publishAt: "8:00 AM",
      list: rec,
      group: { chosen: gp ? gp.id : this.pickId, missing: Boolean(full && gid && gid !== this.pickId && !gp), choices: this.groupChoices(full) },
      oneList: marked ? marked.one : null,
      why: rec ? "" : this.lastError || (m && m.available ? `The list for ${session} is prepared in the evening, once the day's histories are in, and published at 8:00 AM.` : "Not learned yet: the first evening run needs the NIFTY 500's daily history, which fills itself while Zerodha is connected."),
      record: this.summary(),
      model: m ? { at: m.at, available: Boolean(m.available), reason: m.reason || "", from: m.from || null, to: m.to || null, firstScored: m.firstScored || null, scored: m.scored || 0, stocks: m.stocks || 0, peopled: m.peopled || null, shapeSessions: m.shapeSessions || 0, rules: m.rules || null, rows: m.rows || [], ms: m.ms } : null,
      stores: { daily: safe(() => this.daily.status()), wide: this.wide ? safe(() => /** @type {WideHistory} */ (this.wide).status()) : null },
      job: this.job ? { ...this.job } : null,
      error: this.lastError,
      note: NOTE,
    };
  }

  /** The list in brief, for the home page and the AI agent: the ten with their essentials, and the record in one line. */
  brief(/** @type {{ group?: string }} */ { group = "" } = {}) {
    const now = this.now();
    const session = this.target(now);
    const full = this.list(session);
    const gid = G.cleanGroup(group);
    const gp = full && gid && gid !== this.pickId ? this.groupPicks(full, gid) : null;
    const marked = full ? markWith(this.oneList, gp ? gp.picks : full.picks, session) : null;
    const rec = full ? { ...full, picks: /** @type {NonNullable<typeof marked>} */ (marked).rows } : full;
    const m = this.record();
    const s = this.summary();
    return {
      layer: VERSION,
      session,
      forToday: session === istDate(now),
      stage: rec ? rec.stage : null,
      publishAt: "8:00 AM",
      publishedAt: rec ? rec.publishedAt : null,
      barsTo: rec ? rec.barsTo : null,
      stale: Boolean(rec && rec.stale),
      headline: rec && rec.cues && rec.cues.available ? rec.cues.headline : "",
      group: gp ? { id: gp.id, name: gp.name } : { id: this.pickId, name: this.pickName },
      choices: this.groupChoices(full),
      proven: rec ? rec.proven : null,
      picks: rec
        ? rec.picks.map((/** @type {ListPick | GroupPicksPick} */ p) => ({ rank: p.rank, symbol: p.symbol, sector: p.sector, close: p.close, expRangePct: p.expRangePct, usualRangePct: p.usualRangePct, lean: p.lean, leanProven: Boolean(p.leanProven), ...(p.agree ? { agree: { status: p.agree.status, text: p.agree.text } } : {}), trend: p.trend ? p.trend.state : null, upAbove: p.plan ? p.plan.upAbove : null, downBelow: p.plan ? p.plan.downBelow : null, expOpen: p.expOpen ? p.expOpen.price : null }))
        : [],
      why: rec ? "" : this.lastError || (m && m.available ? `The list for ${session} is prepared in the evening and published at 8:00 AM.` : "Not learned yet: the first evening run needs the NIFTY 500's daily history, which fills itself while Zerodha is connected."),
      record: s.sessions ? { sessions: s.sessions, rangePct: s.rangePct, allRangePct: s.allRangePct, leanCalls: s.leanCalls, leanRightPct: s.leanRightPct, leanAnyPct: s.leanAnyPct } : null,
      note: NOTE,
    };
  }
}

module.exports = { MorningTen, buildUp, basicLevels, betaOf, reasonsOf, VERSION, MODEL, LISTS, INPUTS, PICKS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./longhistory").LongHistory>} LongHistory */
/** @typedef {InstanceType<typeof import("./market/delivery").DeliveryStore>} DeliveryStore */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./widehistory").WideHistory>} WideHistory */
/** @typedef {import("./market/bench").HolmRow} HolmRow */
/** @typedef {import("./market/inplay").RankNowListRow} RankNowListRow */
/** @typedef {import("./market/levelmap").MapNowResistance} MapNowResistance */
/** @typedef {import("./market/levelmap").MapNowSupport} MapNowSupport */
/** @typedef {import("./market/onelist").StatusOfOut} StatusOfOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["record"]>>["model"]>} RecordModel */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} Day */
/** @typedef {{ symbol: string, close?: number, usualRangePct?: number, expRangePct?: number, low68Pct?: number, high68Pct?: number, rangeX?: number, lean: string | null, pUp?: number | null, leanHitPct?: number | null, shapeUsed?: boolean, facts?: Facts, pushesA?: { id: string, name: string, push: number }[], pushesD?: { id: string, name: string, push: number }[], leanStrength?: number, sector?: string, levels?: Levels | null, range?: RangeT | null, zones?: { resistances: Resistance[], supports: Resistance[], measured: boolean } | null, trend?: Trend | null, next?: Next1 | null, delivery?: Deliv | null, oi?: Oi | null, beta?: number, events?: string[], plan?: { upAbove: number, downBelow: number, note: string } | null, reasons?: string[], rank?: number, leanProven?: boolean, leanPays?: boolean, expOpen?: { price: number, gapPct: number, beta: number }, outcome?: Outcome }} Shape */
/** @typedef {{ date: string, open: number, high: number, low: number, prevClose: number, movePct: number, gapPct: number, rangePct: number, rangeX: number, volumeX: number | null, closeAt: number, narrow7: boolean, inside: boolean, breakout: string | null, weekPct: number, monthPct: number, in20: number, above50: boolean, volPct: number }} Facts */
/** @typedef {{ high: number, low: number, close: number, pivot: number, r1: number, s1: number, r2: number, s2: number, high20: number, low20: number }} Levels */
/** @typedef {{ from?: number, fromWhat?: string, high?: { half: number, p68: number, p90: number }, low?: { half: number, p68: number, p90: number }, proven?: boolean, method?: string, available?: boolean, forSession?: string }} RangeT */
/** @typedef {{ price: number, awayPct: number, names: string[], proven: boolean, holdPct: number | null | undefined, mirrorPct: number | null }} Resistance */
/** @typedef {{ state: string, agree: number | null, of: number | null, age: number | null, changePct: number | null, change: string, plain?: boolean }} Trend */
/** @typedef {{ future: string, expiry: string, oi: number, oiPct: number | null, oiWeekPct: number | null, pricePct: number | null, label?: string, note?: string, side?: string, worth?: string }} Oi */
/** @typedef {{ open: number, high: number, low: number, close: number, rangePct: number, ocPct: number, leanRight: boolean | null, inBand: boolean, upBroke: boolean, downBroke: boolean, fillPct?: number }} Outcome */
/** @typedef {{ docs: FileDocs, market?: MarketService | null, daily: LongHistory, wide?: WideHistory | null, universe: () => string[], pickFrom?: (() => string[] | null) | null, pickName?: string, pickId?: string, groups?: (() => GroupDef[] | null) | null, bench?: () => Bench | null, delivery: DeliveryStore | null, events?: (() => Filed | Promise<Filed>) | null, isTradingDay?: (d: string) => boolean, kiteOn?: () => boolean, onChange?: ((name?: string) => unknown) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ id: string, session: string, layer?: string, model?: string, stage: string, preparedAt?: string, trigger?: string, barsTo?: string, stale?: boolean, universe: Universe, proven: { activity?: boolean, direction?: boolean, pays?: boolean }, picks: Shape[], reserves?: Shape[], cues?: CuesOut | ListCues | null, publishedAt?: string | null, outcome?: Outcome2 | null, groups?: GroupListsGroups | ListGroups, details?: GroupListsDetails | ListDetails }} Rec */
/** @typedef {{ stocks?: number, eligible?: number, market?: unknown, pickFrom?: { name: string, members: number, ranked: number } | null }} Universe */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["picks"]>[number] & { outcome?: Outcome | null, agree?: StatusOfOut }} ListPick */
/** @typedef {NonNullable<Awaited<ReturnType<MorningTen["_cues"]>>> & { refreshed?: boolean }} CuesOut */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["cues"]> & { refreshed?: boolean }} ListCues */
/** @typedef {{ scoredAt?: string, picks: number | PickT[], rangePct: number, allRangePct: number, all?: number, inBand?: number, leanCalls: number, leanRight: number, session?: string }} Outcome2 */
/** @typedef {{ symbol: string, lean: string | null, rangePct: number | null, ocPct: number | null, leanRight: boolean | null }} PickT */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<MorningTen["_groupLists"]>>>["groups"]>} GroupListsGroups */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["groups"]>["nifty100"]>} ListGroupsNifty100 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["groups"]>["niftybank"]>} ListGroupsNiftybank */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["groups"]>["niftyit"]>} ListGroupsNiftyit */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["groups"]> & { nifty100?: ListGroupsNifty100, niftybank?: ListGroupsNiftybank, niftyit?: ListGroupsNiftyit }} ListGroups */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<MorningTen["_groupLists"]>>>["details"]>} GroupListsDetails */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["INDUSINDBK"]>} ListDetailsINDUSINDBK */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["ICICIBANK"]>} ListDetailsICICIBANK */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["KOTAKBANK"]>} ListDetailsKOTAKBANK */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S32"]>} ListDetailsS32 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S20"]>} ListDetailsS20 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S38"]>} ListDetailsS38 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S37"]>} ListDetailsS37 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S34"]>} ListDetailsS34 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S35"]>} ListDetailsS35 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S21"]>} ListDetailsS21 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]>["S33"]>} ListDetailsS33 */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["_lists"]>>[number]["details"]> & { INDUSINDBK?: ListDetailsINDUSINDBK, ICICIBANK?: ListDetailsICICIBANK, KOTAKBANK?: ListDetailsKOTAKBANK, S32?: ListDetailsS32, S20?: ListDetailsS20, S38?: ListDetailsS38, S37?: ListDetailsS37, S34?: ListDetailsS34, S35?: ListDetailsS35, S21?: ListDetailsS21, S33?: ListDetailsS33 }} ListDetails */
/** @typedef {{ symbol: string, days: Day[], shapes: Map<string, number[]> | null, lastShape: number[] | null, moves?: Map<string, number> }} Stock */
/** @typedef {NonNullable<Awaited<ReturnType<MorningTen["_load"]>>>} LoadOut */
/** @typedef {{ symbol: string, future: string, token: number, expiry: string, last: number, oi: number }} Shape2 */
/** @typedef {import("./market/callcard").Bench} Bench */
/** @typedef {{ bench: Bench | null, oi: { board: ((string | number)[])[], picks: Map<string, Oi>, at: string } | null, market: Map<string, number>, evs: Filed | null, session: string, leanProven?: boolean, leanPays?: boolean }} DetailArgs */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<MorningTen["_load"]>>>["stocks"]>[number]} LoadStock */
/** @typedef {NonNullable<ReturnType<MorningTen["_lists"]>>[number] & { slim?: boolean }} List */
/** @typedef {{ stocks: number, kept: number, sessions: number, to: string, membership?: string, running?: boolean, job?: null }} Result */
/** @typedef {NonNullable<NonNullable<ReturnType<MorningTen["groupPicks"]>>["picks"]>[number]} GroupPicksPick */
/** @typedef {{ name: string, group: string, members: number, ranked: number, symbols: string[] }} Group */
/** @typedef {{ scored?: number, session?: string, picks?: number, busy?: boolean }} NightResult */
/** @typedef {{ available?: boolean, at?: string, kite?: boolean, headline?: string, lean?: { word: string, agreement: number, firm: boolean } | null, gapPct?: number | null, open?: { label: string, basis: string, expected: number } | null, gift?: boolean, sectors?: { sector: string, bias: string, why: string }[], cautions?: unknown[], markets?: unknown[], reason?: string, refreshed?: boolean, type?: string, items?: Items }} CuesResult */
/** @typedef {{ type: string, additionalProperties: boolean, required: string[], properties: { name: object, value: object, change: object, as_of: object, read: object } }} Items */
/** @typedef {{ sessions: number, note: string, from?: string, to?: string, rangePct?: number, allRangePct?: number | null, wider?: number, compared?: number, inBandPct?: number | null, leanCalls?: number, leanRightPct?: number | null, leanAnyPct?: number | null, days?: Outcome2[] }} SummaryResult */
/** @typedef {{ direction: string | null, probability: number | null, proven: boolean, layer: string }} Next1 the call card's read of the next day */
/** @typedef {{ pct: number | null, avgPct: number | null | undefined, vsAvg: number | null | undefined, asOf: string | undefined, reading: string | null }} Deliv */
/** @typedef {{ id: string, name: string, group: string, symbols: string[], oneSector?: boolean }} GroupDef one stock group (market/groups.js) */
/** @typedef {Parameters<typeof eventsOn>[0]} Filed the calendar eventsOn reads */
/** @typedef {InstanceType<typeof import("./members").Members>} Members */
