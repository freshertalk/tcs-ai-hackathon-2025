"use strict";
// Ten at 8 AM (server/morningten.js): the evening run scores, learns and prepares; 8:00 AM publishes with the morning's
// cues and needs no Zerodha session; a missed evening is caught up; the published list is scored against every liquid
// stock; and without stored bars there is no list, with the reason said. Made-up prices check the mechanics only.

const { surely } = require("./helpers/surely");
const test = require("node:test");
const assert = require("node:assert/strict");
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
const { MorningTen, buildUp, basicLevels, betaOf, reasonsOf, LISTS, INPUTS, MODEL } = require("../morningten");
const COSTS = require("../market/costs");
const { stock, weekdays } = require("./helpers/synthdaily");
const { bars5 } = require("./helpers/synthbars");

const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);
const DATES = weekdays(702);
const FRI = DATES[699]; // 2023-09-08
const MON = DATES[700]; // 2023-09-11
const TUE = DATES[701];
const BANKS = ["HDFCBANK", "ICICIBANK", "SBIN", "AXISBANK", "KOTAKBANK", "INDUSINDBK"];

function memDocs() {
  const docs = new Map();
  const items = new Map();
  const cold = new Map();
  const tbl = (/** @type {any} */ n) => items.get(n) || items.set(n, new Map()).get(n);
  return {
    cold,
    read: (/** @type {any} */ n, f = null) => (docs.has(n) ? JSON.parse(JSON.stringify(docs.get(n))) : f),
    write: (/** @type {any} */ n, /** @type {any} */ v) => docs.set(n, JSON.parse(JSON.stringify(v))),
    items: (/** @type {any} */ n) => [...tbl(n).values()],
    putItems: (/** @type {any} */ n, /** @type {any[]} */ list) => list.forEach((x) => tbl(n).set(x.id, JSON.parse(JSON.stringify(x)))),
    removeItems: (/** @type {any} */ n, /** @type {any[]} */ ids) => ids.forEach((id) => tbl(n).delete(id)),
    coldPut: async (/** @type {any} */ n, /** @type {any} */ id, /** @type {any} */ v) => cold.set(`${n}/${id}`, JSON.parse(JSON.stringify(v))),
    coldGet: async (/** @type {any} */ n, /** @type {any} */ id) => cold.get(`${n}/${id}`) || null,
  };
}

// a bench record with the day's range lines measured (the average-range rule's own lines), as the call card reads it
const BENCH = { available: true, range: { model: { leader: "adr", lines: { adr: { up: [0.4, 0.6, 1], down: [0.4, 0.6, 1] } }, har: { har: null, hargap: null } } } };

function boot({ stocks = 48, cut = 700, now = at(FRI, "18:00"), withWide = true, withDaily = true, bench = BENCH, pickFrom = null } = {}) {
  // six banks that move far more than the rest, so the sector limit has something to limit
  const symbols = [...BANKS, ...Array.from({ length: stocks - BANKS.length }, (_, j) => `S${j}`)];
  const all = new Map(symbols.map((s, j) => [s, stock(702, 3000 + j, { mode: "vol", base: /** @type {any} */ (BANKS.includes(s) ? 0.03 : 0.008 + (j % 7) * 0.001) })]));
  const state = { cut, kite: true, gift: true, gapPct: 0.5, now, forecasts: 0, futures: 0 };
  const docs = memDocs();
  const daily = {
    days: (/** @type {any} */ s) => (withDaily && all.has(s) ? surely(all.get(s)).days.slice(0, state.cut) : null),
    status: () => ({ stocks: symbols.length, kept: withDaily ? symbols.length : 0, sessions: state.cut, to: withDaily ? DATES[state.cut - 1] : "" }),
  };
  const wide = withWide ? { bars: async (/** @type {string | any[]} */ s) => bars5(30, 40 + s.length), status: () => ({ stocks: symbols.length }) } : null;
  const market = {
    marketForecast: async () => {
      state.forecasts += 1;
      return {
        available: true,
        headline: "NSE likely to see a gap-up open (+0.50%); the day leans UP (70% agree)",
        lean: { word: "up", agreement: 70, firm: true, score: 40 },
        open: { gapPct: state.gapPct, expected: 20100, label: "a gap-up open (+0.50%)", basis: state.gift && state.kite ? "GIFT Nifty +0.50% against the NSE future's close: it trades through the night." : "No GIFT Nifty reading: the S&P 500's +1.00% × about 0.3." },
        sectors: [{ sector: "IT", bias: "tailwind", why: "Nasdaq +1.2%" }],
        cautions: [],
        markets: [{ id: "spx", name: "S&P 500", changePct: 1 }],
      };
    },
    futuresBoard: async () => {
      state.futures += 1;
      return { available: true, at: new Date(state.now).toISOString(), rows: BANKS.map((s, k) => ({ symbol: s, future: `${s}23SEPFUT`, token: 900 + k, expiry: "2023-09-28", last: 100, oi: 5e6 + k })) };
    },
    futureDaily: async (/** @type {number} */ token) => [
      { t: "2023-09-05", c: 98, oi: 4.4e6 },
      { t: "2023-09-06", c: 99, oi: 4.5e6 },
      { t: "2023-09-07", c: 100, oi: 4.6e6 + token },
      { t: "2023-09-08", c: 103, oi: 5.2e6 + token },
    ],
  };
  /**
   * @type {number[]}
   */
  const changes = [];
  const ten = new MorningTen(/** @type {any} */ ({ docs: docs, market: market, daily: daily, wide: wide, universe: () => symbols, pickFrom, bench: () => bench, kiteOn: () => state.kite, onChange: () => changes.push(1), now: () => state.now, log: { log() {}, error() {} } }));
  return { ten, docs, state, all, symbols, changes };
}

test("open interest against the price, in a trader's words; the daily levels; a stock's move against the market", () => {
  assert.equal(must(buildUp({ pricePct: 2, oiPct: 6 })).label, "long build-up");
  assert.equal(must(buildUp({ pricePct: -2, oiPct: 6 })).label, "short build-up");
  assert.equal(must(buildUp({ pricePct: 2, oiPct: -6 })).label, "short covering");
  assert.equal(must(buildUp({ pricePct: -2, oiPct: -6 })).label, "long unwinding");
  assert.equal(must(buildUp({ pricePct: 2, oiPct: 1 })).label, "little change");
  assert.equal(must(buildUp({ pricePct: 2, oiPct: 6, near: 2 })).label, "near expiry", "roll-over distorts open interest in the last sessions");
  assert.equal(buildUp({ pricePct: /** @type {any} */ (null), oiPct: 6 }), null);
  const days = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, o: 100, h: 110, l: 90, c: 100, v: 1 }));
  days[29] = { ...days[29], h: 104, l: 98, c: 102 };
  const lv = must(basicLevels(days));
  assert.deepEqual([lv.high, lv.low, lv.close], [104, 98, 102]);
  assert.equal(lv.pivot, 101.33); // (104 + 98 + 102) / 3, on the step of a stock under 250 rupees (a paisa)
  assert.equal(lv.r1, 104.67);
  assert.equal(lv.s1, 98.67);
  assert.deepEqual([lv.high20, lv.low20], [110, 90]);
  assert.equal(basicLevels(days.slice(0, 10)), null);
  // a stock that moves twice the market every session has a beta of 2
  const m = new Map();
  const two = [{ date: "x0", c: 100 }];
  for (let i = 1; i <= 60; i += 1) {
    const r = (i % 2 ? 1 : -1) * 0.01;
    m.set(`x${i}`, r);
    two.push({ date: `x${i}`, c: two[i - 1].c * Math.exp(2 * r) });
  }
  assert.ok(Math.abs(must(betaOf(/** @type {any} */ (two), /** @type {any} */ (m))) - 2) < 1e-9);
  assert.equal(betaOf(/** @type {any} */ (two.slice(0, 20)), /** @type {any} */ (m)), null, "too few sessions to say");
  const rs = reasonsOf(/** @type {any} */ ({ expRangePct: 4, rangeX: 1.4, usualRangePct: 2.9, low68Pct: 2.5, high68Pct: 6, facts: { rangeX: 1.8, volumeX: 2.1, narrow7: false, closeAt: 0.9, gapPct: 0.2, movePct: 3.1, weekPct: 5 }, oi: { label: "long build-up", note: "new long positions were added as the price rose", oiPct: 6.2, pricePct: 3.1 }, trend: { state: "up", agree: 4, of: 5, age: 12 } }));
  assert.match(rs[0], /about 4% from high to low, 1\.4 times its usual 2\.9%/);
  assert.ok(rs.some((s) => /range was 1\.8 times its usual, on 2\.1 times its usual volume/.test(s)));
  assert.ok(rs.some((s) => /Closed near the session's high/.test(s)));
  assert.ok(rs.some((s) => /open interest \+6\.2% with the price \+3\.10%: long build-up/.test(s)));
  assert.ok(rs.some((s) => /trend as it stands: up \(4 of 5 readings\), for 12 sessions/.test(s)));
});

test("a stock under the exchange's surveillance is not in the ten; one named after the draft was made leaves it at 8:00 AM (30 Dec 2026)", async () => {
  const b = boot();
  const flagged = new Set();
  b.ten.flagOf = (/** @type {any} */ s) => (flagged.has(s) ? { text: "On NSE's surveillance list ASM." } : null);
  b.ten.groups = () => [{ id: "all", name: "All", group: "g", symbols: b.symbols }];
  await b.ten.night({ trigger: "a test" });
  const first = b.ten.list(MON).picks[0].symbol;
  flagged.add(first);
  b.state.now = at(MON, "08:00");
  const rec = await b.ten.publish();
  assert.equal(rec.stage, "final");
  assert.equal(rec.picks.length, 10, "the next one moves up");
  assert.ok(!rec.picks.some((/** @type {any} */ p) => p.symbol === first) && !rec.groups.all.symbols.includes(first));
  // published: a name that comes later in the day does not change the day's list
  flagged.add(rec.picks[0].symbol);
  assert.equal((await b.ten.publish()).picks.length, 10);
  // and when the list cannot be made again, it goes out without the stock
  const c = boot();
  await c.ten.night({ trigger: "a test" });
  const bad = c.ten.list(MON).picks[0].symbol;
  c.ten.flagOf = (/** @type {any} */ s) => (s === bad ? { text: "x" } : null);
  c.ten.prepare = async () => {
    throw new Error("no bars");
  };
  c.state.now = at(MON, "08:00");
  const nine = await c.ten.publish();
  assert.deepEqual([nine.picks.length, nine.picks[0].rank, nine.picks.some((/** @type {any} */ p) => p.symbol === bad)], [9, 1, false]);
});

test("the ten are chosen only from the NIFTY 100, while the model still learns from every stock of the universe", async () => {
  // the "NIFTY 100" here: twenty of the quieter stocks and two of the far-moving banks
  const hundred = ["SBIN", "AXISBANK", ...Array.from({ length: 20 }, (_, j) => `S${j}`)];
  const b = boot({ pickFrom: /** @type {any} */ (() => hundred.map((x) => x.toLowerCase())) });
  // 1 Jan 2027: what the day's delivery says ("accumulation") was asked for under a name it never had, and no stock showed it
  const { readingOf } = require("../market/delivery");
  const day = { changePct: 3, delivPct: 62, avgDelivPct: 45, volume: 2e6, avgVolume: 1e6 };
  b.ten.delivery = /** @type {any} */ ({ forSymbol: () => ({ available: true, asOf: "2023-09-08", avgDelivPct: 45, last: { delivPct: 62, vsAvgDelivery: 1.38 }, reading: readingOf(day) }) });
  await b.ten.night({ trigger: "a test" });
  const rec = b.ten.list(MON);
  assert.equal(rec.picks.length, 10);
  assert.deepEqual(rec.picks[0].delivery, { pct: 62, avgPct: 45, vsAvg: 1.38, asOf: "2023-09-08", reading: "accumulation" });
  for (const p of [...rec.picks, ...rec.reserves]) assert.ok(hundred.includes(p.symbol), `${p.symbol} is not in the NIFTY 100`);
  assert.ok(!["HDFCBANK", "ICICIBANK", "KOTAKBANK", "INDUSINDBK"].some((x) => rec.picks.some((/** @type {any} */ p) => p.symbol === x)), "the banks outside the list are never picked, however far they move");
  assert.deepEqual(rec.universe.pickFrom, { name: "NIFTY 100", members: 22, ranked: rec.universe.pickFrom.ranked });
  assert.ok(rec.universe.pickFrom.ranked >= 10 && rec.universe.pickFrom.ranked <= 22);
  assert.equal(b.docs.read(MODEL).stocks, 48, "the model learned from all 48 stocks, not just the 22");
  // an empty list (NSE unread and no stored copy) leaves the choice as it was: any stock of the universe
  const open = boot({ pickFrom: /** @type {any} */ (() => []) });
  await open.ten.night({ trigger: "a test" });
  assert.equal(open.ten.list(MON).universe.pickFrom, null);
  assert.ok(open.ten.list(MON).picks.some((/** @type {any} */ p) => ["HDFCBANK", "ICICIBANK", "KOTAKBANK", "INDUSINDBK"].includes(p.symbol)));
  // a list none of whose stocks has a stored history: no list, and the reason said
  const none = boot({ pickFrom: /** @type {any} */ (() => ["NOSUCH1", "NOSUCH2"]) });
  await assert.rejects(() => none.ten.night({ trigger: "a test" }), /None of the NIFTY 100 stocks could be ranked/);
});

test("the evening run learns and prepares ten stocks for the next trading day, with levels, trend and reasons", async () => {
  const b = boot();
  assert.equal(b.ten.behind(), "the model has not been learned yet");
  assert.equal(b.ten.view().list, null);
  assert.match(b.ten.view().why, /Not learned yet/);
  const out = await b.ten.night({ trigger: "a test" });
  assert.equal(out.session, MON, "Friday evening prepares Monday");
  assert.equal(b.ten.behind(), "", "nothing left to do tonight");
  const m = b.docs.read(MODEL);
  assert.equal(m.available, true);
  assert.equal(m.to, FRI);
  assert.equal(m.rows.find((/** @type {any} */ r) => r.id === "inplay:activity").verdict, "beats the average-range rule");
  const rec = b.ten.list(MON);
  assert.equal(rec.stage, "draft");
  assert.equal(rec.barsTo, FRI);
  assert.equal(rec.stale, false);
  assert.equal(rec.picks.length, 10);
  assert.equal(rec.reserves.length, 5);
  assert.equal(rec.proven.activity, true);
  assert.equal(rec.proven.direction, false);
  // the widest expected range first; no more than three from one sector, though six banks move most
  for (let k = 1; k < rec.picks.length; k += 1) assert.ok(rec.picks[k - 1].expRangePct >= rec.picks[k].expRangePct);
  const banks = [...rec.picks, ...rec.reserves].filter((p) => BANKS.includes(p.symbol));
  assert.equal(banks.length, 3);
  assert.deepEqual(rec.picks.map((/** @type {any} */ p) => p.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const p of rec.picks) {
    assert.ok(p.levels && p.levels.high > p.levels.low && p.levels.r1 > p.levels.pivot && p.levels.pivot > p.levels.s1, p.symbol);
    assert.deepEqual([p.plan.upAbove, p.plan.downBelow], [p.levels.high, p.levels.low]);
    assert.ok(["up", "down", "sideways"].includes(p.trend.state));
    assert.ok(p.reasons.length >= 2 && /from high to low/.test(p.reasons[0]));
    assert.equal(p.lean, null, "no lean is named while the direction model has found nothing");
    assert.equal(p.leanProven, false);
    assert.ok(p.beta === null || (p.beta >= 0 && p.beta <= 3));
    // the call card's level map and likely high and low, from the stored 5-minute bars
    assert.ok(p.range && p.range.high.p68 > p.range.from && p.range.low.p68 < p.range.from, p.symbol);
    assert.ok(p.zones && Array.isArray(p.zones.resistances) && Array.isArray(p.zones.supports));
  }
  // the futures' open interest of the picks that have a future, and every stock future's kept for later learning
  const bank = rec.picks.find((/** @type {any} */ p) => BANKS.includes(p.symbol));
  assert.equal(bank.oi.label, "long build-up");
  assert.ok(bank.reasons.some((/** @type {string} */ s) => /Futures open interest \+\d/.test(s)));
  const kept = await b.docs.coldGet(INPUTS, FRI);
  assert.equal(kept.futures.length, 6);
  assert.ok(b.changes.length > 0, "the pages are told");
  // the page
  const v = b.ten.view();
  assert.equal(v.session, MON);
  assert.equal(v.forToday, false);
  assert.equal(v.list.picks.length, 10);
  assert.equal(v.record.sessions, 0);
  assert.equal(must(v.model).rows.length, 4);
  // the brief for the home page: the ten with their essentials, and nothing claimed that the list does not hold
  const brief = b.ten.brief();
  assert.equal(brief.picks.length, 10);
  assert.equal(brief.session, MON);
  assert.equal(brief.stage, "draft");
  assert.equal(brief.barsTo, FRI);
  assert.equal(brief.record, null, "no list has been scored yet");
  assert.deepEqual(brief.picks.map((/** @type {any} */ p) => p.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  for (const p of brief.picks) {
    const full = rec.picks.find((/** @type {any} */ x) => x.symbol === p.symbol);
    assert.equal(p.upAbove, full.plan.upAbove);
    assert.equal(p.downBelow, full.plan.downBelow);
    assert.equal(p.expRangePct, full.expRangePct);
    assert.equal(p.expOpen, null, "no cue has been read before 8:00 AM");
  }
  assert.ok(JSON.stringify(brief).length < 4000, "small enough for the home page");
});

test("8:00 AM on a trading day publishes with the morning's cues; not before, not twice, not on a weekend", async () => {
  const b = boot();
  await b.ten.night();
  b.state.kite = false; // the Zerodha session ended in the early morning: 8:00 AM needs none
  b.state.now = at(MON, "07:59");
  assert.equal(b.ten.publishDue(), "");
  await b.ten.tick();
  assert.equal(b.ten.list(MON).stage, "draft");
  b.state.now = at(MON, "08:00");
  assert.equal(b.ten.publishDue(), "today's list has not been published");
  await b.ten.tick();
  const rec = b.ten.list(MON);
  assert.equal(rec.stage, "final");
  assert.equal(rec.publishedAt, new Date(at(MON, "08:00")).toISOString());
  assert.equal(rec.cues.available, true);
  assert.equal(rec.cues.gapPct, 0.5);
  assert.equal(rec.cues.gift, false, "no GIFT Nifty without Zerodha: the overseas closes stand in");
  assert.equal(rec.cues.lean.word, "up");
  for (const p of rec.picks) {
    const b1 = p.beta === null ? 1 : p.beta;
    assert.ok(Math.abs(p.expOpen.gapPct - 0.5 * b1) < 0.011, p.symbol);
    assert.equal(p.reasons.filter((/** @type {string} */ s) => s.startsWith("This morning:")).length, 1);
  }
  assert.equal(b.ten.publishDue(), "");
  assert.equal(b.ten.view().forToday, true);
  assert.equal(b.ten.view().phase, "before the open");
  // Zerodha connects at 8:40: the cues are read once more (GIFT Nifty now), and the reason is replaced, not repeated
  b.state.now = at(MON, "08:40");
  b.state.kite = true;
  b.state.gapPct = 0.8;
  const before = b.state.forecasts;
  await b.ten.tick();
  const again = b.ten.list(MON);
  assert.equal(again.cues.gift, true);
  assert.equal(again.cues.gapPct, 0.8);
  assert.equal(again.cues.refreshed, true);
  assert.equal(again.publishedAt, rec.publishedAt, "published once");
  assert.ok(again.picks.every((/** @type {any} */ p) => p.reasons.filter((/** @type {string} */ s) => s.startsWith("This morning:")).length === 1));
  await b.ten.tick();
  assert.equal(b.state.forecasts, before + 1, "and not read again every minute");
  // the morning's cues are kept with the day's inputs
  assert.equal((await b.docs.coldGet(INPUTS, FRI)).cues.gapPct, 0.5);
  // a Saturday
  b.state.now = at("2023-09-16", "08:05");
  assert.equal(b.ten.publishDue(), "");
  assert.equal(await b.ten.publish(), null);
});

test("the evening after: the published list is scored against every liquid stock, then the next list is prepared", async () => {
  const b = boot();
  await b.ten.night();
  b.state.now = at(MON, "08:00");
  await b.ten.tick();
  assert.equal(b.ten.behind(), "", "nothing to do until the day's bars are in");
  b.state.now = at(MON, "18:00");
  b.state.cut = 701; // Monday's bars are stored
  assert.equal(b.ten.behind(), `the bars to ${MON} have not been learned from`);
  const out = await b.ten.night();
  assert.equal(out.scored, 1);
  assert.equal(out.session, TUE);
  const rec = b.ten.list(MON);
  assert.equal(rec.outcome.picks, 10);
  for (const p of rec.picks) {
    const d = surely(b.all.get(p.symbol)).days[700];
    assert.equal(p.outcome.rangePct, Math.round(((d.h - d.l) / d.o) * 10000) / 100);
    assert.equal(p.outcome.ocPct, Math.round((d.c / d.o - 1) * 10000) / 100);
    assert.equal(p.outcome.upBroke, d.h > p.plan.upAbove);
  }
  assert.ok(rec.outcome.all >= 40 && rec.outcome.allRangePct > 0);
  assert.ok(rec.outcome.rangePct > rec.outcome.allRangePct, "the stocks planted to move most did");
  const s = b.ten.summary();
  assert.equal(s.sessions, 1);
  assert.equal(s.wider, 1);
  assert.equal(/** @type {any[]} */ (must(s.days)[0].picks).length, 10);
  assert.match(s.note, /A few sessions prove nothing/);
  assert.equal(s.leanAnyPct, null, "no lean, nothing to compare");
  // a lean is told beside its yardstick: how often any stock of that day's list went the same way (31 Dec 2026)
  const said = b.ten.list(MON);
  const moved = said.picks.filter((/** @type {any} */ p) => p.outcome.ocPct !== 0);
  const fell = moved.filter((/** @type {any} */ p) => p.outcome.ocPct < 0);
  const one = moved.find((/** @type {any} */ p) => p.outcome.ocPct < 0) || moved[0];
  one.lean = "down";
  one.outcome.leanRight = one.outcome.ocPct < 0;
  Object.assign(said.outcome, { leanCalls: 1, leanRight: one.outcome.leanRight ? 1 : 0 });
  b.ten._save(said);
  assert.equal(b.ten.summary().leanAnyPct, Math.round((fell.length / moved.length) * 1000) / 10);
  assert.equal(b.ten.list(TUE).stage, "draft");
  assert.equal(b.ten.behind(), "");
  assert.equal(b.docs.read(MODEL).to, MON);
  // a model learned by an earlier version is learned again, although no new bar has come in
  const kept = b.docs.read(MODEL);
  b.docs.write(MODEL, { ...kept, model: { ...kept.model, version: "inplay-v1" } });
  assert.match(b.ten.behind(), /has to be learned again/);
});

test("a missed evening is caught up at 8:00 AM from what is stored, and old bars are said to be old", async () => {
  const b = boot({ cut: 699 }); // the bars end on Thursday: Zerodha was not connected after Friday's close
  b.state.now = at(MON, "08:00");
  b.state.kite = false;
  assert.equal(b.ten.list(MON), null);
  await b.ten.tick();
  const rec = b.ten.list(MON);
  assert.equal(rec.stage, "final");
  assert.equal(rec.barsTo, DATES[698]);
  assert.equal(rec.stale, true);
  assert.equal(rec.picks.length, 10);
  assert.equal(rec.picks[0].oi, null, "no open interest without Zerodha");
});

test("without stored bars there is no list, and the page says why", async () => {
  const b = boot({ withDaily: false });
  assert.equal(b.ten.behind(), "", "nothing to learn from yet: the evening run is not started for nothing");
  await assert.rejects(() => b.ten.night(), /Only 0 NIFTY 500 stocks have a stored daily history yet/);
  const v = b.ten.view();
  assert.equal(v.list, null);
  assert.match(v.error, /fills itself in the evening while Zerodha is connected/);
  assert.equal(v.job, null, "a failed run leaves nothing marked as running");
  await assert.rejects(() => b.ten.prepare(), /has not been learned yet/);
  // without the 5-minute bars the list is still made, with the daily levels
  const d = boot({ withWide: false });
  await d.ten.night();
  const p = d.ten.list(MON).picks[0];
  assert.ok(p.levels && p.range === null && p.zones === null);
  // and before the bench has measured the day's range, no likely high and low is drawn
  const e = boot({ bench: /** @type {any} */ (null) });
  await e.ten.night();
  assert.equal(e.ten.list(MON).picks[0].range, null);
  assert.ok(e.ten.list(MON).picks[0].levels);
});

test("older lists keep each pick's essentials and outcome only", async () => {
  const b = boot();
  await b.ten.night();
  const full = b.ten.list(MON);
  const older = Array.from({ length: 8 }, (_, k) => ({ ...JSON.parse(JSON.stringify(full)), id: `2023-08-${String(10 + k).padStart(2, "0")}`, session: `2023-08-${String(10 + k).padStart(2, "0")}`, stage: "final", outcome: { picks: 10, rangePct: 3, allRangePct: 2, inBand: 6, leanCalls: 0, leanRight: 0 } }));
  b.docs.putItems(LISTS, older);
  b.ten._tidy();
  const lists = b.docs.items(LISTS).sort((x, y) => (x.id < y.id ? 1 : -1));
  assert.equal(lists.length, 9);
  assert.ok(lists.slice(0, 5).every((r) => !r.slim && r.picks[0].reasons));
  assert.ok(lists.slice(5).every((r) => r.slim && !r.picks[0].reasons && r.picks[0].plan && r.picks[0].expRangePct > 0));
  assert.equal(b.ten.summary().sessions, 8);
});

test("8 Dec 2026: a ten for each stock group, cut from the same ranking; the page and the brief show the chosen group", async () => {
  const hundred = ["SBIN", "AXISBANK", ...Array.from({ length: 20 }, (_, j) => `S${j}`)];
  const b = boot({ pickFrom: /** @type {any} */ (() => hundred) });
  const banks = { id: "niftybank", name: "NIFTY BANK", group: "Indices eligible in derivatives", symbols: [...BANKS] };
  const quiet = { id: "niftyit", name: "NIFTY IT", group: "Sectoral indices", symbols: Array.from({ length: 30 }, (_, j) => `S${j + 10}`) };
  b.ten.groups = () => [{ id: "nifty100", name: "NIFTY 100", group: "Broad market indices", symbols: hundred }, banks, quiet];
  await b.ten.night({ trigger: "a test" });
  const rec = b.ten.list(MON);
  assert.ok(rec.groups && rec.groups.niftybank && rec.groups.niftyit);
  // a one-sector group has no "three from one sector" cap: all six banks may be listed
  assert.ok(rec.groups.niftybank.symbols.length > 3, "more than three from one sector");
  for (const s of rec.groups.niftybank.symbols) assert.ok(BANKS.includes(s));
  for (const s of rec.groups.niftyit.symbols) assert.ok(quiet.symbols.includes(s));
  assert.equal(rec.groups.niftyit.symbols.length, 10);
  // the default group is the list itself; a stock in two groups is detailed once
  for (const s of Object.keys(rec.details)) assert.ok(!rec.picks.some((/** @type {any} */ p) => p.symbol === s));
  // 31 Dec 2026: the default group too, name by name: with a stock held in reserve among its ten the page showed nine, without a word
  for (const id of Object.keys(rec.groups)) assert.equal(b.ten.groupPicks(rec, id).picks.length, rec.groups[id].symbols.length, id);
  const v = b.ten.view({ group: "niftybank" });
  assert.equal(v.group.chosen, "niftybank");
  assert.equal(v.list.group.name, "NIFTY BANK");
  assert.deepEqual(v.list.picks.map((/** @type {any} */ p) => p.rank), v.list.picks.map((/** @type {any} */ _, /** @type {number} */ k) => k + 1));
  assert.ok(v.list.picks.every((/** @type {any} */ p) => p.levels && p.reasons && p.reasons.length));
  assert.ok(v.group.choices.some((c) => c.id === "niftyit" && c.ready));
  assert.equal(must(v.group.choices.find((c) => c.default)).id, "nifty100");
  assert.equal(b.ten.view().list.picks[0].symbol, rec.picks[0].symbol, "no group: the list as before");
  const br = b.ten.brief({ group: "niftyit" });
  assert.equal(br.group.id, "niftyit");
  assert.ok(br.picks.every((/** @type {any} */ p) => quiet.symbols.includes(p.symbol)));
  assert.ok(Array.isArray(br.choices) && br.choices.length === 3);
  // an unknown group: the default list, said to be missing
  const odd = b.ten.view({ group: "niftynothing" });
  assert.equal(odd.group.missing, true);
  assert.equal(odd.list.picks[0].symbol, rec.picks[0].symbol);
  // the morning cues reach the group-only stocks too
  b.state.now = at(MON, "08:00");
  await b.ten.publish({ trigger: "a test" });
  const pub = b.ten.list(MON);
  for (const p of Object.values(pub.details)) assert.ok(p.expOpen && p.expOpen.price > 0, p.symbol);
  // a list prepared before the groups existed gets them by the catch-up, from the same bars
  b.state.now = at(FRI, "18:00");
  const old = boot({ pickFrom: /** @type {any} */ (() => hundred) });
  await old.ten.night({ trigger: "a test" });
  assert.equal(old.ten.groupsBehind(), "");
  old.ten.groups = b.ten.groups;
  assert.match(old.ten.groupsBehind(), /3 stock groups/);
  await old.ten.fillGroups({ trigger: "a test" });
  assert.ok(old.ten.list(MON).groups.niftybank);
  assert.equal(old.ten.groupsBehind(), "");
});

test("1 Jan 2027: a side's record for the one list is counted at prices an order could have had, never at the official open", async () => {
  const b = boot();
  await b.ten.night();
  b.state.now = at(MON, "08:00");
  await b.ten.tick();
  const rec = b.ten.list(MON);
  rec.picks[0].lean = "up";
  rec.picks[1].lean = "down";
  rec.picks[2].lean = "up"; // no 5-minute bars of it that day
  b.ten._save(rec);
  const [a, c, d] = rec.picks.map((/** @type {any} */ p) => p.symbol);
  const loaded = { stocks: b.symbols.map((s) => ({ symbol: s, days: surely(b.all.get(s)).days.slice(0, 701), moves: s === a ? new Map([[MON, 1.5]]) : s === c ? new Map([[MON, 0.8]]) : null })) };
  assert.equal(b.ten.score({ loaded: /** @type {any} */ (loaded) }), 1);
  const cost = COSTS.roundTripPct();
  const r = must(b.ten.asList(TUE) || b.ten.asList(MON));
  assert.deepEqual([r.record.long.n, r.record.short.n], [1, 1], "the third is left out, not counted at the open");
  assert.ok(Math.abs(/** @type {NonNullable<typeof r.record.long.avg>} */ (r.record.long.avg) - (1.5 - cost)) < 0.006 && Math.abs(/** @type {NonNullable<typeof r.record.short.avg>} */ (r.record.short.avg) - (-0.8 - cost)) < 0.006, JSON.stringify(r.record));
  // its bars come later: the record is filled in
  must(loaded.stocks.find((s) => s.symbol === d)).moves = new Map([[MON, -1]]);
  b.ten.score({ loaded: /** @type {any} */ (loaded) });
  assert.equal(must(b.ten.asList(MON)).record.long.n, 2);
});
