"use strict";
// Self-healing helpers (23 Nov 2026): a background job that hangs (a network call that never answers) must not stop its service
// for ever. `deadline` races a job against a clock: past it, the caller is freed and the job is reported as timed out (it may
// still finish later; its result is then ignored). `guardedTick` wraps a service's "one at a time" tick so a stuck run is let go
// after `ms` and the next tick runs normally — and counts how often that happened, for the health page.

class DeadlineError extends Error {
  constructor(/** @type {string} */ label, /** @type {number} */ ms) {
    super(`${label} took longer than ${Math.round(ms / 1000)} s and was let go (it will be tried again on the next round)`);
    this.code = "deadline";
  }
}

/** A pause of `ms` (one place for it: every service that spaces out its requests uses this). */
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Resolve or reject with `job`, or reject with a DeadlineError after `ms`. */
function deadline(/** @type {Promise<unknown>} */ job, /** @type {number} */ ms, /** @type {string} */ label = "a job") {
  /** @type {NodeJS.Timeout | undefined} */ let timer;
  const clock = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(label, ms)), ms); // cleared as soon as the job settles
    // the clock never keeps the process alive by itself (a stop, or a test that leaves a job open, ends on time)
    if (timer.unref) timer.unref();
  });
  return Promise.race([Promise.resolve(job), clock]).finally(() => clearTimeout(timer));
}

/**
 * One-at-a-time ticks that heal: `run()` is the tick body. While one run is in flight a second call returns it; a run older than
 * `ms` is abandoned (logged once) so the service carries on. Returns { tick(), status() }
 */
function guardedTick(/** @type {string} */ name, /** @type {() => Promise<unknown>} */ run, /** @type {{ ms?: number, log?: Log, now?: () => number }} */ { ms = 4 * 60000, log = console, now = () => Date.now() } = {}) {
  /** @type {Promise<unknown> | null} */ let inFlight = null;
  let startedAt = 0;
  let abandoned = 0;
  let lastError = "";
  /** @type {string | null} */ let lastAbandonAt = null;
  const tick = () => {
    if (inFlight && now() - startedAt < ms) return inFlight;
    if (inFlight) {
      abandoned += 1;
      lastAbandonAt = new Date(now()).toISOString();
      log.error(`[${name}] a run started ${Math.round((now() - startedAt) / 1000)} s ago never finished: let go, starting afresh`);
    }
    startedAt = now();
    const mine = deadline(Promise.resolve().then(run), ms, `${name}'s run`)
      .catch((err) => {
        lastError = (err && err.message) || String(err);
        if (!err || err.code !== "deadline") log.error(`[${name}] ${lastError}`);
      })
      .finally(() => {
        if (inFlight === mine) inFlight = null;
      });
    inFlight = mine;
    return mine;
  };
  return { tick, status: () => ({ busy: Boolean(inFlight), abandoned, lastAbandonAt, lastError }) };
}

/**
 * A service's clock lined up with the 5-minute bars (29 Dec 2026): `tick` runs every `everyMs`, and also as soon as `afterMs` have
 * passed since a bar ended. A plain 30-second timer keeps whatever phase the server happened to start in, so work due 10 seconds
 * after a bar began anywhere from 10 to 40 seconds after it. Returns the timer (clearInterval stops it).
 */
function barTimer(/** @type {() => void} */ tick, /** @type {number} */ afterMs, /** @type {{ now?: () => number, everyMs?: number, stepMs?: number, barMs?: number }} */ { now = () => Date.now(), everyMs = 30000, stepMs = 2000, barMs = 300000 } = {}) {
  let last = now();
  const slotOf = (/** @type {number} */ t) => Math.floor((t - afterMs) / barMs);
  const timer = setInterval(() => {
    const t = now();
    if (t - last < everyMs && slotOf(t) === slotOf(last)) return;
    last = t;
    tick();
  }, stepMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { sleep, deadline, guardedTick, barTimer };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Log} Log */
