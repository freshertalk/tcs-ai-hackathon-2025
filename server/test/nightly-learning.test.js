"use strict";
// 8 Dec 2026: the nightly download-and-learn chain made safe — learners never learn half a downloaded evening, the 5-minute
// history fills holes longer than ten days, a weekday NSE holiday is no session to download, a run where every stock failed is
// an error, and the supervisor shows work that only waits for the Zerodha login (or for a download) instead of "up to date".
// No network: a fake market answers the history requests.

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

const { HistoryStore, fullTo, expectedSession, TABLE } = require("../robot/history");
const { Supervisor } = require("../supervisor");

const DAY = 86400000;
const IST = 5.5 * 3600000;
const at = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);

/** An in-memory docs store with the two calls HistoryStore uses. */
function memDocs() {
  const tables = new Map();
  return {
    items: (/** @type {any} */ t) => [...(tables.get(t) || new Map()).values()],
    putItems: (/** @type {any} */ t, /** @type {any} */ rows) => {
      const m = tables.get(t) || tables.set(t, new Map()).get(t);
      for (const r of rows) m.set(r.id, r);
    },
    read: () => null,
    write() {},
  };
}

/** A market whose 5-minute bars are a full session (75 bars) on every weekday; it records each request's range. */
function fakeMarket(/** @type {{ fail?: (sym: string) => boolean }} */ { fail = () => false } = {}) {
  /**
   * @type {any}
   */
  const calls = [];
  return {
    calls,
    instruments: async () => [],
    _instrument: async (/** @type {any} */ symbol) => ({ t: symbol }),
    _call: async (/** @type {any} */ fn) =>
      fn({
        historical: async (/** @type {any} */ sym, /** @type {any} */ interval, /** @type {any} */ from, /** @type {any} */ to) => {
          calls.push({ sym, from: from.getTime(), to: to.getTime() });
          if (fail(sym)) throw new Error("Too many requests");
          const out = [];
          for (let d = Math.floor((from.getTime() + IST) / DAY) * DAY - IST; d <= to.getTime(); d += DAY) {
            const dow = new Date(d + IST).getUTCDay();
            if (dow === 0 || dow === 6) continue;
            for (let i = 0; i < 75; i += 1) {
              const t = d + (9 * 60 + 15 + i * 5) * 60000;
              if (t >= from.getTime() && t <= to.getTime()) out.push({ t: new Date(t).toISOString(), o: 100, h: 101, l: 99, c: 100.5, v: 1000 });
            }
          }
          return out;
        },
      }),
  };
}

test("fullTo: the newest session nine stocks in ten hold; missing stocks count as not reaching it", () => {
  const rows = (/** @type {any[]} */ tos) => tos.map((to, i) => ({ id: `S${i}`, to }));
  assert.equal(fullTo(/** @type {any} */ (rows([...Array(100)].map(() => "2026-12-08"))), 100), "2026-12-08");
  // 5 late of 100: still the newest
  assert.equal(fullTo(/** @type {any} */ (rows([...Array(95)].map(() => "2026-12-08").concat([...Array(5)].map(() => "2026-12-07")))), 100), "2026-12-08");
  // 15 late of 100 (a download that stopped part way): the day before — the half-read evening is not learned yet
  assert.equal(fullTo(/** @type {any} */ (rows([...Array(85)].map(() => "2026-12-08").concat([...Array(15)].map(() => "2026-12-07")))), 100), "2026-12-07");
  // 12 stocks never stored of 100: unknown (the learners fall back to the newest date, as before)
  assert.equal(fullTo(/** @type {any} */ (rows([...Array(88)].map(() => "2026-12-08"))), 100), null);
  assert.equal(fullTo([], 100), null);
});

test("an NSE holiday on a weekday is not a session to download (with the exchange calendar); weekdays without it, as before", () => {
  const holiday = (/** @type {string} */ d) => d !== "2026-12-25";
  // the evening of Fri 25 Dec 2026, a holiday: the last session is Thu 24 Dec
  assert.equal(expectedSession(at("2026-12-25T18:00:00"), holiday), "2026-12-24");
  assert.equal(expectedSession(at("2026-12-25T18:00:00")), "2026-12-25");
  // Mon 28 Dec morning: Thu 24 Dec with the calendar (the Friday was a holiday)
  assert.equal(expectedSession(at("2026-12-28T08:00:00"), holiday), "2026-12-24");
});

test("a top-up reaches back to the last stored session: a hole longer than ten days is filled, not left for good", async () => {
  const docs = memDocs();
  const market = fakeMarket();
  let now = at("2026-11-02T18:00:00");
  const h = new HistoryStore({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (market), universe: () => ["AAA"], now: () => now, log: /** @type {any} */ ({ log() {}, error() {} }), gapMs: 0 });
  await h.sync();
  const first = h.record("AAA");
  assert.equal(first.to, "2026-11-02");
  // three weeks without the server (or without Zerodha): the next top-up must reach back to 2 days before 2 Nov
  now = at("2026-11-23T18:00:00");
  market.calls.length = 0;
  await h.sync();
  const earliest = Math.min(...market.calls.map((/** @type {any} */ c) => c.from));
  assert.ok(earliest <= at("2026-11-01T00:00:00"), `asked from ${new Date(earliest + IST).toISOString()}`);
  const rec = h.record("AAA");
  assert.equal(rec.to, "2026-11-23");
  // every weekday between is now stored: 16 sessions from 2 Nov to 23 Nov (22 weekdays in the first year read are kept too)
  assert.ok(rec.sessions >= 16);
  // a normal evening asks for ten days only, as before
  now = at("2026-11-24T18:00:00");
  market.calls.length = 0;
  await h.sync();
  assert.ok(Math.min(...market.calls.map((/** @type {any} */ c) => c.from)) >= at("2026-11-14T00:00:00") - DAY);
});

test("a run in which every stock failed is an error (the supervisor records it); one with some saved is not", async () => {
  const docs = memDocs();
  const now = at("2026-11-02T18:00:00");
  const h = new HistoryStore({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (fakeMarket({ fail: () => true })), universe: () => ["AAA", "BBB"], now: () => now, log: /** @type {any} */ ({ log() {}, error() {} }), gapMs: 0 });
  await assert.rejects(() => h.sync(), /no stock could be read \(2 failed\)/);
  assert.equal(h.status().running, false, "the job is finished either way");
  const h2 = new HistoryStore({ docs: /** @type {any} */ (memDocs()), market: /** @type {any} */ (fakeMarket({ fail: (/** @type {string} */ s) => s === "BBB" })), universe: () => ["AAA", "BBB"], now: () => now, log: /** @type {any} */ ({ log() {}, error() {} }), gapMs: 0 });
  const r = await h2.sync();
  assert.equal(/** @type {Extract<typeof r, { stocks: unknown }>} */ (r).stocks, 1);
  assert.equal(/** @type {Extract<typeof r, { failed: unknown }>} */ (r).failed.length, 1);
  assert.equal(h2.status().fullTo, null, "one of two stocks stored: not nine in ten");
  assert.equal(docs.items(TABLE).length, 0);
});

test("the supervisor: work that only waits for the Zerodha login is 'blocked', not 'up to date'; a learner waits for its download", async () => {
  let downloading = true;
  /**
   * @type {any}
   */
  let ran = [];
  const sup = new Supervisor({
    duties: [
      { id: "dl", name: "Download", what: "x", due: () => "", blocked: () => "waits for the Zerodha login: 12 stocks not up to date", run: async () => ran.push("dl") },
      { id: "learn", name: "Learner", what: "y", due: () => "2 sessions not learned", waitFor: () => (downloading ? "waits for the NIFTY 100 5-minute top-up to finish" : ""), run: async () => ran.push("learn") },
      { id: "plain", name: "Plain", what: "z", due: () => "", run: async () => ran.push("plain") },
    ],
    isTradingDay: () => false, // all day quiet
    now: () => at("2026-12-06T22:00:00"),
    log: /** @type {any} */ ({ log() {}, error() {} }),
  });
  const st = sup.status();
  const by = Object.fromEntries(st.duties.map((d) => [d.id, d]));
  assert.equal(by.dl.state, "blocked");
  assert.match(by.dl.reason, /Zerodha login/);
  assert.equal(by.learn.state, "waiting");
  assert.match(/** @type {NonNullable<typeof by.learn.waitsFor>} */ (by.learn.waitsFor), /top-up/);
  assert.equal(by.plain.state, "ok");
  assert.equal(st.behind, 2);
  // the learner is not run while the download runs, and a blocked duty is never run
  assert.equal(await sup.tick(), null);
  assert.deepEqual(ran, []);
  downloading = false;
  assert.equal(await sup.tick(), "learn");
  assert.deepEqual(ran, ["learn"]);
});

/* ---------------------------------------------------------------- 8 Dec 2026: learners use the stored history, safely */

const { keepOldModel } = require("../horizon");
const { TrainGuard, guardHeavyDuties } = require("../train-guard");

test("forecaster: a weaker full retrain keeps the model in use; an equal or better one replaces it", () => {
  const m = (/** @type {number} */ skill, /** @type {number} */ dirAcc, extra = {}) => ({ version: 3, recipe: 2, boost: null, W: [[0]], validation: { horizons: [{ h: 1, skill: 0.5, dirAcc: 0.6 }, { h: 3, skill, dirAcc }] }, ...extra });
  const old = m(0.1, 0.56);
  assert.match(keepOldModel(old, /** @type {any} */ (m(0.05, 0.53))), /model in use/); // worse on both: kept
  assert.equal(keepOldModel(old, /** @type {any} */ (m(0.05, 0.57))), ""); // worse skill but better directions: replaced
  assert.equal(keepOldModel(old, /** @type {any} */ (m(0.09, 0.555))), ""); // within the margins: replaced
  assert.equal(keepOldModel(old, /** @type {any} */ (m(0.2, 0.6))), ""); // better: replaced
  assert.equal(keepOldModel({ ...old, version: 2 }, /** @type {any} */ (m(0.0, 0.5))), ""); // another version: not comparable, replaced
  assert.equal(keepOldModel({ ...old, recipe: 1 }, /** @type {any} */ (m(0.0, 0.5))), ""); // another recipe: replaced
  assert.equal(keepOldModel({ ...old, boost: undefined }, /** @type {any} */ (m(0.0, 0.5))), ""); // an old model from before the trees: replaced
  assert.equal(keepOldModel(null, /** @type {any} */ (m(0.0, 0.5))), "");
});

test("heavy jobs: guarded by the training guard (wait while just started or after a run that never ended; begun/ended recorded)", async () => {
  let t = at("2026-12-08T22:00:00");
  const kv = new Map();
  const docs = { read: (/** @type {any} */ k, /** @type {any} */ d) => (kv.has(k) ? JSON.parse(kv.get(k)) : d), write: (/** @type {any} */ k, /** @type {any} */ v) => kv.set(k, JSON.stringify(v)) };
  const guard = new TrainGuard({ docs: /** @type {any} */ (docs), now: () => t, startedAt: t, graceMs: 5 * 60000, baseMs: 3600000, maxMs: 4 * 3600000, log: /** @type {any} */ ({ error() {}, log() {} }) });
  let ran = 0;
  const duties = [
    { id: "bench", run: async () => { ran++; return "measured"; } },
    { id: "ten-night", waitFor: () => "waits for the NIFTY 500 daily top-up to finish", run: async () => {} },
    { id: "flow-learner", run: async () => { throw new Error("broken file"); } },
    { id: "nowcast-learner", run: async () => {} },
    { id: "other", run: async () => {} },
  ];
  assert.equal(guardHeavyDuties(duties, guard), 4);
  assert.equal(guardHeavyDuties(duties, guard), 0); // wrapped once only
  assert.equal(duties[4].waitFor, undefined);
  // just started: the guard holds them
  assert.match(/** @type {() => string} */ (duties[0].waitFor)(), /^waits because the server started/);
  assert.match(/** @type {() => string} */ (duties[1].waitFor)(), /daily top-up/); // a download wait comes first
  t += 6 * 60000;
  assert.equal(/** @type {() => string} */ (duties[0].waitFor)(), "");
  assert.equal(await duties[0].run(), "measured");
  assert.equal(ran, 1);
  const rec = guard.record("bench-run");
  assert.ok(rec.startedAt && rec.endedAt && rec.ok === true);
  await assert.rejects(duties[2].run(), /broken file/);
  assert.equal(guard.record("flow-learn").ok, false);
  assert.equal(/** @type {() => string} */ (duties[2].waitFor)(), ""); // an error is not a crash: not held back
  // a run that began and never ended (the process stopped mid-way): the next process holds it back for a while
  docs.write("automation/train-guard.json", { ...docs.read("automation/train-guard.json", {}), "nowcast-learn": { startedAt: new Date(t).toISOString(), endedAt: null } });
  const next = new TrainGuard({ docs: /** @type {any} */ (docs), now: () => t, startedAt: t - 10 * 60000, graceMs: 5 * 60000, baseMs: 3600000, maxMs: 4 * 3600000, log: /** @type {any} */ ({ error() {}, log() {} }) });
  /** @type {{ id: string, run: () => Promise<void>, waitFor?: any }[]} */
  const again = [{ id: "nowcast-learner", run: async () => {} }];
  guardHeavyDuties(again, next);
  assert.match(must(again[0].waitFor)(), /never finished/);
  // the supervisor shows it as waiting, with the reason
  const sup = new Supervisor({ docs: /** @type {any} */ (memDocs()), now: () => t, duties: [{ ...again[0], name: "Nowcast", what: "", quietOnly: false, due: () => "behind" }], log: /** @type {any} */ ({ error() {}, log() {} }) });
  const row = sup.status().duties[0];
  assert.equal(row.state, "waiting");
  assert.match(/** @type {NonNullable<typeof row.waitsFor>} */ (row.waitsFor), /never finished/);
});
