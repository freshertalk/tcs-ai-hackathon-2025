// src/components/site/Cursor.jsx
// Dot follows instantly, ring lags a little behind (a CSS transition, 28 Dec 2026), and grows over anything marked with
// data-cursor. Hidden on touch devices via CSS.

import React, { useEffect, useRef, useState } from "react";

export default function Cursor() {
  const dot = useRef(null);
  const ring = useRef(null);
  const [hover, setHover] = useState(null); // null | the label ("" when there is none)

  useEffect(() => {
    if (window.matchMedia("(pointer: coarse)").matches) return undefined;
    const move = (e) => {
      const at = `${e.clientX}px ${e.clientY}px`;
      dot.current.style.translate = at;
      ring.current.style.translate = at;
      const hit = e.target.closest?.("[data-cursor], a, button");
      setHover(hit ? hit.getAttribute("data-cursor") || "" : null);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  return (
    <>
      <div className="cursor-dot" ref={dot} />
      <div className={`cursor-ring${hover ? " has-label" : hover === "" ? " is-over" : ""}`} ref={ring}>
        {hover && <span className="cursor-label">{hover}</span>}
      </div>
    </>
  );
}
