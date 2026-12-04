// Phase 2 step 3: remove style rules that can never match, because every selector in them needs a class no code uses.
// A selector needs a dead class when the class sits at its top level, or inside :is/:where/:has/:matches with every
// alternative dead. :not(.dead) never makes a selector dead (it matches more, not less).
// Also removes a comment whose whole section (up to the next comment) went, and @media/@supports left empty.
// usage: node cssremove.js <repoRoot> <outDir with more.json> [--write] [--extra cls,cls]
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const WRITE = process.argv.includes("--write");
const xi = process.argv.indexOf("--extra");
const extra = xi > 0 ? process.argv[xi + 1].split(",").filter(Boolean) : [];
const postcss = require(require.resolve("postcss", { paths: [root] }));
const sp = require(require.resolve("postcss-selector-parser", { paths: [root] }));
const M = JSON.parse(fs.readFileSync(path.join(outDir, "more.json"), "utf8"));
const dead = new Set([...M.unusedClasses.map((u) => u.cls).filter((c) => !["l3", "l4"].includes(c)), ...extra]);
const ANY = new Set([":is", ":where", ":has", ":matches", ":-webkit-any", ":-moz-any"]);

function selNeedsDead(sel) {
  for (const n of sel.nodes) {
    if (n.type === "class" && dead.has(n.value)) return true;
    if (n.type === "pseudo" && n.nodes && n.nodes.length && ANY.has(n.value.toLowerCase()) && n.nodes.every(selNeedsDead)) return true;
  }
  return false;
}
function ruleDead(rule) {
  let rootSel;
  try {
    rootSel = sp().astSync(rule.selector);
  } catch (e) {
    return false;
  }
  return rootSel.nodes.length > 0 && rootSel.nodes.every(selNeedsDead);
}
const nl = (s) => (String(s || "").match(/\n/g) || []).length;
function removeNode(n) {
  const parent = n.parent;
  const i = parent.index(n);
  const next = parent.nodes[i + 1];
  if (next) {
    const a = n.raws.before || "";
    const b = next.raws.before || "";
    if (i === 0 || nl(a) > nl(b)) next.raws.before = a;
  }
  n.remove();
}

const report = [];
let rulesGone = 0;
let commentsGone = 0;
let atGone = 0;
const walkCss = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkCss(p, out);
    else if (e.name.endsWith(".css")) out.push(p);
  }
  return out;
};
for (const file of walkCss(path.join(root, "src"))) {
  const before = fs.readFileSync(file, "utf8");
  const ast = postcss.parse(before, { from: file });
  const gone = new Set();
  ast.walkRules((r) => {
    if (r.parent && r.parent.type === "atrule" && /keyframes/i.test(r.parent.name)) return;
    if (ruleDead(r)) gone.add(r);
  });
  if (!gone.size) continue;
  const lines = [];
  for (const r of gone) lines.push([r.source.start.line, r.source.end.line, r.selector.replace(/\s+/g, " ").slice(0, 90)]);
  // a rule nested inside a removed rule goes with it
  const top = [...gone].filter((r) => {
    for (let p = r.parent; p && p.type !== "root"; p = p.parent) if (gone.has(p)) return false;
    return true;
  });
  // decide orphaned comments per container before removing anything
  const containers = new Set(top.map((r) => r.parent));
  const commentsToGo = [];
  for (const c of containers) {
    let cur = null;
    const flush = () => {
      if (cur && cur.members.length && cur.members.every((m) => gone.has(m))) commentsToGo.push(cur.comment);
    };
    c.nodes.forEach((n, idx) => {
      if (n.type === "comment") {
        flush();
        cur = c.type === "root" && idx === 0 ? null : { comment: n, members: [] };
      } else if (cur) cur.members.push(n);
    });
    flush();
  }
  const removedComments = commentsToGo.map((c) => [c.source.start.line, c.text.replace(/\s+/g, " ").slice(0, 80)]);
  for (const r of top) removeNode(r);
  for (const c of commentsToGo) removeNode(c);
  // at-rules left with nothing but comments
  let changed = true;
  const emptied = [];
  while (changed) {
    changed = false;
    ast.walkAtRules((a) => {
      if (!a.nodes || /keyframes|font-face|page/i.test(a.name)) return;
      if (a.nodes.every((n) => n.type === "comment")) {
        emptied.push([a.source.start.line, `@${a.name} ${a.params}`]);
        removeNode(a);
        changed = true;
      }
    });
  }
  const after = ast.toString();
  postcss.parse(after); // must still parse
  const crlfBefore = /\r\n/.test(before);
  const lfOnlyAfter = /(^|[^\r])\n/.test(after);
  if (crlfBefore && lfOnlyAfter) throw new Error(`mixed line endings would result in ${file}`);
  const rel = path.relative(root, file).replace(/\\/g, "/");
  const delta = before.split("\n").length - after.split("\n").length;
  report.push({ file: rel, rules: gone.size, linesBefore: before.split("\n").length, linesAfter: after.split("\n").length, delta, bytes: before.length - after.length, removed: lines, removedComments, emptied });
  rulesGone += gone.size;
  commentsGone += commentsToGo.length;
  atGone += emptied.length;
  if (WRITE) fs.writeFileSync(file, after);
}
fs.writeFileSync(path.join(outDir, `cssremove${WRITE ? "-written" : "-dry"}.json`), JSON.stringify(report, null, 1));
const tl = report.reduce((s, r) => s + r.delta, 0);
const tb = report.reduce((s, r) => s + r.bytes, 0);
console.log(`${WRITE ? "REMOVED" : "would remove"}: ${rulesGone} rules, ${commentsGone} comments, ${atGone} empty at-rules; ${tl} lines, ${Math.round(tb / 1024)} KB, in ${report.length} files`);
for (const r of report.sort((a, b) => b.delta - a.delta)) console.log(String(r.delta).padStart(5), String(r.rules).padStart(4), r.file);
