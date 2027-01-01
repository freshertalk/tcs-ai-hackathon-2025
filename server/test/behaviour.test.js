"use strict";
// Behaviour memory and the AI decision, without a server or the network.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { buildProfile } = require("../market/profile");
const { MarketService } = require("../market/service");
const { Decision, slimProfile } = require("../ai/decision");
const { checkPlan } = require("../ai/service");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const DAY_MS = 86400000;

/**
 * Weekday bars from a price path: path(i) → close; opens gap by gapAt(i) percent.
 * @param {number} n
 * @param {(...args: any[]) => any} path
 */
function series(n, path, { gapAt = (/** @type {unknown[]} */ ..._args) => 0, vol = (/** @type {unknown[]} */ ..._args) => 100000 } = {}) {
  const out = /** @type {any} */ ([]);
  let t = Date.UTC(2025, 0, 1);
  let prev = path(0);
  for (let i = 0; out.length < n; i += 1) {
    t += 86400000;
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const k = out.length;
    const c = path(k);
    const o = prev * (1 + gapAt(k) / 100);
    out.push({ t: d.toISOString().slice(0, 10), o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: vol(k) });
    prev = c;
  }
  return out;
}

test("a steady climb reads as an uptrend", () => {
  const p = buildProfile("UP", series(400, (/** @type {number} */ k) => 100 * Math.pow(1.0012, k) * (1 + 0.012 * Math.sin(k / 4))));
  assert.equal(p.available, true);
  assert.equal(surely(p.trend).now, "uptrend");
  assert.ok(surely(surely(p.trend).shareUp) > 60, `share up ${surely(p.trend).shareUp}`);
  assert.equal(p.days, 252);
  assert.ok(surely(surely(p.price).changePct.y1) > 20);
  assert.ok(surely(p.facts)[0].startsWith("Trend now: uptrend"));
  assert.ok(Array.isArray(p.log));
  assert.equal(buildProfile("X", series(60, () => 100)).available, false);
});

test("gaps are counted and their same-day fills measured", () => {
  // every 10th day gaps up 2% and closes back below the prior close (a filled gap)
  const bars = series(300, (/** @type {number} */ k) => 100 + (k % 10 === 0 ? -0.5 : 0.05 * (k % 10)), /** @type {any} */ ({ gapAt: (/** @type {number} */ k) => (k % 10 === 0 ? 2 : 0) }));
  const p = buildProfile("GAP", bars);
  assert.ok(surely(p.gaps).up.n >= 20, `gaps up ${surely(p.gaps).up.n}`);
  assert.equal(surely(p.gaps).up.fillRatePct, 100);
  assert.ok(surely(p.log).some((x) => x.events.some((e) => /gap up 2%.*filled/.test(e))));
  assert.ok(surely(p.facts).some((f) => /Gaps up .* filled the same day 100%/.test(f)));
});

test("28 Dec 2026: a habit seen a few times is said to be chance; one that never fails is not", () => {
  const { rng } = require("../market/bench");
  const next = rng(5);
  let p = 100;
  const noise = buildProfile("RND", series(400, () => (p *= 1 + (next() + next() + next() - 1.5) * 0.03)));
  const said = surely(noise.facts).filter((f) => /next day averaged|days later/.test(f));
  assert.ok(said.length >= 1);
  assert.ok(said.filter((f) => /no more than chance/.test(f)).length >= said.length - 1, said.join(" "));
  // a jump every 20th day, always followed by a rise
  let q = 100;
  const sure = buildProfile("SURE", series(400, (/** @type {number} */ k) => (q *= k % 20 === 0 ? 1.08 : k % 20 === 1 ? 1.01 : 0.995)));
  const f = surely(sure.facts).find((x) => /After a big up day/.test(x));
  assert.match(surely(f), /up 100% of the time\.$/);
});

test("the profile is stored in the database once a day, with a growing daily history", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-beh-"));
  const docs = new FileDocs(dir);
  let now = Date.parse("2026-11-12T10:00:00Z");
  let calls = 0;
  const bars = series(400, (/** @type {number} */ k) => 100 + k * 0.1);
  const fake = { store: { docs }, now: () => now, daily: async () => ((calls += 1), { candles: bars, source: "kite" }) };
  const behaviour = MarketService.prototype.behaviour;
  const a = await behaviour.call(fake, "INFY");
  const b = await behaviour.call(fake, "INFY");
  assert.equal(calls, 1, "the same day: served from the database");
  assert.equal(b.history.length, 1);
  now += 86400000;
  const c = await behaviour.call(fake, "INFY");
  assert.equal(calls, 2);
  assert.equal(c.history.length, 2, "one snapshot a day");
  assert.equal(docs.read("market/behaviour.json").INFY.symbol, "INFY");
  assert.equal(a.builtOn, "2026-11-12");
  assert.equal(MarketService.prototype.behaviourList.call(fake)[0].snapshots, 2);
});

test("the daily refresh with no page open: stale watchlist stocks are found, rebuilt once, and one lock is shared (4 Dec 2026)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-beh2-"));
  const docs = new FileDocs(dir);
  let now = Date.parse("2026-12-04T11:00:00Z");
  let calls = 0;
  const bars = series(400, (/** @type {number} */ k) => 100 + k * 0.1);
  const P = MarketService.prototype;
  const fake = /** @type {any} */ ({ store: { docs }, now: () => now, watchlist: () => ["INFY", "SBIN"], daily: async () => ((calls += 1), { candles: bars, source: "kite" }) });
  for (const m of ["behaviour", "learnWatchlist", "behaviourStale", "refreshBehaviour"]) fake[m] = P[/** @type {keyof typeof P} */ (m)];
  assert.deepEqual(fake.behaviourStale(), ["INFY", "SBIN"], "nothing built yet");
  await fake.behaviour("INFY");
  assert.deepEqual(fake.behaviourStale(), ["SBIN"], "INFY was opened today");
  const run = fake.refreshBehaviour();
  assert.equal(fake.refreshBehaviour(), run, "a second call while it runs joins the same run");
  assert.deepEqual(fake.behaviourStale(), [], "while it runs, nothing is reported as due");
  const r = await run;
  assert.deepEqual(r.learned.map((/** @type {{ symbol: any; }} */ x) => x.symbol), ["INFY", "SBIN"]);
  assert.equal(calls, 2, "INFY was already from today: only SBIN was read again");
  assert.deepEqual(fake.behaviourStale(), []);
  assert.equal(fake._learning, null, "the lock is let go");
  now += 86400000;
  assert.deepEqual(fake.behaviourStale(), ["INFY", "SBIN"], "a new day: both are due again");
});

/**
 * @param {{ decision: string; entry: number; stop: number; targets: never[] | number[]; horizon: string; heading: string; confidence: string; thesis: string; live_evidence: string[]; habit_evidence: string[]; conflicts: never[]; level_notes: string; invalidation: string; watch: string[]; }} answer
 */
function aiStub(answer, { last = 100, atr = 2 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-dec-"));
  /**
   * @type {any[]}
   */
  const asked = [];
  const profile = buildProfile("INFY", series(400, (/** @type {number} */ k) => 80 + k * 0.05));
  return /** @type {any} */ ({
    asked,
    docs: new FileDocs(dir),
    now: () => Date.parse("2026-11-12T05:00:00Z"),
    log: { log() {}, error() {} },
    configured: () => true,
    playbook: { forPrompt: () => "(skills)" },
    brief: async () => ({ brief: { symbol: "INFY", price: { last } }, verdict: { last, quoteLive: true, movement: { atr }, circuit: { upper: 110, lower: 90 }, day: { available: true, state: "long", session: null }, direction: "bullish" } }),
    market: /** @type {any} */ ({ behaviour: async () => profile }),
    _client: () => ({ ask: async (/** @type {any} */ q) => (asked.push(q), { data: answer, usage: { inputTokens: 9, outputTokens: 3 }, model: "claude-opus-5-5" }) }),
  });
}

test("the decision weighs today against the stored habits, and its plan is checked like any other", async () => {
  const base = { horizon: "intraday", heading: "up", confidence: "medium", thesis: "t", live_evidence: ["a"], habit_evidence: ["b"], conflicts: [], level_notes: "R1", invalidation: "i", watch: ["w"] };
  const ai = aiStub({ ...base, decision: "buy", entry: 100, stop: 98.5, targets: [102, 104] });
  const d = new Decision(ai, checkPlan);
  const out = await d.decide("INFY");
  assert.equal(out.decision, "buy");
  assert.equal(surely(out.plan).side, "long");
  assert.ok(surely(out.plan).checks.length > 1);
  assert.notEqual(surely(out.plan).checkStatus, "rejected", JSON.stringify(surely(out.plan).checks));
  assert.match(ai.asked[0].user, /ITS HABITS/);
  assert.match(ai.asked[0].user, /habits/, "the profile's plain-language habits are sent");
  assert.equal(d.list("INFY").decisions.length, 1);

  // 30 Dec 2026: a long with its stop above the entry is asked for once more with the reason, then shown without its plan
  const badAi = aiStub({ ...base, decision: "buy", entry: 100, stop: 101, targets: [103] });
  const bad = await new Decision(badAi, checkPlan).decide("INFY");
  assert.deepEqual([bad.plan, bad.levelNotes, bad.planNote], [null, "", "Its stop and target did not match the prices it was given, so they are not shown."]);
  assert.equal(badAi.asked.length, 2);
  assert.match(badAi.asked[1].user, /did not pass:\n- stop is on the losing side of the entry/);
  // so is a price from thin air; a break of a level above the price is not "at market" and passes
  const thin = await new Decision(aiStub({ ...base, decision: "buy", entry: 100, stop: 98.3, targets: [102.6] }), checkPlan).decide("INFY");
  assert.equal(thin.plan, null);
  const brk = await new Decision(aiStub({ ...base, decision: "buy", entry: 100.25, stop: 99.25, targets: [101.25, 102.25], level_notes: "R1" }, { atr: 1 }), checkPlan).decide("INFY");
  assert.equal(brk.plan && brk.plan.checkStatus, "passed", JSON.stringify(brk.planNote || ""));

  // an answer that took a minute is held against the price as it is now: here the entry went by meanwhile
  const slow = aiStub({ ...base, decision: "buy", entry: 100, stop: 98.5, targets: [102, 104] });
  let t = Date.parse("2026-11-12T05:00:00Z");
  slow.now = () => t;
  slow.market.quotes = async () => ({ quotes: { INFY: { last: 100.8 } } });
  const quick = slow._client();
  slow._client = () => ({ ask: async (/** @type {any} */ q) => ((t += 60000), quick.ask(q)) });
  const late = await new Decision(slow, checkPlan).decide("INFY");
  assert.deepEqual([late.decision, late.plan, late.moved, late.planNote], ["buy", null, "The price has moved +0.80% since it was asked (₹100 then, ₹100.8 now).", "Its plan is not shown: the price has already passed its entry of 100."]);

  // wait / avoid carry no plan
  const wait = await new Decision(aiStub({ ...base, decision: "wait", entry: 0, stop: 0, targets: [] }), checkPlan).decide("INFY");
  assert.equal(wait.plan, null);
  assert.equal(slimProfile(/** @type {any} */ ({ available: false, reason: "x" })).available, false);
});

/* ------------------------------------------------------------- speed guards */

test("a slow Zerodha does not hold the page: today's saved bars are shown after 2.5 s at most", async () => {
  const now = Date.parse("2026-11-12T05:00:00Z"); // 10:30 IST, market hours
  const cache = { fetchedAt: new Date(now - 10 * 60000).toISOString(), fullAt: new Date(now - DAY_MS).toISOString(), candles: series(60, (/** @type {number} */ k) => 100 + k) };
  const m = Object.create(MarketService.prototype);
  Object.assign(m, { now: () => now, mode: () => "kite", _readCache: () => cache });
  // a refresh that takes 20 seconds
  m._fetchDaily = () => new Promise((res) => setTimeout(() => res({ candles: [], source: "kite", fetchedAt: "fresh" }), 20000).unref());
  // the server always has a listening socket keeping Node alive; a test has to hold it open itself
  const hold = setInterval(() => {}, 500);
  const t0 = Date.now();
  const d = await m._daily("SBIN");
  clearInterval(hold);
  const took = Date.now() - t0;
  assert.ok(took < 4000, `waited ${took} ms`);
  assert.equal(d.fetchedAt, cache.fetchedAt, "the saved copy");
  // a quick refresh is waited for, so a split or an outage still shows at once
  const m2 = Object.create(MarketService.prototype);
  Object.assign(m2, { now: () => now, mode: () => "kite", _readCache: () => cache, _fetchDaily: async () => ({ candles: [], source: "kite", fetchedAt: "fresh" }) });
  assert.equal((await m2._daily("SBIN")).fetchedAt, "fresh");
});

test("the instrument list is downloaded once however many callers want it at the same moment", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ins-"));
  let calls = 0;
  const list = Array.from({ length: 150 }, (_, i) => ({ s: `S${i}`, t: i, k: "EQ" }));
  const m = Object.create(MarketService.prototype);
  Object.assign(m, { dir, now: () => Date.parse("2026-11-12T05:00:00Z"), mode: () => "kite", _instruments: null, _call: async () => ((calls += 1), await new Promise((r) => setTimeout(r, 50)), list) });
  const all = await Promise.all([m.instruments(), m.instruments(), m.instruments(), m.instruments()]);
  assert.equal(calls, 1);
  assert.ok(all.every((x) => x.length === 150));
  assert.equal((await m.instruments()).length, 150);
  assert.equal(calls, 1, "and kept for the rest of the day");
});
