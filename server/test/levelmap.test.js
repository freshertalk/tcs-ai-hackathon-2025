"use strict";
// The level map (levels-v2): the standard formulas, the first-touch test, zones counted by independent sources, and the
// verdict against the mirror price. Made-up prices check the mechanics only.

const test = require("node:test");
const assert = require("node:assert/strict");
const LM = require("../market/levelmap");
const { bars5 } = require("./helpers/synthbars");
const { surely } = require("./helpers/surely");

const near = (/** @type {number} */ a, /** @type {number} */ b, tol = 1e-6) => Math.abs(a - b) <= tol;
const istDate = (/** @type {number} */ ms) => new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * Sessions of three bars each with a chosen open, high, low and close; `scale(date, index)` moves a session's prices.
 * @param {number} n
 */
function shaped(n, /** @type {(date: string, made: number) => number} */ scale = () => 1) {
  const out = [];
  const d = new Date("2026-03-02T00:00:00Z"); // a Monday
  let made = 0;
  while (made < n) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
      const date = d.toISOString().slice(0, 10);
      const k = scale(date, made);
      const t0 = Date.parse(`${date}T09:15:00+05:30`);
      out.push({ t: t0, o: 102 * k, h: 110 * k, l: 102 * k, c: 109 * k, v: 100 }, { t: t0 + 300000, o: 109 * k, h: 109 * k, l: 100 * k, c: 101 * k, v: 100 }, { t: t0 + 600000, o: 101 * k, h: 104 * k, l: 101 * k, c: 104 * k, v: 100 });
      made += 1;
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
const priceOf = (/** @type {any[]} */ levels, /** @type {string} */ kind) => levels.filter((/** @type {{ kind: any; }} */ x) => x.kind === kind).map((/** @type {{ price: any; }} */ x) => x.price);

test("the standard formulas: floor, Fibonacci, Camarilla, Woodie, DeMark and the central pivot range", () => {
  const S = LM.sessionsOf(shaped(30));
  const k = S.length; // the next session: yesterday is open 102, high 110, low 100, close 104
  const { adr, levels } = surely(LM.levelsFor(S, k, "2026-04-13", null));
  assert.ok(near(adr, 10));
  const one = (/** @type {any} */ kind) => {
    const p = priceOf(levels, kind);
    assert.equal(p.length, 1, kind);
    return p[0];
  };
  const P = (110 + 100 + 104) / 3;
  assert.ok(near(one("pdh"), 110) && near(one("pdl"), 100) && near(one("pdc"), 104));
  assert.ok(near(one("p"), P) && near(one("r1"), 2 * P - 100) && near(one("s1"), 2 * P - 110));
  assert.ok(near(one("r2"), P + 10) && near(one("s2"), P - 10) && near(one("r3"), 110 + 2 * (P - 100)) && near(one("s3"), 100 - 2 * (110 - P)));
  assert.ok(near(one("fr1"), P + 3.82) && near(one("fs1"), P - 3.82) && near(one("fr2"), P + 6.18) && near(one("fs2"), P - 6.18));
  assert.ok(near(one("ch3"), 106.75) && near(one("cl3"), 101.25) && near(one("ch4"), 109.5) && near(one("cl4"), 98.5));
  assert.ok(near(one("wp"), 104.5) && near(one("wr1"), 109) && near(one("ws1"), 99));
  assert.ok(near(one("dr1"), 112) && near(one("ds1"), 102)); // the close was above the open
  assert.ok(near(one("bc"), 105) && near(one("tc"), 2 * P - 105));
  assert.ok(near(one("h20"), 110) && near(one("l20"), 100));
  // no open yet: no projection from it
  assert.equal(priceOf(levels, "adru").length, 0);
  const withOpen = surely(LM.levelsFor(S, k, "2026-04-13", 103)).levels;
  assert.ok(near(priceOf(withOpen, "adru")[0], 108) && near(priceOf(withOpen, "adr1d")[0], 93));
  // every name has a family, and every family a source
  for (const [id, [name, fam]] of Object.entries(LM.KINDS)) assert.ok(name && LM.FAMILIES[fam] && LM.SOURCE[fam], id);
});

test("last week and last month are the completed ones; round numbers step with the price", () => {
  // each calendar week trades 1% higher than the one before
  const weekNo = (/** @type {string} */ date) => Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse("2026-03-02T00:00:00Z")) / (7 * 86400000));
  const S = LM.sessionsOf(shaped(33, /** @type {any} */ ((/** @type {any} */ date) => 1 + 0.01 * weekNo(date))));
  const k = S.length - 1; // a Wednesday in the seventh week
  const day = S[k];
  const { levels } = surely(LM.levelsFor(S, k, day.date, day.o));
  const lastWeek = S.filter((s) => weekNo(s.date) === weekNo(day.date) - 1);
  assert.equal(lastWeek.length, 5);
  assert.ok(near(priceOf(levels, "pwh")[0], Math.max(...lastWeek.map((s) => s.h))));
  assert.ok(near(priceOf(levels, "pwl")[0], Math.min(...lastWeek.map((s) => s.l))));
  const wp = (Math.max(...lastWeek.map((s) => s.h)) + Math.min(...lastWeek.map((s) => s.l)) + lastWeek[4].c) / 3;
  assert.ok(near(priceOf(levels, "wkp")[0], wp));
  const lastMonth = S.filter((s) => s.mo === "2026-03");
  assert.ok(near(priceOf(levels, "pmh")[0], Math.max(...lastMonth.map((s) => s.h))));
  assert.ok(near(priceOf(levels, "pml")[0], Math.min(...lastMonth.map((s) => s.l))));
  assert.equal(LM.roundStep(1600), 100);
  assert.equal(LM.roundStep(480), 10);
  assert.equal(LM.roundStep(26000), 1000);
  assert.equal(LM.roundStep(95), 5);
});

test("a session's levels use nothing from that session or after it (only its open)", () => {
  const bars = bars5(40, 11);
  const S = LM.sessionsOf(bars);
  const k = 30;
  const before = JSON.stringify(LM.levelsFor(S, k, S[k].date, S[k].o));
  const T = LM.sessionsOf(bars.map((b) => (b.t >= S[k].bars[1].t ? { ...b, o: b.o * 1.2, h: b.h * 1.3, l: b.l * 1.1, c: b.c * 1.2 } : b)));
  assert.equal(T[k].o, S[k].o);
  assert.equal(JSON.stringify(LM.levelsFor(T, k, T[k].date, T[k].o)), before);
  assert.equal(LM.levelsFor(S, 20, S[20].date, S[20].o), null); // needs 21 earlier sessions
});

test("the first touch: held, broken, undecided, never reached, and nothing after 2:30 PM", () => {
  const mins = Array.from({ length: 75 }, (_, i) => 9 * 60 + 15 + 5 * i);
  const flat = (/** @type {number} */ c) => ({ o: c, h: c + 0.1, l: c - 0.1, c });
  const day = (/** @type {ArrayLike<any> | { [s: string]: any; }} */ edits, base = 102) => {
    const bars = Array.from({ length: 75 }, () => flat(base));
    for (const [i, b] of Object.entries(edits)) bars[/** @type {number} */ (/** @type {unknown} */ (i))] = b;
    return bars;
  };
  const L = 100;
  const U = 1;
  // from above (a support test)
  assert.equal(LM.test(/** @type {any} */ (day({ 5: { o: 102, h: 102, l: 99.8, c: 100.5 }, 6: flat(101.2) })), mins, L, 3, U), 0); // held
  assert.equal(LM.test(/** @type {any} */ (day({ 5: { o: 102, h: 102, l: 99.8, c: 100.5 }, 6: flat(98.9) })), mins, L, 3, U), 1); // broke
  // from below (a resistance test)
  assert.equal(LM.test(/** @type {any} */ (day({ 5: { o: 98, h: 100.2, l: 98, c: 99.6 }, 6: flat(98.9) }, 98)), mins, L, 3, U), 3); // held
  assert.equal(LM.test(/** @type {any} */ (day({ 5: { o: 98, h: 100.2, l: 98, c: 99.6 }, 6: flat(101.1) }, 98)), mins, L, 3, U), 4); // broke
  // touched, then two hours inside the unit either way
  const quiet = day({ 5: { o: 102, h: 102, l: 99.8, c: 100.5 } });
  for (let i = 6; i < 75; i += 1) quiet[i] = flat(100.4);
  assert.equal(LM.test(/** @type {any} */ (quiet), mins, L, 3, U), 2);
  assert.equal(LM.test(/** @type {any} */ (day({})), mins, L, 3, U), -1); // never reached
  assert.equal(LM.test(/** @type {any} */ (day({ 2: { o: 102, h: 102, l: 99.8, c: 102 } })), mins, L, 3, U), -1); // a touch before the test starts does not count
  assert.equal(LM.test(/** @type {any} */ (day({ 66: { o: 102, h: 102, l: 99.8, c: 100.5 }, 67: flat(101.2) })), mins, L, 3, U), -1); // 2:45 PM is too late
});

test("a zone counts independent sources: formulas from the same yesterday are one source", () => {
  const zones = LM.cluster(
    [
      { kind: "p", price: 100 },
      { kind: "wr1", price: 100.3 },
      { kind: "ch3", price: 100.4 },
      { kind: "pwh", price: 100.6 },
      { kind: "rnd", price: 103 },
    ],
    10
  );
  assert.equal(zones.length, 2);
  assert.deepEqual(zones[0].kinds, ["p", "wr1", "ch3", "pwh"]);
  assert.equal(zones[0].families, 4);
  assert.equal(zones[0].sources, 2); // yesterday, last week
  assert.ok(near(zones[0].price, (100 + 100.3 + 100.4 + 100.6) / 4));
  assert.equal(zones[1].sources, 1);
  // a chain of close levels does not grow into one wide zone
  const chain = LM.cluster(
    [0, 0.4, 0.8, 1.2, 1.6].map((x) => ({ kind: "rnd", price: 100 + x })),
    10
  );
  assert.ok(chain.length >= 2 && chain.every((z) => z.high - z.low <= 1 + 1e-9));
});

test("on noise no kind of level is proven, whether volatility is steady or changes from day to day", () => {
  for (const volMode of ["flat", "cluster"]) {
    const acc = LM.newAcc();
    for (let j = 0; j < 12; j += 1) LM.benchStock(acc, `S${j}`, bars5(150, 300 + j, /** @type {any} */ ({ volMode })));
    const rep = LM.report(acc);
    assert.equal(rep.available, true);
    assert.equal(rep.stocks, 12);
    const all = [...rep.rows, ...rep.zones];
    assert.ok(all.length > 50, `${all.length} kinds`);
    assert.deepEqual(
      all.filter((r) => surely(r.strict).pass).map((r) => r.id),
      [],
      volMode
    );
    // the level and its mirror are the same thing to a random walk: the average t is near zero
    const ts = all.map((r) => r.t).filter((t) => typeof t === "number");
    const mean = ts.reduce((a, t) => a + t, 0) / ts.length;
    assert.ok(Math.abs(mean) < 0.6, `${volMode}: mean t ${mean}`);
    assert.ok(ts.filter((t) => Math.abs(t) >= 2).length / ts.length < 0.2, volMode);
    // mirrors hold alike from above and from below in a symmetric world
    assert.ok(Math.abs(surely(surely(rep.control).asSupportPct) - surely(surely(rep.control).asResistancePct)) < 4);
  }
});

test("a planted effect is found: yesterday's high and low hold better than their mirror prices, and say so with figures", () => {
  const acc = LM.newAcc();
  const stocks = Array.from({ length: 12 }, (_, j) => bars5(150, 500 + j, /** @type {any} */ ({ sticky: true })));
  stocks.forEach((b, j) => LM.benchStock(acc, `S${j}`, b));
  const rep = LM.report(acc);
  for (const id of ["pdh", "pdl"]) {
    const r = rep.rows.find((x) => x.id === id);
    assert.equal(surely(r).verdict, LM.HOLDS, `${id}: ${surely(r).why}`);
    assert.equal(surely(surely(r).strict).pass, true, id);
    assert.ok(surely(r).edgePct > 10 && surely(surely(r).earlier).edgePct > 0 && surely(r).latest.edgePct > 0);
    assert.ok(surely(surely(r).holdPct) > surely(surely(r).mirrorPct) && surely(surely(r).holdRange)[0] <= surely(surely(r).holdPct) && surely(surely(r).holdPct) <= surely(surely(r).holdRange)[1]);
    assert.match(surely(surely(r).why), /mirror price/);
    assert.match(surely(surely(r).strict).why, /kinds of level tried/);
  }
  // a kind nothing was planted for stays unproven
  assert.notEqual(surely(surely(rep.rows.find((x) => x.id === "rnd")).strict).pass, true);

  // the map now: a live session (cut mid-way), supports below the price, resistances above, the nearest first
  const bars = stocks[0];
  const today = istDate(bars[bars.length - 1].t);
  const liveBars = bars.slice(0, bars.length - 40);
  const map = LM.mapNow(liveBars, rep, { today });
  assert.equal(map.available, true);
  assert.equal(map.forSession, "today");
  assert.equal(map.measured, true);
  assert.ok(surely(map.supports).length && surely(map.resistances).length);
  assert.ok(surely(map.supports).every((z) => z.price < surely(map.price) && z.side === "support" && z.awayPct < 0));
  assert.ok(surely(map.resistances).every((z) => z.price >= surely(map.price) && z.side === "resistance"));
  for (const list of [map.supports, map.resistances]) for (let i = 1; i < surely(list).length; i += 1) assert.ok(surely(list)[i].awayAdr >= surely(list)[i - 1].awayAdr);
  const zones = [...surely(map.supports), ...surely(map.resistances)];
  for (const z of zones) {
    assert.ok(z.names.length >= 1 && z.sources >= 1 && z.sources <= z.families);
    if (z.proven) assert.ok(typeof z.holdPct === "number" && typeof z.mirrorPct === "number" && z.provenBy && z.tests > 0);
    else assert.equal(z.holdPct, null);
  }
  // every zone that has yesterday's high or low in it is proven, and names it first
  const mine = zones.filter((z) => z.names.some((/** @type {string} */ n) => /^Yesterday's (high|low)$/.test(n)));
  assert.ok(mine.every((z) => z.proven));
  // without a bench record the same levels are drawn, with nothing claimed for them
  const bare = LM.mapNow(liveBars, null, { today });
  assert.equal(bare.measured, false);
  assert.ok([...surely(bare.supports), ...surely(bare.resistances)].every((z) => !z.proven && z.holdPct === null));
  assert.deepEqual(surely(bare.supports).map((z) => z.price), surely(map.supports).map((z) => z.price));
  assert.match(surely(bare.note), /Not measured yet/);
  // after the close the map is for the next session: nothing that needs its open
  const next = LM.mapNow(bars, rep, { today: "2099-01-01" });
  assert.equal(next.forSession, "the next session");
  assert.ok([...surely(next.supports), ...surely(next.resistances)].every((z) => z.names.every((/** @type {string} */ n) => !/^Open |Opening-range|Initial/.test(n))));
});

test("too little history says so, and too few sessions gives no verdicts", () => {
  assert.equal(LM.mapNow(bars5(10, 3), null).available, false);
  const acc = LM.newAcc();
  LM.benchStock(acc, "S", bars5(40, 3));
  const rep = LM.report(acc);
  assert.equal(rep.available, false);
  assert.match(surely(rep.reason), /Too few sessions/);
});

test("30 Dec 2026: on a weekend the map for the next session counts last week and last month from that session, not from the calendar day", () => {
  // every session flat at a base with one bar a rupee higher and one a rupee lower: September 1018, October 1022, its last week 1030
  /**
   * @type {import("../types/market").Bar[] | null}
   */
  const bars = [];
  for (let t = Date.parse("2026-08-17T00:00:00Z"); t <= Date.parse("2026-10-30T00:00:00Z"); t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    const base = d >= "2026-10-26" ? 1030 : d >= "2026-10-01" ? 1022 : 1018;
    for (let i = 0; i < 75; i += 1) bars.push({ t: Date.parse(`${d}T09:15:00+05:30`) + i * 300000, o: base, h: base + (i === 20 ? 1 : 0) + 0.1, l: base - (i === 40 ? 1 : 0) - 0.1, c: base, v: 1000 });
  }
  const priceOf = (/** @type {string | undefined} */ today, /** @type {string} */ name) => {
    const m = LM.mapNow(bars, null, { today });
    assert.equal(m.forSession, "the next session");
    const z = [...surely(m.resistances), ...surely(m.supports)].find((x) => x.names.includes(name));
    return z ? z.price : null;
  };
  // Friday 30 October was the last session; Monday 2 November is the next
  const monday = [priceOf("2026-11-02", "Last week's high"), priceOf("2026-11-02", "Last month's high")];
  assert.ok(surely(surely(monday)[0]) > 1030 && surely(surely(monday)[0]) < 1032 && surely(surely(monday)[1]) > 1030 && surely(surely(monday)[1]) < 1032, `the week of 26–30 October and October itself (${monday})`);
  for (const day of ["2026-10-31", "2026-11-01", undefined]) assert.deepEqual([priceOf(day, "Last week's high"), priceOf(day, "Last month's high")], monday, `${day}: the same levels as on Monday morning`);
});

test("1 Jan 2027: kinds on trial (unfilled gaps, anchored VWAP, today's value area) are benched apart and drawn only once proven", () => {
  for (const [id, [name, fam]] of Object.entries(LM.TRIAL)) assert.ok(name && LM.FAMILIES[fam] && LM.SOURCE[fam] && !LM.KINDS[id], id);
  // thirty sessions; from the 26th on every price is 20% higher: a gap up from 104 to 122.4 that is never traded back to
  const raw = shaped(30, (_, made) => (made >= 25 ? 1.2 : 1));
  const S = LM.sessionsOf(raw);
  const k = S.length;
  const { adr } = surely(LM.levelsFor(S, k, "2026-04-13", null));
  const got = LM.trialFor(S, k, adr);
  assert.deepEqual(priceOf(got, "gapf"), [104], "the close before the gap");
  // the VWAP from the first bar of the gap session (also the bar of the 20-session high) to yesterday's close: equal volumes
  const typical = (/** @type {any[]} */ bars) => bars.reduce((a, b) => a + (b.h + b.l + b.c) / 3, 0) / bars.length;
  const since = S.slice(25).flatMap((s) => s.bars);
  assert.ok(near(priceOf(got, "avh")[0], typical(since)) && near(priceOf(got, "avg")[0], typical(since)));
  // the 20-session low is the second bar of the first of the twenty sessions
  const low = [...S[k - 20].bars.slice(1), ...S.slice(k - 19).flatMap((s) => s.bars)];
  assert.ok(near(priceOf(got, "avl")[0], typical(low)));
  // a gap that was traded back to is no level; nor is there anything with too little history
  const filled = LM.sessionsOf(shaped(30, (_, made) => (made === 25 ? 1.2 : 1)));
  // (one session 20% higher: the gap up to it was traded back to the next day; the gap down from its close of 124.8 never was)
  assert.deepEqual(priceOf(LM.trialFor(filled, filled.length, 10), "gapf"), [124.8]);
  assert.deepEqual(LM.trialFor(S, 10, adr), []);
  // none of them is among the levels every map draws, and the formulas above are untouched by them
  assert.equal(surely(LM.levelsFor(S, k, "2026-04-13", null)).levels.some((/** @type {any} */ x) => LM.TRIAL[x.kind]), false);

  // today's own value area: only once the first hour is over
  const day = bars5(1, 5);
  assert.deepEqual(LM.formedTrial(day.slice(0, 10)), []);
  const formed = LM.formedTrial(day);
  assert.deepEqual(formed.map((x) => [x.kind, x.from]), [["dpoc", 12], ["dvah", 12], ["dval", 12]]);
  assert.ok(formed[1].price > formed[2].price && formed[0].price <= formed[1].price && formed[0].price >= formed[2].price);

  // the map: without a verdict the gap is not drawn; with "holds" (stricter reading too) it is, under its own name
  const zonesOf = (/** @type {any} */ rec) => {
    // today (the 30th session) trades back down at the old prices, beside the close the gap left behind: the five nearest are listed
    const m = /** @type {any} */ (LM.mapNow(shaped(30, (_, made) => (made >= 25 && made < 29 ? 1.2 : 1)), rec));
    return [...m.supports, ...m.resistances].flatMap((/** @type {any} */ z) => z.names);
  };
  const row = (/** @type {string} */ verdict, pass = true) => ({ rows: [], zones: [], trial: [{ id: "gapf", name: LM.TRIAL.gapf[0], verdict, strict: { pass, why: "" }, latest: { holdPct: 61, mirrorPct: 50, edgePct: 9, tests: 400 } }] });
  assert.equal(zonesOf(null).includes(LM.TRIAL.gapf[0]), false);
  assert.equal(zonesOf(row("not proven")).includes(LM.TRIAL.gapf[0]), false);
  assert.equal(zonesOf(row(LM.HOLDS, false)).includes(LM.TRIAL.gapf[0]), false);
  assert.equal(zonesOf(row(LM.HOLDS)).includes(LM.TRIAL.gapf[0]), true);
});

test("1 Jan 2027: the bench tests the kinds on trial and reports them apart; the other kinds' figures do not move", () => {
  const acc = LM.newAcc();
  const stocks = Array.from({ length: 6 }, (_, j) => bars5(120, 700 + j));
  stocks.forEach((b, j) => LM.benchStock(acc, `S${j}`, b));
  const rep = /** @type {any} */ (LM.report(acc));
  assert.ok(rep.available);
  const ids = rep.trial.map((/** @type {any} */ r) => r.id);
  for (const id of ["avh", "avl", "dpoc", "dvah", "dval"]) assert.ok(ids.includes(id), id);
  for (const r of rep.trial) assert.ok(LM.TRIAL[r.id] && r.strict && typeof r.strict.pass === "boolean" && r.levelTests > 0, r.id);
  assert.equal(rep.rows.some((/** @type {any} */ r) => LM.TRIAL[r.id]), false);
  // the same sessions without the kinds on trial: every other row and zone is the same to the last figure
  const bare = LM.newAcc();
  stocks.forEach((b, j) => LM.benchStock(bare, `S${j}`, b));
  for (const id of Object.keys(LM.TRIAL)) bare.keys.delete(id);
  const plain = /** @type {any} */ (LM.report(bare));
  assert.deepEqual(plain.rows, rep.rows);
  assert.deepEqual(plain.zones, rep.zones);
  assert.deepEqual(plain.control, rep.control);
  assert.deepEqual(plain.trial, []);
});
