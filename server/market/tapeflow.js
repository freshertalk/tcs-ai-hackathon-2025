"use strict";
// The recorded tape: what the market recorder (server/recorder.js) keeps for every stock, minute by minute, and what can
// be learned from it. Pure arithmetic: no network, no clock, no database.
//
//   A DAY     one session of one-minute readings, 9:15 to 15:30 (376 of them), for every stock recorded:
//               p   last price                 v   the day's volume so far        a   the day's average price (VWAP)
//               b   quantity waiting to buy    s   quantity waiting to sell       (the whole order book, both sides)
//               fp  the near-month future      fv  its volume                     oi  its open interest (contracts)
//             and, since 30 Dec 2026, from the five best bids and offers (columns a day recorded before it does not have):
//               sp  the spread                 i1  best bid against best offer    i5  the same over five levels, −1 to 1
//               wm  the middle price weighted by the quantity on both sides, against the plain middle (above it: buyers lean)
//             A reading that was missed is null; nothing is invented or filled in. `sec` is the second of the minute each reading
//             came back in, `extra` a few readings of the pre-open and of the closing auction.
//   WHY       the 15-minute forecaster learns from a year of 5-minute price bars. Bars do not say who is waiting to buy
//             and to sell, nor what the futures' open interest is doing, and no archive of those exists: they can only be
//             learned from once they have been recorded. This is where they are recorded.
//   WHAT IS LEARNED
//             For every 5-minute bar of a recorded session the forecaster's own call is made first; what it MISSED
//             (outcome − call, in the stock's own units) is then set against the order book and open interest at that
//             minute. If those readings explain some of the miss — on sessions the weights had not seen — they earn a
//             place in the live forecast as a correction. If they do not, they stay out and the screen says so.
//
// The thirteen readings (each kept in a small, clipped range so one wild minute cannot dominate):
//   imb      (buy − sell) ÷ (buy + sell) quantity waiting, now: +1 all buyers, −1 all sellers
//   dImb     its change over five minutes
//   imbAvg   its average over fifteen minutes
//   imbRel   against the whole market's at that minute (is this stock bid more than the rest?)
//   mktImb   the market's own
//   oi15     the future's open interest: % change over fifteen minutes
//   oiDay    its % change since the first reading of the day (÷3)
//   build    open interest RISING, signed by the 15-minute price move: + long build-up, − short build-up
//   cover    open interest FALLING, signed by the price move: + short covering, − long unwinding
//   basis    the change in the future's premium over the stock in fifteen minutes (in steps of 0.05%)
// and, since 31 Dec 2026, three from the five best bids and offers (0 on a day recorded before 30 Dec, which has no such columns):
//   top      the best bid's quantity against the best offer's, −1 to 1
//   five     the same over the five best prices on each side
//   lean     the middle price weighted by the quantity on both sides, against the plain middle (in steps of 2 basis points)
// They were recorded from 30 Dec and read by nothing. The whole book (`imb`) counts every order however far from the price; these
// three are the orders that can trade next. They are judged by the same test as the rest: out of sample, or not used.

const zlib = require("zlib");
const { sessionFor } = require("./session");

const IST = 5.5 * 3600 * 1000;
const OPEN_MIN = 9 * 60 + 15;
const SLOTS = 376; // 9:15 … 15:30, one a minute
const FIELDS = ["p", "v", "a", "b", "s", "fp", "fv", "oi"];
const FLOW = ["imb", "dImb", "imbAvg", "imbRel", "mktImb", "oi15", "oiDay", "build", "cover", "basis", "top", "five", "lean"];
const F = FLOW.length;
/** @type {Record<string, number>} */ const BOOK = { sp: 10, i1: 100, i5: 100, wm: 10 }; // from the order book, kept as whole numbers: bps × 10, share × 100
/** @type {Record<string, number>} */ const STEP = { p: 100, a: 100, fp: 100, v: 1, fv: 1, oi: 1 }; // stored as the change since the reading before it: a third smaller
const PRE = [9 * 60 + 1, 9 * 60 + 3, 9 * 60 + 5, 9 * 60 + 7, 9 * 60 + 8]; // the minutes the pre-open is read in
const VERSION = 2; // 1: whole numbers in every column; 2 (30 Dec 2026): the changes (STEP)
const LAMBDA = 0.01; // ridge strength per row: these are small effects, so the weights are held close to zero
const MIN_ROWS = 3000; // fewer rows than this and no weights are fitted at all

const { num, r2, r4 } = require("../figures");
const clip = (/** @type {number} */ x, /** @type {number} */ a) => (x > a ? a : x < -a ? -a : x);
const minOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
/** The minute slot of a time: 0 at 9:15 … 375 at 15:30; −1 outside the session. */
const slotOf = (/** @type {number} */ ms) => {
  const s = minOf(ms) - OPEN_MIN;
  return s >= 0 && s < SLOTS ? s : -1;
};
/**
 * The newest reading taken before a moment (30 Dec 2026). The reading of minute 9:20 is taken some seconds after 9:20:00: for the bar
 * that ended then it is the future. That bar is given the reading of 9:19.
 */
const readBefore = (/** @type {Day} */ day, /** @type {number} */ ms) => {
  const slot = slotOf(ms);
  const took = slot >= 0 && day.sec ? day.sec[slot] : null;
  return num(took) && took < (ms % 60000) / 1000 ? slot : slot - 1;
};
/** The minutes of a date in which the auctions are read: the pre-open's, and the closing auction's where it comes after 3:30 PM. */
function auctionMinutes(/** @type {string} */ date) {
  const a = sessionFor(date, { cas: true }).auction;
  return { pre: PRE, post: a && a[0] >= OPEN_MIN + SLOTS ? [a[0], a[0] + 2, a[0] + 4, a[0] + 6, a[1]] : [] };
}
const clockOf = (/** @type {number} */ slot) => {
  const m = OPEN_MIN + slot;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/* ============================================================================ a day */

function emptyDay(/** @type {string} */ date, /** @type {string[]} */ symbols, /** @type {Record<string, string>} */ fut = {}) {
  /** @type {Record<string, Col>} */ const cols = {};
  for (const s of symbols) cols[s] = /** @type {Col} */ (/** @type {unknown} */ (Object.fromEntries(FIELDS.map((f) => [f, new Array(SLOTS).fill(null)]))));
  return {
    date,
    symbols: [...symbols],
    fut: { ...fut },
    cols,
    taken: 0,
    first: null,
    last: null,
    slotsTaken: new Array(SLOTS).fill(0),
    sec: new Array(SLOTS).fill(null),
    failed: 0, // readings that did not come back
    extra: null, // { at: [minute of the day], cols: { SYM: { p, v, b, s } } }: the auctions
  };
}

/** What the five best bids and offers say. @param depth - { b: [[price, qty, orders]], a: [...] } @returns null without a book */
function bookOf(/** @type {{ b: number[][], a: number[][] }} */ depth) {
  const side = (/** @type {number[][] | null} */ list) => (list || []).filter((l) => l[0] > 0 && l[1] > 0).slice(0, 5);
  const [b, a] = [side(depth && depth.b), side(depth && depth.a)];
  if (!b.length && !a.length) return null;
  const qty = (/** @type {number[][]} */ list) => list.reduce((t, l) => t + l[1], 0);
  const lean = (/** @type {number} */ x, /** @type {number} */ y) => (x - y) / (x + y);
  /** @type {Out} */ const out = { sp: null, i1: lean(b.length ? b[0][1] : 0, a.length ? a[0][1] : 0), i5: lean(qty(b), qty(a)), wm: null };
  if (!b.length || !a.length || a[0][0] < b[0][0]) return out; // one side empty (at a price band), or crossed
  const mid = (b[0][0] + a[0][0]) / 2;
  const avg = (/** @type {number[][]} */ list) => list.reduce((t, l) => t + l[0] * l[1], 0) / qty(list);
  out.sp = ((a[0][0] - b[0][0]) / mid) * 1e4;
  out.wm = (((avg(b) * qty(a) + avg(a) * qty(b)) / (qty(a) + qty(b)) - mid) / mid) * 1e4;
  return out;
}

/** The order book's readings at or just before a slot: { spreadBps, imb1, imb5, midBps } (null where it was not read or not recorded). */
function bookAt(/** @type {Col} */ col, /** @type {number} */ slot, /** @type {number} */ back = 2) {
  const v = (/** @type {string} */ f) => {
    const x = col && /** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (col))[f] ? at(/** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (col))[f], slot, back) : null;
    return x === null ? null : x / BOOK[f];
  };
  return { spreadBps: v("sp"), imb1: v("i1"), imb5: v("i5"), midBps: v("wm") };
}

/** A stock that joins during the day (the watchlist changed, a future appeared) gets empty columns. */
function addSymbol(/** @type {Day} */ day, /** @type {string} */ symbol) {
  if (day.cols[symbol]) return;
  day.symbols.push(symbol);
  day.cols[symbol] = /** @type {Col} */ (/** @type {unknown} */ (Object.fromEntries(FIELDS.map((f) => [f, new Array(SLOTS).fill(null)]))));
}

/**
 * Write one minute's readings. @param eq - { SYM: { last, volume, avgPrice, buyQty, sellQty, depth } }  @param fu - { SYM: { last, volume, oi } }
 * @param sec  the second of that minute the answer came back in, rounded up
 * @returns how many stocks had a price
 */
function putSnapshot(/** @type {Day} */ day, /** @type {number} */ slot, /** @type {Record<string, Eq>} */ eq, /** @type {Record<string, { last: number, volume: number, oi: number }>} */ fu = {}, /** @type {string | null} */ atIso = null, /** @type {number | null} */ sec = null) {
  if (slot < 0 || slot >= SLOTS) return 0;
  let n = 0;
  const pos = /** @param {number} [x] */ (x) => (num(x) && x > 0 ? x : null);
  for (const sym of day.symbols) {
    const c = day.cols[sym];
    const q = eq[sym];
    if (q && pos(q.last)) {
      c.p[slot] = r2(q.last);
      c.v[slot] = num(q.volume) ? Math.round(q.volume) : null;
      /** @type {(number | null)[]} */ (c.a)[slot] = pos(q.avgPrice) ? r2(q.avgPrice) : null;
      c.b[slot] = num(q.buyQty) ? Math.round(q.buyQty) : null;
      c.s[slot] = num(q.sellQty) ? Math.round(q.sellQty) : null;
      const k = q.depth ? bookOf(q.depth) : null;
      for (const f of k ? Object.keys(BOOK) : []) {
        if (!/** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f]) /** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f] = new Array(SLOTS).fill(null);
        /** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f][slot] = num(/** @type {Record<string, number>} */ (/** @type {unknown} */ (k))[f]) ? Math.round(clip(/** @type {Record<string, number>} */ (/** @type {unknown} */ (k))[f], 999) * BOOK[f]) || 0 : null;
      }
      n += 1;
    }
    const f = fu[sym];
    if (f && pos(f.last)) {
      c.fp[slot] = r2(f.last);
      c.fv[slot] = num(f.volume) ? Math.round(f.volume) : null;
      c.oi[slot] = pos(f.oi) ? Math.round(f.oi) : null;
    }
  }
  if (n) {
    if (!day.slotsTaken[slot]) day.taken += 1;
    day.slotsTaken[slot] = 1;
    if (day.sec) day.sec[slot] = num(sec) ? sec : null;
    if (atIso) {
      if (!day.first) day.first = atIso;
      day.last = atIso;
    }
  }
  return n;
}

/** One reading of an auction. @param min the minute of the day it was taken in @returns how many stocks had a price */
function putAuction(/** @type {Day} */ day, /** @type {number} */ min, /** @type {Record<string, Eq>} */ eq) {
  const x = day.extra || { at: [], cols: {} };
  const k = x.at.length;
  let n = 0;
  for (const sym of day.symbols) {
    const q = eq[sym];
    if (!q || !num(q.last) || q.last <= 0) continue;
    const c = x.cols[sym] || (x.cols[sym] = { p: [], v: [], b: [], s: [] });
    const put = (/** @type {string} */ f, /** @type {number} */ v) => {
      while (/** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f].length < k) /** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f].push(null);
      /** @type {Record<string, (number | null)[]>} */ (/** @type {unknown} */ (c))[f][k] = num(v) ? v : null;
    };
    put("p", r2(q.last));
    put("v", q.volume);
    put("b", q.buyQty);
    put("s", q.sellQty);
    n += 1;
  }
  if (n) {
    x.at.push(min);
    day.extra = x;
  }
  return n;
}

/** A stock's auction readings, oldest first: [{ min, p, v, b, s }]. */
function auctionOf(/** @type {Day} */ day, /** @type {string} */ symbol, /** @type {string} */ part = "pre") {
  const c = day && day.extra ? day.extra.cols[symbol] : null;
  if (!c) return [];
  return /** @type {NonNullable<Day["extra"]>} */ (day.extra).at.map((/** @type {number} */ min, /** @type {number} */ k) => ({ min, p: c.p[k] ?? null, v: c.v[k] ?? null, b: c.b[k] ?? null, s: c.s[k] ?? null })).filter((x) => x.p !== null && (part === "pre") === x.min < OPEN_MIN);
}

/** The minutes from 9:15 to `upTo` (a slot) that were not read: { n, of, spans: [["10:42", "10:44"]] }. */
function gapsOf(/** @type {Day} */ day, /** @type {number} */ upTo = SLOTS - 1) {
  /** @type {string[][]} */ const spans = [];
  let n = 0;
  for (let i = 0; i <= upTo && i < SLOTS; i += 1) {
    if (day.slotsTaken[i]) continue;
    n += 1;
    if (i && !day.slotsTaken[i - 1]) spans[spans.length - 1][1] = clockOf(i);
    else spans.push([clockOf(i), clockOf(i)]);
  }
  return { n, of: Math.min(SLOTS, upTo + 1), spans };
}

const changes = (/** @type {(number | null)[]} */ list, /** @type {number} */ k) => {
  let was = 0;
  return list.map((x) => {
    if (!num(x)) return null;
    const now = Math.round(x * k);
    const d = now - was;
    was = now;
    return d;
  });
};
const whole = (/** @type {(number | null)[]} */ list, /** @type {number} */ k) => {
  let sum = 0;
  return list.map((x) => (x === null ? null : (sum += x) / k));
};
const stepped = (/** @type {Record<string, Col>} */ cols, /** @type {(list: (number | null)[], k: number) => (number | null)[]} */ fn) => Object.fromEntries(Object.entries(cols).map(([s, c]) => [s, Object.fromEntries(Object.entries(c).map(([f, list]) => [f, STEP[f] ? fn(list, STEP[f]) : list]))]));

/** A day → the record that is stored: its columns compressed (about a megabyte for a hundred stocks). @param upTo the last slot that has passed */
function packDay(/** @type {Day} */ day, /** @type {{ upTo?: number }} */ { upTo = SLOTS - 1 } = {}) {
  const body = { cols: stepped(day.cols, changes), slotsTaken: day.slotsTaken, sec: day.sec, extra: day.extra || null };
  return {
    gaps: { ...gapsOf(day, upTo), failed: day.failed || 0 },
    id: day.date,
    date: day.date,
    version: VERSION,
    slots: SLOTS,
    symbols: day.symbols,
    fut: day.fut,
    taken: day.taken,
    first: day.first,
    last: day.last,
    z: zlib.gzipSync(Buffer.from(JSON.stringify(body))).toString("base64"),
  };
}

function unpackDay(/** @type {Rec} */ rec) {
  if (!rec || !rec.z) return null;
  const body = JSON.parse(zlib.gunzipSync(Buffer.from(rec.z, "base64")).toString("utf8"));
  return {
    date: rec.date,
    symbols: rec.symbols || Object.keys(body.cols),
    fut: rec.fut || {},
    cols: rec.version >= 2 ? stepped(body.cols, whole) : body.cols,
    taken: rec.taken || 0,
    first: rec.first || null,
    last: rec.last || null,
    slotsTaken: body.slotsTaken || new Array(SLOTS).fill(0),
    sec: body.sec || new Array(SLOTS).fill(null),
    failed: (rec.gaps && rec.gaps.failed) || 0,
    extra: body.extra || null,
  };
}

/** The day as rows of a spreadsheet: one line per stock per minute that was read. */
function dayCsv(/** @type {Day} */ day) {
  const out = ["date,time,symbol,price,day_volume,avg_price,buy_qty_waiting,sell_qty_waiting,future,future_price,future_volume,open_interest,spread_bps,best_level_imbalance,five_level_imbalance,weighted_mid_bps"];
  const cell = (/** @type {number | null} */ x) => (x === null || x === undefined ? "" : String(x));
  for (const sym of day.symbols) {
    const c = day.cols[sym];
    const name = /[",\n]/.test(sym) ? `"${sym.replace(/"/g, '""')}"` : sym;
    const auction = (/** @type {string} */ part) => {
      for (const x of auctionOf(day, sym, part)) out.push([day.date, clockOf(x.min - OPEN_MIN), name, cell(x.p), cell(x.v), "", cell(x.b), cell(x.s), day.fut[sym] || "", "", "", "", "", "", "", ""].join(","));
    };
    auction("pre");
    for (let i = 0; i < SLOTS; i += 1) {
      if (c.p[i] === null && c.fp[i] === null) continue;
      const k = bookAt(c, i, 0);
      out.push([day.date, clockOf(i), name, cell(c.p[i]), cell(c.v[i]), cell(/** @type {(number | null)[]} */ (c.a)[i]), cell(c.b[i]), cell(c.s[i]), day.fut[sym] || "", cell(c.fp[i]), cell(c.fv[i]), cell(c.oi[i]), cell(k.spreadBps), cell(k.imb1), cell(k.imb5), cell(k.midBps)].join(","));
    }
    auction("post");
  }
  return `${out.join("\n")}\n`;
}

/* ============================================================================ the readings */

/** The last value at or just before a slot (a missed minute borrows the one before it, up to `back` minutes). */
function at(/** @type {(number | null)[]} */ arr, /** @type {number} */ slot, /** @type {number} */ back = 2) {
  for (let i = slot; i >= 0 && i >= slot - back; i -= 1) if (num(arr[i])) return arr[i];
  return null;
}

/** (buy − sell) ÷ (buy + sell) of the quantity waiting at a slot, or null. */
function imbAt(/** @type {Col} */ col, /** @type {number} */ slot, /** @type {number} */ back = 2) {
  for (let i = slot; i >= 0 && i >= slot - back; i -= 1) {
    const b = col.b[i];
    const s = col.s[i];
    if (num(b) && num(s) && b + s > 0) return (b - s) / (b + s);
  }
  return null;
}

/** The market's own imbalance at each minute: the average over the stocks read (at least ten), NaN otherwise. */
function marketImb(/** @type {Day} */ day) {
  const out = new Float64Array(SLOTS).fill(NaN);
  for (let i = 0; i < SLOTS; i += 1) {
    let sum = 0;
    let n = 0;
    for (const sym of day.symbols) {
      const v = imbAt(day.cols[sym], i, 0);
      if (v !== null) {
        sum += v;
        n += 1;
      }
    }
    if (n >= 10) out[i] = sum / n;
  }
  return out;
}

/**
 * The thirteen readings for a stock at a minute, or null when its order book was not read then.
 * Open-interest readings are 0 (they say nothing) for a stock with no future or no reading.
 */
function featuresAt(/** @type {Day} */ day, /** @type {string} */ symbol, /** @type {number} */ slot, /** @type {Float64Array | null} */ mkt = null) {
  const col = day && day.cols ? day.cols[symbol] : null;
  if (!col || slot < 0 || slot >= SLOTS) return null;
  const imb = imbAt(col, slot);
  if (imb === null) return null;
  const z = new Float64Array(F);
  z[0] = imb;
  const was = slot >= 5 ? imbAt(col, slot - 5) : null;
  z[1] = was === null ? 0 : clip(imb - was, 1);
  let sum = 0;
  let n = 0;
  for (let i = Math.max(0, slot - 14); i <= slot; i += 1) {
    const v = imbAt(col, i, 0);
    if (v !== null) {
      sum += v;
      n += 1;
    }
  }
  z[2] = n ? sum / n : imb;
  const m = mkt && num(mkt[slot]) ? mkt[slot] : mkt && slot > 0 && num(mkt[slot - 1]) ? mkt[slot - 1] : null;
  z[3] = m === null ? 0 : clip(imb - m, 1);
  z[4] = m === null ? 0 : m;
  const oi = at(col.oi, slot);
  const p = at(col.p, slot);
  if (oi !== null && slot >= 15) {
    const oi0 = at(col.oi, slot - 15);
    const p0 = at(col.p, slot - 15);
    if (oi0) {
      const ch = clip(((oi - oi0) / oi0) * 100, 3);
      z[5] = ch;
      const dir = p !== null && p0 ? Math.sign(p - p0) : 0;
      z[7] = Math.max(ch, 0) * dir;
      z[8] = Math.max(-ch, 0) * dir;
    }
    const fp = at(col.fp, slot);
    const fp0 = at(col.fp, slot - 15);
    if (fp !== null && fp0 !== null && p && p0) z[9] = clip((((fp - p) / p - (fp0 - p0) / p0) * 100) / 0.05, 4);
  }
  if (oi !== null) {
    let first = null;
    for (let i = 0; i <= slot && first === null; i += 1) if (num(col.oi[i])) first = col.oi[i];
    if (first) z[6] = clip((((oi - first) / first) * 100) / 3, 3);
  }
  // the five best bids and offers of that minute, where they were recorded
  const bk = bookAt(col, slot);
  if (num(bk.imb1)) z[10] = clip(bk.imb1, 1);
  if (num(bk.imb5)) z[11] = clip(bk.imb5, 1);
  if (num(bk.midBps)) z[12] = clip(bk.midBps / 2, 3);
  return z;
}

/** The readings in plain numbers and words, for the screen. */
function describe(/** @type {Day} */ day, /** @type {string} */ symbol, /** @type {number} */ slot, /** @type {Float64Array | null} */ mkt = null) {
  const col = day && day.cols ? day.cols[symbol] : null;
  const z = featuresAt(day, symbol, slot, mkt);
  if (!col || !z) return null;
  const b = at(col.b, slot);
  const s = at(col.s, slot);
  const oi = at(col.oi, slot);
  const hasOi = oi !== null;
  // 30 Dec 2026: the screen and the record get the change that happened. They were given the model's inputs, which are clipped
  // (15 minutes at ±3%, the day at ±9%): in expiry week every stock whose near-month open interest fell 10–30% read "−9%".
  const oi0 = hasOi && slot >= 15 ? at(col.oi, slot - 15) : null;
  const oi15 = oi0 ? r2(((Number(oi) - oi0) / oi0) * 100) : null;
  let first = null;
  for (let i = 0; hasOi && i <= slot && first === null; i += 1) if (num(col.oi[i])) first = col.oi[i];
  let position = "";
  if (hasOi && Math.abs(z[5]) >= 0.2) position = z[7] > 0 ? "long build-up" : z[7] < 0 ? "short build-up" : z[8] > 0 ? "short covering" : z[8] < 0 ? "long unwinding" : "";
  return {
    at: clockOf(slot),
    buyQty: b,
    sellQty: s,
    buyShare: b !== null && s !== null && b + s > 0 ? r4(b / (b + s)) : null,
    imb: r4(z[0]),
    imbChange5: r4(z[1]),
    marketImb: mkt && num(mkt[slot]) ? r4(mkt[slot]) : null,
    oi: oi,
    oi15Pct: oi15,
    oiDayPct: first ? r2(((Number(oi) - first) / first) * 100) : null,
    position,
    future: day.fut[symbol] || "",
  };
}

/* ============================================================================ learning what the readings are worth */

/** Sums that add (and fade): readings × readings, and readings × what the forecaster missed, for K horizons. */
class Sums {
  constructor(/** @type {number} */ K) {
    this.K = K;
    this.n = 0;
    this.w = 0;
    this.ztz = new Float64Array(F * F);
    this.zty = new Float64Array(K * F);
  }

  add(/** @type {Float64Array} */ z, /** @type {Float64Array} */ res, /** @type {number} */ weight = 1) {
    this.n += 1;
    this.w += weight;
    for (let a = 0; a < F; a += 1) {
      const za = z[a] * weight;
      if (za === 0) continue;
      for (let b = a; b < F; b += 1) this.ztz[a * F + b] += za * z[b];
      for (let k = 0; k < this.K; k += 1) this.zty[k * F + a] += za * res[k];
    }
  }

  scale(/** @type {number} */ f) {
    this.w *= f;
    for (let i = 0; i < this.ztz.length; i += 1) this.ztz[i] *= f;
    for (let i = 0; i < this.zty.length; i += 1) this.zty[i] *= f;
  }

  toJSON() {
    return {
      K: this.K,
      n: this.n,
      w: r4(this.w),
      ztz: Array.from(this.ztz, (v) => Math.round(v * 1e6) / 1e6),
      zty: Array.from(this.zty, (v) => Math.round(v * 1e6) / 1e6),
    };
  }

  static from(/** @type {Shape2 | null} */ o, /** @type {number} */ K) {
    const s = new Sums(K);
    if (!o || o.K !== K || !Array.isArray(o.ztz) || o.ztz.length !== F * F || o.zty.length !== K * F) return s;
    s.n = o.n || 0;
    s.w = o.w || 0;
    s.ztz.set(o.ztz);
    s.zty.set(o.zty);
    return s;
  }
}

/** Gauss–Jordan with partial pivoting on a small dense system. */
function solve(/** @type {Float64Array} */ A, /** @type {Float64Array} */ b, /** @type {number} */ n) {
  const M = new Float64Array(n * (n + 1));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) M[i * (n + 1) + j] = A[i * n + j];
    M[i * (n + 1) + n] = b[i];
  }
  for (let c = 0; c < n; c += 1) {
    let p = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(M[r * (n + 1) + c]) > Math.abs(M[p * (n + 1) + c])) p = r;
    if (Math.abs(M[p * (n + 1) + c]) < 1e-12) return null;
    if (p !== c) for (let j = c; j <= n; j += 1) [M[c * (n + 1) + j], M[p * (n + 1) + j]] = [M[p * (n + 1) + j], M[c * (n + 1) + j]];
    const piv = M[c * (n + 1) + c];
    for (let j = c; j <= n; j += 1) M[c * (n + 1) + j] /= piv;
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue;
      const f = M[r * (n + 1) + c];
      if (f === 0) continue;
      for (let j = c; j <= n; j += 1) M[r * (n + 1) + j] -= f * M[c * (n + 1) + j];
    }
  }
  return Array.from({ length: n }, (_, i) => M[i * (n + 1) + n]);
}

/** The weights for each horizon: K arrays of F numbers, or null when there are too few rows to say anything. */
function fitSums(/** @type {Sums} */ sums, /** @type {{ lambda?: number, minRows?: number }} */ { lambda = LAMBDA, minRows = MIN_ROWS } = {}) {
  if (!sums || sums.n < minRows) return null;
  const A = new Float64Array(F * F);
  for (let a = 0; a < F; a += 1) for (let b = a; b < F; b += 1) A[a * F + b] = A[b * F + a] = sums.ztz[a * F + b];
  for (let a = 0; a < F; a += 1) A[a * F + a] += lambda * sums.w + 1e-9;
  /** @type {number[][]} */ const W = [];
  for (let k = 0; k < sums.K; k += 1) {
    const w = solve(A, sums.zty.subarray(k * F, k * F + F), F);
    if (!w) return null;
    W.push(w.map((v) => Math.round(v * 1e6) / 1e6));
  }
  return W;
}

/** The correction the weights make of a set of readings, one per horizon (in the stock's own units), held to ±cap. */
function tiltsOf(/** @type {number[][]} */ W, /** @type {Float64Array} */ z, /** @type {number} */ cap = 0.5) {
  if (!W || !z) return null;
  return W.map((w) => {
    let s = 0;
    for (let a = 0; a < F; a += 1) s += w[a] * z[a];
    return clip(s, cap);
  });
}

module.exports = {
  SLOTS,
  FIELDS,
  FLOW,
  F,
  VERSION,
  LAMBDA,
  MIN_ROWS,
  OPEN_MIN,
  slotOf,
  clockOf,
  minOf,
  emptyDay,
  addSymbol,
  putSnapshot,
  putAuction,
  auctionOf,
  auctionMinutes,
  readBefore,
  bookOf,
  bookAt,
  gapsOf,
  packDay,
  unpackDay,
  dayCsv,
  at,
  marketImb,
  featuresAt,
  describe,
  Sums,
  fitSums,
  tiltsOf,
};

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ColdGetFut */
/** @typedef {{ date: string, symbols: string[], fut: ColdGetFut | EmptyDayFut, cols: Record<string, Col>, taken: number, first: string | null, last: string | null, slotsTaken: number[], sec: (number | null)[], failed: number, extra: { at: number[], cols: Record<string, Shape> } | null }} Day */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof emptyDay>>["fut"]>} EmptyDayFut */
/** @typedef {NonNullable<ReturnType<typeof stepped>>} SteppedOut */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof emptyDay>>["cols"]>} EmptyDayCols */
/** @typedef {{ p: (number | null)[], v: (number | null)[], b: (number | null)[], s: (number | null)[] }} Shape */
/** @typedef {{ p: (number | null)[], v: (number | null)[], a?: (number | null)[], b: (number | null)[], s: (number | null)[], fp: (number | null)[], fv: (number | null)[], oi: (number | null)[], sp?: (number | null)[], i1?: (number | null)[], i5?: (number | null)[], wm?: (number | null)[] }} Col */
/** @typedef {{ last: number, volume: number, avgPrice: number, buyQty: number, sellQty: number, depth?: any }} Eq */
/** @typedef {{ gaps: Gaps, id: string, date: string, version: number, slots: number, symbols: string[], fut: ColdGetFut | EmptyDayFut, taken: number, first: string | null, last: string | null, z: string }} Rec */
/** @typedef {{ n: number, of: number, spans: string[][], failed: number }} Gaps */
/** @typedef {{ K: number, n: number, w: number, ztz: number[], zty: number[] }} Shape2 */
/** @typedef {{ sp: number | null, i1: number, i5: number, wm: number | null }} Out */
