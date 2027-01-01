"use strict";
// Who held the server? (30 Dec 2026)
//
// WHY   "The event loop was blocked for 3.4 s" was logged with the background job of that moment, and with nothing at all when
//       no job ran. A stall nobody can name is a stall nobody can mend.
//
// WHAT  A second thread sleeps until the main one stops beating. When a beat is `afterMs` late it asks the main thread, through
//       Node's own inspector, for the function it is in, and lets it go on at once. Nothing is measured while all is well: the
//       thread sleeps in Atomics.wait and wakes twice a second. One look adds up to about a third of a second to a stall that
//       already lasted over a second, so there is at most one every `gapMs`, and `most` in the life of a process.
//
// SAFE  If the second thread dies while the main one is held, Node ends its session and the main thread runs on (tested).
//       STALL_WATCH=0 switches it off. It reads function names and line numbers, never values.

const { Worker, isMainThread, workerData, parentPort } = require("worker_threads");

/** The app's own frames in words, nearest first: "rebuild (market/x.js:12) < read (y.js:4)". Without one, the nearest frames of any code. */
function wordsOf(/** @type {{ name: string, url: string, line: number }[]} */ frames, /** @type {number} */ most = 4) {
  const file = (/** @type {string} */ u) => {
    const s = String(u || "").replace(/^file:\/\//, "").replace(/\\/g, "/");
    const m = /\/node_modules\/(.+)$/.exec(s) || /\/server\/(.+)$/.exec(s);
    return m ? m[1] : s.split("/").pop();
  };
  const own = frames.filter((f) => /[\\/]server[\\/]/.test(f.url || "") && !/node_modules/.test(f.url || ""));
  return (own.length ? own : frames)
    .slice(0, most)
    .map((f) => `${f.name || "a callback"} (${file(f.url)}:${f.line})`)
    .join(" < ");
}

/**
 * Start the second thread.
 * Returns {{ beat: () => void, take: () => string, stop: () => Promise }} beat: call it from the main thread's own timer;
 *          take: the words found since the last take ("" when none)
 */
function nameStalls(/** @type {{ afterMs?: number, gapMs?: number, most?: number, log?: Log }} */ { afterMs = 1200, gapMs = 120000, most = 60, log = console } = {}) {
  const pulse = new Int32Array(new SharedArrayBuffer(4));
  let found = "";
  /** @type {Worker | null} */ let w = null;
  try {
    w = new Worker(__filename, { workerData: { stallWatch: pulse, afterMs, gapMs, most }, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 48 } });
    w.unref();
    w.on("message", (/** @type {{ name: string, url: string, line: number }[]} */ m) => (found = wordsOf(m)));
    w.on("error", (err) => {
      w = null;
      log.error(`[stall-watch] stopped: ${err.message}; stalls are logged without a name until the next start.`);
    });
  } catch (err) {
    log.error(`[stall-watch] could not start: ${err.message}`);
  }
  return {
    beat() {
      Atomics.add(pulse, 0, 1);
      Atomics.notify(pulse, 0);
    },
    take() {
      const s = found;
      found = "";
      return s;
    },
    stop: () => (w ? w.terminate() : Promise.resolve(0)),
  };
}

/** The second thread: sleep until a beat is late, then one look. */
async function watch(/** @type {{ stallWatch: Int32Array<SharedArrayBuffer>, afterMs: number, gapMs: number, most: number }} */ { stallWatch: pulse, afterMs, gapMs, most }) {
  const { Session } = require("inspector");
  let looks = 0;
  let notBefore = 0;
  for (;;) {
    const n = Atomics.load(pulse, 0);
    if (Atomics.wait(pulse, 0, n, afterMs) !== "timed-out" || n === 0) continue; // n = 0: the main thread has not begun to beat
    if (looks >= most || Date.now() < notBefore) {
      Atomics.wait(pulse, 0, n, 60000); // this one stays unnamed; wait for it to pass
      continue;
    }
    looks += 1;
    const s = new Session();
    s.connectToMainThread();
    const urls = new Map();
    s.on("Debugger.scriptParsed", (m) => urls.set(m.params.scriptId, m.params.url));
    // the pause comes at the next statement the main thread runs; when that is after its next beat, the stall was over and the
    // function it stands in is innocent
    const frames = await new Promise((resolve) => {
      s.on("Debugger.paused", (m) => {
        const late = Atomics.load(pulse, 0) !== n;
        s.post("Debugger.resume", () => {});
        s.post("Debugger.disable", () => {});
        resolve(late ? null : m.params.callFrames.map((f) => ({ name: f.functionName, url: f.url || urls.get(f.location.scriptId) || "", line: f.location.lineNumber + 1 })));
      });
      s.post("Debugger.enable", () => {});
      s.post("Debugger.pause", () => {});
    });
    s.disconnect();
    if (frames && frames.length) /** @type {NonNullable<typeof parentPort>} */ (parentPort).postMessage(frames);
    notBefore = Date.now() + (frames ? gapMs : gapMs / 10);
  }
}

if (!isMainThread && workerData && workerData.stallWatch) {
  /** @type {NonNullable<typeof parentPort>} */ (parentPort).on("message", () => {}); // a listener keeps this thread alive while it waits for the inspector's answer
  watch(workerData);
}

module.exports = { nameStalls, wordsOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<typeof nameStalls>>} NameStallsOut */
