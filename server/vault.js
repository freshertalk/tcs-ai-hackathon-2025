"use strict";
// The vault: everything the desk has recorded and learned, downloadable from /vdesk, and backed up by itself.
//
//   DOWNLOADS   every dataset in the database, one link each: the recorded tape (a spreadsheet per session, or all of
//               them), the NIFTY 100's 5-minute history (per stock, or all), every list (forecasts and their scores, the
//               journal's fills, the robot's trades, what each learner learned…) as CSV or JSON, and every record
//               (the models, the trading-skills file…) as it is stored.
//   BACKUPS     one file holding EVERYTHING the store holds (documents, the whole of each log, every list, every
//               recorded session): lines of JSON, compressed. Made by itself once a day after the close (the automation
//               supervisor's last duty), on a click, kept on the server's disk (data/backups, the newest N), and
//               downloadable — a copy on your own computer is the one that survives the server.
//   RESTORE     never from the browser: a restore replaces records while services hold their own copies in memory, so
//               it is done with the server stopped —  node server/restore.js <file>  (see that file).
//
// What a backup holds and does not: your settings and accounts are in it (secrets inside them stay encrypted, and the
// two key files are NOT in it); caches that download again (candles, instrument lists) are not.
// Owner only, every route. Nothing here reaches the broker or an AI model.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const readline = require("readline");
const { once } = require("events");
const { unpack } = require("./robot/history");
const crypto = require("crypto");
const { LOGS, SHELF_INDEX } = require("./docs");

const IST = 5.5 * 3600 * 1000;
const SETTINGS = "vault/settings.json";
const REHEARSAL = "vault/rehearsal.json"; // { file, at, ok, text }: the last time a backup was opened and read
const FILE_RE = /^drishtiai-backup-\d{4}-\d{2}-\d{2}-\d{6}\.ndjson\.gz$/;
const NAME_RE = /^[a-z][a-z0-9_]{1,40}$/;
const DOC_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/;
const FORMAT = 1;
/** @type {Record<string, boolean | number>} */ const DEFAULTS = { auto: true, keep: 5 };
const STALE_MS = 20 * 3600000;
const REHEARSE_MS = 6.5 * 86400000; // a backup is read through again about once a week

const istStamp = (/** @type {number} */ ms) => new Date(ms + IST).toISOString();
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();

/** What each list is, in plain words, and where it belongs on the screen. */
/** @type {Record<string, { group: string, title: string, what: string }>} */ const LISTS = {
  loans: {
    group: "Other records",
    title: "Loan book",
    what: "Every loan, its monthly EMIs (paid or not), part-payments, remarks and the history of changes.",
  },
  robot_history: {
    group: "Recorded market data",
    title: "NIFTY 100 price history",
    what: "A year of 5-minute bars for every NIFTY 100 stock: what the forecaster and the paper robot learn from.",
  },
  horizon_learning: {
    group: "The learning brain",
    title: "15-minute forecaster: what it learned on each run",
    what: "The model chosen, the contest, the time-of-day experts and the lessons in words, per training and per evening.",
  },
  horizon_days: {
    group: "The learning brain",
    title: "15-minute forecaster: each evening's score",
    what: "How the whole NIFTY 100 day was forecast before it was learned: direction, miss and band, by horizon.",
  },
  tape_learning: {
    group: "The learning brain",
    title: "Order book and open interest: what was learned",
    what: "Per evening: forecasts scored, the gain out of sample, whether the readings are in use, and the strongest ones.",
  },
  robot_study: {
    group: "The learning brain",
    title: "Paper robot: the NIFTY 100 level book",
    what: "What each stock's levels did, studied every evening.",
  },
  analysis_learnings: {
    group: "The learning brain",
    title: "Trade Analysis: lessons and Don't-repeat rules",
    what: "What your own trading days taught.",
  },
  horizon_forecasts: {
    group: "Forecasts and their scores",
    title: "15-minute forecasts made live",
    what: "Every forecast kept during the session, with what really happened beside it.",
  },
  open_forecasts: {
    group: "Forecasts and their scores",
    title: "Opening-price forecasts",
    what: "Predicted and actual opening price per stock, with the miss.",
  },
  callcard_calls: {
    group: "Forecasts and their scores",
    title: "Call card: next day, week and month",
    what: "The first call card shown each session per stock, with the close that came and whether the range held.",
  },
  exit_guard: {
    group: "Trading records",
    title: "Exit Guard: proposals",
    what: "Every exit the guard proposed, your answer, the order that followed and what the price did afterwards.",
  },
  rg_trades: {
    group: "Trading records",
    title: "Risk Guardian: closed trades",
    what: "Every position the engine watched: its entry, stops, exit, how much of the move was kept, and what each trail model would have done.",
  },
  rg_days: {
    group: "Trading records",
    title: "Risk Guardian: the days",
    what: "Each day's result after charges, its best figure, the profit floor and any lock.",
  },
  rg_calibration: {
    group: "The learning brain",
    title: "Risk Guardian: each stock's calibration",
    what: "Per stock: its measured pullback profile, the dials tuned by walk-forward, and the out-of-sample comparison with a fixed-percentage trail.",
  },
  ct_chats: {
    group: "Trading records",
    title: "Chat Trade: conversations",
    what: "Every chat with the order desk: your messages, the model's answers and the conversation the model saw.",
  },
  ct_cards: {
    group: "Trading records",
    title: "Chat Trade: confirmation cards",
    what: "Every card the desk prepared from a message: what it would send, the checks, your press, and each order's outcome.",
  },
  ct_learning: {
    group: "The learning brain",
    title: "Chat Trade: your own words",
    what: "Edited cards and answered questions kept as examples of what your words meant (only those you promote are used).",
  },
  autopilot_proposals: {
    group: "Forecasts and their scores",
    title: "Autopilot proposals",
    what: "Every proposal, the risk gate's verdict and its grade afterwards (never an order).",
  },
  robot_trades: {
    group: "Trading records",
    title: "Paper robot: trades",
    what: "Play-money trades with entry, exit and result.",
  },
  robot_days: {
    group: "Trading records",
    title: "Paper robot: days",
    what: "One record per session.",
  },
  journal_fills: {
    group: "Trading records",
    title: "Trade journal: every fill",
    what: "Your real fills, as imported or captured.",
  },
  analysis_snapshots: {
    group: "Trading records",
    title: "Trade Analysis: day snapshots",
    what: "The saved picture of each trading day.",
  },
  analysis_outcomes: {
    group: "Trading records",
    title: "Trade Analysis: outcomes",
    what: "What happened after each day's calls.",
  },
};
/** @type {Record<string, { group: string, title: string, what: string }>} */ const DOCS = {
  "market/horizon-model.json": {
    group: "The learning brain",
    title: "15-minute forecaster: the model",
    what: "Weights, sums, confidence tables and each stock's profile.",
  },
  "market/flow-model.json": {
    group: "The learning brain",
    title: "Order book and open interest: the model",
    what: "Sums, weights, the out-of-sample evidence and whether it is in use.",
  },
  "ai/trading-skills.md": {
    group: "The learning brain",
    title: "The trading-skills file",
    what: "The text every AI feature reads: your rules and what the desk has measured.",
  },
  "market/tape-index.json": {
    group: "Recorded market data",
    title: "Recorded sessions: the index",
    what: "Which sessions are stored and how much of each.",
  },
  "market/edge.json": {
    group: "The learning brain",
    title: "Edge models per stock",
    what: "",
  },
  "market/behaviour.json": {
    group: "The learning brain",
    title: "Stock behaviour studies",
    what: "",
  },
  "market/signals.json": {
    group: "Forecasts and their scores",
    title: "Tracked signals",
    what: "",
  },
};
const GROUPS = ["Recorded market data", "The learning brain", "Forecasts and their scores", "Trading records", "Other records"];
// never served one by one: the accounts-and-settings record, anything with a key or a secret in its name, and other
// people's own trading records (accounts/…) — a full backup still holds them, as it must
const PRIVATE_DOC = /(^|\/)db\.json$|\.key$|secret|^accounts\//i;

/* ============================================================================ CSV */

const cell = (/** @type {unknown} */ v) => {
  if (v === null || v === undefined) return "";
  let s = typeof v === "object" ? JSON.stringify(v) : String(v);
  // text that a spreadsheet would run as a formula (=, +, -, @, tab, return first) is kept as text with a leading apostrophe;
  // numbers are left as they are (a negative number is a number, not a formula)
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** An object as one flat row: nested objects become "a.b" columns, lists stay as JSON in one cell. */
function flatten(/** @type {unknown} */ obj, /** @type {string} */ prefix = "", /** @type {Record<string, unknown>} */ out = {}, /** @type {number} */ depth = 0) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v) && depth < 3) flatten(v, key, out, depth + 1);
    else out[key] = v;
  }
  return out;
}

/** A list of records as a spreadsheet (at most 300 columns: the rest is in the JSON download). */
function toCsv(/** @type {unknown[]} */ items) {
  const rows = items.map((it) => flatten(it));
  /** @type {string[]} */ const cols = [];
  /** @type {Set<string>} */ const seen = new Set();
  for (const r of rows) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k) && cols.length < 300) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  const lines = [cols.map(cell).join(",")];
  for (const r of rows) lines.push(cols.map((c) => cell(r[c])).join(","));
  return `${lines.join("\n")}\n`;
}

/** One stock's stored bars as a spreadsheet. */
function barsCsv(/** @type {string} */ symbol, /** @type {import("./types/market").Bar[]} */ bars, /** @type {boolean} */ header = true) {
  const out = header ? ["symbol,date,time,open,high,low,close,volume"] : [];
  for (const b of bars) {
    const t = istStamp(b.t);
    out.push(`${cell(symbol)},${t.slice(0, 10)},${t.slice(11, 16)},${b.o},${b.h},${b.l},${b.c},${b.v}`);
  }
  return out.length ? `${out.join("\n")}\n` : "";
}

/* ============================================================================ the backup file */

/** Write every record of a store to a compressed file of JSON lines. Returns { counts, bytes } */
async function writeBackup(/** @type {FileDocs} */ docs, /** @type {string} */ file, /** @type {{ now?: number }} */ { now = Date.now() } = {}) {
  const tmp = `${file}.tmp`;
  const gz = zlib.createGzip({ level: 6 });
  const sink = fs.createWriteStream(tmp, { mode: 0o600 });
  const closed = once(sink, "close");
  // a full disk ends the file, not the compressor: waiting for "drain" alone, the backup (and every later one) hung for good
  const broken = closed.then(() => {
    throw new Error("the backup file closed before it was complete");
  });
  broken.catch(() => {});
  gz.pipe(sink);
  /** @type {Record<string, number>} */ const counts = { doc: 0, log: 0, item: 0, cold: 0, own: 0 };
  const sum = crypto.createHash("sha256");
  const put = async (/** @type {Obj} */ obj) => {
    const line = `${JSON.stringify(obj)}\n`;
    sum.update(line);
    if (!gz.write(line)) await Promise.race([once(gz, "drain"), broken]);
  };
  try {
    await put({
      kind: "meta",
      app: "DrishtiAI",
      format: FORMAT,
      at: iso(now),
      store: docs.kind || "",
    });
    await docs.dump(async (e) => {
      if (!e || e.v === undefined || e.v === null) return;
      counts[e.kind] = (counts[e.kind] || 0) + 1;
      await put(e);
    });
    await put({ kind: "sum", sha256: sum.copy().digest("hex") }); // of every line above it (2 Jan 2027)
    await put({ kind: "end", counts });
    gz.end();
    await closed;
  } catch (err) {
    gz.destroy();
    sink.destroy();
    try {
      fs.unlinkSync(tmp);
    } catch (_) {
      /* nothing was written */
    }
    throw err;
  }
  fs.renameSync(tmp, file);
  return { counts, bytes: fs.statSync(file).size };
}

async function eachLine(/** @type {string} */ file, /** @type {(e: any, line: string) => void} */ fn) {
  const rl = readline.createInterface({
    input: fs.createReadStream(file).pipe(zlib.createGunzip()),
    crlfDelay: Infinity,
  });
  for await (const line of rl) {
    if (!line) continue;
    await fn(JSON.parse(line), line);
  }
}

/** Read a backup through without changing anything: is it whole, and what is in it? */
async function inspect(/** @type {string} */ file) {
  let meta = /** @type {Obj | null} */ (null);
  let end = /** @type {Obj | null} */ (null);
  /** @type {Record<string, number>} */ const counts = { doc: 0, log: 0, item: 0, cold: 0, own: 0 };
  /** @type {Record<string, Set<string>>} */ const names = {
    doc: new Set(),
    log: new Set(),
    item: new Set(),
    cold: new Set(),
    own: new Set(),
  };
  const sum = crypto.createHash("sha256");
  let same = true; // a file from before 2 Jan 2027 holds no sum: then only the counts are compared
  await eachLine(file, (/** @type {Obj} */ e, line) => {
    if (e.kind === "sum") same = e.sha256 === sum.copy().digest("hex");
    sum.update(`${line}\n`);
    if (e.kind === "meta") meta = e;
    else if (e.kind === "end") end = e;
    else if (counts[e.kind] !== undefined) {
      counts[e.kind] += 1;
      names[e.kind].add(/** @type {string} */ (e.name));
    }
  });
  const whole = Boolean(same && meta && end && ["doc", "log", "item", "cold", "own"].every((k) => (/** @type {Record<string, number>} */ (/** @type {Obj} */ (end).counts)[k] || 0) === counts[k]));
  return {
    whole,
    meta,
    counts,
    names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k, [...v].sort()])),
  };
}

/**
 * Put a backup's records into a store. The file is read through first: a file that is cut short changes nothing.
 * Documents, lists and recorded sessions replace what is there (record by record; what the backup does not hold is left
 * alone). A log is only restored into an EMPTY log, so entries are never doubled.
 * @param opts - { dryRun, only: ["doc","log","item","cold"] }
 * @returns {Promise<RestoreResult>}
 */
async function restore(/** @type {string} */ file, /** @type {MongoDocs | FileDocs} */ docs, /** @type {{ dryRun?: boolean, only?: string[] | null }} */ { dryRun = false, only = null } = {}) {
  const seen = await inspect(file);
  if (!seen.whole) throw new Error("This backup file is incomplete (it has no proper end): nothing was changed.");
  if (/** @type {Obj} */ (seen.meta).format !== FORMAT) throw new Error(`This backup is of format ${/** @type {Obj} */ (seen.meta).format}; this server reads format ${FORMAT}.`);
  const want = (/** @type {string} */ k) => !only || only.includes(k);
  /** @type {Done} */ const done = { doc: 0, log: 0, item: 0, cold: 0, own: 0, skippedLogs: [] };
  if (dryRun) return { ...seen, dryRun: true, done };
  /** @type {Map<string, boolean>} */ const logOpen = new Map(); // log name → may it be restored (was empty at the start)
  /** @type {Parameters<FileDocs["putItems"]>[1]} */ let batch = [];
  let batchName = "";
  const flushItems = () => {
    if (batch.length) docs.putItems(batchName, batch);
    batch = [];
  };
  await eachLine(file, async (/** @type {Line} */ e) => {
    if (e.kind === "doc" && SHELF_INDEX.includes(e.name)) return; // its shelf is not in this file: it is filled again
    if (e.kind === "doc" && want("doc")) {
      docs.write(e.name, e.v);
      done.doc += 1;
    } else if (e.kind === "item" && want("item")) {
      if (e.name !== batchName || batch.length >= 500) {
        flushItems();
        batchName = e.name;
      }
      batch.push(/** @type {Parameters<FileDocs["putItems"]>[1][number]} */ (e.v));
      done.item += 1;
    } else if (e.kind === "cold" && want("cold")) {
      await docs.coldPut(e.name, /** @type {string} */ (e.id), e.v);
      done.cold += 1;
    } else if (e.kind === "own" && want("own")) {
      if (typeof (/** @type {Own} */ (docs).ownPut) !== "function") return; // the file store keeps these in files of its own
      await /** @type {MongoDocs} */ (docs).ownPut(e.name, /** @type {string} */ (e.id), e.v);
      done.own += 1;
    } else if (e.kind === "log" && want("log")) {
      if (!logOpen.has(e.name)) {
        const empty = docs.tail(e.name, 1).length === 0;
        logOpen.set(e.name, empty);
        if (!empty) done.skippedLogs.push(e.name);
      }
      if (logOpen.get(e.name)) {
        docs.append(e.name, e.v);
        done.log += 1;
      }
    }
  });
  flushItems();
  if ((await docs.flush({ timeoutMs: 120000 })) === false) throw new Error("the database did not take every record in two minutes: run the restore again (it can be repeated safely).");
  return { ...seen, dryRun: false, done };
}

/* ============================================================================ the service */

class Vault {
  /**
   * @param docs      the record store
   * @param dataDir   server/data: backups are kept in its "backups" folder
   * @param recorder  the market recorder (status(), csv(date), _index()), optional
   */
  constructor(/** @type {ConstructorArgs} */ { docs, dataDir, recorder = null, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.dir = path.join(dataDir, "backups");
    this.recorder = recorder;
    this.now = now;
    this.log = log;
    this._job = null;
    this._rev = 0;
    this.lastError = "";
  }

  settings() {
    const s = this.docs.read(SETTINGS, null) || {};
    return {
      auto: s.auto !== false && DEFAULTS.auto,
      keep: Number.isInteger(s.keep) && s.keep >= 1 && s.keep <= 30 ? s.keep : DEFAULTS.keep,
    };
  }

  setSettings(/** @type {{ auto?: boolean, keep?: number }} */ input = {}) {
    const cur = this.settings();
    const next = {
      auto: typeof input.auto === "boolean" ? input.auto : cur.auto,
      keep: Number.isInteger(input.keep) && Number(input.keep) >= 1 && Number(input.keep) <= 30 ? Number(input.keep) : cur.keep,
    };
    this.docs.write(SETTINGS, next);
    this._rev += 1;
    this._prune();
    return next;
  }

  fingerprint() {
    const l = this.list();
    return `${this._rev}|${l.length}|${l[0] ? l[0].file : ""}|${this._job ? `${this._job.startedAt}|${this._job.finishedAt || ""}` : ""}`;
  }

  /* --------------------------------------------------------------------------- backups */
  /** The backups on the server's disk, newest first. */
  list() {
    /** @type {string[]} */ let files = [];
    try {
      files = fs.readdirSync(this.dir).filter((f) => FILE_RE.test(f));
    } catch (_) {
      return [];
    }
    return files
      .map((f) => {
        const st = fs.statSync(path.join(this.dir, f));
        // when it was made is in its name (India time): a copied or touched file keeps its true age
        const m = /** @type {RegExpExecArray} */ (/(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})/.exec(f));
        return {
          file: f,
          bytes: st.size,
          at: new Date(Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}+05:30`)).toISOString(),
        };
      })
      .sort((a, b) => (a.file < b.file ? 1 : -1));
  }

  /** The full path of a backup, or null when the name is not one of ours (nothing else can be read through this). */
  pathOf(/** @type {string} */ file) {
    if (!FILE_RE.test(String(file))) return null;
    const p = path.join(this.dir, file);
    return fs.existsSync(p) ? p : null;
  }

  remove(/** @type {string} */ file) {
    const p = this.pathOf(file);
    if (!p) return false;
    fs.unlinkSync(p);
    this._rev += 1;
    return true;
  }

  _prune() {
    const keep = this.settings().keep;
    for (const b of this.list().slice(keep)) {
      try {
        fs.unlinkSync(path.join(this.dir, b.file));
      } catch (_) {
        /* already gone */
      }
    }
  }

  /** Half-written backups of a server that stopped in the middle of one: nothing ever finished or removed them. */
  _sweep() {
    /** @type {string[]} */ let names = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch (_) {
      return;
    }
    for (const n of names) if (/^drishtiai-backup-.*\.tmp$/.test(n)) fs.rmSync(path.join(this.dir, n), { force: true });
  }

  /** Make a backup now. One at a time. Resolves with { file, bytes, counts }. */
  backup(/** @type {{ trigger?: string }} */ { trigger = "you asked" } = {}) {
    if (this._job && !this._job.finishedAt) return this._job.promise;
    this._sweep();
    const now = this.now();
    const stamp = istStamp(now);
    const file = `drishtiai-backup-${stamp.slice(0, 10)}-${stamp.slice(11, 19).replace(/:/g, "")}.ndjson.gz`;
    fs.mkdirSync(this.dir, { recursive: true });
    /** @type {Job} */ const job = {
      trigger,
      file,
      startedAt: iso(now),
      finishedAt: null,
      error: "",
      bytes: 0,
      counts: null,
    };
    this._job = job;
    this._rev += 1;
    job.promise = writeBackup(this.docs, path.join(this.dir, file), { now })
      .then((r) => {
        job.bytes = r.bytes;
        job.counts = r.counts;
        this.lastError = "";
        this._prune();
        this.log.log(`[vault] backup ${file}: ${Math.round(r.bytes / 1024)} KB (${r.counts.doc} records, ${r.counts.item} list items, ${r.counts.cold} recorded sessions, ${r.counts.own || 0} uploaded files and conversations, ${r.counts.log} log entries) — ${trigger}`);
        return { file, bytes: r.bytes, counts: r.counts };
      })
      .catch((err) => {
        job.error = err.message || String(err);
        this.lastError = `${iso(this.now())} ${job.error}`;
        this.log.error(`[vault] backup failed: ${job.error}`);
        throw err;
      })
      .finally(() => {
        job.finishedAt = iso(this.now());
        this._rev += 1;
      });
    job.promise.catch(() => {});
    return job.promise;
  }

  /**
   * Once a week the newest backup is opened and read through to its end (30 Dec 2026: a backup nobody has opened is a hope): is
   * the file whole, and does it hold what it says? Nothing is restored. The answer is kept beside the settings, for Site health.
   * Returns { file, at, ok, text } or null when none is due
   */
  async rehearse(/** @type {{ force?: boolean }} */ { force = false } = {}) {
    const newest = this.list()[0];
    const last = this.rehearsal();
    if (!newest || (!force && last && last.ok && this.now() - Date.parse(last.at) < REHEARSE_MS)) return null;
    let r;
    try {
      const x = await inspect(path.join(this.dir, newest.file));
      const n = Object.values(x.counts).reduce((a, b) => a + b, 0);
      const ok = x.whole && /** @type {Obj} */ (x.meta).format === FORMAT && n > 0;
      r = { ok, text: ok ? `${n.toLocaleString("en-IN")} records read` : x.whole ? "it holds nothing this server can restore" : "it is cut short" };
    } catch (err) {
      r = { ok: false, text: `it could not be read (${err.message || err})` };
    }
    r = { file: newest.file, at: iso(this.now()), ...r };
    this.docs.write(REHEARSAL, r);
    this._rev += 1;
    this.log[r.ok ? "log" : "error"](`[vault] the backup ${newest.file} was opened and read: ${r.text}`);
    return r;
  }

  /** The last rehearsal, or null. */
  rehearsal() {
    return this.docs.read(REHEARSAL, null);
  }

  /** For the supervisor: why a backup is due, or "". */
  due() {
    if (!this.settings().auto) return "";
    if (this._job && !this._job.finishedAt) return "";
    const last = this.list()[0];
    if (!last) return "no backup has been made yet";
    const read = this.rehearsal();
    if (read && !read.ok && read.file === last.file) return `the newest backup is no good: ${read.text}`;
    return this.now() - Date.parse(last.at) > STALE_MS ? `the newest backup is from ${last.at.slice(0, 10)}` : "";
  }

  /* --------------------------------------------------------------------------- downloads */
  items(/** @type {string} */ name) {
    if (!NAME_RE.test(String(name))) return null;
    return this.docs.items(name);
  }

  collectionCsv(/** @type {string} */ name) {
    const items = this.items(name);
    if (!items || name === "robot_history") return null; // the price history has its own, streamed, downloads
    return toCsv(items);
  }

  /** The stored price history: the stocks held, and one stock's bars as a spreadsheet (null when it is not stored). */
  historySymbols() {
    return this.docs
      .items("robot_history")
      .map((r) => r.id)
      .sort();
  }

  historyCsv(/** @type {string} */ symbol, /** @type {boolean} */ header = true) {
    const rec = this.docs.items("robot_history").find((r) => r.id === symbol);
    return rec ? barsCsv(symbol, unpack(rec), header) : null;
  }

  /** A record as it is stored: { type, body } or null. The accounts-and-settings record is not served one by one. */
  doc(/** @type {string} */ name) {
    if (!DOC_RE.test(String(name)) || name.includes("..") || PRIVATE_DOC.test(name)) return null;
    const v = this.docs.read(name, undefined);
    if (v === undefined || v === null) return null;
    return name.endsWith(".md")
      ? { type: "text/markdown; charset=utf-8", body: String(v) }
      : {
          type: "application/json; charset=utf-8",
          body: JSON.stringify(v, null, 1),
        };
  }

  log_(/** @type {string} */ name) {
    if (!Object.keys(LOGS).includes(name)) return null;
    return this.docs
      .tail(name, 1e9)
      .map((v) => JSON.stringify(v))
      .join("\n");
  }

  /** Everything that can be downloaded, grouped, with how much there is of each. */
  async datasets() {
    /** @type {Shape2[]} */ const out = [];
    const kb = (/** @type {number} */ n) => Math.round(n / 1024);
    // the recorded tape
    if (this.recorder) {
      const st = this.recorder.status();
      out.push({
        id: "tape",
        group: "Recorded market data",
        title: "Recorded tape: every stock, every minute",
        what: st.what,
        rows: st.stored.sessions,
        unit: "sessions",
        kb: st.stored.kb,
        links: st.stored.sessions
          ? [
              {
                label: "All sessions (CSV, compressed)",
                href: "/api/admin/vault/tape.csv.gz",
              },
            ]
          : [],
        days: st.days.map((d) => ({
          date: d.date,
          minutes: d.taken,
          kb: d.kb,
          href: `/api/admin/vault/tape/${d.date}`,
        })),
      });
    }
    // the option tape (4 Dec 2026)
    if (/** @type {Watched} */ (this).options) {
      const st = /** @type {Recorded} */ (/** @type {Watched} */ (this).options).status();
      out.push({
        id: "options",
        group: "Recorded market data",
        title: "Recorded option chains: indices every minute, F&O stocks every 5 minutes",
        what: st.what,
        rows: st.stored.sessions,
        unit: "sessions",
        kb: st.stored.kb,
        links: st.stored.sessions ? [{ label: "All sessions' chain summaries (CSV, compressed)", href: "/api/admin/vault/options.csv.gz" }] : [],
        days: st.days.map((d) => ({ date: d.date, minutes: d.readings, kb: d.kb, href: `/api/admin/vault/options/${d.date}` })),
      });
    }
    // every list
    const names = new Set(Object.keys(LISTS));
    try {
      const { COLLECTIONS } = require("./docs");
      COLLECTIONS.forEach((n) => names.add(n));
    } catch (_) {
      /* the known ones stand */
    }
    for (const name of names) {
      const items = this.docs.items(name);
      const info = LISTS[name] || {
        group: "Other records",
        title: name,
        what: "",
      };
      if (name === "robot_history") {
        const bars = items.reduce((a, r) => a + (r.n || 0), 0);
        out.push({
          id: name,
          group: info.group,
          title: info.title,
          what: info.what,
          rows: bars,
          unit: "bars",
          kb: kb(items.reduce((a, r) => a + (r.z ? r.z.length : 0), 0)),
          stocks: items.map((r) => r.id).sort(),
          links: items.length
            ? [
                {
                  label: "All stocks (CSV, compressed)",
                  href: "/api/admin/vault/history.csv.gz",
                },
              ]
            : [],
        });
        continue;
      }
      out.push({
        id: name,
        group: info.group,
        title: info.title,
        what: info.what,
        rows: items.length,
        unit: "records",
        kb: null,
        links: items.length
          ? [
              {
                label: "CSV",
                href: `/api/admin/vault/collection/${name}?format=csv`,
              },
              {
                label: "JSON",
                href: `/api/admin/vault/collection/${name}?format=json`,
              },
            ]
          : [],
      });
    }
    // every record (document) and log
    /** @type {Set<string>} */ const seen = new Set();
    await this.docs.dump(
      async (e) => {
        if (e.kind === "log") {
          const key = `log:${e.name}`;
          const cur = seen.has(key) ? out.find((x) => x.id === key) : null;
          if (cur) cur.rows += 1;
          else {
            seen.add(key);
            out.push({
              id: key,
              group: "Other records",
              title: e.name === "trading/audit" ? "Trading audit log" : e.name === "riskguardian/audit" ? "Risk Guardian: audit log (every stop placed, moved or cancelled, every square-off)" : e.name === "chattrade/audit" ? "Chat Trade: audit log (every message, model call, check, card, press and order, hash-chained)" : `Log: ${e.name}`,
              what: "",
              rows: 1,
              unit: "entries",
              kb: null,
              links: [
                {
                  label: "JSON lines",
                  href: `/api/admin/vault/log?name=${encodeURIComponent(e.name)}`,
                },
              ],
            });
          }
        } else if (e.kind === "doc" && !PRIVATE_DOC.test(e.name) && DOC_RE.test(e.name)) {
          const info = DOCS[e.name] || {
            group: "Other records",
            title: e.name,
            what: "",
          };
          const size = typeof e.v === "string" ? e.v.length : JSON.stringify(e.v).length;
          out.push({
            id: `doc:${e.name}`,
            group: info.group,
            title: info.title,
            what: info.what,
            name: e.name,
            rows: 1,
            unit: "record",
            kb: Math.max(1, kb(size)),
            links: [
              {
                label: e.name.endsWith(".md") ? "Text" : "JSON",
                href: `/api/admin/vault/doc?name=${encodeURIComponent(e.name)}`,
              },
            ],
          });
        }
      },
      { light: true },
    );
    return GROUPS.map((g) => ({
      group: g,
      items: out.filter((/** @type {Shape2} */ x) => x.group === g).sort((/** @type {Shape2} */ a, /** @type {Shape2} */ b) => (a.title < b.title ? -1 : 1)),
    })).filter((g) => g.items.length);
  }

  status() {
    const list = this.list();
    return {
      settings: this.settings(),
      backups: list.map((b) => ({
        ...b,
        href: `/api/admin/vault/backups/${b.file}`,
      })),
      last: list[0] || null,
      rehearsal: this.rehearsal(),
      totalKb: Math.round(list.reduce((a, b) => a + b.bytes, 0) / 1024),
      where: "on the server's disk (data/backups)",
      store: this.docs.kind || "files",
      job: this._job
        ? {
            trigger: this._job.trigger,
            file: this._job.file,
            startedAt: this._job.startedAt,
            finishedAt: this._job.finishedAt,
            error: this._job.error,
            bytes: this._job.bytes,
            counts: this._job.counts,
          }
        : null,
      restore: "A restore is done with the server stopped, from a terminal on it:  node server/restore.js data/backups/<file>   (add --dry-run to see what a file holds without changing anything).",
      holds:
        "Everything in the database: every record, list and log, and every recorded session. Your settings and accounts are in it too — the secrets inside stay encrypted and the key files are not in the backup — so keep the file private. Caches that download again are left out.",
      error: this.lastError,
    };
  }
}

module.exports = {
  Vault,
  writeBackup,
  restore,
  inspect,
  toCsv,
  flatten,
  FILE_RE,
  SETTINGS,
  LISTS,
};

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./docs").MongoDocs>} MongoDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./recorder").Recorder>} Recorder */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./chattrade/controls").ScreenLinkOut} ScreenLinkOut */
/** @typedef {import("./types/records").Stored} ReadAuditRow */
/** @typedef {import("./types/records").Stored} ReadSettings */
/** @typedef {import("./types/records").Stored} ReadUsers */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {{ kind: string, app?: string, format?: number, at?: string, store?: string, name?: string, v?: import("./types/records").Stored, counts?: Record<string, number>, id?: string, sha256?: string }} Obj  one line of a backup */
/** @typedef {Obj & { name: string }} Line  a line that holds a record */
/** @typedef {{ email: string, addedBy: string, addedAt: string, role?: string, madeSuperBy?: string, madeSuperAt?: string }} Admin */
/** @typedef {{ settings?: ReadSettings, admins?: Admin[], users?: ReadUsers, audit?: ReadAuditRow[], requests?: unknown[], market?: MarketService, trading?: TradingService, id?: string, name?: string, size?: number, data?: { $b64: string }, owner?: string, messages?: { role: string, text: string }[] }} Shape */
/** @typedef {{ doc: number, log: number, item: number, cold: number, own: number, skippedLogs: string[] }} Done  what a restore put back */
/** @typedef {{ ownPut?: unknown }} Own */
/** @typedef {Vault & { options?: Recorded }} Watched  app.js adds options */
/** @typedef {{ status: () => { what: string, stored: { sessions: number, kb: number }, days: { date: string, readings: number, kb: number }[] } }} Recorded  the option recorder */
/** @typedef {{ docs: FileDocs, dataDir: string, recorder?: Recorder | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ id: string, group: string, title: string, what: string, rows: number, unit: string, kb: number | null, links: ScreenLinkOut[], days?: unknown[], stocks?: unknown[], name?: string }} Shape2 */
/** @typedef {{ trigger: string, file: string, startedAt: string, finishedAt: string | null, error: string, bytes: number, counts: WriteBackupCounts | null, promise?: Promise<unknown> }} Job */
/** @typedef {NonNullable<NonNullable<Awaited<ReturnType<typeof writeBackup>>>["counts"]>} WriteBackupCounts */
/** @typedef {Awaited<ReturnType<typeof inspect>> & { dryRun: boolean, done: Done }} RestoreResult */
