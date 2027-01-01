"use strict";
// Set-ups that must prove themselves (server/market/proof.js, server/setupfactory.js, server/deephistory.js) on made-up markets.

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
const P = require("../market/proof");
const H = require("../robot/history");
const { SetupFactory, DOC, TAIL, PAIR, RANK, RANK_MODEL } = require("../setupfactory");
const { DeepHistory } = require("../deephistory");
const { FileDocs } = require("../docs");
const { work } = require("../factory-job");

const quiet = { log() {}, error() {}, warn() {} };
const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
const mkdocs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-fac-")));
/** Random stocks; one that gapped drifts on the gap's way by `edge` a day. */
function market({ stocks = 14, days = 150, seed = 1, edge = 0 }) {
  /** @type {Record<string, any>} */ const out = {};
  for (let s = 0; s < stocks; s += 1) {
    const next = B.rng(seed * 1000 + s);
    const z = () => next() + next() + next() + next() - 2;
    let p = 500 + s * 20;
    /** @type {any[]} */
    const list = [];
    let n = 0;
    for (let t = Date.parse("2025-12-01T00:00:00Z"); n < days; t += 86400000) {
      if ([0, 6].includes(new Date(t).getUTCDay())) continue;
      const d = new Date(t).toISOString().slice(0, 10);
      const gap = next() < 0.25 ? (next() < 0.5 ? 1 : -1) * (0.012 + next() * 0.01) : z() * 0.001;
      p *= 1 + gap;
      const drift = Math.abs(gap) > 0.01 ? (Math.sign(gap) * edge) / 75 : 0;
      for (let m = 555; m < 930; m += 5) {
        const c = p * (1 + z() * 0.0016 + drift);
        list.push({ t: at(d, m), o: p, h: Math.max(p, c) * (1 + next() * 0.0004), l: Math.min(p, c) * (1 - next() * 0.0004), c, v: 1000 + Math.round(next() * 1000) });
        p = c;
      }
      n += 1;
    }
    out[`S${String(s).padStart(2, "0")}`] = list;
  }
  return out;
}
const datesOf = (/** @type {any} */ data) => W.daysOf(data.S00).map((d) => d.date);
const upTo = (/** @type {any} */ data, /** @type {string} */ date) => Object.fromEntries(Object.entries(data).map(([s, l]) => [s, l.filter((/** @type {any} */ b) => b.t < at(date, 0) + 86400000)]));
const opener = (/** @type {any} */ data) => async () => ({ rows: new Map(Object.keys(data).map((s) => [s, s])), unpack: (/** @type {string | number} */ s) => data[s], slip: null, kind: "files" });
const days = (/** @type {number} */ n, /** @type {number} */ R, wobble = 0.3, from = 0) => Array.from({ length: n }, (_, i) => ({ date: `d${String(from + i).padStart(4, "0")}`, n: 1, R: R + (i % 2 ? wobble : -wobble), stress: R - 0.03 + (i % 2 ? wobble : -wobble) }));

test("the proof: judged only at its fixed looks, on exactly those days", () => {
  const e = { group: "passed", k: 0 };
  assert.equal(P.judge({ ...e, days: /** @type {any} */ (days(19, 1)) }).stage, "trial");
  assert.equal(P.judge({ ...e, days: /** @type {any} */ (days(19, 1)) }).next, 1);
  const good = P.judge({ ...e, days: /** @type {any} */ (days(20, 0.3)) });
  assert.equal(good.stage, "proven");
  assert.match(good.why, /20 trading days it had never seen/);
  assert.equal(P.judge({ ...e, days: /** @type {any} */ (days(20, -0.1)) }).stage, "dropped");
  // a brilliant stretch between two looks proves nothing: day 25 is not a look
  const late = [...days(20, 0.02, 1), ...days(5, 2, 0, 20)];
  assert.equal(P.judge({ ...e, days: /** @type {any} */ (late) }).stage, "trial");
  // a deep fall ends it at once; a proven one that stops paying is retired
  assert.match(P.judge({ ...e, days: /** @type {any} */ (days(12, -0.8, 0)) }).why, /fell 8R/);
  const died = P.judge({ ...e, days: /** @type {any} */ ([...days(20, 0.5), ...days(60, -0.05, 0.3, 20)]) });
  assert.equal(died.stage, "retired");
  // with worse slippage it must still pay
  assert.notEqual(P.judge({ ...e, days: /** @type {any} */ (days(20, 0.02, 0.01)) }).stage, "proven");
});

test("the more set-ups are tried, the harder the next one's proof; the false alarms of all of them share one 5%", () => {
  const share = (/** @type {number} */ k) => P.allowed(/** @type {any} */ ({ group: "watch", k }));
  assert.ok(share(1) > share(2) && share(2) > share(9));
  let sum = 0;
  for (let k = 1; k < 5000; k += 1) sum += share(k) * P.RULE.looksWatch.length;
  assert.ok(sum <= P.RULE.alphaWatch + 1e-9);
  // 3,000 worthless set-ups, each followed to its end: hardly any is called proven
  const next = B.rng(5);
  let proven = 0;
  for (let i = 0; i < 3000; i += 1) {
    const list = Array.from({ length: 160 }, (_, d) => {
      const R = (next() + next() + next() + next() - 2) * 1.2;
      return { date: `d${String(d).padStart(4, "0")}`, n: 1, R, stress: R };
    });
    if (P.judge({ group: "watch", k: 1 + (i % 8), days: /** @type {any} */ (list) }).stage === "proven") proven += 1;
  }
  assert.ok(proven / 3000 < 0.02, `${proven} of 3000`);
});

test("places: the passed ones always, then the best of the rest, one an idea; nothing tried comes back; a day on record is never rewritten", () => {
  const row = (/** @type {string} */ id, /** @type {string} */ idea, over = {}) => ({ id, name: id, idea, level: 0, ti: 0, market: "any", side: "both", top: 3, stop: "wide", exit: "hold", older: { n: 90, avgR: 0.1, stressR: 0.05, firstHalf: 0.1, secondHalf: 0.1, t: 2 }, newest: null, pass: false, ...over });
  const s1 = P.enrol({ entries: [], tried: 0 }, { rows: [row("a", "x"), row("b", "x"), row("c", "y", { pass: true, newest: { n: 20 } }), row("d", "z", { older: { avgR: -0.1 } }), row("e", "w", { newest: { n: 9 } })] }, "d0000");
  assert.deepEqual(s1.entries.map((/** @type {any} */ e) => [e.id, e.group, e.k]), [["c", "passed", 0], ["a", "watch", 1]]);
  const gone = { ...s1, entries: s1.entries.map((/** @type {any} */ e) => ({ ...e, stage: "dropped" })) };
  assert.deepEqual(P.enrol(gone, { rows: [row("a", "x"), row("b", "x")] }, "d0001").entries.map((/** @type {any} */ e) => e.id), ["c", "a", "b"]);
  const s2 = P.settle(s1, { a: [{ date: "d0000", n: 1, R: 9, stress: 9 }, { date: "d0001", n: 1, R: 1, stress: 1 }] });
  assert.deepEqual(s2.entries[1].days.map((/** @type {any} */ d) => d.date), ["d0001"], "the day it was chosen on does not count");
  assert.equal(P.settle(s2, { a: [{ date: "d0001", n: 1, R: -5, stress: -5 }] }).entries[1].days[0].R, 1);
});

test("evening after evening: a real edge is found, proves itself on new sessions, and is announced once; noise never is", { timeout: 600000 }, async () => {
  for (const [edge, wanted] of [[0.02, true], [0, false]]) {
    const data = market({ days: 185, edge: /** @type {any} */ (edge) });
    const all = datesOf(data);
    const docs = mkdocs();
    /**
     * @type {any}
     */
    /** @type {any[]} */
    const told = [];
    let day = all[124];
    const f = new SetupFactory({ docs, newest: () => day, before: () => day, tell: (x) => told.push(x), log: quiet, now: () => at(day, 1000), job: (input) => work(/** @type {Parameters<typeof work>[0]} */ ({ .../** @type {object} */ (input), flips: 200 }), { open: opener(upTo(data, day)), now: at(day, 1000) }) });
    assert.match(f.behind(), /not on the set-ups' record/);
    assert.equal((await f.night()).searched, true);
    assert.equal(f.behind(), "");
    assert.ok(f.state().entries.every((/** @type {any} */ e) => e.since === day && e.days.length === 0));
    for (const k of [150, 184]) {
      day = all[k];
      await f.night({ search: false });
    }
    const v = f.view();
    if (wanted) {
      assert.ok(v.proven >= 1, JSON.stringify(v.setups.map((s) => [s.name, s.stage, s.now])));
      assert.ok(present(present(v.setups.find((s) => s.stage === "proven")).now.R) > 0.1);
      assert.equal(told.filter((x) => /proved itself/.test(x.title)).length, v.proven);
    } else {
      assert.equal(v.proven, 0);
      assert.equal(told.length, 0);
    }
  }
});

test("31 Dec 2026: a session only half downloaded is not scored: the evening stops at the one nine stocks in ten hold", async () => {
  const data = market({ days: 40 });
  const all = datesOf(data);
  const half = Object.fromEntries(Object.entries(data).map(([s, l], i) => [s, i < 7 ? l : l.filter((/** @type {any} */ b) => b.t < at(all[39], 0))]));
  const r = await work(/** @type {any} */ ({ entries: [], search: false, to: all[38] }), { open: opener(half), now: at(all[39], 1000) });
  assert.equal(r.newest, all[38]);
  assert.equal((await work(/** @type {any} */ ({ entries: [], search: false }), { open: opener(half), now: at(all[39], 1000) })).newest, all[39], "without the limit it was the half one");
  /** @type {any} */
  let sent = null;
  const f = new SetupFactory({ docs: mkdocs(), newest: () => all[38], before: () => all[37], tell() {}, log: quiet, now: () => at(all[39], 1000), job: async (input) => ((sent = input), { empty: true }) });
  await assert.rejects(f.night({ search: false }));
  assert.equal(present(sent).to, all[38]);
});

test("live picks are the search's own: same stocks, same sides, same stop distance as the evening finds for that day", async () => {
  const data = market({ days: 40, edge: 0.02, seed: 4 });
  const all = datesOf(data);
  const today = all[38];
  const before = all[37];
  const docs = mkdocs();
  const c = { idea: "gap-go", level: 0, ti: 0, market: "any", side: "both", top: 3, stop: "wide", exit: "target" };
  const { tails } = await work(/** @type {any} */ ({}), { open: opener(upTo(data, before)) });
  docs.write(TAIL, { to: before, stocks: tails });
  const entry = { id: "e1", name: "The gap carries on", c, group: "passed", k: 0, since: before, days: [], stage: "proven", why: "" };
  docs.write(DOC, { entries: [entry, { ...entry, id: "e2", stage: "dropped" }], tried: 0, scored: before });
  // the scanner has today's bars only up to 9:30, and a live price
  const states = new Map(Object.entries(data).map(([s, l]) => [s, { bars: l.filter((/** @type {any} */ b) => b.t < at(today, 570)), tick: null }]));
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const told = [];
  let now = at(today, 569);
  const f = new SetupFactory({ docs, scanner: /** @type {any} */ ({ states: states }), newest: () => before, before: () => before, tell: (x) => told.push(x), log: quiet, now: () => now });
  assert.equal(f.minute(), null, "9:29 is not the time");
  now = at(today, 570) + 20000;
  const n = present(f.minute());
  assert.ok(n > 0);
  assert.equal(f.minute(), null, "once a day each");
  const world = await W.worldOf({ symbols: Object.keys(data), bars: (s) => upTo(data, today)[s], cost: () => 0 });
  const replay = W.picksOf(c, world.lists, world.dates.indexOf(today), world.dates.indexOf(today) + 1);
  const v = f.view();
  assert.deepEqual(v.picks.map((/** @type {any} */ p) => [p.symbol, p.side]), replay.map((p) => [p.x.symbol, p.s > 0 ? "long" : "short"]));
  v.picks.forEach((/** @type {any} */ p, /** @type {string | number} */ i) => {
    const pct = Math.min(2.5, Math.max(1, 0.5 * /** @type {any} */ (replay)[i].x.atr));
    assert.ok(Math.abs((Math.abs(p.entry - p.stop) / p.entry) * 100 - pct) < 0.03, `${p.stop} at ${pct}%`);
    assert.ok(p.side === "long" ? p.target > p.entry && p.stop < p.entry : p.target < p.entry && p.stop > p.entry);
  });
  assert.equal(told.length, n);
  assert.match(told[0].text, /Nothing is sent until you send it/);
  // yesterday's evening missing: it says so and picks nothing
  docs.write(DOC, { entries: [entry], tried: 0, scored: before });
  docs.write(TAIL, { to: all[30], stocks: tails });
  assert.equal(f.minute(), null);
  assert.match(f.view().note, /Yesterday's session is not on record/);
});

test("the search runs again only for a reason, a failure keeps the record and says why", async () => {
  const docs = mkdocs();
  /**
   * @type {any}
   */
  /** @type {any} */
  let deep = null;
  const f = new SetupFactory({ docs, newest: () => "2026-12-24", deep: () => deep, before: () => "", log: quiet, job: async () => { throw new Error("the evening search ended early (stopped)"); } });
  const base = { entries: [], tried: 3, scored: "2026-12-24", nights: 4, search: { version: W.VERSION, sessions: 280 } };
  docs.write(DOC, base);
  assert.match(f.behind(), /overnight pair/, "the pair has its own record");
  docs.write(PAIR, { to: "2026-12-24" });
  assert.match(f.behind(), /learned ranking/, "and so has the learned ranking");
  docs.write(RANK, { to: "2026-12-24" });
  assert.equal(f.behind(), "");
  deep = { sessions: 1200, running: true };
  assert.equal(f.behind(), "", "not while it is still downloading");
  deep.running = false;
  assert.match(f.behind(), /grown to 1200 sessions/);
  deep = null;
  docs.write(DOC, { ...base, nights: 20 });
  assert.match(f.behind(), /20 new sessions/);
  await assert.rejects(f.night(), /ended early/);
  assert.equal(f.state().tried, 3);
  assert.match(f.view().error, /ended early/);
  assert.equal(f.running(), false);
});

test("the older bars: five years in 90-day steps, saved on the way, held in the owner's hours, extended without a request", async () => {
  const docs = mkdocs();
  const now = at("2026-12-26", 1000);
  const bar = (/** @type {number} */ t) => ({ t, o: 100, h: 101, l: 99, c: 100, v: 10 });
  const session = (/** @type {string} */ d) => Array.from({ length: 75 }, (_, i) => bar(at(d, 555 + i * 5)));
  const year = session("2025-12-24");
  let asked = 0;
  let hold = "";
  let stopAfter = Infinity;
  const store = { record: () => ({ from: "2025-12-24", to: "2026-12-24" }), bars: () => year };
  const market = { _instrument: async () => ({ t: 1 }), _call: async (/** @type {any} */ fn) => fn({ historical: async (/** @type {any} */ _t, /** @type {any} */ _i, /** @type {any} */ from) => {
    asked += 1;
    if (asked >= stopAfter) hold = "market hours";
    return session(new Date(from.getTime() + 5 * 86400000).toISOString().slice(0, 10));
  } }) };
  const d = new DeepHistory({ docs, market: /** @type {any} */ (market), base: () => /** @type {any} */ (store), universe: () => ["M&M"], hold: () => hold, now: () => now, log: quiet, gapMs: 0 });
  stopAfter = 4;
  await assert.rejects(d.sync(), /market hours/);
  assert.equal(d.needs().length, 0, "it waits before trying again");
  const kept = d.status();
  assert.equal(kept.stocks, 0);
  hold = "";
  stopAfter = Infinity;
  d._tries.clear();
  await d.sync();
  assert.equal(d.status().stocks, 1);
  assert.ok(d.status().from <= "2022-01-10", d.status().from);
  assert.ok(asked <= 18, `${asked} requests: what was saved is not read twice`);
  const n = asked;
  store.record = () => ({ from: "2026-05-01", to: "2027-06-30" });
  store.bars = () => session("2027-06-30");
  d._tries.clear();
  assert.deepEqual(d.needs().map((x) => x.mode), ["extend"]);
  await d.sync();
  assert.equal(asked, n);
  const rec = await docs.coldGet("deep_history", "M_26M");
  assert.equal(rec.to, "2027-06-30");
  assert.equal(H.unpack(rec)[0].t < at("2022-02-01", 0), true);
});

/* --------------------------------------------------------------------------- 30 Dec 2026: the learned ranking (market/dayrank.js) */
const DR = require("../market/dayrank");
/** Stocks whose day drifts, from 10:15 on, against the move of the first hour by `edge` of it. */
function world({ stocks = 20, days = 150, seed = 1, edge = 0 }) {
  /** @type {Record<string, any>} */ const out = {};
  for (let s = 0; s < stocks; s += 1) {
    const next = B.rng(seed * 977 + s * 13 + 1);
    const z = () => next() + next() + next() + next() - 2;
    let p = 400 + s * 25;
    /** @type {any[]} */
    const list = [];
    for (let n = 0, t = Date.parse("2025-10-01T00:00:00Z"); n < days; t += 86400000) {
      if ([0, 6].includes(new Date(t).getUTCDay())) continue;
      const d = new Date(t).toISOString().slice(0, 10);
      const open = p;
      let drift = 0;
      for (let i = 0; i < 75; i += 1) {
        const m = 555 + i * 5;
        if (m === 615) drift = (-edge * (p / open - 1)) / 60;
        const c = p * (1 + z() * 0.0018 + drift);
        list.push({ t: at(d, m), o: p, h: Math.max(p, c) * 1.0005, l: Math.min(p, c) * 0.9995, c, v: 5000 + Math.round(next() * 5000) });
        p = c;
      }
      n += 1;
    }
    out[`S${String(s).padStart(2, "0")}`] = list;
  }
  return out;
}
const WALK = { first: 40, block: 25, seeds: 1, trees: 30, tree: { minLeaf: 60, l2: 20, lr: 0.1 } };
const small = async (/** @type {any} */ fn) => {
  const was = DR.RULE.minStocks;
  DR.RULE.minStocks = 10;
  try {
    await fn();
  } finally {
    DR.RULE.minStocks = was;
  }
};
const free = () => 0;
const rowsFor = (/** @type {any} */ data) => Object.entries(data).flatMap(([s, bars]) => DR.rowsOf(s, /** @type {any} */ (W.daysOf(bars)), free).rows);

test("the learned ranking finds an order that is there, calls none where there is none, and never sees its own day", async () => {
  await small(async () => {
    const real = await DR.walk(DR.sessionsOf(rowsFor(world({ edge: 1.2 })), 0), WALK);
    const good = DR.sum(real);
    assert.ok(good.days >= 45 && /** @type {NonNullable<typeof good.ic>} */ (good.ic) > 0.15 && /** @type {NonNullable<typeof good.icT>} */ (good.icT) > 5, JSON.stringify(good));
    const none = DR.sum(await DR.walk(DR.sessionsOf(rowsFor(world({ edge: 0, seed: 5 })), 0), WALK));
    assert.ok(Math.abs(/** @type {NonNullable<typeof none.icT>} */ (none.icT)) < 3, JSON.stringify(none));
    assert.equal(DR.passed(none), false);
    // what happens after a session does not change how it was ranked
    const data = world({ edge: 1.2 });
    const cut = W.daysOf(data.S00).map((d) => d.date)[125];
    const spoiled = Object.fromEntries(Object.entries(data).map(([s, l]) => [s, l.map((/** @type {any} */ b) => (b.t > at(cut, 1000) ? { ...b, o: b.o * 3, h: b.h * 3, l: b.l * 3, c: b.c * 3 } : b))]));
    const again = await DR.walk(DR.sessionsOf(rowsFor(spoiled), 0), WALK);
    const same = real.filter((d) => d.date <= cut);
    assert.ok(same.length > 20);
    assert.deepEqual(again.filter((d) => d.date <= cut), same);
  });
});

test("the learned ranking learns in the evening, is on paper from the next session, and ranks live as the replay does", { timeout: 600000 }, async () => {
  await small(async () => {
    const data = world({ days: 130, edge: 1.2 });
    const all = datesOf(data);
    const docs = mkdocs();
    let day = all[119];
    let now = at(day, 1000);
    /**
     * @type {any[]}
     */
    /** @type {any[]} */
    const asked = [];
    const states = new Map();
    /** @type {any[]} */
    const told = [];
    const job = (/** @type {any} */ input) => {
      asked.push(input.rank);
      return work({ ...input, search: false, rank: { ...input.rank, walk: WALK } }, { open: opener(upTo(data, day)), now });
    };
    const f = new SetupFactory({ docs, scanner: /** @type {any} */ ({ states }), newest: () => day, before: /** @type {any} */ ((/** @type {string} */ d) => all[all.indexOf(d) - 1]), tell: (x) => told.push(x), log: quiet, now: () => now, job });
    assert.equal(f.rankView(day), null);
    await f.night({ search: false });
    assert.equal(asked[0].learn, true);
    let v = f.rankView(day);
    assert.deepEqual(present(v).forms.map((/** @type {any} */ x) => [x.at, x.stage, x.now.days]), [["10:15 AM", "trial", 0], ["11:15 AM", "trial", 0]]);
    assert.ok(present(v).forms[0].past.ic > 0.1 && present(v).leans.length === 6);
    // the next day at 10:15, on the bars there are by then
    const today = all[120];
    for (const [s, l] of Object.entries(data)) states.set(s, { bars: l.filter((/** @type {any} */ b) => b.t < at(today, 615)), tick: null });
    now = at(today, 614);
    f.minute();
    assert.equal(present(f.rankView(today)).picks.length, 0);
    now = at(today, 615) + 30000;
    f.minute();
    f.minute();
    v = f.rankView(today);
    assert.deepEqual(present(v).picks.map((/** @type {any} */ p) => p.side), ["long", "short"]);
    assert.ok(present(v).picks[0].stop < present(v).picks[0].entry && present(v).picks[1].stop > present(v).picks[1].entry && present(v).picks[0].expected > present(v).picks[1].expected);
    assert.equal(told.length, 0, "on paper: nobody is told to trade it");
    // the evening's record names the same two stocks
    day = today;
    now = at(day, 1000);
    await f.night({ search: false });
    assert.equal(asked[1].learn, false);
    const kept = docs.read(RANK, null).forms[0].days;
    assert.deepEqual(kept.map((/** @type {any} */ d) => [d.date, d.long, d.short]), [[today, present(v).picks[0].symbol, present(v).picks[1].symbol]]);
    assert.equal(docs.read(RANK_MODEL, null).to, today);
    // yesterday's evening missing: it says so and ranks nothing
    now = at(all[122], 616);
    f.minute();
    assert.match(present(f.rankView(all[122])).note, /not on record yet/);
  });
});
