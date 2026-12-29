"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const RACE = require("../market/race");
const W = require("../market/wall");
const G = require("../market/gradelearn");
const T = require("../market/tradecore");
const { GradeLab, DOC } = require("../gradelab");

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647), seed / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(6.28318 * rnd());
const dayOf = (i) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10);
/** Made-up trades; `edge` is what volume above 1.5 times the usual adds, from day `since` on. */
const made = (days, { edge = 0, since = 0, per = 60 } = {}) => {
  const out = [];
  for (let d = 0; d < days; d += 1) {
    const m = gauss() * 0.1;
    for (let i = 0; i < per; i += 1) {
      const pace = 0.4 + rnd() * 2;
      const hot = pace >= 1.2 && d >= since;
      out.push({ date: dayOf(d), id: "orb", side: rnd() < 0.5 ? "long" : "short", min: 570 + Math.floor(rnd() * 60) * 5, pace, used: 30 + rnd() * 100, daily: gauss(), mkt: gauss() * 0.3, gap: gauss(), own: gauss(), vwap: gauss() * 0.2, width: 0.05 + rnd() * 0.2, range: 1.5 + rnd() * 2, net: -0.11 + m + gauss() * 0.5 + (hot ? edge : 0), hit: rnd() < 0.37 ? 1 : 0, said: 0.37 });
    }
  }
  return out;
};
const memory = () => {
  const m = new Map();
  return { read: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), write: (k, v) => m.set(k, JSON.stringify(v)) };
};
const quiet = { log() {}, error() {} };

test("the race: nearer targets come first more often, nearer stops too, and the three shares make 100", () => {
  const o = (stop, target) => RACE.odds({ entry: 100, stop, target }, 0.02);
  const a = o(99.5, 101);
  assert.equal(a.target + a.stop + a.neither, 100);
  assert.ok(o(99.5, 100.5).target > a.target && o(99, 101).stop < a.stop);
  assert.deepEqual(RACE.odds({ entry: 100, stop: 100.5, target: 99 }, 0.02) !== null, true, "a short reads the same way");
  assert.equal(RACE.odds({ entry: 100, stop: 101, target: 102 }, 0.02), null, "a stop on the wrong side");
  assert.equal(RACE.odds({ entry: 100, stop: 99, target: 102 }, null), null);
  // even distances are an even race
  for (let i = 0; i < RACE.GRID.length; i += 1) assert.ok(Math.abs(RACE.TABLE[i][i][0] - RACE.TABLE[i][i][1]) < 2.5);
});

test("the race is counted from bars: long and short together, a bar holding both is the stop", () => {
  const T0 = Date.UTC(2026, 0, 5, 3, 45);
  const sessions = [];
  for (let k = 0; k < 75; k += 1) {
    const bars = [];
    let p = 100;
    for (let i = 0; i < 75; i += 1) {
      const c = p * (1 + gauss() * 0.0015);
      bars.push({ t: T0 + k * 86400000 + i * 300000, o: p, h: Math.max(p, c) * 1.0003, l: Math.min(p, c) * 0.9997, c, v: 1000 });
      p = c;
    }
    sessions.push({ date: dayOf(k), bars, o: 100, h: Math.max(...bars.map((b) => b.h)), l: Math.min(...bars.map((b) => b.l)), c: 100 });
  }
  const acc = RACE.tally(new Map(), sessions, RACE.addWild(new Map(), sessions));
  assert.equal(acc.size, 55);
  const day = [...acc.values()][0];
  assert.equal(day.n, RACE.TIMES.length * 2);
  for (let i = 0; i < 49; i += 1) assert.ok(day.w[i] + day.l[i] <= day.n);
  assert.equal(RACE.score(acc).available, false, "one stock is too little to replace the table");
});

test("a lively morning reaches further, a quiet one less, and nothing is assumed when today's range is not known", () => {
  const S = Array.from({ length: 30 }, () => ({ o: 100, h: 101, l: 99, c: 100 }));
  const at = (x) => W.reachOf(S, 30, 100, 675, x);
  const plain = at({});
  assert.ok(at({ high: 101.5, low: 99 }) > plain && at({ high: 100.2, low: 99.9 }) < plain);
  assert.ok(at({ high: 150, low: 90 }) <= plain * 1.8 + 1e-9);
});

test("weights: a check that helps gains, one that says nothing is halved, and noise never takes over the grade", () => {
  const w = G.learnWeights(made(120, { edge: 0.25 }));
  assert.ok(w.volume.t > 4 && w.volume.mult === 1.5);
  assert.ok(w.daily.mult < 1.1);
  assert.equal(G.trial(made(120, { edge: 0.25 })).use, true);
  let took = 0;
  for (let i = 0; i < 25; i += 1) if (G.trial(made(100, { per: 30 })).use) took += 1;
  assert.ok(took <= 3, `noise took over ${took} of 25 times`);
  assert.equal(G.trial(made(40, { edge: 0.5 })).use, false, "too few unseen sessions");
});

test("ideas count only sessions after they were written down", () => {
  const idea = { ...G.cleanIdea({ fact: "pace", op: ">=", value: 1.2, expect: "better", why: "x" }), state: "trial", from: dayOf(59) };
  assert.equal(G.judgeIdea(idea, made(60, { edge: 1 })).state, "trial", "the past cannot prove it");
  assert.equal(G.judgeIdea(idea, made(75, { edge: 1 })).state, "trial", "fifteen sessions are too few");
  const good = G.judgeIdea(idea, made(90, { edge: 0.4 }));
  assert.equal(good.state, "proven");
  assert.equal(G.judgeIdea({ ...idea, expect: "worse" }, made(90, { edge: 0.4 })).state, "dropped");
  assert.equal(G.judgeIdea({ ...good, from: dayOf(0) }, made(100, { edge: -0.4 })).state, "dropped", "a proven one that turned");
  let proven = 0;
  for (let i = 0; i < 60; i += 1) if (G.judgeIdea(idea, made(85, { per: 25 })).state === "proven") proven += 1;
  assert.ok(proven <= 2);
});

test("an idea from outside is a rule in a fixed form or nothing", () => {
  for (const bad of [null, {}, { fact: "constructor", op: ">=", value: 1, expect: "better" }, { fact: "pace", op: "==", value: 1, expect: "better" }, { fact: "pace", op: ">=", value: 99, expect: "better" }, { fact: "pace", op: ">=", value: "x", expect: "better" }, { fact: "pace", op: ">=", value: 1, expect: "sure" }]) assert.equal(G.cleanIdea(bad), null);
  assert.equal(G.cleanIdea({ fact: "min", op: "<=", value: 601, side: "both", expect: "better" }).id, "min<=600");
  assert.match(G.sayIdea({ fact: "min", op: "<=", value: 600 }), /until 10:00 AM/);
});

test("the grade: proven ideas and learned weights count, a far target earns no credit, and learned weights never empty a card", () => {
  const f = { state: "long", setup: { name: "x", proof: "proven" }, tide: 40, withDaily: true, volumePace: 2, rangeUsedPct: 30, rr: 2, spreadR: 0.01, chaseR: 0, min: 600, minsToSquareOff: 300 };
  assert.equal(T.gradeOf(f).grade, "A");
  const far = T.gradeOf({ ...f, odds: { target: 6, stop: 60, neither: 34 } });
  assert.ok(far.score < T.gradeOf(f).score && far.caps.length === 0);
  assert.match(far.checks.find((c) => c.id === "reward").text, /about 6 times in 100/);
  const none = { market: 0, daily: 0, volume: 0, room: 0, time: 0 };
  assert.equal(T.gradeOf({ ...f, weights: none }).caps.length, 0);
  const idea = { ...G.cleanIdea({ fact: "gap", op: ">=", value: 0.5, expect: "better" }), state: "proven" };
  const now = G.factsNow({ side: "short", gapPct: -0.8 });
  assert.equal(now.gap, 0.8);
  const l = G.learnedChecks([idea, { ...idea, id: "y", state: "trial" }], now);
  assert.equal(l.length, 1);
  const g = T.gradeOf({ ...f, learned: [{ ...l[0], share: 0 }] });
  assert.ok(g.score < T.gradeOf(f).score && g.checks.some((c) => /Learned here/.test(c.text)));
});

test("the night: writes what it learned, says it once, and survives a restart", async () => {
  const docs = memory();
  let at = Date.UTC(2026, 5, 1, 14);
  const lab = new GradeLab({ docs, now: () => at, log: quiet });
  assert.deepEqual(lab.view(), { available: false });
  assert.equal(lab.table(), RACE.TABLE);
  await lab.night({ rows: made(150, { edge: 0.25 }) });
  const v = new GradeLab({ docs, now: () => at, log: quiet }).view();
  assert.equal(v.trial.use, true);
  assert.ok(lab.forGrade().weights.volume > 1 && lab.forGrade().ideas.length === 0);
  assert.ok(v.ideas.length >= 1 && v.ideas.every((i) => i.state === "trial" && i.by === "desk"));
  assert.match(lab.news(), /Learned last night/);
  assert.equal(lab.setup("orb").usualPct, 37);
  at += 5 * 86400000;
  assert.equal(lab.news(), "");
  await lab.night({ rows: [] });
  assert.equal(docs.read(DOC, null).sessions, 150, "an empty night changes nothing");
});

test("the AI: asked on need only, once a week, on the meter, and what it says starts at zero", async () => {
  const docs = memory();
  let at = Date.UTC(2026, 5, 1, 14);
  let asked = 0;
  const notes = [];
  let answer = { ideas: [{ fact: "pace", op: ">=", value: 1.9, side: "long", expect: "better", why: "Buyers in size." }, { fact: "pace", op: ">=", value: 400, side: "both", expect: "better", why: "no" }] };
  let allowed = true;
  const gate = { may: () => ({ ok: allowed }), begin: () => true, end() {}, note: (n) => notes.push(n) };
  const ai = { modelChain: () => [{ id: "f", free: true }, { id: "p", name: "Paid", provider: "x", model: "y" }], guard: { run: (ctx, fn) => (assert.equal(ctx.need, true), fn()) } };
  const ask = async (_, models, o) => {
    asked += 1;
    assert.equal(models.length, 1);
    assert.doesNotMatch(o.user, /capital|position|₹/);
    return answer ? { data: answer, spec: models[0], usage: {} } : null;
  };
  const lab = new GradeLab({ docs, ai, gate, ask, now: () => at, log: quiet });
  assert.deepEqual(await lab.consult(), [], "nothing measured yet");
  await lab.night({ rows: made(100) });
  allowed = false;
  await lab.consult();
  assert.equal(asked, 0, "the off switch and the limits hold");
  allowed = true;
  const kept = await lab.consult();
  assert.equal(asked, 1);
  assert.equal(kept.length, 1);
  assert.equal(lab.forGrade().ideas.length, 0);
  assert.equal(lab.view().ideas.find((i) => i.by === "AI").state, "trial");
  await lab.consult();
  assert.equal(asked, 1, "not twice in a week");
  at += 8 * 86400000;
  await lab.consult();
  assert.equal(asked, 1, "nor when nothing new was measured");
  await lab.night({ rows: made(106) });
  answer = null;
  assert.deepEqual(await lab.consult(), []);
  assert.equal(asked, 2);
  assert.deepEqual(notes.map((n) => [n.kind, n.ok]), [["research", true], ["research", false]]);
});

test("the card: the plan's odds, the set-up's own record beside them, and learned weights reach the grade", async () => {
  const { TradeCore } = require("../tradecore");
  const day = { available: true, state: "long", side: "long", detail: "", withDaily: "against", session: { minutesToSquareOff: 320, squareOffClock: "3:25 PM", minutesToCutoff: 280 }, plan: { entry: 500, stop: 496, targets: [{ price: 504 }, { price: 508 }] }, movement: { last: 500.2, volumePace: 1.5, rangeUsedPct: 45, quoteAgeSec: 1, atr: 10 }, reach: 0.02 };
  const market = { mode: () => "kite", watchlist: () => [], verdict: async () => ({ available: true, last: 500.2, day }), context: async () => ({ available: true, tide: { score: 30 } }), flowSnapshot: () => ({ spreadPct: 0.02 }) };
  const docs = { ...memory(), items: () => [], putItems() {} };
  const make = (lab) => {
    const c = new TradeCore({ market, scanner: { detail: () => ({ setups: [{ id: "orb", name: "ORB", side: "long", entry: 500, stop: 496, target: 508 }] }) }, settings: () => ({ capital: 500000, riskPct: 0.5 }), docs, now: () => Date.parse("2026-12-29T10:05:00+05:30"), log: quiet });
    c.lab = lab;
    return c.card("SBIN", { trading: null });
  };
  const plain = await make(null);
  const o = RACE.odds(plain.plan, 0.02);
  assert.deepEqual([plain.odds.target, plain.odds.stop, plain.odds.neither], [o.target, o.stop, o.neither]);
  assert.equal(plain.odds.setup, null);
  assert.ok(plain.odds.need > plain.odds.target, "with no edge it falls short by its costs");
  const lab = { table: () => RACE.TABLE, forGrade: () => ({ weights: { daily: 0 }, ideas: [] }), setup: () => ({ n: 2499, hitPct: 39, usualPct: 37, word: "as often as chance" }) };
  const learned = await make(lab);
  assert.equal(learned.odds.setup.hitPct, 39);
  assert.ok(learned.score > plain.score, "a check found worthless no longer costs points");
});

test("a stop or target nearer than the table goes by the distances: never a coin for a stop half as far as its target", () => {
  const plan = (s, t) => RACE.odds({ entry: 100, stop: 100 * Math.exp(-s * 0.02), target: 100 * Math.exp(t * 0.02) }, 0.02);
  const near = plan(0.04, 0.06);
  assert.ok(Math.abs(near.target - 40) <= 2 && near.target + near.stop + near.neither === 100, JSON.stringify(near));
  assert.ok(plan(0.02, 0.45).target < plan(0.05, 0.45).target && plan(0.05, 0.45).target < plan(0.1, 0.45).target, "a closer stop is hit first more often");
  assert.ok(plan(0.45, 0.02).target > plan(0.45, 0.1).target, "a nearer target is reached more often");
  for (const [a, b] of [[0.0999, 0.1001]]) for (const o of [0.03, 0.1, 0.4, 1]) {
    assert.ok(Math.abs(plan(a, o).exact - plan(b, o).exact) < 1.5, "no jump at the edge of the table");
    assert.ok(Math.abs(plan(o, a).exact - plan(o, b).exact) < 1.5);
  }
  assert.ok(Math.abs(plan(0.04, 0.1).exact - (4 / 14) * 100) < 1, "the fair walk's own answer");
});

test("the gate: a trade-to-trade share is refused, and an order is held to a tenth of what trades in five minutes", () => {
  const gate = { allowed: true, qty: 500, reasons: [{ level: "ok", text: "x" }] };
  const plan = { side: "long", entry: 100, stop: 99, riskPerShare: 1 };
  const g = (x) => T.gateExtras({ gate, plan, min: 620, ...x });
  assert.equal(g({ symbol: "SBIN", fiveMin: 90000 }).qty, 500);
  assert.equal(g({ symbol: "SBIN" }).qty, 500, "no volume read: nothing is guessed");
  const thin = g({ symbol: "SMALLCO", fiveMin: 1200 });
  assert.equal(thin.qty, 120);
  assert.match(thin.reasons[0].text, /1,200 shares trade in five minutes/);
  assert.equal(g({ symbol: "SMALLCO", fiveMin: 4 }).allowed, false);
  assert.equal(g({ symbol: "SMALLCO-BE", fiveMin: 90000 }).allowed, false);
  assert.equal(g({ symbol: "BAJAJ-AUTO", fiveMin: 90000 }).qty, 500, "a hyphen in a name is not a series");
});

test("how often the target must come first to pay for the costs: more than chance gives, and it balances", () => {
  const plan = { side: "long", entry: 100, stop: 99, target: 102, riskPerShare: 1 };
  const m = T.money(plan, 100, () => 12);
  const need = T.needOf(m, 0);
  assert.equal(need, 38); // 188 won, 112 lost: 112 / 300
  assert.ok(need * m.atTarget + (100 - need) * m.atStop >= 0 && (need - 1) * m.atTarget + (101 - need) * m.atStop < 0);
  assert.ok(T.needOf(m, 40) < need, "fewer reach the stop as well");
  assert.equal(T.needOf(null, 0), null);
  assert.equal(T.needOf({ ...m, atTarget: -5 }, 0), null);
});
