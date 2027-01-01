// The "i" beside a control: what it is, why it is there, what ON and OFF do, and when to use it (controls/about.js). It opens under the
// mouse, and by a press or Enter for a finger or the keyboard; Escape, a press elsewhere or scrolling closes it.

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./controls.css";

// The words are read on their own, after the switches are on the page, and once for all the buttons.
let words = null;
let reading = null;
const readWords = () => {
  if (!reading) {
    reading = import("./about").then(
      (m) => (words = m.ABOUT),
      () => (reading = null) // no connection just now: read again at the next press
    );
  }
  return reading;
};

const WIDTH = 340;
const GAP = 8;

export default function InfoButton({ id, label }) {
  const [about, setAbout] = useState(words ? words[id] : null);
  const [open, setOpen] = useState(""); // "" | "hover" | "press"
  const [at, setAt] = useState(null);
  const btn = useRef(null);
  const box = useRef(null);
  const later = useRef(0);
  const tip = useId();
  const close = useCallback(() => {
    clearTimeout(later.current);
    setOpen("");
  }, []);
  useEffect(() => () => clearTimeout(later.current), []);
  useEffect(() => {
    if (about) return undefined;
    let here = true;
    readWords().then(() => here && words && setAbout(words[id]));
    return () => {
      here = false;
    };
  }, [about, id, open]);

  // beside the button and wholly on the screen: below it, or above when there is no room
  useLayoutEffect(() => {
    if (!open || !btn.current || !box.current) return setAt(null);
    const b = btn.current.getBoundingClientRect();
    const h = box.current.offsetHeight;
    const w = box.current.offsetWidth;
    const left = Math.max(GAP, Math.min(b.left + b.width / 2 - w / 2, window.innerWidth - w - GAP));
    const below = b.bottom + GAP;
    const top = below + h <= window.innerHeight - GAP ? below : Math.max(GAP, b.top - h - GAP);
    return setAt({ left, top });
  }, [open, about]);

  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => e.key === "Escape" && close();
    const away = (e) => !(btn.current && btn.current.contains(e.target)) && !(box.current && box.current.contains(e.target)) && close();
    const scroll = (e) => !(box.current && e.target instanceof Node && box.current.contains(e.target)) && close();
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [open, close]);

  const mouse = (fn) => (e) => e.pointerType === "mouse" && fn();
  const enter = mouse(() => {
    clearTimeout(later.current);
    setOpen((o) => o || "hover");
  });
  const leave = mouse(() => {
    clearTimeout(later.current);
    later.current = setTimeout(() => setOpen((o) => (o === "hover" ? "" : o)), 160); // time to move onto the text
  });
  const rows = about && [["Why it is here", about.why], ...(about.lines || [["When ON", about.on], ["When OFF", about.off]]), ["How to use it", about.use]];
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="ctl-i"
        aria-label={`About ${label}`}
        aria-expanded={Boolean(open)}
        aria-describedby={open ? tip : undefined}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={() => setOpen((o) => (o === "press" ? "" : "press"))}
      >
        i
      </button>
      {open && about &&
        createPortal(
          <div ref={box} id={tip} role="tooltip" className="ctl-about" style={{ maxWidth: WIDTH, ...(at || { left: 0, top: 0, visibility: "hidden" }) }} onPointerEnter={enter} onPointerLeave={leave}>
            <h4>{label}</h4>
            <p>{about.what}</p>
            <dl>
              {rows.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>,
          btn.current.closest(".adm") || document.body
        )}
    </>
  );
}
