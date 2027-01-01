"use strict";
// A live stream whose page stopped reading (server/sse.js): it is ended once, nothing is written after that, its listener is let go.
const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { EventEmitter } = require("events");
const { openSse } = require("../sse");

function pair() {
  const req = new EventEmitter();
  const res = harness(new EventEmitter());
  Object.assign(res, { writableLength: 0, writableEnded: false, wrote: [], ends: 0 });
  res.write = (/** @type {string | any[]} */ t) => {
    if (res.writableEnded) throw Object.assign(new Error("write after end"), { code: "ERR_STREAM_WRITE_AFTER_END" });
    res.wrote.push(t);
    res.writableLength += t.length;
  };
  res.end = () => {
    res.writableEnded = true;
    res.ends += 1;
  };
  return { req, res };
}

test("past the limit the stream ends once, the heartbeat stops and nothing is written after the end", async () => {
  const { req, res } = pair();
  let closed = 0;
  const line = openSse(/** @type {any} */ (req), /** @type {any} */ (res), { cap: 1000, beatMs: 2, onClose: () => (closed += 1) });
  assert.equal(line.send("x".repeat(1200)), true);
  assert.equal(line.send("more"), false);
  assert.equal(line.open, false);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(line.send("again"), false);
  req.emit("close");
  assert.deepEqual([res.ends, closed, res.wrote.length], [1, 1, 1]);
});

test("a page that goes away lets its listener go", () => {
  const { req, res } = pair();
  let closed = 0;
  const line = openSse(/** @type {any} */ (req), /** @type {any} */ (res), { beatMs: 0, onClose: () => (closed += 1) });
  line.send("hello");
  req.emit("close");
  assert.equal(closed, 1);
  assert.equal(line.send("late"), false);
});
