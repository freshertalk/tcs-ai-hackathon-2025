"use strict";
// Everything this installation holds, frame by frame, for a whole backup (format.js writes them). docs/architecture/87-backup-and-move.md
//
//   M  first: when, which commit, which store
//   C  a collection: { c: number, name, options, indexes }          D  one record of it: { c }, its bytes exactly as MongoDB holds them
//   R  a record that changed while the backup ran (the last wins)   X  one that was removed meanwhile ({ _id } as bytes)
//   F  a file's piece: { path, at, size, last }                     K  the two keys in use, E the settings of server/.env
//   Z  last: how many of each, their sums, and everything left out with the reason
//
// The collections are asked of the database, never taken from a list in the code: one nobody thought of is in the backup.
// Records are never turned into JSON: dates, whole numbers, ids and bytes come back as they were.
//
// SAME MOMENT  the server writes while this reads. So: everything once; then again only the collections that were written meanwhile,
//              and of those only what changed; the last such look with saves held for a few seconds (docs.js hold). When that did not
//              work out the file says `still: false`, and the screen says so too.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { BSON } = require("mongodb");

const OURS = /^zz_(new|old)_/; // an import's own collections (apply.js): never in a backup
const PIECE = 1 << 20;
/** Under server/data, never part of a clone: what belongs to this machine or this process. */
const NEVER = [
  [/^backups\//, "backups made before"],
  [/^clone\//, "whole backups, uploads and the import's own notes"],
  [/^trading\.lease$/, "which server sends automatic orders"],
  [/^(settings|session)\.key$/, "carried in their own place in this file"],
  [/\.tmp$/, "half-written files"],
  [/^last-(crash|stop)\.json$/, "how this server last stopped"],
];
/** Downloaded again by itself when missing. */
const AGAIN = /^market\/(candles\/|indices\/|delivery\/|screener|instruments\.json$)|^nfo\.json$|^market\/nfo\.json$/;
/** Collections of few and big records: to see what changed, only their dates are read again, not their bytes. */
/** @returns {Record<string, number> | null} */
const light = (/** @type {string} */ name) => (name.startsWith("cold_") ? { v: 0 } : name === "journal_files" ? { data: 0 } : null);

const hash = (/** @type {Buffer} */ b) => crypto.createHash("sha256").update(b).digest("binary");
/** One sum for a set of records, whatever their order: each record's id and its own sum, sorted. */
function sumOfAll(/** @type {Map<string, string>} */ map) {
  const h = crypto.createHash("sha256");
  for (const id of [...map.keys()].sort()) h.update(id, "latin1").update(/** @type {string} */ (map.get(id)), "latin1");
  return h.digest("hex");
}
const WIDTH = /** @type {Record<number, number>} */ ({ 0x01: 8, 0x07: 12, 0x09: 8, 0x10: 4, 0x11: 8, 0x12: 8, 0x08: 1, 0x13: 16, 0x0a: 0 });
/** A record's `_id`, as the bytes that hold it: MongoDB always keeps it first. */
function idBytes(/** @type {Buffer} */ raw) {
  const type = raw[4];
  if (raw.toString("latin1", 5, 9) !== "_id\0") throw new Error("a record without an _id");
  const n = type === 0x02 ? 4 + raw.readInt32LE(9) : type === 0x03 || type === 0x04 ? raw.readInt32LE(9) : type === 0x05 ? 5 + raw.readInt32LE(9) : WIDTH[type];
  if (n === undefined) throw new Error("an _id of an unknown kind");
  return raw.subarray(4, 9 + n);
}
const idOf = (/** @type {Buffer} */ raw) => idBytes(raw).toString("latin1");
/** { _id } alone, as bytes. */
function idOnly(/** @type {string} */ id) {
  const b = Buffer.from(id, "latin1");
  const out = Buffer.alloc(b.length + 5);
  out.writeInt32LE(out.length, 0);
  b.copy(out, 4);
  return out;
}
/** Kinds kept as they are: a whole number stays one, a date a date. */
const EXACT = { promoteValues: false, promoteLongs: false, promoteBuffers: false, bsonRegExp: true };
const decode = (/** @type {Buffer} */ raw) => BSON.deserialize(raw, EXACT);

/** The files under a folder, as sorted relative paths with "/" between; links are never followed. */
function filesIn(/** @type {string} */ dir) {
  /** @type {string[]} */ const files = [];
  /** @type {string[]} */ const links = [];
  const walk = (/** @type {string} */ rel) => {
    /** @type {fs.Dirent[]} */ let list = [];
    try {
      list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const d of list) {
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (d.isSymbolicLink()) links.push(p);
      else if (d.isDirectory()) {
        if (!rel && (d.name === "backups" || d.name === "clone")) continue;
        walk(p);
      } else if (d.isFile()) files.push(p);
    }
  };
  walk("");
  return { files: files.sort(), links };
}

/** The user's collections, with how each is built. Views hold nothing of their own and are named as left out. */
async function collectionsOf(/** @type {any} */ db) {
  const all = await db.listCollections().toArray();
  const own = all.filter((/** @type {any} */ c) => !c.name.startsWith("system.") && !OURS.test(c.name));
  return {
    list: own.filter((/** @type {any} */ c) => !c.type || c.type === "collection").map((/** @type {any} */ c) => ({ name: String(c.name), options: c.options || {} })).sort((/** @type {any} */ a, /** @type {any} */ b) => (a.name < b.name ? -1 : 1)),
    other: own.filter((/** @type {any} */ c) => c.type && c.type !== "collection").map((/** @type {any} */ c) => `${c.name} (${c.type})`),
  };
}

/** Every record of a collection as bytes, in the order of its ids. */
async function* rawOf(/** @type {any} */ col, /** @type {Record<string, unknown>} */ query = {}, /** @type {Record<string, number> | null} */ projection = null) {
  const cur = col.find(query, { raw: true, sort: { _id: 1 }, ...(projection ? { projection } : {}) });
  for await (const r of cur) yield /** @type {Buffer} */ (Buffer.isBuffer(r) ? r : Buffer.from(r.buffer, r.byteOffset, r.byteLength));
}

/** What a database holds now: collection → { n, sha256 }. The clone check compares it with what the file says. */
async function countAll(/** @type {any} */ db, /** @type {{ name: string, as: string }[]} */ cols, /** @type {(n: number) => void} */ tick = () => {}) {
  /** @type {Record<string, { n: number, sha256: string }>} */ const out = {};
  for (const { name, as } of cols) {
    /** @type {Map<string, string>} */ const map = new Map();
    for await (const raw of rawOf(db.collection(name))) {
      map.set(idOf(raw), hash(raw));
      tick(raw.length);
    }
    out[as] = { n: map.size, sha256: sumOfAll(map) };
  }
  return out;
}

/**
 * Writes every frame through `put`. Resolves with the last one (Z), which says what is in the file.
 * @param {(letter: string, what: unknown, body?: Buffer | null) => Promise<void>} put
 * @param {Source} src
 */
async function dump(put, { docs = null, dataDir, keys = null, env = {}, about = {}, again = false, tick = () => {}, alive = () => {}, holdMs = 20000, log = console }) {
  const d = /** @type {any} */ (docs);
  const db = d && d.kind === "mongodb" ? d.db : null;
  /** @type {{ what: string, why: string }[]} */ const left = [];
  await put("M", { ...about, store: db ? "mongodb" : "files" });
  if (keys) await put("K", keys);
  await put("E", env);

  /** @type {Record<string, { n: number, sha256: string }>} */ const collections = {};
  let still = true;
  if (db) {
    await d.flush({ timeoutMs: 30000 });
    /** @type {Map<string, Seen>} */ const seen = new Map();
    const writes = (/** @type {string} */ name) => (d.touched && d.touched.get(name)) || 0;
    /** One look at a collection: the first time everything, later only what is new, changed or gone. */
    const look = async (/** @type {{ name: string, options: any }} */ c) => {
      const col = db.collection(c.name);
      let s = seen.get(c.name);
      const first = !s;
      if (!s) {
        const indexes = (await col.indexes()).filter((/** @type {any} */ x) => x.name !== "_id_");
        s = { c: seen.size, at: 0, ids: new Map(), marks: new Map() };
        seen.set(c.name, s);
        await put("C", { c: s.c, name: c.name, options: c.options, indexes });
      }
      s.at = writes(c.name);
      const few = light(c.name);
      const here = new Set();
      const one = async (/** @type {Buffer} */ raw) => {
        const id = idOf(raw);
        const sum = hash(raw);
        here.add(id);
        const had = /** @type {Seen} */ (s).ids.get(id);
        if (had !== sum) await put(had === undefined ? "D" : "R", { c: /** @type {Seen} */ (s).c }, raw);
        /** @type {Seen} */ (s).ids.set(id, sum);
        tick(raw.length);
        alive();
      };
      if (few) {
        /** @type {[string, string][]} */ const marks = [];
        for await (const raw of rawOf(col, {}, few)) marks.push([idOf(raw), hash(raw)]);
        for (const [id, mark] of marks) {
          here.add(id);
          if (s.marks.get(id) === mark) continue;
          for await (const raw of rawOf(col, decode(idOnly(id)))) await one(raw);
          s.marks.set(id, mark);
        }
      } else for await (const raw of rawOf(col)) await one(raw);
      if (!first) {
        for (const id of [...s.ids.keys()]) {
          if (here.has(id)) continue;
          await put("X", { c: s.c }, idOnly(id));
          s.ids.delete(id);
          s.marks.delete(id);
        }
      }
    };
    const { list, other } = await collectionsOf(db);
    for (const o of other) left.push({ what: o, why: "a view: it holds nothing of its own" });
    for (const c of list) await look(c);
    // the uploads and the chats are written by their own services, past docs.js: they are always looked at again
    const changed = async () => (await collectionsOf(db)).list.filter((/** @type {{ name: string }} */ c) => !seen.has(c.name) || writes(c.name) !== /** @type {Seen} */ (seen.get(c.name)).at || !d.touched || ["journal_files", "tradeai_chats"].includes(c.name));
    for (const c of await changed()) await look(c);
    const held = typeof d.hold === "function" ? await d.hold(holdMs) : null;
    try {
      for (const c of await changed()) await look(c);
    } finally {
      const was = held ? held.letGo() : false;
      still = Boolean(held && held.still && was);
    }
    for (const [name, s] of seen) collections[name] = { n: s.ids.size, sha256: sumOfAll(s.ids) };
  }

  /** @type {Map<string, string>} */ const sums = new Map();
  let fileBytes = 0;
  let skipped = 0;
  const { files, links } = filesIn(dataDir);
  for (const l of links) left.push({ what: l, why: "a link, not a file" });
  for (const [, why] of NEVER) if (!left.some((x) => x.why === why)) left.push({ what: "this server's own", why: String(why) });
  for (const p of files) {
    if (NEVER.some(([re]) => /** @type {RegExp} */ (re).test(p))) continue;
    if (!again && AGAIN.test(p)) {
      skipped += 1;
      continue;
    }
    // read whole up to a piece; a bigger one piece by piece, from one open file
    /** @type {fs.promises.FileHandle} */ let fh;
    try {
      fh = await fs.promises.open(path.join(dataDir, p), "r");
    } catch (_) {
      continue; // removed since it was listed
    }
    try {
      const h = crypto.createHash("sha256");
      const { size } = await fh.stat();
      let at = 0;
      do {
        const buf = Buffer.alloc(Math.min(PIECE, Math.max(0, size - at)));
        const { bytesRead } = buf.length ? await fh.read(buf, 0, buf.length, at) : { bytesRead: 0 };
        const body = buf.subarray(0, bytesRead);
        h.update(body);
        const last = at + bytesRead >= size || bytesRead === 0;
        await put("F", { path: p, at, last }, body);
        at += bytesRead;
        tick(bytesRead);
        alive();
        if (last) break;
      } while (at < size);
      sums.set(p, h.digest("binary"));
      fileBytes += at;
    } finally {
      await fh.close();
    }
  }
  if (skipped) left.push({ what: `${skipped} downloaded market files`, why: "they are downloaded again by themselves" });
  const end = { ...about, store: db ? "mongodb" : "files", mongo: (d && d.version) || "", still, collections, files: { n: sums.size, bytes: fileBytes, sha256: sumOfAll(sums) }, keys: Boolean(keys), env: Object.keys(env).sort(), left };
  await put("Z", end);
  if (!still && db) log.warn("[clone] the backup was made while records were still being saved; it says so");
  return end;
}

module.exports = { dump, countAll, collectionsOf, rawOf, filesIn, sumOfAll, hash, idOf, idOnly, decode, EXACT, NEVER, AGAIN, OURS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ c: number, at: number, ids: Map<string, string>, marks: Map<string, string> }} Seen */
/** @typedef {{ docs?: unknown, dataDir: string, keys?: { settings: string, session: string } | null, env?: Record<string, string>, about?: Record<string, unknown>, again?: boolean, tick?: (bytes: number) => void, alive?: () => void, holdMs?: number, log?: Pick<Console, "warn"> }} Source */
