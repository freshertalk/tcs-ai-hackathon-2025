"use strict";
// What the server was told to keep is kept (30 Dec 2026): through a database that is away for a while, a disk that is full, and two
// pieces of work that write the same record. One test for each fault found that evening.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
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
const { MongoDocs, FileDocs, OWN } = require("../docs");
const { writeBackup, restore, Vault } = require("../vault");
const { ResearchAuto } = require("../research-auto");

const quiet = { log() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-kept-"));
const away = () => Object.assign(new Error("connection 3 to 127.0.0.1:27017 closed"), { name: "MongoNetworkError" });

/** A database of plain maps; `down(n)` makes its next n writes fail as a lost connection does. */
function fakeDb() {
  const cols = new Map();
  let failing = 0;
  /**
   * @type {null}
   */
  /** @type {any} */
  let refuse = null;
  let n = 0;
  const gate = () => {
    if (refuse) throw refuse;
    if (failing > 0) {
      failing -= 1;
      throw away();
    }
  };
  const collection = (/** @type {any} */ name) => {
    if (!cols.has(name)) cols.set(name, new Map());
    const m = cols.get(name);
    const match = (/** @type {any} */ q) => (/** @type {any} */ r) => Object.entries(q).every(([k, v]) => (v && v.$in ? v.$in.includes(r[k]) : r[k] === v));
    const cursor = (/** @type {string | any[]} */ list) => ({ sort: () => cursor(list), limit: (/** @type {any} */ k) => cursor(list.slice(0, k)), toArray: async () => list });
    return {
      find: (q = {}) => cursor([...m.values()].filter(match(q))),
      /**
       * @param {any} q
       * @param {any} u
       */
      async updateOne(q, u) {
        gate();
        m.set(q._id, { ...(m.get(q._id) || {}), _id: q._id, ...u.$set });
      },
      /**
       * @param {any} q
       * @param {any} d
       */
      async replaceOne(q, d) {
        gate();
        m.set(q._id, { ...d });
      },
      /**
       * @param {any} d
       */
      async insertOne(d) {
        if (!d._id) d._id = `row${(n += 1)}`; // the driver writes the id into the object it was given
        gate();
        if (m.has(d._id)) throw Object.assign(new Error("duplicate key"), { code: 11000 });
        m.set(d._id, { ...d });
      },
      /**
       * @param {any} q
       */
      async deleteMany(q) {
        gate();
        for (const r of [...m.values()].filter(match(q))) m.delete(r._id);
      },
      /**
       * @param {any} q
       */
      async deleteOne(q) {
        gate();
        m.delete(q._id);
      },
      createIndex: async () => "ok",
    };
  };
  return { db: { collection }, down: (/** @type {number} */ k) => (failing = k), refuse: (/** @type {any} */ e) => (refuse = e), rows: (/** @type {any} */ name) => [...(cols.get(name) || new Map()).values()] };
}
const open = async (/** @type {any} */ fake) => {
  const m = new MongoDocs({ db: fake.db, log: /** @type {any} */ (quiet), retryMs: 2 });
  await m.load();
  return m;
};

test("a log line, list items and a recorded session wait for a database that is away, and none is written twice", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  fake.down(5);
  let said = "";
  m.log = /** @type {any} */ ({ log() {}, error: (/** @type {any} */ e) => (said += e) });
  m.append("trading/audit", { at: "2026-12-30T05:00:00Z", action: "place" });
  m.putItems("journal_fills", [{ id: "a", qty: 5 }]);
  const cold = m.coldPut("market_tape", "2026-12-30", { taken: 9 });
  await cold;
  assert.equal(await m.flush(), true);
  assert.deepEqual(fake.rows("logs").map((r) => r.v.action), ["place"]);
  assert.deepEqual(fake.rows("journal_fills").map((r) => r.qty), [5]);
  assert.deepEqual(fake.rows("cold_market_tape").map((r) => r.v), [{ taken: 9 }]);
  assert.match(said, /closed/, "the log says it happened");
  assert.equal(m.lastError, "", "and once all is saved there is no error to show");
  // saved, but the answer was lost: asked again, the database says the line is there already
  const col = fake.db.collection("logs");
  let lost = true;
  const real = col.insertOne;
  m.logs = { ...col, insertOne: async (d) => { await real(d); if (lost) { lost = false; throw away(); } } };
  m.append("trading/audit", { at: "2026-12-30T05:01:00Z", action: "exit" });
  await m.flush();
  assert.equal(fake.rows("logs").length, 2);
});

test("a record waits for the database as long as it takes, the newest value only, and the trouble is over when it is saved", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  /**
   * @type {any[]}
   */
  /** @type {any[]} */
  const tries = [];
  const real = m.docs.updateOne;
  m.docs = { ...m.docs, updateOne: async (q, u) => (tries.push(u.$set.v.n), real(q, u)) };
  fake.down(30); // three tries used to be the end of it
  for (let n = 1; n <= 4; n += 1) m.write("trading/limits.json", { n });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(must(m.unsaved()).names, ["trading/limits.json"]);
  assert.ok(must(m.unsaved()).since > 0);
  assert.match(m.lastError, /trading\/limits\.json: connection 3/);
  assert.equal(m._latestDoc.size, 1, "one value waits, however many were written");
  m.write("trading/limits.json", { n: 5 });
  assert.equal(await m.flush(), true, "a stop tries at once instead of waiting out the pause");
  assert.deepEqual(fake.rows("docs").map((r) => r.v), [{ n: 5 }]);
  assert.equal(tries.at(-1), 5);
  assert.deepEqual([m.unsaved(), m.lastError, m._latestDoc.size], [null, "", 0]);
});

test("a record removed and written again while the database was away ends as it was written", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  fake.down(3);
  m.write("a.json", { n: 1 });
  await new Promise((r) => setTimeout(r, 1));
  m.remove("a.json");
  m.write("a.json", { n: 2 });
  assert.equal(await m.flush(), true);
  assert.deepEqual(fake.rows("docs").map((r) => r.v), [{ n: 2 }]);
  m.write("a.json", { n: 3 });
  m.remove("a.json");
  assert.equal(await m.flush(), true);
  assert.deepEqual(fake.rows("docs"), []);
});

test("the check of the database asks the database, not the copy in memory", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  assert.equal(await m.probe("2026-12-30T05:00:00Z"), true);
  m.docs = { ...m.docs, updateOne: async () => ({}) }; // takes it and keeps nothing
  assert.equal(await m.probe("2026-12-30T05:00:01Z"), false);
  fake.down(1);
  m.docs = fake.db.collection("docs");
  await assert.rejects(m.probe(), /closed/);
});

test("a big record that could not be saved says so; one the database refuses is not tried for ever", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  fake.down(1);
  await assert.rejects(m.coldPut("market_tape", "2026-12-30", { a: 1 }, { most: 1 }), /closed/);
  fake.refuse(Object.assign(new Error("document is too large"), { code: 10334 }));
  await assert.rejects(m.coldPut("market_tape", "2026-12-30", { a: 1 }), /too large/);
  m.append("trading/audit", { at: "2026-12-30T05:00:00Z", action: "x" });
  assert.equal(await m.flush({ timeoutMs: 2000 }), true, "given up after three tries, not hanging");
});

test("the backup holds the uploaded tradebooks and the AI conversations, and gives them back byte for byte", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 0, 255, 10, 13]);
  await fake.db.collection("journal_files").replaceOne({ _id: "f1" }, { _id: "f1", id: "f1", name: "tradebook.xlsx", size: 8, data: bytes });
  await fake.db.collection("tradeai_chats").replaceOne({ _id: "c1" }, { _id: "c1", id: "c1", owner: "me", messages: [{ role: "user", text: "hello" }] });
  const file = path.join(tmp(), "b.ndjson.gz");
  const r = await writeBackup(/** @type {any} */ (m), file);
  assert.equal(r.counts.own, 2);
  const other = fakeDb();
  const back = await restore(file, await open(other));
  assert.equal(back.done.own, 2);
  assert.ok(bytes.equals(other.rows("journal_files")[0].data));
  assert.equal(other.rows("tradeai_chats")[0].messages[0].text, "hello");
  // an earlier backup without them, and the file store, are restored as before
  await restore(file, new FileDocs(tmp()));
});

test("every collection the server's code opens by name is in the backup", () => {
  const root = path.join(__dirname, "..");
  const { COLLECTIONS } = require("../docs");
  const known = new Set(["docs", "logs", ...COLLECTIONS, ...OWN]);
  /**
   * @type {string[][]}
   */
  /** @type {any[]} */
  const seen = [];
  const walk = (/** @type {fs.PathLike} */ dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", "test", "data"].includes(d.name)) continue;
      const p = path.join(/** @type {any} */ (dir), d.name);
      if (d.isDirectory()) walk(p);
      else if (p.endsWith(".js")) for (const x of fs.readFileSync(p, "utf8").matchAll(/\.collection\("([a-z_]+)"\)/g)) seen.push([x[1], path.relative(root, p)]);
    }
  };
  walk(root);
  assert.ok(seen.length > 4);
  assert.deepEqual(seen.filter(([name]) => !known.has(name) && !name.startsWith("cold_")), []);
});

test("every list the server's code keeps is read at the start and is in the backup: also those named by a constant", () => {
  const root = path.join(__dirname, "..");
  const { COLLECTIONS, COLD } = require("../docs");
  const AGAIN = ["wide_history", "index_history", "deep_history", "new_info"]; // shelves that are downloaded again (docs.js SHELF_INDEX)
  /** @type {string[]} */ const lost = [];
  let found = 0;
  const walk = (/** @type {string} */ dir) => {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", "test", "data"].includes(d.name)) continue;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) walk(p);
      else if (p.endsWith(".js")) {
        const text = fs.readFileSync(p, "utf8");
        for (const x of text.matchAll(/\.(putItems|coldPut)\((?:"([a-z_]+)"|([A-Z][A-Z_]*))\s*,/g)) {
          const name = x[2] || (new RegExp(`\\b${x[3]} = "([^"]+)"`).exec(text) || [])[1];
          if (!name) continue;
          found += 1;
          if (x[1] === "putItems" ? !COLLECTIONS.includes(name) : ![...COLD, ...AGAIN].includes(name)) lost.push(`${name} (${path.relative(root, p)})`);
        }
      }
    }
  };
  walk(root);
  assert.ok(found > 15, `${found} found`);
  assert.deepEqual(lost, []);
});

test("a backup onto a full disk fails instead of hanging, and what a stopped server left half-written is cleared", async () => {
  const dir = tmp();
  const big = { kind: "files", dump: async (/** @type {any} */ emit) => { for (let i = 0; i < 400; i += 1) await emit({ kind: "doc", name: `d${i}`, v: require("node:crypto").randomBytes(60000).toString("base64") }); } };
  const real = fs.createWriteStream;
  fs.createWriteStream = (...a) => {
    const s = real(...a);
    let got = 0;
    const w = s._write.bind(s);
    s._writev = /** @type {any} */ (null);
    s._write = (chunk, enc, cb) => ((got += chunk.length) > 200000 ? cb(Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" })) : w(chunk, enc, cb));
    return s;
  };
  try {
    await assert.rejects(Promise.race([writeBackup(/** @type {any} */ (big), path.join(dir, "x.ndjson.gz")), new Promise((r) => setTimeout(() => r("hung"), 8000).unref())]), /ENOSPC|closed before/);
  } finally {
    fs.createWriteStream = real;
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  const v = new Vault({ docs: new FileDocs(dir), dataDir: dir, log: /** @type {any} */ (quiet) });
  fs.mkdirSync(path.join(dir, "backups"));
  fs.writeFileSync(path.join(dir, "backups", "drishtiai-backup-2026-12-01-160000.ndjson.gz.tmp"), "half");
  const b = /** @type {any} */ (await v.backup());
  assert.deepEqual(fs.readdirSync(path.join(dir, "backups")), [b.file]);
  assert.ok(zlib.gunzipSync(fs.readFileSync(path.join(dir, "backups", b.file))).length > 0);
});

test("the recorder does not take a silent database for an empty morning", async () => {
  const { Recorder } = require("../recorder");
  // @ts-expect-error - there is no MarketRecorder; Recorder is always there, so this side is never taken
  const make = Recorder || require("../recorder").MarketRecorder;
  const r = Object.create(make.prototype);
  Object.assign(r, { docs: { coldGet: async () => { throw away(); } }, day: null, _symbols: () => ["SBIN"], _futures: async () => ({}) });
  await assert.rejects(r._open("2026-12-30"), /closed/);
  assert.equal(r.day, null, "nothing begun: the next tick asks again");
  r.docs.coldGet = async () => null;
  assert.equal((await r._open("2026-12-30")).date, "2026-12-30");
});

test("the day's research that ended without a report starts again; one that wrote its report does not", () => {
  const IST = (/** @type {number} */ hh, /** @type {number} */ mm) => Date.parse("2026-11-13T00:00:00Z") + (hh * 60 + mm - 330) * 60000;
  let now = IST(8, 46);
  let n = 0;
  /**
   * @type {any}
   */
  /** @type {any[]} */
  const kept = [];
  const research = { job: /** @type {any} */ (null), _all: () => kept, start: () => (research.job = ({ id: `j${(n += 1)}`, finishedAt: null, reportId: null })) };
  const auto = new ResearchAuto({ ai: /** @type {any} */ ({ configured: () => false, research: research }), market: /** @type {any} */ ({ mode: () => "kite" }), docs: new FileDocs(tmp()), now: () => now, log: /** @type {any} */ (quiet) });
  assert.ok(auto.tick());
  now += 60000;
  assert.equal(auto.tick(), null, "still going");
  must(research.job).finishedAt = "x"; // it ended with an error
  assert.ok(auto.tick(), "again");
  research.job = null; // the server restarted in the middle of it
  assert.ok(auto.tick(), "and again");
  assert.equal(n, 3);
  must(research.job).finishedAt = "x";
  assert.equal(auto.tick(), null, "three tries, no more");
  now = IST(16, 5);
  assert.ok(auto.tick());
  kept.push({ id: must(research.job).id });
  research.job = null;
  assert.equal(auto.tick(), null, "its report is there");
  assert.equal(n, 4);
});

test("two pieces of work on one record do not take each other's back: the day book's sweep, and the AI calls being scored", async () => {
  const { DayAnalysis } = require("../analysis/service");
  const now = Date.parse("2026-12-30T15:50:00+05:30"); // a Wednesday, after the close
  const a = new DayAnalysis({ docs: new FileDocs(tmp()), source: /** @type {any} */ ({}), now: () => now, log: /** @type {any} */ (quiet) });
  a.refresh = /** @type {any} */ (async () => {});
  a.backfill = /** @type {any} */ (async () => {
    const d = a._doc();
    d.days["2026-12-29"] = { date: "2026-12-29" };
    a._save(d);
  });
  a.labBackfill = /** @type {any} */ (async () => {});
  a.snapshotBackfill = /** @type {any} */ (async () => {});
  a.capture = async () => ({ skipped: "no trades" });
  const both = await Promise.all([a.tick(), a.tick()]);
  assert.equal(both.filter(Boolean).length, 1, "one at a time");
  assert.ok(a._doc().days["2026-12-29"], "the missed day the sweep saved is still there");
  assert.equal(a._doc().auto.done, "2026-12-30");

  const { Ensemble } = require("../ai/ensemble");
  const at = "2026-12-30T05:00:00.000Z";
  const pred = (/** @type {string} */ id) => ({ id, kind: "live", symbol: "SBIN", at, date: "2026-12-30", price: 100, call: "long", votes: { engine: "up" }, names: { engine: "The desk's engine" }, scored: null });
  let state = { day: {}, preds: [pred("p1")], days: /** @type {Record<string, any>} */ ({}), names: {} };
  const e = Object.create(Ensemble.prototype);
  e._state = () => JSON.parse(JSON.stringify(state));
  e._save = (/** @type {any} */ s) => (state = JSON.parse(JSON.stringify(s)));
  const bars = [{ t: "2026-12-30T11:00:00+0530", c: 102 }];
  e.ai = { now: () => now, market: { mode: () => "kite", intradayOn: async () => {
    if (state.preds.length < 2) state.preds.push(pred("p2")); // a call made while the prices were being read
    return bars;
  } } };
  assert.deepEqual(await Promise.all([e.score(), e.score()]), [1, 1], "the same run, not two");
  assert.deepEqual(state.preds.map((p) => [p.id, Boolean(p.scored)]), [["p1", true], ["p2", false]]);
  assert.equal(state.days["2026-12-30"].engine.right, 1);
  assert.equal(await e.score(), 1);
  assert.equal(state.days["2026-12-30"].engine.right, 2);
  assert.equal(state.days["2026-12-30"].final.right, 2);
});

test("a saved day whose trades changed in the journal is built again, once, and keeps its notes, margin and market", async () => {
  const { DayAnalysis } = require("../analysis/service");
  const D = "2026-12-29";
  const at = (/** @type {string} */ hm) => Date.parse(`${D}T${hm}:00+05:30`);
  const trip = (/** @type {string} */ symbol, /** @type {number} */ pnl) => ({ key: symbol, symbol, side: "long", qty: 10, entryAt: at("10:00"), exitAt: at("10:30"), entryAvg: 100, exitAvg: 100 + pnl / 10, pnl, charges: 5, parts: { brokerage: 5 }, net: pnl - 5, holdMin: 30, product: "MIS", intraday: true });
  let trips = [trip("SBIN", 100)];
  let now = at("15:50");
  const source = {
    closedTrips: async () => trips,
    funds: async () => ({ available: { opening: 50000, live: 50095, cash: 50095 }, used: { debits: 0 }, net: 50095 }),
    positions: async () => [],
    market: async () => ({ niftyChangePct: 0.4 }),
    journalDays: () => [{ date: D, trades: trips.length, gross: trips.reduce((a, t) => a + t.pnl, 0), charges: 5 * trips.length, net: trips.reduce((a, t) => a + t.net, 0) }],
  };
  const a = new DayAnalysis({ docs: new FileDocs(tmp()), source: /** @type {any} */ (source), now: () => now, log: /** @type {any} */ (quiet) });
  await a.capture(D, { by: "manual" });
  await a.edit(D, { notes: { text: "kept" } });
  now += 24 * 3600000;
  const before = a.get(D);
  await a.refresh();
  assert.deepEqual(a.get(D).summary, before.summary, "nothing changed: only marked as looked at");
  assert.deepEqual(await a.refresh(), []);
  trips = [trip("SBIN", 100), trip("TCS", -300)]; // a later import had one more trade
  assert.deepEqual(await a.refresh(), [D]);
  const d = a.get(D);
  assert.deepEqual([d.summary.trades, d.summary.net], [2, -210]);
  assert.deepEqual([d.notes.text, d.margin.opening, d.market.niftyChangePct, d.summary.openPositions], ["kept", 50000, 0.4, 0]);
  assert.deepEqual(await a.refresh(), []);
  trips = []; // the journal could not be read: the report is not emptied
  assert.deepEqual(await a.refresh(), []);
  assert.equal(a.get(D).summary.trades, 2);
});

test("31 Dec 2026: a big record given up is not reported for ever, and a refused list item is, until it is taken", async () => {
  const fake = fakeDb();
  const m = await open(fake);
  m.log = /** @type {any} */ ({ log() {}, error() {} });
  fake.down(6);
  await assert.rejects(m.coldPut("ten_inputs", "2026-12-30", { a: 1 }, { most: 3 }));
  assert.equal(m.unsaved(), null, "the caller was told: nothing is waiting");
  fake.down(0);
  const real = fake.db.collection.bind(fake.db);
  let bad = true;
  fake.db.collection = (name) => {
    const c = /** @type {any} a stand-in collection wraps it */ (real(name));
    if (name !== "orders") return c;
    const refuse = (/** @type {string | any[]} */ ids) => {
      if (bad && ids.includes("1")) throw Object.assign(new Error("document refused"), { code: 10334, writeErrors: [{ index: ids.indexOf("1") }] });
    };
    return { ...c, bulkWrite: async (/** @type {any[]} */ ops, /** @type {any} */ o) => (refuse(ops.map((x) => x.replaceOne.filter._id)), c.bulkWrite ? c.bulkWrite(ops, o) : {}), updateOne: async (/** @type {any} */ q, /** @type {any} */ u, /** @type {any} */ o) => (refuse([q._id]), c.updateOne(q, u, o)) };
  };
  m.putItems("orders", [{ id: "1" }, { id: "2" }]);
  await m.flush();
  m.putItems("orders", [{ id: "3" }]);
  await m.flush();
  assert.deepEqual(must(m.unsaved()).names, ["col:orders (refused)"], "another item saved to the list used to clear it");
  bad = false;
  m.putItems("orders", [{ id: "1" }]);
  await m.flush();
  assert.equal(m.unsaved(), null);
});
