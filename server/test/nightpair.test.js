"use strict";
// The overnight pair (server/market/nightpair.js) and its life in the set-up factory, on made-up markets.
const test = require("node:test");
const assert = require("node:assert/strict");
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
const at = (date, m) => Date.parse(`${date}T00:00:00+05:30`) + m * 60000;
const DAY = "2026-12-16";
const bar = (m, o, h, l, c) => ({ t: at(DAY, m), o, h, l, c, v: 1000 });
const free = () => 0;

/** 44 stocks; the first two fall overnight and rise by day, the last two the other way, when `edge` is on. */
function market({ days = 100, edge = 0, seed = 1 }) {
  const out = {};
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
const upTo = (data, date) => Object.fromEntries(Object.entries(data).map(([s, l]) => [s, l.filter((b) => b.t < at(date, 1440))]));
const opener = (data) => async () => ({ rows: new Map(Object.keys(data).map((s) => [s, s])), unpack: (s) => data[s], slip: null });

test("a leg: in at 9:20, never at a price from before it; the stop at its price or worse; costs and slippage off", () => {
  const bars = [bar(555, 100, 100, 90, 100), bar(560, 100, 100.5, 99.5, 100), bar(565, 100, 101, 100, 101), bar(570, 97, 97, 96, 96)];
  assert.equal(NP.leg(DAY, bars.slice(0, 3), 1, free).how, "time", "the 9:15 bar's low is not this trade's");
  const l = NP.leg(DAY, bars, 1, free);
  assert.equal(l.how, "stop");
  assert.ok(Math.abs(l.gross + 3) < 1e-9, "it opened below the stop: filled at the open");
  assert.ok(Math.abs(l.net - (l.gross - 0.04)) < 1e-9);
  assert.ok(NP.leg(DAY, bars, -1, () => 100).net < NP.leg(DAY, bars, -1, free).net);
  assert.equal(NP.leg(DAY, bars.slice(0, 1), 1, free), null);
});

test("the pick: habit and this morning's gap must agree; both sides or nothing; a split is not a move", () => {
  const list = Array.from({ length: 44 }, (_, i) => ({ symbol: `S${i}`, habit: (i - 21.5) / 4, gap: 0 }));
  assert.equal(NP.pick(list), null, "nobody did it again");
  list[1].gap = -0.8;
  assert.equal(NP.pick(list), null, "one side only");
  list[0].gap = 0.9; // the weakest one gapped the other way
  list[42].gap = 0.5;
  assert.deepEqual([NP.pick(list).long.symbol, NP.pick(list).short.symbol], ["S1", "S42"]);
  assert.equal(NP.pick(list.slice(0, 30)), null, "too few stocks to compare");
  assert.equal(NP.nightOf(1000, 500), null);
});

test("nothing after 9:20 changes the pick, and nothing after today changes today", () => {
  const data = market({ edge: 0.01 });
  const whole = NP.replay(Object.fromEntries(Object.entries(data).map(([s, b]) => [s, NP.rowsOf(W.daysOf(b), free)])));
  const cutDay = whole[20].date;
  const part = NP.replay(Object.fromEntries(Object.entries(upTo(data, cutDay)).map(([s, b]) => [s, NP.rowsOf(W.daysOf(b), free)])));
  assert.deepEqual(part[part.length - 1], whole[20]);
});

test("its life: the past is not its trial; 9:20 live picks what the evening replays; a real edge is proven, noise is not", { timeout: 120000 }, async () => {
  for (const [edge, wanted] of [[0.008, "proven"], [0, null]]) {
    const data = market({ days: 185, edge });
    const all = W.daysOf(data.S00).map((d) => d.date);
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pair-")));
    let day = all[100];
    let now = at(day, 1000);
    const told = [];
    const states = new Map();
    const f = new SetupFactory({ docs, scanner: { states }, newest: () => day, before: (d) => all[all.indexOf(d) - 1], tell: (x) => told.push(x), log: quiet, now: () => now, job: (input) => work({ ...input, search: false }, { open: opener(upTo(data, day)), now }) });
    await f.night();
    const first = f.view().pair;
    assert.deepEqual([first.stage, first.now.days, first.since], ["trial", 0, day]);
    assert.ok(first.past.days >= 30);
    // the next morning, with bars only up to 9:20
    const today = all[101];
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((b) => b.t < at(today, 560)), tick: null });
    now = at(today, 559);
    f.minute();
    assert.equal(f.view().pair.picks.length, 0, "not before 9:20");
    now = at(today, 560) + 15000;
    f.minute();
    const live = f.view().pair;
    day = all[184];
    now = at(day, 1000);
    await f.night();
    const rec = docs.read(PAIR, null);
    const same = rec.days.find((d) => d.date === today);
    assert.deepEqual(live.picks.map((p) => p.symbol), same ? [same.long, same.short] : []);
    if (live.picks.length) assert.ok(live.picks[0].stop < live.picks[0].entry && live.picks[1].stop > live.picks[1].entry);
    assert.ok(rec.days.every((d) => d.date > rec.since));
    if (wanted) assert.equal(rec.stage, wanted, JSON.stringify(f.view().pair));
    else assert.notEqual(rec.stage, "proven");
    assert.equal(told.filter((x) => /has proved itself/.test(x.title)).length, wanted ? 1 : 0);
  }
});

test("a stock on its ex-date is left out, live and in the evening alike, even when the filings no longer hold the date", async () => {
  const data = market({ days: 110, edge: 0.008 });
  const all = W.daysOf(data.S00).map((d) => d.date);
  const today = all[101];
  const run = async (exOn) => {
    const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pair-")));
    let day = all[100];
    let now = at(day, 1000);
    const states = new Map();
    const f = new SetupFactory({ docs, scanner: { states }, newest: () => day, before: (d) => all[all.indexOf(d) - 1], exOn: (d) => exOn(d, now), log: quiet, now: () => now, job: (input) => work({ ...input, search: false }, { open: opener(upTo(data, day)), now }) });
    await f.night();
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((b) => b.t < at(today, 560)), tick: null });
    now = at(today, 560) + 15000;
    f.minute();
    const live = f.view().pair.picks.map((p) => p.symbol);
    day = today;
    now = at(today, 1000);
    await f.night();
    const d = docs.read(PAIR, null).days.find((x) => x.date === today);
    return { live, evening: d ? [d.long, d.short] : [] };
  };
  const plain = await run(() => []);
  assert.equal(plain.live.length, 2);
  const ex = await run((d, now) => (d === today && now < at(today, 600) ? [plain.live[0]] : []));
  assert.ok(!ex.live.includes(plain.live[0]));
  assert.deepEqual(ex.evening, ex.live);
  const broken = await run(() => { throw new Error("no feed"); });
  assert.deepEqual(broken.live, plain.live, "filings that cannot be read stop nothing");
});
