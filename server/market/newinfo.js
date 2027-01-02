"use strict";
// Information the price bars do not hold (2 January 2027) — docs/architecture/82-new-information.md.
//
// Measured on the stored years, everything this desk reads from price bars is worth nothing before charges. So here other facts are tried:
// those the exchange publishes every evening about each stock and that no bar shows.
//
//   FUTURES    how much open interest was added or closed, with and against the day's move; what the future costs above the share
//   OPTIONS    puts against calls held and traded, the money in options against the money in the share, what the options expect of the
//              next days, and whether calls or puts are the dearer side
//   DELIVERY   how much of the day's trade was taken home, and how large the average trade was
//
//   KNOWN      every figure is of the session BEFORE the one that is traded. Nothing of the day itself is read here
//   TRIED      each figure by itself (the three highest against the three lowest, entered at 9:20 and at 10:15, out at the square-off),
//              and all of them together as further figures of the learned ranking (market/dayrank.js)
//   HONEST     which way a figure points is read from the older half and traded on the newer one; the best of all of them has to beat what
//              the luckiest of as many coin tosses would show. The ranking is walk-forward as before, and set against itself without them
//
// Pure: no clock, no network, no record, no order.

const DR = require("./dayrank");
const { rng } = require("./boost");
const { num, z3: r3 } = require("../figures");

const RULE = {
  version: 1,
  entries: [560, 615], // 9:20 and 10:15 AM
  side: 3, // stocks bought, and as many sold short
  minStocks: 40, // that carry the figure on a day
  usual: 20, // sessions of a stock's own usual
  minUsual: 10,
  jump: 0.7, // a log change beyond this is a split, a new lot or a broken row
  minDays: 250, // before anything is judged
  minT: 3,
  sure: 0.2, // the ranking trades only when it expects this much of each side, %: the costs and a little more
  flips: 400,
};
const NAMES = ["futures build-up", "futures build-up, 5 days", "build-up×move", "futures premium", "futures activity", "puts to calls", "puts to calls, change", "calls traded against puts", "option activity", "expected move", "calls dearer than puts", "delivery", "delivery×move", "trade size"];
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const tOf = (/** @type {number[]} */ a) => {
  const m = Number(mean(a));
  const sd = a.length > 1 ? Math.sqrt(a.reduce((q, x) => q + (x - m) ** 2, 0) / (a.length - 1)) : 0;
  return sd > 1e-9 ? (m / sd) * Math.sqrt(a.length) : null;
};

/* ------------------------------------------------------------------------------------------- NSE's futures and options file of a day */

/** @type {Record<string, string>} */ const MONTHS = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };
/** "25-Jan-2023" or "2023-01-25" → "2023-01-25", or "" */
function dayOf(/** @type {string} */ s) {
  const x = String(s || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return x;
  const m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(x);
  return m && MONTHS[m[2].toUpperCase()] ? `${m[3]}-${MONTHS[m[2].toUpperCase()]}-${m[1].padStart(2, "0")}` : "";
}
// the same file under its two layouts: the one used until July 2024, and today's
const OLD = { kind: "INSTRUMENT", symbol: "SYMBOL", expiry: "EXPIRY_DT", strike: "STRIKE_PR", type: "OPTION_TYP", close: "CLOSE", value: "VAL_INLAKH", oi: "OPEN_INT", date: "TIMESTAMP", fut: "FUTSTK", opt: "OPTSTK", lakh: 1 };
const NEW = { kind: "FININSTRMTP", symbol: "TCKRSYMB", expiry: "XPRYDT", strike: "STRKPRIC", type: "OPTNTP", close: "CLSPRIC", value: "TTLTRFVAL", oi: "OPNINTRST", date: "TRADDT", fut: "STF", opt: "STO", lakh: 1e5 };

/**
 * The file's text → { date, rows: { SYMBOL: [futures OI of all months, near future's close, futures ₹ lakh, call OI, put OI, calls ₹ lakh,
 * puts ₹ lakh, how much dearer the call is than the put at the money %, the two together %] } }. Throws when the text is not that file.
 */
function parseFo(/** @type {string} */ text) {
  const lines = String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const head = (lines[0] || "").split(",").map((s) => s.trim().toUpperCase());
  const L = head.includes(NEW.kind) ? NEW : OLD;
  const at = Object.fromEntries(/** @type {const} */ (["kind", "symbol", "expiry", "strike", "type", "close", "value", "oi", "date"]).map((k) => [k, head.indexOf(L[k])]));
  if (Object.values(at).some((i) => i < 0)) throw new Error("That is not NSE's futures and options file (its columns are missing).");
  let date = "";
  /** @type {Map<string, { fut: { e: string, c: number, v: number, oi: number }[], opt: { e: string, k: number, call: boolean, c: number, v: number, oi: number }[] }>} */ const by = new Map();
  for (let i = 1; i < lines.length; i += 1) {
    const x = lines[i].split(",");
    const kind = String(x[at.kind] || "").trim();
    if (kind !== L.fut && kind !== L.opt) continue;
    if (!date) date = dayOf(x[at.date]);
    const e = dayOf(x[at.expiry]);
    const c = Number(x[at.close]);
    const v = Number(x[at.value]) / L.lakh;
    const oi = Number(x[at.oi]);
    if (!e || ![c, v, oi].every(Number.isFinite)) continue;
    const s = String(x[at.symbol] || "").trim().toUpperCase();
    const b = by.get(s) || { fut: [], opt: [] };
    by.set(s, b);
    if (kind === L.fut) b.fut.push({ e, c, v, oi });
    else b.opt.push({ e, k: Number(x[at.strike]), call: String(x[at.type]).trim().toUpperCase() === "CE", c, v, oi });
  }
  /** @type {Record<string, (number | null)[]>} */ const rows = {};
  const far = date ? new Date(Date.parse(`${date}T00:00:00Z`) + 5 * 86400000).toISOString().slice(0, 10) : "";
  for (const [s, b] of by) {
    const fut = b.fut.filter((f) => f.c > 0).sort((p, q) => (p.e < q.e ? -1 : 1));
    if (!fut.length) continue;
    const sum = (/** @type {{ [k: string]: any }[]} */ a, /** @type {string} */ k) => a.reduce((t, z) => t + z[k], 0);
    const calls = b.opt.filter((o) => o.call);
    const puts = b.opt.filter((o) => !o.call);
    /** @type {number | null} */ let dearer = null;
    /** @type {number | null} */ let both = null;
    const f = fut.find((z) => z.e >= far); // a month with five days left at least
    if (f) {
      const put = new Map(puts.filter((o) => o.e === f.e && o.v > 0 && o.c > 0).map((o) => [o.k, o.c]));
      const near = calls.filter((o) => o.e === f.e && o.v > 0 && o.c > 0 && put.has(o.k)).sort((p, q) => Math.abs(p.k - f.c) - Math.abs(q.k - f.c))[0];
      if (near && Math.abs(near.k / f.c - 1) < 0.05) {
        const p = Number(put.get(near.k));
        dearer = Number((((near.c - p + near.k - f.c) / f.c) * 100).toFixed(4));
        both = Number((((near.c + p) / f.c) * 100).toFixed(4));
      }
    }
    rows[s] = [sum(b.fut, "oi"), fut[0].c, Math.round(sum(b.fut, "v")), sum(calls, "oi"), sum(puts, "oi"), Math.round(sum(calls, "v")), Math.round(sum(puts, "v")), dearer, both];
  }
  if (!date || !Object.keys(rows).length) throw new Error("NSE's futures and options file had no stock rows.");
  return { date, rows };
}

/* ------------------------------------------------------------------------------------------- what was known the evening before */

const ln = (/** @type {number | null | undefined} */ a, /** @type {number | null | undefined} */ b) => (Number(a) > 0 && Number(b) > 0 ? Math.log(Number(a) / Number(b)) : null);
const calm = (/** @type {number | null} */ x) => (num(x) && Math.abs(x) <= RULE.jump ? x : null);

/**
 * Every stock's figures at the end of each session.
 * @param days - [{ date, cash: { SYM: [delivery %, volume, turnover ₹ lakh, trades, close] }, fo: { SYM: row of parseFo } }] oldest first
 * @param next date → the session after it   Returned by the session they are FOR: { SYM: { name: figure or null } }
 * @returns {Map<string, Record<string, Record<string, number | null>>>}
 */
function knownBefore(/** @type {Day[]} */ days, /** @type {(date: string) => string | null | undefined} */ next) {
  /** @type {Map<string, Record<string, Record<string, number | null>>>} */ const out = new Map();
  /** @type {Map<string, (Seen | null)[]>} */ const by = new Map();
  days.forEach((d, i) => {
    const linked = i > 0 && next(days[i - 1].date) === d.date; // a day that is missing between the two would be read as one day's change
    const target = next(d.date);
    /** @type {Record<string, Record<string, number | null>>} */ const at = {};
    for (const s of new Set([...Object.keys(d.cash || {}), ...Object.keys(d.fo || {})])) {
      const c = (d.cash || {})[s] || [];
      const f = (d.fo || {})[s] || [];
      const money = c[2];
      const opt = num(f[5]) && num(f[6]) ? f[5] + f[6] : null;
      /** @type {Seen} */ const now = { close: c[4] ?? null, oi: f[0] ?? null, pc: ln(f[4], f[3]), use: { deliv: ln(c[0], 1), size: ln(money, c[3]), fut: ln(f[2], money), opt: ln(opt, money), side: ln(f[5], f[6]), both: ln(f[8], 1), dear: f[7] ?? null } };
      const h = by.get(s) || [];
      by.set(s, h);
      while (h.length < i) h.push(null);
      const p1 = linked ? h[i - 1] : null;
      const p5 = i >= 5 ? h[i - 5] : null;
      const past = h.slice(-RULE.usual);
      const beside = (/** @type {keyof Seen["use"]} */ k) => {
        const was = past.map((z) => (z ? z.use[k] : null)).filter(num);
        const x = now.use[k];
        return num(x) && was.length >= RULE.minUsual ? x - Number(mean(was)) : null;
      };
      const move = p1 ? calm(ln(now.close, p1.close)) : null;
      const built = p1 && num(move) ? calm(ln(now.oi, p1.oi)) : null;
      const deliv = beside("deliv");
      const times = (/** @type {number | null} */ a, /** @type {number | null} */ b) => (num(a) && num(b) ? a * b : null);
      at[s] = {
        "futures build-up": built,
        "futures build-up, 5 days": p5 ? calm(ln(now.oi, p5.oi)) : null,
        "build-up×move": times(built, move),
        "futures premium": calm(ln(f[1], now.close)),
        "futures activity": beside("fut"),
        "puts to calls": now.pc,
        "puts to calls, change": p5 && num(now.pc) && num(p5.pc) ? now.pc - p5.pc : null,
        "calls traded against puts": beside("side"),
        "option activity": beside("opt"),
        "expected move": beside("both"),
        "calls dearer than puts": beside("dear"),
        delivery: deliv,
        "delivery×move": times(deliv, move),
        "trade size": beside("size"),
      };
      h.push(now);
    }
    if (target) out.set(target, at);
  });
  return out;
}

/* ------------------------------------------------------------------------------------------- each figure by itself */

/**
 * One day, one entry time: the figure's three highest against its three lowest, both ways round.
 * @param rows - [{ y: move to the way out in usual ranges, up, down, more }]   Returns [ic, net high bought, net low bought, gross high bought, gross low bought] or null
 */
function oneDay(/** @type {Row[]} */ rows, /** @type {string} */ name) {
  const has = rows.filter((r) => r.more && num(r.more[name]) && r.up && r.down);
  if (has.length < RULE.minStocks) return null;
  const v = (/** @type {Row} */ r) => Number(/** @type {Record<string, number | null>} */ (r.more)[name]);
  const s = [...has].sort((a, b) => v(a) - v(b) || (a.symbol < b.symbol ? -1 : 1));
  const lo = s.slice(0, RULE.side);
  const hi = s.slice(-RULE.side);
  const of = (/** @type {Row[]} */ buy, /** @type {Row[]} */ sell, /** @type {"net" | "gross" | "stress"} */ k) => Number(mean([...buy.map((r) => /** @type {Leg} */ (r.up)[k]), ...sell.map((r) => /** @type {Leg} */ (r.down)[k])]));
  return { ic: DR.agree(has.map(v), has.map((r) => r.y)), hi: { net: of(hi, lo, "net"), gross: of(hi, lo, "gross"), stress: of(hi, lo, "stress") }, lo: { net: of(lo, hi, "net"), gross: of(lo, hi, "gross"), stress: of(lo, hi, "stress") } };
}

/**
 * Every figure at every entry time. @param rows - entry → date → rows of that day
 * Returns { tried, luck95, rows: [{ name, at, way, days, ic, icT, gross, net, stress, t, late, pass }], series } — gross to pass: of the newer half alone
 */
function alone(/** @type {Map<string, Row[]>[]} */ rows) {
  /** @type {AloneRow[]} */ const out = [];
  /** @type {{ date: string, net: number }[][]} */ const newer = [];
  rows.forEach((by, q) => {
    const dates = [...by.keys()].sort();
    for (const name of NAMES) {
      const days = [];
      for (const date of dates) {
        const d = oneDay(/** @type {Row[]} */ (by.get(date)), name);
        if (d) days.push({ date, ...d });
      }
      if (days.length < RULE.minDays) {
        out.push({ name, at: RULE.entries[q], way: null, days: days.length, ic: null, icT: null, gross: null, net: null, stress: null, t: null, late: null, pass: false });
        newer.push([]);
        continue;
      }
      const cut = Math.floor(days.length / 2);
      const way = Number(mean(days.slice(0, cut).map((d) => d.ic))) >= 0 ? "hi" : "lo";
      const test = days.slice(cut);
      const net = test.map((d) => d[way].net);
      const ics = days.map((d) => d.ic);
      out.push({ name, at: RULE.entries[q], way, days: test.length, ic: r3(mean(ics)), icT: r3(tOf(ics)), gross: r3(mean(test.map((d) => d[way].gross))), net: r3(mean(net)), stress: r3(mean(test.map((d) => d[way].stress))), t: r3(tOf(net)), late: r3(mean(net.slice(-Math.floor(net.length / 3)))), pass: false });
      newer.push(test.map((d) => ({ date: d.date, net: d[way].net })));
    }
  });
  const luck95 = luckOf(newer);
  for (const r of out) r.pass = num(r.t) && num(luck95) && r.t >= Math.max(RULE.minT, luck95) && Number(r.net) > 0 && Number(r.stress) > 0 && Number(r.late) > 0;
  return { tried: out.length, luck95, rows: out };
}

/** One figure traded one way, day by day, as the paper record keeps it (market/proof.js). */
function formDays(/** @type {Map<string, Row[]>} */ by, /** @type {string} */ name, /** @type {string} */ way) {
  /** @type {{ date: string, n: number, R: number | null, stress: number | null, gross: number | null, net: number | null }[]} */ const out = [];
  for (const date of [...by.keys()].sort()) {
    const rows = /** @type {Row[]} */ (by.get(date));
    const d = oneDay(rows, name);
    if (!d) continue;
    const x = d[/** @type {"hi" | "lo"} */ (way)];
    const stop = Number(mean(rows.map((r) => r.stop || 1))); // the day's usual stop: what one R is
    out.push({ date, n: RULE.side * 2, R: r3(x.net / stop), stress: r3(x.stress / stop), gross: r3(x.gross), net: r3(x.net) });
  }
  return out;
}

/** What the best t of as many worthless figures reaches one time in twenty: each day's results turned round by a coin, the same coin for all of them. */
function luckOf(/** @type {{ date: string, net: number }[][]} */ series) {
  const full = series.filter((s) => s.length);
  if (!full.length) return null;
  const dates = [...new Set(full.flatMap((s) => s.map((d) => d.date)))].sort();
  const place = new Map(dates.map((d, i) => [d, i]));
  const flat = full.map((s) => {
    const m = Number(mean(s.map((d) => d.net)));
    return s.map((d) => [Number(place.get(d.date)), d.net - m]);
  });
  const next = rng(20270102);
  const best = [];
  for (let k = 0; k < RULE.flips; k += 1) {
    const coin = dates.map(() => (next() < 0.5 ? -1 : 1));
    best.push(Math.max(...flat.map((s) => tOf(s.map(([i, x]) => coin[i] * x)) || 0)));
  }
  best.sort((a, b) => a - b);
  return r3(best[Math.floor(best.length * 0.95)]);
}

/* ------------------------------------------------------------------------------------------- the ranking with and without them */

/** Two records of the same days set beside each other: what the second adds. */
function gainOf(/** @type {RankDay[]} */ base, /** @type {RankDay[]} */ more) {
  const was = new Map(base.map((d) => [d.date, d]));
  const both = more.filter((d) => was.has(d.date));
  const diff = (/** @type {"ic" | "net"} */ k) => both.map((d) => Number(d[k]) - Number(/** @type {RankDay} */ (was.get(d.date))[k]));
  return { days: both.length, ic: r3(mean(diff("ic"))), icT: r3(tOf(diff("ic"))), net: r3(mean(diff("net"))), netT: r3(tOf(diff("net"))) };
}
/** The days on which the ranking expected enough to pay for the trade. */
const sureOf = (/** @type {RankDay[]} */ days) => days.filter((d) => Number(d.edge) >= RULE.sure);
/** Did it pay, by the one rule every candidate has to meet? */
const pays = (/** @type {ReturnType<typeof DR.sum>} */ p) => DR.passed(p) && Number(p.t) >= RULE.minT;

module.exports = { RULE, NAMES, parseFo, knownBefore, oneDay, alone, formDays, luckOf, gainOf, sureOf, pays };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ date: string, cash?: Record<string, (number | null)[]> | null, fo?: Record<string, (number | null)[]> | null }} Day */
/** @typedef {{ close: number | null, oi: number | null, pc: number | null, use: Record<"deliv" | "size" | "fut" | "opt" | "side" | "both" | "dear", number | null> }} Seen */
/** @typedef {import("./dayrank").Leg} Leg */
/** @typedef {{ symbol: string, y: number, stop?: number, up: Leg | null, down: Leg | null, more?: Record<string, number | null> | null }} Row */
/** @typedef {{ name: string, at: number, way: string | null, days: number, ic: number | null, icT: number | null, gross: number | null, net: number | null, stress: number | null, t: number | null, late: number | null, pass: boolean }} AloneRow */
/** @typedef {NonNullable<ReturnType<typeof DR.dayOf>>} RankDay */
