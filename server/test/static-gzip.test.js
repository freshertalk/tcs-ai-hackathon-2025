"use strict";
// speed v1 (6 Dec 2026): when this app serves the site's files itself, a browser that accepts gzip gets the build's
// ready-compressed copy (scripts/precompress.js) of a script or stylesheet; one that does not gets the file as it is; and
// nothing outside build/static can be reached through it.
// Run with:  node --test server/test/static-gzip.test.js

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const zlib = require("node:zlib");

const { createApp } = require("../app");

test("the build's .gz copies go to browsers that accept gzip; others get the plain file; nothing outside /static", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-gz-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const build = path.join(dir, "build");
  fs.mkdirSync(path.join(build, "static", "js"), { recursive: true });
  fs.writeFileSync(path.join(build, "index.html"), "<!doctype html><html><head><title>x</title></head><body><div id=\"root\"></div></body></html>");
  const js = "console.log('DrishtiAI');\n".repeat(200);
  fs.writeFileSync(path.join(build, "static", "js", "main.abc123.js"), js);
  fs.writeFileSync(path.join(build, "static", "js", "main.abc123.js.gz"), zlib.gzipSync(js, { level: 9 }));
  fs.writeFileSync(path.join(build, "static", "js", "plain.def456.js"), "x=1;");
  fs.writeFileSync(path.join(dir, "secret.txt.gz"), zlib.gzipSync("not for visitors"));

  const made = createApp({ dataDir: dir, buildDir: build, env: {}, alertWatch: false, socialWatch: false, shield: false, holidayFetch: async () => { throw new Error("no network in tests"); } });
  const server = await new Promise((r) => {
    const s = made.app.listen(0, "127.0.0.1", () => r(s));
  });
  t.after(() => new Promise((r) => server.close(r)));
  const get = (p, headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port: server.address().port, path: p, headers }, (res) => {
          const parts = [];
          res.on("data", (c) => parts.push(c));
          res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
        })
        .on("error", reject);
    });

  // accepts gzip: the ready-compressed copy, marked as such, kept a year (the name carries the content's fingerprint)
  let r = await get("/static/js/main.abc123.js", { "accept-encoding": "gzip, deflate, br" });
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-encoding"], "gzip");
  assert.match(r.headers["content-type"], /javascript/);
  assert.match(r.headers.vary, /Accept-Encoding/);
  assert.match(r.headers["cache-control"], /max-age=31536000/);
  assert.equal(zlib.gunzipSync(r.body).toString(), js);

  // does not accept gzip: the file as it is
  r = await get("/static/js/main.abc123.js");
  assert.equal(r.status, 200);
  assert.equal(r.headers["content-encoding"], undefined);
  assert.equal(r.body.toString(), js);

  // a file without a .gz copy: as before
  r = await get("/static/js/plain.def456.js", { "accept-encoding": "gzip" });
  assert.equal(r.headers["content-encoding"], undefined);
  assert.equal(r.body.toString(), "x=1;");

  // a way out of build/static is never followed
  for (const p of ["/static/../../secret.txt", "/static/%2e%2e/%2e%2e/secret.txt", "/static/..%2f..%2fsecret.txt"]) {
    r = await get(p, { "accept-encoding": "gzip" });
    assert.notEqual(r.headers["content-encoding"], "gzip", p);
    assert.ok(!r.body.toString().includes("not for visitors"), p);
  }
});
