"use strict";
// What the AI reads for /vdesk's market briefing (29 Nov 2026): the market only — the tide, sectors and world cues, the morning setup,
// the NIFTY 500's breadth and leaders, today's Stocks of the Day, the news mood and the next expiries. Nothing from any account: the
// briefing is read by every admin. A part that cannot be read is left out and named, never guessed. Reads only.

const { num, r2 } = require("./figures");

const NOT_READY = "The briefing comes once the market can be read: log in to Zerodha on the Desk.";

/** One part, or null with its name noted. */
/** @template T @param {string[]} missing @param {string} name @param {() => Promise<T | null>} read */
async function part(missing, name, read) {
  try {
    const v = await read();
    if (v === null || v === undefined) missing.push(name);
    return v ?? null;
  } catch (_) {
    missing.push(name);
    return null;
  }
}

const row = (/** @type {BoardRow} */ r) => `${r.symbol} ${r.changePct >= 0 ? "+" : ""}${r2(r.changePct)}%${num(r.rsi) ? ` RSI ${Math.round(r.rsi)}` : ""}${num(r.relTurnover) ? ` turnover ${r2(r.relTurnover)}x usual` : ""}${num(r.vsVwapPct) ? ` ${r.vsVwapPct >= 0 ? "above" : "below"} VWAP` : ""}`;

function breadthOf(/** @type {Board | null} */ board) {
  const rows = ((board && board.rows) || []).filter((r) => num(r.changePct));
  if (!rows.length) return null;
  const byMove = [...rows].sort((a, b) => b.changePct - a.changePct);
  const withVwap = rows.filter((r) => num(r.vsVwapPct));
  const b = /** @type {Board} */ (board); // it has rows
  return {
    live: Boolean(b.live),
    advances: b.breadth ? b.breadth.advances : null,
    declines: b.breadth ? b.breadth.declines : null,
    aboveVwap: withVwap.length ? withVwap.filter((r) => r.vsVwapPct > 0).length : null,
    ofWithVwap: withVwap.length || null,
    overbought: rows.filter((r) => r.rsi >= 70).length,
    oversold: rows.filter((r) => num(r.rsi) && r.rsi <= 30).length,
    gainers: byMove.slice(0, 8).map(row),
    losers: byMove.slice(-8).reverse().map(row),
    symbols: [...byMove.slice(0, 8), ...byMove.slice(-8)].map((r) => r.symbol),
  };
}

/**
 * @param sources - { market, setup, daypicks, social, expiries: () => view }
 * Returns { symbols, figures } for the reviewer
 */
async function homeBrief(/** @type {HomeBriefArgs} */ { market, setup = null, daypicks = null, social = null, expiries = null } = /** @type {HomeBriefArgs} */ ({})) {
  /** @type {string[]} */ const missing = [];
  const context = await part(missing, "the market's tide and sectors", async () => {
    const c = market && typeof market.context === "function" ? await market.context() : null;
    return c && /** @type {Context} */ (c).available ? /** @type {Context} */ (c) : null;
  });
  const board = await part(missing, "the NIFTY 500's breadth", async () => breadthOf(/** @type {Board} */ (/** @type {object} */ (await market.screenerBoard(/** @type {Parameters<MarketService["screenerBoard"]>[0]} */ (/** @type {object} */ ({ index: "nifty500" })))))));
  const picks = await part(missing, "Stocks of the Day", async () => (daypicks ? daypicks.brief() : null));
  // without the market itself there is nothing to brief on
  if (!context && !board) throw Object.assign(new Error(NOT_READY), { status: 409, code: "not_ready" });
  const morning = await part(missing, "the morning setup", async () => (setup && typeof setup.brief === "function" ? setup.brief() : null));
  const news = await part(missing, "the news mood", async () => {
    const d = social && typeof social.digest === "function" ? social.digest({ hours: 24 }) : null;
    if (!d || !d.items) return null;
    return { mood: d.mood, items: d.items, mostTalked: (d.radar || []).slice(0, 8).map((x) => `${x.symbol} ${x.mentions} mentions, ${x.tone}`), bigStories: (d.events || []).filter((e) => e.impact === "high").slice(0, 5).map((e) => e.title) };
  });
  const next = await part(missing, "the expiry calendar", async () => {
    const v = typeof expiries === "function" ? expiries() : null;
    const list = ((v && v.exchanges) || []).filter((e) => e.next).map((e) => {
      const x = /** @type {NonNullable<typeof e.next>} */ (e.next);
      return { exchange: e.id, date: x.date, daysLeft: x.daysLeft, kind: x.kind };
    });
    return list.length ? list : null;
  });

  const listed = picks ? [...(picks.picks || []), ...(picks.watchBeforeOpen || [])].map((x) => x.symbol) : [];
  /** @type {Partial<NonNullable<typeof board>>} */ const { symbols: moved = [], ...breadth } = board || {};
  return {
    symbols: [...new Set([...listed, ...moved])],
    figures: {
      session: context ? context.session : null,
      tide: context ? context.tide : null,
      nifty: context ? context.nifty : null,
      vix: context ? context.vix : null,
      sectors: context ? context.sectors.map((s) => `${s.name} ${s.changePct >= 0 ? "+" : ""}${s.changePct}%`) : null,
      world: context ? context.items.filter((x) => x.group === "world" && x.available).map((x) => `${x.name} ${x.changePct >= 0 ? "+" : ""}${x.changePct}%`) : null,
      notes: context ? context.notes : null,
      nifty500: board ? breadth : null,
      morningSetup: morning,
      stocksOfTheDay: picks,
      news,
      nextExpiries: next,
      notRead: missing,
    },
  };
}

module.exports = { homeBrief, breadthOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {{ available: boolean, session: { open: boolean }, tide: { score: number, label: string }, nifty: { last: number }, vix: { last: number }, sectors: { name: string, changePct: number }[], items: { name: string, group: string, available: boolean, changePct: number }[], notes: string[] }} Context */
/** @typedef {{ symbol: string, changePct: number, rsi: number, vsVwapPct: number, relTurnover?: number }} BoardRow */
/** @typedef {{ items: number, mood: { label: string }, radar: { symbol: string, mentions: number, tone: string }[], events: { impact: string, title: string }[] }} Digest */
/** @typedef {{ market: MarketService, setup?: { brief: () => unknown } | null, daypicks?: Pick<DayPicks, "brief"> | null, social?: { digest: (o: { hours: number }) => Digest } | null, expiries?: (() => import("./expiry").View) | null }} HomeBriefArgs */
/** @typedef {InstanceType<typeof import("./daypicks").DayPicks>} DayPicks */
/** @typedef {{ live: boolean, breadth: { advances: number, declines: number }, rows: BoardRow[] }} Board */
