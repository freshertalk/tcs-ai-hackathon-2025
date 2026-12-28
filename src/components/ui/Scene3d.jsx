// src/components/ui/Scene3d.jsx
// A list whose items move in real depth (28 Dec 2026, the owner: the figures and the path "must be in 3D best animations").
//
// This file only decides WHEN: an item gets `is-in` when it comes on screen and loses it once it is fully off again, so the
// movement plays each time the section is reached; and the item under the mouse gets its tilt as CSS variables. HOW it moves
// is CSS (src/styles/page.css, "3D"), run by the browser itself. The items are watched, their inner [data-solid] moves: a
// box that turns edge-on has no area, and watching that one would switch it off in mid-turn.
//
// Without JavaScript, or with "reduce motion" on, `is-3d` is never set and everything simply stands there.
import React, { useEffect, useLayoutEffect, useRef } from "react";

const useIsoLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;
const asks = (q) => typeof window !== "undefined" && Boolean(window.matchMedia) && window.matchMedia(q).matches;
const TILT = 9; // degrees, at the very edge

export default function Scene3d({ as: Tag = "div", className = "", children, ...rest }) {
  const ref = useRef(null);

  useIsoLayout(() => {
    const box = ref.current;
    if (!box || typeof IntersectionObserver === "undefined" || asks("(prefers-reduced-motion: reduce)")) return undefined;
    const items = [...box.children];
    const solid = (el) => el.querySelector("[data-solid]");
    items.forEach((el, i) => el.style.setProperty("--i", i));
    box.classList.add("is-3d");

    const io = new IntersectionObserver(
      (list) => {
        for (const e of list) {
          const s = solid(e.target);
          if (e.intersectionRatio >= 0.3 && !e.target.classList.contains("is-in")) {
            if (s) s.style.setProperty("--d", `${s.offsetHeight / 2}px`); // half its height: the middle of the block
            e.target.classList.add("is-in");
          } else if (!e.isIntersecting) e.target.classList.remove("is-in");
        }
      },
      { threshold: [0, 0.3] }
    );
    items.forEach((el) => io.observe(el));

    // the tilt, for a real mouse only
    let frame = 0;
    let on = null;
    let at = null;
    const level = () => {
      if (on) ["--rx", "--ry"].forEach((k) => on.style.removeProperty(k));
      if (on) on.classList.remove("is-held");
      on = null;
    };
    const paint = () => {
      frame = 0;
      if (!on || !at) return;
      const r = on.parentElement.getBoundingClientRect(); // the still item, not the tilting block
      const x = Math.min(1, Math.max(0, (at.x - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (at.y - r.top) / r.height));
      on.style.setProperty("--rx", `${((0.5 - y) * 2 * TILT).toFixed(2)}deg`);
      on.style.setProperty("--ry", `${((x - 0.5) * 2 * TILT).toFixed(2)}deg`);
      on.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
      on.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
    };
    const move = (e) => {
      if (e.pointerType !== "mouse") return;
      const item = items.find((el) => el.contains(e.target));
      const s = item ? solid(item) : null;
      if (s !== on) {
        level();
        on = s;
        if (on) on.classList.add("is-held");
      }
      at = { x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(paint);
    };
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerleave", level);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
      level();
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerleave", level);
      box.classList.remove("is-3d");
      items.forEach((el) => el.classList.remove("is-in"));
    };
  }, []);

  return (
    <Tag ref={ref} className={className} {...rest}>
      {children}
    </Tag>
  );
}
