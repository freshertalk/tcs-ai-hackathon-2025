"use strict";
// The grade that learns (29 December 2026) — docs/architecture/46-odds-and-self-learning.md
//
// The checks behind a trade's grade had weights chosen by hand. Replayed on 27,914 set-up trades, volume above the usual did help, the
// daily trend and the midday lull said nothing, and "room left in the day's range" pointed the wrong way if anywhere. So every night:
//
//   ROWS     each set-up's trades of the stored year (market/setups.js backtest), with what was known at that moment
//   WEIGHTS  each check's effect on the result after costs, whole sessions counted once. No effect halves a weight, a harmful one loses it
//   TRIAL    those weights against the chosen ones on sessions the learning had not seen, ten at a time. They are used only while they
//            choose better there by twice the error; the chosen ones come back when the lead is gone
//   IDEAS    a rule on one reading ("volume at least 1.5 times the usual"), found by the desk or proposed by the AI. An idea is judged ONLY on
//            sessions AFTER the day it was written down, so nobody can fit it to the past. Proven: 20 sessions, 200 trades, three
//            times the error. It then counts as one more check. Dropped after 60 sessions without proof, or when it goes the other way
//
// Nothing here places an order, lifts a grade to A (that stays with proven set-ups) or changes a limit. Pure: no clock, no network.

const SU = require("./setups");
const RACE = require("./race");
const WALL = require("./wall");

const VERSION = "gradelearn-v1";
const IST = 5.5 * 3600000;
const RULE = { warm: 30, block: 10, minDays: 40, adoptT: 2, leaveT: 0.5, ideaDays: 20, ideaTrades: 200, ideaT: 3, ideaMax: 60, dropT: -1.5, lately: 40, byDesk: 4, byAi: 3 };
const { num, z2: r2, z3: r3 } = require("../figures");
const minOf = (/** @type {number} */ t) => Math.floor(((t + IST) % 86400000) / 60000);

/** Readings an idea may use: name, unit, the least and the most a threshold may be. Signed ones are "in the trade's direction". */
/** @type {Record<string, { name: string, unit: string, lo: number, hi: number }>} */ const FACTS = {
  pace: { name: "volume against the usual by this time", unit: "×", lo: 0.3, hi: 5 },
  used: { name: "the day's range against the usual whole day", unit: "%", lo: 20, hi: 200 },
  min: { name: "time of day", unit: "", lo: 570, hi: 880 },
  gap: { name: "this morning's gap in the trade's direction", unit: "%", lo: -4, hi: 4 },
  own: { name: "the stock's move since the open in the trade's direction", unit: "%", lo: -4, hi: 5 },
  vwap: { name: "distance from VWAP in the trade's direction, in usual day ranges", unit: "", lo: -0.6, hi: 1 },
  width: { name: "the stop's distance in usual day ranges", unit: "", lo: 0.03, hi: 0.5 },
  range: { name: "the stock's usual day range", unit: "%", lo: 1, hi: 6 },
};
const clock = (/** @type {number} */ m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(Math.round(m % 60)).padStart(2, "0")} ${m >= 720 ? "PM" : "AM"}`;
const sayValue = (/** @type {string} */ fact, /** @type {number} */ v) => (fact === "min" ? clock(v) : `${v}${FACTS[fact].unit}`);
/** An idea in words. */
const sayIdea = (/** @type {Shape} */ i) => `${FACTS[i.fact].name} ${i.fact === "min" ? (i.op === ">=" ? "from" : "until") : i.op === ">=" ? "at least" : "at most"} ${sayValue(i.fact, i.value)}${i.side ? ` (${i.side} only)` : ""}`;

/** How far each measured check of the grade agrees, 0 to 1: the grade's own cuts (market/tradecore.js gradeOf). */
const SHARES = {
  market: (/** @type {Shape2} */ r) => (num(r.mkt) ? (r.mkt >= 0.1 ? 1 : r.mkt <= -0.1 ? 0 : 0.5) : null),
  daily: (/** @type {Shape2} */ r) => (num(r.daily) ? (r.daily > 0 ? 1 : 0) : null),
  volume: (/** @type {Shape2} */ r) => (num(r.pace) ? (r.pace >= 1.2 ? 1 : r.pace >= 0.9 ? 0.5 : 0) : null),
  room: (/** @type {Shape2} */ r) => (num(r.used) ? (r.used < 70 ? 1 : r.used < 90 ? 0.5 : 0) : null),
  time: (/** @type {Shape2} */ r) => (num(r.min) ? (r.min >= 690 && r.min < 810 ? 0.4 : 1) : null),
};
/** @type {Record<string, number>} */ const CHOSEN = { market: 15, daily: 10, volume: 15, room: 10, time: 10 };
const IDS = Object.keys(CHOSEN);

/**
 * One stock's rows. @param bars its 5-minute bars, sessions the same by day (levelmap.js sessionsOf), market(date, minute) → the
 * market's move from its open in %, or null; wild, table: race.js
 */
function rowsOf(/** @type {string} */ symbol, /** @type {Bar[]} */ bars, /** @type {Session[]} */ sessions, /** @type {RowsOfArgs} */ { cost, market = () => null, wild = null, table = RACE.TABLE } = /** @type {RowsOfArgs} */ ({})) {
  const at = new Map(sessions.map((d, i) => [d.date, i]));
  /** @type {Shape2[]} */ const out = [];
  /** @type {Map<string, number>} */ const usualVol = new Map(); // "k|j" → the usual volume to that bar
  for (const t of SU.backtest(bars, { symbol, cost })) {
    const k = /** @type {number} */ (at.get(/** @type {string} */ (t.date))); // a day not found gives undefined, which the next line leaves out
    if (!(k >= 20)) continue;
    const d = sessions[k];
    const j = d.bars.findIndex((/** @type {Bar} */ b) => minOf(b.t) === t.min) + 1; // the entry's bar; what is known ends before it
    if (j < 1 || !d.bars[j] || !(t.costR > 0)) continue;
    const e = d.bars[j].o;
    const s = t.side === "long" ? 1 : -1;
    const qty = Math.max(1, Math.floor(100000 / e));
    const riskPct = ((cost(e, e, qty, s > 0) / (e * qty)) * 100) / t.costR;
    let hi = 0;
    let lo = Infinity;
    let vol = 0;
    let pv = 0;
    for (let i = 0; i < j; i += 1) {
      const b = d.bars[i];
      hi = Math.max(hi, b.h);
      lo = Math.min(lo, b.l);
      vol += b.v || 0;
      pv += ((b.v || 0) * (b.h + b.l + b.c)) / 3;
    }
    const key = `${k}|${j}`;
    if (!usualVol.has(key)) {
      let u = 0;
      for (let q = k - 20; q < k; q += 1) for (let i = 0; i < Math.min(j, sessions[q].bars.length); i += 1) u += sessions[q].bars[i].v || 0;
      usualVol.set(key, u / 20);
    }
    let adr = 0;
    let ma = 0;
    for (let q = k - 20; q < k; q += 1) {
      adr += (sessions[q].h / sessions[q].l - 1) * 5;
      ma += sessions[q].c / 20;
    }
    const p = d.bars[j - 1].c;
    const u = usualVol.get(key);
    const m = market(/** @type {string} */ (t.date), t.min);
    // the race's word on the same trade; a timed set-up is left out, its trades end before the race does
    const reach = WALL.reachOf(sessions, k, d.o, /** @type {number} */ (t.min) + 5, { wild: RACE.wildOn(/** @type {Map<string, number[]>} */ (wild), sessions[k - 1].date), date: t.date, high: hi, low: lo });
    const race = reach && t.rr ? RACE.odds({ entry: e, stop: e * (1 - (s * riskPct) / 100), target: e * (1 + (s * t.rr * riskPct) / 100) }, reach, table) : null;
    out.push({
      date: /** @type {string} */ (t.date), id: t.id, side: t.side, min: t.min,
      net: t.R * riskPct, // the replay already takes the charges and the slippage off (setups.js; until 31 Dec 2026 the slippage came off twice)
      hit: t.how === "target" ? 1 : 0, said: race && !t.hold ? race.exact / 100 : null,
      mkt: num(m) ? s * m : null,
      daily: s * (sessions[k - 1].c / ma - 1) * 100,
      pace: Number(u) > 0 ? vol / /** @type {number} */ (u) : null,
      used: ((hi / lo - 1) * 10000) / adr,
      gap: s * (d.o / sessions[k - 1].c - 1) * 100,
      own: s * (p / d.o - 1) * 100,
      vwap: vol > 0 ? (s * (p / (pv / vol) - 1) * 100) / adr : null,
      width: riskPct / adr,
      range: adr,
    });
  }
  return out;
}

/** The slope of y on x with whole sessions as the unit of error. Returns { slope, t, n, days } or null */
function slopeOf(/** @type {[string, number, number][]} */ list) {
  const n = list.length;
  if (n < 50) return null;
  let mx = 0;
  let my = 0;
  for (const [, x, y] of list) {
    mx += x / n;
    my += y / n;
  }
  let sxx = 0;
  let sxy = 0;
  for (const [, x, y] of list) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
  }
  if (!(sxx > 1e-9)) return null;
  const slope = sxy / sxx;
  /** @type {Map<string, number>} */ const by = new Map();
  for (const [d, x, y] of list) by.set(d, (by.get(d) || 0) + (x - mx) * (y - my - slope * (x - mx)));
  const g = by.size;
  if (g < 5) return null;
  let v = 0;
  for (const u of by.values()) v += u * u;
  const se = Math.sqrt((v * g) / (g - 1)) / sxx;
  return { slope: r3(slope), t: se > 1e-12 ? r2(slope / se) : 0, n, days: g };
}

/** Each measured check's effect, and the multiple of its chosen weight that this earns. */
function learnWeights(/** @type {Shape2[]} */ rows) {
  /** @type {Record<string, Out>} */ const out = {};
  for (const id of IDS) {
    /** @type {[string, number, number][]} */ const list = [];
    for (const r of rows) {
      const x = /** @type {Record<string, (r: Shape2) => number | null>} */ (SHARES)[id](r);
      if (x !== null && num(r.net)) list.push([r.date, x, r.net]);
    }
    const s = slopeOf(list);
    out[id] = { ...(s || { slope: null, t: null, n: list.length, days: 0 }), mult: s ? r2(Math.min(1.5, Math.max(0, 0.5 + s.t / 4))) : 1 };
  }
  return out;
}
const scoreOf = (/** @type {Shape2} */ r, /** @type {LearnWeightsOut | null} */ mult) => {
  let got = 0;
  let max = 0;
  for (const id of IDS) {
    const x = /** @type {Record<string, (r: Shape2) => number | null>} */ (SHARES)[id](r);
    const w = CHOSEN[id] * (mult ? mult[id].mult : 1);
    if (x === null) continue;
    got += w * x;
    max += w;
  }
  return max > 0 ? (got / max) * 100 : null;
};
/** What choosing by a score earned on one day: % a trade, the high scores less the low ones. */
function pickGain(/** @type {Shape2[]} */ day, /** @type {LearnWeightsOut | null} */ mult) {
  const list = /** @type {[number, number][]} */ (day.map((r) => [scoreOf(r, mult), r.net]).filter((x) => x[0] !== null));
  if (list.length < 10) return null;
  const m = list.reduce((s, x) => s + x[0], 0) / list.length;
  const w = list.reduce((s, x) => s + Math.abs(x[0] - m), 0);
  return w > 0 ? (2 * list.reduce((s, x) => s + (x[0] - m) * x[1], 0)) / w : 0;
}
const meanT = (/** @type {number[]} */ a) => {
  const n = a.length;
  if (n < 2) return { mean: null, t: null, days: n };
  const m = a.reduce((s, x) => s + x, 0) / n;
  const se = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (n - 1) / n);
  return { mean: r3(m), t: se > 1e-12 ? r2(m / se) : 0, days: n };
};
/** Learned against chosen on sessions not learned from. @param used are the learned ones in use now? */
function trial(/** @type {Shape2[]} */ rows, /** @type {boolean} */ used = false) {
  /** @type {Map<string, Shape2[]>} */ const by = new Map();
  for (const r of rows) /** @type {Shape2[]} */ (by.get(r.date) || by.set(r.date, []).get(r.date)).push(r);
  const dates = [...by.keys()].sort();
  /** @type {number[]} */ const chosen = [];
  /** @type {number[]} */ const learned = [];
  for (let i = RULE.warm; i < dates.length; i += RULE.block) {
    const w = learnWeights(dates.slice(0, i).flatMap((d) => /** @type {Shape2[]} */ (by.get(d))));
    for (const d of dates.slice(i, i + RULE.block)) {
      const a = pickGain(/** @type {Shape2[]} */ (by.get(d)), null);
      const b = pickGain(/** @type {Shape2[]} */ (by.get(d)), w);
      if (a === null || b === null) continue;
      chosen.push(a);
      learned.push(b);
    }
  }
  const lead = meanT(learned.map((x, i) => x - chosen[i]));
  const enough = lead.days >= RULE.minDays;
  const use = enough && num(lead.t) && Number(lead.mean) > 0 && lead.t >= (used ? RULE.leaveT : RULE.adoptT);
  return { use, days: lead.days, need: RULE.minDays, chosen: meanT(chosen).mean, learned: meanT(learned).mean, lead: lead.mean, t: lead.t };
}

/* ------------------------------------------------------------------------------------------------ ideas */
const meets = (/** @type {Shape} */ i, /** @type {Shape2 | FactsNowOut} */ r) => {
  const x = /** @type {Record<string, any>} */ (r)[i.fact];
  return num(x) && (!i.side || r.side === i.side) ? (i.op === ">=" ? x >= i.value : x <= i.value) : null;
};
/** An idea as it may be kept, or null. */
function cleanIdea(/** @type {Shape3} */ x) {
  const f = x && Object.prototype.hasOwnProperty.call(FACTS, x.fact) ? FACTS[x.fact] : null;
  const v = x ? Number(x.value) : NaN;
  if (!f || ![">=", "<="].includes(x.op) || !num(v) || v < f.lo || v > f.hi || !["better", "worse"].includes(x.expect)) return null;
  const side = ["long", "short"].includes(/** @type {string} */ (x.side)) ? x.side : null;
  const value = x.fact === "min" ? Math.round(v / 5) * 5 : r2(v);
  return { id: `${x.fact}${x.op}${value}${side ? `:${side}` : ""}`, fact: x.fact, op: x.op, value, side, expect: x.expect, why: String(x.why || "").replace(/\s+/g, " ").trim().slice(0, 240) };
}
/** Trades that meet it against those that do not. @returns slopeOf with `met`, or null */
function testIdea(/** @type {Shape} */ idea, /** @type {Shape2[]} */ rows, /** @type {{ after?: string, from?: string }} */ { after = "", from = "" } = {}) {
  /** @type {[string, number, number][]} */ const list = [];
  let met = 0;
  for (const r of rows) {
    if ((after && r.date <= after) || (from && r.date < from)) continue;
    const m = meets(idea, r);
    if (m === null) continue;
    met += m ? 1 : 0;
    list.push([r.date, m ? 1 : 0, r.net]);
  }
  const s = met >= 20 ? slopeOf(list) : null;
  return s ? { ...s, met } : null;
}
/**
 * Tonight's word on a kept idea; judged only on sessions after it was written down.
 * @returns {Shape}
 */
function judgeIdea(/** @type {Shape} */ idea, /** @type {Shape2[]} */ rows) {
  if (idea.state === "dropped") return idea;
  const dates = [...new Set(rows.map((r) => r.date))].filter((d) => d > /** @type {string} */ (idea.from)).sort();
  const res = testIdea(idea, rows, { after: idea.from });
  const s = idea.expect === "worse" ? -1 : 1;
  const next = { ...idea, days: dates.length, effect: res ? res.slope : null, t: res ? res.t : null, met: res ? res.met : 0 };
  if (idea.state === "proven") {
    const late = dates.length > RULE.lately ? testIdea(idea, rows, { from: dates[dates.length - RULE.lately] }) : null;
    return late && s * late.t < 0 ? { ...next, state: "dropped", note: `It stopped working: over its newest ${RULE.lately} sessions the difference went the other way.` } : next;
  }
  if (dates.length < RULE.ideaDays || !res) return dates.length >= RULE.ideaMax ? { ...next, state: "dropped", note: "Too few trades met it." } : next;
  if (s * res.t >= RULE.ideaT && res.met >= RULE.ideaTrades) return { ...next, state: "proven", note: `Proven on ${dates.length} sessions after it was written down.` };
  if (s * res.t <= RULE.dropT) return { ...next, state: "dropped", note: "It went the other way." };
  if (dates.length >= RULE.ideaMax) return { ...next, state: "dropped", note: `Not proven in ${RULE.ideaMax} sessions.` };
  return next;
}
const CUTS = { pace: [0.7, 1.2, 1.7, 2.5], used: [40, 60, 90, 120], min: [600, 630, 690, 780], gap: [-1, -0.3, 0.3, 1], own: [0, 0.7, 1.5], vwap: [0, 0.15, 0.35], width: [0.08, 0.12, 0.2], range: [1.8, 2.3, 3] };
/** The desk's own next ideas: the plainest differences in the past that both halves of it share. They still have to prove themselves. */
async function findIdeas(/** @type {Shape2[]} */ rows, /** @type {JudgeIdeaOut[]} */ taken = [], /** @type {number} */ want = 1, /** @type {() => unknown} */ pause = () => null) {
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  if (dates.length < 40 || want < 1) return [];
  const mid = dates[dates.length >> 1];
  const early = rows.filter((r) => r.date < mid);
  const late = rows.filter((r) => r.date >= mid);
  const used = new Set(taken.map((i) => i.fact));
  /** @type {Shape3[]} */ const all = [];
  for (const [fact, cuts] of Object.entries(CUTS)) {
    if (used.has(fact)) continue;
    for (const value of cuts) {
      await pause();
      for (const op of [">=", "<="]) {
        const i = { fact, op, value };
        const a = testIdea(i, early);
        const b = testIdea(i, late);
        if (!a || !b || a.t * b.t <= 0) continue;
        const all1 = testIdea(i, rows);
        if (all1 && Math.abs(all1.t) >= 1.5 && all1.met >= RULE.ideaTrades) all.push({ ...i, expect: all1.t > 0 ? "better" : "worse", past: all1, rank: Math.min(Math.abs(a.t), Math.abs(b.t)) });
      }
    }
  }
  /** @type {CleanIdeaOut[]} */ const out = [];
  for (const x of all.sort((a, z) => z.rank - a.rank)) {
    if (out.length >= want) break;
    if (out.some((o) => o.fact === x.fact)) continue;
    const c = cleanIdea({ ...x, why: `In the stored past such trades did ${x.expect} by ${Math.abs(x.past.slope)}% each (${x.past.met} of them).` });
    if (c && !taken.some((i) => i.id === c.id)) out.push(c);
  }
  return out;
}
/** Average result by each reading's bands: what the AI is shown. */
function bandsOf(/** @type {Shape2[]} */ rows) {
  /** @type {Record<string, OutRow[]>} */ const out = {};
  for (const [fact, cuts] of Object.entries(CUTS)) {
    const e = [-Infinity, ...cuts, Infinity];
    out[fact] = e.slice(1).map((hi, i) => {
      const l = rows.filter((r) => {
        const x = /** @type {Record<string, any>} */ (r)[fact];
        return num(x) && x >= e[i] && x < hi;
      });
      return { from: num(e[i]) ? e[i] : null, to: num(hi) ? hi : null, trades: l.length, avgPct: l.length ? r3(l.reduce((s, r) => s + r.net, 0) / l.length) : null };
    });
  }
  return out;
}
/** Each set-up's targets reached against what the race says of a trade with no edge. */
function setupsOf(/** @type {Shape2[]} */ rows) {
  /** @type {Map<string, Shape2[]>} */ const by = new Map();
  for (const r of rows) {
    if (r.said === null) continue;
    const c = /** @type {Shape2[]} */ (by.get(r.id) || by.set(r.id, []).get(r.id));
    c.push(r);
  }
  return [...by].map(([id, l]) => {
    /** @type {Map<string, number>} */ const days = new Map();
    for (const r of l) days.set(r.date, (days.get(r.date) || 0) + r.hit - Number(r.said));
    const n = l.length;
    const diff = l.reduce((s, r) => s + r.hit - Number(r.said), 0) / n;
    const g = days.size;
    let v = 0;
    /** @type {Map<string, number>} */ const cnt = new Map();
    for (const r of l) cnt.set(r.date, (cnt.get(r.date) || 0) + 1);
    for (const [d, x] of days) v += (x - diff * /** @type {number} */ (cnt.get(d))) ** 2;
    const se = g > 1 ? Math.sqrt((v * g) / (g - 1)) / n : null;
    const t = Number(se) > 0 ? r2(diff / Number(se)) : null;
    return { id, name: SU.NAMES[id] || id, n, days: g, hitPct: Math.round((l.reduce((s, r) => s + r.hit, 0) / n) * 100), usualPct: Math.round((l.reduce((s, r) => s + Number(r.said), 0) / n) * 100), t, netPct: r3(l.reduce((s, r) => s + r.net, 0) / n), word: g < 20 || n < 100 || t === null ? "too few to say" : t >= 3 ? "more often than chance" : t <= -3 ? "less often than chance" : "as often as chance" };
  });
}

/* ---------------------------------------------------------------------------------------- on the live card */
/** The live card's readings as an idea's facts. @param c - { side, volumePace, rangeUsedPct, min, gapPct, fromOpenPct, vsVwapPct, usualPct, riskPct } */
function factsNow(/** @type {Shape4} */ c = /** @type {Shape4} */ ({})) {
  const s = c.side === "short" ? -1 : 1;
  const per = /** @param {number | null} [x] */ (x) => (num(x) && c.usualPct > 0 ? x / c.usualPct : null);
  const sg = /** @param {number} [x] */ (x) => (num(x) ? s * x : null);
  return { side: c.side, pace: c.volumePace, used: c.rangeUsedPct, min: c.min, gap: sg(c.gapPct), own: sg(c.fromOpenPct), vwap: per(sg(c.vsVwapPct)), width: per(c.riskPct), range: c.usualPct };
}
/** The proven ideas as checks for this trade: [{ id, share, text }]; one that does not concern it is left out. */
function learnedChecks(/** @type {Shape[]} */ ideas = [], /** @type {FactsNowOut} */ now) {
  return ideas
    .filter((i) => i.state === "proven")
    .map((i) => {
      const m = meets(i, now);
      if (m === null || (!m && i.expect === "worse")) return null;
      return { id: `idea:${i.id}`, share: m && i.expect === "better" ? 1 : 0, text: `Learned here: ${sayIdea(i)} has done ${i.expect}${m ? "" : ", and this is not that"}` };
    })
    .filter(Boolean);
}

module.exports = { VERSION, RULE, FACTS, SHARES, rowsOf, slopeOf, learnWeights, trial, cleanIdea, judgeIdea, findIdeas, bandsOf, setupsOf, sayIdea, factsNow, learnedChecks };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/market").Bar} Bar */
/** @typedef {NonNullable<ReturnType<typeof setupsOf>>[number]} SetupsOfRow */
/** @typedef {NonNullable<ReturnType<typeof judgeIdea>> & { by?: string }} JudgeIdeaOut */
/** @typedef {{ id?: string, fact: string, op?: string, value: number, side?: string | null, expect?: string, why?: string, by?: string, state?: string, from?: string, days?: number, effect?: number | null, t?: number | null, met?: number, note?: string, name?: string, text?: string, levels?: number[], plain?: number }} Shape */
/** @typedef {{ date: string, id: string, side: string, min: number, net: number, hit: number, said: number | null, mkt: number | null, daily: number, pace: number | null, used: number, gap: number, own: number, vwap: number | null, width: number, range: number }} Shape2 */
/** @typedef {{ date: string, wk: string, mo: string, bars: Bar[], o: number, h: number, l: number, c: number, v: number }} Session */
/** @typedef {{ cost: (entry: number, exit: number, qty: number, long: boolean) => number, market?: (date: string, min: number) => unknown, wild?: Map<string, number[]> | null, table?: number[][][] }} RowsOfArgs */
/** @typedef {NonNullable<ReturnType<typeof learnWeights>>} LearnWeightsOut */
/** @typedef {{ fact: string, op: string, value: number, expect: string, past: TestIdeaOut, rank: number, why?: string, side?: string }} Shape3 */
/** @typedef {NonNullable<ReturnType<typeof testIdea>>} TestIdeaOut */
/** @typedef {{ side: string, volumePace: number, rangeUsedPct: number, min: number, gapPct?: number, fromOpenPct?: number, vsVwapPct?: number, usualPct: number, riskPct: number }} Shape4 */
/** @typedef {NonNullable<ReturnType<typeof factsNow>>} FactsNowOut */
/** @typedef {{ slope: number | null, t: number | null, n: number, days: number, mult: number }} Out */
/** @typedef {NonNullable<ReturnType<typeof cleanIdea>>} CleanIdeaOut */
/** @typedef {{ from: number | null, to: number | null, trades: number, avgPct: number | null }} OutRow */
