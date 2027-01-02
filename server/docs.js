"use strict";
// Where the server keeps its records: settings and admins, the watchlist, the trading switch
// and audit log, the AI's journal, skills file and reports.
//
// Two interchangeable stores, with the same small, synchronous API:
//   read(name, fallback)   the stored value (JSON, or text for *.md), or the fallback
//   peek(name, fallback)   the same to look at only: MongoDocs gives its own value, not a copy, so it must NOT be changed
//                          (30 Dec 2026: a copy of every stock's odds was made to read one). FileDocs gives it frozen.
//   write(name, value)     store a value (replaces it)
//   append(name, entry)    add an entry to a log;  tail(name, n) → the last n, newest last
//   flush()                resolves once every write has reached its store
//   items(name) / putItems(name, list) / removeItems(name, ids)
//                          big lists kept ONE RECORD PER ITEM (each item has an "id"): the trade
//                          journal's fills. A single MongoDB record cannot exceed 16 MB, and years of
//                          trades would. Items are read once at start and served from memory too.
//   coldPut(name, id, value) / coldGet(name, id) / coldList(name) / coldRemove(name, ids)   (all return promises)
//                          BIG records that are NOT kept in memory: the market recorder's sessions (about a megabyte a
//                          day, for ever). They are read one at a time when something needs one; coldList gives their
//                          ids, dates and sizes without their bodies.
//   dump(emit)             every record this store holds, one entry at a time, for a backup (server/vault.js):
//                          { kind: "doc" | "log" | "item" | "cold", name, id?, v }
//
// FileDocs keeps each record as a file under server/data/ (the default, and what tests use).
// MongoDocs keeps them in MongoDB: everything is read once at start-up, served from memory,
// and every change is written through to the database straight away (one record at a time,
// in order). The server runs as ONE process, so memory and the database never disagree.
//
// Caches that can be downloaded again — candles, the instrument list, the screener's data,
// exchange holidays — stay as files either way. So do the two encryption keys: a key kept
// next to the secrets it protects would protect nothing.

const fs = require("fs");
const path = require("path");
const { sleep } = require("./heal");

/** The records that live here, by name (a path under server/data/ for the file store). */
const RECORDS = ["db.json", "market/shots.json", "market/sniper.json", "market/setup-factory.json", "market/setup-tail.json", "market/day-rank.json", "market/gift-anchor.json", "market/deep-history.json", "trading/slippage.json", "trading/real-feedback.json", "ai/world.json", "ai/news.json", "ai/live.json", "ai/journal.json", "ai/debriefs.json", "ai/coach.json", "ai/research.json", "ai/trading-skills.md", "trading/journal.json", "ai/reviews.json", "market/behaviour.json", "ai/decisions.json", "market/edge.json", "market/signals.json", "market/alerts.json", "research/auto.json", "kundali/record.json", "loans/insight.json"];
/** @type {Record<string, string>} */ const LOGS = { "trading/audit": "trading/audit.jsonl", "riskguardian/audit": "riskguardian/audit.jsonl", "chattrade/audit": "chattrade/audit.jsonl" };
/** Lists kept one record per item (a collection of its own in MongoDB, one file otherwise). */
const COLLECTIONS = ["journal_fills", "analysis_snapshots", "analysis_outcomes", "analysis_learnings", "robot_trades", "robot_days", "robot_study", "robot_history", "open_forecasts", "autopilot_proposals", "horizon_forecasts", "horizon_days", "horizon_learning", "tape_learning", "ahead_calls", "ahead_days", "evidence_calls", "evidence_days", "expenses", "loans", "consensus_calls", "morning_calls", "daypick_calls", "academy_content", "academy_progress", "callcard_calls", "morning_ten", "exit_guard", "rg_trades", "rg_days", "rg_calibration", "ct_chats", "ct_cards", "ct_learning", "bestcast_calls", "core_calls", "sniper_shots", "own_orders", "kundali_people", "ai_usage", "ai_requests", "news_items"]; // news_items: the headlines (social/service.js); until 2 Jan 2027 not here, so each restart lost them and no backup held them
/** Big records read one at a time, never held in memory (a collection "cold_<name>" in MongoDB, a folder of files otherwise). */
const COLD = ["market_tape", "loan_docs", "option_tape", "day_inputs"]; // loan_docs: the loan book's uploaded files (loan-intake.js); option_tape: the option recorder (optrecorder.js); day_inputs: each session's open interest and overnight cues (morningten.js). The NIFTY 500's 5-minute bars (wide_history, widehistory.js) are on this shelf too but NOT in this list: they can be downloaded again, so they stay out of the backups.
/** Collections their own service reads and writes directly on MongoDB: the uploaded tradebook files (trading/uploads.js) and TradeAI's conversations (ai/chats.js). Here so the backup holds them too (30 Dec 2026: it did not). */
const OWN = ["journal_files", "tradeai_chats"];
/** The record that says what is on a shelf the daily backup leaves out. Put back without its shelf it would say "already downloaded" of an empty one, so a restore leaves it out (server/vault.js); the whole backup (server/clone/) carries both. */
const SHELF_INDEX = ["market/wide-history.json", "market/index-five.json", "market/deep-history.json", "market/new-info-files.json"];
const bytesOf = (/** @type {any} */ x) => (Buffer.isBuffer(x) ? x : x && x._bsontype === "Binary" && x.buffer ? Buffer.from(x.buffer).subarray(0, x.position || x.buffer.length) : null);
const ownOut = (/** @type {{ _id?: unknown, [field: string]: any }} */ { _id, ...r }) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, bytesOf(x) ? { $b64: /** @type {Buffer} */ (bytesOf(x)).toString("base64") } : x]));
const ownIn = (/** @type {Stored} */ v) => Object.fromEntries(Object.entries(v || {}).map(([k, x]) => [k, x && typeof x === "object" && typeof x.$b64 === "string" ? Buffer.from(x.$b64, "base64") : x]));
const LOG_KEEP = 2000; // entries of a log kept in memory (the database keeps them all)
const COLD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
/** In the file store: what is a cache (downloaded again when missing), a key or a working file — never part of a backup. */
const NOT_RECORDS = [/^backups\//, /^media\//, /^cold\//, /^collections\//, /^market\/candles\//, /^market\/indices\//, /^market\/screener/, /^market\/delivery\//, /^market\/filings/, /^health\//, /\.key$/, /\.tmp$/, /\.corrupt-\d+$/, /^market\/instruments\.json$/, /^chattrade\/mis\.json$/, /^market\/universe\.json$/, /^nfo\.json$/, /^holidays\.json$/, /^last-crash\.json$/, /^last-stop\.json$/];

const isText = (/** @type {string} */ name) => name.endsWith(".md");
/** The database did not answer (a restart, a lost connection, a time limit): the same save works a little later. */
const PASSING = new Set([6, 7, 50, 89, 91, 189, 262, 9001, 10107, 11600, 11602, 13435, 13436]);
const passing = (/** @type {Error & { code?: any }} */ err) => Boolean(err) && (PASSING.has(err.code) || /^Mongo(Network|ServerSelection|PoolCleared|NotConnected|WaitQueueTimeout)/.test(err.name || "") || /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|connection .*(closed|reset|timed out)|connection reset|timed out/i.test(err.message || ""));
const clone = (/** @type {Stored} */ v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
/** Frozen through and through: a caller of peek() that changes what it was given fails in the tests, not in the database. */
const freeze = (/** @type {Stored} */ v) => {
  if (v && typeof v === "object" && !Object.isFrozen(v)) Object.values(Object.freeze(v)).forEach(freeze);
  return v;
};
/** peek() of a store that has it, read() of one that has not (a test's stand-in). */
const peek = (/** @type {{ read: (name: string, fallback?: any) => Stored, peek?: (name: string, fallback?: any) => Stored }} */ docs, /** @type {string} */ name, /** @type {any} */ fallback = null) => (typeof docs.peek === "function" ? docs.peek(name, fallback) : docs.read(name, fallback));

/** Roughly how many characters a value would take written out, from a spread sample of its parts: cheap on the biggest record. */
function roughSize(/** @type {Stored} */ v, /** @type {number} */ depth = 0) {
  if (typeof v === "string") return v.length + 2;
  if (v === null || typeof v !== "object") return 6;
  if (depth > 8) return 20;
  const keys = Array.isArray(v) ? null : Object.keys(v);
  const n = keys ? keys.length : v.length;
  const most = depth ? 6 : 40;
  const step = Math.max(1, Math.floor(n / most));
  let sum = 0;
  let seen = 0;
  for (let i = 0; i < n && seen < most; i += step, seen += 1) sum += keys ? keys[i].length + 3 + roughSize(v[keys[i]], depth + 1) : 1 + roughSize(v[i], depth + 1);
  return 2 + (seen ? (sum / seen) * n : 0);
}

class FileDocs {
  constructor(/** @type {string} */ dir) {
    this.dir = dir;
    this.kind = "files";
    fs.mkdirSync(dir, { recursive: true });
  }

  _path(/** @type {string} */ name) {
    return path.join(this.dir, ...name.split("/"));
  }

  /** @returns {Stored} */
  read(/** @type {string} */ name, /** @type {any} */ fallback = null) {
    const file = this._path(name);
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (_) {
      return fallback;
    }
    if (isText(name)) return text;
    try {
      return JSON.parse(text);
    } catch (_) {
      // a damaged file is never silently replaced: keep a copy beside it
      try {
        fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`);
      } catch (__) {
        /* best effort */
      }
      return fallback;
    }
  }

  /** @returns {Stored} */
  peek(/** @type {string} */ name, /** @type {any} */ fallback = null) {
    return freeze(this.read(name, fallback));
  }

  write(/** @type {string} */ name, /** @type {Stored} */ value) {
    const file = this._path(name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, isText(name) ? String(value) : JSON.stringify(value, null, name === "db.json" ? 2 : 0), { mode: 0o600 });
    // On Windows another program (a virus scanner, the search indexer) may hold the file for a moment, and the rename is
    // refused with EPERM / EBUSY / EACCES. Wait a few milliseconds and try again (about 1.5 s in all) before giving up:
    // a refused write used to leave the request that made it unanswered.
    for (let tries = 0; ; tries += 1) {
      try {
        fs.renameSync(tmp, file);
        return;
      } catch (e) {
        if (tries >= 30 || !["EPERM", "EBUSY", "EACCES"].includes(e && e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 + tries * 3);
      }
    }
  }

  remove(/** @type {string} */ name) {
    try {
      fs.unlinkSync(this._path(name));
    } catch (_) {
      /* already gone */
    }
  }

  append(/** @type {string} */ name, /** @type {Stored} */ entry) {
    const file = this._path(LOGS[name] || `${name}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  }

  tail(/** @type {string} */ name, /** @type {number} */ n = 100) {
    try {
      const lines = fs.readFileSync(this._path(LOGS[name] || `${name}.jsonl`), "utf8").trim().split("\n").filter(Boolean);
      return lines
        .slice(-n)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  _itemsPath(/** @type {string} */ name) {
    return `collections/${name}.json`;
  }

  items(/** @type {string} */ name) {
    const v = this.read(this._itemsPath(name), null);
    return v && typeof v === "object" ? Object.values(v) : [];
  }

  putItems(/** @type {string} */ name, /** @type {Item[]} */ list) {
    if (!list || !list.length) return;
    const v = this.read(this._itemsPath(name), null) || {};
    for (const it of list) if (it && it.id) v[it.id] = it;
    this.write(this._itemsPath(name), v);
  }

  removeItems(/** @type {string} */ name, /** @type {string[]} */ ids) {
    const v = this.read(this._itemsPath(name), null);
    if (!v) return;
    for (const id of ids || []) delete v[id];
    this.write(this._itemsPath(name), v);
  }

  /* ---- big records, one file each (cold/<name>/<id>.json): never read unless asked for ---- */
  _coldDir(/** @type {string} */ name) {
    return path.join(this.dir, "cold", name);
  }

  async coldPut(/** @type {string} */ name, /** @type {string} */ id, /** @type {Stored} */ value) {
    if (!COLD_ID.test(String(id))) throw new Error("That is not a valid record id.");
    const dir = this._coldDir(name);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ id: String(id), at: new Date().toISOString(), v: value }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  async coldGet(/** @type {string} */ name, /** @type {string} */ id) {
    if (!COLD_ID.test(String(id))) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this._coldDir(name), `${id}.json`), "utf8")).v;
    } catch (_) {
      return null;
    }
  }

  async coldList(/** @type {string} */ name) {
    let files = [];
    try {
      files = fs.readdirSync(this._coldDir(name)).filter((f) => f.endsWith(".json"));
    } catch (_) {
      return [];
    }
    return files
      .map((f) => {
        const st = fs.statSync(path.join(this._coldDir(name), f));
        return { id: f.slice(0, -5), bytes: st.size, at: st.mtime.toISOString() };
      })
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async coldRemove(/** @type {string} */ name, /** @type {string[]} */ ids) {
    for (const id of ids || []) {
      if (!COLD_ID.test(String(id))) continue;
      try {
        fs.unlinkSync(path.join(this._coldDir(name), `${id}.json`));
      } catch (_) {
        /* already gone */
      }
    }
  }

  /** Every record kept here, one entry at a time (caches, keys, media and backups are not records). `light`: documents and logs only. */
  async dump(/** @type {(e: { kind: string, name: string, id?: string, v: Stored }) => Promise<unknown>} */ emit, /** @type {{ light?: boolean }} */ { light = false } = {}) {
    const walk = (/** @type {string} */ rel) => {
      let names = [];
      try {
        names = fs.readdirSync(path.join(this.dir, rel), { withFileTypes: true });
      } catch (_) {
        return [];
      }
      /** @type {string[]} */ const out = [];
      for (const d of names) {
        const p = rel ? `${rel}/${d.name}` : d.name;
        if (NOT_RECORDS.some((re) => re.test(d.isDirectory() ? `${p}/` : p))) continue;
        if (d.isDirectory()) out.push(...walk(p));
        else out.push(p);
      }
      return out;
    };
    for (const p of walk("").sort()) {
      if (p.endsWith(".jsonl")) {
        const name = Object.keys(LOGS).find((k) => LOGS[k] === p) || p.slice(0, -6);
        for (const v of this.tail(name, 1e9)) await emit({ kind: "log", name, v });
      } else if (p.endsWith(".json") || p.endsWith(".md")) {
        const v = this.read(p, undefined);
        if (v !== undefined && v !== null) await emit({ kind: "doc", name: p, v });
      }
    }
    if (light) return;
    /** @type {string[]} */ let cols = [];
    try {
      cols = fs.readdirSync(path.join(this.dir, "collections")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    } catch (_) {
      cols = [];
    }
    for (const name of cols.sort()) for (const v of this.items(name)) await emit({ kind: "item", name, v });
    /** @type {string[]} */ let cold = [];
    try {
      cold = fs.readdirSync(path.join(this.dir, "cold"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    } catch (_) {
      cold = [];
    }
    for (const name of cold.sort()) for (const r of await this.coldList(name)) await emit({ kind: "cold", name, id: r.id, v: await this.coldGet(name, r.id) });
  }

  flush() {
    return Promise.resolve();
  }

  close() {
    return Promise.resolve();
  }
}

class MongoDocs {
  /**
   * @param db   a connected MongoDB database (or anything with the same collection API)
   * @param dir  server/data/: files found there are imported the first time
   */
  constructor(/** @type {{ db: Db, client?: { close: () => unknown } | null, dir?: string, log?: Log, retryMs?: number }} */ { db, client = null, dir, log = console, retryMs = 500 }) {
    this.retryMs = retryMs; // the first pause before a failed save is tried again (it doubles, up to a minute)
    this.db = db;
    this.client = client;
    this.dir = dir;
    this.log = log;
    this.kind = "mongodb";
    this.docs = db.collection("docs"); // { _id: name, v: value, at }
    this.logs = db.collection("logs"); // { log: name, at, v }
    /** @type {Map<string, Stored>} */ this._cache = new Map();
    /** @type {Map<string, Stored[]>} */ this._tails = new Map();
    /** @type {Map<string, Map<string, Item>>} */ this._items = new Map(); // collection name → Map(id → item), read at start
    /** @type {Map<string, Promise<void>>} */ this._chain = new Map(); // name → the last write in flight: writes to one record stay in order
    /** @type {Set<Promise<void>>} */ this._pending = new Set();
    /** @type {Map<string, Stored>} */ this._latestDoc = new Map(); // name → the newest value waiting to be saved (a burst of saves of one record becomes one)
    /** @type {Set<string>} */ this._waitingDoc = new Set(); // names with a save queued that has not started yet
    /** @type {Map<string, Set<string>>} */ this._refused = new Map(); // list → the ids the database would not take
    /** @type {Map<string, { since: number, error: string }>} */ this._failing = new Map(); // what the database has not taken yet: record (or list) → { since, error }
    /** @type {Set<() => void>} */ this._hurry = new Set(); // pauses between two tries, cut short by flush()
    /** @type {Map<string, number>} */ this._removals = new Map(); // name → how often it was removed: a save queued before a removal never writes what came after it
    this.lastError = "";
    this.version = "";
    /** @type {Map<string, number>} */ this.touched = new Map(); // collection → how many saves have ended: a whole backup reads again only what changed meanwhile
    /** @type {Promise<void> | null} */ this._gate = null; // while it is there no save starts (hold)
    this._inDb = 0; // saves the database is working on
  }

  /**
   * For a whole backup's last look (server/clone/dump.js): saves wait, in order, until the returned function is called, and at most
   * `mostMs`. Nothing else waits: every record is in memory, and no order, stop or exit asks the database first.
   * @returns {Promise<{ still: boolean, letGo: () => boolean }>}  still: nothing was being saved any more. letGo() → was it held until now?
   */
  async hold(mostMs = 20000) {
    /** @type {() => void} */ let open = () => {};
    let held = true;
    const gate = new Promise((/** @type {(v?: undefined) => void} */ r) => (open = () => r()));
    this._gate = gate;
    const letGo = () => {
      const was = held;
      held = false;
      if (this._gate === gate) this._gate = null;
      open();
      return was;
    };
    AbortSignal.timeout(mostMs).addEventListener("abort", () => letGo());
    this._letGo = letGo;
    for (let i = 0; i < 100 && this._inDb > 0; i += 1) await sleep(50);
    return { still: this._inDb === 0, letGo };
  }

  /** Connect, read everything into memory, and import any records still only on disk. */
  static async open(/** @type {{ uri: string, dbName?: string, dir?: string, log?: Log, MongoClient?: any }} */ { uri, dbName = "stock-trading", dir, log = console, MongoClient }) {
    const Client = MongoClient || require("mongodb").MongoClient;
    // socketTimeoutMS: a half-open connection fails in 30 s instead of waiting for TCP to give up (10 minutes or more), so a
    // stalled database cannot freeze every save behind it (robustness review, 23 Nov 2026)
    const client = new Client(uri, { serverSelectionTimeoutMS: 10000, connectTimeoutMS: 10000, socketTimeoutMS: 30000, appName: "vinaytiwari-desk" });
    await client.connect();
    const docs = new MongoDocs({ db: client.db(dbName), client, dir, log });
    await docs.load();
    // the database server's own version, for Site health: a newer driver asks for a newer server (2 Jan 2027)
    docs.version = await client.db(dbName).admin().serverInfo().then((/** @type {{ version?: string }} */ x) => String(x.version || ""), () => "");
    return docs;
  }

  async load() {
    for (const d of await this.docs.find({}).toArray()) this._cache.set(d._id, d.v);
    for (const name of COLLECTIONS) {
      const rows = await this.db.collection(name).find({}).toArray();
      this._items.set(name, new Map(rows.map((/** @type {Item} */ r) => {
        const { _id, ...rest } = r;
        return [String(_id), { ...rest, id: rest.id || String(_id) }];
      })));
    }
    for (const name of Object.keys(LOGS)) {
      const rows = await this.logs.find({ log: name }).sort({ at: -1, _id: -1 }).limit(LOG_KEEP).toArray();
      this._tails.set(name, rows.reverse().map((/** @type {{ v: Stored }} */ r) => r.v));
    }
    await this._import();
    await this.logs.createIndex({ log: 1, at: -1 }).catch(() => {});
  }

  /** First start on MongoDB: bring over what the file store holds, record by record. */
  async _import() {
    if (!this.dir) return;
    const files = new FileDocs(this.dir);
    /** @type {string[]} */ const moved = [];
    for (const name of RECORDS) {
      if (this._cache.has(name)) continue;
      const v = files.read(name, undefined);
      if (v === undefined || v === null) continue;
      await this.docs.updateOne({ _id: name }, { $set: { v, at: new Date() } }, { upsert: true });
      this._cache.set(name, v);
      moved.push(name);
    }
    for (const name of Object.keys(LOGS)) {
      if ((this._tails.get(name) || []).length) continue;
      const rows = files.tail(name, 1e9);
      if (!rows.length) continue;
      await this.logs.insertMany(rows.map((v) => ({ log: name, at: v && v.at ? new Date(v.at) : new Date(), v })));
      this._tails.set(name, rows.slice(-LOG_KEEP));
      moved.push(`${name} (${rows.length})`);
    }
    if (moved.length) this.log.log(`[db] imported from ${this.dir}: ${moved.join(", ")}`);
  }

  /** @returns {Stored} */
  read(/** @type {string} */ name, /** @type {any} */ fallback = null) {
    return this._cache.has(name) ? clone(this._cache.get(name)) : fallback;
  }

  /** @returns {Stored} */
  peek(/** @type {string} */ name, /** @type {any} */ fallback = null) {
    return this._cache.has(name) ? this._cache.get(name) : fallback;
  }

  /**
   * Do a save until it is done (30 Dec 2026: a log line, a list item or a recorded session had one attempt, so a few seconds
   * without the database lost it for good). While the database does not answer it is tried again after 0.5 s, 1 s, 2 s … a minute;
   * a save the database refuses is tried twice more. @param most  attempts at most, for a caller that waits for the answer
   */
  async _try(/** @type {string} */ name, /** @type {() => Promise<void>} */ job, /** @type {number} */ most = Infinity) {
    for (let n = 1; ; n += 1) {
      try {
        const out = await job();
        this._saved(name);
        return out;
      } catch (err) {
        if (n >= Math.min(most, passing(err) ? Infinity : 3)) throw err;
        if (n === 1) this._note(name, err, "trying again");
        await this._pause(n);
      }
    }
  }

  /** The pause before try n + 1: 0.5 s, 1 s, 2 s … a minute. While somebody waits in flush() (a stop, a backup) it is short. */
  async _pause(/** @type {number} */ n) {
    if (this._flushing) return sleep(Math.min(250, this.retryMs));
    /** @type {() => void} */ let go = () => {};
    const cut = new Promise((r) => (go = () => r(undefined)));
    this._hurry.add(go);
    await Promise.race([sleep(Math.min(60000, this.retryMs * 2 ** Math.min(n - 1, 10))), cut]);
    return this._hurry.delete(go);
  }

  _note(/** @type {string} */ name, /** @type {Error} */ err, /** @type {string} */ then = "") {
    this._failing.set(name, { since: this._failing.get(name)?.since || Date.now(), error: err.message });
    this.lastError = `${new Date().toISOString()} ${name}: ${err.message}`;
    this.log.error(`[db] could not save ${name}: ${err.message}${then ? `; ${then}` : ""}`);
  }

  /** A save went through: the trouble with this record is over, and with the last one of them the store has no error to show. */
  _saved(/** @type {string} */ name) {
    if (this._failing.delete(name)) this.log.log(`[db] ${name} is saved now`);
    if (!this._failing.size) this.lastError = "";
  }

  /** What the database has not taken yet: { names, since, error }, or null when everything is saved. */
  unsaved() {
    if (!this._failing.size) return null;
    const list = [...this._failing.values()];
    return { names: [...this._failing.keys()], since: Math.min(...list.map((x) => x.since)), error: list[list.length - 1].error };
  }

  /** Does the database itself take and give back a record? (read() answers from memory: it would pass with the database gone.) */
  async probe(/** @type {string} */ at = new Date().toISOString()) {
    const id = "health/probe.json";
    await this.docs.updateOne({ _id: id }, { $set: { v: { at }, at: new Date() } }, { upsert: true, maxTimeMS: 5000 });
    const [row] = await this.docs.find({ _id: id }).limit(1).toArray();
    return Boolean(row && row.v && row.v.at === at);
  }

  _queue(/** @type {string} */ name, /** @type {() => Promise<void>} */ job) {
    const col = /^col:/.test(name) ? name.slice(4) : /^log:/.test(name) ? "logs" : /^cold:/.test(name) ? `cold_${name.split(":")[1]}` : "docs";
    const before = this._chain.get(name) || Promise.resolve();
    const p = before.then(() => this._gate).then(() => {
      this._inDb += 1;
      return job().finally(() => {
        this._inDb -= 1;
        this.touched.set(col, (this.touched.get(col) || 0) + 1);
      });
    }).catch((/** @type {Error} */ err) => {
      this._note(name, err);
    });
    this._chain.set(name, p);
    this._pending.add(p);
    p.finally(() => {
      this._pending.delete(p);
      if (this._chain.get(name) === p) this._chain.delete(name);
    });
    return p;
  }

  write(/** @type {string} */ name, /** @type {Stored} */ value) {
    const v = clone(value);
    this._cache.set(name, v);
    // writes to one record are merged while they wait: only the newest value is saved, so a slow database never holds a growing
    // pile of copies of the same record (each a full clone)
    this._latestDoc.set(name, v);
    this._saveLatest(name);
  }

  /**
   * Queue the save of a record's newest value (once while one waits). It is tried until the database takes it (30 Dec 2026: after
   * three tries the value was dropped, and a restart brought the old one back). One value per record waits: a newer one takes its place.
   */
  _saveLatest(/** @type {string} */ name) {
    if (this._waitingDoc.has(name)) return;
    this._waitingDoc.add(name);
    const born = this._removals.get(name);
    this._queue(name, async () => {
      if (this._removals.get(name) !== born) return; // removed meanwhile: a newer save, if any, comes after the removal
      this._waitingDoc.delete(name);
      for (let n = 1; this._latestDoc.has(name) && this._removals.get(name) === born; n += 1) {
        const cur = this._latestDoc.get(name);
        try {
          await this.docs.updateOne({ _id: name }, { $set: { v: cur, at: new Date() } }, { upsert: true, maxTimeMS: 20000 });
          if (this._latestDoc.get(name) === cur) this._latestDoc.delete(name);
          this._saved(name);
        } catch (err) {
          if (n === 1 || n % 10 === 0) this._note(name, err, "trying again");
          await this._pause(n);
        }
      }
    });
  }

  remove(/** @type {string} */ name) {
    this._latestDoc.delete(name);
    this._waitingDoc.delete(name);
    this._cache.delete(name);
    this._removals.set(name, (this._removals.get(name) || 0) + 1);
    this._queue(name, () => this._try(name, () => this.docs.deleteOne({ _id: name })));
  }

  append(/** @type {string} */ name, /** @type {Stored} */ entry) {
    const v = clone(entry);
    const t = this._tails.get(name) || [];
    t.push(v);
    if (t.length > LOG_KEEP) t.splice(0, t.length - LOG_KEEP);
    this._tails.set(name, t);
    const row = { log: name, at: v && v.at ? new Date(v.at) : new Date(), v }; // one object for every attempt: the driver gives it its _id, so a line is never written twice
    this._queue(`log:${name}`, () =>
      this._try(`log:${name}`, async () => {
        try {
          await this.logs.insertOne(row);
        } catch (err) {
          if (err.code !== 11000) throw err; // it had been saved, only the answer was lost
        }
      })
    );
  }

  tail(/** @type {string} */ name, /** @type {number} */ n = 100) {
    return clone((this._tails.get(name) || []).slice(-n));
  }

  /** The largest records held in memory, by name: [{ name, n, mb }] (their written size, estimated; in memory they take two to four times as much). */
  sizes(/** @type {{ over?: number, most?: number }} */ { over = 1, most = 25 } = {}) {
    /** @type {{ name: string, n: number, mb: number }[]} */ const all = [];
    for (const [name, m] of this._items) all.push({ name, n: m.size, mb: roughSize([...m.values()]) / 1048576 });
    for (const [name, v] of this._cache) all.push({ name, n: 1, mb: roughSize(v) / 1048576 });
    return all.filter((x) => x.mb >= over).sort((a, z) => z.mb - a.mb).slice(0, most).map((x) => ({ ...x, mb: Math.round(x.mb * 10) / 10 }));
  }

  /** Every item of a collection, from memory (the objects themselves: read them, do not change them). */
  items(/** @type {string} */ name) {
    return [...(this._items.get(name) || new Map()).values()];
  }

  /** Add or replace items (by id): in memory at once, and in the database in batches of 1,000, in order. */
  putItems(/** @type {string} */ name, /** @type {Item[]} */ list) {
    if (!list || !list.length) return;
    let m = this._items.get(name);
    if (!m) {
      m = new Map();
      this._items.set(name, m);
    }
    const clean = list.filter((it) => it && it.id).map(clone);
    for (const it of clean) m.set(String(it.id), it);
    const col = this.db.collection(name);
    for (let i = 0; i < clean.length; i += 1000) {
      const chunk = clean.slice(i, i + 1000);
      const save = async () => {
        if (typeof col.bulkWrite === "function") await col.bulkWrite(chunk.map((it) => ({ replaceOne: { filter: { _id: String(it.id) }, replacement: { ...it, _id: String(it.id) }, upsert: true } })), { ordered: false });
        else for (const it of chunk) await col.updateOne({ _id: String(it.id) }, { $set: it }, { upsert: true });
      };
      this._queue(`col:${name}`, () =>
        this._try(`col:${name}`, save).then(
          () => this._refusedNow(name, chunk, []),
          (err) => this._refusedNow(name, chunk, (err.writeErrors || []).length ? err.writeErrors.map((/** @type {{ index: number }} */ w) => chunk[w.index]).filter(Boolean) : chunk, err)
        )
      );
    }
  }

  /**
   * 31 Dec 2026: records of a list the database would not take are remembered by themselves, until they are taken or removed. They stood under
   * the list's own name, which the next record saved to that list cleared: "everything is saved", and they were gone at the next restart.
   */
  _refusedNow(/** @type {string} */ name, /** @type {Item[]} */ chunk, /** @type {Item[]} */ refused, /** @type {Error | null} */ err = null) {
    const key = `col:${name} (refused)`;
    const set = this._refused.get(name) || new Set();
    for (const it of chunk) set.delete(String(it.id));
    for (const it of refused) set.add(String(it.id));
    if (set.size) this._refused.set(name, set);
    else this._refused.delete(name);
    if (err) {
      this._failing.delete(`col:${name}`);
      this._note(key, err, `${set.size} record${set.size === 1 ? "" : "s"} of this list ${set.size === 1 ? "is" : "are"} in memory only`);
    } else if (!set.size && this._failing.has(key)) this._saved(key);
  }

  removeItems(/** @type {string} */ name, /** @type {string[]} */ ids) {
    const m = this._items.get(name);
    const list = (ids || []).map(String);
    if (m) for (const id of list) m.delete(id);
    if (this._refused.has(name)) this._refusedNow(name, list.map((id) => ({ id })), []);
    if (list.length) this._queue(`col:${name}`, () => this._try(`col:${name}`, () => this.db.collection(name).deleteMany({ _id: { $in: list } })));
  }

  /* ---- big records, one database record each (collection cold_<name>): read only when asked for ---- */
  _cold(/** @type {string} */ name) {
    return this.db.collection(`cold_${name}`);
  }

  /** Resolves when the record is in the database; rejects when it could not be saved (it used to say "saved" either way). */
  async coldPut(/** @type {string} */ name, /** @type {string} */ id, /** @type {Stored} */ value, /** @type {{ most?: number }} */ { most = 6 } = {}) {
    if (!COLD_ID.test(String(id))) throw new Error("That is not a valid record id.");
    const v = clone(value);
    const bytes = Buffer.byteLength(JSON.stringify(v));
    const key = `cold:${name}:${id}`;
    /** @type {Error | null} */ let failed = null;
    await this._queue(key, () =>
      this._try(key, () => this._cold(name).updateOne({ _id: String(id) }, { $set: { v, at: new Date(), bytes } }, { upsert: true }), most).catch((err) => {
        failed = err;
        throw err;
      })
    );
    if (failed) {
      // given up, and the caller is told: it is not waiting any more (31 Dec 2026: the alarm about it stood until the next restart)
      this._failing.delete(key);
      throw failed;
    }
  }

  async coldGet(/** @type {string} */ name, /** @type {string} */ id) {
    if (!COLD_ID.test(String(id))) return null;
    await (this._chain.get(`cold:${name}:${id}`) || Promise.resolve()); // a write still on its way lands first
    const rows = await this._cold(name).find({ _id: String(id) }).limit(1).toArray();
    return rows.length ? rows[0].v : null;
  }

  async coldList(/** @type {string} */ name) {
    const rows = await this._cold(name).find({}, { projection: { v: 0 } }).toArray();
    return rows
      .map((/** @type {any} */ r) => ({ id: String(r._id), bytes: r.bytes || (r.v ? Buffer.byteLength(JSON.stringify(r.v)) : 0), at: r.at ? new Date(r.at).toISOString() : null }))
      .sort((/** @type {{ id: string }} */ a, /** @type {{ id: string }} */ b) => (a.id < b.id ? -1 : 1));
  }

  async coldRemove(/** @type {string} */ name, /** @type {string[] | null | undefined} */ ids) {
    const col = this._cold(name);
    for (const id of (ids || []).map(String)) {
      let left = false;
      await this._queue(`cold:${name}:${id}`, () =>
        this._try(`cold:${name}:${id}`, () => col.deleteOne({ _id: id }), 6).catch((err) => {
          left = true;
          throw err;
        })
      );
      if (left) this._failing.delete(`cold:${name}:${id}`); // an old record stays a little longer: nothing is waiting to be saved
    }
  }

  /** Every record kept here, one entry at a time: the documents, the whole of each log, every list and every big record. `light`: documents and logs only. */
  async dump(/** @type {(e: { kind: string, name: string, id?: string, v: Stored }) => Promise<unknown>} */ emit, /** @type {{ light?: boolean }} */ { light = false } = {}) {
    await this.flush();
    for (const name of [...this._cache.keys()].sort()) await emit({ kind: "doc", name, v: this._cache.get(name) });
    for (const name of Object.keys(LOGS)) {
      const rows = await this.logs.find({ log: name }).sort({ at: 1, _id: 1 }).toArray();
      for (const r of rows) await emit({ kind: "log", name, v: r.v });
    }
    if (light) return;
    for (const name of [...this._items.keys()].sort()) for (const v of (this._items.get(name) || new Map()).values()) await emit({ kind: "item", name, v });
    for (const name of COLD) for (const r of await this.coldList(name)) await emit({ kind: "cold", name, id: r.id, v: await this.coldGet(name, r.id) });
    for (const name of OWN) {
      const col = this.db.collection(name);
      for (const { _id } of await col.find({}, { projection: { _id: 1 } }).toArray()) {
        const [r] = await col.find({ _id }).limit(1).toArray(); // one at a time: a tradebook file can be 15 MB
        if (r) await emit({ kind: "own", name, id: String(_id), v: ownOut(r) });
      }
    }
  }

  /** A record of a collection its own service reads and writes (see OWN), put back from a backup. */
  async ownPut(/** @type {string} */ name, /** @type {string} */ id, /** @type {Stored} */ v) {
    if (!OWN.includes(name)) throw new Error(`"${name}" is not a collection of this store.`);
    await this.db.collection(name).replaceOne({ _id: String(id) }, { ...ownIn(v), _id: String(id) }, { upsert: true });
  }

  /** Every write reaches the database — or, after `timeoutMs`, it gives up waiting (a stalled database cannot hang a backup or a stop). */
  async flush(/** @type {{ timeoutMs?: number }} */ { timeoutMs = 20000 } = {}) {
    const until = Date.now() + timeoutMs;
    this._flushing = (this._flushing || 0) + 1;
    for (const go of this._hurry) go(); // a save waiting out a pause is tried now
    try {
      while (this._pending.size) {
        const left = until - Date.now();
        if (left <= 0) {
          this.lastError = `${new Date().toISOString()} flush: ${this._pending.size} save(s) still waiting after ${Math.round(timeoutMs / 1000)} s`;
          this.log.error(`[db] ${this._pending.size} save(s) still waiting after ${Math.round(timeoutMs / 1000)} s; carrying on`);
          return false;
        }
        /** @type {NodeJS.Timeout | undefined} */ let timer;
        await Promise.race([Promise.all([...this._pending]), new Promise((r) => (timer = setTimeout(r, left)))]);
        clearTimeout(timer);
      }
      return true;
    } finally {
      this._flushing -= 1;
    }
  }

  async close() {
    if (this._letGo) this._letGo(); // a stop never waits for a backup
    await this.flush();
    if (this.client) await this.client.close();
  }
}

/** The store to use: MongoDB when MONGO_URI is set, files otherwise. */
async function openDocs(/** @type {{ env?: Record<string, string | undefined>, dir: string, log?: Log }} */ { env = process.env, dir, log = console }) {
  if (!env.MONGO_URI) return new FileDocs(dir);
  const docs = await MongoDocs.open({ uri: env.MONGO_URI, dbName: env.MONGO_DB || "stock-trading", dir, log });
  log.log(`[db] using MongoDB database "${env.MONGO_DB || "stock-trading"}"`);
  return docs;
}

module.exports = { roughSize, peek, FileDocs, MongoDocs, openDocs, LOGS, COLLECTIONS, COLD, OWN, SHELF_INDEX };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/records").Stored} Stored */
/** @typedef {import("./types/records").Item} Item */
/** @typedef {import("./types/records").Db} Db */
