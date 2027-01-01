"use strict";
// Every message that reaches the phone (1 Jan 2027): the fact first, short, warm, and never a push.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Voice, WARM, feel, plain, urgent } = require("../messages");

const at = (/** @type {string} */ t) => Date.parse(`2027-01-04T${t}+05:30`);
const voice = (t = "10:30:00") => new Voice({ now: () => at(t) });
const surely = (/** @type {any} */ x) => x;
const ex = { symbol: "SBIN", side: "long", qty: 10, entry: 800, price: 808 };

test("no closing line promises, hurries, pushes a trade or tells a loser to win it back", () => {
  for (const [kind, list] of Object.entries(WARM))
    for (const line of list) {
      assert.doesNotMatch(line, /guarantee|sure ?shot|hurry|quick|don't miss|last chance|win (it|them) back|recover|revenge|double|buy now|sell now|must (buy|sell|trade)|will (rise|fall|go up|go down)|risk[- ]free/i, `${kind}: ${line}`);
      assert.ok(line.length <= 110, `${kind} is short: ${line}`);
    }
  for (const k of ["loss", "loss-big"]) for (const line of WARM[k]) assert.doesNotMatch(line, /next trade|well done|congrat/i);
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

test("a closed trade: the result in the first line, the prices in the second, then the one human line its size asks for", () => {
  const t = voice().closed({ ...ex, net: 62, risk: 40, minutes: 47, day: 310, capital: 50000 }).split("\n");
  assert.equal(t[0], "🎉 *SBIN closed: +₹62* (+1.00%)");
  assert.equal(t[1], "Sold 10 at ₹808, entry ₹800 · held 47 min");
  assert.equal(t[2], "After charges (estimate) · +1.6 times the first risk · today +₹310");
  assert.ok(WARM.profit.includes(t[3]));
  assert.equal(t[4], "(DrishtiAI · 10:30 AM)");
  const big = voice().closed({ ...ex, price: 780, net: -210, risk: 40 });
  assert.ok(WARM["loss-big"].some((x) => big.includes(x)) && urgent(big), "a heavy loss is steady and never greeted");
  const stop = voice().closed({ ...ex, price: 796, net: -44, risk: 44, by: "stop" });
  assert.match(stop, /Stop-loss hit 10 at ₹796/);
  assert.ok(WARM["stop-loss"].some((x) => stop.includes(x)));
  assert.match(voice().closed({ ...ex, net: 62, by: "stop", risk: 80 }), /Trailing stop hit/);
  assert.match(voice().closed({ ...ex, side: "short", price: 792, net: 60 }), /\(\+1\.00%\)\nBought back 10 at ₹792/);
  assert.match(voice().closed({ ...ex, entry: null }), /its profit or loss is on the Positions page/i);
});

test("a new position says its risk, and says plainly when no stop rests yet", () => {
  assert.match(voice().opened({ symbol: "SBIN", side: "long", qty: 10, price: 800, product: "MIS", stop: 795 }), /^🟢 \*Bought 10 SBIN\* at ₹800\nIntraday\n🛡 Stop ₹795, risk about ₹50\n/);
  const bare = voice().opened({ symbol: "SBIN", side: "short", qty: 10, price: 800, product: "MIS" });
  assert.match(bare, /^🔴 \*Sold short 10 SBIN\*[\s\S]*No stop at Zerodha yet/);
  assert.ok(WARM.entryBare.some((x) => bare.includes(x)));
  assert.match(voice().opened({ symbol: "SBIN", side: "long", qty: 5, price: 804, total: 15, avg: 801.33, added: true }), /added 5\*, now long 15 at ₹801\.33/);
});

test("the trailing stop: locked first, then followed; a short's stop moves down", () => {
  const of = { symbol: "SBIN", side: "long", stop: 804, avg: 800, qty: 10 };
  assert.match(voice().stopMoved({ ...of, first: true }), /about ₹40 is locked in\*\nThe trailing stop moved to ₹804, past your entry ₹800/);
  assert.match(voice().stopMoved({ ...of, side: "short", stop: 796 }), /stop moved down to ₹796/);
  assert.match(voice().stopPlaced({ ...of, stop: 795 }), /is protected\*: stop ₹795\nLong 10 at ₹800 · at most about ₹50 at risk/);
});

test("refusals: an entry is no harm, an exit is urgent", () => {
  assert.match(voice().rejected({ symbol: "SBIN", side: "BUY", qty: 10, why: "Insufficient funds." }), /order refused\*\nBUY 10\. Insufficient funds\.\nNo worry/);
  const x = voice().rejected({ symbol: "SBIN", side: "SELL", qty: 10, closing: true });
  assert.ok(urgent(x));
  assert.match(x, /still open/);
});

test("news: its tone, and a held stock's bad news asks for the stop", () => {
  const n = { symbols: ["SBIN"], held: true, tone: -0.5, impact: "high", title: "A headline", source: "A paper", link: "https://example.com/a" };
  assert.match(voice().news(n), /^🔴 \*SBIN\* \(you hold it\): worrying news, high impact\nA headline\nA paper · https:\/\/example\.com\/a\n.*its stop is in place/);
  assert.match(voice().news({ ...n, held: false, tone: 0.5 }), /^🟢 \*SBIN\*: good news/);
});

test("the day: every kind of day has its own closing line", () => {
  const d = { date: "2027-01-04", net: 1200, profit: 1500, loss: 200, charges: 100, trades: 3, wins: 2, score: 82, capital: 200000 };
  assert.match(voice().dayReport(d), /^📒 \*Your day, Mon, 4 Jan: \+₹1,200\*\n3 trades, 2 won · made ₹1,500, lost ₹200, charges ₹100\nProcess score 82\n/);
  const ends = (/** @type {any} */ over, /** @type {string} */ kind) => assert.ok(WARM[kind].some((x) => voice().dayReport({ ...d, ...over }).includes(x)), kind);
  ends({}, "close-good");
  ends({ net: 5000 }, "close-big");
  ends({ net: -900 }, "close-bad");
  ends({ net: -9000 }, "close-worst");
  ends({ net: 0, trades: 0 }, "close-none");
});

test("the first calm message of each part of the day is greeted, an urgent one never", () => {
  let t = at("09:20:00");
  const v = new Voice({ now: () => t });
  assert.equal(v.greeted("🛑 *x*"), "🛑 *x*");
  assert.equal(v.greeted("✅ a"), "🙏 Good morning! Jai Shri Ram.\n✅ a");
  assert.equal(v.greeted("✅ b"), "✅ b");
  t = at("13:00:00");
  assert.match(v.greeted("✅ c"), /Good afternoon/);
});

test("the same kind of moment is not closed with the same words twice running", () => {
  const v = voice();
  for (const k of Object.keys(WARM)) if (WARM[k].length > 1) assert.notEqual(v.warm(k), v.warm(k), k);
  assert.equal(v.warm("nothing like it"), "");
});

test("Telegram shows no stars; a headline's own stay", () => {
  assert.equal(plain("🎉 *SBIN closed: +₹62* (+1%)\n*a*, 5*3*2 (*b*)"), "🎉 SBIN closed: +₹62 (+1%)\na, 5*3*2 (b)");
  assert.equal(surely(plain)(null), "null");
});
