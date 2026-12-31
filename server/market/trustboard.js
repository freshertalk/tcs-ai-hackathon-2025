"use strict";
// How far to rely on the desk (31 December 2026) — docs/architecture/63-one-list-one-table.md.
//
// Every part that says buy, sell, up or down, in one table: what its calls have made or lost each after charges, over how many sessions,
// and one word by the one rule of market/standing.js: proven, not proven or losing. Home shows it; the same word stands on every list.
// Pure: records in, rows out. A record that cannot be read leaves its line out; the others still have theirs.

const { standOf, RULE } = require("./standing");

const { num } = require("../figures");
const MIN_CALLS = 100; // a forecast with fewer judged calls than this is not judged at all, whatever its sessions
/** @type {Record<string, number>} */ const ORDER = { proven: 0, "not proven": 1, losing: 2 };

/** One line. @param r - { n, sessions, net, unit: "%" | "R", t } */
/** @returns {LineRow} */
function line(/** @type {string} */ id, /** @type {string} */ name, /** @type {string} */ where, /** @type {Rec | null | undefined} */ r) {
  if (!r || !(/** @type {number} */ (r.n) > 0) || !num(r.net)) return { id, name, where, n: (r && r.n) || 0, sessions: (r && r.sessions) || 0, net: null, unit: (r && r.unit) || "%", proof: "not proven" };
  const sessions = r.sessions || 0;
  if (r.least && /** @type {number} */ (r.n) < r.least) return { id, name, where, n: /** @type {number} */ (r.n), sessions, net: r.net, unit: /** @type {string} */ (r.unit), proof: "not proven", few: true, note: "too few to judge" };
  return { id, name, where, n: /** @type {number} */ (r.n), sessions, net: /** @type {number | null} */ (r.net), unit: /** @type {string} */ (r.unit), proof: standOf({ net: /** @type {number} */ (r.net), sessions, t: /** @type {number | null} */ (r.t) }) };
}

/** Returns { rows, proven: n, of: n, text } — proven first, then not proven, then losing; the better result first in each */
function trustBoard(/** @type {Sources} */ { call, bench, daypicks, ten, autopilot } = {}) {
  const read = (/** @type {(() => any) | undefined} */ fn) => {
    try {
      return /** @type {() => any} */ (fn)() || null;
    } catch (_) {
      return null;
    }
  };
  /** @type {LineRow[]} */ const rows = [];
  const b = read(bench) || {};
  const c = read(call);
  if (c) rows.push(line("call", "Live call on a stock", "Desk, Watchlist, Now", { n: c.calls, sessions: c.sessions, net: c.net, unit: "%", t: c.t }));
  const d = read(daypicks);
  if (d) for (const [key, name] of [["longs", "Stocks of the Day, long"], ["shorts", "Stocks of the Day, short"]]) if (d[key]) rows.push(line(`day:${key}`, name, "Research, home", { n: d[key].n, sessions: d[key].days, net: d[key].avgR, unit: "R", t: d[key].t }));
  const f = read(ten)?.fill;
  if (f) rows.push(line("ten", "Ten at 8 AM, its side", "Research, home", { n: f.calls, sessions: f.dates, net: f.netPct, unit: "%", t: f.t }));
  const a = read(autopilot);
  if (a && a.overall) rows.push(line("autopilot", "Autopilot's triggers", "Desk", { n: a.overall.n, sessions: a.overall.sessions, net: a.overall.net, unit: "R", t: a.overall.t }));
  /** @type {any[]} */ const engines = Array.isArray(b.rows) ? b.rows : [];
  const setups = engines.filter((r) => String(r.id).startsWith("setup:")).map((r) => line(r.id, String(r.name).replace(/^Set-up: /, ""), "scanner", { n: r.n, sessions: r.sessions, net: r.avgR, unit: "R", t: r.t }));
  for (const s of setups) if (s.proof === "proven") rows.push({ ...s, name: `Set-up: ${s.name}` });
  const all = engines.find((r) => r.id === "setups");
  if (all) rows.push({ ...line("setups", "Named set-ups, all together", "Desk, scanner", { n: all.n, sessions: all.sessions, net: all.avgR, unit: "R", t: all.t }), note: `${setups.filter((s) => s.proof === "proven").length || "none"} of the ${setups.length} proven on its own` });
  /** @type {Record<string, string>} */ const NAMES = { "best:5": "Forecast, next 5 minutes", "best:15": "Forecast, next 15 minutes", "morning:opening": "Morning call after the open", open: "Opening-price forecast" };
  /** @type {Record<string, string>} */ const WHERE = { "best:5": "Desk", "best:15": "Desk", "morning:opening": "Desk", open: "Desk, before 9:15" };
  for (const r of (b.forecasts && b.forecasts.rows) || []) if (NAMES[r.id]) rows.push({ ...line(r.id, NAMES[r.id], WHERE[r.id], { n: r.judged, sessions: r.sessions, net: r.netPct, unit: "%", t: r.netT, least: MIN_CALLS }), ...(num(r.hitPct) && r.judged >= MIN_CALLS ? { note: `right ${Math.round(r.hitPct)}% of the time` } : {}) });
  const thin = (/** @type {LineRow} */ r) => Number(Boolean(r.few) || !r.n); // a handful of calls says nothing: under those with a record, whatever it made
  rows.sort((x, y) => ORDER[x.proof] - ORDER[y.proof] || thin(x) - thin(y) || (num(y.net) ? y.net : -99) / (y.unit === "R" ? 3 : 1) - (num(x.net) ? x.net : -99) / (x.unit === "R" ? 3 : 1));
  const good = rows.filter((r) => r.proof === "proven");
  const bad = rows.filter((r) => r.proof === "losing").length;
  const text = !rows.length
    ? "No record has been read yet."
    : good.length
      ? `Proven after charges: ${good.map((r) => r.name).join("; ")}. The rest is for watching and for planning your risk.`
      : `Nothing here is proven to make money after charges yet${bad ? `, and ${bad} of ${rows.length} have lost` : ""}. Use it to watch, to plan the stop and the size, or on paper; do not enter on it alone.`;
  return { rows, proven: good.length, of: rows.length, text, rule: `Proven: a profit after charges over at least ${RULE.minDays} sessions, clear of chance. Losing: a loss over as many.` };
}

module.exports = { trustBoard };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ n?: number, sessions?: number, net?: number | null, unit?: string, t?: number | null, least?: number }} Rec */
/** @typedef {{ call?: () => any, bench?: () => any, daypicks?: () => any, ten?: () => any, autopilot?: () => any }} Sources */
/** @typedef {{ id: string, name: string, where: string, n: number, sessions: number, net: number | null, unit: string, proof: string, note?: string, few?: boolean }} LineRow */
