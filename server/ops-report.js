"use strict";
// The read-only report (28 December 2026): how the site and its forecasts are doing, for the owner's assistant in the cloud, which
// cannot sign in with Google and cannot reach this server by SSH.
//
//   stock-deploy --report-key       makes a key, shown once; making another replaces it
//   stock-deploy --report-key-off   no key: the address answers 404, as if it did not exist
//   GET /api/ops/report             Authorization: Bearer <key>
//
// What it can never do: sign in, place or change an order, change a setting. There is one GET and nothing else takes this key.
// What it never holds: positions, orders, amounts, keys, names, addresses. Only the key's SHA-256 is stored, so a copy of the data folder
// does not give the key away.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILE = "report-key.json";
const TAIL = 256 * 1024; // of the error log
const sha = (/** @type {string} */ s) => crypto.createHash("sha256").update(String(s)).digest();

/** A new key; the old one stops working. */
function makeKey(/** @type {string} */ dir, /** @type {number} */ now = Date.now()) {
  const key = `drishti_${crypto.randomBytes(32).toString("base64url")}`;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE);
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, JSON.stringify({ sha256: sha(key).toString("hex"), at: new Date(now).toISOString() }), { mode: 0o600 });
  return key;
}

function dropKey(/** @type {string} */ dir) {
  fs.rmSync(path.join(dir, FILE), { force: true });
}

/**
 * "none" (no key was made), "no" or "yes". Read at every request, so a new or withdrawn key needs no restart.
 * @param {string} dir
 * @param {string} [header]
 */
function checkKey(dir, header) {
  let want;
  try {
    want = Buffer.from(JSON.parse(fs.readFileSync(path.join(dir, FILE), "utf8")).sha256, "hex");
  } catch (_) {
    return "none";
  }
  if (want.length !== 32) return "none";
  const m = /^Bearer ([\w-]{20,200})$/i.exec(String(header || ""));
  return m && crypto.timingSafeEqual(want, sha(m[1])) ? "yes" : "no";
}

/** Takes out what could name a person, an account, a secret or a sum of money. */
function clean(/** @type {string} */ text) {
  return String(text)
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/(Connected as )[^·]*?( until |$|\.)/g, "$1[account]$2")
    .replace(/((?:api_key|access_token|request_token|enctoken|token|secret|password|authorization|checksum|code|key)["']?\s*[=:]\s*["']?)(?:Bearer |token )?[^\s"'&,}]+/gi, "$1[hidden]")
    .replace(/(?:₹|Rs\.?|INR)\s*-?[\d,]+(?:\.\d+)?/gi, "[amount]")
    .replace(/\+?\d[\d -]{8,}\d/g, (s) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s : "[number]"))
    .replace(/[A-Za-z0-9_-]{28,}/g, "[hidden]");
}

/** Every string of an answer cleaned, whatever its shape.
 * @returns {unknown} */
function cleanAll(/** @type {unknown} */ x, /** @type {number} */ depth = 0) {
  if (typeof x === "string") return clean(x);
  if (!x || typeof x !== "object") return x;
  if (depth > 12) return null;
  if (Array.isArray(x)) return x.map((y) => cleanAll(y, depth + 1));
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, cleanAll(v, depth + 1)]));
}

/**
 * The newest lines of the error log, the same message once with how often it came.
 * @param {string} [file]
 * @param {number} [max]
 * @returns {Promise<ErrorsOfResult>}
 */
async function errorsOf(file, max = 60) {
  if (!file) return { available: false, lines: [] };
  let fh;
  try {
    fh = await fs.promises.open(file, "r");
    const { size } = await fh.stat();
    const from = Math.max(0, size - TAIL);
    const buf = Buffer.alloc(size - from);
    await fh.read(buf, 0, buf.length, from);
    /** @type {Map<string, { last: string | null, count: number, text: string }>} */ const seen = new Map();
    const lines = buf.toString("utf8").split("\n");
    if (from) lines.shift(); // cut in the middle
    for (const line of lines) {
      if (!line.trim()) continue;
      const m = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?: ?[+-]\d{2}:?\d{2})?):? ?(.*)$/.exec(line);
      const text = clean(m ? m[2] : line).slice(0, 300);
      const same = text.replace(/\d+/g, "#");
      const was = seen.get(same);
      seen.delete(same); // the newest last
      seen.set(same, { last: m ? m[1] : was ? was.last : null, count: (was ? was.count : 0) + 1, text });
    }
    return { available: true, lines: [...seen.values()].slice(-max) };
  } catch (err) {
    return { available: false, lines: [], reason: err.code || "unreadable" };
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

/** parts: name → function. One that throws says so; the rest still answer. */
async function buildReport(/** @type {Parts} */ parts, /** @type {number} */ now = Date.now()) {
  /** @type {Record<string, unknown>} */ const out = { at: new Date(now).toISOString() };
  for (const [name, fn] of Object.entries(parts)) {
    await new Promise(setImmediate); // prices and pages go between two parts: together they held the server up (30 Dec 2026)
    try {
      out[name] = cleanAll(JSON.parse(JSON.stringify((await fn()) ?? null)));
    } catch (err) {
      out[name] = { failed: clean(err && err.message ? err.message : err) };
    }
  }
  return out;
}

/** The same report for whoever asks within `ms`, and for those who ask while it is being made. build: (now, …) → a promise */
function keptReport(/** @type {(now: number, how: { secure: boolean, host: string }) => Promise<unknown>} */ build, /** @type {number} */ ms = 20000) {
  /** @type {{ at: number, made: Promise<unknown> } | null} */ let kept = null; // { at, made }
  return (/** @type {number} */ now, /** @type {[how: { secure: boolean, host: string }]} */ ...how) => {
    if (!kept || now - kept.at >= ms || now < kept.at) {
      const one = { at: now, made: build(now, ...how) };
      one.made.catch(() => kept === one && (kept = null));
      kept = one;
    }
    return kept.made;
  };
}

module.exports = { keptReport, makeKey, dropKey, checkKey, clean, cleanAll, errorsOf, buildReport, FILE };

// node server/ops-report.js new | off      (stock-deploy --report-key calls this)
if (require.main === module) {
  const dir = path.join(__dirname, "data");
  if (process.argv[2] === "new") console.log(makeKey(dir));
  else if (process.argv[2] === "off") dropKey(dir);
  else {
    console.error("node server/ops-report.js new | off");
    process.exitCode = 2;
  }
}

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./advice-report").AdviceOfOut} AdviceOfOut */
/** @typedef {import("./bestcast").StatusOut} StatusOut */
/** @typedef {import("./deephistory").StatusOut} StatusOut3 */
/** @typedef {import("./deploy-request").StatusOut} StatusOut6 */
/** @typedef {import("./horizon").BoardOut} BoardOut */
/** @typedef {import("./longhistory").StatusOut} StatusOut4 */
/** @typedef {import("./metrics").SnapshotOut} SnapshotOut */
/** @typedef {import("./nowcast").StatusOut} StatusOut2 */
/** @typedef {import("./open-forecast").BoardLearning} BoardLearning */
/** @typedef {import("./setup").RecordOut} RecordOut */
/** @typedef {import("./setupfactory").ViewOut} ViewOut */
/** @typedef {import("./supervisor").StatusOut} StatusOut5 */
/** @typedef {{ id?: string, group?: string, name?: string, status?: string, detail?: string, hint?: string, c?: boolean, n?: number, host?: string, at?: string, overall?: string, counts?: Counts, checks?: XRow[], ok?: number, warn?: number, error?: number, off?: number, slight?: { calls: number, right: number | null }, clear?: { calls: number, right: number | null }, strong?: { calls: number, right: number | null }, days?: number, avgPct?: number | null, beatPct?: null, t?: null, what?: string, state?: string, reason?: string, quietOnly?: boolean, runs?: number, lastRunAt?: string | null, lastOkAt?: string | null, lastError?: string, nextAt?: number | null }} XRow */
/** @typedef {{ ok: number, warn: number, error: number, off: number }} Counts */
/** @typedef {{ health: () => Promise<unknown>, process: () => SnapshotOut, forecaster: () => BoardOut, bestForecast: () => StatusOut, liveUpdate: () => StatusOut2, opening: () => BoardLearning, setups: () => ViewOut, setupLean: () => RecordOut, advice: () => AdviceOfOut, deepHistory: () => StatusOut3, longHistory: () => StatusOut4, jobs: () => StatusOut5, records: () => unknown[], news?: () => unknown, deploy: () => StatusOut6, errors: () => Promise<unknown>, improve?: () => unknown, calendar?: () => unknown }} Parts */
/** @typedef {{ available: boolean, lines: { last: string | null, count: number, text: string }[], reason?: string }} ErrorsOfResult */
