"use strict";
// The call card: every horizon has the same fields, unproven layers give no made-up probability, the first card of a
// session is kept once, and kept calls are scored on the close h sessions later. Synthetic prices check mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
const CC = require("../market/callcard");
const DF = require("../market/dailyfc");
const FB = require("../market/forecastbench");
const { CallCards, COLLECTION } = require("../callcard");
const { bandTick } = require("../market/ticks");
const { surely } = require("./helpers/surely");

/**
 * @param {number} seed
 */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * n weekday sessions of 75 five-minute bars from 9:15 IST, a gentle random walk.
 * @param {number} n
 */
function bars5(n, seed = 7, start = "2026-06-01") {
  const r = rng(seed);
  const out = [];
  let c = 500;
  const d = new Date(`${start}T00:00:00Z`);
  let made = 0;
  while (made < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const t0 = Date.parse(`${d.toISOString().slice(0, 10)}T09:15:00+05:30`);
      for (let k = 0; k < 75; k += 1) {
        const o = c;
        c = Math.max(1, c * (1 + (r() - 0.5) * 0.004));
        out.push({ t: t0 + k * 300000, o, h: Math.max(o, c) * 1.0008, l: Math.min(o, c) * 0.9992, c, v: 1000 + Math.round(r() * 500) });
      }
      made += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/**
 * @param {import("../types/market").Bar[]} bars
 */
function benchRecord(bars) {
  const rep = DF.bench([{ symbol: "AAA", days: DF.dailyOf(bars) }, { symbol: "BBB", days: DF.dailyOf(bars5(120, 11)) }]);
  return { at: "2026-12-03T20:00:00Z", rows: [], daily: rep };
}

function memDocs() {
  const items = new Map();
  return {
    items: (/** @type {any} */ name) => [...(items.get(name) || new Map()).values()],
    putItems: (/** @type {any} */ name, /** @type {any} */ list) => {
      if (!items.has(name)) items.set(name, new Map());
      for (const r of list) items.get(name).set(r.id, r);
    },
    read: () => null,
    write: () => {},
  };
}

test("every horizon carries the same fields, and an unproven layer gives no probability for today", () => {
  const bars = bars5(120);
  const card = CC.compose({ symbol: "AAA", bars, bench: benchRecord(bars), now: bars[bars.length - 1].t });
  assert.equal(card.available, true);
  assert.deepEqual(card.horizons.map((h) => h.id), ["intraday", "day", "week", "month"]);
  for (const h of card.horizons) {
    for (const k of ["direction", "probability", "range68", "range90", "entry", "stop", "invalidation", "targets", "reasons", "proven", "layer", "verdict"]) assert.ok(k in h, `${h.id} lacks ${k}`);
    assert.ok(Array.isArray(h.reasons) && h.reasons.length > 0);
    assert.equal(h.proven, false); // nothing beats anything on a made-up random walk
    if (h.range68 && h.range90) assert.ok(h.range90.low <= h.range68.low && h.range68.high <= h.range90.high);
    if (h.direction && h.stop !== null) {
      const up = h.direction === "up";
      assert.ok(up ? surely(h.stop) < surely(h.entry).low : surely(h.stop) > surely(h.entry).high, `${h.id}: the stop is on the wrong side`);
      assert.ok(surely(h.targets).every((t) => (up ? t.price > surely(h.entry).high : t.price < surely(h.entry).low)), `${h.id}: a target is on the wrong side`);
    }
  }
  assert.equal(card.horizons[0].probability, null); // edge-v1 has no bench pass here
});

test("with no bench record the card still shows today, says 'not measured yet', and adds no daily horizons", () => {
  const bars = bars5(30);
  const card = CC.compose({ symbol: "AAA", bars, bench: null });
  assert.equal(card.horizons.length, 1);
  assert.equal(card.horizons[0].verdict, "not measured yet");
});

test("too few bars says so", () => {
  const card = CC.compose({ symbol: "AAA", bars: bars5(1).slice(0, 40) });
  assert.equal(card.available, false);
});

test("the first card of a session is kept once; kept calls are scored on the close h sessions later", async () => {
  const all = bars5(140);
  const cutDay = 120 * 75; // the card is made after 120 sessions; 20 more come later
  const docs = memDocs();
  let nowMs = all[cutDay - 1].t + 3600000;
  const history = { bars: () => all.filter((b) => b.t <= nowMs), record: () => true };
  const bench = benchRecord(all.slice(0, cutDay));
  const svc = new CallCards(/** @type {any} */ ({ docs, history: () => history, bench: () => bench, now: () => nowMs, log: { error() {} } }));
  const card = await svc.card("AAA");
  assert.equal(card.available, true);
  const kept = docs.items(COLLECTION);
  assert.deepEqual(kept.map((r) => r.h).sort((a, z) => a - z), [1, 5, 21]);
  svc._cache.clear();
  await svc.card("AAA");
  assert.equal(docs.items(COLLECTION).length, 3, "kept once per session");

  // 20 sessions later: the 1- and 5-session calls are scored, the 21-session call waits
  nowMs = all[all.length - 1].t + 86400000;
  const res = await svc.score();
  assert.equal(res.scored, 2);
  const day = docs.items(COLLECTION).find((r) => r.h === 1);
  const close = surely(DF.dailyOf(all).find((d) => d.date > day.date)).c;
  assert.equal(day.actual.close, close);
  assert.equal(typeof day.actual.in68, "boolean");
  assert.ok(!docs.items(COLLECTION).find((r) => r.h === 21).actual);

  // the forecast bench reads them like any other engine's calls
  const calls = docs.items(COLLECTION).flatMap(FB.fromCallcard);
  assert.deepEqual(calls.map((c) => c.engine).sort(), ["callcard:day", "callcard:week"]);
  const live = svc.live();
  assert.equal(surely(live.rows.find((r) => r.h === 1)).scored, 1);
});

test("a bad symbol is refused", async () => {
  const svc = new CallCards(/** @type {any} */ ({ docs: memDocs() }));
  await assert.rejects(() => svc.card("../x"), (/** @type {Error & { status?: number }} */ e) => e.status === 400);
});

test("a set-up today gives entry, stop, invalidation and targets on the right sides; a bench pass gives its measured chance", () => {
  const TE = require("../market/traderedge");
  const bars = bars5(120);
  const real = TE.signals;
  TE.signals = (_raw, /** @type {any} */ { X }) => {
    const i = X.n - 3;
    const c = X.b[i].c;
    return [{ i, side: "short", stop: c * 1.004, rr: 2, id: "value-revert", key: "value-revert", tag: "range·normal", why: ["Made-up reason."] }];
  };
  try {
    const bench = { rows: [{ id: "edge:value-revert", verdict: "passes the bench", why: "made up", latest: { hitPct: 47.5 } }] };
    const card = CC.compose({ symbol: "AAA", bars, bench });
    const t = card.horizons[0];
    assert.equal(t.direction, "down");
    assert.equal(t.setup, "Back inside yesterday's value area, in a ranging market");
    assert.equal(t.probability, 0.48);
    assert.equal(t.proven, true);
    assert.ok(surely(t.stop) > surely(t.entry).high && t.invalidation === t.stop);
    assert.ok(surely(t.targets)[0].price < surely(t.entry).low && surely(t.targets)[1].price < surely(t.targets)[0].price);
    assert.equal(surely(t.targets)[1].rr, 2);
    assert.match(surely(t.reasons)[0], /^Back inside yesterday's value area/);
  } finally {
    TE.signals = real;
  }
});

test("daily-v2 takes a horizon on the card only where the bench says it leads; v1 keeps the rest", () => {
  const D2 = require("../market/dailyfc2");
  const bars = bars5(120);
  const bench = benchRecord(bars);
  const stocks = [{ symbol: "AAA", days: DF.dailyOf(bars) }, { symbol: "BBB", days: DF.dailyOf(bars5(120, 11)) }];
  /** @type {any} */ (bench).daily2 = D2.bench(stocks);
  // pretend the week horizon led (the real decision is the bench's)
  for (const r of /** @type {any} */ (bench).daily2.rows) r.leads = r.h === 5;
  const card = CC.compose({ symbol: "AAA", bars, bench });
  const by = Object.fromEntries(card.horizons.map((h) => [h.id, h]));
  assert.equal(by.week.layer, "daily-v2");
  assert.equal(by.day.layer, "daily-v1");
  assert.equal(by.month.layer, "daily-v1");
});

test("the card carries the level map and the day's range: drawn without the bench's figures, measured only with them", () => {
  const LM = require("../market/levelmap");
  const bars = bars5(120);
  const now = bars[bars.length - 1].t;
  const bare = CC.compose({ symbol: "AAA", bars, bench: benchRecord(bars), now });
  assert.equal(surely(bare.levels).available, true);
  assert.equal(surely(bare.levels).forSession, "today");
  assert.equal(surely(bare.levels).measured, false);
  assert.ok(surely(surely(bare.levels).supports).length + surely(surely(bare.levels).resistances).length > 0);
  assert.ok([...surely(surely(bare.levels).supports), ...surely(surely(bare.levels).resistances)].every((z) => !z.proven && z.holdPct === null));
  assert.equal(surely(bare.range).available, false);
  assert.match(surely(surely(bare.range).reason), /Not measured yet/);
  // with the bench's figures
  const acc = LM.newAcc();
  LM.benchStock(acc, "AAA", bars);
  LM.benchStock(acc, "BBB", bars5(120, 11));
  const bench = { ...benchRecord(bars), levels: LM.report(acc), range: { model: { leader: "adr", lines: { adr: { up: [0.4, 0.6, 1], down: [0.4, 0.6, 1] } }, har: { har: null, hargap: null } } } };
  const card = CC.compose({ symbol: "AAA", bars, bench: /** @type {any} */ (bench), now });
  assert.equal(surely(card.levels).measured, true);
  assert.equal(surely(card.range).available, true);
  assert.equal(surely(card.range).methodId, "adr");
  assert.equal(surely(card.range).forSession, "today");
  assert.ok(surely(surely(card.range).low).p90 < surely(surely(card.range).low).half && surely(surely(card.range).low).half < surely(surely(card.range).from) && surely(surely(card.range).from) < surely(surely(card.range).high).half && surely(surely(card.range).high).half < surely(surely(card.range).high).p90);
  // the horizons are exactly what they were without the new sections
  assert.deepEqual(card.horizons, bare.horizons);
  // the next morning before the open: both are for the next session
  const next = CC.compose({ symbol: "AAA", bars, bench: /** @type {any} */ (bench), now: now + 18 * 3600 * 1000 });
  assert.equal(surely(next.levels).forSession, "the next session");
  assert.equal(surely(next.range).forSession, "the next session");
  assert.match(surely(surely(next.range).fromWhat), /last close/);
});

test("the trend block: shown from the long daily bars, kept as its own calls, and it takes a horizon only where the bench says it leads", async () => {
  const TF = require("../market/trendfc");
  const { days: synthDays, rng: r2, gauss } = require("./helpers/synthbars");
  const rr = r2(99);
  const common = Array.from({ length: 900 }, () => gauss(rr) * 0.008);
  const long = Array.from({ length: 20 }, (_, j) => ({ symbol: `S${j}`, days: synthDays(900, 1000 + j, /** @type {any} */ ({ common })) }));
  const trend = await TF.bench(long, { compare: false });
  assert.equal(trend.available, true);
  const bars = bars5(120);
  const now = bars[bars.length - 1].t;
  const plain = benchRecord(bars);
  const days = long[0].days;

  // no trend measurement yet, or no long bars: the block says why, and every horizon is exactly as before
  const before = CC.compose({ symbol: "AAA", bars, bench: plain, now });
  assert.equal(surely(before.trend).available, false);
  assert.match(surely(surely(before.trend).reason), /Not measured yet/);
  const bench = { ...plain, trend };
  const noBars = CC.compose({ symbol: "AAA", bars, bench: /** @type {any} */ (bench), now });
  assert.equal(surely(noBars.trend).available, false);
  assert.match(surely(surely(noBars.trend).reason), /could not be read/);
  assert.deepEqual(noBars.horizons, before.horizons);
  assert.match(surely(surely(CC.compose(/** @type {any} */ ({ symbol: "AAA", bars, bench: { ...plain, trend: { available: false, reason: "No long daily history saved yet.", rows: [] } }, days, now })).trend).reason), /No long daily history/);

  // with both: the block is there, and (leading nowhere) it changes no horizon
  const card = CC.compose({ symbol: "AAA", bars, days, bench: /** @type {any} */ (bench), now });
  assert.equal(surely(card.trend).available, true);
  assert.equal(surely(card.trend).layer, "trend-v1");
  assert.ok(["up", "down", "sideways"].includes(surely(surely(card.trend).state)));
  assert.equal(surely(surely(card.trend).votes).length, 5);
  assert.ok(surely(surely(card.trend).agree) >= 3 && surely(surely(card.trend).agree) <= 5 && surely(surely(card.trend).age) >= 1);
  assert.ok(["none", "possible", "likely"].includes(surely(surely(card.trend).change).level));
  assert.ok(["calm", "turbulent"].includes(surely(surely(card.trend).market).state));
  assert.deepEqual(surely(surely(card.trend).ahead).map((a) => a.id), ["month", "2month"]);
  for (const a of surely(surely(card.trend).ahead)) {
    assert.equal(a.proven, false, "random walks prove nothing");
    assert.ok(surely(a.range68).low < a.from && a.from < surely(a.range68).high && surely(a.range90).low < surely(a.range68).low);
    assert.ok(a.direction === null ? a.probability === null : surely(a.probability) >= 0.55);
  }
  assert.equal(surely(surely(card.trend).warning).matters, false);
  assert.deepEqual(card.horizons, before.horizons);

  // pretend the week led (the real decision is the bench's): trend-v1 takes that horizon and no other
  const led = { ...bench, trend: { ...trend, rows: trend.rows.map((r) => ({ ...r, leads: r.h === 5, verdict: r.h === 5 ? TF.BEATS : r.verdict, strict: r.h === 5 ? { pass: true } : r.strict })) } };
  const by = Object.fromEntries(CC.compose(/** @type {any} */ ({ symbol: "AAA", bars, days, bench: led, now })).horizons.map((h) => [h.id, h]));
  assert.equal(by.week.layer, "trend-v1");
  assert.equal(by.week.proven, true);
  assert.match(surely(by.week.probabilityNote), /never fitted on/);
  assert.equal(by.day.layer, "daily-v1");
  assert.equal(by.month.layer, "daily-v1");
  assert.deepEqual(by.day, Object.fromEntries(before.horizons.map((h) => [h.id, h])).day);
  for (const k of ["direction", "probability", "range68", "range90", "entry", "stop", "targets", "reasons", "tradeable"]) assert.ok(k in by.week, k);

  // the service reads the market's daily candles, keeps the block's outlooks apart from the horizons' calls
  const docs = memDocs();
  /**
   * @type {string[]}
   */
  const asked = [];
  const market = {
    candles: async (/** @type {any} */ symbol, /** @type {string} */ interval) => {
      asked.push(interval);
      if (interval === "day") return { candles: days.map((d) => ({ t: d.date, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v })) };
      return { candles: [] };
    },
  };
  const history = { bars: () => bars, record: () => true };
  const svc = new CallCards(/** @type {any} */ ({ docs, market, history: () => history, bench: () => bench, now: () => now, log: { error() {} } }));
  const made = await svc.card("AAA");
  assert.ok(asked.includes("day"));
  assert.equal(surely(made.trend).available, true);
  const kept = docs.items(COLLECTION);
  assert.deepEqual(kept.filter((r) => r.trend).map((r) => r.h).sort((a, z) => a - z), [21, 42]);
  assert.deepEqual(kept.filter((r) => !r.trend).map((r) => r.h).sort((a, z) => a - z), [1, 5, 21]);
  assert.ok(kept.filter((r) => r.trend).every((r) => /\|T(21|42)$/.test(r.id) && r.layer === "trend-v1" && r.targets.length === 0));
  // today's bar comes from the 5-minute bars: the outlook starts from the price now
  assert.equal(surely(surely(made.trend).ahead)[0].from, /** @type {import("./helpers/surely").With<typeof made, "price">} */ (made).price);
  const live = svc.live();
  assert.deepEqual(live.rows.map((r) => r.kept), [1, 1, 1]);
  assert.deepEqual(live.trend.map((r) => [r.h, r.kept]), [[21, 1], [42, 1]]);
  // the forecast bench never counts an outlook as a horizon's call
  assert.deepEqual(kept.filter((r) => r.trend).map((r) => ({ ...r, actual: { movePct: 1 } })).flatMap(FB.fromCallcard), []);
  // without a trend measurement the daily candles are not asked for at all
  asked.length = 0;
  const bare = new CallCards(/** @type {any} */ ({ docs: memDocs(), market, history: () => history, bench: () => plain, now: () => now, log: { error() {} } }));
  assert.equal(surely((await bare.card("AAA")).trend).available, false);
  assert.ok(!asked.includes("day"));
});

test("8 Dec 2026: each horizon says which history the model in use learned from", () => {
  const { learnedFrom } = require("../market/callcard");
  assert.equal(learnedFrom(/** @type {any} */ (null), "daily"), "");
  assert.equal(learnedFrom(/** @type {any} */ ({ daily: { available: true, from: "2025-12-05" } }), "daily"), "the year of daily bars from 2025-12-05");
  assert.equal(learnedFrom(/** @type {any} */ ({ daily: { available: true, from: "2016-12-05", source: { id: "long-3y", from: "2022-08-01" } } }), "daily"), "daily bars from 2022-08-01");
  assert.match(learnedFrom(/** @type {any} */ ({ daily2: { available: true, source: { id: "long-3y+500", from: "2022-08-01" } } }), "daily2"), /with more NIFTY 500 stocks/);
  assert.equal(learnedFrom(/** @type {any} */ ({ trend: { available: true } }), "trend"), "all of the saved long daily history");
  assert.equal(learnedFrom(/** @type {any} */ ({ trend: { available: true, window: { label: "3 years" } } }), "trend"), "the last 3 years of daily bars at each refit");
  assert.equal(learnedFrom(/** @type {any} */ ({ trend: { available: false } }), "trend"), "");
});

test("31 Dec 2026: a set-up counts once its bar has closed, and its stop is never on the wrong side of the entry", () => {
  const TE = require("../market/traderedge");
  let seen = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const all = bars5(40, seed);
    for (const s of TE.signals(null, { X: TE.readings(all) })) {
      if (s.i < 800) continue;
      const cut = all.slice(0, s.i + 1);
      const at = cut[s.i].t;
      const today = (/** @type {number} */ now) => CC.compose({ symbol: "AAA", bars: cut, now }).horizons.find((h) => h.id === "intraday");
      const done = today(at + 300000);
      if (surely(done).setup) {
        seen += 1;
        const up = surely(done).direction === "up";
        assert.ok(up ? surely(surely(done).stop) < surely(surely(done).entry).low : surely(surely(done).stop) > surely(surely(done).entry).high, `${seed}: ${JSON.stringify([surely(done).entry, surely(done).stop])}`);
        assert.ok(cut[s.i].c >= surely(surely(done).entry).low - 0.01 && cut[s.i].c <= surely(surely(done).entry).high + 0.01, "at the close of the bar that made it");
        // 2 Jan 2027: and every price of the plan is one the exchange takes
        const plan = [surely(surely(done).entry).low, surely(surely(done).entry).high, surely(done).stop, ...surely(surely(done).targets).map((t) => t.price)];
        for (const p of plan.map(Number)) assert.ok(Math.abs(p / bandTick(p) - Math.round(p / bandTick(p))) < 1e-6, `${p} is off the price step`);
      }
      const forming = today(at + 60000);
      assert.ok(!surely(forming).setup || !surely(surely(forming).reasons)[0].includes(new Date(at + 19800000).toISOString().slice(11, 16)), "a bar still forming makes none");
    }
  }
  assert.ok(seen > 5, `${seen} set-ups looked at`);
});

test("a kept call is due once its own session has closed, not on the calendar day before it can be scored", () => {
  const item = (/** @type {string} */ date, /** @type {number} */ h) => ({ id: `${date}|${h}`, symbol: "AAA", date, h, from: 100 });
  const docs = { items: () => [item("2026-12-30", 1), item("2026-12-24", 5)], putItems() {} };
  const at = (/** @type {string} */ day) => new CallCards(/** @type {any} */ ({ docs, history: () => null, bench: () => null, now: () => Date.parse(`${day}T18:00:00+05:30`), log: { error() {} } })).due().map((r) => r.h);
  assert.deepEqual(at("2026-12-31"), []); // the 31st's close is read from the 1st on; Christmas and the week end are no sessions
  assert.deepEqual(at("2027-01-01"), [1]);
  assert.deepEqual(at("2027-01-02"), [1, 5]);
});

test("2 Jan 2027: a call whose closes never come is set aside after a fortnight, counted neither way; a newer call past the stored bars is asked for", async () => {
  const docs = memDocs();
  const day = 86400000;
  let nowMs = Date.parse("2026-11-20T18:00:00+05:30");
  const row = (/** @type {string} */ date) => ({ id: `AAA|${date}|1`, symbol: "AAA", date, h: 1, horizon: "day", from: 100, direction: "up", low68: 98, high68: 102, low90: 95, high90: 105 });
  docs.putItems(COLLECTION, [row("2026-11-16")]);
  const quiet = { error() {} };
  const svc = new CallCards(/** @type {any} */ ({ docs, history: () => null, market: { candles: async () => ({ candles: [] }) }, now: () => nowMs, log: quiet }));
  assert.deepEqual(await svc.score(), { scored: 0, waiting: 1 });
  nowMs += 30 * day;
  assert.deepEqual(await svc.score(), { scored: 0, waiting: 0 });
  assert.equal(svc.due().length, 0);
  assert.equal(docs.items(COLLECTION)[0].actual, undefined);
  assert.equal(surely(svc.live().rows.find((r) => r.h === 1)).scored, 0);

  const all = bars5(10, 7, "2026-11-02"); // stored to 13 November
  const two = memDocs();
  two.putItems(COLLECTION, [row("2026-11-10"), row("2026-11-16")]);
  let asked = 0;
  const candle = (/** @type {string} */ t) => ({ t: `${t}T00:00:00+0530`, o: 100, h: 101, l: 99, c: 100 });
  const days = ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16", "2026-11-17"];
  nowMs = Date.parse("2026-11-20T18:00:00+05:30");
  const s2 = new CallCards(/** @type {any} */ ({ docs: two, history: () => ({ bars: () => all, record: () => true }), market: { candles: async () => ((asked += 1), { candles: days.map(candle) }) }, now: () => nowMs, log: quiet }));
  assert.deepEqual(await s2.score(), { scored: 2, waiting: 0 });
  assert.equal(asked, 1);
});
