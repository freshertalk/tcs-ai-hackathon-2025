"use strict";
// TradeAI as the trader's own consultant (6 Dec 2026): reads decided by the question and made at the same time, the answer in
// the request that asked, the briefing, the watchlist scan, the side-by-side and the position size (no model), each person's own
// name, account and prompts.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};

const { classify, instantAnswer, briefAnswer, scanAnswer, compareAnswer, sizeAnswer } = require("../ai/route");
const { AiService } = require("../ai/service");

const card = (/** @type {string} */ symbol, { price = 806, dir = "up", stop = 799.5, proven = true } = {}) => ({
  card: {
    symbol,
    available: true,
    price,
    horizons: [
      { id: "intraday", name: "Rest of today", direction: dir, probability: 0.58, range68: { low: price - 6, high: price + 6 }, entry: dir ? { low: price - 1.5, high: price } : null, stop: dir ? stop : null, targets: dir ? [{ price: price + (dir === "up" ? 6.5 : -6.5) }] : [], tradeable: Boolean(dir), proven, verdict: proven ? "passes the bench" : "not measured yet" },
      { id: "next", name: "Next session", direction: null, probability: null, range68: { low: price - 11, high: price + 12 }, entry: null, stop: null, targets: [], tradeable: false, proven: false, verdict: "not measured yet" },
    ],
    trend: { available: false },
    levels: { available: true, price, resistances: [{ price: price + 6, names: ["Day high"], awayPct: 0.74, proven: true, holdPct: 61, tests: 140 }], supports: [{ price: price - 3, names: ["VWAP"], awayPct: -0.37, proven: true, holdPct: 58, tests: 90 }] },
    range: { available: false },
  },
  live: { rows: [] },
});

test("the router: a briefing, a watchlist scan, a side-by-side and a position size are the desk's own arithmetic — instant, unless a judgement is asked for", () => {
  const c = (/** @type {string} */ q, /** @type {any} */ symbols = []) => {
    const r = classify(q, { symbols });
    return [r.tier, r.intent];
  };
  assert.deepEqual(c("Brief me — the market, my positions and my watchlist now"), ["instant", "brief"]);
  assert.deepEqual(c("catch me up"), ["instant", "brief"]);
  assert.deepEqual(c("Scan my watchlist — which stocks do the engines lean on?"), ["instant", "scan"]);
  assert.deepEqual(c("Which watchlist stocks look best now?"), ["instant", "scan"]);
  assert.equal(c("Which of my watchlist stocks gain most if the market opens like this?")[0], "advice", "a condition is a judgement");
  assert.deepEqual(c("Compare SBIN and INFY", ["SBIN", "INFY"]), ["instant", "compare"]);
  assert.deepEqual(c("SBIN vs INFY", ["SBIN", "INFY"]), ["instant", "compare"]);
  assert.equal(c("Compare SBIN and INFY in depth", ["SBIN", "INFY"])[0], "deep", "depth, asked by name, still thinks longer");
  assert.equal(c("why is SBIN stronger than INFY?", ["SBIN", "INFY"])[0], "advice");
  assert.notEqual(c("compare SBIN with its peers", ["SBIN"])[1], "compare", "one stock is not a comparison");
  assert.deepEqual(c("Position size for SBIN", ["SBIN"]), ["instant", "size"]);
  assert.deepEqual(c("How many shares of SBIN should I buy with a stop at 795?", ["SBIN"]), ["instant", "size"]);
  assert.deepEqual(c("How much should I risk per trade?"), ["instant", "size"]);
  // what was there before is unchanged
  assert.deepEqual(c("Show my positions"), ["instant", "positions"]);
  assert.deepEqual(c("what is the price of SBIN", ["SBIN"]), ["instant", "quote"]);
  assert.equal(c("Should I buy SBIN now?", ["SBIN"])[0], "advice");
});

test("the briefing greets by name and puts what needs attention first; with nothing read it gives way to a model", () => {
  const d = {
    session: { today: { label: "Monday, 7 December 2026", text: "the market is open" }, next: { label: "Tuesday, 8 December 2026", openClock: "9:15 AM" } },
    market: { tide: { label: "Rising", score: 30, summary: "Rising tide" }, vix: { last: 13.2, changePct: -1.1 }, sectors: [{ name: "Bank", changePct: 0.9 }, { name: "IT", changePct: -0.4 }, { name: "Auto", changePct: 0.2 }, { name: "Metal", changePct: -0.8 }] },
    goal: { available: true, enabled: true, pnl: 240, target: 1000, stop: 500, progressPct: 24, peak: 288, state: "giveback", title: "You are giving it back", action: "Book part of SBIN." },
    positions: [{ symbol: "SBIN", side: "long", quantity: 40, average: 800, last: 806, pnl: 240 }],
    position_SBIN: { coach: { word: "BOOK PART", state: "book-part", headline: "Book 20 at ₹809.40.", exit: { price: 809.4 }, stop: 803.1 } },
    watch: { lists: [{ name: "Banks", count: 2 }, { name: "IT", count: 1 }], total: 3, movers: [{ symbol: "INFY", list: "IT", last: 1502, changePct: -1.4 }] },
    ten: { session: "2026-12-07", picks: [{ symbol: "ADANIENT", lean: "up" }] },
    daypicks: { picks: [{ symbol: "TATASTEEL", side: "long" }] },
  };
  const r = must(briefAnswer(d, { person: { first: "Vinay" }, now: Date.parse("2026-12-07T04:30:00Z") })); // 10:00 IST
  assert.match(r.answer, /^\*\*Good morning, Vinay\.\*\* Today, Monday, 7 December 2026: the market is open\./);
  assert.ok(r.answer.indexOf("### Needs your attention") < r.answer.indexOf("### The market"), "attention first");
  assert.match(r.answer, /- \*\*SBIN:\*\* Book 20 at ₹809\.40\./);
  assert.match(r.answer, /\| \*\*SBIN\*\* \| long 40 \| ₹800\.00 → ₹806\.00 \| \+₹240 \| BOOK PART · exit ₹809\.40 · stop ₹803\.10 \|/);
  assert.match(r.answer, /### Your watchlists \(3 stocks in 2 lists\)/);
  assert.match(r.answer, /\| \*\*INFY\*\* ▼ \| ₹1,502\.00 \| -1\.40% \| IT \|/);
  assert.match(r.answer, /Ten at 8 AM \(2026-12-07\):\*\* ADANIENT ▲/);
  assert.match(r.answer, /no AI model/);
  assert.equal(briefAnswer({}, { person: null }), null);
  assert.match(must(briefAnswer({ market: d.market }, { person: null, now: Date.parse("2026-12-07T10:30:00Z") })).answer, /^\*\*Good afternoon\.\*\*/);
});

test("the scan and the side-by-side are tables of the engines' own readings, marked proven or not, and never a promise", () => {
  const sc = must(scanAnswer({
    available: true,
    lists: [{ name: "Watchlist", count: 3 }],
    total: 3,
    read: 2,
    rows: [
      { symbol: "SBIN", list: "Watchlist", last: 806, changePct: 1.2, today: { direction: "up", probability: 0.58, proven: true, tradeable: true }, next: { direction: null }, support: { price: 803, holdPct: 58, mirrorPct: 47, tests: 90, proven: true }, resistance: { price: 812, holdPct: 61, tests: 140 } },
      { symbol: "INFY", list: "Watchlist", last: 1502, changePct: -1.4, today: { direction: "down", probability: 0.55, proven: false, tradeable: false }, next: null, support: null, resistance: null },
      /** @type {any} */ ({ symbol: "TCS", list: "Watchlist", last: 3900, changePct: 0.1 }),
    ],
  }));
  assert.match(sc.answer, /\*\*SBIN\*\* lean up today, \*\*INFY\*\* lean down/);
  assert.match(sc.answer, /\| \*\*SBIN\*\* \| ₹806\.00 \| \+1\.20% \| ▲ up 58% ✓ · set-up \| ◆ none \| ₹803\.00 \(held 58%, any price 47%\) \| ₹812\.00 \|/, "a hold rate only for a level that beat its mirror price, beside that price's own");
  assert.match(sc.answer, /\| TCS \| ₹3,900\.00 \| \+0\.10% \|/);
  assert.match(sc.answer, /not a promise/);
  assert.match(must(scanAnswer(/** @type {any} */ ({ available: false, reason: "Your watchlists are empty." }))).answer, /empty/);
  assert.equal(scanAnswer(/** @type {any} */ ({ available: true, rows: [{ symbol: "SBIN", last: null }] })), null, "no prices: not an answer");

  const d = {
    card_SBIN: card("SBIN"),
    card_INFY: card("INFY", { price: 1502, dir: /** @type {any} */ (null) }),
    stock_SBIN: { quote: { last: 806, changePct: 1.2 }, verdict: { stance: "Bullish" } },
    stock_INFY: { quote: { last: 1502, changePct: -1.4 } },
  };
  const cmp = must(compareAnswer(["SBIN", "INFY"], d));
  assert.match(cmp.answer, /^\*\*SBIN vs INFY — the desk's engines, side by side\.\*\*/);
  assert.match(cmp.answer, /\| Engines that lean \| 2 up · 0 down of 2 \| none leans \|/);
  assert.match(cmp.answer, /\| Rest of today \| ▲ up 58% ✓ \| ◆ none \|/);
  assert.match(cmp.answer, /\*\*The engines agree most on SBIN:\*\* 2 of the 2 that lean point up\./);
  assert.equal(compareAnswer(["SBIN", "TCS"], d), null, "a stock with nothing read: no table");
  assert.match(must(instantAnswer("compare", d, { symbol: "SBIN", symbols: ["SBIN", "INFY"] })).answer, /side by side/);
});

test("position size: quantity = risk ÷ (entry − stop), from the trader's own figures first, the call card's set-up next, the nearest level last", () => {
  const d = { card_SBIN: card("SBIN"), stock_SBIN: { quote: { last: 806, changePct: 0.7 } }, funds: { available: 200000 } };
  // the call card's set-up: entry 805.25 (the middle of its zone), stop 799.50 → ₹5.75 a share; 1% of ₹2,00,000 = ₹2,000 → 347
  const a = must(sizeAnswer("SBIN", d, { question: "Position size for SBIN", person: { first: "Vinay" } }));
  assert.match(a.answer, /^\*\*Vinay, SBIN at ₹806\.00: 347 shares long\*\* — so that a stop-out costs about ₹2,000 \(1% of ₹2,00,000, your available margin/);
  assert.match(a.answer, /\| \*\*long\*\* \| ₹805\.25 \| ₹799\.50 \| ₹5\.75 \(0\.71%\) \| \*\*347\*\* \|/);
  assert.match(a.answer, /from the call card's set-up/);
  assert.match(a.answer, /1\.4× your margin\. Intraday \(MIS\) leverage differs by stock/);
  assert.match(a.answer, /nothing here places an order/);
  // the trader's own risk and stop win: ₹1,500 over ₹11 a share = 136
  const b = must(sizeAnswer("SBIN", d, { question: "How many SBIN shares with risk 1500 and stop at 795?" }));
  assert.match(b.answer, /136 shares long/);
  assert.match(b.answer, /\| \*\*long\*\* \| ₹806\.00 \| ₹795\.00 \| ₹11\.00/);
  assert.match(b.answer, /the risk you named/);
  // a stop above the price is a short
  assert.match(must(sizeAnswer("SBIN", d, { question: "size for SBIN short, stop 812, risk 0.5%" })).answer, /166 shares short\*\* — so that a stop-out costs about ₹1,000 \(0\.5% of ₹2,00,000, as you asked/);
  // what is left of the daily stop caps the risk
  const capped = must(sizeAnswer("SBIN", { ...d, goal: { available: true, enabled: true, pnl: -4500, target: 4000, stop: 5000, progressPct: 0, peak: 0, state: "ok", title: "", action: "" } }, { question: "Position size for SBIN" }));
  assert.match(capped.answer, /costs about ₹500 \(.*capped at what is left of today's daily stop\)/);
  // no lean on the card: both sides, each from the nearest measured level
  const both = must(sizeAnswer("INFY", { card_INFY: card("INFY", { price: 1502, dir: /** @type {any} */ (null) }), stock_INFY: { quote: { last: 1502 } }, funds: { available: 200000 } }, { question: "position size for INFY" }));
  assert.match(both.answer, /\| \*\*long\*\* \| ₹1,502\.00 \| ₹1,496\.00 /);
  assert.match(both.answer, /\| \*\*short\*\* \| ₹1,502\.00 \| ₹1,511\.02 /);
  // no stock: the budget; no funds and no stock: nothing to say
  assert.match(must(sizeAnswer("", d, { question: "how much should I risk per trade?" })).answer, /your risk budget for one trade: ₹2,000/);
  assert.equal(sizeAnswer("", {}, { question: "how much should I risk per trade?" }), null);
  // funds unread: the risk a share, and a request for the risk
  assert.match(must(sizeAnswer("SBIN", { card_SBIN: card("SBIN"), stock_SBIN: { quote: { last: 806 } } }, { question: "position size for SBIN" })).answer, /the risk is ₹5\.75 a share long/);
});

/* ------------------------------------------------------------------ the service: speed, scope, prompts */
const sleep = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));

function boot({ delay = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-tai-con-"));
  /**
   * @type {any[]}
   */
  const read = [];
  const slow = async (/** @type {string} */ what, /** @type {any} */ value) => {
    read.push(what);
    if (delay) await sleep(delay);
    return value;
  };
  const market = {
    mode: () => "kite",
    now: () => Date.now(),
    watchlist: () => ["SBIN"],
    instruments: async () => [{ symbol: "SBIN" }, { symbol: "INFY" }, { symbol: "TCS" }],
    verdict: (/** @type {any} */ s) => slow(`verdict ${s}`, { available: true, last: 806, stance: "Bullish", summary: "Bullish.", frames: [], day: { available: true, state: "long", headline: "LONG", score: 52, movement: { vwap: 803.2, rsi5: 61 } }, ladder: [{ label: "VWAP", price: 803.2 }], movement: { atr: 14 } }),
    analysis: (/** @type {any} */ s) => slow(`analysis ${s}`, { enoughData: true, score: { value: 48, label: "Bullish" }, indicators: { rsi14: 63 }, patterns: [], setups: [], bearish: [], levels: {} }),
    quotes: (/** @type {any} */ s) => slow(`quotes ${s.join(",")}`, { quotes: Object.fromEntries(s.map((/** @type {any} */ x, /** @type {number} */ i) => [x, { last: 806 + i, changePct: 0.7 + i }])) }),
    context: () => slow("context", { available: true, tide: { score: 30, label: "Rising", summary: "Rising tide" }, sectors: [] }),
    alerts: () => ({ alerts: [] }),
  };
  const store = { data: { settings: {} }, /**
     * @param {any} fn
     */
 update(/** @type {any} */ fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir, store: store, secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, market: market, fetchImpl: async () => new Response("{}", { status: 404 }), now: () => Date.now(), log: { log() {} } }));
  ai.ensemble.outlook = (s) => slow(`outlook ${s}`, { available: true, lean: "up", score: 30, scenarios: [] });
  ai.deskConsensus = (s) => slow(`consensus ${s}`, { symbol: s, horizons: [{ key: "15", minutesAhead: 15, price: 808.5, low: 804.9, high: 811.6, pUp: 0.64 }] });
  ai.tradeai.desk = {
    callcard: (s) => slow(`card ${s}`, card(s)),
    autopilot: (/** @type {any} */ s) => slow(`playbook ${s}`, { available: true, symbol: s, lean: { call: "long-bias" }, scenarios: [] }),
    morning: (/** @type {any} */ s) => slow(`morning ${s}`, { morning: { available: false }, open: null }),
    daypicks: () => ({ phase: "Open", picks: [{ symbol: "TCS", side: "long" }] }),
    ten: () => ({ session: "2026-12-07", picks: [] }),
    session: () => null,
    watchlists: () => ({ active: "b", lists: [{ id: "a", name: "Banks", symbols: ["SBIN"] }, { id: "b", name: "IT", symbols: ["INFY", "TCS"] }] }),
    reading: async () => [],
  };
  /**
   * @type {string[]}
   */
  const site = [];
  ai.tradeai.account = {
    positions: async () => (site.push("positions"), [{ symbol: "SBIN", exchange: "NSE", product: "MIS", quantity: 40, average: 800, last: 806, pnl: 240, m2m: 240 }]),
    funds: async () => (site.push("funds"), { equity: { net: 200000, used: 0 } }),
    goal: async () => (site.push("goal"), { available: true, enabled: true, pnl: 240, target: 4000, stop: 5000, progressPct: 6, peak: 288, state: "ok", title: "", action: "", config: { targetPct: 2, stopPct: 2.5 } }),
    history: async () => (site.push("history"), { last30: { days: 0 } }),
    orders: async () => [],
  };
  return { ai, read, site };
}

test("each question reads only what it needs, and all of it at the same time", async () => {
  const { ai, read } = boot({ delay: 60 });
  const t0 = Date.now();
  const r = await ai.tradeai.answer("forecast SBIN today", { owner: false });
  const took = Date.now() - t0;
  assert.equal(must(r.meta).tier, "instant");
  // a forecast wants the quote, the verdict, the consensus, the call card, the playbook and the morning call: six reads of 60 ms
  for (const w of ["verdict SBIN", "consensus SBIN", "card SBIN", "playbook SBIN", "morning SBIN"]) assert.ok(read.includes(w), w);
  assert.ok(read.some((x) => x.startsWith("quotes SBIN")));
  // …and not the daily analysis or the next-session outlook, which a forecast for today does not use
  assert.ok(!read.includes("analysis SBIN") && !read.includes("outlook SBIN"), `read: ${read.join("; ")}`);
  assert.ok(took < 250, `six 60 ms reads one after the other take 360 ms; together they took ${took} ms`);
  assert.ok(must(must(r.meta).timing).readMs < 250 && must(must(r.meta).timing).modelMs === 0);
  // a price wants the quote alone
  read.length = 0;
  await ai.tradeai.answer("price of SBIN", { owner: false });
  assert.deepEqual(read.filter((x) => !x.startsWith("quotes")), []);
  // key levels want the next-session outlook (its pivots) as well, still not the daily analysis
  read.length = 0;
  await ai.tradeai.answer("key levels for SBIN", { owner: false });
  assert.ok(read.includes("outlook SBIN") && !read.includes("analysis SBIN"));
  // a question of judgement reads the whole snapshot — and still at once (no key is saved, so the desk answers by itself)
  read.length = 0;
  const t1 = Date.now();
  const adv = await ai.tradeai.answer("Should I buy SBIN now?", { owner: false });
  assert.ok(read.includes("analysis SBIN") && read.includes("verdict SBIN") && read.includes("card SBIN"));
  assert.ok(Date.now() - t1 < 400, `the full read took ${Date.now() - t1} ms`);
  assert.equal(must(adv.meta).tier, "advice");
});

test("two people asking in the same moment share one read of the same thing", async () => {
  const { ai, read } = boot({ delay: 50 });
  await Promise.all([ai.tradeai.answer("forecast SBIN today", { owner: false }), ai.tradeai.answer("key levels for SBIN", { owner: false }), ai.tradeai.answer("desk verdict for SBIN", { owner: false })]);
  assert.equal(read.filter((x) => x === "card SBIN").length, 1, "one call card for three questions");
  assert.equal(read.filter((x) => x === "verdict SBIN").length, 1);
});

test("the briefing, the scan, the comparison and the size through TradeAI itself: every watchlist is read, the name is used, no model is asked", async () => {
  const { ai, read } = boot();
  const person = { name: "Vinay Tiwari", first: "Vinay" };
  const b = await ai.tradeai.as({ who: "v@example.com", person }, () => ai.tradeai.answer("Brief me — the market, my positions and my watchlist now", { owner: true, person }));
  assert.deepEqual([must(b.meta).tier, must(b.meta).intent, must(b.meta).models.length], ["instant", "brief", 0]);
  assert.match(b.answer, /^\*\*Good (morning|afternoon|evening), Vinay\.\*\*/);
  assert.match(b.answer, /1 open position, \+₹240 in all/);
  assert.match(b.answer, /### Your watchlists \(3 stocks in 2 lists\)/);
  assert.match(b.answer, /Stocks of the Day:\*\* TCS ▲/);
  const s = await ai.tradeai.answer("Scan my watchlist", { owner: false });
  assert.deepEqual([must(s.meta).tier, must(s.meta).intent], ["instant", "scan"]);
  assert.match(s.answer, /3 stocks in 2 lists/);
  for (const x of ["card INFY", "card TCS", "card SBIN"]) assert.ok(read.includes(x), x);
  assert.match(s.answer, /\| \*\*TCS\*\* · IT \|/);
  // a stock named only on a watchlist tab (not the old single list) is known by name
  const c = await ai.tradeai.answer("compare TCS and INFY", { owner: false });
  assert.deepEqual([must(c.meta).intent, must(c.meta).symbols.slice().sort()], ["compare", ["INFY", "TCS"]]);
  assert.match(c.answer, /side by side/);
  const z = await ai.tradeai.answer("position size for TCS", { owner: true });
  assert.equal(must(z.meta).intent, "size");
  assert.match(z.answer, /TCS at ₹\d[\d,.]*: \d+ shares long/);
  assert.match(z.answer, /1% of ₹2,00,000, your available margin/);
});

test("a person with their own Zerodha account is answered from THEIR account — positions, funds and orders only — and the site's is never read", async () => {
  const { ai, site } = boot();
  /**
   * @type {string[]}
   */
  const mine = [];
  const account = {
    positions: async () => (mine.push("positions"), [{ symbol: "INFY", exchange: "NSE", product: "MIS", quantity: -10, average: 1510, last: 1502, pnl: 80, m2m: 80 }]),
    funds: async () => (mine.push("funds"), { equity: { net: 75000, used: 0 } }),
    orders: async () => [],
  };
  const person = { name: "Asha", first: "Asha" };
  const r = await ai.tradeai.as({ who: "asha@example.com", account: /** @type {any} */ (account), person }, () => ai.tradeai.answer("Show my positions", { owner: false, own: true, person }));
  assert.match(r.answer, /\| INFY \| short \| 10 \|/);
  assert.doesNotMatch(r.answer, /SBIN/);
  assert.deepEqual(site, [], "the site's account was not touched");
  assert.ok(mine.includes("positions"));
  // the site's goal, journal and exit coach are the owner's: a briefing for this person has none of them
  const b = await ai.tradeai.as({ who: "asha@example.com", account: /** @type {any} */ (account), person }, () => ai.tradeai.answer("brief me", { owner: false, own: true, person }));
  assert.match(b.answer, /Good (morning|afternoon|evening), Asha/);
  assert.match(b.answer, /\| \*\*INFY\*\* \| short 10 \|/);
  assert.doesNotMatch(b.answer, /Daily goal/);
  assert.deepEqual(site, []);
  // someone with no account of their own reads no account at all
  const n = await ai.tradeai.as({ who: "guest@example.com", person: /** @type {any} */ ({ first: "Guest" }) }, () => ai.tradeai.answer("brief me", { owner: false, person: { first: "Guest" } }));
  assert.doesNotMatch(n.answer, /open position/);
  assert.deepEqual(site, []);
  // outside any scope (a timer, WhatsApp) the site's account is read as before
  const o = await ai.tradeai.answer("Show my positions", { owner: true });
  assert.match(o.answer, /\| SBIN \| long \| 40 \|/);
});

test("an instant answer comes back in the request that asked; a longer one wakes whoever waits for it", async () => {
  const { ai } = boot({ delay: 30 });
  const a = await ai.tradeai.start({ text: "forecast SBIN today", owner: "o@example.com", waitMs: 1500 });
  assert.ok(a.job.finishedAt, "finished within the wait");
  assert.equal(must(must(a.job.reply).meta).intent, "forecast");
  assert.deepEqual([must(a.asked).role, must(a.asked).text, a.at], ["user", "forecast SBIN today", 0]);
  assert.equal(must(a.job.message).role, "assistant");
  const saved = await ai.tradeai.get(a.conv, "o@example.com");
  assert.deepEqual(saved.messages.map((m) => m.id), [must(a.asked).id, must(a.job.message).id], "the page has both messages without reading the chat again");
  // without a wait the old behaviour stands: the job is returned running, and jobWait answers when it ends
  const b = await ai.tradeai.start({ text: "key levels for SBIN", owner: "o@example.com", conv: a.conv });
  assert.equal(b.job.finishedAt, null);
  const t0 = Date.now();
  const done = await ai.tradeai.jobWait(b.job.id, "o@example.com", { seen: 99, ms: 5000 });
  assert.ok(done.finishedAt && Date.now() - t0 < 2000);
  assert.equal(must(done.message).role, "assistant");
  await assert.rejects(() => ai.tradeai.jobWait(b.job.id, "someone@else.com", {}), /no longer kept/);
});

test("ready-made prompts are each person's own: what THEY ask most, their positions, the stocks of their watchlists", async () => {
  const { ai } = boot();
  const ask = async (/** @type {string} */ owner, /** @type {string} */ text) => {
    const j = await ai.tradeai.start({ text, owner, waitMs: 1500, temp: true });
    assert.ok(j.job.finishedAt);
  };
  await ask("v@example.com", "key levels for SBIN");
  await ask("v@example.com", "Key levels for SBIN");
  await ask("v@example.com", "price of TCS");
  await ask("asha@example.com", "stocks of the day");
  const v = await ai.tradeai.prompts("v@example.com", { isOwner: true });
  assert.deepEqual(v.frequent.map((x) => [x.text, x.n, x.instant]), [["Key levels for SBIN", 2, true]]);
  assert.deepEqual(v.recent.map((x) => x.text), ["price of TCS"]);
  assert.deepEqual(v.positions, ["SBIN"]);
  assert.deepEqual(v.watchlists.map((/** @type {any} */ l) => [l.name, l.open, l.symbols]), [["IT", true, ["INFY", "TCS"]], ["Banks", false, ["SBIN"]]]);
  const texts = v.ready.map((x) => x.text);
  for (const t of ["Brief me — the market, my positions and my watchlist now", "When should I exit my positions?", "Scan my watchlist — which stocks do the engines lean on?", "Desk verdict for INFY", "Compare INFY and TCS", "Position size for SBIN", "Stocks of the Day"]) assert.ok(texts.includes(t), t);
  assert.ok(must(v.ready.find((x) => x.text === "Compare INFY and TCS")).instant);
  // another person sees none of it, and no positions (no account of their own)
  const a = await ai.tradeai.prompts("asha@example.com", { isOwner: false });
  assert.deepEqual([a.frequent.length, a.recent.map((x) => x.text), a.positions], [0, ["stocks of the day"], []]);
  assert.ok(!a.ready.some((x) => /my positions\?$/.test(x.text)));
  // the stored list is keyed by a hash, never by the address
  const doc = JSON.stringify(ai.docs.read("ai/tradeai-prompts.json", null));
  assert.doesNotMatch(doc, /example\.com/);
});

/* ------------------------------------------------- which questions need a model, and which do not (6 Dec 2026) */
test("questions the data answers never reach a model: sectors, one index, movers, a stock's readings, delivery; a judgement still does", () => {
  const c = (/** @type {string} */ q, /** @type {any} */ symbols = []) => {
    const r = classify(q, { symbols });
    return [r.tier, r.intent];
  };
  for (const q of ["Which sectors are leading today, and which are weak?", "How is the banking sector doing?", "Is IT sector up today?", "Is Nifty up or down?", "Where is Bank Nifty?", "What is India VIX now?", "What does the market look like?", "Which sector is strongest?"]) assert.deepEqual(c(q), ["instant", "market"], q);
  for (const q of ["Top gainers today", "Top losers today", "Which stocks are moving now?"]) assert.deepEqual(c(q), ["instant", "scan"], q);
  for (const q of ["Is SBIN overbought?", "What is the trend of SBIN?", "What is the momentum in SBIN?", "What is the 52 week high of SBIN?", "What is the order book of SBIN saying?", "What do the order book and volume say about SBIN now?"]) assert.deepEqual(c(q, ["SBIN"]), ["instant", "call"], q);
  assert.deepEqual(c("What is the volume in SBIN today?", ["SBIN"]), ["instant", "quote"]);
  assert.deepEqual(c("What is the delivery percentage of SBIN?", ["SBIN"]), ["instant", "delivery"]);
  assert.deepEqual(c("Which of my positions is the riskiest right now?"), ["instant", "exit"]);
  assert.deepEqual(c("Best stocks to buy today"), ["instant", "daypicks"]);
  assert.deepEqual(c("What changed since morning?"), ["instant", "brief"]);
  assert.deepEqual(c("What will SBIN do tomorrow?", ["SBIN"]), ["instant", "forecast"]);
  // a reason, a judgement, or a fact from outside Kite is the model's work
  for (const q of ["Why is the market moving today?", "Why is SBIN falling today?", "Should I buy SBIN now?", "Is SBIN a good buy for long term?", "What could go wrong with this SBIN plan?", "Should I take delivery of SBIN?"]) assert.notEqual(c(q, /SBIN/.test(q) ? ["SBIN"] : [])[0], "instant", q);
  assert.equal(c("Deep research on SBIN", ["SBIN"])[0], "deep");
});

test("the sectors answer ranks every sector from Kite's index quotes; one sector or one index is answered about that", () => {
  const market = {
    tide: { score: 42, label: "Rising", summary: "Rising tide (+42)." },
    vix: { last: 13.2, changePct: -2.1 },
    live: true,
    notes: [],
    indices: [{ name: "Nifty 50", last: 24812.35, changePct: 0.42, fromOpenPct: 0.2 }, { name: "Bank Nifty", last: 52110.1, changePct: 0.7 }, { name: "India VIX", last: 13.2, changePct: -2.1 }],
    sectors: [["IT", 1.2], ["Auto", 0.9], ["Pharma", -0.3], ["Metals", 0.4], ["FMCG", -0.1], ["Energy", 0.2], ["Realty", -1.1], ["PSU banks", 1.6], ["Financials", 0.5], ["Midcaps", 0.3]].map(([name, changePct]) => ({ name, changePct })),
  };
  const ask = (/** @type {string} */ question) => must(instantAnswer("market", { market }, { question })).answer;
  const s = ask("Which sectors are leading today, and which are weak?");
  assert.match(s, /^\*\*Leading now:\*\* \*\*PSU banks\*\* \+1\.60%, \*\*IT\*\* \+1\.20%, \*\*Auto\*\* \+0\.90%\./);
  assert.match(s, /\*\*Weak now:\*\* \*\*Realty\*\* -1\.10%, \*\*Pharma\*\* -0\.30%, \*\*FMCG\*\* -0\.10%\./);
  assert.match(s, /7 of 10 sectors are up, 3 down\./);
  assert.match(s, /\| 10 \| Realty ▼ \| -1\.10% \|/);
  assert.match(s, /no AI model/);
  const b = ask("How is the banking sector doing?");
  assert.match(b, /^\*\*Bank Nifty is at 52,110\.10, \+0\.70% on the day\.\*\*/);
  assert.match(b, /\*\*PSU banks: \+1\.60% on the day\*\* — the strongest of the 10 sectors/);
  assert.match(ask("Is IT sector up today?"), /^\*\*IT: \+1\.20% on the day\*\* — number 2 of the 10/);
  const i = ask("Where is Bank Nifty?");
  assert.match(i, /^\*\*Bank Nifty is at 52,110\.10, \+0\.70% on the day\.\*\*\n\n\| Index/);
  assert.match(ask("Is Nifty up or down?"), /^\*\*Nifty 50 is at 24,812\.35, \+0\.42% on the day \(\+0\.20% since the open\)\.\*\*/);
  // shut market: the last close, said so
  assert.match(must(instantAnswer("market", { market: { ...market, live: false } }, { question: "which sectors are leading" })).answer, /Leading at the last close:[\s\S]*The market is shut/);
  // the general question keeps its own answer, now with the indices
  const g = ask("How is the market today?");
  assert.match(g, /^\*\*The market now: Rising \(tide 42\)\.\*\*/);
  assert.match(g, /\| Nifty 50 ▲ \| 24,812\.35 \| \+0\.42% \|/);
});

test("a stock's readings, its delivery and the riskiest position are written from what was read — no model", () => {
  const st = { symbol: "SBIN", quote: { last: 806, changePct: 0.7, high: 809, low: 798, volume: 5200000, buyersShare: 58, buyersQty: 580000, sellersQty: 420000 }, liveCall: { headline: "LONG", score: 52, vwap: 803.2, vsVwapPct: 0.35, rsi5: 61, last15Pct: 0.3, last30Pct: 0.5 }, daily: { score: { value: 48, label: "Bullish" }, rsi14: 74, relVolume: 1.4, week52: { high: 860, low: 600, fromHighPct: -6.28 } } };
  const c = must(instantAnswer("call", { stock_SBIN: st }, { symbol: "SBIN" })).answer;
  assert.match(c, /\*\*Today:\*\* range ₹798\.00 – ₹809\.00 · volume 52,00,000 shares \(1\.4× the usual\)/);
  assert.match(c, /\*\*Momentum:\*\* \+0\.30% in the last 15 minutes, \+0\.50% in the last 30/);
  assert.match(c, /14-day RSI 74 — overbought/);
  assert.match(c, /\*\*Order book:\*\* buyers hold 58% of the pending quantity \(5,80,000 to buy, 4,20,000 to sell\)/);
  assert.match(c, /\*\*52 weeks:\*\* high ₹860\.00, low ₹600\.00 — -6\.28% from the high/);
  assert.match(must(instantAnswer("quote", { stock_SBIN: st }, { symbol: "SBIN" })).answer, /Volume today: 52,00,000 shares\./);
  const dv = { asOf: "2026-12-04", last: { delivPct: 62.4, vsAvgVolume: 1.6 }, avgDelivPct: 48.1, trend: "rising", upDayShare: 0.66, reading: { word: "accumulation", text: "It rose 1.2% with delivery at 62.4%, above its usual 48.1%." }, sessions: [{ date: "2026-12-04", changePct: 1.2, volume: 8100000, delivPct: 62.4 }], note: "Delivery is published by NSE after the close." };
  const d = must(instantAnswer("delivery", { delivery_SBIN: dv, stock_SBIN: st }, { symbol: "SBIN" })).answer;
  assert.match(d, /^\*\*SBIN — delivery on 2026-12-04: 62\.4% of the traded quantity \(its usual 48\.1%\)\.\*\*/);
  assert.match(d, /\*\*Accumulation:\*\* It rose 1\.2%/);
  assert.match(d, /\| 2026-12-04 \| \+1\.20% \| 81,00,000 \| 62\.4% \|/);
  assert.match(d, /66% of the delivered quantity of the last 10 sessions came on rising days/);
  assert.equal(instantAnswer("delivery", {}, { symbol: "SBIN" }), null);
  const pos = (/** @type {string} */ symbol, /** @type {number} */ pressure) => ({ symbol, side: "long", qty: 10, avg: 100, coach: { state: "hold", word: "HOLD", pressure, exit: { price: 104, note: "" }, stop: 98, stopKind: "level", target: 106, whyLeave: [], whyStay: [], headline: `${symbol} hold` }, numbers: { last: 101, pnl: 10, gainPct: 1, minutesIn: 12 } });
  const r = must(instantAnswer("exit", { position_AAA: pos("AAA", 20), position_BBB: pos("BBB", 71) }, { question: "Which of my positions is the riskiest right now?" })).answer;
  assert.match(r, /^\*\*Riskiest now: BBB\*\* — exit pressure 71\/100, the highest of your 2 positions\./);
  assert.ok(r.indexOf("### BBB") < r.indexOf("### AAA"));
});

test("a data question whose data cannot be read is told so at once: no model is asked to guess live prices", async () => {
  const { ai } = boot();
  let asked = 0;
  ai.fetch = async () => ((asked += 1), new Response("{}", { status: 500 }));
  ai.market.context = async () => {
    throw new Error("Zerodha is not connected.");
  };
  const m = await ai.tradeai.answer("Which sectors are leading today, and which are weak?", { owner: false });
  assert.deepEqual([must(m.meta).tier, must(m.meta).intent, must(m.meta).models.length, must(m.meta).engineOnly], ["instant", "market", 0, true]);
  assert.match(m.answer, /No market reading right now|could not read the market's indices and sectors/);
  ai.market.quotes = async () => /** @type {any} */ (({ quotes: {} }));
  const q = await ai.tradeai.answer("price of SBIN", { owner: false });
  assert.deepEqual([must(q.meta).tier, must(q.meta).models.length], ["instant", 0]);
  assert.match(q.answer, /could not read SBIN's live price just now/);
  assert.match(q.answer, /no AI model was asked/);
  assert.equal(asked, 0);
});
