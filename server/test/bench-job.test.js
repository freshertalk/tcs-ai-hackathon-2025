"use strict";
// The nightly bench in a process of its own (server/bench-job.js, 30 December 2026): the same record as inside the server, while the
// server stays free; and whatever happens to that process, the server only hears about it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { Bench } = require("../bench");
const { GradeLab, DOC: LAB_DOC } = require("../gradelab");
const { runApart, parts, DOC } = require("../bench-job");
const { DOC: SHOTS } = require("../shotbench");
const { pack } = require("../robot/history");
const { FileDocs } = require("../docs");
const NH = require("../market/nse-holidays");
const EXP = require("../market/expiryday");

const IST = 5.5 * 3600 * 1000;
const NOW = Date.parse("2026-12-04T12:00:00Z");
const quiet = { log() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-benchjob-"));
const rng = (/** @type {any} */ seed) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const datesTo = (/** @type {number} */ n) => {
  const out = [];
  for (let t = Date.parse("2026-12-03T00:00:00Z"); out.length < n; t -= 86400000) if (NH.isTradingDay(new Date(t).toISOString().slice(0, 10))) out.push(new Date(t).toISOString().slice(0, 10));
  return out.reverse();
};
const r2 = (/** @type {number} */ x) => Math.round(x * 100) / 100;
/** 5-minute bars of a random walk, as the store keeps them (two decimals). */
const five = (/** @type {number} */ seed, /** @type {number} */ days) => {
  const r = rng(seed);
  let c = 200;
  return datesTo(days).flatMap((d) =>
    Array.from({ length: 75 }, (_, j) => {
      const o = c;
      c = o * (1 + (r() - 0.5) * 0.006);
      return { t: Date.parse(`${d}T09:15:00Z`) - IST + j * 300000, o: r2(o), h: r2(Math.max(o, c) * 1.0008), l: r2(Math.min(o, c) * 0.9992), c: r2(c), v: 1000 + Math.round(r() * 900) };
    })
  );
};
const daily = (/** @type {number} */ seed, /** @type {number} */ days) => {
  const r = rng(seed);
  let c = 300;
  return datesTo(days).map((date) => {
    const o = c;
    c = o * (1 + (r() - 0.5) * 0.04);
    return { date, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1e5 + Math.round(r() * 1e5) };
  });
};

const UNI = ["AAA", "BBB", "M&M"];
const packed = new Map(UNI.map((s, i) => [s, { id: s, ...pack(five(11 + i, 90)) }]));
const { unpack } = require("../robot/history");
const { surely } = require("./helpers/surely");
const store = (/** @type {boolean} */ p) => (/** @type {any} */ ({ record: p ? (/** @type {string} */ s) => packed.get(s) || null : undefined, bars: (/** @type {string} */ s) => unpack(/** @type {any} */ (packed.get(s))), status: () => ({ stocks: 3, running: false, fullTo: "2026-12-30" }) }));
const longs = new Map(UNI.map((s, i) => [s, daily(31 + i, 400)]));
const calls = Array.from({ length: 450 }, (_, i) => ({ id: `c${i}`, at: NOW - 86400000 * (1 + (i % 9)), symbol: "AAA", p0: 100, pUp: 0.6, h: 15 }));

function made(/** @type {{ apart?: any, docs?: InstanceType<typeof FileDocs>, p?: boolean, log?: any }} */ { apart, docs = new FileDocs(tmp()), p = true, log = quiet } = {}) {
  docs.putItems("horizon_forecasts", calls);
  const b = new Bench({ docs, history: () => store(p), universe: () => UNI, long: (s) => longs.get(s) || null, wide: (s) => (s === "WWW" ? daily(77, 400) : null), wideSymbols: () => ["AAA", "WWW", "NONE"], now: () => NOW, log });
  b.lab = new GradeLab({ docs, now: () => NOW, log });
  if (apart) b.apart = apart;
  return { b, docs };
}
const plain = (/** @type {any} */ rec) => JSON.stringify(rec, (k, v) => (k === "at" || k === "askedAt" ? undefined : v));

test("the bench in its own process: the same three records as inside the server, which stays free meanwhile", async () => {
  // what the server learned from the exchange goes along (and is taken back at the end of the test)
  NH.setOfficial(/** @type {any} */ ({ 2026: [...Object.entries(NH.localClosed(2026)).map(([date, name]) => ({ date, name })), { date: "2026-11-30", name: "A closure only NSE knew of" }] }));
  try {
    const here = made();
    const there = made(/** @type {any} */ ({ apart: runApart }));
    const shots = [];
    there.b.onShots = (r) => shots.push(r);
    let last = performance.now();
    let worst = 0;
    const beat = setInterval(() => {
      const n = performance.now();
      worst = Math.max(worst, n - last);
      last = n;
    }, 5);
    let rec;
    const seen = new Set();
    const look = setInterval(() => seen.add(surely(there.b.job).pass), 20);
    try {
      rec = await there.b.run({ trigger: "test" });
    } finally {
      clearInterval(beat);
      clearInterval(look);
    }
    const mine = await here.b.run({ trigger: "test" });
    assert.equal(rec.available === undefined && rec.stocks, 3);
    assert.equal(plain(rec), plain(mine), "the same record");
    for (const name of [DOC, "market/forecast-days.json", SHOTS, LAB_DOC]) {
      assert.ok(there.docs.read(name, null), `${name} was written`);
      assert.equal(plain(there.docs.read(name, null)), plain(here.docs.read(name, null)), name);
    }
    assert.equal(shots.length, 1, "the odds are taken over at once, as before");
    assert.deepEqual(surely(there.b.lab).view().trades, surely(here.b.lab).view().trades, "the grade in memory is tonight's, not last night's");
    assert.ok(worst < 1000, `the server was held for ${Math.round(worst)} ms`);
    assert.ok(seen.has(1) && Math.max(...seen) > 1, "the progress is shown while it runs");
    assert.equal(there.b.running(), false);
    assert.equal(rec.held, "2026-12-30", "or it would be due again after every run, its own last session being an older one");
    assert.equal(there.b.behind("2026-12-03"), false);
  } finally {
    NH.setOfficial(/** @type {any} */ (null));
  }
});

test("what is handed over: packed bars when the store has them, the kept forecasts in small lots, no stock twice", async () => {
  EXP.learn(["2027-01-28"]);
  const { b } = made();
  b.job = /** @type {any} */ ({ trigger: "t" });
  const all = /** @type {any} */ ([]);
  for await (const m of parts(b, store(true), UNI)) all.push(m);
  assert.equal(all[0].k, "start");
  assert.ok(all[0].expiries.includes("2027-01-28"));
  assert.equal(all[all.length - 1].k, "go");
  assert.ok(all.filter((/** @type {{ k: string; }} */ m) => m.k === "bars").every((/** @type {{ z: any; bars: any; }} */ m) => typeof m.z === "string" && !m.bars));
  assert.deepEqual(all.filter((/** @type {{ k: string; }} */ m) => m.k === "wide").map((/** @type {{ s: any; }} */ m) => m.s), ["WWW"], "AAA is in the long history, NONE has no bars");
  assert.deepEqual(all.filter((/** @type {{ k: string; }} */ m) => m.k === "items").map((/** @type {{ list: string | any[]; }} */ m) => m.list.length), [200, 200, 50]);
  // no history at all: only the forecasts go
  const few = [];
  for await (const m of parts(b, null, [])) few.push(m.k);
  assert.deepEqual([...new Set(few)], ["start", "items", "go"]);
});

test("a process that runs out of memory, hangs or cannot start costs only this run", async () => {
  const said = [];
  const log = { log() {}, error: (/** @type {any} */ m) => said.push(m) };
  const dir = tmp();
  const script = (/** @type {string} */ name, /** @type {string | NodeJS.ArrayBufferView<ArrayBufferLike>} */ text) => {
    fs.writeFileSync(path.join(dir, name), text);
    return path.join(dir, name);
  };
  const cases = [
    [script("oom.js", 'process.stdin.resume(); console.error("FATAL ERROR: Reached heap limit Allocation failed"); setTimeout(() => process.abort(), 50);'), {}, /ended early .*Reached heap limit/],
    [script("early.js", "process.exit(3);"), {}, /ended early \(code 3\)/],
    [script("silent.js", 'process.stdin.resume(); process.stdin.on("end", () => process.send({ k: "done" }));'), {}, /sent no record/],
    [script("hangs.js", `require("fs").writeFileSync(${JSON.stringify(path.join(dir, "pid"))}, String(process.pid)); process.stdin.resume(); setInterval(() => {}, 1000);`), { maxMs: 1500 }, /took longer than/],
    [script("strange.js", 'process.stdin.resume(); process.stdin.on("end", () => { process.send({ k: "write", name: "users.json", v: { a: 1 } }); process.send({ k: "failed", message: "no bars" }); });'), {}, /no bars/],
  ];
  // one after the other would be slow; they share nothing
  await Promise.all(
    cases.map(async ([file, opts, want]) => {
      const { b, docs } = made({ apart: (/** @type {any} */ ...a) => /** @type {any} */ (runApart)(...a, { file, .../** @type {object} */ (opts) }), log });
      await assert.rejects(b.run({ trigger: "test" }), /** @type {any} */ (want));
      assert.equal(b.running(), false, "it may run again");
      assert.match(surely(b.view().job).error, /** @type {any} */ (want));
      assert.equal(docs.read("users.json", null), null, "only the bench's own records are ever written");
    })
  );
  // the one that hung was ended with the run
  const pid = Number(fs.readFileSync(path.join(dir, "pid"), "utf8"));
  let alive = true;
  for (let i = 0; i < 40 && alive; i += 1) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 50));
    } catch (_) {
      alive = false;
    }
  }
  assert.equal(alive, false, "a hung process is not left behind");
});
