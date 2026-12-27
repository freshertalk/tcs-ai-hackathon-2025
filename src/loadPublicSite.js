// The public site's script, fetched on its own (27 Dec 2026).
// (Not named publicSite.js: on Windows that is the same file name as PublicSite.jsx to the bundler, which then loads this file.)
//
// The first script used to carry the whole public page and its motion library, so every /vdesk page downloaded them and
// never ran them. Now src/PublicSite.jsx is a script of its own: src/index.js asks for it before the first draw on a
// public address (the page already on screen stays until it lands), and the private area never asks.
import { withRetry } from "./lazyPage";

let Site = null;
let pending = null;

/** The public site's component when its script has arrived, else null. */
export const publicSite = () => Site;

/** For the build's page writer (scripts/prerender.js), which loads the module itself. */
export function setPublicSite(component) {
  Site = component || null;
}

/** Fetch the public site's script once; a failed download is tried again (src/lazyPage.js), and a later call tries afresh. */
export function loadPublicSite() {
  if (Site) return Promise.resolve(Site);
  if (!pending) {
    pending = withRetry(() => import(/* webpackChunkName: "public-site" */ "./PublicSite.jsx"))
      .then((m) => {
        Site = m.default;
        return Site;
      })
      .catch((err) => {
        pending = null;
        throw err;
      });
  }
  return pending;
}
