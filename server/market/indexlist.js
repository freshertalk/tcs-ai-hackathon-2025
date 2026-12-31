"use strict";
// The NSE indices the screener can show, and which stocks are in each — as NSE itself publishes
// them. Index membership changes (most lists twice a year, some quarterly), so each list is read
// again from NSE's own published file once a week, only when it is used; if that cannot be reached
// the last copy is kept, and before the first successful read a copy taken on 14 Nov 2026 is used
// (index-snapshots.json).
//
// Source: https://nsearchives.nseindia.com/content/indices/ind_<name>list.csv — public download
// files NSE publishes for exactly this. Each is asked for at most once a week, with an honest
// User-Agent naming this site; nothing pretends to be a browser.
//
// WHO WAS IN IT WHEN (30 Dec 2026): from the first read on, each list that differs from the one before it is kept with its date
// (<id>-dated.json). `membersOn(date)` answers for a day in the past, `changes()` says who came and who went. Before the first dated
// list nobody knows: today's list is given and said to be that. (Measuring last year on today's members flatters it: the stocks that
// fell out are missing; market/asof.js has the next best answer.) These lists cannot be downloaded again, so a copy goes into the
// database (market/members-<id>.json), where the backup finds it.
//
// The RSI search and the stored daily history cover the Nifty 500 (RSI_INDEX); the market board
// can show any index in the catalogue.

const fs = require("fs");
const path = require("path");
const SNAP = require("./index-snapshots.json");

const BASE = "https://nsearchives.nseindia.com/content/indices/";
const AGENT = "vinaytiwari.org personal terminal (non-commercial; weekly index-list check)";
const WEEK = 7 * 86400000;
const RETRY = 6 * 3600000;
const TODAYS = "today's list";
const EACH_DAY = "as of each day";
const { istDate } = require("../figures");
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9&._-]{0,24}$/;
const RSI_INDEX = "nifty500";

// kite: the index's own quote, by the names Zerodha may list it under (the first that answers is used)
const CATALOG = [
  { id: "nifty50", name: "NIFTY 50", group: "Indices eligible in derivatives", file: "ind_nifty50list.csv", kite: ["NIFTY 50"] },
  { id: "niftybank", name: "NIFTY BANK", group: "Indices eligible in derivatives", file: "ind_niftybanklist.csv", kite: ["NIFTY BANK"] },
  { id: "niftyfinance", name: "NIFTY FINANCIAL SERVICES", group: "Indices eligible in derivatives", file: "ind_niftyfinancelist.csv", kite: ["NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"] },
  { id: "niftymidcapselect", name: "NIFTY MIDCAP SELECT", group: "Indices eligible in derivatives", file: "ind_niftymidcapselect_list.csv", kite: ["NIFTY MID SELECT", "NIFTY MIDCAP SELECT"] },
  { id: "niftynext50", name: "NIFTY NEXT 50", group: "Indices eligible in derivatives", file: "ind_niftynext50list.csv", kite: ["NIFTY NEXT 50"] },
  { id: "nifty100", name: "NIFTY 100", group: "Broad market indices", file: "ind_nifty100list.csv", kite: ["NIFTY 100"] },
  { id: "nifty200", name: "NIFTY 200", group: "Broad market indices", file: "ind_nifty200list.csv", kite: ["NIFTY 200"] },
  { id: "nifty500", name: "NIFTY 500", group: "Broad market indices", file: "ind_nifty500list.csv", kite: ["NIFTY 500"] },
  { id: "niftymidcap100", name: "NIFTY MIDCAP 100", group: "Broad market indices", file: "ind_niftymidcap100list.csv", kite: ["NIFTY MIDCAP 100"] },
  { id: "niftymidcap150", name: "NIFTY MIDCAP 150", group: "Broad market indices", file: "ind_niftymidcap150list.csv", kite: ["NIFTY MIDCAP 150"] },
  { id: "niftysmallcap100", name: "NIFTY SMALLCAP 100", group: "Broad market indices", file: "ind_niftysmallcap100list.csv", kite: ["NIFTY SMLCAP 100", "NIFTY SMALLCAP 100"] },
  { id: "niftysmallcap250", name: "NIFTY SMALLCAP 250", group: "Broad market indices", file: "ind_niftysmallcap250list.csv", kite: ["NIFTY SMLCAP 250", "NIFTY SMALLCAP 250"] },
  { id: "niftyauto", name: "NIFTY AUTO", group: "Sectoral indices", file: "ind_niftyautolist.csv", kite: ["NIFTY AUTO"] },
  { id: "niftyconsumerdurables", name: "NIFTY CONSUMER DURABLES", group: "Sectoral indices", file: "ind_niftyconsumerdurableslist.csv", kite: ["NIFTY CONSR DURBL", "NIFTY CONSUMER DURABLES"] },
  { id: "niftyenergy", name: "NIFTY ENERGY", group: "Sectoral indices", file: "ind_niftyenergylist.csv", kite: ["NIFTY ENERGY"] },
  { id: "niftyfmcg", name: "NIFTY FMCG", group: "Sectoral indices", file: "ind_niftyfmcglist.csv", kite: ["NIFTY FMCG"] },
  { id: "niftyhealthcare", name: "NIFTY HEALTHCARE", group: "Sectoral indices", file: "ind_niftyhealthcarelist.csv", kite: ["NIFTY HEALTHCARE", "NIFTY HEALTHCARE INDEX"] },
  { id: "niftyit", name: "NIFTY IT", group: "Sectoral indices", file: "ind_niftyitlist.csv", kite: ["NIFTY IT"] },
  { id: "niftymedia", name: "NIFTY MEDIA", group: "Sectoral indices", file: "ind_niftymedialist.csv", kite: ["NIFTY MEDIA"] },
  { id: "niftymetal", name: "NIFTY METAL", group: "Sectoral indices", file: "ind_niftymetallist.csv", kite: ["NIFTY METAL"] },
  { id: "niftyoilgas", name: "NIFTY OIL & GAS", group: "Sectoral indices", file: "ind_niftyoilgaslist.csv", kite: ["NIFTY OIL AND GAS", "NIFTY OIL & GAS"] },
  { id: "niftypharma", name: "NIFTY PHARMA", group: "Sectoral indices", file: "ind_niftypharmalist.csv", kite: ["NIFTY PHARMA"] },
  { id: "niftyprivatebank", name: "NIFTY PRIVATE BANK", group: "Sectoral indices", file: "ind_nifty_privatebanklist.csv", kite: ["NIFTY PVT BANK", "NIFTY PRIVATE BANK"] },
  { id: "niftypsubank", name: "NIFTY PSU BANK", group: "Sectoral indices", file: "ind_niftypsubanklist.csv", kite: ["NIFTY PSU BANK"] },
  { id: "niftyrealty", name: "NIFTY REALTY", group: "Sectoral indices", file: "ind_niftyrealtylist.csv", kite: ["NIFTY REALTY"] },
];
// lists the Watchlist page's groups need beyond the screener's catalogue (29 Nov 2026). No bundled copy: it is read from NSE the
// first time it is opened; until then it is empty and the page says so.
const EXTRA = [{ id: "niftymidcap50", name: "NIFTY MIDCAP 50", group: "Broad market indices", file: "ind_niftymidcap50list.csv", kite: ["NIFTY MIDCAP 50"] }];
const BY_ID = new Map([...CATALOG, ...EXTRA].map((c) => [c.id, c]));

/**
 * The symbols column of an NSE index CSV (EQ series only). Throws when the file does not look
 * like the list it should be: an empty page, an error page, or a count far from the last known.
 * @param expected  the size of the last known list, for the sanity check (optional)
 */
function parseIndexCsv(/** @type {string} */ text, /** @type {number | null} */ expected = null) {
  const lines = String(text || "").replace(/\r/g, "").split("\n").filter(Boolean);
  if (lines.length < 2) throw new Error("empty file");
  const head = lines[0].split(",").map((x) => x.trim().toLowerCase());
  const col = head.indexOf("symbol");
  const ser = head.indexOf("series");
  if (col < 0) throw new Error("no Symbol column");
  /** @type {string[]} */ const out = [];
  for (const l of lines.slice(1)) {
    const cells = l.split(",");
    const s = String(cells[col] || "").trim().toUpperCase();
    if (ser >= 0 && String(cells[ser] || "").trim().toUpperCase() !== "EQ") continue;
    if (SYMBOL_RE.test(s)) out.push(s);
  }
  const list = [...new Set(out)];
  if (list.length < 5) throw new Error(`${list.length} symbols: not an index list`);
  if (expected && (list.length < expected * 0.8 || list.length > expected * 1.2 + 2)) throw new Error(`${list.length} symbols where about ${expected} were expected`);
  return list;
}

/** What changed from one dated list to the next, newest first: [{ date, added, removed }] (the first list has nothing before it). */
function changesOf(/** @type {DatedRow[]} */ dated) {
  /** @type {{ date: string, added: string[], removed: string[] }[]} */ const out = [];
  for (let i = 1; i < (dated || []).length; i += 1) {
    const was = new Set(dated[i - 1].symbols);
    const is = new Set(dated[i].symbols);
    out.unshift({ date: dated[i].from, added: [...is].filter((s) => !was.has(s)).sort(), removed: [...was].filter((s) => !is.has(s)).sort() });
  }
  return out;
}

class IndexList {
  /** @param fetchImpl  null: never read from NSE (tests, simulators) — the copies are used */
  constructor(/** @type {{ dir: string, fetchImpl?: typeof fetch | null, now?: () => number, log?: Log, docs?: () => FileDocs | null }} */ { dir, fetchImpl = null, now = () => Date.now(), log = console, docs = () => null }) {
    this.docs = docs; // () → the records' store (server/docs.js), or null
    this.dir = path.join(dir, "indices");
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    /** @type {Map<string, Promise<unknown>>} */ this._busy = new Map();
    /** @type {Map<string, number>} */ this._triedAt = new Map();
  }

  _file(/** @type {string} */ id) {
    return path.join(this.dir, `${id}.json`);
  }

  _read(/** @type {string} */ id) {
    try {
      const d = JSON.parse(fs.readFileSync(this._file(id), "utf8"));
      if (d && Array.isArray(d.symbols) && d.symbols.length >= 5) return d;
    } catch (_) {
      /* not yet read from NSE */
    }
    return null;
  }

  /** The dated lists of an index, oldest first: [{ from, symbols }]. */
  dated(/** @type {string} */ id = "nifty100") {
    if (!this._dated) this._dated = new Map();
    if (!this._dated.has(id)) {
      let d = null;
      try {
        d = JSON.parse(fs.readFileSync(path.join(this.dir, `${id}-dated.json`), "utf8"));
      } catch (_) {
        /* none kept yet */
      }
      const good = (/** @type {{ from: string, symbols: string[] }[] | null} */ list) => (Array.isArray(list) ? list.filter((x) => x && x.from && Array.isArray(x.symbols)) : []);
      const file = good(d);
      const kept = good(this._copy(id));
      // a new disk has only what was read since: the copy in the database reaches further back
      this._dated.set(id, kept.length && (!file.length || kept[0].from < file[0].from) ? [...kept, ...file.filter((x) => x.from > kept[kept.length - 1].from)] : file);
    }
    return this._dated.get(id);
  }

  /**
   * The dated lists as the database has them; with `v`, written there when they differ.
   * @param {string} id
   * @param {{ from: string, symbols: string[] }[]} [v]
   */
  _copy(id, v) {
    try {
      const docs = this.docs();
      if (!docs) return null;
      const name = `market/members-${id}.json`;
      const has = docs.read(name, null);
      if (v && v.length && JSON.stringify(has) !== JSON.stringify(v)) docs.write(name, v);
      return has;
    } catch (_) {
      return null; // the file still has them
    }
  }

  /** Who came into an index and who left, newest first: [{ date, added, removed }]. The date is the day the new list was first read. */
  changes(/** @type {string} */ id = "nifty100") {
    return changesOf(this.dated(id));
  }

  /** Keeps a list that was read when it differs from the last one kept. */
  _keep(/** @type {string} */ id, /** @type {string[]} */ symbols, /** @type {string} */ date) {
    const all = this.dated(id);
    const last = all[all.length - 1];
    const was = new Set(last ? last.symbols : []);
    if (last && was.size === symbols.length && symbols.every((s) => was.has(s))) return;
    const next = last && date <= last.from ? [...all.slice(0, -1), { from: last.from, symbols }] : [...all, { from: date, symbols }]; // read twice on one day: the later one
    this._write(`${id}-dated.json`, next);
    /** @type {Map<string, unknown>} */ (this._dated).set(id, next);
  }

  _write(/** @type {string} */ name, /** @type {{ from: string, symbols: string[] }[] | { fetchedAt: string, source: string, symbols: string[] }} */ v) {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, name);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(v));
    fs.renameSync(tmp, file);
  }

  /**
   * The members in force on a day (YYYY-MM-DD). Returns { known, from, symbols }: before the first dated list `known` is false and
   * the symbols are today's
   */
  membersOn(/** @type {string} */ date, /** @type {string} */ id = "nifty100") {
    let hit = null;
    for (const x of this.dated(id)) if (x.from <= date) hit = x;
    return hit ? { known: true, from: hit.from, symbols: hit.symbols } : { known: false, from: null, symbols: this.list(id) };
  }

  /** Every stock that was a member at any time since a date, today's included: what a fair measurement has to read. */
  membersSince(/** @type {string} */ date, /** @type {string} */ id = "nifty100") {
    const all = new Set(this.list(id));
    this.dated(id).forEach((/** @type {DatedRow} */ x, /** @type {number} */ i, /** @type {DatedRow[]} */ list) => {
      if (!list[i + 1] || list[i + 1].from > date) for (const s of x.symbols) all.add(s);
    });
    return [...all];
  }

  /** What a measurement from `date` on can say about its stocks: "as of each day", or "today's list". */
  membership(/** @type {string} */ date, /** @type {string} */ id = "nifty100") {
    return this.membersOn(date, id).known ? EACH_DAY : TODAYS;
  }

  /** The indices on offer, grouped as NSE groups them. */
  catalog() {
    return CATALOG.map((c) => ({ id: c.id, name: c.name, group: c.group, count: this.list(c.id).length }));
  }

  has(/** @type {string} */ id) {
    return BY_ID.has(id);
  }

  meta(/** @type {string} */ id) {
    return BY_ID.get(id) || null;
  }

  /** One index's members (array). Starts a weekly re-read in the background when one is due. */
  list(/** @type {string} */ id = RSI_INDEX) {
    if (!BY_ID.has(id)) return [];
    const d = this._read(id);
    const age = d ? this.now() - Date.parse(d.fetchedAt) : Infinity;
    if (age > WEEK) /** @type {Promise<unknown>} */ (this.refresh(id)).catch(() => {});
    return d ? d.symbols : /** @type {Record<string, string[]>} */ (SNAP.indices)[id] || [];
  }

  /** The stocks the RSI search covers (the Nifty 500), as a Set. */
  symbols(/** @type {string} */ id = RSI_INDEX) {
    return new Set(this.list(id));
  }

  /** Every stock in any index of the catalogue: what the daily-history download covers. */
  allSymbols() {
    /** @type {Set<string>} */ const all = new Set();
    for (const c of CATALOG) for (const s of this.list(c.id)) all.add(s);
    return all;
  }

  /** @returns {StatusResult} */
  status(/** @type {string} */ id = RSI_INDEX) {
    const c = /** @type {{ name: string }} */ (BY_ID.get(id));
    const d = this._read(id);
    return d ? { index: c.name, id, count: d.symbols.length, source: "NSE", fetchedAt: d.fetchedAt } : { index: c.name, id, count: (/** @type {Record<string, string[]>} */ (SNAP.indices)[id] || []).length, source: "snapshot", fetchedAt: null, asOf: SNAP.asOf };
  }

  /** Read one list from NSE now (at most one attempt every six hours per list). */
  refresh(/** @type {string} */ id = RSI_INDEX) {
    const c = BY_ID.get(id);
    if (!c || !this.fetch) return Promise.resolve(c ? this.status(id) : null);
    if (this._busy.has(id)) return this._busy.get(id);
    if (this.now() - (this._triedAt.get(id) || 0) < RETRY) return Promise.resolve(this.status(id));
    this._triedAt.set(id, this.now());
    const job = (async () => {
      try {
        const url = BASE + c.file;
        const res = await /** @type {typeof fetch} */ (this.fetch)(url, { headers: { "User-Agent": AGENT, Accept: "text/csv" }, signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`NSE answered ${res.status}`);
        const old = this._read(id);
        const known = (old || { symbols: /** @type {Record<string, string[]>} */ (SNAP.indices)[id] || [] }).symbols.length || null;
        const symbols = parseIndexCsv(await res.text(), known);
        if (old && !this.dated(id).length) this._keep(id, old.symbols, istDate(Date.parse(old.fetchedAt))); // the last one read before lists were dated
        this._write(`${id}.json`, { fetchedAt: new Date(this.now()).toISOString(), source: url, symbols });
        this._keep(id, symbols, istDate(this.now()));
        this._copy(id, this.dated(id));
      } catch (err) {
        this.log.log(`[market] the ${c.name} list could not be read from NSE (${err.message}); keeping the last copy`);
      }
      return this.status(id);
    })().finally(() => this._busy.delete(id));
    this._busy.set(id, job);
    return job;
  }
}

module.exports = { IndexList, parseIndexCsv, CATALOG, EXTRA, RSI_INDEX, BASE, SNAP, TODAYS, EACH_DAY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../types/http").Log} Log */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {NonNullable<ReturnType<IndexList["catalog"]>>[number]} CatalogRow */
/** @typedef {NonNullable<ReturnType<IndexList["status"]>>} StatusOut */
/** @typedef {NonNullable<ReturnType<IndexList["dated"]>>[number]} DatedRow */
/** @typedef {{ index: string, id: string, count: number, source: string, fetchedAt: string | null, asOf?: string }} StatusResult */
