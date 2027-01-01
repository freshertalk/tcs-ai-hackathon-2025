"use strict";
// Who held the server (stall-watch.js, 30 Dec 2026): a stall is logged with the function that held the main thread, a busy moment
// that is no stall is left alone, and the main thread runs on whatever happens to the second one.
const test = require("node:test");
const assert = require("node:assert/strict");
const { nameStalls, wordsOf } = require("../stall-watch");
const { watchStalls } = require("../lifecycle");

const wait = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));
/**
 * @param {number} ms
 */
function holdTheLoop(ms) {
  const until = Date.now() + ms;
  let s = 0;
  while (Date.now() < until) s += Math.sqrt(s + 1);
  return s;
}
/** Beat until the second thread is up and waiting. */
const settle = async (/** @type {any} */ namer) => {
  for (let i = 0; i < 15; i++) {
    namer.beat();
    await wait(40);
  }
};

test("a stall names the function that held the main thread, once in every gap; the main thread runs on", async () => {
  /**
   * @type {any}
   */
  const said = [];
  const namer = nameStalls({ afterMs: 250, gapMs: 60000, log: /** @type {any} */ ({ error: (/** @type {any} */ m) => said.push(m) }) });
  await settle(namer);
  const stop = watchStalls({ everyMs: 50, warnMs: 300, namer, log: /** @type {any} */ ({ error: (/** @type {any} */ m) => said.push(m) }), during: () => "" });
  await wait(200);
  holdTheLoop(150); // busy, not a stall: no look, no line
  await wait(150);
  assert.deepEqual(said, []);
  holdTheLoop(1500);
  await wait(300);
  assert.equal(said.length, 1);
  assert.match(said[0], /blocked for \d+\.\d s, held by holdTheLoop \(test\/stall-watch\.test\.js:\d+\) < /);
  holdTheLoop(800); // inside the gap: logged, not named
  await wait(300);
  assert.equal(said.length, 2);
  assert.doesNotMatch(said[1], /held by/);
  stop();
  await namer.stop();
  holdTheLoop(500); // the second thread is gone: nothing changes for the main one
  assert.ok(true);
});

test("the words: the app's own frames first, no paths of the machine; other code only when there is nothing of ours", () => {
  const f = (/** @type {string} */ name, /** @type {string} */ url, /** @type {number} */ line) => ({ name, url, line });
  assert.equal(
    wordsOf([f("parse", "/srv/app/server/node_modules/x/lib/a.js", 9), f("rebuild", "file:///srv/app/server/market/universe.js", 120), f("", "/srv/app/server/app.js", 7)]),
    "rebuild (market/universe.js:120) < a callback (app.js:7)",
  );
  assert.equal(wordsOf([f("listOnTimeout", "node:internal/timers", 585)]), "listOnTimeout (timers:585)");
  assert.equal(wordsOf([f("parse", "/srv/app/node_modules/bson/lib/bson.cjs", 3)]), "parse (bson/lib/bson.cjs:3)");
  assert.equal(wordsOf([]), "");
});
