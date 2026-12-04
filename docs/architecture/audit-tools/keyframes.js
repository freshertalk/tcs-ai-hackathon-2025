// @keyframes defined in src css that no css animation and no script string names any more.
// usage: node keyframes.js <repoRoot>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const postcss = require(require.resolve("postcss", { paths: [root] }));
const walk = (d, t, o = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, t, o);
    else if (t(e.name)) o.push(p);
  }
  return o;
};
const rel = (f) => path.relative(root, f).split(path.sep).join("/");
const defs = new Map();
const used = new Set();
for (const f of walk(path.join(root, "src"), (n) => n.endsWith(".css"))) {
  const a = postcss.parse(fs.readFileSync(f, "utf8"));
  a.walkAtRules(/keyframes$/i, (k) => defs.set(k.params.trim(), `${rel(f)}:${k.source.start.line}`));
  a.walkDecls(/^(-webkit-)?animation(-name)?$/i, (d) => {
    for (const t of d.value.split(/[\s,]+/)) used.add(t);
  });
}
const js = walk(path.join(root, "src"), (n) => /\.(js|jsx)$/.test(n) && !/\.test\.js$/.test(n))
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");
const word = (n) => new RegExp(`(^|[^\\w-])${n.replace(/[-]/g, "[-]")}($|[^\\w-])`);
const out = [...defs].filter(([n]) => !used.has(n) && !word(n).test(js));
console.log(JSON.stringify(out, null, 1));
