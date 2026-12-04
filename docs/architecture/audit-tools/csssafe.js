// For each class the scan calls unused, look for it as a whole word anywhere else it could come from:
// server code (server-built HTML), public files, scripts, deploy, src text files, and the built JS bundle
// (which holds library code too). usage: node csssafe.js <repoRoot> <outDir> <buildDir>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const buildDir = process.argv[4] ? path.resolve(process.argv[4]) : null;
const M = JSON.parse(fs.readFileSync(path.join(outDir, "more.json"), "utf8"));
const SKIP = new Set(["node_modules", "data", "build", "build.next", "build.old", ".git", "coverage"]);
function walk(dir, test, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, test, out);
    else if (test(e.name)) out.push(p);
  }
  return out;
}
const rel = (f) => path.relative(root, f).replace(/\\/g, "/");
const text = (n) => /\.(js|cjs|mjs|jsx|json|md|html|txt|svg|xml|webmanifest|sh|conf|yml|yaml)$/i.test(n) || /^_|htaccess/.test(n);
const isTest = (f) => /[\\/]server[\\/]test[\\/]/.test(f) || /\.test\.js$/.test(f);
const hay = [];
for (const f of walk(path.join(root, "server"), text).filter((f) => !isTest(f))) hay.push([rel(f), fs.readFileSync(f, "utf8")]);
for (const d of ["public", "scripts", "deploy"]) for (const f of walk(path.join(root, d), text)) hay.push([rel(f), fs.readFileSync(f, "utf8")]);
for (const f of walk(path.join(root, "src"), (n) => /\.(json|md|html|txt|svg)$/i.test(n))) hay.push([rel(f), fs.readFileSync(f, "utf8")]);
if (buildDir) for (const f of walk(path.join(buildDir, "static", "js"), (n) => n.endsWith(".js"))) hay.push(["BUILD:" + path.basename(f), fs.readFileSync(f, "utf8")]);
const hits = [];
for (const u of M.unusedClasses) {
  if (["l3", "l4"].includes(u.cls)) continue;
  const re = new RegExp("(^|[^A-Za-z0-9_-])" + u.cls.replace(/[-]/g, "[-]") + "($|[^A-Za-z0-9_-])");
  const where = hay.filter(([, t]) => re.test(t)).map(([f]) => f);
  if (where.length) hits.push({ cls: u.cls, at: u.at, where });
}
fs.writeFileSync(path.join(outDir, "csssafe.json"), JSON.stringify(hits, null, 1));
console.log(`classes found elsewhere: ${hits.length} of ${M.unusedClasses.length}`);
for (const h of hits) console.log(h.cls.padEnd(24), h.at.padEnd(40), h.where.slice(0, 4).join(", "));
