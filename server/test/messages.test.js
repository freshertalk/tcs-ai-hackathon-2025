"use strict";
// Every message that reaches the phone (1 Jan 2027): the fact first, short, professional, and never a push.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Voice, ACTION, feel, plain, address, firstName } = require("../messages");

const at = (/** @type {string} */ t) => Date.parse(`2027-01-04T${t}+05:30`);
const voice = (t = "10:30:00") => new Voice({ now: () => at(t) });
const surely = (/** @type {any} */ x) => x;
const ex = { symbol: "SBIN", side: "long", qty: 10, entry: 800, price: 808 };

/** One of every kind of message, in every size of result. */
const every = () => {
  const v = voice();
  const pos = { symbol: "SBIN", side: "long", qty: 10, price: 800, product: "MIS" };
  const day = { date: "2027-01-04", profit: 1500, loss: 200, charges: 100, trades: 3, wins: 2, score: 82 };
  const out = [v.opened(pos), v.opened({ ...pos, stop: 795, limit: true }), v.opened({ ...pos, side: "short", added: true, total: 20, avg: 801 }), v.opened({ ...pos, product: "CNC" }), v.reversed(pos)];
  for (const net of [null, 2100, 900, 200, 0, -200, -900, -2100]) for (const by of ["order", "stop"]) out.push(v.closed({ ...ex, net, risk: 1000, by }), v.reduced({ symbol: "SBIN", side: "long", qty: 5, left: 5, price: 810, net }));
  for (const closing of [true, false]) for (const stop of [true, false]) out.push(v.rejected({ symbol: "SBIN", side: "SELL", qty: 10, closing, stop }));
  const stop = { symbol: "SBIN", side: "long", stop: 804, avg: 800, qty: 10 };
  out.push(v.stopPlaced(stop), v.stopMoved({ ...stop, first: true }), v.stopMoved(stop));
  for (const level of ["danger", "warn", "ok", "info"]) out.push(v.note({ level, title: "A title", text: "A text." }));
  for (const room of [2, -1]) out.push(v.nearStop({ symbol: "SBIN", side: "long", last: 797, stop: 795, room }));
  for (const tone of [-0.5, 0, 0.5]) out.push(v.news({ symbols: ["SBIN"], held: true, tone, impact: "high", title: "A headline", source: "A paper" }));
  for (const net of [5000, 0, -5000]) out.push(v.dayReport({ ...day, net }));
  out.push(v.marketNews({ tone: 0, title: "A headline", source: "A paper" }), v.filing({ symbol: "SBIN", held: true, label: "Board meeting", title: "x".repeat(200), text: "y".repeat(300), link: `https://${"z".repeat(300)}` }));
  for (const pct of [0.7, -0.7]) out.push(v.moved({ last: 24000, pct, from: "since 9:30 AM", dayPct: pct, vix: 13 }));
  const row = { symbol: "SBIN", side: "long", qty: 10, avg: 800, last: 808, pnl: 80 };
  out.push(v.brief({ date: "2027-01-04", lines: ["a", "b", "c", "d", "e"] }), v.positions({ rows: [row], day: 80 }), v.positions({ rows: [row, row, row, row, row], day: -80, net: true }));
  return [...out, v.price({ symbol: "SBIN", what: "is at ₹800" }), ...Object.values(ACTION)];
};

test("no message promises, hurries, pushes a trade or tells a loser to win it back", () => {
  for (const m of every()) assert.doesNotMatch(m, /guarantee|sure ?shot|hurry|don't miss|last chance|win (it|them) back|recover|revenge|double|buy now|sell now|must (buy|sell|trade)|will (rise|fall|go up|go down)|risk[- ]free/i, m);
});

test("every message is professional: no greeting, praise, comfort or feeling, and never more than six short lines", () => {
  for (const m of [...every(), ...every().map((x) => address(x, "Asha"))]) {
    assert.doesNotMatch(m, /good (morning|afternoon|evening|night)|jai |shri|ram\b|namaste|dear|congrat|well done|bravo|proud|happy|sorry|worry|hurts?\b|feel|breath|water|rest well|calm|kind\b|luck|wish|thank|please|\byour day\b|your words|[🙏🎉🏆🤝🫂🌅💪❤😊👏]|!/iu, m);
    assert.ok(m.split("\n").length <= 6 && m.split("\n").every((x) => x.length <= 130), m);
  }
});


test("how big a result is: against the first risk, else the capital, else the price's own move", () => {
  assert.equal(feel({ net: 0 }), "flat");
  assert.equal(feel({ net: 2100, risk: 1000 }), "profit-big");
  assert.equal(feel({ net: 900, risk: 1000 }), "profit");
  assert.equal(feel({ net: 300, risk: 1000 }), "profit-small");
  assert.equal(feel({ net: -400, risk: 1200, capital: 100000 }), "loss-small");
  assert.equal(feel({ net: -2100, capital: 100000 }), "loss-big");
  assert.equal(feel({ net: -50, movePct: -2.4 }), "loss-big");
});

test("a closed trade: the result in the first line, the prices in the second, an action only after a large or plain loss or a large gain", () => {
  const t = voice().closed({ ...ex, net: 62, risk: 40, minutes: 47, day: 310, capital: 50000 }).split("\n");
  assert.deepEqual(t, ["🟢 *POSITION CLOSED · SBIN* · *+₹62* (+1.00%)", "Sold 10 at ₹808 · entry ₹800 · held 47 min", "Net of estimated charges · +1.6× the initial risk · day P&L +₹310", "DrishtiAI · 10:30 AM IST"]);
  assert.ok(voice().closed({ ...ex, price: 780, net: -210, risk: 40 }).includes(ACTION["loss-big"]));
  assert.ok(voice().closed({ ...ex, price: 820, net: 210, risk: 40 }).includes(ACTION["profit-big"]));
  assert.match(voice().closed({ ...ex, price: 796, net: -44, risk: 44, by: "stop" }), /^🔴 \*STOP-LOSS EXECUTED · SBIN\* · \*−₹44\*/);
  assert.match(voice().closed({ ...ex, net: 62, by: "stop", risk: 80 }), /^🟢 \*TRAILING STOP EXECUTED/);
  assert.match(voice().closed({ ...ex, side: "short", price: 792, net: 60 }), /\(\+1\.00%\)\nBought back 10 at ₹792/);
  assert.match(voice().closed({ ...ex, entry: null }), /^⚪ \*POSITION CLOSED · SBIN\*\n.*\nThe profit or loss is on the Positions page\./);
});


test("a new position says its risk, says plainly when no stop rests yet, and never counts a stop for more shares than it covers", () => {
  const long = { symbol: "SBIN", side: "long", qty: 10, price: 800, product: "MIS" };
  assert.match(voice().opened({ ...long, stop: 795 }), /^🔵 \*BUY EXECUTED · SBIN\*\n10 shares at ₹800 · Intraday\n🛡 Stop-loss ₹795 · risk about ₹50\n/);
  assert.match(voice().opened({ ...long, stop: 795, cover: 4 }), /Stop-loss ₹795 for 4 of 10 · risk about ₹20/);
  assert.match(voice().opened({ ...long, side: "short" }), /^🔵 \*SHORT SELL EXECUTED · SBIN\*[\s\S]*No stop-loss at Zerodha yet/);
  assert.match(voice().opened({ symbol: "SBIN", side: "long", qty: 5, price: 804, total: 15, avg: 801.33, added: true }), /5 shares at ₹804\nPosition now long 15 at ₹801\.33/);
});


test("the trailing stop: past the entry first, then followed; a short's stop moves down", () => {
  const of = { symbol: "SBIN", side: "long", stop: 804, avg: 800, qty: 10 };
  assert.match(voice().stopMoved({ ...of, first: true }), /^🛡 \*TRAILING STOP RAISED · SBIN\* · ₹804\nLong 10 at ₹800 · about ₹40 secured before charges\nIn a fast market/);
  assert.match(voice().stopMoved({ ...of, side: "short", stop: 796 }), /TRAILING STOP LOWERED · SBIN\* · ₹796/);
  assert.match(voice().stopPlaced({ ...of, stop: 795 }), /^🛡 \*STOP-LOSS PLACED · SBIN\* · ₹795\nLong 10 at ₹800 · risk about ₹50\n/);
  assert.match(voice().stopPlaced({ ...of, stop: 795, cover: 4 }), /risk about ₹20\n⚠️ It covers 4 of 10 shares\./);
});


test("rejections: an entry changed nothing, an exit is urgent, a stop asks for a look", () => {
  assert.match(voice().rejected({ symbol: "SBIN", side: "BUY", qty: 10, why: "Insufficient funds." }), /^⚠️ \*ORDER REJECTED · SBIN\*\nBUY 10 · Insufficient funds\.\nNothing was bought or sold\./);
  assert.match(voice().rejected({ symbol: "SBIN", side: "SELL", qty: 10, closing: true }), /^🛑 \*EXIT ORDER REJECTED[\s\S]*still open/);
  assert.match(voice().rejected({ symbol: "SBIN", side: "SELL", qty: 10, closing: true, stop: true }), /^🛑 \*STOP-LOSS ORDER REJECTED/);
});


test("news: its tone, and a held stock's negative news asks for a look at the stop", () => {
  const n = { symbols: ["SBIN"], held: true, tone: -0.5, impact: "high", title: "A headline", source: "A paper", link: "https://example.com/a" };
  assert.match(voice().news(n), /^📰 \*NEWS · SBIN\* \(open position\) · negative, high impact\nA headline\nA paper · https:\/\/example\.com\/a\nOpen position: check that its stop-loss is in place\./);
  assert.match(voice().news({ ...n, held: false, tone: 0.5 }), /^📰 \*NEWS · SBIN\* · positive/);
});


test("the day report: the figures, and a review after a day of loss", () => {
  const d = { date: "2027-01-04", net: 1200, profit: 1500, loss: 200, charges: 100, trades: 3, wins: 2, score: 82 };
  assert.match(voice().dayReport(d), /^📊 \*DAY REPORT · Mon, 4 Jan\* · \*\+₹1,200\*\n3 trades · 2 profitable\nProfit ₹1,500 · loss ₹200 · charges ₹100\nProcess score 82\nDrishtiAI/);
  assert.ok(voice().dayReport({ ...d, net: -900 }).includes(ACTION["close-bad"]));
  assert.match(voice().dayReport({ ...d, net: 0, trades: 0, score: null }), /\*\nNo trades today\.\nDrishtiAI/);
});


test("Telegram shows no stars; a headline's own stay", () => {
  assert.equal(plain("🟢 *SBIN closed: +₹62* (+1%)\n*a*, 5*3*2 (*b*)"), "🟢 SBIN closed: +₹62 (+1%)\na, 5*3*2 (b)");
  assert.equal(surely(plain)(null), "null");
});


test("a message speaks to the owner by the name on the sign-in record, once, in its first line", () => {
  const t = voice().closed({ ...ex, net: 62 });
  assert.match(address(t, "Asha"), /^🟢 \*Asha, your position is closed · SBIN\* · \*\+₹62\*/);
  assert.equal(address(address(t, "Asha"), "Asha"), address(t, "Asha"));
  assert.equal(address(t, ""), t, "no name known: as it was");
  assert.match(address(voice().note({ level: "danger", title: "SBIN has no stop-loss" }), "Asha"), /^🛑 \*Asha: SBIN has no stop-loss\*/);
  assert.match(address(voice().news({ symbols: ["SBIN"], held: false, tone: 0, impact: "high", title: "A", source: "B" }), "Asha"), /^📰 \*Asha, news on your stocks · SBIN\*/);
  assert.equal(address("₹812", "Asha"), "Asha: ₹812");
  assert.deepEqual(["ASHA K. Rao", "Dr. R. asha", "Asha", "", null, "आशा राव", "<b>", "J."].map(firstName), ["Asha", "Asha", "Asha", "", "", "आशा", "", ""]);
});
