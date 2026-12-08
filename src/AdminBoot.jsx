// The private area's first screen while its script downloads, and what shows if it cannot (6 Dec 2026, "speed v1").
//
// Before: /vdesk showed nothing at all until about 3 MB of script had arrived, and on a phone or tablet on a slow line
// a timed-out download left that blank page for good. Now the page's own HTML (scripts/prerender.js writes this markup
// into admin.html) shows the DrishtiAI name and "Loading…" at once; React keeps the same screen while the app's script
// arrives; after 12 s it adds that the connection is slow; and if the download fails even after its retries (or the app
// fails while starting), it says so with a "Try again" — never a blank page.
//
// Kept small and free of the private area's stylesheets: it is part of the public site's first script.
import React from "react";
import { isChunkError } from "./lazyPage";
import { crashHeal } from "./storageDoctor";

// Zerodha Kite's two themes (src/admin/stock/analyzer/analyzer.css): every text 4.5:1 or better on its background.
export const BOOT_CSS = `
.vd-boot{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;
  background:#111111;color:#bbbbbb;font:14px/1.5 "Open Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;z-index:1}
.vd-boot[data-desk="light"]{background:#ffffff;color:#444444}
@media (prefers-color-scheme: light){.vd-boot:not([data-desk]){background:#ffffff;color:#444444}}
.vd-boot__box{max-width:420px;width:100%;text-align:center}
.vd-boot__logo{width:56px;height:56px;display:block;margin:0 auto 12px}
.vd-boot__name{margin:0;font-size:18px;font-weight:600;letter-spacing:.2px}
.vd-boot__line{margin:8px 0 0;display:inline-flex;align-items:center;gap:8px}
.vd-boot__spin{width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;
  animation:vd-boot-spin .8s linear infinite;flex:none}
.vd-boot__slow{margin:14px 0 0;font-size:13px;color:#8f8f8f;opacity:0;animation:vd-boot-show .3s ease 12s forwards}
.vd-boot[data-desk="light"] .vd-boot__slow{color:#6b6b6b}
@media (prefers-color-scheme: light){.vd-boot:not([data-desk]) .vd-boot__slow{color:#6b6b6b}}
.vd-boot__err{margin:12px 0 0;font-size:14px}
.vd-boot__small{margin:10px 0 0;font-size:12px;color:#8f8f8f;overflow-wrap:anywhere}
.vd-boot[data-desk="light"] .vd-boot__small{color:#6b6b6b}
.vd-boot__btn{margin-top:16px;min-height:40px;padding:8px 20px;border:0;border-radius:6px;font:inherit;font-weight:600;cursor:pointer;
  background:#4f8cf0;color:#121212}
.vd-boot[data-desk="light"] .vd-boot__btn{background:#0059c1;color:#ffffff}
.vd-boot__btn:focus-visible{outline:2px solid #dc6a45;outline-offset:2px}
@keyframes vd-boot-spin{to{transform:rotate(360deg)}}
@keyframes vd-boot-show{to{opacity:1}}
@media (prefers-reduced-motion: reduce){.vd-boot__spin{animation:none;border-right-color:currentColor;opacity:.6}}
`
  .replace(/\n\s*/g, "")
  .trim();

const NAME = "DrishtiAI"; // as src/admin/brand.js writes it (not imported: that file belongs to the private area's script)
const SLOW = "Still loading — the connection looks slow. The page opens by itself when it arrives.";

/** The loading screen as plain HTML, for the page's own file (scripts/prerender.js): shown before any script runs. */
export function bootHtml() {
  return (
    `<style id="vd-boot-css">${BOOT_CSS}</style>` +
    `<div class="vd-boot" role="status" aria-live="polite"><div class="vd-boot__box">` +
    `<img class="vd-boot__logo" src="/drishti-logo.svg?v=3" alt="" width="56" height="56" />` +
    `<p class="vd-boot__name">${NAME}</p>` +
    `<p class="vd-boot__line"><i class="vd-boot__spin" aria-hidden="true"></i>Loading…</p>` +
    `<p class="vd-boot__slow">${SLOW}</p>` +
    `</div></div>`
  );
}

/** The person's theme from their last visit (the private area keeps it here), else the device's. */
function savedTheme() {
  try {
    const t = window.localStorage.getItem("vpt.desk.theme");
    return t === "light" || t === "dark" ? t : undefined;
  } catch (_) {
    return undefined;
  }
}

/** The same loading screen, drawn by React while the private area's script arrives — or the error screen. */
export function AdminBoot({ error = null }) {
  const desk = savedTheme();
  const chunk = isChunkError(error);
  return (
    <div className="vd-boot" data-desk={desk} role={error ? "alert" : "status"} aria-live="polite">
      {/* the page's own copy of these rules may be missing (the development server): the screen carries them too */}
      <style>{BOOT_CSS}</style>
      <div className="vd-boot__box">
        <img className="vd-boot__logo" src="/drishti-logo.svg?v=3" alt="" width="56" height="56" />
        <p className="vd-boot__name">{NAME}</p>
        {error ? (
          <>
            <p className="vd-boot__err">
              {chunk
                ? "The app could not finish downloading. The connection is slow or was interrupted."
                : "Something went wrong and the page stopped."}
            </p>
            <p className="vd-boot__small">
              Nothing was changed and no order was sent.{" "}
              {chunk ? "Try again when the signal is better; what has already arrived is kept." : String(error.message || error)}
            </p>
            <button type="button" className="vd-boot__btn" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <p className="vd-boot__line">
              <i className="vd-boot__spin" aria-hidden="true" />
              Loading…
            </p>
            <p className="vd-boot__slow">{SLOW}</p>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Catches what no page caught: the private area's script failing to arrive, or anything it throws that would otherwise
 * leave a blank page (React drops the whole page on an uncaught error).
 */
export class BootBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error("[vdesk] the private area could not start:", error, info && info.componentStack);
    // 7 Dec 2026: crashing twice within two minutes resets this browser's saved app state once and reloads
    // (src/storageDoctor.js) — what clearing the browser's data by hand would have done
    if (!isChunkError(error) && crashHeal()) window.location.reload();
  }

  render() {
    if (this.state.error) return <AdminBoot error={this.state.error} />;
    return this.props.children;
  }
}
