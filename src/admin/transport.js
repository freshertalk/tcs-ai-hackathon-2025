// The tab's side of the shared live connection (6 Dec 2026, real-time rebuild; the server's switch "sharedWorker").
//
// openStream(url) and openMarketStream(url) return an object that behaves like an EventSource (addEventListener, onopen,
// onerror, close, readyState), so the code that used `new EventSource(url)` keeps working unchanged. Behind it:
//   · where the browser has SharedWorker (and the switch is on), the stream is held ONCE for all tabs by /live-worker.js and
//     this tab is fed through a message port; a price stream is merged with the other tabs' symbols into one;
//   · otherwise (no SharedWorker, the switch off, the worker failed, or the worker cannot reach the server from this browser:
//     a stream that failed three times without ever opening) it is a plain EventSource, exactly as before.
// A page restored from the browser's back/forward cache re-opens its streams; the worker reconnects them with the last event
// number, so nothing is lost.

import { pageBuild } from "../buildId";

const FLAG_KEY = "drishti.flags"; // the server's switches, as last read (src/admin/flags.js keeps it fresh)
// A stream that fails this many times through the worker without EVER opening means the worker cannot reach the server from
// this browser (some embedded browsers, policies and privacy modes block a shared worker's network while the page's works):
// this tab then goes back to plain EventSources, as before, instead of showing "reconnecting" for good.
const NEVER_OPENED_LIMIT = 3;
// …and when the tab's own EventSource then opens, that is proof: the worker is skipped in this browser for a day (no 3-second
// "reconnecting" on every page load), then tried again (a browser update or a changed policy may allow it).
const BLOCKED_KEY = "drishti.worker.blocked";
const BLOCKED_FOR_MS = 24 * 3600 * 1000;

let port = null;
let failed = false;
let failReason = "";
let seq = 0;
const handles = new Map(); // id → handle (for reopen / fallback)

function switchOn() {
  try {
    const f = JSON.parse(window.localStorage.getItem(FLAG_KEY) || "null");
    return !f || f.sharedWorker !== false;
  } catch (_) {
    return true;
  }
}

/** Is the shared connection in use in this tab? */
export function sharedInUse() {
  return Boolean(port) && !failed;
}

/** Can this tab use the shared worker? (Starts it the first time; false where the browser has none or the switch is off.) */
export function shareAvailable() {
  return Boolean(getPort());
}

function blockedRecently() {
  try {
    const at = Number(window.localStorage.getItem(BLOCKED_KEY) || 0);
    return at > 0 && Date.now() - at < BLOCKED_FOR_MS;
  } catch (_) {
    return false;
  }
}

function rememberBlocked() {
  try {
    if (!blockedRecently()) window.localStorage.setItem(BLOCKED_KEY, String(Date.now()));
  } catch (_) {
    /* private mode */
  }
}

function canShare() {
  return !failed && typeof window !== "undefined" && typeof window.SharedWorker === "function" && switchOn() && !blockedRecently();
}

function getPort() {
  if (port || !canShare()) return port;
  try {
    // 7 Dec 2026: one worker per build — an old worker (a tab open before a deploy, or a copy in the browser's cache) is never
    // reused by a page of a newer build, so nobody has to clear the cache by hand after an update
    const b = pageBuild();
    const w = new window.SharedWorker(`/live-worker.js?b=${encodeURIComponent(b)}`, { name: `drishti-live-${b}` });
    port = w.port;
    port.onmessage = onMessage;
    port.start();
    w.onerror = () => fail();
    window.addEventListener("pagehide", () => {
      try {
        port && port.postMessage({ t: "bye" });
      } catch (_) {
        /* gone */
      }
    });
    window.addEventListener("pageshow", (e) => {
      if (e.persisted) for (const h of handles.values()) h.reopen();
    });
  } catch (_) {
    fail();
  }
  return port;
}

function onMessage(m) {
  const msg = m.data || {};
  if (msg.t === "who") {
    if (port) port.postMessage({ t: "alive" });
    return;
  }
  if (msg.t === "lost") {
    for (const x of handles.values()) x.reopen(); // the worker had let this sleeping tab go
    return;
  }
  const h = handles.get(msg.id);
  if (!h) return;
  if (msg.t === "event") h.deliver(msg.type, msg.data, msg.lastEventId || "");
  else if (msg.t === "state") {
    if (msg.state === "unsupported") fail();
    else h.state(msg.state);
  }
}

/** The worker cannot be used: every open stream falls back to its own EventSource, and so does everything opened later. */
function fail(reason = "") {
  if (failed) return;
  failed = true;
  failReason = reason;
  try {
    // the worker lets go of this tab's streams (it would otherwise keep retrying them for nobody)
    if (port) port.postMessage({ t: "bye" });
  } catch (_) {
    /* gone */
  }
  port = null;
  for (const h of handles.values()) h.fallback();
}

function makeHandle(open, close) {
  const listeners = new Map();
  let native = null;
  let opened = false;
  let failures = 0;
  let last = "";
  let wait = 1000;
  const remember = (e) => {
    if (e && e.lastEventId) last = e.lastEventId;
  };
  const obj = {
    readyState: 0,
    onopen: null,
    onerror: null,
    onmessage: null,
    addEventListener(type, fn) {
      const first = !listeners.has(type);
      if (first) listeners.set(type, new Set());
      listeners.get(type).add(fn);
      if (native && first) native.addEventListener(type, remember);
      if (native) native.addEventListener(type, fn);
    },
    removeEventListener(type, fn) {
      const s = listeners.get(type);
      if (s) s.delete(fn);
      if (native) native.removeEventListener(type, fn);
    },
    close() {
      obj.readyState = 2;
      if (native) native.close();
      else close();
      handles.delete(obj._id);
    },
  };
  const h = {
    deliver(type, data, lastEventId) {
      // what arrives has opened (31 Dec 2026): the prices' stream never says "open", so each restart of the server counted against it
      // until the tab gave the shared connection up
      opened = true;
      failures = 0;
      const e = { type, data: typeof data === "string" ? data : JSON.stringify(data), lastEventId };
      const s = listeners.get(type);
      if (s) s.forEach((fn) => fn(e));
      if (type === "message" && obj.onmessage) obj.onmessage(e);
    },
    state(st) {
      if (st === "open") {
        opened = true;
        failures = 0;
        obj.readyState = 1;
        if (obj.onopen) obj.onopen({});
      } else if (st === "error") {
        obj.readyState = 0;
        if (obj.onerror) obj.onerror({});
        if (!opened && (failures += 1) >= NEVER_OPENED_LIMIT) fail("unreachable");
      }
    },
    reopen() {
      if (!native && obj.readyState !== 2) open();
    },
    fallback() {
      if (native || obj.readyState === 2 || typeof EventSource === "undefined") return;
      // `last`: a connection the browser gave up is replaced, and the new one asks for what was missed
      const es = new EventSource(last ? `${obj._url}${obj._url.includes("?") ? "&" : "?"}last=${encodeURIComponent(last)}` : obj._url);
      native = es;
      es.onopen = (e) => {
        wait = 1000;
        obj.readyState = 1;
        if (failReason === "unreachable") rememberBlocked();
        if (obj.onopen) obj.onopen(e);
      };
      es.onerror = (e) => {
        if (native !== es || obj.readyState === 2) return;
        obj.readyState = 0;
        if (obj.onerror) obj.onerror(e);
        // 28 Dec 2026: an HTTP error (a 502 while the server restarts) ends an EventSource for good: open another
        if (es.readyState !== 2) return;
        native = null;
        setTimeout(() => h.fallback(), wait);
        wait = Math.min(wait * 2, 15000);
      };
      for (const [type, set] of listeners) {
        es.addEventListener(type, remember);
        set.forEach((fn) => es.addEventListener(type, fn));
      }
    },
  };
  return { obj, h };
}

/** This tab's own EventSource, opened again when the browser gives it up (28 Dec 2026). */
function plain(url) {
  if (typeof EventSource === "undefined") return null;
  const { obj, h } = makeHandle(
    () => {},
    () => {}
  );
  obj._url = url;
  h.fallback();
  return obj;
}

/**
 * An EventSource-like stream, shared by all tabs when possible.
 * @param types   the event names the page listens for (the worker forwards only those)
 * @param sticky  event names whose latest value a tab that joins later should get at once (a hello, a status, the live book)
 */
export function openStream(url, { types = ["message"], sticky = [] } = {}) {
  const p = getPort();
  if (!p) return plain(url);
  const id = (seq += 1);
  const { obj, h } = makeHandle(
    () => port && port.postMessage({ t: "open", id, url, types, sticky }),
    () => port && port.postMessage({ t: "close", id })
  );
  obj._id = id;
  obj._url = url;
  handles.set(id, h);
  p.postMessage({ t: "open", id, url, types, sticky });
  return obj;
}

/** The price stream (`/api/admin/market/stream?symbols=…&focus=…&scan=1`): merged with every other tab's symbols in the worker. */
export function openMarketStream(url) {
  const p = getPort();
  if (!p) return plain(url);
  const u = new URL(url, window.location.origin);
  const symbols = String(u.searchParams.get("symbols") || "").split(",").filter(Boolean);
  const want = { symbols, focus: u.searchParams.get("focus") || "", scan: u.searchParams.get("scan") === "1" };
  if (!symbols.length && !want.scan) want.events = true; // the connection for the named events alone (a price alert)
  const id = (seq += 1);
  const { obj, h } = makeHandle(
    () => port && port.postMessage({ t: "market", id, want }),
    () => port && port.postMessage({ t: "market", id, want: null })
  );
  obj._id = id;
  obj._url = url;
  handles.set(id, h);
  p.postMessage({ t: "market", id, want });
  return obj;
}

/** Keep the server's switches where this module can read them at the next start (called by the flags reader). */
export function rememberFlags(on) {
  try {
    window.localStorage.setItem(FLAG_KEY, JSON.stringify(on || {}));
  } catch (_) {
    /* private mode: the default (on) is used */
  }
}

/** For tests. */
export function __resetTransport() {
  port = null;
  failed = false;
  failReason = "";
  seq = 0;
  handles.clear();
}
