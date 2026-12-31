"use strict";
// The evening's heavy half of the set-up factory (server/setupfactory.js), in a process of its own (28 December 2026): it reads
// the stored history, adds the newest sessions to every set-up on trial and, when asked, searches every combination again. If it
// runs out of memory or hangs, only it ends; the site never notices.
//
//   node server/factory-job.js --in=<file> --out=<file>      in: { entries: [{ id, c, since }], search, flips, who, rank }
//
// Reads the store and writes the one file it was given. No Zerodha request, no order, no AI. The file names stocks (their last
// sessions, for tomorrow's live reading), so it stays on the server.

const fs = require("fs");
const os = require("os");
const W = require("./market/wideshots");
const NP = require("./market/nightpair");
const A = require("./market/asof");
const DR = require("./market/dayrank");
const { levelled, oddDates } = require("./robot/rescale");

/** @returns {Promise<WorkResult>} */
async function work(/** @type {WorkArgs} */ { entries = [], search = false, flips, ex, who = null, rank = null, to = "" }, /** @type {{ open: () => Promise<{ rows: Map<string, string>, unpack: Function, slip: number | null }>, now?: number, step?: number | null }} */ { open, now = Date.now(), step = null }) {
  const { costOf } = require("./setuplab");
  const h = await open({ deep: true });
  if (!h.rows.size) return { empty: true };
  const slipPct = h.slip && Number(h.slip.slipPct) > 0 ? Number(h.slip.slipPct) : undefined;
  const pause = () => new Promise((r) => setImmediate(r));
  const view = who ? A.asOf(who) : null; // which stocks count on which day
  // 31 Dec 2026: not past the session nine stocks in ten hold: a session half downloaded was scored on the stocks that had it, and kept
  const end = to ? Date.parse(`${to}T23:59:59+05:30`) : Infinity;
  const barsOf = (/** @type {string} */ s) => h.unpack(h.rows.get(s)).filter((/** @type {Bar} */ b) => b.t <= end);
  const world = await W.worldOf({ symbols: [...h.rows.keys()].sort(), bars: barsOf, cost: costOf, slipPct, pause, step, tail: true, member: view && view.member });
  /** @type {Record<string, unknown>} */ const fresh = {};
  for (const e of entries) fresh[e.id] = await W.forwardOf(world, e.c, e.since);
  // the overnight pair (market/nightpair.js): every session replayed, and what tomorrow's 9:20 needs
  /** @type {Record<string, RowRow[]>} */ const rows = {};
  const ranked = rank ? { rows: [], tail: {} } : null;
  const odd = []; // sessions left out because their stored bars are broken (robot/rescale.js)
  for (const s of h.rows.keys()) {
    const bars = barsOf(s);
    for (const date of oddDates(bars)) odd.push({ symbol: s, date });
    const days = W.daysOf(levelled(bars));
    rows[s] = NP.rowsOf(days, costOf);
    if (ranked) {
      // the learned ranking (market/dayrank.js): every session when it learns again, only the new ones otherwise
      const r = DR.rowsOf(s, days, costOf, { from: rank.learn ? "" : rank.scored || "" });
      for (const x of r.rows) if (!view || view.member(s, x.date)) ranked.rows.push(x);
      if (r.tail) ranked.tail[s] = r.tail;
    }
    await pause();
  }
  const newest = world.dates[world.dates.length - 1] || null;
  const pair = { days: NP.replay(rows, ex), tail: NP.tailOf(rows, newest), spreads: NP.spreadsOf(rows).slice(-NP.RULE.usual).map((x) => x.s) };
  if (ranked) ranked.done = await rankWork(rank, ranked.rows, newest, { pause, step });
  const rec = search ? await W.measureWide({ world, cost: costOf, flips, now, where: "this server", pause, step }) : null;
  const peopled = A.said(view, world.dates);
  if (rec) Object.assign(rec, { membership: peopled.membership, caution: `${peopled.text} The stored bars are those of today's members only.` });
  return { at: new Date(now).toISOString(), newest, from: world.dates[0] || null, sessions: world.dates.length, stocks: world.stocks, fresh, search: rec, tails: world.tails, pair, odd, rank: ranked && { ...ranked.done, tail: ranked.tail } };
}

/** The learned ranking's evening: the new sessions ranked by the trees that were in use on them; and, when asked, everything learned again. */
async function rankWork(/** @type {{ learn: boolean, models: { id: string, name: string, note: string }[] | null, scored: string, walk?: Record<string, never> }} */ { learn, models, scored, walk = {} }, /** @type {Row[]} */ rows, /** @type {string} */ newest, /** @type {{ pause: () => Promise<unknown>, step: null }} */ { pause, step }) {
  /** @type {Out} */ const out = { fresh: [], past: null, models: null, leans: null };
  for (let q = 0; q < DR.RULE.times.length; q += 1) {
    const all = DR.sessionsOf(rows, q);
    out.fresh.push(models && models[q] ? all.filter((s) => s.date > scored).map((s) => DR.dayOf(models[q], s)).filter(Boolean) : []);
    if (!learn) continue;
    const first = walk.first || DR.RULE.first;
    if (all.length <= first) continue; // too few sessions to learn from
    out.past = out.past || [];
    out.models = out.models || [];
    out.leans = out.leans || [];
    out.past[q] = DR.sum(await DR.walk(all, { ...walk, pause, step }));
    out.models[q] = await DR.teach(all, { ...walk, pause });
    out.leans[q] = DR.leansOn(out.models[q]);
  }
  return { ...out, newest };
}

if (require.main === module) {
  const arg = (/** @type {unknown} */ k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
  try {
    os.setPriority(10); // the desk comes first
  } catch (_) {
    /* not allowed here: it runs at the usual priority */
  }
  process.on("disconnect", () => process.exit(1)); // the server that asked is gone: up to an hour of work and 3 GB for nobody
  if (!process.env.MONGO_URI) require("./env").loadEnv();
  work(JSON.parse(fs.readFileSync(arg("in"), "utf8")), { open: require("./measure-shots").openHistory })
    .then((out) => {
      fs.writeFileSync(arg("out"), JSON.stringify(out));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err && err.message ? err.message : err);
      process.exit(1);
    });
}

module.exports = { work };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./market/nightpair").TailOfOut} TailOfOut */
/** @typedef {import("./market/wideshots").WorldOfTails} WorldOfTails */
/** @typedef {import("./setupfactory").ExDatesOut} ExDatesOut */
/** @typedef {import("./setupfactory").RankAskOut} RankAskOut */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ entries?: unknown[], search?: boolean, flips?: number, ex: ExDatesOut, who?: string | null, rank?: RankAskOut | null, to?: string }} WorkArgs */
/** @typedef {{ symbol: string, date: string, q: number, x: Shape, y: number, atr: number, stop: number, up: { gross: number, net: number, stress: number }, down: { gross: number, net: number, stress: number } }} Row */
/** @typedef {{ gap: number, day: number, move: number, hour: number, first: number, volume: number, vwap: number, place: number, used: number, range: number, r1: number, r5: number, r20: number, r60: number, high60: number, low60: number, volume1: number, size: number, place1: number, "move×volume": number, "gap×day": number, "hour×volume": number, "day×r5": number, "gap size": number }} Shape */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["fresh"]>} WorkFresh */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["pair"]>} WorkPair */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["rank"]>} WorkRank */
/** @typedef {{ date: string, o: number, c: number, up: { gross: number, net: number, stress: number, how: string }, down: { gross: number, net: number, stress: number, how: string } }} RowRow */
/** @typedef {{ fresh: unknown[][], past: null, models: { id: string, name: string, note: string }[] | null, leans: Lean[] | null, newest?: string, tail?: Record<string, Tail> }} Out */
/** @typedef {{ s: string, at: number, dir: string, str: string, px: number, atr: number }} Lean */
/** @typedef {{ date: string, c: number, atr: number, r1: number, r5: number, r20: number, r60: number, high60: number, low60: number, volume1: number, size: number, place1: number, usual: number[] }} Tail */
/** @typedef {{ at: string, newest: string, from: string, sessions: number, stocks: number, fresh: Record<string, never>, search: boolean | null, tails: WorldOfTails, pair: { days: Day[], tail: TailOfOut, spreads: number[] }, odd: unknown[], rank: Out, empty?: undefined }} WorkResult */
/** @typedef {{ date: string, n: number, R: number, stress: number, gross: number, net: number, long: string, short: string, wide: number }} Day */
