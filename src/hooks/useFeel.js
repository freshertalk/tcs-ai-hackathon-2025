// src/hooks/useFeel.js
// The small touches of the public page (2 Jan 2027, the owner's list of interactions). They are off for a visitor who asks for
// less motion, and neither changes what a control does.
import { useEffect, useLayoutEffect } from "react";

const calm = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Tab pill glide: one marker that slides to the lit tab instead of each tab lighting by itself. The box gets the lit tab's place
 * as --gx, --gy, --gw, --gh and the attribute data-glide; page.css draws the marker. Without this the tabs light as before.
 */
export function useGlide(ref, dep) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return undefined;
    const place = () => {
      const on = box.querySelector(".is-on, .is-active");
      const s = box.style;
      s.setProperty("--gw", `${on ? on.offsetWidth : 0}px`);
      if (!on) return;
      s.setProperty("--gx", `${on.offsetLeft}px`);
      s.setProperty("--gy", `${on.offsetTop}px`);
      s.setProperty("--gh", `${on.offsetHeight}px`);
    };
    place();
    // the marker appears in its place; only later moves are drawn
    const raf = typeof window.requestAnimationFrame === "function" ? window.requestAnimationFrame(() => box.setAttribute("data-glide", "")) : 0;
    window.addEventListener("resize", place);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(place).catch(() => {});
    return () => {
      window.removeEventListener("resize", place);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [ref, dep]);
}

/** Haptic feedback: a tap that is felt, where the device can (Android); nothing elsewhere. */
export const tick = (ms = 8) => {
  try {
    if (!calm() && typeof navigator.vibrate === "function") navigator.vibrate(ms);
  } catch {
    /* a browser that refuses is simply silent */
  }
};

/**
 * Number ticker: the figures marked data-count count up to their value once, when the page opens. The words in the page are the
 * full figures throughout (a search engine, a screen reader); what counts is drawn over them from data-n (page.css).
 */
export function useCount(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root || calm() || typeof window.requestAnimationFrame !== "function") return undefined;
    const rows = [...root.querySelectorAll("[data-count]")]
      .map((el) => ({ el, m: /^(\d+)(.*)$/.exec(el.textContent) }))
      .filter((r) => r.m && Number(r.m[1]) > 1);
    if (!rows.length) return undefined;
    let raf = 0;
    let t0 = 0;
    const done = () => rows.forEach((r) => r.el.removeAttribute("data-n"));
    const step = (t) => {
      t0 = t0 || t;
      const p = Math.min(1, (t - t0) / 600);
      const e = 1 - (1 - p) ** 3;
      if (p === 1) return done();
      rows.forEach((r) => r.el.setAttribute("data-n", `${Math.max(1, Math.round(Number(r.m[1]) * e))}${r.m[2]}`));
      raf = window.requestAnimationFrame(step);
      return undefined;
    };
    raf = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(raf);
      done();
    };
  }, [ref]);
}

/** A row of cards that slides sideways (Expertise and Credentials on a phone) is reached with Tab and moved with the arrow keys
 *  while it slides; where every card fits, it is no stop at all. */
export function useSlide(ref) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => (el.scrollWidth > el.clientWidth + 1 ? el.setAttribute("tabindex", "0") : el.removeAttribute("tabindex"));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ref]);
}
