// src/hooks/useSmoothScroll.js
// The page scrolls with the browser's own scrolling (28 Dec 2026). The inertial wheel engine that lived here moved the page
// from JavaScript on every wheel event: it blocked the browser's own smooth scrolling and dropped frames on a slower computer.

/** Smoothly scroll to an element id, respecting the fixed nav height. */
export function scrollToId(id, offset = 0) {
  const el = document.getElementById(id);
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - offset;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top, behavior: reduced ? "auto" : "smooth" });
}
