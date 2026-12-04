// Phase 2 audit, read-only: the import graph of src/, server/, scripts/ and deploy/.
// Finds files nothing reaches, exports nothing uses, and packages nothing imports.
// usage: node graph.js <repoRoot> <outDir>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const parser = require(require.resolve("@babel/parser", { paths: [root] }));
const traverse = require(require.resolve("@babel/traverse", { paths: [root] })).default;

const rel = (f) => path.relative(root, f).replace(/\\/g, "/");
const SKIP = new Set(["node_modules", "data", "build", "build.next", "build.old", ".git", "coverage"]);
function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}
const files = [...walk(path.join(root, "src"), [".js", ".jsx"]), ...walk(path.join(root, "server"), [".js"]), ...walk(path.join(root, "scripts"), [".js"]), ...walk(path.join(root, "deploy"), [".js", ".cjs"])];
const isTest = (f) => /\.test\.js$/.test(f) || /[\\/]server[\\/]test[\\/]/.test(f) || /[\\/]__fixtures__[\\/]/.test(f) || /setupTests\.js$/.test(f);

const EXT = ["", ".js", ".jsx", ".json", ".css", "/index.js", "/index.jsx"];
function resolve(from, spec) {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const x of EXT) {
    const p = base + x;
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return "MISSING:" + rel(base);
}
const pkgOf = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);

const mods = new Map(); // file → { imports: [{ to, pkg, names:Set|"*" }], exports: Map(name → line), src (no comments), errors }
for (const f of files) {
  const code = fs.readFileSync(f, "utf8");
  const m = { imports: [], exports: new Map(), code, cjsWhole: false };
  mods.set(f, m);
  let ast;
  try {
    ast = parser.parse(code, { sourceType: "unambiguous", errorRecovery: true, plugins: ["jsx"] });
  } catch (err) {
    m.error = err.message;
    continue;
  }
  // the source without comments, for "is this name used in its own file"
  let bare = code;
  for (const c of [...(ast.comments || [])].sort((a, b) => b.start - a.start)) bare = bare.slice(0, c.start) + " ".repeat(c.end - c.start) + bare.slice(c.end);
  m.bare = bare;
  const add = (spec, names) => {
    if (typeof spec !== "string") return;
    const to = resolve(f, spec);
    m.imports.push(to ? { to, names } : { pkg: pkgOf(spec), spec, names });
  };
  traverse(ast, {
    ImportDeclaration(p) {
      const n = p.node;
      const names = new Set();
      let star = false;
      for (const s of n.specifiers) {
        if (s.type === "ImportDefaultSpecifier") names.add("default");
        else if (s.type === "ImportNamespaceSpecifier") star = true;
        else names.add(s.imported.name || s.imported.value);
      }
      add(n.source.value, star ? "*" : names);
    },
    ExportAllDeclaration(p) {
      add(p.node.source.value, "*");
      m.reexportAll = true;
    },
    ExportNamedDeclaration(p) {
      const n = p.node;
      if (n.source) add(n.source.value, new Set(n.specifiers.map((s) => s.local.name)));
      for (const s of n.specifiers) m.exports.set(s.exported.name || s.exported.value, n.loc.start.line);
      const d = n.declaration;
      if (d) {
        if (d.id) m.exports.set(d.id.name, n.loc.start.line);
        for (const v of d.declarations || []) {
          if (v.id.type === "Identifier") m.exports.set(v.id.name, n.loc.start.line);
          else if (v.id.type === "ObjectPattern") for (const pr of v.id.properties) if (pr.value && pr.value.name) m.exports.set(pr.value.name, n.loc.start.line);
        }
      }
    },
    ExportDefaultDeclaration(p) {
      m.exports.set("default", p.node.loc.start.line);
    },
    AssignmentExpression(p) {
      const l = p.node.left;
      if (l.type !== "MemberExpression") return;
      const isME = (x) => x.type === "MemberExpression" && x.object.name === "module" && x.property.name === "exports";
      if (isME(l)) {
        const r = p.node.right;
        if (r.type === "ObjectExpression") {
          for (const pr of r.properties) {
            if (pr.type === "SpreadElement") m.cjsWhole = true;
            else if (pr.key) m.exports.set(pr.key.name || pr.key.value, pr.loc.start.line);
          }
        } else m.cjsWhole = true; // module.exports = something whole
      } else if ((l.object.name === "exports" || isME(l.object)) && l.property.name) m.exports.set(l.property.name, p.node.loc.start.line);
    },
    CallExpression(p) {
      const n = p.node;
      const arg = n.arguments[0];
      const lit = arg && (arg.type === "StringLiteral" ? arg.value : arg.type === "TemplateLiteral" && arg.quasis.length === 1 ? arg.quasis[0].value.cooked : null);
      if (n.callee.type === "Import") return add(lit, "*");
      const callee = n.callee;
      const isReq = callee.type === "Identifier" && callee.name === "require";
      const isMock = callee.type === "MemberExpression" && callee.object.name === "jest" && ["mock", "requireActual", "doMock"].includes(callee.property.name);
      if (isMock) return add(lit, "*");
      if (!isReq || lit == null) {
        // require(path.join(...)) and the like: note it
        if (isReq) m.dynamicRequire = (m.dynamicRequire || 0) + 1;
        return;
      }
      const par = p.parentPath;
      if (par.isVariableDeclarator() && par.node.init === n) {
        const id = par.node.id;
        if (id.type === "ObjectPattern") {
          const names = new Set();
          let rest = false;
          for (const pr of id.properties) {
            if (pr.type === "RestElement") rest = true;
            else names.add(pr.key.name || pr.key.value);
          }
          return add(lit, rest ? "*" : names);
        }
        if (id.type === "Identifier") {
          // const X = require("x"): which X.<name> are read? anything else makes it "all"
          const b = par.scope.getBinding(id.name);
          const names = new Set();
          let all = false;
          for (const ref of b ? b.referencePaths : []) {
            const pp = ref.parentPath;
            if (pp.isMemberExpression() && pp.node.object === ref.node && !pp.node.computed) names.add(pp.node.property.name);
            else all = true;
          }
          if (!b || !b.referencePaths.length) return add(lit, new Set()); // required, never read
          return add(lit, all ? "*" : names);
        }
      }
      if (par.isMemberExpression() && par.node.object === n && !par.node.computed) return add(lit, new Set([par.node.property.name]));
      return add(lit, "*");
    },
  });
}

// ---- reachability
const ENTRIES = ["src/index.js", "src/setupProxy.js", "server/index.js", "server/db-check.js", "scripts/dev.js", "scripts/prerender.js", "scripts/og-images.js", "deploy/ecosystem.config.cjs"].map((x) => path.join(root, x)).filter((x) => mods.has(x));
function reach(starts) {
  const seen = new Set(starts);
  const q = [...starts];
  while (q.length) {
    const f = q.pop();
    const m = mods.get(f);
    if (!m) continue;
    for (const i of m.imports) if (i.to && !i.to.startsWith("MISSING:") && !seen.has(i.to)) {
      seen.add(i.to);
      q.push(i.to);
    }
  }
  return seen;
}
const prod = reach(ENTRIES);
const tests = [...mods.keys()].filter(isTest);
const viaTests = reach(tests);

const deadFiles = [];
const testOnlyFiles = [];
for (const f of mods.keys()) {
  if (isTest(f) || prod.has(f)) continue;
  (viaTests.has(f) ? testOnlyFiles : deadFiles).push({ file: rel(f), lines: mods.get(f).code.split("\n").length });
}
// css and other non-script files reached
const cssAll = walk(path.join(root, "src"), [".css"]);
const cssDead = cssAll.filter((c) => !prod.has(c)).map(rel);

// ---- exports
const usedProd = new Map();
const usedTest = new Map();
const note = (map, to, names) => {
  if (!map.has(to)) map.set(to, new Set());
  const s = map.get(to);
  if (names === "*") s.add("*");
  else for (const n of names) s.add(n);
};
for (const [f, m] of mods) for (const i of m.imports) if (i.to && f !== i.to) note(isTest(f) || !prod.has(f) ? usedTest : usedProd, i.to, i.names);
const count = (hay, name) => (hay.match(new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, "\\$")}(?![\\w$])`, "g")) || []).length;
const deadExports = [];
const testOnlyExports = [];
let needless = 0;
for (const [f, m] of mods) {
  if (isTest(f) || !prod.has(f) || !m.exports.size) continue;
  const up = usedProd.get(f) || new Set();
  const ut = usedTest.get(f) || new Set();
  if (up.has("*")) continue;
  const cjs = /module\.exports|exports\./.test(m.bare || "");
  for (const [name, line] of m.exports) {
    if (up.has(name)) continue;
    if (name === "default") {
      if (!ut.has("default") && !ut.has("*")) deadExports.push({ file: rel(f), name, line, own: "?" });
      continue;
    }
    const own = count(m.bare || m.code, name);
    const internal = own > (cjs ? 2 : 1); // its declaration (and its place in module.exports) do not count
    if (internal) {
      needless += 1;
      continue;
    }
    (ut.has(name) || ut.has("*") ? testOnlyExports : deadExports).push({ file: rel(f), name, line });
  }
}

// ---- packages
const pkgUse = new Map();
for (const [f, m] of mods) for (const i of m.imports) if (i.pkg) {
  if (!pkgUse.has(i.pkg)) pkgUse.set(i.pkg, []);
  pkgUse.get(i.pkg).push(rel(f));
}
const builtin = new Set(require("module").builtinModules.flatMap((x) => [x, "node:" + x]));
const readPkg = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const rootPkg = readPkg("package.json");
const srvPkg = readPkg("server/package.json");
const usedBy = (name, where) => (pkgUse.get(name) || []).filter((f) => where.some((w) => f.startsWith(w)));
const depRows = [];
for (const [kind, deps, where] of [["root dependency", rootPkg.dependencies || {}, ["src/", "scripts/"]], ["root devDependency", rootPkg.devDependencies || {}, ["src/", "scripts/"]], ["server dependency", srvPkg.dependencies || {}, ["server/"]]]) {
  for (const name of Object.keys(deps)) {
    const u = usedBy(name, where);
    const elsewhere = (pkgUse.get(name) || []).filter((f) => !u.includes(f));
    depRows.push({ kind, name, version: deps[name], files: u.length, example: u[0] || "", usedElsewhere: elsewhere[0] || "" });
  }
}
const undeclared = [];
for (const [name, fl] of pkgUse) {
  if (builtin.has(name) || name.startsWith("node:")) continue;
  const inRoot = (rootPkg.dependencies || {})[name] || (rootPkg.devDependencies || {})[name];
  const inSrv = (srvPkg.dependencies || {})[name];
  const srvFiles = fl.filter((f) => f.startsWith("server/"));
  const cliFiles = fl.filter((f) => !f.startsWith("server/"));
  if (srvFiles.length && !inSrv) undeclared.push({ name, where: "server", example: srvFiles[0], n: srvFiles.length });
  if (cliFiles.length && !inRoot) undeclared.push({ name, where: "root", example: cliFiles[0], n: cliFiles.length });
}
const missing = [];
for (const [f, m] of mods) for (const i of m.imports) if (i.to && i.to.startsWith("MISSING:")) missing.push({ from: rel(f), to: i.to.slice(8) });

const result = {
  counts: { files: mods.size, tests: tests.length, prodReachable: [...prod].filter((f) => mods.has(f)).length, parseErrors: [...mods].filter(([, m]) => m.error).map(([f, m]) => `${rel(f)}: ${m.error}`) },
  deadFiles: deadFiles.sort((a, b) => b.lines - a.lines),
  testOnlyFiles: testOnlyFiles.sort((a, b) => b.lines - a.lines),
  cssNotImported: cssDead,
  deadExports,
  testOnlyExports,
  needlessExportCount: needless,
  dependencies: depRows,
  undeclared,
  missingImports: missing,
  dynamicRequires: [...mods].filter(([, m]) => m.dynamicRequire).map(([f, m]) => `${rel(f)} (${m.dynamicRequire})`),
  usedProd: Object.fromEntries([...usedProd].map(([f, s]) => [rel(f), [...s]])),
  usedTest: Object.fromEntries([...usedTest].map(([f, s]) => [rel(f), [...s]])),
  prodFiles: [...prod].filter((f) => mods.has(f) && !isTest(f)).map(rel),
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "graph.json"), JSON.stringify(result, null, 1));
const sum = (a) => a.reduce((s, x) => s + (x.lines || 0), 0);
console.log(JSON.stringify(result.counts));
console.log(`dead files: ${deadFiles.length} (${sum(deadFiles)} lines) | test-only files: ${testOnlyFiles.length} (${sum(testOnlyFiles)} lines) | css not imported: ${cssDead.length}`);
console.log(`dead exports: ${deadExports.length} | exports used only by tests: ${testOnlyExports.length} | needless exports (used in own file only): ${needless}`);
console.log(`missing imports: ${missing.length} | undeclared packages: ${undeclared.length} | files with computed require(): ${result.dynamicRequires.length}`);
