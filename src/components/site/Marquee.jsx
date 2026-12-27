// src/components/site/Marquee.jsx
// Infinite ticker. It runs as one CSS animation (28 Dec 2026), so it costs the page nothing while you scroll.

import React from "react";
import { useAway } from "../ui/motion";

function Marquee({ items = [] }) {
  const away = useAway();
  const row = (key) => (
    <span className="marquee__item" key={key}>
      {items.map((it, i) => (
        <React.Fragment key={`${key}-${i}`}>
          <span className={it.hl ? "hl" : ""}>{it.text ?? it}</span>
          <span className="sep">✦</span>
        </React.Fragment>
      ))}
    </span>
  );

  // two halves that read the same: the track moves by one half and starts again
  return (
    <div className="marquee" ref={away} aria-hidden="true">
      <div className="marquee__track">
        {row("a")}
        {row("b")}
        {row("c")}
        {row("d")}
      </div>
    </div>
  );
}

export default React.memo(Marquee);
