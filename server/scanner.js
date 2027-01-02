"use strict";
// The live scanner (Research): the NIFTY 100 held in a buffer and read every two seconds, so the desk
// always knows which stocks are worth an intraday trade now, on which side, and why.
//
//   FEED      while Zerodha is connected on a weekday (9:00 AM – 3:40 PM IST) every NIFTY 100 stock and the
//             NIFTY 50 index are kept on the live stream (Zerodha's WebSocket: price, VWAP, volume, the day's
//             range, the order book). Each stock's 5-minute bars of the last few sessions are read once from
//             Zerodha's history — one stock at a time, well inside its limit of three a second — and again
//             every twenty minutes to correct any drift; today's bars are then built from the ticks, with the day's high and
//             low that every tick carries, so an extreme traded between two ticks is not lost. After a break in the stream the
//             stocks that matter first (followed, with a call open, eligible) are read again before the others.
//   READ      every two seconds the stocks that moved are read by market/scan.js: the readings (VWAP, EMA 9/21,
//             Supertrend, MACD, RSI, ADX, ATR, Bollinger, the opening range, yesterday's levels and the
//             pivots, volume against the usual, strength against the NIFTY, the order book), the score, the
//             next-move lean, the eligibility rules and the plan. The market's lean comes from the NIFTY's
//             own reading and the breadth of the hundred.
//   RECORD    every stock that turns eligible opens a call, followed to its first target, its stop or thirty
//             minutes; every lean is checked fifteen minutes on. The day's record is saved; the last thirty
//             sessions are kept — the scanner's accuracy is counted, not claimed.
//   AI        on need only: when the leading eligible names change (ten minutes apart at least), on the first
//             eligible list of the day, or when asked — within a daily limit. The AI Engine may order the
//             desk's candidates, keep or drop each one with a reason, and write a thesis and a risk; it cannot
//             add a stock, make an ineligible stock eligible, flip a side or move a level. Without a key the
//             desk's arithmetic stands.
//   SHARED    the leading eligible names are published to the shared research (ai/shared.js), so TradeAI and
//             every workspace read them without asking again.
//   PUSH      every change goes to the pages that asked for it on the live-price stream they already hold.
//
// It reads the market. It never trades. It lives outside server/ai (which holds no timers).

const { EventEmitter } = require("node:events");
const S = require("./market/scan");
const BARS = require("./market/bars");
const LP = require("./market/labproof");
const NH = require("./market/nse-holidays");
const SNAP = require("./market/index-snapshots.json");
const KB = require("./market/knowledge");
const KC = require("./market/situation");
const { standing, callWord, recordText, sortsOf, RULE } = require("./market/standing"); // the record decides the words (31 Dec 2026)
const FRESH_MS = 3 * 60000; // a call is followed on a price no older than this: a tick kept from before a break in the feed is not the price now
const { wantAi } = require("./ai/spend"); // an automatic AI wish becomes an ask the owner can allow (23 Nov 2026)

const NIFTY = { symbol: "NIFTY 50", token: 256265 };
const LOOP_MS = 1000;
const SLICE_MS = 15; // a reading works this long at most before it lets the rest of the server in
const READ_MS = 2000;
const SEED_GAP_MS = 400;
const RESYNC_MS = 20 * 60000;
const GAP_MS = 60000;
const HOLE_MS = 5000; // a finished bar is asked for this long after it ended: Zerodha needs a moment to have it whole
const SAVE_MS = 60000;
const AI_ORDER_MS = 30 * 60000; // the AI's order of the list holds this long
const AI_GAP_MS = 10 * 60000;
const FROM_MIN = 540; // 9:00 IST: the buffer is filled before the open
const TO_MIN = 940; // 15:40 IST
const SETTINGS = "scanner/settings.json";
const RECORD = "scanner/record.json";
const yearDoc = (/** @type {string} */ d) => `scanner/sessions-${d.slice(0, 4)}.json`; // every session's sums, for good (2 Jan 2027): the calls themselves go after 45 days
const KB_DOC = "scanner/knowledge.json"; // what the knowledge base's vote made, a line a session (31 Dec 2026)
const dayDoc = (/** @type {string} */ d) => `scanner/day-${d}.json`;
/** @type {Record<string, string | number>} */ const DEFAULTS = { aiMode: "need", aiDailyCap: 12 };
const MAX_PICKS = 8;
const MAX_WATCH = 6;

const { num } = require("./figures");
const { metrics: processMetrics } = require("./metrics");
const IST = 5.5 * 3600 * 1000;
const clock = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 19);

class ScannerError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class Scanner extends EventEmitter {
  /** @param ai  the AiService (ai.scanAi, ai.shared), optional */
  constructor(/** @type {ConstructorArgs} */ { market, ai = null, docs, now = () => Date.now(), log = console, universe = null, isTradingDay = NH.isTradingDay }) {
    super();
    this.isTradingDay = isTradingDay;
    this.setMaxListeners(200);
    this.market = market;
    this.ai = ai;
    this.docs = docs;
    this.now = now;
    this.log = log;
    /** @type {(() => string[]) | string[] | null} */ this.fixedUniverse = universe; // tests
    /** @type {Map<string, State>} */ this.states = new Map(); // symbol → buffer state
    /** @type {Map<number, string>} */ this.byToken = new Map(); // token → symbol
    /** @type {State} */ this.nifty = S.newState(NIFTY.symbol, NIFTY.token);
    /** @type {Map<string, Shape2>} */ this.rows = new Map(); // symbol → the latest reading
    /** @type {ReturnType<typeof S.read> | null} */ this.niftyRow = null;
    /** @type {ReturnType<typeof S.marketLean> | null} */ this.lean = null;
    /** @type {import("./market/scan").NewRecordOut | null} */ this.rec = null;
    /** @type {{ day: string, n: number, close: number, high: number, low: number, volume: number, missing: number } | null} */ this.feed = null;
    this.state = "off";
    this.reason = "Waiting for Zerodha.";
    /** @type {Set<number>} */ this.held = new Set();
    /** @type {NodeJS.Timeout[]} */ this.timers = [];
    this.seeding = false;
    this.lastSeedAt = 0;
    this.lastReadAt = 0;
    this.lastSaveAt = 0;
    this.lastBar = 0;
    this.readAt = 0;
    /** @type {AiNote | null} */ this.aiNote = null; // the AI's latest review
    this._aiBusy = false;
    this._shared = "";
    this._view = null;
    this._onTick = (/** @type {Shape} */ t) => this._tick(t);
    this._downAt = 0;
    this._onState = (/** @type {{ state: string, reason: string }} */ s) => this._stream(s && s.state);
    /** @type {(() => Record<string, unknown> | null) | null} */ this.edges = null; // () => each set-up's measured record (server/setuplab.js), set by the app
  }

  _edges() {
    let map = null;
    try {
      map = typeof this.edges === "function" ? this.edges() : null;
    } catch (_) {
      map = null;
    }
    return /** @type {Record<`${string}:${string}`, import("./market/scan").EdgeRecord | undefined> & { knowledge: ReturnType<Scanner["_knowledge"]> }} */ ({ ...map, knowledge: this._knowledge() });
  }

  /** What the knowledge base's own vote has made on this desk (market/scan.js knowledgeTrust); it counts in the score only once proven. */
  _knowledge() {
    const day = this.rec ? this.rec.date : "";
    if (!this._kb || this._kb.day !== day) {
      const d = this.docs ? this.docs.read(KB_DOC, null) : null;
      /** @type {{ day: string, v: KnowledgeTrustOut } | undefined} */
      this._kb = { day, v: S.knowledgeTrust(((d && d.days) || []).filter((/** @type {{ date: string, n: number, net: number }} */ x) => x.date !== day)) }; // finished sessions only
    }
    return this._kb.v;
  }

  /** One set-up with what it has measured on this desk (or null when not measured yet). */
  _withEdge(/** @type {Su} */ su, /** @type {EdgesOut} */ edges) {
    const e = edges ? /** @type {Record<string, Measured | undefined>} */ (/** @type {unknown} */ (edges))[`${su.id}:${su.side}`] : null;
    return { ...su, edge: e && e.n ? { n: e.n, days: e.days || null, winPct: e.winPct, avgR: e.avgR, proof: e.proof || "not proven", words: LP.words(e) } : null };
  }

  /* ------------------------------------------------------------------ settings */
  settings() {
    const d = (this.docs && this.docs.read(SETTINGS, null)) || {};
    const today = S.istDate(this.now());
    const cap = Number(d.aiDailyCap);
    return {
      aiMode: ["need", "off"].includes(d.aiMode) ? d.aiMode : DEFAULTS.aiMode,
      aiDailyCap: Number.isFinite(cap) && cap >= 0 ? Math.min(40, Math.round(cap)) : DEFAULTS.aiDailyCap,
      aiToday: d.ai && d.ai.day === today ? d.ai.n : 0,
      aiReady: Boolean(this.ai && this.ai.scanAi && this.ai.scanAi.ready()),
    };
  }

  setSettings(/** @type {{ aiDailyCap?: number, aiMode?: string }} */ patch = {}) {
    const d = (this.docs && this.docs.read(SETTINGS, null)) || {};
    if (patch.aiMode !== undefined) {
      if (!["need", "off"].includes(patch.aiMode)) throw new ScannerError("The AI mode is need or off.");
      d.aiMode = patch.aiMode;
    }
    if (patch.aiDailyCap !== undefined) {
      const v = Number(patch.aiDailyCap);
      if (!Number.isFinite(v) || v < 0 || v > 40) throw new ScannerError("AI reviews a day: 0 to 40.");
      d.aiDailyCap = Math.round(v);
    }
    this.docs.write(SETTINGS, d);
    this._view = null;
    return this.settings();
  }

  _countAi() {
    const d = this.docs.read(SETTINGS, null) || {};
    const today = S.istDate(this.now());
    d.ai = d.ai && d.ai.day === today ? { day: today, n: d.ai.n + 1 } : { day: today, n: 1 };
    this.docs.write(SETTINGS, d);
  }

  /* ------------------------------------------------------------------ universe */
  universe() {
    if (Array.isArray(this.fixedUniverse)) return this.fixedUniverse.slice(0, 100);
    let list = null;
    try {
      list = this.market.indexList ? this.market.indexList.list("nifty100") : null;
    } catch (_) {
      list = null;
    }
    return (list && list.length ? list : SNAP.indices.nifty100 || []).slice(0, 100);
  }

  _live() {
    try {
      return this.market.mode() === "kite" && Boolean(this.market.kiteState().connected);
    } catch (_) {
      return false;
    }
  }

  _window(/** @type {number} */ ms = this.now()) {
    const d = new Date(ms + IST);
    const m = d.getUTCHours() * 60 + d.getUTCMinutes();
    // by NSE's own list (30 Dec 2026): on a weekday holiday it seeded a hundred stocks and scanned a market that was shut
    return this.isTradingDay(d.toISOString().slice(0, 10)) && m >= FROM_MIN && m < TO_MIN;
  }

  /* --------------------------------------------------------------------- running */
  start() {
    if (this.timers.length) return;
    if (this.market.ticker) {
      this.market.ticker.on("tick", this._onTick);
      this.market.ticker.on("state", this._onState);
    }
    const t = setInterval(() => this.loop().catch((err) => this.log.error(`[scanner] ${err.message}`)), LOOP_MS);
    if (t.unref) t.unref();
    this.timers.push(t);
  }

  stop() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    if (this.market.ticker) {
      this.market.ticker.off("tick", this._onTick);
      this.market.ticker.off("state", this._onState);
    }
    this._hold([]);
    this._save(true);
  }

  _hold(/** @type {number[]} */ tokens) {
    const tk = this.market.ticker;
    const next = new Set(tokens.filter((t) => Number.isInteger(t) && t > 0));
    const add = [...next].filter((t) => !this.held.has(t));
    const drop = [...this.held].filter((t) => !next.has(t));
    if (tk) {
      if (add.length) tk.subscribe(add);
      if (drop.length) tk.unsubscribe(drop);
    }
    this.held = next;
  }

  _set(/** @type {string} */ state, /** @type {string} */ reason = "") {
    if (this.state === state && this.reason === reason) return;
    this.state = state;
    this.reason = reason;
    this._view = null;
    this._push(true);
  }

  /** One turn of the loop: keep the feed, fill the buffer, read, record, push. */
  async loop() {
    const now = this.now();
    if (!this._filled) {
      try {
        this._backfill();
      } catch (err) {
        this._filled = true; // the record starts with today's; the scan goes on
        this.log.error(`[scanner] the earlier sessions' calls could not be counted: ${err.message}`);
      }
    }
    if (!this._live()) {
      if (this.held.size) this._hold([]);
      this._set("off", "Connect Zerodha (live data) to run the scanner: it reads the NIFTY 100 from Zerodha's live stream.");
      return;
    }
    if (!this._window(now)) {
      if (this.held.size) {
        this._hold([]);
        this._save(true);
      }
      this._set("closed", "The scanner runs on weekdays from 9:00 AM to 3:40 PM IST. The last session's reading and record stay on screen.");
      return;
    }
    await this._ensure();
    if (this.state !== "live" && this.state !== "filling") this._set("filling", "Filling the buffer from Zerodha…");
    if (!this.seeding && now - this.lastSeedAt >= SEED_GAP_MS) this._seedNext().catch(() => {});
    if (now - this.lastReadAt >= READ_MS) await this.readSoon();
    if (now - this.lastSaveAt >= SAVE_MS) this._save();
  }

  /** The instrument tokens of the hundred (and the index), held on the stream. */
  async _ensure() {
    const uni = this.universe();
    // once set up, looked at again every five minutes (a list change, a stock missing from the instruments)
    if (this.states.size && this.now() - (this._ensuredAt || 0) < 5 * 60000) return;
    this._ensuredAt = this.now();
    try {
      if (typeof this.market.instruments === "function") await this.market.instruments();
    } catch (err) {
      this._ensuredAt = 0; // tried again on the next turn
      this._set("filling", `The instrument list could not be read: ${err.message}`);
      return;
    }
    for (const s of uni) {
      if (this.states.has(s)) continue;
      const tok = typeof this.market._token === "function" ? this.market._token(s) : null;
      if (!tok) continue; // not on the instrument list (renamed or delisted): left out
      this.states.set(s, S.newState(s, tok));
      this.byToken.set(tok, s);
    }
    for (const s of [...this.states.keys()]) if (!uni.includes(s)) {
      this.byToken.delete(/** @type {number} */ (/** @type {State} */ (this.states.get(s)).token));
      this.states.delete(s);
      this.rows.delete(s);
    }
    this.byToken.set(NIFTY.token, NIFTY.symbol);
    this._hold([NIFTY.token, ...[...this.states.values()].map((x) => /** @type {number} */ (x.token))]);
  }

  _tick(/** @type {Shape} */ t) {
    if (!t || !this.held.has(t.token)) return;
    const sym = this.byToken.get(t.token);
    if (!sym) return;
    const st = sym === NIFTY.symbol ? this.nifty : this.states.get(sym);
    if (!st) return;
    const was = st.tick;
    S.addTick(st, /** @type {Parameters<typeof S.addTick>[1]} */ (/** @type {unknown} */ (t)), this.now());
    this._extreme(st, /** @type {Shape | null} */ (was));
  }

  /**
   * Zerodha sends about one tick a second: a high or low traded between two of them is in no tick's price, but it moves the day's high
   * or low, which every tick carries (30 Dec 2026). When both ticks are in one bar the extreme is that bar's. When a bar ended between
   * them nobody can say whose it was: the stock's bars are read from history next, instead of at the twenty-minute re-read.
   */
  _extreme(/** @type {State} */ st, /** @type {Shape | null} */ was) {
    const bar = st.forming;
    const t = st.tick;
    if (!bar || !was || !t || t === was || S.istDate(was.at) !== S.istDate(t.at)) return;
    const high = num(t.high) && num(was.high) && Number(t.high) > Number(was.high) && Number(t.high) > bar.h;
    const low = num(t.low) && num(was.low) && Number(t.low) < Number(was.low) && Number(t.low) < bar.l;
    if (!high && !low) return;
    // before the session's first bar there is no other bar it could belong to
    if (S.bucket(was.at) !== bar.t && S.istMin(bar.t) !== S.OPEN_MIN) {
      if (!st.holeAt) st.holeAt = this.now();
      return;
    }
    if (high) bar.h = /** @type {number} */ (t.high);
    if (low) bar.l = /** @type {number} */ (t.low);
  }

  /** The stocks whose bars matter most: followed by the owner, with a call open, or eligible now. */
  _first() {
    /** @type {Set<string>} */ const out = new Set();
    try {
      for (const s of this.market.watchlist ? this.market.watchlist() : []) out.add(s);
    } catch (_) {
      /* no list: the others in their order */
    }
    for (const c of (this.rec && this.rec.calls) || []) if (!c.outcome) out.add(/** @type {string} */ (c.symbol));
    for (const [s, r] of this.rows) if (r && r.eligible) out.add(s);
    return out;
  }

  /**
   * The stream went away or came back. After more than a minute away (30 Dec 2026) every buffer has a hole: what traded meanwhile
   * came in one lump with the first tick and made that 5-minute bar look like a burst of volume. The running totals start again, and
   * every stock's bars are read from Zerodha's history again, which knows the minutes that were missed.
   */
  _stream(/** @type {string} */ state) {
    const now = this.now();
    if (state !== "live") {
      if (!this._downAt) this._downAt = now;
      return;
    }
    const away = this._downAt ? now - this._downAt : 0;
    this._downAt = 0;
    if (away <= GAP_MS) return;
    for (const st of [this.nifty, ...this.states.values()]) {
      if (!st) continue;
      st.prevVol = null;
      if (st.forming) st.forming.v0 = null;
      st.seededAt = 0;
    }
  }

  /** The next stock whose bars have never been read, or the oldest past its re-read time. One at a time. */
  async _seedNext() {
    if (this.seeding) return; // one history read at a time, whoever asks
    const now = this.now();
    let all = [this.nifty, ...this.states.values()];
    const wants = (/** @type {State} */ x) => !x.seededAt || (x.holeAt && now - x.holeAt >= HOLE_MS);
    if (all.some(wants)) {
      const first = this._first();
      all = [this.nifty, ...[...this.states.values()].sort((a, b) => Number(first.has(b.symbol)) - Number(first.has(a.symbol)))];
    }
    let st = all.find(wants);
    if (!st) {
      const old = all.filter((x) => now - x.seededAt >= RESYNC_MS).sort((a, b) => a.seededAt - b.seededAt)[0];
      // a re-read every twelve seconds at most: the buffer is full, there is no hurry
      if (!old || now - this.lastSeedAt < 12000) return;
      st = old;
    }
    this.seeding = true;
    this.lastSeedAt = now;
    st.holeAt = 0;
    const was = st.seededAt;
    try {
      const to = new Date(now);
      const from = new Date(now - 33 * 86400000); // 21 sessions and the holidays between (the set-ups look back 20 sessions)
      const bars = await this.market._call((/** @type {KiteClient} */ k) => k.historical(/** @type {number} */ (/** @type {State} */ (st).token), "5minute", from, to));
      if (was) this._checkFeed(st, bars, was, now);
      S.seed(st, bars, this.now(), now);
      // 30 Dec 2026: "yesterday" is read again on every new day. It was read once for the life of the process, so from the second
      // session the server stayed up, every row's previous high, low and close, its pivots, its 20-day volume and its daily trend
      // were a day older each morning (the server restarts only when something is deployed).
      const day = S.istDate(this.now());
      if (st !== this.nifty && (!st.daily || st.dailyDay !== day)) {
        try {
          const d = await this.market.daily(st.symbol);
          st.daily = S.dailyContext(d && d.candles, day);
          if (!(d && d.stale)) st.dailyDay = day; // an old saved copy (Zerodha did not answer) is used, and asked for again
        } catch (_) {
          if (st.dailyDay !== day) st.daily = null; // the readings that need it say so (a copy made for today is kept)
        }
      } else if (st === this.nifty && (!st.daily || st.dailyDay !== day)) {
        st.daily = S.dailyContext(this._dailyBars(bars), day);
        st.dailyDay = day;
      }
    } catch (err) {
      st.seededAt = now - RESYNC_MS + 60000; // try this one again in a minute
      st.seedError = err && err.message ? err.message : String(err);
    } finally {
      this.seeding = false;
    }
  }

  /**
   * How right the live data is (1 Jan 2027): the finished bars built here from the stream since the last read, set against Zerodha's
   * own before those take their place. Counted for the day; Site health and the live report say it.
   */
  _checkFeed(/** @type {State} */ st, /** @type {DayBar[]} */ theirs, /** @type {number} */ since, /** @type {number} */ now) {
    const day = S.istDate(now);
    const own = st.bars.filter((b) => b.t > S.bucket(since) && b.t + 300000 <= now - 5000 && S.istDate(b.t) === day);
    if (!own.length) return;
    const r = BARS.compare(own, theirs);
    if (!this.feed || this.feed.day !== day) this.feed = { day, n: 0, close: 0, high: 0, low: 0, volume: 0, missing: 0 };
    for (const k of /** @type {("n" | "close" | "high" | "low" | "volume" | "missing")[]} */ (["n", "close", "high", "low", "volume", "missing"])) {
      this.feed[k] += r[k];
      if (r[k]) processMetrics.inc("data.live_candles", r[k], { what: k === "n" ? "compared" : `${k}_off` });
    }
  }

  /** Daily candles folded from 5-minute bars (the index's yesterday, for its levels). */
  _dailyBars(/** @type {DayBar[]} */ bars) {
    /** @type {Map<string, DayBar>} */ const by = new Map();
    for (const b of bars || []) {
      const t = S.msOf(b.t);
      if (!num(t)) continue;
      const d = S.istDate(t);
      const x = by.get(d);
      if (!x) by.set(d, { t: d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 });
      else {
        x.h = Math.max(x.h, b.h);
        x.l = Math.min(x.l, b.l);
        x.c = b.c;
        /** @type {{ v: number }} */ (x).v += b.v || 0;
      }
    }
    return [...by.values()];
  }

  /* --------------------------------------------------------------------- reading */
  /** Read every stock that changed, rank, record, and decide whether the AI is needed. */
  readAll() {
    const ctx = this._readStart();
    for (const [sym, st] of this.states) this._readOne(sym, st, ctx);
    this._readEnd(ctx);
  }

  /**
   * The same reading, a few stocks at a time (31 Dec 2026). At every 5-minute close all hundred stocks have a new bar and their set-ups are
   * worked out again: in one go that held the whole server for 1.5 to 2.4 seconds, with every price, alert and exit check waiting. Now
   * whatever else is due runs between two stocks. One reading at a time.
   */
  async readSoon() {
    if (this._reading) return;
    this._reading = true;
    try {
      const ctx = this._readStart();
      let from = performance.now();
      for (const [sym, st] of [...this.states]) {
        if (this.states.get(sym) !== st) continue; // left the list while this ran
        this._readOne(sym, st, ctx);
        if (performance.now() - from < SLICE_MS) continue;
        await new Promise((r) => setImmediate(r));
        from = performance.now();
      }
      if (this._live()) this._readEnd(ctx);
    } finally {
      this._reading = false;
    }
  }

  _readStart() {
    const now = this.now();
    this.lastReadAt = now;
    const today = S.istDate(now);
    if (!this.rec || this.rec.date !== today) this.rec = this._loadDay(today);
    if (this.nifty.dirty || !this.niftyRow) {
      this.niftyRow = S.read(this.nifty, { now });
      this.nifty.dirty = false;
    }
    const nf = this.niftyRow && this.niftyRow.ready ? this.niftyRow.f : null;
    return { now, nifty: nf, market: this.lean, edges: this._edges(), changed: false };
  }

  _readOne(/** @type {string} */ sym, /** @type {State} */ st, /** @type {ReadStartOut} */ ctx) {
    const now = this.now(); // its own moment: in a reading taken in slices the ticks have moved on since the first stock
    // 30 Dec 2026: a stock whose ticks have stopped is read once more, so its row says "no tick for N s" and stops being
    // eligible. A row was read only on a tick: one that went silent kept its last call, eligible, with the tick age of that moment.
    const prev = this.rows.get(sym);
    const silent = st.tick && Number.isFinite(st.tick.at) && now - st.tick.at > 90000 && prev && prev.ready && prev.eligible;
    if (!st.dirty && prev && !silent) return;
    st.dirty = false;
    const r = S.read(st, { ...ctx, now });
    // 31 Dec 2026: under the exchange's surveillance, or not on Zerodha's intraday list: no order would be taken, so no call either
    const bar = r.ready && r.eligible && typeof /** @type {Added} */ (/** @type {unknown} */ (this)).barOf === "function" ? /** @type {{ barOf: (symbol: string) => { text: string } | null }} */ (/** @type {unknown} */ (this)).barOf(sym) : null;
    if (bar) Object.assign(r, { eligible: false, blocks: [.../** @type {string[]} */ (r.blocks), bar.text] });
    this.rows.set(sym, /** @type {Shape2} */ (/** @type {unknown} */ (r)));
    ctx.changed = true;
    // a stock that has just turned eligible (or changed side) opens a call that is followed — but not
    // again while its last call on that side is open or was opened in the last fifteen minutes (a stock
    // hovering at a rule's edge must not count as many calls)
    if (r.ready && r.eligible && (!prev || !prev.eligible || prev.side !== r.side)) {
      const recent = /** @type {Record2} */ (this.rec).calls.some((/** @type {OpenCallOut} */ c) => c.symbol === sym && c.side === r.side && (!c.outcome || now - c.at < 15 * 60000));
      if (!recent) S.openCall(/** @type {Record2} */ (this.rec), r, now, this.lean);
    }
  }

  _readEnd(/** @type {{ now: number, changed: boolean }} */ { now, changed }) {
    const rows = [...this.rows.values()];
    this.lean = S.marketLean(/** @type {Parameters<typeof S.marketLean>[0]} */ (this.niftyRow), /** @type {Parameters<typeof S.marketLean>[1]} */ (/** @type {unknown} */ (rows)));
    const priceOf = (/** @type {string} */ s) => {
      const st = this.states.get(s);
      return st && st.tick ? st.tick.last : null;
    };
    // 31 Dec 2026: by its own plan (target, stop or the square-off), and only on a price that is fresh
    const at = this.now();
    const fresh = (/** @type {unknown} */ s) => {
      const st = this.states.get(/** @type {string} */ (s));
      return st && st.tick && at - st.tick.at <= FRESH_MS ? st.tick.last : null;
    };
    S.followCalls(/** @type {Record2} */ (this.rec), fresh, at);
    // at each 5-minute close every lean is written down, to be checked fifteen minutes on
    const bar = S.bucket(now);
    if (bar !== this.lastBar) {
      // only at the close of a bar of today, and only when its fifteen minutes end inside the session (31 Dec 2026): a server up over
      // night wrote yesterday's last leans down at 9:00 and marked them on the opening gap
      if (this.lastBar && S.istDate(this.lastBar) === S.istDate(now) && S.istMin(bar) > S.OPEN_MIN && S.istMin(bar) + 15 <= S.CLOSE_MIN) {
        S.addLeans(/** @type {Record2} */ (this.rec), /** @type {Parameters<typeof S.addLeans>[1]} */ (/** @type {unknown} */ (rows)), now);
        S.addKnowledge(/** @type {Record2} */ (this.rec), /** @type {Parameters<typeof S.addKnowledge>[1]} */ (/** @type {unknown} */ (rows)), now);
      }
      this.lastBar = bar;
    }
    // on a fresh price, as the calls above are (1 Jan 2027: a lean was marked on a price from before a break in the feed)
    S.settleLeans(/** @type {Record2} */ (this.rec), fresh, now);
    S.settleKnowledge(/** @type {Record2} */ (this.rec), fresh, now);
    const ready = rows.filter((r) => r.ready).length;
    if (ready >= Math.min(20, this.states.size) && this.state !== "live") this._set("live", "");
    if (changed || !this._view) {
      this.readAt = now;
      this._view = null;
      this._push();
      this._afterRead();
    }
  }

  _ranked() {
    const rows = [...this.rows.values()].filter((r) => r.ready);
    const key = (/** @type {Shape2} */ r) => Math.abs(r.score) * (r.agree || 0);
    const picks = rows.filter((r) => r.eligible).sort((a, b) => key(b) - key(a));
    const watch = rows.filter((r) => !r.eligible && r.next.dir !== "flat" && Math.abs(r.score) >= 25).sort((a, b) => key(b) - key(a));
    // the AI's order, where it has given one, for the names it kept (eligibility is still the desk's)
    // 31 Dec 2026: for half an hour, and only while a name stands on the side the AI read. A name it liked at 10:32 stayed first all day,
    // even after turning round, and into the next morning
    const at = new Map(picks.map((r) => [r.symbol, r]));
    const order = this.aiNote && !this.aiNote.failed && this.now() - Date.parse(this.aiNote.at) < AI_ORDER_MS ? (this.aiNote.order || []).filter((s) => at.has(s) && this._noteOf(/** @type {Shape2} */ (at.get(s)))) : [];
    if (order.length) {
      const pos = new Map(order.map((s, i) => [s, i]));
      picks.sort((a, b) => (pos.has(/** @type {string} */ (a.symbol)) ? /** @type {number} */ (pos.get(/** @type {string} */ (a.symbol))) : 99) - (pos.has(/** @type {string} */ (b.symbol)) ? /** @type {number} */ (pos.get(/** @type {string} */ (b.symbol))) : 99) || key(b) - key(a));
    }
    return { picks, watch, rows };
  }

  /** The three strongest by the desk's own key: whether new names came up is asked of these, not of the list in the AI's order. */
  _deskTop(/** @type {Shape2[]} */ picks) {
    const key = (/** @type {Shape2} */ r) => Math.abs(r.score) * (r.agree || 0);
    return [...picks]
      .sort((a, b) => key(b) - key(a))
      .slice(0, 3)
      .map((r) => r.symbol);
  }

  /** What the AI said of a name: today, and of the side the name is on now. */
  _noteOf(/** @type {Shape2} */ r) {
    const n = this.aiNote && this.aiNote.notes ? this.aiNote.notes[/** @type {string} */ (r.symbol)] : null;
    return n && n.side === r.side && S.istDate(Date.parse(/** @type {AiNote} */ (this.aiNote).at)) === S.istDate(this.now()) ? n : null;
  }

  _afterRead() {
    // 28 Dec 2026: the sniper (server/sniper.js) looks after each reading; a plain signal, so the page's whole view is not built for it
    this.emit("read");
    const { picks } = this._ranked();
    this._share(picks.slice(0, 5));
    const why = this._aiNeed(picks);
    if (why) Promise.resolve(wantAi(this.ai, { key: "scanner-review", feature: "Live scanner — the AI's review", why: String(why), page: "screener" }, () => this.review(why))).catch(() => {});
  }

  /* -------------------------------------------------------------------------- AI */
  _aiNeed(/** @type {Shape2[]} */ picks) {
    const st = this.settings();
    if (st.aiMode !== "need" || !st.aiReady || st.aiToday >= st.aiDailyCap || !picks.length || this._aiBusy) return "";
    const top = this._deskTop(picks);
    const last = this.aiNote;
    const today = S.istDate(this.now());
    if (!last || S.istDate(Date.parse(last.at)) !== today) return "the first eligible list of the day";
    if (this.now() - Date.parse(last.at) < AI_GAP_MS) return "";
    const seen = new Set(last.symbols || []);
    const fresh = top.filter((s) => !seen.has(/** @type {string} */ (s)));
    if (fresh.length) return `${fresh.join(", ")} came to the top`;
    return "";
  }

  _candidate(/** @type {Shape2} */ r) {
    const f = r.f;
    return {
      symbol: r.symbol,
      eligible: r.eligible,
      side: r.side || (r.next.dir === "up" ? "long" : r.next.dir === "down" ? "short" : null),
      score: r.score,
      agreePct: Math.round((r.agree || 0) * 100),
      next: (({ dir, strength, rangeLow, rangeHigh }) => ({ dir, strength, rangeLow, rangeHigh }))(this._lean(r.next)),
      plan: r.plan,
      reasons: r.reasons.slice(0, 6).map((/** @type {{ id: string, text: string, weight: number }} */ x) => x.text),
      against: r.against.slice(0, 4).map((/** @type {{ id: string, text: string, weight: number }} */ x) => x.text),
      blocks: r.blocks,
      setups: (r.f.setups || []).map((/** @type {Su} */ su) => this._withEdge(su, this._edges())).map((/** @type {WithEdgeOut} */ su) => ({ setup: su.name, side: su.side, why: su.why, measured: LP.words(/** @type {Parameters<typeof LP.words>[0]} */ (su.edge)) })),
      data: { last: f.last, chgPct: f.chgPct, vwap: f.vwap, vsVwapAtr: f.vsVwapAtr, rsi: f.rsi, adx: f.adx, macdHist: f.macdHist, supertrend: f.supertrend, orb: f.orb, relVol: f.relVol, rsNifty: f.rsNifty, bookBuyPct: f.bookBuyPct, atrPct: f.atrPct, pdh: f.pdh, pdl: f.pdl, dailyTrend: f.dailyTrend, turnoverCr: f.turnoverCr },
      // the knowledge base's checks on this stock now (market/situation.js): which rules agree, which argue against
      knowledge: f.knowledge && f.knowledge.notes.length ? { vote: f.knowledge.vote, voteRecord: this._knowledge().proof, checks: f.knowledge.notes.slice(0, 7).map((/** @type {Note} */ n) => `[${n.stance}${n.side === "both" ? "" : ` ${n.side}`}] ${n.text} (${n.title})`) } : null,
    };
  }

  /** The AI Engine's look at the desk's candidates. `why` says what asked for it. */
  async review(/** @type {string} */ why = "you asked") {
    if (this._aiBusy) throw new ScannerError("The AI is already reviewing the list.", "busy", 409);
    if (!this.ai || !this.ai.scanAi || !this.ai.scanAi.ready()) throw new ScannerError("No AI company is set up: add a key on the AI page.", "not_configured", 409);
    const asked = why === "you asked";
    const st = this.settings();
    if (!asked && this.ai.guard && !this.ai.guard.autoAllowed()) return null; // AI credit protection: only a click asks the AI
    if (!asked && st.aiToday >= st.aiDailyCap) return null;
    const { picks, watch } = this._ranked();
    const cands = [...picks.slice(0, MAX_PICKS), ...watch.slice(0, 4)];
    if (!cands.length) throw new ScannerError("Nothing to review yet: no stock is eligible or close to it.", "no_data", 409);
    this._aiBusy = true;
    const at = this.now();
    try {
      const input = {
        timeIST: clock(at).slice(0, 5),
        market: this.lean ? { score: this.lean.score, dir: this.lean.dir, nifty: /** @type {NonNullable<ReturnType<Scanner["_market"]>>} */ (this._market()).nifty, breadth: /** @type {NonNullable<ReturnType<typeof S.marketLean>>} */ (this.lean).breadth } : null,
        standing: this._standingWords(),
        record: S.recordSummary(this.rec || S.newRecord(S.istDate(at))),
        history: this._history().summary,
        candidates: cands.map((r) => this._candidate(r)),
        // the desk's knowledge base: only the rules that matter now (the set-ups in play, the time of day, risk, costs)
        playbook: KB.relevant({ setups: cands.flatMap((r) => (r.f.setups || []).map((su) => su.id)), minute: S.istMin(at), market: this.lean }, 3000),
      };
      const r = await this.ai.scanAi.review(input, { fresh: asked });
      if (!r) throw new Error("no answer");
      if (!r.cached) this._countAi();
      const known = new Map(cands.map((x) => [x.symbol, x]));
      /** @type {Record<string, Note2>} */ const notes = {};
      /** @type {string[]} */ const order = [];
      for (const o of r.picks) {
        const x = known.get(o.symbol);
        if (!x || notes[o.symbol]) continue; // only the desk's candidates, once each
        notes[o.symbol] = { side: x.side, keep: o.keep, thesis: o.thesis, risk: o.risk, confidence: o.confidence };
        if (o.keep && x.eligible) order.push(o.symbol);
      }
      this.aiNote = { at: new Date(this.now()).toISOString(), clock: clock(this.now()), by: r.by, why, summary: r.summary, marketView: r.marketView, notes, order, symbols: this._deskTop(picks) };
    } catch (err) {
      this.aiNote = { at: new Date(this.now()).toISOString(), clock: clock(this.now()), failed: true, why, error: String(err && err.message ? err.message : err).slice(0, 160), symbols: picks.slice(0, 3).map((x) => x.symbol), notes: (this.aiNote && this.aiNote.notes) || {} };
    } finally {
      this._aiBusy = false;
      this._view = null;
      this._push(true);
    }
    return this.aiNote;
  }

  _share(/** @type {Shape2[]} */ top) {
    if (!this.ai || !this.ai.shared || !top.length) return;
    const key = top.map((r) => `${r.symbol}:${r.side}`).join(",");
    if (key === this._shared && this.now() - (this._sharedAt || 0) < 10 * 60000) return;
    this._shared = key;
    this._sharedAt = this.now();
    top.forEach((r, i) => {
      try {
        const note = this.aiNote && !this.aiNote.failed ? this._noteOf(r) : null;
        /** @type {AiService} */ (this.ai).shared.publish({
          feature: "scanner",
          symbol: r.symbol,
          by: note ? `Desk + ${/** @type {AiNote} */ (this.aiNote).by}` : "Desk scanner",
          last: r.f.last,
          summary: `Live scanner #${i + 1}: ${callWord(/** @type {string} */ (r.side), this._standing(r.side))}, score ${r.score} (${Math.round(r.agree * 100)}% agree). ${this._lean(r.next).text} Plan: entry ${/** @type {PlanOut} */ (r.plan).entry}, stop ${/** @type {PlanOut} */ (r.plan).stop}, T1 ${/** @type {PlanOut} */ (r.plan).t1}.${note && note.thesis ? ` AI: ${note.thesis}` : ""}`,
          tags: { side: /** @type {string} */ (r.side), rank: i + 1, lean: this._lean(r.next).dir, strength: this._lean(r.next).strength },
          facts: { entry: /** @type {PlanOut} */ (r.plan).entry, stop: /** @type {PlanOut} */ (r.plan).stop, target: /** @type {PlanOut} */ (r.plan).t1, target2: /** @type {PlanOut} */ (r.plan).t2 },
          ttlMin: 15,
        });
      } catch (_) {
        /* sharing never fails the scan */
      }
    });
  }

  /* ---------------------------------------------------------------------- record */
  _loadDay(/** @type {string} */ date) {
    const d = this.docs ? this.docs.read(dayDoc(date), null) : null;
    const rec = d && d.record && d.record.date === date ? d.record : S.newRecord(date);
    if (!Array.isArray(rec.leans)) rec.leans = [];
    return rec;
  }

  /** Once a day: the day records older than 45 days are deleted (they were kept for ever, and all loaded at each start). */
  _pruneDays(/** @type {string} */ today) {
    if (this._prunedOn === today || !this.docs || typeof this.docs.remove !== "function") return;
    /** @type {string | undefined} */
    this._prunedOn = today;
    const t = Date.parse(`${today}T00:00:00Z`);
    for (let k = 46; k <= 500; k += 1) {
      const old = new Date(t - k * 86400000).toISOString().slice(0, 10);
      if (this.docs.read(dayDoc(old), null)) this.docs.remove(dayDoc(old));
    }
  }

  _save(/** @type {boolean} */ force = false) {
    if (!this.docs || !this.rec) return;
    this.lastSaveAt = this.now();
    try {
      const light = { ...this.rec, leans: force ? [] : this.rec.leans.slice(-1500), kbOpen: force ? [] : (this.rec.kbOpen || []).slice(-1500) };
      this.docs.write(dayDoc(this.rec.date), { date: this.rec.date, savedAt: new Date(this.now()).toISOString(), record: light, summary: S.recordSummary(this.rec), last: this._view ? { at: this._view.at, market: this._view.market, picks: this._view.picks.slice(0, 5) } : null });
      const h = this.docs.read(RECORD, null) || { sessions: [] };
      const sum = S.recordSummary(this.rec);
      h.sessions = [...h.sessions.filter((/** @type {Shape4} */ x) => x.date !== /** @type {Record2} */ (this.rec).date), sum].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-30);
      this.docs.write(RECORD, h);
      if (force) this._keepYears(h.sessions);
      if (sum.knowledge) {
        const kb = this.docs.read(KB_DOC, null) || { days: [] };
        kb.days = [...kb.days.filter((/** @type {{ date: string }} */ x) => x.date !== /** @type {Record2} */ (this.rec).date), { date: /** @type {Record2} */ (this.rec).date, ...sum.knowledge }].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-120);
        this.docs.write(KB_DOC, kb);
      }
      this._hist = null;
      this._pruneDays(this.rec.date);
    } catch (err) {
      this.log.error(`[scanner] could not save the record: ${err.message}`);
    }
  }

  /** The sessions' sums by set-up, a file a year. All thirty are looked at each time, so a day whose end the server missed is filled in. */
  _keepYears(/** @type {(Shape4 & { lean?: unknown })[]} */ sessions) {
    for (const year of new Set(sessions.map((x) => String(x.date).slice(0, 4)))) {
      const kept = this.docs.read(yearDoc(year), null) || { sessions: [] };
      const byDate = new Map(kept.sessions.map((/** @type {{ date: string }} */ x) => [x.date, x]));
      for (const { lean: _lean, ...x } of sessions) if (String(x.date).startsWith(year) && x.calls) byDate.set(x.date, x);
      const next = [...byDate.keys()].sort().map((d) => byDate.get(d));
      if (JSON.stringify(next) !== JSON.stringify(kept.sessions)) this.docs.write(yearDoc(year), { sessions: next });
    }
  }

  /** The last thirty sessions' record, added up. */
  _history() {
    if (this._hist && this.now() - this._hist.at < 60000) return this._hist.v;
    const h = (this.docs && this.docs.read(RECORD, null)) || { sessions: [] };
    const s = h.sessions || [];
    // 31 Dec 2026: the calls are counted by their own plan (market/scan.js FOLLOW). The sessions followed under the earlier rule (thirty
    // minutes) stay on file and are said beside the new count until it has sessions of its own; they are never added to it
    const cur = s.filter((/** @type {Shape4} */ x) => x.rule === S.FOLLOW);
    const old = s.filter((/** @type {Shape4} */ x) => x.rule !== S.FOLLOW);
    const add = (/** @type {string} */ k) => cur.reduce((/** @type {number} */ a, /** @type {Shape4} */ x) => a + (/** @type {Record<string, number>} */ (/** @type {unknown} */ (x))[k] || 0), 0);
    const tg = add("targets");
    const sp = add("stops");
    /** @type {Record<string, Strong>} */ const lean = {};
    for (const x of s) {
      for (const [k, v] of Object.entries(x.lean || {})) {
        const t = lean[k] || (lean[k] = { n: 0, right: 0, wrong: 0 });
        t.n += v.n || 0;
        t.right += v.right || 0;
        t.wrong += v.wrong || 0;
      }
    }
    for (const v of Object.values(lean)) v.rightPct = v.right + v.wrong ? Math.round((v.right / (v.right + v.wrong)) * 100) : null;
    // what the followed calls made after charges, whole sessions as the unit of error; finished sessions only, so that no word turns
    // in the middle of a day. `by`: the same by side, hour, score and the market's lean
    const finished = (/** @type {Shape4[]} */ list) => /** @type {Netted[]} */ (list).filter((x) => x.net && x.net.n && !(this.rec && x.date === this.rec.date));
    const done = finished(cur);
    const earlier = S.knowledgeTrust(finished(old).map((x) => x.net));
    const groups = [...new Set(done.flatMap((x) => Object.keys(x.net.by || {})))].sort();
    const trust = S.knowledgeTrust(done.map((x) => x.net));
    const by = Object.fromEntries(groups.map((g) => [g, S.knowledgeTrust(done.map((x) => (x.net.by || {})[g]))]));
    // does a higher score do better (31 Dec 2026)? each session's calls of 75 and more against its others, after charges
    const score = sortsOf(
      /** @type {Parameters<typeof sortsOf>[0]} */ (/** @type {unknown} */ (done.map((x) => {
        /** @type {Partial<NonNullable<typeof x.net.by>>} */ const b = x.net.by || {};
        const rest = /** @type {{ n: number, net: number }[]} */ ([b["score:60-74"], b["score:under 60"]].filter((g) => g && g.n > 0));
        const n = rest.reduce((a, g) => a + g.n, 0);
        return { hi: b["score:75+"], lo: n ? { n, net: rest.reduce((a, g) => a + g.n * g.net, 0) / n } : null };
      }))),
    );
    const v = { sessions: s.slice(-10), summary: { sessions: s.length, callSessions: cur.length, calls: add("calls"), targets: tg, stops: sp, timedOut: add("timedOut"), hitPct: tg + sp ? Math.round((tg / (tg + sp)) * 100) : null, lean, trust, by, score, ...(earlier.calls ? { earlier } : {}) } };
    this._hist = { at: this.now(), v };
    return v;
  }

  /** The lean as it is shown: held back while its strength has been wrong more often than right (market/scan.js shownLean). */
  _lean(/** @type {Next} */ next) {
    return S.shownLean(next, this._history().summary);
  }
  /**
   * What a call on this side may say: its own side's record decides once it has the sessions, all calls' until then.
   * @returns {{ proof: string, act: boolean, text: string }}
   */
  _standing(/** @type {string | null} */ side = null) {
    const h = this._history().summary;
    const own = side ? h.by[`side:${side}`] : null;
    const enough = !side || Boolean(own && own.sessions >= RULE.minDays);
    const st = standing(enough && own ? own : h.trust);
    // 2 Jan 2027: longs that pay prove nothing about shorts. A side with too few sessions of its own may be told all calls' record, never act on it
    if (!enough && st.act) return { ...st, proof: "not proven", act: false, text: `${side === "short" ? "sell" : "buy"} calls have only ${own ? own.sessions : 0} of the ${RULE.minDays} sessions they need; both sides together: ${st.text.replace(/^such calls /, "")}` };
    // until the count by the plan has a session of its own, the earlier count is said beside it: said, and never acted on
    if (!h.trust.sessions && h.earlier) return { ...st, act: false, text: `such calls are being counted afresh by their own plan; ${recordText(h.earlier).replace(/^such calls /, "by the earlier thirty-minute count they ")}` };
    return st;
  }
  /** The same in a sentence, for the AI. */
  _standingWords() {
    const st = this._standing();
    return `${st.text.charAt(0).toUpperCase()}${st.text.slice(1)}. ${st.act ? "Their record is proven." : "A stock that clears the rules is one to watch, not a proven entry: say so."}`;
  }
  /** The market's lean as it is shown: the NIFTY's own next move answers to the same record as every stock's. */
  _market() {
    const m = this.lean;
    return m && m.nifty ? { ...m, nifty: { ...m.nifty, next: this._lean(m.nifty.next) } } : m;
  }
  /** Sessions kept from before the calls were counted after charges: worked out from their own day records, one a pass. */
  _backfill() {
    if (this._filled || !this.docs) return;
    const h = this.docs.read(RECORD, null);
    const x = ((h && h.sessions) || []).find((/** @type {Shape4} */ y) => y.net === undefined && !(this.rec && y.date === this.rec.date));
    if (!x) {
      this._filled = true;
      return;
    }
    const d = this.docs.read(dayDoc(x.date), null);
    x.net = S.callsNet(d && d.record && Array.isArray(d.record.calls) ? d.record.calls : []);
    this.docs.write(RECORD, h);
    this._hist = null;
    this._view = null;
  }
  /** How the leans of each strength and the followed calls did over the last sessions (the owner's report). */
  leanRecord() {
    return this._history().summary;
  }

  /* ------------------------------------------------------------------------ views */
  _row(/** @type {Shape2} */ r, /** @type {number | null} */ rank = null) {
    const f = r.f;
    const note = this._noteOf(r);
    return {
      rank,
      symbol: r.symbol,
      eligible: r.eligible,
      side: r.side,
      stand: r.side ? this._standing(r.side) : null,
      score: r.score,
      agree: r.agree,
      next: this._lean(r.next),
      plan: r.plan,
      reasons: r.reasons.slice(0, 5),
      against: r.against.slice(0, 3),
      blocks: r.blocks,
      setups: (f.setups || []).map((/** @type {Su} */ su) => this._withEdge(su, this._edges())),
      // the rows go out on every push: the first few checks only (the warnings come first); the detail has all
      knowledge: KC.brief(f.knowledge, { limit: 4 }),
      ai: note,
      f: { last: f.last, chgPct: f.chgPct, vwap: f.vwap, vsVwapPct: f.vsVwapPct, vsVwapAtr: f.vsVwapAtr, ema9: f.ema9, ema21: f.ema21, rsi: f.rsi, macdHist: f.macdHist, supertrend: f.supertrend, adx: f.adx, plusDI: f.plusDI, minusDI: f.minusDI, atr5: f.atr5, atrPct: f.atrPct, bbPctB: f.bbPctB, squeeze: f.squeeze, orb: f.orb, orh: f.orh, orl: f.orl, pdh: f.pdh, pdl: f.pdl, relVol: f.relVol, rsNifty: f.rsNifty, roc3: f.roc3, bookBuyPct: f.bookBuyPct, dayHigh: f.dayHigh, dayLow: f.dayLow, turnoverCr: f.turnoverCr, dailyTrend: f.dailyTrend },
    };
  }

  /** What the page shows: the market, the eligible picks, the near misses, the board, the record. */
  view() {
    if (this._view) return this._view;
    const now = this.now();
    const { picks, watch, rows } = this._ranked();
    const seeded = [...this.states.values()].filter((x) => x.seededAt && !x.seedError).length;
    const ticking = [...this.states.values()].filter((x) => x.tick && now - x.tick.at < 60000).length;
    this._view = {
      at: new Date(now).toISOString(),
      clock: clock(now),
      readAt: this.readAt ? new Date(this.readAt).toISOString() : null,
      state: this.state,
      reason: this.reason,
      universe: { name: "NIFTY 100", size: this.states.size || this.universe().length, seeded, ticking, ready: rows.length },
      market: this._market(),
      stand: this._standing(),
      picks: picks.slice(0, MAX_PICKS).map((r, i) => this._row(r, i + 1)),
      watch: watch.slice(0, MAX_WATCH).map((r) => this._row(r)),
      eligibleCount: picks.length,
      board: [...this.rows.values()]
        .map((r) => (r.ready ? { s: r.symbol, last: r.f.last, chg: r.f.chgPct, sc: r.score, ag: r.agree, dir: this._lean(r.next).dir, str: this._lean(r.next).strength, el: r.eligible, side: r.side, vw: r.f.vsVwapPct, rsi: r.f.rsi, adx: r.f.adx, rv: r.f.relVol, rsn: r.f.rsNifty, orb: r.f.orb, st: r.f.supertrend, why: r.eligible ? (r.reasons[0] ? r.reasons[0].text : "") : r.blocks[0] || "", su: (r.f.setups || []).map((x) => `${x.id}:${x.side}`) } : { s: r.symbol, wait: r.reason }))
        .sort((a, b) => (b.el ? 1 : 0) - (a.el ? 1 : 0) || Math.abs(b.sc || 0) - Math.abs(a.sc || 0)),
      record: this.rec ? S.recordSummary(this.rec) : null,
      history: this._history().summary,
      ai: this.aiNote ? { at: this.aiNote.at, clock: this.aiNote.clock, by: this.aiNote.by || null, why: this.aiNote.why, summary: this.aiNote.summary || "", marketView: this.aiNote.marketView || "", failed: Boolean(this.aiNote.failed), error: this.aiNote.error || "" } : null,
      aiBusy: this._aiBusy,
      settings: this.settings(),
      rules: S.RULES,
    };
    return this._view;
  }

  /** The latest reading of one stock in short form (the paper robot reads it to see whether the call has flipped). */
  rowOf(/** @type {string} */ symbol) {
    const r = this.rows.get(String(symbol || "").toUpperCase());
    return r && r.ready ? { symbol: r.symbol, eligible: r.eligible, side: r.side, score: r.score, agree: r.agree } : null;
  }

  /** The last price seen on the stream for one stock. */
  priceOf(/** @type {string} */ symbol) {
    const st = this.states.get(String(symbol || "").toUpperCase());
    return st && st.tick && num(st.tick.last) ? st.tick.last : null;
  }

  /**
   * Everything about one stock in the buffer.
   * @returns {Detail}
   */
  detail(/** @type {string} */ symbol) {
    const s = String(symbol || "").toUpperCase();
    const st = this.states.get(s);
    if (!st) throw new ScannerError(`${s || "That stock"} is not in the NIFTY 100 scanner.`, "not_found", 404);
    const r = this.rows.get(s) || S.read(st, { now: this.now(), nifty: this.niftyRow && this.niftyRow.ready ? this.niftyRow.f : null, market: this.lean });
    if (!r.ready) return { symbol: s, ready: false, reason: r.reason };
    return { ...this._row(/** @type {Shape2} */ (r)), knowledge: KC.brief(/** @type {Parameters<typeof KC.brief>[0]} */ (r.f.knowledge), { limit: 14 }), ready: true, f: r.f, votes: r.votes, reasons: r.reasons, against: r.against, calls: (this.rec ? this.rec.calls : []).filter((/** @type {OpenCallOut} */ c) => c.symbol === s).slice(-10) };
  }

  /** A short form for TradeAI's agent. */
  brief() {
    const v = this.view();
    return {
      state: v.state,
      reason: v.reason,
      at: v.clock,
      market: v.market,
      standing: this._standingWords(),
      eligible: v.picks.map((p) => ({ rank: p.rank, symbol: p.symbol, side: p.side, call: callWord(/** @type {string} */ (p.side), /** @type {StandingOut} */ (p.stand)), score: p.score, agreePct: Math.round(p.agree * 100), next: p.next.text, plan: p.plan, reasons: p.reasons.map((x) => x.text).slice(0, 3), ai: p.ai })),
      nearMisses: v.watch.map((p) => ({ symbol: p.symbol, lean: p.next.dir, score: p.score, blockedBy: p.blocks.slice(0, 2) })),
      record: v.record,
      history: v.history,
      ai: v.ai,
    };
  }

  /* ----------------------------------------------------------------------- push */
  _push(/** @type {boolean} */ now = false) {
    if (!this.listenerCount("update")) return;
    if (now) {
      clearTimeout(/** @type {NodeJS.Timeout} */ (this._pushTimer));
      this._pushTimer = null;
      this.emit("update", this.view());
      return;
    }
    if (this._pushTimer) return;
    this._pushTimer = setTimeout(() => {
      this._pushTimer = null;
      this.emit("update", this.view());
    }, 200);
    if (this._pushTimer.unref) this._pushTimer.unref();
  }

  /** A page wants the scanner: `send(view)` now and on every change, until the returned function is called. */
  watch(/** @type {(v: ViewOut) => number} */ send) {
    this.on("update", send);
    try {
      send(this.view());
    } catch (_) {
      /* the page went away */
    }
    return () => this.off("update", send);
  }
}

module.exports = { Scanner, ScannerError, NIFTY };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/kite").KiteClient>} KiteClient */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {import("./market/scan").DailyContextOut} DailyContextOut */
/** @typedef {import("./market/scan").DailyContextPivots} DailyContextPivots */
/** @typedef {import("./market/scan").KnowledgeTrustOut} KnowledgeTrustOut */
/** @typedef {import("./market/scan").NewStateOut} NewStateOut */
/** @typedef {import("./market/scan").OpenCallOut} OpenCallOut */
/** @typedef {import("./market/scan").PlanOut} PlanOut */
/** @typedef {import("./market/situation").BriefOut} BriefOut */
/** @typedef {import("./market/situation").ForAiCheck} ForAiCheck */
/** @typedef {import("./market/standing").StandingOut} StandingOut */
/** @typedef {import("./market/ticker").BookOfDepth} BookOfDepth */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {NonNullable<NonNullable<ReturnType<Scanner["_history"]>>["summary"]> & { earlier?: KnowledgeTrustOut }} HistorySummary */
/** @typedef {NonNullable<ReturnType<Scanner["_edges"]>>} EdgesOut */
/** @typedef {NonNullable<NonNullable<ReturnType<Scanner["view"]>>["rules"]>} ViewRules */
/** @typedef {{ id: string, topic: string, title: string, stance: string, side: string, text: string, weight: number, counts: boolean }} Note */
/** @typedef {{ market: MarketService, ai?: AiService | null, docs: FileDocs, now?: () => number, log?: Log, universe?: (() => string[]) | string[] | null, isTradingDay?: (date: string) => boolean }} ConstructorArgs */
/** @typedef {import("./market/scan").LastTick & { token: number }} Shape */
/** @typedef {{ id: string, name: string, side: string, entry: number, stop: number, target: number, risk: number, rr: number, quality: number, why: string, again: boolean }} Su */
/** @typedef {NonNullable<ReturnType<Scanner["_readStart"]>>} ReadStartOut */
/** @typedef {{ symbol?: string, ready: boolean, f: Shape3, score: number, agree: number, reasons: { id: string, text: string, weight: number }[], against: { id: string, text: string, weight: number }[], votes?: Votes, next: Next, eligible?: boolean, side: string | null, blocks: string[], plan: PlanOut | null, reason?: string, rank?: number | null, stand?: StandingOut, setups?: WithEdgeOut[], knowledge: BriefOut, ai?: ReviewNotesUPCO, calls?: OpenCallOut[] }} Shape2 */
/** @typedef {{ ready?: boolean, symbol: string, at?: number, last: number, prevClose?: number, chgPct: number, gapPct?: number, dayOpen: number, dayHigh: number, dayLow: number, rangePos?: number, vwap: number, vsVwapPct: number, vsVwapAtr: number, ema9: number, ema21: number, ema9Slope?: number, rsi: number, macdHist: number, macdHistPrev?: number, supertrend: number, supertrendLine?: number, adx: number, plusDI: number, minusDI: number, atr5: number, dayAtr?: number, atrPct: number, bbPctB: number, bbWidth?: number, squeeze: boolean, orh: number, orl: number, orb: string, pdh: number, pdl: number, pdc?: number, pivots?: DailyContextPivots, relVol: number, dayVol?: number, rsNifty: number, rs30?: number, ret30?: number, roc3: number, bookBuyPct: number, swingLow?: number, swingHigh?: number, turnoverCr: number, dailyTrend: number, dailyRsi?: number, bars?: number, todayBars?: number, minsIn?: number, tickAge?: number, setups: Su[], knowledge: Knowledge }} Shape3 */
/** @typedef {{ notes: Note[], vote: number | null, long: number, short: number, cautions: number, voteWhy: string }} Knowledge */
/** @typedef {{ vwap: number, ema: number, supertrend: number, macd: number, rsi: number, adx: number, orb: number, prevday: number, pivots: number, rs: number, volume: number, book: number, momentum: number, bollinger: number, daily?: number, market?: number }} Votes */
/** @typedef {import("./market/scan").Next} Next */
/** @typedef {NonNullable<ReturnType<Scanner["_withEdge"]>>} WithEdgeOut */
/** @typedef {NonNullable<NonNullable<NonNullable<Awaited<ReturnType<Scanner["review"]>>>["notes"]>["UPCO"]>} ReviewNotesUPCO */
/** @typedef {{ date: string, rule?: string, calls: number, settled?: number, open?: number, targets: number, stops: number, timedOut: number, hitPct?: number | null, avgR?: number | null, lean: { strong?: Strong, moderate?: Strong, weak?: Strong }, bySetup?: Record<string, never>, net: { n: number, net: number, by: Record<string, { n: number, net: number }> } | null, knowledge: Knowledge2 | null }} Shape4 */
/** @typedef {{ n: number, right: number, wrong: number, rightPct?: number | null }} Strong */
/** @typedef {{ vote?: number | null, cautions?: number, notes?: Note[], TOPICS?: { id: string, title: string, tags: string[], rules: string[] }[], SETUP_NOTES?: Record<string, { name: string, rules: string, avoid: string }>, ALL?: ALLRow[], AREAS?: string[], PACKS?: PACKS, relevant?: (ctx?: Ctx, maxChars?: number) => string, all?: () => { topics: object[], setups: object[], areas: object[], count: number }, search?: (query: string, o1?: { limit: number }) => object[], searchText?: (query: string, o1?: { limit: number, maxChars: number }) => string, packFor?: (feature: string | null) => string, how?: string, checks?: ForAiCheck[], rules?: string[] }} Knowledge2 */
/** @typedef {{ id: string, title: string, tags?: string[], rules: string[], area: string, keys: string }} ALLRow */
/** @typedef {{ copilot: string[], "ensemble-live": string[], decision: string[], exit: string[], "exit-levels": string[], coach: string[], research: string[], "ensemble-research": string[], strategist: string[], picks: string[], review: string[], dayreview: string[], debrief: string[], learn: string[], indices: string[], social: string[], tradeai: string[], whatsapp: string[], robot: string[] }} PACKS */
/** @typedef {{ setups: string[], minute: number, market: MarketService }} Ctx */
/** @typedef {NonNullable<ReturnType<Scanner["view"]>>} ViewOut */
/** @typedef {NewStateOut & { dailyDay?: string, seedError?: string }} State */
/** @typedef {{ t: number, o: number, h: number, l: number, c: number, v: number, v0: number }} Forming */
/** @typedef {{ side: string | null, keep: boolean, thesis: string, risk: string, confidence: string }} Note2 */
/** @typedef {{ at: string, clock: string, by?: string, why: string, summary?: string, marketView?: string, notes?: Record<string, Note2>, order?: string[], symbols?: (string | undefined)[], failed?: boolean, error?: string }} AiNote the AI's latest review */
/** @typedef {{ barOf?: (symbol: string) => { text: string } | null | undefined }} Added what app.js adds */
/** @typedef {import("./market/scan").NewRecordOut} Record2 the day's record of calls and leans */
/** @typedef {Shape4 & { net: NonNullable<Shape4["net"]> }} Netted a session that has its figures after charges */
/** @typedef {NonNullable<Parameters<typeof LP.words>[0]> & { days?: number, winPct?: number }} Measured one set-up's measured record */
/** @typedef {{ symbol?: string, ready?: boolean, reason?: string } & Record<string, unknown>} Detail everything about one stock */
