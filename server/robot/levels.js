"use strict";
// The Level Book: what the NIFTY 100's own price levels have done, measured session by session.
//
//   STUDY    for one stock and one session, from that session's 5-minute bars and the levels the day before
//            gives it (yesterday's high, low and close, the floor pivots P, R1, S1, R2, S2) plus the two
//            that form in the session (the opening-range high and low, 9:15–9:30) and VWAP, every level's
//            first test after 9:30 is traded two ways on paper:
//              bounce  the level holds: entered at the level, stop 0.6 ATR beyond it, target 1.5 R
//              break   the level gives way: entered after a 5-minute close 0.2 ATR beyond it (within six
//                      bars of the test), stop 0.6 ATR back, target 1.5 R
//            out at the stop (first, when both fall in one bar), the target, or after two hours / 3:15 PM,
//            with charges taken off. The result is one row per test: R after costs.
//   BOOK     the rows of the last 60 sessions added up by kind of level, play and side, for all stocks
//            ("pooled") and for each stock on its own; a stock's own record is shrunk towards the pooled one
//            by its sample size, so a stock with three tests does not outrank a record of three thousand.
//   SUGGEST  for the next session, each stock's yesterday-derived levels, each as a bounce and as a break
//            from the side the price is on, ranked by the book's expected R; the rows say how many tests
//            they rest on and whether the stock's own record or the pooled one was used.
//   SKILL    each session, the book built from the sessions BEFORE it chooses its top levels for that
//            session; they are then marked against what those levels actually did that day, and against
//            the average level that day. A rising gap is what "getting more intelligent" means here:
//            counted out of sample, never assumed.
//
// Pure arithmetic: no AI, no network, no clock, no orders. A level's record is evidence with a sample
// size, never a promise about the next test.

const { num, r2, r3 } = require("../figures");
const IST = 5.5 * 3600 * 1000;
const minOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** @type {Record<string, string>} */ const KINDS = {
  pdh: "Yesterday's high",
  pdl: "Yesterday's low",
  pdc: "Yesterday's close",
  p: "Pivot point",
  r1: "R1",
  s1: "S1",
  r2: "R2",
  s2: "S2",
  orh: "Opening-range high",
  orl: "Opening-range low",
  vwap: "VWAP",
};
/** The levels a suggestion can name before the open (the opening range and VWAP do not exist yet). */
const PRE_OPEN = ["pdh", "pdl", "pdc", "p", "r1", "s1", "r2", "s2"];
const PLAYS = { bounce: "Holds", break: "Breaks" };

const RULE = 2; // how a test is filled; 2 (30 Dec 2026): a price that jumped past the level or the stop is the price that is paid
const STOP_ATR = 0.6;
const TARGET_R = 1.5;
const BREAK_ATR = 0.2;
const BREAK_WITHIN = 6;
const MAX_BARS = 24; // two hours of 5-minute bars
const FIRST = 570; // the opening range is the bars that began before 9:30; tests start there (by the clock since 28 Dec 2026)
const LAST_MIN = 14 * 60 + 30; // no test starts after 2:30 PM
const { exitMinFor } = require("../market/session");
const { standOf } = require("../market/standing");
// a test still open is closed at the last 5-minute bar before the broker's square-off on that day: 3:15 PM under the old
// rules, 3:10 PM since 3 August 2026
/** @type {Map<string, number>} */ const exitMemo = new Map();
const exitMinOf = (/** @type {number} */ ms) => {
  const date = new Date(ms + IST).toISOString().slice(0, 10);
  if (!exitMemo.has(date)) exitMemo.set(date, exitMinFor(date));
  return /** @type {number} */ (exitMemo.get(date));
};
const K_SHRINK = 8; // a stock's own record counts for this many pooled tests when shrunk
const WINDOW = 120; // sessions in the book (the stored year gives more than that; the older ones count for less than the recent)
const MIN_POOLED = 40;
const MIN_SESSIONS = 8; // fewer sessions than this are not worth a suggestion: the book shows none and the robot does not consult it

const keyOf = (/** @type {string} */ kind, /** @type {string} */ play, /** @type {string} */ side) => `${kind}|${play}|${side}`;

/** The levels one session starts with, from the session before it. */
function levelsFrom(/** @type {Prev | null} */ prev) {
  if (!prev || ![prev.h, prev.l, prev.c].every(num)) return null;
  const p = (prev.h + prev.l + prev.c) / 3;
  return { pdh: prev.h, pdl: prev.l, pdc: prev.c, p, r1: 2 * p - prev.l, s1: 2 * p - prev.h, r2: p + (prev.h - prev.l), s2: p - (prev.h - prev.l) };
}

/** The 5-minute range a stock usually has: the mean high-low of the bars given. */
function meanRange(/** @type {Bar[]} */ bars) {
  const xs = bars.filter((b) => num(b.h) && num(b.l)).map((b) => b.h - b.l);
  return xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : null;
}

/** Charges as a share of the entry price for a round trip (the caller passes its own estimate). */
function costR(/** @type {number} */ costPct, /** @type {number} */ entry, /** @type {number} */ risk) {
  return risk > 0 ? ((costPct / 100) * entry) / risk : 0;
}

/**
 * Walk the bars after an entry: out at the stop (first when both fall in one bar), the target, or the time.
 * Returns { r, why } the result in R before costs
 */
function walk(/** @type {Bar[]} */ bars, /** @type {number} */ from, /** @type {number} */ entry, /** @type {number} */ stop, /** @type {number} */ target, /** @type {number} */ dir) {
  const last = Math.min(bars.length - 1, from + MAX_BARS);
  for (let i = from; i <= last; i += 1) {
    const b = bars[i];
    const hitStop = dir > 0 ? b.l <= stop : b.h >= stop;
    const hitTarget = dir > 0 ? b.h >= target : b.l <= target;
    // squared off as this bar begins: at its open, before its high and low count (28 Dec 2026, finding N3)
    if (minOf(b.t) >= exitMinOf(b.t)) return { r: (dir * (b.o - entry)) / Math.abs(entry - stop), why: "time", bar: i };
    // opened beyond the stop: filled at the open, not at the stop's own price
    if (hitStop) return { r: Math.min(-1, (dir * (b.o - entry)) / Math.abs(entry - stop)), why: "stop", bar: i };
    if (hitTarget) return { r: TARGET_R, why: "target", bar: i };
  }
  const b = bars[last];
  return { r: (dir * (b.c - entry)) / Math.abs(entry - stop), why: "time", bar: last };
}

/**
 * Every level's first test of one session, traded both ways.
 * @param bars   that session's 5-minute bars, in order
 * @param prev   the session before it: { h, l, c }
 * @param opts - { costPct, atr5 (the stock's usual 5-minute range, for the first bars) }
 * Returns { levels, atr5, trials: [{ k, p, s, m, r, why }] }
 */
function studySession(/** @type {Bar[]} */ bars, /** @type {{ h: number, l: number, c: number }} */ prev, /** @type {{ costPct?: number, atr5?: number | null }} */ { costPct = 0.1, atr5 = null } = {}) {
  const lv = levelsFrom(prev);
  if (!lv || bars.length < 20) return { levels: lv, atr5, trials: [] };
  const first = bars.findIndex((b) => minOf(b.t) >= FIRST);
  if (first < 1) return { levels: lv, atr5, trials: [] }; // no trade before 9:30: no opening range to test
  const open = bars.slice(0, first);
  const orh = Math.max(...open.map((b) => b.h));
  const orl = Math.min(...open.map((b) => b.l));
  const base = { ...lv, orh, orl };
  const usual = num(atr5) && atr5 > 0 ? atr5 : meanRange(bars.slice(0, 12)) || 0;
  /** @type {TrialsBySymbolRow[]} */ const trials = [];
  /** @type {Set<string>} */ const seen = new Set();
  let pv = 0;
  let vol = 0;
  /** @type {number[]} */ const vw = [];
  for (const b of bars) {
    const v = num(b.v) && b.v > 0 ? b.v : 1;
    pv += ((b.h + b.l + b.c) / 3) * v;
    vol += v;
    vw.push(pv / vol);
  }
  for (let i = first; i < bars.length - 2; i += 1) {
    const b = bars[i];
    if (minOf(b.t) > LAST_MIN) break;
    const prior = bars.slice(Math.max(0, i - 12), i);
    const atr = Math.max(meanRange(prior) || 0, usual * 0.6, b.c * 0.0004);
    if (!(atr > 0)) continue;
    const prevClose = bars[i - 1].c;
    for (const kind of Object.keys(KINDS)) {
      const L = kind === "vwap" ? vw[i - 1] : /** @type {Record<string, number>} */ (base)[kind];
      if (!num(L) || seen.has(kind) || !(b.l <= L && L <= b.h)) continue;
      seen.add(kind);
      const above = prevClose > L; // the price came down onto the level: a support test
      const risk = STOP_ATR * atr;
      const rc = costR(costPct, L, risk);
      // bounce: the level holds
      {
        const dir = above ? 1 : -1;
        const stop = L - dir * risk;
        const target = L + dir * TARGET_R * risk;
        // a limit at the level fills at the open when the bar opened beyond it, and the bar's own low (high) may already reach the stop
        const fill = dir > 0 ? Math.min(L, b.o) : Math.max(L, b.o);
        const gone = (fill - stop) * dir <= 0;
        const stoppedNow = dir > 0 ? b.l <= stop : b.h >= stop;
        const w = gone ? { r: 0, why: "missed" } : stoppedNow ? { r: ((stop - fill) * dir) / risk, why: "stop" } : walk(bars, i + 1, L, stop, target, dir);
        if (!gone) trials.push({ k: kind, p: "bounce", s: dir > 0 ? "long" : "short", m: minOf(b.t), r: r2(w.r - rc), why: w.why });
      }
      // break: the level gives way, a 5-minute close 0.2 ATR beyond it within six bars
      for (let j = i; j < Math.min(bars.length - 1, i + BREAK_WITHIN); j += 1) {
        const c = bars[j].c;
        const through = above ? c <= L - BREAK_ATR * atr : c >= L + BREAK_ATR * atr;
        if (!through) continue;
        const dir = above ? -1 : 1;
        const entry = c;
        const stop = entry - dir * risk;
        const target = entry + dir * TARGET_R * risk;
        const w = walk(bars, j + 1, entry, stop, target, dir);
        trials.push({ k: kind, p: "break", s: dir > 0 ? "long" : "short", m: minOf(bars[j].t), r: r2(w.r - costR(costPct, entry, risk)), why: w.why });
        break;
      }
    }
  }
  return { levels: lv, atr5: usual, trials };
}

/** One session's trials added up, for the book: pooled and per stock, as [tests, wins, sum of R]. */
function aggregate(/** @type {Record<string, TrialsBySymbolRow[]>} */ trialsBySymbol) {
  const pooled = {};
  /** @type {Record<string, Record<string, number[]>>} */ const stock = {};
  const add = (/** @type {Record<string, number[]>} */ o, /** @type {string} */ key, /** @type {number} */ r) => {
    const a = o[key] || (o[key] = [0, 0, 0]);
    a[0] += 1;
    if (r > 0) a[1] += 1;
    a[2] = r3(a[2] + r);
  };
  for (const [sym, trials] of Object.entries(trialsBySymbol)) {
    for (const t of trials) {
      const key = keyOf(t.k, t.p, t.s);
      add(pooled, key, t.r);
      add((stock[sym] = stock[sym] || {}), key, t.r);
    }
  }
  return { pooled, stock };
}

/** The book: the last WINDOW sessions' aggregates added up. @param sessions - [{ date, pooled, stock }] */
function buildBook(/** @type {Session[]} */ sessions, /** @type {{ upTo?: number | null }} */ { upTo = null } = {}) {
  const list = sessions
    .filter((s) => s && (!upTo || s.date < /** @type {any} */ (upTo)))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .slice(-WINDOW);
  /** @type {Record<string, number[]>} */ const pooled = {};
  /** @type {Record<string, Record<string, number[]>>} */ const stock = {};
  const sum = (/** @type {Record<string, number[]>} */ o, /** @type {string} */ key, /** @type {number[]} */ v) => {
    const a = o[key] || (o[key] = [0, 0, 0]);
    a[0] += v[0];
    a[1] += v[1];
    a[2] += v[2];
  };
  for (const s of list) {
    for (const [k, v] of Object.entries(s.pooled || {})) sum(pooled, k, v);
    for (const [sym, m] of Object.entries(s.stock || {})) for (const [k, v] of Object.entries(m)) sum((stock[sym] = stock[sym] || {}), k, v);
  }
  return { sessions: list.length, from: list.length ? list[0].date : null, to: list.length ? list[list.length - 1].date : null, pooled, stock };
}

/** The expected result of one play at one kind of level for one stock, own record shrunk towards the pooled one. */
function edge(/** @type {RollingBookOut | BookOut} */ book, /** @type {string} */ symbol, /** @type {string} */ kind, /** @type {string} */ play, /** @type {string} */ side) {
  const key = keyOf(kind, play, side);
  const p = book.pooled[key];
  if (!p || p[0] < MIN_POOLED) return null;
  const poolAvg = p[2] / p[0];
  const poolHit = p[1] / p[0];
  const s = (book.stock[symbol] || {})[key] || [0, 0, 0];
  const n = s[0];
  return {
    key,
    ev: r3((s[2] + K_SHRINK * poolAvg) / (n + K_SHRINK)),
    hit: Math.round(((s[1] + K_SHRINK * poolHit) / (n + K_SHRINK)) * 100),
    n,
    pooledN: p[0],
    pooledEv: r3(poolAvg),
    pooledHit: Math.round(poolHit * 100),
    own: n >= 3,
  };
}

/**
 * The best levels for one stock for the next session.
 * @param last - { h, l, c, atr5 } the session just finished
 */
function suggestFor(/** @type {RollingBookOut | BookOut} */ book, /** @type {string} */ symbol, /** @type {Prev} */ last, /** @type {{ top?: number }} */ { top = 2 } = {}) {
  const lv = levelsFrom(last);
  if (!lv) return [];
  const atr = num(last.atr5) && last.atr5 > 0 ? last.atr5 : null;
  if (!atr) return [];
  /** @type {Row[]} */ const rows = [];
  for (const kind of PRE_OPEN) {
    const L = /** @type {Record<string, number>} */ (lv)[kind];
    if (!num(L)) continue;
    const above = last.c > L; // the open will come down onto it: a support test
    for (const play of Object.keys(PLAYS)) {
      const dir = play === "bounce" ? (above ? 1 : -1) : above ? -1 : 1;
      const e = edge(book, symbol, kind, play, dir > 0 ? "long" : "short");
      if (!e) continue;
      const risk = STOP_ATR * atr;
      const entry = play === "bounce" ? L : L - (above ? 1 : -1) * BREAK_ATR * atr;
      rows.push({
        symbol,
        kind,
        kindName: KINDS[kind],
        level: r2(L),
        play,
        side: dir > 0 ? "long" : "short",
        entry: r2(entry),
        stop: r2(entry - dir * risk),
        target: r2(entry + dir * TARGET_R * risk),
        riskPct: r2((risk / entry) * 100),
        trigger: play === "bounce" ? `${dir > 0 ? "falls to" : "rises to"} ${r2(L)} and holds` : `closes a 5-minute bar ${dir > 0 ? "above" : "below"} ${r2(entry)}`,
        ...e,
      });
    }
  }
  return rows.filter((r) => r.ev > 0.02).sort((a, b) => b.ev - a.ev).slice(0, top);
}

/** The book's best levels for every stock, ranked across the NIFTY 100. @param lasts - { SYMBOL: { h, l, c, atr5 } } */
function suggestAll(/** @type {RollingBookOut | BookOut} */ book, /** @type {Record<string, Prev>} */ lasts, /** @type {{ top?: number, limit?: number }} */ { top = 2, limit = 40 } = {}) {
  /** @type {Row[]} */ const rows = [];
  for (const [sym, last] of Object.entries(lasts)) rows.push(...suggestFor(book, sym, last, { top }));
  return rows.sort((/** @type {SuggestForRow} */ a, /** @type {SuggestForRow} */ b) => b.ev - a.ev).slice(0, limit);
}

/**
 * Out-of-sample skill, session by session. @param sessions - [{ date, pooled, stock, lasts }], `lasts` being the
 * levels' source for that session ({ SYMBOL: { h, l, c, atr5 } }, the session before it).
 */
function skillSeries(/** @type {Session[]} */ sessions, /** @type {{ minBook?: number, top?: number }} */ { minBook = 5, top = 2 } = {}) {
  const list = sessions.slice().sort((a, b) => (a.date < b.date ? -1 : 1));
  /** @type {Sery[]} */ const out = [];
  const book = rollingBook(); // the WINDOW sessions before the one being marked
  list.forEach((s, i) => {
    if (i < minBook || !s.lasts) out.push({ date: s.date, evaluated: false, sessionsBefore: i });
    else out.push(marked(book, s, i, top));
    book.add(s);
    if (i >= WINDOW) book.drop(list[i - WINDOW]);
  });
  return out;
}

/**
 * The book of the sessions before each one, rolled forward: a session is added as it passes, and the one that leaves the
 * window is taken away again. buildBook adds a window up afresh, which is right for one book; done for every session of
 * a stored year it cost seconds with every page and price waiting (31 Dec 2026: 4.5 s each time the Level Book, the
 * robot's learning page or its note for the AI was asked for). The sums are the same ones, kept instead of repeated.
 */
function rollingBook() {
  /** @type {Record<string, number[]>} */ const pooled = {};
  /** @type {Record<string, Record<string, number[]>>} */ const stock = {};
  const move = (/** @type {Record<string, number[]>} */ o, /** @type {string} */ key, /** @type {number[]} */ v, /** @type {number} */ sign) => {
    const a = o[key] || (o[key] = [0, 0, 0]);
    a[0] += sign * v[0];
    a[1] += sign * v[1];
    a[2] += sign * v[2];
    if (sign < 0 && !(a[0] > 0)) delete o[key]; // none of it is left in the window: no remainder of rounding stays behind
  };
  const put = (/** @type {Session} */ s, /** @type {number} */ sign) => {
    for (const [k, v] of Object.entries(s.pooled || {})) move(pooled, k, v, sign);
    for (const [sym, m] of Object.entries(s.stock || {})) {
      const own = stock[sym] || (stock[sym] = {});
      for (const [k, v] of Object.entries(m)) move(own, k, v, sign);
    }
  };
  return { pooled, stock, add: (/** @type {Session} */ s) => put(s, 1), drop: (/** @type {Session} */ s) => put(s, -1) };
}

/** One session marked against the book of the sessions before it. */
function marked(/** @type {RollingBookOut} */ book, /** @type {Session} */ s, /** @type {number} */ before, /** @type {number} */ top) {
  const picked = suggestAll(book, s.lasts, { top, limit: 60 });
  let n = 0;
  let w = 0;
  let sr = 0;
  for (const r of picked) {
    const a = ((s.stock || {})[r.symbol] || {})[r.key];
    if (a) {
      n += a[0];
      w += a[1];
      sr += a[2];
    }
  }
  // the average level that session, over the kinds a suggestion can name
  let an = 0;
  let aw = 0;
  let asr = 0;
  for (const m of Object.values(s.stock || {})) {
    for (const [k, a] of Object.entries(m)) {
      if (!PRE_OPEN.includes(k.split("|")[0])) continue;
      an += a[0];
      aw += a[1];
      asr += a[2];
    }
  }
  return {
    date: s.date,
    evaluated: true,
    sessionsBefore: before,
    suggested: picked.length,
    triggered: n,
    hitPct: n ? Math.round((w / n) * 100) : null,
    avgR: n ? r3(sr / n) : null,
    allTests: an,
    allHitPct: an ? Math.round((aw / an) * 100) : null,
    allAvgR: an ? r3(asr / an) : null,
    gap: n && an ? r3(sr / n - asr / an) : null,
    sumR: r3(sr),
    allSumR: r3(asr),
  };
}

/**
 * Whether the book has learned enough to be trusted: at least `sessions` studied, at least 60 of its
 * suggested tests marked out of sample, and the suggested levels beating the average level on the
 * recent sessions (the gap positive, and positive on more than half of the sessions marked).
 * 31 Dec 2026: and making money themselves, by the rule every other engine answers to (market/standing.js: twenty sessions, a profit
 * after costs, t of 3). "Better than the average level" alone was reached on 4 evenings in 10 by levels that lose 0.25R each.
 */
function graduation(/** @type {Sery[]} */ series, /** @type {number} */ studied, /** @type {{ sessions?: number }} */ { sessions = 15 } = {}) {
  const ev = series.filter((x) => x.evaluated && num(x.gap));
  const recent = ev.slice(-10);
  const tests = recent.reduce((a, x) => a + /** @type {number} */ (x.triggered), 0);
  const sumR = recent.reduce((a, x) => a + (x.sumR || 0), 0);
  const allSum = recent.reduce((a, x) => a + (x.allSumR || 0), 0);
  const allN = recent.reduce((a, x) => a + /** @type {number} */ (x.allTests), 0);
  const meanGap = tests && allN ? sumR / tests - allSum / allN : null;
  const better = recent.filter((x) => /** @type {number} */ (x.gap) > 0).length;
  const enough = studied >= sessions && tests >= 60 && recent.length >= 5;
  const ahead = enough && num(meanGap) && meanGap > 0 && better > recent.length / 2;
  const own = ev.map((x) => x.avgR).filter(num);
  const net = own.length ? own.reduce((a, x) => a + x, 0) / own.length : null;
  const sd = own.length > 1 ? Math.sqrt(own.reduce((a, x) => a + (x - /** @type {number} */ (net)) ** 2, 0) / (own.length - 1)) : 0;
  const t = sd > 0 ? (/** @type {number} */ (net) / sd) * Math.sqrt(own.length) : null;
  const passed = ahead && standOf({ net, sessions: own.length, t }) === "proven";
  const made = `Its suggestions themselves made ${num(net) ? `${net > 0 ? "+" : ""}${r3(net)}R` : "nothing yet"} a test over ${own.length} session${own.length === 1 ? "" : "s"}`;
  return {
    target: sessions,
    studied,
    marked: ev.length,
    tests,
    meanGap: r3(meanGap),
    better,
    of: recent.length,
    net: r3(net),
    t: num(t) ? r2(t) : null,
    state: passed ? "graduated" : studied < sessions ? "learning" : enough ? "not-yet" : "learning",
    text: passed
      ? `Out of sample, over the last ${recent.length} sessions its suggested levels made ${r3(meanGap)}R a test more than the average level (${tests} tests, ahead on ${better} of ${recent.length} sessions). ${made}.`
      : studied < sessions
        ? `${studied} of ${sessions} sessions studied. It is not asked to suggest with confidence until it has seen ${sessions} and its suggestions have beaten the average level out of sample.`
        : !enough
          ? `${studied} sessions studied, but only ${tests} of its suggested tests have been marked out of sample (it needs 60 over at least 5 sessions).`
          : ahead
            ? `${studied} sessions studied. Out of sample its suggested levels are ${r3(meanGap)}R a test ahead of the average level, but that is not proof they pay. ${made}; it needs twenty sessions, a profit after costs and a t of 3.`
            : `${studied} sessions studied. Out of sample its suggested levels have not yet beaten the average level (${num(meanGap) ? `${meanGap > 0 ? "+" : ""}${r3(meanGap)}R a test, ahead on ${better} of ${recent.length} sessions` : "no gap measured"}). It keeps studying.`,
  };
}

/** The nearest level to a price within a fraction of an ATR, among those a session has (for tagging a live entry). */
function nearestLevel(/** @type {Features} */ f, /** @type {number} */ price, /** @type {number} */ atr, /** @type {number} */ within = 0.35) {
  if (!f || !num(price) || !num(atr) || atr <= 0) return null;
  const lv = { pdh: f.pdh, pdl: f.pdl, pdc: f.pdc, orh: f.orh, orl: f.orl, vwap: f.vwap, ...(f.pivots ? { p: f.pivots.p, r1: f.pivots.r1, s1: f.pivots.s1, r2: f.pivots.r2, s2: f.pivots.s2 } : {}) };
  let best = null;
  for (const [k, v] of Object.entries(lv)) {
    if (!num(v)) continue;
    const d = Math.abs(price - v) / atr;
    if (d <= within && (!best || d < best.d)) best = { kind: k, level: r2(v), d: r2(d), below: v <= price };
  }
  return best;
}

module.exports = { RULE, walk, KINDS, PRE_OPEN, PLAYS, WINDOW, MIN_POOLED, MIN_SESSIONS, levelsFrom, meanRange, studySession, aggregate, buildBook, edge, suggestFor, suggestAll, skillSeries, graduation, nearestLevel, keyOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {{ h: number, l: number, c: number, atr5?: number }} Prev */
/** @typedef {{ k: string, p: string, s: string, m: number, r: number, why: string }} TrialsBySymbolRow */
/** @typedef {{ id?: string, date: string, rule?: number, source?: string, at?: string, stocks?: number, tests?: number, pooled: Record<string, number[]>, stock: Record<string, Record<string, number[]>>, lasts: Record<string, Prev>, own?: Record<string, Prev> }} Session */
/** @typedef {NonNullable<ReturnType<typeof rollingBook>> & { sessions?: number, from?: string, to?: string }} RollingBookOut */
/** @typedef {NonNullable<ReturnType<typeof buildBook>>} BookOut */
/** @typedef {NonNullable<ReturnType<typeof suggestFor>>[number]} SuggestForRow */
/** @typedef {{ date: string, pooled: Record<string, number[]>, stock: Record<string, Record<string, number[]>>, lasts: Record<string, Prev> }} Shape */
/** @typedef {{ date: string, evaluated: boolean, sessionsBefore: number, suggested?: number, triggered?: number, hitPct?: number | null, avgR?: number | null, allTests?: number, allHitPct?: number | null, allAvgR?: number | null, gap?: number | null, sumR?: number, allSumR?: number }} Sery */
/** @typedef {{ symbol: string, kind: string, kindName: string, level: number, play: string, side: string, entry: number, stop: number, target: number, riskPct: number, trigger: string, key: string, ev: number, hit: number, n: number, pooledN: number, pooledEv: number, pooledHit: number, own: boolean }} Row */
/** @typedef {NonNullable<ReturnType<typeof graduation>>} GraduationOut */
/** @typedef {{ atr5?: number, pdh?: number, pdl?: number, pdc?: number, orh?: number, orl?: number, vwap?: number, pivots?: Record<string, number> | null }} Features */
