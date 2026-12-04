// Page and tab opens (phase 4, 4 December 2026): one tiny note to this server each time a private page or a tab is opened,
// so the owner can see which parts are actually used before anything is merged or hidden. A count only: the page's first
// two levels and the tab's name. No stock, no id, no time of day; sent to this site's own server and nowhere else.
import { useEffect } from "react";

const ROLES = new Set(["admin", "superadmin"]); // the server counts these (members are not asked)
let role = "";
let lastKey = "";
let lastAt = 0;

/** Who is signed in (set by AdminApp): only admins and superadmins send counts. */
export function setUsageRole(r) {
  role = r || "";
}

/** Count one open; never throws, never waits, never retries. The same page and tab twice within 2 s counts once. */
export function countOpen(page, tab = "") {
  if (!ROLES.has(role) || typeof fetch !== "function") return;
  const key = `${page}#${tab}`;
  const now = Date.now();
  if (key === lastKey && now - lastAt < 2000) return;
  lastKey = key;
  lastAt = now;
  try {
    fetch("/api/admin/usage/open", {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-Requested-With": "vpt" },
      body: JSON.stringify({ page: String(page || "").slice(0, 120), tab: String(tab || "").slice(0, 60) }),
    }).catch(() => {});
  } catch (_) {
    /* a count is never worth an error */
  }
}

/** Counts each private page as it opens (the path only: the search part, a stock or an id is dropped on the server). */
export function usePageOpens(pathname, signedInRole) {
  useEffect(() => {
    setUsageRole(signedInRole);
  }, [signedInRole]);
  useEffect(() => {
    if (signedInRole) countOpen(pathname);
  }, [pathname, signedInRole]);
}
