// Pages that load on demand, made sturdy for slow and broken connections (6 Dec 2026, "speed v1").
//
// The private area (/vdesk) used to arrive as one script of nearly 3 MB. On a phone or tablet on a slow line it could
// take longer than the browser waits for a script (two minutes), and the page stayed blank. Now each big page is its
// own script, loaded when it is opened (and fetched quietly in the background once the first screen is up), and:
//   - a download that fails is tried again by itself, twice, after 1.5 s and 4 s;
//   - a page that still cannot load can be tried again (the error screen's "Try again"): the next mount retries;
//   - a page left open across a deploy, whose old script no longer exists on the server, reloads itself once to the
//     new version instead of failing (at most once in two minutes, so a dead connection cannot loop).
// A page already fetched in the background is drawn at once, without a loading line.
import React, { lazy, useState } from "react";

const RELOAD_KEY = "drishti.chunk.reload";
const RELOAD_GAP_MS = 2 * 60 * 1000;

/** True for webpack's "a script or stylesheet for this page could not be downloaded". */
export function isChunkError(err) {
  if (!err) return false;
  return err.name === "ChunkLoadError" || /Loading (?:CSS )?chunk [\w-]+ failed/i.test(String(err.message || ""));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run `factory` (an import()), trying again after each wait when the download fails. Other errors are not retried. */
export async function withRetry(factory, waits = [1500, 4000]) {
  for (let i = 0; ; i += 1) {
    try {
      return await factory();
    } catch (err) {
      if (!isChunkError(err) || i >= waits.length) throw err;
      await sleep(waits[i]);
    }
  }
}

/**
 * After every retry failed: reload the page once — a page open across a deploy asks for scripts the new build no longer
 * has, and a reload brings the new ones. True when a reload was started; false when one already ran in the last two
 * minutes (then the error screen shows instead).
 */
export function reloadOnce(now = Date.now()) {
  if (typeof window === "undefined" || !window.location || typeof window.location.reload !== "function") return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    if (last && now - last < RELOAD_GAP_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch (_) {
    return false; // no session storage: never risk a reload loop
  }
  window.location.reload();
  return true;
}

// Pages whose download failed and whose error is on screen: "Try again" gives each a fresh attempt.
const FAILED = new Set();
/** Called by an error screen's "Try again": the pages whose download failed will download afresh when drawn again. */
export function retryFailedPages() {
  FAILED.forEach((markFresh) => markFresh());
  FAILED.clear();
}

/**
 * A page component loaded on demand. Use like React.lazy, inside <Suspense>:
 *     const TradeAI = lazyPage(() => import("./tradeai/TradeAI"));
 * TradeAI.preload() fetches it ahead of time (a promise that never rejects).
 * Options: waits (the retry waits), reload (false: never reload the page on failure).
 */
export function lazyPage(factory, opts = {}) {
  let mod = null; // the loaded module, once it has arrived
  let pending = null;
  const load = () => {
    if (!pending) {
      pending = withRetry(factory, opts.waits).then(
        (m) => {
          mod = m;
          return m;
        },
        (err) => {
          pending = null;
          // a page open across a deploy: reload to the new version (the promise then never settles; the page goes)
          if (opts.reload !== false && isChunkError(err) && reloadOnce()) return new Promise(() => {});
          throw err;
        }
      );
    }
    return pending;
  };
  // A failed download resolves to a component that throws the error where it is drawn, so the error reaches the page's
  // error screen. A fresh attempt is made only when that screen's "Try again" asks for one (retryFailedPages): React
  // draws a failed part again by itself, and that must not start a new download each time.
  let fresh = false;
  const markFresh = () => {
    fresh = true;
  };
  const makeLazy = () =>
    lazy(() =>
      load().catch((err) => ({
        default: function LoadFailed() {
          FAILED.add(markFresh);
          throw err;
        },
      }))
    );
  let Lazy = makeLazy();
  function Page(props) {
    // chosen once per mount: drawn at once when already loaded; after "Try again", a fresh attempt (React keeps a failed
    // lazy component failed for good, so a new one is made)
    const [Shown] = useState(() => {
      if (mod) return mod.default;
      if (fresh) {
        fresh = false;
        Lazy = makeLazy();
      }
      return Lazy;
    });
    return React.createElement(Shown, props);
  }
  Page.preload = () => load().catch(() => null);
  Page.displayName = `LazyPage(${opts.name || "page"})`;
  return Page;
}

/**
 * Fetch pages in the background, one after another, once the browser is idle — so opening one later is instant. Skipped
 * when the visitor asked to save data or the line is very slow (2G): then each page loads only when opened.
 * Returns a function that stops the queue.
 */
export function preloadQuietly(preloaders, { startAfterMs = 2500, gapMs = 400 } = {}) {
  if (typeof window === "undefined") return () => {};
  const conn = typeof navigator !== "undefined" ? navigator.connection || navigator.mozConnection || navigator.webkitConnection : null;
  if (conn && (conn.saveData || /(^|-)2g$/.test(String(conn.effectiveType || "")))) return () => {};
  let stopped = false;
  let timer = null;
  const idle = (fn) => (typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 200));
  const next = (i) => {
    if (stopped || i >= preloaders.length) return;
    idle(() => {
      if (stopped) return;
      Promise.resolve()
        .then(() => preloaders[i]())
        .catch(() => null)
        .then(() => {
          timer = setTimeout(() => next(i + 1), gapMs);
        });
    });
  };
  timer = setTimeout(() => next(0), startAfterMs);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
