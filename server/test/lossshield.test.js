"use strict";
// The Loss Shield's rules (server/trading/lossshield.js): pure arithmetic, tested with numbers.

const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../trading/lossshield");
const { surely } = require("./helpers/surely");

const NOW = Date.parse("2026-12-09T05:30:00Z"); // Wednesday 11:00 AM IST
const cfg = (patch = {}) => S.clean(patch);
const standing = (/** @type {{ cfg?: any }} */ patch = {}) => S.standing({ cfg: patch.cfg || cfg(), capital: 500000, dayPnl: 0, weekPnl: 0, trips: [], now: NOW, ...patch });
const order = (patch = {}) => ({ side: "BUY", quantity: 100, price: 1000, stop: null, exchange: "NSE", symbol: "SBIN", ...patch });

test("the defaults are on, and saved settings stay inside their limits", () => {
  assert.deepEqual(S.clean({}), S.DEFAULTS);
  assert.equal(S.DEFAULTS.enabled, true);
  const c = S.clean(/** @type {any} */ ({ dayLossPct: 99, tradeLossPct: -4, streak: 2.6, coolMin: 1, assumedStopPct: 0, capital: "250000.4", nonsense: 1, enabled: "yes" }));
  assert.equal(c.dayLossPct, 10);
  assert.equal(c.tradeLossPct, 0);
  assert.equal(c.streak, 3);
  assert.equal(c.coolMin, 5);
  assert.equal(c.assumedStopPct, 0.25);
  assert.equal(c.capital, 250000);
  assert.equal(c.enabled, true, "only a real boolean changes a switch");
  assert.equal(/** @type {import("./helpers/surely").With<typeof c, "nonsense">} */ (c).nonsense, undefined);
});

test("loosens: a wider limit, a limit switched off, or a switch turned off; tightening is not", () => {
  const cur = cfg();
  assert.equal(S.loosens(cur, cfg({ dayLossPct: 1 })), false);
  assert.equal(S.loosens(cur, cfg({ dayLossPct: 3 })), true);
  assert.equal(S.loosens(cur, cfg({ dayLossPct: 0 })), true);
  assert.equal(S.loosens(cur, cfg({ tradeLossPct: 0.5, streak: 2, coolMin: 60, circuitPct: 3, assumedStopPct: 3 })), false);
  assert.equal(S.loosens(cur, cfg({ enabled: false })), true);
  assert.equal(S.loosens(cur, cfg({ exits: false })), true);
  assert.equal(S.loosens(cur, cfg({ noAddToLoser: false })), true);
  assert.equal(S.loosens(cur, cfg({ assumedStopPct: 1 })), true, "a closer assumed stop lets a larger order through");
  assert.equal(S.loosens(cur, cfg({ coolMin: 10 })), true);
  assert.equal(S.loosens(cur, cfg({ circuitPct: 1 })), true);
  assert.equal(S.loosens(cur, cfg({ capital: 900000 })), true, "a capital that may be larger widens every limit");
  assert.equal(S.loosens(cfg({ capital: 500000 }), cfg({ capital: 300000 })), false);
});

test("the week starts on Monday (IST), and a lock lasts for its day or its week", () => {
  assert.equal(S.weekStart(NOW), "2026-12-07");
  assert.equal(S.weekStart(Date.parse("2026-12-13T20:00:00Z")), "2026-12-14", "Monday 1:30 AM IST is already the new week");
  assert.equal(surely(S.lockLive({ kind: "day", day: "2026-12-09" }, NOW)).kind, "day");
  assert.equal(S.lockLive({ kind: "day", day: "2026-12-08" }, NOW), null);
  assert.equal(surely(S.lockLive({ kind: "week", week: "2026-12-07", day: "2026-12-08" }, NOW)).kind, "week");
  assert.equal(S.lockLive({ kind: "week", week: "2026-11-30", day: "2026-12-04" }, NOW), null);
});

test("standing: the room left today and this week, and the breach that locks", () => {
  const s = standing(/** @type {any} */ ({ dayPnl: -4000, weekPnl: -9000 }));
  assert.equal(s.day.limit, 10000);
  assert.equal(s.day.loss, 4000);
  assert.equal(s.day.left, 6000);
  assert.equal(s.week.limit, 25000);
  assert.equal(s.week.left, 16000);
  assert.equal(s.trade.cap, 5000);
  assert.equal(s.locked, false);
  const hit = standing(/** @type {any} */ ({ dayPnl: -10000 }));
  assert.equal(surely(hit.breach).kind, "day");
  assert.match(surely(hit.breach).reason, /₹10,000.*2% of ₹5,00,000/);
  assert.equal(hit.locked, true);
  const week = standing(/** @type {any} */ ({ dayPnl: -2000, weekPnl: -25500 }));
  assert.equal(surely(week.breach).kind, "week");
  // a profit never counts as room used, and no capital means no rupee limit (nothing is invented)
  assert.equal(standing(/** @type {any} */ ({ dayPnl: 7000 })).day.left, 10000);
  const blind = standing(/** @type {any} */ ({ capital: null, dayPnl: -99999 }));
  assert.equal(blind.day.limit, null);
  assert.equal(blind.locked, false);
});

test("a run of losses: counted from today's last closed trade backwards, and it pauses new entries", () => {
  const at = (/** @type {number} */ min, /** @type {number} */ net) => ({ exitAt: NOW - min * 60000, net });
  const yesterday = { exitAt: NOW - 26 * 3600000, net: -900 };
  assert.equal(S.streakOf([yesterday, at(50, -100), at(40, 300), at(30, -200), at(20, -150)], NOW, cfg()).count, 2);
  const three = S.streakOf([at(50, -100), at(30, -200), at(10, -150)], NOW, cfg());
  assert.equal(three.count, 3);
  assert.equal(three.cooling, true);
  assert.equal(three.coolUntil, NOW + 20 * 60000);
  assert.equal(S.streakOf([at(90, -100), at(70, -200), at(40, -150)], NOW, cfg()).cooling, false, "the pause is over 30 minutes after the last loss");
  assert.equal(S.streakOf([at(50, -100), at(30, -200), at(10, 50)], NOW, cfg()).count, 0, "a winning trade ends the run");
  assert.equal(S.streakOf([at(50, -100), at(30, -200), at(10, -150)], NOW, cfg({ streak: 0 })).cooling, false);
});

test("an order that closes or reduces a position is never refused, whatever the day looks like", () => {
  const st = standing(/** @type {any} */ ({ dayPnl: -50000 }));
  const r = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ side: "SELL" }), reduces: true }));
  assert.equal(r.ok, true);
  assert.match(r.checks[0].text, /never blocks a way out/);
});

test("a locked day refuses a new position until tomorrow; a locked week until Monday", () => {
  const day = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(/** @type {any} */ ({ dayPnl: -10000 })), order: order() }));
  assert.equal(day.ok, false);
  assert.equal(day.code, "shield_day");
  assert.match(day.message, /^Loss Shield: Today's loss .* until tomorrow\. Closing what you hold is always allowed\./);
  const week = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(/** @type {any} */ ({ weekPnl: -26000 })), order: order() }));
  assert.equal(week.code, "shield_week");
  assert.match(week.message, /until Monday/);
  // a stored lock holds even after the P&L has recovered
  const st = standing(/** @type {any} */ ({ dayPnl: 500, lock: { kind: "day", day: "2026-12-09", reason: "Today's loss (₹10,200) reached your limit for one day." } }));
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order() })).code, "shield_day");
});

test("a pause after three losses refuses a new position, with the time it ends", () => {
  const at = (/** @type {number} */ min, /** @type {number} */ net) => ({ exitAt: NOW - min * 60000, net });
  const st = standing(/** @type {any} */ ({ trips: [at(50, -100), at(30, -200), at(10, -150)] }));
  const r = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 1 }) }));
  assert.equal(r.code, "shield_cool");
  assert.match(r.message, /3 losing trades in a row today\. No new position until 11:20 AM/);
});

test("adding to a losing position is refused; adding to one that is not losing is allowed", () => {
  const losing = { quantity: 100, average: 1000, last: 990 };
  const r = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 10 }), position: losing }));
  assert.equal(r.code, "shield_add");
  assert.match(r.message, /your long in SBIN is losing \(₹1,000 down/);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 10 }), position: { quantity: 100, average: 1000, last: 1004 } })).ok, true);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 10 }), position: { quantity: 100, average: 1000, last: 999.5 } })).ok, true, "a hair under the average is not a loser");
  // a short that is losing (the price is above its average), added to with a SELL
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ side: "SELL", quantity: 10 }), position: { quantity: -100, average: 1000, last: 1012 } })).code, "shield_add");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg({ noAddToLoser: false }), st: standing(), order: order({ quantity: 10 }), position: losing })).ok, true);
});

test("a circuit that could lock the position in: no short just under the upper one, no long just above the lower one", () => {
  const q = { last: 1000, upperCircuit: 1010, lowerCircuit: 900 };
  const short = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ side: "SELL", quantity: 10 }), quote: q }));
  assert.equal(short.code, "shield_circuit");
  assert.match(short.message, /1% under its upper circuit/);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 10 }), quote: q })).ok, true, "buying under the upper circuit is not a trap");
  const long = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 10 }), quote: { last: 1000, upperCircuit: 1100, lowerCircuit: 985 } }));
  assert.equal(long.code, "shield_circuit");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg({ circuitPct: 0 }), st: standing(), order: order({ side: "SELL", quantity: 10 }), quote: q })).ok, true);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ side: "SELL", quantity: 10, exchange: "NFO" }), quote: q })).ok, true, "only cash stocks have these circuits");
});

test("the loss at the stop: a named stop is measured exactly, and the size that fits is said", () => {
  // capital 5,00,000 → 5,000 for one trade. 400 shares with a stop 15 away = 6,000: refused, 333 fit
  const no = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 400, stop: 985 }) }));
  assert.equal(no.ok, false);
  assert.equal(no.code, "shield_loss");
  assert.equal(surely(no.risk).loss, 6000);
  assert.equal(surely(no.risk).maxQty, 333);
  assert.match(no.message, /at your stop of ₹985 this order would lose about ₹6,000, above your limit for one trade \(1% of capital\): ₹5,000\. 333 or fewer would fit\./);
  const yes = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 333, stop: 985 }) }));
  assert.equal(yes.ok, true);
  assert.equal(surely(yes.risk).named, true);
  // a short: its stop is above the price
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ side: "SELL", quantity: 400, stop: 1015 }) })).code, "shield_loss");
  // a stop on the wrong side is not a stop: the assumed distance is used
  assert.equal(surely(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 100, stop: 1020 }) })).risk).named, false);
});

test("the loss at the stop: with no stop named it is measured 2% from the price", () => {
  // 100 at 1,000 → 2,000 at 2%: allowed. 300 → 6,000: refused, 250 fit
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order() })).ok, true);
  const no = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ quantity: 300 }) }));
  assert.equal(no.code, "shield_loss");
  assert.equal(surely(no.risk).maxQty, 250);
  assert.match(no.message, /no stop is named, so the loss is measured 2% from the price: about ₹6,000.*Name your stop in the exit plan.*250 or fewer would fit/);
  // a market order: the price is the quote's
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ price: null, quantity: 300 }), quote: { last: 1000 } })).code, "shield_loss");
});

test("one trade may never lose more than what is left of the day's limit", () => {
  // 8,500 lost of 10,000 → 1,500 left, under the 5,000 for one trade
  const st = standing(/** @type {any} */ ({ dayPnl: -8500 }));
  const no = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 200, stop: 990 }) }));
  assert.equal(no.code, "shield_loss");
  assert.equal(surely(no.risk).allowed, 1500);
  assert.equal(surely(no.risk).maxQty, 150);
  assert.match(no.message, /above what is left of today's limit: ₹1,500/);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 150, stop: 990 }) })).ok, true);
});

test("what cannot be measured is said, never guessed: no capital, no price, or the shield off", () => {
  const blind = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(/** @type {any} */ ({ capital: null })), order: order({ quantity: 100000 }) }));
  assert.equal(blind.ok, true);
  assert.match(blind.checks[blind.checks.length - 1].text, /capital could not be read/);
  const noPrice = S.judge(/** @type {any} */ ({ cfg: cfg(), st: standing(), order: order({ price: null, quantity: 100000 }) }));
  assert.equal(noPrice.ok, true);
  assert.match(noPrice.checks[noPrice.checks.length - 1].text, /No price/);
  const off = S.judge(/** @type {any} */ ({ cfg: cfg({ enabled: false }), st: standing(/** @type {any} */ ({ dayPnl: -99999 })), order: order({ quantity: 100000 }) }));
  assert.deepEqual([off.ok, off.checks.length], [true, 0]);
});

test("a stop named a tick away does not let any size through: it is measured at no less than 0.1% of the price", () => {
  assert.equal(S.MIN_STOP_PCT, 0.1);
  const st = standing(); // ₹5,000 for one trade
  // 5,000 shares at ₹1,000 with a stop 5 paise away would "lose" ₹250 by its own measure; at 0.1% (₹1) it is ₹5,000
  const five = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 5000, stop: 999.95 }) }));
  assert.equal(five.ok, true);
  assert.equal(surely(five.risk).distance, 1);
  assert.equal(surely(five.risk).loss, 5000);
  assert.match(surely(five.checks.find((c) => c.id === "loss")).text, /^At your stop \(measured 0\.1% away: it is nearer than that\) it would lose about ₹5,000 of the ₹5,000 allowed\./);
  const six = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 6000, stop: 999.95 }) }));
  assert.equal(six.ok, false);
  assert.equal(six.code, "shield_loss");
  assert.equal(surely(six.risk).maxQty, 5000);
  assert.match(six.message, /at your stop of ₹999\.95 \(nearer than 0\.1% of the price, so measured 0\.1% away\) this order would lose about ₹6,000/);
  // a stop further than that is measured exactly, as before
  assert.equal(surely(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ quantity: 100, stop: 990 }) })).risk).distance, 10);
});

test("28 Dec 2026: only so many new intraday trades a day; waiting entries count, adding and closing do not", () => {
  const trip = (/** @type {number} */ h, over = {}) => ({ entryAt: NOW - h * 3600000, exitAt: NOW - h * 3600000 + 600000, net: 100, product: "MIS", ...over });
  const mis = order({ product: "MIS" });
  const st = standing(/** @type {any} */ ({ trips: [trip(1), trip(30), trip(1, { product: "CNC" })], openNow: 1 }));
  assert.deepEqual(st.trades, { count: 2, limit: 3, full: false }, "yesterday's trade and delivery are not counted");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: mis })).ok, true);
  const open = { waiting: ["NSE:TCS:MIS"] };
  const no = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: mis, open }));
  assert.equal(no.code, "shield_trades");
  assert.match(no.message, /3 intraday trades today \(1 still waiting to fill\), and your limit is 3/);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: mis, open: { waiting: ["NSE:SBIN:MIS"] } })).ok, true, "its own waiting order is not another trade");
  const full = standing(/** @type {any} */ ({ trips: [trip(1), trip(1)], openNow: 1 }));
  assert.equal(full.trades.full, true);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: full, order: mis, position: { quantity: 50, average: 990, last: 1000 } })).ok, true, "adding to a winner is the same trade");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: full, order: mis, position: { quantity: -50, average: 1010, last: 1000 } })).code, "shield_trades", "turning a short into a long is a new one");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: full, order: mis, reduces: true })).ok, true);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: full, order: order({ product: "CNC" }) })).ok, true);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg({ tradesPerDay: 0 }), st: full, order: mis })).ok, true, "0 switches it off");
  assert.equal(S.loosens(cfg(), cfg({ tradesPerDay: 5 })), true);
  assert.equal(S.loosens(cfg(), cfg({ tradesPerDay: 2, costPct: 10 })), false);
});

test("28 Dec 2026: an entry whose charges eat its risk is refused, with the stop that would fit", () => {
  const st = standing();
  const a = S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ stop: 998 }), charges: 80 })); // risks ₹200, costs ₹80
  assert.equal(a.code, "shield_cost");
  assert.match(a.message, /are 40% of what this trade risks.*more than ₹3\.2 \(0\.32%\) from the price would fit/);
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ stop: 996.7 }), charges: 80 })).ok, true, "and that stop does fit");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order({ side: "SELL", stop: 1002 }), charges: 80 })).code, "shield_cost");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st, order: order(), charges: null })).ok, true, "no stop named: nothing to measure");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg({ costPct: 0 }), st, order: order({ stop: 998 }), charges: 80 })).ok, true);
  assert.equal(S.loosens(cfg(), cfg({ costPct: 40 })), true);
});

const { sectorOf } = require("../market/sectors");
const leg = (/** @type {string} */ symbol, side = "BUY", loss = 1000) => ({ key: `NSE:${symbol}:MIS`, symbol, side, loss });

test("30 Dec 2026: a third position the same way in one sector is refused; the other way, another sector, delivery and a way out are not", () => {
  const st = standing();
  const ask = (/** @type {{} | undefined} */ o, /** @type {{ key: string; symbol: any; side: string; loss: number; }[]} */ legs, over = {}) => S.judge(/** @type {any} */ ({ cfg: cfg(over), st, order: order({ product: "MIS", stop: 995, quantity: 10, ...o }), open: { loss: 0, waiting: [], legs }, sectorOf }));
  const two = [leg("HDFCBANK"), leg("ICICIBANK")];
  const no = ask({}, two);
  assert.equal(no.code, "shield_sector");
  assert.match(no.message, /already long in 2 Banks stocks \(HDFCBANK, ICICIBANK\), and your limit is 2\./);
  assert.equal(ask({}, [leg("HDFCBANK")]).ok, true);
  assert.equal(ask({ side: "SELL", stop: 1005 }, two).ok, true, "a short is not the same bet");
  assert.equal(ask({ symbol: "MARUTI" }, two).ok, true);
  assert.equal(ask({ symbol: "NOTINTABLE" }, [leg("ALSOUNKNOWN"), leg("UNKNOWN2")]).ok, true, "stocks the table does not know are not one sector");
  assert.equal(ask({ product: "CNC" }, two).ok, true);
  assert.equal(ask({ symbol: "HDFCBANK" }, two).ok, true, "adding to one of them is not a new position");
  assert.equal(S.judge(/** @type {any} */ ({ cfg: cfg(), st: null, order: order({ product: "MIS" }), reduces: true, open: { legs: two }, sectorOf })).ok, true, "a way out is never blocked");
  assert.equal(ask({}, [...two, leg("AXISBANK")], { sectorMax: 0 }).code, "", "0 switches it off");
  assert.equal(ask({}, two, { sectorMax: 3 }).ok, true);
});

test("30 Dec 2026: what one sector can lose at its stops, the same way, is capped, and the size that fits is said", () => {
  const st = standing(); // 1.5% of 5,00,000 = 7,500
  assert.equal(st.sector.cap, 7500);
  const ask = (/** @type {{} | undefined} */ o, /** @type {{ key: string; symbol: any; side: string; loss: number; }[]} */ legs, /** @type {{} | undefined} */ over = undefined) => S.judge(/** @type {any} */ ({ cfg: cfg(over), st, order: order({ product: "MIS", stop: 990, ...o }), open: { loss: 0, waiting: [], legs }, sectorOf }));
  const no = ask({ quantity: 400 }, [leg("HDFCBANK", "BUY", 5000)]);
  assert.equal(no.code, "shield_loss");
  assert.equal(surely(no.risk).maxQty, 250);
  assert.match(no.message, /what is left of your limit for Banks stocks, all long \(₹7,500, 1\.5% of capital; those you have can still lose ₹5,000\): ₹2,500\. 250 or fewer would fit/);
  assert.equal(ask({ quantity: 250 }, [leg("HDFCBANK", "BUY", 5000)]).ok, true);
  assert.equal(ask({ quantity: 400 }, [leg("HDFCBANK", "SELL", 5000)]).ok, true);
  assert.equal(ask({ quantity: 250 }, [leg("HDFCBANK", "BUY", 3000), leg("SBIN", "BUY", 3000)]).ok, false, "what is already held of the same stock counts too");
  assert.equal(ask({ quantity: 400 }, [leg("SBIN", "BUY", 5000)]).ok, true, "one stock on its own is the trade's and the day's business");
});

test("30 Dec 2026: a third position the same way in a stock that moves with one already open is refused", () => {
  const st = standing();
  const ask = (/** @type {{ RELIANCE: number; TCS?: number; } | null} */ alike, legs = [leg("RELIANCE"), leg("TCS")], over = {}, o = {}) => S.judge(/** @type {any} */ ({ cfg: cfg(over), st, order: order({ product: "MIS", stop: 995, quantity: 10, ...o }), open: { loss: 0, waiting: [], legs }, sectorOf, alike }));
  const no = ask({ RELIANCE: 0.74, TCS: 0.2 });
  assert.equal(no.code, "shield_alike");
  assert.match(no.message, /SBIN moves with RELIANCE, one of them: their daily moves over 60 sessions match by 0\.74/);
  assert.equal(ask({ RELIANCE: 0.69, TCS: 0.2 }).ok, true);
  assert.equal(ask({ RELIANCE: 0.9 }, [leg("RELIANCE")]).ok, true, "the second is allowed");
  assert.equal(ask({ RELIANCE: 0.9 }, [leg("RELIANCE", "SELL"), leg("TCS")]).ok, true, "the other way does not count");
  assert.equal(ask({ RELIANCE: 0.9 }, undefined, { corrMax: 0 }).ok, true);
  const blind = ask(null);
  assert.equal(blind.ok, true);
  assert.ok(blind.checks.some((c) => /could not be read/.test(c.text)), "what cannot be read is said, not guessed");
  for (const k of [{ sectorMax: 3 }, { sectorMax: 0 }, { sectorLossPct: 2 }, { corrMax: 0.8 }, { corrMax: 0 }]) assert.equal(S.loosens(cfg(), cfg(k)), true, JSON.stringify(k));
  assert.equal(S.loosens(cfg(), cfg({ sectorMax: 1, sectorLossPct: 1, corrMax: 0.5 })), false);
});
