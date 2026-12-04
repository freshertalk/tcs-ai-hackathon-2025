// Phase 2 audit, read-only: how many style RULES can go, given the class names no script uses.
// A rule can go when every selector in it needs at least one unused class. A selector needs a class when the class
// sits at its top level, or inside :is/:where/:has with every alternative unused; :not(.x) never makes a selector need
// .x. (The first version also counted a class inside :is/:where/:not lists, so it overstated the count; corrected
// 3 Dec 2026 when the removal was done.) usage: node cssdead.js <repoRoot> <outDir>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const postcss = require(require.resolve("postcss", { paths: [root] }));
const M = JSON.parse(fs.readFileSync(path.join(outDir, "more.json"), "utf8"));
const unused = new Set(M.unusedClasses.map((u) => u.cls).filter((c) => !["l3", "l4"].includes(c)));
const sp = require(require.resolve("postcss-selector-parser", { paths: [root] }));
const ANY = new Set([":is", ":where", ":has", ":matches", ":-webkit-any", ":-moz-any"]);
const selNeeds = (sel) =>
  sel.nodes.some((n) => (n.type === "class" && unused.has(n.value)) || (n.type === "pseudo" && n.nodes && n.nodes.length > 0 && ANY.has(n.value.toLowerCase()) && n.nodes.every(selNeeds)));
const ruleNeedsUnused = (selector) => {
  try {
    const ast = sp().astSync(selector);
    return ast.nodes.length > 0 && ast.nodes.every(selNeeds);
  } catch (e) {
    return false;
  }
};
const out = [];
let totalLines = 0;
let totalRules = 0;
let bytes = 0;
for (const row of M.cssRows) {
  const css = fs.readFileSync(path.join(root, row.file), "utf8");
  const ast = postcss.parse(css);
  let lines = 0;
  let rules = 0;
  const spans = [];
  ast.walkRules((r) => {
    if (r.parent && r.parent.type === "atrule" && /keyframes/.test(r.parent.name)) return;
    const sels = r.selectors;
    if (sels.length && ruleNeedsUnused(r.selector)) {
      const n = r.source.end.line - r.source.start.line + 1;
      lines += n;
      rules += 1;
      bytes += r.toString().length;
      spans.push([r.source.start.line, r.source.end.line, sels[0].slice(0, 60)]);
    }
  });
  if (rules) out.push({ file: row.file, rules, lines, of: row.lines, spans });
  totalLines += lines;
  totalRules += rules;
}
fs.writeFileSync(path.join(outDir, "cssdead.json"), JSON.stringify(out, null, 1));
console.log(`removable rules: ${totalRules}, ${totalLines} lines, about ${Math.round(bytes / 1024)} KB of ${Math.round(M.cssRows.reduce((s, r) => s + r.lines, 0))} lines in ${M.cssRows.length} files`);
for (const o of out.sort((a, b) => b.lines - a.lines)) console.log(String(o.lines).padStart(5), String(o.rules).padStart(4), o.file, "first:", o.spans.slice(0, 3).map((s) => `${s[0]}-${s[1]}`).join(","));
