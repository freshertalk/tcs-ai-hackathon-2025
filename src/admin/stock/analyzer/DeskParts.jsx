// The Desk on a phone, in six parts (30 Dec 2026, the owner: "make UI more compact, align to intraday trading").
//
// One under the other the Desk was ten screens long on a phone: the chart was two screens down, the levels four. Now the stock, its price
// and its call stay at the top and the rest is one press away. A part is mounted the first time it is opened and stays; while it is
// hidden its readings wait (ux/partGate.js). On a wider screen nothing of this exists: the children are returned as they are.
import React, { createContext, useCallback, useContext, useMemo, useRef } from "react";
import { PagePart, usePageTab } from "../../ux/PageKit";
import { PHONE, useMedia } from "../terminal/useMedia";

export const DESK_PARTS = [
  { id: "plan", label: "Plan" },
  { id: "chart", label: "Chart" },
  { id: "levels", label: "Levels" },
  { id: "news", label: "News" },
  { id: "more", label: "Details" },
  { id: "market", label: "Market" },
];
const IDS = DESK_PARTS.map((p) => p.id);
const Ctx = createContext({ phone: false, part: "plan", show: () => {} });
export const useDeskParts = () => useContext(Ctx);

export function DeskPartsProvider({ children }) {
  const phone = useMedia(PHONE);
  const [part, setPart] = usePageTab("desk", IDS);
  /** Opens a part; when the page has been scrolled past the row of parts, the part's beginning comes into view. */
  const show = useCallback(
    (id) => {
      setPart(id);
      if (typeof document === "undefined") return;
      setTimeout(() => {
        const at = document.querySelector(".dkp-top");
        if (at && at.scrollIntoView && at.getBoundingClientRect().top < 60) at.scrollIntoView({ block: "start" });
      }, 0);
    },
    [setPart]
  );
  const value = useMemo(() => ({ phone, part, show }), [phone, part, show]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The row of parts, under the stock's head. */
export function DeskPartsBar() {
  const { phone, part, show } = useDeskParts();
  if (!phone) return null;
  return (
    <>
      <span className="dkp-top" aria-hidden="true" />
      <nav className="wk-tabs dkp-bar" role="tablist" aria-label="Parts of the Desk">
        {DESK_PARTS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => show(p.id)}>
            {p.label}
          </button>
        ))}
      </nav>
    </>
  );
}

export function DeskPart({ id, children }) {
  const { phone, part } = useDeskParts();
  const seen = useRef(false);
  if (part === id) seen.current = true;
  if (!phone) return children;
  return (
    <PagePart id={id} tab={part} className="dkp">
      {seen.current ? children : null}
    </PagePart>
  );
}
