"use strict";
// Was the pre-market lean right? (30 December 2026)
//
// Every morning market/premarket.js reads GIFT Nifty, the US, Asia, the rupee, crude and the news, and says which way the day leans.
// The day's list, the plan for the next session and the exit coach all took that lean into account, and nothing ever checked it.
//
//   KEEP     the lean as it stood between 9:00 and 9:14 AM on a trading day, before the first trade; written once and never changed
//   CHECK    from 3:40 PM: did the NIFTY 50 close above or below its own OPEN? The gap is not the lean's to claim: whoever acts on the
//            lean buys or sells after the open
//   USE      a lean carries weight elsewhere only once it is proven: right on more days than chance explains
//
// It reads the market. It never trades. Its look runs on the price alerts' timer (alertWatch.beside).

const IST = 5.5 * 3600 * 1000;
const today = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minutesNow = (/** @type {number} */ ms) => Math.floor(((ms + IST) % 86400000) / 60000);
const DOC = "market/world-lean.json";
const KEEP = 250; // sessions
const NEED = { days: 30, z: 3 }; // proven: this many days with a lean, and this far above one in two: the desk's one bar (market/standing.js). Looked at every day, 1.64 let a coin pass one time in four (1 Jan 2027)
const LEAN = 10; // a score under this names no side
const FROM = 9 * 60;
const TO = 9 * 60 + 14;
const CHECK = 15 * 60 + 40;

const { num, r2 } = require("./figures");

/** The count over the kept days. @param days - [{ date, score, dayPct }] */
function recordOf(/** @type {Day[]} */ days) {
  const led = days.filter((d) => Math.abs(d.score) >= LEAN && num(d.dayPct));
  const right = led.filter((d) => d.dayPct !== 0 && d.score > 0 === Number(d.dayPct) > 0).length;
  const n = led.length;
  const z = n ? (right - n / 2) / Math.sqrt(n / 4) : 0;
  const proven = n >= NEED.days && z >= NEED.z;
  const text = !n
    ? "This lean has not been checked against a single day yet: it carries no weight."
    : `On ${n} day${n === 1 ? "" : "s"} with a lean the NIFTY closed on its side of the open ${right} time${right === 1 ? "" : "s"}${proven ? "" : n < NEED.days ? ` (${NEED.days} days are needed to judge it): it carries no weight yet` : ": not clear of chance, so it carries no weight"}.`;
  return { days: days.length, n, right, pct: n ? Math.round((right / n) * 100) : null, z: r2(z), proven, text };
}

class WorldLean {
  /**
   * @param forecast () => the NSE forecast from the world (MarketService.marketForecast)
   * @param daily    (id) => an index's daily candles (MarketService.indexDaily)
   */
  constructor(/** @type {ConstructorArgs} */ { forecast, daily, docs, isTradingDay = () => true, now = () => Date.now(), log = console }) {
    this.forecast = forecast;
    this.daily = daily;
    this.docs = docs;
    this.isTradingDay = isTradingDay;
    this.now = now;
    this.log = log;
    this._tryAt = 0;
    this._rec = null;
  }

  /** @returns {Day2[]} */
  _days() {
    const d = this.docs.read(DOC, null);
    return d && Array.isArray(d.days) ? d.days : [];
  }
  _save(/** @type {Day2[]} */ days) {
    this.docs.write(DOC, { days: days.slice(-KEEP) });
    this._rec = null;
  }

  /** How the lean has done: { days, n, right, pct, z, proven, text }. */
  record() {
    if (!this._rec) this._rec = recordOf(this._days());
    return this._rec;
  }

  /** One look, every quarter of a minute: it does something once in the morning and once after the close. */
  async look() {
    const now = this.now();
    const date = today(now);
    const min = minutesNow(now);
    const days = this._days();
    const morning = min >= FROM && min <= TO && this.isTradingDay(date) && !days.some((/** @type {Day} */ d) => d.date === date);
    const evening = !morning && (min >= CHECK || min < FROM) && days.some((/** @type {Day} */ d) => !num(d.dayPct) && (d.date < date || min >= CHECK));
    if ((!morning && !evening) || now - this._tryAt < (morning ? 60000 : 20 * 60000)) return;
    this._tryAt = now;
    try {
      if (morning) {
        const f = await this.forecast();
        if (f && f.available && f.lean && num(f.lean.score)) this._save([...this._days(), { date, at: new Date(now).toISOString(), score: f.lean.score, agreement: f.lean.agreement ?? null, gapPct: f.open ? r2(f.open.gapPct) : null }]);
        return;
      }
      const by = new Map(((await this.daily("NIFTY", { fromMs: now - 20 * 86400000 })) || []).map((/** @type {DayBar} */ c) => [String(c.t).slice(0, 10), c]));
      let changed = false;
      const next = this._days().map((/** @type {Day} */ d) => {
        const c = by.get(d.date);
        if (num(d.dayPct) || !c || !(c.o > 0) || (d.date === date && min < CHECK)) return d;
        changed = true;
        return { ...d, dayPct: r2(((c.c - c.o) / c.o) * 100) };
      });
      if (changed) this._save(next);
    } catch (err) {
      this.log.error(`[world-lean] ${err.message}`);
    }
  }
}

module.exports = { WorldLean, recordOf, DOC, NEED, LEAN };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {Day2} Day */
/** @typedef {{ forecast: () => Forecast | null | Promise<Forecast | null>, daily: (id: string, o: { fromMs: number }) => DayBar[] | null | Promise<DayBar[] | null>, docs: FileDocs, isTradingDay?: (d: string) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ date: string, at: string, score: number, agreement: number | null, gapPct: number | null, dayPct?: number | null }} Day2 */
/** @typedef {{ available?: boolean, lean?: { score: number, agreement?: number | null } | null, open?: { gapPct: number } | null }} Forecast what of the market forecast is read here */
