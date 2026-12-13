// A section of /vdesk that can be folded away (2 Dec 2026, the owner: "make all sections in /vdesk page collapsable … by default
// open/expanded and visible, but if user wants they can collapse/hide any section"). A slim bar above the section says what it is
// and hides or shows it; the choice is kept on this device and follows into every tab of the browser at once. A folded section
// stays mounted, so its data keeps arriving and it is up to date the moment it is opened again. A section with nothing to show
// (a card for another role) leaves no bar. The page's jump row still lists a folded section and opens it when pressed.

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import "./fold.css";

const KEY = "vpt.home.fold";
const EVENT = "vpt-home-fold";

const readClosed = () => {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch (_) {
    return {};
  }
};

/**
 * Is this section folded, and a way to change it (kept across visits, in step across tabs).
 * `startClosed` (13 Dec 2026, the compact /vdesk): a section that is folded until the person opens it. Only a choice that
 * differs from the section's own start is saved, so an untouched section follows the page's design.
 */
export function useFold(id, startClosed = false) {
  const read = () => {
    const v = readClosed()[id];
    return v === undefined ? Boolean(startClosed) : Boolean(v);
  };
  const [closed, setClosed] = useState(read);
  useEffect(() => {
    const sync = () => setClosed(read());
    window.addEventListener("storage", sync);
    window.addEventListener(EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(EVENT, sync);
    };
  }, [id, startClosed]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = useCallback(
    (next) => {
      const all = readClosed();
      if (Boolean(next) === Boolean(startClosed)) delete all[id];
      else all[id] = Boolean(next);
      try {
        window.localStorage.setItem(KEY, JSON.stringify(all));
      } catch (_) {
        /* private mode: the choice lasts for this visit */
      }
      setClosed(next);
      window.dispatchEvent(new Event(EVENT));
    },
    [id, startClosed]
  );
  return [closed, set];
}

/**
 * @param id     the section's key in the saved choices
 * @param title  its name on the bar (and in the page's jump row, unless `jump` says another)
 * @param jump   the jump row's name; "" keeps this section out of it
 * @param note   one short line the bar shows only while folded (what is inside)
 * @param startClosed  folded until the person opens it (their choice is then kept, as for every section)
 */
export default function Fold({ id, title, jump = title, note = "", className = "", startClosed = false, children }) {
  const [closed, setClosed] = useFold(id, startClosed);
  const uid = useId();
  const body = useRef(null);
  const [empty, setEmpty] = useState(false);
  // a section that draws nothing (another role's card, a block that is off) gets no bar
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return undefined;
    const look = () => setEmpty(el.childElementCount === 0);
    look();
    if (typeof MutationObserver === "undefined") return undefined;
    const mo = new MutationObserver(look);
    mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, []);
  return (
    <div className={`hm-fold${closed ? " is-closed" : ""}${className ? ` ${className}` : ""}`} hidden={empty} {...(jump ? { "data-jump": jump } : {})} data-fold={id}>
      {/* open: a thin "Hide" row, since the section already carries its own heading; folded: the name and what is inside */}
      <button type="button" className="hm-fold__bar" aria-expanded={!closed} aria-controls={uid} aria-label={`${title}: ${closed ? "show this section" : "hide this section"}`} onClick={() => setClosed(!closed)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {closed ? (
          <>
            <span className="hm-fold__t">{title}</span>
            {note ? <span className="hm-fold__n">{note}</span> : null}
            <span className="hm-fold__a">Show</span>
          </>
        ) : (
          <span className="hm-fold__a hm-fold__a--open">Hide</span>
        )}
      </button>
      <div id={uid} ref={body} className="hm-fold__body" hidden={closed}>
        {children}
      </div>
    </div>
  );
}
