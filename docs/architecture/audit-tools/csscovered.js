// Which style declarations can never be seen, because another rule always overrides them? (30 Dec 2026, read-only without --write)
// A declaration goes only when it is PROVED covered, not when it merely lost on the pages looked at. For every selector of its rule there
// is a rule that sets the same property, applies whenever this one does (the same @media/@container conditions or fewer), matches every
// element this one matches, and wins: more specific, or as specific and later in the same file (across files the order is not used).
// "Matches every element" is decided on the selectors: the other's last part asks for nothing this one's does not, and so on up the
// ancestors.
// usage: node csscovered.js <repoRoot> [--write] [--list]
const fs = require("fs");
const path = require("path");
const root = path.resolve(process.argv[2]);
const WRITE = process.argv.includes("--write");
const LIST = process.argv.includes("--list");
const postcss = require(require.resolve("postcss", { paths: [root] }));
const sp = require(require.resolve("postcss-selector-parser", { paths: [root] }));

// Which classes stand only on the Desk? Those named only by components that nothing but Analyzer.jsx leads to (and that draw in their
// place, without a portal). Around them its root and the terminal's are always there.
const DESK_SCOPE = [["adm"], ["tm"], ["an", "dk", "dk4"]];
const deskOnly = (() => {
  const js = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.jsx?$/.test(e.name) && !/\.test\.jsx?$/.test(e.name)) js.push(p);
    }
  })(path.join(root, "src"));
  const text = new Map(js.map((f) => [f, fs.readFileSync(f, "utf8")]));
  const find = (from, to) => ["", ".jsx", ".js", "/index.jsx", "/index.js"].map((x) => path.resolve(path.dirname(from), to) + x).find((p) => text.has(p));
  const uses = new Map(js.map((f) => [f, [...text.get(f).matchAll(/(?:from\s+|import\s*\(\s*|import\s+|require\(\s*)["'](\.[^"']+)["']/g)].map((m) => find(f, m[1])).filter(Boolean)]));
  const start = path.join(root, "src/admin/stock/analyzer/Analyzer.jsx");
  const reach = (from, block) => {
    const seen = new Set();
    const go = [from];
    while (go.length) {
      const f = go.pop();
      if (seen.has(f) || f === block) continue;
      seen.add(f);
      go.push(...(uses.get(f) || []));
    }
    return seen;
  };
  const other = reach(path.join(root, "src/index.js"), start);
  const own = [...reach(start)].filter((f) => !other.has(f) && !/createPortal/.test(text.get(f)));
  const words = (list) => new Set(list.flatMap((f) => text.get(f).match(/[A-Za-z][\w-]*/g) || []));
  const mine = words(own);
  // the help words and the scroll helper name classes only to find them; every other file that names the class makes it doubtful
  const theirs = words(js.filter((f) => !own.includes(f) && f !== start && !/help\/glossary\.js$|motion\/flow\.js$/.test(f)));
  return (c) => mine.has(c) && !theirs.has(c);
})();

const COVERS = {
  padding: ["padding-top", "padding-right", "padding-bottom", "padding-left"],
  margin: ["margin-top", "margin-right", "margin-bottom", "margin-left"],
  border: ["border-top", "border-right", "border-bottom", "border-left", "border-color", "border-width", "border-style", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width"],
  "border-left": ["border-left-color", "border-left-width", "border-left-style"],
  "border-right": ["border-right-color", "border-right-width", "border-right-style"],
  "border-top": ["border-top-color", "border-top-width", "border-top-style"],
  "border-bottom": ["border-bottom-color", "border-bottom-width", "border-bottom-style"],
  "border-color": ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color"],
  "border-radius": ["border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius"],
  background: ["background-color", "background-image"],
  font: ["font-size", "font-weight", "font-family", "line-height", "font-style"],
  flex: ["flex-grow", "flex-shrink", "flex-basis"],
  gap: ["row-gap", "column-gap"],
  overflow: ["overflow-x", "overflow-y"],
  inset: ["top", "right", "bottom", "left"],
  "grid-area": ["grid-row", "grid-column"],
};
const coveredBy = new Map();
for (const [k, list] of Object.entries(COVERS)) for (const p of list) coveredBy.set(p, [...(coveredBy.get(p) || []), k]);

/** A selector as alternatives (":is" opened), each { parts: [{ simple: Set, comb }], spec: [a,b,c], pe }; null when it cannot be read. */
function read(selector) {
  const ast = sp().astSync(selector);
  return ast.nodes.map((sel) => {
    let alts = [{ parts: [{ simple: new Set(), comb: " " }], spec: [0, 0, 0] }];
    const clone = (a) => ({ parts: a.parts.map((x) => ({ simple: new Set(x.simple), comb: x.comb })), spec: [...a.spec] });
    for (const n of sel.nodes) {
      const each = (fn) => alts.forEach((a) => fn(a.parts[a.parts.length - 1].simple, a));
      if (n.type === "combinator") alts.forEach((a) => a.parts.push({ simple: new Set(), comb: n.value.trim() || " " }));
      else if (n.type === "class") each((s, a) => (s.add(`.${n.value}`), a.spec[1]++));
      else if (n.type === "id") each((s, a) => (s.add(`#${n.value}`), a.spec[0]++));
      else if (n.type === "tag") each((s, a) => (s.add(n.value.toLowerCase()), a.spec[2]++));
      else if (n.type === "attribute") each((s, a) => (s.add(n.toString().trim()), a.spec[1]++));
      else if (n.type === "universal" || n.type === "comment") continue;
      else if (n.type === "pseudo") {
        const v = n.value.toLowerCase();
        if ((v === ":is" || v === ":where") && n.nodes.length) {
          const inner = read(n.nodes.map(String).join(",")).flat();
          if (inner.some((x) => !x || x.parts.length !== 1)) return null; // a list with descendants inside: left alone
          const top = v === ":where" ? [0, 0, 0] : inner.map((x) => x.spec).sort((p, q) => q[0] - p[0] || q[1] - p[1] || q[2] - p[2])[0];
          alts = alts.flatMap((a) => inner.map((x) => {
            const c = clone(a);
            for (const t of x.parts[0].simple) c.parts[c.parts.length - 1].simple.add(t);
            c.spec = c.spec.map((z, i) => z + top[i]);
            return c;
          }));
          if (alts.length > 300) return null;
        } else {
          const el = v.startsWith("::") || [":before", ":after"].includes(v);
          let add = el ? [0, 0, 1] : [0, 1, 0];
          if ([":not", ":has"].includes(v)) {
            const inner = read(n.nodes.map(String).join(",")).flat();
            if (inner.some((x) => !x)) return null;
            add = inner.map((x) => x.spec).sort((p, q) => q[0] - p[0] || q[1] - p[1] || q[2] - p[2])[0];
          }
          each((s, a) => (s.add(n.toString().trim()), (a.spec = a.spec.map((z, i) => z + add[i]))));
        }
      } else return null;
    }
    return alts;
  });
}
const isPE = (t) => /^::|^:(before|after)$/.test(t);
/** Does compound q ask for nothing that compound s does not promise? */
const within = (q, s) => {
  for (const t of q) if (!s.has(t)) return false;
  for (const t of s) if (isPE(t) && !q.has(t)) return false;
  return true;
};
/** The ancestors a selector promises, outermost first: those it names, and the Desk's own when it names a Desk class. */
function promised(s) {
  const named = s.parts.slice(0, -1).map((p) => p.simple);
  const all = [...s.parts].some((p) => [...p.simple].some((t) => t[0] === "." && deskOnly(t.slice(1))));
  if (!all) return { scopes: [], named };
  return { scopes: DESK_SCOPE.map((l) => new Set(l.map((c) => `.${c}`))), named };
}
/** Every element that s matches is matched by q (a proof, never a guess: false when unsure). */
function implies(s, q) {
  if (q.parts.some((p, i) => i > 0 && ["+", "~"].includes(p.comb))) return false;
  const last = s.parts[s.parts.length - 1].simple;
  if (!within(q.parts[q.parts.length - 1].simple, last)) return false;
  const { scopes, named } = promised(s);
  const childOf = (i) => s.parts[i + 1] && s.parts[i + 1].comb === ">";
  let i = named.length - 1; // walk q's ancestors from the nearest
  let k = scopes.length - 1;
  for (let j = q.parts.length - 2; j >= 0; j--) {
    const want = q.parts[j].simple;
    if (q.parts[j + 1].comb === ">") {
      // a parent: only when s names the same parent at the same place
      if (j !== q.parts.length - 2 || i !== named.length - 1 || !childOf(i) || !within(want, named[i])) return false;
      i--;
      continue;
    }
    if (["+", "~"].includes((s.parts[i + 1] || {}).comb)) return false;
    let ok = false;
    while (i >= 0) {
      const at = i--;
      if (s.parts[at + 1] && ["+", "~"].includes(s.parts[at + 1].comb)) return false;
      if (within(want, named[at])) {
        ok = true;
        break;
      }
    }
    while (!ok && k >= 0) if (within(want, scopes[k--])) ok = true;
    if (!ok) return false;
  }
  return true;
}
const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(d, e.name));
    else if (e.name.endsWith(".css")) files.push(path.join(d, e.name));
  }
})(path.join(root, "src", "admin"));

const rules = [];
const sheets = files.map((f) => ({ f, ast: postcss.parse(fs.readFileSync(f, "utf8"), { from: f }) }));
let order = 0;
for (const { f, ast } of sheets)
  ast.walkRules((r) => {
    const conds = [];
    for (let p = r.parent; p && p.type !== "root"; p = p.parent) {
      if (p.type !== "atrule" || !["media", "container", "supports"].includes(p.name)) return;
      conds.push(`@${p.name} ${p.params.replace(/\s+/g, " ").trim()}`);
    }
    let sel = null;
    try {
      sel = read(r.selector);
    } catch (_) {
      sel = null;
    }
    if (!sel || sel.some((x) => !x)) return;
    rules.push({ f, r, conds, sel, order: order++ });
  });

// the covering rules, by property and by a class (or tag) their last part asks for
const idx = new Map();
const keyOf = (simple) => [...simple].filter((t) => t[0] === ".").pop() || [...simple].find((t) => /^[a-z]/.test(t)) || "*";
for (const R of rules)
  for (const d of R.r.nodes)
    if (d.type === "decl")
      R.sel.forEach((alts) => alts.forEach((q) => {
        const k = `${d.prop}|${keyOf(q.parts[q.parts.length - 1].simple)}`;
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push({ R, q, d });
      }));

function covered(R, s, d) {
  const props = [d.prop, ...(coveredBy.get(d.prop) || [])];
  const last = s.parts[s.parts.length - 1].simple;
  const keys = [...last].filter((t) => t[0] === "." || /^[a-z]/.test(t)).concat("*");
  for (const p of props)
    for (const k of keys)
      for (const c of idx.get(`${p}|${k}`) || []) {
        if (c.R === R && !(c.d !== d && R.r.index(c.d) > R.r.index(d))) continue;
        if (c.d.gone) continue;
        if (d.important && !c.d.important) continue;
        if (!c.R.conds.every((x) => R.conds.includes(x))) continue;
        if (!(c.d.important && !d.important)) {
          const v = cmp(c.q.spec, s.spec);
          if (v < 0) continue;
          if (v === 0 && !(c.R.f === R.f && (c.R.order > R.order || c.R === R))) continue;
        }
        // a value the browser may not know is a fallback pair, not a cover
        if (c.R === R && /color-mix|dvh|svh|lvh|oklch|env\(/.test(c.d.value)) continue;
        if (/color-mix|dvh|svh|oklch/.test(c.d.value) && !/color-mix|dvh|svh|oklch/.test(d.value)) continue;
        if (implies(s, c.q)) return c;
      }
  return null;
}

let bytes = 0;
let decls = 0;
let whole = 0;
const by = new Map();
const touched = new Set();
for (const R of rules) {
  for (const d of [...R.r.nodes]) {
    if (d.type !== "decl" || d.prop.startsWith("--")) continue;
    let first = null;
    const all = R.sel.every((alts) => alts.every((s) => {
      const c = covered(R, s, d);
      if (c && !first) first = c;
      return Boolean(c);
    }));
    if (!all) continue;
    d.gone = true;
    decls++;
    bytes += d.toString().length + 2;
    const n = path.relative(root, R.f).replace(/\\/g, "/");
    by.set(n, (by.get(n) || 0) + 1);
    if (LIST) console.log(`${n}:${d.source.start.line}  ${R.r.selector.replace(/\s+/g, " ").slice(0, 90)} { ${d.prop}: ${d.value.slice(0, 40)} }  <=  ${path.basename(first.R.f)}:${first.d.source.start.line} ${first.R.r.selector.replace(/\s+/g, " ").slice(0, 90)}`);
    touched.add(R.f);
  }
  if (R.r.nodes.every((d) => d.type === "comment" || d.gone)) whole++;
}
console.log(`${decls} declarations covered (${bytes} characters), ${whole} rules empty after it, in ${touched.size} files`);
for (const [n, c] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(String(c).padStart(5), n);
if (WRITE) {
  for (const { f, ast } of sheets) {
    if (!touched.has(f)) continue;
    ast.walkDecls((d) => {
      if (d.gone) d.remove();
    });
    ast.walkRules((r) => {
      if (!r.nodes.some((n) => n.type === "decl")) r.remove();
    });
    let again = true;
    while (again) {
      again = false;
      ast.walkAtRules(/^(media|container|supports)$/, (a) => {
        if (!a.nodes || !a.nodes.length || a.nodes.every((n) => n.type === "comment")) {
          a.remove();
          again = true;
        }
      });
    }
    fs.writeFileSync(f, ast.toString());
  }
}
