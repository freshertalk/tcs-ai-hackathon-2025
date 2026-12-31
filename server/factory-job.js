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
async function work(/** @type {WorkArgs} */ { entries = [], search = false, flips, ex, who = null, rank = null, to = "" }, /** @type {{ open: Open, now?: number, step?: ((t: string) => void) | null }} */ { open, now = Date.now(), step = null }) {
  const { costOf } = require("./setuplab");
  const h = await open({ deep: true });
  if (!h.rows.size) return { empty: true };
  const slipPct = h.slip && Number(h.slip.slipPct) > 0 ? Number(h.slip.slipPct) : undefined;
  const pause = () => new Promise((r) => setImmediate(r));
  const view = who ? A.asOf(who) : null; // which stocks count on which day
  // 31 Dec 2026: not past the session nine stocks in ten hold: a session half downloaded was scored on the stocks that had it, and kept
  const end = to ? Date.parse(`${to}T23:59:59+05:30`) : Infinity;
  const barsOf = (/** @type {string} */ s) => h.unpack(h.rows.get(s)).filter((/** @type {Bar} */ b) => b.t <= end);
  const world = await W.worldOf({ symbols: [...h.rows.keys()].sort(), bars: barsOf, cost: costOf, slipPct, pause, step, tail: true, member: /** @type {Parameters<typeof W.worldOf>[0]["member"]} */ (view && view.member) });
  /** @type {Record<string, unknown>} */ const fresh = {};
  for (const e of entries) fresh[e.id] = await W.forwardOf(world, e.c, e.since);
  // the overnight pair (market/nightpair.js): every session replayed, and what tomorrow's 9:20 needs
  /** @type {Record<string, ReturnType<typeof NP.rowsOf>>} */ const rows = {};
  /** @type {{ rows: Rows, tail: Record<string, unknown>, done?: Out } | null} */
  const ranked = rank ? { rows: [], tail: {} } : null;
  const odd = []; // sessions left out because their stored bars are broken (robot/rescale.js)
  for (const s of h.rows.keys()) {
    const bars = barsOf(s);
    for (const date of oddDates(bars)) odd.push({ symbol: s, date });
    const days = W.daysOf(levelled(bars));
    rows[s] = NP.rowsOf(/** @type {Parameters<typeof NP.rowsOf>[0]} */ (/** @type {unknown} */ (days)), costOf);
    if (ranked) {
      // the learned ranking (market/dayrank.js): every session when it learns again, only the new ones otherwise
      const asked = /** @type {Ask} */ (rank); // there is a ranking only when one was asked
      const r = DR.rowsOf(s, /** @type {Parameters<typeof DR.rowsOf>[1]} */ (/** @type {unknown} */ (days)), costOf, { from: asked.learn ? "" : asked.scored || "" });
      for (const x of r.rows) if (!view || view.member(s, x.date)) ranked.rows.push(x);
      if (r.tail) ranked.tail[s] = r.tail;
    }
    await pause();
  }
  const newest = world.dates[world.dates.length - 1] || null;
  const pair = { days: NP.replay(/** @type {Parameters<typeof NP.replay>[0]} */ (/** @type {unknown} */ (rows)), /** @type {Parameters<typeof NP.replay>[1]} */ (/** @type {unknown} */ (ex))), tail: NP.tailOf(/** @type {Parameters<typeof NP.tailOf>[0]} */ (/** @type {unknown} */ (rows)), /** @type {string} */ (newest)), spreads: NP.spreadsOf(/** @type {Parameters<typeof NP.spreadsOf>[0]} */ (/** @type {unknown} */ (rows))).slice(-NP.RULE.usual).map((x) => x.s) };
  if (ranked) ranked.done = await rankWork(/** @type {Ask} */ (rank), ranked.rows, /** @type {string} */ (newest), { pause, step });
  const rec = search ? await W.measureWide(/** @type {Parameters<typeof W.measureWide>[0]} */ (/** @type {unknown} */ ({ world, cost: costOf, flips, now, where: "this server", pause, step }))) : null;
  const peopled = A.said(view, world.dates);
  if (rec) Object.assign(rec, { membership: peopled.membership, caution: `${peopled.text} The stored bars are those of today's members only.` });
  return { at: new Date(now).toISOString(), newest, from: world.dates[0] || null, sessions: world.dates.length, stocks: world.stocks, fresh, search: rec, tails: world.tails, pair, odd, rank: ranked && { ...ranked.done, tail: ranked.tail } };
}

/** The learned ranking's evening: the new sessions ranked by the trees that were in use on them; and, when asked, everything learned again. */
async function rankWork(/** @type {Ask} */ { learn, models, scored, walk = {} }, /** @type {Rows} */ rows, /** @type {string} */ newest, /** @type {{ pause: () => Promise<unknown>, step: ((t: string) => void) | null }} */ { pause, step }) {
  /** @type {Out} */ const out = { fresh: [], past: null, models: null, leans: null };
  for (let q = 0; q < DR.RULE.times.length; q += 1) {
    const all = DR.sessionsOf(rows, q);
    out.fresh.push(models && models[q] ? all.filter((s) => s.date > scored).map((s) => DR.dayOf(/** @type {Parameters<typeof DR.dayOf>[0]} */ (models[q]), s)).filter(Boolean) : []);
    if (!learn) continue;
    const first = walk.first || DR.RULE.first;
    if (all.length <= first) continue; // too few sessions to learn from
    out.past = out.past || [];
    out.models = out.models || [];
    out.leans = out.leans || [];
    /** @type {unknown[]} */ (out.past)[q] = DR.sum(/** @type {Parameters<typeof DR.sum>[0]} */ (/** @type {unknown} */ (await DR.walk(/** @type {Parameters<typeof DR.walk>[0]} */ (/** @type {unknown} */ (all)), /** @type {Parameters<typeof DR.walk>[1]} */ (/** @type {unknown} */ ({ ...walk, pause, step }))))));
    /** @type {unknown[]} */ (out.models)[q] = await DR.teach(/** @type {Parameters<typeof DR.teach>[0]} */ (/** @type {unknown} */ (all)), /** @type {Parameters<typeof DR.teach>[1]} */ (/** @type {unknown} */ ({ ...walk, pause })));
    /** @type {unknown[]} */ (out.leans)[q] = DR.leansOn(/** @type {Parameters<typeof DR.leansOn>[0]} */ (/** @type {unknown[]} */ (out.models)[q]));
  }
  return { ...out, newest };
}

if (require.main === module) {
  const arg = (/** @type {string} */ k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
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
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {{ entries?: { id: string, c: any, since: any }[], search?: boolean, flips?: number, ex: unknown, who?: any, rank?: Ask | null, to?: string }} WorkArgs */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["fresh"]>} WorkFresh */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["pair"]>} WorkPair */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof work>>>["rank"]>} WorkRank */
/** @typedef {(o: { deep: boolean }) => Promise<{ rows: Map<string, string>, unpack: (rec: any) => Bar[], slip: { slipPct?: unknown } | null }>} Open */
/** @typedef {{ learn: boolean, models: unknown[] | null, scored: string, walk?: { first?: number } }} Ask what the factory asks of the learned ranking */
/** @typedef {ReturnType<typeof DR.rowsOf>["rows"]} Rows */
/** @typedef {{ fresh: unknown[][], past: unknown[] | null, models: unknown[] | null, leans: unknown[] | null, newest?: string, tail?: Record<string, unknown> }} Out */
/** @typedef {{ empty?: boolean, at?: string, newest?: string | null, from?: string | null, sessions?: number, stocks?: number, fresh?: Record<string, unknown>, search?: any, tails?: any, pair?: any, odd?: unknown[], rank?: any }} WorkResult */
