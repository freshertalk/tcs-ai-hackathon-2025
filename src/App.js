// src/App.js
import React, { Suspense, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import { isAdminPath } from "./admin/paths";
import { lazyPage } from "./lazyPage";
import { AdminBoot, BootBoundary } from "./AdminBoot";
import { loadPublicSite, publicSite } from "./loadPublicSite";

import "./styles/site.css";
// the page as redrawn on 4 Dec 2026: one layer over site.css, every rule under `.v2` (see Home.jsx)
import "./styles/redesign.css";

// The private area is its own bundle: visitors to the public site never
// download it. (6 Dec 2026) A failed download is tried again by itself; see src/lazyPage.js.
const AdminApp = lazyPage(() => import("./admin/AdminApp"), { name: "AdminApp" });

/**
 * An address under /api belongs to the server program. If this page is what came back for
 * one, the web server in front handed out the site's files instead of passing the request
 * on — which is exactly how "Login with Google" used to end up on the home page. Say so.
 */
function ServerAddress() {
  const box = { maxWidth: 560, margin: "18vh auto 0", padding: "0 20px", font: "16px/1.6 system-ui, sans-serif", color: "#1d2733" };
  return (
    <main style={box}>
      <h1 style={{ fontSize: 22, margin: "0 0 10px" }}>This address belongs to the site’s server</h1>
      <p>
        Addresses under <code>/api</code> are answered by the server program, not by a page. You are seeing this
        because the request did not reach it, so signing in cannot work at the moment.
      </p>
      <p style={{ fontSize: 14, color: "#5b6877" }}>
        For the owner, on the server: <code>stock-deploy --doctor</code> shows whether the app is running and whether
        nginx passes <code>/api</code> to it.
      </p>
      <p>
        <a href="/">Home</a>
      </p>
    </main>
  );
}

export default function App() {
  const { pathname } = useLocation();

  if (pathname.startsWith("/api/")) return <ServerAddress />;

  // /vdesk/* is a different application: none of the public
  // site's motion, preloader or analytics runs there.
  if (isAdminPath(pathname)) {
    // (6 Dec 2026) the DrishtiAI loading screen while its script arrives (it was a blank page), and an error screen with
    // "Try again" if it cannot arrive or fails while running — never a blank page
    return (
      <BootBoundary>
        <Suspense fallback={<AdminBoot />}>
          <AdminApp />
        </Suspense>
      </BootBoundary>
    );
  }
  return <PublicGate />;
}

/**
 * The public site, once its script is here (27 Dec 2026: it is its own script, see src/PublicSite.jsx). src/index.js waits
 * for it before the first draw on a public address, so this shows it at once; arriving from the private area, it is fetched
 * here and the page appears when it lands.
 */
function PublicGate() {
  const [Site, setSite] = useState(() => publicSite());
  useEffect(() => {
    if (Site) return undefined;
    let on = true;
    loadPublicSite()
      .then((S) => on && setSite(() => S))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [Site]);
  return Site ? <Site /> : null;
}
