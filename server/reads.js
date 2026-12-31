"use strict";
// One request for a screen's first reads (31 Dec 2026) — docs/architecture/62-the-first-screen.md
//
// Opening a stock on the Desk asked the server some forty questions, and a browser on HTTP/1.1 keeps six of them on the wire at a
// time. The page now names the reads its first screen needs, and this answers them together. Each read is made again to this same
// server, as the same person (their cookie, their address), so every check and limit of the read itself still applies: nothing can be
// read here that could not be read alone. What is not ready in WAIT_MS is left out, and the page asks for it by itself as before.

const http = require("http");

const MOST = 20;
const WAIT_MS = 350;
/** Reads only, and only these families: nothing of the account, no orders, no downloads. */
const MAY = [/^\/api\/admin\/market\/(status|context|next-session|quotes|verdict|core|bestcast|morning|horizon|ahead|analysis|news|edge|intraday|candles)(\/[A-Za-z0-9&._%-]{1,40})?(\?[A-Za-z0-9=&%._,-]{0,200})?$/, /^\/api\/admin\/research\/stock\/[A-Za-z0-9&._%-]{1,40}$/, /^\/api\/admin\/ai\/forecast$/];
const KEEP = ["cookie", "host", "user-agent", "x-forwarded-for", "x-forwarded-proto", "x-forwarded-host", "x-real-ip", "x-requested-with"];

/** The reads asked for that may be made here, each once. */
const cleaned = (paths) => [...new Set((Array.isArray(paths) ? paths : [paths]).map(String))].filter((p) => !p.includes("..") && MAY.some((re) => re.test(p))).slice(0, MOST);

function readOne(req, path) {
  return new Promise((resolve) => {
    const headers = { accept: "application/json" };
    for (const k of KEEP) if (req.headers[k]) headers[k] = req.headers[k];
    const r = http.request({ host: req.socket.localAddress, port: req.socket.localPort, path, method: "GET", headers }, (res) => {
      const parts = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () => {
        if (res.statusCode !== 200) return resolve(null);
        try {
          return resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
        } catch (_) {
          return resolve(null);
        }
      });
      res.on("error", () => resolve(null));
    });
    r.on("error", () => resolve(null));
    r.end();
  });
}

/** @returns { reads: { path: answer } } with every read that was ready in time */
async function together(req, paths, { waitMs = WAIT_MS } = {}) {
  const reads = {};
  if (!req.socket || !req.socket.localPort) return { reads };
  let timer;
  let over = false;
  const late = new Promise((resolve) => (timer = setTimeout(resolve, waitMs)));
  const all = Promise.all(
    cleaned(paths).map(async (p) => {
      const d = await readOne(req, p);
      if (d && !over) reads[p] = d;
    })
  );
  await Promise.race([all, late]);
  clearTimeout(timer);
  over = true;
  return { reads };
}

module.exports = { together, cleaned, MOST, WAIT_MS };
