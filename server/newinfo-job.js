"use strict";
// The heavy half of "information the price bars do not hold" (newinfo.js), in a process of its own (2 January 2027). Two kinds of work:
//
//   files   reads NSE's public files of past sessions, one at a time and seconds apart, and says each day to the server, which keeps it
//   study   measures every figure, and the learned ranking with and without them, on the stored five years (market/newinfo.js)
//
//   node server/newinfo-job.js --in=<file> --out=<file>
//
// The files are the exchange's own, public, without a login; nothing typed by a person is fetched. No Zerodha request, no order, no AI.

const fs = require("fs");
const os = require("os");
const zlib = require("zlib");
const N = require("./market/newinfo");
const DR = require("./market/dayrank");
const { parse: parseCash } = require("./market/delivery");
const { unzip } = require("./xlsx-reader");
const { sleep } = require("./heal");

const ROOT = "https://nsearchives.nseindia.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"; // as market/delivery.js
const TIMEOUT_MS = 40000;
const NEW_FROM = "2024-07-08"; // the first session of the exchange's present layout
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const pack = (/** @type {unknown} */ x) => zlib.gzipSync(JSON.stringify(x)).toString("base64");
const unpack = (/** @type {string} */ z) => JSON.parse(zlib.gunzipSync(Buffer.from(z, "base64")).toString("utf8"));

/** Where a session's two files are: the delivery file, and the futures and options file under either of its names (the likelier first). */
function addressesOf(/** @type {string} */ date) {
  const [y, m, d] = date.split("-");
  const mon = MONTHS[Number(m) - 1];
  const now = `${ROOT}/content/fo/BhavCopy_NSE_FO_0_0_0_${y}${m}${d}_F_0000.csv.zip`;
  const old = `${ROOT}/content/historical/DERIVATIVES/${y}/${mon}/fo${d}${mon}${y}bhav.csv.zip`;
  return { cash: [`${ROOT}/products/content/sec_bhavdata_full_${d}${m}${y}.csv`], fo: date >= NEW_FROM ? [now] : [old, now] };
}

/** The first address that answers: its bytes, or null when none of them has the file. Any other answer is an error. */
async function bytesOf(/** @type {string[]} */ urls, /** @type {typeof fetch} */ fetchImpl) {
  for (const url of urls) {
    const res = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status !== 404) throw new Error(`NSE answered ${res.status}`);
  }
  return null;
}

/** One session, both files: { date, got: "cf" | "c" | "f" | "", z } — z: the day's rows, packed. Throws when the exchange did not answer. */
async function dayFiles(/** @type {string} */ date, /** @type {{ symbols: string[], fetchImpl: typeof fetch, gapMs: number }} */ { symbols, fetchImpl, gapMs }) {
  const at = addressesOf(date);
  const raw = await bytesOf(at.cash, fetchImpl);
  if (gapMs) await sleep(gapMs);
  const zip = await bytesOf(at.fo, fetchImpl);
  // a file that came but cannot be read (NSE's own file is spoiled for a day or two of the five years) is as good as not there, as long as the
  // day's other file was read: the exchange is then answering properly, and it is not a page that refuses us
  /** @type {Error[]} */ const spoiled = [];
  const read = (/** @type {() => any} */ parse) => {
    try {
      const x = parse();
      if (x.date !== date) throw new Error(`NSE's file for ${date} holds ${x.date}`);
      return x;
    } catch (err) {
      spoiled.push(/** @type {Error} */ (err));
      return null;
    }
  };
  const fo = zip ? read(() => N.parseFo(String(Object.values(unzip(zip, (n) => /\.csv$/i.test(n)))[0] || ""))) : null;
  const all = raw ? read(() => parseCash(raw.toString("utf8"))) : null;
  if (spoiled.length && !fo && !all) throw spoiled[0];
  /** @type {Record<string, (number | null)[]> | null} */ let cash = null;
  if (all) {
    cash = {};
    for (const s of new Set([...symbols, ...Object.keys((fo && fo.rows) || {})])) {
      const r = all.rows[s];
      if (r) cash[s] = [r[4], r[2], r[5], r[6], r[1]]; // delivery %, volume, turnover ₹ lakh, trades, close
    }
  }
  return { date, got: `${cash ? "c" : ""}${fo ? "f" : ""}`, z: pack({ date, cash, fo: fo && fo.rows }) };
}

/** Reads the sessions asked for. Each is said as it comes; three failures in a row end the run, which is carried on later. */
async function files(/** @type {{ dates: string[], symbols: string[], gapMs?: number }} */ { dates, symbols, gapMs = 1500 }, /** @type {{ say: (m: unknown) => unknown, fetchImpl?: typeof fetch }} */ { say, fetchImpl = globalThis.fetch }) {
  let failed = 0;
  let done = 0;
  let error = "";
  for (const date of dates) {
    try {
      await say({ day: await dayFiles(date, { symbols, fetchImpl, gapMs }) });
      failed = 0;
      done += 1;
    } catch (err) {
      failed += 1;
      error = `${date}: ${err && err.message ? err.message : err}`;
      await say({ failed: date, error });
      if (failed >= 3) break;
    }
    if (gapMs) await sleep(gapMs);
  }
  return { done, error: failed ? error : "" };
}

/** The study. @param forms - single figures on trial [{ id, name, at, way }]   @param who the stocks of past days (market/asof.js) */
async function study(/** @type {{ who?: any, forms?: Form[], to?: string, walk?: Record<string, any> }} */ { who = null, forms = [], to = "", walk = {} }, /** @type {{ open: (o: { deep: boolean, shelf: string }) => Promise<any>, now?: number, step?: ((t: string) => void) | null }} */ { open, now = Date.now(), step = null }) {
  const W = require("./market/wideshots");
  const A = require("./market/asof");
  const { levelled } = require("./robot/rescale");
  const { costOf } = require("./setuplab");
  const pause = () => new Promise((r) => setImmediate(r));
  const h = await open({ deep: true, shelf: "new_info" });
  if (!h.rows.size) return { empty: true };
  const end = to ? Date.parse(`${to}T23:59:59+05:30`) : Infinity;
  const view = who ? A.asOf(who) : null;
  /** @type {Set<string>} */ const all = new Set();
  /** @type {Omit<Row, "more">[][]} */ const legs = N.RULE.entries.map(() => []);
  /** @type {import("./factory-job").Rows} */ const ranked = [];
  for (const s of [...h.rows.keys()].sort()) {
    const days = W.daysOf(levelled(h.unpack(h.rows.get(s)).filter((/** @type {{ t: number }} */ b) => b.t <= end)));
    for (const d of days) all.add(d.date);
    const of = new Map(days.map((d) => [d.date, d.b]));
    for (const r of DR.rowsOf(s, /** @type {any} */ (days), costOf).rows) {
      if (view && !view.member(s, r.date)) continue;
      ranked.push(r);
      if (r.q !== 0) continue;
      N.RULE.entries.forEach((T, i) => {
        const b = /** @type {any} */ (of.get(r.date));
        const wide = DR.leg(r.date, b, T, 1, 1e6, () => 0);
        if (wide) legs[i].push({ symbol: s, date: r.date, y: wide.gross / r.atr, stop: r.stop, up: DR.leg(r.date, b, T, 1, r.stop, costOf), down: DR.leg(r.date, b, T, -1, r.stop, costOf) });
      });
    }
    await pause();
  }
  const sessions = [...all].sort();
  const after = new Map(sessions.map((d, i) => [d, sessions[i + 1] || null]));
  const days = [...h.also.values()].filter((v) => v && v.z).map((v) => unpack(v.z)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const known = N.knownBefore(days, (d) => after.get(d));
  const moreOf = (/** @type {{ symbol: string, date: string }} */ r) => (known.get(r.date) || {})[r.symbol] || null;
  const enough = (/** @type {{ more?: Record<string, number | null> | null }[]} */ rows) => rows.filter((r) => r.more && Object.values(r.more).filter((x) => x !== null).length >= 7).length >= N.RULE.minStocks;

  const by = legs.map((list) => {
    /** @type {Map<string, Row[]>} */ const m = new Map();
    for (const r of list) /** @type {Row[]} */ (m.get(r.date) || m.set(r.date, []).get(r.date)).push({ ...r, more: moreOf(r) });
    return m;
  });
  const single = N.alone(by);
  /** @type {Record<string, unknown[]>} */ const fresh = {};
  for (const f of [...forms, ...single.rows.filter((r) => r.pass).map((r) => ({ id: idOf(r), name: r.name, at: r.at, way: String(r.way) }))]) fresh[f.id] = N.formDays(by[N.RULE.entries.indexOf(f.at)], f.name, f.way);
  if (step) step("each figure by itself is measured");

  // the learned ranking on the same sessions, without the new figures and with them
  const first = walk.first || DR.RULE.first;
  const ranks = [];
  for (let q = 0; q < DR.RULE.times.length; q += 1) {
    const rows = ranked.filter((r) => r.q === q).map((r) => ({ ...r, more: moreOf(r) }));
    /** @type {Map<string, typeof rows>} */ const m = new Map();
    for (const r of rows) /** @type {typeof rows} */ (m.get(r.date) || m.set(r.date, []).get(r.date)).push(r);
    const use = rows.filter(((ok) => (/** @type {{ date: string }} */ r) => ok.has(r.date))(new Set([...m].filter(([, l]) => enough(l)).map(([d]) => d))));
    const at = DR.RULE.times[q];
    const plain = DR.sessionsOf(use, q);
    if (plain.length <= first + 20) {
      ranks.push({ at, sessions: plain.length, base: null, more: null, sure: null, gain: null, leans: null });
      continue;
    }
    const opts = { ...walk, pause, step };
    const base = /** @type {RankDay[]} */ (await DR.walk(plain, opts));
    const withNew = DR.sessionsOf(use, q, N.NAMES);
    const more = /** @type {RankDay[]} */ (await DR.walk(withNew, opts));
    const sure = N.sureOf(more);
    fresh[`info-${at}`] = more;
    fresh[`info-${at}-sure`] = sure;
    ranks.push({ at, sessions: plain.length, base: DR.sum(base), more: DR.sum(more), sure: DR.sum(sure), baseSure: DR.sum(N.sureOf(base)), gain: N.gainOf(base, more), pays: N.pays(DR.sum(more)), surePays: N.pays(DR.sum(sure)), leans: DR.leansOn(await DR.teach(withNew, { ...walk, pause }), 8, N.NAMES) });
  }
  const infoDays = by[0].size ? [...by[0]].filter(([, l]) => enough(l)).map(([d]) => d).sort() : [];
  return { at: new Date(now).toISOString(), version: N.RULE.version, newest: sessions[sessions.length - 1] || null, sessions: infoDays.length, from: infoDays[0] || null, to: infoDays[infoDays.length - 1] || null, files: days.length, single, ranks, fresh };
}
const idOf = (/** @type {{ name: string, at: number }} */ r) => `one-${N.NAMES.indexOf(r.name)}-${r.at}`;

if (require.main === module) {
  const arg = (/** @type {string} */ k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
  try {
    os.setPriority(10); // the desk comes first
  } catch (_) {
    /* not allowed here: it runs at the usual priority */
  }
  process.on("disconnect", () => process.exit(1)); // the server that asked is gone
  if (!process.env.MONGO_URI) require("./env").loadEnv();
  const input = JSON.parse(fs.readFileSync(arg("in"), "utf8"));
  const say = (/** @type {unknown} */ m) => new Promise((ok) => (process.send ? process.send(m, () => ok(null)) : ok(null)));
  (input.work === "files" ? files(input, { say }) : study(input, { open: require("./measure-shots").openHistory }))
    .then((out) => {
      fs.writeFileSync(arg("out"), JSON.stringify(out));
      process.exit(0);
    })
    .catch((err) => {
      console.error(err && err.message ? err.message : err);
      process.exit(1);
    });
}

module.exports = { files, study, addressesOf, dayFiles, idOf, pack, unpack };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {{ id: string, name: string, at: number, way: string }} Form */
/** @typedef {import("./market/newinfo").Row & { date: string }} Row */
/** @typedef {import("./market/newinfo").RankDay} RankDay */
