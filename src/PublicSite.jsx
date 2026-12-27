// The public site: preloader, cursor, smooth scroll, one page.
//
// 27 Dec 2026: this is its own script (it was part of the first one). The private area never ran any of it, but every
// /vdesk page still downloaded it — the motion library and the whole public page, about 70 KB compressed (157 → 88 KB). Now the first
// script holds only what both share, and src/loadPublicSite.js fetches this one for the public page alone. The public site's
// stylesheets stay where they were (src/App.js), so the page looks the same from the first paint.
import React, { useEffect, useLayoutEffect, useState } from "react";
import { Routes, Route, useLocation, Navigate } from "react-router-dom";

import Preloader from "./components/site/Preloader";
import Cursor from "./components/site/Cursor";

import Home from "./pages/Home";
import { loadAnalytics } from "./analytics/loadAnalytics";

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

    const top = () => window.scrollTo(0, 0);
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

/** The public site: preloader, cursor, smooth scroll, one page. */
export default function PublicSite() {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadAnalytics();
  }, []);

  useEffect(() => {
    if (loading) {
      window.scrollTo(0, 0);
      document.body.classList.add("is-locked");
    } else {
      document.body.classList.remove("is-locked");
    }
  }, [loading]);

  return (
    <>
      <div className="grain" aria-hidden="true" />
      <Cursor />
      <ScrollTop />

      {loading && (
        <Preloader
          onDone={() => setLoading(false)}
          word="विनय कुमार तिवारी"
          sub="Engineer &amp; Author"
        />
      )}

      <Routes>
        <Route path="/" element={<Home />} />
        {/* /technical and /writings are retired — everything is on / now */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
