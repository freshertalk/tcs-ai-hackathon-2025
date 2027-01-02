"use strict";
// The two buttons, the nightly copy in Google Drive and standby (server/clone/service.js, drive.js, standby.js, 2 January 2027).
// Google is a stand-in that keeps its folders and files in memory. Made-up people and data only; no network, no order.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../clone/format");
const A = require("../clone/apply");
const { CloneService, dayName } = require("../clone/service");
const { folderId } = require("../clone/drive");
const { Standby, standIn } = require("../clone/standby");
const { TradingLease } = require("../trading/lease");
const { Notifier } = require("../notify");
const { AiMaster } = require("../ai/master");
const { FileDocs } = require("../docs");

const quiet = { log() {}, warn() {}, error() {} };
const PASS = "a made-up passphrase";
const ME = "asha@example.com";
const BACKUP = "FOLDER_backup_0001";
const NIGHT = Date.parse("2026-12-31T17:31:00Z"); // 31 December, 11:01 PM in India
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-clones-"));

/** Google's two doors: sign-in and Drive. `g.fail(req)` may answer in its place. */
function fakeGoogle() {
  const g = /** @type {any} */ ({ files: new Map([[BACKUP, { id: BACKUP, name: "Backup", folder: true, parents: ["ROOT"] }]]), ups: new Map(), n: 0, email: ME, refresh: "REFRESH-1", dead: false, limit: 1e12, log: [], fail: null, scope: "https://www.googleapis.com/auth/drive.file" });
  const json = (/** @type {number} */ status, /** @type {unknown} */ body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
  const no = (/** @type {number} */ status, /** @type {string} */ reason) => json(status, { error: { errors: [{ reason }] } });
  g.fetch = async (/** @type {string} */ url, /** @type {any} */ o = {}) => {
    const u = new URL(url);
    const method = o.method || "GET";
    const req = { method, path: u.pathname, q: u.searchParams, headers: o.headers || {}, body: o.body };
    g.log.push(`${method} ${u.pathname}`);
    const early = g.fail && g.fail(req);
    if (early) {
      if (early === "line") throw new TypeError("fetch failed");
      return early === "bad-sum" ? json(200, { id: "x", size: "1", md5Checksum: "0" }) : no(early[0], early[1]);
    }
    if (u.host === "oauth2.googleapis.com") {
      const f = new URLSearchParams(o.body);
      if (u.pathname === "/revoke") return json(200, {});
      if (g.dead || (f.get("grant_type") === "refresh_token" && f.get("refresh_token") !== g.refresh)) return json(400, { error: "invalid_grant" });
      return json(200, { access_token: "ACCESS", expires_in: 3600, scope: g.scope, ...(f.get("code") ? { refresh_token: g.refresh } : {}) });
    }
    assert.equal(req.headers.Authorization, "Bearer ACCESS");
    if (u.pathname === "/drive/v3/about") return json(200, { user: { emailAddress: g.email }, storageQuota: { limit: String(g.limit), usage: "0" } });
    if (u.pathname === "/upload/drive/v3/files") {
      if (method === "POST") {
        g.n += 1;
        const id = `up${g.n}`;
        g.ups.set(id, { ...JSON.parse(o.body), size: Number(req.headers["X-Upload-Content-Length"]), got: Buffer.alloc(0) });
        return json(200, {}, { location: `https://www.googleapis.com/upload/drive/v3/files?upload_id=${id}` });
      }
      const up = g.ups.get(u.searchParams.get("upload_id"));
      if (!up) return no(404, "notFound");
      const m = /bytes (?:(\d+)-\d+|\*)\/(\d+)/.exec(req.headers["Content-Range"]);
      if (m && m[1] !== undefined && Number(m[1]) === up.got.length) up.got = Buffer.concat([up.got, o.body]);
      if (up.got.length < up.size) return new Response(null, { status: 308, headers: up.got.length ? { range: `bytes=0-${up.got.length - 1}` } : {} });
      g.n += 1;
      const f = { id: `FILE_${g.n}_________`, name: up.name, parents: up.parents, data: up.got, size: String(up.size), md5Checksum: crypto.createHash("md5").update(up.got).digest("hex") };
      g.files.set(f.id, f);
      return json(200, { id: f.id, size: f.size, md5Checksum: f.md5Checksum });
    }
    const one = /^\/drive\/v3\/files\/(.+)$/.exec(u.pathname);
    if (one) {
      const f = g.files.get(one[1]);
      if (!f) return no(404, "notFound");
      if (method === "DELETE") return g.files.delete(one[1]), new Response(null, { status: 204 });
      if (method === "PATCH") return Object.assign(f, JSON.parse(o.body)), json(200, {});
      return u.searchParams.get("alt") === "media" ? new Response(f.data) : json(200, { id: f.id, trashed: Boolean(f.trashed), parents: f.parents });
    }
    if (method === "POST") {
      const b = JSON.parse(o.body);
      if (!g.files.has(b.parents[0])) return no(404, "notFound");
      g.n += 1;
      const id = `FOLDER_${g.n}________`;
      g.files.set(id, { id, name: b.name, folder: true, parents: b.parents });
      return json(200, { id });
    }
    const q = String(u.searchParams.get("q"));
    const name = (/name = '([^']+)'/.exec(q) || [])[1];
    const parent = (/'([^']+)' in parents/.exec(q) || [])[1];
    return json(200, { files: [...g.files.values()].filter((f) => !f.trashed && (name ? f.name === name && f.parents.includes(parent) && Boolean(f.folder) === q.includes("mimeType") : /^drishtiai-full-/.test(f.name))).map(({ data, ...f }) => f) });
  };
  g.tree = () => [...g.files.values()].filter((f) => f.id !== BACKUP && !f.trashed).map((f) => `${f.parents[0] === BACKUP ? "" : `${g.files.get(f.parents[0]).name}/`}${f.name}`).sort();
  return g;
}

async function make(/** @type {any} */ o = {}) {
  const dir = o.dir || tmp();
  const g = o.g || fakeGoogle();
  const clock = o.clock || { t: NIGHT };
  const docs = new FileDocs(dir);
  if (!o.dir) {
    docs.write("db.json", { n: 1, big: crypto.randomBytes(400000).toString("hex") });
    docs.putItems("loans", [{ id: "a" }]);
  }
  /** @type {string[]} */ const told = [];
  const s = new CloneService({ docs, dataDir: dir, keys: { settings: Buffer.alloc(32, 1), session: Buffer.alloc(32, 2) }, envFile: path.join(dir, "..", "no-env"), google: () => ({ id: "client", secret: "s" }), now: () => clock.t, log: quiet, fetchImpl: g.fetch, tell: async (x) => void told.push(x), restart: () => true, pause: async (ms) => void (clock.t += ms), ...o.opts });
  return { s, g, clock, docs, dir, told };
}
const connect = async (/** @type {InstanceType<typeof CloneService>} */ s) => {
  s.setDrive({ account: ME, folder: `https://drive.google.com/drive/u/0/folders/${BACKUP}?usp=sharing` });
  return s.connected("code", "https://example.com/api/auth/google/callback");
};

test("a folder's link gives its id, and nothing else passes", () => {
  for (const x of [BACKUP, `https://drive.google.com/drive/folders/${BACKUP}`, `https://drive.google.com/drive/u/2/folders/${BACKUP}?usp=drive_link`, `https://drive.google.com/open?id=${BACKUP}&x=1`]) assert.equal(folderId(x), BACKUP);
  for (const x of ["", "short", "https://example.com/folders/FOLDER_backup_0001", "x' or name = 'y", `${BACKUP}/..`]) assert.equal(folderId(x), "", x);
  assert.equal(dayName("2027-01-02"), "02-01-2027");
});

test("the button: a passphrase first, the newest two are kept, and nothing runs in market hours or beside another job", async () => {
  const { s, clock, dir } = await make();
  assert.throws(() => s.backup(), /passphrase first/);
  await assert.rejects(s.setPass(PASS, "another one entirely"), /not the same/);
  await assert.rejects(s.setPass("short", "short"), /12 characters/);
  await s.setPass(PASS, PASS);
  assert.ok(!fs.readdirSync(path.join(dir, "vault")).some((f) => fs.readFileSync(path.join(dir, "vault", f), "utf8").includes(PASS)), "the passphrase is kept nowhere");
  const first = s.backup();
  assert.throws(() => s.backup(), /still running/);
  const name = await first;
  assert.match(name, /^drishtiai-full-2026-12-31-230100\.dbk$/);
  const r = await s.check(name, PASS);
  assert.equal(r.ok, true, r.problems.join());
  await assert.rejects(s.check(name, "not the passphrase"), /not this backup's passphrase/);
  for (let i = 0; i < 2; i += 1) {
    clock.t += 60000;
    await s.backup();
  }
  assert.deepEqual(s.status().files.map((f) => f.file), ["drishtiai-full-2026-12-31-230300.dbk", "drishtiai-full-2026-12-31-230200.dbk"]);
  const going = s.backup();
  s.cancel();
  await assert.rejects(going, /Cancelled/);
  assert.equal(s.files().length, 2);
  assert.equal(s.pathOf("../../settings.key"), "");
  clock.t = Date.parse("2027-01-04T05:00:00Z"); // Monday 10:30 AM
  assert.throws(() => s.backup(), /until 3:40 PM/);
  clock.t = Date.parse("2027-01-03T05:00:00Z"); // a Sunday
  await s.backup();
  const held = await make({ opts: { busy: () => "The evening learning is running." } });
  await held.s.setPass(PASS, PASS);
  assert.throws(() => held.s.backup(), /evening learning/);
});

test("every night at 11 in India: the day's own folder, one file, checked; a second run the same night does nothing twice; New Year", async () => {
  const { s, g, clock, told } = await make();
  assert.equal(s.due(), "", "without a passphrase nothing is due");
  await s.setPass(PASS, PASS);
  assert.equal(await connect(s), "");
  assert.deepEqual(g.tree(), [], "the test folder is gone again");
  clock.t = NIGHT - 2 * 60000;
  assert.equal(s.due(), "", "10:59 PM");
  clock.t = NIGHT;
  assert.match(s.due(), /31-12-2026/);
  await s.nightly();
  assert.equal(s.due(), "");
  assert.deepEqual(g.tree(), ["31-12-2026", "31-12-2026/drishtiai-full-2026-12-31-230100.dbk"]);
  assert.deepEqual(s.ops(), { ready: true, night: { date: "2026-12-31", ok: true, drive: true }, standby: false });
  // by hand the same day: the same folder
  clock.t += 5 * 60000;
  const again = await s.backup();
  await s.sendNow(again);
  assert.equal(g.tree().filter((/** @type {string} */ x) => x === "31-12-2026").length, 1);
  assert.equal(g.tree().length, 3);
  // the next night was missed and is made up after midnight: its folder keeps its own day
  clock.t = Date.parse("2027-01-01T20:00:00Z"); // 2 January, 1:30 AM in India
  assert.match(s.due(), /01-01-2027/);
  await s.nightly();
  assert.ok(g.tree().includes("01-01-2027/drishtiai-full-2027-01-02-013000.dbk"));
  clock.t = Date.parse("2027-01-02T03:30:00Z"); // 9:00 AM
  assert.equal(s.due(), "");
  assert.deepEqual(told, []);
  // a copy comes back from Drive and opens
  const [newest] = await s.driveList();
  await s.fetchDrive(newest.id);
  assert.equal((await s.check("upload.dbk", PASS)).ok, true);
  // old copies go to the bin only when the owner asked for that
  clock.t = Date.parse("2027-01-20T17:31:00Z");
  await s.nightly();
  assert.equal(g.tree().filter((/** @type {string} */ x) => x.endsWith(".dbk")).length, 4);
  s.setDrive({ keepDays: 7 });
  clock.t += 86400000;
  await s.nightly();
  assert.equal(g.tree().filter((/** @type {string} */ x) => x.endsWith(".dbk")).length, 2);
  assert.ok(!JSON.stringify([s.ops(), s.status()]).includes("REFRESH"));
});

test("what goes wrong at Google: another account, a closed folder, an ended permission, a full Drive, a broken line, a wrong checksum", async () => {
  {
    const { s, g } = await make();
    g.email = "ravi@example.com";
    assert.match(await connect(s), /another Google account/);
    assert.equal(s.status().drive.ok, false);
    g.email = ME;
    g.files.delete(BACKUP);
    assert.match(await connect(s), /may not write into that folder/);
    assert.equal(s.status().drive.refused, true, "only then the wide permission is offered");
    assert.match(s.connectUrl("https://e.com/cb", "st", false), /drive\.file.*trigger_onepick=true/);
    assert.ok(!/drive\.file/.test(s.connectUrl("https://e.com/cb", "st", true)));
  }
  const { s, g, clock, told, dir, docs } = await make();
  await s.setPass(PASS, PASS);
  await connect(s);
  g.dead = true;
  s.drive._t = null;
  await assert.rejects(s.nightly(), /Connect Google Drive again/);
  await assert.rejects(s.nightly(), /Connect Google Drive again/);
  assert.equal(told.length, 1, "told once a night");
  assert.equal(s.files().length, 1, "the local copy is kept and not made again");
  assert.match(s.due(), /31-12-2026/);
  g.dead = false;
  g.limit = 10;
  await assert.rejects(s.nightly(), /full/);
  g.limit = 1e12;
  // the line breaks in the middle again and again; then the server itself stops, and goes on where Google is
  let n = 0;
  const pieces = () => g.log.filter((/** @type {string} */ x) => x === "PUT /upload/drive/v3/files").length;
  g.fail = (/** @type {any} */ r) => (r.method === "PUT" && (n += 1) <= 3 ? "line" : null);
  await s.nightly();
  assert.ok(pieces() >= 4);
  assert.equal(g.tree().length, 2);
  assert.equal(told.length, 1);
  clock.t += 86400000;
  g.fail = (/** @type {any} */ r) => (r.method === "PUT" ? "line" : null);
  await assert.rejects(s.nightly(), /could not be reached/);
  g.fail = null;
  const begun = g.ups.size;
  const next = await make({ dir, g, clock });
  assert.ok(next.s.pathOf(String(next.s._rec().night?.file)));
  await next.s.nightly();
  assert.equal(g.ups.size, begun, "the same upload goes on; no second one");
  assert.equal(g.tree().length, 4);
  // a checksum that is not the file's is never "done"
  clock.t += 86400000;
  g.fail = (/** @type {any} */ r) => (r.method === "PUT" ? "bad-sum" : null);
  await assert.rejects(next.s.nightly(), /checksum/);
  assert.equal(next.s.ops().night?.ok, false);
  g.fail = (/** @type {any} */ r) => (r.path === "/drive/v3/about" ? [403, "accessNotConfigured"] : null);
  await assert.rejects(next.s.nightly(), /API is not switched on/);
  assert.ok(!JSON.stringify(docs.read("vault/full.json")).includes("REFRESH"), "the key is kept locked");
  await next.s.disconnect();
  assert.equal(next.s.drive.key(), "");
  assert.ok(g.log.includes("POST /revoke"));
});

test("one file uploaded in pieces: goes on after a break, refuses a damaged piece and a file of another kind", async () => {
  const from = await make();
  await from.s.setPass(PASS, PASS);
  const bytes = fs.readFileSync(from.s.pathOf(await from.s.backup()));
  const { s } = await make();
  const sha = (/** @type {Buffer} */ b) => crypto.createHash("sha256").update(b).digest("hex");
  assert.deepEqual(s.uploadBegin({ name: "a.dbk", size: bytes.length }), { have: 0 });
  const cut = Math.floor(bytes.length / 2);
  const one = bytes.subarray(0, cut);
  const two = bytes.subarray(cut);
  assert.throws(() => s.uploadPiece(0, sha(two), one), /damaged/);
  assert.equal(s.uploadPiece(0, sha(one), one).have, cut);
  assert.equal(s.uploadPiece(0, sha(one), one).have, cut, "sent twice, kept once");
  assert.deepEqual(s.uploadBegin({ name: "a.dbk", size: bytes.length }), { have: cut }, "the same file goes on");
  assert.equal(s.uploadPiece(cut, sha(two), two).done, true);
  const r = await s.check("upload.dbk", PASS);
  assert.equal(r.summary.records, 0);
  assert.ok(r.summary.files >= 2);
  const junk = crypto.randomBytes(500);
  s.uploadBegin({ name: "b", size: 500 });
  assert.throws(() => s.uploadPiece(0, sha(junk), junk), /not a DrishtiAI/);
  assert.throws(() => s.uploadBegin({ name: "b", size: 1e15 }), /cannot be/);
  assert.equal((await s.check("upload.dbk", PASS)).ok, true, "the one before is still there");
});

test("import and the way back: the word, open trades, the rehearsal leaves nothing, the change-over waits for the restart", async () => {
  const from = await make();
  await from.s.setPass(PASS, PASS);
  const file = from.s.pathOf(await from.s.backup());
  let open = "3 positions are open.";
  let restarts = 0;
  const { s, dir } = await make({ opts: { trades: async () => open, restart: () => (restarts += 1) } });
  new FileDocs(dir).write("db.json", { mine: true });
  fs.mkdirSync(s.dir, { recursive: true });
  fs.copyFileSync(file, path.join(s.dir, "upload.dbk"));
  const t = await s.rehearse("upload.dbk", PASS);
  assert.equal(t.ok, true, JSON.stringify(t.lines));
  assert.deepEqual(fs.readdirSync(path.join(dir, "clone", "new")), []);
  assert.throws(() => s.importFile("upload.dbk", PASS, "import"), /Type IMPORT/);
  await assert.rejects(s.importFile("upload.dbk", PASS, "IMPORT"), /3 positions/);
  assert.equal(restarts, 0);
  open = "";
  const r = await s.importFile("upload.dbk", PASS, "IMPORT");
  assert.equal(r.ok, true);
  assert.equal(restarts, 1);
  assert.equal(new FileDocs(dir).read("db.json").mine, true, "nothing has changed yet");
  const ran = A.atStart(dir, { log: quiet, spawn: /** @type {any} */ (() => ({ status: 1 })) });
  assert.equal(ran, "", "a change-over that cannot begin leaves the data in use");
  assert.match(String(s.status().plan?.failed), /Nothing was changed/);
  A.savePlan(dir, /** @type {any} */ ({ ...A.readPlan(dir), state: "go" }));
  await A.carry({ db: null, dataDir: dir, envFile: path.join(dir, "..", `env${process.pid}`) });
  const now = await make({ dir });
  assert.equal(now.docs.read("db.json").n, 1);
  assert.match(now.s.status().standby, /not live yet/);
  assert.equal(now.s.due(), "", "in standby nothing goes to Drive");
  assert.throws(() => now.s.importFile("upload.dbk", PASS, "IMPORT"), /before the last import/);
  await now.s.goBack();
  assert.equal(A.waiting(A.readPlan(dir)), "back");
});

test("standby: no lease, no message, no paid AI; gone the moment the owner says live; a server never imported into knows nothing of it", async () => {
  const dir = tmp();
  const none = new Standby(dir);
  assert.equal(none.on(), false);
  const plain = new TradingLease({ file: path.join(dir, "a.lease"), log: /** @type {any} */ (quiet), standby: () => none.why() });
  assert.equal(plain.held(), true);
  plain.release();
  standIn(dir, { since: "x", why: "import" });
  const s = new Standby(dir);
  const lease = new TradingLease({ file: path.join(dir, "trading.lease"), log: /** @type {any} */ (quiet), standby: () => s.why() });
  assert.equal(lease.held(), false);
  assert.match(lease.why(), /not live yet/);
  assert.ok(!fs.existsSync(path.join(dir, "trading.lease")), "and it does not take the lease either");
  const docs = new FileDocs(dir);
  let sent = 0;
  const notifier = new Notifier({ docs, secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, fetchImpl: /** @type {any} */ (async () => ((sent += 1), new Response("{}"))), log: /** @type {any} */ (quiet) });
  notifier.parked = () => s.why();
  docs.write("notify.json", { tokenEnc: "t", chatId: "1" });
  assert.equal((await notifier.send("hello", "test")).reason, "standby");
  assert.equal(sent, 0);
  const ai = new AiMaster({ docs, enforce: true });
  ai.parked = () => s.why();
  ai.set(true);
  assert.equal(ai.allows(), false);
  s.live();
  assert.equal(lease.held(), true);
  assert.equal(new Standby(dir).on(), false);
  s.retire(0);
  assert.equal(lease.held(), false);
  assert.match(new Standby(dir).why(), /retired/);
  fs.writeFileSync(path.join(dir, "clone", "standby.json"), "{half");
  assert.equal(new Standby(dir).on(), true, "a mark that cannot be read still holds");
  assert.equal(F.MIN_PASS, 12);
});
