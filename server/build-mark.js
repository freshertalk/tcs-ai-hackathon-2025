"use strict";
// Which version of the code this server started with, as ten letters that say nothing by themselves (29 Dec 2026): the start of a
// hash of the commit. Whoever has the code can work out the same mark and compare; `node server/build-mark.js` prints it for this
// folder. A server-only update leaves the site's files as they were, so without this a deploy could not be confirmed from outside.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function commitOf(/** @type {string} */ root) {
  const git = path.join(root, ".git");
  const read = (/** @type {string} */ p) => fs.readFileSync(path.join(git, p), "utf8").trim();
  const head = read("HEAD");
  if (!head.startsWith("ref: ")) return head;
  const ref = head.slice(5);
  try {
    return read(ref);
  } catch (_) {
    const line = read("packed-refs").split("\n").find((l) => l.endsWith(` ${ref}`));
    return line ? line.split(" ")[0] : "";
  }
}

const markOf = (/** @type {string} */ commit) => (/^[0-9a-f]{40}$/.test(commit) ? crypto.createHash("sha256").update(`drishti:${commit}`).digest("hex").slice(0, 10) : "");

/** The mark, or "" when the code did not come from git. */
function buildMark(/** @type {string} */ root = path.join(__dirname, "..")) {
  try {
    return markOf(commitOf(root));
  } catch (_) {
    return "";
  }
}

/**
 * The mark of the last deploy that finished (deploy/stock-deploy.sh writes its commit). A change of the site's files alone does not
 * restart the server, so the process keeps its older mark while the site is already new (30 Dec 2026). "" when nothing says.
 */
function siteMark(/** @type {string} */ root = path.join(__dirname, "..")) {
  try {
    return markOf(fs.readFileSync(path.join(root, ".git", "stock-deploy-last"), "utf8").trim());
  } catch (_) {
    return "";
  }
}

module.exports = { buildMark, markOf, siteMark };

if (require.main === module) console.log(buildMark());
