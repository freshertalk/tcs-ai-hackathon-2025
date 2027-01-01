"use strict";
// 1 Jan 2027, a second look at the day's TradeAI work (docs/architecture/66 and 67): what leaves the server, amounts in the answer, and
// what the words alone may decide. Made-up figures only.
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../ai/private");
const R = require("../ai/route");
const L = require("../ai/lingo");
const { makeTraderFile } = require("../trader-file");

const plain = (/** @type {string} */ s) => s.replace(/\u2060/g, "");

test("units become rupees with the right sign: a list's dash is no minus, both ends of a range are converted, a price is left alone", () => {
  const unit = { per: 12.34, as: "u" };
  for (const [said, seen] of [
    ["- 1,234u average win", "- ₹15,228 average win"],
    ["Best hour: 10 AM - 250u made", "Best hour: 10 AM - ₹3,085 made"],
    ["3 to 5u", "₹37 to ₹62"],
    ["100-200u", "₹1,234-₹2,468"],
    ["100u - 200u a day", "₹1,234 - ₹2,468 a day"],
    ["between -100u and +200u", "between −₹1,234 and +₹2,468"],
    ["**1,234**u net", "**₹15,228** net"],
    ["| Mon | -50u |", "| Mon | −₹617 |"],
    ["below 800, u should exit; at ₹800 u can book", "below 800, u should exit; at ₹800 u can book"],
  ]) assert.equal(plain(P.inRupees(said, unit)), seen);
});

test("the conversation sent to a model says what a table of the account was about, and no amount of it", () => {
  const table = (/** @type {string} */ intent, /** @type {string} */ text) => P.saidBefore({ role: "assistant", text, reply: { meta: { engineOnly: true, intent } } });
  const pos = table("positions", "| Stock | Side | Qty |\n| **INFY** | long | 37 | ₹1,500.00 |\n| SBIN | short | 12 |\n**Daily goal:** today +₹900 of the ₹16,290 target, daily stop ₹8,145");
  assert.match(pos, /open positions: INFY long, SBIN short/);
  for (const t of [pos, table("funds", "Free margin ₹54,322"), table("orders", "| TCS | BUY | 64 |"), table("size", "1% of ₹54,322, your available margin")]) assert.doesNotMatch(t, /\d/);
  // a market answer keeps its prices
  assert.match(table("quote", "SBIN ₹803.20, up 0.4%"), /803\.20/);
  // a follow-up that was pressed carries the amount the desk wrote in it: it goes out without it
  const chip = P.inRupees("Why did I lose 180u on INFY?", { per: 20, as: "u" });
  assert.match(plain(chip), /₹3,600/);
  assert.equal(P.unpriced(chip), "Why did I lose an amount on INFY?");
  assert.equal(P.saidBefore({ role: "user", text: chip }), "Why did I lose an amount on INFY?");
});

test("the guards' reasons go out as shares of capital, and the trader's own words without addresses or numbers in any script", async () => {
  const why = "Today's loss (₹15,321) reached your limit for one day: ₹14,864, 2% of ₹7,43,210.";
  for (const funds of [{ available: 700000, used: 43210 }, undefined]) {
    const out = JSON.stringify(P.outsideView({ ...(funds ? { funds } : {}), guards: { lossShield: { on: true, why } } }));
    assert.doesNotMatch(out, /₹|15,321|7,43,210/);
  }
  assert.equal(P.ownWords("tip from a.b@example.test, lost १२०० on AB1234"), "tip from … lost … on …");
  const trip = { symbol: "SBIN", side: "long", qty: 10, entryAt: 1, exitAt: 2, entryAvg: 100, exitAvg: 101, net: 10, charges: 1, holdMin: 1, tags: { note: "ask x@example.test", mistakes: ["sold 250 early"] } };
  /** @type {any[]} */ const asked = [];
  const file = makeTraderFile({ trading: /** @type {any} */ ({ journal: { trips: (/** @type {any} */ a) => (asked.push(a), [trip]) } }) });
  assert.doesNotMatch(JSON.stringify(file.trades({}).trades), /example|250/);
  // two dates in the wrong order are still a period; words instead of a date are said to have given none
  file.trades({ query: "2026-12-09 to 2026-12-07" });
  assert.ok(asked[1].from < asked[1].to);
  assert.match(String(file.trades({ query: "last week" }).note), /No date/);
});

test("the words alone decide only what they wholly say", () => {
  const plainly = (/** @type {string} */ q, /** @type {string} */ intent, /** @type {string[]} */ symbols) => R.plainly(q, intent, symbols, L.nameOf);
  assert.equal(plainly("hdfc bank price", "quote", ["HDFCBANK"]), true);
  assert.equal(plainly("my positions", "positions", []), true);
  for (const [q, intent, symbols] of /** @type {[string, string, string[]][]} */ ([
    ["hdfc ergo price", "quote", ["HDFCBANK"]],
    ["sbi yesterday price", "quote", ["SBIN"]],
    ["price of SBIN and INFY", "quote", ["SBIN", "INFY"]],
    ["INFY profit today", "goal", ["INFY"]],
    ["how much margin for SBIN", "funds", ["SBIN"]],
    ["how many shares do i have", "size", []],
    ["what do i have to do now", "positions", []],
  ])) assert.equal(plainly(q, intent, symbols), false, q);
});

test("an exit never waits to be read, misspelt or with a question behind it; a question about one is still a question", () => {
  for (const t of ["close SBIN", "exit sbin, is it ok?", "i want out", "sbin se niklo", "infy cut karo", "trim sbin to 50", "exit sbin at 805", "sell half sbin and hold the rest", "close everything before 3:15", "cut sbin", "liquidate all", "get rid of sbin", "i want out of sbin", "sqaure off all", "sq off sbin", "sel sbin", "covr infy", "cancle the order", "sbin band karo", "sl to cost", "exit sbin and tell me why it fell", "sell sbin before the news", "why is sbin falling, exit it now"]) assert.equal(L.desk(t).to, "trade", t);
  for (const t of ["should i exit sbin", "close price of sbin", "out of 10 trades how many won", "market band hai kya", "cut losses early", "should i sell sbin, or hold it", "out of sbin and infy which is better", "out of nifty 50 stocks best one", "out of the money options of nifty", "cut in repo rate effect", "close contest between sbin and hdfc", "stop to cost kya hota hai", "out of my trades which was best"]) assert.equal(L.desk(t).to, "ask", t);
});
