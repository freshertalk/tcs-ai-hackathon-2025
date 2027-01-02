"use strict";
// The record store: files, and MongoDB (against an in-memory stand-in with the driver's
// collection API, so the tests need no database server).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { FileDocs, MongoDocs, openDocs } = require("../docs");
const { Store } = require("../store");
const { TradingService } = require("../trading/service");

/** A tiny MongoDB stand-in: just the calls server/docs.js makes. Writes are slow on purpose. */
function fakeDb() {
  const cols = new Map();
  /**
   * @type {string[]}
   */
  const ops = [];
  const later = (/** @type {undefined} */ v = undefined) => new Promise((r) => setTimeout(() => r(v), 5));
  const col = (/** @type {any} */ name) => {
    if (!cols.has(name)) cols.set(name, []);
    const rows = cols.get(name);
    const match = (/** @type {ArrayLike<any> | { [s: string]: any; }} */ q) => (/** @type {{ [x: string]: any; }} */ r) => Object.entries(q).every(([k, v]) => r[k] === v);
    const cursor = (/** @type {string | any[]} */ list) => {
      const c = {
        /**
         * @param {ArrayLike<any> | { [s: string]: any; }} spec
         */
        sort(spec) {
          // every key in turn, as MongoDB does (ties on "at" are broken by _id)
          const keys = Object.entries(spec);
          list = [...list].sort((a, b) => {
            for (const [k, dir] of keys) if (a[k] !== b[k]) return a[k] < b[k] ? -dir : dir;
            return 0;
          });
          return c;
        },
        /**
         * @param {any} n
         */
        limit(n) {
          list = list.slice(0, n);
          return c;
        },
        toArray: async () => JSON.parse(JSON.stringify(list)),
      };
      return c;
    };
    return {
      find: (q = {}) => cursor(rows.filter(match(q))),
      /**
       * @param {{ _id: any; }} q
       * @param {{ $set: any; }} u
       * @param {{ upsert: any; }} o
       */
      async updateOne(q, u, o) {
        ops.push(`update ${name} ${q._id}`);
        await later();
        const r = rows.find(match(q));
        if (r) Object.assign(r, JSON.parse(JSON.stringify(u.$set)));
        else if (o && o.upsert) rows.push({ ...q, ...JSON.parse(JSON.stringify(u.$set)) });
      },
      /**
       * @param {{ _id: any; }} q
       */
      async deleteOne(q) {
        ops.push(`delete ${name} ${q._id}`);
        await later();
        const i = rows.findIndex(match(q));
        if (i >= 0) rows.splice(i, 1);
      },
      /**
       * @param {any} d
       */
      async insertOne(d) {
        ops.push(`insert ${name}`);
        await later();
        rows.push({ _id: rows.length + 1, ...JSON.parse(JSON.stringify(d)) });
      },
      /**
       * @param {any} ds
       */
      async insertMany(ds) {
        for (const d of ds) rows.push({ _id: rows.length + 1, ...JSON.parse(JSON.stringify(d)) });
      },
      createIndex: async () => "ok",
    };
  };
  return { db: { collection: col }, rows: (/** @type {any} */ name) => cols.get(name) || [], ops };
}
const quiet = { log() {}, error() {} };
const tmp = (/** @type {string} */ p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test("file store: JSON and text records, logs, and a damaged file kept aside", () => {
  const dir = tmp("vpt-docs-f-");
  const d = new FileDocs(dir);
  assert.equal(d.read("ai/coach.json", "none"), "none");
  d.write("ai/coach.json", [{ a: 1 }]);
  d.write("ai/trading-skills.md", "# rules\n");
  assert.deepEqual(d.read("ai/coach.json"), [{ a: 1 }]);
  assert.equal(d.read("ai/trading-skills.md"), "# rules\n");
  d.append("trading/audit", { at: "2026-11-12T05:00:00Z", action: "a" });
  d.append("trading/audit", { at: "2026-11-12T05:01:00Z", action: "b" });
  assert.deepEqual(d.tail("trading/audit", 1).map((x) => x.action), ["b"]);
  assert.ok(fs.existsSync(path.join(dir, "trading", "audit.jsonl")), "the same file as before");
  fs.writeFileSync(path.join(dir, "db.json"), "{ not json");
  assert.equal(d.read("db.json", null), null);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith("db.json.corrupt-")));
});

test("MongoDB store: imports the files once, serves from memory, writes through in order", async () => {
  const dir = tmp("vpt-docs-m-");
  const files = new FileDocs(dir);
  files.write("db.json", { settings: { googleClientId: "x" }, admins: [{ email: "a@b.c" }] });
  files.write("ai/trading-skills.md", "# my rules\n");
  files.append("trading/audit", { at: "2026-11-12T05:00:00Z", action: "switch-on" });
  const fake = fakeDb();

  const m = new MongoDocs(/** @type {any} */ ({ db: fake.db, dir, log: quiet }));
  await m.load();
  assert.equal(m.read("db.json").admins[0].email, "a@b.c", "imported from the file");
  assert.equal(m.read("ai/trading-skills.md"), "# my rules\n");
  assert.equal(m.tail("trading/audit")[0].action, "switch-on");
  assert.equal(fake.rows("docs").length, 2);

  // reads come from memory at once; writes land in order, and flush() waits for them
  m.write("ai/coach.json", [1]);
  m.write("ai/coach.json", [1, 2]);
  m.append("trading/audit", { at: "2026-11-12T06:00:00Z", action: "place" });
  assert.deepEqual(m.read("ai/coach.json"), [1, 2]);
  const v = m.read("ai/coach.json");
  v.push(99);
  assert.deepEqual(m.read("ai/coach.json"), [1, 2], "a caller cannot change the store by editing what it read");
  await m.flush();
  assert.deepEqual(fake.rows("docs").find((/** @type {{ _id: string; }} */ r) => r._id === "ai/coach.json").v, [1, 2]);
  m.remove("ai/trading-skills.md");
  await m.flush();

  // a restart reads it all back from the database — and does not import the files again
  fs.rmSync(dir, { recursive: true, force: true });
  const again = new MongoDocs(/** @type {any} */ ({ db: fake.db, dir: tmp("vpt-docs-m2-"), log: quiet }));
  await again.load();
  assert.deepEqual(again.read("ai/coach.json"), [1, 2]);
  assert.equal(again.read("ai/trading-skills.md", "gone"), "gone");
  assert.deepEqual(again.tail("trading/audit").map((/** @type {{ action: any; }} */ x) => x.action), ["switch-on", "place"]);
});

test("a failed database write is logged, kept in memory, and does not stop later writes", async () => {
  const fake = fakeDb();
  const col = fake.db.collection("docs");
  let fail = true;
  const real = col.updateOne;
  col.updateOne = async (...a) => {
    if (fail) {
      fail = false;
      throw new Error("connection reset");
    }
    return real(...a);
  };
  const db = { collection: (/** @type {string} */ n) => (n === "docs" ? col : fake.db.collection(n)) };
  /**
   * @type {any[]}
   */
  const errors = [];
  const m = new MongoDocs(/** @type {any} */ ({ db, log: { log() {}, error: (/** @type {any} */ e) => errors.push(e) } }));
  await m.load();
  m.write("ai/news.json", { a: 1 });
  m.write("ai/news.json", { a: 2 });
  await m.flush();
  assert.match(errors[0], /connection reset/);
  assert.equal(m.lastError, "", "it was saved after all: nothing to show any more");
  assert.deepEqual(m.read("ai/news.json"), { a: 2 });
  assert.deepEqual(fake.rows("docs").find((/** @type {{ _id: string; }} */ r) => r._id === "ai/news.json").v, { a: 2 });
});

test("the trading switch, limits and audit log live in the database across a restart", async () => {
  const fake = fakeDb();
  const dir = tmp("vpt-docs-t-");
  const market = { ticker: null, kiteState: () => ({ connected: false }), kiteAuth: () => null };
  const m1 = new MongoDocs(/** @type {any} */ ({ db: fake.db, dir, log: quiet }));
  await m1.load();
  const t1 = new TradingService(/** @type {any} */ ({ dir, store: new Store(dir, /** @type {any} */ (m1)), market, docs: m1, log: quiet }));
  t1.setSwitch(true, "me");
  t1.setLimits({ maxQty: 300, maxValue: 90000 }, "me");
  await m1.flush();
  assert.ok(!fs.existsSync(path.join(dir, "db.json")), "nothing written to files");

  const m2 = new MongoDocs(/** @type {any} */ ({ db: fake.db, dir, log: quiet }));
  await m2.load();
  const t2 = new TradingService(/** @type {any} */ ({ dir, store: new Store(dir, /** @type {any} */ (m2)), market, docs: m2, log: quiet }));
  assert.equal(t2.status().enabled, true);
  assert.deepEqual(t2.status().limits, { maxQty: 300, maxValue: 90000 });
  assert.deepEqual(t2.audit().map((a) => a.action), ["limits", "switch-on"]);
});

test("the main record survives a restart whole: the named watchlists, the open list, the sign-outs and anything added later", () => {
  const dir = tmp("vpt-store-");
  const s1 = new Store(dir);
  const lists = [{ id: "main", name: "Main", symbols: ["SBIN", "TCS"] }, { id: "l1", name: "Banks", symbols: ["HDFCBANK"] }];
  s1.update((d) => {
    d.market.watchlist = /** @type {any} */ (["HDFCBANK"]);
    /** @type {any} */ (d.market).lists = /** @type {any} */ (lists);
    /** @type {any} */ (d.market).activeList = /** @type {any} */ ("l1");
    d.signedOut = [{ h: "abc", until: 9e12 }];
    d.somethingNew = { a: 1 };
  });
  const s2 = new Store(dir);
  assert.deepEqual(s2.data.market, { watchlist: ["HDFCBANK"], demo: false, lists, activeList: "l1" });
  assert.deepEqual(s2.data.signedOut, [{ h: "abc", until: 9e12 }]);
  assert.deepEqual(s2.data.somethingNew, { a: 1 });
  // …and the next save does not lose them either
  s2.update((d) => (d.settings.publicUrl = "https://example.com"));
  assert.deepEqual(new Store(dir).data.market.lists, lists);
  assert.deepEqual(new Store(dir).data.signedOut.length, 1);
  // a damaged field still becomes its empty self
  s2.update((d) => {
    d.admins = /** @type {any} */ ("x");
    d.market = /** @type {any} */ ("y");
    d.trading = /** @type {any} */ (5);
  });
  const s3 = new Store(dir);
  assert.deepEqual([s3.data.admins, s3.data.market, "trading" in s3.data], [[], { watchlist: [], demo: false }, false]);
});

test("without MONGO_URI the server keeps using files", async () => {
  const d = await openDocs(/** @type {any} */ ({ env: {}, dir: tmp("vpt-docs-o-"), log: quiet }));
  assert.equal(d.kind, "files");
});

test("big lists are kept one record per item: in a file, and in MongoDB read once at start", async () => {
  const dir = tmp("vpt-items-");
  const f = new FileDocs(dir);
  f.putItems("journal_fills", [{ id: "a", v: 1 }, { id: "b", v: 2 }]);
  f.putItems("journal_fills", [{ id: "a", v: 3 }]);
  assert.deepEqual(f.items("journal_fills").sort((x, y) => (x.id < y.id ? -1 : 1)), [{ id: "a", v: 3 }, { id: "b", v: 2 }]);
  f.removeItems("journal_fills", ["b"]);
  assert.deepEqual(f.items("journal_fills"), [{ id: "a", v: 3 }]);
  const fake = fakeDb();
  const m = new MongoDocs(/** @type {any} */ ({ db: fake.db, log: quiet }));
  await m.load();
  m.putItems("journal_fills", [{ id: "x1", qty: 5 }, { id: "x2", qty: 7 }]);
  assert.equal(m.items("journal_fills").length, 2, "in memory at once");
  await m.flush();
  assert.equal(fake.rows("journal_fills").length, 2, "and one document each in the database");
  const again = new MongoDocs(/** @type {any} */ ({ db: fake.db, log: quiet }));
  await again.load();
  assert.deepEqual(again.items("journal_fills").map((x) => [x.id, x.qty]).sort(), [["x1", 5], ["x2", 7]]);
  m.removeItems("journal_fills", ["x1"]);
  await m.flush();
  assert.equal(m.items("journal_fills").length, 1);
});

test("peek gives the record without a copy: MongoDB's own value, the file store's frozen, a stand-in's read()", async () => {
  const { peek } = require("../docs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-peek-"));
  const m = new MongoDocs(/** @type {any} */ ({ db: fakeDb().db, dir, log: quiet }));
  await m.load();
  m.write("a/b.json", { big: [1, { x: 2 }] });
  assert.equal(m.peek("a/b.json"), m.peek("a/b.json"));
  assert.notEqual(m.read("a/b.json"), m.peek("a/b.json"));
  assert.deepEqual(m.peek("a/b.json"), { big: [1, { x: 2 }] });
  assert.equal(m.peek("none.json", 5), 5);
  const f = new FileDocs(dir);
  f.write("a/b.json", { big: [1, { x: 2 }] });
  const seen = f.peek("a/b.json");
  assert.throws(() => (seen.big[1].x = 3), TypeError, "a caller that changes what it only looks at fails in the tests");
  assert.deepEqual(peek({ read: (n, d) => d }, "z.json", 7), 7);
});

test("the largest records in memory are named, with their size about right, without writing them out", () => {
  const { roughSize } = require("../docs");
  const rows = Array.from({ length: 5000 }, (_, i) => ({ id: `r${i}`, at: "2026-12-30T10:00:00.000Z", price: 1234.5, note: "x".repeat(200), list: [1, 2, 3] }));
  const real = JSON.stringify(rows).length;
  const said = roughSize(rows);
  assert.ok(said > real * 0.8 && said < real * 1.25, `${said} for ${real}`);
  for (const v of [null, undefined, 5, "", [], {}, [[]], { a: null }]) assert.ok(roughSize(v) >= 0);
  const m = new MongoDocs(/** @type {any} */ ({ db: { collection: () => ({}) }, log: quiet }));
  m._items.set("big", new Map(rows.map((r) => [r.id, r])));
  m._items.set("small", new Map([["a", { id: "a" }]]));
  assert.deepEqual(m.sizes().map((x) => [x.name, x.n]), [["big", 5000]]);
});

test("the database server's version is read at the start for Site health; a server that will not tell it starts all the same", async () => {
  for (const [info, said] of /** @type {[() => Promise<any>, string][]} */ ([[async () => ({ version: "7.0.14" }), "7.0.14"], [async () => { throw new Error("not authorized"); }, ""]])) {
    const fake = fakeDb();
    class Client {
      async connect() {}
      db() {
        return Object.assign(Object.create(fake.db), fake.db, { admin: () => ({ serverInfo: info }) });
      }
    }
    const docs = await MongoDocs.open({ uri: "mongodb://x", log: /** @type {any} */ (quiet), MongoClient: Client });
    assert.equal(docs.version, said);
  }
});
