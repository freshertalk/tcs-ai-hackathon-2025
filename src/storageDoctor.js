// The browser's saved data looks after itself (7 Dec 2026, the owner: DrishtiAI must work perfectly "even though user will not
// clear browser cache manually"). The site's files and the API's answers are never kept stale (fingerprinted names, no-store,
// Clear-Site-Data after a deploy, FreshBuild); what remains in a browser is the app's own small saved state in localStorage —
// remembered tabs, ranges, chart drawings, folds. Two safeguards, both limited to the app's own keys:
//
//   healStorage()  on every start: a saved value that should be JSON but cannot be read (half-written, from an old version)
//                  is removed, so no page trips over it.
//   crashHeal()    a page that crashes twice within two minutes in the same tab: the app's saved state on this browser is
//                  reset once (theme and density kept) and the page reloads — what clearing the browser's data by hand would
//                  have done. Settings saved on the server (Customize, preferences) come back by themselves.
//   retireStrayWorkers()  after the page has loaded: a service worker or Cache Storage the site never made is removed, so no
//                  stray copy can serve old files.
//
// Nothing here touches the sign-in (a cookie), the server, or any other site's data. Nothing is sent anywhere.

export const OWN_KEY = /^(vpt\.|drishti\.|dkb-|tai\.)/;
// kept through a reset: how the page looks, and the guards' own bookkeeping
const KEEP = new Set(["vpt.desk.theme", "vpt.density", "drishti.storage.healedAt"]);
const CRASH_KEY = "drishti.boot.crashes"; // sessionStorage: this tab's recent crashes
const HEALED_KEY = "drishti.boot.healed"; // sessionStorage: a reset already happened in this tab
const WINDOW_MS = 2 * 60 * 1000;

const local = () => {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch (_) {
    return null; // storage switched off (some private modes)
  }
};
const session = () => {
  try {
    return typeof window !== "undefined" && window.sessionStorage ? window.sessionStorage : null;
  } catch (_) {
    return null;
  }
};
const keysOf = (store) => {
  const out = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k) out.push(k);
    }
  } catch (_) {
    /* unreadable: nothing to do */
  }
  return out;
};

/** Removes the app's saved values that look like JSON but cannot be read. @returns the keys removed */
export function healStorage(store = local()) {
  if (!store) return [];
  const removed = [];
  for (const k of keysOf(store)) {
    if (!OWN_KEY.test(k)) continue;
    let v = null;
    try {
      v = store.getItem(k);
    } catch (_) {
      continue;
    }
    if (typeof v !== "string") continue;
    const t = v.trim();
    if (!(t.startsWith("{") || t.startsWith("[") || t.startsWith('"'))) continue; // plain words and numbers are fine as they are
    try {
      JSON.parse(t);
    } catch (_) {
      try {
        store.removeItem(k);
        removed.push(k);
      } catch (__) {
        /* read-only storage */
      }
    }
  }
  return removed;
}

/** Resets the app's own saved state on this browser (keeps the look). @returns how many values were removed */
export function resetOwnStorage(store = local()) {
  if (!store) return 0;
  let n = 0;
  for (const k of keysOf(store)) {
    if (!OWN_KEY.test(k) || KEEP.has(k)) continue;
    try {
      store.removeItem(k);
      n += 1;
    } catch (_) {
      /* read-only storage */
    }
  }
  try {
    store.setItem("drishti.storage.healedAt", String(Date.now()));
  } catch (_) {
    /* fine */
  }
  return n;
}

/**
 * Notes a crash of a page (not a failed download: that has its own retry). On the second crash within two minutes in this tab,
 * resets the app's saved state once and returns true: the caller reloads the page. Never more than once per tab.
 */
export function crashHeal({ now = Date.now(), store = local(), tab = session() } = {}) {
  if (!tab) return false;
  let list = [];
  try {
    list = JSON.parse(tab.getItem(CRASH_KEY) || "[]");
    if (!Array.isArray(list)) list = [];
  } catch (_) {
    list = [];
  }
  list = list.filter((t) => typeof t === "number" && now - t < WINDOW_MS);
  list.push(now);
  try {
    tab.setItem(CRASH_KEY, JSON.stringify(list.slice(-5)));
  } catch (_) {
    return false;
  }
  if (list.length < 2) return false;
  try {
    if (tab.getItem(HEALED_KEY)) return false;
    tab.setItem(HEALED_KEY, String(now));
  } catch (_) {
    return false;
  }
  const n = resetOwnStorage(store);
  // eslint-disable-next-line no-console
  console.warn(`[DrishtiAI] a page crashed twice: this browser's saved app state was reset (${n} value(s)); reloading once.`);
  return true;
}

/**
 * The site has never registered a service worker or used Cache Storage (no such code in its history). Should a browser still hold
 * either for this address (an old copy of a page, a browser extension's test, a template from before git), it could keep serving
 * stale files that no header can reach. This retires them: every service worker registered for this origin is unregistered and
 * every Cache Storage entry is deleted. Cheap when there is nothing (two empty lists). Nothing else is touched.
 * @returns {Promise<{workers: number, caches: number}>}
 */
export async function retireStrayWorkers(nav = typeof navigator !== "undefined" ? navigator : null, cacheStore = typeof caches !== "undefined" ? caches : null) {
  const out = { workers: 0, caches: 0 };
  try {
    if (nav && nav.serviceWorker && typeof nav.serviceWorker.getRegistrations === "function") {
      const regs = await nav.serviceWorker.getRegistrations();
      for (const r of regs || []) {
        try {
          if (await r.unregister()) out.workers += 1;
        } catch (_) {
          /* one that will not go: the next start tries again */
        }
      }
    }
  } catch (_) {
    /* service workers switched off (some private modes) */
  }
  try {
    if (cacheStore && typeof cacheStore.keys === "function") {
      for (const k of (await cacheStore.keys()) || []) {
        try {
          if (await cacheStore.delete(k)) out.caches += 1;
        } catch (_) {
          /* fine */
        }
      }
    }
  } catch (_) {
    /* Cache Storage unavailable (http, private modes) */
  }
  if (out.workers || out.caches) {
    // eslint-disable-next-line no-console
    console.warn(`[DrishtiAI] removed ${out.workers} stray service worker(s) and ${out.caches} stored cache(s) that could have served old pages.`);
  }
  return out;
}
