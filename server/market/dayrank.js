"use strict";
// The learned ranking (30 December 2026) — docs/architecture/54-the-learned-ranking.md.
//
// Every other score on this desk is a sum of points somebody chose by hand. This one is learned, from what the stocks did next.
//
//   ASKED     at 10:15 and 11:15 AM: which stock will do best, and which worst, against the average stock until the square-off?
//             Hours, not minutes: a round trip costs about 0.12%, and only a move of hours is large enough to pay it
//   READS     what was known at that minute, each figure as the stock's place among all of them: the gap, the day so far, the last
//             hour, volume against the stock's own usual volume by then, the distance from VWAP, where in its range it stands, how
//             much of a usual day's range is used, the last 1, 5, 20 and 60 sessions, its sector, and what kind of day the market has
//   LEARNS    small decision trees (market/boost.js), three sets of them averaged, on the stock's move beyond the average stock's
//   HONEST    walk-forward: the sessions of each block are ranked by trees that saw only earlier ones. Two forms, fixed before the
//             first result was seen: the day's first against its last at 10:15, and at 11:15. Costs, slippage and the stop are paid
//   ITS STATE on paper until market/proof.js says otherwise. Until then it changes no score, no list and no word on the desk
//
// The same functions rank in the evening's replay and live. Pure: no clock, no network, no record, no order.

const { exitMinFor } = require("./session");
const { sectorOf } = require("./sectors");
const { edgesOf, binOf, growTree, treeAtFlat, treeAt, rng } = require("./boost");

const RULE = {
  version: 3, // 3: without sessions whose stored bars are broken (robot/rescale.js); 2: each past day on the stocks that counted that day (market/asof.js)
  times: [615, 675], // 10:15 and 11:15 AM
  look: 61, // sessions behind the longest figure
  usual: 20, // sessions behind the usual volume
  stop: 0.75, // of a usual day's range
  stopMin: 1, // %
  stopMax: 4,
  notional: 100000,
  slipPct: 0.02,
  stressPct: 0.05,
  minStocks: 40,
  first: 250, // sessions learned from before the first ranking
  block: 42, // sessions ranked by one learning
  seeds: 3,
  trees: 60,
  tree: { minLeaf: 400, l2: 200, lr: 0.08 },
  rows: 0.7, // of the rows, for each tree
  cols: 0.5, // of the figures
  clip: 3,
};
const IST = 5.5 * 3600000;
const OPEN = 555;
const { num, z3: r3 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.round(((t + IST) % 86400000) / 60000);
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const lim = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, x));
const logOf = (/** @type {number} */ x) => Math.log(lim(x, 0.05, 20));

/** The names of the figures, in their order. */
const RANKED = ["gap", "day", "move", "hour", "first", "volume", "vwap", "place", "used", "r1", "r5", "r20", "r60", "high60", "low60", "volume1", "range", "size", "place1", "move×volume", "gap×day", "hour×volume", "day×r5", "gap size", "sector", "against sector"];
const MARKET = ["market move", "spread of moves", "market volume", "market range"];
const NAMES = [...RANKED, ...MARKET];

/* ------------------------------------------------------------------------------------------- what is known when */

/**
 * The day so far at minute T from its bars: null unless the bar that ends at T is there.
 * @returns {NowRow | null}
 */
function soFar(/** @type {Bar[]} */ bars, /** @type {number} */ T) {
  let v = 0;
  let pv = 0;
  let h = -Infinity;
  let l = Infinity;
  let end = null;
  let hour = null;
  let first = null;
  const step = bars.length > 1 ? Math.round((bars[1].t - bars[0].t) / 60000) : 5;
  if (!bars.length || minOf(bars[0].t) !== OPEN) return null;
  for (const b of bars) {
    const m = minOf(b.t);
    if (m + step > T) break;
    v += b.v || 0;
    pv += ((b.h + b.l + b.c) / 3) * (b.v || 0);
    h = Math.max(h, b.h);
    l = Math.min(l, b.l);
    if (hour === null && m >= T - 60) hour = b.o;
    if (m + step <= 615) first = b.c;
    if (m + step === T) end = b.c;
  }
  return end === null ? null : { o: bars[0].o, c: end, h, l, v, vwap: v > 0 ? pv / v : null, hour, first };
}

/** What was known the evening before session k. @param days - [{ date, o, h, l, c, v, so: [volume by each time] }] */
function pastOf(/** @type {Day[]} */ days, /** @type {number} */ k) {
  if (k < RULE.look) return null;
  const a = k - 1;
  const c = days[a].c;
  let tr = 0;
  for (let i = a - 13; i <= a; i += 1) tr += (Math.max(days[i].h, days[i - 1].c) - Math.min(days[i].l, days[i - 1].c)) / days[i].c;
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = a - 59; i <= a; i += 1) {
    hi = Math.max(hi, days[i].h);
    lo = Math.min(lo, days[i].l);
  }
  let vol = 0;
  let turn = 0;
  const usual = RULE.times.map(() => 0);
  const seen = RULE.times.map(() => 0);
  for (let i = a - RULE.usual + 1; i <= a; i += 1) {
    vol += days[i].v;
    turn += days[i].v * days[i].c;
    days[i].so.forEach((x, q) => {
      if (!num(x)) return;
      usual[q] += x;
      seen[q] += 1;
    });
  }
  const atr = tr / 14;
  const back = (/** @type {number} */ n) => c / days[a - n].c - 1;
  if (!(atr > 0) || !(vol > 0)) return null;
  return {
    c,
    atr,
    r1: back(1) / atr,
    r5: back(5) / atr / 2.2,
    r20: back(20) / atr / 4.5,
    r60: back(60) / atr / 7.7,
    high60: (c / hi - 1) / atr / 5,
    low60: (c / lo - 1) / atr / 5,
    volume1: logOf(days[a].v / (vol / RULE.usual)),
    size: Math.log(Math.max(1, turn / RULE.usual)),
    place1: (2 * c - days[a].h - days[a].l) / Math.max(1e-9, days[a].h - days[a].l),
    usual: usual.map((x, q) => (seen[q] >= RULE.usual / 2 ? x / seen[q] : null)),
  };
}

/** A stock's own figures at time q, before it is set against the others. Null for a jump that is no gap (a split, a bad print). */
function rawOf(/** @type {Past} */ past, /** @type {NowRow} */ now, /** @type {number} */ q) {
  if (!past || !now || !(Number(past.usual[q]) > 0)) return null;
  const { atr } = past;
  const jump = now.o / past.c - 1;
  if (Math.abs(jump) > 0.2) return null;
  const x = /** @type {Shape} */ ({
    gap: jump / atr,
    day: (now.c / now.o - 1) / atr,
    move: (now.c / past.c - 1) / atr,
    hour: (now.c / (now.hour || now.o) - 1) / atr,
    first: ((now.first || now.c) / now.o - 1) / atr,
    volume: logOf(now.v / /** @type {number} */ (past.usual[q])),
    vwap: now.vwap ? (now.c / now.vwap - 1) / atr : 0,
    place: (2 * now.c - now.h - now.l) / Math.max(1e-9, now.h - now.l),
    used: (now.h / now.l - 1) / atr,
    range: Math.log(atr),
  });
  for (const k of /** @type {const} */ (["r1", "r5", "r20", "r60", "high60", "low60", "volume1", "size", "place1"])) x[k] = past[k];
  x["move×volume"] = x.move * x.volume;
  x["gap×day"] = x.gap * x.day;
  x["hour×volume"] = x.hour * x.volume;
  x["day×r5"] = x.day * Math.sign(x.r5);
  x["gap size"] = Math.abs(x.gap);
  return Object.values(x).every(num) ? x : null;
}

/**
 * All stocks of one minute set against each other. @param list - [{ symbol, x: rawOf(…), more }] @returns Float32Array, a row of NAMES.length a stock
 * @param extra names of further figures each row carries in `more` (market/newinfo.js); a stock without one stands in the middle of it
 */
function relate(/** @type {{ symbol: string, x: Shape, more?: Record<string, number | null> | null }[]} */ list, /** @type {string[]} */ extra = []) {
  const n = list.length;
  const f = NAMES.length + extra.length;
  const F = new Float32Array(n * f);
  /** @type {Map<string, { sum: number, n: number }>} */ const by = new Map();
  for (const r of list) {
    const s = sectorOf(r.symbol);
    if (s === "Other") continue;
    const e = /** @type {{ sum: number, n: number }} */ (by.get(s) || by.set(s, { sum: 0, n: 0 }).get(s));
    e.sum += r.x.move;
    e.n += 1;
  }
  const moves = list.map((r) => r.x.move);
  const all = /** @type {number} */ (mean(moves)); // null only for no stocks, and then nothing below reads it
  for (const r of list) {
    const e = by.get(sectorOf(r.symbol));
    const peers = e && e.n >= 3 ? (e.sum - r.x.move) / (e.n - 1) : all;
    r.x.sector = peers;
    r.x["against sector"] = r.x.move - peers;
  }
  const order = Array.from({ length: n }, (_, i) => i);
  RANKED.forEach((name, j) => {
    order.sort((a, b) => /** @type {Record<string, number>} */ (list[a].x)[name] - /** @type {Record<string, number>} */ (list[b].x)[name] || a - b);
    order.forEach((i, place) => (F[i * f + j] = n > 1 ? place / (n - 1) - 0.5 : 0));
  });
  const kind = [all, Math.sqrt(/** @type {number} */ (mean(moves.map((m) => (m - all) ** 2)))), mean(list.map((r) => r.x.volume)), mean(list.map((r) => r.x.range))];
  for (let i = 0; i < n; i += 1) kind.forEach((v, j) => (F[i * f + RANKED.length + j] = /** @type {number} */ (v)));
  extra.forEach((name, j) => {
    const of = (/** @type {number} */ i) => (list[i].more || {})[name];
    const has = order.filter((i) => num(of(i))).sort((a, b) => Number(of(a)) - Number(of(b)) || a - b);
    has.forEach((i, place) => (F[i * f + NAMES.length + j] = has.length > 1 ? place / (has.length - 1) - 0.5 : 0));
  });
  return F;
}

/* ------------------------------------------------------------------------------------------- what came of it */

/** One side taken at the open of the bar that starts at T, out at the stop or the square-off time, % after charges. Null without that bar. */
function leg(/** @type {string} */ date, /** @type {Bar[]} */ bars, /** @type {number} */ T, /** @type {number} */ s, /** @type {number} */ stopPct, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost, /** @type {number} */ out = exitMinFor(date)) {
  const j0 = bars.findIndex((b) => minOf(b.t) === T);
  if (j0 < 0) return null;
  const entry = bars[j0].o;
  const stop = entry * (1 - (s * stopPct) / 100);
  let px = null;
  for (let j = j0; j < bars.length && px === null; j += 1) {
    const b = bars[j];
    if (minOf(b.t) >= out) px = b.o;
    else if (s > 0 ? b.l <= stop : b.h >= stop) px = s > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop);
  }
  if (px === null) px = bars[bars.length - 1].c;
  const gross = ((px - entry) * s * 100) / entry;
  const paid = (cost(entry, px, RULE.notional / entry, s > 0) / RULE.notional) * 100;
  return { gross, net: gross - paid - 2 * RULE.slipPct, stress: gross - paid - 2 * RULE.stressPct };
}
const stopOf = (/** @type {number} */ atr) => lim(RULE.stop * atr * 100, RULE.stopMin, RULE.stopMax);

/**
 * One stock's sessions as the learner needs them. @param days - [{ date, b }] oldest first (market/wideshots.js daysOf)
 * Returns { rows: [{ date, q, x, y, atr, up, down }], tail } — y: the move to the way out, % ; tail: what the next session needs
 */
function rowsOf(/** @type {string} */ symbol, /** @type {Day[]} */ days, /** @type {(entry: number, exit: number, qty: number, long: boolean) => number} */ cost, /** @type {{ from?: string }} */ { from = "" } = {}) {
  const d = days
    .filter((z) => z.b.length > 1 && minOf(z.b[0].t) === OPEN)
    .map((z) => {
      const so = RULE.times.map((T) => soFar(z.b, T));
      return { date: z.date, b: z.b, o: z.b[0].o, h: z.h, l: z.l, c: z.c, v: z.v, now: so, so: so.map((s) => (s ? s.v : null)) };
    });
  /** @type {ListRow[]} */ const rows = [];
  for (let k = RULE.look; k < d.length; k += 1) {
    if (d[k].date <= from) continue;
    const past = pastOf(d, k);
    if (!past) continue;
    RULE.times.forEach((T, q) => {
      const x = rawOf(past, /** @type {NowRow} */ (d[k].now[q]), q);
      if (!x) return;
      const wide = leg(d[k].date, d[k].b, T, 1, 1e6, () => 0);
      const stop = stopOf(past.atr);
      if (wide) rows.push({ symbol, date: d[k].date, q, x, y: wide.gross, atr: past.atr * 100, stop, up: leg(d[k].date, d[k].b, T, 1, stop, cost), down: leg(d[k].date, d[k].b, T, -1, stop, cost) });
    });
  }
  const next = d.length >= RULE.look ? pastOf(d, d.length) : null;
  return { rows, tail: next ? { date: d[d.length - 1].date, ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, Array.isArray(v) ? v.map((z) => (z === null ? null : Math.round(z))) : Number(v.toPrecision(7))])) } : null };
}

/** The rows of one time, grouped by session with the stocks set against each other. Returns [{ date, F, y (against the average), rows }] oldest first */
function sessionsOf(/** @type {ListRow[]} */ rows, /** @type {number} */ q, /** @type {string[]} */ extra = []) {
  /** @type {Map<string, ListRow[]>} */ const by = new Map();
  for (const r of rows) if (r.q === q) /** @type {ListRow[]} */ (by.get(r.date) || by.set(r.date, []).get(r.date)).push(r);
  /** @type {OutRow[]} */ const out = [];
  for (const date of [...by.keys()].sort()) {
    const list = /** @type {ListRow[]} */ (by.get(date));
    if (list.length < RULE.minStocks) continue;
    const u = list.map((r) => r.y / r.atr);
    const m = mean(u);
    out.push({ date, rows: list, F: relate(list, extra), y: Float32Array.from(u, (z) => lim(z - /** @type {number} */ (m), -RULE.clip, RULE.clip)) });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------- learning */

/** Trees taught on these sessions. Returns [[tree, …], …], one list a seed */
async function teach(/** @type {OutRow[]} */ sessions, /** @type {TeachArgs} */ { seeds = RULE.seeds, trees = RULE.trees, tree = RULE.tree, pause = async () => {} } = {}) {
  const n = sessions.reduce((/** @type {number} */ a, s) => a + s.y.length, 0);
  const f = n ? sessions.reduce((/** @type {number} */ a, s) => a + s.F.length, 0) / n : NAMES.length;
  const F = new Float32Array(n * f);
  const y = new Float32Array(n);
  let o = 0;
  for (const s of sessions) {
    F.set(s.F, o * f);
    y.set(s.y, o);
    o += s.y.length;
  }
  const edges = edgesOf(/** @type {Float64Array} */ (/** @type {unknown} */ (F)), n, f, 16);
  const Bn = new Uint8Array(n * f);
  for (let i = 0; i < n; i += 1) for (let j = 0; j < f; j += 1) Bn[i * f + j] = binOf(edges[j], F[i * f + j]);
  /** @type {Tree[][]} */ const out = [];
  for (let seed = 1; seed <= seeds; seed += 1) {
    const rand = rng(seed * 7919);
    const g = Float64Array.from(y);
    /** @type {Tree[]} */ const list = [];
    for (let t = 0; t < trees; t += 1) {
      /** @type {number[]} */ const idx = [];
      for (let i = 0; i < n; i += 1) if (rand() < RULE.rows) idx.push(i);
      /** @type {number[]} */ const cols = [];
      for (let j = 0; j < f; j += 1) if (rand() < RULE.cols) cols.push(j);
      const tr = growTree(Bn, f, edges, g, idx, cols, tree);
      list.push(tr);
      for (let i = 0; i < n; i += 1) g[i] -= treeAtFlat(tr, /** @type {Float64Array} */ (/** @type {unknown} */ (F)), i * f);
      if (t % 5 === 4) await pause();
    }
    out.push(list);
  }
  return out;
}
/** What the trees expect of each row beyond the average stock, in % (the stock's own range put back). */
function expect(/** @type {Tree[][]} */ model, /** @type {Float32Array} */ F, /** @type {number[]} */ atrs) {
  const f = F.length / Math.max(1, atrs.length);
  return atrs.map((/** @type {number} */ atr, /** @type {number} */ i) => {
    const x = F.subarray(i * f, (i + 1) * f);
    let s = 0;
    for (const list of model) for (const t of list) s += treeAt(t, /** @type {Float64Array} */ (/** @type {unknown} */ (x)));
    return (s / model.length) * atr;
  });
}

const placesOf = (/** @type {number[]} */ v) => {
  const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
  const p = new Array(v.length);
  order.forEach((i, k) => (p[i] = k));
  return p;
};
/** How far one order agrees with another: 1 the same, 0 not at all, −1 reversed. */
function agree(/** @type {number[]} */ a, /** @type {number[]} */ b) {
  const x = placesOf(a);
  const y = placesOf(b);
  const m = (a.length - 1) / 2;
  let up = 0;
  let sq = 0;
  for (let i = 0; i < a.length; i += 1) {
    up += (x[i] - m) * (y[i] - m);
    sq += (x[i] - m) ** 2;
  }
  return sq ? up / sq : 0;
}

/** One session ranked and traded: its first bought, its last sold short. Returns { date, n, R, stress, gross, net, long, short, ic } or null */
function dayOf(/** @type {Tree[][]} */ model, /** @type {OutRow} */ s) {
  const e = expect(
    model,
    s.F,
    s.rows.map((r) => r.atr)
  );
  let hi = 0;
  let lo = 0;
  e.forEach((v, i) => {
    if (v > e[hi]) hi = i;
    if (v < e[lo]) lo = i;
  });
  // a missing leg is sent back just below
  const legs = /** @type {[Leg, number][]} */ ([
    [s.rows[hi].up, s.rows[hi].stop],
    [s.rows[lo].down, s.rows[lo].stop],
  ]);
  if (hi === lo || legs.some(([l]) => !l)) return null;
  const of = (/** @type {keyof Leg} */ k) => mean(legs.map(([l]) => l[k]));
  return {
    date: s.date,
    n: 2,
    R: r3(mean(legs.map(([l, st]) => l.net / st))),
    stress: r3(mean(legs.map(([l, st]) => l.stress / st))),
    gross: r3(of("gross")),
    net: r3(of("net")),
    long: s.rows[hi].symbol,
    short: s.rows[lo].symbol,
    edge: r3((e[hi] - e[lo]) / 2), // what it expected of each of the two, %, before costs
    ic: r3(
      agree(
        e,
        s.rows.map((r) => r.y)
      )
    ),
  };
}

/** Every session ranked by trees that saw only the ones before its block. Returns [dayOf(…)] oldest first */
async function walk(/** @type {OutRow[]} */ sessions, /** @type {TeachArgs & { first?: number, block?: number, step?: ((text: string) => unknown) | null }} */ { first = RULE.first, block = RULE.block, step = null, ...opts } = {}) {
  const out = [];
  for (let at = first; at < sessions.length; at += block) {
    const model = await teach(sessions.slice(0, at), opts);
    for (const s of sessions.slice(at, at + block)) {
      const d = dayOf(model, s);
      if (d) out.push(d);
    }
    if (step) step(`the learned ranking: ${Math.min(sessions.length, at + block)} of ${sessions.length} sessions`);
  }
  return out;
}

/** The figures of a list of ranked sessions, and whether the ranking says anything at all (`ic`), costs aside. */
function sum(/** @type {NonNullable<ReturnType<typeof dayOf>>[]} */ days) {
  const n = days.length;
  if (!n) return { days: 0, gross: null, net: null, stress: null, t: null, won: null, worst: null, ic: null, icT: null };
  const tOf = (/** @type {number[]} */ a) => {
    const m = /** @type {number} */ (mean(a)); // not used with fewer than two
    const sd = a.length > 1 ? Math.sqrt(a.reduce((q, x) => q + (x - m) ** 2, 0) / (a.length - 1)) : 0;
    return sd > 1e-9 ? r3((m / sd) * Math.sqrt(a.length)) : null;
  };
  const net = days.map((d) => /** @type {number} */ (d.net));
  const third = Math.floor(n / 3);
  return {
    days: n,
    from: days[0].date,
    to: days[n - 1].date,
    gross: r3(mean(days.map((d) => /** @type {number} */ (d.gross)))),
    net: r3(mean(net)),
    stress: r3(mean(days.map((d) => /** @type {number} */ (d.stress)))),
    t: tOf(net),
    late: third ? r3(mean(net.slice(-third))) : null, // the newest third by itself
    won: Math.round((net.filter((x) => x > 0).length / n) * 100),
    worst: r3(net.reduce((/** @type {number} */ a, x) => Math.min(a, x), Infinity)),
    ic: r3(mean(days.map((d) => /** @type {number} */ (d.ic)))),
    icT: tOf(days.map((d) => /** @type {number} */ (d.ic))),
  };
}
/** Did the replay pay by more than luck allows two forms? Then it needs the shorter proof on new sessions, else the longer one. */
const passed = (/** @type {ReturnType<typeof sum>} */ p) => p.days >= 250 && Number(p.net) > 0 && Number(p.stress) > 0 && Number(p.late) > 0 && Number(p.t) >= 2.3;

/** Live: today's stocks ranked at time q. @param list - [{ symbol, past, now: soFar(…) }] Returns [{ symbol, expected, stop }] best first, or null */
function rankNow(/** @type {Tree[][]} */ model, /** @type {{ symbol: string, past: Past, now: NowRow }[]} */ list, /** @type {number} */ q) {
  /** @type {{ symbol: string, x: Shape, atr: number }[]} */ const seen = [];
  for (const z of list) {
    const x = rawOf(z.past, z.now, q);
    if (x) seen.push({ symbol: z.symbol, x, atr: z.past.atr * 100 });
  }
  if (seen.length < RULE.minStocks) return null;
  const e = expect(
    model,
    relate(seen),
    seen.map((z) => z.atr)
  );
  return seen.map((z, i) => ({ symbol: z.symbol, expected: r3(e[i]), stop: r3(stopOf(z.atr / 100)) })).sort((a, b) => Number(b.expected) - Number(a.expected) || (a.symbol < b.symbol ? -1 : 1));
}

/** Which figures the trees lean on: the share of their splits, largest first. */
function leansOn(/** @type {Tree[][]} */ model, /** @type {number} */ most = 6, /** @type {string[]} */ extra = []) {
  const names = [...NAMES, ...extra];
  const n = new Array(names.length).fill(0);
  let all = 0;
  for (const list of model)
    for (const t of list)
      for (const f of t.f)
        if (f >= 0) {
          n[f] += 1;
          all += 1;
        }
  return names.map((name, i) => ({ name, pct: all ? Math.round((n[i] / all) * 100) : 0 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, most);
}

module.exports = { RULE, NAMES, agree, soFar, rawOf, relate, leg, rowsOf, sessionsOf, teach, expect, dayOf, walk, sum, passed, rankNow, leansOn };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ date: string, b: Bar[], o: number, h: number, l: number, c: number, v: number, now?: (NowRow | null)[], so: (number | null)[], at?: Map<number, number> }} Day */
/** @typedef {{ o: number, c: number, h: number, l: number, v: number, vwap: number | null, hour: number | null, first: number | null }} NowRow */
/** @typedef {{ c: number, v: number, vwap: number, hi: number, lo: number, far: number }} SoRow */
/** @typedef {{ c: number, atr: number, r1: number, r5: number, r20: number, r60: number, high60: number, low60: number, volume1: number, size: number, place1: number, usual: (number | null)[] }} Past */
/** @typedef {{ symbol: string, date: string, q: number, x: Shape, y: number, atr: number, stop: number, up: Leg | null, down: Leg | null, more?: Record<string, number | null> | null }} ListRow */
/** @typedef {{ gap: number, day: number, move: number, hour: number, first: number, volume: number, vwap: number, place: number, used: number, range: number, r1: number, r5: number, r20: number, r60: number, high60: number, low60: number, volume1: number, size: number, place1: number, "move×volume": number, "gap×day": number, "hour×volume": number, "day×r5": number, "gap size": number, sector?: number, "against sector"?: number }} Shape */
/** @typedef {{ date: string, rows: ListRow[], F: Float32Array, y: Float32Array }} OutRow */
/** @typedef {import("./boost").GrowTreeOut} Tree */
/** @typedef {{ gross: number, net: number, stress: number }} Leg */
/** @typedef {{ seeds?: number, trees?: number, tree?: { minLeaf?: number, l2?: number, lr?: number }, pause?: () => unknown }} TeachArgs */
