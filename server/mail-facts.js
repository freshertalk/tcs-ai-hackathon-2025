"use strict";
// What the e-mail of the hour is written from (2 Jan 2027): the market, the open positions, the day's news and NSE's own filings, the
// levels, the flows, the lists and what comes next. Each part comes from the service whose page shows it, so the mail and the page cannot
// differ. A part that cannot be read is left out and named. Reads only; no AI, no order.

const { num, istDate } = require("./figures");
const { breadthOf } = require("./home-brief");
const { dayName } = require("./messages");

const HOUR = 3600000;
// what companies must file and nobody trades on: never sent to the phone, and last in the mail
const ROUTINE = /trading window|newspaper|loss of (share|certificate)|duplicate (share )?certificate|issue of duplicate|certificate under|compliance certificate|reg(ulation|\.)? ?\(?74|investor (meet|presentation)|analysts?\/|institutional investor|con\.? ?call|transcript|recording|esop|esps|employee stock|postal ballot|scrutinizer|voting results|annual general|general updates|copy of|secretarial|change in (address|registrar|company secretary)|book closure/i;
const isRoutine = (/** @type {{ kind: string, title: string }} */ i) => i.kind === "announcement" && ROUTINE.test(i.title);

/** @param {string[]} missing @param {string} name @param {() => T | null | undefined | Promise<T | null | undefined>} read @returns {Promise<T | null>} @template T */
async function part(missing, name, read) {
  try {
    return (await read()) ?? null;
  } catch (_) {
    missing.push(name);
    return null;
  }
}

/**
 * @param d     where each part is read (app.js)
 * @param since ms: news and filings after this
 */
async function mailFacts(/** @type {Sources} */ d, /** @type {{ since: number, now: number }} */ { since, now }) {
  /** @type {string[]} */ const missing = [];
  const day = istDate(now);
  const focus = (await part(missing, "the followed stocks", d.focus)) || { held: [], watch: [] };
  const held = new Set(focus.held);
  const mine = new Set([...focus.held, ...focus.watch]);

  const ctx = await part(missing, "the market's prices", async () => {
    const c = await d.context();
    if (!c || !c.available) throw new Error("not available");
    return c;
  });
  const of = (/** @type {string} */ group) => (ctx ? ctx.items.filter((x) => x.group === group && x.available && num(x.changePct)).map((x) => ({ name: x.name, last: num(x.last) ? x.last : null, changePct: x.changePct })) : []);
  const board = await part(missing, "the NIFTY 500's breadth", async () => breadthOf(await d.board()));
  const setup = await part(missing, "the morning setup", d.setup);
  const book = await part(missing, "your positions", async () => {
    const v = await d.book();
    if (!v || !v.available) throw new Error("Zerodha is not connected");
    const rows = (v.positions || []).filter((p) => p.quantity !== 0);
    const net = v.charges && num(v.charges.net) ? v.charges.net : null;
    return {
      rows: rows.map((p) => ({ symbol: p.symbol, side: p.quantity > 0 ? "long" : "short", qty: Math.abs(p.quantity), avg: p.average, last: p.last, pnl: p.pnl })),
      day: net !== null ? net : num(v.day) ? v.day : null,
      net: net !== null,
      charges: net !== null && v.charges && num(v.charges.total) ? v.charges.total : null,
    };
  });
  const report = await part(missing, "the day report", () => d.report(day));
  const picks = await part(missing, "Stocks of the Day", () => {
    const p = d.picks();
    return p ? { list: (p.picks || []).slice(0, 5).map((x) => ({ symbol: x.symbol, side: x.side, price: x.price, entry: x.entry, stop: x.stop, target: x.target, changePct: x.changePct })), before: (p.watchBeforeOpen || []).slice(0, 10).map((x) => x.symbol) } : null;
  });
  const news = await part(missing, "the news", () => {
    const x = d.news(Math.min(96, Math.max(1, Math.ceil((now - since) / HOUR))));
    if (!x) return null;
    const rows = x.events.filter((e) => Date.parse(e.at) > since).map((e) => ({ title: e.title, source: e.source, link: e.link, at: Date.parse(e.at), symbols: e.symbols, impact: e.impact, tone: e.sentiment, mine: e.symbols.some((s) => mine.has(s)), held: e.symbols.some((s) => held.has(s)) }));
    const weight = (/** @type {typeof rows[number]} */ r) => (r.held ? 4 : 0) + (r.mine ? 2 : 0) + (r.impact === "high" ? 3 : 0);
    return { mood: x.items ? x.mood.label : "", rows: rows.sort((a, b) => weight(b) - weight(a) || b.at - a.at).slice(0, 12), more: Math.max(0, rows.length - 12) };
  });
  const filed = await part(missing, "NSE's filings", () => {
    const all = d.filed(since);
    const own = all.filter((i) => mine.has(i.sym)).sort((a, b) => Number(isRoutine(a)) - Number(isRoutine(b)) || b.at - a.at);
    const deals = all.filter((i) => (i.kind === "bulk" || i.kind === "block") && num(i.value)).sort((a, b) => Number(b.value) - Number(a.value));
    return {
      own: own.slice(0, 15).map((i) => ({ symbol: i.sym, label: i.label, title: i.title, text: i.text, link: i.link, at: i.at, held: held.has(i.sym) })),
      ownMore: Math.max(0, own.length - 15),
      results: [...new Set(all.filter((i) => i.kind === "result" && i.sym).map((i) => i.sym))],
      deals: deals.slice(0, 6).map((i) => ({ symbol: i.sym || i.company, side: i.side || "", value: Number(i.value), title: i.title, text: i.text })),
      total: all.length,
    };
  });
  const ahead = (await part(missing, "what comes next", () => d.ahead(day))) || null;
  return {
    day,
    dayName: dayName(day),
    trading: d.isTradingDay(day),
    open: Boolean(ctx && ctx.session && ctx.session.open),
    nifty: ctx ? ctx.nifty : null,
    vix: ctx ? ctx.vix : null,
    tide: ctx && ctx.tide ? ctx.tide.summary || ctx.tide.label : "",
    india: of("india"),
    world: of("world"),
    sectors: ctx ? ctx.sectors.filter((s) => num(s.changePct)).map((s) => ({ name: s.name, changePct: s.changePct })).sort((a, b) => b.changePct - a.changePct) : [],
    breadth: board && num(board.advances) ? { advances: board.advances, declines: Number(board.declines), gainers: board.gainers.slice(0, 5), losers: board.losers.slice(0, 5) } : null,
    levels: setup && setup.nifty && setup.nifty.available ? { supports: (setup.nifty.supports || []).slice(0, 2).map((x) => x.price), resistances: (setup.nifty.resistances || []).slice(0, 2).map((x) => x.price) } : null,
    pcr: setup && setup.pcr && num(setup.pcr.nifty) ? setup.pcr.nifty : null,
    maxPain: setup && setup.maxPain && num(setup.maxPain.nifty) ? setup.maxPain.nifty : null,
    flows: setup && setup.flows && setup.flows.fii && num(setup.flows.fii.net) ? { date: setup.flows.date || "", fii: setup.flows.fii.net, dii: setup.flows.dii && num(setup.flows.dii.net) ? setup.flows.dii.net : null } : null,
    ban: setup && setup.ban ? setup.ban.symbols : [],
    book,
    report,
    picks,
    news,
    filed,
    ahead,
    missing,
  };
}

/** Is there anything in it that a day without trading is worth a mail for? */
const worthIt = (/** @type {Facts} */ f) => Boolean((f.news && f.news.rows.some((r) => r.impact === "high")) || (f.filed && f.filed.own.some((i) => !ROUTINE.test(i.title))));

const nameDay = (/** @type {string} */ d, /** @type {string} */ today) => (d === today ? "today" : dayName(d));
/** What comes next, in lines: results and ex-dates of the followed stocks, the next expiry, a day NSE is closed. @returns {Ahead} */
function aheadOf(/** @type {{ day: string, filings: { meetings: () => { symbol: string, date: string, results: boolean }[], exOn: (d: string) => string[] }, expiries: import("./expiry").View | null, cal: { nextTradingDay: (d: string) => string, isTradingDay: (d: string) => boolean, holidayName?: (d: string) => string | null }, mine: Set<unknown> }} */ { day, filings, expiries, cal, mine }) {
  const next = cal.nextTradingDay(day);
  const few = (/** @type {string[]} */ l) => `${l.slice(0, 12).join(", ")}${l.length > 12 ? ` and ${l.length - 12} more` : ""}`;
  const lines = (/** @type {string} */ d) => {
    const due = filings.meetings().filter((m) => m.date === d && m.results).map((m) => m.symbol);
    const own = due.filter((x) => mine.has(x));
    const ex = filings.exOn(d).filter((x) => mine.has(x));
    return [due.length ? `Results due from ${due.length} ${due.length === 1 ? "company" : "companies"}${own.length ? `, on your lists: ${few(own)}` : `: ${few(due)}`}` : "", ex.length ? `Ex-date: ${few(ex)}` : ""].filter(Boolean);
  };
  const ends = ((expiries && expiries.exchanges) || []).filter((e) => e.next).map((e) => `${e.id} ${/** @type {{ kind: string }} */ (e.next).kind} expiry ${nameDay(/** @type {{ date: string }} */ (e.next).date, day)}`);
  /** @type {string[]} */ const shut = [];
  for (let t = Date.parse(`${day}T00:00:00Z`) + 86400000; new Date(t).toISOString().slice(0, 10) < next; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    const why = cal.holidayName && cal.holidayName(d);
    if (why) shut.push(`NSE is closed on ${dayName(d)}: ${why}`);
  }
  return { today: cal.isTradingDay(day) ? lines(day) : [], next: [`Next session: ${dayName(next)}`, ...lines(next).map((l) => `${dayName(next)}: ${l}`), ...ends, ...shut] };
}

module.exports = { mailFacts, worthIt, isRoutine, aheadOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {Awaited<ReturnType<typeof mailFacts>>} Facts */
/** @typedef {{ available: boolean, session?: { open: boolean } | null, tide?: { label: string, summary?: string } | null, nifty: { last: number, changePct: number | null, high?: number, low?: number } | null, vix: { last: number, changePct?: number | null } | null, sectors: { name: string, changePct: number }[], items: { name: string, group: string, available: boolean, changePct: number, last?: number }[] }} Context */
/** @typedef {{ nifty?: { available?: boolean, supports?: { price: number }[], resistances?: { price: number }[] } | null, pcr?: { nifty: number | null } | null, maxPain?: { nifty: number | null } | null, flows?: { date?: string, fii?: { net: number | null } | null, dii?: { net: number | null } | null } | null, ban?: { symbols: string[] } | null }} Setup */
/** @typedef {{ available: boolean, day?: number, charges?: { net: number | null, total?: number } | null, positions?: { symbol: string, quantity: number, average: number, last: number, pnl: number }[] }} Book */
/** @typedef {{ net?: number, trades?: number, wins?: number, grossProfit?: number, grossLoss?: number, charges?: { total?: number } }} Summary */
/** @typedef {{ symbol: string, side: string, price: number, entry: number, stop: number, target: number, changePct: number }} Pick */
/** @typedef {{ at: string, title: string, link: string, source: string, impact: string, sentiment: number, symbols: string[] }} Story */
/** @typedef {{ kind: string, label: string, company: string, sym: string, title: string, text: string, link: string, at: number, side?: string, value?: number }} Filed */
/** What comes next: each a line. @typedef {{ today: string[], next: string[] }} Ahead */
/** @typedef {{ focus: () => Promise<{ held: string[], watch: string[] }>, context: () => Promise<Context | null>, board: () => Promise<Parameters<typeof breadthOf>[0]>, setup: () => Setup | null, book: () => Promise<Book | null>, report: (day: string) => Summary | null, picks: () => { picks?: Pick[], watchBeforeOpen?: { symbol: string }[] } | null, news: (hours: number) => { items: number, mood: { label: string }, events: Story[] } | null, filed: (since: number) => Filed[], ahead: (day: string) => Ahead, isTradingDay: (day: string) => boolean }} Sources */
