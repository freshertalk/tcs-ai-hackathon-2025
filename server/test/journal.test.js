"use strict";
// The trade journal and the risk guard's rules: pure functions, no server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { roundTrips, charges, stats, excursion, fromConsoleCsv, TradeJournal, periodRange, summarize } = require("../trading/journal");
const { FileDocs } = require("../docs");
const risk = require("../trading/risk");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
let n = 0;
const fill = (/** @type {string} */ time, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, symbol = "INFY", product = "MIS") => ({ id: `t${(n += 1)}`, exchange: "NSE", symbol, side, qty, price, at: at(time), product, source: "kite" });

test("round trips run flat to flat; a flip through zero is split; an open position stays open", () => {
  const trips = roundTrips([
    fill("2026-11-10T09:20:00", "BUY", 10, 100),
    fill("2026-11-10T09:30:00", "BUY", 10, 102), // add
    fill("2026-11-10T10:00:00", "SELL", 5, 105), // partial exit
    fill("2026-11-10T11:00:00", "SELL", 25, 104), // closes 15, opens a 10 short
    fill("2026-11-10T12:00:00", "BUY", 10, 101), // closes the short
    fill("2026-11-11T09:20:00", "BUY", 3, 110), // still open
  ]);
  assert.equal(trips.length, 3);
  const [a, b, c] = trips;
  assert.deepEqual([a.side, a.qty, a.entryAvg, a.exitAvg, a.open, a.intraday], ["long", 20, 101, 104.25, false, true]);
  assert.equal(a.pnl, 65); // (104.25 − 101) × 20
  assert.deepEqual([b.side, b.qty, b.entryAvg, b.exitAvg, b.pnl], ["short", 10, 104, 101, 30]);
  assert.equal(c.open, true);
  assert.equal(c.pnl, 0);
});

test("charges are estimated from Zerodha's equity rates: intraday cheap, delivery carries STT and DP", () => {
  const [intra] = roundTrips([fill("2026-11-10T09:20:00", "BUY", 100, 1000), fill("2026-11-10T10:20:00", "SELL", 100, 1010)]);
  const [deliv] = roundTrips([fill("2026-11-03T09:20:00", "BUY", 100, 1000, "TCS", "CNC"), fill("2026-11-10T10:20:00", "SELL", 100, 1010, "TCS", "CNC")]);
  const ci = charges(intra);
  const cd = charges(deliv);
  assert.ok(ci > 40 && ci < 90, `intraday ≈ ₹40 brokerage + STT etc., got ${ci}`);
  assert.ok(cd > 200 && cd < 260, `delivery ≈ ₹201 STT + stamp + DP, got ${cd}`);
  assert.equal(charges({ ...intra, exchange: "NFO" }), 0, "F&O is not estimated");
});

test("stats: win rate, profit factor, expectancy, drawdown, streaks and the breakdowns", () => {
  const mk = (/** @type {string} */ exit, /** @type {number} */ net, extra = {}) => ({ key: `k${exit}`, symbol: "A", side: "long", intraday: true, open: false, entryAt: at(`2026-11-${exit}T09:30:00`), exitAt: at(`2026-11-${exit}T10:00:00`), pnl: net, charges: 0, net, holdMin: 30, tags: null, ...extra });
  const s = stats(/** @type {any} */ ([mk("02", 100), mk("03", 50), mk("04", -30), mk("05", -60), mk("06", 200, { symbol: "B", side: "short", tags: { setup: "ORB", mistakes: ["Chased the entry"] } }), { ...mk("07", 0), open: true }]));
  assert.equal(s.trades, 5);
  assert.equal(s.open, 1);
  assert.equal(s.winRate, 60);
  assert.equal(s.net, 260);
  assert.equal(s.profitFactor, 3.89); // 350 / 90
  assert.equal(s.expectancy, 52);
  assert.equal(s.maxDrawdown, 90);
  assert.equal(s.bestStreak, 2);
  assert.equal(s.worstStreak, 2);
  assert.equal(s.greenDays, 3);
  assert.equal(s.by.symbol[0].key, "B");
  assert.deepEqual(s.by.setup.map((g) => g.key), ["ORB"]);
  assert.equal(s.by.mistake[0].key, "Chased the entry");
  assert.equal(surely(s.by.weekday.find((g) => g.key === "Mon")).trades, 1); // 2 Nov 2026 was a Monday
  assert.equal(s.curve[s.curve.length - 1].equity, 260);
});

test("a Zerodha Console tradebook imports; junk rows are counted, not guessed", () => {
  const csv = [
    "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time",
    "INFY,INE009A01021,2026-11-10,NSE,EQ,EQ,buy,false,10,1500.5,9001,7001,2026-11-10T09:21:04",
    'INFY,INE009A01021,2026-11-10,NSE,EQ,EQ,sell,false,10,"1,510.00",9002,7002,2026-11-10T10:05:00',
    "INFY,INE009A01021,2026-11-10,NSE,EQ,EQ,sell,false,10,1515,9003,7003,2026-11-10T10:06:00",
    "BAD,,,,,,hold,,x,y,,,",
  ].join("\n");
  const r = fromConsoleCsv(csv);
  assert.equal(r.error, "");
  assert.equal(r.fills.length, 3, "a quoted price with a thousands comma is read");
  assert.equal(r.fills[1].price, 1510);
  assert.equal(r.skipped, 1);
  assert.equal(r.fills[0].at, at("2026-11-10T09:21:04"));
  assert.match(fromConsoleCsv("a,b\n1,2").error, /Console tradebook/);

  // into the journal: imported once, then de-duplicated against today's trades from Zerodha
  const j = new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-j-"))));
  assert.equal(j.importCsv(csv).added, 3);
  assert.equal(j.importCsv(csv).added, 0);
  assert.equal(j.ingestKite(/** @type {any} */ ([{ id: "9001", orderId: "7001", exchange: "NSE", symbol: "INFY", side: "BUY", quantity: 10, price: 1500.5, at: "2026-11-10 09:21:04" }])), 0, "same trade id: not added twice");
  const tripKey = j.trips()[0].key;
  j.setTags(tripKey, { setup: "Pullback", mistakes: ["Exited too early", ""], rating: 4 });
  const v = j.view({});
  const tagged = v.trips.find((x) => x.key === tripKey);
  assert.equal(surely(tagged).tags.setup, "Pullback");
  assert.deepEqual(surely(tagged).tags.mistakes, ["Exited too early"]);
  assert.equal(v.stats.open, 1, "the third fill opened a short that is still open");
  assert.deepEqual(v.setups, ["Pullback"]);
});

test("MAE / MFE from 1-minute bars, and how much of the best move was kept", () => {
  const trip = { side: "long", entryAvg: 100, entryAt: at("2026-11-10T09:30:00"), exitAt: at("2026-11-10T09:35:00"), qty: 10, maxQty: 10, pnl: 20 };
  const bars = [9.5, 99, 104, 101].map((x, i) => ({ t: at(`2026-11-10T09:3${i}:00`), h: Math.max(x, 100) + (i === 2 ? 0 : 0.5), l: i === 1 ? 98 : 99.5 }));
  const e = excursion(trip, /** @type {any} */ (bars));
  assert.equal(surely(e).mfe, 40); // high 104 − 100, × 10
  assert.equal(surely(e).mae, -20); // low 98 − 100, × 10
  assert.equal(surely(e).captured, 50);
  assert.equal(excursion(trip, []), null);
});

test("risk rules: a loss or a profit lock locks the day; locks block only new risk; limits cannot loosen", () => {
  const cfg = risk.cleanConfig({ enabled: true, dailyLoss: 5000, profitLock: 20000, maxOrders: 10, maxOpen: 2 });
  const now = at("2026-11-12T11:00:00");
  const open = new Set(["NSE:INFY", "NSE:TCS"]);
  let s = risk.standing({ cfg, lock: null, now, dayPnl: -5200, ordersToday: 3, openSymbols: open });
  assert.equal(s.locked, true);
  assert.equal(surely(s.breach).kind, "loss");
  assert.equal(s.room.loss, 0);
  assert.equal(surely(risk.refusal(s, cfg, { opening: true, symbol: "NSE:SBIN", openSymbols: open })).code, "risk_locked");
  assert.equal(risk.refusal(s, cfg, { opening: false }), null, "an exit is never refused");

  s = risk.standing({ cfg, lock: null, now, dayPnl: 21000, ordersToday: 3, openSymbols: open });
  assert.equal(surely(s.breach).kind, "profit");

  s = risk.standing({ cfg, lock: null, now, dayPnl: -100, ordersToday: 3, openSymbols: open });
  assert.equal(s.locked, false);
  assert.equal(s.room.loss, 4900);
  assert.equal(surely(risk.refusal(s, cfg, { opening: true, symbol: "NSE:SBIN", openSymbols: open })).code, "risk_open", "a third symbol");
  assert.equal(risk.refusal(s, cfg, { opening: true, symbol: "NSE:INFY", openSymbols: open }), null, "adding to an open one is fine");
  s = risk.standing({ cfg, lock: null, now, dayPnl: 0, ordersToday: 10, openSymbols: new Set() });
  assert.equal(surely(risk.refusal(s, cfg, { opening: true, symbol: "NSE:X", openSymbols: new Set() })).code, "risk_orders");

  // yesterday's lock is gone today
  s = risk.standing({ cfg, lock: { day: "2026-11-11", reason: "x" }, now, dayPnl: 0, ordersToday: 0, openSymbols: new Set() });
  assert.equal(s.locked, false);

  assert.equal(risk.loosens(cfg, { ...cfg, dailyLoss: 6000 }), true);
  assert.equal(risk.loosens(cfg, { ...cfg, dailyLoss: 0 }), true, "0 means no limit: looser");
  assert.equal(risk.loosens(cfg, { ...cfg, enabled: false }), true);
  assert.equal(risk.loosens(cfg, { ...cfg, dailyLoss: 3000, maxOrders: 5 }), false);
  assert.equal(risk.standing({ cfg: risk.cleanConfig({}), lock: null, now, dayPnl: -1e9, ordersToday: 0, openSymbols: new Set() }).locked, false, "off means off");
});

/* ------------------------------------------------- periods, years, saved views, capture */

const freshJournal = () => new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-jp-"))));
const kite = (/** @type {number} */ id, /** @type {any} */ symbol, /** @type {string} */ side, /** @type {any} */ quantity, /** @type {any} */ price, /** @type {any} */ when, product = "MIS") => ({ id: String(id), orderId: `o${id}`, exchange: "NSE", symbol, side, quantity, price, at: when, product });
// a round trip in one call: buy then sell (or sell then buy) on the given days
let tid = 1000;
const trip = (/** @type {string} */ symbol, /** @type {string} */ inAt, /** @type {string} */ outAt, /** @type {number} */ qty, /** @type {number} */ buy, /** @type {number} */ sell, product = "MIS") => /** @type {any} */ ([kite((tid += 1), symbol, "BUY", qty, buy, inAt, product), kite((tid += 1), symbol, "SELL", qty, sell, outAt, product)]);
const NOW = at("2026-11-16T12:00:00"); // a Monday

test("periods: today, yesterday (Friday on a Monday), week, month, quarter, months back, financial years, custom", () => {
  const p = (/** @type {string} */ id, /** @type {{ from?: string; to?: string; firstAt?: number | null; } | undefined} */ o = undefined) => periodRange(id, NOW, o);
  assert.deepEqual([surely(p("today")).fromDay, surely(p("today")).toDay], ["2026-11-16", "2026-11-16"]);
  assert.equal(surely(p("yesterday")).fromDay, "2026-11-13");
  assert.equal(surely(p("week")).fromDay, "2026-11-16");
  assert.equal(surely(p("month")).fromDay, "2026-11-01");
  assert.equal(surely(p("quarter")).fromDay, "2026-10-01");
  assert.equal(surely(p("6m")).fromDay, "2026-05-16");
  assert.equal(surely(p("9m")).fromDay, "2026-02-16");
  assert.equal(surely(p("12m")).fromDay, "2025-11-16");
  assert.deepEqual([surely(p("fy")).fromDay, surely(p("fy")).label], ["2026-04-01", "This FY (2026-27)"]);
  assert.deepEqual([surely(p("fy-2024")).fromDay, surely(p("fy-2024")).toDay, surely(p("fy-2024")).label], ["2024-04-01", "2025-03-31", "FY 2024-25"]);
  assert.equal(p("fy-2027"), null, "a financial year not yet begun");
  assert.equal(p("custom", { from: "2026-02-30", to: "2026-03-05" }), null, "not a real date");
  assert.equal(p("custom", { from: "2026-03-05", to: "2026-03-01" }), null, "the first day after the last");
  assert.equal(surely(p("custom", { from: "2026-01-01", to: "2027-06-01" })).toDay, "2026-11-16", "never past today");
  assert.equal(surely(periodRange("6m", at("2026-08-31T10:00:00"))).fromDay, "2026-02-28", "31 August − 6 months is the end of February");
  assert.equal(p("nonsense"), null);
});

test("profit and loss for every period at once, each trade on the day it was closed, and every past financial year", () => {
  const j = freshJournal();
  j.ingestKite(/** @type {any} */ ([
    ...trip("SBIN", "2026-11-16 09:30:00", "2026-11-16 10:00:00", 10, 800, 810), // today +100 gross
    ...trip("INFY", "2026-11-13 09:30:00", "2026-11-13 10:00:00", 10, 1500, 1490), // Friday −100 gross
    ...trip("TCS", "2026-10-29 09:30:00", "2026-11-02 10:00:00", 10, 3900, 3950, "CNC"), // bought in October, sold in November
    ...trip("ITC", "2025-06-10 09:30:00", "2025-06-10 10:00:00", 100, 400, 402), // FY 2025-26
    ...trip("ITC", "2024-12-10 09:30:00", "2024-12-10 10:00:00", 100, 400, 399), // FY 2024-25
  ]));
  const per = j.periods(NOW);
  const row = (/** @type {string} */ id) => per.rows.find((r) => r.id === id);
  assert.equal(surely(row("today")).trades, 1);
  assert.equal(surely(row("today")).gross, 100);
  assert.equal(surely(row("yesterday")).gross, -100);
  assert.equal(surely(row("week")).trades, 1);
  assert.equal(surely(row("month")).trades, 3, "TCS counts in November, the month it was sold");
  assert.equal(surely(row("quarter")).trades, 3);
  assert.equal(surely(row("12m")).trades, 3);
  assert.equal(surely(row("fy")).trades, 3);
  assert.deepEqual(per.fys.map((r) => [r.id, r.trades]), [["fy-2025", 1], ["fy-2024", 1]], "every past financial year since the first trade");
  assert.equal(surely(per.all).trades, 5);
  assert.equal(per.firstDay, "2024-12-10");
  const t = row("today");
  assert.ok(surely(t).charges > 0 && surely(t).net < surely(t).gross && surely(t).brokerage <= surely(t).charges);
  assert.equal(surely(t).taxes, Math.round((surely(t).charges - surely(t).brokerage) * 100) / 100);
  assert.ok(per.months.some((m) => m.month === "2025-06" && m.fy === 2025));
  // the account opened earlier than the first trade: its years are listed, empty
  j.setAccountSince("2022-07-01");
  assert.deepEqual(j.periods(NOW).fys.map((r) => r.id), ["fy-2025", "fy-2024", "fy-2023", "fy-2022"]);
  assert.match(surely(j.setAccountSince("2099-01-01").error), /past date/);
});

test("the journal for one period, with month by month, best and worst, and the deeper figures", () => {
  const j = freshJournal();
  j.ingestKite(/** @type {any} */ ([...trip("SBIN", "2026-09-10 09:30:00", "2026-09-10 10:00:00", 10, 800, 830), ...trip("SBIN", "2026-10-12 09:30:00", "2026-10-12 10:00:00", 10, 800, 790), ...trip("INFY", "2026-10-13 09:30:00", "2026-10-13 10:00:00", 10, 1500, 1520)]));
  const p = periodRange("fy", NOW);
  const a = j.analytics({ from: surely(p).from, to: surely(p).to });
  assert.equal(a.summary.trades, 3);
  assert.deepEqual(a.months.map((m) => [m.month, m.trades]), [["2026-10", 2], ["2026-09", 1]]);
  assert.equal(surely(a.bestMonth).month, "2026-09");
  assert.ok(surely(a.summary.profitFactor) > 1);
  assert.ok(a.summary.maxDrawdown > 0, "the October loss is a fall from the September high");
  assert.equal(surely(a.summary.bestDay).day, "2026-09-10");
  assert.equal(surely(a.summary.worstDay).day, "2026-10-12");
  const s0 = summarize([]);
  assert.deepEqual([s0.trades, s0.net, s0.bestDay, s0.chargesPct], [0, 0, null, null]);
});

test("hand-typed fills of an earlier version are kept in the record but never counted", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-jh-")));
  docs.write("trading/journal.json", { fills: { "m:aaaaaaaaaaaa:1": { id: "m:aaaaaaaaaaaa:1", exchange: "NSE", symbol: "SBIN", side: "BUY", qty: 10, price: 800, at: at("2026-11-13T09:40:00"), source: "manual", batch: "aaaaaaaaaaaa" }, "m:aaaaaaaaaaaa:2": { id: "m:aaaaaaaaaaaa:2", exchange: "NSE", symbol: "SBIN", side: "SELL", qty: 10, price: 806, at: at("2026-11-13T13:10:00"), source: "manual", batch: "aaaaaaaaaaaa" } } });
  const j = new TradeJournal(docs);
  assert.equal(j.trips().length, 0);
  const v = j.view();
  assert.deepEqual([v.fills, v.ignoredManual, v.firstAt], [0, 2, null]);
  assert.equal(docs.items("journal_fills").filter((f) => f.source === "manual").length, 2, "nothing was deleted (kept with the other fills)");
  assert.equal(typeof /** @type {import("./helpers/surely").With<typeof j, "addManual">} */ (j).addManual, "undefined", "there is no way to type a trade in any more");
});

test("saved views, the daily snapshot of every period, captured days and the gaps in the history", () => {
  const j = freshJournal();
  j.ingestKite(/** @type {any} */ ([...trip("SBIN", "2026-11-16 09:30:00", "2026-11-16 10:00:00", 10, 800, 810), ...trip("ITC", "2026-06-01 09:30:00", "2026-06-01 10:00:00", 100, 400, 402)]));
  // views
  const v = j.saveView({ name: "  Intraday   this FY ", period: "fy", kind: "intraday" }, NOW);
  assert.equal(surely(v.view).name, "Intraday this FY");
  j.saveView({ name: "intraday this fy", period: "custom", from: "2026-06-01", to: "2026-06-30" }, NOW);
  assert.equal(j.views().length, 1, "the same name replaces the view");
  assert.equal(j.views()[0].period, "custom");
  assert.match(surely(j.saveView({ name: "x", period: "custom", from: "2026-06-30", to: "2026-06-01" }, NOW).error), /not valid/);
  assert.equal(j.removeView(j.views()[0].id).removed, 1);
  // snapshot: written once per change
  const s1 = j.snapshot(NOW);
  assert.equal(s1.saved, true);
  assert.equal(j.snapshot(NOW).saved, false, "nothing changed: nothing written");
  const snaps = j.snapshots();
  assert.ok(snaps.days["2026-11-16"].rows.some((/** @type {any[]} */ r) => r[0] === "fy" && r[4] === 2));
  // captured days and gaps: June to November has nothing on record but the two trades
  j.markCaptured("2026-11-13", 0);
  const per = j.periods(NOW);
  assert.equal(per.sources.capturedDays, 1);
  assert.ok(per.gaps.length >= 1 && per.gaps[0].weekdays >= 10, "a long run of weekdays with nothing on record is a gap");
  assert.ok(per.gaps.every((g) => g.fromDay > "2026-06-01"));
});

test("the automatic capture reads today's trades from Kite on weekdays, marks the day and saves the snapshot", async () => {
  const { JournalCapture, captureWindow } = require("../journal-capture");
  assert.equal(captureWindow(at("2026-11-16T09:00:00")), false, "before 9:10");
  assert.equal(captureWindow(at("2026-11-16T09:15:00")), true);
  assert.equal(captureWindow(at("2026-11-16T22:30:00")), true, "a late Kite login still saves the day");
  assert.equal(captureWindow(at("2026-11-15T11:00:00")), false, "Sunday");
  const j = freshJournal();
  let connected = false;
  const today = trip("SBIN", "2026-11-16 09:30:00", "2026-11-16 10:00:00", 10, 800, 810); // the same two trades on every read
  const trading = { journal: j, trades: async () => today.map((/** @type {any} */ t) => ({ ...t })) };
  const cap = new JournalCapture(/** @type {any} */ ({ trading, market: { kiteAuth: () => connected }, now: () => at("2026-11-16T11:00:00"), log: { log() {} } }));
  assert.equal(await cap.tick(), null, "not connected: nothing read");
  connected = true;
  const r = await cap.tick();
  assert.deepEqual([surely(r).day, surely(r).trades, surely(r).added, surely(r).error], ["2026-11-16", 2, 2, ""]);
  assert.equal(surely((await cap.tick())).added, 0, "repeats are ignored");
  assert.equal(surely(j.periods(at("2026-11-16T11:00:00")).sources.lastCaptured).day, "2026-11-16");
  assert.ok(Object.keys(j.snapshots().days).length === 1);
  trading.trades = async () => {
    throw new Error("Zerodha session expired");
  };
  assert.match(surely((await cap.tick())).error, /expired/);
});

/* ------------------------------------------- tradebook files: .xlsx and .csv, every column kept */

const { readTradebook } = require("../trading/journal");
const { makeXlsx } = require("./helpers/xlsx-maker");
const { readXlsx } = require("../trading/xlsx");

const CONSOLE_HEAD = ["Symbol", "ISIN", "Trade Date", "Exchange", "Segment", "Series", "Trade Type", "Auction", "Quantity", "Price", "Trade ID", "Order ID", "Order Execution Time"];

test("a Console tradebook .xlsx is read: title rows skipped, Excel dates, every column kept", () => {
  const buf = makeXlsx([
    ["Client ID", "AB1234"],
    ["Tradebook for Equity from 2025-04-01 to 2026-03-31"],
    [],
    CONSOLE_HEAD,
    ["SBIN", "INE062A01020", "2025-06-10", "NSE", "EQ", "EQ", "buy", "false", 10, 800.5, "T1001", "O9001", "2025-06-10T09:31:05"],
    ["SBIN", "INE062A01020", "2025-06-10", "NSE", "EQ", "EQ", "sell", "false", 10, "805.25", "T1002", "O9002", 45818.5625], // an Excel date number: 13:30 IST
    ["NIFTY25JUN24500CE", "", "2025-06-11", "NSE", "FO", "", "buy", "false", 75, 120, "T2001", "O9101", "2025-06-11T10:00:00"],
    ["", "", "", "", "", "", "", "", "", "", "", "", ""],
    ["junk", "", "", "", "", "", "hold", "", 0, 0, "", "", ""],
  ]);
  assert.equal(readXlsx(buf)[0].name, "Equity");
  const r = readTradebook(buf, { file: "abcdef0123456789" });
  assert.equal(r.kind, "xlsx");
  assert.equal(r.error, "");
  assert.equal(r.fills.length, 3);
  assert.equal(r.skipped, 1, "the junk row is counted, the empty one ignored");
  const [b, sOut, fo] = r.fills;
  assert.deepEqual([b.id, b.symbol, b.side, b.qty, b.price, b.isin, b.segment, b.series, b.tradeDate, b.file, b.source], ["k:NSE:T1001", "SBIN", "BUY", 10, 800.5, "INE062A01020", "EQ", "EQ", "2025-06-10", "abcdef0123456789", "console"]);
  assert.equal(new Date(sOut.at + 5.5 * 3600000).toISOString().slice(0, 16), "2025-06-10T13:30");
  assert.equal(fo.exchange, "NFO", "F&O trades are kept apart from equity (no equity charges on them)");
  assert.deepEqual(r.segments.sort(), ["NFO", "NSE"]);
  assert.deepEqual([r.fromDay, r.toDay], ["2025-06-10", "2025-06-11"]);
});

test("CSV tradebooks in other shapes: semicolons, day-first dates, a time with its own date column, UTF-16", () => {
  const semi = "symbol;trade_date;exchange;trade_type;quantity;price;trade_id;order_id;order_execution_time\nINFY;10-06-2025;NSE;BUY;5;1500;X1;Y1;10-06-2025 09:40\nINFY;10-06-2025;NSE;SELL;5;1510;X2;Y2;10-06-2025 14:05:30\n";
  const r = readTradebook(Buffer.from(semi));
  assert.deepEqual([r.kind, r.fills.length, r.fromDay], ["csv", 2, "2025-06-10"]);
  assert.equal(new Date(r.fills[1].at + 5.5 * 3600000).toISOString().slice(11, 19), "14:05:30");
  const split = "symbol,trade_date,trade_type,quantity,price,trade_id,trade_time\nTCS,2025-07-01,buy,1,3900,Z1,09:20:00\n";
  assert.equal(new Date(readTradebook(Buffer.from(split)).fills[0].at + 5.5 * 3600000).toISOString().slice(0, 19), "2025-07-01T09:20:00");
  const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("symbol\ttrade_type\tquantity\tprice\ttrade_id\torder_execution_time\nITC\tbuy\t10\t400\tU1\t2025-07-02T10:00:00\n", "utf16le")]);
  assert.equal(readTradebook(u16).fills[0].symbol, "ITC");
  assert.match(readTradebook(Buffer.from("name,age\nA,3\n")).error, /does not look like a Zerodha Console tradebook/);
  assert.match(readTradebook(Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3])).error, /not an \.xlsx|damaged/);
});

test("fills live one record each; the old journal record is moved out once; a Kite trade and its Console row are one", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-jf-")));
  docs.write("trading/journal.json", { fills: { "k:NSE:T1": { id: "k:NSE:T1", exchange: "NSE", symbol: "SBIN", side: "BUY", qty: 10, price: 800, at: at("2025-06-10T09:31:00"), source: "kite" } }, tags: {} });
  const j = new TradeJournal(docs);
  assert.equal(j.view().fills, 1);
  assert.equal(docs.read("trading/journal.json").fills, undefined, "moved out of the journal record");
  assert.equal(docs.items("journal_fills").length, 1);
  // the same trade again from a Console file: not counted twice
  const csv = `${CONSOLE_HEAD.join(",")}\nSBIN,INE062A01020,2025-06-10,NSE,EQ,EQ,buy,false,10,800,T1,O1,2025-06-10T09:31:00\nSBIN,INE062A01020,2025-06-10,NSE,EQ,EQ,sell,false,10,806,T2,O2,2025-06-10T13:00:00\n`;
  const r = j.importFile(Buffer.from(csv), { name: "fy25.csv", file: "1111222233334444" });
  assert.deepEqual([r.added, r.read], [1, 2]);
  assert.equal(j.trips()[0].pnl, 60);
  const imp = j.view().imports[0];
  assert.deepEqual([imp.name, imp.kind, imp.file, imp.added], ["fy25.csv", "csv", "1111222233334444", 1]);
});

/* ---------------------------------------------------- deeper figures and the retrospective */

const tripAt = (/** @type {string} */ sym, /** @type {string} */ dayStr, /** @type {string} */ inT, /** @type {string} */ outT, /** @type {number} */ qty, /** @type {number} */ buy, /** @type {number} */ sell, product = "MIS") => trip(sym, `${dayStr} ${inT}`, `${dayStr} ${outT}`, qty, buy, sell, product);

test("the deeper figures: day by day, running total and falls, costs by kind, holding time, spread, rolling win rate, mix, health, the period before", () => {
  const j = freshJournal();
  j.ingestKite(/** @type {any} */ ([
    ...tripAt("SBIN", "2026-10-05", "10:05:00", "10:09:00", 100, 800, 806), // +600, 4 min
    ...tripAt("INFY", "2026-10-05", "11:00:00", "11:40:00", 10, 1500, 1480), // −200, 40 min
    ...tripAt("TCS", "2026-10-06", "09:30:00", "13:30:00", 5, 3900, 3920), // +100, 4 h
    ...trip("ITC", "2026-10-06 10:00:00", "2026-10-09 10:00:00", 100, 400, 410, "CNC"), // +1000, overnight
    ...tripAt("SBIN", "2026-09-10", "10:00:00", "10:30:00", 10, 800, 790), // before the period: −100
  ]));
  const p = periodRange("custom", NOW, { from: "2026-10-01", to: "2026-10-31" });
  const a = j.analytics({ from: surely(p).from, to: surely(p).to });
  assert.deepEqual(a.days.map((d) => [d.date, d.trades]), [["2026-10-05", 2], ["2026-10-06", 1], ["2026-10-09", 1]]);
  assert.equal(a.days[0].grossProfit, 600);
  assert.equal(a.days[0].grossLoss, 200);
  assert.equal(a.curve.length, 3);
  assert.ok(a.curve.every((c) => c.drawdown <= 0));
  assert.ok(a.costs.brokerage > 0 && a.costs.stt > 0 && a.costs.dp > 0, "the delivery trade pays the DP charge");
  const hold = Object.fromEntries(a.holding.map((h) => [h.key, h.trades]));
  assert.deepEqual(hold, { lt5: 1, "15to60": 1, gt3h: 1, multi: 1 });
  assert.equal(a.spread.reduce((s, b) => s + b.trades, 0), 4);
  assert.equal(a.rolling[a.rolling.length - 1].n, 4);
  assert.deepEqual(a.mix.map((m) => [m.key, m.trades]), [["intraday", 3], ["delivery", 1]]);
  assert.ok(surely(a.health).score >= 0 && surely(a.health).score <= 100 && surely(a.health).parts.length === 6);
  assert.equal(surely(a.health).enough, false, "4 trades are too few to score with confidence");
  assert.equal(surely(a.prev).trades, 1, "September, the month before");
  assert.ok(surely(a.prev).net < 0);
});

test("the retrospective: a losing period names what went wrong — revenge trades, busy days, a big loss — and what to try; it is saved", () => {
  const j = freshJournal();
  const fills = /** @type {any} */ ([]);
  // three busy days with losses and quick re-entries in the same stock after each loss
  for (const dd of ["2026-11-02", "2026-11-03", "2026-11-04"]) {
    const times = [["10:00", "10:05"], ["10:10", "10:15"], ["10:20", "10:25"], ["10:30", "10:35"], ["10:40", "10:45"], ["10:50", "10:55"], ["11:00", "11:05"]];
    times.forEach(([i, o], k) => fills.push(...tripAt("INFY", dd, `${i}:00`, `${o}:00`, 10, 1500, k % 3 === 0 ? 1503 : 1496)));
  }
  fills.push(...tripAt("SBIN", "2026-11-05", "10:00:00", "14:00:00", 100, 800, 760)); // one big loss
  for (let k = 0; k < 4; k += 1) fills.push(...tripAt("TCS", `2026-11-0${6 + (k % 3)}`, `1${k}:00:00`, `1${k}:20:00`, 5, 3900, 3910));
  j.ingestKite(fills);
  const p = periodRange("month", NOW);
  const r = j.retrospective({ from: surely(p).from, to: surely(p).to, period: { id: surely(p).id, label: surely(p).label, fromDay: surely(p).fromDay, toDay: surely(p).toDay } }, NOW);
  assert.equal(r.verdict, "bad");
  assert.match(r.headline, /^A losing period/);
  const wrong = r.wentWrong.map((x) => x.text).join("\n");
  assert.match(wrong, /You lost money/);
  assert.match(wrong, /jumped back into the same stock within 15 minutes/);
  assert.match(wrong, /very busy day/);
  assert.match(wrong, /One trade lost ₹4,0\d\d \(SBIN/, "the loss after costs");
  assert.match(r.wentWell.map((x) => x.text).join("\n"), /TCS made you/);
  assert.ok(r.stopDoing.length >= 2 && r.tryNext.length >= 2);
  assert.ok(r.tryNext.some((x) => /wait 30 minutes/.test(/** @type {import("./helpers/surely").Having<typeof x, "text">} */ (x).text)));
  assert.match(surely(r.note), /not investment advice/);
  // saved, listed, opened, removed
  assert.equal(j.retros()[0].id, r.id);
  assert.equal(j.retro(r.id).headline, r.headline);
  assert.equal(j.removeRetro(r.id).length, 0);
  // an empty period says so
  const none = j.retrospective(/** @type {any} */ ({ from: Date.parse("2020-01-01T00:00:00+05:30"), to: Date.parse("2020-01-31T23:59:59+05:30"), period: { label: "Jan 2020" } }), NOW);
  assert.equal(none.verdict, "none");
  assert.match(none.headline, /No closed trades/);
});

test("the total profit or loss as a percentage: of the money put into the trades (size at entry price), for the period, each day, each month and each group", () => {
  const { stats, summarize, byMonth } = require("../trading/journal");
  const at = (/** @type {any} */ d, /** @type {string} */ hm) => Date.parse(`${d}T${hm}:00+05:30`);
  const mk = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ entry, /** @type {number} */ exit, /** @type {string} */ day, charges = 0) => {
    const pnl = (side === "long" ? exit - entry : entry - exit) * qty;
    return { symbol, side, qty, maxQty: qty, entryAvg: entry, exitAvg: exit, entryAt: at(day, "10:00"), exitAt: at(day, "11:00"), pnl, charges, brokerage: charges / 2, net: pnl - charges, open: false, intraday: true, holdMin: 60 };
  };
  const trips = /** @type {any} */ ([mk("SBIN", "long", 100, 1000, 1010, "2026-11-12", 50), mk("TCS", "short", 10, 3000, 3030, "2026-11-12", 50), mk("INFY", "long", 50, 1500, 1503, "2026-11-13", 30)]);
  const s = stats(trips);
  assert.equal(s.invested, 100000 + 30000 + 75000, "each trade's size at its entry price, added up");
  assert.equal(s.net, 1000 - 50 - 300 - 50 + 150 - 30);
  assert.equal(s.netPct, Math.round((s.net / s.invested) * 10000) / 100);
  assert.equal(s.grossPct, Math.round(((1000 - 300 + 150) / s.invested) * 10000) / 100);
  const day = s.calendar.find((d) => d.key === "2026-11-12");
  assert.equal(surely(day).invested, 130000);
  assert.equal(surely(day).netPct, Math.round(((1000 - 50 - 300 - 50) / 130000) * 10000) / 100);
  assert.equal(surely(s.by.symbol.find((x) => x.key === "TCS")).netPct, Math.round(((-300 - 50) / 30000) * 10000) / 100, "a short counts its entry value too");
  assert.equal(summarize(trips).netPct, s.netPct);
  assert.equal(byMonth(trips)[0].netPct, s.netPct);
  assert.equal(stats([]).netPct, null, "nothing put in, no percentage");
});

test("per stock, the figures of Zerodha's P&L report: quantity, buy and sell average and value, realised P&L", () => {
  // the screenshot's HINDCOPPER row, rebuilt from two fills: 5,634 bought at 427.59, sold at 428.34 (rounded)
  const trips = roundTrips([fill("2026-11-18T09:20:00", "BUY", 5634, 427.59, "HINDCOPPER"), fill("2026-11-18T10:05:00", "SELL", 5634, 428.34, "HINDCOPPER"), fill("2026-11-19T09:40:00", "SELL", 100, 50, "IDEA"), fill("2026-11-19T10:10:00", "BUY", 100, 49, "IDEA")]).map((t) => ({ ...t, charges: 0, net: t.pnl }));
  const s = stats(/** @type {any} */ (trips));
  const hc = s.by.symbol.find((g) => g.key === "HINDCOPPER");
  assert.deepEqual([surely(hc).qty, surely(hc).buyAvg, surely(hc).buyValue, surely(hc).sellAvg, surely(hc).sellValue, surely(hc).gross], [5634, 427.59, 2409042.06, 428.34, 2413267.56, 4225.5]);
  // a short sells first: its buy value is the cover, its sell value the entry
  const idea = s.by.symbol.find((g) => g.key === "IDEA");
  assert.deepEqual([surely(idea).qty, surely(idea).buyAvg, surely(idea).buyValue, surely(idea).sellAvg, surely(idea).sellValue, surely(idea).gross], [100, 49, 4900, 50, 5000, 100]);
  // the realised P&L is the sell value less the buy value, as in Zerodha's report
  assert.equal(Math.round((surely(hc).sellValue - surely(hc).buyValue) * 100) / 100, surely(hc).gross);
});

test("each charge on its own, and days entered by hand: allowed only where Zerodha has no trades, editable, never on Zerodha's days", () => {
  const j = new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-jm-"))));
  j.add([fill("2026-11-20T09:30:00", "BUY", 100, 1500), fill("2026-11-20T10:30:00", "SELL", 100, 1510)], "kite");
  const v = j.view(/** @type {any} */ ({ period: { fromDay: "2026-11-01", toDay: "2026-11-30" } }));
  const parts = v.chargeParts;
  assert.deepEqual(Object.keys(parts), ["brokerage", "stt", "exchange", "sebi", "gst", "stamp", "dp"]);
  const sum = Object.values(parts).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - v.stats.charges) < 0.05, `the parts add up to the charges: ${sum} vs ${v.stats.charges}`);
  assert.equal(parts.brokerage, 40, "₹20 a side intraday, capped");
  assert.ok(v.trips[0].parts && v.trips[0].parts.stt > 0, "every closed trade carries its own parts");
  // a Zerodha day cannot be entered by hand
  assert.throws(() => j.setManualDay("2026-11-20", { gross: 100 }), (/** @type {Error & { status?: number, code?: string }} */ e) => e.status === 409 && e.code === "zerodha_day");
  // a day with no Zerodha trades can, and its net is its gross less every charge
  const m = j.setManualDay("2026-11-18", { gross: 2500, brokerage: 40, stt: 25.5, exchange: 3.1, gst: 7.8, sebi: 0.1, stamp: 1.5, other: 2, trades: 3, note: "from another broker" }, "owner@example.com", Date.parse("2026-11-23T05:00:00Z"));
  assert.equal(m.charges, 80);
  assert.equal(m.net, 2420);
  assert.equal(m.source, "manual");
  assert.equal(m.updatedAt, null);
  // corrected later
  const m2 = j.setManualDay("2026-11-18", { gross: 2600, brokerage: 40 }, "owner@example.com", Date.parse("2026-11-23T06:00:00Z"));
  assert.equal(m2.net, 2560);
  assert.equal(m2.createdAt, m.createdAt);
  assert.ok(m2.updatedAt);
  assert.deepEqual(j.view(/** @type {any} */ ({ period: { fromDay: "2026-11-01", toDay: "2026-11-30" } })).manualDays.map((x) => x.date), ["2026-11-18"]);
  assert.deepEqual(j.view(/** @type {any} */ ({ period: { fromDay: "2026-12-01", toDay: "2026-12-31" } })).manualDays, []);
  // bad input is refused
  assert.throws(() => j.setManualDay("2026-13-40", {}), /YYYY-MM-DD/);
  assert.throws(() => j.setManualDay("2026-11-17", { brokerage: -5 }), /0 or more/);
  assert.throws(() => j.setManualDay("2099-01-01", {}, "", Date.parse("2026-11-23T05:00:00Z")), /future/);
  // removed
  assert.equal(j.removeManualDay("2026-11-18"), true);
  assert.equal(j.removeManualDay("2026-11-18"), false);
  // a hand-entered day never changes Zerodha's own numbers
  assert.equal(j.view({}).stats.trades, 1);
});

test("day by day for the P&L grid: each day its figures and trades (closed day), hand-entered days apart, filters honoured", () => {
  const j = new TradeJournal(new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-jd-"))));
  j.add(
    [
      fill("2026-11-12T09:30:00", "BUY", 100, 1500, "INFY"),
      fill("2026-11-12T10:30:00", "SELL", 100, 1520, "INFY"), // +2,000 gross
      fill("2026-11-12T11:00:00", "SELL", 50, 800, "SBIN"),
      fill("2026-11-12T11:40:00", "BUY", 50, 790, "SBIN"), // short +500
      fill("2026-11-18T09:20:00", "BUY", 10, 2000, "TCS"),
      fill("2026-11-18T13:20:00", "SELL", 10, 1950, "TCS"), // −500
      fill("2026-11-16T09:20:00", "BUY", 5, 100, "ITC", "CNC"), // still open: not on the grid
      fill("2026-09-01T09:20:00", "BUY", 1, 100, "WIPRO"),
      fill("2026-09-01T09:40:00", "SELL", 1, 101, "WIPRO"), // before the range
    ],
    "kite"
  );
  j.setManualDay("2026-11-05", { gross: 900, brokerage: 40, trades: 2, note: "another broker" }, "owner@example.com", Date.parse("2026-11-23T05:00:00Z"));
  const g = j.days({ fromDay: "2026-11-01", toDay: "2026-11-23" });
  assert.deepEqual(g.days.map((x) => x.date), ["2026-11-12", "2026-11-18"]);
  const d12 = g.days[0];
  assert.equal(d12.trades, 2);
  assert.equal(d12.wins, 2);
  assert.equal(d12.gross, 2500);
  assert.ok(d12.charges > 0 && Math.abs(d12.net - (d12.gross - d12.charges)) < 0.02, "net = realised − charges");
  assert.equal(Math.round((d12.taxes + d12.brokerage) * 100) / 100, d12.charges);
  assert.deepEqual(d12.trips.map((t) => [t.symbol, t.side, t.qty, t.gross]), [["INFY", "long", 100, 2000], ["SBIN", "short", 50, 500]]);
  assert.equal(g.days[1].gross, -500);
  assert.deepEqual(g.manual.map((m) => [m.date, m.gross, m.manual]), [["2026-11-05", 900, true]]);
  assert.deepEqual([g.totals.days, g.totals.green, g.totals.red, g.totals.trades, g.totals.gross], [2, 1, 1, 3, 2000]);
  // filters: the short side only
  assert.deepEqual(j.days({ fromDay: "2026-11-01", toDay: "2026-11-23", side: "short" }).days.map((x) => [x.date, x.gross]), [["2026-11-12", 500]]);
  // a trade counts on the IST day it was closed: the range edges are IST days
  assert.deepEqual(j.days({ fromDay: "2026-11-18", toDay: "2026-11-18" }).days.map((x) => x.date), ["2026-11-18"]);
});

test("intraday brokerage per executed order, as Zerodha charges it: ₹20 or 0.03% an order; an order across two trips is split", () => {
  const of = (/** @type {string} */ time, /** @type {string} */ side, /** @type {number} */ qty, /** @type {number} */ price, /** @type {string} */ orderId) => ({ ...fill(time, side, qty, price, "LT"), orderId });
  // one buy order, two sell orders: 3 orders, not one a side
  const [t] = roundTrips([of("2026-11-12T09:20:00", "BUY", 100, 1000, "B1"), of("2026-11-12T10:00:00", "SELL", 50, 1010, "S1"), of("2026-11-12T10:30:00", "SELL", 50, 1012, "S2")]);
  assert.equal(t.orders, 3);
  // B1 ₹1,00,000 → ₹20 (cap); S1 ₹50,500 → ₹15.15; S2 ₹50,600 → ₹15.18
  assert.equal(Math.round(surely(t.orderBrokerage) * 100) / 100, 50.33);
  assert.ok(charges(t) > charges({ ...t, orderBrokerage: null }), "more than the old one-order-a-side estimate");
  // one order fills in three parts: still one order, one ₹20
  const [u] = roundTrips([of("2026-11-12T09:20:00", "BUY", 40, 1000, "B9"), of("2026-11-12T09:20:01", "BUY", 30, 1000, "B9"), of("2026-11-12T09:20:02", "BUY", 30, 1000, "B9"), of("2026-11-12T11:00:00", "SELL", 100, 1005, "S9")]);
  assert.equal(u.orders, 2);
  assert.equal(Math.round(surely(u.orderBrokerage) * 100) / 100, 40);
  // a sell order of 150 closes a 100 long and opens a 50 short: its ₹20 is shared 2 : 1
  const [a, b] = roundTrips([of("2026-11-12T09:20:00", "BUY", 100, 1000, "B2"), of("2026-11-12T10:00:00", "SELL", 150, 1010, "S3"), of("2026-11-12T11:00:00", "BUY", 50, 1000, "B3")]);
  assert.equal(Math.round(surely(a.orderBrokerage) * 100) / 100, 33.33); // 20 (B2) + 20 × 100/150
  assert.equal(Math.round(surely(b.orderBrokerage) * 100) / 100, 21.67); // 20 × 50/150 + 15 (B3: ₹50,000 × 0.03%)
  // without order ids (an old import) the estimate is one order a side, as before
  const [old] = roundTrips([fill("2026-11-12T09:20:00", "BUY", 100, 1000), fill("2026-11-12T10:00:00", "SELL", 100, 1010)]);
  assert.equal(old.orderBrokerage, null);
});

test("history back to FY 2017-18 (6 Dec 2026): a Console tradebook of that year is read, listed as its own year and kept from Zerodha's calculator", () => {
  const j = freshJournal();
  const head = "symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time";
  const rows = [head];
  let n = 7000;
  for (const d of ["2017-04-03", "2017-11-08", "2018-03-28"]) {
    rows.push(`SBIN,INE062A01020,${d},NSE,EQ,EQ,buy,false,100,290.50,${(n += 1)},B${n},${d}T09:31:10`);
    rows.push(`SBIN,INE062A01020,${d},NSE,EQ,EQ,sell,false,100,292.10,${(n += 1)},S${n},${d}T14:02:44`);
  }
  const r = j.importCsv(rows.join("\n"));
  assert.deepEqual([r.added, r.skipped, r.fromDay, r.toDay], [6, 0, "2017-04-03", "2018-03-28"]);
  // an older Console layout (tradingsymbol, day-first dates) is read too
  assert.equal(j.importCsv("trade_date,tradingsymbol,exchange,segment,trade_type,quantity,price,order_id,trade_id,order_execution_time\n12-09-2017,TATASTEEL,NSE,EQ,BUY,50,640,9001,9101,12-09-2017 10:05:00\n12-09-2017,TATASTEEL,NSE,EQ,SELL,50,636.40,9002,9102,12-09-2017 11:40:00").added, 2);
  // a trade of today, captured from Kite
  j.ingestKite(trip("INFY", "2026-11-16 09:30:00", "2026-11-16 10:30:00", 10, 1500, 1510));
  const per = j.periods(NOW);
  assert.equal(per.firstDay, "2017-04-03");
  assert.equal(per.ratesFrom, "2020-07-01");
  // every financial year from 2017-18 is listed: the picker and the P&L-by-day year list read these
  const fy17 = per.fys.find((f) => f.id === "fy-2017");
  assert.deepEqual([surely(fy17).label, surely(fy17).fromDay, surely(fy17).toDay, surely(fy17).trades], ["FY 2017-18", "2017-04-01", "2018-03-31", 4]);
  assert.equal(per.fys[per.fys.length - 1].id, "fy-2017");
  assert.ok(per.months.some((m) => m.month === "2017-09" && m.fy === 2017));
  // that year on its own, as the Journal shows it
  const fy = periodRange("fy-2017", NOW);
  const year = j.trips({ from: surely(fy).from, to: surely(fy).to }).filter((t) => !t.open);
  assert.deepEqual(year.map((t) => t.symbol), ["SBIN", "TATASTEEL", "SBIN", "SBIN"]);
  assert.deepEqual(year.map((t) => t.pnl), [160, -180, 160, 160]);
  // Zerodha's calculator prices at today's rates: only the 2026 orders go to it, never the 2017-18 ones
  const q = j.chargeQueue(1000);
  assert.deepEqual(q.map((x) => x.day), ["2026-11-16", "2026-11-16"]);
});

test("1 Jan 2027: a new fill works out its own stock only, and the journal is the same as one worked out afresh", () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (/** @type {string | any[]} */ xs) => xs[Math.floor(rnd() * xs.length)];
  const t0 = Date.parse("2026-11-02T09:20:00+05:30");
  const docs = () => ({ d: /** @type {Record<string, any>} */ ({}), /**
     * @param {string | number} n
     * @param {any} f
     */
 /**
     * @param {string | number} n
     * @param {any} f
     */
 read(n, f) { return this.d[n] === undefined ? f : this.d[n]; }, /**
     * @param {string | number} n
     * @param {any} v
     */
 /**
  * @param {string | number} n
  * @param {any} v
  */
 write(n, v) { this.d[n] = v; } }); // prettier-ignore
  const live = new TradeJournal(docs());
  const all = [];
  for (let i = 0; i < 260; i++) {
    const day = Math.floor(i / 12);
    const one = { id: `t${i}`, orderId: `o${i}`, symbol: pick(["SBIN", "INFY", "TCS", "ITC"]), exchange: rnd() < 0.85 ? "NSE" : "BSE", side: rnd() < 0.5 ? "BUY" : "SELL", qty: pick([5, 10, 10, 15]), price: 100 + Math.floor(rnd() * 50), at: t0 + day * 86400000 + (i % 12) * 600000, product: pick(["MIS", "CNC", ""]), source: "console" };
    all.push(one);
    live.add([one], "kite");
    if (i % 5) continue;
    const fresh = new TradeJournal(docs());
    fresh.add(all, "kite");
    assert.deepEqual(live.trips({}), fresh.trips({}), `after ${i + 1} fills`);
    assert.deepEqual(live.unmatched(), fresh.unmatched());
  }
  assert.ok(live.trips({}).length > 40 && live.unmatched().length > 0);
});
