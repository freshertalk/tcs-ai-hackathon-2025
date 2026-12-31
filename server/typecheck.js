"use strict";
// The type check of the server (1 January 2027): TypeScript reads the plain JavaScript files with its strict rules.
//
//   node typecheck.js           every file that is not on the list types/todo.json must be without an error, and no file on the
//                               list may have more than it had: the list can only get shorter
//   node typecheck.js --write   writes the list anew (after files were brought to zero)
//   node typecheck.js <part>    the errors of the files whose path holds <part>
//
// A new file is not on the list, so it has to pass from its first day.

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const LIST = path.join(__dirname, "types", "todo.json");

/** The errors of each file: Map of path under server/ → lines. */
function errorsByFile(/** @type {string} */ out) {
  /** @type {Map<string, string[]>} */ const by = new Map();
  let last = "";
  for (const line of out.split(/\r?\n/)) {
    const m = /^([^\s(][^(]*)\(\d+,\d+\): error TS\d+/.exec(line);
    if (m) last = m[1].replace(/\\/g, "/");
    if (!last || !line) continue;
    const list = by.get(last) || [];
    list.push(line);
    by.set(last, list);
  }
  return by;
}

const count = (/** @type {string[] | undefined} */ lines) => (lines || []).filter((l) => !/^\s/.test(l)).length;

function main(/** @type {string} */ arg) {
  const tsc = path.join(__dirname, "node_modules", "typescript", "bin", "tsc");
  if (!fs.existsSync(tsc)) {
    console.error("TypeScript is not installed here: run `npm install` in server/ first.");
    return 2;
  }
  const run = spawnSync(process.execPath, [tsc, "-p", __dirname, "--pretty", "false"], { cwd: __dirname, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  const by = errorsByFile(run.stdout || "");
  if (run.status !== 0 && !by.size) {
    console.error(run.stdout || run.stderr || "The type check did not run.");
    return 2;
  }
  if (arg && arg !== "--write") {
    for (const [f, lines] of by) if (f.includes(arg)) console.log(lines.join("\n"));
    return 0;
  }
  const total = [...by.values()].reduce((s, l) => s + count(l), 0);
  if (arg === "--write") {
    const list = Object.fromEntries([...by].map(([f, l]) => [f, count(l)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    fs.writeFileSync(LIST, `${JSON.stringify(list, null, 1)}\n`);
    console.log(`Still to do: ${by.size} files, ${total} errors. Written to types/todo.json.`);
    return 0;
  }
  /** @type {Record<string, number>} */ const todo = JSON.parse(fs.readFileSync(LIST, "utf8"));
  const broken = [...by].filter(([f, l]) => count(l) > (todo[f] || 0));
  for (const [f, l] of broken) console.log(`${f}: ${count(l)} errors, ${todo[f] || 0} allowed\n${l.slice(0, 40).join("\n")}\n`);
  const done = Object.keys(todo).filter((f) => !by.has(f));
  if (done.length) console.log(`These pass now and can leave the list (node typecheck.js --write): ${done.join(", ")}`);
  console.log(`Still to do: ${by.size} files with ${total} errors; every other file passes the strict check.`);
  return broken.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv[2] || "");

module.exports = { errorsByFile };
