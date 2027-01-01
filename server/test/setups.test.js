"use strict";
// The coded set-ups (market/setups.js), the knowledge base (market/knowledge.js), the evening set-up lab
// (server/setuplab.js) and how a measured record weighs a set-up in the live score (market/scan.js).
// Synthetic bars, a fake market: no network, no order.

const { surely } = require("./helpers/surely");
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
const COSTS = require("../market/costs");
const SU = require("../market/setups");
const KB = require("../market/knowledge");
const S = require("../market/scan");
const { SetupLab, SECTION, PROOF } = require("../setuplab");

const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
/**
 * Quiet sessions: a gentle wave around 100, 1,000 shares a bar. `wave` sizes the day: about twice it, in %.
 * @param {string[]} dates
 */
function quiet(dates, wave = 1) {
  const out = [];
  for (const d of dates) {
    let k = 0;
    for (let m = 555; m < 930; m += 5, k += 1) {
      const p = 100 + wave * Math.sin(k / 5);
      const c = p + 0.05 * Math.sin(k);
      out.push({ t: at(d, m), o: p, h: Math.max(p, c) + 0.1, l: Math.min(p, c) - 0.1, c, v: 1000 });
    }
  }
  return out;
}
const PRIOR = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"];
const T = "2026-11-13";
const bar = (/** @type {number} */ m, /** @type {number} */ o, /** @type {number} */ h, /** @type {number} */ l, /** @type {number} */ c, /** @type {number} */ v) => ({ t: at(T, m), o, h, l, c, v });

/** A clean opening-range breakout at 9:35 that runs on to its target. */
function orbDay() {
  const today = [bar(555, 100.2, 101.0, 100.0, 100.6, 1500), bar(560, 100.6, 100.9, 100.2, 100.5, 1200), bar(565, 100.5, 100.8, 100.1, 100.4, 1000), bar(570, 100.4, 100.9, 100.3, 100.8, 1100), bar(575, 100.8, 101.8, 100.7, 101.6, 3000)];
  let p = 101.6;
  for (let m = 580; m < 930; m += 5) {
    const c = p + 0.35;
    today.push(bar(m, p, c + 0.1, p - 0.05, c, 1800));
    p = c;
  }
  return [...quiet(PRIOR), ...today];
}

test("an opening-range breakout is seen at the bar's close, with a stop behind the range, outside the noise, and a target that pays for the risk", () => {
  const bars = orbDay();
  const P = SU.prep(bars);
  const i = P.b.findIndex((b) => b.t === at(T, 575));
  const sigs = SU.detect(P, i);
  const orb = sigs.find((s) => s.id === "orb");
  assert.ok(orb, JSON.stringify(sigs));
  assert.equal(orb.side, "long");
  assert.ok(orb.stop < orb.entry && orb.target > orb.entry);
  // 30 Dec 2026 (docs/architecture/52): never nearer than 0.35 of a normal day, and so far that a round trip costs at most 15% of the risk
  const day = P.dAtr[i];
  assert.ok(orb.risk >= 0.34 * day && orb.risk >= (0.12 / 0.16) * (orb.entry / 100), `risk ${orb.risk}, a normal day ${day}`);
  assert.ok(orb.rr > 1.2 && orb.rr < 4, `rr ${orb.rr}`);
  assert.match(orb.why, /opening-range high/);
  assert.ok(P.relVol[i] >= 2.5, "volume against the same five minutes of earlier sessions");
  // before 9:30 nothing fires (the range is still forming)
  assert.deepEqual(SU.detect(P, P.b.findIndex((b) => b.t === at(T, 560))), []);
});

test("no look-ahead: a signal at bar i is the same whether or not the later bars exist", () => {
  const bars = orbDay();
  const full = SU.prep(bars);
  for (let i = 300; i < bars.length; i += 3) {
    const cut = SU.prep(bars.slice(0, i + 1));
    assert.deepEqual(SU.detect(cut, i), SU.detect(full, i), `bar ${i}`);
  }
});

test("the backtest: next bar's open, the target, charges taken off, one trade per set-up a day", () => {
  const trades = SU.backtest(orbDay(), { symbol: "TEST" });
  const orb = trades.filter((t) => t.id === "orb" && t.side === "long");
  assert.equal(orb.length, 1, "one trade per set-up, side and day");
  assert.equal(orb[0].how, "target");
  assert.ok(orb[0].costR > 0, "costs are counted");
  assert.ok(orb[0].R < orb[0].grossR && orb[0].R > 1, `R ${orb[0].R}`);
  // a day that turns straight back hits the stop
  const bad = orbDay();
  for (const b of bad) if (b.t > at(T, 575)) Object.assign(b, { o: 101.5, h: 101.55, l: 99.5, c: 99.6 });
  const lost = present(SU.backtest(bad, { symbol: "TEST" }).find((t) => t.id === "orb"));
  assert.equal(lost.how, "stop");
  assert.ok(lost.R < -1, "a full loss plus costs");
});

test("a 2% gap up that falls back under its open and VWAP is a gap-fade short", () => {
  const prior = quiet(PRIOR, 1.2);
  const pdc = prior[prior.length - 1].c;
  const o = pdc * 1.02;
  const today = [bar(555, o, o + 0.4, o - 0.3, o - 0.1, 2000), bar(560, o - 0.1, o + 0.1, o - 0.4, o - 0.2, 1500), bar(565, o - 0.2, o + 0.3, o - 0.3, o + 0.15, 1400), bar(570, o + 0.1, o + 0.15, o - 0.9, o - 0.8, 2500)];
  const P = SU.prep([...prior, ...today]);
  const sigs = SU.detect(P, P.n - 1);
  const fade = sigs.find((s) => s.id === "gap-fade");
  assert.ok(fade, JSON.stringify(sigs));
  assert.equal(fade.side, "short");
  assert.ok(fade.stop > fade.entry);
});

test("the summary by set-up and side; a record moves the score only when it is proven to lose (30 Dec 2026)", () => {
  const mk = (/** @type {string} */ id, /** @type {string} */ side, /** @type {number} */ R, min = 600) => ({ id, side, R, grossR: R + 0.1, costR: 0.1, how: R > 0 ? "target" : "stop", min });
  const trades = [...Array.from({ length: 40 }, (_, k) => mk("orb", "long", k % 2 ? 1.4 : -1.1)), ...Array.from({ length: 10 }, () => mk("gap-fade", "short", -1.1, 700))];
  const sum = SU.summarize(trades);
  const orb = present(sum.rows.find((r) => r.key === "orb:long"));
  assert.equal(orb.n, 40);
  assert.equal(orb.winPct, 50);
  assert.equal(orb.avgR, 0.15);
  assert.equal(orb.hours[0].n, 40, "by time of day");
  assert.equal(SU.edgeFactor(/** @type {any} */ (orb)), 1, "forty good trades are not a proof");
  assert.equal(SU.edgeFactor(/** @type {any} */ ({ n: 600, avgR: -0.3 })), 1, "nor is a loss on the sessions that chose it");
  assert.equal(SU.edgeFactor(/** @type {any} */ ({ n: 600, avgR: 0.3, proof: "proven" })), 1, "a winner votes; it does not multiply");
  assert.equal(SU.edgeFactor(/** @type {any} */ ({ n: 600, avgR: -0.15, proof: "losing" })), 0.7);
  assert.equal(SU.edgeFactor(/** @type {any} */ ({ n: 600, avgR: -2, proof: "losing" })), 0.5, "never under half");
  assert.equal(SU.edgeFactor(null), 1);
});

test("the knowledge base: the topics that matter now, kept short, and every coded set-up described", () => {
  const txt = KB.relevant({ setups: ["orb", "gap-fade"], minute: 600, market: { score: 30 } }, 3500);
  assert.ok(txt.length <= 3500);
  assert.match(txt, /The honest odds/);
  assert.match(txt, /What a trade really costs/);
  assert.match(txt, /Time of day/);
  assert.match(txt, /Opening-range breakout/);
  assert.match(txt, /Gap fade/);
  assert.doesNotMatch(txt, /Squeeze breakout/, "only the set-ups in play");
  // the scanner's length with three set-ups: what a trade costs and risks used to be left out altogether (31 Dec 2026)
  const tight = KB.relevant({ setups: ["orb", "gap-fade", "vwap-pullback"], minute: 600, market: { score: 30 } }, 3000);
  assert.ok(tight.length <= 3000);
  for (const want of [/The honest odds/, /Risk and position size/, /What a trade really costs/, /Discipline/]) assert.match(tight, want);
  const all = KB.all();
  assert.deepEqual(all.setups.map((s) => s.id).sort(), Object.keys(SU.NAMES).sort(), "every coded set-up is in the knowledge base");
  assert.ok(all.topics.length >= 8);
  // never a promise
  assert.doesNotMatch(JSON.stringify(all), /guaranteed? (profit|return)|sure.?shot|sure profit|always wins/i);
});

test("nothing unproven moves the live score; proven to pay votes its way, proven to lose only lowers its own side (30 Dec 2026)", () => {
  const f = { last: 101.6, vwap: 101.4, atr5: 0.5, ema9: 101.3, ema21: 101.2, vsVwapPct: 0.2, rsi: 58, setups: [{ id: "orb", name: "Opening-range breakout", side: "long", quality: 0.8, why: "closed above the range" }] };
  const bare = S.score(/** @type {any} */ ({ ...f, setups: [] }));
  assert.ok(bare.score > 0);
  const edge = (/** @type {any} */ x) => /** @type {any} */ ({ "orb:long": { n: 400, days: 60, winPct: 48, ...x } });
  // unmeasured, or measured but not proven either way: exactly the score without the set-up, digit for digit
  for (const e of [null, edge({ avgR: 0.4, proof: "not proven" }), edge({ avgR: -0.4, proof: "not proven" }), edge({ avgR: 0.4 })]) assert.deepEqual(S.score(/** @type {any} */ (f), null, e), bare);
  const paid = present(S.votes(/** @type {any} */ (f), null, edge({ avgR: 0.2, proof: "proven" })).find((v) => v.id === "setup"));
  assert.ok(paid.w === 12 && paid.v > 0.8);
  assert.match(paid.why, /has paid here: \+0\.2R a trade after costs, 48% won \(400 trades, 60 later sessions\)/);
  // a proven loser: lower on its own side, with the reason; never a vote for the other side
  const lost = S.score(/** @type {any} */ (f), null, edge({ avgR: -0.2, proof: "losing" }));
  assert.ok(Math.abs(lost.score - bare.score * 0.6) <= 1);
  assert.ok(lost.score > 0 && lost.score < bare.score);
  assert.equal(/** @type {{ setup?: unknown }} */ (lost.votes).setup, undefined);
  assert.match(lost.against[0].text, /has lost money here.*lowered to 60%/);
  const down = { ...f, last: 101.2, vwap: 101.4, ema9: 101.1, vsVwapPct: -0.2, rsi: 42 };
  assert.deepEqual(S.score(/** @type {any} */ (down), null, edge({ avgR: -0.2, proof: "losing" })), S.score(/** @type {any} */ ({ ...down, setups: [] })), "against its side it says nothing");
});

test("the set-up lab: reads each stock's history, measures after costs, saves, and writes the lesson into the skills file", async () => {
  const series = { A: orbDay(), B: orbDay(), C: quiet([...PRIOR, T]) };
  let connected = true;
  let calls = 0;
  const market = {
    mode: () => "kite",
    kiteState: () => ({ connected }),
    instruments: async () => ({}),
    _instrument: async (/** @type {any} */ s) => ({ t: s }),
    _call: async (/** @type {any} */ fn) => fn({ historical: async (/** @type {string | number} */ tok) => (calls++, series[/** @type {keyof typeof series} */ (tok)].map((b) => ({ ...b, t: new Date(b.t).toISOString() }))) }),
  };
  const docs = { m: new Map(), /**
     * @param {string} k
     * @param {undefined} [d]
     */
 /** @param {any} [d] */
 read(/** @type {any} */ k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, /**
     * @param {any} k
     * @param {any} v
     */
 write(/** @type {any} */ k, /** @type {any} */ v) { this.m.set(k, JSON.stringify(v)); } };
  /**
   * @type {any[][]}
   */
  const sections = [];
  const ai = { playbook: { setSection: (/** @type {any} */ h, /** @type {any} */ b) => sections.push([h, b]) } };
  let clock = Date.parse("2026-11-13T11:00:00Z"); // 4:30 PM IST, Friday
  // a big enough sample for the lesson: the same day repeated over many symbols
  const uni = Array.from({ length: 24 }, (_, k) => ["A", "B", "C"][k % 3]);
  const lab = new SetupLab({ market: /** @type {any} */ (market), ai: /** @type {any} */ (ai), docs: /** @type {any} */ (docs), now: () => clock, log: /** @type {any} */ ({ log() {}, error() {} }), universe: /** @type {any} */ (uni), gapMs: 0 });
  assert.equal(lab.view().available, false);
  await lab.run({ trigger: "asked" });
  assert.equal(calls, 24, "one history read per stock");
  const v = lab.view();
  assert.equal(v.available, true);
  assert.ok(/** @type {NonNullable<typeof v.trades>} */ (v.trades) > 0 && /** @type {NonNullable<typeof v.sessions>} */ (v.sessions) >= 4 && v.stocks === 24);
  assert.match(/** @type {NonNullable<typeof v.basis>} */ (v.basis), /next bar's open/);
  assert.equal(lab.edges(), null, "a handful of sessions prove nothing, so nothing reaches the live score");
  assert.ok(present(v.summary).rows.every((r) => r.proof === "not proven" && /not yet measured/.test(/** @type {NonNullable<typeof r.words>} */ (r.words))));
  assert.match(surely(v.proof).text, /Nothing is proven yet/);
  assert.equal(lab.brief().available, true);
  assert.ok(surely(surely(lab.brief()).setups).every((x) => x.standing === "not proven"));
  // the lesson in the trading-skills file (only set-ups with 30 trades or more are written)
  assert.ok(sections.length <= 1);
  if (sections.length) {
    assert.equal(sections[0][0], SECTION);
    assert.match(sections[0][1], /No set-up is proven to pay/);
    assert.doesNotMatch(sections[0][1], /Has paid/);
  }
  // evening: once a day by itself; not again the same day; not without Zerodha
  calls = 0;
  await lab.tick();
  assert.equal(calls, 0, "it already ran today");
  clock += 86400000 * 3; // Monday 4:30 PM
  await lab.tick();
  assert.equal(calls, 24);
  // 1 Jan 2027: an evening when Zerodha does not answer leaves the last record, and is tried again half an hour later
  clock += 86400000;
  const good = docs.read("setups/lab.json");
  const history = market._call;
  calls = 0;
  market._call = async () => (calls++, Promise.reject(new Error("Gateway timeout")));
  await lab.tick();
  assert.equal(calls, 24);
  assert.deepEqual(docs.read("setups/lab.json"), good);
  assert.match(present(lab.job).error, /only 0 of 24 stocks could be read \(Gateway timeout\): the last record stays/);
  assert.equal(lab.behind("2026-11-17"), true);
  clock += 10 * 60000;
  await lab.tick();
  assert.equal(calls, 24, "not at once");
  market._call = history;
  calls = 0;
  clock += 21 * 60000;
  await lab.tick();
  assert.equal(calls, 24);
  assert.equal(docs.read("setups/lab.json").stocks, 24);
  connected = false;
  assert.throws(() => lab.run(), /Connect Zerodha/);
});

test("the lab counts the exact charges: the journal's own intraday calculation (about ₹80 on ₹1 lakh each way)", () => {
  const { costOf } = require("../setuplab");
  const c = costOf(1000, 1000, 100, true); // ₹1 lakh in, ₹1 lakh out
  assert.ok(c > 70 && c < 90, `₹${c}`);
  const trades = SU.backtest(orbDay(), { symbol: "TEST", cost: costOf });
  assert.ok(trades.every((t) => t.costR > 0));
});

/* ------------------------------------------------------------------ the set-ups added from published research */
const idsAt = (/** @type {any} */ bars, /** @type {number} */ m) => {
  const P = SU.prep(bars);
  const i = P.b.findIndex((b) => b.t === at(T, m));
  return SU.detect(P, i);
};

test("orb5: the first 5-minute bar of a stock in play, broken in that candle's own direction — and only then", () => {
  // a green first bar on three times its usual volume, its high taken out at 9:20
  const inPlay = [...quiet(PRIOR), bar(555, 100.0, 100.8, 99.9, 100.7, 3000), bar(560, 100.7, 101.3, 100.6, 101.2, 2000)];
  const hit = idsAt(inPlay, 560).find((s) => s.id === "orb5");
  assert.ok(hit, "it fires at 9:20, before the 9:30 start of every other set-up");
  assert.equal(hit.side, "long");
  assert.ok(hit.rr > 1.5, "the winner is left to run, as in the paper: it aims at the further of the two targets");
  assert.match(hit.why, /in play \(3× its usual opening volume\).*first 5-minute bar's high/);
  assert.equal(hit.name, "5-minute opening range (stock in play)");
  assert.deepEqual(idsAt(inPlay, 560).map((s) => s.id), ["orb5"], "nothing else is read this early");
  // the same break on ordinary volume is not a stock in play
  const ordinary = [...quiet(PRIOR), bar(555, 100.0, 100.8, 99.9, 100.7, 1100), bar(560, 100.7, 101.3, 100.6, 101.2, 2000)];
  assert.ok(!idsAt(ordinary, 560).some((s) => s.id === "orb5"));
  // a RED first bar is never bought above its high: only its low may be sold
  const red = [...quiet(PRIOR), bar(555, 100.7, 100.8, 99.9, 100.0, 3000), bar(560, 100.0, 101.3, 99.95, 101.2, 2000)];
  assert.ok(!idsAt(red, 560).some((s) => s.id === "orb5"));
  const redBreak = [...quiet(PRIOR), bar(555, 100.7, 100.8, 99.9, 100.0, 3000), bar(560, 100.0, 100.1, 99.3, 99.4, 2000)];
  assert.equal(present(idsAt(redBreak, 560).find((s) => s.id === "orb5")).side, "short");
  // after 10:30 the opening bar is old news
  const late = [...quiet(PRIOR), bar(555, 100.0, 100.8, 99.9, 100.7, 3000)];
  for (let m = 560; m <= 635; m += 5) late.push(bar(m, 100.5, 100.75, 100.4, 100.6, 900));
  late.push(bar(640, 100.6, 101.4, 100.5, 101.3, 2500));
  assert.ok(!idsAt(late, 640).some((s) => s.id === "orb5"));
});

test("noise-break: beyond the stock's own usual distance from the open for that time of day, at a half-hour mark, on VWAP's side", () => {
  const P0 = SU.prep(quiet([...PRIOR, T], 0.6));
  const i0 = P0.b.findIndex((b) => b.t === at(T, 595));
  assert.ok(P0.noise[i0] > 0.004 && P0.noise[i0] < 0.009, `the usual distance from the open at 10:00 is measured from the sessions before: ${P0.noise[i0]}`);
  assert.equal(SU.prep(quiet([PRIOR[0], T])).noise.filter((x) => x !== null).length, 0, "too few earlier sessions: no boundary, no signal");
  // a steady climb that leaves the noise area by 10:00
  const today = [];
  let p = 100.4;
  for (let m = 555; m <= 600; m += 5) {
    today.push(bar(m, p, p + 0.2, p - 0.03, p + 0.17, 1500));
    p += 0.17;
  }
  const bars = [...quiet(PRIOR, 0.8), ...today];
  const hit = idsAt(bars, 595).find((s) => s.id === "noise-break");
  assert.ok(hit, "it fires on the bar that closes at 10:00");
  assert.equal(hit.side, "long");
  assert.ok(hit.rr > 1.5);
  assert.match(hit.why, /above its usual range for this time of day/);
  assert.ok(!idsAt(bars, 590).some((s) => s.id === "noise-break"), "only on a half-hour mark");
  // inside the area (an ordinary morning) there is nothing to follow
  assert.ok(!idsAt(quiet([...PRIOR, T]), 595).some((s) => s.id === "noise-break"));
});

test("cpr-break: only after a balanced day (a narrow pivot range), beyond both that range and the opening range", () => {
  const today = [bar(555, 100.0, 100.4, 99.9, 100.2, 1200), bar(560, 100.2, 100.4, 100.0, 100.3, 1000), bar(565, 100.3, 100.4, 100.1, 100.2, 1000), bar(570, 100.2, 100.4, 100.1, 100.3, 1000), bar(575, 100.3, 101.0, 100.25, 100.9, 3000)];
  // yesterday closed at the middle of its range: pivot, top and bottom coincide
  const balanced = quiet(PRIOR);
  const last = balanced[balanced.length - 1];
  const yb = balanced.filter((b) => b.t >= at(PRIOR[3], 555));
  const mid = (Math.max(...yb.map((b) => b.h)) + Math.min(...yb.map((b) => b.l))) / 2;
  last.c = mid;
  last.h = Math.max(last.h, mid);
  last.l = Math.min(last.l, mid);
  const hit = idsAt([...balanced, ...today], 575).find((s) => s.id === "cpr-break");
  assert.ok(hit && hit.side === "long", "the first close beyond both lines, on volume, above VWAP");
  assert.match(hit.why, /narrow pivot range/);
  // the same morning after a day that closed near its high (a wide pivot range) is not this set-up
  const wide = quiet(PRIOR);
  const w = wide[wide.length - 1];
  w.c = Math.max(...wide.filter((b) => b.t >= at(PRIOR[3], 555)).map((b) => b.h));
  assert.ok(!idsAt([...wide, ...today], 575).some((s) => s.id === "cpr-break"));
});

test("the new set-ups are named, described with their source and their limits, and measured by the same backtest", () => {
  for (const id of ["orb5", "noise-break", "cpr-break"]) {
    assert.ok(SU.NAMES[id], id);
    assert.ok(KB.SETUP_NOTES[id] && KB.SETUP_NOTES[id].rules.length > 80 && KB.SETUP_NOTES[id].avoid, id);
  }
  assert.match(KB.SETUP_NOTES.orb5.rules, /Zarattini, Barbon & Aziz/);
  assert.match(KB.SETUP_NOTES["noise-break"].rules, /Zarattini, Aziz & Barbon/);
  assert.match(KB.SETUP_NOTES["cpr-break"].avoid, /No published study/);
  // a stock in play that keeps going: the backtest enters at the next bar's open and lets it run to the further target
  const day = [bar(555, 100.0, 100.8, 99.9, 100.7, 3000), bar(560, 100.7, 101.3, 100.6, 101.2, 2000)];
  let p = 101.2;
  for (let m = 565; m < 930; m += 5) {
    day.push(bar(m, p, p + 0.3, p - 0.04, p + 0.25, 1500));
    p += 0.25;
  }
  const trades = SU.backtest([...quiet(PRIOR), ...day], { symbol: "TEST" });
  const t = trades.find((x) => x.id === "orb5");
  assert.ok(t && t.side === "long" && t.how === "target" && t.grossR > 1.8, JSON.stringify(t));
  assert.ok(SU.summarize(trades).rows.some((r) => r.id === "orb5" && r.name === "5-minute opening range (stock in play)"));
});

/* ---- 27 Dec 2026: two set-ups from research on Indian data, each with a time limit ---- */
// ten quiet sessions (the shock needs eight earlier ones at the same minute; the slot needs five)
const TEN = ["2026-10-30", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"];
const flat = (/** @type {number} */ from, /** @type {number} */ to, p = 100.3) => {
  const out = [];
  for (let m = from; m < to; m += 5) out.push(bar(m, p, p + 0.1, p - 0.1, p + 0.02, 1000));
  return out;
};

test("shock-fade: a bar three times the stock's usual bar at that minute is faded toward its open, for half an hour", () => {
  // 10:30: a fall of 1.2 in one bar, on a stock whose bars move a few paise
  const fall = [...quiet(TEN), ...flat(555, 630), bar(630, 100.3, 100.35, 99.0, 99.1, 6000)];
  const hit = idsAt(fall, 630).find((s) => s.id === "shock-fade");
  assert.ok(hit, "it fires");
  assert.equal(hit.side, "long");
  assert.ok(hit.stop < 99.0 && hit.entry - hit.stop > 0.7, "the stop is under the bar's low, and not inside what a round trip costs");
  assert.equal(hit.hold, SU.HOLD);
  assert.match(hit.why, /a fall of [\d.]+× its usual bar at this time of day/);
  // the mirror: a rise is faded short
  const rise = [...quiet(TEN), ...flat(555, 630), bar(630, 100.3, 101.6, 100.25, 101.5, 6000)];
  const short = present(idsAt(rise, 630).find((s) => s.id === "shock-fade"));
  assert.equal(short.side, "short");
  assert.ok(short.stop > 101.6);
  // an ordinary bar is not a shock, and three times nothing on a dead-quiet stock is not one either
  assert.ok(!idsAt([...quiet(TEN), ...flat(555, 630), bar(630, 100.3, 100.42, 100.2, 100.36, 1000)], 630).some((s) => s.id === "shock-fade"));
  // with fewer than eight earlier sessions there is no "usual bar" to compare with: nothing fires
  assert.ok(!idsAt([...quiet(PRIOR), ...flat(555, 630), bar(630, 100.3, 100.35, 99.0, 99.1, 6000)], 630).some((s) => s.id === "shock-fade"));
});

test("slot-repeat: the half-hour that rose on the last five sessions is followed for that half-hour only", () => {
  // five sessions in which 10:15–10:45 rose about 0.4%, everything else flat
  const days = TEN.slice(-6);
  const prior = [];
  for (const d of days) {
    for (let m = 555; m < 930; m += 5) {
      const inSlot = m >= 615 && m < 645;
      const k = inSlot ? (m - 615) / 5 : 0;
      const o = inSlot ? 100 + k * 0.07 : m >= 645 ? 100.42 : 100;
      const c = inSlot ? o + 0.07 : o;
      prior.push({ t: at(d, m), o, h: Math.max(o, c) + 0.05, l: Math.min(o, c) - 0.05, c, v: 1000 });
    }
  }
  const today = flat(555, 615, 100);
  const hit = idsAt([...prior, ...today], 610).find((s) => s.id === "slot-repeat");
  assert.ok(hit, "it fires at the bar that ends where the slot begins");
  assert.equal(hit.side, "long");
  assert.equal(hit.hold, SU.HOLD);
  assert.match(hit.why, /rose on 5 of the last 5 sessions/);
  // one bar earlier is not the slot's edge; and a slot with no habit says nothing
  assert.ok(!idsAt([...prior, ...today], 605).some((s) => s.id === "slot-repeat"));
  // a slot that rose on three sessions and fell on two has no habit: nothing fires
  const mixed = prior.map((b) => {
    const dayNo = days.indexOf(new Date(b.t + 5.5 * 3600000).toISOString().slice(0, 10));
    return dayNo % 2 === 1 ? { ...b, o: 200.42 - b.o, c: 200.42 - b.c, h: 200.42 - b.l, l: 200.42 - b.h } : b;
  });
  assert.ok(!idsAt([...mixed, ...today], 610).some((s) => s.id === "slot-repeat"));
  // the backtest gives it the half-hour and no more: neither stop nor target reached → out on time at the sixth bar's close
  const drift = [];
  for (let m = 615; m < 700; m += 5) drift.push(bar(m, 100 + (m - 615) * 0.002, 100.06 + (m - 615) * 0.002, 99.95 + (m - 615) * 0.002, 100.01 + (m - 615) * 0.002, 1000));
  const trades = SU.backtest([...prior, ...today, ...drift]).filter((t) => t.id === "slot-repeat" && t.date === T);
  assert.equal(trades.length, 1);
  assert.equal(trades[0].how, "time");
  assert.ok(Math.abs(trades[0].grossR) <= 0.6, "a half-hour of drift, not a run to the close");
});

test("the two researched NSE set-ups are named and described with their source and their limits; neither is in the default core", () => {
  for (const id of ["shock-fade", "slot-repeat"]) {
    assert.ok(SU.NAMES[id], id);
    assert.ok(KB.SETUP_NOTES[id] && KB.SETUP_NOTES[id].rules.length > 80 && KB.SETUP_NOTES[id].avoid, id);
    assert.ok(require("../market/tradecore").WHAT[id], id);
    assert.ok(!require("../market/tradecore").DEFAULT_CORE.includes(id), `${id} must earn its place from the bench`);
  }
  assert.match(KB.SETUP_NOTES["shock-fade"].rules, /Tripathi & Aggarwal, 2015/);
  assert.match(KB.SETUP_NOTES["slot-repeat"].rules, /Murphy & Thirumalai, 2017/);
});

test("the lab counts a stock on the days it was in the index, and says which stocks were measured (30 Dec 2026)", async () => {
  /**
   * @type {any}
   */
  const read = [];
  const joined = { known: false };
  const market = {
    mode: () => "kite",
    kiteState: () => ({ connected: true }),
    _instrument: async (/** @type {any} */ s) => ({ t: s }),
    _call: async (/** @type {any} */ fn) => fn({ historical: async (/** @type {any} */ tok) => (read.push(tok), orbDay().map((b) => ({ ...b }))) }),
    indexList: {
      list: () => ["STAYS", "JOINS"],
      dated: () => (joined.known ? [{ from: "2026-01-01", symbols: ["STAYS", "LEFT"] }] : [{ from: "2026-12-30", symbols: ["STAYS", "JOINS"] }]),
    },
  };
  const docs = { m: new Map(), /**
     * @param {any} k
     * @param {any} d
     */
 read(/** @type {any} */ k, /** @type {any} */ d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, /**
     * @param {any} k
     * @param {any} v
     */
 write(/** @type {any} */ k, /** @type {any} */ v) { this.m.set(k, JSON.stringify(v)); } };
  const lab = new SetupLab({ market: /** @type {any} */ (market), docs: /** @type {any} */ (docs), now: () => Date.parse("2026-11-13T11:00:00Z"), log: /** @type {any} */ ({ log() {}, error() {} }), gapMs: 0 });
  await lab.run();
  const all = lab.view();
  assert.deepEqual(read, ["STAYS", "JOINS"]);
  assert.equal(all.membership, "today's list");
  assert.match(/** @type {NonNullable<typeof all.caution>} */ (all.caution), /the past looks better than it was/);
  joined.known = true;
  await lab.run();
  assert.deepEqual(read.slice(2), ["STAYS", "JOINS", "LEFT"], "the one that has left is read too");
  const fair = lab.view();
  assert.equal(fair.membership, "as of each day");
  assert.equal(fair.trades, all.trades, "two stocks on each day: the stock that joined later has no trades from before");
});

test("a year of stored bars starts the proof record, a stock only on its days, and the evenings add to it (30 Dec 2026)", async () => {
  // seventy weekdays of the same quiet session but the last of each week, which breaks its opening range
  const dates = [];
  for (let ms = Date.parse("2026-08-03T00:00:00Z"); dates.length < 70; ms += 86400000) if (![0, 6].includes(new Date(ms).getUTCDay())) dates.push(new Date(ms).toISOString().slice(0, 10));
  const day = orbDay().filter((b) => b.t >= at(T, 0));
  const year = dates.flatMap((d, i) => (i % 5 === 4 ? day.map((b) => ({ ...b, t: b.t - at(T, 0) + at(d, 0) })) : quiet([d], 0.8)));
  const last = dates[dates.length - 1];
  const market = { mode: () => "kite", kiteState: () => ({ connected: true }), _instrument: async (/** @type {any} */ s) => ({ t: s }), _call: async (/** @type {any} */ fn) => fn({ historical: async () => year.slice(-75 * 25) }) };
  const docs = { m: new Map(), /**
     * @param {string} k
     * @param {null} d
     */
 read(/** @type {any} */ k, /** @type {any} */ d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, /**
     * @param {any} k
     * @param {any} v
     */
 write(/** @type {any} */ k, /** @type {any} */ v) { this.m.set(k, JSON.stringify(v)); } };
  const A = require("../market/asof");
  const plain = { dated: [{ from: "2026-01-01", symbols: ["AAA", "LEFT"] }, { from: dates[40], symbols: ["AAA", "NEW"] }] };
  /**
   * @type {any}
   */
  const asked = [];
  let nowMs = at(last, 960);
  const lab = new SetupLab({ market: /** @type {any} */ (market), docs: /** @type {any} */ (docs), now: () => nowMs, log: /** @type {any} */ ({ log() {}, error() {} }), gapMs: 0, members: /** @type {any} */ ({ refresh: async () => {}, view: () => A.asOf(plain) }), stored: /** @type {any} */ (async (/** @type {any} */ s) => (asked.push(s), year.filter((b) => b.t < at(last, 0)))) });
  lab.universe = () => ["AAA", "NEW"];
  await lab.run();
  const p = docs.read(PROOF, null);
  assert.deepEqual(asked, ["AAA", "NEW", "LEFT"]);
  assert.equal(Object.keys(p.days).length, 60, "the first ten sessions are the warm-up; today came from Zerodha");
  assert.ok(p.days[last] && Object.values(p.days).every((d) => d.s === 2), "two stocks counted on every day");
  assert.equal(p.choice.cut, dates[10 + 36]);
  assert.equal(p.answer.sessions, 24);
  assert.ok(p.choice.tries >= 1 && p.answer.look === 1);
  // the next evening: one session more, no second look yet, and the year is not read again
  nowMs += 86400000;
  await lab.run();
  assert.equal(asked.length, 3);
  assert.equal(docs.read(PROOF, null).answer.look, 1);
  // 31 Dec 2026: sums made at another slippage are not mixed with new ones: a hundredth of a percent away, the year is read again
  assert.equal(docs.read(PROOF, null).slip, 0.02);
  const sumOf = (/** @type {any} */ d) => Object.values(d.k).reduce((a, x) => a + Object.values(x).filter(Number.isFinite).reduce((b, v) => b + v, 0), 0);
  const was = sumOf(docs.read(PROOF, null).days[dates[14]]);
  try {
    COSTS.useSlip(0.025);
    nowMs += 86400000;
    await lab.run();
    assert.equal(asked.length, 3, "a small change waits");
    COSTS.useSlip(0.05);
    nowMs += 86400000;
    await lab.run();
    assert.equal(asked.length, 6);
    const q = docs.read(PROOF, null);
    assert.equal(q.slip, 0.05);
    assert.equal(Object.keys(q.days).length, 60);
    assert.notEqual(sumOf(q.days[dates[14]]), was, "each trade costs more now");
  } finally {
    COSTS.useSlip(null);
  }
});

test("the measured slippage reaches every measurement: the replay, the bench's rule and its words, an AI opinion's cost", () => {
  const B = require("../market/bench");
  const O = require("../ai/opinions");
  const first = () => SU.backtest(orbDay(), { symbol: "TEST" }).find((t) => t.id === "orb");
  const before = { R: present(first()).R, cost: O.costPct(500), rule: B.RULES.slipPct };
  assert.equal(before.rule, 0.02);
  assert.match(B.RULES.costs, /0\.02% slippage on each market-order leg \(assumed\)/);
  try {
    COSTS.useSlip(0.03, "measured on 42 of your own orders");
    assert.equal(B.RULES.slipPct, 0.03);
    assert.match(JSON.parse(JSON.stringify(B.RULES)).costs, /0\.03% slippage .*measured on your own orders/, "also in the record the page reads");
    assert.ok(Math.abs(O.costPct(500) - before.cost - 0.02) < 1e-9);
    assert.ok(present(first()).R < before.R);
  } finally {
    COSTS.useSlip(null);
  }
});
