// src/hooks/useSmoothScroll.js
// The way to a section: it starts and arrives softly (1 Jan 2027, src/softScroll.js).
import { glideTo } from "../softScroll";

/** Smoothly scroll to an element id, respecting the fixed nav height. */
export function scrollToId(id, offset = 0) {
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - offset;
  glideTo(Math.max(0, top));
}
