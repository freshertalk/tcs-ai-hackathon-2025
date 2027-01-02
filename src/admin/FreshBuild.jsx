// Always the newest version on screen (28 Nov 2026, the owner: "protected from cache refresh issues: the browser cache cleared
// automatically, the correct values visible every time"). The private pages and every answer of the API are never cached
// (no-store, server/app.js), and the server tells the browser to clear its cached files the first time a page opens after a
// deploy. This covers a page that stays OPEN across a deploy: it asks the server which build is live every few minutes and
// whenever the tab comes back into view; when the build has changed it reloads — at once if the tab is out of sight or the
// moment it comes back, and while you are looking at it only when you press Reload, so nothing you are doing is interrupted.
import React, { useEffect, useState } from "react";
import { api } from "./api";
import { snack } from "./ux/snack";

const EVERY_MS = 3 * 60000;

/** Watches for a new build of the site. On a copy that is not the live server it is the band on every page that says so (server/clone/standby.js). */
export default function FreshBuild({ reload = () => window.location.reload() }) {
  const [standby, setStandby] = useState("");
  useEffect(() => {
    let first = null;
    let stale = false;
    let stopped = false;
    const check = async () => {
      if (stopped) return;
      let build = "";
      try {
        const r = (await api("/api/admin/build")) || {};
        build = String(r.build || "");
        if (!stopped) setStandby(r.standby || "");
      } catch (_) {
        return; // offline or signed out: tried again later
      }
      if (!build) return;
      if (first === null) {
        first = build;
        return;
      }
      if (build === first || stale) return;
      stale = true;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return; // reloads when it comes back
      snack("A new version of DrishtiAI is ready. Reload to see it.", { tone: "info", key: "new-build", ms: 0, actions: [{ label: "Reload", primary: true, onClick: reload }] });
    };
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      if (stale) reload();
      else check();
    };
    check();
    const id = setInterval(check, EVERY_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [reload]);
  return standby ? (
    <p className="adm-alert adm-alert--info" role="status">
      <b>Standby: this copy is not live.</b> {standby} Automatic stops are not placed from here.
    </p>
  ) : null;
}
