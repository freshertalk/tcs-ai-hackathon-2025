// classes that only DEAD code mentions: once the dead code goes, their rules go too
const fs = require("fs"), path = require("path");
const root = path.resolve(process.argv[2]), outDir = path.resolve(process.argv[3]);
const postcss = require(require.resolve("postcss", { paths: [root] }));
const M = JSON.parse(fs.readFileSync(path.join(outDir, "more.json"), "utf8"));
const dead = [["src/admin/stock/analyzer/Watchlist.jsx", 116, 236], ["src/admin/stock/analyzer/Watchlist.jsx", 243, 294], ["src/components/ui/motion.jsx", 120, 175], ["src/components/ui/motion.jsx", 300, 336], ["src/admin/stock/trade/DailyGoal.jsx", 231, 287]];
const walk = (d, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", "build"].includes(e.name)) continue; const f = path.join(d, e.name); if (e.isDirectory()) walk(f, out); else if (/\.(jsx?|html)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(f); } return out; };
const files = [...walk(path.join(root, "src")), path.join(root, "public/index.html")];
let live = "", deadText = "";
for (const f of files) {
  const rel = path.relative(root, f).split(path.sep).join("/");
  const lines = fs.readFileSync(f, "utf8").split("\n");
  const ranges = dead.filter((d) => d[0] === rel);
  lines.forEach((l, i) => { if (ranges.some((r) => i + 1 >= r[1] && i + 1 <= r[2])) deadText += l + "\n"; else live += l + "\n"; });
}
const tok = (s) => new Set(s.match(/[A-Za-z_][\w-]*/g) || []);
const liveT = tok(live), deadT = tok(deadText);
const classes = new Set();
const perFile = {};
let rules = 0, lines = 0;
for (const row of M.cssRows) {
  const ast = postcss.parse(fs.readFileSync(path.join(root, row.file), "utf8"));
  ast.walkRules((r) => {
    if (r.parent && r.parent.type === "atrule" && /keyframes/.test(r.parent.name)) return;
    const need = (sel) => (sel.match(/[.][A-Za-z_][\w-]*/g) || []).map((c) => c.slice(1)).some((c) => deadT.has(c) && !liveT.has(c));
    if (r.selectors.length && r.selectors.every(need)) {
      rules++; const n = r.source.end.line - r.source.start.line + 1; lines += n; perFile[row.file] = (perFile[row.file] || 0) + n;
      for (const sel of r.selectors) for (const c of sel.match(/[.][A-Za-z_][\w-]*/g) || []) if (deadT.has(c.slice(1)) && !liveT.has(c.slice(1))) classes.add(c.slice(1));
    }
  });
}
console.log("rules that only dead code uses:", rules, "lines", lines, JSON.stringify(perFile));
console.log([...classes].join(" "));
