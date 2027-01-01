"use strict";
// What the open interest labels are worth (market/oistudy.js, oistudy.js), on made-up futures.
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
const fs = require("fs");
const os = require("os");
const path = require("path");
const B = require("../market/bench");
const S = require("../market/oistudy");
const { OiStudy, DOC } = require("../oistudy");
const { KiteClient } = require("../market/kite");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {}, warn() {} };
const dates = (/** @type {number} */ n) => {
  const out = [];
  for (let t = Date.parse("2025-06-02T00:00:00Z"); out.length < n; t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** 60 futures; after a long build-up the next session gains `edge`%. Every 21st session a new month's contract takes over. */
function futures({ days = 260, edge = 0, seed = 3 }) {
  const ds = dates(days);
  /** @type {Record<string, any>} */ const out = {};
  for (let s = 0; s < 60; s += 1) {
    const next = B.rng(seed * 100 + s);
    const z = () => next() + next() + next() + next() - 2;
    let p = 1000;
    let oi = 1e6;
    let push = 0;
    out[`S${s}`] = ds.map((t, i) => {
      const o = p * (1 + z() * 0.003);
      const c = o * (1 + z() * 0.012 + push / 100);
      const dOi = z() * 0.05;
      oi = i % 21 === 0 && i ? 1e6 : oi * (1 + dOi) * (i % 21 === 20 ? 0.4 : 1);
      push = c > p && dOi >= 0.02 ? edge : 0;
      p = c;
      return { t, o, c, oi: Math.round(oi) };
    });
  }
  return out;
}

test("a planted lean is found, noise is not, and too few days say nothing", () => {
  const good = S.judge(S.nextDay(futures({ edge: 0.8 })));
  assert.equal(good.kinds["long build-up"].verdict, "works");
  assert.ok(Math.abs(must(good.kinds["long build-up"].movePct) - 0.7) < 0.2, JSON.stringify(good.kinds["long build-up"]));
  let called = 0;
  for (let seed = 10; seed < 30; seed += 1) for (const k of Object.values(S.judge(S.nextDay(futures({ seed, days: 160 }))).kinds)) if (k.verdict !== "luck") called += 1;
  assert.ok(called <= 2, `${called} of 80 labels on pure noise`);
  assert.equal(S.judge(S.nextDay(futures({ edge: 0.8, days: 50 }))).kinds["long build-up"].verdict, "unknown");
  assert.equal(S.judge(S.nextDay(futures({ edge: -0.8 }))).kinds["long build-up"].verdict, "opposite");
});

test("the days around an expiry are left out, and a whole market's rise proves nothing", () => {
  const f = futures({ days: 60 });
  const ds = dates(60);
  const seen = S.nextDay(f);
  for (const i of [18, 19, 20, 21]) assert.equal(seen[ds[i]], undefined, `${ds[i]} is near the roll`);
  assert.ok(seen[ds[10]]);
  const m = must(S.momentOf(Array.from({ length: 50 }, () => ({ kind: "long build-up", fwd: 2 }))));
  assert.equal(m["long build-up"][1], 0);
});

test("the same day: the label as it stood at 11:15 against last evening, the move from there, the front contract only", () => {
  const at = (/** @type {string} */ d, /** @type {number} */ m) => Date.parse(`${d}T00:00:00+05:30`) + m * 60000;
  const days = ["2026-12-10", "2026-12-11", "2026-12-28"];
  /** @type {Record<string, any>} */ const stocks = {};
  for (let s = 0; s < 44; s += 1) {
    const up = s < 10;
    stocks[`S${s}`] = days.flatMap((d, i) => Array.from({ length: 75 }, (_, k) => {
      const m = 555 + k * 5;
      const late = i > 0 && m >= 675;
      return { t: at(d, m), o: up && late ? 103 : 100, c: i && up ? (m === 670 ? 102 : m > 670 ? 103 : 101) : 100, oi: i && up ? 1100 : 1000 };
    }));
  }
  const r = S.sameDay(stocks, "2026-12-29");
  assert.deepEqual(Object.keys(r), ["2026-12-11"], "the day before the expiry is left out");
  assert.equal(r["2026-12-11"]["long build-up"][0], 10);
  assert.ok(Math.abs(r["2026-12-11"]["long build-up"][1] - 0.98) < 0.01);
});

test("the service: once a week, a failure is said and tried again later, a day on record is never rewritten; the points follow", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-oi-")));
  let now = Date.parse("2026-12-28T17:00:00+05:30");
  let data = futures({ days: 200 });
  /**
   * @type {any[]}
   */
  const asked = [];
  const market = {
    mode: () => "kite",
    futuresBoard: async () => ({ available: true, rows: Object.keys(data).map((symbol) => ({ symbol, token: symbol, expiry: "2026-12-29" })) }),
    futureDaily: async (/** @type {string | number} */ t, /** @type {any} */ o) => (asked.push(o), data[t]),
    futureMinutes: async () => [],
  };
  const s = new OiStudy({ market: /** @type {any} */ (market), docs, now: () => now, log: quiet });
  assert.match(s.due(), /not been measured/);
  await s.run();
  assert.equal(s.due(), "");
  assert.deepEqual(asked[0], { days: 1900, continuous: true });
  assert.equal(must(s.worth("long build-up")).verdict, "luck");
  assert.match(must(s.worth("long build-up")).text, /no more than chance/);
  assert.equal(must(s.worth("long build-up", "today")).verdict, "unknown");
  const first = docs.read(DOC, null).daily;
  now += 8 * 86400000;
  assert.match(s.due(), /a week/);
  data = futures({ days: 200, edge: 5 });
  await s.run();
  assert.deepEqual(docs.read(DOC, null).daily, first);
  market.futuresBoard = async () => /** @type {any} */ (({ available: false, reason: "The futures board needs the Zerodha connection." }));
  now += 8 * 86400000;
  await assert.rejects(s.run(), /Zerodha connection/);
  assert.equal(s.due(), "", "not at once again");
  assert.match(s.view().error, /Zerodha connection/);
  assert.equal(s.view().next.days, Object.keys(first).length, "what was measured stays");
});

test("Kite is asked for the joined months only when told to", async () => {
  /**
   * @type {string[]}
   */
  const urls = [];
  const k = new KiteClient({ apiKey: "a", accessToken: "b", gaps: { quote: 0, historical: 0, other: 0 }, fetchImpl: async (u) => (urls.push(String(u)), { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ status: "success", data: { candles: [["2026-12-24T00:00:00+0530", 1, 2, 1, 2, 5, 77]] } }), text: async () => "" }) });
  const from = new Date("2026-12-01");
  const to = new Date("2026-12-24");
  const rows = await k.historical(1, "day", from, to, { oi: true, continuous: true });
  await k.historical(1, "day", from, to, { oi: true });
  assert.equal(rows[0].oi, 77);
  assert.match(urls[0], /oi=1&continuous=1/);
  assert.doesNotMatch(urls[1], /continuous/);
});
