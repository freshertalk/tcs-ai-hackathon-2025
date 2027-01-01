"use strict";
// The opening jump (29 Dec 2026): what it sells, that it knows only what was known then, and its life in the factory. Made-up bars only.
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
const OJ = require("../market/openjump");
const { SetupFactory, JUMP } = require("../setupfactory");
const BASE = OJ.formOf(OJ.BASE);
const quiet = { log() {}, error() {} };
const free = () => 0;

const at = (/** @type {string} */ date, /** @type {number} */ min) => Date.parse(`${date}T00:00:00+05:30`) + min * 60000;
const dates = (/** @type {number} */ n) => {
  const out = [];
  for (let d = Date.parse("2026-09-01T00:00:00Z"); out.length < n; d += 86400000) if (![0, 6].includes(new Date(d).getUTCDay())) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
};
let seed = 11;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/**
 * 160 stocks; some mornings one opens high and gives `back` of the jump back by 10:15.
 * @param {string[]} days
 * @param {number} back
 */
function market(days, back) {
  const map = new Map();
  for (let s = 0; s < 160; s += 1) {
    const bars = [];
    let p = 100 + s;
    for (const d of days) {
      const jump = rnd() < 0.04 ? 0.03 + rnd() * 0.02 : (rnd() - 0.5) * 0.004;
      p *= 1 + jump;
      const drift = jump > 0.02 ? (-jump * back) / 11 : 0;
      for (let min = 555; min < 930; min += 5) {
        const o = p;
        p *= 1 + (min >= 560 && min < 615 ? drift : 0) + (rnd() - 0.5) * 0.002;
        bars.push({ t: at(d, min), o, h: Math.max(o, p) * 1.0003, l: Math.min(o, p) * 0.9997, c: p, v: 20000 });
      }
    }
    map.set(`S${s}`, bars);
  }
  return map;
}
const replayOf = (/** @type {Map<any, any>} */ m) => {
  const by = new Map();
  for (const [s, b] of m) OJ.add(by, s, /** @type {any} */ (OJ.rowsOf(b, free)));
  return { by, days: OJ.replay(by, /** @type {NonNullable<typeof BASE>} */ (BASE)) };
};

test("the list: 1.5% above the middle stock, the largest for the stock's own range first, thinly traded ones and a thin morning left out", () => {
  const rest = Array.from({ length: 200 }, (_, i) => ({ symbol: `R${i}`, gap: 0.5, range: 3, cr: 50 }));
  const list = must(OJ.pick([...rest, /** @type {any} */ ({ symbol: "WILD", gap: 4, range: 8, cr: 50 }), { symbol: "CALM", gap: 3, range: 2, cr: 50 }, { symbol: "NEAR", gap: 1.9, range: 2, cr: 50 }, { symbol: "THIN", gap: 9, range: 3, cr: 1 }], /** @type {NonNullable<typeof BASE>} */ (BASE)));
  assert.deepEqual(list.map((x) => x.symbol), ["CALM", "WILD"]);
  const low = must(OJ.pick(/** @type {any} */ ([...rest, { symbol: "LOW", gap: -1.5, first: -1, range: 3, cr: 9 }].map((x) => ({ first: 0, ...x }))), must(OJ.formOf("long-five-2.5-795"))));
  assert.deepEqual(low.map((x) => [x.symbol, x.over]), [["LOW", 3]], "the other side, the first five minutes counted in");
  assert.equal(OJ.pick(/** @type {any} */ (rest.slice(0, 100)), /** @type {NonNullable<typeof BASE>} */ (BASE)), null);
  assert.equal(OJ.gapOf(100, 50), null, "a split is no gap");
  assert.ok(must(OJ.pick(/** @type {any} */ (rest.map((x, i) => ({ ...x, gap: i < 50 ? 5 : 0 }))), /** @type {NonNullable<typeof BASE>} */ (BASE))).length === OJ.RULE.max);
});

test("the trade: sold at 9:20, bought back at 10:15; a stop pays the worse price; a day cut short is no trade", () => {
  const bar = (/** @type {number} */ min, /** @type {number} */ o, h = o, l = o, c = o) => ({ t: at("2026-12-01", min), o, h, l, c, v: 1 });
  const flat = [bar(555, 110), bar(560, 100), bar(565, 99.5), bar(615, 99)];
  assert.ok(Math.abs(must(OJ.leg(flat, free)).gross - 1) < 1e-9);
  assert.ok(Math.abs(must(OJ.leg(flat, free)).net - 0.9) < 1e-9);
  assert.equal(must(OJ.leg([bar(560, 100, 103), bar(615, 90)], free)).how, "stop");
  assert.ok(Math.abs(must(OJ.leg([bar(560, 100, 103), bar(615, 90)], free)).gross + 2.5) < 1e-9);
  assert.ok(Math.abs(must(OJ.leg([bar(560, 100), bar(565, 106, 107), bar(615, 90)], free)).gross + 6) < 1e-9, "it opened beyond the stop");
  assert.equal(OJ.leg([bar(555, 110), bar(560, 100), bar(565, 99)], free), null);
  const up = must(OJ.leg([bar(555, 90), bar(560, 100, 101, 97), bar(795, 104), bar(910, 80)], free, "long", 795));
  assert.ok(up.how === "stop" && Math.abs(up.gross + 2.5) < 1e-9);
  const [row] = OJ.rowsOf([bar(555, 110), bar(560, 100), bar(615, 99), bar(795, 98), bar(910, 101)], free);
  assert.ok(Math.abs(must(OJ.legAt(row.legs, must(OJ.formOf("long-gap-1-910")))).gross - 1) < 1e-4 && Math.abs(must(OJ.legAt(row.legs, must(OJ.formOf("short-gap-1-795")))).net - 1.9) < 1e-4);
  assert.ok(Math.abs(/** @type {NonNullable<typeof row.first>} */ (row.first) + 9.0909) < 1e-3);
});

test("a planted give-back is found and none is found where there is none; later bars change no earlier list", () => {
  const D = dates(70);
  const real = replayOf(market(D, 0.5)).days;
  const none = replayOf(market(D, 0)).days;
  const net = (/** @type {any[]} */ r) => r.reduce((a, d) => a + d.net, 0) / r.length;
  assert.ok(net(real) > 0.8, String(net(real)));
  assert.ok(Math.abs(net(none) + 0.1) < 0.12, String(net(none)));
  const m = market(D, 0.5);
  const cut = new Map([...m].map(([s, b]) => [s, b.filter((/** @type {any} */ x) => x.t < at(D[60], 0))]));
  assert.deepEqual(replayOf(cut).days, replayOf(m).days.filter((d) => d.date < D[60]));
});

test("its life: the first evening replays the past, the trial counts only later days, the morning list is the evening's own", async () => {
  const D = dates(62);
  const m = market(D, 0.5);
  const store = new Map();
  const docs = { read: /** @type {(k: any, d?: any) => any} */ ((k, d) => (store.has(k) ? JSON.parse(store.get(k)) : d)), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  let shown = 60; // sessions on the shelf
  const until = () => at(D[shown], 0);
  const wide = { own: () => [...m.keys()], entry: () => ({ to: D[shown - 1] }), bars: async (/** @type {any} */ s) => m.get(s).filter((/** @type {any} */ b) => b.t < until()) };
  let clock = at(D[60], 556);
  let asks = 0;
  const quotes = async (/** @type {any} */ list) => {
    asks += 1;
    return Object.fromEntries(list.map((/** @type {any} */ s) => {
      const b = m.get(s).filter((/** @type {any} */ x) => x.t >= at(D[60], 0));
      return [s, { open: b[0].o, last: clock >= at(D[60], 560) ? b[1].o : b[0].c, upperCircuit: 0 }];
    }));
  };
  const said = [];
  const f = new SetupFactory({ docs: /** @type {any} */ (docs), newest: () => D[shown - 1], before: () => D[59], wide: /** @type {any} */ (wide), quotes, tell: (a) => said.push(a), now: () => clock, log: /** @type {any} */ (quiet) });
  await f._jumpNight();
  let v = f.view().jump;
  assert.equal(must(v).forms[0].id, OJ.BASE);
  assert.equal(must(v).forms[0].stage, "trial");
  assert.ok(must(v).forms[0].past.days > 20 && must(v).forms[0].now.days === 0 && must(v).forms[0].past.net > 0);
  assert.equal(must(must(v).search).passed, 0, "40 days are too few for the search to pass anything");
  // the morning after
  const step = () => f._jumpMinute(clock, D[60], Math.round(((clock + 19800000) % 86400000) / 60000));
  await step();
  const early = must(f.view().jump).picks.map((/** @type {any} */ x) => x.symbol);
  await step();
  assert.equal(asks, 1, "asked once until 9:20");
  clock = at(D[60], 560);
  await step();
  await step();
  assert.equal(asks, 2);
  v = f.view().jump;
  assert.deepEqual(must(v).picks.map((/** @type {any} */ x) => x.symbol), early);
  assert.equal(said.length, 0, "on trial: nothing is announced");
  shown = 61;
  assert.ok(f.behind() && f._wideTo() > docs.read(JUMP).to, "the evening's work is asked for");
  await f._jumpNight();
  await f._jumpNight();
  const rec = docs.read(JUMP);
  assert.equal(rec.forms[0].days.length, early.length ? 1 : 0);
  if (early.length) assert.equal(rec.forms[0].days[0].n, early.length);
  // no shelf, no quotes: nothing happens and nothing breaks
  const bare = new SetupFactory({ docs: /** @type {any} */ ({ read: (/** @type {any} */ _k, /** @type {any} */ d) => d, write() {} }), newest: () => null, before: () => null, now: () => clock, log: /** @type {any} */ (quiet) });
  await bare._jumpNight();
  await bare._jumpMinute(clock, D[60], 560);
  assert.equal(bare.view().jump, null);
});

test("the desk's own search: finds a planted habit on the right side, finds nothing in noise, and enrols a bet once", async () => {
  const D = dates(150);
  const found = await OJ.search(replayOf(market(D, 0.5)).by);
  assert.ok(found[0].pass && found[0].id.startsWith("short-") && found.filter((x) => x.pass).every((x) => x.id.startsWith("short-")), JSON.stringify(found[0]));
  const noise = await OJ.search(replayOf(market(D, 0)).by);
  assert.equal(noise.filter((x) => x.pass).length, 0);
  const m = market(D, 0.5);
  const store = new Map();
  const docs = { read: /** @type {(k: any, d?: any) => any} */ ((k, d) => (store.has(k) ? JSON.parse(store.get(k)) : d)), write: (/** @type {any} */ k, /** @type {any} */ v) => store.set(k, JSON.stringify(v)) };
  const wide = { own: () => [...m.keys()], entry: () => ({ to: D[149] }), bars: async (/** @type {any} */ s) => m.get(s) };
  const f = new SetupFactory({ docs: /** @type {any} */ (docs), newest: () => D[149], before: () => D[149], wide: /** @type {any} */ (wide), now: () => at(D[149], 1200), log: /** @type {any} */ (quiet) });
  await f._jumpNight();
  const forms = docs.read(JUMP).forms;
  assert.ok(forms.length >= 2 && forms.length <= 3);
  assert.equal(new Set(forms.map((/** @type {any} */ x) => x.id.replace(/-[\d.]+-/, "-"))).size, forms.length, "never the same bet in two sizes");
  assert.ok(forms.every((/** @type {any} */ x) => x.stage === "trial" && !x.days.length), "the trial starts empty: what chose it does not count for it");
});
