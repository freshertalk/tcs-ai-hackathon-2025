#!/usr/bin/env node
// The weight budget (27 Dec 2026): numbers the site must stay under, with a check that fails when it does not.
//
//   node scripts/budget.js                 the source counts (timers, pollers, routes, style lines) against the budget
//   node scripts/budget.js --build [dir]   also the production build's download weight (gzip); "npm run build" ends with
//                                          this, so a build that is over its budget fails before it can be deployed
//   node scripts/budget.js --json          the measurements as JSON (for the report)
//
// The budgets live in scripts/budgets.json. They are set a little above what was measured when they were written, so an
// ordinary change passes and a jump does not. Raising a number is a decision: change it there, and say why in the commit.
// server/test/budget.test.js runs the source counts with every test run; the build weight is checked after a build.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.resolve(__dirname, "..");
const SKIP = /node_modules|[\\/]test$|[\\/]data$|[\\/]perf$|[\\/]eval$|[\\/]build$/;
const SOURCE = /\.(js|jsx)$/;
const TEST = /\.test\.jsx?$/;

function walk(/** @type {string} */ dir, /** @type {(p: string, name: string) => void} */ each) {
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) {
      if (!SKIP.test(p)) walk(p, each);
    } else each(p, f.name);
  }
}
function countIn(/** @type {string} */ dir, /** @type {RegExp} */ re) {
  let n = 0;
  walk(dir, (p, name) => {
    if (SOURCE.test(name) && !TEST.test(name)) n += (fs.readFileSync(p, "utf8").match(re) || []).length;
  });
  return n;
}

/** What the source itself says: how many timers, pollers and routes there are, and how much style. */
function sourceCounts(root = ROOT) {
  const server = path.join(root, "server");
  const src = path.join(root, "src");
  let cssFiles = 0;
  let cssLines = 0;
  walk(src, (p, name) => {
    if (!name.endsWith(".css")) return;
    cssFiles += 1;
    cssLines += fs.readFileSync(p, "utf8").split("\n").length;
  });
  return {
    serverIntervals: countIn(server, /\bsetInterval\(/g),
    serverTimeouts: countIn(server, /\bsetTimeout\(/g),
    serverRoutes: countIn(server, /\bapp\.(get|post|put|delete|patch)\(/g),
    clientPollers: countIn(src, /\beveryVisible\(/g),
    clientIntervals: countIn(src, /\bsetInterval\(/g),
    cssFiles,
    cssLines,
  };
}

/** The production build's download weight, gzip level 9, in KB. */
function buildWeight(/** @type {string} */ dir) {
  /** @type {{ kind: string, name: string, gz: number }[]} */ const files = [];
  for (const kind of ["js", "css"]) {
    const d = path.join(dir, "static", kind);
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d)) {
      if (!f.endsWith(`.${kind}`)) continue;
      const buf = fs.readFileSync(path.join(d, f));
      files.push({ kind, name: f, gz: zlib.gzipSync(buf, { level: 9 }).length });
    }
  }
  if (!files.length) throw new Error(`No build found in ${dir} (run "npm run build" first, or pass the build's folder).`);
  const kb = (/** @type {number} */ n) => Math.round((n / 1024) * 10) / 10;
  const sum = (/** @type {string} */ kind) => kb(files.filter((f) => f.kind === kind).reduce((s, f) => s + f.gz, 0));
  const largest = (/** @type {string} */ kind) => kb(Math.max(0, ...files.filter((f) => f.kind === kind).map((f) => f.gz)));
  const main = (/** @type {string} */ kind) => kb((files.find((f) => f.kind === kind && /^main\./.test(f.name)) || { gz: 0 }).gz);
  return { jsAllKb: sum("js"), cssAllKb: sum("css"), jsMainKb: main("js"), cssMainKb: main("css"), jsLargestChunkKb: largest("js"), cssLargestChunkKb: largest("css"), sourceMaps: fs.readdirSync(path.join(dir, "static", "js")).filter((f) => f.endsWith(".map")).length };
}

/** @returns [{ key, value, limit, ok }] for every budget that has a measurement */
function check(/** @type {Record<string, number>} */ measured, /** @type {Record<string, number>} */ budgets) {
  return Object.keys(budgets)
    .filter((k) => k in measured)
    .map((k) => ({ key: k, value: measured[k], limit: budgets[k], ok: measured[k] <= budgets[k] }));
}

function main() {
  const argv = process.argv.slice(2);
  const bi = argv.indexOf("--build");
  const budgets = JSON.parse(fs.readFileSync(path.join(__dirname, "budgets.json"), "utf8"));
  const measured = { ...sourceCounts() };
  // with no folder named, the one react-scripts built into (BUILD_PATH, as deploy/stock-deploy.sh sets it), else build/
  const given = bi >= 0 && argv[bi + 1] && !argv[bi + 1].startsWith("--") ? argv[bi + 1] : "";
  if (bi >= 0) Object.assign(measured, buildWeight(path.resolve(ROOT, given || process.env.BUILD_PATH || "build")));
  if (argv.includes("--json")) {
    process.stdout.write(`${JSON.stringify(measured, null, 2)}\n`);
    return;
  }
  const rows = check(measured, { ...budgets.source, ...(bi >= 0 ? budgets.build : {}) });
  for (const r of rows) console.log(`${r.ok ? "ok  " : "OVER"}  ${r.key.padEnd(20)} ${String(r.value).padStart(8)}  (budget ${r.limit})`);
  const over = rows.filter((r) => !r.ok);
  if (over.length) {
    console.error(`\n${over.length} budget${over.length === 1 ? " is" : "s are"} exceeded. Make the change lighter, or raise the number in scripts/budgets.json and say why.`);
    process.exit(1);
  }
  console.log(`\nAll ${rows.length} budgets hold.`);
}

if (require.main === module) main();
module.exports = { sourceCounts, buildWeight, check };
