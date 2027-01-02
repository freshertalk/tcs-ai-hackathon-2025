"use strict";
// What came after the news (market/newsbook.js, newsbook.js): a planted move is found, the market's own is taken off, nothing is told twice.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const B = require("../market/newsbook");
const { NewsBook } = require("../newsbook");
const { FileDocs } = require("../docs");
const COSTS = require("../market/costs");

const ist = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
const weekday = (/** @type {string} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
const sessions = (/** @type {number} */ n, from = "2026-11-02") => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) if (weekday(new Date(t).toISOString().slice(0, 10))) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** Bars that go up and down by `swing` % and, on the days named, move by `add` % from a minute on. */
const series = (/** @type {string[]} */ days, /** @type {number} */ swing, /** @type {Record<string, [number, number]>} */ jump = {}, drift = 0) =>
  days.flatMap((d, k) =>
    Array.from({ length: 75 }, (_, i) => {
      const min = 555 + i * 5;
      const level = (/** @type {number} */ j) => 100 * (1 + ((k % 2 ? 1 : -1) * swing * (j / 75) + drift * (j / 75) + (jump[d] && 555 + j * 5 > jump[d][0] ? jump[d][1] : 0)) / 100);
      return { t: ist(`${d}T00:00:00`) + min * 60000, o: level(i), c: level(i + 1) };
    })
  );
const item = (/** @type {string} */ at, /** @type {any} */ more = {}) => ({ id: at, type: "rss", at: new Date(ist(at)).toISOString(), seenAt: new Date(ist(at) + 60000).toISOString(), cats: ["order"], rules: { symbols: ["AAA"], sentiment: 0.6 }, ...more });

test("a story is one row: a repeat, a round-up, old news and a headline about no stock leave none", () => {
  const rows = B.rowsFrom([
    item("2026-12-01T10:02:00"),
    item("2026-12-01T12:00:00"), // the same kind for the same stock, two hours on
    item("2026-12-01T12:00:00", { cats: ["results"], rules: { symbols: ["AAA"], sentiment: -0.5 }, type: "filing" }),
    item("2026-12-01T10:00:00", { dup: "x", cats: ["rating"] }),
    item("2026-12-01T10:00:00", { cats: ["market"] }),
    item("2026-12-01T10:00:00", { cats: ["rating"], rules: { symbols: ["A", "B", "C", "D"] } }),
    item("2026-12-01T10:00:00", { cats: ["rating"], seenAt: new Date(ist("2026-12-01T11:00:00")).toISOString() }),
    item("2026-12-01T10:00:00", { cats: ["rating"], rules: { symbols: [] } }),
  ]);
  assert.deepEqual(rows.map((r) => [r.s, r.c, r.w, r.f || 0]), [["AAA", "order", 1, 0], ["AAA", "results", -1, 1]]);
  assert.equal(rows[0].t, ist("2026-12-01T10:03:00"), "the moment the desk knew it");
  assert.deepEqual(B.rowsFrom([item("2026-12-01T18:00:00")], rows), [], "nor when the first is on file already");
  assert.equal(B.rowsFrom([item("2026-12-02T10:00:00")], rows).length, 1);
});

test("counted from the first bar that starts after it was known, or from 9:20 AM of the next session", () => {
  const next = (/** @type {string} */ d, /** @type {boolean} */ same) => {
    let t = Date.parse(`${d}T00:00:00Z`) + (same && weekday(d) ? 0 : 86400000);
    while (!weekday(new Date(t).toISOString().slice(0, 10))) t += 86400000;
    return new Date(t).toISOString().slice(0, 10);
  };
  const at = (/** @type {string} */ s) => Object.values(B.startOf(ist(s), next));
  assert.deepEqual(at("2026-12-01T10:03:00"), ["2026-12-01", 605]);
  assert.deepEqual(at("2026-12-01T10:05:10"), ["2026-12-01", 610], "the 10:05 bar had begun");
  assert.deepEqual(at("2026-12-01T08:00:00"), ["2026-12-01", 560]);
  assert.deepEqual(at("2026-12-01T15:05:00"), ["2026-12-02", 560]);
  assert.deepEqual(at("2026-12-04T19:00:00"), ["2026-12-07", 560], "over a weekend");
  assert.deepEqual(at("2026-12-05T11:00:00"), ["2026-12-07", 560], "on a Saturday");
});

test("the outcome is the stock's own move, set against its usual one, and a missing bar is never made up", () => {
  const days = sessions(30);
  const D = days[28];
  const stock = B.byDay(series(days, 0.5, { [D]: [605, 2] }, 0.4));
  const index = B.byDay(series(days, 0, {}, 0.4)); // the market rises 0.4% every day
  const o = /** @type {(number | null)[]} */ (B.outcomeOf({ date: D, min: 605 }, stock, index));
  assert.ok(Math.abs(Number(o[0]) - 2) < 0.15 && Math.abs(Number(o[2]) - 2) < 0.5, String(o));
  assert.ok(Number(o[3]) > 10 && Number(o[5]) > 3, String(o));
  const calm = /** @type {(number | null)[]} */ (B.outcomeOf({ date: days[27], min: 605 }, stock, index));
  assert.ok(Math.abs(Number(calm[5]) - 1) < 0.1, "a usual day is once the usual");
  assert.equal(B.outcomeOf({ date: "2027-03-01", min: 605 }, stock, index), null);
  assert.deepEqual(B.outcomeOf({ date: D, min: 900 }, stock, index)?.[1], null, "no hour is left at 3:00 PM");
  /** @type {Map<number, any>} */ (stock.get(D)).delete(615);
  assert.equal(B.outcomeOf({ date: D, min: 605 }, stock, index)?.[0], null);
});

test("nothing is said of a kind before thirty rows over ten sessions; then its size, and the trade its own way after charges", () => {
  const rows = (/** @type {number} */ n, /** @type {number} */ per) => Array.from({ length: n }, (_, i) => ({ t: i, s: "A", c: "order", w: i % 3 ? 1 : -1, d: `d${String(Math.floor(i / per)).padStart(3, "0")}`, o: [0.1, 0.2, (i % 3 ? 1 : -1) * (0.5 + (Math.floor(i / per) % 2) * 0.1), 1.5, 2, 3] }));
  assert.deepEqual(B.table([]), []);
  assert.deepEqual(B.table(rows(40, 20)).map((x) => [x.id, x.enough, x.timesDay, x.way]), [["all", false, null, null], ["order", false, null, null]]);
  const [, x] = B.table(/** @type {any} */ ([...rows(60, 2), { t: 1, s: "B", c: "order", w: 1, d: "d1", o: 0 }]), { order: "Order win" });
  assert.deepEqual([x.name, x.n, x.sessions, x.times15, x.timesDay], ["Order win", 60, 30, 1.5, 3]);
  assert.ok(x.way && Math.abs(Number(x.way.avg) - (0.55 - COSTS.roundTripPct())) < 0.002 && x.way.proof === "proven");
});

test("the evening run keeps the rows after the headlines are gone, waits for the bars, and gives up after a fortnight", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-newsbook-")));
  const days = sessions(30);
  const D = days[28];
  let now = ist(`${D}T16:30:00`);
  let newest = days[27];
  let feed = [item(`${D}T10:02:00`), item(`${D}T11:00:00`, { rules: { symbols: ["NOBARS"], sentiment: 0 } })];
  const made = () => new NewsBook({ docs, items: () => /** @type {any} */ (feed), bars: (s) => (s === "AAA" ? series(days.filter((d) => d <= newest), 0.5, { [D]: [605, 2] }) : []), index: async () => series(days, 0), newest: () => newest, isTradingDay: weekday, now: () => now, log: { log() {}, error() {} } });
  const b = made();
  assert.equal(b.due(), "", "the day's bars are not in yet");
  newest = D;
  assert.match(b.due(), /no row yet/);
  assert.deepEqual(await b.run(), { added: 2, done: 1 });
  assert.equal(b.due(), "");
  assert.deepEqual([b.view().rows, b.view().waiting, b.view().table[0].n], [2, 1, 1]);
  feed = []; // four days later the headlines are gone
  now += 86400000 * 3;
  const c = made();
  assert.match(c.due(), /no row yet/, "on a weekend day too");
  assert.deepEqual(await c.run(), { added: 0, done: 0 });
  assert.deepEqual([c.view().rows, c.view().waiting], [2, 1]);
  now += 86400000 * 3; // a Monday or later without its bars: two evenings missed are not waited for
  assert.match(c.due(), /no row yet/);
  now += 86400000 * 11;
  await c.run();
  assert.deepEqual([c.view().rows, c.view().waiting, c.view().table[0].n], [2, 0, 1]);
});
