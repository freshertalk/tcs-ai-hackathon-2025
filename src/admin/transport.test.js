// The shared live connection (6 Dec 2026): the worker holds each stream once for every tab, hands late tabs the latest state,
// merges price streams and sends each tab only its own symbols; the tab side behaves like an EventSource and falls back to one.
import fs from "fs";
import path from "path";

const workerCode = fs.readFileSync(path.join(__dirname, "..", "..", "public", "live-worker.js"), "utf8");

/** Load the worker script into a fake worker scope with a fake EventSource; returns helpers to connect tabs and drive streams. */
function loadWorker() {
  const sources = [];
  class FakeES {
    constructor(url) {
      this.url = url;
      this.ls = {};
      this.closed = false;
      sources.push(this);
    }
    addEventListener(t, fn) {
      (this.ls[t] = this.ls[t] || []).push(fn);
    }
    emit(t, data, id = "") {
      (this.ls[t] || []).forEach((fn) => fn({ data: JSON.stringify(data), lastEventId: id }));
    }
    close() {
      this.closed = true;
    }
  }
  const self = { location: { origin: "http://localhost" } };
  // eslint-disable-next-line no-new-func
  new Function("self", "EventSource", "URL", "setTimeout", "clearTimeout", workerCode)(self, FakeES, URL, (fn) => (fn(), 0), () => {});
  const tab = () => {
    const got = [];
    const port = {
      postMessage: (m) => got.push(m),
      start() {},
      onmessage: null,
    };
    self.onconnect({ ports: [port] });
    return { send: (m) => port.onmessage({ data: m }), got, events: (id) => got.filter((m) => m.t === "event" && m.id === id) };
  };
  return { tab, sources: () => sources.filter((s) => !s.closed), all: sources };
}

test("the worker: one stream for many tabs; a late tab gets the latest hello/status at once; a reconnect asks for what was missed", () => {
  const w = loadWorker();
  const a = w.tab();
  const b = w.tab();
  a.send({ t: "open", id: 1, url: "/api/admin/trading/stream", types: ["hello", "status", "order"], sticky: ["hello", "status"] });
  b.send({ t: "open", id: 7, url: "/api/admin/trading/stream", types: ["hello", "status", "order"], sticky: ["hello", "status"] });
  expect(w.sources()).toHaveLength(1);
  const es = w.sources()[0];
  es.emit("hello", { status: { enabled: false } });
  es.emit("status", { status: { enabled: true } });
  es.emit("order", { update: { id: "O1", seq: 4 } }, "abcd1234.4");
  expect(a.events(1).map((m) => m.type)).toEqual(["hello", "status", "order"]);
  expect(b.events(7).map((m) => m.type)).toEqual(["hello", "status", "order"]);
  // a third tab opens later: the latest hello and status at once, in the order they came; no old order replayed
  const c = w.tab();
  c.send({ t: "open", id: 2, url: "/api/admin/trading/stream", types: ["hello", "status", "order"], sticky: ["hello", "status"] });
  expect(c.events(2).map((m) => [m.type, m.data.status && m.data.status.enabled])).toEqual([["hello", false], ["status", true]]);
  expect(w.sources()).toHaveLength(1);
  // the stream drops: it reconnects with the last event id it saw
  es.onerror();
  const again = w.sources()[0];
  expect(again).not.toBe(es);
  expect(again.url).toContain("last=abcd1234.4");
});

test("the worker: one merged price stream; each tab gets only its own symbols' ticks; status to all; a joining tab gets the live ticks", () => {
  const w = loadWorker();
  const a = w.tab();
  const b = w.tab();
  a.send({ t: "market", id: 1, want: { symbols: ["SBIN", "TCS"], focus: "", scan: false } });
  b.send({ t: "market", id: 1, want: { symbols: ["INFY"], focus: "INFY", scan: false } });
  const es = w.sources()[0];
  expect(es.url).toMatch(/symbols=SBIN%2CTCS%2CINFY|symbols=SBIN,TCS,INFY/);
  expect(es.url).toContain("shared=1");
  expect(es.url).toContain("focus=INFY");
  es.emit("status", { state: "live" });
  es.emit("tick", { s: "SBIN", last: 800 });
  es.emit("tick", { s: "INFY", last: 1500 });
  expect(a.events(1).map((m) => (m.type === "tick" ? m.data.s : m.type))).toEqual(["status", "SBIN"]);
  expect(b.events(1).map((m) => (m.type === "tick" ? m.data.s : m.type))).toEqual(["status", "INFY"]);
  // a new tab asking for symbols already carried: no new stream; it gets the status and SBIN's latest tick at once
  const c = w.tab();
  c.send({ t: "market", id: 3, want: { symbols: ["SBIN"], focus: "", scan: false } });
  expect(w.sources()).toHaveLength(1);
  expect(c.events(3).map((m) => (m.type === "tick" ? `${m.data.s}:${m.data.last}` : m.type))).toEqual(["status", "SBIN:800"]);
  // the stream stops being live: no stale price is kept to be handed out
  es.emit("status", { state: "down" });
  const d = w.tab();
  d.send({ t: "market", id: 4, want: { symbols: ["SBIN"] } });
  expect(d.events(4).filter((m) => m.type === "tick")).toHaveLength(0);
});

test("the tab side: behaves like an EventSource over the worker's port, and falls back to a real one when the worker cannot stream", async () => {
  jest.resetModules();
  const posted = [];
  let port;
  window.SharedWorker = function SharedWorker() {
    port = { postMessage: (m) => posted.push(m), start() {}, onmessage: null };
    this.port = port;
  };
  const natives = [];
  window.EventSource = function EventSource(url) {
    this.url = url;
    this.ls = {};
    this.addEventListener = (t, fn) => (this.ls[t] = fn);
    this.close = () => {};
    natives.push(this);
  };
  global.EventSource = window.EventSource;
  const t = require("./transport");
  const es = t.openStream("/api/admin/live", { types: ["change"], sticky: [] });
  const seen = [];
  es.addEventListener("change", (e) => seen.push(JSON.parse(e.data).topic));
  let opened = false;
  es.onopen = () => (opened = true);
  expect(posted[0]).toEqual({ t: "open", id: 1, url: "/api/admin/live", types: ["change"], sticky: [] });
  port.onmessage({ data: { t: "state", id: 1, state: "open" } });
  port.onmessage({ data: { t: "event", id: 1, type: "change", data: { topic: "trading" }, lastEventId: "5" } });
  expect(opened).toBe(true);
  expect(seen).toEqual(["trading"]);
  // the worker has no EventSource: the stream moves to a plain one, with its listeners
  port.onmessage({ data: { t: "state", id: 1, state: "unsupported" } });
  expect(natives).toHaveLength(1);
  expect(natives[0].url).toBe("/api/admin/live");
  natives[0].ls.change({ data: JSON.stringify({ topic: "market" }) });
  expect(seen).toEqual(["trading", "market"]);
  // and later streams open plainly too
  const es2 = t.openStream("/api/admin/trading/stream", { types: ["order"] });
  expect(es2).toBe(natives[1]);
  delete window.SharedWorker;
});

test("the tab side: a worker that cannot reach the server (three failures, never open) hands the tab back to plain EventSources", () => {
  jest.resetModules();
  const posted = [];
  let port;
  window.SharedWorker = function SharedWorker() {
    port = { postMessage: (m) => posted.push(m), start() {}, onmessage: null };
    this.port = port;
  };
  const natives = [];
  global.EventSource = window.EventSource = function EventSource(url) {
    this.url = url;
    this.ls = {};
    this.addEventListener = (t, fn) => (this.ls[t] = fn);
    this.close = () => {};
    natives.push(this);
  };
  const t = require("./transport");
  const es = t.openStream("/api/admin/live", { types: ["hello"], sticky: ["hello"] });
  let errors = 0;
  let opened = 0;
  es.onerror = () => (errors += 1);
  es.onopen = () => (opened += 1);
  // a stream that opened once and then dropped is a server going away, not a blocked worker: it stays on the worker
  const other = t.openStream("/api/admin/trading/stream", { types: ["order"] });
  port.onmessage({ data: { t: "state", id: 2, state: "open" } });
  for (let i = 0; i < 5; i += 1) port.onmessage({ data: { t: "state", id: 2, state: "error" } });
  expect(natives).toHaveLength(0);
  // the live channel never opens: after the third failure every stream of this tab moves to a plain EventSource
  port.onmessage({ data: { t: "state", id: 1, state: "error" } });
  port.onmessage({ data: { t: "state", id: 1, state: "error" } });
  expect(natives).toHaveLength(0);
  port.onmessage({ data: { t: "state", id: 1, state: "error" } });
  expect(errors).toBe(3);
  expect(natives.map((n) => n.url)).toEqual(["/api/admin/live", "/api/admin/trading/stream"]);
  expect(posted[posted.length - 1]).toEqual({ t: "bye" });
  expect(t.sharedInUse()).toBe(false);
  natives[0].onopen({});
  expect(opened).toBe(1);
  expect(other).toBeTruthy();
  // the plain one opened where the worker's never did: proof the worker is blocked here; the next page load skips it
  expect(Number(window.localStorage.getItem("drishti.worker.blocked"))).toBeGreaterThan(0);
  jest.resetModules();
  let made = 0;
  window.SharedWorker = function SharedWorker() {
    made += 1;
    this.port = { postMessage() {}, start() {} };
  };
  require("./transport").openStream("/api/admin/live", { types: ["hello"] });
  expect(made).toBe(0);
  expect(natives).toHaveLength(3);
  window.localStorage.removeItem("drishti.worker.blocked");
  delete window.SharedWorker;
});

test("the switch off (remembered from the server): no worker, a plain EventSource as before", () => {
  jest.resetModules();
  let made = 0;
  window.SharedWorker = function SharedWorker() {
    made += 1;
    this.port = { postMessage() {}, start() {} };
  };
  window.localStorage.setItem("drishti.flags", JSON.stringify({ sharedWorker: false }));
  const natives = [];
  global.EventSource = window.EventSource = function EventSource(url) {
    this.url = url;
    natives.push(this);
  };
  const t = require("./transport");
  t.openStream("/api/admin/live", { types: ["change"] });
  expect(made).toBe(0);
  expect(natives).toHaveLength(1);
  window.localStorage.removeItem("drishti.flags");
  delete window.SharedWorker;
});

test("once-only keys: a write with a clientRef carries it; reads and writes without one carry nothing", () => {
  jest.resetModules();
  const { idempotencyKeyFor } = require("./api");
  expect(idempotencyKeyFor("POST", { clientRef: "3f2a9c1e-77aa-4b1b-9e0e-1234567890ab" })).toBe("ref-3f2a9c1e-77aa-4b1b-9e0e-1234567890ab");
  expect(idempotencyKeyFor("GET", { clientRef: "3f2a9c1e-77aa" })).toBe("");
  expect(idempotencyKeyFor("POST", { quantity: 1 })).toBe("");
  expect(idempotencyKeyFor("PUT", null, "my key with spaces!")).toBe("my-key-with-spaces-");
});
