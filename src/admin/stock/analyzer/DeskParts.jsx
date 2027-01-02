// The Desk on a phone, in six parts (30 Dec 2026, the owner: "make UI more compact, align to intraday trading").
//
// One under the other the Desk was ten screens long on a phone: the day's figures were two screens down, the levels four. Now the stock, its price
// and its call stay at the top and the rest is one press away. A part is mounted the first time it is opened and stays; while it is
// hidden its readings wait (ux/partGate.js).
//
// On a wider screen the call, the plan, the day's figures and the levels are always there; what stood under them, four screens long, is
// four parts behind one row: the verdict with the day, the AI, the technicals, and the two slower horizons. 1 Jan 2027: the news stands
// with the plan, and the market, the radar and the followed stocks are on the Now page.
import React, { createContext, useCallback, useContext, useDeferredValue, useMemo, useRef } from "react";
import { PagePart, usePageTab } from "../../ux/PageKit";
import { PHONE, useMedia } from "../terminal/useMedia";

const DESK_PARTS = [
  { id: "plan", label: "Plan" },
  { id: "data", label: "Intraday" },
  { id: "levels", label: "Levels" },
  { id: "ai", label: "AI" },
  { id: "long", label: "Swing" },
  { id: "more", label: "Details" },
];
const LOW_PARTS = [
  { id: "levels", label: "Verdict" },
  { id: "ai", label: "AI" },
  { id: "more", label: "Technicals" },
  { id: "long", label: "Swing & long term" },
];
const IDS = DESK_PARTS.map((p) => p.id);
const LOW_IDS = LOW_PARTS.map((p) => p.id);
const Ctx = createContext({ phone: false, part: "levels", show: () => {} });
export const useDeskParts = () => useContext(Ctx);

export function DeskPartsProvider({ children }) {
  const phone = useMedia(PHONE);
  const [part, setPart] = usePageTab(phone ? "desk" : "desk-low", phone ? IDS : LOW_IDS);
  /** Opens a part; when its beginning is out of sight (or, on a wide screen, only just in sight), it comes into view. */
  const show = useCallback(
    (id) => {
      setPart(id);
      if (typeof document === "undefined") return;
      setTimeout(() => {
        const at = document.querySelector(".dkp-top");
        if (!at || !at.scrollIntoView) return;
        const y = at.getBoundingClientRect().top;
        if (y < 60 || (!phone && y > window.innerHeight * 0.55)) at.scrollIntoView({ block: "start" });
      }, 0);
    },
    [setPart, phone]
  );
  const value = useMemo(() => ({ phone, part, show }), [phone, part, show]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The row of parts: under the stock's head on a phone, under the day's figures (`low`) on a wider screen. */
export function DeskPartsBar({ low = false }) {
  const { phone, part, show } = useDeskParts();
  if (phone === low) return null;
  return (
    <>
      <span className="dkp-top" aria-hidden="true" />
      <nav className={`wk-tabs dkp-bar ${low ? "dkp-bar--low" : ""}`.trim()} role="tablist" aria-label="Parts of the Desk">
        {(low ? LOW_PARTS : DESK_PARTS).map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => show(p.id)}>
            {p.label}
          </button>
        ))}
      </nav>
    </>
  );
}

export function DeskPart({ id, children }) {
  const { phone, part: chosen } = useDeskParts();
  const part = useDeferredValue(chosen); // the tab lights first (ux/PageKit.jsx PagePart)
  const seen = useRef(false);
  if (part === id) seen.current = true;
  if (!phone && !LOW_IDS.includes(id)) return children;
  return (
    <PagePart id={id} tab={part} className={phone ? "dkp" : `dkl dkl--${id}`}>
      {seen.current ? children : null}
    </PagePart>
  );
}
