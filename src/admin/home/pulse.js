// The arithmetic of /vdesk's market charts (29 Nov 2026): sparklines, the NIFTY 500's breadth and movers, futures build-ups, the news
// mix and today's picks. Pure functions over what the server already answers; a figure that is not known stays null.

import { num } from "./homeData";

/** The latest session's closes from intraday candles, with the previous session's close; the live price ends today's line. */
export function sparkOf(candles, { last = null, today = "" } = {}) {
  const bars = ((candles && candles.candles) || []).filter((b) => b && num(b.c) && b.t);
  if (!bars.length) return null;
  const day = String(bars[bars.length - 1].t).slice(0, 10);
  const points = bars.filter((b) => String(b.t).slice(0, 10) === day).map((b) => ({ t: String(b.t).slice(11, 16), v: b.c }));
  const before = bars.filter((b) => String(b.t).slice(0, 10) < day);
  // only today's own line takes the live price: an earlier day's line is left as it closed
  if (num(last) && day === today && points.length) points[points.length - 1] = { ...points[points.length - 1], v: last };
  return points.length > 1 ? { day, points, prev: before.length ? before[before.length - 1].c : null } : null;
}

const RSI_BUCKETS = [
  { key: "b1", label: "≤30", cls: "is-down2", test: (x) => x <= 30 },
  { key: "b2", label: "30–40", cls: "is-down1", test: (x) => x > 30 && x < 40 },
  { key: "b3", label: "40–60", cls: "is-mid", test: (x) => x >= 40 && x <= 60 },
  { key: "b4", label: "60–70", cls: "is-up1", test: (x) => x > 60 && x < 70 },
  { key: "b5", label: "70+", cls: "is-up2", test: (x) => x >= 70 },
];

/** Advances and declines, the share above VWAP and the spread of RSI across one index's board. */
export function boardBreadth(board) {
  const rows = ((board && board.ready && board.rows) || []).filter((r) => num(r.changePct));
  if (!rows.length) return null;
  const vw = rows.filter((r) => num(r.vsVwapPct));
  const rsi = rows.filter((r) => num(r.rsi));
  const advances = rows.filter((r) => r.changePct > 0).length;
  const declines = rows.filter((r) => r.changePct < 0).length;
  return {
    live: Boolean(board.live),
    total: rows.length,
    advances,
    declines,
    unchanged: rows.length - advances - declines,
    aboveVwap: vw.filter((r) => r.vsVwapPct > 0).length,
    belowVwap: vw.filter((r) => r.vsVwapPct <= 0).length,
    rsi: rsi.length ? RSI_BUCKETS.map((b) => ({ key: b.key, label: b.label, cls: b.cls, value: rsi.filter((r) => b.test(r.rsi)).length })) : null,
  };
}

/** The day's biggest risers and fallers, and the stocks trading far more than usual. */
export function movers(board, n = 5) {
  const rows = ((board && board.ready && board.rows) || []).filter((r) => num(r.changePct));
  const by = (f) => [...rows].sort(f).slice(0, n);
  const unusual = rows.filter((r) => num(r.relTurnover));
  return {
    gainers: by((a, b) => b.changePct - a.changePct).filter((r) => r.changePct > 0),
    losers: by((a, b) => a.changePct - b.changePct).filter((r) => r.changePct < 0),
    unusual: [...unusual].sort((a, b) => b.relTurnover - a.relTurnover).slice(0, n),
  };
}

const KINDS = [
  { id: "long build-up", label: "Long build-up", cls: "is-long", read: "price up, OI up" },
  { id: "short covering", label: "Short covering", cls: "is-swing", read: "price up, OI down" },
  { id: "long unwinding", label: "Long unwinding", cls: "is-c", read: "price down, OI down" },
  { id: "short build-up", label: "Short build-up", cls: "is-short", read: "price down, OI up" },
];

/** The futures build-ups: now while the market trades, else the last finished session's. */
export function buildParts(setup) {
  const b = setup && (setup.build || setup.prevBuild);
  if (!b || !b.counts) return null;
  return {
    now: Boolean(setup.build),
    known: b.known ?? null,
    parts: KINDS.map((k) => ({ id: k.id, label: k.label, cls: k.cls, value: b.counts[k.id] || 0 })),
    leaders: KINDS.map((k) => ({ ...k, list: ((b.lists && b.lists[k.id]) || []).slice(0, 3) })).filter((k) => k.list.length),
  };
}

/** The news of the last day, counted by its tone. */
export function newsMix(social) {
  if (!social || !social.items) return null;
  const events = social.events || [];
  const positive = events.filter((e) => e.sentiment > 0.15).length;
  const negative = events.filter((e) => e.sentiment < -0.15).length;
  return {
    mood: social.mood || null,
    items: social.items,
    parts: [
      { id: "pos", label: "Positive", cls: "is-long", value: positive },
      { id: "neu", label: "Neutral", cls: "is-none", value: events.length - positive - negative },
      { id: "neg", label: "Negative", cls: "is-short", value: negative },
    ],
    radar: (social.radar || []).slice(0, 6),
    stories: (social.alerts || []).slice(0, 3),
  };
}

/** Today's Stocks of the Day for the first screen: the best of each side; before the open, the candidates to watch. */
export function topPicks(view, n = 3) {
  if (!view || !view.phase) return null;
  const list = view.snap && !view.stale ? view.snap.list || [] : [];
  // 30 Dec 2026: a stock that another of the desk's lists has the other way round has lost its rank, so it is not among the best
  const split = (x) => Boolean(x.agree && x.agree.status === "disagree");
  const pick = (side) => list.filter((x) => x.side === side && !split(x)).slice(0, n);
  const r = view.record || {};
  const longFirst = !(r.longs && r.longs.word === "loses"); // a side whose calls have lost money stands second, to watch only
  const record = view.record && view.record.total && view.record.total.n ? view.record.total : null;
  return {
    phase: view.phase.label,
    phaseId: view.phase.id || "",
    connected: view.connected !== false,
    asOf: list.length ? view.snap.at : null,
    picks: longFirst ? [...pick("long"), ...pick("short")] : [...pick("short"), ...pick("long")],
    sides: [["Longs", r.longs], ["Shorts", r.shorts]].filter(([, s]) => s && s.n).map(([name, s]) => ({ name, ...s })),
    candidates: list.length ? [] : (view.candidates || []).filter((x) => !split(x)).slice(0, 2 * n),
    record,
    split: list.filter(split).map((x) => x.symbol),
    proven: Boolean(view.model && view.model.proven),
  };
}

/** The sector indices, strongest first. */
export const sectorRows = (context) => ((context && context.sectors) || []).filter((s) => num(s.changePct));

/** GIFT Nifty, the rupee, crude and gold, as far as they are read. */
export const worldRows = (context) => ((context && context.items) || []).filter((x) => x.group === "world" && x.available && num(x.changePct));

/**
 * The sector heatmap (phase 4, 4 Dec 2026): the NIFTY 500 board grouped by its NSE sector group (the server tags each row),
 * each group's equal-weighted average move today, how many of its stocks rose, and its biggest mover. "Other" is left out:
 * the server's table covers the large names only, so "Other" is not a sector.
 */
export function sectorMap(board) {
  const rows = (board && board.rows) || [];
  const by = new Map();
  for (const r of rows) {
    if (!r || !r.sector || r.sector === "Other" || !num(r.changePct)) continue;
    const g = by.get(r.sector) || { name: r.sector, n: 0, sum: 0, up: 0, top: null };
    g.n += 1;
    g.sum += r.changePct;
    if (r.changePct > 0) g.up += 1;
    if (!g.top || Math.abs(r.changePct) > Math.abs(g.top.changePct)) g.top = { symbol: r.symbol, changePct: r.changePct };
    by.set(r.sector, g);
  }
  return [...by.values()]
    .map((g) => ({ name: g.name, stocks: g.n, rising: g.up, avgPct: Math.round((g.sum / g.n) * 100) / 100, top: g.top }))
    .sort((a, z) => z.avgPct - a.avgPct);
}
