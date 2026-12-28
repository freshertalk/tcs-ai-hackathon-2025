// src/hooks/useRise.js
// One gentle movement for the public page: a [data-rise] block fades up the first time it is reached, and then stays.
// What is on screen when the page opens is simply there. With "reduce motion", or without JavaScript, nothing is ever hidden.
// His photograph is never inside a [data-rise] block (the owner's wish).
import { useEffect } from "react";

export default function useRise(ref) {
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof IntersectionObserver !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const blocks = [...root.querySelectorAll("[data-rise]")];
    const show = (el) => el.setAttribute("data-rise", "in");
    blocks.filter((el) => el.getBoundingClientRect().top < window.innerHeight).forEach(show);
    root.setAttribute("data-moves", "");
    const io = new IntersectionObserver(
      (seen) =>
        seen.forEach((e) => {
          // passed already (a jump down the page) counts as reached
          if (!e.isIntersecting && e.boundingClientRect.top > 0) return;
          show(e.target);
          io.unobserve(e.target);
        }),
      { rootMargin: "0px 0px -8% 0px" }
    );
    blocks.filter((el) => el.getAttribute("data-rise") !== "in").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ref]);
}
