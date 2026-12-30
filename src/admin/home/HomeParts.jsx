// /vdesk's home in parts, one press apart (30 Dec 2026, the owner: "make UI more compact, align to intraday trading in best way").
//
// The home was one page of five screens on a computer and seven on a phone, with a row of twelve jumps over it. It opens on Today: the
// session, your money, your open positions, the indices and what is in play. Ideas, the account and its review, the market's charts, the
// ways in and the settings each have a tab. A part is mounted the first time it is opened (so the page asks the server for nothing it does
// not show), stays mounted, and its readings wait while it is hidden (ux/partGate.js).

import React, { useLayoutEffect, useRef } from "react";
import { PagePart } from "../ux/PageKit";

/** The row of tabs, in the page's own dress (home-soft.css .pj); it stays on screen, and the open tab is always in view. */
export function HomeTabs({ tabs, tab, onTab }) {
  const row = useRef(null);
  useLayoutEffect(() => {
    const nav = row.current;
    const on = nav && nav.querySelector('[aria-selected="true"]');
    if (!on || nav.scrollWidth <= nav.clientWidth) return;
    const [a, b] = [nav.getBoundingClientRect(), on.getBoundingClientRect()];
    nav.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [tab]);
  const pick = (id) => {
    onTab(id);
    // pressed from further down the page: the part begins under the row, not in its middle
    const nav = row.current;
    if (nav && typeof window !== "undefined" && nav.offsetTop && window.scrollY > nav.offsetTop) window.scrollTo({ top: nav.offsetTop });
  };
  const onKey = (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === tab);
    const next = tabs[(i + step + tabs.length) % tabs.length].id;
    pick(next);
    const el = e.currentTarget.querySelector(`[data-tab="${next}"]`);
    if (el) el.focus();
  };
  return (
    <nav ref={row} className="pj hm-tabs" role="tablist" aria-label="The sections of this page" onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" data-tab={t.id} className={t.id === tab ? "is-on" : ""} aria-selected={t.id === tab} tabIndex={t.id === tab ? 0 : -1} onClick={() => pick(t.id)} data-tip={t.tip}>
          {t.label}
        </button>
      ))}
    </nav>
  );
}

/** One part. `hm-main` is the page's column of cards: each part is one. */
export function HomePart({ id, tab, className = "", children }) {
  const seen = useRef(false);
  if (tab === id) seen.current = true;
  return (
    <PagePart id={id} tab={tab} className={`hm-main ${className}`.trim()}>
      {seen.current ? children : null}
    </PagePart>
  );
}
