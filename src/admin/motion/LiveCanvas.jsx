// The canvas a live scene draws on (27 Dec 2026). Drawing happens OUTSIDE React's render:
//
//   · when `data` changes, the scene is drawn at once (a layout effect: before the browser paints), with the true values
//   · while the scene says a trail is still fading, it is drawn again on the shared animation loop (engine.js) — and
//     settled to its final state if frames do not run, motion is off, or drawing got slow
//   · nothing is drawn while the tab is hidden or the canvas is off the screen; it is drawn once when it comes back
//   · the size follows the element (ResizeObserver, or the window's resize where there is none), at most 2 device
//     pixels per CSS pixel; the colours are the page's own tokens, read once and again only when the theme changes
//
// `draw(ctx, view)` gets { width, height, colors, now, trails, level } and returns true while it wants another frame.
// The canvas is a picture to a screen reader: `label` must say the figures in words.

import React, { useCallback, useLayoutEffect, useRef } from "react";
import { animate, canvasOk, clock, governor, motionOn } from "./engine";
import { parseColor } from "./scene3d";

const TOKENS = {
  up: "--up-bright",
  down: "--down-candle",
  upInk: "--up",
  downInk: "--down",
  ink: "--ink",
  ink2: "--ink-2",
  ink3: "--ink-3",
  line: "--line",
  line2: "--line-2",
  surface: "--surface",
  surface2: "--surface-2",
  accent: "--accent",
  warn: "--warn",
  blue: "--kite-blue",
};
// Zerodha's light theme, used only where a token cannot be read
const FALLBACK = { up: [76, 175, 80], down: [223, 81, 76], upInk: [44, 127, 50], downInk: [197, 63, 58], ink: [68, 68, 68], ink2: [85, 85, 85], ink3: [107, 107, 107], line: [238, 238, 238], line2: [221, 221, 221], surface: [255, 255, 255], surface2: [250, 250, 251], accent: [0, 89, 193], warn: [255, 143, 0], blue: [65, 132, 243] };
const WATCHED = ["data-desk", "data-theme", "data-accent", "data-motion"];

/** The page's colours as [r, g, b], from the tokens on this element. */
export function readColors(el) {
  const out = { ...FALLBACK };
  try {
    const cs = window.getComputedStyle(el);
    let probe = null;
    for (const [k, token] of Object.entries(TOKENS)) {
      let rgb = parseColor(cs.getPropertyValue(token));
      if (!rgb && cs.getPropertyValue(token).trim() && el.parentNode) {
        // a token written as var(…) or a mix: the browser resolves it on a hidden probe
        if (!probe) {
          probe = document.createElement("span");
          probe.style.display = "none";
          el.parentNode.appendChild(probe);
        }
        probe.style.color = `var(${token})`;
        rgb = parseColor(window.getComputedStyle(probe).color);
      }
      if (rgb) out[k] = rgb;
    }
    if (probe) probe.remove();
  } catch (_) {
    /* the fallback palette stands */
  }
  return out;
}

const themeKey = (root) => (root ? `${root.getAttribute("data-desk")}|${root.getAttribute("data-theme")}|${root.getAttribute("data-accent")}` : "");

export default function LiveCanvas({ draw, data, label, className = "", onSize = null }) {
  const ref = useRef(null);
  const st = useRef(null);
  if (!st.current) st.current = { ctx: null, w: 0, h: 0, dpr: 0, colors: null, key: null, seen: true, dirty: false, drop: null, draw, onSize };
  st.current.draw = draw;
  st.current.onSize = onSize;
  const ok = canvasOk();

  /** Draw once. Returns true when the scene wants another frame and may have one. */
  const paint = useCallback((allowTrails) => {
    const s = st.current;
    const el = ref.current;
    if (!el || !s.ctx || !(s.w > 0) || !(s.h > 0)) return false;
    if (!s.seen || document.visibilityState === "hidden") {
      s.dirty = true; // drawn when it is looked at again
      return false;
    }
    s.dirty = false;
    const root = el.closest(".adm");
    const key = themeKey(root);
    if (!s.colors || s.key !== key) {
      s.colors = readColors(el);
      s.key = key;
    }
    const level = governor.level();
    const trails = Boolean(allowTrails) && level < 1 && motionOn(el);
    const t0 = clock();
    let more = false;
    try {
      s.ctx.clearRect(0, 0, s.w, s.h);
      more = s.draw(s.ctx, { width: s.w, height: s.h, colors: s.colors, now: t0, trails, level }) === true;
    } catch (_) {
      more = false; // a scene that cannot be drawn leaves the figures beside it untouched
    }
    governor.note(clock() - t0);
    return more && trails;
  }, []);

  /** Draw now; keep drawing on the shared loop only while a trail is fading. */
  const run = useCallback(() => {
    const s = st.current;
    if (!paint(true) || s.drop) return;
    s.drop = animate({
      frame: () => {
        const more = paint(true);
        if (!more) s.drop = null;
        return more;
      },
      settle: () => {
        s.drop = null;
        paint(false);
      },
    });
  }, [paint]);

  const measure = useCallback(() => {
    const el = ref.current;
    const s = st.current;
    if (!el) return false;
    const w = Math.round(el.clientWidth);
    const h = Math.round(el.clientHeight);
    const dpr = Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1);
    if (w === s.w && h === s.h && dpr === s.dpr) return false;
    Object.assign(s, { w, h, dpr });
    el.width = Math.max(1, Math.round(w * dpr));
    el.height = Math.max(1, Math.round(h * dpr));
    if (s.ctx && typeof s.ctx.setTransform === "function") s.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (typeof s.onSize === "function") s.onSize(w, h);
    return true;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    const s = st.current;
    if (!ok || !el) return undefined;
    try {
      s.ctx = el.getContext("2d");
    } catch (_) {
      s.ctx = null;
    }
    if (!s.ctx) return undefined;
    measure();
    const again = () => {
      if (measure() || s.dirty) run();
    };
    const undo = [];
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(again);
      ro.observe(el);
      undo.push(() => ro.disconnect());
    } else {
      window.addEventListener("resize", again, { passive: true });
      undo.push(() => window.removeEventListener("resize", again));
    }
    if (typeof IntersectionObserver === "function") {
      const io = new IntersectionObserver((entries) => {
        const e = entries[entries.length - 1];
        s.seen = Boolean(e && e.isIntersecting);
        if (s.seen && s.dirty) run();
      });
      io.observe(el);
      undo.push(() => io.disconnect());
    }
    const shown = () => {
      if (document.visibilityState !== "hidden" && s.dirty) run();
    };
    document.addEventListener("visibilitychange", shown);
    undo.push(() => document.removeEventListener("visibilitychange", shown));
    const root = el.closest(".adm");
    if (root && typeof MutationObserver === "function") {
      // the theme (or the motion switch) changed: the colours are read again and the scene is redrawn once
      const mo = new MutationObserver(() => {
        s.colors = null;
        run();
      });
      mo.observe(root, { attributes: true, attributeFilter: WATCHED });
      undo.push(() => mo.disconnect());
    }
    return () => {
      undo.forEach((f) => f());
      if (s.drop) s.drop();
      s.drop = null;
      s.ctx = null;
    };
  }, [ok, measure, run]);

  // the data changed: the true state is on the canvas before the browser paints
  useLayoutEffect(() => {
    if (ok) run();
  }, [ok, data, run]);

  if (!ok) return null;
  return <canvas ref={ref} className={`mo-canvas ${className}`.trim()} role="img" aria-label={label} />;
}
