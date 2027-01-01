"use strict";
// Every results day the exchange's feed has shown is kept, and the session that first traded on it is set against the stock's
// usual day (31 Dec 2026) — docs/architecture/61-what-the-tape-adds.md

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

const RB = require("../market/resultsbook");
const { Filings, FEEDS, nseTime } = require("../filings");
const { fromCustom } = require("../market/events");

const quiet = { log() {}, error() {} };
const ist = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
/**
 * Weekdays from a date: n sessions of a stock that moves 1% a day and opens 0.05% from where it closed, at 100.
 * @param {string} from
 * @param {number} n
 */
function quietDays(from, n) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) {
    if ([0, 6].includes(new Date(t).getUTCDay())) continue;
    out.push({ date: new Date(t).toISOString().slice(0, 10), o: 100.05, h: 100.5, l: 99.5, c: 100 });
  }
  return out;
}

test("the ledger keeps a results day by the minute it was first filed, for five years, and nothing else", () => {
  const led = RB.empty();
  const items = [
    { kind: "result", sym: "AAA", at: ist("2027-01-18T16:40:00") },
    { kind: "result", sym: "AAA", at: ist("2027-01-18T15:58:00") }, // the first filing of the day is when the market learned it
    { kind: "result", sym: "BBB", at: ist("2027-01-19T11:05:00") },
    { kind: "board", sym: "CCC", at: ist("2027-01-19T11:05:00") }, // a meeting to come is not results
    { kind: "result", sym: "", at: ist("2027-01-19T11:05:00") }, // a company the desk could not name
    { kind: "result", sym: "OLD", at: ist("2021-01-19T11:05:00") },
  ];
  assert.equal(RB.note(led, /** @type {any} */ (items), ist("2027-01-20T10:00:00")), 3);
  assert.deepEqual(led.days, { AAA: { "2027-01-18": 958 }, BBB: { "2027-01-19": 665 } });
  assert.equal(RB.note(led, /** @type {any} */ (items.slice(0, 3)), ist("2027-01-20T10:00:00")), 0, "the same filings again add nothing");
});

test("results filed by 3:15 PM are traded that day, later ones on the next session", () => {
  const bars = quietDays("2027-01-18", 5); // Mon 18 to Fri 22
  assert.equal(RB.sessionAt(bars, "2027-01-19", 665), 1);
  assert.equal(RB.sessionAt(bars, "2027-01-19", 915), 1);
  assert.equal(RB.sessionAt(bars, "2027-01-19", 916), 2);
  assert.equal(RB.sessionAt(bars, "2027-01-23", 700), -1, "a Saturday's results wait for a session the bars do not have yet");
  assert.equal(RB.sessionAt(quietDays("2027-01-18", 6), "2027-01-23", 700), 5);
});

test("a results session is set against the stock's twenty sessions before it; nothing is said before thirty of them", () => {
  // forty stocks; each reports once, after hours, and the next session opens 2% away and runs to 4% in the same direction
  /** @type {Record<string, any>} */ const book = {};
  const led = RB.empty();
  for (let k = 0; k < 40; k += 1) {
    const bars = quietDays("2026-11-02", 40);
    const i = 25 + (k % 5);
    const up = k % 4 !== 0; // three in four open up and go on up; the fourth opens down and comes back
    bars[i] = up ? { date: bars[i].date, o: 102, h: 104.5, l: 101.5, c: 104 } : { date: bars[i].date, o: 98, h: 100.5, l: 97.5, c: 100 };
    book[`S${k}`] = bars;
    RB.note(led, [/** @type {any} */ ({ kind: "result", sym: `S${k}`, at: ist(`${bars[i - 1].date}T17:30:00`) })]);
  }
  RB.note(led, [/** @type {any} */ ({ kind: "result", sym: "NOBARS", at: ist("2026-12-01T17:30:00") })]);
  const few = RB.measure({ v: 1, days: Object.fromEntries(Object.entries(led.days).slice(0, 29)) }, (s) => book[s] || null);
  assert.deepEqual([few.word, few.events, few.rangeX], ["too early", 29, null]);
  assert.equal(few.text, "results days are being measured (29 of 30 sessions): nothing is said from them yet");
  const m = RB.measure(led, (s) => book[s] || null);
  assert.deepEqual([m.word, m.events, m.stocks, m.sessions], ["measured", 40, 40, 5]);
  assert.equal(m.rangeX, 3, "a range of 3% of the last close against a usual 1%");
  assert.equal(m.gapX, 40, "2% from the last close against a usual 0.05%");
  // a stock that always opened exactly at its last close has no usual gap: the width is still said
  const flat = Object.fromEntries(Object.entries(book).map(([s, bars]) => [s, bars.map((/** @type {any} */ b) => (b.o === 100.05 ? { ...b, o: 100 } : b))]));
  assert.match(RB.measure(led, (s) => flat[s] || null).text, /^on 40 results sessions here the day was 3 times as wide as the stock's usual \(the middle value\); the day went/);
  assert.deepEqual(m.withGap, { n: 40, pct: 75 });
  assert.match(m.text, /^on 40 results sessions here the day was 3 times as wide as the stock's usual and opened [\d.]+ times as far from the last close \(middle values\); the day went on the way it opened 75 times in 100$/);
  // a correction filed the next morning is the same session, counted once
  RB.note(led, [/** @type {any} */ ({ kind: "result", sym: "S1", at: ist(`${book.S1[26].date}T09:05:00`) })]);
  assert.equal(RB.measure(led, (s) => book[s] || null).events, 40);
});

test("the filings feed fills the ledger, the evening measures it once, and the calendar's advice says what was measured", async () => {
  /** @type {Record<string, any>} */ const kept = {};
  const clock = { t: ist("2027-01-18T16:00:00") };
  const res = (/** @type {string} */ company, /** @type {string} */ when) => `<item><title>${company}</title><link>https://www.nseindia.com/x</link><description>RELATING TO:Third Quarter |PERIOD ENDED: 31-Dec-2026</description><pubDate>${when}</pubDate></item>`;
  let feed = `<rss><channel>${res("Acme Steel Limited", "18-Jan-2027 15:40:00")}</channel></rss>`;
  const fetchImpl = async (/** @type {string} */ url) => ({ ok: url === FEEDS[3].url, status: url === FEEDS[3].url ? 200 : 404, headers: { get: () => null }, text: async () => (url === FEEDS[3].url ? feed : "") });
  const f = new Filings({ docs: /** @type {any} */ ({ read: (/** @type {any} */ k, /** @type {any} */ d) => kept[k] || d, write: (/** @type {any} */ k, /** @type {any} */ v) => (kept[k] = JSON.parse(JSON.stringify(v))) }), fetchImpl, now: () => clock.t, log: /** @type {any} */ (quiet) });
  f._names = { at: clock.t, map: { "acme steel": "ACMESTEEL", "bharat widgets and tools": "BWTOOLS" } };
  assert.equal(f.resultsRecord().word, "too early");
  let asked = 0;
  f.daysOf = /** @type {any} */ ((/** @type {any} */ s) => {
    asked += 1;
    return s === "ACMESTEEL" ? quietDays("2026-11-02", 60) : null;
  });
  await f.poll({ force: true });
  assert.deepEqual(kept["market/results-ledger.json"].days, { ACMESTEEL: { "2027-01-18": nseMin("18-Jan-2027 15:40:00") } });
  assert.equal(asked, 0, "before 6 PM nothing is measured");
  clock.t = ist("2027-01-18T18:05:00");
  feed = `<rss><channel>${res("Bharat Widgets &amp; Tools Limited", "18-Jan-2027 17:55:00")}${res("Acme Steel Limited", "18-Jan-2027 15:40:00")}</channel></rss>`;
  await f.poll({ force: true });
  assert.equal(asked, 2, "once, for the two stocks in the ledger");
  assert.deepEqual([kept["market/results-ledger.json"].measuredOn, f.resultsRecord().events, f.resultsRecord().word], ["2027-01-18", 1, "too early"]);
  clock.t += 5 * 60000;
  await f.poll({ force: true });
  assert.equal(asked, 2, "not again the same evening");
  // a new server reads the ledger back; the ten-day rule of the filings does not touch it
  clock.t = ist("2027-03-01T10:00:00");
  const again = new Filings({ docs: /** @type {any} */ ({ read: (/** @type {any} */ k, /** @type {any} */ d) => kept[k] || d, write: (/** @type {any} */ k, /** @type {any} */ v) => (kept[k] = v) }), fetchImpl, now: () => clock.t, log: /** @type {any} */ (quiet) });
  assert.deepEqual(Object.keys(again.resultsLedger().days).sort(), ["ACMESTEEL", "BWTOOLS"]);

  // the advice: a measured sentence on the day and the day before, none while it is being measured
  const c = { date: "2027-01-19", kind: "results", title: "Results", symbols: ["ACMESTEEL"], time: "", impact: "high", note: "", filed: true };
  const measured = { word: "measured", text: "on 40 results sessions here the day was 1.8 times as wide as the stock's usual" };
  assert.match(fromCustom(c, "2027-01-19", measured).advice, / Measured here: on 40 results sessions here the day was 1\.8 times as wide as the stock's usual\.$/);
  assert.match(fromCustom(c, "2027-01-18", measured).advice, /Measured here/);
  assert.doesNotMatch(fromCustom(c, "2027-01-10", measured).advice, /Measured here/);
  assert.equal(fromCustom(c, "2027-01-19", f.resultsRecord()).advice, fromCustom(c, "2027-01-19").advice);
});

/**
 * @param {string} s
 */
function nseMin(s) {
  const t = new Date(must(nseTime(s)) + 5.5 * 3600000);
  return t.getUTCHours() * 60 + t.getUTCMinutes();
}

test("1 Jan 2027: results that came out during the session say nothing of that morning's opening", () => {
  /** @type {Record<string, any>} */ const book = {};
  const led = RB.empty();
  for (let k = 0; k < 40; k += 1) {
    const bars = quietDays("2026-11-02", 40);
    const i = 25 + (k % 5);
    bars[i] = { date: bars[i].date, o: 100.05, h: 100.5, l: 95.5, c: 96 }; // an ordinary open, then the news at 1:30 PM and a fall
    book[`S${k}`] = bars;
    RB.note(led, [/** @type {any} */ ({ kind: "result", sym: `S${k}`, at: ist(`${bars[i].date}T13:30:00`) })]);
  }
  const m = RB.measure(led, (s) => book[s] || null);
  assert.deepEqual([m.events, m.rangeX, m.gapX, m.withGap], [40, 5, null, null]);
  assert.match(m.text, /5 times as wide as the stock's usual \(the middle value\)$/);
  // out before the bell: that open is the answer to them
  const early = RB.empty();
  for (const [s, bars] of Object.entries(book)) RB.note(early, [/** @type {any} */ ({ kind: "result", sym: s, at: ist(`${bars.find((/** @type {any} */ b) => b.c === 96).date}T08:10:00`) })]);
  assert.equal(RB.measure(early, (s) => book[s] || null).gapX, 1);
});
