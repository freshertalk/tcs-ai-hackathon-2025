"use strict";
// The "browser tabs" of a load test, in their own process (perf/run.js forks this file), so their parsing does not count as
// server CPU. Each tab opens the streams a terminal tab opens today; every received event is reported back with its arrival
// time (performance.timeOrigin + performance.now(), comparable with the parent's clock on the same machine).

const { sse } = require("./harness");

const tabs = [];
let batch = [];
const flush = () => {
  if (batch.length && process.send) process.send({ type: "events", events: batch });
  batch = [];
};
setInterval(flush, 250);

process.on("message", (m) => {
  if (m.type === "open") {
    const { port, cookie, streams } = m;
    for (const s of streams) {
      const conn = sse(port, s.path, cookie, (ev) => {
        if (ev.event === "tick") {
          let d;
          try {
            d = JSON.parse(ev.data);
          } catch (_) {
            return;
          }
          batch.push(["tick", s.tab, d.s, d.last, ev.at]);
        } else if (ev.event === "change" || ev.event === "alert" || ev.event === "book" || ev.event === "delta") {
          batch.push([ev.event, s.tab, ev.id, null, ev.at]);
        } else if (ev.event === "__end" || ev.event === "__error") batch.push([ev.event, s.tab, s.path, null, ev.at]);
      });
      tabs.push(conn);
    }
    process.send({ type: "opened", count: streams.length });
  } else if (m.type === "close") {
    for (const c of tabs) c.close();
    flush();
    process.send({ type: "closed" });
    setTimeout(() => process.exit(0), 50);
  }
});
