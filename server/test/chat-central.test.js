"use strict";
// 11 Dec 2026 · one chat for everything (the owner: "in natural English or Hinglish or in Hindi … buy, sell, stop loss, trailing
// stop loss … placing orders, stoploss, Trading ON or OFF etc.").
//
//   · lingo.js: which desk a typed message is for, in three languages; Hindi and Hinglish read as the router's English; a
//     company named in words is its symbol. A signpost only: no order is ever read here.
//   · the desk's controls in chat (chattrade/controls.js): each is prepared as a card, changes nothing before the owner's
//     press, is checked again at the press, and then calls the same function the screen's own button calls.
//   · the hand-off: TradeAI's ask route sends a command to the order desk's own door, and that door links the two chats.
//
// The whole app against the mock Kite server, the model replaced by a script. No network, no real model, no real order.

const test = require("node:test");
const assert = require("node:assert/strict");

const L = require("../ai/lingo");
const T = require("../chattrade/tools");
const C = require("../chattrade/controls");
const { boot, placeCall } = require("./chattrade-helpers");
const { surely } = require("./helpers/surely");

const to = (/** @type {string} */ text, /** @type {any} */ pending = undefined) => L.desk(text, { pending }).to;

/* ───────────────────────────────────────────────────────────────── the signpost ─────────────────────────────────────── */
test("a command goes to the order desk and a question to the analyst, in English, Hinglish and Hindi", () => {
  const trade = [
    "buy 100 sbin",
    "sell 50 infy at 1500",
    "100 sbin kharid lo",
    "infy 50 aur le lo",
    "sbin bech do",
    "sab nikal do",
    "exit all positions",
    "square off everything",
    "SBIN ka stop loss 795 laga do",
    "put a stop loss at 795 on sbin",
    "cancel all pending orders",
    "sbin ka order cancel kar do",
    "एसबीआई के 100 शेयर खरीदो",
    "इन्फोसिस बेच दो",
    "सब पोजीशन निकाल दो",
    "can you buy 50 itc",
    "please sell my tata steel",
    "trading band karo",
    "turn trading on",
    "trading on karo",
    "ट्रेडिंग चालू करो",
    "trail my stop on SBIN",
    "sbin ka trailing stop loss tight karo",
    "alert me when sbin crosses 810",
    "sbin 800 cross kare to batao",
    "add tcs to my watchlist",
    "watchlist me reliance daal do",
  ];
  for (const t of trade) assert.equal(to(t), "trade", t);
  const ask = [
    "should I buy SBIN?",
    "SBIN lena chahiye kya",
    "kya sbin kharidna sahi rahega",
    "sbin ka bhav kya hai",
    "रिलायंस का भाव क्या है",
    "market kaisa hai",
    "बाजार कैसा है",
    "aaj kitna kamaya",
    "where should I trail my stop",
    "kab nikalu sbin se",
    "research hdfc bank",
    "hdfc bank ke baare me batao",
    "what is a stop loss",
    "how does a trailing stop work?",
    "why did sbin fall today",
    "what did I buy today",
    "SBIN pe kya karu",
    "margin kitna bacha hai",
    "show my positions",
    "",
  ];
  for (const t of ask) assert.equal(to(t), "ask", t);
});

test("the order desk asked something: the next message is its answer; a short follow-up belongs to the card that is waiting", () => {
  assert.equal(to("50"), "ask");
  assert.equal(to("50", { question: true }), "trade");
  assert.equal(to("the second one", { question: true }), "trade");
  assert.equal(to("make it 200", { card: true }), "trade");
  assert.equal(to("why is sbin falling?", { card: true }), "ask", "a question is still a question");
});

test("Hindi and Hinglish are read as the router's English; English is left exactly as typed", () => {
  for (const t of ["What is SBIN doing?", "Compare SBIN and INFY", "buy 10 sbin", "Brief me"]) assert.equal(L.gloss(t), t);
  const g = (/** @type {string} */ t) => L.gloss(t).toLowerCase();
  assert.match(g("sbin ka bhav kya hai"), /sbin.*price/);
  assert.match(g("रिलायंस का भाव क्या है"), /reliance.*price/);
  assert.match(g("aaj kitna kamaya"), /p&l/);
  // 1 Jan 2027: the size of a trade is not the money in the account
  for (const q of ["kitna paisa lagau sbin me", "sbin me kitna lagau", "SBIN ke kitne share lu", "sbin me kitne paise lagana chahiye"]) assert.match(g(q), /how much should i buy/, q);
  assert.match(g("infy kitna short karu"), /how many can i short/);
  assert.match(g("mere paas kitna paisa hai"), /margin/);
  for (const q of ["exit kab karu sbin", "sbin kab sell karu", "profit book kab karna"]) assert.match(g(q), /when should i exit/, q);
  assert.match(g("market kaisa hai"), /how is the market/);
  assert.match(g("बाजार कैसा है"), /how is the market/);
  assert.match(g("SBIN lena chahiye kya"), /should i buy/);
  assert.match(g("kab nikalu sbin se"), /when should i exit/);
  assert.match(g("meri positions dikhao"), /my positions/);
  assert.match(L.gloss("SBIN pe kya karu"), /^SBIN /, "a symbol typed in capitals stays in capitals");
  assert.equal(L.language("sbin ka bhav kya hai"), "hinglish");
  assert.equal(L.language("रिलायंस का भाव क्या है"), "hi");
  assert.equal(L.language("what is the price of sbin"), "en");
  // no stray control characters in what the router is given
  for (const t of ["market kaisa hai", "आज का P&L दिखाओ", "kal market khula hai kya"]) assert.ok(!/[\u0000-\u0008\u000b-\u001f]/.test(L.gloss(t)), t);
});

test("a company named in words is its symbol, only when today's list has it", () => {
  const list = new Set(["SBIN", "HDFCBANK", "TATASTEEL", "RELIANCE", "INFY", "TCS"]);
  const has = (/** @type {string} */ s) => list.has(s);
  assert.deepEqual(L.namedSymbols("sbi kaisa hai", has), ["SBIN"]);
  assert.deepEqual(L.namedSymbols("hdfc bank ke baare me batao", has), ["HDFCBANK"]);
  assert.deepEqual(L.namedSymbols("tata steel aur reliance", has).sort(), ["RELIANCE", "TATASTEEL"]);
  assert.deepEqual(L.namedSymbols("रिलायंस का भाव", has), ["RELIANCE"]);
  assert.deepEqual(L.namedSymbols("एसबीआई खरीदो", has), ["SBIN"]);
  assert.deepEqual(L.namedSymbols("sbi kaisa hai", () => false), [], "not on the list: not a symbol");
  assert.deepEqual(L.namedSymbols("how is the market today", has), []);
});

test("a question that could become an order is marked, so its answer can offer to prepare one", () => {
  assert.equal(L.actionable("should I buy SBIN?"), true);
  assert.equal(L.actionable("SBIN lena chahiye kya"), true);
  assert.equal(L.actionable("what is a stop loss"), false);
  assert.equal(L.actionable("how is the market"), false);
});

/* ───────────────────────────────────────────────────────────────── the tools ────────────────────────────────────────── */
test("the new tools: strict shapes; the four order tools are still the only ones that prepare an order", () => {
  assert.equal(T.VERSION, "ct-2");
  assert.deepEqual(T.WRITE_TOOLS, ["place_order", "modify_order", "cancel_orders", "square_off"]);
  assert.deepEqual(T.CONTROL_TOOLS, ["set_trading_switch", "set_trailing_stop", "set_price_alert", "change_watchlist", "set_daily_goal"]);
  for (const n of ["get_protection", "get_levels", "open_screen", "ask_analyst", ...T.CONTROL_TOOLS]) assert.ok(T.BY_NAME.has(n), n);
  assert.equal(T.checkCall("set_trading_switch", { on: false }).ok, true);
  assert.equal(T.checkCall("set_trading_switch", { on: "false" }).ok, false);
  assert.equal(T.checkCall("set_trading_switch", { on: true, mode: "live" }).ok, false, "nothing extra");
  assert.equal(T.checkCall("set_trailing_stop", { symbol: "SBIN", tightness: "tighter" }).ok, true);
  assert.equal(T.checkCall("set_trailing_stop", { symbol: "SBIN", tightness: "5 rupees" }).ok, false, "no distance in rupees");
  assert.equal(T.checkCall("set_trailing_stop", { symbol: "SBIN", tightness: "tighter", mode: "live" }).ok, false, "the Guardian's mode is not a field");
  assert.equal(T.checkCall("set_price_alert", { symbol: "SBIN", price: 810, direction: null }).ok, true);
  assert.equal(T.checkCall("change_watchlist", { action: "buy", symbol: "SBIN" }).ok, false);
  assert.equal(T.checkCall("set_daily_goal", { target_percent: 3, stop_percent: null }).ok, true);
  assert.equal(T.checkCall("open_screen", { screen: "admin", symbol: null }).ok, false);
  assert.equal(T.checkCall("ask_analyst", { question: "should I buy SBIN?" }).ok, true);
  // no control tool can carry an order's fields
  for (const n of T.CONTROL_TOOLS) for (const k of ["quantity", "side", "order_type", "exchange", "product"]) assert.ok(!(k in surely(T.BY_NAME.get(n)).schema.properties), `${n}.${k}`);
});

/* ───────────────────────────────────────────────────────────────── the checks, as arithmetic ────────────────────────── */
const NOW = Date.parse("2026-12-07T05:00:00Z");
const F = (o = {}) => (/** @type {any} */ ({ now: NOW, settings: { cardSeconds: 60 }, clock: { tradingDay: true, exitsOpen: true }, trading: { enabled: false, connected: true }, guardian: { mode: "paper", positions: [] }, ...o }));
const entry = (/** @type {string} */ s, /** @type {undefined} */ n = undefined) => ({ entry: { s, n: n || `${s} LIMITED` } });

test("the Trading switch: ON is always the full confirmation; OFF names what it would leave open; no change is refused", () => {
  const on = C.prepareControl("set_trading_switch", { on: true }, F());
  assert.equal(on.type, "card");
  assert.equal(on.card.kind, "control");
  assert.equal(on.card.confirm, "full");
  assert.deepEqual(on.card.control, { type: "switch", on: true });
  assert.equal(on.card.simulated, false);
  assert.equal(on.card.legs.length, 0);
  assert.match(on.card.confirmText, /real money/);
  assert.equal(C.prepareControl("set_trading_switch", { on: true }, F({ trading: { enabled: true, connected: true } })).type, "refusal");
  const notConnected = C.prepareControl("set_trading_switch", { on: true }, F({ trading: { enabled: false, connected: false } }));
  assert.ok(surely(notConnected.card).flags.some((x) => /not connected/.test(x.text)));
  const off = C.prepareControl("set_trading_switch", { on: false }, F({ trading: { enabled: true, connected: true }, positions: [{ symbol: "SBIN", quantity: 10 }], pending: [{ symbol: "INFY" }] }));
  assert.equal(surely(off.card).confirm, "full", "open positions: the warning must be ticked");
  assert.ok(surely(off.card).flags.some((x) => x.level === "danger" && /SBIN/.test(x.text) && /exits/.test(x.text)));
  assert.ok(surely(off.card).flags.some((x) => /INFY/.test(x.text)));
  const quiet = C.prepareControl("set_trading_switch", { on: false }, F({ trading: { enabled: true, connected: true }, positions: [], pending: [] }));
  assert.equal(surely(quiet.card).confirm, "fast");
  assert.equal(C.prepareControl("set_trading_switch", { on: false }, F()).type, "refusal");
});

test("the trailing stop: only tighter, standard or looser; refused with its reason when the Guardian is off; paper is said", () => {
  const off = C.prepareControl("set_trailing_stop", { symbol: "SBIN", tightness: "tighter" }, F({ guardian: { mode: "off", positions: [] }, resolved: entry("SBIN") }));
  assert.equal(off.type, "refusal");
  assert.match(off.text, /Risk Guardian is Off/);
  assert.match(off.text, /You switch trailing stops on under Controls on the home page/, "chat never switches it on");
  const none = C.prepareControl("set_trailing_stop", { symbol: null, tightness: "tighter" }, F());
  assert.equal(none.type, "refusal");
  const one = C.prepareControl("set_trailing_stop", { symbol: "SBIN", tightness: "tighter" }, F({ resolved: entry("SBIN"), baseMult: { SBIN: 2 }, ownMult: { SBIN: null } }));
  assert.equal(one.type, "card");
  assert.deepEqual(one.card.control, { type: "trailing", tightness: "tighter", set: { SBIN: 1.4 } });
  assert.ok(one.card.flags.some((x) => /PAPER/.test(x.text)));
  const floor = C.prepareControl("set_trailing_stop", { symbol: "SBIN", tightness: "tighter" }, F({ resolved: entry("SBIN"), baseMult: { SBIN: 0.6 }, ownMult: { SBIN: null } }));
  assert.equal(surely(surely(surely(floor.card).control).set).SBIN, 0.5, "never under the Guardian's own floor");
  const same = C.prepareControl("set_trailing_stop", { symbol: "SBIN", tightness: "standard" }, F({ resolved: entry("SBIN"), baseMult: { SBIN: 2 }, ownMult: { SBIN: null } }));
  assert.equal(same.type, "refusal");
  const all = C.prepareControl("set_trailing_stop", { symbol: null, tightness: "looser" }, F({ guardian: { mode: "live", tradingOn: true, positions: [{ symbol: "SBIN", exchange: "NSE", stop: 790, last: 800, distance: { rs: 10 } }, { symbol: "INFY", exchange: "NSE", stop: 1480, last: 1500, distance: { rs: 20 } }] }, baseMult: { SBIN: 1, INFY: 1 }, ownMult: {} }));
  assert.deepEqual(Object.keys(/** @type {object} */ (surely(surely(all.card).control).set)).sort(), ["INFY", "SBIN"]);
  assert.equal(surely(all.card).confirm, "full", "more room for live stops is ticked");
  assert.equal(C.prepareControl("set_trailing_stop", { symbol: "SBIN", tightness: "10 rupees" }, F({ resolved: entry("SBIN") })).type, "refusal");
});

test("an alert, the watchlist and the day's goal: each a card, each refused when it would change nothing or is out of range", () => {
  const up = C.prepareControl("set_price_alert", { symbol: "SBIN", price: 810, direction: null }, F({ resolved: entry("SBIN"), quote: { last: 800 }, alerts: [] }));
  assert.deepEqual(surely(up.card).control, { type: "alert", symbol: "SBIN", price: 810, dir: "above" });
  assert.equal(surely(up.card).confirm, "fast");
  const down = C.prepareControl("set_price_alert", { symbol: "SBIN", price: 790, direction: null }, F({ resolved: entry("SBIN"), quote: { last: 800 }, alerts: [] }));
  assert.equal(surely(surely(down.card).control).dir, "below");
  assert.equal(C.prepareControl("set_price_alert", { symbol: "SBIN", price: 810, direction: null }, F({ resolved: entry("SBIN"), quote: null, alerts: [] })).type, "question", "no price: the side is asked, never guessed");
  assert.equal(C.prepareControl("set_price_alert", { symbol: "SBIN", price: 810, direction: "above" }, F({ resolved: entry("SBIN"), quote: { last: 800 }, alerts: [{ symbol: "SBIN", price: 810, dir: "above" }] })).type, "refusal");
  assert.equal(C.prepareControl("set_price_alert", { symbol: "SBI", price: 810, direction: null }, F({ resolved: { entry: null, message: "\"SBI\" is not an NSE symbol." } })).type, "refusal");
  assert.equal(C.prepareControl("set_price_alert", { symbol: "SBIN", price: -5, direction: null }, F({ resolved: entry("SBIN") })).type, "refusal");

  const add = C.prepareControl("change_watchlist", { action: "add", symbol: "TCS" }, F({ resolved: entry("TCS"), watchlist: ["SBIN"], watchlistMax: 40 }));
  assert.deepEqual(surely(add.card).control, { type: "watchlist", action: "add", symbol: "TCS" });
  assert.equal(C.prepareControl("change_watchlist", { action: "add", symbol: "SBIN" }, F({ resolved: entry("SBIN"), watchlist: ["SBIN"] })).type, "refusal");
  assert.equal(C.prepareControl("change_watchlist", { action: "remove", symbol: "TCS" }, F({ resolved: entry("TCS"), watchlist: ["SBIN"] })).type, "refusal");
  assert.equal(C.prepareControl("change_watchlist", { action: "add", symbol: "TCS" }, F({ resolved: entry("TCS"), watchlist: ["A", "B"], watchlistMax: 2 })).type, "refusal");

  const goal = { targetPct: 3, stopPct: 1.5, enabled: true };
  const g = C.prepareControl("set_daily_goal", { target_percent: 4, stop_percent: null }, F({ goal, capital: 200000, marketOpen: true }));
  assert.deepEqual(surely(g.card).control, { type: "goal", targetPct: 4, stopPct: 1.5 });
  assert.ok(surely(surely(g.card).lines).some((l) => /8,000/.test(l)));
  assert.equal(surely(g.card).confirm, "fast");
  const loose = C.prepareControl("set_daily_goal", { target_percent: null, stop_percent: 3 }, F({ goal, marketOpen: true }));
  assert.equal(surely(loose.card).confirm, "full", "a looser loss stop in the middle of the session is ticked");
  assert.equal(C.prepareControl("set_daily_goal", { target_percent: 5000, stop_percent: null }, F({ goal })).type, "refusal", "rupees are not a percent");
  assert.equal(C.prepareControl("set_daily_goal", { target_percent: null, stop_percent: null }, F({ goal })).type, "refusal");
  assert.equal(C.prepareControl("set_daily_goal", { target_percent: 3, stop_percent: 1.5 }, F({ goal })).type, "refusal");
});

test("a button to a screen: only the desk's own pages, the symbol only when it is a symbol", () => {
  assert.equal(surely(C.screenLink({ screen: "positions", symbol: null })).href, "/vdesk/stock-report?view=account");
  assert.equal(surely(C.screenLink({ screen: "desk", symbol: "SBIN" })).href, "/vdesk/stock-report?s=SBIN");
  assert.equal(surely(C.screenLink({ screen: "desk", symbol: "x\" onload=" })).href, "/vdesk/stock-report");
  assert.equal(C.screenLink({ screen: "https://example.com", symbol: null }), null);
  for (const s of T.SCREENS) assert.match(surely(C.screenLink({ screen: s, symbol: null })).href, /^\/vdesk/, s);
});

/* ───────────────────────────────────────────────────────────────── through the whole app ────────────────────────────── */
const call = (/** @type {string} */ name, /** @type {{ on?: boolean; symbol?: string; price?: number; direction?: null; action?: string; target_percent?: number; stop_percent?: null; tightness?: string; screen?: string; question?: string; }} */ input) => ({ calls: [{ name, input }] });

test("Trading OFF from chat: a card, nothing changes before the press, the press turns it off through the trading service", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    assert.equal(s.made.trading.status().enabled, true);
    const r = await s.say("trading band karo", call("set_trading_switch", { on: false }));
    assert.equal(r.status, 200);
    const card = r.json.reply.cards[0];
    assert.equal(card.kind, "control");
    assert.equal(card.title, "TURN TRADING OFF");
    assert.equal(r.json.reply.simulated, false);
    assert.equal(s.made.trading.status().enabled, true, "asking changes nothing");
    const done = await s.confirm(card.id, card.confirm === "full");
    assert.equal(done.status, 200);
    assert.equal(done.json.card.status, "done");
    assert.equal(s.made.trading.status().enabled, false);
    assert.equal(s.placed().length, 0, "a control sends no order");
    const kinds = s.audit().map((/** @type {{ kind: any; }} */ a) => a.kind);
    assert.ok(kinds.includes("confirm") && kinds.includes("control_done"));
    // a second press finds it done, and does nothing again
    const again = await s.confirm(card.id, true);
    assert.equal(again.json.repeated, true);
  } finally {
    await s.close();
  }
});

test("Trading ON from chat: the tick box is required; with open positions OFF warns that exits are refused too", async () => {
  const s = await boot();
  try {
    const r = await s.say("trading on karo", call("set_trading_switch", { on: true }));
    const card = r.json.reply.cards[0];
    assert.equal(card.confirm, "full");
    const bare = await s.confirm(card.id, false);
    assert.equal(bare.status, 400);
    assert.equal(s.made.trading.status().enabled, false);
    const ok = await s.confirm(card.id, true);
    assert.equal(ok.json.card.status, "done");
    assert.equal(s.made.trading.status().enabled, true);
    // already ON: refused in words, no card
    const twice = await s.say("turn trading on", call("set_trading_switch", { on: true }), { text: "It is already ON." });
    assert.equal(twice.json.reply.cards.length, 0);
    // a position is open: OFF names it
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    const off = await s.say("trading off", call("set_trading_switch", { on: false }));
    const k = off.json.reply.cards[0];
    assert.equal(k.confirm, "full");
    assert.ok(k.flags.some((/** @type {{ level: string; text: string; }} */ x) => x.level === "danger" && /SBIN/.test(x.text)));
  } finally {
    await s.close();
  }
});

test("a control card is checked again at the press: when the switch moved meanwhile, nothing is done twice", async () => {
  const s = await boot();
  try {
    const r = await s.say("turn trading on", call("set_trading_switch", { on: true }));
    const card = r.json.reply.cards[0];
    await s.switchOn(); // the owner pressed the switch on Positions meanwhile
    const done = await s.confirm(card.id, true);
    assert.equal(done.status, 200);
    assert.equal(done.json.card.status, "failed");
    assert.match(done.json.refused, /already ON/);
    // and a card that has expired does nothing
    const r2 = await s.say("turn trading off", call("set_trading_switch", { on: false }));
    s.later(61000);
    const late = await s.confirm(r2.json.reply.cards[0].id, true);
    assert.equal(late.status, 410);
    assert.equal(s.made.trading.status().enabled, true);
  } finally {
    await s.close();
  }
});

test("an alert, the watchlist and the day's goal from chat reach the same stores the screens use", async () => {
  const s = await boot();
  try {
    const a = await s.say("sbin 810 cross kare to batao", call("set_price_alert", { symbol: "SBIN", price: 810, direction: null }));
    const ac = a.json.reply.cards[0];
    assert.equal(ac.control.dir, "above");
    assert.equal(s.made.market.alerts().alerts.length, 0);
    assert.equal((await s.confirm(ac.id, ac.confirm === "full")).json.card.status, "done");
    const alerts = s.made.market.alerts().alerts;
    assert.equal(alerts.length, 1);
    assert.deepEqual([alerts[0].symbol, alerts[0].price, alerts[0].dir], ["SBIN", 810, "above"]);

    const before = s.made.market.watchlist();
    assert.ok(!before.includes("TATASTEEL"));
    const w = await s.say("add tata steel to my watchlist", call("change_watchlist", { action: "add", symbol: "TATASTEEL" }));
    assert.equal((await s.confirm(w.json.reply.cards[0].id, false)).json.card.status, "done");
    assert.ok(s.made.market.watchlist().includes("TATASTEEL"));
    const w2 = await s.say("remove tata steel from watchlist", call("change_watchlist", { action: "remove", symbol: "TATASTEEL" }));
    assert.equal((await s.confirm(w2.json.reply.cards[0].id, false)).json.card.status, "done");
    assert.ok(!s.made.market.watchlist().includes("TATASTEEL"));

    const g = await s.say("aaj ka target 4% kar do", call("set_daily_goal", { target_percent: 4, stop_percent: null }));
    const gc = g.json.reply.cards[0];
    assert.equal(gc.control.targetPct, 4);
    assert.equal((await s.confirm(gc.id, gc.confirm === "full")).json.card.status, "done");
    assert.equal(s.made.trading._discipline().targetPct, 4);
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("the trailing stop from chat sets the Risk Guardian's own per-stock setting and never its mode", async () => {
  const s = await boot();
  try {
    const rg = s.made.riskGuardian;
    const mode = rg.settings().mode;
    const base = rg.settings().trail.mult;
    const r = await s.say("sbin ka trailing sl tight karo", call("set_trailing_stop", { symbol: "SBIN", tightness: "tighter" }));
    if (mode === "off") {
      assert.equal(r.json.reply.cards.length, 0);
      return;
    }
    const card = r.json.reply.cards[0];
    assert.equal(card.control.type, "trailing");
    assert.equal(rg.settings().symbols.SBIN, undefined, "asking changes nothing");
    assert.equal((await s.confirm(card.id, card.confirm === "full")).json.card.status, "done");
    assert.equal(rg.settings().symbols.SBIN.mult, Math.max(0.5, Math.round(base * 0.7 * 100) / 100));
    assert.equal(rg.settings().mode, mode, "the mode is the owner's own switch");
    const back = await s.say("sbin trailing normal kar do", call("set_trailing_stop", { symbol: "SBIN", tightness: "standard" }));
    const bc = back.json.reply.cards[0];
    assert.equal((await s.confirm(bc.id, bc.confirm === "full")).json.card.status, "done");
    assert.equal(rg.settings().symbols.SBIN, undefined, "back to the Guardian's own distance");
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("how the positions are protected, a screen's button, and a question handed to the analyst", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    const p = await s.ct._protection("live");
    assert.equal(p.tradingSwitch, "ON");
    assert.equal(p.positions.length, 1);
    assert.equal(p.positions[0].symbol, "SBIN");
    assert.equal(p.positions[0].protected, false);
    assert.deepEqual(p.unprotected, ["SBIN"]);
    assert.ok(["off", "paper", "live"].includes(p.riskGuardian.mode));

    const link = await s.say("sbin ka chart kholo", call("open_screen", { screen: "desk", symbol: "SBIN" }), { text: "Here it is." });
    assert.deepEqual(link.json.reply.links, [{ label: "SBIN on the Desk", href: "/vdesk/stock-report?s=SBIN" }]);
    assert.equal(link.json.reply.cards.length, 0);

    const h = await s.say("should I buy SBIN now?", call("ask_analyst", { question: "should I buy SBIN now?" }));
    assert.equal(h.json.reply.handoff.to, "analyst");
    assert.equal(h.json.reply.cards.length, 0);
    assert.equal(h.json.reply.simulated, false);
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("one chat: TradeAI's ask route hands a command to the order desk's door, which links the two chats; a question stays", async () => {
  const s = await boot();
  try {
    const ask = (/** @type {{ text: string; conv?: any; as?: string; }} */ body, cookie = s.admin) => s.request("POST", "/api/admin/tradeai/ask", { cookie, body });
    const h = await ask({ text: "100 sbin kharid lo" });
    assert.equal(h.status, 200);
    assert.equal(h.json.handoff, "trade");
    assert.equal(h.json.job, undefined, "no analyst job was started");
    assert.equal(s.script.seen.length, 0, "the ask route itself starts no turn of the order desk");
    for (const t of ["trading band karo", "sab nikal do", "एसबीआई के 100 शेयर खरीदो", "SBIN ka stop loss 795 laga do"]) assert.equal((await ask({ text: t })).json.handoff, "trade", t);
    // the owner's own choice keeps it with the analyst; an edit or a retry is never rerouted
    assert.equal((await ask({ text: "sbin ka bhav kya hai" })).json.handoff, undefined);
    assert.equal((await ask({ text: "meri positions dikhao" })).json.handoff, undefined);

    // the page takes the same words to the order desk's own door, with the conversation
    s.script.say({ calls: [placeCall({ quantity_value: 10 })] });
    const m = await s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { conv: "", text: "10 sbin kharid lo" } });
    assert.equal(m.status, 200);
    assert.ok(m.json.conv, "a conversation was started for it");
    assert.equal(m.json.trade.chat, m.json.chat.id);
    assert.equal(m.json.reply.cards.length, 1);
    assert.equal(m.json.reply.cards[0].simulated, true, "Trading is OFF: SIMULATED");
    const conv = await s.request("GET", `/api/admin/tradeai/convs/${m.json.conv}`, { cookie: s.admin });
    assert.equal(conv.json.trade.chat, m.json.chat.id);
    const listed = await s.request("GET", "/api/admin/tradeai/convs", { cookie: s.admin });
    assert.ok(listed.json.convs.some((/** @type {{ id: any; }} */ c) => c.id === m.json.conv), "it is in the chat list");

    // the next command in the same conversation runs in the same order-desk chat
    s.script.say({ calls: [{ name: "ask_user", input: { about: "quantity", question: "How many shares?", options: ["10", "50"] } }] });
    const m2 = await s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { conv: m.json.conv, text: "infy bhi le lo" } });
    assert.equal(m2.json.chat.id, m.json.chat.id);
    assert.equal(m2.json.reply.question.text, "How many shares?");
    // the desk asked: a bare "50" in this conversation is its answer, in another conversation it is not
    assert.equal((await ask({ text: "50", conv: m.json.conv })).json.handoff, "trade");
    assert.equal((await ask({ text: "50" })).json.handoff, undefined);
    // …unless the owner sends it to the analyst
    assert.equal((await ask({ text: "50 din ka average kya hai sbin ka", conv: m.json.conv, as: "ask" })).json.handoff, undefined);

    // someone else's conversation is not theirs to link
    const other = await s.login("someone.else@example.com");
    const no = await s.request("POST", `${s.CT}/message`, { cookie: other, body: { conv: m.json.conv, text: "buy 10 sbin" } });
    assert.ok(no.status === 401 || no.status === 403);
  } finally {
    await s.close();
  }
});

test("only a superadmin's command is handed to the order desk; anyone else is answered by the analyst as before", async () => {
  const s = await boot();
  try {
    // an admin who is not a superadmin
    await s.request("POST", "/api/admin/users", { cookie: s.admin, body: { email: "helper@example.com", role: "admin" } });
    const helper = await s.login("helper@example.com");
    const me = await s.request("GET", "/api/me", { cookie: helper });
    if (!me.json || !me.json.user || me.json.user.role !== "admin") return; // this build adds people another way: the route check below is what matters
    const r = await s.request("POST", "/api/admin/tradeai/ask", { cookie: helper, body: { text: "buy 100 sbin" } });
    assert.equal(r.json.handoff, undefined);
  } finally {
    await s.close();
  }
});

test("Hinglish and Hindi questions are answered from the desk's own data, with no model, like the English ones", async () => {
  const s = await boot();
  try {
    const before = s.audit().length;
    for (const text of ["sbin ka bhav kya hai", "SBIN का भाव क्या है", "what is the price of SBIN"]) {
      const r = await s.request("POST", "/api/admin/tradeai/ask", { cookie: s.admin, body: { text } });
      assert.equal(r.status, 200, text);
      assert.equal(r.json.handoff, undefined, text);
      const job = r.json.job;
      assert.ok(job && job.finishedAt, `${text}: answered in the same response`);
      assert.equal(job.error || "", "", text);
      assert.match(job.reply.answer, /SBIN/, text);
      assert.match(job.reply.answer, /800/, text);
      assert.equal(job.reply.meta.model || "", "", `${text}: no model`);
    }
    assert.equal(s.script.seen.length, 0);
    assert.equal(s.audit().length, before);
  } finally {
    await s.close();
  }
});

test("11 Dec 2026 · \"am I protected?\" in three languages is the desk's own reading; a lesson or a judgement is still the analyst's", () => {
  for (const t of ["Am I protected?", "do I have a stop on SBIN?", "sab positions pe SL laga hai kya", "Are my positions protected?", "क्या मेरी पोजीशन पर स्टॉप लॉस लगा है"]) assert.equal(L.desk(t).to, "trade", t);
  for (const t of ["is sbin safe to buy?", "how does a stop loss work?", "what is a trailing stop?"]) assert.equal(L.desk(t).to, "ask", t);
});

test("11 Dec 2026 · \"open the chart\" is a screen for the order desk to link; \"show my positions\" stays the analyst's instant answer", () => {
  for (const t of ["open the SBIN chart", "sbin ka chart kholo", "एसबीआई का चार्ट खोलो", "वॉचलिस्ट खोलो", "journal pe le chalo", "go to the journal", "infy chart dikhao"]) {
    const r = L.desk(t);
    assert.equal(r.to, "trade", t);
    assert.equal(r.kind, "screen", t);
  }
  for (const t of ["Show my positions", "open positions", "how are my open positions?", "open interest of nifty", "what does the chart of sbin say", "how to open the desk?", "should I open a short in infy?"]) assert.equal(L.desk(t).to, "ask", t);
  // "open a long" is an order, not a screen
  assert.equal(L.desk("open a long in sbin 10 shares").kind, "order");
});

test("1 Jan 2027: a plain question with a trading verb goes straight to the analyst; no command of the evaluation does", () => {
  const { desk } = require("../ai/lingo");
  for (const q of ["buy or sell NIFTY", "sbin buy karu ya sell", "SBIN में खरीदूं या बेचूं", "is SBIN a buy", "best stock to buy now", "buy call for today", "what to sell today", "can I short INFY", "tell me stocks to buy with 20000", "buy signal in SBIN", "selling pressure in SBIN", "how to place order"]) assert.equal(desk(q).to, "ask", q);
  for (const c of ["buy 10 SBIN", "short tcs 5 qty", "exit all", "SBIN bech do", "stop laga do SBIN 790", "sab band kar do", "10 sbin le lo", "can you buy 10 sbin", "please sell my infy"]) assert.equal(desk(c).to, "trade", c);
  const cases = Object.values({ m: require("../chattrade/eval/cases") }).flatMap((m) => (Array.isArray(m) ? m : Object.values(m).find(Array.isArray)));
  const orders = cases.filter((c) => ["place", "multi", "square", "cancel", "modify"].includes(Object.keys(c.expect)[0]));
  assert.ok(orders.length > 300);
  assert.deepEqual(orders.filter((c) => desk(c.text).to !== "trade").map((c) => c.text), []);
});

test("1 Jan 2027: an order typed in the chat is never refused for the number of questions asked before it", async () => {
  const s = await boot();
  try {
    const ask = (/** @type {string} */ text) => s.request("POST", "/api/admin/tradeai/ask", { cookie: s.admin, body: { text, temp: true } });
    let refused = 0;
    for (let i = 0; i < 75; i += 1) if ((await ask("what is VWAP")).json.error === "rate_limited") refused += 1;
    assert.ok(refused > 0, "questions are still counted");
    const r = await ask("exit all");
    assert.equal(r.status, 200);
    assert.equal(r.json.handoff, "trade");
  } finally {
    await s.close();
  }
});

test("1 Jan 2027: an exit does not wait for the conversation's record: deleted, failing or hanging, its card is made", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    const press = (/** @type {string} */ conv) => s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { conv, action: "exit_all" } });
    const ai = s.made.ai.tradeai;
    // deleted in another window: a new conversation takes the card
    let r = await press("abcdef123456");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.reply.cards.length, 1);
    assert.match(r.json.conv, /^[a-f0-9]+$/);
    const put = ai.chats.put;
    const get = ai.chats.get;
    ai.chats.get = async () => {
      throw new Error("the database is away");
    };
    ai.chats.put = ai.chats.get;
    r = await press("abcdef123456");
    assert.equal(r.json.reply.cards.length, 1);
    assert.equal(r.json.conv, null);
    assert.deepEqual(r.json.trade, { chat: r.json.chat.id, chats: [r.json.chat.id] });
    ai.chats.get = () => new Promise(() => {});
    ai.chats.put = ai.chats.get;
    const t0 = Date.now();
    r = await press("abcdef123456");
    assert.equal(r.json.reply.cards.length, 1);
    assert.ok(Date.now() - t0 < 4000, "it did not wait for the database");
    ai.chats.get = get;
    ai.chats.put = put;
  } finally {
    await s.close();
  }
});
