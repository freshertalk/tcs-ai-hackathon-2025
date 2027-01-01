"use strict";
// server/shield.js — what every request meets before any route (5 Dec 2026, the owner: "protect vinaytiwari.org from all
// kind of cyber attack, DDoS attack, multiple server hit to crash website, CR/LF and other related issues").
//
// It sits behind nginx (deploy/stock-deploy.sh --nginx prints nginx's half: flood limits per address, slow-connection
// timeouts, the same CR/LF and method rules, the public pages' security headers). This half guards the app itself, so it
// holds even if nginx is bypassed or misconfigured:
//
//   • the address: control characters (CR, LF, NUL…), raw or %-encoded, are refused (header splitting, log forging,
//     response splitting); "..", backslashes and malformed %-codes too (path tricks); an over-long address is refused
//   • the method: only the ones the site uses (no TRACE, TRACK, CONNECT…)
//   • the host name: only the site's own (ALLOWED_HOSTS, else PUBLIC_ORIGIN's host and its www twin) or this machine —
//     a forged Host header cannot steer links or redirects
//   • overload: when the event loop falls behind (a flood that got through), visitors who are not signed in get a quick
//     503 "try again in a few seconds" instead of piling up until the process runs out of memory; past the hard limit,
//     everyone but the health check does. The signed-in owner keeps working first.
//   • one address cannot hold more than a few dozen requests open at once (slow-request floods)
//   • the HTTP server's own timeouts and header limits (hardenServer), so half-sent requests cannot hold sockets
//
// Nothing here is slow: each check is a few string tests or a counter, and the answer to an excess is immediate.

const { monitorEventLoopDelay } = require("perf_hooks");

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
// control characters in the address, as they arrive (raw) or %-encoded: CR (%0d), LF (%0a), NUL (%00) and the rest
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_RAW = /[\u0000-\u001f\u007f]/;
const CONTROL_ENCODED = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
// shield v2 (28 Dec 2026): the same characters encoded twice (%250d%250a: harmless here, but whatever decodes the address
// a second time would meet a line break), and Unicode's own line breaks (NEL, LS, PS), which some log readers and
// scripts treat as a new line
const CONTROL_TWICE = /%25(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
const UNICODE_BREAKS = /%c2%85|%e2%80%a[89]|[\u0085\u2028\u2029]/i;
const MAX_URL = 16384;

/**
 * The public site's Content-Security-Policy: scripts only from this site (and Google's analytics loader, which the owner
 * switches on from the admin panel), styles from here and Google Fonts, no plugins, no framing, no foreign forms or <base>.
 * The same text is written into nginx's rules by deploy/stock-deploy.sh (a test keeps the two equal).
 */
const PUBLIC_CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "media-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

/** Headers every public page carries (the private area and the API have their own, stricter set in app.js). */
const PUBLIC_HEADERS = {
  "Content-Security-Policy": PUBLIC_CSP,
  "X-Frame-Options": "DENY",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Origin-Agent-Cluster": "?1",
};

/**
 * The private area's pages (shield v2, 28 Dec 2026). Until now they only refused framing; a script that got onto a page
 * (through a news item, an AI answer, a file name) could have run. Now: scripts only from this site's own files, nothing
 * inline, nothing fetched from or sent to another site, forms only to this site. Styles may be inline (React sets them)
 * and from Google Fonts; pictures from anywhere over HTTPS (Google account photos, news thumbnails); documents are shown
 * from the page's own memory (blob:).
 */
const PRIVATE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "media-src 'self' blob: data:",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * The API's answers are data, never pages: if a browser is ever made to show one as a page (a stored file, an error text),
 * nothing in it runs, loads or submits.
 */
const API_CSP = ["default-src 'none'", "img-src 'self' data:", "style-src 'unsafe-inline'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"].join("; ");

/**
 * The key a visitor's limits are counted under (28 Dec 2026). An IPv4 address is one visitor. An IPv6 visitor owns a
 * whole /64 (billions of addresses), so counting each address alone let one machine dodge every limit: its first four
 * groups are the key.
 */
function addressKey(/** @type {string | undefined} */ ip) {
  const a = String(ip || "?").toLowerCase();
  if (!a.includes(":") || a.startsWith("::ffff:")) return a;
  let [head, tail = ""] = a.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = a.includes("::") ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Host names that are this machine or its local network (health checks, the deploy doctor, development). */
function isLocalName(/** @type {string} */ h) {
  if (["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0", ""].includes(h)) return true;
  if (h.endsWith(".localhost") || h.endsWith(".local")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** The host names the site answers to: ALLOWED_HOSTS (comma-separated), else PUBLIC_ORIGIN's host and its www twin. */
function allowedHostsFrom(/** @type {Partial<Record<string, string>>} */ env = {}) {
  const list = String(env.ALLOWED_HOSTS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length && env.PUBLIC_ORIGIN) {
    try {
      const h = new URL(String(env.PUBLIC_ORIGIN)).hostname.toLowerCase();
      list.push(h, h.startsWith("www.") ? h.slice(4) : `www.${h}`);
    } catch (_) {
      /* not an address: no host rule */
    }
  }
  return list;
}

/** The host name of a request, lower-case, without its port; "" when it is not a plain name or address. */
function hostOf(/** @type {Req2} */ req) {
  const raw = String((req.headers && req.headers.host) || "").trim().toLowerCase();
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9.-]*)(:\d{1,5})?$/.test(raw)) return null; // anything else in a Host header is a forgery
  return raw.startsWith("[") ? raw.slice(0, raw.indexOf("]") + 1) : raw.replace(/:\d+$/, "");
}

/**
 * Checks one request's address, method and host. Returns null when it may pass, else [status, reason].
 * Exported on its own so it can be tested without a server.
 */
function inspect(/** @type {Req2} */ req, /** @type {{ allowedHosts?: string[] }} */ { allowedHosts = [] } = {}) {
  const method = String(req.method || "").toUpperCase();
  if (!METHODS.has(method)) return [405, "method"];
  const url = String(req.url || "");
  if (url.length > MAX_URL) return [414, "too_long"];
  if (CONTROL_RAW.test(url) || CONTROL_ENCODED.test(url) || CONTROL_TWICE.test(url) || UNICODE_BREAKS.test(url)) return [400, "control_characters"];
  const q = url.indexOf("?");
  const rawPath = q === -1 ? url : url.slice(0, q);
  let path;
  try {
    path = decodeURIComponent(rawPath);
  } catch (_) {
    return [400, "malformed"];
  }
  // a path trick is answered as "not found": it names nothing here, and says nothing about what is
  if (path.includes("\\") || /(^|\/)\.\.(\/|$)/.test(path) || /%2e%2e|%252e/i.test(rawPath)) return [404, "path"];
  if (allowedHosts.length) {
    const h = hostOf(req);
    if (h === null) return [400, "host"];
    if (!isLocalName(h) && !allowedHosts.includes(h)) return [421, "host"];
  } else if (hostOf(req) === null) {
    return [400, "host"];
  }
  return null;
}

/** @type {Record<string, string>} */ const MESSAGES = {
  method: "This method is not allowed.",
  too_long: "The address is too long.",
  control_characters: "The address contains characters that are not allowed.",
  malformed: "The address is malformed.",
  path: "Not found.",
  host: "This site does not answer to that name.",
  busy: "The site is very busy right now. Please try again in a few seconds.",
  too_many_open: "Too many requests at once from your connection. Please wait a moment.",
};

/**
 * A refusal: short, never cached, JSON for the API and plain text elsewhere — and the connection is not kept.
 * @param {Req2} req
 * @param {Response2} res
 * @param {number} status
 * @param {string} reason
 * @param {number} [retryAfter]
 */
function refuse(req, res, status, reason, retryAfter) {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (retryAfter) res.setHeader("Retry-After", String(retryAfter));
  if (status === 405) res.setHeader("Allow", [...METHODS].join(", "));
  if (status >= 400 && status !== 429 && status !== 503) res.setHeader("Connection", "close");
  const api = String(req.url || "").startsWith("/api/");
  if (api) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: reason === "path" ? "not_found" : reason, message: MESSAGES[reason] || "Request refused." }));
  } else {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(`${MESSAGES[reason] || "Request refused."}\n`);
  }
}

/**
 * The guard as Express middleware, plus its state for the health page and tests.
 *  opts.env       — ALLOWED_HOSTS, PUBLIC_ORIGIN, SHIELD_LAG_MS, SHIELD_HARD_LAG_MS, SHIELD_MAX_INFLIGHT, SHIELD_PER_ADDRESS
 *  opts.who(req)  — the signed-in person or null (signed-in people are shed last)
 *  opts.lag()     — test hook: the event loop's delay in ms (default: measured)
 */
function createShield(/** @type {Opts} */ opts = {}) {
  /** @type {Partial<NonNullable<typeof opts.env>>} */ const env = opts.env || {};
  const num = /** @param {string | undefined} v @param {number} d */ (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const allowedHosts = allowedHostsFrom(env);
  const lagLimit = num(env.SHIELD_LAG_MS, 400); // visitors who are not signed in wait when the loop is this far behind…
  const hardLag = num(env.SHIELD_HARD_LAG_MS, 2500); // …and everyone but the health check past this
  const maxInflight = num(env.SHIELD_MAX_INFLIGHT, 800); // requests being worked on at once (live streams not counted)
  const perAddress = num(env.SHIELD_PER_ADDRESS, 48); // open requests from one address that is not signed in
  const who = typeof opts.who === "function" ? opts.who : () => null;

  // the event loop's delay, averaged over each second; two slow seconds in a row count as overload (one is a hiccup)
  let measured = 0;
  let slowRuns = 0;
  /** @type {ReturnType<typeof monitorEventLoopDelay> | null} */ let hist = null;
  /** @type {NodeJS.Timeout | null} */ let timer = null;
  if (typeof opts.lag !== "function") {
    try {
      hist = monitorEventLoopDelay({ resolution: 20 });
      hist.enable();
      timer = setInterval(() => {
        const h = /** @type {NonNullable<typeof hist>} */ (hist);
        measured = Number.isFinite(h.mean) ? h.mean / 1e6 : 0;
        slowRuns = measured > lagLimit ? slowRuns + 1 : 0;
        h.reset();
      }, 1000);
      if (timer.unref) timer.unref();
    } catch (_) {
      hist = null; // a runtime without the monitor: overload shedding falls back to the in-flight count only
    }
  }
  const lagNow = () => (typeof opts.lag === "function" ? Number(/** @type {() => number} */ (opts.lag)()) || 0 : measured);
  const overloaded = () => (typeof opts.lag === "function" ? lagNow() > lagLimit : slowRuns >= 2);

  let inflight = 0;
  /** @type {Map<string, number>} */ const open = new Map(); // address → open requests (visitors who are not signed in)
  const stats = { refused: 0, shed: 0, since: Date.now() };

  // the health check always answers, so pm2's watchdog and the deploy doctor never mistake overload for a crash
  const essential = (/** @type {string} */ path) => path === "/api/live" || path === "/api/auth/status";
  // by path, never by a header: anyone can send "Accept: text/event-stream" and would skip the limit (28 Dec 2026, finding R9)
  const longLived = (/** @type {Req2} */ req) => /\/stream$/.test(req.path || "") || req.path === "/api/admin/live";

  // 1 Jan 2027: a signed-in person's order, stop, cancel or exit is never turned away for load. Past the hard limit everyone was, the
  // owner's own press on Exit included, in the very moment the server was slow. Without a sign-in such an address is like any other.
  const orderPath = (/** @type {Req2} */ req, /** @type {string} */ path) => req.method !== "GET" && req.method !== "HEAD" && /^\/api\/admin\/(trading|chattrade)\//.test(path);

  function middleware(/** @type {Req2} */ req, /** @type {Response2} */ res, /** @type {Function} */ next) {
    const bad = inspect(req, { allowedHosts });
    if (bad) {
      stats.refused += 1;
      return refuse(req, res, /** @type {number} */ (bad[0]), /** @type {string} */ (bad[1]));
    }
    const path = req.path || String(req.url || "").split("?")[0];
    if (essential(path) || longLived(req)) return next();

    const full = lagNow() > hardLag || inflight >= maxInflight;
    let user = null;
    if (!full || orderPath(req, path)) {
      try {
        user = who(req);
      } catch (_) {
        user = null;
      }
    }
    if (full && !user) {
      stats.shed += 1;
      return refuse(req, res, 503, "busy", 5);
    }
    if (!user && overloaded()) {
      stats.shed += 1;
      return refuse(req, res, 503, "busy", 5);
    }
    const key = user ? null : addressKey(req.ip || (req.socket && req.socket.remoteAddress));
    if (key) {
      const n = open.get(key) || 0;
      if (n >= perAddress) {
        stats.refused += 1;
        return refuse(req, res, 429, "too_many_open", 2);
      }
      open.set(key, n + 1);
    }
    inflight += 1;
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      inflight -= 1;
      if (key) {
        const n = (open.get(key) || 1) - 1;
        if (n <= 0) open.delete(key);
        else open.set(key, n);
      }
    };
    res.once("finish", end);
    res.once("close", end);
    next();
  }

  return {
    middleware,
    allowedHosts,
    status: () => ({ inflight, lagMs: Math.round(lagNow()), overloaded: overloaded(), openAddresses: open.size, ...stats }),
    stop() {
      if (timer) clearInterval(timer);
      if (hist) hist.disable();
      timer = null;
    },
  };
}

/**
 * The HTTP server's own limits: a request's headers must arrive within 20 s and the whole request within 2 minutes (a
 * tradebook upload on a slow phone fits; a "slowloris" that drips one byte at a time does not), idle kept-alive sockets
 * close after 5 s, at most 100 headers, and a malformed request (bad CR/LF framing, smuggling attempts) is answered 400
 * and closed without a stack trace in the log. Live streams are not affected: these limits end once a request is in.
 */
function hardenServer(/** @type {Server} */ server, /** @type {ServerLimits} */ opts = {}) {
  if (!server) return server;
  const set = (/** @type {string} */ k, /** @type {number} */ v) => {
    try {
      /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (server))[k] = v;
    } catch (_) {
      /* an older runtime without this setting */
    }
  };
  set("headersTimeout", opts.headersTimeout || 20000);
  set("requestTimeout", opts.requestTimeout || 120000);
  set("keepAliveTimeout", opts.keepAliveTimeout || 5000);
  set("maxHeadersCount", opts.maxHeadersCount || 100);
  if (opts.maxRequestsPerSocket !== undefined) set("maxRequestsPerSocket", opts.maxRequestsPerSocket);
  if (opts.maxConnections) set("maxConnections", opts.maxConnections);
  server.on("clientError", (err, socket) => {
    if (!socket || socket.destroyed) return;
    const e = /** @type {NodeJS.ErrnoException} */ (err);
    const timeout = e && (e.code === "ERR_HTTP_REQUEST_TIMEOUT" || e.code === "ERR_HTTP_HEADERS_TIMEOUT");
    const tooBig = e && e.code === "HPE_HEADER_OVERFLOW";
    const line = timeout ? "408 Request Timeout" : tooBig ? "431 Request Header Fields Too Large" : "400 Bad Request";
    try {
      if (socket.writable && !socket.writableEnded) socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      else socket.destroy();
    } catch (_) {
      socket.destroy();
    }
  });
  return server;
}

module.exports = { createShield, hardenServer, inspect, addressKey, allowedHostsFrom, PUBLIC_CSP, PRIVATE_CSP, API_CSP, PUBLIC_HEADERS, METHODS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./types/http").Req} Req2 */
/** @typedef {import("express").Response} Response2 */
/** @typedef {import("node:http").Server} Server */
/** @typedef {{ method: string, url: string, path?: string, headers: { host: string, accept?: string }, socket?: { remoteAddress: string }, on?: Function, once?: Function }} Req */
/** @typedef {{ email: string, name: string, picture: string, role: string, owner: boolean }} Who */
/** @typedef {{ env?: Partial<Record<string, string>>, who?: (req: Req2) => Who | null, lag?: () => number }} Opts */
/** @typedef {{ headersTimeout?: number, requestTimeout?: number, keepAliveTimeout?: number, maxHeadersCount?: number, maxRequestsPerSocket?: number, maxConnections?: number }} ServerLimits */
