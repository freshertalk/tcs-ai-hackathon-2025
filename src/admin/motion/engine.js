// The motion engine (27 Dec 2026). The owner's rule: "3D shouldn't make the application slow; all live data must be
// displayed instantly; 3D will only help to understand it better."
//
// So nothing here ever stands between a figure and the screen:
//   · a live value is DRAWN AT ONCE, by the caller, in the same task as the data arrived. This file is never asked first.
//   · motion is only the fading trail behind a value. It is the first thing dropped: with motion switched off (Customize,
//     or the device's "reduce motion"), in a hidden tab, or when drawing gets slow.
//   · one shared requestAnimationFrame loop for every scene on the page, running only while some trail is still fading.
//     No timer that repeats, no polling, no library.
//   · where requestAnimationFrame does not fire (a hidden pane, a background tab) the scenes are settled at once: the
//     final state is drawn and the loop stops.
//   · a load governor times every draw. Slow on average → the trails go first (level 1), then the scenes draw their
//     simplest form (level 2). It steps back up by itself when drawing is cheap again.

const BUDGET_MS = 6; // a draw slower than this on average sheds work (a frame at 60 a second has 16 ms for everything)
const WINDOW = 12; // draws in the rolling average
const NO_RAF_MS = 120; // a frame asked for and not delivered by then: the loop is taken as not running

const now = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

/** The device asks for less motion. (The query is made once and read live after that: nothing is created per frame.) */
let asked = null; // the matchMedia it was made with, so a replaced one is asked again
let query = null;
export function reducedMotion() {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    if (asked !== window.matchMedia) {
      asked = window.matchMedia;
      query = window.matchMedia("(prefers-reduced-motion: reduce)");
    }
    return Boolean(query && query.matches === true);
  } catch (_) {
    return false;
  }
}

/** May a trail be drawn for this element now? (Never in a hidden tab, with "reduce motion", or with motion off in Customize.) */
export function motionOn(el) {
  if (typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  if (reducedMotion()) return false;
  const root = el && typeof el.closest === "function" ? el.closest(".adm") : document.querySelector(".adm");
  return !(root && root.getAttribute("data-motion") === "off");
}

/** Can this browser draw on a canvas at all? (The test environment cannot: the scenes then render nothing.) */
let can = null;
export function canvasOk() {
  if (can !== null) return can;
  try {
    const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
    if (typeof document === "undefined" || /jsdom/i.test(ua)) can = false;
    else {
      const c = document.createElement("canvas");
      can = Boolean(c.getContext && c.getContext("2d"));
    }
  } catch (_) {
    can = false;
  }
  return can;
}

/**
 * The load governor: `note(ms)` after each draw; `level()` says what the scenes may afford.
 *   0  everything      1  no trails (a draw only when the data changes)      2  the simplest form of each scene as well
 */
export function createGovernor({ budget = BUDGET_MS, size = WINDOW } = {}) {
  let times = [];
  let level = 0;
  const average = () => (times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0);
  return {
    note(ms) {
      if (!(ms >= 0)) return level;
      times.push(ms);
      if (times.length > size) times.shift();
      if (times.length < size) return level; // a full window before any step: one slow draw is not a slow page
      const avg = average();
      if (avg > budget && level < 2) {
        level += 1;
        times = [];
      } else if (avg < budget / 3 && level > 0) {
        level -= 1;
        times = [];
      }
      return level;
    },
    level: () => level,
    average,
    reset() {
      times = [];
      level = 0;
    },
  };
}

/** One governor for the whole page: every scene's draws count together. */
export const governor = createGovernor();

/* ------------------------------------------------------------------------------------- the one loop */

const jobs = new Set(); // { frame(now) → true while it is still moving, settle() → draw the final state }
let raf = 0;
let guard = 0;

function settleAll() {
  const list = [...jobs];
  jobs.clear();
  for (const j of list) {
    try {
      if (typeof j.settle === "function") j.settle();
    } catch (_) {
      /* a scene that cannot settle is simply left as it was last drawn */
    }
  }
}

function stop() {
  if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
  if (guard) clearTimeout(guard);
  raf = 0;
  guard = 0;
}

function tick(at) {
  stop();
  for (const j of [...jobs]) {
    let more = false;
    try {
      more = j.frame(at) === true;
    } catch (_) {
      more = false;
    }
    if (!more) jobs.delete(j);
  }
  // (each scene times its own draw into the governor: LiveCanvas)
  if (governor.level() > 0) settleAll(); // slow: the trails are dropped where they stand
  else if (jobs.size) request();
}

function request() {
  if (raf || guard || !jobs.size) return;
  if (typeof requestAnimationFrame !== "function") {
    settleAll();
    return;
  }
  raf = requestAnimationFrame(tick);
  // the frame never came (a hidden pane does not run them): the final state is drawn instead, and nothing waits
  guard = setTimeout(() => {
    stop();
    settleAll();
  }, NO_RAF_MS);
}

/**
 * Run `job.frame(now)` on each animation frame while it returns true. `job.settle()` is called instead when frames are
 * not running or drawing got slow: it must draw the final state. Returns a function that drops the job.
 */
export function animate(job) {
  if (!job || typeof job.frame !== "function") return () => {};
  jobs.add(job);
  request();
  return () => {
    jobs.delete(job);
    if (!jobs.size) stop();
  };
}

/** How many scenes are moving right now (for the tests, and for a page that wants to say so). */
export const moving = () => jobs.size;

/** The fading of a trail: 1 at its start, 0 when `ms` have passed (and after). */
export function fade(startedAt, at, ms) {
  if (!(ms > 0) || !(at >= startedAt)) return at < startedAt ? 1 : 0;
  const left = 1 - (at - startedAt) / ms;
  return left <= 0 ? 0 : left >= 1 ? 1 : left;
}

export { now as clock };
