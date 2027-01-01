// One source for the look of the private area (Phase 1 of the design plan, 1 Jan 2027): corners come from --rd-* (admin.css)
// and movement follows --mo-ease (ux/flow.css), so a new page cannot bring a scale of its own.
import fs from "fs";
import path from "path";

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".css")) files.push([path.relative(__dirname, p), fs.readFileSync(p, "utf8")]);
  }
})(__dirname);

test("corners take their size from the one scale; only a hairline mark keeps 1px", () => {
  const own = [];
  for (const [f, css] of files)
    for (const [rule, value] of css.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius:\s*([^;{}]+);/g))
      if (!/calc|max\(|min\(/.test(value) && (value.replace(/var\([^)]*\)/g, "").match(/\d*\.?\d+px/g) || []).some((v) => v !== "1px")) own.push(`${f}: ${rule}`);
  expect(own).toEqual([]);
});

test("one curve: a stylesheet names it, and only its home spells it out", () => {
  const own = files.filter(([f, css]) => !["ux/flow.css", "ux/soft-popups.css"].includes(f) && /cubic-bezier\(/.test(css)).map(([f]) => f);
  expect(own).toEqual([]);
});

test("every token a stylesheet asks for exists", () => {
  const all = files.map(([, css]) => css).join("\n");
  const asked = new Set([...all.matchAll(/var\((--(?:rd-[a-z0-9]+|mo-(?:[0-9]|ease)))\b/g)].map((m) => m[1]));
  expect([...asked].filter((t) => !new RegExp(`\\n\\s*${t}:`).test(all))).toEqual([]);
});
