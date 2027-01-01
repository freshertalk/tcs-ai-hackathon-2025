"use strict";
// Findings R1, R4, R5, R6 and R9 of docs/architecture/39-sniper-desk.md: a throwing handler is answered, an owner's facts stay
// the owner's, an archive cannot unpack without end, and no header skips the overload limit.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { safeRoutes } = require("../safe-routes");
const { Evidence } = require("../evidence");
const { readXlsx } = require("../xlsx-reader");
const { createShield } = require("../shield");

/**
 * @param {express.Application} app
 */
async function up(app) {
  const server = await new Promise((res) => {
    const x = app.listen(0, "127.0.0.1", () => res(x));
  });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))) };
}

test("an async handler that throws is answered by the error handler; one that already answered is cut; settings still read", async () => {
  const app = safeRoutes(express());
  app.set("etag", "strong");
  assert.equal(app.get("etag"), "strong");
  app.get("/late", [async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => next()], async () => {
    throw new Error("secret detail");
  });
  app.get("/bad", async () => {
    throw Object.assign(new Error("no"), { status: 400 });
  });
  app.get("/half", async (req, res) => {
    res.write("one");
    throw new Error("after the headers");
  });
  app.use((/** @type {any} */ err, /** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => res.status(err.status || 500).json({ error: "x" }));
  const s = await up(app);
  const late = await fetch(`${s.url}/late`);
  assert.equal(late.status, 500);
  assert.ok(!(await late.text()).includes("secret"));
  assert.equal((await fetch(`${s.url}/bad`)).status, 400);
  await assert.rejects(fetch(`${s.url}/half`).then((r) => r.text()));
  await s.close();
});

test("an AI read made with the owner's position is shown to a superadmin only", () => {
  const see = Evidence.prototype.forReader;
  const v = { symbol: "SBIN", ai: { busy: false, read: { why: "You are long 100 at 812", owner: true } } };
  assert.equal(see(v, true), v);
  const guest = see(v, false);
  assert.equal(guest.ai.read, null);
  assert.ok(!JSON.stringify(guest).includes("812"));
  const open = { ai: { read: { why: "the offers are thin" } } };
  assert.equal(see(open, false), open);
});

test("an archive of many parts that unpack without end is refused", () => {
  const zlib = require("node:zlib");
  const big = zlib.deflateRawSync(Buffer.alloc(60 * 1024 * 1024));
  /**
   * @type {Buffer<ArrayBuffer>[]}
   */
  const parts = [];
  const central = [];
  let at = 0;
  for (let i = 0; i < 4; i += 1) {
    const name = Buffer.from(`xl/worksheets/s${i}.xml`);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(big.length, 20);
    c.writeUInt32LE(1000, 24); // the size it claims is a lie
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    parts.push(local, name, big);
    central.push(c, name);
    at += 30 + name.length + big.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(4, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  assert.throws(() => readXlsx(Buffer.concat([...parts, dir, end])));
});

test("overloaded: a header claiming to be a live stream does not skip the limit; a real stream address does", () => {
  const sh = createShield(/** @type {any} */ ({ lag: () => 5000 }));
  const ask = (/** @type {string} */ path, headers = {}) => {
    let passed = false;
    let code = 0;
    const res = { setHeader() {}, set() { return res; }, on() {}, once() {}, /**
       * @param {number} c
       */
 status(/** @type {any} */ c) { code = c; return res; }, /**
       * @param {number} c
       */
 writeHead(/** @type {any} */ c) { code = c; return res; }, json() {}, send() {}, end() {}, get statusCode() { return code; }, set statusCode(c) { code = c; } };
    sh.middleware(/** @type {any} */ ({ method: "GET", url: path, path, headers: { host: "localhost", ...headers }, socket: { remoteAddress: "1.2.3.4" }, on() {}, once() {} }), /** @type {any} */ (res), () => (passed = true));
    return passed ? "through" : code;
  };
  assert.equal(ask("/api/x"), 503);
  assert.equal(ask("/api/x", { accept: "text/event-stream" }), 503);
  assert.equal(ask("/api/admin/live"), "through");
  assert.equal(ask("/api/admin/trading/stream"), "through");
});
