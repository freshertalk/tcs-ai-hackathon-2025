"use strict";
// The trend layer (trend-v1): each published piece on a case with a known answer, no look-ahead anywhere, and the lead given
// only to a model that measurably beats the usual drift on sessions it was never fitted on. Made-up prices check the
// mechanics only: no accuracy figure from them means anything.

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
const TF = require("../market/trendfc");
const { rng, gauss, days } = require("./helpers/synthbars");

const near = (/** @type {number} */ a, /** @type {number} */ b, tol = 1e-9) => Math.abs(a - b) <= tol;
const mean = (/** @type {Float32Array<ArrayBuffer> | number[]} */ a, /** @type {number} */ from, /** @type {number} */ to) => {
  let s = 0;
  for (let i = from; i < to; i += 1) s += a[i];
  return s / (to - from);
};
const market = (/** @type {any} */ n, seed = 99) => {
  const r = rng(seed);
  return Array.from({ length: n }, () => gauss(r) * 0.008);
};
const universe = (/** @type {number} */ stocks, /** @type {number} */ n, opts = {}) => {
  const common = market(n);
  return Array.from({ length: stocks }, (_, j) => ({ symbol: `S${j}`, days: days(n, 1000 + j, { common: /** @type {any} */ (common), ...opts }) }));
};

test("log-gamma on known values", () => {
  assert.ok(near(TF.lgamma(1), 0, 1e-10));
  assert.ok(near(TF.lgamma(5), Math.log(24), 1e-9));
  assert.ok(near(TF.lgamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-9));
  assert.ok(near(TF.lgamma(20.5) - TF.lgamma(19.5), Math.log(19.5), 1e-9)); // Γ(z+1) = zΓ(z)
});

test("the change detector: quiet while nothing changes, loud soon after the behaviour changes", () => {
  const r = rng(11);
  const xs = Float64Array.from({ length: 520 }, (_, t) => gauss(r) * (t >= 400 ? 3.5 : 1));
  const { cp, run } = TF.changePoints(xs);
  assert.ok(mean(cp, 150, 400) < 0.12, `quiet stretch: ${mean(cp, 150, 400)}`);
  assert.ok(run[399] > 250, `one long stretch before the change: ${run[399]}`);
  let first = -1;
  for (let t = 400; t < 440; t += 1) if (cp[t] >= 0.5) { first = t; break; }
  assert.ok(first >= 400 && first <= 425, `warned at ${first}`);
  assert.ok(run[450] <= 55, `the stretch is counted from the change: ${run[450]}`);
  // later, the new stretch is the old news again
  assert.ok(cp[519] < 0.2 && run[519] >= 90 && run[519] <= 125, `${cp[519]} ${run[519]}`);
  // a value that is not a number changes nothing
  const withGap = Float64Array.from(xs);
  withGap[100] = NaN;
  const g = TF.changePoints(withGap);
  assert.equal(g.cp[100], g.cp[99]);
  assert.equal(g.run[100], g.run[99]);
  // uses only what came before: the answer at t does not move when the future does
  const other = Float64Array.from(xs, (v, t) => (t > 300 ? v * 5 : v));
  const o = TF.changePoints(other);
  for (let t = 0; t <= 300; t += 1) assert.equal(o.cp[t], cp[t]);
});

test("the Kalman drift: its sign follows a real drift, and noise alone stays small", () => {
  const r = rng(5);
  const up = Float64Array.from({ length: 400 }, () => 1 + gauss(r)); // a drift of one usual move a session: far above the noise
  const down = Float64Array.from(up, (v) => -v);
  const flat = Float64Array.from({ length: 400 }, () => gauss(r));
  assert.ok(TF.kalman(up, 1e-3)[399] > 3);
  assert.ok(TF.kalman(down, 1e-3)[399] < -3);
  assert.ok(near(TF.kalman(down, 1e-3)[399], -TF.kalman(up, 1e-3)[399], 1e-6));
  assert.ok(Math.abs(mean(TF.kalman(flat, 1e-4), 100, 400)) < 1.5);
  const gap = Float64Array.from(up);
  gap[10] = NaN;
  assert.equal(TF.kalman(gap, 1e-3)[10], TF.kalman(gap, 1e-3)[9]);
});

test("the two-state hidden Markov model finds the calm and the turbulent stretch", () => {
  const r = rng(3);
  const x = Float64Array.from({ length: 750 }, (_, t) => gauss(r) * (t >= 300 && t < 450 ? 0.03 : 0.008));
  const par = must(TF.hmmFit(x));
  assert.ok(par.va[1] > 5 * par.va[0], JSON.stringify(par.va)); // state 1 is the turbulent one
  assert.ok(par.A[0][0] > 0.9 && par.A[1][1] > 0.8); // both states last
  let post = [0.5, 0.5];
  const turb = [];
  for (let t = 0; t < x.length; t += 1) {
    post = TF.hmmStep(/** @type {NonNullable<typeof par>} */ (par), post, x[t]);
    turb.push(post[1]);
  }
  assert.ok(mean(turb, 330, 450) > 0.85, `in the storm: ${mean(turb, 330, 450)}`);
  assert.ok(mean(turb, 100, 300) < 0.2 && mean(turb, 520, 750) < 0.2);
  assert.equal(TF.hmmFit(x.subarray(0, 50)), null);
  assert.equal(TF.hmmFit(new Float64Array(200)), null); // no movement at all
});

test("a stock's readings use nothing from later sessions, and neither do the ranks or the market's state", () => {
  const U = universe(20, 900);
  const cutAt = 700;
  const changed = U.map((s) => ({ symbol: s.symbol, days: s.days.map((d, i) => (i > cutAt ? { ...d, o: d.o * 1.4, h: d.h * 1.9, l: d.l * 0.6, c: d.c * (1.2 + 0.3 * Math.sin(i)), v: d.v * 7 } : d)) }));
  const a = TF.prepare(U);
  const b = TF.prepare(changed);
  assert.equal(a.available, true);
  const P = TF.FEATURES.length;
  let rows = 0;
  for (let s = 0; s < U.length; s += 1) {
    for (let i = TF.WARM; i <= cutAt; i += 1) {
      assert.equal(must(a.R)[s].ok[i], must(b.R)[s].ok[i]);
      if (!must(a.R)[s].ok[i]) continue;
      rows += 1;
      for (let j = 0; j < P; j += 1) assert.equal(must(a.R)[s].X[i * P + j], must(b.R)[s].X[i * P + j], `stock ${s} session ${i} ${TF.FEATURES[j][0]}`);
      assert.equal(must(a.R)[s].state[i], must(b.R)[s].state[i]);
    }
  }
  assert.ok(rows > 8000);
  // and the later sessions did change
  assert.notEqual(must(a.R)[0].X[(cutAt + 30) * P + 3], must(b.R)[0].X[(cutAt + 30) * P + 3]);
  // the ranks are centred with unit spread on every date
  const col = TF.FEATURES.findIndex(([id]) => id === "xs12");
  const g = 600;
  const vals = must(a.lists)[g].map((pk) => must(a.R)[Math.floor(pk / 4096)].X[(pk % 4096) * P + col]);
  assert.equal(vals.length, 20);
  assert.ok(Math.abs(vals.reduce((x, y) => x + y, 0)) < 1e-4);
  assert.ok(near(Math.max(...vals), (19.5 / 20 - 0.5) * Math.sqrt(12), 1e-5));
});

test("the plain trend rule: a steady riser is up with every reading agreeing; a faller is down", () => {
  const rise = days(400, 7, { sd: 0.01 }).map((d, i) => ({ ...d, c: 100 * Math.exp(0.004 * i), h: 100 * Math.exp(0.004 * i) * 1.002, l: 100 * Math.exp(0.004 * i) * 0.998, o: 100 * Math.exp(0.004 * i - 0.001) }));
  const up = TF.readings(rise);
  assert.equal(up.state[399], 1);
  assert.equal(up.votes[399], 5);
  const t = TF.trendAt(up, 399, /** @type {any} */ ({ hmm: 0.9, date: "2020-01-01" }));
  assert.equal(t.state, "up");
  assert.equal(t.agree, 5);
  assert.equal(t.age, 400 - TF.WARM); // up for as long as it could be read
  assert.deepEqual(t.votes.map((v) => v.dir), ["up", "up", "up", "up", "up"]);
  assert.deepEqual(t.market, { state: "turbulent", turbulentPct: 90, asOf: "2020-01-01" });
  const fall = rise.map((d, i) => ({ ...d, c: 100 * Math.exp(-0.004 * i), h: 100 * Math.exp(-0.004 * i) * 1.002, l: 100 * Math.exp(-0.004 * i) * 0.998 }));
  assert.equal(TF.trendAt(TF.readings(fall), 399, null).state, "down");
  assert.equal(TF.trendAt(TF.readings(fall), 399, null).market, null);
});

test("random walks: nothing beats the usual drift, so the layer is given no weight", async () => {
  const rep = await TF.bench(universe(24, 1500));
  assert.equal(rep.available, true);
  assert.equal(rep.version, "trend-v1");
  assert.deepEqual(rep.rows.map((r) => r.id), ["trend:day", "trend:week", "trend:month", "trend:2month"]);
  assert.equal(rep.folds, 5);
  assert.equal(rep.scored, 1500 - TF.WARM - TF.MIN_TRAIN);
  for (const r of rep.rows) {
    assert.notEqual(r.verdict, TF.BEATS, `${r.id}: ${r.why}`);
    assert.equal(r.leads, false);
    assert.equal(must(r.strict).pass, false);
    assert.match(/** @type {NonNullable<typeof r.lead>} */ (r.lead), /given no weight/);
    assert.ok(Math.abs(/** @type {NonNullable<typeof r.edge.missSkill>} */ (r.edge.missSkill)) < 0.03, `${r.id} miss skill ${r.edge.missSkill}`);
    // the bands were drawn on the fitted sessions and hold about as often as they say on the ones never seen
    assert.ok(Math.abs(/** @type {NonNullable<typeof r.model.band68Pct>} */ (r.model.band68Pct) - 68) < 7 && Math.abs(r.model.band90Pct - 90) < 5, `${r.id} ${r.model.band68Pct} ${r.model.band90Pct}`);
    assert.equal(r.chosen.none + r.chosen.drift + r.chosen.ridge, rep.folds);
  }
  // daily-v1 and daily-v2 were scored on the same forecasts for the horizons they make
  assert.equal(must(rep.rows[0].v1).n, rep.rows[0].model.n);
  assert.equal(must(rep.rows[2].v2).n, rep.rows[2].model.n);
  assert.equal(rep.rows[3].v1, null);
  // two months has too few separate windows in this short history, and says so
  assert.match(rep.rows[3].why, /Too few: 17 separate dates/);
  assert.equal(must(rep.warning).matters, false);
  assert.ok(JSON.stringify(rep.model).length < 60000);
  assert.ok(JSON.stringify(rep).length < 80000);
});

test("a drift that really persists is found, beats the usual drift and both earlier layers, and leads", async () => {
  const U = universe(24, 1500, { drift: "regime", size: 0.25, hold: 120 });
  const rep = await TF.bench(U);
  const week = rep.rows.find((r) => r.id === "trend:week");
  const month = must(rep.rows.find((r) => r.id === "trend:month"));
  for (const r of [week, month]) {
    assert.equal(must(r).verdict, TF.BEATS, `${must(r).id}: ${must(r).why}`);
    assert.ok(must(r).edge.dHitPct > 4 && must(must(r).edge.t) > 3 && must(must(r).edge.missSkill) > 0.01, JSON.stringify(must(r).edge));
    assert.equal(must(must(r).strict).pass, true);
    assert.match(must(must(r).strict).why, /horizons tried/);
    assert.equal(must(r).leads, true, must(r).lead);
    assert.ok(must(r).model.rmsePct < must(must(r).v1).rmsePct && must(r).model.rmsePct < must(must(r).v2).rmsePct);
    assert.equal(must(r).chosen.ridge, rep.folds);
  }
  // the plain trend rule sees it too (the model is not the only thing measured)
  assert.ok(month.rule.dHitPct > 3 && /** @type {NonNullable<typeof month.rule.t>} */ (month.rule.t) > 2, JSON.stringify(month.rule));
  // too few separate two-month windows: never called proven on a short history, however good it looks
  assert.equal(rep.rows[3].verdict, "not proven");
  assert.equal(rep.rows[3].leads, false);

  // one stock now, from the kept model
  const now = must(TF.forecastNow(U[0].days, /** @type {NonNullable<typeof rep.model>} */ (rep.model)));
  assert.equal(now.horizons.length, 4);
  for (const f of now.horizons) {
    assert.ok(must(f).low90 < must(f).low68 && must(f).low68 < must(f).mid && must(f).mid < must(f).high68 && must(f).high68 < must(f).high90, JSON.stringify(f));
    assert.ok(must(f).pUp > 0 && must(f).pUp < 1);
    assert.equal(must(f).from, Math.round(U[0].days[1499].c * 100) / 100);
  }
  assert.ok(must(now.horizons[2]).pushes.length > 0 && must(now.horizons[2]).pushes.length <= 3);
  assert.ok(["up", "down", "sideways"].includes(now.trend.state));
  assert.ok(now.trend.age >= 1 && now.trend.change.pct >= 0 && now.trend.change.pct <= 100);
  assert.equal(now.asOf, U[0].days[1499].date);
  // the same answer every time (seeded), and nothing in the model that a JSON record cannot hold
  const again = TF.forecastNow(U[0].days, JSON.parse(JSON.stringify(rep.model)));
  assert.deepEqual(again, now);
  // a stronger recent run moves the month's chance of a rise the way the weights say
  const lifted = U[0].days.map((d, i) => (i >= 1440 ? { ...d, c: d.c * (1 + 0.004 * (i - 1439)), h: d.h * (1 + 0.004 * (i - 1439)), l: d.l * (1 + 0.004 * (i - 1439)) } : d));
  assert.notEqual(must(must(TF.forecastNow(lifted, /** @type {NonNullable<typeof rep.model>} */ (rep.model))).horizons[2]).pUp, must(now.horizons[2]).pUp);
});

test("the ridge is chosen only when it misses by less on sessions it was not fitted on", () => {
  const P = TF.FEATURES.length;
  const r = rng(42);
  const stat = (/** @type {number} */ n, /** @type {number} */ signal) => {
    const s = { A: new Float64Array(P * P), v: new Float64Array(P), yy: 0, n: 0 };
    for (let k = 0; k < n; k += 1) {
      const x = Array.from({ length: P }, (_, j) => (j ? gauss(r) : 1));
      const y = signal * x[3] + gauss(r);
      for (let a = 0; a < P; a += 1) {
        s.v[a] += x[a] * y;
        for (let b = a; b < P; b += 1) s.A[a * P + b] += x[a] * x[b];
      }
      s.yy += y * y;
      s.n += 1;
    }
    return s;
  };
  const found = TF.chooseFit(stat(6000, 0.3), stat(2000, 0.3));
  assert.equal(found.kind, "ridge");
  assert.ok(Math.abs(found.beta[3] - 0.3) < 0.05 && found.valGain > 0.05, JSON.stringify([found.beta[3], found.valGain]));
  assert.ok(Math.abs(found.mean[0] - 1) < 1e-9 && Math.abs(found.mean[3]) < 0.1);
  // too little to fit on: the plainest answer, no weights at all
  const thin = TF.chooseFit(stat(300, 0.3), stat(100, 0.3));
  assert.equal(thin.kind, "none");
  assert.ok(thin.beta.every((b) => b === 0));
});

test("too little history, too few stocks or no model: it says so and forecasts nothing", async () => {
  const short = await TF.bench(universe(20, 500));
  assert.equal(short.available, false);
  assert.match(/** @type {NonNullable<typeof short.reason>} */ (short.reason), /Too little daily history: 500 sessions \(needs 882/);
  const few = await TF.bench(universe(5, 1000));
  assert.match(/** @type {NonNullable<typeof few.reason>} */ (few.reason), /Too few stocks with a long daily history: 5 \(needs 20\)/);
  assert.equal((await TF.bench([])).available, false);
  const d = days(400, 3);
  assert.equal(TF.forecastNow(d, /** @type {any} */ (null)), null);
  assert.equal(TF.forecastNow(d.slice(0, 200), /** @type {any} */ ({ beta: {} })), null);
  // where a value stands among the kept cut-offs
  const cuts = Array.from({ length: 41 }, (_, j) => j);
  assert.ok(near(TF.rankIn(cuts, 20), 0));
  assert.ok(TF.rankIn(cuts, 30) > TF.rankIn(cuts, 10));
  assert.ok(near(TF.rankIn(cuts, -5), -Math.sqrt(3)) && near(TF.rankIn(cuts, 99), Math.sqrt(3)));
  assert.equal(TF.rankIn(/** @type {any} */ (null), 3), 0);
  assert.equal(TF.verdictOf(/** @type {any} */ ({ windows: 12 })).verdict, "not proven");
  assert.equal(TF.verdictOf(/** @type {any} */ ({ windows: 80, dHitPct: 3, t: 2.5, missSkill: 0.01 })).verdict, TF.BEATS);
  assert.equal(TF.verdictOf(/** @type {any} */ ({ windows: 80, dHitPct: 3, t: 1.2, missSkill: 0.01 })).verdict, "not proven");
  assert.equal(TF.verdictOf(/** @type {any} */ ({ windows: 80, dHitPct: -1, t: -1, missSkill: -0.05 })).verdict, TF.WORSE);
});

test("8 Dec 2026: a rolling window scores the very same sessions; the bench uses a shorter window only when it is at least as good", async () => {
  const { Bench, trendNotAsGood } = require("../bench");
  const U = universe(24, 1500, { drift: "regime", size: 0.25, hold: 120 });
  const all = await TF.bench(U);
  const short = await TF.bench(U, { lookback: 252 });
  assert.equal(short.firstScored, all.firstScored);
  assert.equal(short.to, all.to);
  assert.equal(must(short.rules).lookback, 252);
  assert.equal("lookback" in /** @type {NonNullable<typeof all.rules>} */ (all.rules), false);
  assert.equal(short.rows.length, all.rows.length);
  for (let k = 0; k < all.rows.length; k += 1) assert.equal(short.rows[k].model.n, all.rows[k].model.n, "the same forecasts are scored");

  // the gate
  const row = (/** @type {number} */ h, /** @type {number} */ missSkill, verdict = "not proven", leads = false) => ({ h, name: `${h} s`, edge: { missSkill }, verdict, leads });
  const base = { available: true, firstScored: "2020-01-01", to: "2026-12-04", rows: [row(5, 0.02, TF.BEATS, true), row(21, 0.03)] };
  const like = (/** @type {any} */ rows, extra = {}) => ({ available: true, firstScored: "2020-01-01", to: "2026-12-04", rows, ...extra });
  assert.equal(trendNotAsGood(like([row(5, 0.02, TF.BEATS, true), row(21, 0.031)]), base), "");
  assert.equal(trendNotAsGood(like([row(5, 0.016, TF.BEATS, true), row(21, 0.04)]), base), "", "rounding is not a loss");
  assert.match(trendNotAsGood(like([row(5, 0.01, TF.BEATS, true), row(21, 0.05)]), base), /5 s: miss skill/);
  assert.match(trendNotAsGood(like([row(5, 0.017, TF.BEATS, true), row(21, 0.03)]), base), /adds up/);
  assert.match(trendNotAsGood(like([row(5, 0.03), row(21, 0.04)]), base), /beats the usual drift on 0/);
  assert.match(trendNotAsGood(like([row(5, 0.03, TF.BEATS), row(21, 0.04)]), base), /leads 0/);
  assert.match(trendNotAsGood(like(base.rows, { firstScored: "2021-01-01" }), base), /other sessions/);

  // the bench: the window is tried, and published only when the gate says so
  const bench = new Bench({ docs: /** @type {any} */ (null), history: () => /** @type {any} */ (null), universe: () => [], log: /** @type {any} */ ({ log() {}, error() {} }) });
  bench.job = /** @type {any} */ ({ current: "" });
  const w = [{ id: "1y", n: 252, label: "1 year" }];
  const got = await /** @type {{ _trendWindows: (...a: unknown[]) => Promise<any> }} */ (/** @type {unknown} */ (bench))._trendWindows(U, all, w);
  assert.equal(got.pick.tried.length, 2);
  const why = trendNotAsGood(short, all);
  if (why) {
    assert.equal(got.trend, undefined);
    assert.equal(got.pick.used, "all");
  } else {
    assert.equal(got.pick.used, "1y");
    assert.equal(got.trend.window.sessions, 252);
    assert.equal(got.trend.model.version, TF.VERSION);
  }
  // a window as long as the history changes nothing, so it is not tried
  const none = await /** @type {{ _trendWindows: (...a: unknown[]) => Promise<any> }} */ (/** @type {unknown} */ (bench))._trendWindows(U, all, [{ id: "9y", n: 2268, label: "9 years" }]);
  assert.equal(none.pick.tried.length, 0);
  assert.match(none.pick.why, /not much longer/);
});
