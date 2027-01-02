"use strict";
// Stocks of the Day (29 Nov 2026): the Research tab that names the most eligible NIFTY 500 stocks to trade intraday, long or
// short, keeps every call, checks it and learns. The arithmetic is server/market/daypicks.js; this runs it.
//
//   MORNING   from 8:15 the daily history of every NIFTY 500 stock is read once (average range, volume, levels): the
//             candidates to watch are shown before the open. No call is made before 9:30.
//   SESSION   once a minute all 500 are quoted (two requests); every three minutes the 40 with the most price action, range and
//             volume are read on their 5-minute bars and scored — momentum, VWAP, RSI, MACD, ADX, volume, the levels, and live:
//             futures open interest, the order book, news, delivery, the F&O ban. The best are listed, with a plan and the
//             desk's 5- and 15-minute forecast; a stock that qualifies between 9:30 and 2:45 is RECORDED as a call.
//   CHECK     open calls follow the price through the day; after 3:35 each is settled on 1-minute bars: stop or target first
//             (or the square-off exit), net of costs, the price 5 and 15 minutes later, and whether the forecast was right.
//   LEARN     after the close the model is trained again on a year of the NIFTY 100's 5-minute bars (the robot's stored
//             history) plus these calls; each reason's weight moves with how the calls carrying it actually did. The model ranks
//             the list only while, on sessions it never saw, its picks beat the plain rules'.
//
// It reads the market. It never places, changes or cancels an order, and asks no AI model.

const D = require("./market/daypicks");
const WALL = require("./market/wall");
const RACE = require("./market/race");
const { msOf } = require("./robot/history");
const { levelled } = require("./robot/rescale");
const A = require("./market/asof");
const SNAP = require("./market/index-snapshots.json");
const { cleanGroup } = require("./market/groups");
const O = require("./market/onelist");
const { markWith } = require("./onelist");

const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const BAR = 5 * 60000;
const NEXT = "market/candles/daypicks-next.json"; // the same for the session to come: made after the close, with the session just finished
const STATS = "market/candles/daypicks-stats.json"; // a cache: rebuilt from Zerodha, left out of backups
const LATEST = "daypicks/latest.json";
const MODEL = "daypicks/model.json";
const LEARN = "daypicks/learning.json";
const CALLS = "daypick_calls";
const SECTION = "## What the desk's Stocks of the Day calls have measured (written by itself after each session)";
const SHORTLIST = 40;
const GROUP_SHORT = 3; // 8 Dec 2026: the strongest few of each stock group are read too, so every group has a list
const GROUP_EXTRA = 36; // … but no more than this many extra reads a scan
const TOP = 12;
const FORECASTS = 8;
const SAMPLE_EVERY = 60000;
const SCAN_EVERY = 3 * 60000;
const PREPARE_FROM = 8 * 60 + 15;
const CALL_FROM = 9 * 60 + 30;
const CALL_TO = 14 * 60 + 45;
const SETTLE_FROM = 15 * 60 + 35;
const LEARN_FROM = 15 * 60 + 50;
const MAX_CALLS_DAY = 20;
const TAPE_KEEP = 45;
const RECORD_DAYS = 20;
const DAILY_DAYS = 400; // about a year of sessions: one request a stock
const EPOCHS = 160;
/** A small fixed string hash (FNV-1a), for even thinning that comes out the same every evening. */
function hashOf(/** @type {string} */ str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
const WIDE_MAX = 150000; // 8 Dec 2026: at most this many replayed NIFTY 500 decisions beside the NIFTY 100's (memory)
const CALL_WEIGHT = 5; // one of the desk's own live calls counts as much as five replayed ones

const { num, r2, r3, istDate } = require("./figures");
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const istClock = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 16);
const COSTS = require("./market/costs");
const { onBand } = require("./market/ticks");
const minuteOfDay = D.minuteOfDay;
const { sleep } = require("./heal");
const tick = () => new Promise((r) => setImmediate(r));
const sideWord = (/** @type {number} */ s) => (s > 0 ? "long" : "short");

class DayPicksError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "daypicks", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** @template T */
async function pool(/** @type {T[]} */ items, /** @type {number} */ n, /** @type {(s: T, k: number) => unknown} */ fn) {
  let i = 0;
  const run = async () => {
    while (i < items.length) {
      const k = i;
      i += 1;
      try {
        await fn(items[k], k);
      } catch (_) {
        /* one stock never stops the rest */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

class DayPicks {
  /**
   * @param market          the MarketService (instruments, quotes, history, the clock's mode) — reads only
   * @param history         () → the robot's 5-minute history store (NIFTY 100), for training
   * @param historySymbols  () → the symbols it holds
   * @param setup           the trade setup (futures build-ups, delivery, the F&O ban)
   * @param consensus       the 5- and 15-minute forecast
   */
  constructor(/** @type {ConstructorArgs} */ { market, docs, history = () => null, historySymbols = () => [], universe = null, setup = null, consensus = null, guard = null, playbook = null, isTradingDay = null, now = () => Date.now(), log = console, gapMs = 360, wide = null, wideMax = WIDE_MAX, groups = null, storedDaily = null }) {
    // 8 Dec 2026 (additive): (symbol) → the stock's stored daily bars [{ date, o, h, l, c, v }] (the NIFTY 500 daily store,
    // filled each evening): the morning step reads them instead of asking Zerodha again in market hours, when they are current
    /** @type {((symbol: string) => DailyRow[] | null) | null} */
    this.storedDaily = storedDaily;
    // 8 Dec 2026 (additive): () → [{ id, name, group, symbols }] (market/groups.js), for the "pick from" dropdown
    this.groups = groups;
    // 8 Dec 2026 (additive): () → the NIFTY 500 5-minute shelf (widehistory.js: own() and async bars()), or null
    this.wide = typeof wide === "function" ? wide : () => wide;
    this.wideMax = wideMax;
    /** @type {(() => Promise<Bar[] | null>) | null} */
    this.indexBars = null; // async () → NIFTY 50's stored 5-minute bars (server/index-history.js), set by app.js
    this.market = market;
    this.docs = docs;
    this.history = history;
    this.historySymbols = historySymbols;
    /** @type {(() => string[] | null) | null} */
    this.universeFn = universe;
    /** @type {{ ready: () => Promise<AsOfOut | null> } | null} */
    this.members = null; // server/members.js, set by the app: which stocks counted on which day
    this.setup = setup;
    /** @type {Parameters<typeof markWith>[0]} */
    this.oneList = null; // server/onelist.js: what the other two lists say of a stock, set by app.js
    /** @type {((label: string) => unknown) | null} */
    this.oiWorth = null; // (label) → what it has been worth for the rest of the day (server/oistudy.js), set by app.js
    /** @type {(() => { text: string } | null) | null} */ this.holdOf = null; // "no trade" while the evening's measure of these calls is falling (market/accuracy.js), set by app.js
    /** @type {((symbol: string) => { text: string } | null) | null} */
    this.flagOf = null; // (symbol) → { text } for a stock under the exchange's surveillance (market/surveillance.js), set by app.js
    this.consensus = consensus;
    this.guard = guard;
    this.playbook = playbook;
    this.isTradingDay = isTradingDay || ((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
    this.now = now;
    this.log = log;
    this.gapMs = gapMs;
    /** @type {Map<string, { t: number, last: number, vol: number }[]>} */ this.tape = new Map();
    /** @type {Record<string, Shape>} */ this.quotes = {};
    this.quotesAt = 0;
    this.scanAt = 0;
    /** @type {Job | null} */
    this.job = null; // { kind, step, done, total, startedAt, finishedAt, error }
    /** @type {Set<string>} */ this._busy = new Set();
    this.timer = null;
    this.lastError = "";
  }

  /* ----------------------------------------------------------------------------- the basics */
  universe() {
    let list = null;
    try {
      list = this.universeFn ? this.universeFn() : this.market.indexList ? this.market.indexList.list("nifty500") : null;
    } catch (_) {
      list = null;
    }
    return list && list.length ? list : SNAP.indices.nifty500 || [];
  }

  _connected() {
    return typeof this.market.mode === "function" && this.market.mode() === "kite";
  }

  phase(/** @type {number} */ ms = this.now()) {
    const date = istDate(ms);
    const m = minuteOfDay(ms);
    if (!this.isTradingDay(date)) return { id: "off", date, label: "Market closed today" };
    if (m < 9 * 60 + 15) return { id: "pre", date, label: "Pre-market" };
    if (m <= 15 * 60 + 30) return { id: "open", date, label: "Market open" };
    return { id: "post", date, label: "After the close" };
  }

  model() {
    const m = this.docs.read(MODEL, null);
    // a model judged by an older, looser rule helps nothing until it has been learned and judged again (after the close)
    return m && m.proven && m.proof !== D.PROOF ? { ...m, proven: false } : m;
  }
  _learning() {
    return this.docs.read(LEARN, null) || { factors: {}, days: [] };
  }
  _latest() {
    return this.docs.read(LATEST, null);
  }
  calls() {
    return typeof this.docs.items === "function" ? this.docs.items(CALLS) : [];
  }
  _saveCalls(/** @type {Item[]} */ rows) {
    if (rows.length && typeof this.docs.putItems === "function") this.docs.putItems(CALLS, /** @type {Parameters<FileDocs["putItems"]>[1]} */ (rows));
  }

  _job(/** @type {string} */ kind, /** @type {string} */ step, /** @type {number} */ total = 0) {
    this.job = { kind, step, done: 0, total, startedAt: iso(this.now()), finishedAt: null, error: "" };
    return this.job;
  }
  /**
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} fn
   */
  async _once(key, fn) {
    if (this._busy.has(key)) return null;
    this._busy.add(key);
    try {
      return await fn();
    } catch (err) {
      this.lastError = err && err.message ? err.message : String(err);
      this.log.error(`[daypicks] ${key}: ${this.lastError}`);
      if (this.job && !this.job.finishedAt) {
        this.job.error = this.lastError;
        this.job.finishedAt = iso(this.now());
      }
      throw err;
    } finally {
      this._busy.delete(key);
    }
  }

  /* ----------------------------------------------------------------------------- the morning's daily history */
  _statsDoc() {
    return this.docs.read(STATS, null) || { date: "", map: {}, complete: false };
  }
  /** The newest session that is over. */
  lastDone(/** @type {number} */ ms = this.now()) {
    const p = this.phase(ms);
    if (p.id === "post") return p.date;
    let d = p.date;
    for (let i = 0; i < 15; i += 1) {
      d = new Date(Date.parse(`${d}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
      if (this.isTradingDay(d)) break;
    }
    return d;
  }

  /**
   * 31 Dec 2026: what to watch at the next session, with the session just finished in it. The morning's figures end a session earlier, so from
   * the close until 8:15 the next day the list read the day before: a stock that fell 12% on Friday stood there as a long all weekend.
   * From the stored daily bars (no request), tried every ten minutes until nearly every stock has the finished session.
   */
  async prepareNext() {
    const last = this.lastDone();
    const was = this.docs.read(NEXT, null);
    if (typeof this.storedDaily !== "function" || (was && was.date === last && was.complete)) return;
    if (this._nextTriedAt && this.now() - this._nextTriedAt < 10 * 60000) return;
    this._nextTriedAt = this.now();
    const uni = this.universe();
    /** @type {Record<string, St>} */ const map = {};
    for (let i = 0; i < uni.length; i += 1) {
      const days = this.storedDaily(uni[i]) || [];
      if (days.length >= 15 && days[days.length - 1].date === last) map[uni[i]] = /** @type {St} */ (D.dayStats(days.slice(-(DAILY_DAYS + 5)).map((/** @type {Shape2} */ d) => ({ t: d.date, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v }))));
      if (i % 25 === 24) await new Promise((r) => setImmediate(r));
    }
    const n = Object.keys(map).length;
    if (n && n >= uni.length / 2) this.docs.write(NEXT, { date: last, map, complete: n >= uni.length * 0.95 });
  }

  statsReady() {
    const s = this._statsDoc();
    return s.date === istDate(this.now()) && s.complete;
  }

  /**
   * A year of one stock's daily candles: one request, kept only in memory (the desk's own daily reader asks for ten years and keeps
   * a file per stock — too much for 500 stocks every morning). A "too many requests" answer waits and asks once more.
   */
  async _daily(/** @type {string} */ symbol) {
    const now = this.now();
    const it = await this.market._instrument(symbol);
    for (let attempt = 0; ; attempt += 1) {
      try {
        return /** @type {DayBar[]} */ (await this.market._call(/** @type {Call} */ (/** @type {unknown} */ ((/** @type {Kite} */ k) => k.historical(String(it.t), "day", new Date(now - DAILY_DAYS * DAY), new Date(now))))));
      } catch (err) {
        if (err && err.status === 429 && attempt < 2) await sleep(2500);
        else throw err;
      }
    }
  }

  /** Every stock's daily candles, read once a day (resumes after an interruption). */
  prepare() {
    return this._once("prepare", async () => {
      // 8 Dec 2026: with the stored daily bars it can start before Zerodha connects (the rest waits for the connection)
      if (!this._connected() && typeof this.storedDaily !== "function") throw new DayPicksError("Stocks of the Day needs the Zerodha connection (log in to Kite on the Desk).", "not_connected", 409);
      const today = istDate(this.now());
      let doc = this._statsDoc();
      if (doc.date !== today) doc = { date: today, map: {}, complete: false };
      if (doc.complete || this.now() < (this._prepareAfter || 0)) return doc;
      const uni = this.universe();
      const need = uni.filter((/** @type {string} */ s) => !(s in doc.map));
      const job = this._job("prepare", "Reading each stock's daily history", uni.length);
      job.done = uni.length - need.length;
      let since = 0;
      // the session before today: the stored bars must reach it to stand in for Zerodha's
      let prev = today;
      for (let i = 0; i < 15; i += 1) {
        prev = new Date(Date.parse(`${prev}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
        if (this.isTradingDay(prev)) break;
      }
      const stored = (/** @type {string} */ sym) => {
        if (typeof this.storedDaily !== "function") return null;
        try {
          const days = this.storedDaily(sym);
          if (!days || days.length < 15 || days[days.length - 1].date < prev) return null;
          return days.slice(-(DAILY_DAYS + 5)).map((/** @type {Shape2} */ d) => ({ t: d.date, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v }));
        } catch (_) {
          return null;
        }
      };
      // stocks whose stored bars are current are done at once, with no request
      let fromStore = 0;
      /** @type {string[]} */ const ask = [];
      const retryStore = !this._storeTriedAt || this.now() - this._storeTriedAt > 10 * 60000;
      if (retryStore) this._storeTriedAt = this.now();
      for (const s of need) {
        if (!retryStore) {
          ask.push(s);
          continue;
        }
        const c = stored(s);
        if (c) {
          doc.map[s] = D.dayStats(c.filter((/** @type {DayBar} */ x) => String(x.t).slice(0, 10) < today));
          fromStore += 1;
          job.done += 1;
        } else ask.push(s);
      }
      doc.fromStore = (doc.fromStore || 0) + fromStore;
      if (fromStore) this.docs.write(STATS, doc);
      if (!this._connected()) {
        if (!ask.length) {
          doc.complete = true;
          this.docs.write(STATS, doc);
        }
        job.finishedAt = iso(this.now());
        if (ask.length && !fromStore && !Object.keys(doc.map).length) throw new DayPicksError("Stocks of the Day needs the Zerodha connection (log in to Kite on the Desk).", "not_connected", 409);
        return doc;
      }
      /** @type {string[]} */ const failed = [];
      const readOne = async (/** @type {string} */ s) => {
        const candles = await this._daily(s);
        doc.map[s] = D.dayStats((candles || []).filter((/** @type {DayBar} */ c) => String(c.t).slice(0, 10) < today));
      };
      await pool(ask, 2, async (s) => {
        try {
          await readOne(s);
        } catch (_) {
          failed.push(s);
        }
        job.done += 1;
        since += 1;
        if (since >= 40) {
          since = 0;
          this.docs.write(STATS, doc);
        }
        if (this.gapMs) await sleep(this.gapMs);
      });
      // 31 Dec 2026: one lost answer left a stock out of the day's picks. Asked once more; when many still fail (Zerodha is not
      // answering) nothing is called complete, and the next look asks for the rest
      /** @type {string[]} */ const still = [];
      if (failed.length < ask.length || ask.length < 3) await pool(failed, 2, (s) => readOne(s).catch(() => still.push(s)));
      else still.push(...failed);
      if (still.length > Math.max(5, uni.length * 0.1)) {
        this.docs.write(STATS, doc);
        job.finishedAt = iso(this.now());
        this._prepareAfter = this.now() + 5 * 60000;
        return doc;
      }
      for (const s of still) doc.map[s] = null;
      doc.complete = true;
      this.docs.write(STATS, doc);
      job.finishedAt = iso(this.now());
      return doc;
    });
  }

  /* ----------------------------------------------------------------------------- the minute tape */
  /** One quote of all 500 (and the NIFTY), kept a minute apart. */
  async sample() {
    const uni = this.universe();
    const keys = ["NSE:NIFTY 50", "BSE:SENSEX", ...uni.map((/** @type {string} */ s) => `NSE:${s}`)];
    const now = this.now();
    /** @type {Record<string, Shape>} */ const out = {};
    for (let i = 0; i < keys.length; i += 400) {
      const part = /** @type {Record<string, Shape>} */ (await this.market._call(/** @type {Call} */ (/** @type {unknown} */ ((/** @type {Kite} */ k) => k.quotes(keys.slice(i, i + 400))))));
      for (const [k, v] of Object.entries(part || {})) out[k.replace(/^(NSE|BSE):/, "")] = v;
    }
    this.quotes = out;
    this.quotesAt = now;
    for (const [s, q] of Object.entries(out)) {
      if (!q || !num(q.last)) continue;
      const t = this.tape.get(s) || [];
      t.push({ t: now, last: q.last, vol: q.volume || 0 });
      if (t.length > TAPE_KEEP) t.splice(0, t.length - TAPE_KEEP);
      this.tape.set(s, t);
    }
    return Object.keys(out).length;
  }

  /** The move in % over the last `mins` from the tape (null without a sample old enough). */
  _tapeMove(/** @type {string} */ symbol, /** @type {number} */ mins) {
    const t = this.tape.get(symbol);
    if (!t || t.length < 2) return null;
    const last = t[t.length - 1];
    const want = last.t - mins * 60000;
    let ref = null;
    for (const x of t) {
      if (x.t <= want + 45000) ref = x;
      else break;
    }
    return ref && ref.last ? ((last.last - ref.last) / ref.last) * 100 : null;
  }

  /**
   * The market as the average stock saw it. `fromOpen` and `r15` are of the very stocks the model learned the market from (the stored NIFTY
   * 100; 2 Jan 2027: they were of all 500, whose small stocks move on their own); what the page calls the average stock is of all.
   */
  _market() {
    const core = new Set(this.historySymbols());
    let coreSum = 0;
    let coreN = 0;
    let core15 = 0;
    let coreN15 = 0;
    let sum = 0;
    let n = 0;
    let s15 = 0;
    let n15 = 0;
    let adv = 0;
    let dec = 0;
    for (const s of this.universe()) {
      const q = this.quotes[s];
      if (!q || !num(q.last)) continue;
      if (num(q.open) && q.open > 0) {
        const move = (q.last / q.open - 1) * 100;
        sum += move;
        n += 1;
        if (core.has(s)) {
          coreSum += move;
          coreN += 1;
        }
      }
      if (num(q.prevClose) && q.prevClose > 0) {
        if (q.last > q.prevClose) adv += 1;
        else if (q.last < q.prevClose) dec += 1;
      }
      const m = this._tapeMove(s, 15);
      if (num(m)) {
        s15 += m;
        n15 += 1;
        if (core.has(s)) {
          core15 += m;
          coreN15 += 1;
        }
      }
    }
    const nifty = this.quotes["NIFTY 50"];
    const all = { fromOpen: n ? sum / n : 0, r15: n15 ? s15 / n15 : 0 };
    return { fromOpen: coreN >= 20 ? coreSum / coreN : all.fromOpen, r15: coreN15 >= 20 ? core15 / coreN15 : all.r15, all, adv, dec, flat: Math.max(0, n - adv - dec), priced: n, nifty: nifty ? { last: nifty.last, changePct: r2(nifty.changePct) } : null, sensex: this.quotes.SENSEX ? { last: this.quotes.SENSEX.last, changePct: r2(this.quotes.SENSEX.changePct) } : null };
  }

  /* ----------------------------------------------------------------------------- the scan */
  /** The quick first pass on quotes alone: price action, range, volume, the last 15 minutes. */
  _preScore(/** @type {string} */ symbol, /** @type {St} */ st, /** @type {Shape} */ q, /** @type {number} */ slot) {
    if (!st || !q || !num(q.last) || !(q.last >= D.ELIGIBLE.price) || !(st.turnoverCr >= D.ELIGIBLE.turnoverCr) || !(st.atrPct >= D.ELIGIBLE.atrPct)) return null;
    if ((num(q.upperCircuit) && q.upperCircuit > 0 && q.last >= q.upperCircuit * 0.995) || (num(q.lowerCircuit) && q.lowerCircuit > 0 && q.last <= q.lowerCircuit * 1.005)) return null;
    // daily figures of another price scale (a split or a bonus the filings did not name) read as a fall of half: no call on them (1 Jan 2027)
    if (num(q.prevClose) && q.prevClose > 0 && Math.abs(st.prevClose / q.prevClose - 1) > 0.05) return null;
    const move = num(q.open) && q.open > 0 ? Math.abs(q.last / q.open - 1) * 100 : 0;
    const gap = num(q.open) && st.prevClose ? Math.abs(q.open / st.prevClose - 1) * 100 : 0;
    const range = num(q.high) && num(q.low) ? ((q.high - q.low) / q.last) * 100 : 0;
    const share = D.CUM_SHARE[Math.max(0, Math.min(74, slot))];
    const rvol = st.avgVol > 0 && share > 0 ? (q.volume || 0) / (st.avgVol * share) : 0;
    const m15 = Math.abs(this._tapeMove(symbol, 15) || 0);
    return (1.2 * move) / st.atrPct + (0.6 * range) / st.atrPct + 0.5 * Math.min(rvol, 4) + (0.3 * gap) / st.atrPct + (4 * m15) / st.atrPct;
  }

  async _bars(/** @type {string} */ symbol, /** @type {number} */ now) {
    const it = await this.market._instrument(symbol);
    const raw = /** @type {DayBar[]} */ (await this.market._call(/** @type {Call} */ (/** @type {unknown} */ ((/** @type {Kite} */ k) => k.historical(String(it.t), "5minute", new Date(now - 9 * DAY), new Date(now))))));
    return (raw || []).map((/** @type {DayBar} */ b) => ({ t: msOf(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })).filter((/** @type {Bar} */ b) => Number.isFinite(b.t) && b.t + BAR <= now);
  }

  _liveContext(/** @type {string} */ symbol, /** @type {Shape} */ q) {
    let tags = null;
    try {
      tags = this.setup ? this.setup.forStock(symbol) : null;
    } catch (_) {
      tags = null;
    }
    let news = null;
    try {
      const market = /** @type {Feeds} */ (this.market);
      const n = market.social ? market.social.forSymbol(symbol, { hours: 18 }) : null;
      if (n && n.mentions) news = { sentiment: n.sentiment, high: n.high, title: n.items && n.items[0] ? n.items[0].title : "" };
    } catch (_) {
      news = null;
    }
    const buy = q && q.buyQty;
    const sell = q && q.sellQty;
    return {
      build: tags && tags.live ? { ...tags.live, ...(this.oiWorth && Math.abs(tags.live.oiChangePct || 0) >= 2 ? { measured: this.oiWorth(tags.live.kind) } : {}) } : null,
      prevBuild: tags ? tags.prev || null : null,
      banned: Boolean(tags && tags.banned),
      highDelivery: tags ? tags.highDelivery || null : null,
      buyShare: num(buy) && num(sell) && buy + sell > 0 ? buy / (buy + sell) : null,
      news,
      factors: this._learning().factors || {},
    };
  }

  /** Read one stock in full at this moment. */
  async _read(/** @type {string} */ symbol, /** @type {St} */ st, /** @type {Shape} */ q, /** @type {MarketOut} */ mkt, /** @type {number} */ now) {
    const bars = await this._bars(symbol, now);
    if (bars.length < 30) return null;
    const A = D.analyse(bars);
    const i = bars.length - 1;
    const today = istDate(now);
    if (A.date[i] !== today) return null;
    /** @type {CumBySlotOut[]} */ const earlier = [];
    for (let k = 0; k < i; k += 1) {
      if (A.start[k] !== k || A.date[k] === today) continue;
      let z = k;
      while (z + 1 < bars.length && A.start[z + 1] === k) z += 1;
      earlier.push(D.cumBySlot(A, k, z));
    }
    const r = D.readAt(A, i, st, /** @type {Parameters<typeof D.readAt>[3]} */ (/** @type {unknown} */ ({ mkt, usual: D.usualCumOf(earlier, A.slot[i]), price: q.last, earlier })));
    return r;
  }

  _item(/** @type {string} */ symbol, /** @type {ReadOut} */ r, /** @type {Shape} */ q, /** @type {Stored | null} */ model) {
    const live = this._liveContext(symbol, q);
    const circuit = (num(q.upperCircuit) && q.upperCircuit > 0 && q.last >= q.upperCircuit * 0.995) || (num(q.lowerCircuit) && q.lowerCircuit > 0 && q.last <= q.lowerCircuit * 1.005);
    const flag = this.flagOf ? this.flagOf(symbol) : null; // one with a call earlier today is still read
    const got = /** @type {Got} */ (/** @type {unknown} */ (r));
    const el = flag ? { ok: false, why: flag.text } : D.eligible(got, { circuit });
    const best = D.bestSide(got, /** @type {Parameters<typeof D.bestSide>[1]} */ (/** @type {unknown} */ (live)));
    const levels = D.levelsFor(r);
    const plan = /** @type {Plan} */ (/** @type {unknown} */ (D.planFor(got, best.side, levels, symbol)));
    // 29 Dec 2026: how often a target that far comes before a stop that near, for a call with no edge (market/race.js)
    const at = this.now();
    const usual = r.stats.atrPct / 100;
    const reach = WALL.reachFrom(usual, /** @type {number} */ (num(r.rangeAtr) ? r.rangeAtr * usual : null), Math.floor(((at + 5.5 * 3600000) % 86400000) / 60000), istDate(at));
    const own = /** @type {DayPicks & { raceTable?: () => Parameters<typeof RACE.odds>[2] }} */ (this); // the app gives it raceTable
    const table = own.raceTable ? own.raceTable() : undefined;
    const first = reach ? RACE.odds(/** @type {Parameters<typeof RACE.odds>[0]} */ (/** @type {unknown} */ (plan)), reach, table) : null;
    const second = reach ? RACE.odds(/** @type {Parameters<typeof RACE.odds>[0]} */ (/** @type {unknown} */ ({ ...plan, target: plan.target2 })), reach, table) : null;
    if (first && second) plan.odds = { target: first.target, stop: first.stop, target2: second.target };
    const x = D.vector(got, best.side);
    const p = model && model.model ? D.predict(model.model, x) : null;
    const proven = Boolean(model && model.proven && p !== null);
    const band = D.bandOf(best.score);
    const past = model && model.bands ? model.bands.find((/** @type {Stored} */ b) => b.id === band.id) : null;
    return {
      symbol,
      side: sideWord(best.side),
      score: best.score,
      margin: best.margin,
      eligible: el.ok && plan.ok !== false,
      why: el.ok && plan.ok === false ? "even a strong run from here would earn less than 1.5 times what it risks" : el.why,
      rank: 0,
      rankScore: proven ? 0.5 * best.score + 50 * /** @type {number} */ (p) : best.score,
      chance: p === null ? null : Math.round(p * 100),
      chanceProven: proven,
      band: { id: band.id, label: band.label, past: past && past.n ? { n: past.n, winPct: past.winPct, avgR: past.avgR, up5Pct: past.up5Pct, up15Pct: past.up15Pct } : null },
      price: r.price,
      changePct: r2(r.changePct),
      data: {
        fromOpenPct: r2(r.fromOpenPct),
        mom5Pct: r2(r.mom5Pct),
        mom15Pct: r2(r.mom15Pct),
        mom60Pct: r2(r.mom60Pct),
        gapPct: r2(r.gapPct),
        vwap: r2(r.vwap),
        vsVwapPct: r2(r.vsVwapPct),
        rsi: r2(r.rsi),
        macdHist: r3(r.macdHist),
        macdSlope: r3(r.macdSlope),
        adx: r2(r.adx),
        pdi: r2(r.pdi),
        mdi: r2(r.mdi),
        rvol: r2(r.rvol),
        surge: r2(r.surge),
        rangeAtr: r2(r.rangeAtr),
        atrPct: r.stats.atrPct,
        dayHigh: r.dayHigh,
        dayLow: r.dayLow,
        turnoverCr: r.stats.turnoverCr,
        buyShare: r3(live.buyShare),
        build: live.build ? { kind: live.build.kind, oiChangePct: live.build.oiChangePct } : null,
        banned: live.banned,
      },
      plan,
      levels,
      reasons: best.reasons.slice(0, 7),
      against: best.against.slice(0, 5),
      tags: best.reasons.map((/** @type {{ id: string, pts: number, text: string }} */ x2) => x2.id),
      x: x.map((v) => r3(v)),
      sideNum: best.side,
      forecast: /** @type {Item["forecast"]} */ (null),
    };
  }

  async _forecast(/** @type {Item} */ item) {
    if (!this.consensus || typeof this.consensus.view !== "function") return null;
    const v = await Promise.race([this.consensus.view(item.symbol), new Promise((r) => setTimeout(() => r(null), 10000))]).catch(() => null);
    if (!v || v.available === false || !Array.isArray(v.horizons)) return null;
    const pick = (/** @type {string} */ key) => {
      const h = v.horizons.find((/** @type {Shape4} */ x) => x.key === key);
      return h ? { minutes: h.minutesAhead, price: h.price, low: h.low, high: h.high, pct: h.pct, pUp: h.pUp, lean: h.lean, tier: h.tier } : null;
    };
    return { h5: pick("5"), h15: pick("15"), offForm: Boolean(v.offForm) };
  }

  /** Whether today has its own list yet (the AI review is made afresh when it first appears). */
  stage() {
    const l = this._latest();
    return l && l.date === istDate(this.now()) && l.list.length ? "list" : "watch";
  }

  /** The full ranking now. */
  scan(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    return this._once("scan", async () => {
      if (!this._connected()) throw new DayPicksError("Stocks of the Day needs the Zerodha connection (log in to Kite on the Desk).", "not_connected", 409);
      if (!this.statsReady()) {
        await this.prepare();
        if (!this.statsReady()) return null;
      }
      const now = this.now();
      const p = this.phase(now);
      if (p.id !== "open") return null;
      if (now - this.quotesAt > SAMPLE_EVERY) await this.sample();
      const stats = this._statsDoc().map;
      const slot = D.slotOf(now);
      const mkt = this._market();
      /** @type {{ symbol: string, sc: number }[]} */ const pre = [];
      for (const s of this.universe()) {
        if (this.flagOf && this.flagOf(s)) continue;
        const sc = this._preScore(s, stats[s], this.quotes[s], slot);
        if (sc !== null) pre.push({ symbol: s, sc });
      }
      pre.sort((a, b) => b.sc - a.sc);
      // the strongest on quotes, and every stock with a call today (they keep being read)
      const today = p.date;
      const open = this.calls().filter((c) => c.date === today).map((c) => c.symbol);
      const short = [...new Set([...pre.slice(0, SHORTLIST).map((x) => x.symbol), ...open])].filter((s) => stats[s] && this.quotes[s]);
      // 8 Dec 2026: the strongest few of each stock group too (bounded), so a group chosen on the page has stocks read
      const groupList = this._groupList();
      if (groupList.length) {
        const inShort = new Set(short);
        let room = GROUP_EXTRA;
        for (const g of groupList) {
          if (room <= 0) break;
          const mem = new Set(g.symbols);
          let n = 0;
          for (const x of pre) {
            if (n >= GROUP_SHORT || room <= 0) break;
            if (!mem.has(x.symbol)) continue;
            n += 1;
            if (inShort.has(x.symbol) || !stats[x.symbol] || !this.quotes[x.symbol]) continue;
            inShort.add(x.symbol);
            short.push(x.symbol);
            room -= 1;
          }
        }
      }
      const model = this.model();
      /** @type {ItemOut[]} */ const items = [];
      const job = this._job("scan", "Reading the 5-minute bars of the shortlist", short.length);
      await pool(short, 2, async (s) => {
        const r = await this._read(s, stats[s], this.quotes[s], mkt, now);
        if (r) items.push(this._item(s, r, this.quotes[s], model));
        job.done += 1;
        if (this.gapMs) await sleep(this.gapMs);
      });
      items.sort((a, b) => b.rankScore - a.rankScore);
      const qualify = items.filter((x) => x.eligible && x.score >= D.MIN_CALL && x.margin >= D.MIN_MARGIN);
      const list = qualify.slice(0, TOP).map((x, i) => ({ ...x, rank: i + 1 }));
      const listed = new Set(list.map((x) => x.symbol));
      const watch = items.filter((x) => x.eligible && !listed.has(x.symbol) && x.score >= 30).slice(0, 8);
      await pool(list.slice(0, FORECASTS), 3, async (x) => {
        x.forecast = await this._forecast(x);
      });
      this._recordCalls(list, this.now());
      const strip = (/** @type {Item} */ x) => {
        const { x: _x, sideNum: _s, ...rest } = x;
        return rest;
      };
      const snap = {
        at: iso(now),
        date: today,
        clock: istClock(now),
        trigger,
        market: { avgFromOpenPct: r2(mkt.all.fromOpen), avg15Pct: r2(mkt.all.r15), adv: mkt.adv, dec: mkt.dec, flat: mkt.flat, nifty: mkt.nifty, sensex: mkt.sensex },
        counts: { universe: this.universe().length, priced: mkt.priced, liquid: pre.length, read: items.length, qualified: qualify.length },
        list: list.map(strip),
        watch: watch.map((x) => ({ symbol: x.symbol, side: x.side, score: x.score, price: x.price, changePct: x.changePct, why: x.reasons[0] ? x.reasons[0].text : x.why })),
        modelUsed: Boolean(model && model.proven),
      };
      // 8 Dec 2026: the same ranking cut to each stock group (no extra rules: the qualified stocks of the group, in order)
      if (groupList.length) {
        /** @type {Record<string, unknown>} */ const extra = {};
        const cut = /** @type {Cut} */ (/** @type {unknown} */ (snap));
        cut.groups = {};
        for (const g of groupList) {
          const mem = new Set(g.symbols);
          const mine = qualify.filter((x) => mem.has(x.symbol)).slice(0, TOP);
          cut.groups[g.id] = { name: g.name, members: mem.size, read: items.filter((x) => mem.has(x.symbol)).length, list: mine.map((x) => x.symbol) };
          for (const x of mine) if (!listed.has(x.symbol) && !extra[x.symbol]) extra[x.symbol] = strip(x);
        }
        cut.extra = extra;
      }
      this.docs.write(LATEST, snap);
      this.scanAt = now;
      job.finishedAt = iso(this.now());
      return snap;
    });
  }

  _recordCalls(/** @type {Item[]} */ list, /** @type {number} */ now) {
    const m = minuteOfDay(now);
    if (m < CALL_FROM || m > CALL_TO) return [];
    const today = istDate(now);
    const have = this.calls().filter((c) => c.date === today);
    const ids = new Set(have.map((c) => c.id));
    let room = MAX_CALLS_DAY - have.length;
    /** @type {Item[]} */ const made = [];
    for (const x of list) {
      if (room <= 0) break;
      const id = `${today}|${x.symbol}|${x.side}`;
      if (ids.has(id)) continue;
      // 2 Jan 2027: the call exists from this moment, at this moment's price. It was given the time and the price of half a minute before, when
      // the bars were not read yet, so what the stock did meanwhile counted as the call's own gain. The plan moves with the price
      const tick = typeof this.market._liveQuote === "function" ? this.market._liveQuote(x.symbol) : null;
      const shift = tick && tick.last > 0 && num(x.price) ? tick.last - x.price : 0;
      const moved = (/** @type {number | undefined} */ p) => (shift && num(p) ? onBand(p + shift) : p);
      made.push(/** @type {Item} */ (/** @type {unknown} */ ({
        id,
        date: today,
        symbol: x.symbol,
        side: /** @type {number} */ (x.sideNum),
        at: now,
        clock: istClock(now),
        entry: moved(x.plan.entry),
        stop: moved(x.plan.stop),
        target: moved(x.plan.target),
        target2: moved(x.plan.target2),
        score: x.score,
        chance: x.chance,
        x: x.x,
        tags: x.tags,
        forecast: x.forecast ? { h5: x.forecast.h5 ? { lean: x.forecast.h5.lean, pUp: x.forecast.h5.pUp, price: x.forecast.h5.price } : null, h15: x.forecast.h15 ? { lean: x.forecast.h15.lean, pUp: x.forecast.h15.pUp, price: x.forecast.h15.price } : null } : null,
        outcome: null,
        live: { last: /** @type {number} */ (x.price) + shift, r: 0, hit: null },
      })));
      room -= 1;
    }
    this._saveCalls(made);
    return made;
  }

  /** Open calls follow the price (provisional: the 1-minute bars settle them after the close). */
  track() {
    const today = istDate(this.now());
    const changed = [];
    for (const c of this.calls()) {
      if (c.date !== today || c.outcome) continue;
      const q = this.quotes[c.symbol];
      if (!q || !num(q.last)) continue;
      const risk = Math.abs(c.entry - c.stop) || 1;
      const r = r2(((q.last - c.entry) * c.side) / risk);
      let hit = c.live ? c.live.hit : null;
      if (!hit) {
        if ((q.last - c.stop) * c.side <= 0) hit = "stop";
        else if ((q.last - c.target) * c.side >= 0) hit = "target";
      }
      if (!c.live || c.live.last !== q.last || c.live.hit !== hit) changed.push({ ...c, live: { last: q.last, r, hit, at: this.now() } });
    }
    this._saveCalls(changed);
    return changed.length;
  }

  /* ----------------------------------------------------------------------------- settling */
  /** Check every unsettled call of a finished session on 1-minute bars. */
  settle() {
    return this._once("settle", async () => {
      if (!this._connected()) return 0;
      const now = this.now();
      const today = istDate(now);
      const due = this.calls().filter((c) => !c.outcome && (c.date < today || (c.date === today && minuteOfDay(now) >= SETTLE_FROM)));
      if (!due.length) return 0;
      const job = this._job("settle", "Checking each call on its 1-minute bars", due.length);
      /** @type {Item[]} */ const done = [];
      await pool(due, 2, async (c) => {
        const endOfDay = Date.parse(`${c.date}T15:30:00+05:30`);
        const bars = await this.market.minuteBarsBetween(c.symbol, c.at - 60000, endOfDay);
        if (bars && bars.length) {
          const o = D.outcome(bars, { side: c.side, entry: c.entry, stop: c.stop, target: c.target, at: c.at }, { len: 60000, costPct: COSTS.roundTripPct({ symbol: c.symbol, min: minuteOfDay(c.at) }) }); // at the stock's own cost, as it was planned (1 Jan 2027)
          const fc = (/** @type {H5 | null} */ h, /** @type {number | null | undefined} */ ret) => (h && h.lean && h.lean !== "none" && num(ret) && ret !== 0 /* no move: neither right nor wrong (1 Jan 2027: it counted as right for "down") */ ? (h.lean === "up") === ret * c.side > 0 : null);
          done.push({ ...c, outcome: { ...o, fc5: c.forecast ? fc(c.forecast.h5, o.ret5) : null, fc15: c.forecast ? fc(c.forecast.h15, o.ret15) : null, checkedAt: iso(this.now()) } });
        } else if (c.date < istDate(now - 6 * DAY)) done.push({ ...c, outcome: { result: "unchecked", netR: null, win: null } });
        job.done += 1;
        if (this.gapMs) await sleep(this.gapMs);
      });
      this._saveCalls(done);
      job.finishedAt = iso(this.now());
      if (done.length) {
        this._learnFactors();
        this._teach();
      }
      return done.length;
    });
  }

  /**
   * NIFTY's own move while each settled call was open, once NIFTY's bars of that day are stored (the evening's top-up): a list is only
   * good at picking if its calls do better than the market they were made in (30 Dec 2026). Looked for at most every 15 minutes.
   */
  async besideMarket() {
    const now = this.now();
    if (!this.indexBars || (this._besideAt && now - this._besideAt < 15 * 60000)) return 0;
    const due = this._settled(60).filter((c) => c.outcome.market === undefined && num(c.outcome.exit) && num(c.outcome.minutes));
    if (!due.length) return 0;
    this._besideAt = now;
    const bars = (await this.indexBars()) || [];
    const done = due.map((c) => ({ ...c, outcome: { ...c.outcome, market: D.marketOver(bars, c.at, c.outcome.minutes) } })).filter((c) => num(c.outcome.market));
    this._saveCalls(done);
    return done.length;
  }

  /* ----------------------------------------------------------------------------- learning */
  _settled(/** @type {number} */ days = 120) {
    const edge = istDate(this.now() - days * DAY);
    return this.calls().filter((c) => c.date >= edge && c.outcome && num(c.outcome.netR));
  }

  /**
   * Each reason's weight follows how the calls carrying it really did: once 30 have, over 20 sessions or more, and only when the
   * difference is beyond three times its own error by whole sessions. (30 Dec 2026: at 10 sessions and twice the error, one of some
   * twenty reasons moved the score by luck alone.)
   */
  _learnFactors() {
    const list = this._settled();
    if (list.length < 40) return this._learning().factors;
    const avg = list.reduce((a, c) => a + c.outcome.netR, 0) / list.length;
    /** @type {Record<string, Stored[]>} */ const by = {};
    for (const c of list) for (const t of new Set(c.tags || [])) (by[t] || (by[t] = [])).push(c);
    /** @type {Record<string, number>} */ const factors = {};
    for (const [t, xs] of Object.entries(by)) {
      if (xs.length < 30) continue;
      const m = xs.reduce((a, c) => a + c.outcome.netR, 0) / xs.length;
      /** @type {Map<string, number>} */ const days = new Map();
      for (const c of xs) days.set(c.date, (days.get(c.date) || 0) + (c.outcome.netR - m));
      const error = Math.sqrt([...days.values()].reduce((a, x) => a + x * x, 0)) / xs.length;
      if (days.size < 20 || Math.abs(m - avg) <= 3 * error) continue;
      factors[t] = r2(Math.max(0.6, Math.min(1.4, 1 + (m - avg) * 0.8)));
    }
    const doc = this._learning();
    doc.factors = factors;
    doc.updatedAt = iso(this.now());
    doc.on = list.length;
    this.docs.write(LEARN, doc);
    return factors;
  }

  _teach() {
    if (!this.playbook || typeof this.playbook.setSection !== "function") return;
    const r = this.record();
    if (r.total.n < 30) return;
    const lines = [`${r.total.n} Stocks of the Day calls over ${r.days.length} sessions: ${r.total.winPct}% made money after costs, ${r.total.avgR}R a call; the price was the call's way after 5 minutes ${r.total.up5Pct}% and after 15 minutes ${r.total.up15Pct}% of the time.`];
    if (r.longs.n && r.shorts.n) lines.push(`Longs ${r.longs.winPct}% (${r.longs.avgR}R), shorts ${r.shorts.winPct}% (${r.shorts.avgR}R).`);
    lines.push("Counted from the desk's own calls, not promised.");
    try {
      this.playbook.setSection(SECTION, lines.map((l) => `- ${l}`).join("\n"));
    } catch (_) {
      /* the record stays in the database */
    }
  }

  /** Train on the stored year of the NIFTY 100's 5-minute bars (and the desk's own calls), keeping the newest quarter unseen. */
  /** @returns {Promise<{ samples: number, proven: boolean, wide?: boolean } | { busy: boolean } | null>} */
  train(/** @type {{ trigger?: string }} */ { trigger = "itself" } = {}) {
    if (this._busy.has("train")) return Promise.resolve({ busy: true });
    const wait = this.guard && typeof this.guard.wait === "function" ? this.guard.wait("daypicks-train", trigger) : "";
    if (wait) return Promise.reject(new DayPicksError(`Training waits: ${wait}.`, "deferred", 409));
    const store = this.history();
    const symbols = this.historySymbols().filter(Boolean);
    if (!store || !symbols.length) return Promise.reject(new DayPicksError("There is no stored history to learn from yet: the NIFTY 100's 5-minute history is downloaded under Paper trading (it needs Zerodha).", "no_history", 409));
    const run = this._once("train", () => this._train(store, symbols, trigger));
    return this.guard && typeof this.guard.track === "function" ? this.guard.track("daypicks-train", trigger, run) : run;
  }

  /** @returns {Promise<{ samples: number, proven: boolean, wide?: boolean }>} */
  async _train(/** @type {{ bars: (s: string) => Bar[], record: (s: unknown) => unknown } | HistoryStore} */ store, /** @type {string[]} */ symbols, /** @type {string} */ trigger) {
    const job = this._job("train", "Reading the market of each past day", symbols.length);
    /** @type {Map<string, Proxy>} */ const proxy = new Map();
    /** @type {string[]} */ const stocks = [];
    for (const s of symbols) {
      const bars = levelled(store.bars(s) || []);
      if (bars && bars.length > 75 * 20) {
        D.addToMarket(proxy, D.analyse(bars));
        stocks.push(s);
      }
      job.done += 1;
      await tick();
    }
    if (!stocks.length) throw new DayPicksError("The stored history is too short to learn from yet.", "no_history", 409);
    job.step = "Replaying every past decision";
    job.done = 0;
    job.total = stocks.length;
    // 31 Dec 2026: a past day counts only the stocks that counted that day (server/members.js), not today's list of winners
    const view = this.members ? await this.members.ready() : null;
    const counts = (/** @type {string} */ s) => (/** @type {Shape5} */ x) => !view || view.member(s, x.date);
    /** @type {Shape5[]} */ let samples = [];
    for (const s of stocks) {
      samples = samples.concat(/** @type {Shape5[]} */ (/** @type {unknown} */ (D.replayStock(s, levelled(store.bars(s)), proxy))).filter(counts(s)));
      job.done += 1;
      await tick();
    }
    const past = await this._pastMembers({ view, stocks, samples, proxy, job });
    samples = samples.concat(past.samples);
    if (samples.length < 500) throw new DayPicksError(`Only ${samples.length} past decisions could be replayed: too few to learn from yet.`, "no_history", 409);
    samples.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const dates = [...new Set(samples.map((s) => s.date))];
    const cut = dates[Math.floor(dates.length * 0.75)];
    const who = A.said(view, dates);
    const peopled = { membership: who.membership, text: who.text, past: past.stocks }; // whose decisions these are, in one sentence
    const train = samples.filter((s) => s.date < cut);
    const test = samples.filter((s) => s.date >= cut);
    // the desk's own live calls count for more
    const live = /** @type {Shape5[]} */ (/** @type {unknown} */ (this._settled(240)
      .filter((c) => Array.isArray(c.x) && c.x.length === D.FEATURES.length)
      .map((c) => ({ date: c.date, slot: D.slotOf(c.at), x: c.x, win: c.outcome.win ? 1 : 0, netR: c.outcome.netR, score: c.score, weight: CALL_WEIGHT }))));
    const fit = async (/** @type {Shape5[]} */ rows, /** @type {string} */ label) => {
      job.step = label;
      job.done = 0;
      job.total = EPOCHS;
      const st = D.fitStart(/** @type {Parameters<typeof D.fitStart>[0]} */ (/** @type {unknown} */ (rows)));
      for (let e = 0; e < EPOCHS; e += 1) {
        D.fitEpoch(st);
        if (e % 4 === 3) {
          job.done = e + 1;
          await tick();
        }
      }
      return D.fitModel(st);
    };
    const held = await fit([...train, ...live.filter((s) => s.date < cut)], "Learning from the older sessions");
    const evaluation = D.evaluate(held, /** @type {Unseen} */ (/** @type {unknown} */ (test)));
    const final = await fit([...samples, ...live], "Learning from every session");
    // 8 Dec 2026 (additive): a challenger that also learns from the rest of the NIFTY 500 (the stocks the scan reads); it
    // replaces the NIFTY 100 model only when it does at least as well on the same unseen sessions of all 500
    const wide = /** @type {WideChallengerResult | null} */ (await this._wideChallenger({ job, proxy, samples, stocks, cut, held, live, fit, past }).catch((err) => {
      this.log.error(`[daypicks] the NIFTY 500 challenger failed: ${err && err.message ? err.message : err}`);
      return { used: false, why: `it could not be built (${err && err.message ? err.message : err})` };
    }));
    if (wide && wide.used) {
      const doc = {
        trainedAt: iso(this.now()),
        trigger,
        stocks: stocks.length + /** @type {number} */ (wide.stocks),
        peopled,
        sessions: dates.length,
        from: dates[0],
        to: dates[dates.length - 1],
        testFrom: cut,
        samples: samples.length + /** @type {number} */ (wide.samples),
        liveCalls: live.length,
        model: wide.model,
        proven: /** @type {Evaluation} */ (wide.evaluation).proven,
        proof: D.PROOF,
        evaluation: wide.evaluation,
        bands: D.byBand(/** @type {Parameters<typeof D.byBand>[0]} */ (/** @type {unknown} */ (wide.test))),
        all: D.stats(/** @type {Parameters<typeof D.stats>[0]} */ (/** @type {unknown} */ (wide.test))),
        wide: { used: true, why: wide.why, stocks: wide.stocks, samples: wide.samples, thin: wide.thin, narrow: wide.narrow },
      };
      this.docs.write(MODEL, doc);
      job.finishedAt = iso(this.now());
      return { samples: doc.samples, proven: doc.proven, wide: true };
    }
    const doc = {
      trainedAt: iso(this.now()),
      trigger,
      stocks: stocks.length + past.stocks,
      peopled,
      sessions: dates.length,
      from: dates[0],
      to: dates[dates.length - 1],
      testFrom: cut,
      samples: samples.length,
      liveCalls: live.length,
      model: final,
      proven: evaluation.proven,
      proof: D.PROOF,
      evaluation,
      bands: D.byBand(/** @type {Parameters<typeof D.byBand>[0]} */ (/** @type {unknown} */ (test))),
      all: D.stats(/** @type {Parameters<typeof D.stats>[0]} */ (/** @type {unknown} */ (test))),
      ...(wide ? { wide: { used: false, why: wide.why, stocks: wide.stocks || 0, samples: wide.samples || 0, ...(wide.challenger ? { challenger: wide.challenger } : {}) } } : {}),
    };
    this.docs.write(MODEL, doc);
    job.finishedAt = iso(this.now());
    return { samples: samples.length, proven: doc.proven };
  }

  /**
   * The stocks that counted in the past but are not in today's NIFTY 100: read from the NIFTY 500 shelf, on the days they counted.
   * Returns { samples, stocks, rest: Map symbol → its decisions on the other days (the challenger's) }
   */
  async _pastMembers(/** @type {{ view: AsOfOut | null, stocks: string[], samples: Shape5[], proxy: Map<string, Proxy>, job: JobOut }} */ { view, stocks, samples, proxy, job }) {
    /** @type {{ samples: Shape5[], stocks: number, rest: Map<string, Shape5[]> }} */ const out = { samples: [], stocks: 0, rest: new Map() };
    if (!view || !samples.length) return out;
    let shelf = null;
    try {
      shelf = this.wide();
    } catch (_) {
      shelf = null;
    }
    if (!shelf || typeof shelf.own !== "function" || typeof shelf.bars !== "function") return out;
    const have = new Set(stocks);
    const own = new Set(shelf.own() || []);
    const from = samples.reduce((a, x) => (x.date < a ? x.date : a), samples[0].date);
    const more = view.since(from).filter((s) => own.has(s) && !have.has(s));
    job.step = "Replaying the stocks that have since left the list";
    job.done = 0;
    job.total = more.length;
    for (const s of more) {
      const bars = levelled((await shelf.bars(s)) || []);
      if (bars.length > 75 * 20) {
        const all = /** @type {Shape5[]} */ (/** @type {unknown} */ (D.replayStock(s, bars, proxy)));
        const mine = all.filter((/** @type {Shape5} */ x) => view.member(s, x.date));
        for (const x of mine) out.samples.push(x);
        out.stocks += mine.length ? 1 : 0;
        out.rest.set(s, all.filter((/** @type {Shape5} */ x) => !view.member(s, x.date)));
      }
      job.done += 1;
      await tick();
    }
    return out;
  }

  /**
   * 8 Dec 2026: the NIFTY 500 challenger. Replays the stocks the NIFTY 500 shelf keeps beyond the NIFTY 100 (read one at a
   * time from the cold shelf, against the same NIFTY 100 market of the day, so every input means what it meant before),
   * thinned evenly when there would be more than `wideMax` decisions. Both models are scored on the same unseen sessions —
   * the NIFTY 100's and the rest of the 500's — and the challenger is used only when its top picks earned at least as much
   * per trade as the NIFTY 100 model's, on at least 100 picks. null when there is no shelf to read.
   * @returns {Promise<WideChallengerResult | null>}
   */
  async _wideChallenger(/** @type {WideChallengerArgs} */ { job, proxy, samples, stocks, cut, held, live, fit, past }) {
    let shelf = null;
    try {
      shelf = this.wide();
    } catch (_) {
      shelf = null;
    }
    if (!shelf || typeof shelf.own !== "function" || typeof shelf.bars !== "function") return null;
    const have = new Set(stocks);
    const own = (shelf.own() || []).filter((/** @type {string} */ s) => s && !have.has(s));
    if (!own.length) return null;
    // thin evenly (by a fixed hash of stock, day and time) when the whole shelf would give too many decisions
    const perStock = samples.length / Math.max(1, stocks.length);
    const k = Math.max(1, Math.ceil((own.length * perStock) / Math.max(1, this.wideMax)));
    const keep = (/** @type {Shape5} */ s) => k === 1 || hashOf(`${s.symbol}|${s.date}|${s.slot}`) % k === 0;
    job.step = "Replaying the rest of the NIFTY 500";
    job.done = 0;
    job.total = own.length;
    /** @type {Shape5[]} */ const extra = [];
    let used = 0;
    for (const s of own) {
      const read = past && past.rest.get(s); // replayed already: only its days outside the list are new here
      const bars = read ? null : levelled((await shelf.bars(s)) || []);
      if (read || /** @type {Bar[]} */ (bars).length > 75 * 20) {
        const xs = (read || /** @type {Shape5[]} */ (/** @type {unknown} */ (D.replayStock(s, /** @type {Bar[]} */ (bars), proxy)))).filter(keep);
        if (xs.length) {
          for (const x of xs) extra.push(x);
          used += 1;
        }
      }
      job.done += 1;
      await tick();
    }
    if (extra.length < 500) return { used: false, why: `only ${extra.length} decisions could be replayed from the rest of the NIFTY 500`, stocks: used, samples: extra.length };
    const testNarrow = samples.filter((x) => x.date >= cut);
    const testAll = testNarrow.concat(extra.filter((x) => x.date >= cut));
    const heldWide = await fit([...samples.filter((x) => x.date < cut), ...extra.filter((x) => x.date < cut), ...live.filter((x) => x.date < cut)], "Learning the older sessions of all 500");
    const evNarrow = D.evaluate(held, /** @type {Unseen} */ (/** @type {unknown} */ (testAll)));
    const evWide = D.evaluate(heldWide, /** @type {Unseen} */ (/** @type {unknown} */ (testAll)));
    const a = evNarrow.topModel;
    const b = evWide.topModel;
    const fig = (/** @type {{ n: number, avgR: number | null }} */ m) => `${m.n} picks, ${m.avgR === null || m.avgR === undefined ? "–" : m.avgR} R a trade`;
    const challenger = { stocks: used, samples: extra.length, topModel: b, narrowTopModel: a };
    const better = b && a && b.n >= 100 && typeof b.avgR === "number" && typeof a.avgR === "number" && b.avgR >= a.avgR;
    if (!better) return { used: false, why: `the model that also learned the rest of the NIFTY 500 did not do as well on the unseen sessions (${fig(b)} against ${fig(a)} for the NIFTY 100 model)`, stocks: used, samples: extra.length, challenger };
    const model = await fit([...samples, ...extra, ...live], "Learning every session of all 500");
    return {
      used: true,
      why: `on the same unseen sessions of all 500 its top picks did at least as well (${fig(b)} against ${fig(a)} for the NIFTY 100 model)`,
      stocks: used,
      samples: extra.length,
      thin: k,
      model,
      evaluation: evWide,
      test: testAll,
      narrow: { topModel: a, proven: evNarrow.proven },
    };
  }

  /* ----------------------------------------------------------------------------- what the pages read */
  /** The calls checked over the last sessions, in figures. */
  record() {
    const settled = this._settled(60);
    const dates = [...new Set(settled.map((c) => c.date))].sort().slice(-RECORD_DAYS);
    const keep = settled.filter((c) => dates.includes(c.date));
    const flat = keep.map((c) => ({ ...c.outcome, side: c.side, score: c.score, date: c.date }));
    const fc = (/** @type {string} */ k) => {
      const xs = keep.filter((c) => c.outcome[k] === true || c.outcome[k] === false);
      return { n: xs.length, rightPct: xs.length ? Math.round((xs.filter((c) => c.outcome[k]).length / xs.length) * 100) : null };
    };
    return {
      total: D.stats(flat),
      longs: D.sideRecord(flat.filter((x) => x.side > 0)),
      shorts: D.sideRecord(flat.filter((x) => x.side < 0)),
      bands: D.byBand(flat),
      beyond: D.beyondMarket(keep.map((c) => ({ date: c.date, side: c.side, movePct: num(c.outcome.exit) && c.entry > 0 ? (c.outcome.exit / c.entry - 1) * 100 : null, market: c.outcome.market }))),
      forecast5: fc("fc5"),
      forecast15: fc("fc15"),
      results: ["target", "stop", "time"].map((id) => ({ id, n: flat.filter((x) => x.result === id).length })),
      days: dates.map((date) => {
        const xs = keep.filter((c) => c.date === date);
        return { date, n: xs.length, wins: xs.filter((c) => c.outcome.win).length, totalR: r2(xs.reduce((a, c) => a + c.outcome.netR, 0)) };
      }),
    };
  }

  /** This list and its record for the one list (server/onelist.js). Before its session's first scan: the stocks it says to watch. */
  asList(/** @type {string} */ session) {
    const l = this._latest();
    const scanned = Boolean(l && l.date === session);
    const rows = (scanned ? l.list : this.candidates()).map((/** @type {ReadListRow} */ x, /** @type {number} */ i) => ({ symbol: x.symbol, side: x.side, rank: i + 1 }));
    if (scanned) for (const x of Object.values(l.extra || {})) rows.push({ symbol: x.symbol, side: x.side, more: true });
    return { id: "day", name: "Stocks of the Day", rows, record: this.sides() };
  }

  /**
   * What the calls of the last four months were worth, whole and by side. 2 Jan 2027: the table of how far to rely on the desk judges a side
   * by this and not by record(): a verdict asks for 20 sessions with a call, and the last 20 sessions hold that many only when the side had
   * a call on every one of them.
   */
  sides() {
    const settled = this._settled().map((c) => ({ date: c.date, net: c.outcome.netR, side: c.side }));
    const of = (/** @type {(c: { side: number }) => unknown} */ f) => O.recordOf(settled.filter(f), "R");
    return { all: of(() => true), long: of((c) => c.side > 0), short: of((c) => c.side < 0) };
  }

  /** One stock's own record. */
  _stockRecords(/** @type {string[]} */ symbols) {
    /** @type {Record<string, { n: number, wins: number, totalR: number }>} */ const out = {};
    for (const c of this._settled(120)) {
      if (!symbols.includes(c.symbol)) continue;
      const g = out[c.symbol] || (out[c.symbol] = { n: 0, wins: 0, totalR: 0 });
      g.n += 1;
      g.wins += c.outcome.win ? 1 : 0;
      g.totalR = /** @type {number} */ (r2(g.totalR + c.outcome.netR));
    }
    return out;
  }

  /** Before the open and after the close: what to watch, from the daily candles alone. */
  candidates(/** @type {Set<string> | null} */ members = null) {
    const p = this.phase();
    const last = this.lastDone();
    let doc = this._statsDoc();
    if ((p.id !== "pre" && p.id !== "open") || doc.date !== p.date) {
      const next = this.docs.read(NEXT, null);
      if (next && next.date === last) doc = next;
      // nothing yet with the session just finished in it: no list, rather than the day before's
      else if (p.id !== "open" && !Object.values(doc.map || {}).some((st) => st && st.date >= last)) return [];
    }
    /** @type {Row2[]} */ const rows = [];
    for (const [symbol, st] of Object.entries(doc.map || {})) {
      if (members && !members.has(symbol)) continue;
      if (!st || !(st.atrPct >= D.ELIGIBLE.atrPct) || !(st.turnoverCr >= 100) || !(st.prevClose >= D.ELIGIBLE.price)) continue;
      const up = st.prevClose > st.ema20 && (st.ret5 || 0) > 0;
      const down = st.prevClose < st.ema20 && (st.ret5 || 0) < 0;
      if (!up && !down) continue;
      const near = up ? ((st.hi20 - st.prevClose) / st.prevClose) * 100 : ((st.prevClose - st.lo20) / st.prevClose) * 100;
      const range = st.prevHigh > st.prevLow ? (st.prevHigh - st.prevLow) / (st.atr || 1) : 0;
      const pos = st.prevHigh > st.prevLow ? (st.prevClose - st.prevLow) / (st.prevHigh - st.prevLow) : 0.5;
      const score = Math.min(3, Math.abs(st.ret5 || 0) / st.atrPct) * 2 + Math.max(0, 2 - near) + Math.min(2, range) + (up ? pos : 1 - pos) + (st.nr7 ? 0.5 : 0);
      rows.push({ symbol, side: up ? "long" : "short", score: r2(score), close: st.prevClose, atrPct: st.atrPct, ret5: st.ret5, nearPct: r2(near), rsi14: st.rsi14, turnoverCr: st.turnoverCr, nr7: st.nr7, hi20: st.hi20, lo20: st.lo20, asOf: st.date });
    }
    rows.sort((a, b) => b.score - a.score);
    return rows.slice(0, 12);
  }

  _modelView() {
    const m = this.model();
    if (!m) return null;
    const { model, ...rest } = m;
    return rest;
  }

  /** 8 Dec 2026: the stock groups on offer, or [].
   * @returns {Group[]} */
  _groupList() {
    try {
      return typeof this.groups === "function" ? this.groups() || [] : [];
    } catch (_) {
      return [];
    }
  }

  /** The groups a page may choose from (the NIFTY 500, the scan's own universe, is the default). */
  groupChoices(/** @type {ReadOut2 | null} */ latest = this._latest()) {
    const held = (latest && latest.groups) || {};
    const list = this._groupList().map((g) => ({ id: g.id, name: g.name, group: g.group, members: g.symbols.length, ready: g.id === "nifty500" || Boolean(held[g.id]), default: g.id === "nifty500" }));
    if (list.length && !list.some((g) => g.default)) list.unshift(/** @type {(typeof list)[number]} */ (/** @type {unknown} */ ({ id: "nifty500", name: "NIFTY 500", group: "Broad market indices", members: null, ready: true, default: true })));
    return list;
  }

  /** A saved scan cut to one group: the snapshot with the group's own list (ranks within the group), or null. */
  _groupSnap(/** @type {ReadOut2} */ latest, /** @type {string} */ id) {
    if (!latest || !id || id === "nifty500" || !latest.groups || !latest.groups[id]) return null;
    const own = new Map((latest.list || []).map((/** @type {ReadListRow} */ x) => [x.symbol, x]));
    /** @type {Partial<NonNullable<typeof latest.extra>>} */ const ex = latest.extra || {};
    const g = latest.groups[id];
    const list = g.list.map((/** @type {string} */ sym, /** @type {number} */ k) => {
      const x = own.get(sym) || ex[sym];
      return x ? { ...x, rank: k + 1 } : null;
    }).filter(Boolean);
    return { ...latest, list, group: { id, name: g.name, members: g.members, read: g.read } };
  }

  view(/** @type {{ group?: string }} */ { group = "" } = {}) {
    const p = this.phase();
    const full = this._latest();
    const gid = cleanGroup(group);
    const gs = gid && gid !== "nifty500" ? this._groupSnap(full, gid) : null;
    const latest = gs || full;
    const gDef = gid && gid !== "nifty500" ? this._groupList().find((g) => g.id === gid) : null;
    const fresh = latest && latest.date === p.date ? latest : null;
    const today = this.calls().filter((c) => c.date === (fresh ? fresh.date : latest ? latest.date : p.date)).sort((a, b) => a.at - b.at);
    const symbols = [...new Set([...(latest ? latest.list.map((/** @type {ReadListRow | GroupSnapListRow} */ x) => x.symbol) : []), ...today.map((c) => c.symbol)])];
    const records = this._stockRecords(symbols);
    // 30 Dec 2026: the record overrules the score. A side whose calls have lost money beyond chance stands after the other one, to
    // watch only; its calls are still recorded, so it comes back by itself when its record does
    const record = this.record();
    // 2 Jan 2027: and both sides, while the evening's replay says that such calls have fallen off by more than chance
    const hold = this.holdOf ? this.holdOf() : null;
    const loses = { long: Boolean(hold) || record.longs.word === "loses", short: Boolean(hold) || record.shorts.word === "loses" };
    const ranked = (latest ? latest.list : []).map((/** @type {ReadListRow | GroupSnapListRow} */ x) => ({ ...x, watch: loses[/** @type {"long" | "short"} */ (x.side)] })).sort((/** @type {Item} */ a, /** @type {Item} */ b) => Number(a.watch) - Number(b.watch));
    // the one list (30 Dec 2026): each stock with what the other two lists say; where they disagree it loses its rank
    const marked = markWith(this.oneList, ranked, latest ? latest.date : null);
    const listOf = marked.rows.map((x, i) => ({ ...x, rank: this.oneList ? x.rank : i + 1, record: records[x.symbol] || null, call: today.find((c) => c.symbol === x.symbol && (c.side > 0 ? "long" : "short") === x.side) || null }));
    return {
      phase: p,
      callsDate: today.length ? today[0].date : null,
      connected: this._connected(),
      available: Boolean(latest),
      preparing: !this.statsReady() && this._busy.has("prepare"),
      job: this.job && !this.job.finishedAt ? this.job : null,
      lastError: this.lastError,
      stale: Boolean(latest && latest.date !== p.date),
      snap: latest ? { ...latest, list: listOf.map((/** @type {Stored} */ { x, ...rest }) => rest) } : null,
      calls: today.map((c) => ({ id: c.id, symbol: c.symbol, side: sideWord(c.side), clock: c.clock, at: c.at, entry: c.entry, stop: c.stop, target: c.target, score: c.score, chance: c.chance, forecast: c.forecast, live: c.live, outcome: c.outcome, record: records[c.symbol] || null })),
      candidates: p.id === "open" && fresh ? [] : markWith(this.oneList, this.candidates(gDef ? new Set(gDef.symbols) : null)).rows,
      oneList: marked.one,
      hold,
      group: { chosen: gs ? gid : gDef ? gid : "nifty500", missing: Boolean(gDef && full && full.date === p.date && !gs), choices: this.groupChoices(full) },
      record,
      model: this._modelView(),
      learning: this._learning(),
      rules: {
        eligible: `Price at least ₹${D.ELIGIBLE.price}, ₹${D.ELIGIBLE.turnoverCr} crore traded a day, a usual day's range of ${D.ELIGIBLE.atrPct}% or more, price action now and volume at least its usual; never at a circuit.`,
        call: `A call is recorded once per stock and side, ${D.MIN_CALL}+ points and clearly ahead of the other side, between 9:30 AM and 2:45 PM; at most ${MAX_CALLS_DAY} a day.`,
        check: `Checked on 1-minute bars: the stop or the target first (the stop when one minute holds both), else the exit before the broker's square-off, net of the costs of its own round trip (${D.COST_PCT}% at the usual spread).`,
      },
    };
  }

  /** For the AI review and the other pages: the list and the record in brief. */
  brief(/** @type {{ group?: string }} */ { group = "" } = {}) {
    const v = this.view({ group });
    // only today's own list is "the list": an earlier session's never passes as today's
    const s = v.snap && !v.stale ? v.snap : null;
    return {
      phase: v.phase.label,
      asOf: s ? s.at : null,
      market: s ? s.market : null,
      threeLists: v.oneList ? v.oneList.text : null,
      ...(v.hold ? { noTrade: v.hold.text } : {}),
      picks: s ? s.list.slice(0, 10).map((/** @type {ViewSnapListRow} */ x) => ({ symbol: x.symbol, side: x.side, ...(x.agree ? { allLists: x.agree.text } : {}), ...(x.watch ? { watchOnly: v.hold ? "no trade while the record of such calls is falling" : "this side's calls have lost money beyond chance" } : {}), score: x.score, chancePct: x.chanceProven ? x.chance : null, price: x.price, changePct: x.changePct, rsi: x.data.rsi, rvol: x.data.rvol, adx: x.data.adx, vsVwapPct: x.data.vsVwapPct, mom15Pct: x.data.mom15Pct, build: x.data.build, entry: x.plan.entry, stop: x.plan.stop, target: x.plan.target, wall: x.plan.wall, forecast15: x.forecast && x.forecast.h15 ? { lean: x.forecast.h15.lean, pUp: x.forecast.h15.pUp } : null, reasons: x.reasons.slice(0, 4).map((/** @type {{ id: string, pts: number, text: string }} */ r) => r.text), against: x.against.slice(0, 3).map((/** @type {{ id: string, pts: number, text: string }} */ r) => r.text), pastOnThisStock: x.record })) : [],
      watchBeforeOpen: v.candidates.slice(0, 10),
      callsToday: v.calls.map((c) => ({ symbol: c.symbol, side: c.side, at: c.clock, entry: c.entry, now: c.live ? c.live.last : null, result: c.outcome ? c.outcome.result : c.live && c.live.hit ? `${c.live.hit} (provisional)` : "open", netR: c.outcome ? c.outcome.netR : null })),
      record: { last20Sessions: v.record.total, longs: v.record.longs, shorts: v.record.shorts, forecast5RightPct: v.record.forecast5.rightPct, forecast15RightPct: v.record.forecast15.rightPct, replayByStrength: v.model ? v.model.bands : null },
      modelProven: v.model ? v.model.proven : false,
      note: "The desk's ranked intraday candidates from the NIFTY 500 with their evidence and measured record. Not advice, never a promise.",
    };
  }

  fingerprint() {
    const l = this._latest();
    const m = this.model();
    const calls = this.calls();
    return [l ? l.at : "", calls.length, calls.filter((c) => c.outcome).length, calls.filter((c) => c.outcome && num(c.outcome.market)).length, calls.filter((c) => c.live && c.live.hit).length, m ? m.trainedAt : "", this.job && !this.job.finishedAt ? `${this.job.kind}${this.job.done}` : ""].join("|");
  }

  /* ----------------------------------------------------------------------------- the clock */
  async tickOnce() {
    const now = this.now();
    const p = this.phase(now);
    const m = minuteOfDay(now);
    const safe = (/** @type {Promise<unknown>} */ x) => Promise.resolve(x).catch(() => {});
    if (this._connected() && p.id !== "off") {
      if (m >= PREPARE_FROM && !this.statsReady()) await safe(this.prepare());
      if (p.id === "open" && this.statsReady() && now - this.quotesAt >= SAMPLE_EVERY) {
        await safe(this.sample().then(() => this.track()));
        if (m >= 9 * 60 + 20 && now - this.scanAt >= SCAN_EVERY) await safe(this.scan());
      }
      if (p.id === "post" && m >= SETTLE_FROM) await safe(this.settle());
    } else if (this._connected()) await safe(this.settle());
    if (p.id !== "open") await safe(this.besideMarket());
    if (p.id !== "open") await safe(this.prepareNext());
    // learn once a day after the close; the first time (no model yet), at once — but never while the market is open
    const model = this.model();
    const due = model ? p.id === "post" && m >= LEARN_FROM && istDate(Date.parse(model.trainedAt)) < p.date : p.id !== "open";
    if (due && !this._busy.has("train") && now - (this._trainFailedAt || 0) > 60 * 60000) {
      const symbols = this.historySymbols();
      const store = this.history();
      // 31 Dec 2026: with the bars of the session it is to learn: they are downloaded from 3:45 PM, and it started at 3:50 whatever had come
      const st = p.id === "post" && m < 21 * 60 && store && typeof store.status === "function" ? store.status() : null;
      const waits = Boolean(st && (st.running || (st.fullTo && st.fullTo < p.date)));
      if (!waits && store && symbols.length && store.record && store.record(symbols[0])) {
        await safe(
          this.train().catch((/** @type {Error & { code?: string }} */ err) => {
            if (err.code !== "deferred") this._trainFailedAt = now;
          })
        );
      }
    }
  }

  start(/** @type {number} */ everyMs = 15000) {
    if (this.timer) return;
    let running = false;
    this.timer = setInterval(() => {
      if (running) return;
      running = true;
      this.tickOnce()
        .catch((/** @type {Error} */ err) => this.log.error(`[daypicks] ${err.message}`))
        .finally(() => {
          running = false;
        });
    }, everyMs);
    if (this.timer.unref) this.timer.unref();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { DayPicks, DayPicksError, CALLS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("./consensus").Consensus>} Consensus */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./robot/history").HistoryStore>} HistoryStore */
/** @typedef {InstanceType<typeof import("./setup").TradeSetup>} TradeSetup */
/** @typedef {import("./types/records").Stored} ReadListRowBand */
/** @typedef {import("./types/records").Stored} ReadListRowData */
/** @typedef {import("./types/records").Stored} ReadListRowLevels */
/** @typedef {import("./types/records").Stored} ReadListRow */
/** @typedef {import("./types/records").Stored} ReadOut2 */
/** @typedef {import("./market/asof").AsOfOut} AsOfOut */
/** @typedef {import("./market/dailyfc").FiguresCalibrationRow} FiguresCalibrationRow */
/** @typedef {import("./market/daypicks").CumBySlotOut} CumBySlotOut */
/** @typedef {import("./market/daypicks").FitModelOut} FitModelOut */
/** @typedef {import("./market/daypicks").LevelsForOut} LevelsForOut */
/** @typedef {import("./market/daypicks").ReadAtOut} ReadAtOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {{ symbol: string, side: string | number, score: number, margin?: number, eligible?: boolean, why?: string, rank?: number, rankScore?: number, chance?: number | null, chanceProven?: boolean, band?: ItemBand | ReadListRowBand, price?: number, changePct?: number, data?: ItemData | ReadListRowData, plan: Plan, levels?: LevelsForOut | ReadListRowLevels, reasons?: { id: string, pts: number, text: string }[], against?: { id: string, pts: number, text: string }[], tags?: string[], x?: number[], sideNum?: number, forecast?: { h5: H5 | null, h15: H5 | null, offForm?: boolean } | null, id?: string, date?: string, at?: number, clock?: string, entry?: number, stop?: number, target?: number, target2?: number, outcome?: Outcome | null, live?: { last: number, r: number | null, hit: string | null, at?: number }, watch?: boolean }} Item */
/** @typedef {NonNullable<NonNullable<ReturnType<DayPicks["_item"]>>["band"]>} ItemBand */
/** @typedef {NonNullable<NonNullable<ReturnType<DayPicks["_item"]>>["data"]>} ItemData */
/** @typedef {{ entry?: number, stop?: number, target?: number, target2?: number, riskPct?: number, rr?: number, ok?: boolean, wall?: { price: number, names: string[] } | null, exitBy?: string, odds?: { target: number, stop: number, target2: number } }} Plan */
/** @typedef {{ lean: string, pUp: number, price: number, minutes?: number, low?: number, high?: number, pct?: number, tier?: string }} H5 */
/** @typedef {{ result: string, exit: number, grossR?: number, netR: number, win: boolean, ret5?: number, ret15?: number, ret30?: number, mfeR?: number, maeR?: number, minutes: number, fc5?: boolean, fc15?: boolean, checkedAt?: string, market?: number }} Outcome */
/** @typedef {{ last: number, open: number, high: number, low: number, prevClose: number, volume: number, avgPrice: number, buyQty: number, sellQty: number, changePct: number, upperCircuit: number, lowerCircuit: number }} Shape */
/** @typedef {{ market: MarketService, docs: FileDocs, history?: () => HistoryStore | null, historySymbols?: () => string[], universe?: (() => string[] | null) | null, setup?: TradeSetup | null, consensus?: Consensus | null, guard?: TrainGuard | null, playbook?: Playbook | null, isTradingDay?: ((d: string) => boolean) | null, now?: () => number, log?: Log, gapMs?: number, wide?: Shelf | (() => Shelf | null) | null, wideMax?: number, groups?: (() => Group[]) | null, storedDaily?: ((symbol: string) => DailyRow[] | null) | null }} ConstructorArgs */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof D.dayStats>>} St */
/** @typedef {NonNullable<ReturnType<DayPicks["_market"]>>} MarketOut */
/** @typedef {NonNullable<Awaited<ReturnType<DayPicks["_read"]>>>} ReadOut */
/** @typedef {{ key: string, minutesAhead: number, price: number, pUp: number, lean: string, tier: string }} Shape4 */
/** @typedef {{ date: string, slot: number, side: number, symbol: string, x: number[], score: number, netR: number, win: number, ret5: number, ret15: number, result: string }} Shape5 */
/** @typedef {{ r15: number, n15: number, fromOpen: number, n: number }} Proxy */
/** @typedef {NonNullable<ReturnType<DayPicks["_job"]>>} JobOut */
/** @typedef {NonNullable<Awaited<ReturnType<DayPicks["_pastMembers"]>>>} PastMembersOut */
/** @typedef {{ job: JobOut, proxy: Map<string, Proxy>, samples: Shape5[], stocks: string[], cut: string, held: FitModelOut, live: Shape5[], fit: (rows: Shape5[], label: string) => Promise<FitModelOut>, past: PastMembersOut }} WideChallengerArgs */
/** @typedef {NonNullable<NonNullable<ReturnType<DayPicks["_groupSnap"]>>["list"]>[number]} GroupSnapListRow */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<DayPicks["view"]>>["snap"]>["list"]>[number]} ViewSnapListRow */
/** @typedef {NonNullable<NonNullable<ReturnType<DayPicks["_learning"]>>["factors"]> & { steady?: number, plain?: number }} LearningFactors */
/** @typedef {NonNullable<ReturnType<DayPicks["_liveContext"]>>} LiveContextOut */
/** @typedef {NonNullable<Awaited<ReturnType<DayPicks["_forecast"]>>>} ForecastOut */
/** @typedef {NonNullable<ReturnType<DayPicks["_item"]>>} ItemOut */
/** @typedef {{ symbol: string, side: string, score: number, close: number, atrPct: number, ret5: number, nearPct: number, rsi14: number, turnoverCr: number, nr7: boolean, hi20: number, lo20: number, asOf: string }} Row2 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<DayPicks["_item"]>>["data"]>["build"]>} ItemDataBuild */
/** @typedef {{ used: boolean, why: string, stocks?: number, samples?: number, challenger?: Challenger, thin?: number, model?: FitModelOut, evaluation?: Evaluation, test?: Shape5[], narrow?: { topModel: { n: number, avgR: number | null }, proven: boolean } }} WideChallengerResult */
/** @typedef {{ stocks: number, samples: number, topModel: { n: number, avgR: number | null }, narrowTopModel: { n: number, avgR: number | null } }} Challenger */
/** @typedef {{ topModel: { n: number, avgR: number | null }, proven: boolean }} Evaluation */
/** @typedef {import("./types/records").Stored} Stored */
/** @typedef {{ quotes: (keys: string[]) => Promise<Record<string, object>>, historical: (token: string, interval: string, from: Date, to: Date) => Promise<DayBar[]> }} Kite the two calls used of the client */
/** @typedef {Parameters<MarketService["_call"]>[0]} Call */
/** @typedef {MarketService & { social?: { forSymbol: (symbol: string, o: { hours: number }) => Stored | null } | null }} Feeds */
/** @typedef {{ date: string, o: number, h: number, l: number, c: number, v: number }} DailyRow */
/** @typedef {{ own: () => string[], bars: (symbol: string) => Promise<Bar[] | null> | Bar[] | null }} Shelf the NIFTY 500 5-minute store (server/widehistory.js) */
/** @typedef {{ id: string, name: string, group: string, symbols: string[] }} Group */
/** @typedef {{ wait?: (name: string, trigger: string) => string, track?: <T>(name: string, trigger: string, run: Promise<T>) => Promise<T> }} TrainGuard server/train-guard.js */
/** @typedef {{ kind: string, step: string, done: number, total: number, startedAt: string, finishedAt: string | null, error: string }} Job */
/** @typedef {Parameters<typeof D.eligible>[0]} Got what D.readAt gives, as the scoring functions take it */
/** @typedef {Parameters<typeof D.evaluate>[1]} Unseen */
/** @typedef {{ groups: Record<string, unknown>, extra?: Record<string, unknown> }} Cut the snapshot, with each group's cut of it */
