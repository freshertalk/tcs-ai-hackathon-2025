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
