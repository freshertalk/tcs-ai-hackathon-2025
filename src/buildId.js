// Which build of the site this page is running (7 Dec 2026, "never clear the cache by hand"). Read from the fingerprinted name
// of the page's main script (main.<hash>.js), which changes whenever the code changes. Used to give anything with a fixed
// address — the live connection's shared worker — a new address per build, so an old copy can never be reused from the
// browser's cache or from a tab that was open before a deploy. "dev" on the development server (no fingerprint).

let cached = null;

/** The current build's fingerprint, e.g. "3f9c2a1b", or "dev". */
export function pageBuild(doc = typeof document !== "undefined" ? document : null) {
  if (cached !== null && doc === (typeof document !== "undefined" ? document : null)) return cached;
  let out = "dev";
  try {
    const scripts = doc ? Array.from(doc.querySelectorAll("script[src]")) : [];
    for (const s of scripts) {
      const m = /\/static\/js\/main\.([0-9a-f]{6,})\.js(?:$|\?)/i.exec(s.getAttribute("src") || "");
      if (m) {
        out = m[1].toLowerCase();
        break;
      }
    }
  } catch (_) {
    out = "dev";
  }
  if (doc === (typeof document !== "undefined" ? document : null)) cached = out;
  return out;
}

/** Forget the remembered fingerprint (tests). */
export function resetPageBuild() {
  cached = null;
}
