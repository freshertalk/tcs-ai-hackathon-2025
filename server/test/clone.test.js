"use strict";
// The whole backup (server/clone/, 2 January 2027): one locked file that makes the same server again.
// The MongoDB half runs on a real one: MONGO_TEST_URI (GitHub's checks start one). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MongoClient, BSON } = require("mongodb");
const F = require("../clone/format");
const D = require("../clone/dump");
const S = require("../clone/stage");
const A = require("../clone/apply");
const { Standby } = require("../clone/standby");
const { FileDocs, MongoDocs } = require("../docs");
const { encrypt } = require("../crypto");

const URI = process.env.MONGO_TEST_URI || "";
const PASS = "a made-up passphrase";
const KEY = Buffer.alloc(32, 7);
const KEYS = { settings: KEY.toString("base64url"), session: Buffer.alloc(32, 8).toString("base64url") };
const quiet = { log() {}, warn() {}, error() {} };
const root = path.join(__dirname, "..", "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-clone-"));
/** @type {F.Lock} */ let lock;
test.before(async () => {
  lock = await F.makeLock(PASS);
});
const code = (/** @type {string} */ c) => (/** @type {any} */ e) => e.code === c;

const put = (/** @type {string} */ dir, /** @type {string} */ p, /** @type {string | Buffer} */ v) => {
  fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
  fs.writeFileSync(path.join(dir, p), v);
};
/** A data folder with something of every kind. */
function folder() {
  const dir = tmp();
  put(dir, "media/kundali-000000000001.pdf", Buffer.from(Array.from({ length: 3 << 20 }, (_, i) => (i * 7) % 251)));
  put(dir, "media/empty.txt", "");
  put(dir, "retired/old/settings.json", '{"नाम":"आशा 🙂"}');
  put(dir, "ops-report.json", "{}");
  put(dir, "market/candles/A.json", "[1]");
  put(dir, "backups/x.ndjson.gz", "no");
  put(dir, "clone/old.dbk", "no");
  put(dir, "trading.lease", "no");
  put(dir, "settings.key", "no");
  put(dir, "last-crash.json", "no");
  return dir;
}
const make = async (/** @type {string} */ file, /** @type {any} */ src) => {
  /** @type {any} */ let end = null;
  const r = await F.writeFile(file, lock, { at: "2027-01-02T17:30:00.000Z" }, async (p) => {
    end = await D.dump(p, { keys: KEYS, env: { SMTP_PASS: 'a "b" $c', MONGO_URI: "mongodb://old", PORT: "1" }, about: { at: "2027-01-02T17:30:00.000Z" }, log: quiet, ...src });
  });
  return { ...r, end };
};

test("a file opens with its passphrase alone, and no other way; any change, cut or swap is refused", async () => {
  const dir = tmp();
  const file = path.join(dir, "a.dbk");
  const big = require("node:crypto").randomBytes(5 << 20);
  const r = await F.writeFile(file, lock, { at: "x" }, async (p) => {
    for (let i = 0; i < 3000; i += 1) await p("D", { c: i }, Buffer.from(`row ${i}`));
    await p("F", { path: "a" }, big);
    await p("Z", { ok: true });
  });
  assert.equal(r.bytes, fs.statSync(file).size);
  assert.equal(await F.sumOf(file), r.sha256);
  const read = async (/** @type {string} */ f, pass = PASS) => {
    /** @type {any[]} */ const out = [];
    for await (const x of F.readFrames(f, pass)) out.push([x.letter, x.what, Buffer.from(x.body)]);
    return out;
  };
  const all = await read(file);
  assert.equal(all.length, 3002);
  assert.equal(all[17][2].toString(), "row 17");
  assert.ok(all[3000][2].equals(big));
  assert.deepEqual(all[3001][1], { ok: true });
  const good = fs.readFileSync(file);
  assert.ok(!good.includes(PASS) && !good.includes("row 17"), "nothing readable in it");
  await assert.rejects(read(file, "not the passphrase"), code("passphrase"));
  await assert.rejects(F.makeLock("short"), code("short"));
  const bad = path.join(dir, "b.dbk");
  const start = F.readHeader(file).start;
  const len = 20 + (1 << 20);
  const changed = (/** @type {number} */ at) => {
    const b = Buffer.from(good);
    b[at] ^= 1;
    return b;
  };
  for (const [what, bytes, want] of /** @type {[string, Buffer, RegExp][]} */ ([
    ["one bit in the middle", changed(start + 400000), /damaged/],
    ["one bit of the header", changed(good.indexOf('"at"') + 6), /damaged/],
    ["the end missing", good.subarray(0, good.length - 50), /cut|damaged/],
    ["whole blocks missing at the end", good.subarray(0, start + 2 * len), /cut/],
    ["two blocks swapped", Buffer.concat([good.subarray(0, start), good.subarray(start + len, start + 2 * len), good.subarray(start, start + len), good.subarray(start + 2 * len)]), /damaged/],
    ["something after the end", Buffer.concat([good, Buffer.alloc(40)]), /damaged/],
    ["another file", Buffer.from("PK hello, a file of another kind altogether"), /kind/],
    ["a newer format", Buffer.concat([good.subarray(0, 20), Buffer.from(good.subarray(20, start).toString("latin1").replace('"format":2', '"format":3'), "latin1"), good.subarray(start)]), /newer/],
  ])) {
    fs.writeFileSync(bad, bytes);
    await assert.rejects(read(bad), (/** @type {any} */ e) => want.test(e.code), what);
  }
  await assert.rejects(async () => { for await (const _ of F.readFrames(file, PASS, { maxBytes: 1 << 20 })); }, code("big"));
  // a failed or cancelled one leaves nothing behind
  await assert.rejects(F.writeFile(bad + "2", lock, {}, async (p) => { await p("M", 1); throw new Error("stop"); }), /stop/);
  const stop = new AbortController();
  await assert.rejects(F.writeFile(bad + "3", lock, {}, async (p) => { stop.abort(); for (let i = 0; i < 50; i += 1) await p("F", {}, big); }, { signal: stop.signal }));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a.dbk", "b.dbk"]);
});

test("paths that would leave the folder are refused", () => {
  for (const p of ["../x", "/etc/x", "a/../../b", "a//b", "a\\b", "", "C:x", "a/./b", `a${"\0"}`]) assert.equal(S.safePath(p), false, p);
  for (const p of ["a.json", "market/candles/M&M.json", "media/नाम.pdf"]) assert.equal(S.safePath(p), true, p);
});

test("a server that keeps files: backed up, imported over another one, and taken back", async () => {
  const from = folder();
  const docs = new FileDocs(from);
  docs.write("db.json", { settings: { secretEnc: encrypt("kite secret", KEY) }, n: 5 });
  docs.putItems("loans", [{ id: "a", name: "Asha" }]);
  await docs.coldPut("loan_docs", "d1", { z: "x" });
  const file = path.join(tmp(), "f.dbk");
  const { end } = await make(file, { docs, dataDir: from });
  assert.equal(end.store, "files");
  assert.ok(end.left.some((/** @type {any} */ x) => /1 downloaded market files/.test(x.what)));

  const to = tmp();
  const was = new FileDocs(to);
  was.write("db.json", { n: 1 });
  was.write("only/here.json", { gone: true });
  put(to, "backups/mine.gz", "mine");
  const env = path.join(tmp(), ".env");
  fs.writeFileSync(env, "PORT=5100\nSETTINGS_KEY=mine\n# a note\nSMTP_PASS=old\n");
  const here = { docs: was, dataDir: to, root };
  const c = await S.check(file, PASS, here);
  assert.equal(c.ok, true, c.problems.join());
  assert.equal(c.summary.files, end.files.n);
  assert.deepEqual(c.summary.settings, ["SMTP_PASS"], "MONGO_URI and PORT belong to the server they are on");
  const p = await S.prepare(file, PASS, here);
  assert.ok(p.ok && p.plan, JSON.stringify(p.lines));
  assert.match(p.lines.map((l) => l.text).join(), /1 found, every one readable/);
  assert.equal(new FileDocs(to).read("db.json").n, 1, "what is in use is untouched");
  A.savePlan(to, p.plan);
  assert.equal(A.waiting(A.readPlan(to)), "", "ready is not go");
  A.savePlan(to, { ...p.plan, state: "go" });
  await A.carry({ db: null, dataDir: to, envFile: env });
  const now = new FileDocs(to);
  assert.equal(now.read("db.json").n, 5);
  assert.equal(now.read("only/here.json", null), null, "a clone, not a mixture");
  assert.equal(now.items("loans")[0].name, "Asha");
  assert.equal((await now.coldGet("loan_docs", "d1")).z, "x");
  assert.ok(fs.readFileSync(path.join(to, "media/kundali-000000000001.pdf")).equals(fs.readFileSync(path.join(from, "media/kundali-000000000001.pdf"))));
  assert.equal(fs.readFileSync(path.join(to, "settings.key"), "utf8"), KEYS.settings);
  assert.equal(fs.readFileSync(path.join(to, "backups/mine.gz"), "utf8"), "mine", "this server's own backups stay");
  /** @type {Record<string, string | undefined>} */ const got = {};
  require("../env").loadEnv(env, got);
  assert.deepEqual(got, { PORT: "5100", SMTP_PASS: 'a "b" $c' });
  assert.match(new Standby(to).why(), /not live yet/);
  // and back
  A.savePlan(to, /** @type {any} */ ({ ...A.readPlan(to), state: "back" }));
  await A.carry({ db: null, dataDir: to, envFile: env });
  assert.equal(new FileDocs(to).read("db.json").n, 1);
  assert.deepEqual(new FileDocs(to).read("only/here.json"), { gone: true });
  assert.match(fs.readFileSync(env, "utf8"), /SETTINGS_KEY=mine/);
  await A.forget({ db: null, dataDir: to });
  assert.ok(!fs.existsSync(path.join(to, "clone", "old", p.plan.stamp)));
});

test("from the terminal: looks, refuses, asks for IMPORT, and never in market hours", async () => {
  const { run, marketHours } = require("../clone/cli");
  const ist = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
  const sunday = ist("2027-01-03T11:00:00");
  for (const [at, yes] of /** @type {[string, boolean][]} */ ([["2027-01-04T08:54:00", false], ["2027-01-04T08:55:00", true], ["2027-01-04T15:39:00", true], ["2027-01-04T15:40:00", false], ["2027-01-03T11:00:00", false]])) assert.equal(marketHours(ist(at)), yes, at);
  const from = folder();
  const file = path.join(tmp(), "a.dbk");
  await make(file, { docs: new FileDocs(from), dataDir: from });
  const to = tmp();
  put(to, "ops-report.json", '{"here":1}');
  const here = { docs: new FileDocs(to), dataDir: to, root };
  /** @type {string[]} */ let said = [];
  const go = (/** @type {string[]} */ answers, /** @type {any} */ o = {}) => {
    said = [];
    return run({ file, checkOnly: false, here, now: sunday, ask: async () => answers.shift() || "", say: (s) => void said.push(s), ...o });
  };
  assert.equal(await go([], { file: "/nowhere.dbk" }), 1);
  assert.equal(await go([], { now: ist("2027-01-04T10:00:00") }), 1, "not while the market is open");
  await assert.rejects(go(["wrong"]), code("passphrase"));
  assert.equal(await go([PASS], { checkOnly: true, now: ist("2027-01-04T10:00:00") }), 0, "a look is allowed at any time");
  assert.equal(await go([PASS, "import"]), 1);
  assert.equal(A.readPlan(to), null, "nothing waits for the restart");
  assert.equal(await go([PASS, "IMPORT"]), 3);
  assert.ok(said.filter((s) => s.startsWith("  ✓")).length >= 3);
  assert.ok(!said.join(" ").includes(PASS));
  assert.equal(/** @type {any} */ (A.readPlan(to)).state, "go");
  assert.equal(fs.readFileSync(path.join(to, "ops-report.json"), "utf8"), '{"here":1}', "the change-over itself waits");
  assert.equal(await go([PASS, "IMPORT"]), 1, "not a second one on top");
});

test("the change-over stops anywhere and is finished at the next start", async () => {
  const from = folder();
  new FileDocs(from).write("db.json", { n: 5 });
  const file = path.join(tmp(), "f.dbk");
  await make(file, { docs: new FileDocs(from), dataDir: from });
  const real = fs.renameSync;
  for (let stop = 1; stop < 40; stop += 1) {
    const to = tmp();
    new FileDocs(to).write("db.json", { n: 1 });
    put(to, "media/mine.txt", "mine");
    const env = path.join(to, "..", `env-${stop}-${process.pid}`);
    const p = await S.prepare(file, PASS, { docs: new FileDocs(to), dataDir: to, root });
    A.savePlan(to, /** @type {any} */ ({ ...p.plan, state: "go" }));
    let n = 0;
    let stopped = false;
    fs.renameSync = (...a) => {
      n += 1;
      if (n === stop) {
        stopped = true;
        throw new Error("power cut");
      }
      return real(...a);
    };
    try {
      await A.carry({ db: null, dataDir: to, envFile: env });
    } catch (e) {
      assert.match(/** @type {Error} */ (e).message, /power cut/);
    } finally {
      fs.renameSync = real;
    }
    if (stopped) await A.carry({ db: null, dataDir: to, envFile: env });
    assert.equal(new FileDocs(to).read("db.json").n, 5, `stopped at ${stop}`);
    assert.deepEqual(fs.readdirSync(path.join(to, "media")).sort(), ["empty.txt", "kundali-000000000001.pdf"]);
    assert.match(fs.readFileSync(env, "utf8"), /SMTP_PASS/);
    assert.ok(new Standby(to).on());
    fs.rmSync(to, { recursive: true, force: true });
    fs.rmSync(env, { force: true });
    if (!stopped) return assert.ok(stop > 5);
  }
  assert.fail("it never finished");
});

test("the real thing on MongoDB: every kind of value, a collection nobody listed, changes while it runs, over a server with other data, and back", { skip: URI ? false : "no MONGO_TEST_URI" }, async () => {
  const client = new MongoClient(URI);
  await client.connect();
  const a = client.db(`clone_a_${process.pid}`);
  const b = client.db(`clone_b_${process.pid}`);
  try {
    const docs = new MongoDocs({ db: /** @type {any} */ (a), client: null, log: /** @type {any} */ (quiet) });
    await docs.load();
    docs.write("db.json", { settings: { k: encrypt("s", KEY) }, big: "x".repeat(3 << 20) });
    docs.write("ai/trading-skills.md", "# नियम 🙂");
    for (let i = 0; i < 2500; i += 1) docs.append("trading/audit", { at: new Date(1e12 + i).toISOString(), i });
    docs.putItems("loans", [{ id: "x", 7: "a number for a name", list: [], none: null }]);
    await docs.coldPut("market_tape", "2027-01-01", { z: "y".repeat(1 << 20) });
    await docs.coldPut("wide_history", "ABC", { z: "shelf" });
    await docs.flush();
    await a.collection("never_listed").insertMany([
      { _id: /** @type {any} */ (new BSON.ObjectId()), when: new Date(5), l: BSON.Long.fromString("9007199254740993"), d: new BSON.Decimal128("1.10"), f: new BSON.Double(3), i: new BSON.Int32(3), b: Buffer.from([0, 255]), r: /a/i, t: new BSON.Timestamp({ t: 1, i: 2 }) },
      { _id: /** @type {any} */ (42), s: "" },
      { _id: /** @type {any} */ ({ a: 1, b: "two" }) },
      { _id: /** @type {any} */ ("huge"), v: "h".repeat(15 << 20) },
    ]);
    await a.collection("never_listed").createIndex({ when: -1, s: 1 }, { name: "mine", sparse: true });
    await a.createCollection("empty_one");
    const from = folder();
    const file = path.join(tmp(), "m.dbk");
    let once = false;
    const { end } = await make(file, {
      docs,
      dataDir: from,
      tick: () => {
        if (once) return;
        once = true;
        setTimeout(() => {
          docs.write("db.json", { settings: { k: encrypt("s2", KEY) }, later: true });
          docs.putItems("loans", [{ id: "y" }]);
          docs.removeItems("loans", ["x"]);
          docs.append("trading/audit", { at: new Date().toISOString(), i: 2500 });
        }, 1).unref();
      },
    });
    await docs.flush();
    assert.equal(end.still, true);
    assert.equal(end.collections.never_listed.n, 4);
    assert.equal(end.collections.empty_one.n, 0);

    const other = new MongoDocs({ db: /** @type {any} */ (b), client: null, log: /** @type {any} */ (quiet) });
    await other.load();
    other.write("db.json", { mine: true });
    other.putItems("expenses", [{ id: "mine" }]);
    other.append("trading/audit", { at: new Date().toISOString(), mine: true });
    await other.flush();
    const before = await D.countAll(b, (await D.collectionsOf(b)).list.map((/** @type {any} */ c) => ({ name: c.name, as: c.name })));
    const to = tmp();
    const env = path.join(to, ".env-here");
    const here = { docs: other, dataDir: to, root };
    const p = await S.prepare(file, PASS, here);
    assert.ok(p.ok && p.plan, JSON.stringify(p.lines));
    assert.equal(other.read("db.json").mine, true);
    A.savePlan(to, { ...p.plan, state: "go" });
    // the database goes away in the middle of the change-over
    let left = 7;
    const shaky = new Proxy(b, {
      get(t, k) {
        if (k !== "collection") return typeof (/** @type {any} */ (t)[k]) === "function" ? /** @type {any} */ (t)[k].bind(t) : /** @type {any} */ (t)[k];
        return (/** @type {string} */ n) => ({
          rename: async (/** @type {string} */ m) => {
            left -= 1;
            if (left === 0) throw new Error("gone");
            return t.collection(n).rename(m);
          },
        });
      },
    });
    await assert.rejects(A.carry({ db: shaky, dataDir: to, envFile: env }), /gone/);
    await A.carry({ db: b, dataDir: to, envFile: env });
    const now = await D.countAll(b, (await D.collectionsOf(b)).list.map((/** @type {any} */ c) => ({ name: c.name, as: c.name })));
    assert.deepEqual(now, end.collections, "the same collections with the same bytes, and nothing else");
    assert.equal((await b.collection("never_listed").indexes()).find((x) => x.name === "mine")?.sparse, true);
    const clone = new MongoDocs({ db: /** @type {any} */ (b), client: null, log: /** @type {any} */ (quiet) });
    await clone.load();
    assert.equal(clone.read("db.json").later, true, "what was saved while it ran is in it");
    assert.deepEqual(clone.items("loans").map((x) => x.id), ["y"]);
    assert.deepEqual(clone.tail("trading/audit", 3).map((/** @type {any} */ x) => x.i), [2498, 2499, 2500]);
    assert.equal((await clone.coldGet("wide_history", "ABC")).z, "shelf");
    // back to what was there
    A.savePlan(to, /** @type {any} */ ({ ...A.readPlan(to), state: "back" }));
    await A.carry({ db: b, dataDir: to, envFile: env });
    assert.deepEqual(await D.countAll(b, (await D.collectionsOf(b)).list.map((/** @type {any} */ c) => ({ name: c.name, as: c.name }))), before);
    await A.forget({ db: b, dataDir: to });
    assert.ok(!(await b.listCollections().toArray()).some((c) => c.name.startsWith("zz_")));
    // a files server is told so, and nothing is made
    await assert.rejects(S.prepare(file, PASS, { docs: new FileDocs(tmp()), dataDir: tmp(), root }), /MongoDB/);
  } finally {
    await a.dropDatabase();
    await b.dropDatabase();
    await client.close();
  }
});

test("saves wait while a backup takes its last look, never longer than it was told, and a stop does not wait", { skip: URI ? false : "no MONGO_TEST_URI" }, async () => {
  const client = new MongoClient(URI);
  await client.connect();
  const db = client.db(`clone_h_${process.pid}`);
  try {
    const docs = new MongoDocs({ db: /** @type {any} */ (db), client: null, log: /** @type {any} */ (quiet) });
    await docs.load();
    const h = await docs.hold(5000);
    assert.equal(h.still, true);
    docs.write("a.json", { n: 1 });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(await db.collection("docs").countDocuments(), 0);
    assert.equal(docs.read("a.json").n, 1, "memory has it at once");
    assert.equal(h.letGo(), true);
    await docs.flush();
    assert.equal(await db.collection("docs").countDocuments(), 1);
    const short = await docs.hold(30);
    docs.write("a.json", { n: 2 });
    await docs.flush();
    assert.equal(short.letGo(), false, "it had let go by itself");
    await docs.hold(60000);
    docs.write("a.json", { n: 3 });
    const t = Date.now();
    await docs.close();
    assert.ok(Date.now() - t < 2000);
    assert.equal(/** @type {any} */ (await db.collection("docs").findOne({})).v.n, 3);
  } finally {
    await db.dropDatabase();
    await client.close();
  }
});
