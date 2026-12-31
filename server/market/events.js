"use strict";
// The event calendar: what is coming that moves prices, what it usually does to a trade, and what to do about it.
//
// Three kinds of event, one list:
//   AUTOMATIC   worked out from data the desk already has — F&O expiries (from the NFO contract list Zerodha
//               supplies), exchange holidays and the session before one, special sessions, the month's last session, and the
//               Budget, the RBI's and the US Fed's policy days (policydays.js)
//   YOURS       entered by the owner: a company's results date, an RBI policy day, the US Fed, the Budget, anything
//               (Zerodha has no results calendar; nobody knows your stock's date better than the announcement)
//   FILED       (30 Dec 2026) the board meetings the companies announced to NSE (server/filings.js), results among them, so a stock
//               with results today or tomorrow is known without being typed. A date you typed for the same stock and day stays
//
// Every event carries what a careful trader does about it, as a size factor (1 = normal, 0.5 = half) and flags
// (no overnight positions, no new trades around the announcement). The advice is conservative and general: it
// describes how such days usually behave, not what will happen.
//
// Pure functions: the service supplies the expiries, the custom events and the date.

const nse = require("./nse-holidays");
const { policyDays } = require("./policydays");

const DAY = 86400000;
const utc = (/** @type {string} */ date) => Date.parse(`${date}T00:00:00Z`);
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (/** @type {string} */ a, /** @type {string} */ b) => Math.round((utc(b) - utc(a)) / DAY);
const clean = /** @param {string | undefined} x @param {number} n */ (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const INDEXES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];
/** @type {Record<string, number>} */ const IMPACT = { high: 3, medium: 2, low: 1 };

/**
 * The expiry dates of the index and stock derivatives, from the NFO contract list ({ n: name, y: "FUT"|"CE"|"PE", e: "YYYY-MM-DD" }).
 * Returns [{ name, date, kind: "weekly"|"monthly", index: boolean }]
 */
function expiriesFrom(/** @type {ListRow[]} */ list, /** @type {{ today: string, days?: number, symbols?: string[] }} */ { today, days = 45, symbols = [] } = /** @type {{ today: string }} */ ({})) {
  const last = iso(utc(today) + days * DAY);
  /** @type {Map<string, Set<string>>} */ const byName = new Map();
  for (const x of Array.isArray(list) ? list : []) {
    if (!x || !x.n || !x.e || x.e < today || x.e > last) continue;
    const index = INDEXES.includes(x.n);
    if (!index && !symbols.includes(x.n)) continue;
    if (!byName.has(x.n)) byName.set(x.n, new Set());
    /** @type {Set<string>} */ (byName.get(x.n)).add(x.e);
  }
  /** @type {Shape[]} */ const out = [];
  for (const [name, set] of byName) {
    const dates = [...set].sort();
    const index = INDEXES.includes(name);
    for (const d of dates) {
      // monthly = the month's last expiry of this name; the rest are weeklies
      const month = d.slice(0, 7);
      const lastOfMonth = [...set].filter((x) => x.startsWith(month)).sort().pop();
      out.push({ name, date: d, kind: d === lastOfMonth ? "monthly" : "weekly", index });
    }
  }
  return out.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name < b.name ? -1 : 1));
}

const ev = (/** @type {string} */ date, /** @type {string} */ kind, /** @type {string} */ title, /** @type {Over} */ over) => ({ id: `${kind}|${date}|${title}`, date, kind, title, impact: "low", scope: { market: true }, sizeFactor: 1, noOvernight: false, avoidNew: false, advice: "", source: "auto", ...over });

/** The automatic events from today for `days` days. @param typed the owner's own events: a policy day typed there is not said twice */
function autoEvents(/** @type {{ today: string, days?: number, expiries?: Shape[], typed?: ReadItem[] }} */ { today, days = 30, expiries = [], typed = [] } = /** @type {{ today: string }} */ ({})) {
  /** @type {EvOut[]} */ const out = [];
  const end = iso(utc(today) + days * DAY);
  // exchange closures, and the session before each
  for (const c of nse.closuresBetween(today, days)) {
    if (c.kind === "closed") {
      // 1 Jan 2027: a holiday on a Saturday or Sunday closes nothing. The Friday before one (5 March, 30 April 2027) was sized down as
      // "the last session before a closure", like any other Friday it is not
      if (nse.isWeekend(c.date)) continue;
      out.push(ev(c.date, "holiday", `Market closed: ${c.name}`, { impact: "medium", advice: "The market is shut. A position held over the closure carries gap risk for that many more days; intraday trades are unaffected. Plan positional trades around it." }));
      const before = nse.prevTradingDay(c.date);
      // two holidays in a row (14 and 15 April 2027) have one session before them, counted once
      if (before >= today && before <= end && !out.some((e) => e.kind === "pre-holiday" && e.date === before)) out.push(ev(before, "pre-holiday", `Last session before ${c.name}`, { impact: "medium", sizeFactor: 0.85, noOvernight: false, advice: "The session itself is an ordinary one: range and volume as usual on the last 70 of them (NIFTY 50 and 18 large stocks, 2022 to 2026). The risk is what is carried over the closure: the day after moves 8% to 10% more than usual." }));
    } else {
      out.push(ev(c.date, "special", c.name, { impact: "medium", advice: "A special session outside the normal calendar: timings are set by the exchange. Check them; liquidity can differ from a normal day." }));
    }
  }
  // F&O expiries
  for (const x of expiries) {
    if (x.date < today || x.date > end) continue;
    if (x.index) {
      const monthly = x.kind === "monthly";
      out.push(ev(x.date, "expiry", `${x.name} ${monthly ? "monthly" : "weekly"} expiry`, { impact: monthly ? "high" : "medium", sizeFactor: monthly ? 0.75 : 0.85, advice: `${monthly ? "Monthly expiry: on the last 59 the NIFTY 50's range was 1.14 times the usual and large stocks traded a quarter more, with a range as usual." : "Weekly expiry: on the last 196 the range was as usual, for the index and for large stocks."} Size here is ×${monthly ? "0.75" : "0.85"} by caution, not by a measured loss; the last hour can be quick near round strikes, and nothing new starts after 2:45 PM.` }));
    } else {
      out.push(ev(x.date, "expiry", `${x.name} F&O expiry`, { impact: "low", scope: { symbols: [x.name] }, sizeFactor: 0.85, advice: "This stock's derivatives expire today: late-session moves can be driven by squaring and rollover rather than by news. Trade a little smaller and be out before the close." }));
    }
  }
  for (const p of policyDays({ from: today, to: end, typed })) out.push(ev(p.date, "policy", p.title, { impact: p.impact, sizeFactor: p.sizeFactor || 1, avoidNew: Boolean(p.avoidNew), noOvernight: Boolean(p.noOvernight), advice: p.advice, sub: p.kind, time: p.time }));
  const eom = nse.lastTradingDayOfMonth(today);
  if (eom >= today && eom <= end) out.push(ev(eom, "month-end", "Last session of the month", { impact: "low", advice: "Month-end flows (fund rebalancing, derivative rollover) can add late-day volatility. Nothing to change unless you trade the close." }));
  return out;
}

/** @type {Record<string, string>} */ const CUSTOM_KINDS = { results: "Results", rbi: "RBI policy", fed: "US Fed", budget: "Budget", policy: "Policy / data release", other: "Other" };

/**
 * Clean a custom event from the owner: the event, or { error }
 * @returns {Input}
 */
function cleanCustom(/** @type {Input} */ input = {}) {
  const date = String(input.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(utc(date))) return { error: "Enter the date as YYYY-MM-DD." };
  const kind = Object.keys(CUSTOM_KINDS).includes(/** @type {string} */ (input.kind)) ? /** @type {string} */ (input.kind) : "other";
  const title = clean(input.title, 100) || CUSTOM_KINDS[kind];
  const symbols = [...new Set((Array.isArray(input.symbols) ? input.symbols : String(input.symbols || "").split(/[\s,]+/)).map((s) => String(s).toUpperCase().trim()).filter((s) => /^[A-Z0-9][A-Z0-9&._-]{0,24}$/.test(s)))].slice(0, 20);
  if (kind === "results" && !symbols.length) return { error: "Results belong to a stock: enter its symbol." };
  const time = /^\d{1,2}:\d{2}$/.test(String(input.time || "").trim()) ? String(input.time).trim().padStart(5, "0") : "";
  const impact = Object.keys(IMPACT).includes(/** @type {string} */ (input.impact)) ? input.impact : kind === "results" ? "high" : kind === "other" ? "medium" : "high";
  return { date, kind, title, symbols, time, impact, note: clean(input.note, 240) };
}

/**
 * The companies' own dates, in the shape of the owner's events. @param meetings filings.meetings(): [{ symbol, date, title, results, outAt }]
 * @param typed the owner's events. @returns records for fromCustom: kind "results" or "board"
 */
function filedEvents(/** @type {Meeting[]} */ meetings, /** @type {{ typed?: ReadItem[] }} */ { typed = [] } = {}) {
  const mine = new Set(typed.filter((c) => c.kind === "results").flatMap((c) => c.symbols.map((/** @type {string} */ s) => `${s}|${c.date}`)));
  return (meetings || [])
    .filter((m) => !(m.results && mine.has(`${m.symbol}|${m.date}`)))
    .map((m) => {
      const out = m.results && m.outAt ? new Date(m.outAt + 5.5 * 3600000).toISOString().slice(11, 16) : "";
      return { id: `filed|${m.symbol}|${m.date}`, date: m.date, kind: m.results ? "results" : "board", title: out ? `Results out at ${out}` : m.results ? "Results" : "Board meeting", symbols: [m.symbol], time: "", impact: m.results ? "high" : "medium", note: m.results ? "" : clean(m.title, 120), filed: true, out };
    });
}

/**
 * A custom event turned into a calendar event with its advice.
 * @param measured what a results session has been like on this desk (market/resultsbook.js measure), said beside the advice once measured
 */
function fromCustom(/** @type {FiledEvent | ReadItem} */ c, /** @type {string} */ today, /** @type {{ word: string, text: string } | null} */ measured = null) {
  const stock = c.symbols.length > 0;
  const away = daysBetween(today, c.date);
  const at = c.time ? ` at ${c.time} IST` : "";
  const scope = stock ? { symbols: c.symbols } : { market: true };
  const note = c.note ? ` ${c.note}` : "";
  let advice;
  let sizeFactor = 1;
  let noOvernight = false;
  let avoidNew = false;
  if (c.kind === "results") {
    sizeFactor = away <= 0 ? 0.5 : away === 1 ? 0.7 : 0.9;
    noOvernight = away === 0 || away === 1;
    advice = away < 0 ? "The results are out: the stock may still be repricing for days. Let the first reaction settle before trading it; use the gap's low and high as the levels." : away === 0 ? `Results today${at}. The stock can gap sharply when they land. Do not carry a leveraged position through the announcement unless it is the plan and sized for the gap; after them, wait for the first reaction to settle.` : away === 1 ? `Results tomorrow${at}. A position held overnight faces the gap: square off intraday positions, and size anything positional for a move much larger than a normal day.` : `Results on ${c.date}${at}: positions held into the date carry event risk. Decide before then whether to hold through it.`;
    // a filing names the day, not the hour: it asks for a smaller size (the trade plan holds such a stock at grade C), where a date you
    // typed yourself keeps new trades out
    avoidNew = away === 0 && !c.filed;
    if (c.out && away === 0) advice = `The results came out at ${c.out} IST. Let the first reaction settle, trade smaller, and use the reaction's high and low as the levels.`;
    if (measured && measured.word === "measured" && away >= 0 && away <= 1) advice += ` Measured here: ${measured.text}.`;
  } else if (c.kind === "board") {
    sizeFactor = away === 0 ? 0.75 : 1;
    advice = `Board meeting${away === 0 ? " today" : ` on ${c.date}`}: its outcome can move the stock at any minute. Trade a little smaller (about ×0.75) and keep the stop in.`;
  } else {
    sizeFactor = away === 0 ? 0.6 : away === 1 ? 0.85 : 1;
    avoidNew = away === 0;
    advice = `${CUSTOM_KINDS[c.kind] || "Event"}${away === 0 ? ` today${at}` : ` on ${c.date}${at}`}: prices can move sharply and spreads widen when it lands. ${away === 0 ? "No new trades in the 15 minutes either side of it; trade smaller (about ×0.6) and keep stops in." : "Plan to be smaller or flat going into it."}`;
  }
  return ev(c.date, "custom", c.title, { id: c.id || `custom|${c.date}|${c.title}`, impact: c.impact, scope, sizeFactor, noOvernight, avoidNew, advice: `${advice}${note}`.trim(), source: c.filed ? "filing" : "yours", sub: c.kind, time: c.time, note: c.note });
}

const applies = (/** @type {EvOut} */ e, /** @type {string | null} */ symbol) => Boolean(e.scope.market) || (symbol && e.scope.symbols && e.scope.symbols.includes(symbol));

/** Everything that applies to one stock on one date: the events, their combined size factor and flags. */
function eventsOn(/** @type {EvOut[]} */ events, /** @type {string} */ date, /** @type {string | null} */ symbol = null) {
  const list = events.filter((e) => e.date === date && applies(e, symbol));
  const tomorrow = iso(utc(date) + DAY);
  // an event on a later day that bans carrying a position over tonight (results tomorrow)
  const eve = events.filter((e) => e.date === tomorrow && e.noOvernight && e.kind === "custom" && applies(e, symbol));
  const all = [...list, ...eve.filter((e) => !list.includes(e))];
  const size = Math.max(0.25, all.reduce((p, e) => p * (e.date === date ? e.sizeFactor : 1), 1));
  return {
    date,
    events: all.sort((a, b) => IMPACT[b.impact] - IMPACT[a.impact]),
    sizeFactor: Math.round(size * 100) / 100,
    noOvernight: all.some((e) => e.noOvernight),
    avoidNew: all.some((e) => e.date === date && e.avoidNew),
    top: all.length ? all.sort((a, b) => IMPACT[b.impact] - IMPACT[a.impact])[0].title : "",
  };
}

/** The coming events for a stock (or the whole market), soonest first, with how many days away. */
function upcoming(/** @type {EvOut[]} */ events, /** @type {string} */ today, /** @type {{ symbol?: string | null, days?: number }} */ { symbol = null, days = 14 } = {}) {
  const end = iso(utc(today) + days * DAY);
  return events
    .filter((e) => e.date >= today && e.date <= end && (symbol === null ? true : applies(e, symbol)))
    .map((e) => ({ ...e, daysAway: daysBetween(today, e.date) }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : IMPACT[b.impact] - IMPACT[a.impact]));
}

module.exports = { expiriesFrom, autoEvents, cleanCustom, filedEvents, fromCustom, eventsOn, upcoming, INDEXES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadItem */
/** @typedef {NonNullable<ReturnType<typeof eventsOn>>} EventsOnOut */
/** @typedef {NonNullable<ReturnType<typeof upcoming>>[number]} UpcomingRow */
/** @typedef {{ n: string, y: string, e: string, s?: string, t?: number, k?: number, l?: number }} ListRow */
/** @typedef {{ name: string, date: string, kind: string, index: boolean }} Shape */
/** @typedef {{ impact?: string, advice?: string, sizeFactor?: number, noOvernight?: boolean, avoidNew?: boolean, sub?: string, time?: string, id?: string, scope?: { symbols?: string[], market?: boolean }, source?: string, note?: string }} Over */
/** @typedef {{ date?: string, kind?: string, symbols?: string[], time?: string, error?: string, title?: string, impact?: string, note?: string }} Input */
/** @typedef {{ symbol: string, date: string, title: string, results: boolean, outAt: number | null }} Meeting */
/** @typedef {NonNullable<ReturnType<typeof filedEvents>>[number] & { by?: string, addedAt?: string }} FiledEvent */
/** @typedef {NonNullable<ReturnType<typeof ev>>} EvOut */
