// src/components/site/ScrollTop.jsx
// A back-to-top button that only exists when it is wanted.
//
// Rules:
//   • never while scrolling DOWN — the reader is going somewhere
//   • appears the moment they scroll UP, which is when they want to go back
//   • fades away on its own once they stop and start reading again
//   • never at the very top of the page

import React, { useCallback, useEffect, useRef, useState } from "react";
import { glideTo } from "../../softScroll";

const SHOW_AFTER = 420; // px from top before it can appear at all
const UP_THRESHOLD = 8; // px of upward travel that counts as intent
const IDLE_HIDE = 2200; // ms of stillness before it dissolves

export default function ScrollTop() {
  const [visible, setVisible] = useState(false);
  const [part, setPart] = useState(0); // how far down the page, 0 to 1: the ring around the arrow
  const lastY = useRef(0);
  const idle = useRef(null);
  const up = useRef(0); // the way up since the last move down: a soft scroll goes up a few pixels a frame

  useEffect(() => {
    lastY.current = window.scrollY;

    const armIdleTimer = () => {
      clearTimeout(idle.current);
      idle.current = setTimeout(() => setVisible(false), IDLE_HIDE);
    };

    const onScroll = () => {
      const y = window.scrollY;
      const delta = lastY.current - y; // positive = scrolling up
      lastY.current = y;
      up.current = delta > 0 ? up.current + delta : 0;

      if (y < SHOW_AFTER) {
        setVisible(false);
        clearTimeout(idle.current);
        return;
      }

      if (up.current > UP_THRESHOLD) {
        const whole = document.documentElement.scrollHeight - window.innerHeight;
        setPart(whole > 0 ? Math.min(1, y / whole) : 0);
        setVisible(true);
        armIdleTimer();
      } else if (delta < 0) {
        // heading down — get out of the way immediately
        setVisible(false);
        clearTimeout(idle.current);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      clearTimeout(idle.current);
    };
  }, []);

  const toTop = useCallback(() => {
    glideTo(0);
    setVisible(false);
  }, []);

  if (!visible) return null;
  return (
    <button className="totop" onClick={toTop} aria-label="Back to top">
      <svg className="totop__ring" viewBox="0 0 44 44" aria-hidden="true">
        <circle cx="22" cy="22" r="20" pathLength="100" strokeDasharray="100" strokeDashoffset={(100 - part * 100).toFixed(1)} />
      </svg>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 13V3M8 3L3.5 7.5M8 3l4.5 4.5"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}
