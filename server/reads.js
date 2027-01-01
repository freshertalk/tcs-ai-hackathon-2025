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
const cleaned = (/** @type {string[]} */ paths) => [...new Set((Array.isArray(paths) ? paths : [paths]).map(String))].filter((p) => !p.includes("..") && MAY.some((re) => re.test(p))).slice(0, MOST);

function readOne(/** @type {Req} */ req, /** @type {string} */ path) {
  return new Promise((resolve) => {
    /** @type {Record<string, string | string[] | undefined>} */ const headers = { accept: "application/json" };
    for (const k of KEEP) if (req.headers[k]) headers[k] = req.headers[k];
    const r = http.request({ host: req.socket.localAddress, port: req.socket.localPort, path, method: "GET", headers }, (res) => {
      /** @type {Buffer[]} */ const parts = [];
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

/** Returns { reads: { path: answer } } with every read that was ready in time */
async function together(/** @type {Req} */ req, /** @type {string[]} */ paths, /** @type {{ waitMs?: number }} */ { waitMs = WAIT_MS } = {}) {
  /** @type {Record<string, Read>} */ const reads = {};
  if (!req.socket || !req.socket.localPort) return { reads };
  /** @type {NodeJS.Timeout | undefined} */ let timer;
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

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./market/bench").HolmRowChosen} HolmRowChosen */
/** @typedef {import("./market/bench").HolmRowDrift} HolmRowDrift */
/** @typedef {import("./market/bench").HolmRowLin} HolmRowLin */
/** @typedef {import("./market/bench").HolmRowRule} HolmRowRule */
/** @typedef {import("./market/bench").HolmRowStrict} HolmRowStrict */
/** @typedef {import("./market/bench").HolmRowTrees} HolmRowTrees */
/** @typedef {import("./market/bench").HolmRowV1} HolmRowV1 */
/** @typedef {import("./market/bench").HolmRowV2} HolmRowV2 */
/** @typedef {import("./market/dailyfc").FiguresOut} FiguresOut */
/** @typedef {import("./types/http").Req} Req */
/** @typedef {{ mode?: string, demo?: boolean, demoAllowed?: boolean, kite?: Kite, marketHours?: boolean, looksClosed?: boolean, today: string | Today, indexName?: string, redirectUrl?: string, watchlist?: unknown[], at?: string, nowClock?: string, next?: Today, session?: Session, skipped?: unknown[], upcoming?: { date: string, weekday: string, short: string, name: string, daysAway: number }[], calendar?: Calendar, verify?: Verify, refreshAt?: number }} Read */
/** @typedef {{ configured: boolean, connected: boolean, apiKeyHint: string, user: string, loginAt: null, expiresAt: null, lastError: string, answering: boolean }} Kite */
/** @typedef {{ date: string, weekday: string, label: string, short: string, trading?: boolean, special: string, holiday?: string, preOpenAt: number, opensAt: number, closesAt: number, preOpenClock: string, openClock: string, closeClock: string, closingAuction: { from: string, to: string, fnoContinuousTill: string, text: string }, squareOffAt: number, squareOffClock: string, phases: Phase[], status?: string, text?: string, daysAway?: number }} Today */
/** @typedef {{ id: string, label: string, note: string, entries: boolean, fromMin: number, toMin: number, from: string, to: string, fromAt: number, toAt: number }} Phase */
/** @typedef {{ date: string, isToday: boolean, phase: string, preOpenAt: number, opensAt: number, closesAt: number }} Session */
/** @typedef {{ source: string, years: Record<string, string>, sourceName: string, sourceUrl: string, lastSuccessAt: string | null, lastAttemptAt: string | null, lastError: string, known: boolean }} Calendar */
/** @typedef {{ status: string, years: number[], text: string, rows: (string[] | Row)[] }} Verify */
/** @typedef {{ id?: string, h: number, name: string, model?: FiguresOut, edge: { windows?: number, dHitPct?: number, t?: number, missSkill: number, tMiss?: number }, walk?: FiguresOut, drift?: HolmRowDrift, lin?: HolmRowLin, v1?: HolmRowV1 | null, v2?: HolmRowV2 | null, rule?: HolmRowRule, chosen?: HolmRowChosen, trees?: HolmRowTrees, verdict: string, why?: string, strict?: HolmRowStrict, calibrated?: boolean, leads: boolean, lead?: string }} Row */
