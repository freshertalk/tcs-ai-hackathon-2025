"use strict";
// Splits and bonuses in the stored 5-minute bars (server/robot/rescale.js, 30 Dec 2026), in both stores, and the opened bars kept
// for a moment (robot/history.js OpenBars).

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
const R = require("../robot/rescale");
const H = require("../robot/history");
const { WideHistory } = require("../widehistory");
const { DeepHistory } = require("../deephistory");

const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const at = (/** @type {string} */ date, hm = "18:00") => Date.parse(`${date}T${hm}:00+05:30`);
const quiet = { log() {}, error() {} };
const day = (/** @type {string} */ date, /** @type {number} */ price, { move = 0, n = 75 } = {}) =>
  Array.from({ length: n }, (_, k) => {
    const p = price * (1 + (move * k) / n);
    return { t: at(date, "09:15") + k * 300000, o: p, h: p * 1.002, l: p * 0.998, c: p * 1.001, v: 1000 + k };
  });
const DATES = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16"];
const scaled = (/** @type {any[]} */ bars, /** @type {number} */ q) => bars.map((b) => ({ t: b.t, o: b.o * q, h: b.h * q, l: b.l * q, c: b.c * q, v: Math.round(b.v / q) }));

test("a 1:5 split: the stored bars follow the fresh ones, prices divided by five and volume multiplied", async () => {
  const old = DATES.slice(0, 5).flatMap((d) => day(d, 1000));
  const fresh = [
    ...scaled(
      DATES.slice(3, 5).flatMap((d) => day(d, 1000)),
      0.2
    ),
    ...day(DATES[5], 201),
  ];
  const s = R.scaleOf(old, fresh);
  assert.equal(s.pairs, 150);
  assert.ok(Math.abs(s.ratio - 0.2) < 1e-6);
  const a = await R.align(old, fresh);
  assert.match(a.again, /split/);
  assert.ok(Math.abs(a.bars[0].c - old[0].c / 5) < 1e-6);
  assert.equal(a.bars[0].v, 5000);
  const m = H.merge(a.bars, fresh, { keepDays: 0 });
  assert.equal(m.length, 75 * 6);
  assert.deepEqual(R.jumpsOf(m), [], "no night of -80% is left");
  assert.equal(R.jumpsOf(H.merge(old, fresh, { keepDays: 0 })).length, 1, "as it was before");
});

test("a 1:1 bonus that Zerodha adjusts a day late: only the sessions before it are put on the new scale", async () => {
  // Friday's top-up read the first session after the bonus at its real price, with the past not adjusted yet
  const old = [...DATES.slice(0, 4).flatMap((d) => day(d, 800)), ...day(DATES[4], 402)];
  const fresh = [
    ...scaled(
      DATES.slice(1, 4).flatMap((d) => day(d, 800)),
      0.5
    ),
    ...day(DATES[4], 402),
    ...day(DATES[5], 405),
  ];
  const a = await R.align(old, fresh);
  assert.ok(Math.abs(a.ratio - 0.5) < 1e-6);
  const by = H.sessions(a.bars);
  assert.ok(Math.abs(must(by.get(DATES[0]))[0].o - 400) < 1e-6, "the days before");
  assert.ok(Math.abs(must(by.get(DATES[4]))[0].o - 402) < 1e-6, "the day after it was right already");
  assert.deepEqual(R.jumpsOf(H.merge(a.bars, fresh, { keepDays: 0 })), []);
});

test("a real day of -20%, and an ordinary dividend, change nothing", async () => {
  const old = [...DATES.slice(0, 4).flatMap((d) => day(d, 500)), ...day(DATES[4], 500, { move: -0.2 })];
  const fresh = [...day(DATES[3], 500), ...day(DATES[4], 500, { move: -0.2 }), ...day(DATES[5], 398)];
  const a = await R.align(old, fresh);
  assert.equal(a.ratio, 1);
  assert.equal(a.again, "");
  assert.equal(a.bars, old, "the very same bars");
  const div = await R.align(old, scaled(fresh, 0.994));
  assert.equal(div.ratio, 1, "under 1% is left alone");
  assert.equal(div.bars, old);
  // four bars in common prove nothing
  assert.equal(R.scaleOf(old, scaled(old.slice(-4), 0.5)).ratio, 1);
  // copies that differ, but by no one factor: nothing is multiplied, the stock is read again
  const wild = old.slice(-75).map((b, i) => ({ ...b, c: b.c * (i % 2 ? 0.7 : 0.9) }));
  const w = await R.align(old, wild);
  assert.equal(w.ratio, 1);
  assert.match(w.again, /differ/);
});

test("no bars in common: the exchange's daily close decides", async () => {
  const old = DATES.slice(0, 3).flatMap((d) => day(d, 1000));
  const fresh = day(DATES[5], 100);
  /**
   * @type {any}
   */
  const asked = [];
  const dayClose = (/** @type {number} */ v) => async (/** @type {any} */ date) => (asked.push(date), v);
  const a = await R.align(old, fresh, { dayClose: dayClose(100.3) });
  assert.deepEqual(asked, [DATES[2]], "the last stored session's");
  assert.ok(Math.abs(a.ratio - 0.1002) < 1e-3);
  assert.equal((await R.align(old, fresh, { dayClose: dayClose(1010) })).ratio, 1, "a real fall while it was away: the closes agree");
  const part = [...old.slice(0, 150), ...old.slice(150, 180)]; // the last day was stored at 11:45
  const b = await R.align(part, fresh, { dayClose: dayClose(100) });
  assert.equal(b.ratio, 1);
  assert.match(b.again, /differ/, "half a day's last price is not its close: read again, nothing multiplied");
});

test("for a learner: a jump nothing explains is listed, and can be levelled", () => {
  const bars = [...day(DATES[0], 900), ...day(DATES[1], 910), ...day(DATES[2], 600), ...day(DATES[3], 606)];
  assert.deepEqual(R.jumpsOf(bars), [{ date: DATES[2], pct: -34.1 }]);
  const flat = R.levelled(bars);
  assert.equal(bars[0].o, 900, "the stored bars are not touched");
  assert.ok(Math.abs(flat[149].c - flat[150].o) < 1e-6, "the night counts as no move");
  assert.equal(flat[150], bars[150]);
  assert.ok(Math.abs(flat[1].c / flat[0].c - bars[1].c / bars[0].c) < 1e-9, "every other move is as it was");
  const calm = bars.slice(0, 150);
  assert.equal(R.levelled(calm), calm, "nothing to level: the same list");
});

/** An in-memory docs store with the calls both history stores use. */
function memDocs() {
  const items = new Map();
  const cold = new Map();
  const docs = new Map();
  return {
    items: () => [...items.values()],
    putItems: (/** @type {any} */ _, /** @type {any[]} */ list) => list.forEach((r) => items.set(r.id, r)),
    read: (/** @type {any} */ n, /** @type {any} */ d) => (docs.has(n) ? docs.get(n) : d),
    write: (/** @type {any} */ n, /** @type {any} */ v) => docs.set(n, v),
    coldPut: async (/** @type {any} */ _, /** @type {any} */ id, /** @type {any} */ v) => void cold.set(id, v),
    coldGet: async (/** @type {any} */ _, /** @type {any} */ id) => cold.get(id) || null,
  };
}

/**
 * A Zerodha whose history is adjusted for `split` (symbol → { date, by }) once the clock is past it.
 * @param {any} clock
 * @param {any} split
 * @param {any[]} calls
 */
function fakeMarket(clock, split, calls) {
  const price = (/** @type {string | number} */ s, /** @type {string | number} */ date) => {
    const x = split[s];
    if (!x) return 500;
    if (x.real) return date >= x.date ? 500 * x.by : 500;
    return date >= x.date || H.dateOf(clock.ms) >= x.date ? 500 * x.by : 500; // the past follows once the day has come
  };
  return {
    instruments: async () => [],
    _instrument: async (/** @type {any} */ s) => ({ t: s }),
    _call: (/** @type {any} */ fn) =>
      fn({
        historical: async (/** @type {any} */ s, /** @type {string} */ interval, /** @type {Date} */ from, /** @type {Date} */ to) => {
          calls.push({ s, interval, days: Math.round((Number(to) - Number(from)) / DAY) });
          const out = [];
          for (let d = Date.parse(`${H.dateOf(from.getTime())}T00:00:00Z`); d <= to.getTime() + IST; d += DAY) {
            const date = new Date(d).toISOString().slice(0, 10);
            const dow = new Date(d).getUTCDay();
            if (dow === 0 || dow === 6) continue;
            if (interval === "day") out.push({ t: `${date}T00:00:00+0530`, c: price(s, date) });
            else for (const b of day(date, price(s, date))) if (b.t >= from.getTime() && b.t <= Math.min(to.getTime(), clock.ms)) out.push(b);
          }
          return out;
        },
      }),
  };
}

test("both stores: a split between two evenings is put right at the top-up, and the stock is read again from the start, three a day", async () => {
  const clock = { ms: at("2026-11-13") };
  /**
   * @type {string | any[]}
   */
  const calls = [];
  const split = Object.fromEntries(["S1", "S2", "S3", "S4"].map((s) => [s, { date: "2026-11-16", by: 0.2 }]));
  const market = fakeMarket(clock, split, calls);
  const symbols = ["S1", "S2", "S3", "S4", "CALM"];
  for (const kind of ["one year", "wide"]) {
    clock.ms = at("2026-11-13");
    calls.length = 0;
    const docs = memDocs();
    const opts = { docs, market, universe: () => symbols, now: () => clock.ms, log: quiet, gapMs: 0 };
    const store = kind === "wide" ? new WideHistory(/** @type {any} */ (opts)) : new H.HistoryStore(/** @type {any} */ (opts));
    await store.sync();
    assert.ok((await store.bars("S1"))[0].o > 499);
    clock.ms = at("2026-11-16");
    calls.length = 0;
    await store.sync();
    assert.equal(calls.length, 5, `${kind}: still one request a stock`);
    const bars = await store.bars("S1");
    assert.ok(Math.abs(bars[0].o - 100) < 0.01, `${kind}: a year ago is on the new scale: ${bars[0].o}`);
    assert.deepEqual(R.jumpsOf(bars), []);
    assert.deepEqual(await store.breaks("S1"), []);
    assert.equal(store.status().again, 4);
    assert.deepEqual(
      store.needs().map((x) => `${x.symbol} ${x.mode}`),
      ["S1 again", "S2 again", "S3 again"]
    );
    await store.sync();
    assert.deepEqual(store.needs(), [], "the fourth waits for tomorrow");
    clock.ms = at("2026-11-17", "01:00");
    assert.deepEqual(
      store.needs().map((x) => x.symbol),
      ["S4"]
    );
    await store.sync();
    assert.equal(store.status().again, 0);
    assert.deepEqual(store.needs(), []);
  }
});

test("a jump left in the store by an old split is read again once; one that is Zerodha's own stays and is told to the learner", async () => {
  const clock = { ms: at("2026-11-13") };
  /**
   * @type {any}
   */
  const calls = [];
  const market = fakeMarket(clock, { REAL: { date: "2026-08-03", by: 0.6, real: true } }, calls);
  const docs = memDocs();
  const store = new H.HistoryStore({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (market), universe: () => ["REAL", "OLD"], now: () => clock.ms, log: /** @type {any} */ (quiet), gapMs: 0 });
  await store.sync();
  assert.deepEqual(await store.breaks("REAL"), [{ date: "2026-08-03", pct: -40.1 }]);
  assert.deepEqual(store.needs(), [], "the first read was a full one: nothing more to ask");
  // a record from before 30 Dec 2026: its bars before August are on an old scale
  const rec = store.record("OLD");
  const { jumps, fullOn, ...plain } = rec;
  const cut = at("2026-08-03", "09:15");
  docs.putItems("robot_history", [{ ...plain, ...H.pack(H.unpack(rec).map((b) => (b.t < cut ? scaled([b], 5)[0] : b))) }]);
  assert.equal(store.breaks("OLD").length, 1, "found without waiting for the evening");
  clock.ms = at("2026-11-16");
  await store.sync();
  assert.deepEqual(
    store.needs().map((x) => `${x.symbol} ${x.mode}`),
    ["OLD again"]
  );
  await store.sync();
  assert.deepEqual(store.breaks("OLD"), []);
  assert.deepEqual(store.needs(), []);
  assert.equal(store.status().jumps, 1);
});

test("a recent listing is not read for a whole year every evening", async () => {
  const clock = { ms: at("2026-11-13") };
  /**
   * @type {any}
   */
  const calls = [];
  const market = fakeMarket(clock, {}, calls);
  const real = market._call;
  market._call = async (fn) => (await real(fn)).filter((/** @type {any} */ b) => b.t >= at("2026-10-01", "09:15"));
  const store = new H.HistoryStore({ docs: /** @type {any} */ (memDocs()), market: /** @type {any} */ (market), universe: () => ["NEW"], now: () => clock.ms, log: /** @type {any} */ (quiet), gapMs: 0 });
  await store.sync();
  clock.ms = at("2026-11-16");
  await store.sync();
  assert.deepEqual(store.needs(), []);
});

test("a stock's bars are unpacked once while they are asked for: by record, bounded, let go after two minutes", () => {
  const clock = { ms: at("2026-11-13") };
  const docs = memDocs();
  const put = (/** @type {string} */ id, /** @type {number} */ price) => docs.putItems("", [{ id, symbol: id, ...H.pack(day(DATES[0], price)) }]);
  ["A", "B", "C"].forEach((s) => put(s, 100));
  const store = new H.HistoryStore({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (null), universe: () => ["A", "B", "C"], now: () => clock.ms, log: /** @type {any} */ (quiet) });
  const a = store.bars("A");
  assert.equal(store.bars("A"), a, "the same list");
  put("A", 200);
  assert.equal(store.bars("A")[0].o, 200, "a saved record is opened again");
  store._open.max = 2;
  store.bars("B");
  store.bars("C");
  assert.deepEqual([...store._open.kept.keys()], ["B", "C"], "the one not asked for longest makes room");
  assert.equal(store._open.size, 150);
  clock.ms += 121000;
  store.status();
  assert.equal(store._open.kept.size, 0);
  assert.equal(store._open.size, 0);
  assert.deepEqual(store.bars("NONE"), []);
});

test("the older bars of the set-up search follow the one-year store's scale", async () => {
  const older = [...day("2023-11-13", 700), ...DATES.slice(0, 3).flatMap((d) => day(d, 1000))];
  const year = scaled(
    DATES.slice(0, 5).flatMap((d) => day(d, 1000)),
    0.5
  );
  const cold = { AAA: { symbol: "AAA", ...H.pack(older) } };
  /** @type {Record<string, any>} */ const written = {};
  const deep = new DeepHistory({
    docs: /** @type {any} */ ({ read: () => ({ stocks: { AAA: { done: true, to: "2026-01-01" } } }), write: () => {}, coldGet: async (/** @type {any} */ _, /** @type {any} */ id) => cold[/** @type {keyof typeof cold} */ (id)], coldPut: async (/** @type {any} */ _, /** @type {any} */ id, /** @type {any} */ v) => void (written[id] = v) }),
    market: /** @type {any} */ (null),
    base: () => /** @type {any} */ (({ record: () => ({ from: DATES[0], to: DATES[4] }), bars: () => year })),
    universe: () => ["AAA"],
    log: /** @type {any} */ (quiet),
  });
  assert.deepEqual(deep.needs(), [{ symbol: "AAA", mode: "extend" }]);
  await deep.sync();
  const out = H.unpack(written.AAA);
  assert.equal(out.length, 75 * 6);
  assert.equal(out[0].o, 350, "three years ago too");
  assert.equal(R.onScaleOf(out, year), out, "nothing left to do: the same list");
});

test("broken bars never reach a learner: a price of nothing goes, a fifth in five minutes takes its session with it", () => {
  const good = DATES.slice(0, 4).flatMap((d) => day(d, 1000));
  assert.equal(R.sound(good), good, "nothing broken: the same list");
  assert.deepEqual(R.oddDates(good), []);
  // one bar with a price of nothing: that bar alone goes
  const zero = good.map((b, i) => (i === 80 ? { ...b, l: 0 } : b));
  assert.equal(R.sound(zero).length, good.length - 1);
  assert.deepEqual(R.oddDates(zero), [DATES[1]]);
  // half the price for ten minutes: a trade that nobody could have had
  const half = good.map((b, i) => (i === 170 || i === 171 ? scaled([b], 0.5)[0] : b));
  const kept = R.sound(half);
  assert.equal(kept.length, 75 * 3);
  assert.ok(!kept.some((b) => b.t >= at(DATES[2], "00:00") && b.t < at(DATES[2], "23:00")));
  assert.deepEqual(R.oddDates(half), [DATES[2]]);
  assert.deepEqual(R.levelled(half), kept, "the learners' list is the same one");
  // a wick far outside its own bar is as false
  assert.deepEqual(R.oddDates(good.map((b, i) => (i === 5 ? { ...b, h: b.h * 1.5 } : b))), [DATES[0]]);
  // a real bad day (a fifth lost over the session) and a split between two nights are not touched here
  const fall = [...good, ...day(DATES[4], 1000, { move: -0.2 })];
  assert.equal(R.sound(fall), fall);
  const split = [...good, ...day(DATES[4], 200)];
  assert.equal(R.sound(split), split);
});
