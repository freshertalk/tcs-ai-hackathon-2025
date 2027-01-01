"use strict";
// 1 Jan 2027: one question is enough. "My trade behaviour, area of improvement" was answered with "your journal statistics did not
// load": the Journal was read only when the question had the word profit, loss or journal in it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AiService } = require("../ai/service");
const { FileDocs } = require("../docs");
const { TradeJournal } = require("../trading/journal");
const { makeTraderFile, sequence } = require("../trader-file");
const P = require("../ai/private");

const NOW = Date.parse("2026-12-10T11:00:00+05:30");
const at = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
let n = 0;
/** One round trip in the journal. */
const trip = (/** @type {string} */ day, /** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ symbol, /** @type {number} */ buy, /** @type {number} */ sell, short = false) =>
  [
    { side: short ? "SELL" : "BUY", at: at(`${day}T${from}:00`), price: short ? sell : buy },
    { side: short ? "BUY" : "SELL", at: at(`${day}T${to}:00`), price: short ? buy : sell },
  ].map((f) => ({ id: `t${(n += 1)}`, orderId: `o${n}`, symbol, exchange: "NSE", product: "MIS", qty: 100, source: "kite", ...f }));

function file() {
  const journal = new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-me-"))));
  const fills = [
    ...trip("2026-12-07", "09:20", "09:50", "SBIN", 800, 812), // won
    ...trip("2026-12-07", "10:10", "10:40", "INFY", 1500, 1490), // lost
    ...trip("2026-12-07", "10:45", "11:15", "INFY", 1500, 1485), // five minutes after the loss: lost again
    ...trip("2026-12-08", "09:30", "10:30", "SBIN", 805, 820, true), // a short that won
    ...trip("2026-12-09", "14:10", "14:40", "TCS", 3900, 3870), // lost
  ];
  journal.add(/** @type {any} */ (fills), "kite");
  const trading = { journal, status: () => ({ connected: false, enabled: false }), greenDays: () => ({ summary: { green: 3, red: 2, half: 0, kept: 1, atPeaks: 3000, ended: 1200, gaveBack: 1800, usualPeakClock: "10:05" } }) };
  return { journal, made: makeTraderFile({ trading: /** @type {any} */ (trading), now: () => NOW }) };
}

/** The chat with a made model: `reply(user, n)` answers from nothing but what it was sent. */
function boot(/** @type {(user: string, n: number) => any} */ reply, /** @type {any} */ desk = {}) {
  /** @type {string[]} */ const sent = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    if (!String(url).includes("api.anthropic.com")) return new Response("{}", { status: 404 });
    const c = body.messages[0].content;
    const user = typeof c === "string" ? c : c.map((/** @type {any} */ x) => x.text || "").join("");
    sent.push(user);
    const text = JSON.stringify({ answer: "", datapoints: [], actions: [], forecast: { lean: "n/a", horizon: "", scenarios: [] }, confidence: "medium", followups: [], needs: [], ...reply(user, sent.length) });
    return new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 500, output_tokens: 100 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const market = { mode: () => "kite", now: () => NOW, watchlist: () => ["SBIN"], instruments: async () => [{ symbol: "SBIN" }, { symbol: "INFY" }], context: async () => ({ available: false }), quotes: async () => ({ quotes: {} }), alerts: () => ({ alerts: [] }), lists: () => ({ lists: [] }) };
  const store = { data: { settings: {} }, update(/** @type {any} */ fn) { fn(this.data); } };
  const ai = new AiService(/** @type {any} */ ({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "vpt-all-")), store, secrets: { encrypt: (/** @type {string} */ x) => `enc:${x}`, decrypt: (/** @type {string} */ x) => x.slice(4) }, market, fetchImpl, now: () => NOW, log: { log() {}, error() {}, warn() {} } }));
  ai.setSettings(/** @type {any} */ ({ provider: "anthropic", apiKey: "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd" }));
  ai.tradeai.account = /** @type {any} */ ({ positions: async () => [], funds: async () => ({ equity: { net: 50000, used: 0 } }), history: async () => ({ last30: { days: 0 } }), goal: async () => ({ available: false }), orders: async () => [] });
  ai.tradeai.desk = desk;
  return { ai, sent };
}

test("the trader's own file goes with every question a model answers, whatever its words; an AI company gets no rupees, the trader does", async () => {
  const { journal, made } = file();
  const s = journal.view({}).stats;
  const { ai, sent } = boot(
    (user) => {
      // the model can only repeat what it was sent
      const m = /"avgLoss":"(-[\d.]+u)"/.exec(user);
      const w = /"winPct":(\d+)/.exec(user);
      return { answer: m && w ? `You win ${w[1]}% of trades. An average loss is ${m[1]}.` : "Your journal statistics did not load." };
    },
    { trader: (/** @type {any} */ x) => made.trader(x.symbol || null) },
  );
  const r = await ai.tradeai.answer("my trade behaviour area of improvement", { owner: true });
  assert.equal(sent.length, 1, "one question to the model, no second round");
  assert.match(r.answer, /You win 40% of trades/);
  const rupees = `−₹\u2060${Math.round(Math.abs(s.avgLoss)).toLocaleString("en-IN")}`;
  assert.ok(r.answer.includes(rupees), `${r.answer} | ${rupees}`);
  assert.ok(!/\du\b/.test(r.answer));
  // neither the amounts nor the size of a trade left the server
  for (const x of [s.avgLoss, s.avgWin, s.net, s.largestLoss]) assert.ok(!sent[0].includes(String(Math.abs(x))), `${x} was sent`);
  assert.ok(!/₹/.test(/"trader":\{[\s\S]*?,"market":/.exec(sent[0])?.[0] || "₹"));
  // what the next question carries of this answer has no amount of the trader's in it
  assert.ok(!P.spoken(r.answer).includes("₹"));
  // somebody who is not the owner gets nothing of it
  const before = sent.length;
  await ai.tradeai.answer("my trade behaviour area of improvement", { owner: false });
  assert.ok(sent.length > before && !sent[sent.length - 1].includes("avgLoss"));
});

test("what the model finds missing is read and put to it at once, within the same question, and only once", async () => {
  const { made } = file();
  /** @type {any[]} */ const read = [];
  const { ai, sent } = boot(
    (user, i) => (i === 1 ? { answer: "I need the trades.", needs: [{ tool: "trades", symbol: "INFY", query: "" }, { tool: "guards", symbol: "", query: "" }, { tool: "nothing-like-it", symbol: "", query: "" }] } : { answer: /"trades_INFY"/.test(user) && /"guards"/.test(user) ? "Both INFY trades lost." : "Did not load.", needs: [{ tool: "trades", symbol: "TCS", query: "" }] }),
    { trader: () => made.trader(null), trades: (/** @type {any} */ x) => (read.push(x), made.trades(x)), guards: () => made.guards() },
  );
  const r = await ai.tradeai.answer("what is going wrong with my trading lately", { owner: true });
  assert.equal(r.answer, "Both INFY trades lost.");
  assert.equal(sent.length, 2, "asked twice, not a third time");
  assert.match(sent[0], /READERS STILL AVAILABLE/);
  assert.ok(!/READERS STILL AVAILABLE/.test(sent[1]));
  assert.deepEqual(read.map((x) => x.symbol), ["INFY"]);
  assert.equal(/** @type {any} */ (r).needs, undefined, "the trader is not shown the desk's errands");
  assert.deepEqual(/** @type {any} */ (r.meta).agent.steps.at(-1).calls.map((/** @type {any} */ c) => c.tool).sort(), ["guards", "trades"]);
  assert.equal(/** @type {any} */ (r.meta).usage.input, 1000, "both requests are counted");
});

test("a reader of the owner's is neither offered to nor read for somebody else", async () => {
  /** @type {string[]} */ const read = [];
  const own = ["trader", "trades", "guards", "holdings", "practice"];
  const desk = Object.fromEntries(own.map((k) => [k, () => (read.push(k), { x: 1 })]));
  const { ai, sent } = boot((user, i) => (i === 1 ? { answer: "More.", needs: own.map((tool) => ({ tool, symbol: "", query: "" })) } : { answer: "No." }), desk);
  await ai.tradeai.answer("what is going wrong with my trading lately", { owner: false });
  assert.deepEqual(read, []);
  for (const k of own) assert.ok(!new RegExp(`\n- ${k}[ :(]`).test(sent[0]), k);
});

test("the file counts what follows a loss, and one part that fails takes nothing else with it", async () => {
  const { journal, made } = file();
  const q = /** @type {any} */ (sequence(journal.trips({})));
  assert.deepEqual([q.afterALoss.trades, q.within10MinutesOfALoss.trades, q.within10MinutesOfALoss.winPct], [1, 1, 0]);
  assert.equal(q.afterAWin.trades, 1);
  const f = /** @type {any} */ (await made.trader(null));
  assert.equal(f.last3Months.trades, 5);
  assert.deepEqual(f.worstStocks.map((/** @type {any} */ x) => x.what), ["TCS", "INFY"].sort((a, b) => f.worstStocks.find((/** @type {any} */ x) => x.what === a).net - f.worstStocks.find((/** @type {any} */ x) => x.what === b).net));
  assert.equal(f.greenDays.gaveBack, 1800);
  const one = /** @type {any} */ (await made.trader("SBIN"));
  assert.deepEqual([one.thisStock.trades, one.thisStock.winPct], [2, 100]);
  assert.equal(made.trades({ query: "2026-12-07" }).found, 3);
  // what the trader wrote about a trade goes without its numbers; a rule of theirs without its amounts and sizes
  journal.setTags(/** @type {any} */ (journal.trips({ symbol: "TCS" })[0]).key, { note: "lost 1200 on 250, chased it" });
  assert.equal(made.trades({ symbol: "TCS" }).trades[0].note, "lost … on … chased it");
  assert.equal(P.words("1,500 rupees at qty 300", null), "an amount at qty left out");
  const broken = makeTraderFile({ trading: /** @type {any} */ ({ journal, greenDays: () => { throw new Error("no"); } }), now: () => NOW });
  const b = /** @type {any} */ (await broken.trader(null));
  assert.equal(b.last3Months.trades, 5);
  assert.deepEqual(b.notRead, ["green days that turned red"]);
});

test("units become rupees wherever they stand, and a range is not taken for a loss", () => {
  const unit = { per: 10, as: "u" };
  const clean = (/** @type {string} */ s) => P.inRupees(s, unit).replace(/\u2060/g, "");
  assert.equal(clean("lost -1,234u and made +50.5u"), "lost −₹12,340 and made +₹505");
  assert.equal(clean("between 100u-200u a day"), "between ₹1,000-₹2,000 a day");
  assert.equal(clean("buy 5 units at 806; RSI 61"), "buy 5 units at 806; RSI 61");
});

test("in the real server every page reader answers, and each is in the list a question may ask from", async () => {
  const { createApp } = require("../app");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pages-"));
  const quiet = { log() {}, error() {}, warn() {} };
  const app = /** @type {any} */ (createApp(/** @type {any} */ ({ dataDir: dir, buildDir: path.join(dir, "no"), env: { SETUP_TOKEN: "tok" }, now: () => NOW, log: quiet, flightWatch: false, alertWatch: false })));
  app.trading.journal.add([...trip("2026-12-07", "09:20", "09:50", "SBIN", 800, 812), ...trip("2026-12-08", "10:10", "10:40", "SBIN", 820, 810)], "kite");
  const agent = app.ai.tradeai.agent;
  const pages = ["trader", "trades", "guards", "trust", "practice", "lists", "events", "history", "ahead", "holdings"];
  const offered = new Set(agent.catalogue({ owner: true, web: false }).map((/** @type {any} */ r) => r.id));
  for (const p of pages) assert.ok(offered.has(p), `${p} is offered`);
  /** @type {any} */ const data = {};
  // without Zerodha the holdings and a stock's outlook have nothing to say; all the rest stands on the desk's own records
  for (const p of pages.slice(0, 7)) assert.ok((await agent.read(p, { symbol: "", query: "" }, { data, used: [], owner: true })).length, `${p} was read`);
  assert.equal(data.trader.last3Months.trades, 2);
  assert.equal(data.trades.found, 2);
  assert.equal(data.guards.zerodhaConnected, false);
  assert.ok(Array.isArray(data.lists) && Array.isArray(data.events));
  // nothing that goes out names an amount of the trader's
  const out = JSON.stringify(P.outsideView(data).trader) + JSON.stringify(P.outsideView(data).trades);
  assert.ok(!out.includes("₹") && /u"/.test(out));
});

test("no saved day, but trades in the Journal: the win rate is given at once; with neither, it says so", () => {
  const { instantAnswer } = require("../ai/route");
  const say = (/** @type {any} */ pnl) => /** @type {any} */ (instantAnswer("pnl", /** @type {any} */ ({ pnl }), { question: "my win rate" })).answer;
  assert.match(say({ last30: { days: 0 }, journal3m: { trades: 42, winRate: 45, profitFactor: 1.1, expectancy: 12 } }), /42 trades, win rate 45%/);
  assert.match(say({ last30: { days: 0 }, journal3m: null }), /No saved Trade Analysis days/);
});

test("what other parts of the desk read of an answer has no unit in it, and a question for more is not a finding", () => {
  const { SharedResearch } = /** @type {any} */ (require("../ai/shared"));
  const shared = new SharedResearch({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-sh-"))), now: () => NOW });
  const say = (/** @type {any} */ data) => shared.capture("tradeai", { user: '{"symbol":"SBIN","last":806}' }, { data, model: "m" });
  assert.equal(say({ answer: "One moment.", needs: [{ tool: "trades", symbol: "SBIN", query: "" }] }), null);
  assert.match(say({ answer: "You lost -1,234u on SBIN; it holds 803.2.", needs: [] }).summary, /You lost an amount on SBIN; it holds 803\.2/);
});
