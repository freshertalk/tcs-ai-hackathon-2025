// Puts the live 3D picture (src/three) over what the page already shows. The page is complete without it: the engine
// is fetched only once the page has drawn and the picture is near the screen, and not at all where it cannot run, where the
// visitor asked for less motion, or where they asked their browser to save data.
import React, { useEffect, useRef } from "react";

const able = () => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if (navigator.connection && navigator.connection.saveData) return false;
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
};

/** @param start (engine, canvas, ready) => the running picture, or a promise of it   @param box the class told "is-live" */
export default function Live3D({ start, box, className, handle, early = false }) {
  const ref = useRef(null);
  const run = useRef(start);
  run.current = start;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof IntersectionObserver === "undefined" || !able()) return undefined;
    let on = true;
    let live = null;
    const host = canvas.closest(box);
    const go = () =>
      import(/* webpackChunkName: "three" */ "../../three")
        .then((engine) => (on ? run.current(engine, canvas, () => on && host && host.classList.add("is-live")) : null))
        .then((it) => {
          live = it;
          if (!on && it) it.stop();
          else if (handle) handle.current = it;
        })
        .catch(() => {}); // the page stays as it is
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        go();
      },
      { rootMargin: early ? "0px" : "500px" }
    );
    io.observe(canvas);
    return () => {
      on = false;
      io.disconnect();
      if (host) host.classList.remove("is-live");
      if (live) live.stop();
    };
  }, [box, early, handle]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}
