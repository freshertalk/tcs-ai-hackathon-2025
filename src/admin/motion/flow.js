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

const ROWS = ".tm-tabs, .jr-tabs, .ta-tabs, .ex-tabs, .eng-tabs, .shr-tabs, .mb-tabs, .wk-tabs, .sv__tabs";
const ON = ':scope > [aria-selected="true"], :scope > [aria-pressed="true"], :scope > [aria-current="page"]';

/**
 * The line under the chosen tab slides from the tab you left to the one you pressed. One listener for every row of tabs; the
 * page changes at once, and only the line travels (on the compositor, 240 ms).
 */
export function slideTabs(root = document) {
  const onClick = (e) => {
    const row = e.target.closest && e.target.closest(ROWS);
    const was = row && row.querySelector(ON);
    if (!was || !motionOn(row) || !was.animate) return;
    const a = was.getBoundingClientRect();
    let left = 12; // frames to wait for the page to answer
    const look = () => {
      const now = row.isConnected && row.querySelector(ON);
      if (now && now !== was) {
        const b = now.getBoundingClientRect();
        if (Math.abs(a.top - b.top) > 4 || !b.width) return; // another line of a wrapped row: it simply appears there
        const dx = a.left + a.width / 2 - (b.left + b.width / 2);
        now.animate([{ transform: `translateX(${dx}px) scaleX(${a.width / b.width})` }, { transform: "none" }], { pseudoElement: "::after", duration: 240, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
      } else if ((left -= 1) > 0) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
  root.addEventListener("click", onClick, true);
  return () => root.removeEventListener("click", onClick, true);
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
