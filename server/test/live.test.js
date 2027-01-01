"use strict";
// The live hub: topics by route, numbered events with replay, a resync when too much was missed or the server restarted,
// and watchers that publish only what changed.

const test = require("node:test");
const assert = require("node:assert/strict");
const { LiveHub, topicsForRoute } = require("../live");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, error() {} };
const fakeRes = () => {
  const out = /** @type {any} */ ({ chunks: [], head: null, /**
     * @param {any} c
     */
 /**
     * @param {any} c
     */
 write(c) { out.chunks.push(String(c)); return true; }, /**
     * @param {any} code
     * @param {any} h
     */
 /**
  * @param {any} code
  * @param {any} h
  */
 writeHead(code, h) { out.head = /** @type {any} */ ({ code, h }); }, end() { out.ended = true; } });
  return out;
};
const fakeReq = (query = {}, headers = {}) => {
  const handlers = /** @type {any} */ ({});
  return /** @type {any} */ ({ query, headers, on: (/** @type {string | number} */ e, /** @type {any} */ f) => { handlers[e] = f; }, close: () => handlers.close && handlers.close() });
};
const events = (/** @type {{ chunks: any; head?: null; write?: (c: any) => boolean; writeHead?: (code: any, h: any) => void; end?: () => void; }} */ res) => res.chunks.join("").split("\n\n").filter((/** @type {string | string[]} */ b) => b.includes("event: change")).map((/** @type {string} */ b) => ({ id: Number((b.match(/id: (\d+)/) || [])[1]), ...JSON.parse(surely(b.match(/data: (.*)/))[1]) }));

test("a request belongs to the topics of its route, longest prefix first; anything unknown is 'misc'", () => {
  assert.deepEqual(topicsForRoute("/api/admin/market/horizon/train"), ["horizon"]);
  assert.deepEqual(topicsForRoute("/api/admin/market/open-forecast/learn"), ["open"]);
  assert.deepEqual(topicsForRoute("/api/admin/market/alerts"), ["alerts", "market"]);
  assert.deepEqual(topicsForRoute("/api/admin/market/anything"), ["market"]);
  assert.deepEqual(topicsForRoute("/api/admin/trading/enable?x=1"), ["trading", "market", "health"]);
  assert.deepEqual(topicsForRoute("/api/admin/ai/research"), ["research", "ai"]);
  assert.deepEqual(topicsForRoute("/api/admin/ai/spend"), ["ai", "health"]);
  assert.deepEqual(topicsForRoute("/api/admin/review/advisor/ai"), ["review"]);
  assert.deepEqual(topicsForRoute("/api/admin/whatsapp"), ["system", "health"]);
  assert.deepEqual(topicsForRoute("/api/admin/unknown"), ["misc"]);
  assert.deepEqual(topicsForRoute("/api/admin/marketplace"), ["misc"], "a prefix is a whole path part");
});

test("events are numbered and reach every open page; a page that reconnects gets what it missed, or a resync", () => {
  // 6 Dec 2026: the hub now keeps 5,000 events by default; this test keeps its original ring of 300 so "missed more than is
  // kept → resync" is still checked with the same numbers (realtime.test.js checks the 5,000)
  const hub = new LiveHub(/** @type {any} */ ({ log: quiet, keep: 300 }));
  const a = fakeRes();
  hub.handler()(fakeReq(), a);
  assert.equal(surely(a.head).code, 200);
  assert.match(surely(a.head).h["Content-Type"], /text\/event-stream/);
  assert.match(a.chunks.join(""), /event: hello/);
  hub.publish("horizon");
  hub.publish("trading");
  assert.deepEqual(events(a).map((/** @type {{ id: any; topic: any; }} */ e) => [e.id, e.topic]), [[1, "horizon"], [2, "trading"]]);
  // reconnects having seen 1: gets 2 only
  const b = fakeRes();
  hub.handler()(fakeReq({ last: "1", boot: hub.boot }), b);
  assert.deepEqual(events(b).map((/** @type {{ id: any; }} */ e) => e.id), [2]);
  assert.doesNotMatch(b.chunks.join(""), /resync/);
  // another server run: told to re-read everything
  const c = fakeRes();
  hub.handler()(fakeReq({ last: "5", boot: "old-boot" }), c);
  assert.match(c.chunks.join(""), /event: resync[\s\S]*restarted/);
  // more was missed than is kept
  for (let i = 0; i < 320; i += 1) hub.publish("misc");
  const d = fakeRes();
  hub.handler()(fakeReq({ last: "3", boot: hub.boot }), d);
  assert.match(d.chunks.join(""), /event: resync[\s\S]*missed/);
  assert.ok(hub.ring.length <= 300, "only the last 300 are kept");
  // a page that goes away is dropped
  const before = hub.clients.size;
  const e = fakeReq();
  hub.handler()(e, fakeRes());
  e.close();
  assert.equal(hub.clients.size, before);
});

test("a watcher publishes when its fingerprint changes — and says nothing while nothing does", () => {
  const hub = new LiveHub(/** @type {any} */ ({ log: quiet }));
  let v = /** @type {any} */ ({ a: 1, t: [1, 2] });
  hub.watch("market", () => v);
  hub.watch("broken", () => {
    throw new Error("a watcher must never break the hub");
  });
  assert.equal(hub.tick(), 0, "the first look is the baseline");
  assert.equal(hub.tick(), 0, "idle: nothing published");
  assert.equal(hub.seq, 0);
  v = { a: 2, t: [1, 2] };
  assert.equal(hub.tick(), 1);
  assert.equal(hub.ring[hub.ring.length - 1].topic, "market");
  assert.equal(hub.ring[hub.ring.length - 1].via, "watch");
  assert.equal(hub.tick(), 0, "published once");
});

test("with no page connected the watchers are not read; the first look after a page connects publishes what changed meanwhile (4 Dec 2026)", async () => {
  const hub = new LiveHub(/** @type {any} */ ({ log: quiet, watchMs: 10, beatMs: 100000 }));
  let reads = 0;
  let v = 1;
  hub.watch("market", () => ((reads += 1), v));
  hub.tick(); // the baseline
  reads = 0;
  hub.start();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(reads, 0, "nobody connected: not read");
  assert.ok(/** @type {import("./helpers/surely").With<typeof hub.stats, "idleTicks">} */ (hub.stats).idleTicks > 0);
  v = 2; // changed while nobody watched
  const res = fakeRes();
  hub.handler()(fakeReq(), res);
  await new Promise((r) => setTimeout(r, 60));
  hub.stop();
  assert.ok(reads > 0, "a page connected: read again");
  assert.deepEqual(events(res).map((/** @type {{ topic: any; }} */ e) => e.topic), ["market"], "the change made while nobody watched is published once");
});

test("a successful state-changing request publishes its topics; a refused one and a read do not", () => {
  const hub = new LiveHub(/** @type {any} */ ({ log: quiet }));
  const run = (/** @type {string} */ method, /** @type {string} */ path, /** @type {number} */ status) => {
    const handlers = /** @type {any} */ ({});
    const res = /** @type {any} */ ({ statusCode: status, on: (/** @type {string | number} */ e, /** @type {any} */ f) => { handlers[e] = f; } });
    hub.middleware()(/** @type {any} */ ({ method, baseUrl: "/api/admin", path }), res, () => {});
    handlers.finish && handlers.finish();
  };
  run("GET", "/market/horizon", 200);
  run("POST", "/market/horizon/train", 409);
  assert.equal(hub.seq, 0);
  run("POST", "/market/horizon/train", 200);
  run("PUT", "/trading/enable", 200);
  assert.deepEqual(hub.ring.map((e) => e.topic), ["horizon", "trading", "market", "health"]);
});

test("every saved record publishes its topic: gathered for a moment, caches and noisy records left out, the save itself untouched", async () => {
  const { watchDocs, topicsForDoc } = require("../live");
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const published = [];
  const hub = /** @type {any} */ ({ publish: (/** @type {any} */ t, /** @type {any} */ via) => published.push(`${t}:${via}`) });
  const saved = [];
  const docs = /** @type {any} */ ({
    write: (/** @type {any} */ n, /** @type {any} */ v) => {
      saved.push([n, v]);
      return "written";
    },
    putItems: (/** @type {any} */ n, /** @type {string | any[]} */ list) => saved.push([n, list.length]),
  });
  const undo = watchDocs(docs, hub, { gap: 20 });
  assert.equal(docs.write("paper/state.json", { a: 1 }), "written", "the save returns what it always did");
  docs.write("paper/state.json", { a: 2 });
  docs.putItems("consensus_calls", [{ id: 1 }, { id: 2 }]);
  docs.write("market/oi-snapshots.json", {}); // written every minute in the session: not a page's business
  docs.write("ai/engine.json", {}); // the AI's answer cache
  assert.deepEqual(published, [], "gathered, not sent one by one");
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(published.sort(), ["consensus:data", "paper:data"]);
  assert.equal(saved.length, 5, "every save went through");
  assert.deepEqual(topicsForDoc("expenses"), ["expenses"]);
  assert.deepEqual(topicsForDoc("analysis/days"), ["analysis", "trading"]);
  assert.equal(topicsForDoc("market/candles/INFY.json"), null);
  // 6 Dec 2026: the AI research report and the page reviews publish too, so a finished run reaches open pages at once
  assert.deepEqual(topicsForDoc("ai/research.json"), ["research"]);
  assert.deepEqual(topicsForDoc("review/pages"), ["review"]);
  // a hub that throws can never fail a save
  undo();
  const angry = /** @type {any} */ ({ publish: () => {
    throw new Error("down");
  } });
  watchDocs(docs, angry, { gap: 5 });
  assert.equal(docs.write("paper/state.json", {}), "written");
  await new Promise((r) => setTimeout(r, 20));
});
