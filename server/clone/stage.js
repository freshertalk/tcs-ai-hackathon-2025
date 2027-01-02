"use strict";
// A whole backup brought onto this server, BESIDE what is here. docs/architecture/87-backup-and-move.md
//
//   check()    reads the file to its end, changes nothing, and says what is in it and what stands in the way
//   prepare()  writes its records into collections of their own ("zz_new_<stamp>_<name>") and its files into data/clone/new/<stamp>,
//              then reads everything back and compares it with the file: the clone check. What is in use is not touched
//   The change-over itself is apply.js: it renames, before the server starts, and can be taken back.
//
// Why collections beside, and not a database beside: the database's user is often allowed only this one database.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const F = require("./format");
const D = require("./dump");
const { decrypt } = require("../crypto");

const BATCH = 8 << 20;
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,80}$/;
/** Settings of server/.env that belong to the server they are on: the ones already here stay. */
const ITS_OWN = ["MONGO_URI", "MONGO_DB", "HOST", "PORT", "PUBLIC_ORIGIN", "ALLOWED_HOSTS", "TRUST_PROXY", "NODE_ENV", "MEMORY_LIMIT_MB", "SETUP_TOKEN"];

/** May this path be written under the target folder? Names as the server itself makes them; never up, never absolute. */
function safePath(/** @type {unknown} */ p) {
  const s = String(p || "");
  if (!s || s.length > 300 || s.startsWith("/") || /[\\\0:]/.test(s)) return false;
  return s.split("/").every((x) => x && x !== "." && x !== ".." && x.length <= 120);
}

const freeOf = (/** @type {string} */ dir) => {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch (_) {
    return Infinity;
  }
};

/** Is the code here at least as new as the backup's? true, false, or null when git cannot say. */
function codeHas(/** @type {string} */ root, /** @type {unknown} */ commit) {
  if (!/^[0-9a-f]{7,40}$/.test(String(commit || ""))) return Promise.resolve(null);
  return new Promise((/** @type {(v: boolean | null) => void} */ done) =>
    execFile("git", ["-C", root, "merge-base", "--is-ancestor", String(commit), "HEAD"], { timeout: 10000 }, (err) => done(!err ? true : /** @type {any} */ (err).code === 1 ? false : null)),
  );
}

/**
 * Reads every frame and hands each on; counts them as dump.js did and, at the end, compares with the file's own last word.
 * @param {string} file
 * @param {string} pass
 * @param {Hands} hands
 * @param {{ maxBytes?: number, onBytes?: (n: number) => void }} [o]
 */
async function walk(file, pass, hands, o = {}) {
  /** @type {any} */ let first = null;
  /** @type {any} */ let end = null;
  /** @type {any} */ let keys = null;
  /** @type {Record<string, string>} */ let env = {};
  /** @type {{ name: string, options: any, indexes: any[], ids: Map<string, string> }[]} */ const cols = [];
  /** @type {Map<string, string>} */ const files = new Map();
  /** @type {{ path: string, at: number, h: crypto.Hash } | null} */ let open = null;
  const bad = () => F.wrong("damaged", "This backup file does not hold what it says. Nothing was changed.");
  for await (const { letter, what, body } of F.readFrames(file, pass, o)) {
    if (end || (!first && letter !== "M")) throw bad();
    if (letter === "M") first = what;
    else if (letter === "K") keys = what;
    else if (letter === "E") env = what || {};
    else if (letter === "C") {
      if (what.c !== cols.length || !NAME.test(what.name) || D.OURS.test(what.name) || what.name.startsWith("system.") || cols.some((c) => c.name === what.name)) throw bad();
      const c = { name: what.name, options: what.options || {}, indexes: Array.isArray(what.indexes) ? what.indexes : [], ids: new Map() };
      cols.push(c);
      if (hands.collection) await hands.collection(c);
    } else if (letter === "D" || letter === "R" || letter === "X") {
      const c = cols[what.c];
      if (!c) throw bad();
      const id = D.idOf(body);
      if (letter === "X") c.ids.delete(id);
      else {
        if (letter === "D" && c.ids.has(id)) throw bad();
        c.ids.set(id, D.hash(body));
      }
      if (hands.record) await hands.record(letter, c, body);
    } else if (letter === "F") {
      if (!safePath(what.path) || (!open && (what.at !== 0 || files.has(what.path))) || (open && (open.path !== what.path || open.at !== what.at))) throw bad();
      if (!open) open = { path: what.path, at: 0, h: crypto.createHash("sha256") };
      open.h.update(body);
      open.at += body.length;
      if (hands.piece) await hands.piece(what, body);
      if (what.last) {
        files.set(open.path, open.h.digest("binary"));
        open = null;
      }
    } else if (letter === "Z") end = what;
    else throw bad();
  }
  if (!end || open) throw bad();
  const got = Object.fromEntries(cols.map((c) => [c.name, { n: c.ids.size, sha256: D.sumOfAll(c.ids) }]));
  const names = Object.keys(end.collections || {});
  if (names.length !== cols.length || names.some((n) => !got[n] || got[n].n !== end.collections[n].n || got[n].sha256 !== end.collections[n].sha256)) throw bad();
  if (end.files.n !== files.size || end.files.sha256 !== D.sumOfAll(files)) throw bad();
  return { first, end, keys, env, cols, files };
}

/** Every saved secret in the records ("v1.…", server/crypto.js): how many there are, and the records holding one the key does not open. */
function secretsIn(/** @type {unknown} */ v, /** @type {Buffer} */ key, /** @type {{ n: number, closed: number }} */ out) {
  if (typeof v === "string") {
    if (/^v1\.[\w-]{16}\.[\w-]{22}\.[\w-]*$/.test(v)) {
      out.n += 1;
      try {
        decrypt(v, key);
      } catch (_) {
        out.closed += 1;
      }
    }
  } else if (v && typeof v === "object" && !Buffer.isBuffer(v)) for (const x of Object.values(v)) secretsIn(x, key, out);
  return out;
}

/** What a person reads before anything is changed. */
function summary(/** @type {Awaited<ReturnType<typeof walk>>} */ w) {
  const n = Object.values(w.end.collections).reduce((/** @type {number} */ a, /** @type {any} */ c) => a + c.n, 0);
  return { at: w.end.at || w.first.at, commit: String(w.end.commit || "").slice(0, 8), store: w.end.store, collections: w.cols.length, records: n, files: w.files.size, keys: Boolean(w.keys), settings: Object.keys(w.env).filter((k) => !ITS_OWN.includes(k)).sort(), still: w.end.still !== false, left: w.end.left || [] };
}

/** What stands in the way of this backup here: [] when nothing does. */
async function against(/** @type {any} */ about, /** @type {Here} */ here, /** @type {number} */ size) {
  const out = [];
  const store = here.docs && here.docs.kind === "mongodb" ? "mongodb" : "files";
  if (about.store !== store) out.push(about.store === "mongodb" ? "The backup comes from MongoDB, and this server keeps its records in files. Set MONGO_URI in server/.env first." : "The backup comes from a server that keeps its records in files, and this one uses MongoDB.");
  if ((await codeHas(here.root, about.commit)) === false) out.push(`This server's code is older than the backup (made with ${String(about.commit).slice(0, 8)}). Update it first: stock-deploy.`);
  // the records take more room unpacked, and once more while both stand side by side
  if (freeOf(here.dataDir) < size * 6) out.push(`There is too little free disk: about ${Math.ceil((size * 6) / 2 ** 30)} GB are needed.`);
  return out;
}

/** Reads the whole file and changes nothing: { ok, summary, problems }. */
async function check(/** @type {string} */ file, /** @type {string} */ pass, /** @type {Here} */ here, /** @type {{ onBytes?: (n: number) => void }} */ { onBytes } = {}) {
  const w = await walk(file, pass, {}, { onBytes });
  const problems = await against(w.end, here, fs.statSync(file).size);
  return { ok: !problems.length, summary: summary(w), problems };
}

/** Removes what a prepare() left that was never used. Only its own names. */
async function clear(/** @type {Here} */ here, /** @type {string} */ stamp = "") {
  const db = here.docs && here.docs.kind === "mongodb" ? here.docs.db : null;
  if (db) for (const c of await db.listCollections({}, { nameOnly: true }).toArray()) if (c.name.startsWith(`zz_new_${stamp}`)) await db.collection(c.name).drop();
  fs.rmSync(path.join(here.dataDir, "clone", "new", stamp), { recursive: true, force: true });
  if (stamp) fs.rmSync(path.join(here.dataDir, "clone", "new", `${stamp}.env.json`), { force: true });
}

/**
 * Writes the backup beside what is here and compares it, record by record, with the file. Resolves with what apply.js needs (the plan)
 * and the clone check's lines; when a line fails nothing is left behind and the lines say which.
 */
async function prepare(/** @type {string} */ file, /** @type {string} */ pass, /** @type {Here} */ here, /** @type {{ onBytes?: (n: number) => void, now?: number, say?: (step: string) => void }} */ { onBytes, now = Date.now(), say = () => {} } = {}) {
  const db = here.docs && here.docs.kind === "mongodb" ? here.docs.db : null;
  const stamp = new Date(now).toISOString().replace(/\D/g, "").slice(0, 14);
  const dir = path.join(here.dataDir, "clone", "new", stamp);
  await clear(here); // an earlier one that was never finished
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const beside = (/** @type {string} */ name) => `zz_new_${stamp}_${name}`;
  /** @type {any[]} */ let batch = [];
  let size = 0;
  /** @type {string} */ let into = "";
  const flush = async () => {
    if (batch.length) await db.collection(beside(into)).insertMany(batch, { ordered: false, ignoreUndefined: false });
    batch = [];
    size = 0;
  };
  /** @type {{ path: string, fd: number } | null} */ let out = null;
  try {
    say("Reading the backup and writing it beside the present data");
    const w = await walk(
      file,
      pass,
      {
        collection: async (c) => {
          if (!db) throw F.wrong("store", "This server keeps its records in files; the backup comes from MongoDB.");
          await flush();
          await db.createCollection(beside(c.name), c.options);
        },
        record: async (letter, c, raw) => {
          if (c.name !== into || letter !== "D") await flush();
          into = c.name;
          if (letter === "D") {
            batch.push(D.decode(Buffer.from(raw)));
            size += raw.length;
            if (size >= BATCH || batch.length >= 1000) await flush();
          } else {
            const doc = D.decode(Buffer.from(raw));
            const col = db.collection(beside(c.name));
            if (letter === "X") await col.deleteOne({ _id: doc._id });
            else await col.replaceOne({ _id: doc._id }, doc, { upsert: true, ignoreUndefined: false });
          }
        },
        piece: async (what, body) => {
          const to = path.join(dir, what.path);
          if (!out) {
            fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
            out = { path: to, fd: fs.openSync(to, "wx", 0o600) };
          }
          fs.writeSync(out.fd, body);
          if (what.last) {
            fs.closeSync(out.fd);
            out = null;
          }
        },
      },
      { onBytes, maxBytes: freeOf(here.dataDir) },
    );
    await flush();
    const problems = await against(w.end, here, 0);
    if (problems.length) throw F.wrong("cannot", problems.join(" "));
    say("Building the indexes");
    for (const c of w.cols) {
      for (const { v, ns, key, ...rest } of c.indexes) await db.collection(beside(c.name)).createIndex(key, rest);
    }

    say("The clone check: reading everything back");
    /** @type {{ what: string, ok: boolean, text: string }[]} */ const lines = [];
    const back = db ? await D.countAll(db, w.cols.map((c) => ({ name: beside(c.name), as: c.name }))) : {};
    const off = w.cols.filter((c) => back[c.name].n !== w.end.collections[c.name].n || back[c.name].sha256 !== w.end.collections[c.name].sha256).map((c) => c.name);
    const records = Object.values(back).reduce((a, c) => a + c.n, 0);
    lines.push({ what: "Records", ok: !off.length, text: off.length ? `not the same: ${off.join(", ")}` : `${records.toLocaleString("en-IN")} in ${w.cols.length} collections, every one the same byte for byte` });
    /** @type {Map<string, string>} */ const sums = new Map();
    for (const p of walkFiles(dir)) {
      const h = crypto.createHash("sha256");
      for await (const c of fs.createReadStream(path.join(dir, p))) h.update(c);
      sums.set(p, h.digest("binary"));
    }
    const same = sums.size === w.end.files.n && D.sumOfAll(sums) === w.end.files.sha256;
    lines.push({ what: "Files", ok: same, text: same ? `${sums.size} files, every one the same` : "the files are not the same" });
    if (db) {
      const short = [];
      for (const c of w.cols) if ((await db.collection(beside(c.name)).indexes()).length !== c.indexes.length + 1) short.push(c.name);
      lines.push({ what: "Indexes", ok: !short.length, text: short.length ? `missing on ${short.join(", ")}` : "all there" });
    }
    const key = w.keys ? Buffer.from(w.keys.settings, "base64url") : null;
    if (key) {
      const found = { n: 0, closed: 0 };
      if (db) for (const c of w.cols.filter((x) => !x.name.startsWith("cold_"))) for await (const doc of db.collection(beside(c.name)).find({})) secretsIn(doc, key, found);
      else for (const p of sums.keys()) if (p.endsWith(".json")) secretsIn(safeJson(path.join(dir, p)), key, found);
      lines.push({ what: "Saved keys and passwords", ok: !found.closed, text: found.closed ? `${found.closed} of ${found.n} cannot be read` : `${found.n} found, every one readable` });
    } else lines.push({ what: "Saved keys and passwords", ok: false, text: "the two key files are not in this backup" });
    lines.push({ what: "One moment", ok: w.end.still !== false, text: w.end.still !== false ? "nothing was being saved while the backup ended" : "records were still being saved while the backup was made: make a new one" });
    const ok = lines.every((l) => l.ok);
    if (!ok) {
      await clear(here, stamp);
      return { ok, lines, plan: null, summary: summary(w) };
    }
    // the keys go where the server looks for them; the settings of server/.env wait beside the folder. Neither is in the plan
    for (const k of /** @type {const} */ (["settings", "session"])) fs.writeFileSync(path.join(dir, `${k}.key`), w.keys[k], { mode: 0o600 });
    fs.writeFileSync(`${dir}.env.json`, JSON.stringify(Object.fromEntries(Object.entries(w.env).filter(([k]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !ITS_OWN.includes(k)))), { mode: 0o600 });
    /** @type {Plan} */ const plan = {
      v: 1,
      state: "ready",
      stamp,
      made: w.end.at || null,
      at: new Date(now).toISOString(),
      collections: w.cols.map((c) => c.name),
      lines,
      summary: summary(w),
    };
    return { ok, lines, plan, summary: plan.summary };
  } catch (err) {
    if (out) fs.closeSync(/** @type {any} */ (out).fd);
    await clear(here, stamp).catch(() => {});
    throw err;
  }
}
/** Every file under the new folder, as it lies there. */
/** @returns {Generator<string>} */
function* walkFiles(/** @type {string} */ dir, rel = "") {
  for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) yield* walkFiles(dir, p);
    else yield p;
  }
}
const safeJson = (/** @type {string} */ f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch (_) {
    return null;
  }
};

module.exports = { check, prepare, clear, walk, safePath, secretsIn, codeHas, freeOf, ITS_OWN };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ docs: any, dataDir: string, root: string }} Here */
/** @typedef {{ name: string, options: any, indexes: any[], ids: Map<string, string> }} Col */
/** @typedef {{ collection?: (c: Col) => Promise<void>, record?: (letter: string, c: Col, raw: Buffer) => Promise<void>, piece?: (what: { path: string, at: number, last: boolean }, body: Buffer) => Promise<void> }} Hands */
/** @typedef {{ v: number, state: string, stamp: string, made: string | null, at: string, collections: string[], lines: { what: string, ok: boolean, text: string }[], summary: unknown, old?: string[], doneAt?: string }} Plan */
