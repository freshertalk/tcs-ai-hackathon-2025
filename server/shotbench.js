"use strict";
// Measuring the sniper's odds and exits (28 December 2026) — docs/architecture/39-sniper-desk.md, sections 4 to 6.
//
// One pass over the stored year of 5-minute bars builds the market's and each sector's move; a second trades every shot each
// stock offered (market/shotodds.js) and replays every way of leaving it (market/shotrules.js). The result is one small record,
// market/shots.json: the odds table, the walk-forward calibration, what the bar itself would have picked, and which exits pay.
//
//   WHO RUNS IT   the bench (server/bench.js), once a night in the owner's hours, or  node server/measure-shots.js
//   READS         stored bars only: no Zerodha request, no AI, no order
//   REFUSES       to call anything measured on fewer than MIN_STOCKS stocks and MIN_DAYS sessions "enough": the record says so,
//                 and the sniper then runs in paper only

const B = require("./market/bench");
const O = require("./market/shotodds");
const X = require("./market/shotrules");
const { NAMES } = require("./market/setups");
const { sessions: wholeSessions } = require("./robot/history");
const { costOf } = require("./setuplab");

const DOC = "market/shots.json";
const IST = 5.5 * 3600 * 1000;
const MIN_STOCKS = 20;
const MIN_DAYS = 60;
const tick = () => new Promise((r) => setImmediate(r));

/** Whole sessions only, oldest first. */
function wholeBars(/** @type {Bar[]} */ all) {
  const keep = wholeSessions(all || []);
  /** @type {Bar[]} */ const out = [];
  for (const d of [...keep.keys()].sort()) out.push(.../** @type {Bar[]} */ (keep.get(d)));
  return out;
}

/**
 * @param symbols   the stocks
 * @param bars      (symbol) → stored 5-minute bars
 * @param slipPct   slippage per side in %, the desk's own measured figure when it has one
 * @param member    (symbol, date) → did the stock stand in the index that day; null: every day counts
 * @param where     words: which computer measured it
 * @param step      (text) → void, progress
 * @returns {Promise<MeasureResult>}
 */
async function measure(/** @type {MeasureArgs} */ { symbols, bars, slipPct = B.RULES.slipPct, now = Date.now(), where = "", step = null, pause = tick, member = null }) {
  const groups = O.newGroups();
  /** @type {Set<string>} */ const dates = new Set();
  /** @type {string[]} */ const names = [];
  for (const s of symbols) {
    const b = wholeBars(bars(s));
    if (b.length >= 200) {
      O.addGroups(groups, s, b);
      names.push(s);
      for (const x of b) dates.add(new Date(x.t + IST).toISOString().slice(0, 10));
    }
    if (step) step(`the market's move: ${s}`);
    await pause();
  }
  const days = [...dates].sort();
  const base = { version: O.VERSION, at: new Date(now).toISOString(), where, stocks: names.length, sessions: days.length, from: days[0] || null, to: days[days.length - 1] || null, slipPct, bar: O.BAR };
  if (!names.length) return /** @type {MeasureResult} */ ({ ...base, available: false, enough: false, reason: "No stored 5-minute history on this computer.", shots: 0 });
  const cut = B.cutOf(days);
  const acc = X.newAcc();
  /** @type {Shot[]} */ const shots = [];
  for (const s of names) {
    const b = wholeBars(bars(s));
    const prep = B.prepare(b, null, { member: member ? (date) => member(s, date) : null }); // only the days it stood in the index (2 Jan 2027)
    for (const t of O.shotsOf(s, b, { groups, prep, cost: costOf, slipPct })) {
      // only what the odds read, so a year of a hundred stocks stays small in memory
      shots.push({ date: t.date, symbol: /** @type {string} */ (t.symbol), setup: /** @type {string} */ (t.setup), side: /** @type {string} */ (t.side), backdrop: /** @type {string} */ (t.backdrop), bucket: /** @type {string} */ (t.bucket), band: t.band, rr: t.rr, how: t.how, R: t.R, costR: /** @type {number} */ (t.costR), mfeR: /** @type {number} */ (t.mfeR) });
    }
    X.addStock(acc, b, { P: prep.P, F: prep.F, signals: /** @type {NonNullable<Parameters<typeof X.addStock>[2]>["signals"]} */ (prep.su), groups, cut: /** @type {string} */ (cut), cost: costOf, slipPct });
    if (step) step(`shots and exits: ${s}`);
    await pause();
  }
  if (step) step("the odds");
  const cells = O.build(shots);
  await pause();
  const walk = await O.walk(shots, { pause });
  const fam = O.families(cells);
  const kinds = [...cells.entries()]
    .filter(([key]) => key.split("|").length === 3)
    .map(([key, c]) => {
      const [side, setup, backdrop] = key.split("|");
      const f = fam.get(key) || null;
      const eff = c.n / O.designOf(c);
      const [lo, hi] = B.wilson((c.k / c.n) * eff, eff);
      return { key, side, setup, name: NAMES[setup] || setup, backdrop, n: c.n, days: c.days, hitPct: Math.round((c.k / c.n) * 1000) / 10, lo, hi, avgR: Math.round((c.sum / c.n) * 1000) / 1000, t: f ? f.t : null, pass: Boolean(f && f.pass) };
    })
    .sort((a, z) => z.avgR - a.avgR);
  const enough = names.length >= MIN_STOCKS && days.length >= MIN_DAYS;
  return {
    ...base,
    available: true,
    enough,
    reason: enough ? "" : `Only ${names.length} stocks over ${days.length} sessions; a fair measurement needs ${MIN_STOCKS} over ${MIN_DAYS}.`,
    shots: shots.length,
    tried: fam.size,
    passed: [...fam.values()].filter((f) => f.pass).length,
    kinds,
    walk,
    exits: X.report(acc, { names: NAMES, cut }),
    table: O.pack(cells),
  };
}

/** The record in a few plain lines, for the command line and the log. */
function sayShots(/** @type {MeasureOut} */ r) {
  if (!r.available) return [r.reason];
  const out = [`${r.shots.toLocaleString("en-IN")} shots of ${r.stocks} stocks over ${r.sessions} sessions (${r.from} to ${r.to}), slippage ${r.slipPct}% a side.`];
  if (!r.enough) out.push(`NOT ENOUGH: ${r.reason}`);
  out.push(`${r.passed} of ${r.tried} kinds of shot made money beyond luck.`);
  const p = r.walk.picked;
  out.push(p.n ? `Walk-forward, the bar would have picked ${p.n} shots (${p.perWeek} a week): ${p.hitPct}% hit, ${p.avgR}R each after costs, t ${p.t}.` : "Walk-forward, the bar would have picked no shot at all.");
  for (const b of r.walk.calibration) out.push(`  said ${b.from}–${b.to}%: ${b.n} shots, said ${b.said}%, happened ${b.happened}% (${b.lo}–${b.hi})${b.ok ? "" : "  ← outside"}`);
  const all = r.exits.rows["*"];
  if (all) for (const x of [...all.early, ...all.hold]) out.push(`  ${x.keep ? "KEEP" : "drop"} ${x.name}: ${x.why}`);
  return out;
}

module.exports = { measure, sayShots, DOC, MIN_STOCKS, MIN_DAYS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./market/shotodds").PackOut} PackOut */
/** @typedef {import("./market/shotodds").WalkOut} WalkOut */
/** @typedef {import("./market/shotrules").ReportOut} ReportOut */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ symbols: string[], bars: (s: string) => Bar[], slipPct?: number, now?: number, where?: string, step?: ((t: string) => void) | null, pause?: () => Promise<unknown>, member?: ((symbol: string, date: string) => boolean | null) | null }} MeasureArgs */
/** @typedef {NonNullable<Awaited<ReturnType<typeof measure>>>} MeasureOut */
/** @typedef {{ date: string, symbol: string, setup: string, side: string, backdrop: string, bucket: string, band: string, rr: number, how: string, R: number, costR: number, mfeR: number }} Shot */
/** @typedef {{ version: number, at: string, where: string, stocks: number, sessions: number, from: string | null, to: string | null, slipPct: number, bar: { minShots: number, minDays: number, alpha: number }, available: boolean, enough: boolean, reason: string, shots: number, tried: number, passed: number, kinds: Kind[], walk: WalkOut, exits: ReportOut, table: PackOut }} MeasureResult */
/** @typedef {{ key: string, side: string, setup: string, name: string, backdrop: string, n: number, days: number, hitPct: number, lo: number | null, hi: number | null, avgR: number, t: number | null, pass: boolean }} Kind */
