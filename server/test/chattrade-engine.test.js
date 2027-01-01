"use strict";
// Chat Trade end to end: the whole server against the MOCK Kite server (chattrade/mockkite.js), the model replaced by a script.
// No network, no real model, no real order (docs/architecture/28-chat-trade.md, section 11).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { boot, placeCall, at } = require("./chattrade-helpers");
const { surely } = require("./helpers/surely");

const settle = async (n = 8) => {
  for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r));
};
const card = (/** @type {{ ct: { cardView: (arg0: any) => any; _cards: { get: (arg0: any) => any; }; }; }} */ s, /** @type {any} */ id) => s.ct.cardView(s.ct._cards.get(id));
const chatOf = (/** @type {{ ct: { _chats: { get: (arg0: any) => any; }; }; chatId: any; }} */ s) => s.ct._chats.get(s.chatId);
const serverLines = (/** @type {any} */ s) => chatOf(s).messages.filter((/** @type {{ role: string; }} */ m) => m.role === "server").map((/** @type {{ text: any; }} */ m) => m.text);
const toolResults = (/** @type {{ script: { seen: any[]; }; }} */ s) => s.script.seen.flatMap((/** @type {{ transcript: any[]; }} */ x) => x.transcript.filter((/** @type {{ role: string; }} */ e) => e.role === "tool").flatMap((/** @type {{ results: any; }} */ e) => e.results));
const CT_TAG = /^CT[0-9A-F]{8}$/;

/**
 * A card from one scripted place_order.
 * @param {{ say: (arg0: string, arg1: { calls: { name: string; input: { symbol: string; side: string; purpose: string; quantity_mode: string; quantity_value: number; order_type: string; price: null; trigger_price: null; iceberg_legs: null; stop_loss_trigger: null; inferred_fields: never[]; }; }[]; }) => any; }} s
 */
async function cardFor(s, o = {}, text = "buy") {
  const r = await s.say(text, { calls: [placeCall(o)] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.reply.cards.length, 1, `expected a card, got ${JSON.stringify(r.json.reply).slice(0, 400)}`);
  return r.json.reply.cards[0];
}

/**
 * A scripted message that the server refuses: the "model" then answers in words.
 * @param {{name: string;input: {symbol: string;side: string;purpose: string;quantity_mode: string;quantity_value: number;order_type: string;price: null;trigger_price: null;iceberg_legs: null;stop_loss_trigger: null;inferred_fields: never[];} | {symbol: string;side: string;purpose: string;quantity_mode: string;quantity_value: number;order_type: string;price: null;trigger_price: null;iceberg_legs: null;stop_loss_trigger: null;inferred_fields: never[];} | {product: string;exchange?: undefined;validity?: undefined;symbol: string;side: string;purpose: string;quantity_mode: string;quantity_value: number;order_type: string;price: null;trigger_price: null;iceberg_legs: null;stop_loss_trigger: null;inferred_fields: never[];} | {exchange: string;product?: undefined;validity?: undefined;symbol: string;side: string;purpose: string;quantity_mode: string;quantity_value: number;order_type: string;price: null;trigger_price: null;iceberg_legs: null;stop_loss_trigger: null;inferred_fields: never[];} | {validity: string;product?: undefined;exchange?: undefined;symbol: string;side: string;purpose: string;quantity_mode: string;quantity_value: number;order_type: string;price: null;trigger_price: null;iceberg_legs: null;stop_loss_trigger: null;inferred_fields: never[];} | {order_id: any;new_price: null;new_trigger_price: number;new_quantity: null;new_order_type: null;};}} call
 * @param {any} s
 */
async function refused(s, call, text = "x") {
  const r = await s.say(text, { calls: [call] }, { text: "I could not prepare that." });
  assert.equal(r.status, 200);
  assert.equal(r.json.reply.cards.length, 0, "no card");
  return toolResults(s).filter((/** @type {{ isError: any; }} */ x) => x.isError).pop();
}

/* ------------------------------------------------------------------ paper (Trading OFF) */

test("Trading OFF: the same flow, every word SIMULATED, nothing reaches Zerodha", async () => {
  const s = await boot();
  try {
    const st = await s.request("GET", `${s.CT}/status`, { cookie: s.admin });
    assert.equal(st.status, 200);
    assert.equal(st.json.mode, "paper");
    assert.equal(st.json.simulated, true);
    const c = await cardFor(s, {}, "buy 100 sbin at market");
    assert.equal(c.simulated, true);
    assert.equal(c.exchange, "NSE");
    assert.equal(c.product, "MIS");
    assert.match(c.confirmText, /SIMULATED/);
    assert.equal(c.confirm, "full", "₹80,000 is above the fast-confirm line");
    const no = await s.confirm(c.id, false);
    assert.equal(no.status, 400, "a full confirmation needs the tick");
    const ok = await s.confirm(c.id, true);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.card.legs[0].status, "COMPLETE");
    assert.match(ok.json.card.legs[0].orderId, /^P\d+$/);
    assert.equal(s.placed().length, 0, "nothing was sent to the broker");
    assert.ok(serverLines(s).every((/** @type {string} */ t) => t.startsWith("SIMULATED")), serverLines(s).join(" | "));
    const pos = await s.ct.paper.positions();
    assert.equal(surely(pos.find((/** @type {{ symbol: string; }} */ p) => p.symbol === "SBIN")).quantity, 100);
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------------------------ live (Trading ON, the mock) */

test("Trading ON: the order goes to Zerodha as NSE, MIS, with the card's tag; status streams back", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 }, "buy 10 infy");
    assert.equal(c.simulated, false);
    assert.equal(c.confirm, "fast", "₹15,000 with nothing unusual is a one-press card");
    assert.match(c.tag, CT_TAG);
    assert.ok(c.checks.some((/** @type {{ name: string; ok: any; }} */ x) => x.name === "Margin" && x.ok));
    const ok = await s.confirm(c.id);
    assert.equal(ok.status, 200);
    const sent = s.placed();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].path, "/orders/regular");
    assert.equal(sent[0].form.exchange, "NSE");
    assert.equal(sent[0].form.product, "MIS");
    assert.equal(sent[0].form.tradingsymbol, "INFY");
    assert.equal(sent[0].form.transaction_type, "BUY");
    assert.equal(sent[0].form.quantity, "10");
    assert.equal(sent[0].form.tag, c.tag);
    assert.equal(ok.json.card.legs[0].status, "COMPLETE");
    assert.ok(serverLines(s).some((/** @type {string} */ t) => /filled at ₹1,500/.test(t)));
    assert.ok(serverLines(s).every((/** @type {string} */ t) => !/SIMULATED/.test(t)));
  } finally {
    await s.close();
  }
});

test("a double press, sequential or at the same moment, sends one order", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    const [a, b] = await Promise.all([s.confirm(c.id), s.confirm(c.id)]);
    for (const r of [a, b]) assert.ok(r.status === 200 || r.status === 409, String(r.status));
    assert.equal(s.placed().length, 1);
    // two presses inside the engine at the very same moment: the second finds the card busy
    const c2 = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    const both = await Promise.allSettled([s.ct.confirm(c2.id, {}, surely(s.ct._cards.get(c2.id)).by), s.ct.confirm(c2.id, {}, surely(s.ct._cards.get(c2.id)).by)]);
    assert.equal(both.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(surely(both.find((x) => x.status === "rejected")).reason.code, "not_waiting");
    assert.equal(s.placed().length, 2);
    const again = await s.confirm(c.id);
    assert.equal(again.status, 200);
    assert.equal(again.json.repeated, true);
    assert.equal(s.placed().length, 2, "a later press of a sent card sends nothing");
  } finally {
    await s.close();
  }
});

test("SELL with no open long is a NEW SHORT SELL: labelled, danger flag, full confirmation", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { side: "SELL", purpose: "close_or_reduce", quantity_value: 10 }, "sell 10 sbin");
    assert.equal(c.short, true);
    assert.equal(c.legs[0].role, "short");
    assert.match(c.title, /SHORT SELL/);
    assert.ok(c.flags.some((/** @type {{ level: string; }} */ f) => f.level === "danger"));
    assert.equal(c.confirm, "full");
    assert.ok(c.confirmWhy.some((/** @type {string} */ w) => /SHORT/.test(w)));
    assert.equal((await s.confirm(c.id, false)).status, 400);
    assert.equal(s.placed().length, 0);
    assert.equal((await s.confirm(c.id, true)).status, 200);
    assert.equal(s.placed()[0].form.transaction_type, "SELL");
    assert.equal(s.sim.position("SBIN").quantity, -10);
  } finally {
    await s.close();
  }
});

test("SELL with an open long exits it; selling more than held becomes the server's own question", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    const r = await s.say("sell 20 sbin", { calls: [placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 20 })] });
    assert.equal(r.json.reply.cards.length, 0);
    assert.equal(r.json.reply.question.from, "server");
    assert.match(r.json.reply.question.text, /only 10 shares/);
    const c = await cardFor(s, { side: "SELL", purpose: "close_or_reduce", quantity_value: 10 }, "sell all 10");
    assert.equal(c.legs[0].role, "exit_long");
    assert.equal(c.short, false);
    assert.equal(c.kind, "exit");
    assert.equal((await s.confirm(c.id, c.confirm === "full")).status, 200);
    assert.equal(s.sim.position("SBIN").quantity, 0);
  } finally {
    await s.close();
  }
});

test("an exit that, with exits already waiting, would sell more than is held is refused", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 8, type: "LIMIT", price: 870 });
    assert.equal(s.sim.live("SBIN").length, 1, "the exit waits");
    const err = await refused(s, placeCall({ side: "SELL", purpose: "close_or_reduce", quantity_value: 5, order_type: "LIMIT", price: 860 }));
    assert.match(err.content, /over_exit/);
    assert.equal(s.placed().length, 0);
    // 1 Jan 2027: at the market the exit takes the place of a target the price is not at, and is not refused
    const c = await cardFor(s, { side: "SELL", purpose: "close_or_reduce", quantity_value: 10 });
    assert.ok(c.notes.some((/** @type {string} */ n) => /give way to this exit/.test(n)));
    await s.confirm(c.id, true);
    await settle();
    assert.equal(s.sim.position("SBIN").quantity, 0);
    assert.equal(s.sim.live("SBIN").length, 0, "the target went with it: nothing is left to open a short");
  } finally {
    await s.close();
  }
});

test("not enough margin: refused before any card; the margin calculator down falls back to an estimate", async () => {
  const s = await boot({ funds: 50000 });
  try {
    await s.switchOn();
    // (this test is about margin: the Loss Shield is measured against a capital that leaves these sizes alone)
    await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 5000000 } });
    const err = await refused(s, placeCall({ quantity_value: 400 })); // ₹3,20,000 at 5x = ₹64,000 of ₹50,000
    assert.match(err.content, /margin/i);
    s.sim.marginsDown = true;
    const c = await cardFor(s, { quantity_value: 50 });
    assert.match(c.margin.source, /estimate/);
    assert.equal(c.margin.needed, 8000);
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("Zerodha's own rejections come back into the chat: insufficient funds, MIS not allowed (RMS)", async () => {
  const s = await boot({ funds: 100000 });
  try {
    await s.switchOn();
    // (this test is about Zerodha's own rejections: the Loss Shield is measured against a capital that leaves these sizes alone)
    await s.request("PUT", "/api/admin/trading/shield", { cookie: s.admin, body: { capital: 5000000 } });
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 500 }); // ₹4,00,000 at 5x: ₹80,000 of the ₹1,00,000 in use
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 100 }); // ₹30,000 more: the account says ₹1,00,000 free
    const ok = await s.confirm(c.id, true);
    assert.equal(ok.status, 200);
    const leg = card(s, c.id).legs[0];
    assert.equal(leg.status, "REJECTED");
    assert.match(leg.message, /Insufficient funds/);
    assert.ok(serverLines(s).some((/** @type {string} */ t) => /rejected by Zerodha: Insufficient funds/.test(t)));
    // the intraday list read this morning still has TATASTEEL; Zerodha's risk system no longer does
    s.sim.mis.delete("TATASTEEL");
    const c2 = await cardFor(s, { symbol: "TATASTEEL", quantity_value: 20 });
    await s.confirm(c2.id, c2.confirm === "full");
    assert.match(card(s, c2.id).legs[0].message, /MIS is not allowed/);
  } finally {
    await s.close();
  }
});

test("a stock off Zerodha's intraday list never gets a card for a new position", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const err = await refused(s, placeCall({ symbol: "ILLIQ", quantity_value: 10 }));
    assert.match(err.content, /intraday|MIS/i);
    const nope = await refused(s, placeCall({ symbol: "SBINN", quantity_value: 10 }));
    assert.match(nope.content, /SBIN/, "the nearest stock is offered");
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("partial fills: the card follows the stream, fill by fill", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.liquidity.set("NSE:SBIN", 30);
    const c = await cardFor(s, { quantity_value: 100 });
    await s.confirm(c.id, true);
    let leg = card(s, c.id).legs[0];
    assert.equal(leg.status, "OPEN");
    assert.equal(leg.filled, 30);
    s.sim.price("NSE", "SBIN", 800.05);
    await settle();
    leg = card(s, c.id).legs[0];
    assert.equal(leg.filled, 60, "the websocket update reached the card");
    s.sim.price("NSE", "SBIN", 800.1);
    s.sim.price("NSE", "SBIN", 800.15);
    await settle();
    leg = card(s, c.id).legs[0];
    assert.equal(leg.status, "COMPLETE");
    assert.equal(leg.filled, 100);
    assert.equal(s.placed().length, 1);
  } finally {
    await s.close();
  }
});

test("the Kite session expiring between the card and the press: nothing sent, the card says why", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    s.sim.expireToken();
    const r = await s.confirm(c.id);
    assert.equal(r.status, 200);
    assert.ok(r.json.refused);
    assert.equal(card(s, c.id).status, "failed");
    assert.equal(s.placed().length, 0);
    assert.ok(serverLines(s).some((/** @type {string} */ t) => /^Not sent:/.test(t)));
  } finally {
    await s.close();
  }
});

test("the network drops after Zerodha took the order: found again by its tag, never sent twice", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    s.sim.fail({ method: "POST", path: /^\/orders\//, after: true, thrown: true, message: "socket hang up" });
    const r = await s.confirm(c.id);
    assert.equal(r.status, 200);
    const leg = card(s, c.id).legs[0];
    assert.equal(leg.ok, true);
    assert.match(leg.note, /found in the order book by its tag/);
    assert.equal(s.sim.orders.filter((/** @type {{ tag: any; }} */ o) => o.tag === c.tag).length, 1);
    assert.equal(leg.orderId, s.sim.orders.find((/** @type {{ tag: any; }} */ o) => o.tag === c.tag).order_id);
  } finally {
    await s.close();
  }
});

test("a network failure before Zerodha took it: the leg fails and says the outcome must be checked", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    s.sim.fail({ method: "POST", path: /^\/orders\//, thrown: true, message: "ECONNRESET" });
    await s.confirm(c.id);
    const k = card(s, c.id);
    assert.equal(k.status, "failed");
    assert.match(k.legs[0].error, /not certain/);
    assert.equal(s.sim.orders.length, 0);
  } finally {
    await s.close();
  }
});

test("a card lasts a minute; a moved price or a flipped switch gives no order", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c1 = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    s.later(61000);
    const late = await s.confirm(c1.id);
    assert.equal(late.status, 410);
    assert.equal(card(s, c1.id).status, "expired");

    const c2 = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    s.sim.price("NSE", "INFY", 1520); // +1.3%
    s.later(5000); // past the quote cache
    const moved = await s.confirm(c2.id);
    assert.equal(moved.status, 200);
    assert.ok(moved.json.replaced, "a new card instead of an order");
    assert.equal(moved.json.replaced.confirm, "full");
    assert.equal(card(s, c2.id).status, "replaced");

    const c3 = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    await s.switchOff();
    const flipped = await s.confirm(c3.id);
    assert.equal(flipped.status, 409);
    assert.equal(flipped.json.error, "mode_changed");
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("the kill switch closes everything (the Guardian's orders too), locks entries, leaves exits open", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    await cardFor(s, { symbol: "INFY", quantity_value: 10 }); // a chat exists for the kill message
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "TATASTEEL", side: "BUY", quantity: 50 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 5, type: "LIMIT", price: 1450 });
    s.sim._place("regular", { exchange: "NSE", tradingsymbol: "SBIN", transaction_type: "SELL", order_type: "SL-M", product: "MIS", quantity: "20", trigger_price: "780", validity: "DAY", tag: "RGABC1234" });
    const bad = await s.request("POST", `${s.CT}/kill`, { cookie: s.admin, body: {} });
    assert.equal(bad.status, 400, "the kill switch needs its confirmation word");
    const k = await s.request("POST", `${s.CT}/kill`, { cookie: s.admin, body: { confirm: "KILL" } });
    assert.equal(k.status, 200, JSON.stringify(k.json));
    assert.equal(s.sim.live().length, 0, "no order left waiting");
    assert.equal(s.sim.position("SBIN").quantity, 0);
    assert.equal(s.sim.position("TATASTEEL").quantity, 0);
    assert.ok(k.json.locked);
    assert.match(k.json.text, /locked/);
    // entries locked, exits still allowed
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 5 });
    const err = await refused(s, placeCall({ symbol: "INFY", quantity_value: 1 }));
    assert.match(err.content, /locked/);
    const exit = await cardFor(s, { side: "SELL", purpose: "close_or_reduce", quantity_value: 5 });
    assert.equal(exit.kind, "exit");
    const st = await s.request("GET", `${s.CT}/status`, { cookie: s.admin });
    assert.ok(st.json.locked);
    const un = await s.request("POST", `${s.CT}/unlock`, { cookie: s.admin, body: { confirm: "UNLOCK" } });
    assert.equal(un.status, 200);
    assert.equal(un.json.locked, null);
  } finally {
    await s.close();
  }
});

test("end of day: a warning at 3:15, our square-off at 3:20 (waiting orders cancelled first), once", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    await s.switchOn();
    await cardFor(s, { symbol: "INFY", quantity_value: 10 }); // a chat to write in
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "TATASTEEL", side: "SELL", quantity: 40 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 5, type: "LIMIT", price: 1450 });
    s.clock.t = at("15:14");
    assert.equal(await s.ct.eodTick(), null);
    s.clock.t = at("15:15");
    assert.equal(await s.ct.eodTick(), "warned");
    assert.ok(serverLines(s).some((/** @type {string} */ t) => /End of day: open intraday positions SBIN long 20, TATASTEEL short 40/.test(t)));
    assert.equal(await s.ct.eodTick(), null, "warned once");
    s.clock.t = at("15:20");
    assert.equal(await s.ct.eodTick(), "squared");
    assert.equal(s.sim.position("SBIN").quantity, 0);
    assert.equal(s.sim.position("TATASTEEL").quantity, 0);
    assert.equal(s.sim.live().length, 0);
    assert.equal(await s.ct.eodTick(), null, "squared off once");
    assert.ok(s.audit("eod_square_off").length === 1);
  } finally {
    await s.close();
  }
});

test("end of day: skipped today, switched off, or the Guardian Live: nothing is closed here", async () => {
  for (const how of ["skip", "off", "guardian"]) {
    const s = await boot({ clockAt: at("14:00") });
    try {
      await s.switchOn();
      s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
      if (how === "skip") assert.equal((await s.request("POST", `${s.CT}/eod/skip`, { cookie: s.admin, body: {} })).status, 200);
      if (how === "off") assert.equal((await s.request("PUT", `${s.CT}/settings`, { cookie: s.admin, body: { autoSquareOff: false } })).status, 200);
      if (how === "guardian") s.ct._rgMode = () => "live";
      s.clock.t = at("15:20");
      await s.ct.eodTick();
      assert.equal(s.sim.position("SBIN").quantity, 20, how);
      assert.equal(s.sim.sent("place").length, 0, how);
    } finally {
      await s.close();
    }
  }
});

test("end of day in paper mode closes the simulated positions only", async () => {
  const s = await boot({ clockAt: at("14:00") });
  try {
    const c = await cardFor(s, { quantity_value: 20 });
    await s.confirm(c.id, c.confirm === "full");
    s.clock.t = at("15:20");
    assert.equal(await s.ct.eodTick(), "squared");
    const pos = await s.ct.paper.positions();
    assert.equal(surely(pos.find((/** @type {{ symbol: string; }} */ p) => p.symbol === "SBIN")).quantity, 0);
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("the clock: no new position before 9:15 or after the cut-off; exits until the square-off", async () => {
  const early = await boot({ clockAt: at("09:05") });
  try {
    await early.switchOn();
    const err = await refused(early, placeCall({ symbol: "INFY", quantity_value: 1 }));
    assert.match(err.content, /market_closed/);
  } finally {
    await early.close();
  }
  const late = await boot({ clockAt: at("11:00") });
  try {
    await late.switchOn();
    late.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 10 });
    late.clock.t = at("15:12");
    const err = await refused(late, placeCall({ symbol: "INFY", quantity_value: 1 }));
    assert.match(err.content, /market_closed/);
    const exit = await cardFor(late, { side: "SELL", purpose: "close_or_reduce", quantity_value: 10 });
    assert.equal(exit.kind, "exit");
  } finally {
    await late.close();
  }
});

test("Exit all and Cancel all need no sentence and no model: a press makes the checked card, and nothing is sent before Confirm", async () => {
  const s = await boot();
  const press = (/** @type {string} */ action, body = {}) => s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { chatId: s.chatId || "", action, ...body } });
  try {
    await s.switchOn();
    // nothing open: said in words, no card
    const none = await press("exit_all");
    assert.equal(none.status, 200);
    assert.equal(none.json.reply.cards.length, 0);
    assert.match(none.json.reply.text, /no open/i);
    const c = await cardFor(s, { symbol: "SBIN", quantity_value: 10 });
    await s.confirm(c.id, true);
    s.later();
    // no key at all, and a model turn still running in the same chat
    s.ct._toolClient = () => {
      throw new Error("Chat trading needs an Anthropic (Claude) or OpenAI API key.");
    };
    s.ct._busy.add(s.chatId);
    const before = s.placed().length;
    const r = await press("exit_all");
    s.ct._busy.delete(s.chatId);
    assert.equal(r.status, 200);
    const card = r.json.reply.cards[0];
    assert.equal(card.kind, "square_off");
    assert.deepEqual([card.legs[0].symbol, card.legs[0].side, card.legs[0].quantity], ["SBIN", "SELL", 10]);
    assert.equal(s.placed().length, before, "a card is not an order");
    const done = await s.confirm(card.id, true);
    assert.equal(done.status, 200);
    assert.equal(s.placed().length, before + 1);
    // the words of a button are the server's own; a button that does not exist is refused, and so is a name of Object's own
    assert.equal((await press("cancel_all", { text: "buy 500 sbin" })).json.chat.messages.filter((/** @type {{ role: string; }} */ m) => m.role === "owner").pop().text, "Cancel all my waiting orders");
    for (const bad of ["buy_all", "constructor", "__proto__"]) assert.equal((await press(bad)).status, 400);
    assert.equal(s.placed().length, before + 1);
    assert.equal(s.audit("button").length, 3);
  } finally {
    await s.close();
  }
});

test("the model down: chat ordering says so, points to the manual panel, prepares nothing, forgets the message", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    const before = chatOf(s).transcript.length;
    const r = await s.say("buy 10 sbin", { error: Object.assign(new Error("overloaded"), { code: "overloaded" }) });
    assert.equal(r.status, 200);
    assert.equal(r.json.reply.role, "server");
    assert.equal(r.json.reply.link, "/vdesk/trading");
    assert.match(r.json.reply.text, /never guesses/);
    assert.equal(chatOf(s).transcript.length, before, "the failed message is not in the model's transcript");
    await s.say("again", { error: new Error("overloaded") });
    const st = await s.request("GET", `${s.CT}/status`, { cookie: s.admin });
    assert.equal(st.json.model.down, true);
    // no key at all
    s.ct._toolClient = () => {
      throw new Error("Chat trading needs an Anthropic (Claude) or OpenAI API key.");
    };
    const r2 = await s.say("buy 10 sbin");
    assert.equal(r2.json.reply.error, "model_unavailable");
    assert.equal(r2.json.reply.link, "/vdesk/trading");
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("a call outside the schema (exchange, product, delivery) does nothing", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    for (const extra of [{ product: "CNC" }, { exchange: "BSE" }, { validity: "AMO" }]) {
      const err = await refused(s, { name: "place_order", input: { ...placeCall().input, ...extra } });
      assert.match(err.content, /does not fit the tool's schema/);
    }
    const missing = { ...placeCall().input };
    delete /** @type {Partial<typeof missing>} */ (missing).inferred_fields;
    const err = await refused(s, { name: "place_order", input: missing });
    assert.match(err.content, /inferred_fields: is missing/);
    assert.equal(s.ct._cards.size, 0);
    assert.equal(s.placed().length, 0);
  } finally {
    await s.close();
  }
});

test("modify and cancel: a pending chat order changed, then cancelled; the Guardian's orders are left alone", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { order_type: "LIMIT", price: 780, quantity_value: 10 });
    await s.confirm(c.id, c.confirm === "full");
    const id = card(s, c.id).legs[0].orderId;
    assert.equal(s.sim.order(id).status, "OPEN");
    const m = await s.say("move my sbin buy to 785", { calls: [{ name: "modify_order", input: { order_id: id, new_price: 785, new_trigger_price: null, new_quantity: null, new_order_type: null } }] });
    const mc = m.json.reply.cards[0];
    assert.match(mc.title, /CHANGE/);
    await s.confirm(mc.id, mc.confirm === "full");
    assert.equal(s.sim.order(id).price, 785);
    assert.equal(s.sim.sent("modify")[0].form.price, "785");
    s.sim._place("regular", { exchange: "NSE", tradingsymbol: "TATASTEEL", transaction_type: "SELL", order_type: "SL-M", product: "MIS", quantity: "10", trigger_price: "140", validity: "DAY", tag: "RGABC1234" });
    const x = await s.say("cancel all pending", { calls: [{ name: "cancel_orders", input: { scope: "all_pending", order_id: null, symbol: null } }] });
    const xc = x.json.reply.cards[0];
    assert.equal(xc.legs.length, 1);
    assert.equal(xc.legs[0].orderId, id);
    assert.ok(xc.flags.some((/** @type {{ text: string; }} */ f) => /Risk Guardian left alone/.test(f.text)));
    await s.confirm(xc.id, xc.confirm === "full");
    assert.equal(s.sim.order(id).status, "CANCELLED");
    assert.equal(s.sim.live("TATASTEEL").length, 1, "the Guardian's stop is still there");
    // an RG order cannot be changed from chat
    const rgId = s.sim.live("TATASTEEL")[0].order_id;
    const err = await refused(s, { name: "modify_order", input: { order_id: rgId, new_price: null, new_trigger_price: 138, new_quantity: null, new_order_type: null } });
    assert.match(err.content, /guardian_order/);
  } finally {
    await s.close();
  }
});

test("square off one stock cancels its own waiting orders first, then exits", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "SBIN", side: "SELL", quantity: 20, type: "SL-M", trigger: 790 });
    const r = await s.say("close my sbin", { calls: [{ name: "square_off", input: { scope: "symbol", symbol: "SBIN", percent: null, order_type: null, price: null } }] });
    const c = r.json.reply.cards[0];
    assert.deepEqual(c.legs.map((/** @type {{ action: any; }} */ l) => l.action), ["cancel", "exit"]);
    assert.equal(c.confirm, "full");
    await s.confirm(c.id, true);
    assert.equal(s.sim.position("SBIN").quantity, 0);
    assert.equal(s.sim.live("SBIN").length, 0, "no stop left to open a reverse position");
  } finally {
    await s.close();
  }
});

test("an iceberg order goes to /orders/iceberg; the desk's own pages cannot send one", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { order_type: "LIMIT", price: 799, quantity_value: 200, iceberg_legs: 4 });
    assert.equal(c.legs[0].variety, "iceberg");
    assert.equal(c.confirm, "full");
    await s.confirm(c.id, true);
    const sent = s.placed();
    assert.equal(sent[0].path, "/orders/iceberg");
    assert.equal(sent[0].form.iceberg_legs, "4");
    assert.equal(sent[0].form.iceberg_quantity, "50");
    assert.equal(sent[0].form.product, "MIS");
    await assert.rejects(() => s.made.trading.place({ exchange: "NSE", symbol: "SBIN", side: "BUY", product: "MIS", type: "LIMIT", price: 799, quantity: 200, variety: "iceberg", icebergLegs: 4, confirm: true, clientRef: "desk-iceberg-1" }, "x"), /variety must be regular or amo/);
  } finally {
    await s.close();
  }
});

test("a stop given with the entry is placed (SL-M) for the filled quantity after the fill", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { quantity_value: 10, stop_loss_trigger: 790 }, "buy 10 sbin sl 790");
    assert.equal(c.legs[0].stop.by, "chat");
    assert.equal(c.confirm, "full");
    await s.confirm(c.id, true);
    await settle(20);
    const leg = card(s, c.id).legs[0];
    assert.ok(leg.stop.orderId, JSON.stringify(leg.stop));
    const stop = s.sim.order(leg.stop.orderId);
    assert.equal(stop.order_type, "SL-M");
    assert.equal(stop.transaction_type, "SELL");
    assert.equal(stop.trigger_price, 790);
    assert.equal(stop.quantity, 10);
    assert.equal(stop.product, "MIS");
    assert.equal(stop.status, "TRIGGER PENDING");
  } finally {
    await s.close();
  }
});

test("Edit on a card: new figures, the same checks, a learning candidate", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    const e = await s.request("POST", `${s.CT}/cards/${c.id}/edit`, { cookie: s.admin, body: { quantity: 12 } });
    assert.equal(e.status, 200, JSON.stringify(e.json));
    assert.equal(e.json.replaced.legs[0].quantity, 12);
    assert.equal(card(s, c.id).status, "edited");
    assert.equal((await s.confirm(c.id)).status, 409, "the old card is gone");
    const l = await s.request("GET", `${s.CT}/learning`, { cookie: s.admin });
    assert.equal(l.json.items.length, 1);
    assert.equal(l.json.items[0].source, "edited");
  } finally {
    await s.close();
  }
});

test("the audit log is chained; a changed line breaks the chain", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const c = await cardFor(s, { symbol: "INFY", quantity_value: 10 });
    await s.confirm(c.id);
    const a = await s.request("GET", `${s.CT}/audit`, { cookie: s.admin });
    assert.equal(a.json.intact, true);
    const kinds = a.json.rows.map((/** @type {{ kind: any; }} */ r) => r.kind);
    for (const k of ["message", "reply", "confirm", "sent", "update"]) assert.ok(kinds.includes(k), k);
    s.made.store.docs.append("chattrade/audit", { at: new Date().toISOString(), seq: 9999, kind: "forged", prev: "x", hash: "y" });
    assert.equal(s.ct.audit().intact, false);
  } finally {
    await s.close();
  }
});

test("only a superadmin reaches chat trading; GETs never start a turn or send", async () => {
  const s = await boot();
  try {
    const other = await s.login("someone.else@example.com");
    const r = await s.request("POST", `${s.CT}/message`, { cookie: other, body: { text: "buy 10 sbin" } });
    assert.ok(r.status === 401 || r.status === 403, String(r.status));
    assert.equal(s.script.seen.length, 0);
    const app = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
    assert.equal(app.split("chatTrade.message(").length - 1, 1, "one route starts a turn");
    assert.equal(app.split("chatTrade.confirm(").length - 1, 1, "one route confirms a card");
    assert.match(app, /app\.post\(`\$\{CT\}\/message`, requireSuper/);
    assert.match(app, /app\.post\(`\$\{CT\}\/cards\/:id\/confirm`, requireSuper/);
    // nothing else in the server calls them
    /**
     * @type {string[]}
     */
    const files = [];
    const walk = (/** @type {any} */ d) => {
      for (const f of fs.readdirSync(d, { withFileTypes: true })) {
        if (f.name === "node_modules" || f.name === "test" || f.name === "data") continue;
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p);
        else if (f.name.endsWith(".js") && p !== path.join(__dirname, "..", "app.js")) files.push(p);
      }
    };
    walk(path.join(__dirname, ".."));
    for (const f of files) {
      const t = fs.readFileSync(f, "utf8");
      assert.ok(!/chatTrade\.(message|confirm)\(/.test(t), f);
    }
  } finally {
    await s.close();
  }
});

test("several orders from one message: each card needs the full confirmation", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const r = await s.say("buy 5 infy and 10 tatasteel", { calls: [placeCall({ symbol: "INFY", quantity_value: 5 }), placeCall({ symbol: "TATASTEEL", quantity_value: 10 })] });
    assert.equal(r.json.reply.cards.length, 2);
    assert.ok(r.json.reply.cards.every((/** @type {{ confirm: string; }} */ c) => c.confirm === "full"));
    assert.ok(r.json.reply.cards.every((/** @type {{ confirmWhy: string | string[]; }} */ c) => c.confirmWhy.includes("one message asked for several orders")));
  } finally {
    await s.close();
  }
});

test("rupees and margin amounts become whole shares, rounded down, and the card shows the sum", async () => {
  const s = await boot();
  try {
    await s.switchOn();
    const a = await cardFor(s, { quantity_mode: "rupees", quantity_value: 50000 });
    assert.equal(a.legs[0].quantity, 62);
    assert.match(a.legs[0].how, /₹50,000 ÷ ₹800 = 62/);
    const b = await cardFor(s, { quantity_mode: "margin_rupees", quantity_value: 20000 });
    assert.equal(b.legs[0].quantity, 125);
    assert.match(b.legs[0].how, /5x/);
  } finally {
    await s.close();
  }
});

/* ------------------------------------------------------------------ the Loss Shield (27 Dec 2026) */

test("the Loss Shield holds for orders typed in the chat: too much at risk is refused before any card; with the stop named it is measured exactly", async () => {
  const s = await boot(); // ₹5,00,000 of margin: at most ₹5,000 on one trade
  try {
    await s.switchOn();
    // 400 SBIN at ₹800 with no stop: measured 2% away = ₹6,400
    const err = await refused(s, placeCall({ quantity_value: 400 }));
    assert.match(err.content, /Loss Shield: no stop is named, so the loss is measured 2% from the price: about ₹6,400.*312 or fewer would fit/);
    assert.equal(s.placed().length, 0);
    // the same 400 with a stop ₹5 away can lose ₹2,000: a card is prepared
    const c = await cardFor(s, { quantity_value: 400, stop_loss_trigger: 795 });
    assert.equal(c.legs[0].quantity, 400);
    assert.equal(s.placed().length, 0, "a card is not an order");
  } finally {
    await s.close();
  }
});
