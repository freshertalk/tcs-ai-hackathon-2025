"use strict";
// What the desk's advice has been worth, for the read-only report (server/advice-report.js): figures of the engines, never of the owner.

const test = require("node:test");
const assert = require("node:assert/strict");
const { adviceOf } = require("../advice-report");
const { surely } = require("./helpers/surely");

const row = { id: "setups", name: "Set-ups", verdict: "loses money", what: "long text", n: 400, sessions: 200, hitPct: 40, avgR: -0.12, t: -2.4, profitFactor: 0.8, stopPct: 55, targetPct: 39, months: [1], latest: { n: 90, hitPct: 41, avgR: -0.05, t: -0.4, profitFactor: 0.9, sessions: 60 }, coin: { avgR: -0.2 }, strict: { pass: false } };
const shot = (/** @type {string} */ key, /** @type {number} */ avgR, n = 100) => ({ key, n, days: 40, hitPct: 40, avgR, t: 1, pass: false, name: key });

test("one line an engine, after costs, with its newest part; the shots offered, not the shots taken", () => {
  const a = adviceOf(/** @type {any} */ ({
    bench: { view: () => (/** @type {any} */ ({ available: true, at: "x", sessions: 270, rows: [row], calls: { trust: { net: -0.02 } }, levels: { rows: [{ id: "pdh", tests: 9, holdPct: 45, mirrorPct: 45, t: 0, name: "n" }] }, forecasts: { rows: [{ id: "f", what: "w", n: 3 }] } })) },
    gradeLab: { view: () => ({ at: "x", sessions: 30, trades: 900, checks: [], ideas: ["not sent"] }) },
    daypicks: { record: () => (/** @type {any} */ ({ total: /** @type {any} */ ({ n: 3 }) })) },
    morningTen: { summary: () => (/** @type {any} */ ({ sessions: 2 })) },
    sniper: { record: () => (/** @type {any} */ ({ all: /** @type {any} */ ({ ready: 4, avgR: -0.1 }), taken: /** @type {any} */ ({ avgR: 9.99 }), left: /** @type {any} */ ({}) })) },
    shots: () => ({ available: true, shots: 500, tried: 9, passed: 0, kinds: [shot("a", 0.2), shot("few", 5, 10), shot("b", -0.3)] }),
    autopilot: { record: () => (/** @type {any} */ ({ fired: 9, graded: 4 })) },
    knowledge: () => ({ calls: 40, sessions: 2, net: -0.05, t: -0.4, proof: "not proven" }),
    scanner: () => ({ sessions: 12, calls: 90, lean: { strong: { n: 500, right: 200, wrong: 220, rightPct: 48 } } }),
  }));
  assert.deepEqual(surely(/** @type {import("./helpers/surely").Having<NonNullable<typeof a.bench>, "engines">} */ (a.bench)).engines[0].latest, { n: 90, hitPct: 41, avgR: -0.05, t: -0.4, profitFactor: 0.9 });
  assert.equal(surely(/** @type {import("./helpers/surely").Having<NonNullable<typeof a.bench>, "engines">} */ (a.bench)).engines[0].coinR, -0.2);
  assert.equal(surely(/** @type {import("./helpers/surely").Having<NonNullable<typeof a.bench>, "calls">} */ (a.bench)).calls.net, -0.02);
  assert.equal(surely(/** @type {import("./helpers/surely").Having<NonNullable<typeof a.bench>, "forecasts">} */ (a.bench)).forecasts[0].what, undefined);
  assert.equal(surely(/** @type {import("./helpers/surely").Having<NonNullable<typeof a.shots>, "best">} */ (a.shots)).best[0].key, "a", "a kind with a handful of shots is no evidence");
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof a.grade>, "ideas">} */ (surely(a.grade)).ideas, undefined);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof a.knowledge>, "proof">} */ (surely(a.knowledge)).proof, "not proven");
  assert.equal(/** @type {any} */ (a.scanner).lean.strong.rightPct, 48);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof a.autopilot>, "graded">} */ (surely(a.autopilot)).graded, 4);
  assert.deepEqual(a.sniper, { ready: 4, avgR: -0.1 });
  assert.ok(!JSON.stringify(a).includes("9.99"), "what the owner took is the owner's");
});

test("a part that is missing or fails leaves the others", () => {
  const a = adviceOf(/** @type {any} */ ({ bench: { view: () => (/** @type {any} */ ({ available: false })) }, daypicks: { record: () => { throw new Error("no store"); } } }));
  assert.equal(a.bench, null);
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof a.dayPicks>, "failed">} */ (surely(a.dayPicks)).failed, "no store");
  assert.equal(/** @type {import("./helpers/surely").With<NonNullable<typeof a.shots>, "failed">} */ (surely(a.shots)).failed !== undefined, true);
});
