// Phase 2 audit, read-only: inside each file, which top-level declarations can no longer be reached from anything the rest of the
// program uses? (a function used only by an export nobody imports is dead too). usage: node shake.js <repoRoot> <outDir>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const parser = require(require.resolve("@babel/parser", { paths: [root] }));
const traverse = require(require.resolve("@babel/traverse", { paths: [root] })).default;
const G = JSON.parse(fs.readFileSync(path.join(outDir, "graph.json"), "utf8"));
const ENTRY = new Set(["src/index.js", "src/setupProxy.js", "server/index.js", "server/db-check.js", "scripts/dev.js", "scripts/prerender.js", "scripts/og-images.js", "deploy/ecosystem.config.cjs", "server/restore.js"]);
const out = [];
for (const file of G.prodFiles) {
  if (ENTRY.has(file)) continue;
  const code = fs.readFileSync(path.join(root, file), "utf8");
  const ast = parser.parse(code, { sourceType: "unambiguous", errorRecovery: true, plugins: ["jsx"] });
  const used = new Set(G.usedProd[file] || []);
  const usedT = new Set(G.usedTest[file] || []);
  traverse(ast, {
    Program(p) {
      const binds = Object.entries(p.scope.bindings).filter(([, b]) => b.kind !== "module");
      const decl = new Map(); // name → { start, end, line, endLine, isRequire }
      for (const [name, b] of binds) {
        let n = b.path.node;
        let top = b.path;
        // a declarator inside `const a = …, b = …` keeps its own range; a function or class its whole declaration
        while (top.parentPath && !top.parentPath.isProgram() && !top.parentPath.isExportNamedDeclaration() && !top.parentPath.isExportDefaultDeclaration() && !top.isVariableDeclarator()) top = top.parentPath;
        n = top.node;
        const init = n.type === "VariableDeclarator" ? n.init : null;
        const isRequire = Boolean(init && ((init.type === "CallExpression" && init.callee.name === "require") || (init.type === "MemberExpression" && init.object.type === "CallExpression" && init.object.callee.name === "require")));
        decl.set(name, { start: n.start, end: n.end, line: n.loc.start.line, endLine: n.loc.end.line, isRequire, node: n });
      }
      const ownerOf = (pos) => {
        for (const [name, d] of decl) if (pos >= d.start && pos < d.end) return name;
        return null;
      };
      // export sites: name → local binding
      const exported = new Map();
      const exportRanges = [];
      for (const st of p.node.body) {
        if (st.type === "ExportNamedDeclaration") {
          for (const s of st.specifiers || []) exported.set(s.exported.name || s.exported.value, s.local.name);
          if (st.specifiers && st.specifiers.length) exportRanges.push([st.start, st.end]);
          const d = st.declaration;
          if (d) {
            if (d.id) exported.set(d.id.name, d.id.name);
            for (const v of d.declarations || []) if (v.id.type === "Identifier") exported.set(v.id.name, v.id.name);
          }
        } else if (st.type === "ExportDefaultDeclaration") {
          const d = st.declaration;
          if (d.type === "Identifier") {
            exported.set("default", d.name);
            exportRanges.push([st.start, st.end]);
          } else if (d.id) exported.set("default", d.id.name);
        } else if (st.type === "ExpressionStatement" && st.expression.type === "AssignmentExpression") {
          const l = st.expression.left;
          const r = st.expression.right;
          const isME = l.type === "MemberExpression" && l.object.name === "module" && l.property.name === "exports";
          if (isME && r.type === "ObjectExpression") {
            let simple = true;
            for (const pr of r.properties) {
              if (pr.type === "ObjectProperty" && pr.value.type === "Identifier") exported.set(pr.key.name || pr.key.value, pr.value.name);
              else simple = false;
            }
            if (simple) exportRanges.push([st.start, st.end]);
          }
        }
      }
      const inExport = (pos) => exportRanges.some(([a, b]) => pos >= a && pos < b);
      const edges = new Map();
      const rootRef = new Set();
      for (const [name, b] of binds) {
        for (const ref of [...b.referencePaths, ...b.constantViolations]) {
          // Babel counts `export function X` itself as a use of X: that is the export, not a use
          if (ref.isExportNamedDeclaration() || ref.isExportDefaultDeclaration()) continue;
          const pos = ref.node.start;
          const owner = ownerOf(pos);
          if (owner && owner !== name) {
            if (!edges.has(owner)) edges.set(owner, new Set());
            edges.get(owner).add(name);
          } else if (!owner && !inExport(pos)) rootRef.add(name);
        }
      }
      const reachFrom = (roots) => {
        const seen = new Set(roots);
        const q = [...roots];
        while (q.length) {
          const x = q.pop();
          for (const y of edges.get(x) || []) if (!seen.has(y)) {
            seen.add(y);
            q.push(y);
          }
        }
        return seen;
      };
      const rootsFor = (set) => {
        const r = new Set(rootRef);
        const all = set.has("*");
        for (const [exp, local] of exported) if (all || set.has(exp)) r.add(local);
        return r;
      };
      const alive = reachFrom(rootsFor(used));
      const aliveT = reachFrom(rootsFor(new Set([...used, ...usedT])));
      for (const [name, d] of decl) {
        if (alive.has(name) || d.isRequire) continue;
        out.push({ file, name, line: d.line, lines: d.endLine - d.line + 1, testOnly: aliveT.has(name), exported: [...exported.values()].includes(name) });
      }
      p.stop();
    },
  });
}
fs.writeFileSync(path.join(outDir, "shake.json"), JSON.stringify(out, null, 1));
const dead = out.filter((x) => !x.testOnly);
const tOnly = out.filter((x) => x.testOnly);
const sum = (a) => a.reduce((s, x) => s + x.lines, 0);
console.log(`unreachable declarations: ${dead.length} (${sum(dead)} lines) in ${new Set(dead.map((x) => x.file)).size} files | kept alive only by tests: ${tOnly.length} (${sum(tOnly)} lines)`);
const byFile = {};
for (const x of dead) byFile[x.file] = (byFile[x.file] || 0) + x.lines;
for (const [f, n] of Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 70)) console.log(String(n).padStart(5), f, "→", dead.filter((x) => x.file === f).map((x) => `${x.name}:${x.line}`).join(" ").slice(0, 150));
