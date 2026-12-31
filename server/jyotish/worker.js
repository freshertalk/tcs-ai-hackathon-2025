"use strict";
// One chart, worked out off the main thread: 70 to 150 milliseconds of arithmetic that the desk's live prices never wait for.
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

if (!isMainThread && workerData && workerData.kundali) parentPort?.postMessage(require("./chart").buildChart(workerData.birth, workerData.now));

/** @returns a promise of the chart */
function buildApart(/** @type {ReadInputOut} */ birth, /** @type {number} */ now) {
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, { workerData: { kundali: true, birth, now } });
    w.once("message", (c) => {
      resolve(c);
      w.terminate();
    });
    w.once("error", reject);
    w.once("exit", (code) => reject(new Error(`the chart's worker stopped (${code})`))); // after a message this says nothing
  });
}

module.exports = { buildApart };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../kundali-people").ReadInputOut} ReadInputOut */
