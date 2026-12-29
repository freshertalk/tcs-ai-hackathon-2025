"use strict";
// Which version of the code this server started with, as ten letters that say nothing by themselves (29 Dec 2026): the start of a
// hash of the commit. Whoever has the code can work out the same mark and compare; `node server/build-mark.js` prints it for this
// folder. A server-only update leaves the site's files as they were, so without this a deploy could not be confirmed from outside.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function commitOf(root) {
  const git = path.join(root, ".git");
  const read = (p) => fs.readFileSync(path.join(git, p), "utf8").trim();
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

const markOf = (commit) => (/^[0-9a-f]{40}$/.test(commit) ? crypto.createHash("sha256").update(`drishti:${commit}`).digest("hex").slice(0, 10) : "");

/** The mark, or "" when the code did not come from git. */
function buildMark(root = path.join(__dirname, "..")) {
  try {
    return markOf(commitOf(root));
  } catch (_) {
    return "";
  }
}

module.exports = { buildMark, markOf };

if (require.main === module) console.log(buildMark());
