"use strict";
// Do the futures' open interest labels mean anything? (28 December 2026) — docs/architecture/43-open-interest-measured.md
//
// "Long build-up" (price up, open interest up), "short build-up", "short covering" and "long unwinding" are in every trader's book,
// and this desk showed them and gave them points on the book's word. Here they are measured on the stocks' own futures:
//
//   NEXT DAY   yesterday's label → the next session, open to close                     (years of daily candles from Kite)
//   TODAY      the label at 11:15 against last evening → the price from there to 3:15   (5-minute candles of the live contract)
//
// Always against the middle stock of the same moment, so a rising market proves nothing. Stocks of one day move together: the
// day is what is counted. A label MEANS something only when the days it was seen on lean its way by three times their error,
// and the newest third agrees. The days around an expiry are left out: positions rolling to the next month fake a build-up.
//
// Pure: no clock, no network, no record, no order.

const { buildup } = require("./options");

const RULE = { oiPct: 2, minStocks: 40, minDays: 60, t: 3, newest: 0.33, roll: 0.35, before: 3, cost: 0.12 };
/** @type {Record<string, number>} */ const KINDS = { "long build-up": 1, "short covering": 1, "long unwinding": -1, "short build-up": -1 };
const IST = 5.5 * 3600000;
const { num, z3: r3 } = require("../figures");
const median = (/** @type {number[]} */ a) => {
  const s = [...a].sort((x, z) => x - z);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
/** The label, with the desk's own limits: under 2% the open interest "hardly changed". */
const kindOf = (/** @type {number} */ pricePct, /** @type {number} */ oiPct) => (num(pricePct) && num(oiPct) && Math.abs(oiPct) >= RULE.oiPct ? buildup(pricePct, oiPct) : null);

/** One moment's stocks [{ kind, fwd }] → { kind: [stocks, their average move beyond the middle stock's, %] }, or null when too few. */
function momentOf(/** @type {({ kind: string | null, fwd: number | null })[]} */ list) {
  const all = list.filter((x) => num(x.fwd) && Math.abs(x.fwd) < 25);
  if (all.length < RULE.minStocks) return null;
  const mid = median(/** @type {number[]} */ (all.map((x) => x.fwd)));
  /** @type {Record<string, number[]>} */ const out = {};
  for (const x of all) {
    if (!x.kind) continue;
    const a = out[x.kind] || (out[x.kind] = [0, 0]);
    a[0] += 1;
    a[1] += /** @type {number} */ (x.fwd) - /** @type {number} */ (mid);
  }
  for (const k of Object.keys(out)) out[k][1] = r3(out[k][1] / out[k][0]);
  return out;
}

/** The dates to leave out: the first session of a new front contract, and the sessions before it. @param chg date → median ln(OI change) */
function rollDates(/** @type {string[]} */ dates, /** @type {Map<string, number | null>} */ chg) {
  /** @type {Set<string>} */ const bad = new Set();
  dates.forEach((d, i) => {
    if (Math.abs(chg.get(d) || 0) < RULE.roll) return;
    for (let j = Math.max(0, i - RULE.before); j <= i; j += 1) bad.add(dates[j]);
  });
  return bad;
}

/** Daily candles with OI of every future, front months joined. @param stocks - { symbol: [{ t: "YYYY-MM-DD", o, c, oi }] } Returns { date the label was seen: momentOf } */
function nextDay(/** @type {Record<string, StockRow[]>} */ stocks) {
  /** @type {Map<string, { pricePct: number, oiPct: number, fwd: number | null }[]>} */ const by = new Map(); // date → [{ pricePct, oiPct, fwd }]
  /** @type {Set<string>} */ const all = new Set();
  for (const list of Object.values(stocks)) for (const b of list) all.add(/** @type {string} */ (b.t));
  const dates = [...all].sort();
  const after = new Map(dates.map((d, i) => [d, dates[i + 1]]));
  for (const list of Object.values(stocks))
    for (let i = 1; i < list.length; i += 1) {
      const [p, a, n] = [list[i - 1], list[i], list[i + 1]];
      if (after.get(/** @type {string} */ (p.t)) !== a.t || !(p.oi > 0) || !(a.oi > 0) || !(p.c > 0)) continue;
      const fwd = n && after.get(/** @type {string} */ (a.t)) === n.t && n.o > 0 ? (n.c / n.o - 1) * 100 : null;
      /** @type {{ pricePct: number, oiPct: number, fwd: number | null }[]} */ (by.get(/** @type {string} */ (a.t)) || by.set(/** @type {string} */ (a.t), []).get(/** @type {string} */ (a.t))).push({ pricePct: (a.c / p.c - 1) * 100, oiPct: (a.oi / p.oi - 1) * 100, fwd });
    }
  const chg = new Map([...by].filter(([, l]) => l.length >= RULE.minStocks).map(([d, l]) => [d, median(l.map((x) => Math.log(1 + x.oiPct / 100)))]));
  const bad = rollDates(dates, chg);
  /** @type {Record<string, MomentOfOut>} */ const out = {};
  for (const [d, l] of by) {
    const m = bad.has(d) ? null : momentOf(l.map((x) => ({ kind: kindOf(x.pricePct, x.oiPct), fwd: x.fwd })));
    if (m) out[d] = m;
  }
  return out;
}

/**
 * 5-minute candles with OI of the live contract. @param stocks - { symbol: [{ t: ms, o, c, oi }] }   @param expiry "YYYY-MM-DD"
 * Returns { date: momentOf } for the sessions this contract was the front one and not about to expire
 */
function sameDay(/** @type {Record<string, StockRow[]>} */ stocks, /** @type {string} */ expiry, /** @type {{ at?: number, out?: number }} */ { at = 675, out = 915 } = {}) {
  const day = 86400000;
  const e = Date.parse(`${expiry}T00:00:00Z`);
  /** @type {Map<string, ({ kind: string | null, fwd: number })[]>} */ const by = new Map();
  for (const list of Object.values(stocks)) {
    /** @type {StockRow | null} */ let last = /** @type {StockRow | null} */ (null); // the session before: its last candle
    /** @type {Cur | null} */ let cur = null;
    const done = () => {
      if (!cur) return;
      const n = Date.parse(`${cur.date}T00:00:00Z`);
      if (last && cur.now && cur.end && last.oi > 0 && cur.now.oi > 0 && e - n <= 27 * day && e - n >= 5 * day)
        /** @type {{ kind: string | null, fwd: number }[]} */ (by.get(cur.date) || by.set(cur.date, []).get(cur.date)).push({ kind: kindOf((cur.now.c / last.c - 1) * 100, (cur.now.oi / last.oi - 1) * 100), fwd: (cur.end.o / cur.now.c - 1) * 100 });
      last = cur.last;
    };
    for (const b of list) {
      const d = new Date(/** @type {number} */ (b.t) + IST);
      const date = d.toISOString().slice(0, 10);
      const m = d.getUTCHours() * 60 + d.getUTCMinutes();
      if (!cur || cur.date !== date) {
        done();
        cur = { date, now: null, end: null, last: null };
      }
      if (m === at - 5) cur.now = b; // the candle that closes at 11:15
      if (m === out) cur.end = b;
      cur.last = b;
    }
    done();
  }
  /** @type {Record<string, MomentOfOut>} */ const res = {};
  for (const [d, l] of by) {
    const m = momentOf(l);
    if (m) res[d] = m;
  }
  return res;
}

/** Day averages → what each label was worth. Returns { days, from, to, kinds: { [kind]: { days, stocks, movePct (its own way), right, t, newestPct, verdict, text } } } */
function judge(/** @type {Record<string, Record<string, number[]>>} */ days, /** @type {string} */ what = "the next day") {
  const dates = Object.keys(days).sort();
  const cut = dates[Math.floor(dates.length * (1 - RULE.newest))];
  /** @type {Record<string, Kind>} */ const kinds = {};
  for (const [kind, sign] of Object.entries(KINDS)) {
    const x = dates.filter((d) => days[d][kind]).map((d) => ({ d, n: days[d][kind][0], v: days[d][kind][1] * sign }));
    const n = x.length;
    const m = n ? x.reduce((a, z) => a + z.v, 0) / n : null;
    const sd = n > 1 ? Math.sqrt(x.reduce((a, z) => a + (z.v - Number(m)) ** 2, 0) / (n - 1)) : 0;
    const t = sd > 1e-9 ? (Number(m) / sd) * Math.sqrt(n) : null;
    const late = x.filter((z) => z.d >= cut);
    const newest = late.length ? late.reduce((a, z) => a + z.v, 0) / late.length : null;
    const verdict = n < RULE.minDays || t === null ? "unknown" : t >= RULE.t && Number(newest) > 0 ? "works" : t <= -RULE.t && Number(newest) < 0 ? "opposite" : "luck";
    const way = sign > 0 ? "up" : "down";
    const seen = `Measured on ${n} days: after ${kind} the stock moved ${Math.abs(m || 0).toFixed(2)}% ${Number(m) >= 0 ? way : way === "up" ? "down" : "up"} against the others ${what}`;
    const text =
      verdict === "unknown" ? `What ${kind} is worth here is not measured yet (${n} of ${RULE.minDays} days).` : verdict === "works" ? `${seen}: a real lean${Number(m) < RULE.cost ? ", but smaller than the cost of a trade" : ""}.` : verdict === "opposite" ? `${seen}: the opposite of what the books say.` : `${seen}: no more than chance.`;
    kinds[kind] = { days: n, stocks: x.reduce((a, z) => a + z.n, 0), movePct: r3(m), right: n ? Math.round((x.filter((z) => z.v > 0).length / n) * 100) : null, t: r3(t), newestPct: r3(newest), verdict, text };
  }
  return { days: dates.length, from: dates[0] || null, to: dates[dates.length - 1] || null, kinds };
}

module.exports = { RULE, KINDS, kindOf, momentOf, nextDay, sameDay, judge };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ t: string | number, o: number, c: number, oi: number }} StockRow */
/** @typedef {NonNullable<ReturnType<typeof momentOf>>} MomentOfOut */
/** @typedef {{ date: string, now: StockRow | null, end: StockRow | null, last: StockRow | null }} Cur */
/** @typedef {{ days: number, stocks: number, movePct: number | null, right: number | null, t: number | null, newestPct: number | null, verdict: string, text: string }} Kind */
