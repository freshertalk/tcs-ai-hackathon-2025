// The soft scroll (1 Jan 2027, docs/architecture/71). The owner: "page scroll … must be as same as … https://www.pidilite.com/".
//
// What that site does, as measured in a browser: a turn of the mouse wheel does not jump the page, the page follows it and comes to rest
// slowly (about 86% of the way after one second); on a touch screen it leaves the finger's own scrolling alone. It moves a fixed copy of
// the page to do so. Here the page itself is scrolled, so everything that depends on the real position goes on working: what sticks to
// the top, links to a section, the scrollbar, the keyboard, find in page, and figures that arrive while the page moves.
//
//   · a mouse wheel only. Touch, a touchpad, keys, the scrollbar and every jump the page makes stay the browser's own, and end a glide
//   · a list that scrolls by itself glides too, and at its end the page takes over as always
//   · whoever handles the wheel first (a chart's zoom) keeps it; Ctrl (zoom) and sideways turns are left alone
//   · "reduce motion", or motion off in Customize: not used at all
//   · the page must never become heavier by it: when the frames of a glide come slowly, this visit goes back to the plain scroll
//
// Softer, solid, smoother (1 Jan 2027, the owner): a notch of the wheel used to put the page at full speed in its first frame. Now
// the place it is going to is itself reached over two or three frames (ONSET), so the speed rises and falls without a step; the
// page is put on whole pixels of the screen, so text does not shimmer while it moves; and a way to a section takes longer the
// further it is.
//
// A touchpad is the browser's own again (2 Jan 2027, the owner: "page is getting stuck while scrolling"). It sends its own coasting:
// a flick is some forty turns, large ones first and then small ones. The large ones were taken for a wheel, so the page crept behind
// the fingers, and leapt at the first small one. Now a run of turns that holds a small one, or turns
// of uneven size (a wheel's notches are all alike), is left alone until it ends.

const LINE = 16; // pixels to a line, for the mice that count in lines (Firefox)
const SLOW_MS = 42; // a frame slower than this on average (under 24 a second) is not soft any more
const SLOW_FRAMES = 30;
const FINE = 50; // turns smaller than this come from a touchpad or a fine wheel, which move softly by themselves
const QUIET = 250; // milliseconds without a turn: the fingers are off the touchpad
const ONSET = 30; // milliseconds over which a turn of the wheel comes in

const scrolls = /^(auto|scroll|overlay)$/;
const limit = (el) => Math.max(0, el.scrollHeight - el.clientHeight);

/** A dialog holds the page still. */
const held = () => [document.scrollingElement || document.documentElement, document.body].some((el) => el && /^(hidden|clip)$/.test(window.getComputedStyle(el).overflowY));

/** The element this turn of the wheel moves, as the browser would choose it: the nearest one with room that way, else the page; null: leave it alone. */
export function scrollerOf(target, dy) {
  const page = document.scrollingElement || document.documentElement;
  for (let el = target && target.nodeType === 1 ? target : target && target.parentElement; el && el !== document.body && el !== page; el = el.parentElement) {
    const s = window.getComputedStyle(el);
    const inner = scrolls.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
    if (inner && (dy > 0 ? el.scrollTop < limit(el) - 1 : el.scrollTop > 0)) return el;
    // a list at its end that keeps the wheel to itself, a field being typed in, and a dialog over the page
    if (inner && /^(contain|none)$/.test(s.overscrollBehaviorY || "")) return null;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return null;
  }
  if (held()) return null;
  return page;
}

/**
 * @param {{ tau?: number, on?: () => boolean }} options tau: the softness, in milliseconds (after one tau 63% of the way is done, after three
 *   95%); on: asked at each turn of the wheel
 * @returns {() => void} takes it off again
 */
export function softScroll({ tau = 300, on = () => true } = {}) {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return () => {};
  let el = null; // what is moving, where it is (finer than the browser keeps it) and where it is going
  let at = 0;
  let to = 0;
  let lead = 0; // where the page is led to: it follows `to` over ONSET, and the page follows it
  let last = 0;
  let raf = 0;
  let frames = 0;
  let spent = 0;
  let plain = false;
  let heard = -QUIET; // when the last turn came, and whether this run of turns is a touchpad's
  let pad = false;
  let unit = 0; // the first turn of the run, with its direction
  let px = 0; // where the pointer was at the last turn
  let py = 0;

  const stop = () => {
    if (raf) window.cancelAnimationFrame(raf);
    raf = 0;
    el = null;
  };
  const whole = (y) => {
    const k = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    return Math.round(y * k) / k;
  };
  const put = (y) => (el.scrollTo ? el.scrollTo({ top: whole(y), behavior: "instant" }) : (el.scrollTop = whole(y)));
  const step = (t) => {
    raf = 0;
    if (!el || !el.isConnected) return stop();
    if (el === document.scrollingElement && held()) return stop(); // a dialog opened meanwhile and holds the page
    const ms = Math.max(1, t - last);
    last = t;
    // moved by something else: a few pixels are the page settling above what you read (the glide goes with it), more is a jump and ends it
    const off = el.scrollTop - at;
    if (Math.abs(off) > 2) {
      if (Math.abs(off) > 160) return stop();
      at += off;
      to += off;
      lead += off;
    }
    to = Math.min(limit(el), Math.max(0, to));
    const dt = Math.min(ms, 64);
    lead += (to - lead) * (1 - Math.exp(-dt / ONSET));
    at += (lead - at) * (1 - Math.exp(-dt / tau));
    const done = Math.abs(to - at) < 0.5;
    if (done) at = to;
    put(at);
    if (ms < 400) {
      frames += 1;
      spent += ms;
      if (frames >= SLOW_FRAMES) {
        if (spent / frames > SLOW_MS) plain = true;
        frames = 0;
        spent = 0;
      }
    }
    if (done) return stop();
    if (plain) {
      at = to;
      put(to);
      return stop();
    }
    raf = window.requestAnimationFrame(step);
    return undefined;
  };
  const onWheel = (e) => {
    const t = window.performance.now();
    if (t - heard > QUIET) {
      pad = false;
      unit = 0;
    }
    heard = t;
    if (e.deltaMode === 0 && e.deltaY) {
      if (unit * e.deltaY <= 0) unit = e.deltaY;
      const times = Math.max(e.deltaY / unit, unit / e.deltaY); // the browser may send two notches in one turn
      if (Math.abs(e.deltaY) < FINE || Math.abs(times - Math.round(times)) > 0.02) pad = true;
    }
    if (pad) return stop();
    if (plain || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || !e.cancelable || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !on()) return undefined;
    const dy = e.deltaY * (e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? window.innerHeight * 0.9 : 1);
    // while the page glides lists pass under a resting pointer: the turn goes on with what it began on. A pointer that was moved chooses again
    const rests = Math.abs(e.clientX - px) + Math.abs(e.clientY - py) < 10;
    px = e.clientX;
    py = e.clientY;
    const next = el && el.isConnected && (dy > 0 ? to < limit(el) - 1 : to > 0) && ((el === document.scrollingElement && rests) || (el !== document.scrollingElement && el.contains(e.target))) ? el : scrollerOf(e.target, dy);
    if (!next) return stop();
    const max = limit(next);
    if (max < 1) return undefined;
    e.preventDefault();
    if (next !== el) {
      stop();
      el = next;
      at = next.scrollTop;
      to = at;
      lead = at;
      last = window.performance.now();
    }
    // turning back answers at once: what is left of the old way is dropped
    if ((to - at) * dy < 0) {
      to = at;
      lead = at;
    }
    to = Math.min(max, Math.max(0, to + dy));
    if (!raf) raf = window.requestAnimationFrame(step);
    return undefined;
  };
  const own = ["keydown", "pointerdown", "touchstart"];
  window.addEventListener("wheel", onWheel, { passive: false });
  own.forEach((n) => window.addEventListener(n, stop, { passive: true, capture: true }));
  return () => {
    stop();
    window.removeEventListener("wheel", onWheel);
    own.forEach((n) => window.removeEventListener(n, stop, { capture: true }));
  };
}

/** To a place on the page, starting and arriving softly: longer for a longer way. A wheel, a touch or a key of your own ends it. */
export function glideTo(top, time = 0) {
  const page = document.scrollingElement || document.documentElement;
  const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const from = page.scrollTop;
  const ms = time > 0 ? time : Math.min(1500, Math.max(700, 600 + Math.abs(top - from) * 0.22));
  const put = (y) => window.scrollTo({ top: y, behavior: "instant" });
  if (calm || typeof window.requestAnimationFrame !== "function" || Math.abs(top - from) < 2) {
    put(top);
    return () => {};
  }
  const own = ["wheel", "touchstart", "keydown", "pointerdown"];
  let raf = 0;
  let t0 = 0;
  const stop = () => {
    window.cancelAnimationFrame(raf);
    own.forEach((n) => window.removeEventListener(n, stop, { capture: true }));
  };
  const step = (t) => {
    if (!t0) t0 = t;
    const k = Math.min(1, (t - t0) / ms);
    const e = k < 0.5 ? 8 * k * k * k * k : 1 - (-2 * k + 2) ** 4 / 2;
    put(from + (top - from) * e);
    if (k < 1) raf = window.requestAnimationFrame(step);
    else stop();
  };
  own.forEach((n) => window.addEventListener(n, stop, { passive: true, capture: true }));
  raf = window.requestAnimationFrame(step);
  return stop;
}
