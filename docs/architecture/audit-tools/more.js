// Phase 2 audit, read-only: routes nobody calls, assets nobody references, style classes nobody uses,
// functions written more than once, endpoints read from many places, declarations never read.
// usage: node more.js <repoRoot> <outDir>
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const outDir = path.resolve(process.argv[3]);
const parser = require(require.resolve("@babel/parser", { paths: [root] }));
const traverse = require(require.resolve("@babel/traverse", { paths: [root] })).default;
const rel = (f) => path.relative(root, f).replace(/\\/g, "/");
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
const isTest = (f) => /\.test\.js$/.test(f) || /[\\/]server[\\/]test[\\/]/.test(f) || /[\\/]__fixtures__[\\/]/.test(f);
const js = (n) => /\.(js|jsx|cjs)$/.test(n);
const srcFiles = walk(path.join(root, "src"), js).filter((f) => !isTest(f));
const srvFiles = walk(path.join(root, "server"), js).filter((f) => !isTest(f));
const parse = (f) => parser.parse(fs.readFileSync(f, "utf8"), { sourceType: "unambiguous", errorRecovery: true, plugins: ["jsx"] });

/* ------------------------------------------------------------------ 1. server routes */
const routes = [];
for (const f of srvFiles) {
  traverse(parse(f), {
    CallExpression(p) {
      const c = p.node.callee;
      if (c.type !== "MemberExpression" || !["get", "post", "put", "delete", "patch"].includes(c.property.name)) return;
      const a = p.node.arguments[0];
      if (!a) return;
      let s = null;
      if (a.type === "StringLiteral") s = a.value;
      else if (a.type === "TemplateLiteral") s = a.quasis.map((q) => q.value.cooked).join(":x");
      if (s && s.startsWith("/api")) routes.push({ method: c.property.name.toUpperCase(), path: s, at: `${rel(f)}:${p.node.loc.start.line}` });
    },
  });
}

/* ------------------------------------------------------------------ 2. what the browser asks for */
const shapes = new Map(); // shape → Set(files)
const words = new Set();
const prefixes = new Set();
const suffixes = new Set();
const apiGets = new Map(); // shape → Set(files) for api("...") reads
const addShape = (s, f) => {
  if (!s || !s.includes("/api/")) return;
  const clean = s.slice(s.indexOf("/api/")).split("?")[0].replace(/\/+$/, "");
  if (!shapes.has(clean)) shapes.set(clean, new Set());
  shapes.get(clean).add(rel(f));
};
const tokens = (s) => String(s).split(/[^A-Za-z0-9_-]+/).filter(Boolean);
for (const f of [...srcFiles, ...walk(path.join(root, "scripts"), js), ...walk(path.join(root, "deploy"), () => true)]) {
  if (!js(f)) {
    for (const m of fs.readFileSync(f, "utf8").matchAll(/\/api\/[A-Za-z0-9/_:-]+/g)) addShape(m[0], f);
    continue;
  }
  const ast = parse(f);
  const consts = new Map();
  traverse(ast, {
    VariableDeclarator(p) {
      const i = p.node.init;
      if (p.node.id.type === "Identifier" && i && p.parentPath.parentPath.isProgram()) {
        if (i.type === "StringLiteral") consts.set(p.node.id.name, i.value);
        else if (i.type === "TemplateLiteral" && i.quasis.length === 1) consts.set(p.node.id.name, i.quasis[0].value.cooked);
      }
    },
  });
  const tpl = (n) => {
    let s = "";
    n.quasis.forEach((q, i) => {
      s += q.value.cooked;
      const e = n.expressions[i];
      if (e) s += e.type === "Identifier" && consts.has(e.name) ? consts.get(e.name) : e.type === "TemplateLiteral" ? tpl(e) : e.type === "LogicalExpression" && e.right.type === "TemplateLiteral" ? tpl(e.right) : "*";
    });
    return s;
  };
  traverse(ast, {
    StringLiteral(p) {
      addShape(p.node.value, f);
      for (const t of tokens(p.node.value)) words.add(t);
    },
    JSXText(p) {
      /* text, not class names */
    },
    TemplateLiteral(p) {
      const n = p.node;
      addShape(tpl(n), f);
      n.quasis.forEach((q, i) => {
        const raw = q.value.cooked || "";
        for (const t of tokens(raw)) words.add(t);
        if (i < n.expressions.length) {
          const m = raw.match(/([A-Za-z0-9_-]+)$/);
          if (m) prefixes.add(m[1]);
        }
        if (i > 0) {
          const m = raw.match(/^([A-Za-z0-9_-]+)/);
          if (m) suffixes.add(m[1]);
        }
      });
    },
    BinaryExpression(p) {
      const n = p.node;
      if (n.operator !== "+") return;
      if (n.left.type === "StringLiteral") {
        addShape(`${n.left.value}*`, f);
        const m = n.left.value.match(/([A-Za-z0-9_-]+)$/);
        if (m) prefixes.add(m[1]);
      }
      if (n.left.type === "Identifier" && consts.has(n.left.name) && n.right.type === "StringLiteral") addShape(consts.get(n.left.name) + n.right.value, f);
    },
    CallExpression(p) {
      const c = p.node.callee;
      if (c.type !== "Identifier" || c.name !== "api") return;
      const a = p.node.arguments[0];
      const o = p.node.arguments[1];
      let method = "GET";
      if (o && o.type === "ObjectExpression") for (const pr of o.properties) if (pr.key && pr.key.name === "method" && pr.value.type === "StringLiteral") method = pr.value.value;
      if (o && o.type !== "ObjectExpression") method = "?";
      if (method !== "GET" || !a) return;
      let s = a.type === "StringLiteral" ? a.value : a.type === "TemplateLiteral" ? tpl(a) : a.type === "Identifier" && consts.has(a.name) ? consts.get(a.name) : null;
      if (!s || !s.includes("/api/")) return;
      s = s.split("?")[0];
      if (!apiGets.has(s)) apiGets.set(s, new Set());
      apiGets.get(s).add(rel(f));
    },
  });
}
const segs = (s) => s.split("/").filter(Boolean);
const segMatch = (r, c) => r.startsWith(":") || c === "*" || r === c || (c.includes("*") && new RegExp(`^${c.split("*").map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(r));
function matchRoute(rp) {
  const R = segs(rp);
  let prefix = null;
  for (const [shape, fl] of shapes) {
    const C = segs(shape);
    const n = Math.min(R.length, C.length);
    let ok = true;
    for (let i = 0; i < n && ok; i += 1) ok = segMatch(R[i], C[i]);
    if (!ok) continue;
    if (C.length === R.length) return { kind: "exact", shape, file: [...fl][0] };
    // a shape ending in a wildcard may stand for further segments ("…/vault/*" for a built path)
    if (C.length < R.length && C[C.length - 1].includes("*")) return { kind: "wildcard", shape, file: [...fl][0] };
    if (C.length < R.length && C.length >= 4 && !prefix) prefix = { kind: "prefix", shape, file: [...fl][0] };
  }
  return prefix;
}
const routeRows = routes.map((r) => ({ ...r, match: matchRoute(r.path) }));
const unmatched = routeRows.filter((r) => !r.match);
const prefixOnly = routeRows.filter((r) => r.match && r.match.kind === "prefix");

/* ------------------------------------------------------------------ 3. assets */
const hay = [];
for (const f of [...walk(path.join(root, "src"), () => true), ...walk(path.join(root, "scripts"), () => true), ...walk(path.join(root, "server"), js), ...walk(path.join(root, "deploy"), () => true)]) hay.push([rel(f), fs.readFileSync(f, "utf8")]);
const pub = walk(path.join(root, "public"), () => true);
for (const f of pub) if (/\.(html|json|txt|xml|webmanifest)$/.test(f) || /_headers|_redirects/.test(f)) hay.push([rel(f), fs.readFileSync(f, "utf8")]);
const assets = [];
for (const f of [...pub, ...walk(path.join(root, "src"), (n) => /\.(png|jpe?g|webp|svg|gif|ico|woff2?|ttf|otf|mp3|mp4|pdf)$/i.test(n))]) {
  const name = path.basename(f);
  const stem = name.replace(/(-sm)?\.[a-z0-9]+$/i, "");
  const refs = hay.filter(([hf, text]) => hf !== rel(f) && text.includes(name));
  const loose = refs.length ? [] : hay.filter(([hf, text]) => hf !== rel(f) && stem.length > 5 && text.includes(stem));
  assets.push({ file: rel(f), bytes: fs.statSync(f).size, refs: refs.length, example: refs[0] ? refs[0][0] : "", byStem: loose[0] ? loose[0][0] : "" });
}

/* ------------------------------------------------------------------ 4. style classes */
const cssRows = [];
const classHome = new Map();
for (const f of walk(path.join(root, "src"), (n) => n.endsWith(".css"))) {
  const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  let depth = 0;
  let start = 0;
  const seen = new Set();
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") {
      const prelude = text.slice(start, i);
      if (!/^\s*@(keyframes|font-face|property)/.test(prelude)) {
        for (const m of prelude.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
          const cls = m[1];
          if (seen.has(cls)) continue;
          seen.add(cls);
          const line = text.slice(0, start + m.index).split("\n").length;
          if (!classHome.has(cls)) classHome.set(cls, []);
          classHome.get(cls).push(`${rel(f)}:${line}`);
        }
      }
      depth += 1;
      start = i + 1;
    } else if (ch === "}") {
      depth -= 1;
      start = i + 1;
    } else if (ch === ";" && depth > 0) start = i + 1;
  }
  cssRows.push({ file: rel(f), classes: seen.size, lines: text.split("\n").length });
}
// class names also appear in the prerendered public page and in server-sent strings
for (const f of [path.join(root, "public", "index.html")]) if (fs.existsSync(f)) for (const t of tokens(fs.readFileSync(f, "utf8"))) words.add(t);
const pre = [...prefixes].filter((p) => p.length >= 2);
const suf = [...suffixes].filter((p) => p.length >= 3);
const unusedClasses = [];
const dynamicClasses = [];
for (const [cls, homes] of classHome) {
  if (words.has(cls)) continue;
  const dyn = pre.some((p) => cls.startsWith(p) && cls.length > p.length) || suf.some((s) => cls.endsWith(s) && cls.length > s.length);
  (dyn ? dynamicClasses : unusedClasses).push({ cls, at: homes[0], files: homes.length });
}
const perFile = {};
for (const u of unusedClasses) {
  const f = u.at.split(":")[0];
  perFile[f] = (perFile[f] || 0) + 1;
}

/* ------------------------------------------------------------------ 5. the same function written many times */
const byText = new Map();
const byBody = new Map();
const unread = [];
for (const f of [...srcFiles, ...srvFiles]) {
  const code = fs.readFileSync(f, "utf8");
  let ast;
  try {
    ast = parse(f);
  } catch (_) {
    continue;
  }
  traverse(ast, {
    Program(p) {
      for (const [name, b] of Object.entries(p.scope.bindings)) {
        const n = b.path.node;
        const fn = n.type === "FunctionDeclaration" ? n : n.type === "VariableDeclarator" && n.init && ["ArrowFunctionExpression", "FunctionExpression"].includes(n.init.type) ? n.init : null;
        if (!b.referenced && b.kind !== "module" && !(b.path.parentPath && b.path.parentPath.parentPath && b.path.parentPath.parentPath.isExportNamedDeclaration()) && !b.path.parentPath.isExportNamedDeclaration() && !b.path.parentPath.isExportDefaultDeclaration()) {
          unread.push({ file: rel(f), name, line: n.loc.start.line, kind: fn ? "function" : b.kind });
        }
        if (!fn) continue;
        const body = code.slice(fn.start, fn.end).replace(/\s+/g, " ");
        if (body.length < 25) continue;
        const key = `${name} = ${body}`;
        if (!byText.has(key)) byText.set(key, []);
        byText.get(key).push(rel(f));
        if (body.length >= 60) {
          if (!byBody.has(body)) byBody.set(body, []);
          byBody.get(body).push(`${name}@${rel(f)}`);
        }
      }
      p.stop();
    },
  });
}
const dupSame = [...byText].filter(([, fl]) => fl.length >= 3).map(([k, fl]) => ({ name: k.split(" = ")[0], copies: fl.length, chars: k.length, files: fl })).sort((a, b) => b.copies - a.copies);
const dupBody = [...byBody].filter(([, fl]) => fl.length >= 3 && new Set(fl.map((x) => x.split("@")[0])).size > 1).map(([k, fl]) => ({ copies: fl.length, chars: k.length, names: [...new Set(fl.map((x) => x.split("@")[0]))], files: fl.map((x) => x.split("@")[1]) })).sort((a, b) => b.copies - a.copies);
// one name, several different bodies (the helper drifted)
const byName = new Map();
for (const [k, fl] of byText) {
  const name = k.split(" = ")[0];
  if (!byName.has(name)) byName.set(name, { variants: 0, copies: 0 });
  const e = byName.get(name);
  e.variants += 1;
  e.copies += fl.length;
}
const drift = [...byName].filter(([, e]) => e.copies >= 6).map(([name, e]) => ({ name, copies: e.copies, variants: e.variants })).sort((a, b) => b.copies - a.copies);

/* ------------------------------------------------------------------ 6. endpoints read from many places */
const manyReaders = [...apiGets].map(([s, fl]) => ({ endpoint: s, files: [...fl] })).filter((x) => x.files.length >= 3).sort((a, b) => b.files.length - a.files.length);

const result = { routes: routeRows.length, unmatched, prefixOnly, assets, cssRows, unusedClasses, dynamicClasses: dynamicClasses.length, unusedPerFile: perFile, classTotal: classHome.size, dupSame, dupBody, drift, manyReaders, unread };
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "more.json"), JSON.stringify(result, null, 1));
console.log(`routes ${routeRows.length} | no caller found ${unmatched.length} | prefix match only ${prefixOnly.length}`);
console.log(`assets ${assets.length} | not referenced ${assets.filter((a) => !a.refs).length} (${Math.round(assets.filter((a) => !a.refs).reduce((s, a) => s + a.bytes, 0) / 1024)} KB)`);
console.log(`style classes ${classHome.size} | unused ${unusedClasses.length} | possibly dynamic ${dynamicClasses.length}`);
console.log(`same function 3+ files: ${dupSame.length} groups | same body other name: ${dupBody.length} | helper names with 6+ copies: ${drift.length}`);
console.log(`GET endpoints read from 3+ files: ${manyReaders.length} | top-level declarations never read: ${unread.length}`);
