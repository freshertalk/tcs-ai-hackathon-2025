"use strict";
// The evening's heavy half of the set-up factory (server/setupfactory.js), in a process of its own (28 December 2026): it reads
// the stored history, adds the newest sessions to every set-up on trial and, when asked, searches every combination again. If it
// runs out of memory or hangs, only it ends; the site never notices.
//
//   node server/factory-job.js --in=<file> --out=<file>      in: { entries: [{ id, c, since }], search, flips, who }
//
// Reads the store and writes the one file it was given. No Zerodha request, no order, no AI. The file names stocks (their last
// sessions, for tomorrow's live reading), so it stays on the server.

const fs = require("fs");
const os = require("os");
const W = require("./market/wideshots");
const NP = require("./market/nightpair");
const A = require("./market/asof");

async function work({ entries = [], search = false, flips, ex, who = null }, { open, now = Date.now(), step = null }) {
  const { costOf } = require("./setuplab");
  const h = await open({ deep: true });
  if (!h.rows.size) return { empty: true };
  const slipPct = h.slip && Number(h.slip.slipPct) > 0 ? Number(h.slip.slipPct) : undefined;
  const pause = () => new Promise((r) => setImmediate(r));
  const view = who ? A.asOf(who) : null; // which stocks count on which day
  const world = await W.worldOf({ symbols: [...h.rows.keys()].sort(), bars: (s) => h.unpack(h.rows.get(s)), cost: costOf, slipPct, pause, step, tail: true, member: view && view.member });
  const fresh = {};
  for (const e of entries) fresh[e.id] = await W.forwardOf(world, e.c, e.since);
  // the overnight pair (market/nightpair.js): every session replayed, and what tomorrow's 9:20 needs
  const rows = {};
  for (const s of h.rows.keys()) {
    rows[s] = NP.rowsOf(W.daysOf(h.unpack(h.rows.get(s))), costOf);
    await pause();
  }
  const newest = world.dates[world.dates.length - 1] || null;
  const pair = { days: NP.replay(rows, ex), tail: NP.tailOf(rows, newest) };
  const rec = search ? await W.measureWide({ world, cost: costOf, flips, now, where: "this server", pause, step }) : null;
  const peopled = A.said(view, world.dates);
  if (rec) Object.assign(rec, { membership: peopled.membership, caution: `${peopled.text} The stored bars are those of today's members only.` });
  return { at: new Date(now).toISOString(), newest, from: world.dates[0] || null, sessions: world.dates.length, stocks: world.stocks, fresh, search: rec, tails: world.tails, pair };
}

if (require.main === module) {
  const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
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
