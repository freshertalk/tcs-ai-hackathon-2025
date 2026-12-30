"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildMark, markOf, siteMark } = require("../build-mark");

test("the version mark: the same commit gives the same mark, loose or packed; the commit itself is never in it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mark-"));
  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(buildMark(root), "", "no git: no mark, no error");
  fs.mkdirSync(path.join(root, ".git/refs/heads"), { recursive: true });
  fs.writeFileSync(path.join(root, ".git/HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(root, ".git/packed-refs"), `# pack-refs\n${sha} refs/heads/main\n`);
  const mark = buildMark(root);
  assert.match(mark, /^[0-9a-f]{10}$/);
  assert.equal(mark, markOf(sha));
  assert.ok(!sha.includes(mark));
  fs.writeFileSync(path.join(root, ".git/refs/heads/main"), `${sha.replace("0", "f")}\n`);
  assert.notEqual(buildMark(root), mark, "the loose ref is the newer one");
  // a change of the site alone restarts nothing: the last finished deploy says which site is served
  assert.equal(siteMark(root), "", "no deploy on record");
  fs.writeFileSync(path.join(root, ".git/stock-deploy-last"), `${sha}\n`);
  assert.equal(siteMark(root), mark);
  fs.rmSync(root, { recursive: true, force: true });
});
