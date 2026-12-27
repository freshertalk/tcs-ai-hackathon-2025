// Motion that needs a script (28 Dec 2026). Everything else is CSS: ux/flow.css.
import { motionOn } from "./engine";

/** For scrollIntoView and scrollTo: smooth, unless motion is off in Customize or on the device. */
export const glide = () => (motionOn() ? "smooth" : "auto");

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
 */
export function holdHeight(key, ms = 2500) {
  let timer = 0;
  return (el) => {
    clearTimeout(timer);
    if (!el || typeof window === "undefined") return;
    const at = `vpt.hold.${key}.${Math.round(window.innerWidth / 50)}`;
    try {
      const h = Number(window.localStorage.getItem(at));
      if (h > 0) el.style.minHeight = `${h}px`;
    } catch (_) {
      return;
    }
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
