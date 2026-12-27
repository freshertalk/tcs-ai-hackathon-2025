/* One live connection for every open tab (6 Dec 2026, real-time rebuild; the server's switch "sharedWorker").
 *
 * A SharedWorker lives while any tab of the site is open. It holds the server-sent-event streams once and hands every event to
 * every tab that asked for it, so ten tabs make one connection per stream instead of ten — and a tab in the background, or
 * frozen and thawed by the browser, is still fed by the same connection.
 *
 *   streams   any event-stream URL a tab opens (the live channel, the trading stream, the warm screener) is opened once; events
 *             go to every tab that opened it. The latest event of each "sticky" type (a hello, the status, the live book) is kept
 *             and given at once to a tab that joins later. Each stream remembers the last event id it saw and reconnects with it
 *             (?last=), growing its pause 1 s → 15 s, so the server sends exactly what was missed or says "resync".
 *   prices    tabs say which symbols they need; the worker opens ONE price stream for all of them (shared=1) and sends each tab
 *             only its own symbols' ticks (and the status, alerts and the live scanner to all).
 *
 * It holds no data of its own beyond the last event of each kind, and never decides anything: the tabs do what they did before.
 */
"use strict";

const ports = new Map(); // port → { subs: Map(id → { url, types }), market: Map(id → { symbols:Set, focus, scan, events }) }
const sources = new Map(); // url → { es, url, types:Set, subs:Set("portKey|id"), last, boot, backoff, timer, sticky:Map(type → data), state }
let portSeq = 0;

const post = (port, msg) => {
  try {
    port.postMessage(msg);
  } catch (_) {
    /* that tab is gone; its port is dropped on the next message */
  }
};

/* ------------------------------------------------------------------------------------------ shared event streams */
function urlWith(base, params) {
  const u = new URL(base, self.location.origin);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return `${u.pathname}${u.search}`;
}

function openSource(src) {
  if (src.es) src.es.close();
  clearTimeout(src.timer);
  let es;
  try {
    es = new EventSource(urlWith(src.url, { last: src.last || "", boot: src.boot || "" }));
  } catch (_) {
    broadcastState(src, "unsupported");
    return;
  }
  src.es = es;
  const forward = (type) => (e) => {
    if (src.es !== es) return;
    if (e.lastEventId) src.last = e.lastEventId;
    let data = null;
    try {
      data = JSON.parse(e.data);
    } catch (_) {
      data = e.data;
    }
    if (type === "hello" && data && data.boot) {
      src.boot = data.boot;
      // a hello carries the stream's newest number; a stream seen for the first time starts from it
      if (!src.last && data.seq) src.last = String(data.seq);
    }
    if (src.stickyTypes.has(type)) src.sticky.set(type, { data, id: e.lastEventId || "", n: (src.n = (src.n || 0) + 1) });
    for (const key of src.subs) {
      const [pk, id] = key.split("|");
      const p = portByKey(pk);
      if (p) post(p, { t: "event", id: Number(id), type, data, lastEventId: e.lastEventId || "" });
    }
  };
  for (const type of src.types) es.addEventListener(type, forward(type));
  es.onopen = () => {
    if (src.es !== es) return;
    src.backoff = 1000;
    broadcastState(src, "open");
  };
  es.onerror = () => {
    if (src.es !== es) return;
    es.close();
    src.es = null;
    broadcastState(src, "error");
    src.timer = setTimeout(() => src.subs.size && openSource(src), src.backoff);
    src.backoff = Math.min(src.backoff * 2, 15000);
  };
}

function broadcastState(src, state) {
  src.state = state;
  for (const key of src.subs) {
    const [pk, id] = key.split("|");
    const p = portByKey(pk);
    if (p) post(p, { t: "state", id: Number(id), state });
  }
}

const portKeys = new Map(); // key → port
function portByKey(k) {
  return portKeys.get(k) || null;
}

function subscribe(port, pk, id, url, types, stickyTypes) {
  let src = sources.get(url);
  if (!src) {
    src = { es: null, url, types: new Set(), stickyTypes: new Set(), subs: new Set(), last: "", boot: "", backoff: 1000, timer: null, sticky: new Map(), state: "connecting" };
    sources.set(url, src);
  }
  const before = src.types.size;
  for (const t of types) src.types.add(t);
  for (const t of stickyTypes || []) src.stickyTypes.add(t);
  src.subs.add(`${pk}|${id}`);
  if (!src.es || src.types.size !== before) openSource(src);
  else {
    post(port, { t: "state", id, state: src.state });
    // in the order they arrived, so the newest status is the one a late tab ends with
    const kept = [...src.sticky.entries()].sort((a, b) => a[1].n - b[1].n);
    for (const [type, v] of kept) post(port, { t: "event", id, type, data: v.data, lastEventId: v.id, sticky: true });
  }
}

function unsubscribe(pk, id) {
  for (const [url, src] of sources) {
    if (!src.subs.delete(`${pk}|${id}`)) continue;
    if (!src.subs.size) {
      // nobody left: hang up after a short grace (a tab that reloads comes straight back)
      clearTimeout(src.closeTimer);
      src.closeTimer = setTimeout(() => {
        if (src.subs.size) return;
        if (src.es) src.es.close();
        clearTimeout(src.timer);
        sources.delete(url);
      }, 5000);
    }
  }
}

/* ------------------------------------------------------------------------------------------ one price stream for all tabs */
const MARKET = { backoff: 1000, es: null, carried: null, timer: null, status: null, ticks: new Map(), alert: null, scan: null };

function marketWants() {
  const symbols = new Set();
  let focus = "";
  let focusAt = 0;
  let scan = false;
  let events = false;
  for (const st of ports.values()) {
    for (const w of st.market.values()) {
      for (const s of w.symbols) symbols.add(s);
      // the focus of the tab that set it last (only one stock carries the order book)
      if (w.focus && w.at >= focusAt) {
        focus = w.focus;
        focusAt = w.at;
      }
      if (w.scan) scan = true;
      if (w.events) events = true;
    }
  }
  return { symbols, focus, scan, events };
}

function marketSync() {
  MARKET.timer = null;
  const want = marketWants();
  if (!want.symbols.size && !want.scan && !want.events) {
    if (MARKET.es) MARKET.es.close();
    MARKET.es = null;
    MARKET.carried = null;
    MARKET.ticks.clear();
    return;
  }
  const c = MARKET.carried;
  if (MARKET.es && c && c.focus === want.focus && (c.scan || !want.scan) && [...want.symbols].every((s) => c.symbols.has(s))) return;
  if (MARKET.es) MARKET.es.close();
  const q = new URLSearchParams();
  q.set("symbols", [...want.symbols].join(","));
  if (want.focus) q.set("focus", want.focus);
  if (want.scan) q.set("scan", "1");
  q.set("shared", "1");
  let es;
  try {
    es = new EventSource(`/api/admin/market/stream?${q}`);
  } catch (_) {
    return;
  }
  MARKET.es = es;
  MARKET.carried = want;
  const each = (fn) => {
    for (const [port, st] of ports) for (const [id, w] of st.market) fn(port, id, w);
  };
  es.addEventListener("tick", (e) => {
    if (MARKET.es !== es) return;
    let d;
    try {
      d = JSON.parse(e.data);
    } catch (_) {
      return;
    }
    if (!d || !d.s) return;
    MARKET.ticks.set(d.s, d);
    each((port, id, w) => {
      if (w.symbols.has(d.s) || w.focus === d.s) post(port, { t: "event", id, type: "tick", data: d });
    });
  });
  for (const type of ["status", "alert", "scan"]) {
    es.addEventListener(type, (e) => {
      if (MARKET.es !== es) return;
      let d;
      try {
        d = JSON.parse(e.data);
      } catch (_) {
        return;
      }
      if (type === "status") {
        MARKET.status = d;
        // a price is only live while the stream is: tabs clear what they show, and so does the worker
        if (d.state !== "live") MARKET.ticks.clear();
      } else MARKET[type] = d;
      each((port, id) => post(port, { t: "event", id, type, data: d }));
    });
  }
  es.addEventListener("open", () => {
    if (MARKET.es === es) MARKET.backoff = 1000;
  });
  es.onerror = () => {
    if (MARKET.es !== es) return;
    MARKET.ticks.clear();
    each((port, id) => post(port, { t: "state", id, state: "error" }));
    // 28 Dec 2026: after an HTTP error (a 502 while the server restarts) the browser gives this connection up for good
    // (readyState 2) and never tries again: open a new one, after 1 s growing to 15 s
    if (es.readyState !== 2) return;
    MARKET.es = null;
    MARKET.carried = null;
    if (!MARKET.timer) MARKET.timer = setTimeout(marketSync, MARKET.backoff);
    MARKET.backoff = Math.min(MARKET.backoff * 2, 15000);
  };
}

function marketWant(port, st, id, w) {
  if (w && ((w.symbols && w.symbols.length) || w.scan || w.events)) {
    const entry = { symbols: new Set(w.symbols || []), focus: w.focus || "", scan: Boolean(w.scan), events: Boolean(w.events), at: Date.now() };
    st.market.set(id, entry);
    // a tab joining a stream that is already live gets the status and the latest ticks of its symbols at once
    if (MARKET.es && MARKET.status) {
      post(port, { t: "event", id, type: "status", data: MARKET.status });
      if (MARKET.status.state === "live") for (const s of entry.symbols) if (MARKET.ticks.has(s)) post(port, { t: "event", id, type: "tick", data: MARKET.ticks.get(s) });
      if (MARKET.alert) post(port, { t: "event", id, type: "alert", data: MARKET.alert });
      if (MARKET.scan && entry.scan) post(port, { t: "event", id, type: "scan", data: MARKET.scan });
    }
  } else st.market.delete(id);
  if (!MARKET.timer) MARKET.timer = setTimeout(marketSync, 60);
}

/* ------------------------------------------------------------------------------------------ tabs */
function letGo(port, pk, st) {
  for (const id of st.subs.keys()) unsubscribe(pk, id);
  const had = st.market.size;
  st.subs.clear();
  st.market.clear();
  ports.delete(port);
  portKeys.delete(pk);
  if (had && !MARKET.timer) MARKET.timer = setTimeout(marketSync, 60);
}

// a tab that crashed says no goodbye: every minute each tab is asked, and one silent for five minutes is let go
const QUIET_MS = 5 * 60000;
function rollCall(now) {
  for (const [pk, port] of [...portKeys]) {
    const st = ports.get(port);
    if (!st) continue;
    if (now - st.seen > QUIET_MS) letGo(port, pk, st);
    else post(port, { t: "who" });
  }
}
self.rollCall = rollCall;
if (typeof setInterval === "function") setInterval(() => rollCall(Date.now()), 60000);

self.onconnect = (e) => {
  const port = e.ports[0];
  const pk = String((portSeq += 1));
  const st = { subs: new Map(), market: new Map(), seen: Date.now() };
  ports.set(port, st);
  portKeys.set(pk, port);
  port.onmessage = (m) => {
    const msg = m.data || {};
    st.seen = Date.now();
    // 28 Dec 2026: a page that comes back from the browser's back/forward cache, or a tab that slept so long it was let go,
    // speaks again on the same port: it is taken back, and asked to open its streams anew when it does not do so itself
    if (!ports.has(port) && msg.t !== "bye") {
      ports.set(port, st);
      portKeys.set(pk, port);
      if (msg.t === "alive") post(port, { t: "lost" });
    }
    if (msg.t === "open") {
      st.subs.set(msg.id, msg.url);
      subscribe(port, pk, msg.id, msg.url, msg.types || [], msg.sticky || []);
    } else if (msg.t === "close") {
      st.subs.delete(msg.id);
      unsubscribe(pk, msg.id);
      if (st.market.has(msg.id)) marketWant(port, st, msg.id, null);
    } else if (msg.t === "market") {
      marketWant(port, st, msg.id, msg.want);
    } else if (msg.t === "bye") {
      // the tab is closing (pagehide): let go of everything it held
      letGo(port, pk, st);
    } else if (msg.t === "ping") {
      post(port, { t: "pong", streams: sources.size, tabs: ports.size, market: Boolean(MARKET.es) });
    }
  };
  port.start();
  post(port, { t: "ready" });
};
