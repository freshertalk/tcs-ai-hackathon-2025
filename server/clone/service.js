"use strict";
// "Backup Database", "Upload Database" and the nightly copy in Google Drive, as /vdesk → Data & backups uses them.
// docs/architecture/87-backup-and-move.md. The file: format.js · what is in it: dump.js · bringing one in: stage.js, apply.js ·
// Google: drive.js · not two live servers: standby.js
//
// One job at a time, in the background; the card asks how far it is. Nothing here runs from 8:55 AM to 3:40 PM on a trading day.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const F = require("./format");
const { dump } = require("./dump");
const S = require("./stage");
const A = require("./apply");
const { Drive, folderId } = require("./drive");
const { Standby } = require("./standby");
const { encrypt, decrypt } = require("../crypto");
const { istDate } = require("../figures");
const { tradingDay } = require("../market/hours");
const { sleep } = require("../heal");

const IST = 5.5 * 3600000;
const REC = "vault/full.json";
const KEEP = 2;
const UPLOAD = "upload.dbk";
const FILE = /^(drishtiai-full-\d{4}-\d{2}-\d{2}-\d{6}|upload)\.dbk$/;
const NIGHT = 23 * 60; // 11:00 PM in India
const MORNING = 8 * 60 + 30; // a night that was missed is made up until then
const MOST = 16 * 2 ** 30;
const say = (/** @type {string} */ message, code = "not_now", status = 409) => Object.assign(new Error(message), { code, status });
const minute = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const stamp = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 19).replace("T", "-").replace(/:/g, "");
/** "2027-01-02" → "02-01-2027", the name of the day's folder. */
const dayName = (/** @type {string} */ d) => d.split("-").reverse().join("-");

class CloneService {
  constructor(/** @type {Opts} */ { docs, dataDir, keys, env = process.env, envFile = "", google = () => ({ id: "", secret: "" }), now = Date.now, log = console, trades = async () => "", busy = () => "", tell = async () => {}, standby = null, fetchImpl, restart, root = path.join(__dirname, "..", ".."), pause = sleep }) {
    this.docs = docs;
    this.dataDir = dataDir;
    this.keys = keys;
    this.env = env;
    this.envFile = envFile;
    this.google = google;
    this.now = now;
    this.log = log;
    this.trades = trades; // "" or what is open at Zerodha
    this.busy = busy; // "" or the heavy job that runs
    this.tell = tell;
    this.root = root;
    this.pause = pause;
    this.standby = standby || new Standby(dataDir);
    this.restart = restart || (() => (process.env.pm_id === undefined ? false : process.kill(process.pid, "SIGTERM")));
    this.dir = path.join(dataDir, "clone", "files");
    this.part = path.join(dataDir, "clone", "upload.part");
    /** @type {Job | null} */ this.job = null;
    this.drive = new Drive({ client: google, key: () => this._driveKey(), fetchImpl, now, pause });
    /** @type {string | null} */ this._commit = null;
    for (const f of this._ls()) if (f.endsWith(".tmp")) fs.rmSync(path.join(this.dir, f), { force: true }); // a backup the last stop cut off
  }
  _ls() {
    try {
      return fs.readdirSync(this.dir);
    } catch (_) {
      return [];
    }
  }
  /** @returns {Rec} */
  _rec() {
    return this.docs.read(REC, null) || {};
  }
  _save(/** @type {(r: Rec) => void} */ fn) {
    const r = structuredClone(this._rec());
    fn(r);
    this.docs.write(REC, r);
  }
  _driveKey() {
    try {
      return decrypt(String(this._rec().drive?.keyEnc || ""), this.keys.settings);
    } catch (_) {
      return "";
    }
  }
  commit() {
    if (this._commit === null) {
      try {
        this._commit = execFileSync("git", ["-C", this.root, "rev-parse", "HEAD"], { timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
      } catch (_) {
        this._commit = "";
      }
    }
    return this._commit;
  }

  /** "" when a whole backup or an import may run now, else why not. */
  hold(/** @type {number} */ now = this.now()) {
    const m = minute(now);
    if (tradingDay(istDate(now)) && m >= 8 * 60 + 55 && m < 15 * 60 + 40) return "This waits until 3:40 PM: from 8:55 AM the server is kept for the market.";
    return "";
  }
  _free() {
    if (this.job && !this.job.ended) throw say(`${this.job.what} is still running.`, "busy");
    const h = this.hold() || this.busy();
    if (h) throw say(h);
  }

  /** Runs one job in the background; `status()` shows how far it is. Resolves when it is over (the card does not wait). */
  _run(/** @type {string} */ what, /** @type {string} */ kind, /** @type {number} */ total, /** @type {(job: Job) => Promise<any>} */ fn) {
    /** @type {Job} */ const job = { what, kind, step: "Starting", at: new Date(this.now()).toISOString(), bytes: 0, total, ended: "", error: "", result: null, stop: new AbortController() };
    this.job = job;
    return Promise.resolve()
      .then(() => fn(job))
      .then(
        (r) => {
          job.result = r;
          return r;
        },
        (err) => {
          const own = err && (err.status || /^(ENOSPC|EDQUOT)$/.test(err.code));
          job.error = job.stop.signal.aborted ? "Cancelled. Nothing was changed." : err.code === "ENOSPC" || err.code === "EDQUOT" ? "The server's disk is full. Nothing was changed." : own ? err.message : "It did not work; the server's log says why. Nothing was changed.";
          if (!own && !job.stop.signal.aborted) this.log.error(`[clone] ${kind}: ${err && err.message}`);
          throw Object.assign(new Error(job.error), { code: err.code || "failed", status: err.status || 500 });
        },
      )
      .finally(() => {
        job.ended = new Date(this.now()).toISOString();
      });
  }
  _stopped(/** @type {Job} */ job) {
    if (job.stop.signal.aborted) throw say("Cancelled.", "cancelled");
  }
  cancel() {
    if (this.job && !this.job.ended) this.job.stop.abort();
  }

  /* ------------------------------------------------------------------------- the passphrase */
  async setPass(/** @type {unknown} */ pass, /** @type {unknown} */ again) {
    if (typeof pass !== "string" || pass !== again) throw say("The two passphrases are not the same.", "passphrase", 400);
    const lock = await F.makeLock(pass);
    this._save((r) => {
      r.lock = lock;
      r.lockAt = new Date(this.now()).toISOString();
    });
  }

  /* ------------------------------------------------------------------------- making one */
  files() {
    return this._ls()
      .filter((f) => FILE.test(f))
      .map((f) => {
        /** @type {Partial<Made>} */ let m = {};
        try {
          m = JSON.parse(fs.readFileSync(path.join(this.dir, `${f}.json`), "utf8"));
        } catch (_) {
          /* an unfinished note: size and date from the file */
        }
        const s = fs.statSync(path.join(this.dir, f));
        return { file: f, at: m.at || s.mtime.toISOString(), bytes: s.size, sha256: m.sha256 || "", md5: m.md5 || "", still: m.still !== false, records: m.records || 0, name: m.name || f, raw: m.raw || 0 };
      })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  pathOf(/** @type {unknown} */ name) {
    const f = String(name || "");
    const p = path.join(this.dir, f);
    return FILE.test(f) && fs.existsSync(p) ? p : "";
  }
  remove(/** @type {string} */ name) {
    const p = this.pathOf(name);
    if (!p) return false;
    if (this.job && !this.job.ended) throw say(`${this.job.what} is still running.`, "busy");
    fs.rmSync(p, { force: true });
    fs.rmSync(`${p}.json`, { force: true });
    return true;
  }

  async _make(/** @type {Job} */ job) {
    const { lock } = this._rec();
    if (!lock) throw say("Set the backup passphrase first.", "no_passphrase");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const before = this.files()[0];
    if (S.freeOf(this.dir) < Math.max(2 ** 30, (before ? before.bytes : 0) * 3)) throw say("There is too little free disk on the server for a backup.", "disk");
    const t = this.now();
    const name = `drishtiai-full-${stamp(t)}.dbk`;
    const file = path.join(this.dir, name);
    const at = new Date(t).toISOString();
    job.step = "Reading and locking everything";
    /** @type {any} */ let end = null;
    // the settings of server/.env, from the file itself: what pm2 sets belongs to this machine
    /** @type {Record<string, string>} */ const env = {};
    require("../env").loadEnv(this.envFile || undefined, env);
    const made = await F.writeFile(
      file,
      lock,
      { at, commit: this.commit() },
      async (put) => {
        end = await dump(put, { docs: this.docs, dataDir: this.dataDir, keys: { settings: this.keys.settings.toString("base64url"), session: this.keys.session.toString("base64url") }, env, about: { at, commit: this.commit(), node: process.version }, log: this.log, tick: (n) => (job.bytes += n), alive: () => this._stopped(job) });
      },
      { signal: job.stop.signal },
    );
    job.step = "Reading the file again";
    if ((await F.sumOf(file)) !== made.sha256) {
      fs.rmSync(file, { force: true });
      throw say("The file on the disk is not what was written. Make it again.", "disk");
    }
    const records = Object.values(end.collections).reduce((/** @type {number} */ a, /** @type {any} */ c) => a + c.n, 0);
    fs.writeFileSync(`${file}.json`, JSON.stringify({ at, sha256: made.sha256, md5: made.md5, still: end.still, records, raw: job.bytes }), { mode: 0o600 });
    for (const old of this.files().filter((f) => f.file !== UPLOAD).slice(KEEP)) {
      fs.rmSync(path.join(this.dir, old.file), { force: true });
      fs.rmSync(path.join(this.dir, `${old.file}.json`), { force: true });
    }
    return name;
  }
  /** The button. Resolves when the file is ready. */
  backup() {
    this._free();
    if (!this._rec().lock) throw say("Set the backup passphrase first.", "no_passphrase");
    const last = this.files().find((f) => f.raw);
    return this._run("The backup", "backup", last ? last.raw : 0, (job) => this._make(job));
  }

  /* ------------------------------------------------------------------------- Google Drive */
  /** The owner's own account and folder, typed on the screen. */
  setDrive(/** @type {{ account?: unknown, folder?: unknown, nightly?: unknown, keepDays?: unknown }} */ b) {
    this._save((r) => {
      if (typeof b.nightly === "boolean") r.nightlyOff = !b.nightly;
      const d = (r.drive = r.drive || {});
      if (b.keepDays !== undefined) d.keepDays = Number.isInteger(b.keepDays) && Number(b.keepDays) >= 7 && Number(b.keepDays) <= 3650 ? Number(b.keepDays) : 0;
      if (b.account !== undefined || b.folder !== undefined) {
        const account = String(b.account || "").trim().toLowerCase();
        const folder = folderId(b.folder);
        if (!/^[^\s@<>"]{1,80}@[^\s@<>"]{3,80}$/.test(account)) throw say("Type the Google account's e-mail address.", "invalid", 400);
        if (!folder) throw say("Paste the link of the Backup folder: open it in Google Drive and copy the address.", "invalid", 400);
        if (account !== d.account || folder !== d.folder) Object.assign(d, { account, folder, ok: false, days: {}, up: null });
      }
    });
  }
  /** Google's page for the owner, and what the answer must carry. */
  connectUrl(/** @type {string} */ redirect, /** @type {string} */ state, /** @type {boolean} */ wide) {
    const d = this._rec().drive || {};
    const c = this.google();
    if (!c.id || !c.secret) throw say("The site's Google sign-in is not set up yet: its client is used for Drive too.", "not_configured");
    if (!d.account || !d.folder) throw say("Type the Google account and the folder's link first.", "invalid", 400);
    return this.drive.authUrl({ redirect, state, account: d.account, folder: d.folder, wide });
  }
  /** Google sent the owner back: the right account, and the folder takes files. "" or what is wrong. */
  async connected(/** @type {string} */ code, /** @type {string} */ redirect) {
    try {
      const got = await this.drive.exchange(code, redirect);
      this._save((r) => Object.assign((r.drive = r.drive || {}), { keyEnc: encrypt(got.key, this.keys.settings), wide: got.wide, ok: false, error: "", at: new Date(this.now()).toISOString() }));
      const d = this._rec().drive || {};
      const who = await this.drive.about();
      if (who.email !== d.account) {
        await this.disconnect();
        throw say("That is another Google account than the one typed here. Nothing was connected.", "account");
      }
      await this.drive.test(String(d.folder));
      this._save((r) => Object.assign(r.drive || {}, { ok: true, error: "", free: who.free }));
      return "";
    } catch (err) {
      const why = err.status ? err.message : "Google Drive could not be connected.";
      if (!err.status) this.log.error(`[clone] drive: ${err.message}`);
      this._save((r) => Object.assign((r.drive = r.drive || {}), { ok: false, error: why, refused: err.code === "drive_folder" }));
      return why;
    }
  }
  async disconnect() {
    await this.drive.revoke();
    this._save((r) => Object.assign(r.drive || {}, { keyEnc: "", ok: false, wide: false, refused: false, error: "", up: null }));
  }

  /** Puts one file into its day's folder. `date`: the day it belongs to. */
  async _send(/** @type {Job} */ job, /** @type {string} */ name, /** @type {string} */ date) {
    const d = this._rec().drive || {};
    if (!d.ok || !d.folder) throw say("Connect Google Drive first.", "drive_again");
    const f = this.files().find((x) => x.file === name);
    if (!f || !f.md5) throw say("That backup is not here any more.", "gone", 404);
    const keep = (/** @type {Partial<DriveRec>} */ x) => this._save((r) => Object.assign(r.drive || {}, x));
    job.step = "Sending it to Google Drive";
    Object.assign(job, { bytes: 0, total: f.bytes });
    const { free } = await this.drive.about();
    if (free !== null && free < f.bytes) throw Object.assign(say("Google Drive is full."), { code: "drive_full" });
    const day = await this.drive.day(d.folder, dayName(date), (d.days || {})[date]);
    const days = Object.fromEntries(Object.entries({ ...(d.days || {}), [date]: day }).sort().slice(-10));
    keep({ free, days });
    const up = d.up && d.up.name === name && d.up.parent === day ? d.up.session : "";
    const id = await this.drive.upload({ file: path.join(this.dir, name), name, parent: day, size: f.bytes, md5: f.md5, session: up, onSession: (session) => keep({ up: { name, parent: day, session } }), onBytes: (n) => (job.bytes = n), stop: () => this._stopped(job) });
    const now = new Date(this.now()).toISOString();
    keep({ up: null, last: { at: now, date, bytes: f.bytes }, sent: [...(d.sent || []).filter((x) => x.id !== id), { id, date, bytes: f.bytes }] });
    await this._thin().catch((err) => this.log.error(`[clone] old copies in Drive: ${err.message}`));
  }
  /** Only when the owner chose a number of days: copies this app made before that go to Drive's bin (Google keeps them there 30 days). */
  async _thin() {
    const d = this._rec().drive || {};
    if (!d.keepDays) return;
    const before = istDate(this.now() - Number(d.keepDays) * 86400000);
    for (const x of (d.sent || []).filter((s) => s.date < before)) {
      await this.drive._ask(`https://www.googleapis.com/drive/v3/files/${x.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: '{"trashed":true}' });
      this._save((r) => Object.assign(r.drive || {}, { sent: ((r.drive && r.drive.sent) || []).filter((s) => s.id !== x.id) }));
    }
  }
  sendNow(/** @type {string} */ name) {
    this._free();
    if (this.standby.on()) throw say(this.standby.why());
    return this._run("The copy to Google Drive", "drive", 0, (job) => this._send(job, name, istDate(this.now())));
  }
  driveList() {
    return this.drive.list();
  }

  /* ------------------------------------------------------------------------- every night at 11 */
  /** The day whose night it is: from 11:00 PM that day, and until 8:30 AM the next, when a missed one is made up. "" otherwise. */
  night(/** @type {number} */ now = this.now()) {
    const m = minute(now);
    return m >= NIGHT ? istDate(now) : m < MORNING ? istDate(now - 86400000) : "";
  }
  /** For the supervisor: why the nightly backup is due, or "". */
  due() {
    const r = this._rec();
    const d = this.night();
    if (!d || !r.lock || r.nightlyOff || this.standby.on()) return "";
    const n = r.night || { date: "" };
    if (n.date === d && n.done) return "";
    if (n.date !== d && r.lockAt && istDate(Date.parse(r.lockAt)) > d) return ""; // the passphrase was set after that night
    return `the night of ${dayName(d)}`;
  }
  async nightly() {
    const date = this.night();
    if (!date || (this.job && !this.job.ended) || this.hold()) throw Object.assign(new Error(this.hold() || "another backup job is running"), { code: "deferred" });
    const note = (/** @type {Partial<Night>} */ x) => this._save((r) => (r.night = { ...(r.night && r.night.date === date ? r.night : { date }), ...x }));
    return this._run("The nightly backup", "night", 0, async (job) => {
      const was = this._rec().night;
      let name = was && was.date === date && was.file && this.pathOf(was.file) ? was.file : "";
      if (!name) {
        name = await this._make(job);
        note({ file: name, at: new Date(this.now()).toISOString() });
      }
      const drive = Boolean(this._rec().drive?.keyEnc);
      if (drive) {
        for (let n = 1; ; n += 1) {
          try {
            await this._send(job, name, date);
            break;
          } catch (err) {
            if (n < 3 && err.code === "drive_line") {
              await this.pause(n * 60000);
              continue;
            }
            throw err;
          }
        }
      }
      note({ done: true, drive, error: "" });
      return { file: name, drive };
    }).catch(async (err) => {
      const told = this._rec().night?.date === date && this._rec().night?.told;
      note({ error: err.message, told: true });
      if (!told) await this.tell(`The nightly backup did not reach Google Drive: ${err.message} The copy on the server is kept. It is tried again until 8:30 AM.`).catch(() => {});
      throw err;
    });
  }

  /* ------------------------------------------------------------------------- bringing one in */
  /** Begins an upload, or goes on with the same file: { have } bytes are here. */
  uploadBegin(/** @type {{ name?: unknown, size?: unknown }} */ b) {
    const size = Number(b.size);
    const name = String(b.name || "").slice(0, 120);
    if (!Number.isInteger(size) || size < 100 || size > MOST) throw say("That file cannot be a DrishtiAI database backup.", "invalid", 400);
    if (this.job && !this.job.ended) throw say(`${this.job.what} is still running.`, "busy");
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (S.freeOf(this.dir) < size * 2) throw say("There is too little free disk on the server for this file.", "disk");
    const note = `${this.part}.json`;
    try {
      const was = JSON.parse(fs.readFileSync(note, "utf8"));
      const have = fs.statSync(this.part).size;
      if (was.name === name && was.size === size && have < size) return { have };
    } catch (_) {
      /* none waiting */
    }
    fs.writeFileSync(this.part, "", { mode: 0o600 });
    fs.writeFileSync(note, JSON.stringify({ name, size }), { mode: 0o600 });
    return { have: 0 };
  }
  /** One piece at its place; a piece that is here already is not written twice. */
  uploadPiece(/** @type {number} */ at, /** @type {string} */ sha, /** @type {Buffer} */ body) {
    /** @type {{ name: string, size: number }} */ let was;
    /** @type {number} */ let have;
    try {
      was = JSON.parse(fs.readFileSync(`${this.part}.json`, "utf8"));
      have = fs.statSync(this.part).size;
    } catch (_) {
      throw say("Choose the file again.", "upload", 400);
    }
    if (!Buffer.isBuffer(body) || !body.length || at !== have || have + body.length > was.size) return { have };
    if (crypto.createHash("sha256").update(body).digest("hex") !== sha) throw say("A piece arrived damaged; it is sent again.", "piece", 400);
    fs.appendFileSync(this.part, body);
    have += body.length;
    if (have === was.size) this._arrived(this.part, was.name);
    return { have, done: have === was.size };
  }
  _arrived(/** @type {string} */ from, /** @type {string} */ name) {
    try {
      const { header } = F.readHeader(from);
      fs.renameSync(from, path.join(this.dir, UPLOAD));
      fs.writeFileSync(path.join(this.dir, `${UPLOAD}.json`), JSON.stringify({ at: header.at, name }), { mode: 0o600 });
    } finally {
      fs.rmSync(from, { force: true });
      fs.rmSync(`${this.part}.json`, { force: true });
    }
  }
  /** The same, from the owner's Drive. */
  fetchDrive(/** @type {string} */ id) {
    this._free();
    if (!/^[\w-]{10,80}$/.test(id)) throw say("Choose one of the files in the list.", "invalid", 400);
    return this._run("The download from Google Drive", "fetch", 0, async (job) => {
      const f = (await this.drive.list()).find((x) => x.id === id);
      if (!f) throw say("That file is not in Google Drive any more.", "gone", 404);
      job.total = f.bytes;
      job.step = "Downloading";
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      await this.drive.download(id, this.part, (n) => {
        job.bytes = n;
      });
      this._arrived(this.part, f.name);
    });
  }

  _here() {
    return { docs: this.docs, dataDir: this.dataDir, root: this.root };
  }
  _file(/** @type {unknown} */ name) {
    const p = this.pathOf(name);
    if (!p) throw say("That backup is not here any more.", "gone", 404);
    return p;
  }
  /** Reads it to its end with the passphrase; changes nothing. */
  check(/** @type {unknown} */ name, /** @type {string} */ pass) {
    const p = this._file(name);
    this._free();
    return this._run("The check", "check", fs.statSync(p).size, async (job) => {
      job.step = "Reading the whole file";
      const r = await S.check(p, pass, this._here(), { onBytes: (n) => this._tick(job, n) });
      return { ...r, file: name };
    });
  }
  _tick(/** @type {Job} */ job, /** @type {number} */ n) {
    job.bytes = n;
  }
  async _tradesOpen() {
    if (this.standby.on()) return; // not the live server: what is open is not looked after from here
    const open = await this.trades();
    if (open) throw say(open, "open_trades");
  }
  _prepare(/** @type {Job} */ job, /** @type {string} */ p, /** @type {string} */ pass) {
    return S.prepare(p, pass, this._here(), { now: this.now(), onBytes: (n) => this._tick(job, n), say: (s) => (job.step = s) });
  }
  /** The whole import beside the present data, compared, and removed again. */
  rehearse(/** @type {unknown} */ name, /** @type {string} */ pass) {
    const p = this._file(name);
    this._free();
    this._noPlan();
    return this._run("The rehearsal", "test", fs.statSync(p).size, async (job) => {
      const r = await this._prepare(job, p, pass);
      if (r.plan) await S.clear(this._here(), r.plan.stamp);
      return { ok: r.ok, lines: r.lines, summary: r.summary, file: name };
    });
  }
  _noPlan() {
    const plan = A.readPlan(this.dataDir);
    if (plan && plan.state === "done") throw say("The data from before the last import is still kept. Go back to it, or remove it, first.", "old_kept");
  }
  /** The import itself. The change-over is done while the server starts again. */
  importFile(/** @type {unknown} */ name, /** @type {string} */ pass, /** @type {unknown} */ word) {
    if (word !== "IMPORT") throw say("Type IMPORT to go on.", "word", 400);
    const p = this._file(name);
    this._free();
    this._noPlan();
    return this._run("The import", "import", fs.statSync(p).size, async (job) => {
      await this._tradesOpen();
      const r = await this._prepare(job, p, pass);
      if (!r.plan) return { ok: false, lines: r.lines };
      if (this.hold() || job.stop.signal.aborted) {
        await S.clear(this._here(), r.plan.stamp);
        this._stopped(job);
        throw say(this.hold());
      }
      await this._tradesOpen().catch(async (err) => {
        await S.clear(this._here(), /** @type {{ stamp: string }} */ (r.plan).stamp);
        throw err;
      });
      A.savePlan(this.dataDir, { ...r.plan, state: "go" });
      job.step = "Changing over: the server starts again";
      return { ok: true, lines: r.lines, restarts: Boolean(this.restart()) };
    });
  }
  /** Back to the data from before the import. */
  async goBack() {
    this._free();
    await this._tradesOpen();
    const plan = A.readPlan(this.dataDir);
    if (!plan || plan.state !== "done") throw say("There is no data from before an import here.", "gone", 404);
    A.savePlan(this.dataDir, { ...plan, state: "back" });
    return { restarts: Boolean(this.restart()) };
  }
  async forget() {
    this._free();
    await A.forget({ db: this.docs.kind === "mongodb" ? this.docs.db : null, dataDir: this.dataDir });
  }

  /* ------------------------------------------------------------------------- what the card shows */
  status() {
    const r = this._rec();
    const d = r.drive || {};
    const plan = A.readPlan(this.dataDir);
    const j = this.job;
    const sent = d.sent || [];
    return {
      hold: this.hold(),
      pass: r.lockAt || "",
      files: this.files().map(({ raw, md5, ...f }) => ({ ...f, href: `/api/admin/vault/backups/${f.file}`, sent: sent.some((s) => d.last && s.date === istDate(Date.parse(f.at)) && s.bytes === f.bytes) })),
      job: j ? { what: j.what, kind: j.kind, step: j.step, at: j.at, ended: j.ended, error: j.error, done: j.total ? Math.min(99, Math.round((100 * j.bytes) / j.total)) : null, bytes: j.bytes, result: j.result } : null,
      night: { on: !r.nightlyOff, ...(r.night || {}) },
      drive: { account: d.account || "", folder: d.folder || "", ok: Boolean(d.ok), wide: Boolean(d.wide), refused: Boolean(d.refused), error: d.error || "", free: d.free ?? null, last: d.last || null, keepDays: d.keepDays || 0, used: sent.reduce((a, s) => a + s.bytes, 0), copies: sent.length },
      plan: plan && ["done", "undone", "kept", "ready"].includes(plan.state) ? { state: plan.state, made: plan.made, at: plan.doneAt || plan.at, lines: plan.lines, failed: plan.failed || "" } : null,
      standby: this.standby.why(),
      words: require("./words"),
    };
  }
  /** For the public report: how last night went, and nothing else. */
  ops() {
    const r = this._rec();
    const n = r.night;
    return { ready: Boolean(r.lock), night: n ? { date: n.date, ok: Boolean(n.done), drive: Boolean(n.done && n.drive) } : null, standby: this.standby.on() };
  }
}

module.exports = { CloneService, dayName };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ what: string, kind: string, step: string, at: string, bytes: number, total: number, ended: string, error: string, result: any, stop: AbortController }} Job */
/** @typedef {{ account?: string, folder?: string, keyEnc?: string, wide?: boolean, ok?: boolean, refused?: boolean, error?: string, at?: string, free?: number | null, keepDays?: number, days?: Record<string, string>, up?: { name: string, parent: string, session: string } | null, last?: { at: string, date: string, bytes: number }, sent?: { id: string, date: string, bytes: number }[] }} DriveRec */
/** @typedef {{ date: string, file?: string, at?: string, done?: boolean, drive?: boolean, error?: string, told?: boolean }} Night */
/** @typedef {{ lock?: F.Lock, lockAt?: string, nightlyOff?: boolean, drive?: DriveRec, night?: Night }} Rec */
/** @typedef {{ at: string, sha256: string, md5: string, still: boolean, records: number, name: string, raw: number }} Made */
/** @typedef {{ docs: any, dataDir: string, keys: { settings: Buffer, session: Buffer }, env?: NodeJS.ProcessEnv, envFile?: string, google?: () => { id: string, secret: string }, now?: () => number, log?: Pick<Console, "log" | "warn" | "error">, trades?: () => Promise<string>, busy?: () => string, tell?: (text: string) => Promise<unknown>, standby?: InstanceType<typeof import("./standby").Standby> | null, fetchImpl?: typeof fetch, restart?: () => unknown, root?: string, pause?: (ms: number) => Promise<unknown> }} Opts */
