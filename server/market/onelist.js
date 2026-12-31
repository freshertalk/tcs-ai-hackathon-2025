"use strict";
// One answer from three lists (30 December 2026) — docs/architecture/56-lab-and-lists.md.
//
//   WHY      Stocks of the Day, the Ten at 8 AM and the Top 10 pick by different rules. Read one after the other they gave a trader
//            three answers, and now and then "long" and "short" on the same stock
//   ONE      each stock carries one status for the session: on two or more lists the same way ("agree"), on one list only ("one"),
//            in play without a side ("flat"), or long on one and short on another ("disagree"): leave it, and it loses its rank
//   WORDS    how strongly it is said is decided by the lists' own records, by the rule of docs/architecture/51 (market/standing.js):
//            "proven" only with a profit after costs over 20 sessions and a t of 3, whole sessions counted. Agreement is no proof:
//            three lists that lose money do not make a good one together
//
// Pure: no clock, no network, no database.

const { standOf } = require("./standing");

const SIZE = 10;
/** @type {Record<string, number>} */ const WEIGHT = { proven: 3, "not proven": 1, losing: 0.5 };
const { round2: r2, round3: r3 } = require("../figures");

/**
 * What one side's picks of a list have made. @param rows - [{ date, net }] net: after costs, in `unit`
 * Returns { n, days, winPct, avg, t, unit, proof }
 */
function recordOf(/** @type {{ date: string, side: string, net: number }[]} */ rows, /** @type {string} */ unit) {
  const n = rows.length;
  if (!n) return { n: 0, days: 0, winPct: null, avg: null, t: null, unit, proof: "not proven" };
  const avg = rows.reduce((a, x) => a + x.net, 0) / n;
  /** @type {Map<string, number>} */ const by = new Map();
  for (const x of rows) by.set(x.date, (by.get(x.date) || 0) + x.net - avg);
  const days = by.size;
  const error = days > 1 ? Math.sqrt((days / (days - 1)) * [...by.values()].reduce((a, d) => a + d * d, 0)) / n : 0;
  const t = error > 0 ? r2(avg / error) : null;
  return { n, days, winPct: Math.round((rows.filter((x) => x.net > 0).length / n) * 100), avg: r3(avg), t, unit, proof: standOf({ net: avg, sessions: days, t }) };
}

/** @type {Record<string, string>} */ const SAID = { proven: "proven to pay so far", "not proven": "not proven", losing: "has lost money" };
/** "43% of 320 picks made money, −0.049R each after costs, 22 days: has lost money" */
function recordWords(/** @type {Shape} */ r) {
  if (!r || !r.n) return "no record yet";
  const money = `${/** @type {number} */ (r.avg) > 0 ? "+" : /** @type {number} */ (r.avg) < 0 ? "−" : ""}${Math.abs(/** @type {number} */ (r.avg))}${r.unit}`;
  return `${r.winPct}% of ${r.n.toLocaleString("en-IN")} picks made money, ${money} each after costs, ${r.days} day${r.days === 1 ? "" : "s"}: ${SAID[r.proof]}`;
}

/** @type {Record<string, string>} */ const UP = { long: "LONG", short: "SHORT" };
const names = (/** @type {string[]} */ l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : l[0]);

/**
 * One stock's status. @param on - [{ list, side, rank }] the lists that hold it; list = { id, name, record: { long, short } }
 * @param of how many lists there are for this session
 * Returns { status, side, act, proof, text, lists: [{ id, name, side, rank }] }
 */
function statusOf(/** @type {({ list: List, side: string | null, rank: number | null })[]} */ on, /** @type {number} */ of) {
  const lists = on.map((x) => ({ id: x.list.id, name: x.list.name, side: x.side || null, rank: x.rank || null }));
  const sided = on.filter((x) => x.side);
  const sides = new Set(sided.map((x) => x.side));
  if (sides.size > 1) {
    const say = (/** @type {string} */ s) => names(sided.filter((x) => x.side === s).map((x) => x.list.name));
    return { status: "disagree", side: null, act: false, proof: "not proven", text: `Lists disagree: leave it (${say("long")} long, ${say("short")} short).`, lists };
  }
  if (!sided.length) return { status: "flat", side: null, act: false, proof: "not proven", text: "In play, no side: no list says which way.", lists };
  const side = sided[0].side;
  const proofs = sided.map((x) => /** @type {Record<string, Shape>} */ (x.list.record || {})[/** @type {string} */ (side)]?.proof || "not proven");
  const proof = proofs.includes("proven") ? "proven" : proofs.every((p) => p === "losing") ? "losing" : "not proven";
  const where = sided.length > 1 ? `${UP[/** @type {string} */ (side)]} on ${sided.length} of ${of} lists` : `${UP[/** @type {string} */ (side)]} on ${sided[0].list.name} only`;
  const end =
    proof === "proven"
      ? `${names(sided.filter((_, i) => proofs[i] === "proven").map((x) => x.list.name))} has a proven record on this side`
      : proof === "losing"
        ? `watch only: ${sided.length > 1 ? "their" : "its"} ${side} picks have lost money after costs`
        : `watch only: ${sided.length > 1 ? "none of them is" : "it is not"} proven to make money`;
  return { status: sided.length > 1 ? "agree" : "one", side, act: proof === "proven", proof, text: `${where}; ${end}.`, lists };
}

/**
 * The lists of one session made one.
 * @param lists - [{ id, name, rows: [{ symbol, side: "long" | "short" | null, rank, more }], record: { long, short, all } }] more: ranked for one of
 *              the page's stock groups only, so it has a side but no place on the list
 * Returns { of, lists: [{ id, name, n, proof, record, text }], stocks: { SYMBOL: status }, shortlist: [{ rank, symbol, … }], split, text }
 */
function merge(/** @type {List[]} */ lists) {
  /** @type {Map<string, ({ list: List, side: string | null, rank: number | null })[]>} */ const by = new Map();
  /** @type {Set<string>} */ const main = new Set(); // on a list itself, not only among the stocks it ranked for a group
  for (const list of lists) for (const r of list.rows) if (!r.more) main.add(r.symbol);
  for (const list of lists) for (const r of list.rows) /** @type {{ list: List, side: string | null, rank: number | null }[]} */ (by.get(r.symbol) || by.set(r.symbol, []).get(r.symbol)).push({ list, side: r.side || null, rank: r.rank || null });
  /** @type {Record<string, StatusOfOut>} */ const stocks = {};
  /** @type {Row2[]} */ const rows = [];
  for (const [symbol, on] of by) {
    const s = statusOf(on, lists.length);
    stocks[symbol] = s;
    if (!s.side || !main.has(symbol)) continue;
    const weight = on.filter((x) => x.side).reduce((a, x) => a + WEIGHT[/** @type {Record<string, Shape>} */ (x.list.record || {})[/** @type {string} */ (s.side)]?.proof || "not proven"], 0);
    rows.push({ symbol, weight, best: Math.min(...on.map((x) => x.rank || 99)), ...s });
  }
  rows.sort((a, b) => b.weight - a.weight || a.best - b.best || (a.symbol < b.symbol ? -1 : 1));
  const shortlist = rows.slice(0, SIZE).map(({ weight, best, ...x }, i) => ({ rank: i + 1, ...x }));
  const split = Object.keys(stocks)
    .filter((s) => stocks[s].status === "disagree")
    .sort();
  const about = lists.map((l) => ({ id: l.id, name: l.name, n: l.rows.filter((r) => !r.more).length, proof: l.record?.all?.proof || "not proven", record: l.record || null, text: recordWords(l.record?.all) }));
  const both = rows.filter((x) => x.status === "agree").length;
  const proven = about.filter((l) => l.proof === "proven").map((l) => l.name);
  const text = [
    lists.length > 1
      ? `${both ? `${both} stock${both === 1 ? " is" : "s are"} on more than one list the same way` : "No stock is on two lists the same way"}${split.length ? `; the lists disagree on ${split.join(", ")}: leave ${split.length === 1 ? "it" : "them"}` : ""}.`
      : "Only one list is made for this session yet.",
    proven.length ? `Proven to pay so far: ${names(proven)}.` : "No list is proven to make money after costs: these are stocks to watch.",
  ].join(" ");
  return { of: lists.length, lists: about, stocks, shortlist, split, text };
}

/**
 * A list's own rows with each stock's one status; where the lists disagree a row goes to the end and has no rank.
 * @param one merge()   @param rows the list's rows, best first, each with `symbol`
 */
function mark(/** @type {{ stocks: MergeStocks }} */ one, /** @type {Row[]} */ rows) {
  const all = rows.map((x) => ({ ...x, agree: one.stocks[x.symbol] || null }));
  const out = (/** @type {Row} */ x) => Boolean(x.agree && x.agree.status === "disagree");
  let k = 0;
  return [...all.filter((x) => !out(x)), ...all.filter(out)].map((x) => ({ ...x, rank: out(x) ? null : (k += 1) }));
}

module.exports = { SIZE, recordOf, recordWords, merge, mark };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadListRowData */
/** @typedef {import("../types/records").Stored} ReadListRowPlan */
/** @typedef {import("../setup").RecordFromClose} RecordFromClose */
/** @typedef {import("./evidence").RecordOfOut} RecordOfOut2 */
/** @typedef {import("./tradecore").ReviewRecordLevel} ReviewRecordLevel */
/** @typedef {NonNullable<ReturnType<typeof statusOf>>} StatusOfOut */
/** @typedef {NonNullable<ReturnType<typeof recordOf>>} RecordOfOut */
/** @typedef {{ n?: number, days?: number, winPct?: number | null, avg: number | null, unit?: string, proof: string, t?: null }} Shape */
/** @typedef {{ id: string, name: string, rows: ({ symbol: string, side: string | null, rank: number, more?: boolean })[], record: { all: Shape, long: Shape, short: Shape } }} List */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof merge>>["stocks"]>} MergeStocks */
/** @typedef {{ symbol: string, side?: string, rank?: number, score?: number, data?: ReadListRowData, plan?: ReadListRowPlan, reasons?: string[], against?: string[], tags?: unknown[], watch?: boolean, lean?: string | null, agree?: StatusOfOut | null }} Row */
/** @typedef {{ "5"?: RecordOfOut2, "15"?: RecordOfOut2, total?: number, resolved?: number, target?: number, stop?: number, expired?: number, notTriggered?: number, pending?: number, rejected?: number, sumR?: number, avgR?: number | null, winRatePct?: number | null, called?: number, right?: number, hitRate?: number | null, avgPct?: number | null, t?: null, proven?: boolean, need?: number, fromClose?: RecordFromClose, last?: unknown[], rule?: string, level?: ReviewRecordLevel }} RecordT */
/** @typedef {NonNullable<ReturnType<typeof mark>>[number] & { record?: RecordT | null, call?: string | null }} MarkRow */
/** @typedef {{ symbol: string, weight: number, best: number, status: string, side: string | null, act: boolean, proof: string, text: string, lists: StatusOfList[] }} Row2 */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof statusOf>>["lists"]>[number]} StatusOfList */
