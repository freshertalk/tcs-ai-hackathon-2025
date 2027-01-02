"use strict";
// The change-over to a backup that stage.js has put beside the present data, and the way back. docs/architecture/87-backup-and-move.md
//
// It runs as a program of its own BEFORE the server starts (atStart, called first thing by server/index.js; or from the terminal with the
// server stopped), because the running server holds its records in memory and would write them over the new ones.
//
// Nothing is copied or deleted: collections and files are RENAMED, the present ones to "zz_old_<stamp>_…" and data/clone/old/<stamp>.
// That takes seconds. Each step looks at what is there before it acts, so a server that stops in the middle does the rest at its next
// start: data/clone/plan.json says how far it is. The way back is the same the other way round.
//
// After a change-over the server is in STANDBY (standby.js): it sends nothing by itself until the owner says it is the live one.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { standIn } = require("./standby");

const KEEP_HERE = new Set(["backups", "clone", "trading.lease", "last-stop.json", "last-crash.json"]);
const planFile = (/** @type {string} */ dataDir) => path.join(dataDir, "clone", "plan.json");

/** @returns {Plan | null} */
function readPlan(/** @type {string} */ dataDir) {
  try {
    return JSON.parse(fs.readFileSync(planFile(dataDir), "utf8"));
  } catch (_) {
    return null;
  }
}
function writeSafely(/** @type {string} */ file, /** @type {string} */ text) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(`${file}.tmp`, "w", 0o600);
  fs.writeSync(fd, text);
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(`${file}.tmp`, file);
}
const savePlan = (/** @type {string} */ dataDir, /** @type {Plan} */ plan) => writeSafely(planFile(dataDir), JSON.stringify(plan, null, 1));

/** Is there a change waiting? "forward", "back" or "". */
const waiting = (/** @type {Plan | null} */ p) => (!p ? "" : p.state === "go" || p.state === "going" ? "forward" : p.state === "back" || p.state === "going-back" ? "back" : "");

const names = async (/** @type {any} */ db) => new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((/** @type {{ name: string }} */ c) => c.name));
const entries = (/** @type {string} */ dir) => {
  try {
    return fs.readdirSync(dir);
  } catch (_) {
    return [];
  }
};

/** Moves every live collection in `list` to `<to>name`, and then every `<from>name` of `come` to its plain name. Can be repeated. */
async function swapCollections(/** @type {any} */ db, /** @type {string[]} */ list, /** @type {string} */ to, /** @type {string[]} */ come, /** @type {string} */ from) {
  const have = await names(db);
  const move = async (/** @type {string} */ a, /** @type {string} */ b) => {
    if (!have.has(a) || have.has(b)) return;
    await db.collection(a).rename(b);
    have.delete(a);
    have.add(b);
  };
  for (const n of list) await move(n, to + n);
  for (const n of come) await move(from + n, n);
}

/** The same with the files right under server/data. */
function swapFiles(/** @type {string} */ dataDir, /** @type {string} */ to, /** @type {string} */ from) {
  fs.mkdirSync(to, { recursive: true, mode: 0o700 });
  const mark = path.join(to, ".all-here"); // written once everything old is put away: after it, what lies in data is the new
  if (!fs.existsSync(mark)) {
    for (const e of entries(dataDir)) if (!KEEP_HERE.has(e) && !fs.existsSync(path.join(to, e))) fs.renameSync(path.join(dataDir, e), path.join(to, e));
    fs.writeFileSync(mark, "");
  }
  for (const e of entries(from)) if (e !== ".all-here" && !fs.existsSync(path.join(dataDir, e))) fs.renameSync(path.join(from, e), path.join(dataDir, e));
}

/** server/.env with the backup's settings in it; the server's own lines (address, port, database) stay as they are. */
function envWith(/** @type {string} */ text, /** @type {Record<string, string>} */ set) {
  // a key kept in .env would win over the key file that came with the backup: unless the backup brings one too, the line goes
  const gone = ["SETTINGS_KEY", "SESSION_SECRET"];
  const lines = text.split(/\r?\n/).filter((l) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(l);
    return !m || (!(m[1] in set) && !gone.includes(m[1]));
  });
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  // server/env.js takes a value in quotes as it stands, whatever is between them
  for (const [k, v] of Object.entries(set)) if (!/[\r\n]/.test(v)) lines.push(`${k}="${v}"`);
  return `${lines.join("\n")}\n`;
}

/**
 * Carries a waiting plan through. `db` is the connected database, or null for a server that keeps its records in files.
 * @returns {Promise<Plan>}
 */
async function carry(/** @type {Here} */ { db, dataDir, envFile, now = Date.now() }) {
  const plan = readPlan(dataDir);
  const way = waiting(plan);
  if (!plan || !way) throw new Error("No import is waiting.");
  const at = (/** @type {string} */ where) => path.join(dataDir, "clone", where, plan.stamp);
  const oldEnv = `${at("old")}.env`;
  if (way === "forward") {
    if (plan.state === "go") {
      // everything must be there before the first thing moves
      if (db) {
        const have = await names(db);
        const lost = plan.collections.filter((c) => !have.has(`zz_new_${plan.stamp}_${c}`));
        if (lost.length) throw new Error(`The prepared data is not complete (${lost.length} collections are missing). Nothing was changed; do the import again.`);
        plan.old = [...have].filter((n) => !/^zz_(new|old)_/.test(n) && !n.startsWith("system."));
      }
      if (!fs.existsSync(path.join(at("new"), "settings.key"))) throw new Error("The prepared files are not there. Nothing was changed; do the import again.");
      fs.mkdirSync(path.dirname(oldEnv), { recursive: true, mode: 0o700 });
      if (fs.existsSync(envFile)) fs.copyFileSync(envFile, oldEnv);
      standIn(dataDir, { since: new Date(now).toISOString(), why: "import", made: plan.made }); // before anything new can start
      plan.state = "going";
      savePlan(dataDir, plan);
    }
    if (db) await swapCollections(db, plan.old || [], `zz_old_${plan.stamp}_`, plan.collections, `zz_new_${plan.stamp}_`);
    swapFiles(dataDir, at("old"), at("new"));
    let set = {};
    try {
      set = JSON.parse(fs.readFileSync(`${at("new")}.env.json`, "utf8"));
    } catch (_) {
      /* done before the stop */
    }
    if (fs.existsSync(`${at("new")}.env.json`)) {
      const was = fs.existsSync(oldEnv) ? fs.readFileSync(oldEnv, "utf8") : "";
      writeSafely(envFile, envWith(was, set));
    }
    plan.state = "done";
  } else {
    if (plan.state === "back") {
      if (db) {
        const have = await names(db);
        plan.now = [...have].filter((n) => !/^zz_(new|old)_/.test(n) && !n.startsWith("system."));
      }
      plan.state = "going-back";
      savePlan(dataDir, plan);
    }
    const aside = `${at("old")}-undone`;
    if (db) await swapCollections(db, plan.now || [], `zz_new_${plan.stamp}_`, plan.old || [], `zz_old_${plan.stamp}_`);
    swapFiles(dataDir, aside, at("old"));
    if (fs.existsSync(oldEnv)) writeSafely(envFile, fs.readFileSync(oldEnv, "utf8"));
    plan.state = "undone";
  }
  plan.doneAt = new Date(now).toISOString();
  savePlan(dataDir, plan);
  for (const dir of [at("new"), `${at("old")}-undone`]) fs.rmSync(path.join(dir, ".all-here"), { force: true });
  fs.rmSync(`${at("new")}.env.json`, { force: true });
  return plan;
}

/** The data from before an import (or the import that was taken back), removed for good: only the owner asks for this. */
async function forget(/** @type {{ db: any, dataDir: string }} */ { db, dataDir }) {
  const plan = readPlan(dataDir);
  if (!plan || !["done", "undone"].includes(plan.state)) return 0;
  const pre = plan.state === "done" ? `zz_old_${plan.stamp}_` : `zz_new_${plan.stamp}_`;
  let n = 0;
  if (db) for (const c of await names(db)) if (c.startsWith(pre)) n += (await db.collection(c).drop()) ? 1 : 0;
  for (const p of [`old/${plan.stamp}`, `old/${plan.stamp}-undone`, `old/${plan.stamp}.env`, `new/${plan.stamp}`]) fs.rmSync(path.join(dataDir, "clone", p), { recursive: true, force: true });
  plan.state = plan.state === "done" ? "kept" : "gone";
  savePlan(dataDir, plan);
  return n;
}

/**
 * First thing when the server starts: is a change-over waiting? Then a program of its own does it while this one waits. Without one this is
 * a look at one small file. A change-over that fails leaves the data that was in use (each step is a rename) and is not tried for ever.
 */
function atStart(/** @type {string} */ dataDir, /** @type {{ log?: Pick<Console, "log" | "error">, spawn?: typeof spawnSync }} */ { log = console, spawn = spawnSync } = {}) {
  const plan = readPlan(dataDir);
  const way = waiting(plan);
  if (!plan || !way) return "";
  log.log(`[clone] ${way === "forward" ? "the prepared backup takes its place" : "the data from before the import comes back"}…`);
  const r = spawn(process.execPath, [__filename, "--carry"], { stdio: "inherit", timeout: 10 * 60000, env: process.env });
  if (r.status === 0) return way;
  const p = readPlan(dataDir) || plan;
  if (p.state === "go" || p.state === "back") {
    // nothing had moved yet: the present data stays in use
    p.failed = `It could not begin (${new Date().toISOString()}). Nothing was changed.`;
    p.state = p.state === "go" ? "ready" : "done";
    savePlan(dataDir, p);
    log.error("[clone] the change-over could not begin; the server starts with the data it had");
    return "";
  }
  // half done: starting now would show a mixture. The next start goes on where this one stopped
  throw new Error("The change-over to the imported data was interrupted. It goes on at the next start.");
}

async function main() {
  require("../env").loadEnv();
  const dataDir = path.join(__dirname, "..", "data");
  const envFile = path.join(__dirname, "..", ".env");
  /** @type {any} */ let client = null;
  try {
    if (process.env.MONGO_URI) {
      client = new (require("mongodb").MongoClient)(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
      await client.connect();
    }
    const plan = await carry({ db: client ? client.db(process.env.MONGO_DB || "stock-trading") : null, dataDir, envFile });
    console.log(`[clone] done: ${plan.state}`);
  } finally {
    if (client) await client.close();
  }
}

if (require.main === module) {
  main().then(
    () => process.exit(0),
    (err) => {
      console.error(`[clone] ${err && err.message ? err.message : err}`);
      process.exit(1);
    },
  );
}

module.exports = { readPlan, savePlan, waiting, carry, forget, atStart, envWith, writeSafely };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./stage").Plan & { now?: string[], failed?: string }} Plan */
/** @typedef {{ db: any, dataDir: string, envFile: string, now?: number }} Here */
