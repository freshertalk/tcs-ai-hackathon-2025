// Motion that needs a script (28 Dec 2026). Everything else is CSS: ux/flow.css.
import { motionOn } from "./engine";

/** For scrollIntoView and scrollTo: smooth, unless motion is off in Customize or on the device. */
export const glide = () => (motionOn() ? "smooth" : "auto");

/**
 * Goes to a part of a long page and stays on it. What is far away has only a guessed height until it is drawn
 * (content-visibility), so the target moves while the page travels: a far one is reached at once, and either is put right
 * for about a second (`frames`, of 16 ms each; more where what stands above it is still being read). A scroll, a touch or a key of your own ends it.
 */
export function reach(el, frames = 60) {
  if (!el || !el.scrollIntoView) return () => {};
  const far = Math.abs(el.getBoundingClientRect().top) > 1.5 * window.innerHeight;
  const behavior = far ? "instant" : glide(); // "auto" would follow the page's own smooth setting
  el.scrollIntoView({ block: "start", behavior });
  const own = ["wheel", "touchstart", "keydown", "pointerdown"];
  let left = frames;
  let timer = 0;
  const stop = () => {
    left = 0;
    clearTimeout(timer);
    own.forEach((e) => window.removeEventListener(e, stop));
  };
  const hold = () => {
    if (left <= 0 || !el.isConnected) return stop();
    left -= 1;
    const want = parseFloat(window.getComputedStyle(el).scrollMarginTop) || 0;
    if (Math.abs(el.getBoundingClientRect().top - want) > 2) el.scrollIntoView({ block: "start", behavior: "instant" });
    timer = setTimeout(hold, 16);
    return undefined;
  };
  own.forEach((e) => window.addEventListener(e, stop, { passive: true }));
  timer = setTimeout(hold, behavior === "smooth" ? 600 : 16);
  return stop;
}

// rows whose chosen one is underlined, and rows whose chosen one is a filled button on one track (a segmented control)
const LINES = ".tm-tabs, .tm-bnav, .jr-tabs, .ta-tabs, .ex-tabs, .eng-tabs, .shr-tabs, .mb-tabs, .gdn-tabs, .wk-tabs, .sv__tabs";
const FILLED = '[class*="-seg"], .sv__ranges, .kc__ivbtns, .jr-parts, .mb-view, .sg-tabs, .hm-tabs, .kd-jump, .pcx-scopes';
const ON = ["[aria-selected='true']", "[aria-pressed='true']", "[aria-checked='true']", "[aria-current='page']", ".is-on"].map((s) => `:scope > ${s}`).join(", ");
const SLIDE = { id: "slide", duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };

/** Where a button's mark is now: under it, or still on its way there when the next press comes. */
const markAt = (el, pseudo) => {
  const r = el.getBoundingClientRect();
  const t = typeof DOMMatrix === "function" ? window.getComputedStyle(el, pseudo).transform : "none";
  const m = t && t !== "none" ? new DOMMatrix(t) : { a: 1, e: 0 };
  return { top: r.top, mid: r.left + r.width / 2 + m.e, width: r.width * m.a };
};

/** The ground a button comes to rest on, read while it may still be fading to it. */
const ground = (el) => {
  const fade = el.getAnimations && el.getAnimations().find((a) => a.transitionProperty === "background-color");
  return fade ? fade.effect.getKeyframes().pop().backgroundColor : window.getComputedStyle(el).backgroundColor;
};

/** The fill of a segmented control travels behind the words; the button itself is clear until it is there. Only on one track: where
 *  the other buttons have a ground of their own (loose chips), each lights by itself as it always did. */
function slideFill(row, was, now, from) {
  if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(ground(was))) return;
  // a slide still on its way ends here, and a fade is at its end: the colours read below are the ones the buttons come to rest in
  [was, now].forEach((el) => el.getAnimations && el.getAnimations({ subtree: true }).forEach((a) => (a.id === "slide" ? a.cancel() : a.transitionProperty && a.finish())));
  const [rest, lit] = [window.getComputedStyle(was), window.getComputedStyle(now)];
  const fill = { backgroundColor: lit.backgroundColor, boxShadow: lit.boxShadow };
  const clear = { backgroundColor: "transparent", boxShadow: "none" };
  const ends = { color: lit.color, borderColor: lit.borderColor };
  row.setAttribute("data-sliding", "");
  now.setAttribute("data-slides", "");
  now.animate([{ ...fill, transform: from }, { ...fill, transform: "none" }], { ...SLIDE, pseudoElement: "::before" });
  const body = now.animate([{ ...clear, color: rest.color, borderColor: rest.borderColor }, { ...clear, ...ends }], SLIDE);
  body.onfinish = () => {
    row.removeAttribute("data-sliding");
    now.removeAttribute("data-slides");
  };
  body.oncancel = body.onfinish;
}

/**
 * The mark of the chosen tab slides from the tab you left to the one you pressed: the line under it, or the fill of a segmented
 * control. One listener for every row; the page changes at once, and only the mark travels (on the compositor, 240 ms).
 */
export function slideTabs(root = document) {
  const onPress = (e) => {
    if (e.type === "keydown" && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const row = e.target.closest && e.target.closest(`${LINES}, ${FILLED}`);
    const was = row && row.querySelector(ON);
    if (!was || !motionOn(row) || !was.animate) return;
    const line = row.matches(LINES);
    const a = markAt(was, line ? "::after" : "::before");
    let left = 12; // frames to wait for the page to answer
    const look = () => {
      const now = row.isConnected && row.querySelector(ON);
      if (now && now !== was) {
        const b = now.getBoundingClientRect();
        if (Math.abs(a.top - b.top) > 4 || !b.width) return; // another line of a wrapped row: it simply appears there
        const from = `translateX(${a.mid - (b.left + b.width / 2)}px) scaleX(${a.width / b.width})`;
        if (line) now.animate([{ transform: from }, { transform: "none" }], { ...SLIDE, pseudoElement: "::after" });
        else slideFill(row, was, now, from);
      } else if ((left -= 1) > 0) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  root.addEventListener("click", onPress, true);
  root.addEventListener("keydown", onPress, true); // a row that opens its tabs by the arrow keys
  return () => {
    root.removeEventListener("click", onPress, true);
    root.removeEventListener("keydown", onPress, true);
  };
}

/** In a row of tabs the left and right arrows, Home and End move to the next name; Enter or Space opens it, so passing over a tab
 *  reads nothing. A row with its own way of doing this (the home page, the Kundali) keeps it. */
export function arrowTabs(root = document) {
  const onKey = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const tab = e.target.closest && e.target.closest('[role="tab"]');
    const row = tab && tab.closest('[role="tablist"]');
    if (!row) return;
    const all = [...row.querySelectorAll('[role="tab"]:not(:disabled)')];
    const i = all.indexOf(tab);
    const to = { ArrowRight: (i + 1) % all.length, ArrowLeft: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to].focus();
  };
  root.addEventListener("keydown", onKey);
  return () => root.removeEventListener("keydown", onKey);
}

/**
 * For a part whose height is known only when its figures arrive: it keeps the height it had on your last visit (at this
 * width) until they are there, so what stands under it does not jump. Use it as the element's ref.
 * @param ms     how long it is kept; Infinity on an empty stand-in that something else takes the place of
 * @param first  the height to keep on the very first visit: pixels, or [on a phone, on a wide screen], or [on a phone, on a tablet, on a wide screen]
 */
export function holdHeight(key, ms = 2500, first = 0) {
  let timer = 0;
  return (el) => {
    clearTimeout(timer);
    if (!el || typeof window === "undefined") return;
    const at = `vpt.hold.${key}.${Math.round(window.innerWidth / 50)}`;
    try {
      const h = Number(window.localStorage.getItem(at));
      const guess = Array.isArray(first) ? first[window.innerWidth < 700 ? 0 : first.length > 2 && window.innerWidth < 1100 ? 1 : first.length - 1] : first;
      if (h > 0 || guess > 0) el.style.minHeight = `${h || guess}px`;
    } catch (_) {
      return;
    }
    if (!Number.isFinite(ms)) return;
    timer = setTimeout(() => {
      el.style.minHeight = "";
      try {
        window.localStorage.setItem(at, String(Math.round(el.getBoundingClientRect().height)));
      } catch (_) {
        /* private mode: nothing is kept */
      }
    }, ms);
  };
}
