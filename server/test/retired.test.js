"use strict";
// A removed feature's data is put away whole, and comes back whole (server/retired.js).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { putAway, putBack } = require("../retired");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {} };
const now = () => Date.parse("2027-01-02T06:00:00Z");
const RECORD = "temple/settings.json";

function desk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-retired-"));
  const docs = new FileDocs(dir);
  fs.mkdirSync(path.join(dir, "media"));
  return { dir, docs, media: (/** @type {string} */ f) => path.join(dir, "media", f) };
}

test("the record and its own files go into a dated folder; what shares the folder stays; the way back restores both", () => {
  const { dir, docs, media } = desk();
  docs.write(RECORD, { volume: 0.02, library: [{ id: "a" }] });
  fs.writeFileSync(media("temple-0123456789ab.mp3"), "sound");
  fs.writeFileSync(media("kundali-paper.pdf"), "paper");
  const r = putAway({ docs, dir, now, log: quiet });
  assert.equal(r && r.files, 1);
  assert.equal(docs.read(RECORD, null), null);
  assert.deepEqual(fs.readdirSync(path.join(dir, "media")), ["kundali-paper.pdf"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "retired", "mandir-2027-01-02")).sort(), ["manifest.json", "settings.json", "temple-0123456789ab.mp3"]);
  assert.equal(putAway({ docs, dir, now, log: quiet }), null, "once");
  putBack({ docs, dir });
  assert.equal(docs.read(RECORD, null).volume, 0.02);
  assert.equal(fs.readFileSync(media("temple-0123456789ab.mp3"), "utf8"), "sound");
});

test("nothing there: nothing is made; a folder that cannot be written leaves everything where it was", () => {
  const a = desk();
  assert.equal(putAway({ docs: a.docs, dir: a.dir, now, log: quiet }), null);
  assert.ok(!fs.existsSync(path.join(a.dir, "retired")));
  const b = desk();
  b.docs.write(RECORD, { volume: 1 });
  fs.writeFileSync(path.join(b.dir, "retired"), "in the way");
  assert.equal(putAway({ docs: b.docs, dir: b.dir, now, log: quiet }), null);
  assert.equal(b.docs.read(RECORD, null).volume, 1);
});
