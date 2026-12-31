// The build's speed steps (6 Dec 2026, speed v1): the generated stylesheet lists of the on-demand pages are current, and
// the ready-compressed copies are written beside the fingerprinted files only.
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

const pageStyles = require("../scripts/page-styles");
const { precompress } = require("../scripts/precompress");

test("the on-demand pages' stylesheet lists are current (else: node scripts/page-styles.js --write)", () => {
  for (const r of pageStyles.run({ write: false })) {
    expect({ file: path.basename(r.group.out), current: r.current }).toEqual({ file: path.basename(r.group.out), current: true });
  }
});

test("the import reader takes static imports in order, never import(), and one statement never swallows the next", () => {
  const src = [
    'import "./a.css";',
    'import X, { y as z } from "./x";',
    "import {",
    "  p,",
    "  q,",
    '} from "./multi";',
    'export { k } from "./re";',
    '// import "./commented.css";',
    'const L = lazy(() => import("./lazy"));',
    'import "./b.css";',
  ].join("\n");
  expect(pageStyles.specifiers(src)).toEqual(["./a.css", "./x", "./multi", "./re", "./b.css"]);
});

test("precompress writes a .gz beside fingerprinted scripts and styles (≥ 1 KB), never beside pages", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "precompress-"));
  try {
    fs.mkdirSync(path.join(dir, "static", "js"), { recursive: true });
    fs.mkdirSync(path.join(dir, "static", "css"), { recursive: true });
    const big = "const value = 'DrishtiAI';\n".repeat(400);
    fs.writeFileSync(path.join(dir, "static", "js", "main.abc123.js"), big);
    fs.writeFileSync(path.join(dir, "static", "css", "main.abc123.css"), ".a{color:red}\n".repeat(200));
    fs.writeFileSync(path.join(dir, "static", "js", "tiny.js"), "x=1");
    fs.writeFileSync(path.join(dir, "static", "media.png"), Buffer.alloc(4096));
    fs.writeFileSync(path.join(dir, "index.html"), `<html>${"<p>x</p>".repeat(500)}</html>`);

    const out = precompress(dir);
    expect(out.files).toBe(2);
    expect(out.after).toBeLessThan(out.before);
    const gz = path.join(dir, "static", "js", "main.abc123.js.gz");
    expect(zlib.gunzipSync(fs.readFileSync(gz)).toString()).toBe(big);
    expect(fs.existsSync(path.join(dir, "static", "js", "tiny.js.gz"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "static", "media.png.gz"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "index.html.gz"))).toBe(false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("precompress without a build says so and changes nothing", () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "precompress-none-"));
  try {
    expect(precompress(dir)).toEqual({ files: 0, before: 0, after: 0 });
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no stylesheet hides the whole page in print: every private page loads these files, and one such rule printed all of them blank", () => {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.name.endsWith(".css")) files.push(at);
    }
  };
  walk(__dirname);
  expect(files.length).toBeGreaterThan(50);
  // "body *", "#root" and the like, with nothing before them that says when
  const bare = /(?:^|[},;]|\*\/)\s*(?:html\s+)?(?:body|#root|\.adm|:root)(?:\s*>?\s*\*)?\s*(?:,[^{}]*)?\{[^}]*(?:visibility:\s*hidden|display:\s*none)/;
  const guilty = files.filter((f) => fs.readFileSync(f, "utf8").split("@media print").slice(1).some((part) => bare.test(part.slice(part.indexOf("{") + 1).replace(/^/, "}"))));
  expect(guilty.map((f) => path.relative(__dirname, f))).toEqual([]);
  expect(bare.test("}\n  body * {\n    visibility: hidden !important;")).toBe(true);
  expect(bare.test("}\n  body:has(.jr-report) * {\n    visibility: hidden;")).toBe(false);
});

test("31 Dec 2026: every kind of button a page asks for has a style: 'adm-btn--primary' had none, so eight main buttons looked like plain ones", () => {
  const code = [];
  const css = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.name.endsWith(".css")) css.push(at);
      else if (/\.jsx?$/.test(e.name) && !/\.test\.js$/.test(e.name)) code.push(at);
    }
  };
  walk(__dirname);
  const kinds = (files, re) => new Set(files.flatMap((f) => fs.readFileSync(f, "utf8").match(re) || []).map((k) => k.replace(/^\./, "")));
  const asked = kinds(code, /adm-btn--[a-z0-9-]+/g);
  const styled = kinds(css, /\.adm-btn--[a-z0-9-]+/g);
  expect(asked.size).toBeGreaterThan(2);
  expect([...asked].filter((k) => !styled.has(k))).toEqual([]);
});
