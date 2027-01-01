"use strict";
// The sniper's measured odds (market/shotodds.js) and the replayed ways of leaving a trade (market/shotrules.js). Made-up bars
// and made-up shots with a KNOWN hit rate, so what the code says can be checked against the truth. No network, no order.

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
const B = require("../market/bench");
const O = require("../market/shotodds");
const X = require("../market/shotrules");
const { costOf } = require("../setuplab");

const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
/**
 * `n` weekdays from `from`.
 * @param {string} from
 * @param {number} n
 */
function weekdays(from, n) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/**
 * Made-up 5-minute sessions: a random walk with volume that swells now and then, so every kind of set-up fires somewhere.
 * @param {string[]} days
 * @param {number} seed
 */
function walkBars(days, seed, { start = 500, vol = 0.0016 } = {}) {
  const next = B.rng(seed);
  const g = () => next() + next() + next() + next() - 2;
  const out = [];
  let p = start;
  for (const d of days) {
    p *= 1 + g() * 0.006;
    let trend = g() * 0.0007;
    for (let m = 555; m < 930; m += 5) {
      if (next() < 0.03) trend = g() * 0.0012;
      const o = p;
      const c = o * (1 + trend + g() * vol);
      const hi = Math.max(o, c) * (1 + next() * vol);
      const lo = Math.min(o, c) * (1 - next() * vol);
      out.push({ t: at(d, m), o, h: hi, l: lo, c, v: Math.round(1000 * (0.5 + next()) * (Math.abs(c - o) / o > vol * 1.2 ? 3 : 1)) });
      p = c;
    }
  }
  return out;
}
/**
 * Shots with a known chance of reaching the target: 1.5R less costs, or −1R less costs.
 * @param {string[]} days
 * @param {number} perDay
 * @param {number} p
 * @param {number} seed
 */
function made(days, perDay, p, seed, over = {}) {
  const next = B.rng(seed);
  const out = [];
  for (const date of days) for (let k = 0; k < perDay; k += 1) {
    const hit = next() < p;
    out.push({ date, min: 600, symbol: `S${k}`, setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, how: hit ? "target" : "stop", R: hit ? 1.4 : -1.1, costR: 0.1, mfeR: hit ? 1.5 : 0.4, ...over });
  }
  return out;
}

test("the backdrop: the market must move the shot's way and the sector must not stand against it", () => {
  assert.equal(O.backdropOf("long", 0.4, 0.2), "with");
  assert.equal(O.backdropOf("long", 0.4, null), "with");
  assert.equal(O.backdropOf("long", 0.4, -0.3), "against");
  assert.equal(O.backdropOf("short", 0.4, 0.2), "against");
  assert.equal(O.backdropOf("short", -0.4, 0), "with");
  assert.equal(O.backdropOf("long", 0.05, 0.4), "flat");
  assert.equal(O.backdropOf("long", null, null), "flat");
});

test("break-even: a 1.5-to-1 plan needs 40% before costs, more with them, less when the timed-out trades earn", () => {
  assert.ok(Math.abs(present(O.breakEven({ rr: 1.5 })) - 0.4) < 1e-9);
  assert.ok(Math.abs(present(O.breakEven({ rr: 1.5, costR: 0.1 })) - 0.44) < 1e-9);
  assert.ok(present(O.breakEven({ rr: 1.5, costR: 0.1, timeShare: 0.2, timeR: 0.2 })) < present(O.breakEven({ rr: 1.5, costR: 0.1, timeShare: 0.2, timeR: -0.2 })));
  // check it: at exactly that hit rate the average comes to nothing
  const p = present(O.breakEven({ rr: 1.5, costR: 0.1, timeShare: 0.2, timeR: 0.15 }));
  assert.ok(Math.abs(p * 1.4 - (1 - 0.2 - p) * 1.1 + 0.2 * 0.15) < 1e-9);
  assert.equal(O.breakEven({ rr: 0 }), null);
});

test("a real edge with a large sample clears the bar; the words carry the sample, the range and the average", () => {
  const shots = made(weekdays("2026-01-05", 200), 3, 0.62, 11);
  const cells = O.build(shots);
  const table = { cells, families: O.families(cells) };
  const o = O.odds(table, /** @type {any} */ ({ setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, costR: 0.1 }));
  assert.equal(o.clears, true, JSON.stringify(o));
  assert.equal(o.n, 600);
  assert.ok(/** @type {NonNullable<typeof o.lo>} */ (o.lo) < 62 && /** @type {NonNullable<typeof o.hi>} */ (o.hi) > 58 && /** @type {NonNullable<typeof o.lo>} */ (o.lo) > /** @type {NonNullable<typeof o.breakEven>} */ (o.breakEven), JSON.stringify(o));
  assert.match(o.words, /Of the last 600 shots like this one, \d+ reached the target before the stop/);
  assert.match(/** @type {NonNullable<typeof o.range>} */ (o.range), /to \d+ in 100; average \+0\.\d+R after costs/);
});

test("too few shots, a losing kind, or a profit within luck are never cleared", () => {
  const days = weekdays("2026-01-05", 200);
  const shot = { setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, costR: 0.1 };
  const few = O.build(made(days.slice(0, 15), 2, 0.9, 3));
  const a = O.odds({ cells: few, families: O.families(few) }, /** @type {any} */ (shot));
  assert.equal(a.clears, false);
  assert.equal(a.enough, false);
  assert.equal(a.words, "Not enough history");
  const bad = O.build(made(days, 3, 0.35, 5));
  const b = O.odds({ cells: bad, families: O.families(bad) }, /** @type {any} */ (shot));
  assert.equal(b.clears, false);
  assert.match(b.why, /lost 0\.\d+R each/);
  const none = O.odds(null, /** @type {any} */ (shot));
  assert.equal(none.known, false);
  assert.equal(none.p, null, "no figure is shown when nothing was measured");
});

test("many kinds of shot with no edge at all: the luck correction lets almost none through", () => {
  const days = weekdays("2026-01-05", 120);
  let passed = 0;
  for (let round = 0; round < 20; round += 1) {
    const all = [];
    // 28 families, each exactly break-even after costs (p = 0.44 at 1.5 to 1 with 0.1R of costs)
    for (let f = 0; f < 14; f += 1) for (const side of ["long", "short"]) all.push(...made(days, 1, 0.44, 1000 * round + f * 7 + (side === "long" ? 1 : 2), { setup: `s${f}`, side }));
    const fam = O.families(O.build(all));
    passed += [...fam.values()].filter((x) => x.pass).length;
  }
  assert.ok(passed <= 3, `${passed} of 560 break-even families passed`);
});

test("stocks that move together are not counted as independent tries", () => {
  const days = weekdays("2026-01-05", 100);
  const next = B.rng(77);
  const together = [];
  const apart = [];
  for (const date of days) {
    const hit = next() < 0.55;
    for (let k = 0; k < 10; k += 1) {
      const mine = next() < 0.55;
      const one = (/** @type {boolean} */ h) => ({ date, min: 600, symbol: `S${k}`, setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, how: h ? "target" : "stop", R: h ? 1.4 : -1.1, costR: 0.1 });
      together.push(one(hit));
      apart.push(one(mine));
    }
  }
  const shot = { setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5 };
  const w = (/** @type {any} */ shots) => {
    const cells = O.build(shots);
    const o = O.odds({ cells, families: O.families(cells) }, /** @type {any} */ (shot));
    return /** @type {NonNullable<typeof o.hi>} */ (o.hi) - /** @type {NonNullable<typeof o.lo>} */ (o.lo);
  };
  assert.ok(w(together) > 2 * w(apart), `${w(together)} against ${w(apart)}`);
});

test("walk forward: only earlier days are used, the calibration holds, and what the bar picks is counted", async () => {
  const days = weekdays("2026-01-05", 160);
  const shots = [...made(days, 2, 0.62, 21), ...made(days, 2, 0.36, 22, { setup: "vwap-fade", backdrop: "flat" })];
  const w = await O.walk(shots);
  assert.ok(w.calibration.length >= 2);
  const big = w.calibration.filter((b) => b.n >= 60);
  assert.ok(big.length && big.every((b) => Math.abs(b.said - b.happened) < 12), JSON.stringify(w.calibration));
  assert.ok(w.picked.n > 50 && /** @type {NonNullable<typeof w.picked.avgR>} */ (w.picked.avgR) > 0.2, JSON.stringify(w.picked));
  // no look-ahead: changing the last month changes nothing predicted before it
  const cut = days[130];
  const turned = shots.map((s) => (s.date >= cut ? { ...s, how: "stop", R: -1.1 } : s));
  const a = await O.walk(shots.filter((s) => s.date < cut));
  const b = await O.walk(turned.filter((s) => s.date < cut));
  assert.deepEqual(a, b);
});

test("a kind whose live shots fall outside the measured range is demoted, and the odds say so", () => {
  const cells = O.build(made(weekdays("2026-01-05", 200), 3, 0.62, 11));
  const table = { cells, families: O.families(cells) };
  const live = (/** @type {number} */ hits, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => ({ setup: "orb", side: "long", backdrop: "with", how: i < hits ? "target" : "stop", R: i < hits ? 1.4 : -1.1 }));
  assert.deepEqual(O.demote(table, live(3, 10)), {}, "ten live shots are too few to judge");
  assert.deepEqual(O.demote(table, live(12, 20)), {}, "as measured");
  const d = O.demote(table, live(4, 20));
  assert.match(d["long|orb|with"].why, /4 times in 20/);
  const o = O.odds({ ...table, demoted: d }, /** @type {any} */ ({ setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, costR: 0.1 }));
  assert.equal(o.clears, false);
  assert.match(o.why, /not called ready until it is measured again/);
});

test("the table survives being kept and read back", () => {
  const cells = O.build(made(weekdays("2026-01-05", 80), 3, 0.6, 9));
  const back = O.load(JSON.parse(JSON.stringify({ table: O.pack(cells) })));
  const shot = { setup: "orb", side: "long", backdrop: "with", bucket: "morning", band: "strong", rr: 1.5, costR: 0.1 };
  const a = O.odds({ cells, families: O.families(cells) }, /** @type {any} */ (shot));
  const b = O.odds(/** @type {Parameters<typeof O.odds>[0]} */ (/** @type {unknown} */ (back)), /** @type {any} */ (shot));
  assert.equal(a.p, b.p);
  assert.equal(a.clears, b.clears);
  assert.equal(O.load(/** @type {any} */ (null)), null);
});

test("shots from stored bars carry their backdrop, their time of day and their band; the plan replayed by both engines agrees", () => {
  const days = weekdays("2026-06-01", 60);
  const groups = O.newGroups();
  const data = { HDFCBANK: walkBars(days, 5), ICICIBANK: walkBars(days, 6), TCS: walkBars(days, 7) };
  for (const [s, bars] of Object.entries(data)) O.addGroups(groups, s, bars);
  let n = 0;
  for (const [s, bars] of Object.entries(data)) {
    const prep = B.prepare(bars);
    const shots = O.shotsOf(s, bars, { groups, prep, cost: costOf });
    assert.ok(shots.every((x) => ["with", "flat", "against"].includes(x.backdrop) && ["strong", "usual"].includes(x.band) && x.rr > 0 && x.bucket));
    // shotrules' base management is the bench's own trade, to the thousandth of an R (the plan replayed twice, two ways)
    const by = new Map(shots.map((x) => [`${x.date}|${x.setup}|${x.side}`, x]));
    const seen = new Set();
    for (const g of [...prep.su].sort((a, z) => a.i - z.i)) {
      const key = `${prep.F.day[g.i]}|${g.id}|${g.side}`;
      if (seen.has(key) || !by.has(key)) continue;
      const mine = X.manage(prep.F, prep.P, /** @type {any} */ (g), null, { cost: costOf });
      if (!mine) continue;
      seen.add(key);
      const theirs = present(by.get(key));
      assert.equal(mine.how, theirs.how, key);
      assert.ok(Math.abs(mine.R - theirs.R) <= 0.002, `${key}: ${mine.R} against ${theirs.R}`);
      n += 1;
    }
  }
  assert.ok(n > 60, `${n} shots compared`);
});

/* ------------------------------------------------------------------------------------------- the ways of leaving */

/**
 * One session after quiet ones, with the closes given; the shot is made at bar index `i0` of the last day.
 * @param {any[]} closes
 */
function scene(closes) {
  const days = weekdays("2026-06-01", 6);
  const bars = [];
  for (const d of days.slice(0, 5)) for (let m = 555; m < 930; m += 5) bars.push({ t: at(d, m), o: 100, h: 100.3, l: 99.7, c: 100, v: 1000 });
  let p = 100;
  closes.forEach((/** @type {number} */ c, /** @type {number} */ k) => {
    bars.push({ t: at(days[5], 555 + 5 * k), o: p, h: Math.max(p, c) + 0.02, l: Math.min(p, c) - 0.02, c, v: 1000 });
    p = c;
  });
  const prep = B.prepare(bars);
  return { F: prep.F, P: prep.P, first: 5 * 75 };
}
const V = (/** @type {string} */ id) => X.VARIANTS.find((v) => v.id === id);
const free = { cost: () => 0, slipPct: 0 };

test("half at 1R with the stop at the entry: a winner that comes back keeps half an R instead of losing one", () => {
  const { F, P, first } = scene([100, 100, 100, 100.2, 100.5, 100.8, 101.1, 100.6, 100.1, 99.6, 99, 98.8, 98.8]);
  const s = { i: first + 2, side: "long", stop: 99, rr: 1.5, hold: null, key: "x", id: "x" };
  const base = present(X.manage(F, P, /** @type {any} */ (s), null, free));
  const half = present(X.manage(F, P, /** @type {any} */ (s), present(V("half")), free));
  assert.equal(base.how, "stop");
  assert.ok(Math.abs(base.R + 1) < 0.01);
  assert.ok(Math.abs(half.R - 0.5) < 0.01, `${half.R}`);
});

test("a rule reads a bar only when it has closed: the exit is the next bar's open", () => {
  const { F, P, first } = scene([100, 100, 100, 99.9, 99.4, 99.45, 101, 102, 102]);
  const s = { i: first + 2, side: "long", stop: 99, rr: 1.5, hold: null, key: "x", id: "x" };
  const r = present(X.manage(F, P, /** @type {any} */ (s), present(V("pain-0.5")), free)); // the 99.4 close is 0.6R against it
  assert.equal(r.how, "rule");
  assert.ok(Math.abs(r.R + 0.6) < 0.01, `${r.R}`);
  const base = present(X.manage(F, P, /** @type {any} */ (s), null, free));
  assert.equal(base.how, "target", "the plan itself would have won: the rule cut a winner, and that is counted against it");
});

test("no follow-through and the short side mirror the long side", () => {
  const up = scene([100, 100, 100, 99.95, 99.9, 99.92, 99.9, 99.9, 99.9, 99.9, 98.5, 98.5]);
  const dn = scene([100, 100, 100, 100.05, 100.1, 100.08, 100.1, 100.1, 100.1, 100.1, 101.5, 101.5]);
  const l = present(X.manage(up.F, up.P, /** @type {any} */ ({ i: up.first + 2, side: "long", stop: 99, rr: 1.5 }), present(V("still-6")), free));
  const s = present(X.manage(dn.F, dn.P, /** @type {any} */ ({ i: dn.first + 2, side: "short", stop: 101, rr: 1.5 }), present(V("still-6")), free));
  assert.equal(l.how, "rule");
  assert.ok(Math.abs(l.R - s.R) < 0.01, `${l.R} ${s.R}`);
  assert.ok(l.R > -0.2);
});

test("a rule is kept only when it pays in both parts of the history; on a random walk nothing is kept", () => {
  const days = weekdays("2026-01-05", 120);
  const acc = X.newAcc();
  const groups = O.newGroups();
  const cut = days[84];
  for (let k = 0; k < 6; k += 1) {
    const bars = walkBars(days, 400 + k);
    O.addGroups(groups, `S${k}`, bars);
    const prep = B.prepare(bars);
    X.addStock(acc, bars, { P: prep.P, F: prep.F, signals: /** @type {any} */ (prep.su), groups, cut, cost: costOf });
  }
  const rep = X.report(acc, { cut });
  const all = rep.rows["*"];
  assert.ok(all.early.length === 5 && all.hold.length === 7, "one setting of each family is judged");
  assert.ok(all.early[0].n > 200);
  for (const r of [...all.early, ...all.hold]) {
    if (r.keep) assert.ok(/** @type {NonNullable<typeof r.earlier.ruleR>} */ (r.earlier.ruleR) > /** @type {NonNullable<typeof r.earlier.baseR>} */ (r.earlier.baseR) && /** @type {NonNullable<typeof r.latest.ruleR>} */ (r.latest.ruleR) > /** @type {NonNullable<typeof r.latest.baseR>} */ (r.latest.baseR));
    else assert.ok(r.why.length > 10);
  }
  assert.equal(X.rulesFor(null, "orb").measured, false);
  assert.equal(X.rulesFor(rep, "orb").measured, true);
});

test("a rule that truly helps is found: shots that sink from the first bar and never recover", () => {
  const acc = X.newAcc();
  const days = weekdays("2026-01-05", 160);
  days.forEach((date, k) => {
    const late = k >= 110;
    // half the days win at once; the other half drift down to the stop slowly: leaving early saves on each
    const win = k % 2 === 0;
    const base = win ? 1.4 : -1.1;
    const rule = win ? 1.4 : -0.5 - (k % 5) * 0.02;
    for (const v of X.VARIANTS) for (const su of ["orb", "*"]) {
      let x = acc.get(`${v.id}|${su}`);
      if (!x) acc.set(`${v.id}|${su}`, (x = { early: fresh(), late: fresh() }));
      add(late ? x.late : x.early, date, base, v.id === "vwap" ? rule : base);
    }
  });
  const rep = X.report(acc, { names: { orb: "Opening range" } });
  assert.deepEqual(rep.rows.orb.keepEarly, ["vwap"]);
  assert.equal(rep.rows.orb.ship, null);
  assert.deepEqual(X.rulesFor(rep, "orb").early.map((v) => v.id), ["vwap"]);
  function fresh() {
    return { n: 0, base: 0, rule: 0, saved: 0, cost: 0, changed: 0, lossN: 0, loss: 0, ruleLossN: 0, ruleLoss: 0, days: new Map() };
  }
  /**
   * @param {any} c
   * @param {string} date
   * @param {number} b
   * @param {number} r
   */
  function add(c, date, b, r) {
    c.n += 1;
    c.base += b;
    c.rule += r;
    if (Math.abs(r - b) > 1e-9) c.changed += 1; // as the real sum does
    if (r > b) c.saved += r - b;
    if (b < 0) {
      c.lossN += 1;
      c.loss += b;
    }
    if (r < 0) {
      c.ruleLossN += 1;
      c.ruleLoss += r;
    }
    c.days.set(date, r - b);
  }
});

test("30 Dec 2026: a rule that changed a handful of trades is not kept, whatever its t says", () => {
  const sums = () => ({ n: 0, base: 0, rule: 0, saved: 0, cost: 0, changed: 0, lossN: 0, loss: 0, ruleLossN: 0, ruleLoss: 0, days: new Map() });
  const put = (/** @type {any} */ c, /** @type {string} */ date, /** @type {number} */ base, /** @type {number} */ rule) => {
    const d = rule - base;
    c.n += 1;
    c.base += base;
    c.rule += rule;
    if (Math.abs(d) > 1e-9) c.changed += 1;
    if (d > 0) c.saved += d;
    else c.cost -= d;
    if (base < 0) {
      c.lossN += 1;
      c.loss += base;
    }
    if (rule < 0) {
      c.ruleLossN += 1;
      c.ruleLoss += rule;
    }
    c.days.set(date, (c.days.get(date) || 0) + d);
  };
  // 405 trades over 90 days; the rule changes nine of them, each by +0.10R: the t over day sums is 3.1
  const make = (/** @type {number} */ every) => {
    const x = { early: sums(), late: sums() };
    for (let d = 0; d < 90; d += 1) {
      const part = d < 63 ? x.early : x.late;
      for (let k = 0; k < 4 + (d % 2); k += 1) {
        const base = (k + d) % 2 ? -1.2 : 1.3;
        put(part, `d${String(d).padStart(2, "0")}`, base, k === 0 && d % every === every - 1 && base < 0 ? base + 0.1 : base);
      }
    }
    return x;
  };
  const level = X.VARIANTS.find((q) => q.id === "level");
  const few = X.judge(make(10), /** @type {NonNullable<typeof level>} */ (level));
  assert.equal(/** @type {NonNullable<typeof few.earlier.changed>} */ (few.earlier.changed) + /** @type {NonNullable<typeof few.latest.changed>} */ (few.latest.changed), 9);
  assert.ok(/** @type {NonNullable<typeof few.earlier.changed>} */ (few.earlier.changed) + /** @type {NonNullable<typeof few.latest.changed>} */ (few.latest.changed) < X.SHIP.changed);
  assert.equal(few.keep, false);
  assert.match(few.why, /It changed only \d+ of 405 trades .*too few to tell a rule from luck/);
  // the same rule changing a loser on every other day (45 trades, 14 of them in the latest part) is judged as before
  const many = X.judge(make(2), /** @type {NonNullable<typeof level>} */ (level));
  assert.ok(/** @type {NonNullable<typeof many.earlier.changed>} */ (many.earlier.changed) + /** @type {NonNullable<typeof many.latest.changed>} */ (many.latest.changed) >= X.SHIP.changed && /** @type {NonNullable<typeof many.latest.changed>} */ (many.latest.changed) >= X.SHIP.changedLate, JSON.stringify([many.earlier.changed, many.latest.changed]));
  assert.doesNotMatch(many.why, /too few to tell/);
});
