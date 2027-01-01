"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../market/asof");
const { Members, DOC } = require("../members");

/**
 * Weekday bars from a date, each trading `cr(date)` crore of rupees.
 * @param {string} from
 * @param {number} n
 * @param {(...args: any[]) => any} cr
 */
function days(from, n, cr) {
  const out = [];
  for (let ms = Date.parse(`${from}T00:00:00Z`); out.length < n; ms += 86400000) {
    if ([0, 6].includes(new Date(ms).getUTCDay())) continue;
    const date = new Date(ms).toISOString().slice(0, 10);
    out.push({ date, c: 100, v: cr(date) * 1e5 });
  }
  return out;
}

test("a month is ranked on the 20 sessions before it, never on its own", () => {
  const d = days("2026-01-01", 60, (/** @type {string} */ date) => (date < "2026-02-01" ? 10 : 500)); // the stock wakes up in February
  const t = A.turnoverBefore(d);
  assert.deepEqual(Object.keys(t), ["2026-02", "2026-03", "2026-04"], "January has nothing behind it; April is known on the last bar");
  assert.equal(t["2026-02"], 10, "February does not know its own rise");
  assert.equal(t["2026-03"], 500);
  assert.deepEqual(Object.keys(A.turnoverBefore(d, "2026-03")), ["2026-03", "2026-04"]);
  assert.deepEqual(A.turnoverBefore(days("2026-01-01", 12, () => 1)), {}, "too short a history is not ranked");
});

test("the stocks of each day: the dated list, before it the most traded of the month, before that today's; and it is said", () => {
  const by = Object.fromEntries(Array.from({ length: 6 }, (_, k) => [`S${k}`, { "2026-10": k, "2026-11": 10 - k }]));
  const liquid = A.mostTraded(by, 2);
  assert.deepEqual(liquid, { "2026-10": ["S5", "S4"], "2026-11": ["S0", "S1"] });
  assert.deepEqual(A.mostTraded(by, 4), {}, "six stocks are too few to pick four from");
  const v = A.asOf({
    dated: [
      { from: "2026-11-16", symbols: ["S0", "S3"] },
      { from: "2026-12-01", symbols: ["S0", "S2"] },
    ],
    liquid,
  });
  assert.deepEqual([v.on("2026-09-30").basis, v.on("2026-10-05").basis, v.on("2026-11-13").basis, v.on("2026-11-16").basis], ["today", "liquid", "liquid", "dated"]);
  assert.deepEqual([v.member("S3", "2026-09-30"), v.member("S3", "2026-10-05"), v.member("S3", "2026-11-20"), v.member("S3", "2026-12-01")], [true, false, true, false]);
  assert.deepEqual(v.since("2026-11-20").sort(), ["S0", "S2", "S3"]);
  assert.deepEqual(v.since("2026-10-20").sort(), ["S0", "S1", "S2", "S3", "S4", "S5"]);
  assert.deepEqual(v.since("2026-10-05", "2026-10-20").sort(), ["S4", "S5"]);
  assert.equal(A.said(v, ["2026-12-01", "2026-12-02"]).membership, "as of each day");
  assert.doesNotMatch(A.said(v, ["2026-12-01"]).text, /better than it was/);
  const mixed = A.said(v, ["2026-10-05", "2026-10-06", "2026-12-01"]);
  assert.deepEqual([mixed.membership, /** @type {import("./helpers/surely").With<typeof mixed, "dated">} */ (mixed).dated, /** @type {import("./helpers/surely").With<typeof mixed, "liquid">} */ (mixed).liquid], [A.LIQUID, 1, 2]);
  assert.match(mixed.text, /^1 of 3 sessions on the index's members of that day, 2 on the 100 most traded stocks of that month, as known then\. .*the past looks better than it was\.$/);
  assert.equal(A.said(v, ["2026-09-01", "2026-12-01"]).membership, "today's list");
  assert.equal(A.said(null, ["2026-12-01"]).membership, "today's list");
});

test("the months are ranked once from the saved daily bars and stay as they were known", async () => {
  const names = Array.from({ length: 240 }, (_, k) => `S${k}`);
  let now = Date.parse("2026-03-10T12:00:00Z");
  let opened = 0;
  let stored = names.slice(0, 210); // not every stock's bars are there on the first evening
  let boost = 0;
  const daily = (/** @type {any} */ s) => {
    opened += 1;
    if (!stored.includes(s)) return null;
    const k = Number(s.slice(1));
    return days("2026-01-01", 66, () => 1 + k + (k < 5 ? boost : 0)).filter((d) => d.date <= new Date(now).toISOString().slice(0, 10));
  };
  const docs = { m: /** @type {Record<string, string>} */ ({}), read: (/** @type {string | number} */ k, /** @type {any} */ d = undefined) => (docs.m[k] ? JSON.parse(docs.m[k]) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (docs.m[k] = JSON.stringify(v)) };
  const list = { dated: () => [{ from: "2026-03-05", symbols: ["S1"] }] };
  const m = new Members(/** @type {any} */ ({ docs, indexList: () => list, daily, universe: () => names, now: () => now, log: { log() {} } }));
  await Promise.all([m.refresh(), m.refresh()]);
  assert.equal(opened, 240, "one run, each stock once");
  const first = docs.read(DOC);
  assert.deepEqual(Object.keys(first.months), ["2026-02", "2026-03"], "next month waits for its time");
  assert.equal(first.months["2026-03"].length, 100);
  assert.equal(first.months["2026-03"][0], "S209");
  assert.deepEqual([m.view().member("S5", "2026-02-10"), m.view().member("S1", "2026-03-06"), m.view().member("S209", "2026-03-06")], [false, true, false]);
  await m.refresh();
  assert.equal(opened, 240, "nothing to do while the month is there");
  // April: a new month is added, the old ones stay although the bars read differently now
  now = Date.parse("2026-04-02T12:00:00Z");
  boost = 1000;
  await m.refresh();
  const next = docs.read(DOC);
  assert.deepEqual(next.months["2026-03"], first.months["2026-03"]);
  assert.ok(next.months["2026-04"].includes("S1"));
  // many more stocks are stored later: the ranking on half of them is made again
  now += 2 * 86400000;
  stored = names;
  docs.write(DOC, { ...next, ranked: { ...next.ranked, "2026-04": 150 } });
  await m.refresh();
  assert.equal(docs.read(DOC).months["2026-04"].includes("S239"), true);
});
