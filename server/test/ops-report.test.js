"use strict";
// The read-only report (server/ops-report.js): no key, no address; a wrong key, nothing; the right key reads and can do nothing
// else; and what could name a person, a secret or a sum never leaves.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const R = require("../ops-report");
const { createApp } = require("../app");

const tmp = (/** @type {test.TestContext} */ t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-ops-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("the key: only its fingerprint is stored, a new one replaces it, withdrawn is gone at once", (t) => {
  const dir = tmp(t);
  assert.equal(R.checkKey(dir, "Bearer x"), "none");
  const a = R.makeKey(dir);
  const file = path.join(dir, R.FILE);
  assert.ok(!fs.readFileSync(file, "utf8").includes(a));
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(R.checkKey(dir, `Bearer ${a}`), "yes");
  for (const h of [undefined, "", a, `Basic ${a}`, `Bearer ${a}x`, `Bearer ${a.slice(0, -1)}`, `Bearer ${a} ${a}`, ["Bearer", a]]) assert.equal(R.checkKey(dir, /** @type {any} */ (h)), "no", String(h));
  const b = R.makeKey(dir);
  assert.equal(R.checkKey(dir, `Bearer ${a}`), "no");
  assert.equal(R.checkKey(dir, `Bearer ${b}`), "yes");
  R.dropKey(dir);
  assert.equal(R.checkKey(dir, `Bearer ${b}`), "none");
  fs.writeFileSync(file, '{"sha256":""}'); // a broken record opens nothing
  assert.equal(R.checkKey(dir, "Bearer aaaaaaaaaaaaaaaaaaaaaaaa"), "none");
});

test("clean: people, secrets and sums are taken out; dates, times and percentages stay", () => {
  const s = R.clean('some.one@example.com access_token=abc123 {"api_key":"k9"} Authorization: Bearer zzz lost ₹12,345.50 Rs. 900 call +91 98765 43210 id AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  for (const bad of ["some.one", "abc123", "k9", "zzz", "12,345", "900", "98765", "AAAA"]) assert.ok(!s.includes(bad), `${bad} in ${s}`);
  const ok = "2026-12-28 09:15:02 the 15-minute call was right 49.8% of 1,204 times";
  assert.equal(R.clean(ok), ok);
  assert.equal(R.clean("Connected as Some Person until 6:00 AM"), "Connected as [account] until 6:00 AM");
  assert.deepEqual(R.cleanAll(/** @type {any} */ ({ a: ["x@y.in", 5, null], b: { c: true } })), { a: ["[email]", 5, null], b: { c: true } });
});

test("errors: the same message once with its count, cleaned; no file is not an error", async (t) => {
  const file = path.join(tmp(t), "err.log");
  fs.writeFileSync(file, "2026-12-28 09:15:01 +05:30: late 14 s for a@b.in\n2026-12-28 09:16:01 +05:30: other\n2026-12-28 09:20:01 +05:30: late 9 s for a@b.in\n");
  const e = await R.errorsOf(file);
  assert.deepEqual(e.lines, [
    { last: "2026-12-28 09:16:01 +05:30", count: 1, text: "other" },
    { last: "2026-12-28 09:20:01 +05:30", count: 2, text: "late 9 s for [email]" },
  ]);
  assert.equal((await R.errorsOf(`${file}.none`)).available, false);
  assert.equal((await R.errorsOf(undefined)).available, false);
});

test("a part that fails says so and the others still answer", async () => {
  const r = await R.buildReport(/** @type {any} */ ({ good: () => ({ n: 1 }), bad: () => { throw new Error("no a@b.in"); }, none: () => undefined }), 0);
  assert.deepEqual(r, { at: "1970-01-01T00:00:00.000Z", good: { n: 1 }, bad: { failed: "no [email]" }, none: null });
});

test("made once for whoever asks within 20 seconds; between two parts the server does other work", async () => {
  let made = 0;
  let between = 0;
  /**
   * @type {(string | number)[][]}
   */
  const order = [];
  const now = /** @type {(now: number, how?: any) => Promise<unknown>} */ (/** @type {any} */ (R.keptReport((t, how) => {
    made += 1;
    return R.buildReport(/** @type {any} */ ({ a: () => order.push(["a", between]), b: () => order.push(["b", between]), how: () => how }), t);
  })));
  const first = now(1000, /** @type {any} */ ({ host: "x" }));
  assert.equal(now(1500), first, "asked while it is being made: the same one");
  const id = setImmediate(function again() {
    between += 1;
    if (order.length < 2) setImmediate(again);
  });
  assert.equal(/** @type {{ how: { host: string } }} */ (await first).how.host, "x");
  clearImmediate(id);
  assert.ok(order[1][1] > order[0][1], "something else ran between the two parts");
  assert.equal(await now(20999), await first);
  assert.notEqual(await now(21000), await first);
  assert.equal(made, 2);
  let bad = true;
  const failing = /** @type {(now: number, how?: any) => Promise<unknown>} */ (/** @type {any} */ (R.keptReport(async () => { if (bad) throw new Error("x"); return 1; })));
  await assert.rejects(failing(0));
  bad = false;
  assert.equal(await failing(1), 1, "a failure is not kept");
});

test("through the app: 404 without a key, 401 with a wrong one, every part with the right one, and the key opens nothing else", async (t) => {
  const dir = tmp(t);
  const made = createApp({ dataDir: dir, buildDir: path.join(dir, "no-build"), env: { SETUP_TOKEN: "setup-token-123" }, alertWatch: false, socialWatch: false, holidayFetch: async () => { throw new Error("no network in tests"); } });
  const server = await new Promise((res) => { const s = made.app.listen(0, "127.0.0.1", () => res(s)); });
  t.after(() => { server.closeAllConnections(); server.close(); const m = /** @type {{ stop?: () => void, close?: () => void }} */ (/** @type {unknown} */ (made)); if (m.stop) m.stop(); if (m.close) m.close(); });
  /** @param {string | undefined} [key] */
  const at = (/** @type {string} */ url, key, method = "GET") => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "x-requested-with": "x" } });
  assert.equal((await at("/api/ops/report")).status, 404);
  const key = R.makeKey(dir);
  assert.equal((await at("/api/ops/report")).status, 401);
  assert.equal((await at("/api/ops/report", `${key}x`)).status, 401);
  const r = await at("/api/ops/report", key);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const body = /** @type {any} */ (await r.json());
  assert.deepEqual(Object.entries(body).filter(([, v]) => v && v.failed), []);
  for (const part of ["health", "process", "forecaster", "bestForecast", "liveUpdate", "opening", "deepHistory", "longHistory", "jobs", "errors"]) assert.ok(body[part], part);
  if (process.env.SHOW_REPORT) console.log(JSON.stringify(body, null, 1));
  for (const url of ["/api/admin/health", "/api/admin/metrics", "/api/admin/trading/live", "/api/admin/flags"]) assert.equal((await at(url, key)).status, 401, url);
  assert.notEqual((await at("/api/ops/report", key, "POST")).status, 200);
});
