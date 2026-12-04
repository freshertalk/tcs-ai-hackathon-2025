// Phase 2 audit, read-only: class methods and object-literal functions whose NAME is never used as a property anywhere in
// production code (x.name, x?.name, x["name"], { name } destructuring, "name" string). Name-based, so it under-reports.
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const parser = require(require.resolve("@babel/parser", { paths: [root] }));
const traverse = require(require.resolve("@babel/traverse", { paths: [root] })).default;
const G = JSON.parse(fs.readFileSync(path.join(outDir, "graph.json"), "utf8"));
const walk = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (["node_modules", "build", "data", ".git", "coverage"].includes(e.name)) continue;
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(js|jsx|cjs|mjs)$/.test(e.name)) out.push(f);
  }
  return out;
};
const all = [...walk(path.join(root, "src")), ...walk(path.join(root, "server")), ...walk(path.join(root, "scripts"))].map((f) => path.relative(root, f).split(path.sep).join("/"));
const isTest = (f) => /(\.test\.jsx?$|\/test\/|__mocks__|setupTests)/.test(f);
const defs = []; // { file, cls, name, line, lines }
const usesProd = new Map();
const usesTest = new Map();
const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
for (const file of all) {
  const code = fs.readFileSync(path.join(root, file), "utf8");
  let ast;
  try {
    ast = parser.parse(code, { sourceType: "unambiguous", errorRecovery: true, plugins: ["jsx"] });
  } catch (e) {
    continue;
  }
  const uses = isTest(file) ? usesTest : usesProd;
  traverse(ast, {
    ClassMethod(p) {
      if (isTest(file) || p.node.kind !== "method" || p.node.computed || p.node.key.type !== "Identifier") return;
      const cls = p.parentPath.parentPath.node.id ? p.parentPath.parentPath.node.id.name : "(class)";
      defs.push({ file, cls, name: p.node.key.name, line: p.node.loc.start.line, lines: p.node.loc.end.line - p.node.loc.start.line + 1 });
    },
    MemberExpression(p) {
      const pr = p.node.property;
      if (!p.node.computed && pr.type === "Identifier") bump(uses, pr.name);
      else if (pr.type === "StringLiteral") bump(uses, pr.value);
    },
    OptionalMemberExpression(p) {
      const pr = p.node.property;
      if (!p.node.computed && pr.type === "Identifier") bump(uses, pr.name);
      else if (pr.type === "StringLiteral") bump(uses, pr.value);
    },
    ObjectPattern(p) {
      for (const pr of p.node.properties) if (pr.type === "ObjectProperty" && pr.key.type === "Identifier") bump(uses, pr.key.name);
    },
    StringLiteral(p) {
      if (/^[A-Za-z_$][\w$]*$/.test(p.node.value)) bump(uses, p.node.value);
    },
  });
}
const dead = defs.filter((d) => !usesProd.get(d.name) && !usesTest.get(d.name));
const tOnly = defs.filter((d) => !usesProd.get(d.name) && usesTest.get(d.name));
fs.writeFileSync(path.join(outDir, "methods.json"), JSON.stringify({ dead, tOnly }, null, 1));
const sum = (a) => a.reduce((s, x) => s + x.lines, 0);
console.log(`class methods: ${defs.length} | never named anywhere: ${dead.length} (${sum(dead)} lines) | named only in tests: ${tOnly.length} (${sum(tOnly)} lines)`);
console.log("NEVER:");
for (const d of dead) console.log(" ", `${d.file}:${d.line}`, `${d.cls}.${d.name}`, d.lines);
console.log("TEST ONLY:");
for (const d of tOnly) console.log(" ", `${d.file}:${d.line}`, `${d.cls}.${d.name}`, d.lines);
