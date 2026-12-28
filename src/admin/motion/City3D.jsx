// The frame a page puts round a 3D picture (28 Dec 2026): its title, its fold (remembered), and the place it will stand in.
// The drawing itself (City.jsx, in the lazy chunk of scenes.js) is fetched only when the picture is open, after the page has
// drawn its own figures. Where there is no canvas to draw on, nothing is shown: the page's table and charts have it all.
import React, { Suspense, lazy, useState } from "react";
import { canvasOk } from "./engine";
import "./motion.css";

const City = lazy(() => import("./scenes").then((m) => ({ default: m.City })));

const saved = (id) => {
  try {
    const x = window.localStorage.getItem(`mo.3d.${id}`);
    if (x === "1" || x === "0") return x === "1";
    return window.matchMedia("(min-width: 1024px)").matches; // a phone starts folded: the page stays short
  } catch (_) {
    return false;
  }
};

/** @param id  remembers whether it is open; `bare`: no frame and no fold (the page has its own switch); the rest: see City */
export default function City3D({ id, title, bare = false, height = 240, ...city }) {
  const [open, setOpen] = useState(() => bare || saved(id));
  if (!canvasOk() || !city.cells.some((x) => Number.isFinite(x.v) && x.v !== 0)) return null;
  const fold = () => {
    setOpen(!open);
    try {
      window.localStorage.setItem(`mo.3d.${id}`, open ? "0" : "1");
    } catch (_) {
      /* the choice simply is not remembered */
    }
  };
  const picture = open && (
    <Suspense fallback={<div style={{ height: height + 48 }} />}>
      <City height={height} {...city} />
    </Suspense>
  );
  if (bare) return picture;
  return (
    <section className="mo-sky" aria-label={title}>
      <header className="mo-sky__head">
        <h4 className="mo-city__t">{title}</h4>
        <button type="button" className="mo-sky__fold" aria-expanded={open} onClick={fold}>
          {open ? "Hide" : "Show"}
        </button>
      </header>
      {picture}
    </section>
  );
}
