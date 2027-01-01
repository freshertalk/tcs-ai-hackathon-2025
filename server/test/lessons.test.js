"use strict";
// Lessons on trial (server/ai/lessons.js): when one starts, which requests get it, and when it is dropped. Made-up plans, a fixed clock.
const test = require("node:test");
const assert = require("node:assert/strict");
const { Lessons, inThisHalf, PLANS, DAYS, LIVE } = require("../ai/lessons");
const { Playbook, LESSONS_HEAD } = require("../ai/playbook");
const { surely } = require("./helpers/surely");

const DAY = 86400000;
const T0 = Date.parse("2026-12-30T16:00:00+05:30");
const clone = (/** @type {any} */ x) => JSON.parse(JSON.stringify(x));

function boot() {
  const kept = /** @type {Record<string, any>} */ ({});
  const docs = { read: (/** @type {string} */ k, /** @type {any} */ d) => (k in kept ? clone(kept[k]) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (kept[k] = clone(v)), remove: (/** @type {string | number} */ k) => delete kept[k] };
  const clock = { ms: T0 };
  /**
   * @type {any[]}
   */
  const entries = [];
  const playbook = new Playbook({ docs: /** @type {any} */ (docs) });
  const lessons = new Lessons(/** @type {any} */ ({ docs, playbook, journal: { all: () => entries }, now: () => clock.ms }));
  playbook.trials = lessons;
  // n plans, two a day, ending at `end`
  const plans = (/** @type {number} */ n, /** @type {number} */ r, /** @type {any} */ { end = clock.ms, ids = [], perDay = 2, ...more } = /** @type {any} */ ({})) => {
    for (let i = 0; i < n; i += 1) entries.push({ source: "kite", at: new Date(end - Math.floor(i / perDay) * DAY).toISOString(), lessons: ids, plans: [{ checkStatus: "passed", action: "long", outcome: { status: r > 0 ? "target" : "stop", r } }], ...more });
  };
  return { docs, clock, entries, playbook, lessons, plans };
}

test("a lesson waits until there are 20 scored plans over 10 days, then is tried and marked as not proven", () => {
  const { lessons, playbook, plans, entries } = boot();
  assert.deepEqual(lessons.add(["Wait for a pullback.", "wait for a  pullback.", ""], { date: "2026-12-30" }), ["Wait for a pullback."]);
  assert.match(playbook.read(), /- 2026-12-30: Wait for a pullback\./, "it is written down at once");
  plans(19, 0.1);
  assert.equal(lessons.judge().started, 0);
  plans(10, 0.1, /** @type {any} */ ({ perDay: 10 })); // plenty of plans now, still ten days: enough
  entries.splice(0, 19);
  assert.equal(lessons.judge().started, 0, "ten plans of one day are one day");
  assert.ok(!playbook.forPrompt().includes("Wait for a pullback."), "a waiting lesson is not sent");
  assert.equal(lessons.status().waiting.length, 1);
  plans(PLANS, 0.1, /** @type {any} */ ({ source: "demo" }));
  assert.equal(lessons.judge().started, 0, "demo plans prove nothing");
  plans(PLANS, 0.1);
  assert.equal(lessons.judge().started, 1);
  assert.match(playbook.forPrompt(), /## Lessons being tried \(not proven\)[\s\S]*- Wait for a pullback\.\n$/);
  assert.match(playbook.forPrompt(), /Risk first/);
  assert.ok(!playbook.forPrompt().includes(LESSONS_HEAD));
});

test("at most five are tried at a time; the next one starts when one is dropped", () => {
  const { lessons, plans } = boot();
  plans(PLANS, 0);
  lessons.add(["a", "b", "c", "d", "e", "f", "g"].map((x) => `Lesson ${x}.`));
  lessons.judge();
  assert.deepEqual([lessons.status().trying.length, lessons.status().waiting.length], [LIVE, 2]);
  plans(PLANS, -1, /** @type {any} */ ({ ids: [lessons.live()[0].id] }));
  assert.deepEqual(lessons.judge(), { started: 1, dropped: 1 });
  assert.deepEqual([lessons.status().trying.length, lessons.status().waiting.length, lessons.status().dropped.length], [LIVE, 1, 1]);
});

test("a lesson is compared with the plans made without it: dropped when no better, kept on trial when better", () => {
  const { lessons, plans, playbook, clock } = boot();
  plans(PLANS, 0.1);
  lessons.add(["Good.", "Bad.", "Even."]);
  lessons.judge();
  const id = (/** @type {string} */ t) => surely(lessons.live().find((l) => l.text === t)).id;
  const ids = { good: id("Good."), bad: id("Bad."), even: id("Even.") };
  clock.ms += 20 * DAY;
  plans(PLANS - 1, 0.5, /** @type {any} */ ({ ids: [ids.good] }));
  plans(PLANS - 1, -0.5, /** @type {any} */ ({ ids: [ids.bad] }));
  assert.equal(lessons.judge().dropped, 0, "19 plans are not enough to judge");
  plans(1, 0.5, /** @type {any} */ ({ ids: [ids.good] }));
  plans(1, -0.5, /** @type {any} */ ({ ids: [ids.bad] }));
  assert.equal(lessons.judge().dropped, 1);
  const s = lessons.status();
  assert.match(s.dropped[0].why, /^Not better: 20 plans with it averaged -0\.50R, 40 without it \+0\.30R\.$/);
  assert.deepEqual(surely(s.trying.find((l) => l.text === "Good.")).with, { n: 20, days: DAYS, avgR: 0.5 });
  assert.ok(!playbook.forPrompt().includes("Bad."), "a dropped lesson is not sent");
  assert.ok(playbook.read().includes("Bad."), "and stays in the record");
  assert.deepEqual(lessons.add(["bad."]), [], "a dropped lesson does not come back under the same words");
});

test("lessons from before stay in the file and are not sent; one taken out of the file is no longer tried; one never judged is given up", () => {
  const { lessons, plans, playbook, clock } = boot();
  playbook.appendLessons(["An old lesson from three plans."], "2026-11-01");
  assert.ok(!playbook.forPrompt().includes("An old lesson"));
  assert.equal(lessons.status().older, 1);
  plans(PLANS, 0.1);
  lessons.add(["Mine.", "Slow."]);
  lessons.judge();
  playbook.write(playbook.read().replace(/- .*Mine\.\n/, ""));
  assert.deepEqual(
    lessons.live().map((l) => l.text),
    ["Slow."],
    "at once, before the evening's look"
  );
  lessons.judge();
  assert.equal(lessons.status().dropped[0].why, "Taken out of the skills file.");
  clock.ms += 121 * DAY;
  lessons.judge();
  assert.match(lessons.status().dropped[0].why, /^Only 0 scored plans with it in 120 days/);
});

test("which requests get a lesson depends on the stock and the day only, and is about half of them", () => {
  let n = 0;
  for (let i = 0; i < 1000; i += 1) n += inThisHalf("abc", `S${i}|2026-12-30`) ? 1 : 0;
  assert.ok(n > 430 && n < 570, String(n));
  assert.equal(inThisHalf("abc", "SBIN|2026-12-30"), inThisHalf("abc", "SBIN|2026-12-30"));
});

test("a full skills file still takes an engine's new findings, and a request carries the owner's rules whole", () => {
  const { playbook, lessons } = boot();
  const { MAX_SENT, SEED } = require("../ai/playbook");
  const long = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => `- finding ${i}: ${"measured ".repeat(12)}`).join("\n");
  playbook.write(`${playbook.read().replace(LESSONS_HEAD, `## My own rule\n- Mine, word for word.\n\n${LESSONS_HEAD}`)}`);
  for (let i = 0; i < 12; i += 1) playbook.setSection(`## Engine ${i} (written by itself after every close)`, long(i === 0 ? 2 : 25));
  assert.ok(playbook.read().length > 30000, "the record is longer than one request may carry");
  playbook.setSection("## Engine 3 (written by itself after every close)", "- The newest finding.");
  assert.match(playbook.read(), /## Engine 3 .*\n- The newest finding\./, "it was refused before, and the old one stayed");
  playbook.trials = lessons;
  const sent = playbook.forPrompt();
  assert.ok(sent.length <= MAX_SENT + 1, `${sent.length}`);
  assert.match(sent, /## My own rule\n- Mine, word for word\./);
  assert.ok(sent.startsWith(SEED.slice(0, SEED.indexOf(LESSONS_HEAD)).trimEnd()), "the starting rules are whole");
  assert.match(sent, /- The newest finding\./, "a short finding is not cut");
  for (let i = 0; i < 12; i += 1) assert.match(sent, new RegExp(`## Engine ${i} \\(.*\\n- `), `engine ${i} still has its first lines`);
  assert.ok(!/measured\n(?!- |\n|## )/.test(sent), "cut at the end of a line");
  assert.throws(() => playbook.write(`## Mine\n${"x".repeat(MAX_SENT)}`), /Your own rules/);
});

test("31 Dec 2026: a new lesson leaves the owner's own part below the lessons where it stands", () => {
  const { playbook } = boot();
  playbook.write(`# Rules\n- a\n\n${LESSONS_HEAD}\n- 2026-12-01: old lesson\n\n## My own section\n- never trade the first five minutes`);
  assert.deepEqual(playbook.lessons(), ["2026-12-01: old lesson"], "the owner's rule is not a lesson");
  playbook.appendLessons(["new lesson"], "2026-12-30");
  assert.deepEqual(playbook.lessons(), ["2026-12-01: old lesson", "2026-12-30: new lesson"]);
  assert.match(playbook.read(), /new lesson\n\n## My own section\n- never trade the first five minutes\n$/);
  assert.match(playbook.forPrompt(), /never trade the first five minutes/);
});
