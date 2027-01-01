"use strict";
// The level map, version 2 (4 December 2026): a NEW layer ("levels-v2") beside the Level Book (robot/levels.js), which keeps
// running unchanged. The Level Book trades eleven kinds of level on paper. This layer asks the question underneath it, the way
// the research literature does (Osler, "Support for Resistance", FRBNY Economic Policy Review 2000): does a published level
// stop the price MORE OFTEN THAN A PRICE WITH NO LEVEL AT IT? — and it asks it of every level family in
// common international use.
//
//   FAMILIES (all from sessions BEFORE the one traded, unless marked)
//     prior     yesterday's high, low, close                     floor    P, R1–R3, S1–S3 (the floor traders' pivots)
//     fib       pivot ± 38.2% and 61.8% of yesterday's range     cam      Camarilla H3, H4, L3, L4
//     woodie    Woodie's pivot, R1, S1                           demark   DeMark's R1, S1
//     cpr       the central pivot range's two edges              week     last week's high, low, pivot, R1, S1
//     month     last month's high, low, pivot                    profile  point of control and value area (1 and 5 sessions)
//     vwap      yesterday's closing VWAP                         round    round numbers
//     swing     confirmed daily swing highs and lows             channel  the 20-session high and low
//     adr       the open ± half and ± one average daily range (known at the open)
//     open      the opening range (to 9:30) and the initial balance (the first hour) with its 50% extensions
//   THE TEST   the first touch at or after 9:30 (10:15 for the initial balance), no later than 2:30 PM. The level HOLDS when a
//              5-minute close moves 0.15 of the average daily range back to the side the price came from before one closes
//              that far through it, within two hours; it BREAKS in the opposite case; otherwise it is undecided.
//   THE CONTROL  each level's MIRROR PRICE: the same distance from the price when the test starts, on the other side. If
//              levels mean nothing, a level and its mirror are the same thing to the market, whatever the day's volatility
//              or trend, so the two hold equally often; a level earns its name only by holding more than its mirror. (A
//              control drawn at random distances does not have that property: on quiet days the real levels sit closer to
//              the price than random ones, and looked better for that reason alone.) A mirror can land near some other
//              level; if that one matters, the measured edge comes out smaller than the truth, never larger.
//              Supports and resistances need not behave alike, and a level's mirror is tested from the other side, so the
//              edge is corrected by how all mirror prices held from above and from below.
//   CONFLUENCE levels within 0.05 of the average daily range form a zone; zones are tested once each and counted by how many
//              INDEPENDENT SOURCES agree (1, 2, 3 or more): yesterday, last week, last month, several sessions, round
//              numbers, today. Six formulas worked from the same yesterday's high, low and close are one source, not six.
//   VERDICT    "holds better than chance" needs 300 decided tests of the level and of its mirror over 40 sessions, a
//              positive edge with t ≥ 2 (dates as clusters: stocks on one day move together), positive in both the earlier
//              and the latest part — and the stricter reading counts how many kinds were tried at once (Holm).
//
// Pure: no clock, no network, no records, no AI, no order.

const TE = require("./traderedge");
const NH = require("./nse-holidays");
const ST = require("./fcstats");
const { holm } = require("./bench");

const VERSION = "levels-v2";
const FIRST = 570; // tests start at 9:30 …
const IB = 615; // … and the first hour ends at 10:15, by the clock (28 Dec 2026: it was the 3rd and 12th bar, late when one is missing)
const LAST_MIN = 14 * 60 + 30;
const WITHIN = 24; // two hours of 5-minute bars
const UNIT = 0.15; // of the average daily range: the move that decides hold or break
const NEAR = 0.05; // of the average daily range: levels this close are one zone
const PASS = { tests: 300, sessions: 40, t: 2 };
const HOLDS = "holds better than chance";
const BREAKS = "breaks more than chance";

/** @type {Record<string, string>} */ const FAMILIES = {
  prior: "Yesterday's range",
  floor: "Floor pivots",
  fib: "Fibonacci pivots",
  cam: "Camarilla",
  woodie: "Woodie",
  demark: "DeMark",
  cpr: "Central pivot range",
  week: "Last week",
  month: "Last month",
  profile: "Volume profile",
  profile5: "Volume profile (5 sessions)",
  vwap: "VWAP",
  round: "Round numbers",
  swing: "Daily swing points",
  channel: "20-session channel",
  adr: "Average daily range",
  open: "Opening range and initial balance",
  gap: "Unfilled gaps",
  avwap: "Anchored VWAP",
  developing: "Today's developing value area",
};
// where a family's information comes from: agreement counts only between different sources
/** @type {Record<string, string>} */ const SOURCE = { prior: "yesterday", floor: "yesterday", fib: "yesterday", cam: "yesterday", woodie: "yesterday", demark: "yesterday", cpr: "yesterday", profile: "yesterday", vwap: "yesterday", week: "last week", month: "last month", profile5: "several sessions", swing: "several sessions", channel: "several sessions", round: "round numbers", adr: "today", open: "today", gap: "gaps", avwap: "anchored VWAP", developing: "today" };
/** @type {Record<string, string[]>} */ const KINDS = {
  pdh: ["Yesterday's high", "prior"],
  pdl: ["Yesterday's low", "prior"],
  pdc: ["Yesterday's close", "prior"],
  p: ["Pivot point", "floor"],
  r1: ["Pivot R1", "floor"],
  s1: ["Pivot S1", "floor"],
  r2: ["Pivot R2", "floor"],
  s2: ["Pivot S2", "floor"],
  r3: ["Pivot R3", "floor"],
  s3: ["Pivot S3", "floor"],
  fr1: ["Fibonacci R1 (38.2%)", "fib"],
  fs1: ["Fibonacci S1 (38.2%)", "fib"],
  fr2: ["Fibonacci R2 (61.8%)", "fib"],
  fs2: ["Fibonacci S2 (61.8%)", "fib"],
  ch3: ["Camarilla H3", "cam"],
  cl3: ["Camarilla L3", "cam"],
  ch4: ["Camarilla H4", "cam"],
  cl4: ["Camarilla L4", "cam"],
  wp: ["Woodie pivot", "woodie"],
  wr1: ["Woodie R1", "woodie"],
  ws1: ["Woodie S1", "woodie"],
  dr1: ["DeMark R1", "demark"],
  ds1: ["DeMark S1", "demark"],
  tc: ["Central pivot range (2P − BC)", "cpr"],
  bc: ["Central pivot range (mid of high and low)", "cpr"],
  pwh: ["Last week's high", "week"],
  pwl: ["Last week's low", "week"],
  wkp: ["Weekly pivot", "week"],
  wkr1: ["Weekly R1", "week"],
  wks1: ["Weekly S1", "week"],
  pmh: ["Last month's high", "month"],
  pml: ["Last month's low", "month"],
  mop: ["Monthly pivot", "month"],
  poc: ["Yesterday's point of control", "profile"],
  vah: ["Yesterday's value-area high", "profile"],
  val: ["Yesterday's value-area low", "profile"],
  poc5: ["5-session point of control", "profile5"],
  vah5: ["5-session value-area high", "profile5"],
  val5: ["5-session value-area low", "profile5"],
  pvwap: ["Yesterday's closing VWAP", "vwap"],
  rnd: ["Round number", "round"],
  swh: ["Daily swing high", "swing"],
  swl: ["Daily swing low", "swing"],
  h20: ["20-session high", "channel"],
  l20: ["20-session low", "channel"],
  adru: ["Open + half the average daily range", "adr"],
  adrd: ["Open − half the average daily range", "adr"],
  adr1u: ["Open + the average daily range", "adr"],
  adr1d: ["Open − the average daily range", "adr"],
  orh: ["Opening-range high", "open"],
  orl: ["Opening-range low", "open"],
  ibh: ["Initial-balance high (first hour)", "open"],
  ibl: ["Initial-balance low (first hour)", "open"],
  ibxu: ["Initial balance + 50%", "open"],
  ibxd: ["Initial balance − 50%", "open"],
};

/**
 * 1 Jan 2027 (docs/architecture/76, points 8 and 10): kinds ON TRIAL. They are tested on the bench against their mirror price like
 * every other kind, but apart: they are not in KINDS, so they join no zone, they do not change the base rates or the stricter
 * reading of the kinds above, and the map shows one only once the bench says it holds (with the stricter reading, which counts
 * them among everything tried).
 *   gapf   the close before a gap of 0.3 average daily ranges or more that no later session has traded back to (20 sessions back)
 *   avh, avl, avg   the VWAP from the bar of the 20-session high, of the 20-session low, and from the open of the last gap
 *          session, each up to yesterday's close
 *   dpoc, dvah, dval   today's own point of control and value area once the first hour is over
 */
/** @type {Record<string, string[]>} */ const TRIAL = {
  gapf: ["Unfilled gap: the close before it", "gap"],
  avh: ["VWAP anchored at the 20-session high", "avwap"],
  avl: ["VWAP anchored at the 20-session low", "avwap"],
  avg: ["VWAP anchored at the last gap", "avwap"],
  dpoc: ["Today's point of control after the first hour", "developing"],
  dvah: ["Today's value-area high after the first hour", "developing"],
  dval: ["Today's value-area low after the first hour", "developing"],
};
/** @type {Record<string, string[]>} */ const NAMES = { ...KINDS, ...TRIAL };
const GAP = { min: 0.3, anchor: 0.5, back: 20, keep: 2, bars: 12 };

const { num, r1, r2 } = require("../figures");
const { istDate, istMin: minOf } = require("./istclock");
/** The Monday of a date's week. */
const weekOf = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
/** 5-minute bars → sessions, oldest first: { date, wk, mo, bars, o, h, l, c, v }. */
function sessionsOf(/** @type {Bar[]} */ rawBars) {
  const bars = (rawBars || []).filter((x) => x && num(x.t) && num(x.o) && num(x.h) && num(x.l) && num(x.c) && x.c > 0).sort((a, z) => a.t - z.t);
  /** @type {SRow[]} */ const out = [];
  /** @type {SRow | null} */ let cur = null;
  for (const b of bars) {
    const d = istDate(b.t);
    if (!cur || cur.date !== d) {
      cur = { date: d, wk: weekOf(d), mo: d.slice(0, 7), bars: [], o: b.o, h: b.h, l: b.l, c: b.c, v: 0 };
      out.push(cur);
    }
    cur.bars.push(b);
    if (b.h > cur.h) cur.h = b.h;
    if (b.l < cur.l) cur.l = b.l;
    cur.c = b.c;
    cur.v += num(b.v) ? b.v : 0;
  }
  return out;
}

/** The round-number step for a price: the largest of 1, 5, 10, 50, 100 … not above 7% of it. */
function roundStep(/** @type {number} */ price) {
  let best = null;
  for (let p = 0.01; p <= price; p *= 10) for (const m of [1, 5]) if (m * p <= price * 0.07) best = m * p;
  return best;
}

/**
 * Every level for the session at index k, from the sessions before it (and its open, when given).
 * @param S sessionsOf(...)   @param date the session's date (S[k].date, or the next session's when k === S.length)
 * Returns { adr, ref, levels: [{ kind, price }] } or null with fewer than 21 earlier sessions
 */
function levelsFor(/** @type {SRow[]} */ S, /** @type {number} */ k, /** @type {string} */ date, /** @type {number | null} */ open = null) {
  if (k < 21 || k > S.length) return null;
  const prev = S[k - 1];
  let adr = 0;
  for (let j = k - 20; j < k; j += 1) adr += S[j].h - S[j].l;
  adr /= 20;
  if (!(adr > 0)) return null;
  /** @type {{ kind: string, price: number }[]} */ const out = [];
  const add = (/** @type {string} */ kind, /** @type {number} */ price) => {
    if (num(price) && price > 0 && Math.abs(price - prev.c) <= 3 * adr) out.push({ kind, price });
  };
  const { h: H, l: L, c: C, o: O } = prev;
  const R = H - L;
  const P = (H + L + C) / 3;
  add("pdh", H);
  add("pdl", L);
  add("pdc", C);
  add("p", P);
  add("r1", 2 * P - L);
  add("s1", 2 * P - H);
  add("r2", P + R);
  add("s2", P - R);
  add("r3", H + 2 * (P - L));
  add("s3", L - 2 * (H - P));
  add("fr1", P + 0.382 * R);
  add("fs1", P - 0.382 * R);
  add("fr2", P + 0.618 * R);
  add("fs2", P - 0.618 * R);
  add("ch3", C + (R * 1.1) / 4);
  add("cl3", C - (R * 1.1) / 4);
  add("ch4", C + (R * 1.1) / 2);
  add("cl4", C - (R * 1.1) / 2);
  const WP = (H + L + 2 * C) / 4;
  add("wp", WP);
  add("wr1", 2 * WP - L);
  add("ws1", 2 * WP - H);
  const X = C < O ? H + 2 * L + C : C > O ? 2 * H + L + C : H + L + 2 * C;
  add("dr1", X / 2 - L);
  add("ds1", X / 2 - H);
  const BC = (H + L) / 2;
  add("bc", BC);
  add("tc", 2 * P - BC);
  // last week and last month (completed ones only)
  const span = (/** @type {(s: SRow) => string} */ keyOf, /** @type {string} */ now) => {
    let j = k - 1;
    while (j >= 0 && keyOf(S[j]) === now) j -= 1;
    if (j < 0) return null;
    const key = keyOf(S[j]);
    const x = { h: -Infinity, l: Infinity, c: S[j].c };
    for (; j >= 0 && keyOf(S[j]) === key; j -= 1) {
      if (S[j].h > x.h) x.h = S[j].h;
      if (S[j].l < x.l) x.l = S[j].l;
    }
    return x;
  };
  const w = span((s) => s.wk, weekOf(date));
  if (w) {
    const wp = (w.h + w.l + w.c) / 3;
    add("pwh", w.h);
    add("pwl", w.l);
    add("wkp", wp);
    add("wkr1", 2 * wp - w.l);
    add("wks1", 2 * wp - w.h);
  }
  const m = span((s) => s.mo, date.slice(0, 7));
  if (m) {
    add("pmh", m.h);
    add("pml", m.l);
    add("mop", (m.h + m.l + m.c) / 3);
  }
  // volume profile: yesterday's, and the last five sessions' together
  const p1 = TE.profile(prev.bars);
  if (p1) {
    add("poc", p1.poc);
    add("vah", p1.vah);
    add("val", p1.val);
  }
  /** @type {Bar[]} */ const five = [];
  for (let j = Math.max(0, k - 5); j < k; j += 1) for (const b of S[j].bars) five.push(b);
  const p5 = TE.profile(five, 48);
  if (p5) {
    add("poc5", p5.poc);
    add("vah5", p5.vah);
    add("val5", p5.val);
  }
  let pv = 0;
  let vol = 0;
  for (const b of prev.bars) {
    const v = num(b.v) && b.v > 0 ? b.v : 1;
    pv += ((b.h + b.l + b.c) / 3) * v;
    vol += v;
  }
  if (vol > 0) add("pvwap", pv / vol);
  // round numbers within 1.5 average daily ranges of the last close
  const step = roundStep(C);
  if (step) for (let x = Math.ceil((C - 1.5 * adr) / step) * step; x <= C + 1.5 * adr; x += step) add("rnd", x);
  // confirmed daily swings (three sessions either side), the three most recent of each
  let sh = 0;
  let sl = 0;
  for (let j = k - 4; j >= Math.max(3, k - 60) && (sh < 3 || sl < 3); j -= 1) {
    let hi = true;
    let lo = true;
    for (let q = 1; q <= 3; q += 1) {
      if (!(S[j].h > S[j - q].h && S[j].h > S[j + q].h)) hi = false;
      if (!(S[j].l < S[j - q].l && S[j].l < S[j + q].l)) lo = false;
    }
    if (hi && sh < 3) {
      add("swh", S[j].h);
      sh += 1;
    }
    if (lo && sl < 3) {
      add("swl", S[j].l);
      sl += 1;
    }
  }
  let h20 = -Infinity;
  let l20 = Infinity;
  for (let j = k - 20; j < k; j += 1) {
    if (S[j].h > h20) h20 = S[j].h;
    if (S[j].l < l20) l20 = S[j].l;
  }
  add("h20", h20);
  add("l20", l20);
  if (num(open) && open > 0) {
    add("adru", open + 0.5 * adr);
    add("adrd", open - 0.5 * adr);
    add("adr1u", open + adr);
    add("adr1d", open - adr);
  }
  return { adr, ref: C, levels: out };
}

/** The trial kinds known before the session: unfilled gaps and the anchored VWAPs (see TRIAL). */
function trialFor(/** @type {SRow[]} */ S, /** @type {number} */ k, /** @type {number} */ adr) {
  /** @type {{ kind: string, price: number }[]} */ const out = [];
  if (k < 21 || k > S.length || !(adr > 0)) return out;
  const C = S[k - 1].c;
  const add = (/** @type {string} */ kind, /** @type {number} */ price) => {
    if (num(price) && price > 0 && Math.abs(price - C) <= 3 * adr) out.push({ kind, price });
  };
  // gaps: walking back, `lo` and `hi` are the range traded since (and on) the gap session
  let lo = Infinity;
  let hi = -Infinity;
  let gaps = 0;
  let anchor = -1; // the most recent session that opened half an average range or more away from the close before it
  for (let j = k - 1; j >= Math.max(1, k - GAP.back); j -= 1) {
    if (S[j].l < lo) lo = S[j].l;
    if (S[j].h > hi) hi = S[j].h;
    const before = S[j - 1].c;
    const gap = S[j].o - before;
    if (anchor < 0 && Math.abs(gap) >= GAP.anchor * adr) anchor = j;
    if (gaps < GAP.keep && Math.abs(gap) >= GAP.min * adr && (gap > 0 ? lo > before : hi < before)) {
      add("gapf", before);
      gaps += 1;
    }
  }
  // anchored VWAPs: from the anchor bar to yesterday's last bar
  let hj = -1;
  let hb = -1;
  let lj = -1;
  let lb = -1;
  let top = -Infinity;
  let bottom = Infinity;
  for (let j = k - GAP.back; j < k; j += 1) {
    const bars = S[j].bars;
    for (let b = 0; b < bars.length; b += 1) {
      if (bars[b].h > top) [top, hj, hb] = [bars[b].h, j, b];
      if (bars[b].l < bottom) [bottom, lj, lb] = [bars[b].l, j, b];
    }
  }
  const vwapFrom = (/** @type {number} */ j0, /** @type {number} */ b0) => {
    let pv = 0;
    let vol = 0;
    let n = 0;
    for (let j = j0; j < k; j += 1) {
      const bars = S[j].bars;
      for (let b = j === j0 ? b0 : 0; b < bars.length; b += 1) {
        const v = Number(bars[b].v) > 0 ? Number(bars[b].v) : 1;
        pv += ((bars[b].h + bars[b].l + bars[b].c) / 3) * v;
        vol += v;
        n += 1;
      }
    }
    return n >= GAP.bars && vol > 0 ? pv / vol : NaN; // an anchor in yesterday's last hour has said nothing yet
  };
  if (hj >= 0) add("avh", vwapFrom(hj, hb));
  if (lj >= 0) add("avl", vwapFrom(lj, lb));
  if (anchor >= 0) add("avg", vwapFrom(anchor, 0));
  return out;
}

/** The trial kinds a session forms itself: its own value area once the first hour is over. */
function formedTrial(/** @type {Bar[]} */ bars) {
  const n = bars.findIndex((b) => minOf(b.t) >= IB);
  if (n < 6) return [];
  const p = TE.profile(bars.slice(0, n));
  if (!p || !(p.vah > p.val)) return [];
  return [{ kind: "dpoc", price: p.poc, from: n }, { kind: "dvah", price: p.vah, from: n }, { kind: "dval", price: p.val, from: n }];
}

/** The levels a session forms itself: the opening range (the bars before 9:30) and the initial balance (before 10:15). */
function formed(/** @type {Bar[]} */ bars) {
  /** @type {{ kind: string, price: number, from: number }[]} */ const out = [];
  const until = (/** @type {number} */ min) => {
    const n = bars.findIndex((b) => minOf(b.t) >= min);
    return n < 1 ? 0 : n; // how many bars began before that minute; 0 while the span is still forming, or empty
  };
  const first = until(FIRST);
  if (first) {
    const a = bars.slice(0, first);
    out.push({ kind: "orh", price: Math.max(...a.map((b) => b.h)), from: first }, { kind: "orl", price: Math.min(...a.map((b) => b.l)), from: first });
  }
  const hour = until(IB);
  if (hour) {
    const a = bars.slice(0, hour);
    const hi = Math.max(...a.map((b) => b.h));
    const lo = Math.min(...a.map((b) => b.l));
    out.push({ kind: "ibh", price: hi, from: hour }, { kind: "ibl", price: lo, from: hour }, { kind: "ibxu", price: hi + 0.5 * (hi - lo), from: hour }, { kind: "ibxd", price: lo - 0.5 * (hi - lo), from: hour });
  }
  return out;
}

/** Levels within NEAR of the average daily range become one zone: { price, low, high, kinds, families, sources }. */
function cluster(/** @type {{ kind: string, price: number, from?: number }[]} */ levels, /** @type {number} */ adr) {
  const sorted = [...levels].sort((a, z) => a.price - z.price);
  /** @type {Zone[]} */ const zones = [];
  let cur = null;
  for (const lv of sorted) {
    if (cur && lv.price - cur.last <= NEAR * adr && lv.price - cur.low <= 2 * NEAR * adr) {
      cur.kinds.push(lv.kind);
      cur.sum += lv.price;
      cur.last = lv.price;
      cur.high = lv.price;
    } else {
      cur = { low: lv.price, high: lv.price, last: lv.price, sum: lv.price, kinds: [lv.kind] };
      zones.push(cur);
    }
  }
  return zones.map((z) => ({ price: z.sum / z.kinds.length, low: z.low, high: z.high, kinds: z.kinds, families: new Set(z.kinds.map((k) => NAMES[k][1])).size, sources: new Set(z.kinds.map((k) => SOURCE[NAMES[k][1]])).size }));
}

/**
 * The first touch of a level at or after bar `from`.
 * @returns -1 when never touched in time; otherwise side × 3 + outcome, with side 0 = reached from above (tested as a
 *          support) or 1 = from below (as a resistance), and outcome 0 = held, 1 = broke, 2 = undecided
 */
function test(/** @type {Bar[]} */ bars, /** @type {number[]} */ mins, /** @type {number} */ L, /** @type {number} */ from, /** @type {number} */ U) {
  for (let i = Math.max(1, from); i < bars.length - 1; i += 1) {
    if (mins[i] > LAST_MIN) return -1;
    const b = bars[i];
    if (!(b.l <= L && L <= b.h)) continue;
    const pc = bars[i - 1].c;
    if (pc === L) continue;
    const above = pc > L;
    const end = Math.min(bars.length - 1, i + WITHIN);
    for (let j = i; j <= end; j += 1) {
      const c = bars[j].c;
      if (above ? c <= L - U : c >= L + U) return (above ? 0 : 3) + 1;
      if (above ? c >= L + U : c <= L - U) return above ? 0 : 3;
    }
    return (above ? 0 : 3) + 2;
  }
  return -1;
}

// one row of counts per kind and date: two groups of six (side × outcome): the level's tests and its mirror's
const REAL = 0;
const MIRROR = 6;
const newAcc = () => ({ keys: new Map(), dates: new Set(), stocks: new Set() });
function note(/** @type {NewAccOut} */ acc, /** @type {string} */ key, /** @type {string} */ date, /** @type {number} */ real, /** @type {number} */ mirror) {
  if (real < 0 && mirror < 0) return;
  let m = acc.keys.get(key);
  if (!m) acc.keys.set(key, (m = new Map()));
  let a = m.get(date);
  if (!a) m.set(date, (a = new Uint16Array(12)));
  if (real >= 0) a[REAL + real] += 1;
  if (mirror >= 0) a[MIRROR + mirror] += 1;
}

/** One stock's sessions tested: every level and every zone, each beside its mirror price. */
function benchStock(/** @type {NewAccOut} */ acc, /** @type {string} */ symbol, /** @type {Bar[] | null} */ rawBars, /** @type {{ sessions?: SRow[] | null }} */ { sessions = null } = {}) {
  const S = sessions || sessionsOf(/** @type {Bar[]} */ (rawBars));
  for (let k = 21; k < S.length; k += 1) {
    const day = S[k];
    if (day.bars.length < 30) continue;
    const base = levelsFor(S, k, day.date, day.o);
    if (!base) continue;
    const { adr } = base;
    const U = UNIT * adr;
    const bars = day.bars;
    const mins = bars.map((b) => minOf(b.t));
    const first = Math.max(1, mins.findIndex((m) => m >= FIRST)); // the first bar from 9:30 on
    const pair = (/** @type {string} */ key, /** @type {number} */ price, /** @type {number} */ from) => {
      const c = bars[from - 1].c; // the price when the test starts: the mirror is taken about it
      if (price === c) return;
      note(acc, key, day.date, test(bars, mins, price, from, U), test(bars, mins, (c * c) / price, from, U));
    };
    for (const lv of base.levels) pair(lv.kind, lv.price, first);
    for (const lv of formed(bars)) pair(lv.kind, lv.price, lv.from);
    for (const lv of trialFor(S, k, adr)) pair(lv.kind, lv.price, first);
    for (const lv of formedTrial(bars)) pair(lv.kind, lv.price, lv.from);
    for (const z of cluster(base.levels, adr)) pair(`zone:${Math.min(3, z.sources)}`, z.price, first);
    acc.dates.add(day.date);
    acc.stocks.add(symbol);
  }
  return acc;
}

/**
 * The verdicts: each kind of level, and the zones by confluence, against their mirror prices.
 * @returns {ReportResult}
 */
function report(/** @type {NewAccOut} */ acc, /** @type {{ split?: number }} */ { split = 0.7 } = {}) {
  const dates = [...acc.dates].sort();
  if (dates.length < 30) return { version: VERSION, available: false, reason: `Too few sessions tested: ${dates.length} (needs 30).`, rows: [], zones: [] };
  const cut = dates[Math.floor(dates.length * split)];
  const parts = { all: () => true, earlier: (/** @type {string} */ d) => d < cut, latest: (/** @type {string} */ d) => d >= cut };
  // how mirror prices held from above and from below, over every kind: the correction for a level whose mirror is tested
  // from the other side (supports and resistances need not behave alike)
  /** @type {Record<string, Side>} */ const sides = {};
  for (const [name, inPart] of Object.entries(parts)) {
    const c = [0, 0, 0, 0]; // [held from above, decided from above, held from below, decided from below]
    for (const id of Object.keys(KINDS)) {
      for (const [date, a] of acc.keys.get(id) || []) {
        if (!inPart(date)) continue;
        c[0] += a[MIRROR];
        c[1] += a[MIRROR] + a[MIRROR + 1];
        c[2] += a[MIRROR + 3];
        c[3] += a[MIRROR + 4] + a[MIRROR + 3];
      }
    }
    const above = c[1] ? c[0] / c[1] : null;
    const below = c[3] ? c[2] / c[3] : null;
    sides[name] = { tests: c[1] + c[3], rate: c[1] + c[3] ? (c[0] + c[2]) / (c[1] + c[3]) : null, above, below, gap: c[1] >= 500 && c[3] >= 500 ? /** @type {number} */ (above) - /** @type {number} */ (below) : 0 };
  }
  // one group's sums over a part: [held, decided, decided from above, undecided]
  const sum = (/** @type {Map<string, Uint16Array>} */ m, /** @type {number} */ g, /** @type {(d: string) => boolean} */ inPart) => {
    const o = [0, 0, 0, 0];
    for (const [date, a] of m) {
      if (!inPart(date)) continue;
      o[0] += a[g] + a[g + 3];
      o[1] += a[g] + a[g + 1] + a[g + 3] + a[g + 4];
      o[2] += a[g] + a[g + 1];
      o[3] += a[g + 2] + a[g + 5];
    }
    return o;
  };
  // the edge of a part: the level's hold rate less its mirrors', with each side's own base rate taken out
  /** @returns {Shape} */
  const figures = (/** @type {Map<string, Uint16Array>} */ m, /** @type {string} */ part) => {
    const r = sum(m, REAL, /** @type {Record<string, (d: string) => boolean>} */ (parts)[part]);
    const x = sum(m, MIRROR, /** @type {Record<string, (d: string) => boolean>} */ (parts)[part]);
    if (!r[1] || !x[1]) return /** @type {Shape} */ ({ tests: 0, levelTests: r[1], mirrorTests: x[1] });
    const gap = sides[part].gap;
    const edge = (r[0] - gap * r[2]) / r[1] - (x[0] - gap * x[2]) / x[1];
    return /** @type {Shape} */ ({ tests: Math.min(r[1], x[1]), levelTests: r[1], mirrorTests: x[1], holdPct: r1((r[0] / r[1]) * 100), mirrorPct: r1((x[0] / x[1]) * 100), edgePct: r1(edge * 100), undecidedPct: r1((r[3] / (r[1] + r[3])) * 100) });
  };
  const row = (/** @type {string} */ key, /** @type {string} */ name, /** @type {string} */ family) => {
    const m = acc.keys.get(key);
    if (!m) return null;
    const all = figures(m, "all");
    if (!all.levelTests) return null;
    const r = sum(m, REAL, parts.all);
    const x = sum(m, MIRROR, parts.all);
    let t = null;
    let D = 0;
    if (r[1] && x[1]) {
      // the difference of two rates, linearized, with dates as clusters
      const gap = sides.all.gap;
      const pr = (r[0] - gap * r[2]) / r[1];
      const px = (x[0] - gap * x[2]) / x[1];
      let ss = 0;
      for (const [, a] of m) {
        const rd = a[REAL] + a[REAL + 1] + a[REAL + 3] + a[REAL + 4];
        const xd = a[MIRROR] + a[MIRROR + 1] + a[MIRROR + 3] + a[MIRROR + 4];
        if (!rd && !xd) continue;
        const rh = a[REAL] + a[REAL + 3] - gap * (a[REAL] + a[REAL + 1]);
        const xh = a[MIRROR] + a[MIRROR + 3] - gap * (a[MIRROR] + a[MIRROR + 1]);
        const z = (rh - pr * rd) / r[1] - (xh - px * xd) / x[1];
        ss += z * z;
        D += 1;
      }
      const se = D > 1 ? Math.sqrt((D / (D - 1)) * ss) : null;
      t = Number(se) > 0 ? (pr - px) / Number(se) : null;
    }
    const earlier = figures(m, "earlier");
    const latest = figures(m, "latest");
    const both = (/** @type {number} */ sign) => num(earlier.edgePct) && num(latest.edgePct) && earlier.edgePct * sign > 0 && latest.edgePct * sign > 0;
    let verdict = "not proven";
    let why;
    if (all.tests < PASS.tests || D < PASS.sessions) why = `Too few: ${all.levelTests} decided tests of the level and ${all.mirrorTests} of its mirror over ${D} sessions (needs ${PASS.tests} over ${PASS.sessions}).`;
    else if (num(t) && t >= PASS.t && all.edgePct > 0 && both(1)) {
      verdict = HOLDS;
      why = `Held ${all.holdPct}% of ${all.levelTests} first tests against ${all.mirrorPct}% for its mirror price (edge ${all.edgePct} points, t ${r2(t)}), ahead in both parts. A measured past, not a promise.`;
    } else if (num(t) && t <= -PASS.t && all.edgePct < 0 && both(-1)) {
      verdict = BREAKS;
      why = `Held only ${all.holdPct}% of ${all.levelTests} first tests against ${all.mirrorPct}% for its mirror price (edge ${all.edgePct} points, t ${r2(t)}): the price goes through it more easily than through a price with no level.`;
    } else why = `Held ${all.holdPct}% against ${all.mirrorPct}% for its mirror price (edge ${all.edgePct} points, t ${r2(t) ?? "—"}): chance explains it, or the two parts disagree.`;
    return { id: key, name, family, ...all, holdRange: ST.wilson(r[0], r[1]), t: r2(t), sessions: D, earlier, latest, verdict, why };
  };
  const rows = /** @type {Shape[]} */ (Object.entries(KINDS)
    .map(([id, [name, fam]]) => row(id, name, FAMILIES[fam]))
    .filter(Boolean));
  const zones = /** @type {Shape[]} */ ([1, 2, 3].map((c) => row(`zone:${c}`, c === 1 ? "One source on its own" : c === 2 ? "Two independent sources agree" : "Three or more independent sources agree", "Confluence")).filter(Boolean));
  // sixty-odd kinds tried at once: the stricter reading counts that (bench.js holm); the plain verdict stays as it is
  holm([...rows, ...zones], { passWord: HOLDS, tOf: (/** @type {Shape} */ r) => r.t, dfOf: (/** @type {Shape} */ r) => (r.sessions || 0) - 1 });
  for (const r of [...rows, ...zones]) /** @type {Strict} */ (r.strict).why = /** @type {Strict} */ (r.strict).why.replace("the plain bench", "the plain test").replace("engines tried", "kinds of level tried");
  // the kinds on trial: judged by the same rule; their stricter reading counts them among everything tried, and leaves the
  // reading of the kinds above as it was
  const trial = /** @type {Shape[]} */ (Object.entries(TRIAL)
    .map(([id, [name, fam]]) => row(id, name, FAMILIES[fam]))
    .filter(Boolean));
  if (trial.length) {
    holm([...[...rows, ...zones].map((r) => ({ ...r })), ...trial], { passWord: HOLDS, tOf: (/** @type {Shape} */ r) => r.t, dfOf: (/** @type {Shape} */ r) => (r.sessions || 0) - 1 });
    for (const r of trial) /** @type {Strict} */ (r.strict).why = /** @type {Strict} */ (r.strict).why.replace("the plain bench", "the plain test").replace("engines tried", "kinds of level tried");
  }
  const pc = (/** @type {number | null} */ x) => (num(x) ? r1(x * 100) : null);
  return {
    version: VERSION,
    available: true,
    trial,
    sessions: dates.length,
    from: dates[0],
    to: dates[dates.length - 1],
    cut,
    stocks: acc.stocks.size,
    rules: { unit: UNIT, near: NEAR, within: WITHIN, pass: PASS, test: "First touch from 9:30 (10:15 for the initial balance) to 2:30 PM; holds when a 5-minute close moves 0.15 of the average daily range back before one closes that far through, within two hours. Set against the level's mirror price: the same distance from the price when the test starts, on the other side." },
    control: { tests: sides.all.tests, holdPct: pc(sides.all.rate), asSupportPct: pc(sides.all.above), asResistancePct: pc(sides.all.below), latestHoldPct: pc(sides.latest.rate) },
    rows,
    zones,
  };
}

/**
 * The map for a stock now: zones above and below the price, each with its members and what was measured for it.
 * @param rawBars  5-minute bars (history plus today's so far)   @param rec the bench's `levels` record (or null)
 * @param today    the IST date now (a last session of that date is "today"; otherwise the map is for the next session)
 * @returns {MapNowResult}
 */
function mapNow(/** @type {Bar[] | null} */ rawBars, /** @type {ReportOut | null} */ rec = null, /** @type {{ today?: string | null, sessions?: SessionsOfRow[] | null }} */ { today = null, sessions = null } = {}) {
  const S = sessions || sessionsOf(/** @type {Bar[]} */ (rawBars));
  if (S.length < 22) return { version: VERSION, available: false, reason: "Too little price history for a level map yet." };
  const last = S[S.length - 1];
  const live = today ? last.date === today : last.bars.length < 75;
  const k = live ? S.length - 1 : S.length;
  // 30 Dec 2026: not live, the map is for the NEXT SESSION, so "last week" and "last month" are counted from that day. It was
  // counted from the calendar day: on Saturday 31 October the map gave the week before last and September's high and low, and
  // changed on Monday morning.
  const after = today && today > last.date ? today : last.date;
  const date = live ? last.date : after !== last.date && NH.isTradingDay(after) ? after : NH.nextTradingDay(after);
  const base = levelsFor(S, k, date, live ? last.o : null);
  if (!base) return { version: VERSION, available: false, reason: "Too little price history for a level map yet." };
  const price = last.c;
  const { adr } = base;
  const byId = new Map([...((rec && rec.rows) || []), ...((rec && rec.trial) || [])].map((r) => [r.id, r]));
  const zoneRow = (/** @type {number} */ c) => ((rec && rec.zones) || []).find((r) => r.id === `zone:${Math.min(3, c)}`) || null;
  const ok = (/** @type {Shape | null} */ r) => Boolean(r && r.verdict === HOLDS && (!r.strict || r.strict.pass));
  // a kind on trial is drawn only once the bench says it holds
  const proven = (/** @type {{ kind: string }} */ lv) => ok(byId.get(lv.kind) || null);
  const all = [...base.levels, ...(live ? formed(last.bars) : []), ...trialFor(S, k, adr).filter(proven), ...(live ? formedTrial(last.bars).filter(proven) : [])];
  const zones = cluster(all, adr).map((z) => {
    // the members, proven ones first (the strongest measured edge leading)
    const edgeOf = (/** @type {{ id: string, name: string, row: Shape | null }} */ m) => (ok(m.row) ? 1000 + (/** @type {Shape} */ (m.row).latest.edgePct || 0) : 0);
    const members = [...new Set(z.kinds)].map((id) => ({ id, name: NAMES[id][0], row: byId.get(id) || null })).sort((a, b) => edgeOf(b) - edgeOf(a));
    const best = ok(members[0].row) ? members[0] : null;
    const zr = zoneRow(z.sources);
    const src = best ? best.row : ok(zr) ? zr : null;
    const any = src || zr || members.map((m) => m.row).find(Boolean) || null;
    return {
      price: r2(z.price),
      low: r2(z.low),
      high: r2(z.high),
      side: z.price < price ? "support" : "resistance",
      awayPct: r2(((z.price - price) / price) * 100),
      awayAdr: r2(Math.abs(z.price - price) / adr),
      names: members.map((m) => m.name),
      families: z.families,
      sources: z.sources,
      proven: Boolean(src),
      provenBy: best ? best.name : src ? src.name : null,
      holdPct: src ? src.latest.holdPct : null, // the latest part: sessions no verdict was tuned on
      mirrorPct: any && any.latest ? any.latest.mirrorPct ?? null : null,
      tests: src ? src.latest.tests : 0,
      breaksMore: members.some((m) => m.row && m.row.verdict === BREAKS),
    };
  });
  const near = (/** @type {string} */ side) =>
    zones
      .filter((z) => z.side === side && z.awayAdr <= 3)
      .sort((a, b) => a.awayAdr - b.awayAdr)
      .slice(0, 5);
  return {
    version: VERSION,
    available: true,
    forSession: live ? "today" : "the next session",
    price: r2(price),
    adr: r2(adr),
    adrPct: r2((adr / price) * 100),
    measured: Boolean(rec && rec.available),
    resistances: near("resistance"),
    supports: near("support"),
    note: rec && rec.available ? `Hold rates are from ${rec.from} to ${rec.to} over ${rec.stocks} stocks, each set against the level's mirror price (those held ${/** @type {Control} */ (rec.control).holdPct}%). A measured past, not a promise: holding is where the price stopped, not that a trade from there paid.` : "Not measured yet: the bench runs once a day outside market hours.",
  };
}

module.exports = { VERSION, FAMILIES, KINDS, TRIAL, trialFor, formedTrial, SOURCE, HOLDS, NEAR, PASS, sessionsOf, roundStep, levelsFor, formed, cluster, test, newAcc, benchStock, report, mapNow };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof report>>} ReportOut */
/** @typedef {{ date: string, wk: string, mo: string, bars: Bar[], o: number, h: number, l: number, c: number, v: number }} SRow */
/** @typedef {NonNullable<ReturnType<typeof newAcc>>} NewAccOut */
/** @typedef {{ id?: string, name?: string, family?: string, tests: number, levelTests: number, mirrorTests: number, holdPct?: number, mirrorPct?: number, edgePct: number, undecidedPct?: number, holdRange?: number[], t?: number | null, sessions?: number, earlier?: Shape, latest: Shape, verdict?: string, why?: string, strict?: Strict }} Shape */
/** @typedef {{ pass: boolean, p: number, family: number, why: string }} Strict */
/** @typedef {NonNullable<ReturnType<typeof sessionsOf>>[number]} SessionsOfRow */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof mapNow>>["resistances"]>[number] & { touchPct?: number }} MapNowResistance */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof mapNow>>["supports"]>[number] & { touchPct?: number }} MapNowSupport */
/** @typedef {{ low: number, high: number, last: number, sum: number, kinds: string[] }} Zone */
/** @typedef {{ tests: number, rate: number | null, above: number | null, below: number | null, gap: number }} Side */
/** @typedef {NonNullable<ReturnType<typeof mapNow>>} MapNowOut */
/** @typedef {{ version: string, available: boolean, sessions?: number, from?: string, to?: string, cut?: string, stocks?: number, rules?: Rules, control?: Control, rows: Shape[], zones: Shape[], trial?: Shape[], reason?: string }} ReportResult */
/** @typedef {{ unit: number, near: number, within: number, pass: { tests: number, sessions: number, t: number }, test: string }} Rules */
/** @typedef {{ tests: number, holdPct: number | null, asSupportPct: number | null, asResistancePct: number | null, latestHoldPct: number | null }} Control */
/** @typedef {{ version: string, available: boolean, forSession?: string, price?: number, adr?: number, adrPct?: number, measured?: boolean, resistances?: Resistance[], supports?: Resistance[], note?: string, reason?: string }} MapNowResult */
/** @typedef {{ price: number, low: number, high: number, side: string, awayPct: number, awayAdr: number, names: string[], families: number, sources: number, proven: boolean, provenBy: string | null | undefined, holdPct: number | null | undefined, mirrorPct: number | null, tests: number, breaksMore: boolean }} Resistance */
