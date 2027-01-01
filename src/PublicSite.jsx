// The public site: one page.
//
// 27 Dec 2026: this is its own script (it was part of the first one). The private area never ran any of it, but every
// /vdesk page still downloaded it — the motion library and the whole public page, about 70 KB compressed (157 → 88 KB). Now the first
// script holds only what both share, and src/loadPublicSite.js fetches this one for the public page alone. The public site's
// stylesheets stay where they were (src/App.js), so the page looks the same from the first paint.
import React, { useEffect, useLayoutEffect } from "react";
import { Routes, Route, useLocation, Navigate } from "react-router-dom";

import Home from "./pages/Home";
import { loadAnalytics } from "./analytics/loadAnalytics";
import { softScroll } from "./softScroll";

/**
 * Every route change lands at the top of the new page.
 *
 * Two things fight us here, so both are handled:
 *   1. the browser's own scroll restoration on history navigation,
 *   2. late layout shifts as fonts and images settle.
 */
function ScrollTop() {
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    if ("scrollRestoration" in window.history) {
      window.history.scrollRestoration = "manual";
    }

    // 28 Dec 2026: an address that names a section (…/#contact) opens at that section, not at the top
    const named = String(window.location.hash || "").slice(1);
    const top = () => {
      const el = /^[\w-]+$/.test(named) ? document.getElementById(named) : null;
      if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 62));
      else window.scrollTo(0, 0);
    };
    top();

    const r1 = requestAnimationFrame(() => {
      top();
      // second frame: after the newly mounted page has laid out
      requestAnimationFrame(top);
    });
    const t = setTimeout(top, 120);

    return () => {
      cancelAnimationFrame(r1);
      clearTimeout(t);
    };
  }, [pathname]);

  return null;
}

/** The public site: one page. (28 Dec 2026: no loading screen in front of it any more; the page itself is the first thing seen.) */
export default function PublicSite() {
  useEffect(() => {
    loadAnalytics();
  }, []);
  // a turn of the wheel glides to rest (1 Jan 2027); not for a visitor who asks for less motion
  useEffect(() => softScroll({ tau: 420, on: () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches }), []);

  return (
    <>
      <ScrollTop />
      <Routes>
        <Route path="/" element={<Home />} />
        {/* /technical and /writings are retired — everything is on / now */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
