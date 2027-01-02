"use strict";
// What a removed feature leaves behind (2 Jan 2027): its own record and files are put away, never destroyed.
//
// The Mandir was taken out of DrishtiAI. At the first start without it, its settings record and its uploaded audio and video go into one
// dated folder, server/data/retired/mandir-<day>/, with a manifest that says what is there. The record is written and read back before the
// stored one is taken out, and a file is moved, not copied and deleted. If anything does not match, everything stays where it was and the
// next start tries again. The Kundali's papers share the media folder: only files named temple-* are touched.
//
//   node server/retired.js              what is put away
//   node server/retired.js --back       puts it back where it was (stop the server first, as for server/restore.js)

const fs = require("node:fs");
const path = require("node:path");

const RECORD = "temple/settings.json";
const MARK = "migrations/mandir.json";
const MINE = /^temple-[a-f0-9]{12}\.[a-z0-9]{3,4}$/;

const listOf = (/** @type {string} */ dir) => {
  try {
    return fs.readdirSync(dir).filter((f) => MINE.test(f));
  } catch (_) {
    return [];
  }
};

/** Put the Mandir's record and files away, once. Says what it did, or null when there is nothing left to do. */
function putAway(/** @type {{ docs: Docs, dir: string, now?: () => number, log?: Log }} */ { docs, dir, now = Date.now, log = console }) {
  if (docs.read(MARK, null)) return null;
  const media = path.join(dir, "media");
  const record = docs.read(RECORD, null);
  const files = listOf(media);
  const at = new Date(now()).toISOString();
  if (!record && !files.length) {
    docs.write(MARK, { at, nothing: true });
    return null;
  }
  const to = path.join(dir, "retired", `mandir-${at.slice(0, 10)}`);
  try {
    fs.mkdirSync(to, { recursive: true, mode: 0o700 });
    const text = JSON.stringify(record);
    fs.writeFileSync(path.join(to, "settings.json"), text, { mode: 0o600 });
    if (fs.readFileSync(path.join(to, "settings.json"), "utf8") !== text) throw new Error("the record did not read back as written");
    const sizes = files.map((f) => ({ file: f, size: fs.statSync(path.join(media, f)).size }));
    fs.writeFileSync(path.join(to, "manifest.json"), JSON.stringify({ at, record: RECORD, files: sizes }, null, 1), { mode: 0o600 });
    for (const f of files) fs.renameSync(path.join(media, f), path.join(to, f));
  } catch (err) {
    log.error(`[retired] the Mandir's data stays where it is: ${err && err.message ? err.message : err}`);
    return null;
  }
  if (record) docs.remove(RECORD);
  docs.write(MARK, { at, folder: path.basename(to), files: files.length });
  log.log(`[retired] the Mandir's settings and ${files.length} file(s) were put away in data/retired/${path.basename(to)}`);
  return { folder: to, files: files.length };
}

/** The way back: the record and the files where they were. */
function putBack(/** @type {{ docs: Docs, dir: string }} */ { docs, dir }) {
  const mark = docs.read(MARK, null);
  if (!mark || !mark.folder) return null;
  const from = path.join(dir, "retired", path.basename(String(mark.folder)));
  const record = JSON.parse(fs.readFileSync(path.join(from, "settings.json"), "utf8"));
  const files = listOf(from);
  const media = path.join(dir, "media");
  fs.mkdirSync(media, { recursive: true });
  for (const f of files) fs.renameSync(path.join(from, f), path.join(media, f));
  if (record) docs.write(RECORD, record);
  docs.remove(MARK);
  return { files: files.length };
}

async function main(/** @type {string[]} */ argv) {
  const dir = path.join(__dirname, "data");
  require("./env").loadEnv();
  const docs = await require("./docs").openDocs({ dir, log: console });
  try {
    if (argv.includes("--back")) {
      const r = putBack({ docs, dir });
      console.log(r ? `Put back: the Mandir's settings and ${r.files} file(s).` : "Nothing is put away.");
    } else console.log(JSON.stringify(docs.read(MARK, null) || "Nothing is put away."));
  } finally {
    await docs.close();
  }
}

if (require.main === module) main(process.argv.slice(2)).catch((err) => ((process.exitCode = 1), console.error(err && err.message ? err.message : err)));

module.exports = { putAway, putBack };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {Pick<InstanceType<typeof import("./docs").FileDocs>, "read" | "write" | "remove">} Docs */
/** @typedef {Pick<Console, "log" | "error">} Log */
