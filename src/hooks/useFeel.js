// src/hooks/useFeel.js
// Two small touches of the public page (2 Jan 2027, the owner's list of interactions). Both are off for a visitor who asks for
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
 * Number ticker: the figures marked data-count count up to their value once, when the page opens. The words in the page
 * are the full figures (a search engine and a reader without scripts see those); only the drawing starts lower.
 */
export function useCount(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root || calm() || typeof window.requestAnimationFrame !== "function") return undefined;
    const rows = [...root.querySelectorAll("[data-count]")]
      .map((el) => ({ el, full: el.textContent, m: /^(\d+)(.*)$/.exec(el.textContent) }))
      .filter((r) => r.m && Number(r.m[1]) > 1);
    if (!rows.length) return undefined;
    let raf = 0;
    let t0 = 0;
    const step = (t) => {
      t0 = t0 || t;
      const p = Math.min(1, (t - t0) / 900);
      const e = 1 - (1 - p) ** 3;
      rows.forEach((r) => (r.el.textContent = p === 1 ? r.full : `${Math.max(1, Math.round(Number(r.m[1]) * e))}${r.m[2]}`));
      if (p < 1) raf = window.requestAnimationFrame(step);
    };
    raf = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(raf);
      rows.forEach((r) => (r.el.textContent = r.full));
    };
  }, [ref]);
}

const PULL = ".nav__link, .nav__end .cicon, .nav__find button, .hero__go .go, .totop";
const REACH = 22; // pixels around a control in which it leans to the pointer
const MOST = 5; // and how far it leans

/** Magnetic controls: with a mouse, a link or button near the pointer leans a few pixels towards it, and goes back when it leaves. */
export function useMagnet(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root || calm() || typeof window.matchMedia !== "function" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return undefined;
    let held = null;
    const rest = () => {
      if (held) held.style.transform = "";
      held = null;
    };
    const move = (e) => {
      // spotlight hover: a card knows where the pointer is on it, and page.css draws a soft light there
      const card = e.target.closest ? e.target.closest(".tile, .card, .faq") : null;
      if (card) {
        const c = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${Math.round(e.clientX - c.left)}px`);
        card.style.setProperty("--my", `${Math.round(e.clientY - c.top)}px`);
      }
      const el = e.target.closest ? e.target.closest(PULL) : null;
      if (el !== held) rest();
      if (!el || el.disabled) return;
      const r = el.getBoundingClientRect();
      const x = e.clientX - (r.left + r.width / 2);
      const y = e.clientY - (r.top + r.height / 2);
      if (Math.abs(x) > r.width / 2 + REACH || Math.abs(y) > r.height / 2 + REACH) return rest();
      held = el;
      el.style.transition = "transform 0.25s var(--calm)";
      el.style.transform = `translate(${Math.max(-MOST, Math.min(MOST, x * 0.25)).toFixed(1)}px, ${Math.max(-MOST, Math.min(MOST, y * 0.25)).toFixed(1)}px)`;
      return undefined;
    };
    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("pointerleave", rest);
    return () => {
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", rest);
      rest();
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
