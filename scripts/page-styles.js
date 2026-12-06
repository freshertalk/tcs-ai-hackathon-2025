#!/usr/bin/env node
// The styles of the private area's on-demand pages, kept in the first download (6 Dec 2026, "speed v1").
//
// Why: the private area's big pages (the trading workspace and each of its workspaces, the chart, TradeAI, Social, the
// settings pages) now load only when opened, so a phone opening /vdesk downloads the home page and not every page. But
// the stylesheets are layered: later files (kite.css, fit.css, ux/space.css …) must come after every page's own styles,
// or they lose to them. A stylesheet that arrived with a page's script would come last and change the look. So the
// pages' stylesheets stay in the first download, in exactly the order they had: a generated file imports them at the
// place where the pages used to be imported. Only the scripts wait.
//
// This file walks the import graph (static imports only, in source order, the order webpack uses) from those pages and
// writes the lists. Run it whenever a page gains or loses a stylesheet; src/admin/pageStyles.test.js fails until you do:
//     node scripts/page-styles.js --write     (re-write the generated files)
//     node scripts/page-styles.js --check     (exit 1 if one is out of date)
//     node scripts/page-styles.js --sizes     (what each page adds when opened, roughly)

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ADMIN = path.join(ROOT, "src", "admin");

// Each group: the file that imports the pages, the pages (in the order that file imported them before — that order is
// the stylesheets' order), and the generated file it imports in their place. Inner groups first: the outer walk passes
// through the inner generated file.
const GROUPS = [
  {
    name: "the trading workspace's workspaces",
    from: path.join(ADMIN, "stock", "StockReport.jsx"),
    out: path.join(ADMIN, "stock", "workspaceStyles.js"),
    pages: [
      "./watchlist/WatchlistPage",
      "./analyzer/Analyzer",
      "./analyzer/Screener",
      "./paper/Paper",
      "./analysis/TradeAnalysis",
      "./indices/Indices",
      "./docs/Document",
      "./engine/AiEngine",
      "./analyzer/Debrief",
      "./learning/Vinaypedia",
      "./analyzer/ErrorBoundary", // stays a plain import; walked here because it sat between the pages
      "./trade/Account",
      "./trade/Research",
      "./trade/Journal",
      "./advisor/Advisor",
      "./now/NowView",
      "./setup/TradeSetup",
      "./CalendarView",
    ],
  },
  {
    name: "the private area's pages",
    from: path.join(ADMIN, "AdminApp.jsx"),
    out: path.join(ADMIN, "pageStyles.js"),
    pages: [
      "./GoogleSettings",
      "./AnalyticsSettings",
      "./AdminUsers",
      "./EmailSettings",
      "./Account",
      "./ResetPassword",
      "./AiSettings",
      "./stock/StockReport",
      "./stock/chart/ChartPage",
      "./tradeai/TradeAI",
      "./social/Social",
    ],
  },
];

const STYLE = /\.css$/i;
const CODE_EXT = [".js", ".jsx", ".mjs"];

/** The import specifiers of one file, in source order: static imports and re-exports, never import(). */
function specifiers(source) {
  const out = [];
  // no quote or semicolon inside the import clause, so one statement can never swallow the next
  const re = /^[ \t]*(?:import\s+(?:[^;"'`]*?\sfrom\s*)?|export\s+(?:\*|\{[^;"'`]*?\}|\*\s+as\s+\w+)\s*from\s*)["']([^"'\n]+)["']/gm;
  let m;
  while ((m = re.exec(source))) out.push(m[1]);
  return out;
}

function resolve(fromFile, spec) {
  if (!spec.startsWith(".")) return STYLE.test(spec) ? { css: spec } : null; // a package (its own CSS file, if named)
  const base = path.resolve(path.dirname(fromFile), spec);
  if (STYLE.test(base)) return fs.existsSync(base) ? { css: base } : null;
  const tries = [base, ...CODE_EXT.map((e) => base + e), ...CODE_EXT.map((e) => path.join(base, `index${e}`))];
  for (const t of tries) {
    if (fs.existsSync(t) && fs.statSync(t).isFile() && CODE_EXT.includes(path.extname(t))) return { js: t };
  }
  return null;
}

/**
 * Walk from the entries (depth first, imports in source order) and return the stylesheets in the order they are first
 * met, and every script file reached. `seen` (optional) is shared across calls so a later walk skips what an earlier
 * one already reached.
 */
function walk(entries, seen = { js: new Set(), css: new Set() }) {
  const css = [];
  const js = [];
  const visit = (file) => {
    if (seen.js.has(file)) return;
    seen.js.add(file);
    js.push(file);
    let source = "";
    try {
      source = fs.readFileSync(file, "utf8");
    } catch (_) {
      return;
    }
    for (const spec of specifiers(source)) {
      const r = resolve(file, spec);
      if (!r) continue;
      if (r.css) {
        if (!seen.css.has(r.css)) {
          seen.css.add(r.css);
          css.push(r.css);
        }
      } else visit(r.js);
    }
  };
  for (const e of entries) visit(e);
  return { css, js };
}

const pageFile = (group, p) => {
  const r = resolve(group.from, p);
  if (!r || !r.js) throw new Error(`page-styles: ${p} (from ${path.relative(ROOT, group.from)}) was not found`);
  return r.js;
};

/**
 * What the importing file reaches before the generated file's own import line: those stylesheets are already in place
 * there, so the list leaves them out (listing them again would change nothing; this keeps the list short).
 */
function reachedBefore(group) {
  const seen = { js: new Set([group.from]), css: new Set() };
  const own = `./${path.basename(group.out, ".js")}`;
  const specs = specifiers(fs.readFileSync(group.from, "utf8"));
  const at = specs.indexOf(own);
  for (const spec of at >= 0 ? specs.slice(0, at) : []) {
    const r = resolve(group.from, spec);
    if (r && r.css) seen.css.add(r.css);
    else if (r && r.js) walk([r.js], seen);
  }
  return seen;
}

/** A group's stylesheets, in order, as import paths relative to its generated file. */
function groupStyles(group) {
  const { css } = walk(
    group.pages.map((p) => pageFile(group, p)),
    reachedBefore(group)
  );
  const dir = path.dirname(group.out);
  return css.map((f) => {
    if (!path.isAbsolute(f)) return f; // a package's stylesheet, named as the page names it
    let rel = path.relative(dir, f).split(path.sep).join("/");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    return rel;
  });
}

function render(group, list) {
  return [
    "// GENERATED by scripts/page-styles.js — do not edit by hand. Re-write with:  node scripts/page-styles.js --write",
    "//",
    `// The stylesheets of ${group.name}, in the order those pages used to bring them. The pages' scripts load only when a`,
    `// page is opened (${path.basename(group.from)}); their styles stay here, in the first download and in their old place, so the`,
    "// later layers (kite.css, fit.css, ux/space.css …) still come after them and the look does not change.",
    "",
    ...list.map((f) => `import "${f}";`),
    "",
  ].join("\n");
}

/** Every group's file as it should be, inner groups first (writing as it goes when `write`). */
function run({ write = false } = {}) {
  const results = [];
  for (const group of GROUPS) {
    const want = render(group, groupStyles(group));
    const have = fs.existsSync(group.out) ? fs.readFileSync(group.out, "utf8") : "";
    if (write && have !== want) fs.writeFileSync(group.out, want, "utf8");
    results.push({ group, want, have, current: have === want });
  }
  return results;
}

function sizes() {
  const bytes = (files) => files.reduce((n, f) => n + fs.statSync(f).size, 0);
  const kb = (n) => `${Math.round(n / 1024)} KB`;
  for (const group of [...GROUPS].reverse()) {
    const pages = new Set(group.pages.map((p) => pageFile(group, p)));
    const eager = specifiers(fs.readFileSync(group.from, "utf8"))
      .map((s) => resolve(group.from, s))
      .filter((r) => r && r.js && !pages.has(r.js))
      .map((r) => r.js);
    const seen = { js: new Set([group.from]), css: new Set() };
    const first = walk(eager, seen);
    console.log(`${path.relative(ROOT, group.from)} up front: ${first.js.length} files, ${kb(bytes(first.js))} (source)`);
    for (const p of group.pages) {
      const own = walk([pageFile(group, p)], { js: new Set(seen.js), css: new Set() });
      console.log(`  ${p.padEnd(28)} adds ${String(own.js.length).padStart(4)} files, ${kb(bytes(own.js)).padStart(8)} when opened`);
    }
  }
}

if (require.main === module) {
  const arg = process.argv[2] || "--check";
  if (arg === "--sizes") sizes();
  else {
    const results = run({ write: arg === "--write" });
    let stale = 0;
    for (const r of results) {
      const name = path.relative(ROOT, r.group.out);
      const count = (r.want.match(/^import /gm) || []).length;
      if (arg === "--write") console.log(`${name}: ${count} stylesheet(s)${r.current ? " (unchanged)" : " (written)"}`);
      else if (!r.current) {
        stale += 1;
        console.error(`${name} is out of date. Run:  node scripts/page-styles.js --write`);
      } else console.log(`${name} is up to date (${count} stylesheet(s)).`);
    }
    if (stale) process.exit(1);
  }
}

module.exports = { GROUPS, specifiers, walk, groupStyles, render, run };
