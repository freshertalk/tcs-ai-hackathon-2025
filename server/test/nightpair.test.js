"use strict";
// The overnight pair (server/market/nightpair.js) and its life in the set-up factory, on made-up markets.
const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../market/bench");
const W = require("../market/wideshots");
const NP = require("../market/nightpair");
const { SetupFactory, PAIR } = require("../setupfactory");
const { FileDocs } = require("../docs");
const { work } = require("../factory-job");

const quiet = { log() {}, error() {}, warn() {} };
const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T00:00:00+05:30`) + m * 60000;
const DAY = "2026-12-16";
const bar = (/** @type {number} */ m, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c) => ({ t: at(DAY, m), o, h, l, c, v: 1000 });
const free = () => 0;

/** 44 stocks; the first two fall overnight and rise by day, the last two the other way, when `edge` is on. */
function market({ days = 100, edge = 0, seed = 1 }) {
  /** @type {Record<string, any>} */ const out = {};
  for (let s = 0; s < 44; s += 1) {
    const next = B.rng(seed * 1000 + s);
    const z = () => next() + next() + next() + next() - 2;
    const lean = s < 2 ? -1 : s > 41 ? 1 : 0;
    const list = [];
    let p = 500 + s * 10;
    let n = 0;
    for (let t = Date.parse("2026-01-01T00:00:00Z"); n < days; t += 86400000) {
      if ([0, 6].includes(new Date(t).getUTCDay())) continue;
      const d = new Date(t).toISOString().slice(0, 10);
      p *= 1 + lean * 0.006 + z() * 0.002;
      for (let m = 555; m < 930; m += 5) {
        const c = p * (1 + z() * 0.0008 - (lean * edge) / 75);
        list.push({ t: at(d, m), o: p, h: Math.max(p, c), l: Math.min(p, c), c, v: 1000 });
        p = c;
      }
      n += 1;
    }
    out[`S${String(s).padStart(2, "0")}`] = list;
  }
  return out;
}
const upTo = (/** @type {any} */ data, /** @type {string} */ date) => Object.fromEntries(Object.entries(data).map(([s, l]) => [s, l.filter((/** @type {any} */ b) => b.t < at(date, 1440))]));
const opener = (/** @type {any} */ data) => async () => ({ rows: new Map(Object.keys(data).map((s) => [s, s])), unpack: (/** @type {string | number} */ s) => data[s], slip: null });

test("a leg: in at 9:20, never at a price from before it; the stop at its price or worse; costs and slippage off", () => {
  const bars = [bar(555, 100, 100, 90, 100), bar(560, 100, 100.5, 99.5, 100), bar(565, 100, 101, 100, 101), bar(570, 97, 97, 96, 96)];
  assert.equal(present(NP.leg(DAY, bars.slice(0, 3), 1, free)).how, "time", "the 9:15 bar's low is not this trade's");
  const l = present(NP.leg(DAY, bars, 1, free));
  assert.equal(l.how, "stop");
  assert.ok(Math.abs(l.gross + 3) < 1e-9, "it opened below the stop: filled at the open");
  assert.ok(Math.abs(l.net - (l.gross - 0.04)) < 1e-9);
  assert.ok(present(NP.leg(DAY, bars, -1, () => 100)).net < present(NP.leg(DAY, bars, -1, free)).net);
  assert.equal(NP.leg(DAY, bars.slice(0, 1), 1, free), null);
});

test("the pick: habit and this morning's gap must agree; both sides or nothing; a split is not a move", () => {
  const list = Array.from({ length: 44 }, (_, i) => ({ symbol: `S${i}`, habit: (i - 21.5) / 4, gap: 0 }));
  assert.equal(NP.pick(/** @type {any} */ (list)), null, "nobody did it again");
  list[1].gap = -0.8;
  assert.equal(NP.pick(/** @type {any} */ (list)), null, "one side only");
  list[0].gap = 0.9; // the weakest one gapped the other way
  list[42].gap = 0.5;
  assert.deepEqual([present(NP.pick(/** @type {any} */ (list))).long.symbol, present(NP.pick(/** @type {any} */ (list))).short.symbol], ["S1", "S42"]);
  assert.equal(NP.pick(/** @type {any} */ (list.slice(0, 30))), null, "too few stocks to compare");
  assert.equal(NP.nightOf(1000, 500), null);
});

test("nothing after 9:20 changes the pick, and nothing after today changes today", () => {
  const data = market({ edge: 0.01 });
  const whole = NP.replay(/** @type {any} */ (Object.fromEntries(Object.entries(data).map(([s, b]) => [s, NP.rowsOf(/** @type {any} */ (W.daysOf(b)), free)]))));
  const cutDay = whole[20].date;
  const part = NP.replay(/** @type {any} */ (Object.fromEntries(Object.entries(upTo(data, cutDay)).map(([s, b]) => [s, NP.rowsOf(/** @type {any} */ (W.daysOf(b)), free)]))));
  assert.deepEqual(part[part.length - 1], whole[20]);
});

test("its life: the past is not its trial; 9:20 live picks what the evening replays; a real edge is proven, noise is not", { timeout: 120000 }, async () => {
  for (const [edge, wanted] of [[0.008, "proven"], [0, null]]) {
    const data = market({ days: 185, edge: /** @type {any} */ (edge) });
    const all = W.daysOf(data.S00).map((d) => d.date);
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pair-")));
    let day = all[100];
    let now = at(day, 1000);
    /**
     * @type {any}
     */
    const told = [];
    const states = new Map();
    const f = new SetupFactory({ docs, scanner: /** @type {any} */ ({ states }), newest: () => day, before: /** @type {any} */ ((/** @type {string} */ d) => all[all.indexOf(d) - 1]), tell: (x) => told.push(x), log: quiet, now: () => now, job: (input) => work(/** @type {Parameters<typeof work>[0]} */ ({ .../** @type {object} */ (input), search: false }), { open: opener(upTo(data, day)), now }) });
    await f.night();
    const first = present(f.view().pair);
    assert.deepEqual([first.stage, first.now.days, first.since], ["trial", 0, day]);
    assert.ok(first.past.days >= 30);
    // the next morning, with bars only up to 9:20
    const today = all[101];
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((/** @type {any} */ b) => b.t < at(today, 560)), tick: null });
    now = at(today, 559);
    f.minute();
    assert.equal(present(f.view().pair).picks.length, 0, "not before 9:20");
    now = at(today, 560) + 15000;
    f.minute();
    const live = present(f.view().pair);
    day = all[184];
    now = at(day, 1000);
    await f.night();
    const rec = docs.read(PAIR, null);
    const same = rec.days.find((/** @type {any} */ d) => d.date === today);
    assert.deepEqual(live.picks.map((/** @type {any} */ p) => p.symbol), same ? [same.long, same.short] : []);
    if (live.picks.length) assert.ok(live.picks[0].stop < live.picks[0].entry && live.picks[1].stop > live.picks[1].entry);
    assert.ok(rec.days.every((/** @type {any} */ d) => d.date > rec.since));
    if (wanted) assert.equal(rec.stage, wanted, JSON.stringify(f.view().pair));
    else assert.notEqual(rec.stage, "proven");
    assert.equal(told.filter((/** @type {any} */ x) => /has proved itself/.test(x.title)).length, wanted ? 1 : 0);
  }
});

test("a stock on its ex-date is left out, live and in the evening alike, even when the filings no longer hold the date", async () => {
  const data = market({ days: 110, edge: 0.008 });
  const all = W.daysOf(data.S00).map((d) => d.date);
  const today = all[101];
  const run = async (/** @type {any} */ exOn) => {
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pair-")));
    let day = all[100];
    let now = at(day, 1000);
    const states = new Map();
    const f = new SetupFactory({ docs, scanner: /** @type {any} */ ({ states }), newest: () => day, before: /** @type {any} */ ((/** @type {string} */ d) => all[all.indexOf(d) - 1]), exOn: (d) => exOn(d, now), log: quiet, now: () => now, job: (input) => work(/** @type {Parameters<typeof work>[0]} */ ({ .../** @type {object} */ (input), search: false }), { open: opener(upTo(data, day)), now }) });
    await f.night();
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((/** @type {any} */ b) => b.t < at(today, 560)), tick: null });
    now = at(today, 560) + 15000;
    f.minute();
    const live = present(f.view().pair).picks.map((/** @type {any} */ p) => p.symbol);
    day = today;
    now = at(today, 1000);
    await f.night();
    const d = docs.read(PAIR, null).days.find((/** @type {any} */ x) => x.date === today);
    return { live, evening: d ? [d.long, d.short] : [] };
  };
  const plain = await run(() => []);
  assert.equal(plain.live.length, 2);
  const ex = await run((/** @type {string} */ d, /** @type {number} */ now) => (d === today && now < at(today, 600) ? [plain.live[0]] : []));
  assert.ok(!ex.live.includes(plain.live[0]));
  assert.deepEqual(ex.evening, ex.live);
  const broken = await run(() => { throw new Error("no feed"); });
  assert.deepEqual(broken.live, plain.live, "filings that cannot be read stop nothing");
});

test("31 Dec 2026: the second form counts wide mornings only, knows one at 9:20 as the evening does, and is judged by itself", async () => {
  // how wide a morning is: against the 60 before it, one stock's news left out
  assert.equal(NP.spreadOf([1, 2, 3]), null, "too few stocks");
  const gaps = Array.from({ length: 44 }, (_, i) => (i % 2 ? 0.5 : -0.5));
  assert.ok(Math.abs(present(NP.spreadOf(gaps)) - 0.5) < 1e-9);
  assert.ok(Math.abs(present(NP.spreadOf([...gaps, 15])) - 0.5) < 1e-9);
  assert.equal(NP.wideOf(0.75, new Array(59).fill(0.5)), null, "not known before 60 mornings");
  assert.equal(NP.wideOf(0.75, [9, ...new Array(60).fill(0.5)]), 1.5);
  // every fifth morning from the 90th on, the overnight moves are three times as large
  const data = market({ days: 130, edge: 0.008 });
  const all = W.daysOf(data.S00).map((d) => d.date);
  const next = B.rng(77);
  for (const list of Object.values(data)) {
    let k = 1;
    let day = -1;
    for (const b of list) {
      const i = all.indexOf(new Date(b.t + 19800000).toISOString().slice(0, 10));
      if (i !== day) {
        day = i;
        if (i >= 90 && i % 5 === 0) k *= 1 + (next() - 0.5) * 0.05;
      }
      for (const f of ["o", "h", "l", "c"]) b[f] *= k;
    }
  }
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pair-")));
  let day = all[99];
  let now = at(day, 1000);
  const states = new Map();
  const f = new SetupFactory({ docs, scanner: /** @type {any} */ ({ states }), newest: () => day, before: /** @type {any} */ ((/** @type {string} */ d) => all[all.indexOf(d) - 1]), tell() {}, log: quiet, now: () => now, job: (input) => work(/** @type {Parameters<typeof work>[0]} */ ({ .../** @type {object} */ (input), flips: 20 }), { open: opener(upTo(data, day)), now }) });
  await f.night({ search: false });
  const w0 = present(present(f.view().pair).wide);
  assert.deepEqual([w0.stage, w0.now.days, w0.since, w0.today, w0.on], ["trial", 0, day, null, false]);
  assert.ok(w0.past.days >= 1);
  /** @type {Record<string, any>} */ const live = {};
  for (const i of [100, 101]) {
    day = all[i - 1];
    now = at(day, 1000);
    await f.night({ search: false });
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((/** @type {any} */ b) => b.t < at(all[i], 560)), tick: null });
    now = at(all[i], 560) + 15000;
    f.minute();
    live[i] = present(f.view().pair).wide;
  }
  assert.deepEqual([live[100].on, live[101].on], [true, false]);
  day = all[129];
  now = at(day, 1000);
  await f.night({ search: false });
  const rec = docs.read(PAIR, null);
  assert.ok(rec.wide.days.length >= 3 && rec.wide.days.length < rec.days.length);
  assert.ok(rec.wide.days.every((/** @type {any} */ d) => d.date > rec.wide.since && d.wide >= NP.RULE.wide && all.indexOf(d.date) % 5 === 0));
  const same = rec.days.find((/** @type {any} */ d) => d.date === all[100]);
  if (same) assert.equal(same.wide, live[100].today, "the same figure in the morning and in the evening");
  assert.equal(rec.wide.next, 40 - rec.wide.days.length);
});
