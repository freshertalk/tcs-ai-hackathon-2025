"use strict";
// Reading the sources: news sites' RSS, Google News searches, YouTube channels, Reddit communities,
// NSE's own announcement feed, and posts of X accounts through X's official API.
//
// Every source is read the way its owner publishes it for reading: RSS and Atom feeds (made for
// exactly this) with an honest name in the User-Agent, and X through its API with the owner's own
// Bearer Token. Nothing here logs in to a site with a username and password or poses as a browser:
// platforms forbid automated logins, and they would put the owner's accounts at risk. Only the
// headline, a short excerpt, the time and the link are kept — the full article stays on its site.

const UA = "DrishtiAI-feeds/1.0 (private market dashboard; reads public RSS)";
const { Robots } = require("./robots");
const X_API = "https://api.x.com/2";
const MAX_TEXT = 600;

/** @type {Record<string, string>} */ const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", rupee: "₹" };
function decode(/** @type {string} */ s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] !== undefined ? ENT[n.toLowerCase()] : m));
}
/** Text without tags or extra space (the decode runs twice: feeds often escape their HTML). */
function plain(/** @type {string} */ s, /** @type {number} */ max = MAX_TEXT) {
  const t = decode(decode(s))
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
const tag = (/** @type {string} */ block, /** @type {string} */ name) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i").exec(block);
  return m ? m[1] : "";
};
const attr = (/** @type {string} */ block, /** @type {string} */ name, /** @type {string} */ a) => {
  const m = new RegExp(`<${name}\\b[^>]*\\b${a}=["']([^"']+)["'][^>]*\\/?>`, "i").exec(block);
  return m ? m[1] : "";
};
/** A feed's date. Several publishers write one that JavaScript does not read: "01 Jan, 2027 +0530" (SEBI), "… 10:00:00 IST", or no zone at all. */
const isoOf = (/** @type {string} */ s) => {
  let d = plain(String(s || ""), 80).replace(/\bIST\b/i, "+0530");
  const bare = /^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ ,-]+(\d{4})(?:[ ,]+(\d{1,2}:\d{2}(?::\d{2})?))?\s*([+-]\d{4})?$/.exec(d);
  if (bare) d = `${bare[1]} ${bare[2]} ${bare[3]} ${bare[4] || "00:00"} ${bare[5] || "+0530"}`;
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(d)) d = `${d.replace(" ", "T")}+05:30`;
  const t = Date.parse(d);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** RSS 2.0 items and Atom entries (YouTube, Reddit, many news sites), newest first. */
function parseFeed(/** @type {string} */ xml) {
  const s = String(xml || "");
  /** @type {Shape[]} */ const out = [];
  const blocks = s.match(/<item\b[\s\S]*?<\/item>/gi) || s.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks.slice(0, 60)) {
    const title = plain(tag(b, "title"), 300);
    let link = plain(tag(b, "link"), 1000);
    if (!/^https?:\/\//i.test(link)) link = attr(b, "link", "href");
    const guid = plain(tag(b, "guid") || tag(b, "id"), 500);
    const at = isoOf(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated") || tag(b, "dc:date"));
    const text = plain(tag(b, "description") || tag(b, "summary") || tag(b, "media:description") || tag(b, "content:encoded") || tag(b, "content"));
    const author = plain(tag(b, "dc:creator") || tag(tag(b, "author"), "name") || tag(b, "author") || tag(b, "source"), 120);
    if (!title && !text) continue;
    out.push({ key: guid || link || title, title: title || text.slice(0, 140), link: /^https?:\/\//i.test(link) ? link : "", at, text: text && text !== title ? text : "", author });
  }
  return out.sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => (b.at || "").localeCompare(a.at || ""));
}

/* ------------------------------------------------------------------------------- source kinds */
/** @type {Record<string, { name: string, hint: string }>} */ const KINDS = {
  rss: { name: "News site (RSS)", hint: "The site's RSS feed address (https://…)" },
  site: { name: "News site (finds its feed)", hint: "The site's own address (https://…): the feed it names is read" },
  google: { name: "Google News search", hint: "Words to search, e.g. Nifty Sensex stock market" },
  youtube: { name: "YouTube channel", hint: "The channel's address, its @name or its id (UC…)" },
  reddit: { name: "Reddit community", hint: "The community's name, e.g. IndianStreetBets" },
  x: { name: "X account", hint: "The handle, e.g. NSEIndia (needs your X API Bearer Token)" },
};

/** The source's own value, checked and tidied: throws a plain-English error when it cannot be used. */
function cleanValue(/** @type {string} */ type, /** @type {string} */ raw) {
  const v = String(raw || "").trim();
  if (!KINDS[type]) throw Object.assign(new Error("Unknown kind of source."), { status: 400 });
  if (type === "rss" || type === "site") {
    let u;
    try {
      u = new URL(v);
    } catch (_) {
      throw Object.assign(new Error("Give the feed's full https address."), { status: 400 });
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") throw Object.assign(new Error("Only web addresses can be read."), { status: 400 });
    return u.toString();
  }
  if (type === "google") {
    if (v.length < 2 || v.length > 120) throw Object.assign(new Error("Search words: 2 to 120 characters."), { status: 400 });
    return v.replace(/\s+/g, " ");
  }
  if (type === "youtube") {
    const m = /(UC[A-Za-z0-9_-]{22})/.exec(v) || /^(?:https?:\/\/(?:www\.|m\.)?youtube\.com\/)?(@[A-Za-z0-9_.-]{3,30})\/?$/.exec(v);
    if (!m) throw Object.assign(new Error("Give the channel's address with its id (it starts with UC), e.g. youtube.com/channel/UC…"), { status: 400 });
    return m[1];
  }
  if (type === "reddit") {
    const m = /^(?:https?:\/\/(?:www\.)?reddit\.com)?\/?(?:r\/)?([A-Za-z0-9_]{2,40})\/?$/.exec(v);
    if (!m) throw Object.assign(new Error("Give the community's name, e.g. IndianStreetBets."), { status: 400 });
    return m[1];
  }
  const m = /^(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com\/)?@?([A-Za-z0-9_]{1,15})\/?$/.exec(v);
  if (!m) throw Object.assign(new Error("Give the X handle, e.g. NSEIndia."), { status: 400 });
  return m[1];
}

/** The address a feed is read from. */
function feedUrl(/** @type {string} */ type, /** @type {string} */ value, /** @type {string} */ lang = "") {
  if (type === "rss") return value;
  if (type === "google") return `https://news.google.com/rss/search?q=${encodeURIComponent(`${value} when:1d`)}&${lang === "hi" ? "hl=hi&gl=IN&ceid=IN:hi" : "hl=en-IN&gl=IN&ceid=IN:en"}`;
  if (type === "youtube" && !value.startsWith("@")) return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(value)}`;
  if (type === "reddit") return `https://www.reddit.com/r/${encodeURIComponent(value)}/new/.rss`;
  return null;
}

/**
 * Is this address one of the server's own or a private network's (loopback, private ranges, link-local and cloud metadata,
 * IPv6 unique-local)? A feed address typed in the settings must never make the server read itself or its network (SSRF).
 */
function privateAddress(/** @type {string} */ ip) {
  let a = String(ip || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (a === "::1" || a === "::" || a.startsWith("fe80:") || a.startsWith("fc") || a.startsWith("fd")) return true;
  // 28 Dec 2026: an IPv4 address written inside an IPv6 one arrives in hex (::ffff:7f00:1 is 127.0.0.1) and slipped past
  // the check below; so did the other ways of wrapping one (64:ff9b::, 2002:). They are unwrapped, or refused outright.
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    a = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  } else if (a.startsWith("2002:") || a.startsWith("64:ff9b:") || a.startsWith("ff") || a.startsWith("2001:db8:")) return true;
  const v4 = a.startsWith("::ffff:") ? a.slice(7) : a.startsWith("64:ff9b::") ? a.slice(9) : a;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v4);
  if (!m) return false;
  const [x, y] = [Number(m[1]), Number(m[2])];
  return x === 0 || x === 10 || x === 127 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127);
}
async function assertPublic(/** @type {string} */ url) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) throw new Error("That address is on the server's own network.");
  const { lookup } = require("node:dns").promises;
  const found = await lookup(host, { all: true });
  if (!found.length || found.some((r) => privateAddress(r.address))) throw new Error("That address is on the server's own network.");
}

/** A feed's text, at most 4 MB (28 Dec 2026): a source that sends an endless answer is cut off, not held in memory. */
const MAX_FEED_BYTES = 4 * 1024 * 1024;
async function bodyText(/** @type {Res} */ res) {
  const declared = Number(res.headers && typeof res.headers.get === "function" ? res.headers.get("content-length") : 0);
  if (declared > MAX_FEED_BYTES) throw new Error("The feed is too large.");
  if (!res.body || typeof res.body.getReader !== "function") return res.text();
  const reader = res.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FEED_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error("The feed is too large.");
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts).toString("utf8");
}

async function getText(/** @type {(url: string, opts?: { headers: Record<string, string>, redirect?: RequestInit["redirect"], signal: AbortSignal }) => Promise<Res>} */ fetchImpl, /** @type {string} */ url, /** @type {Record<string, string>} */ headers = {}) {
  // real network reads check every hop: the address and each redirect must be public (tests hand a fake fetch and skip this)
  const real = fetchImpl === globalThis.fetch;
  let target = url;
  /** @type {Res | undefined} */ let res;
  for (let hop = 0; ; hop += 1) {
    if (real) await assertPublic(target);
    res = await fetchImpl(target, { headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*", ...headers }, redirect: real ? "manual" : "follow", signal: AbortSignal.timeout(15000) });
    const loc = res.headers && typeof res.headers.get === "function" ? res.headers.get("location") : null;
    if (!real || res.status < 300 || res.status >= 400 || !loc) break;
    if (hop >= 4) throw new Error("The feed redirected too many times.");
    target = new URL(loc, target).toString();
    if (!/^https?:$/.test(new URL(target).protocol)) throw new Error("The feed redirected to something that is not a web address.");
  }
  const head = (/** @type {string} */ k) => (res.headers && typeof res.headers.get === "function" ? res.headers.get(k) : null);
  if (res.status === 304) return { ok: true, status: 304, text: "", etag: head("etag"), lastModified: head("last-modified") };
  const text = await bodyText(res);
  return { ok: res.ok, status: res.status, text, waitSec: Number(head("retry-after")) || 0, etag: head("etag"), lastModified: head("last-modified") };
}

/** The address of the feed a web page names for its readers (`<link rel="alternate" type="application/rss+xml" …>`), or "". */
function feedIn(/** @type {string} */ html, /** @type {string} */ page) {
  for (const m of String(html || "").matchAll(/<link\b[^>]*>/gi)) {
    if (!/type=["']application\/(rss|atom)\+xml["']/i.test(m[0]) || !/rel=["'][^"']*alternate/i.test(m[0])) continue;
    const href = /href=["']([^"']+)["']/i.exec(m[0]);
    if (!href || /comments?\/feed|\/comments/i.test(href[1])) continue;
    try {
      const u = new URL(decode(href[1]), page);
      if (/^https?:$/.test(u.protocol)) return u.toString();
    } catch (_) {
      /* not an address: the next one */
    }
  }
  return "";
}
/** @type {WeakMap<Function, InstanceType<typeof Robots>>} */ const ROBOTS = new WeakMap(); // one for each way of fetching (the tests hand in their own)
/** The feed of a "site" or of a YouTube channel given by its @name: found once on its page, where robots.txt lets us read it, then remembered. */
async function findFeed(/** @type {(url: string, opts?: any) => Promise<Res>} */ fetchImpl, /** @type {string} */ page) {
  let robots = ROBOTS.get(fetchImpl);
  if (!robots) ROBOTS.set(fetchImpl, (robots = new Robots({ read: (url) => getText(fetchImpl, url) })));
  if (!(await robots.may(page))) throw new Error("The site's robots.txt does not let this page be read.");
  const r = await getText(fetchImpl, page, { Accept: "text/html, */*" });
  if (!r.ok) throw new Error(`The page answered HTTP ${r.status}.`);
  const feed = feedIn(r.text, page);
  if (!feed) throw new Error("The page names no feed of its own.");
  return feed;
}

/**
 * Google News titles end with " - Publisher": the publisher becomes the author, the title stays clean.
 * @returns {Shape}
 */
function tidyGoogle(/** @type {Shape} */ it) {
  const m = /\s[-–—]\s([^-–—]{2,60})$/.exec(it.title || "");
  if (!m) return it;
  const title = it.title.slice(0, m.index).trim();
  const text = it.text && it.text.toLowerCase().startsWith(title.toLowerCase().slice(0, 40)) ? "" : it.text;
  return { ...it, title, author: m[1].trim(), text };
}

/**
 * Read one source. Returns { items: [{ key, title, link, at, text, author, metrics? }], state, error }.
 * `state` is what the source remembers between reads (an X account's id and the newest post seen).
 * @returns {Promise<ReadSourceResult>}
 */
async function readSource(/** @type {ReadSource | RawSource} */ source, /** @type {{ fetchImpl?: (url: string, opts?: { headers: Record<string, string>, redirect?: RequestInit["redirect"], signal: AbortSignal }) => Promise<Res>, xToken?: string }} */ { fetchImpl = globalThis.fetch, xToken = "" } = {}) {
  const state = { ...(source.state || {}) };
  try {
    if (source.type === "x") {
      if (!xToken) return { items: [], state, error: "Needs your X API Bearer Token (Social Media → Sources → Accounts and keys)." };
      const auth = { Authorization: `Bearer ${xToken}`, Accept: "application/json" };
      if (!state.userId) {
        const r = await fetchImpl(`${X_API}/users/by/username/${encodeURIComponent(source.value)}`, { headers: auth, signal: AbortSignal.timeout(15000) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.data) return { items: [], state, error: `X: ${(j.errors && j.errors[0] && (j.errors[0].detail || j.errors[0].message)) || j.detail || j.title || `HTTP ${r.status}`}`.slice(0, 200) };
        state.userId = j.data.id;
      }
      const q = new URLSearchParams({ max_results: "10", "tweet.fields": "created_at,public_metrics", exclude: "retweets,replies" });
      if (state.sinceId) q.set("since_id", state.sinceId);
      const r = await fetchImpl(`${X_API}/users/${state.userId}/tweets?${q}`, { headers: auth, signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { items: [], state, error: `X: ${j.detail || j.title || `HTTP ${r.status}`}${r.status === 429 ? " (rate limit — it will try again later)" : ""}`.slice(0, 200) };
      const posts = Array.isArray(j.data) ? j.data : [];
      if (posts.length) state.sinceId = posts[0].id;
      return {
        state,
        error: "",
        items: posts.map((/** @type {Shape2} */ p) => ({ key: `x:${p.id}`, title: plain(p.text, 300), link: `https://x.com/${source.value}/status/${p.id}`, at: isoOf(p.created_at), text: "", author: `@${source.value}`, metrics: p.public_metrics ? { likes: p.public_metrics.like_count, reposts: p.public_metrics.retweet_count, replies: p.public_metrics.reply_count } : null })),
      };
    }
    let url = feedUrl(source.type, source.value, source.lang);
    if (!url) url = state.feed = state.feed || (await findFeed(fetchImpl, source.type === "youtube" ? `https://www.youtube.com/${source.value}` : source.value));
    // a conditional request: when the feed has not changed the site answers 304 with no body, so a
    // source can be read every few minutes for almost nothing
    const cond = {};
    if (state.etag) cond["If-None-Match"] = state.etag;
    if (state.lastModified) cond["If-Modified-Since"] = state.lastModified;
    const r = await getText(fetchImpl, /** @type {string} */ (url), cond);
    if (r.status === 304) return { items: [], state, error: "", notModified: true };
    if (!r.ok) {
      if (r.status === 404 || r.status === 410) delete state.feed; // a feed found on a page has moved: it is looked for again
      return { items: [], state, error: `The feed answered HTTP ${r.status}.`, waitSec: r.waitSec };
    }
    let items = parseFeed(r.text);
    if (!items.length && !/<(rss|feed|rdf)/i.test(r.text)) return { items: [], state, error: "That address is not an RSS or Atom feed." };
    if (source.type === "google") items = items.map(tidyGoogle);
    if (r.etag) state.etag = r.etag;
    else delete state.etag;
    if (r.lastModified) state.lastModified = r.lastModified;
    else delete state.lastModified;
    return { items, state, error: "" };
  } catch (err) {
    return { items: [], state, error: err && err.name === "TimeoutError" ? "The source did not answer within 15 seconds." : String((err && err.message) || err).slice(0, 200) };
  }
}

module.exports = { privateAddress, parseFeed, feedIn, isoOf, readSource, cleanValue, feedUrl, plain, decode, tidyGoogle, KINDS, UA };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/records").Stored} ReadSource */
/** @typedef {import("./service").RawSource} RawSource */
/** @typedef {NonNullable<ReturnType<typeof tidyGoogle>>} TidyGoogleOut */
/** @typedef {{ key: string, title: string, link: string, at: string | null, text: string, author: string, metrics?: { likes: number, reposts: number, replies: number } | null }} Shape */
/** @typedef {{ ok: boolean, status: number, text: () => Promise<string>, json: () => Promise<any>, headers?: { get: (k: string) => string | null }, body?: any }} Res */
/** @typedef {{ id: string, text: string, created_at: string, public_metrics?: { like_count: number, retweet_count: number, reply_count: number } }} Shape2 */
/** @typedef {{ items: Shape[], state: State, error: string, notModified?: boolean, waitSec?: number }} ReadSourceResult */
/** @typedef {{ error?: string, feed?: string, fails?: number, waitUntil?: number, ms?: number, newest?: string | null, userId?: string, sinceId?: string, lastAt?: string, lastOk?: string | null, count?: number }} State */
