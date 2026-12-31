"use strict";
// The call card: every horizon has the same fields, unproven layers give no made-up probability, the first card of a
// session is kept once, and kept calls are scored on the close h sessions later. Synthetic prices check mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
const CC = require("../market/callcard");
const DF = require("../market/dailyfc");
const FB = require("../market/forecastbench");
const { CallCards, COLLECTION } = require("../callcard");

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** n weekday sessions of 75 five-minute bars from 9:15 IST, a gentle random walk. */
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

function benchRecord(bars) {
  const rep = DF.bench([{ symbol: "AAA", days: DF.dailyOf(bars) }, { symbol: "BBB", days: DF.dailyOf(bars5(120, 11)) }]);
  return { at: "2026-12-03T20:00:00Z", rows: [], daily: rep };
}

function memDocs() {
  const items = new Map();
  return {
    items: (name) => [...(items.get(name) || new Map()).values()],
    putItems: (name, list) => {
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
      assert.ok(up ? h.stop < h.entry.low : h.stop > h.entry.high, `${h.id}: the stop is on the wrong side`);
      assert.ok(h.targets.every((t) => (up ? t.price > h.entry.high : t.price < h.entry.low)), `${h.id}: a target is on the wrong side`);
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
  const svc = new CallCards({ docs, history: () => history, bench: () => bench, now: () => nowMs, log: { error() {} } });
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
  const close = DF.dailyOf(all).find((d) => d.date > day.date).c;
  assert.equal(day.actual.close, close);
  assert.equal(typeof day.actual.in68, "boolean");
  assert.ok(!docs.items(COLLECTION).find((r) => r.h === 21).actual);

  // the forecast bench reads them like any other engine's calls
  const calls = docs.items(COLLECTION).flatMap(FB.fromCallcard);
  assert.deepEqual(calls.map((c) => c.engine).sort(), ["callcard:day", "callcard:week"]);
  const live = svc.live();
  assert.equal(live.rows.find((r) => r.h === 1).scored, 1);
});

test("a bad symbol is refused", async () => {
  const svc = new CallCards({ docs: memDocs() });
  await assert.rejects(() => svc.card("../x"), (e) => e.status === 400);
});

test("a set-up today gives entry, stop, invalidation and targets on the right sides; a bench pass gives its measured chance", () => {
  const TE = require("../market/traderedge");
  const bars = bars5(120);
  const real = TE.signals;
  TE.signals = (_raw, { X }) => {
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
    assert.ok(t.stop > t.entry.high && t.invalidation === t.stop);
    assert.ok(t.targets[0].price < t.entry.low && t.targets[1].price < t.targets[0].price);
    assert.equal(t.targets[1].rr, 2);
    assert.match(t.reasons[0], /^Back inside yesterday's value area/);
  } finally {
    TE.signals = real;
  }
});

test("daily-v2 takes a horizon on the card only where the bench says it leads; v1 keeps the rest", () => {
  const D2 = require("../market/dailyfc2");
  const bars = bars5(120);
  const bench = benchRecord(bars);
  const stocks = [{ symbol: "AAA", days: DF.dailyOf(bars) }, { symbol: "BBB", days: DF.dailyOf(bars5(120, 11)) }];
  bench.daily2 = D2.bench(stocks);
  // pretend the week horizon led (the real decision is the bench's)
  for (const r of bench.daily2.rows) r.leads = r.h === 5;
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
  assert.equal(bare.levels.available, true);
  assert.equal(bare.levels.forSession, "today");
  assert.equal(bare.levels.measured, false);
  assert.ok(bare.levels.supports.length + bare.levels.resistances.length > 0);
  assert.ok([...bare.levels.supports, ...bare.levels.resistances].every((z) => !z.proven && z.holdPct === null));
  assert.equal(bare.range.available, false);
  assert.match(bare.range.reason, /Not measured yet/);
  // with the bench's figures
  const acc = LM.newAcc();
  LM.benchStock(acc, "AAA", bars);
  LM.benchStock(acc, "BBB", bars5(120, 11));
  const bench = { ...benchRecord(bars), levels: LM.report(acc), range: { model: { leader: "adr", lines: { adr: { up: [0.4, 0.6, 1], down: [0.4, 0.6, 1] } }, har: { har: null, hargap: null } } } };
  const card = CC.compose({ symbol: "AAA", bars, bench, now });
  assert.equal(card.levels.measured, true);
  assert.equal(card.range.available, true);
  assert.equal(card.range.methodId, "adr");
  assert.equal(card.range.forSession, "today");
  assert.ok(card.range.low.p90 < card.range.low.half && card.range.low.half < card.range.from && card.range.from < card.range.high.half && card.range.high.half < card.range.high.p90);
  // the horizons are exactly what they were without the new sections
  assert.deepEqual(card.horizons, bare.horizons);
  // the next morning before the open: both are for the next session
  const next = CC.compose({ symbol: "AAA", bars, bench, now: now + 18 * 3600 * 1000 });
  assert.equal(next.levels.forSession, "the next session");
  assert.equal(next.range.forSession, "the next session");
  assert.match(next.range.fromWhat, /last close/);
});

test("the trend block: shown from the long daily bars, kept as its own calls, and it takes a horizon only where the bench says it leads", async () => {
  const TF = require("../market/trendfc");
  const { days: synthDays, rng: r2, gauss } = require("./helpers/synthbars");
  const rr = r2(99);
  const common = Array.from({ length: 900 }, () => gauss(rr) * 0.008);
  const long = Array.from({ length: 20 }, (_, j) => ({ symbol: `S${j}`, days: synthDays(900, 1000 + j, { common }) }));
  const trend = await TF.bench(long, { compare: false });
  assert.equal(trend.available, true);
  const bars = bars5(120);
  const now = bars[bars.length - 1].t;
  const plain = benchRecord(bars);
  const days = long[0].days;

  // no trend measurement yet, or no long bars: the block says why, and every horizon is exactly as before
  const before = CC.compose({ symbol: "AAA", bars, bench: plain, now });
  assert.equal(before.trend.available, false);
  assert.match(before.trend.reason, /Not measured yet/);
  const bench = { ...plain, trend };
  const noBars = CC.compose({ symbol: "AAA", bars, bench, now });
  assert.equal(noBars.trend.available, false);
  assert.match(noBars.trend.reason, /could not be read/);
  assert.deepEqual(noBars.horizons, before.horizons);
  assert.match(CC.compose({ symbol: "AAA", bars, bench: { ...plain, trend: { available: false, reason: "No long daily history saved yet.", rows: [] } }, days, now }).trend.reason, /No long daily history/);

  // with both: the block is there, and (leading nowhere) it changes no horizon
  const card = CC.compose({ symbol: "AAA", bars, days, bench, now });
  assert.equal(card.trend.available, true);
  assert.equal(card.trend.layer, "trend-v1");
  assert.ok(["up", "down", "sideways"].includes(card.trend.state));
  assert.equal(card.trend.votes.length, 5);
  assert.ok(card.trend.agree >= 3 && card.trend.agree <= 5 && card.trend.age >= 1);
  assert.ok(["none", "possible", "likely"].includes(card.trend.change.level));
  assert.ok(["calm", "turbulent"].includes(card.trend.market.state));
  assert.deepEqual(card.trend.ahead.map((a) => a.id), ["month", "2month"]);
  for (const a of card.trend.ahead) {
    assert.equal(a.proven, false, "random walks prove nothing");
    assert.ok(a.range68.low < a.from && a.from < a.range68.high && a.range90.low < a.range68.low);
    assert.ok(a.direction === null ? a.probability === null : a.probability >= 0.55);
  }
  assert.equal(card.trend.warning.matters, false);
  assert.deepEqual(card.horizons, before.horizons);

  // pretend the week led (the real decision is the bench's): trend-v1 takes that horizon and no other
  const led = { ...bench, trend: { ...trend, rows: trend.rows.map((r) => ({ ...r, leads: r.h === 5, verdict: r.h === 5 ? TF.BEATS : r.verdict, strict: r.h === 5 ? { pass: true } : r.strict })) } };
  const by = Object.fromEntries(CC.compose({ symbol: "AAA", bars, days, bench: led, now }).horizons.map((h) => [h.id, h]));
  assert.equal(by.week.layer, "trend-v1");
  assert.equal(by.week.proven, true);
  assert.match(by.week.probabilityNote, /never fitted on/);
  assert.equal(by.day.layer, "daily-v1");
  assert.equal(by.month.layer, "daily-v1");
  assert.deepEqual(by.day, Object.fromEntries(before.horizons.map((h) => [h.id, h])).day);
  for (const k of ["direction", "probability", "range68", "range90", "entry", "stop", "targets", "reasons", "tradeable"]) assert.ok(k in by.week, k);

  // the service reads the market's daily candles, keeps the block's outlooks apart from the horizons' calls
  const docs = memDocs();
  const asked = [];
  const market = {
    candles: async (symbol, interval) => {
      asked.push(interval);
      if (interval === "day") return { candles: days.map((d) => ({ t: d.date, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v })) };
      return { candles: [] };
    },
  };
  const history = { bars: () => bars, record: () => true };
  const svc = new CallCards({ docs, market, history: () => history, bench: () => bench, now: () => now, log: { error() {} } });
  const made = await svc.card("AAA");
  assert.ok(asked.includes("day"));
  assert.equal(made.trend.available, true);
  const kept = docs.items(COLLECTION);
  assert.deepEqual(kept.filter((r) => r.trend).map((r) => r.h).sort((a, z) => a - z), [21, 42]);
  assert.deepEqual(kept.filter((r) => !r.trend).map((r) => r.h).sort((a, z) => a - z), [1, 5, 21]);
  assert.ok(kept.filter((r) => r.trend).every((r) => /\|T(21|42)$/.test(r.id) && r.layer === "trend-v1" && r.targets.length === 0));
  // today's bar comes from the 5-minute bars: the outlook starts from the price now
  assert.equal(made.trend.ahead[0].from, made.price);
  const live = svc.live();
  assert.deepEqual(live.rows.map((r) => r.kept), [1, 1, 1]);
  assert.deepEqual(live.trend.map((r) => [r.h, r.kept]), [[21, 1], [42, 1]]);
  // the forecast bench never counts an outlook as a horizon's call
  assert.deepEqual(kept.filter((r) => r.trend).map((r) => ({ ...r, actual: { movePct: 1 } })).flatMap(FB.fromCallcard), []);
  // without a trend measurement the daily candles are not asked for at all
  asked.length = 0;
  const bare = new CallCards({ docs: memDocs(), market, history: () => history, bench: () => plain, now: () => now, log: { error() {} } });
  assert.equal((await bare.card("AAA")).trend.available, false);
  assert.ok(!asked.includes("day"));
});

test("8 Dec 2026: each horizon says which history the model in use learned from", () => {
  const { learnedFrom } = require("../market/callcard");
  assert.equal(learnedFrom(null, "daily"), "");
  assert.equal(learnedFrom({ daily: { available: true, from: "2025-12-05" } }, "daily"), "the year of daily bars from 2025-12-05");
  assert.equal(learnedFrom({ daily: { available: true, from: "2016-12-05", source: { id: "long-3y", from: "2022-08-01" } } }, "daily"), "daily bars from 2022-08-01");
  assert.match(learnedFrom({ daily2: { available: true, source: { id: "long-3y+500", from: "2022-08-01" } } }, "daily2"), /with more NIFTY 500 stocks/);
  assert.equal(learnedFrom({ trend: { available: true } }, "trend"), "all of the saved long daily history");
  assert.equal(learnedFrom({ trend: { available: true, window: { label: "3 years" } } }, "trend"), "the last 3 years of daily bars at each refit");
  assert.equal(learnedFrom({ trend: { available: false } }, "trend"), "");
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
      const today = (now) => CC.compose({ symbol: "AAA", bars: cut, now }).horizons.find((h) => h.id === "intraday");
      const done = today(at + 300000);
      if (done.setup) {
        seen += 1;
        const up = done.direction === "up";
        assert.ok(up ? done.stop < done.entry.low : done.stop > done.entry.high, `${seed}: ${JSON.stringify([done.entry, done.stop])}`);
        assert.ok(cut[s.i].c >= done.entry.low - 0.01 && cut[s.i].c <= done.entry.high + 0.01, "at the close of the bar that made it");
      }
      const forming = today(at + 60000);
      assert.ok(!forming.setup || !forming.reasons[0].includes(new Date(at + 19800000).toISOString().slice(11, 16)), "a bar still forming makes none");
    }
  }
  assert.ok(seen > 5, `${seen} set-ups looked at`);
});

test("a kept call is due once its own session has closed, not on the calendar day before it can be scored", () => {
  const item = (date, h) => ({ id: `${date}|${h}`, symbol: "AAA", date, h, from: 100 });
  const docs = { items: () => [item("2026-12-30", 1), item("2026-12-24", 5)], putItems() {} };
  const at = (day) => new CallCards({ docs, history: () => null, bench: () => null, now: () => Date.parse(`${day}T18:00:00+05:30`), log: { error() {} } }).due().map((r) => r.h);
  assert.deepEqual(at("2026-12-31"), []); // the 31st's close is read from the 1st on; Christmas and the week end are no sessions
  assert.deepEqual(at("2027-01-01"), [1]);
  assert.deepEqual(at("2027-01-02"), [1, 5]);
});
