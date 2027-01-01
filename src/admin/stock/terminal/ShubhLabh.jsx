// शुभ ॥ स्वस्तिक ॥ लाभ — in the middle of the terminal's top bar (28 Nov 2026, the owner's wish): the Swastik with its four
// bindus, the two lines of Riddhi and Siddhi on either side, and Shubh and Labh beyond them, as it is drawn on a ledger's
// first page. Colours from the owner's chart: the Swastik in sindoor, its bindus in gold, Riddhi-Siddhi in ruby, Shubh-Labh
// in saffron (lifted to read on the dark theme). It fills the bar's free space and shrinks with it: the whole line where it
// fits, the Swastik with Riddhi-Siddhi on a narrow bar, nothing where there is no room at all.
import React, { useEffect, useRef } from "react";
import "./shubh.css";

/**
 * The Swastik as it is drawn in Vedic tradition (dakshinavarta, turning to the right, as on a ledger's first page):
 * a cross of two equal lines, each of the four arms bent at a right angle in the clockwise direction, every bent end exactly
 * as long as half the cross so the eight strokes are equal and the figure fills its square; a bindu in the middle of each
 * of the four quarters; every stroke of the same weight, with square ends. Drawn, so it is crisp at every size.
 */
function Swastik({ size = 22 }) {
  // the square runs from 3 to 21 (18 units); each of the eight strokes is 9
  return (
    <svg className="sl__swastik" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d="M12 3V21M3 12H21M12 3H21M21 12V21M12 21H3M3 12V3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" strokeLinejoin="miter" />
      <g className="sl__bindu">
        <circle cx="7.5" cy="7.5" r="1.6" />
        <circle cx="16.5" cy="7.5" r="1.6" />
        <circle cx="7.5" cy="16.5" r="1.6" />
        <circle cx="16.5" cy="16.5" r="1.6" />
      </g>
    </svg>
  );
}

export default function ShubhLabh() {
  const box = useRef(null);
  // On tablets and phones the line is a band of its own that scrolls away, and the bar's rows can wrap: what stays of the bar is
  // measured and handed to the terminal (--tm-top), so what sticks under it starts right under it, whatever wrapped.
  useEffect(() => {
    const el = box.current;
    const tm = el && el.closest(".tm");
    const bar = el && el.closest(".tm-top");
    if (!tm || !bar) return undefined;
    const sync = () => {
      if (tm.classList.contains("tm--bnav") && getComputedStyle(el).display !== "none" && bar.offsetHeight > 0) tm.style.setProperty("--tm-top", `${bar.offsetHeight - el.offsetHeight}px`);
      else tm.style.removeProperty("--tm-top");
    };
    sync();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    if (ro) ro.observe(bar);
    window.addEventListener("resize", sync);
    const mo = new MutationObserver(sync); // the bottom bar comes and goes with the width (the class on .tm)
    mo.observe(tm, { attributes: true, attributeFilter: ["class"] });
    return () => {
      if (ro) ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", sync);
      tm.style.removeProperty("--tm-top");
    };
  }, []);
  return (
    <div className="sl" ref={box} role="img" aria-label="शुभ लाभ — स्वस्तिक, ऋद्धि सिद्धि" lang="hi" data-tip="शुभ ॥ स्वस्तिक ॥ लाभ — ऋद्धि-सिद्धि सहित">
      <span className="sl__row" aria-hidden="true">
        <span className="sl__word">शुभ</span>
        <span className="sl__rs">॥</span>
        <Swastik />
        <span className="sl__rs">॥</span>
        <span className="sl__word">लाभ</span>
      </span>
    </div>
  );
}
