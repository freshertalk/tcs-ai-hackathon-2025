"use strict";
// The flight deck: every open position watched from the entry to the exit, with no page open.
//
//   WATCH     every 10 seconds in NSE hours (while Zerodha is connected) the open positions are read;
//             a new one opens a "flight", a closed one lands it. Each open position's instrument is
//             followed on the live stream with its five best bids and offers (the order-flow engine).
//   COACH     on every streamed tick (at most four looks a second per position) the exit coach
//             (trading/exitcoach.js) reads the position against the tape, the book, the levels and
//             the forecasts, and says HOLD, TIGHTEN, BOOK PART or EXIT NOW with the price. The slow
//             inputs — 1-minute bars, the desk's levels and live call, the Live Pulse, the news about
//             the stock, the market's tide, the NSE forecast from the world, the day's goal — are
//             refreshed every 20–30 seconds; the look itself is arithmetic in memory, so the board
//             moves within a fraction of a second of the price.
//   TELL      each look is pushed to the Live board (app.js: a Server-Sent Events stream); a change to
//             EXIT NOW also goes to Telegram / WhatsApp (once per position every 10 minutes). The AI
//             Engine gives a second opinion on a change of signal or on request — sparingly: one per
//             position every 5 minutes, within a daily limit.
//   LEVELS    the AI Engine also researches each position's exit levels — when it comes onto the
//             board, when its first target is reached, when the levels go stale, or on request. It
//             chooses by id from the desk's own level map (trading/exitlevels.js); every choice is
//             checked against that map before it is shown (a level that is not on it, is on the
//             wrong side, is not worth the costs or is out of reach is left out and listed), the
//             price moving through a level is marked the moment it happens, and after the close each
//             set is scored on the day's 1-minute bars — the AI's record here is counted, not assumed.
//   RECORD    the CCTV: a snapshot of every open position every 15 seconds (price, bid, offer, who is
//             pressing, the exit pressure, the signal, the P&L) and every event (entry, each change
//             of signal, each AI opinion, each alert, the exit), kept in the database one record per
//             day (flight/DATE.json) for the replay after the close and the analysis over time.
//
// It reads the account and the market. It never places, changes or cancels an order: the board's Exit
// button only opens the order ticket, which the trader confirms. It lives outside server/ai (which
// holds no timers).

const { EventEmitter } = require("node:events");
const { Voice } = require("./messages");
const { peek } = require("./docs");
const { coach, newMemory, RANK } = require("./trading/exitcoach");
const { breakEvenPct } = require("./trading/exitguard-rules");
const { bookNow } = require("./market/flow");
const { levelMap, verify, track, settle, record, fiveMinute } = require("./trading/exitlevels");
const { nseOpen } = require("./alert-watch");
const { squareOffAt } = require("./market/session");
const KC = require("./market/situation");
const { wantAi } = require("./ai/spend"); // an automatic AI wish becomes an ask the owner can allow (23 Nov 2026)
const { guardedTick } = require("./heal");
const { withPriority } = require("./kite-governor"); // 6 Dec 2026: the live board feeds open screens (the "interactive" lane)

const IST = 5.5 * 3600 * 1000;
const SETTINGS = "flight/settings.json";
const INDEX = "flight/index.json";
const LEVELS = "flight/ai-levels.json"; // every scored set of AI levels: the track record
const dayName = (/** @type {string} */ date) => `flight/${date}.json`;
const POS_MS = 10000; // the positions are read this often
const CTX_MS = 25000; // the slow inputs of one position
const MKT_MS = 30000; // the market-wide inputs
const SNAP_MS = 15000; // one CCTV frame per position
const SAVE_MS = 60000;
const LOOK_MS = 250; // at most four looks a second per position
const LVL_AUTO_MS = 10 * 60000; // by itself: one research per position at most this often …
const LVL_EVENT_MS = 3 * 60000; // … or this often when a target was reached or the stop broken
const LVL_ASK_MS = 60000; // on request
const LVL_OLD_MS = 60 * 60000; // a set this old is looked at again if the price has moved away
const MAX_SETS = 12;
const KEEP_DAYS = 180;
const MAX_SNAPS = 2400;
const COLS = ["t", "last", "bid", "ask", "buyersPct", "bookPressure", "exitPressure", "state", "pnl"];
/** @type {Record<string, string | number | boolean>} */ const DEFAULTS = { aiMode: "change", aiDailyCap: 30, notify: true };
const AI_MODES = ["change", "ask", "off"];

const { num, r2, istDate, with2 } = require("./figures");
const clock = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(11, 16);
const rs = (/** @type {number | null | undefined} */ x) => (num(x) ? `₹${with2(Number(x))}` : "—");
const signed = (/** @type {number} */ x) => (num(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(Math.round(x)).toLocaleString("en-IN")}` : "—");

class FlightError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** The last word written down for a flight (it survives a restart with the record); null when none was. */
const lastWord = (/** @type {Flight} */ flight) => {
  const ev = flight && Array.isArray(flight.events) ? [...flight.events].reverse().find((e) => e.kind === "signal" && e.state) : null;
  return ev ? ev.state : null;
};

class FlightDeck extends EventEmitter {
  /**
   * @param trading  the TradingService (reads only: status, positions, trades, journal)
   * @param market   the MarketService (ticks, the order-flow engine, bars, verdict, pulse, context, forecast, social)
   * @param ai       the AiService (optional): ai.exitAdvisor
   * @param goal     () => the day's goal state as last read ("ok", "target"…), or null
   */
  constructor(/** @type {ConstructorArgs} */ { trading, market, ai = null, docs, notifier = null, goal = null, now = () => Date.now(), log = console }) {
    super();
    this.trading = trading;
    this.market = market;
    this.ai = ai;
    this.docs = docs;
    this.notifier = notifier;
    this.voice = new Voice({ now });
    this.goal = goal;
    this._fno = null; // the stocks that have futures or options: these have a closing auction and are squared off earlier
    this._fnoDay = "";
    /** @type {EvidenceDesk | null} */
    this.evidence = null; // set by app.js: the evidence desk (server/evidence.js) — the next 15 minutes for each position
    /** @type {Learner | null} */
    this.learn = null; // set by app.js: the level learner (server/learn.js) — how often each kind of level has held
    this.now = now;
    this.log = log;
    /** @type {Map<string, Slot>} */ this.slots = new Map(); // key → the open position being flown
    /** @type {OtherRow[]} */
    this.other = []; // open positions the coach does not fly (derivatives)
    /** @type {MktState} */ this.mkt = { at: 0, tide: null, forecast: null, mood: null };
    /** @type {DayRecord | null} */
    this.rec = null; // today's record
    this.dirty = false;
    /** @type {NodeJS.Timeout[]} */ this.timers = [];
    this._syncing = null;
    /** @type {{ at: string | null, error: string, positions: number }} */ this.last = { at: null, error: "", positions: 0 };
    this._onTick = (/** @type {Quote} */ t) => {
      for (const slot of this.slots.values()) if (slot.token === t.token) this._look(slot, t);
    };
  }

  /* ---------------------------------------------------------------------------- settings */
  settings() {
    const d = this.docs.read(SETTINGS, null) || {};
    const cap = Number(d.aiDailyCap);
    const today = istDate(this.now());
    return {
      aiMode: AI_MODES.includes(d.aiMode) ? d.aiMode : DEFAULTS.aiMode,
      aiDailyCap: Number.isFinite(cap) && cap >= 0 ? Math.min(300, Math.round(cap)) : DEFAULTS.aiDailyCap,
      notify: d.notify === undefined ? DEFAULTS.notify : Boolean(d.notify),
      aiToday: d.ai && d.ai.day === today ? d.ai.n : 0,
      aiReady: Boolean(this.ai && this.ai.exitAdvisor && this.ai.exitAdvisor.ready()),
      model: this._model(),
    };
  }
  setSettings(/** @type {{ aiDailyCap?: number, aiMode?: string, notify?: boolean }} */ patch = {}) {
    const d = /** @type {Stored} */ (this.docs.read(SETTINGS, null) || {});
    if (patch.aiMode !== undefined) {
      if (!AI_MODES.includes(patch.aiMode)) throw new FlightError("The AI mode is change, ask or off.");
      d.aiMode = patch.aiMode;
    }
    if (patch.aiDailyCap !== undefined) {
      const v = Number(patch.aiDailyCap);
      if (!Number.isFinite(v) || v < 0 || v > 300) throw new FlightError("AI opinions a day: 0 to 300.");
      d.aiDailyCap = Math.round(v);
    }
    if (patch.notify !== undefined) d.notify = Boolean(patch.notify);
    this.docs.write(SETTINGS, d);
    return this.settings();
  }
  _model() {
    try {
      const m = this.ai && typeof this.ai.modelChain === "function" ? this.ai.modelChain()[0] : null;
      return m ? m.name : null;
    } catch (_) {
      return null;
    }
  }

  /* ------------------------------------------------------------------------- the record */
  _record() {
    const date = istDate(this.now());
    if (!this.rec || this.rec.date !== date) {
      if (this.rec && this.dirty) this._save();
      const d = this.docs.read(dayName(date), null);
      const rec = /** @type {DayRecord} */ (d && d.date === date && d.flights ? d : { date, cols: COLS, flights: {} });
      // a position held overnight goes on in the new day's record (1 Jan 2027): its close was written in neither
      for (const slot of this.slots.values()) if (!rec.flights[slot.id]) rec.flights[slot.id] = slot.flight;
      this.rec = rec;
    }
    return /** @type {DayRecord} */ (this.rec);
  }
  _save() {
    if (!this.rec) return;
    try {
      this.docs.write(dayName(this.rec.date), this.rec);
      const ix = this.docs.read(INDEX, null) || { days: [] };
      if (!ix.days.includes(this.rec.date)) {
        ix.days = [...ix.days, this.rec.date].sort();
        // only the last KEEP_DAYS are kept
        while (ix.days.length > KEEP_DAYS) this.docs.remove(dayName(ix.days.shift()));
        this.docs.write(INDEX, ix);
      }
      this.dirty = false;
    } catch (err) {
      this.log.error(`[flight] could not save the record: ${err.message}`);
    }
  }
  _event(/** @type {Slot} */ slot, /** @type {string} */ kind, /** @type {EventT} */ extra = /** @type {EventT} */ ({}), /** @type {number} */ at = this.now()) {
    const f = slot.flight;
    const ev = { at, clock: clock(at), kind, ...extra };
    f.events.push(ev);
    if (f.events.length > 300) f.events.splice(0, f.events.length - 300);
    this.dirty = true;
    return ev;
  }

  /** The days on record, newest first. */
  days() {
    const ix = this.docs.read(INDEX, null) || { days: [] };
    return ix.days.slice().reverse();
  }
  /**
   * One day's record: every flight with its frames and events.
   * @returns {DayResult}
   */
  day(/** @type {string} */ date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new FlightError("That is not a valid date (use YYYY-MM-DD).");
    if (this.rec && this.rec.date === date) return { available: true, ...this.rec, flights: Object.values(this.rec.flights), levelsRecord: this.levelsRecord() };
    const d = this.docs.read(dayName(date), null);
    if (!d) return { available: false, date, reason: "Nothing was recorded on that day (the recorder runs while Zerodha is connected and a position is open)." };
    return { available: true, ...d, flights: Object.values(d.flights || {}), levelsRecord: this.levelsRecord() };
  }

  /**
   * Does this stock have a closing auction (is it in the F&O list)? Such a stock stops trading at 3:15 PM and Zerodha
   * squares its intraday positions off at 3:12 PM, the rest at 3:25 PM (market/session.js). Until the list has been read
   * the answer is yes: the earlier time.
   */
  _cas(/** @type {string} */ symbol) {
    const day = istDate(this.now());
    if (this._fnoDay !== day && this.market && typeof this.market.derivatives === "function") {
      this._fnoDay = day;
      Promise.resolve()
        .then(() => this.market.derivatives())
        .then((list) => {
          if (Array.isArray(list) && list.length >= 20) this._fno = new Set(list.map((x) => x.n).filter(Boolean));
        })
        .catch(() => {
          this._fnoDay = ""; // try again on the next look
        });
    }
    return this._fno ? this._fno.has(symbol) : true;
  }

  /* ------------------------------------------------------------------------ the positions */
  /** Read the open positions and open, update or land the flights. One at a time. */
  sync() {
    if (this._syncing) return this._syncing;
    this._syncing = this._sync().finally(() => {
      this._syncing = null;
    });
    return this._syncing;
  }

  async _sync() {
    let st;
    try {
      st = this.trading.status();
    } catch (_) {
      st = { connected: false };
    }
    if (!st.connected) {
      this.last = { at: new Date(this.now()).toISOString(), error: "Zerodha is not connected.", positions: this.slots.size };
      return this.board();
    }
    let p;
    try {
      p = await this.trading.positions();
    } catch (err) {
      this.last = { at: new Date(this.now()).toISOString(), error: err.message, positions: this.slots.size };
      return this.board();
    }
    const net = /** @type {Shape[]} */ (/** @type {unknown} */ ((p && p.net) || []));
    const keyOf = (/** @type {Shape} */ x) => `${x.exchange}:${x.symbol}:${x.product}`;
    const open = net.filter((/** @type {Shape} */ x) => Number(x.quantity) !== 0);
    const cash = open.filter((/** @type {Shape} */ x) => x.exchange === "NSE" || x.exchange === "BSE");
    this.other = open.filter((/** @type {Shape} */ x) => !cash.includes(x)).map((/** @type {Shape} */ x) => ({ symbol: x.symbol, exchange: x.exchange, product: x.product, quantity: x.quantity, average: x.average, last: x.last, pnl: r2(x.pnl) }));
    let changed = false;
    /** @type {Set<string>} */ const seen = new Set();
    for (const row of cash) {
      const key = keyOf(row);
      seen.add(key);
      const side = row.quantity > 0 ? "long" : "short";
      /** @type {Slot | null | undefined} */ let slot = this.slots.get(key);
      if (slot && slot.side !== side) {
        await this._land(slot, null); // the position was reversed: one flight ends, another begins
        slot = null;
      }
      if (!slot) {
        await this._open(key, row, side);
        changed = true;
      } else if (slot.qty !== Math.abs(row.quantity) || Math.abs(slot.avg - row.average) > 0.005) {
        this._event(slot, "size", { text: `Size ${slot.qty} → ${Math.abs(row.quantity)}, average ${rs(row.average)}.`, qty: Math.abs(row.quantity), avg: row.average });
        Object.assign(slot, { qty: Math.abs(row.quantity), avg: row.average });
        Object.assign(slot.flight, { qty: slot.qty, avg: slot.avg });
        changed = true;
      }
    }
    for (const [key, slot] of [...this.slots]) {
      if (seen.has(key)) continue;
      await this._land(slot, net.find((/** @type {Shape} */ x) => keyOf(x) === key) || null);
      changed = true;
    }
    this.last = { at: new Date(this.now()).toISOString(), error: "", positions: this.slots.size };
    if (changed) this.emit("board", this.board());
    return this.board();
  }

  async _open(/** @type {string} */ key, /** @type {Shape} */ row, /** @type {string} */ side) {
    const now = this.now();
    let entryAt = now;
    try {
      // the entry time is the first fill of the open round trip in the journal (today's trades are read first)
      this.trading.journal.ingestKite(/** @type {Parameters<TradingService["journal"]["ingestKite"]>[0]} */ (/** @type {unknown} */ (await this.trading.trades())));
      const trip = this.trading.journal
        .trips({})
        .filter((t) => t.open && t.symbol === row.symbol && t.exchange === row.exchange)
        .sort((a, b) => b.entryAt - a.entryAt)[0];
      if (trip && trip.entryAt && istDate(trip.entryAt) === istDate(now)) entryAt = trip.entryAt;
    } catch (_) {
      /* the moment it was first seen stands in */
    }
    const rec = this._record();
    const id = `${row.symbol}-${row.product}-${entryAt}`;
    const flight = rec.flights[id] || { id, symbol: row.symbol, exchange: row.exchange, product: row.product, side, qty: Math.abs(row.quantity), avg: row.average, entryAt, entryClock: clock(entryAt), exitAt: null, exitClock: null, exitAvg: null, pnl: null, snaps: [], events: [], ai: [], levels: [], final: null };
    if (!Array.isArray(flight.levels)) flight.levels = [];
    rec.flights[id] = flight;
    const pos = { symbol: row.symbol, side, qty: Math.abs(row.quantity), avg: row.average, entryAt, product: row.product };
    /** @type {Slot} */ const slot = { key, id, token: row.token || null, exchange: row.exchange, ...pos, memory: /** @type {Memory} */ (/** @type {unknown} */ (newMemory(pos))), ctx: { at: 0, bars: [], levels: [], pulse: null, news: null, liveCall: null }, tick: null, advice: null, lookAt: 0, snapAt: 0, ai: flight.ai.length ? flight.ai[flight.ai.length - 1] : null, aiAt: 0, notifiedAt: 0, flight, release: null, daily: [], dailyAt: 0, map: null, levels: flight.levels.length ? flight.levels[flight.levels.length - 1] : null, levelsAt: flight.levels.length ? flight.levels[flight.levels.length - 1].at : 0, levelsBusy: false };
    if (!slot.token && typeof this.market._token === "function") slot.token = this.market._token(row.symbol) ?? null;
    if (slot.token && typeof this.market.followBook === "function") slot.release = this.market.followBook(slot.token);
    this.slots.set(key, slot);
    if (!flight.events.length) this._event(slot, "entry", { text: `${side === "long" ? "Bought" : "Sold short"} ${slot.qty} at ${rs(slot.avg)}.${now - entryAt > 90000 ? ` (On the board from ${clock(now)}.)` : ""}`, price: slot.avg }, entryAt);
    this.dirty = true;
    await this._context(slot).catch(() => {});
    this._look(slot, { last: row.last }, { force: true });
    this.log.log(`[flight] ${row.symbol} ${side} ${slot.qty} @ ${slot.avg}: on the board`);
  }

  /**
   * The closed round trip this flight was, from the day's own fills (1 Jan 2027); null when they cannot be read. The positions row
   * carries the average of ALL the day's sells in the stock, and only the last shares held: a second trade of the day, or one closed
   * in parts, was written with a wrong exit and a wrong result.
   */
  async _tripOf(/** @type {Slot} */ slot) {
    try {
      this.trading.journal.ingestKite(/** @type {Parameters<TradingService["journal"]["ingestKite"]>[0]} */ (/** @type {unknown} */ (await this.trading.trades())));
      const day = istDate(this.now());
      const mine = this.trading.journal.trips({}).filter((t) => !t.open && t.symbol === slot.symbol && t.exchange === slot.exchange && t.side === slot.side && num(t.exitAvg) && num(t.exitAt) && istDate(Number(t.exitAt)) === day);
      // the entry time is the trip's own first fill, or (fills not read then) the moment the position was first seen
      return mine.find((t) => t.entryAt === slot.entryAt) || mine.filter((t) => t.entryAt <= slot.entryAt && Number(t.exitAt) >= slot.entryAt).sort((a, b) => b.entryAt - a.entryAt)[0] || null;
    } catch (_) {
      return null;
    }
  }

  async _land(/** @type {Slot} */ slot, /** @type {Shape | null} */ row) {
    const now = this.now();
    const trip = await this._tripOf(slot);
    const s = slot.side === "long" ? 1 : -1;
    const f = slot.flight;
    const lastPx = slot.tick && num(slot.tick.last) ? slot.tick.last : slot.advice ? slot.advice.metrics.last : slot.avg;
    const dayExit = row ? (slot.side === "long" ? row.sellPrice : row.buyPrice) : null;
    f.exitAt = now;
    f.exitClock = clock(now);
    f.exitAvg = r2(num(dayExit) && dayExit > 0 && Math.abs(dayExit - lastPx) / lastPx < 0.03 ? dayExit : lastPx);
    f.pnl = r2(s * (f.exitAvg - slot.avg) * slot.qty);
    if (trip) {
      f.exitAvg = Number(trip.exitAvg);
      f.pnl = trip.pnl;
      f.qty = trip.qty;
      f.avg = trip.entryAvg;
    }
    const m = slot.advice ? slot.advice.metrics : null;
    f.final = { state: slot.advice ? slot.advice.state : null, pressure: slot.advice ? slot.advice.pressure : null, peak: m ? m.peak : null, trough: m ? m.trough : null, givebackPct: m ? m.givebackPct : null, minutesIn: Math.round((now - slot.entryAt) / 60000) };
    this._event(slot, "exit", { text: `Closed at about ${rs(f.exitAvg)}: ${signed(f.pnl)}${m && m.peak && m.peak.pnl > 0 ? ` (the best was ${signed(m.peak.pnl)} at ${m.peak.clock})` : ""}.`, price: f.exitAvg });
    if (slot.release) slot.release();
    this.slots.delete(slot.key);
    this._save();
    this.log.log(`[flight] ${slot.symbol}: landed, ${f.pnl}`);
  }

  /* ----------------------------------------------------------------------- the slow inputs */
  async _context(/** @type {Slot} */ slot) {
    const now = this.now();
    const m = /** @type {Feeds} */ (this.market);
    const day = istDate(now);
    const open = Date.parse(`${day}T03:45:00Z`);
    const ctx = { ...slot.ctx, at: now };
    const jobs = [
      m.minuteBarsBetween(slot.symbol, open, now).then((/** @type {Bar[] | null} */ bars) => {
        if (Array.isArray(bars) && bars.length) ctx.bars = bars;
      }),
      m.verdict(slot.symbol).then((v) => {
        if (!v || v.available === false) return;
        ctx.levels = (v.ladder || []).filter((l) => num(l.price) && l.kind !== "circuit" && l.kind !== "price").map((l) => ({ label: l.label, price: l.price }));
        const d = v.day;
        ctx.liveCall = d && d.available ? { side: d.side || null, active: d.state === "long" || d.state === "short", headline: d.headline, score: d.score } : null;
        // the knowledge base's checks on the stock now (market/situation.js), for the AI's exit opinion
        try {
          const tide = this.mkt && this.mkt.tide && num(this.mkt.tide.score) ? this.mkt.tide.score : null;
          const r = KC.check(KC.fromVerdict(/** @type {Parameters<typeof KC.fromVerdict>[0]} */ (/** @type {unknown} */ (v)), { market: tide }));
          ctx.knowledge = r.notes.length ? r.notes.slice(0, 6).map((n) => `[${n.stance}${n.side === "both" ? "" : ` ${n.side}`}] ${n.text} (${n.title})`) : null;
        } catch (_) {
          ctx.knowledge = null;
        }
      }),
      m.pulse(slot.symbol).then((/** @type {Pulse | null} */ p) => {
        ctx.pulse = p && p.available ? { score: p.score, lean: p.lean, call: p.call, headline: p.headline, window: p.window ? { low: p.window.low, high: p.window.high } : null } : null;
      }),
    ];
    // once a day, not once a position: one held over night kept its first day's "previous day" (31 Dec 2026)
    if ((!slot.daily.length || istDate(slot.dailyAt) !== istDate(now)) && now - slot.dailyAt > 5 * 60000 && typeof m.daily === "function") {
      slot.dailyAt = now;
      jobs.push(
        m.daily(slot.symbol).then((/** @type {{ candles: DayBar[] }} */ d) => {
          if (d && Array.isArray(d.candles)) slot.daily = d.candles.slice(-30).map((/** @type {DayBar} */ c) => ({ t: String(c.t).slice(0, 10), o: c.o, h: c.h, l: c.l, c: c.c }));
        })
      );
    }
    await Promise.all(jobs.map((j) => j.catch(() => {})));
    try {
      const n = m.social ? m.social.forSymbol(slot.symbol, { hours: 6 }) : null;
      ctx.news = n ? { sentiment: n.sentiment, tone: n.tone, high: n.high, mentions: n.mentions, title: n.items[0] && n.items[0].title, at: n.items[0] && n.items[0].at } : null;
    } catch (_) {
      ctx.news = null;
    }
    slot.ctx = ctx;
    slot.map = this._map(slot);
  }

  /** The desk's level map around one position, from what is in memory now. */
  _map(/** @type {Slot} */ slot) {
    const a = slot.advice;
    const pos = { symbol: slot.symbol, side: slot.side, qty: slot.qty, avg: slot.avg, entryAt: slot.entryAt };
    try {
      return levelMap(pos, slot.ctx.bars, /** @type {Parameters<typeof levelMap>[2]} */ (/** @type {unknown} */ ({
        now: this.now(),
        cas: this._cas(slot.symbol),
        last: slot.tick && num(slot.tick.last) ? slot.tick.last : a ? a.metrics.last : undefined,
        daily: slot.daily,
        ladder: slot.ctx.levels,
        vwap: slot.tick && num(slot.tick.vwap) ? slot.tick.vwap : a ? a.metrics.vwap : null,
        wall: a && a.metrics.book ? a.metrics.book.wall : null,
        pulse: slot.ctx.pulse,
        peak: slot.memory ? slot.memory.peak : null,
        learned: this.learn ? (/** @type {string[]} */ sources) => /** @type {Learner} */ (this.learn).holdOf(slot.symbol, sources, { at: this.now() }) : undefined,
      })));
    } catch (_) {
      return null;
    }
  }

  async _market() {
    const now = this.now();
    const m = /** @type {Feeds} */ (this.market);
    const out = /** @type {MktState} */ ({ at: now, tide: this.mkt.tide, forecast: this.mkt.forecast, mood: this.mkt.mood });
    await Promise.all([
      m
        .context()
        .then((/** @type {Stored} */ c) => {
          out.tide = c && c.available && c.tide ? { score: c.tide.score, label: c.tide.label, summary: c.tide.summary } : null;
        })
        .catch(() => {}),
      (typeof m.marketForecast === "function" ? m.marketForecast() : Promise.resolve(null))
        .then((/** @type {Stored | null} */ f) => {
          out.forecast = f && f.available ? { score: f.lean.score, word: f.lean.word, firm: f.lean.firm, headline: f.headline } : null;
        })
        .catch(() => {}),
    ]);
    try {
      const sig = m.social ? m.social.signal() : null;
      out.mood = sig ? { label: sig.mood.label, score: sig.mood.score, items: sig.items } : null;
    } catch (_) {
      out.mood = null;
    }
    this.mkt = out;
  }

  /* ---------------------------------------------------------------------------- one look */
  _look(/** @type {Slot} */ slot, /** @type {Quote} */ tick, /** @type {{ force?: boolean }} */ { force = false } = {}) {
    const now = this.now();
    if (!force && now - slot.lookAt < LOOK_MS) return null;
    if (!tick || !num(tick.last)) return null;
    slot.lookAt = now;
    slot.tick = { last: tick.last, bid: num(tick.bid) ? tick.bid : null, ask: num(tick.ask) ? tick.ask : null, vwap: num(tick.avgPrice) ? tick.avgPrice : null, volume: num(tick.volume) ? tick.volume : null };
    let flow = null;
    try {
      flow = bookNow(this.market, /** @type {number} */ (slot.token), now); // 30 Dec 2026: with the stream down the last book kept arguing for an exit
    } catch (_) {
      flow = null;
    }
    let goal = null;
    try {
      goal = typeof this.goal === "function" ? this.goal() : null;
    } catch (_) {
      goal = null;
    }
    const pos = { symbol: slot.symbol, side: slot.side, qty: slot.qty, avg: slot.avg, entryAt: slot.entryAt, product: slot.product, exchange: slot.exchange };
    // a target the AI chose (and the desk checked) is a level like any other on the ladder
    const set = slot.levels && !slot.levels.failed ? slot.levels : null;
    const aiLevels = set ? set.targets.filter((/** @type {Target} */ t) => t.status === "open").map((/** @type {Target} */ t) => ({ label: `the AI's target ${t.n} (${t.label})`, price: t.level })) : [];
    // 31 Dec 2026: the stop the owner named with this entry (the ticket's), so the coach and the order at the exchange speak of one price
    let ownStop = null;
    try {
      const named = typeof this.trading.namedStop === "function" ? this.trading.namedStop(slot.key) : null;
      if (named && (named.side === "BUY") === (slot.side === "long")) ownStop = named.stop;
    } catch (_) {
      ownStop = null;
    }
    const a = coach(pos, slot.ctx.bars, slot.tick, /** @type {Parameters<typeof coach>[3]} */ (/** @type {unknown} */ ({ now, ownStop, cas: this._cas(slot.symbol), memory: slot.memory, flow, levels: aiLevels.length ? [...slot.ctx.levels, ...aiLevels] : slot.ctx.levels, pulse: slot.ctx.pulse, tide: this.mkt.tide, forecast: this.mkt.forecast, news: slot.ctx.news, goal: goal ? { state: goal } : null, liveCall: slot.ctx.liveCall })));
    // the evidence desk's proven lean for the next 15 minutes is one more reason on the side it supports (it never changes the signal)
    if (this.evidence && now - (slot.evAt || 0) > 60000) {
      slot.evAt = now;
      this.evidence
        .forPositions([{ symbol: slot.symbol, side: slot.side }])
        .then((/** @type {EvRow[]} */ list) => {
          slot.ev = list && list[0] && list[0].available ? { ...list[0], got: this.now() } : null;
        })
        .catch(() => {});
    }
    if (slot.ev && now - slot.ev.got < 6 * 60000 && slot.ev.lean !== "none" && slot.ev.proven) (slot.ev.against ? a.reasons.exit : a.reasons.hold).push(slot.ev.text);
    // the word before this look; at the first look after a restart, the last one written down (30 Dec 2026)
    const prev = slot.advice ? slot.advice.state : lastWord(slot.flight);
    slot.memory = a.memory;
    const { memory, parts, ...advice } = a;
    void memory;
    void parts;
    slot.advice = /** @type {Advice} */ (/** @type {unknown} */ (advice));
    const read = /** @type {Advice} */ (/** @type {unknown} */ (a));
    if (a.state !== prev) {
      this._event(slot, "signal", { state: a.state, pressure: a.pressure, price: a.metrics.last, text: a.headline });
      // a position whose FIRST reading is already EXIT NOW is told like any other: it used to count as "no step up", so after a
      // restart below the stop the board said EXIT NOW and neither the popup nor the phone did
      if (RANK[a.state] > RANK[prev || "hold"]) this._escalated(slot, read);
    }
    let levelMoved = false;
    if (set) {
      for (const ch of /** @type {Ch[]} */ (/** @type {unknown} */ (track(/** @type {Parameters<typeof track>[0]} */ (/** @type {unknown} */ (set)), pos, /** @type {Parameters<typeof track>[2]} */ (/** @type {unknown} */ ({ last: tick.last, now })))))) {
        levelMoved = true;
        this._levelReached(slot, set, ch, read);
      }
    }
    if (now - slot.snapAt >= SNAP_MS) {
      slot.snapAt = now;
      const snaps = slot.flight.snaps;
      snaps.push([now, a.metrics.last, a.metrics.bid, a.metrics.ask, a.metrics.book ? a.metrics.book.buyersPct : null, a.metrics.book ? /** @type {number | null} */ (a.metrics.book.pressure) : null, a.pressure, RANK[a.state], a.metrics.pnl]);
      if (snaps.length > MAX_SNAPS) snaps.splice(0, snaps.length - MAX_SNAPS);
      this.dirty = true;
    }
    const view = this._view(slot, { light: !levelMoved });
    this.emit("pos", view);
    return view;
  }

  /** The price has just reached one of the AI's levels: write it down and tell the phone (a reminder, nothing is traded). */
  _levelReached(/** @type {Slot} */ slot, /** @type {Level} */ set, /** @type {Ch} */ ch, /** @type {Advice} */ a) {
    const st = this.settings();
    const t = ch.kind === "target" ? set.targets.find((/** @type {Target} */ x) => x.n === ch.n) : null;
    const text =
      ch.kind === "stop"
        ? `The AI's stop ${rs(/** @type {Stop} */ (set.stop).price)} is broken (${/** @type {Stop} */ (set.stop).label}).`
        : ch.after
          ? `The AI's target ${ch.n} ${rs(ch.price)} was reached, but only after its stop.`
          : `The AI's target ${ch.n} ${rs(ch.price)} is reached (${t ? t.label : "level"}): the plan was to take profit here.`;
    this._event(slot, "level", { text, price: ch.price, level: ch.kind === "stop" ? "stop" : `t${ch.n}` });
    if (ch.kind === "target" && !ch.after && st.notify && this.notifier) {
      const msg = this.voice.say(
        [
          `🔔 *AI TARGET ${ch.n} REACHED · ${slot.symbol}* · ${rs(ch.price)}`,
          `${slot.side} ${slot.qty} @ ${rs(slot.avg)}, now ${rs(a.metrics.last)} (${signed(a.metrics.pnl)})`,
          `The plan was to take profit here${t ? ` (${t.label})` : ""}. The coach says ${a.word}; stop ${rs(a.stop)}.`,
        ],
        { note: "reminder only, no order sent" }
      );
      Promise.resolve()
        .then(() => /** @type {Sender} */ (this.notifier).send(msg, "risk"))
        .catch(() => {});
    }
  }

  /** The signal stepped up: tell the phone (EXIT NOW only), and ask the AI Engine when that is switched on. */
  _escalated(/** @type {Slot} */ slot, /** @type {Advice} */ a) {
    const now = this.now();
    const st = this.settings();
    // every open page hears of a step up at once (app.js turns it into a popup); at most once a minute per position and signal
    const said = slot.saidAt && slot.saidAt[a.state];
    if (!said || now - said > 60000) {
      slot.saidAt = { ...(slot.saidAt || {}), [a.state]: now };
      this.emit("escalated", { key: slot.key, symbol: slot.symbol, side: slot.side, qty: slot.qty, state: a.state, last: a.metrics.last, pnl: a.metrics.pnl, stop: a.stop, headline: a.headline, reason: (a.reasons && a.reasons.exit && a.reasons.exit[0]) || "" });
    }
    if (a.state === "exit-now" && st.notify && this.notifier && now - slot.notifiedAt > 10 * 60000) {
      slot.notifiedAt = now;
      const text = this.voice.say(
        [`🛑 *EXIT SIGNAL · ${slot.symbol}* (${slot.side} ${slot.qty})`, `Now ${rs(a.metrics.last)}, entry ${rs(slot.avg)} (${signed(a.metrics.pnl)}) · stop ${rs(a.stop)}`, a.reasons.exit[0] || "", `Exit: ${a.exit.note}`],
        { note: "exit coach's reading, no order sent" }
      );
      Promise.resolve()
        .then(() => /** @type {Sender} */ (this.notifier).send(text, "risk"))
        .catch(() => {});
      this._event(slot, "alert", { text: "Sent to your phone: EXIT NOW." });
    }
    if (st.aiMode === "change" && (a.state === "exit-now" || a.state === "book-part")) {
      Promise.resolve(wantAi(this.ai, { key: `flight-exit:${slot.key}`, feature: `Live board — the AI's exit read for ${slot.key}`, why: `The exit coach says ${a.state === "exit-now" ? "EXIT NOW" : "book part"}: the AI would weigh it.`, page: "account" }, () => this.askAi(slot.key, { auto: true }))).catch(() => {});
    }
  }

  /* -------------------------------------------------------------------- the AI's opinion */
  /**
   * A second opinion from the AI Engine on one open position. Sparingly: by itself at most one per
   * position every five minutes, on request one every 30 seconds, and within the daily limit.
   */
  async askAi(/** @type {string} */ key, /** @type {{ auto?: boolean }} */ { auto = false } = {}) {
    const slot = this.slots.get(String(key));
    if (!slot) throw new FlightError("That position is not open any more.", "not_found", 404);
    if (!slot.advice) throw new FlightError("The coach has not read this position yet.", "not_ready", 409);
    if (!this.ai || !this.ai.exitAdvisor || !this.ai.exitAdvisor.ready()) throw new FlightError("No AI key is saved (the default model is Claude Sonnet 5.5 — save its key on the AI page).", "not_configured", 409);
    const now = this.now();
    const st = this.settings();
    if (st.aiMode === "off" && auto) return null;
    if (auto && this.ai.guard && !this.ai.guard.autoAllowed()) return null; // AI credit protection: only a click asks the AI
    if (st.aiToday >= st.aiDailyCap) throw new FlightError(`Today's ${st.aiDailyCap} AI opinions are used up (a limit you can change on the board).`, "rate_limited", 429);
    if (now - slot.aiAt < (auto ? 5 * 60000 : 30000)) {
      if (auto) return slot.ai;
      throw new FlightError("The AI gave its opinion on this position a moment ago. Try again in half a minute.", "rate_limited", 429);
    }
    slot.aiAt = now;
    const a = slot.advice;
    const snapshot = await this._withEvidence(this._snapshot(slot), slot);
    let r;
    try {
      r = await this.ai.exitAdvisor.advise(snapshot);
    } catch (err) {
      throw new FlightError(err && err.message ? err.message : "The AI did not answer.", "ai_failed", 502);
    }
    if (!r) throw new FlightError("The AI model did not answer just now.", "ai_failed", 502);
    this._countAi(r.cached);
    const op = { at: now, clock: clock(now), action: r.action, exitPrice: r.exitPrice, stop: r.stop, confidence: r.confidence, reason: r.reason, watch: r.watch, by: r.by, agrees: r.action === a.state, deskSaid: a.state, auto };
    if (!this.slots.has(slot.key)) return op; // it was closed while the AI was thinking
    slot.ai = op;
    slot.flight.ai.push(op);
    this._event(slot, "ai", { text: `AI (${r.by}): ${String(r.action).replace("-", " ").toUpperCase()} — ${r.reason}`, state: r.action });
    this.emit("pos", this._view(slot));
    return op;
  }

  /** What the desk's other AI features have already found on a position's stock, for the model's snapshot. */
  _shared(/** @type {Slot} */ slot) {
    try {
      if (!this.ai || !this.ai.shared) return null;
      const last = slot.advice ? slot.advice.metrics.last : null;
      const found = this.ai.shared.forSymbol(slot.symbol, { last, reader: "live board" }).filter((/** @type {ViewOut} */ f) => f.feature !== "exit-levels" && f.feature !== "exit");
      return found.length ? found.slice(0, 4).map((/** @type {ViewOut} */ f) => ({ from: f.source, model: f.by, minutesAgo: f.ageMin, madeAtPrice: f.last, moved: f.moved, summary: f.summary, ...(Object.keys(f.tags).length ? { call: f.tags } : {}) })) : null;
    } catch (_) {
      return null;
    }
  }

  /** One paid AI request against the day's limit (an answer reused from the Engine's cache costs nothing). */
  _countAi(/** @type {boolean} */ cached) {
    if (cached) return;
    const d = this.docs.read(SETTINGS, null) || {};
    const today = istDate(this.now());
    d.ai = d.ai && d.ai.day === today ? { day: today, n: d.ai.n + 1 } : { day: today, n: 1 };
    this.docs.write(SETTINGS, d);
  }

  /** The evidence desk's reading of the next 15 minutes for a position (server/evidence.js), when the app has given the desk one. */
  async _withEvidence(/** @type {SnapshotOut & { deskEvidenceNext15min?: object }} */ snapshot, /** @type {Slot} */ slot) {
    if (!this.evidence) return snapshot;
    try {
      const list = await Promise.race([this.evidence.forPositions([{ symbol: slot.symbol, side: slot.side }]), new Promise((r) => setTimeout(() => r(null), 5000))]);
      const r = list && list[0];
      if (r && r.available) snapshot.deskEvidenceNext15min = { lean: r.lean, firmness: r.tier, chance: r.p, proven: r.proven, againstThePosition: r.against, readingsLeaningUp: r.up, readingsLeaningDown: r.down, read: r.text };
    } catch (_) {
      /* the snapshot stands without it */
    }
    return snapshot;
  }

  /** What the AI Engine is told about one position: only what the desk itself holds at this moment. */
  _snapshot(/** @type {Slot} */ slot) {
    const now = this.now();
    const a = /** @type {Advice} */ (slot.advice); // asked only for a position the coach has read
    return {
      timeIST: clock(now),
      position: { symbol: slot.symbol, side: slot.side, quantity: slot.qty, average: slot.avg, product: slot.product, enteredAt: clock(slot.entryAt), last: a.metrics.last, pnl: a.metrics.pnl, gainPct: a.metrics.gainPct, best: a.metrics.peak, worst: a.metrics.trough, givenBackPct: a.metrics.givebackPct, minutesIn: a.metrics.minutesIn, minutesToSquareOff: a.metrics.minutesToSquareOff },
      deskExitCoach: { signal: a.word, exitPressure: a.pressure, headline: a.headline, exit: a.exit, stop: a.stop, target: a.target, reasonsToExit: a.reasons.exit, reasonsToHold: a.reasons.hold },
      tape: { vwap: a.metrics.vwap, vsVwapPct: a.metrics.vsVwapPct, rsi1min: a.metrics.rsi1, move3minPct: a.metrics.move3Pct, last20OneMinuteBars: { columns: ["time", "open", "high", "low", "close", "volume"], rows: slot.ctx.bars.slice(-20).map((b) => [clock(b.t), b.o, b.h, b.l, b.c, b.v]) } },
      orderBook: a.metrics.book,
      levels: slot.ctx.levels.slice().sort((x, y) => Math.abs(x.price - a.metrics.last) - Math.abs(y.price - a.metrics.last)).slice(0, 8),
      next15to30min: slot.ctx.pulse,
      deskLiveCall: slot.ctx.liveCall,
      market: { tide: this.mkt.tide, nseForecastFromTheWorld: this.mkt.forecast, newsMood: this.mkt.mood },
      newsOnThisStock: slot.ctx.news,
      otherAiFindings: this._shared(slot),
      knowledgeChecks: slot.ctx.knowledge || null,
    };
  }

  /** The open intraday position in one stock as the AI is shown it (Desk AI, server/ai/deskai.js), or null. `key` changes with its side and size. */
  async deskRead(/** @type {string} */ symbol) {
    const slot = [...this.slots.values()].find((s) => s.symbol === symbol && s.exchange === "NSE" && s.product === "MIS" && s.advice);
    if (!slot) return null;
    return { key: `${slot.side}|${slot.qty}`, snapshot: await this._withEvidence(this._snapshot(slot), slot) };
  }

  /* ------------------------------------------------------------------- the AI's exit levels */
  /** The AI's record on this desk: how often its first target came before its stop, from the scored sets. */
  levelsRecord() {
    const d = peek(this.docs, LEVELS, null) || { rows: [] };
    return record(d.rows);
  }

  /** Is it time to research a position's levels again, by itself? The reason, or "". */
  _levelsNeed(/** @type {Slot} */ slot, /** @type {number} */ now) {
    const a = slot.advice;
    if (!a || slot.levelsBusy) return "";
    if (num(a.metrics.minutesToSquareOff) && a.metrics.minutesToSquareOff <= 10) return ""; // too late in the day to be of use
    const set = slot.levels;
    const since = now - Math.max(slot.levelsAt, slot.levelsTryAt || 0);
    if (!set) return since >= LVL_AUTO_MS ? "the position came onto the board" : "";
    const open = (set.targets || []).filter((/** @type {Target} */ t) => t.status === "open");
    if (set.stop && set.stop.status === "hit") return since >= LVL_EVENT_MS ? "its stop was broken" : "";
    if ((set.targets || []).length && !open.length) return since >= LVL_EVENT_MS ? "its targets were reached" : "";
    if ((set.targets || []).some((/** @type {Target} */ t) => t.status === "reached")) return since >= LVL_EVENT_MS ? "its first target was reached" : "";
    if (!(set.targets || []).length) return since >= LVL_AUTO_MS * 2 ? "no target passed the check last time" : "";
    if (since >= LVL_OLD_MS && Math.abs(a.metrics.last - set.last) > (a.metrics.unit || a.metrics.last * 0.004)) return "the levels are an hour old and the price has moved";
    return "";
  }

  /**
   * The AI Engine researches one position's exit levels: it chooses by id from the desk's level map,
   * and every choice is checked against that map before it is kept. Sparingly: by itself only when
   * it is needed (see `_levelsNeed`), on request once a minute, within the same daily limit as the
   * second opinions.
   * @returns the set { id, at, clock, by, why, last, targets, stop, reversal, rejected, checks, summary, … }
   */
  async researchLevels(/** @type {string} */ key, /** @type {{ auto?: boolean, why?: string }} */ { auto = false, why = "you asked" } = {}) {
    const slot = this.slots.get(String(key));
    if (!slot) throw new FlightError("That position is not open any more.", "not_found", 404);
    if (!slot.advice) throw new FlightError("The coach has not read this position yet.", "not_ready", 409);
    if (!this.ai || !this.ai.exitAdvisor || !this.ai.exitAdvisor.ready()) throw new FlightError("No AI key is saved (the default model is Claude Sonnet 5.5 — save its key on the AI page).", "not_configured", 409);
    const now = this.now();
    const st = this.settings();
    if (auto) slot.levelsTryAt = now;
    if (auto && (st.aiMode !== "change" || typeof this.ai.exitAdvisor.research !== "function")) return null;
    if (auto && this.ai.guard && !this.ai.guard.autoAllowed()) return null; // AI credit protection: only a click asks the AI
    if (st.aiToday >= st.aiDailyCap) {
      if (auto) return null;
      throw new FlightError(`Today's ${st.aiDailyCap} AI requests are used up (a limit you can change on the board).`, "rate_limited", 429);
    }
    if (slot.levelsBusy) {
      if (auto) return slot.levels;
      throw new FlightError("The AI is researching this position's levels right now.", "busy", 409);
    }
    if (!auto && now - slot.levelsAt < LVL_ASK_MS && slot.levels) throw new FlightError("The levels were researched a moment ago. Try again in a minute.", "rate_limited", 429);
    const map = this._map(slot);
    if (!map || !map.anchors.length) {
      if (auto) return null;
      throw new FlightError("The desk has no levels around the price yet: the day's 1-minute bars are still coming in.", "not_ready", 409);
    }
    slot.levelsAt = now;
    slot.levelsBusy = true;
    try {
      const pos = { symbol: slot.symbol, side: slot.side, qty: slot.qty, avg: slot.avg, entryAt: slot.entryAt };
      const rec = this.levelsRecord();
      const snapshot = /** @type {Stored} */ ({
        ...(await this._withEvidence(this._snapshot(slot), slot)),
        minutesLeftToSquareOff: map.minutesLeft,
        oneMinuteMoveRupees: map.sigma1,
        levelMap: map.anchors.map((/** @type {Stored} */ x) => ({ id: x.id, price: x.price, what: x.label, strength: x.strength, touchesToday: x.touches, awayPct: x.awayPct, touchOddsPct: x.touchPct, ...(x.held ? { heldPct: x.held.pct, heldOfTests: x.held.n, ...(x.held.money ? { afterCharges: x.held.money.text } : {}) } : {}) })),
        // what the desk's other AI features have already found on this stock (paid for once, read by all)
        sessionIn5MinuteBars: { columns: ["time", "open", "high", "low", "close", "volume"], rows: fiveMinute(slot.ctx.bars).slice(-75).map((/** @type {Bar} */ b) => [clock(b.t), b.o, b.h, b.l, b.c, b.v]) },
        previousDays: { columns: ["date", "open", "high", "low", "close"], rows: slot.daily.filter((c) => c.t < istDate(now)).slice(-5).map((c) => [c.t, c.o, c.h, c.l, c.c]) },
        yourRecordOnThisDesk: rec.judged >= 5 ? { setsScored: rec.judged, firstTargetBeforeStopPct: rec.t1Pct, secondTargetPct: rec.t2Pct, stopCameFirst: rec.stoppedFirst } : null,
      });
      delete snapshot.levels; // the map holds them, with ids
      /** @type {Stored} */ let r;
      try {
        r = /** @type {Stored} */ (await this.ai.exitAdvisor.research(/** @type {Parameters<typeof this.ai.exitAdvisor.research>[0]} */ (snapshot)));
      } catch (err) {
        throw new FlightError(err && err.message ? err.message : "The AI did not answer.", "ai_failed", 502);
      }
      if (!r) throw new FlightError("The AI model did not answer just now.", "ai_failed", 502);
      this._countAi(r.cached);
      // the price has moved while the model was thinking: the check is made against the price now
      const a = slot.advice;
      const lastNow = slot.tick && num(slot.tick.last) ? slot.tick.last : a.metrics.last;
      const v = /** @type {Verified} */ (/** @type {unknown} */ (verify(/** @type {Parameters<typeof verify>[0]} */ (r), /** @type {Parameters<typeof verify>[1]} */ (/** @type {unknown} */ (map)), pos, { last: lastNow, coachStop: a.stop, unit: a.metrics.unit, costPct: breakEvenPct({ ...pos, exchange: slot.exchange, product: slot.product }) })));
      const at = this.now();
      /** @type {Level} */ const set = { id: `${slot.id}-L${at}`, at, clock: clock(at), by: r.by, auto, why, last: r2(lastNow), confidence: r.confidence, outlook: r.outlook, summary: r.summary, targets: v.targets, stop: v.stop, reversal: v.reversal, rejected: v.rejected, checks: v.checks, failed: !v.targets.length, outcome: null };
      if (!this.slots.has(slot.key)) return set; // it was closed while the AI was thinking
      slot.levels = set;
      slot.flight.levels.push(set);
      if (slot.flight.levels.length > MAX_SETS) slot.flight.levels.splice(0, slot.flight.levels.length - MAX_SETS);
      const said = v.targets.map((/** @type {Target} */ t) => `target ${t.n} ${rs(t.level)} (${t.label})`).join(", ");
      this._event(slot, "levels", {
        text: set.failed
          ? `AI levels (${r.by}): none of its targets passed the desk's check${v.rejected[0] ? ` — ${v.rejected[0].why}` : "."}${v.stop ? ` Stop ${rs(v.stop.price)}.` : ""}`
          : `AI levels (${r.by}): ${said}${v.stop ? `, stop ${rs(v.stop.price)}` : ""} — ${v.checks.passed} of ${v.checks.asked} passed the desk's check.`,
      });
      slot.levelsBusy = false; // before the strip is pushed, so the board's button is free again
      this.emit("pos", this._view(slot));
      // only levels that passed the desk's check are shared with the rest of the desk
      if (this.ai && this.ai.shared && !set.failed) {
        try {
          this.ai.shared.publish(/** @type {Parameters<typeof this.ai.shared.publish>[0]} */ (/** @type {unknown} */ ({ feature: "exit-levels", symbol: slot.symbol, by: r.by, last: lastNow, summary: `${slot.side === "long" ? "Long" : "Short"} from ${rs(slot.avg)}: ${said}${v.stop ? `, stop ${rs(v.stop.price)}` : ""}. ${r.summary}`, tags: { outlook: r.outlook, confidence: r.confidence }, facts: { ...(v.targets[0] ? { target1: v.targets[0].level } : {}), ...(v.targets[1] ? { target2: v.targets[1].level } : {}), ...(v.stop ? { stop: v.stop.price } : {}) }, detail: { checked: `${v.checks.passed} of ${v.checks.asked} choices passed the desk's check`, turn: v.reversal ? { price: v.reversal.price, sign: v.reversal.sign } : null } })));
        } catch (_) {
          /* sharing never fails the research */
        }
      }
      return set;
    } finally {
      slot.levelsBusy = false;
    }
  }

  /**
   * After the close: score the sets of AI levels of one day on its 1-minute bars — for each set,
   * which came first from the moment it was given, the target or the stop. Adds them to the record.
   * @returns how many sets were scored now
   */
  async settleLevels(/** @type {string} */ date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return 0;
    const now = this.now();
    const close = Date.parse(`${date}T10:00:00Z`); // 3:30 PM IST
    if (now < close + 60000) return 0; // the day is not over
    const mine = this.rec && this.rec.date === date;
    const rec = mine ? this.rec : this.docs.read(dayName(date), null);
    if (!rec || !rec.flights) return 0;
    const doc = this.docs.read(LEVELS, null) || { rows: [] };
    const known = new Set(doc.rows.map((/** @type {ReadRow2} */ r) => r.id));
    let done = 0;
    for (const f of Object.values(rec.flights)) {
      const sets = (f.levels || []).filter((/** @type {Level} */ x) => x && !x.failed && x.targets && x.targets.length && !x.outcome);
      if (!sets.length) continue;
      let bars;
      try {
        bars = await this.market.minuteBarsBetween(f.symbol, sets[0].at - 60000, close);
      } catch (_) {
        continue; // tried again the next time the day is opened
      }
      if (!Array.isArray(bars) || !bars.length) continue;
      for (const set of sets) {
        const out = settle(/** @type {Parameters<typeof settle>[0]} */ (/** @type {unknown} */ (set)), { side: f.side, avg: f.avg }, bars);
        set.outcome = { ...out, t1Clock: out.t1At ? clock(out.t1At) : null, t2Clock: out.t2At ? clock(out.t2At) : null, stopClock: out.stopAt ? clock(out.stopAt) : null, settledAt: now };
        if (!known.has(set.id)) doc.rows.push({ id: set.id, date, symbol: f.symbol, side: f.side, by: set.by, t1: out.t1, t2: out.t2, stop: out.stop });
        done += 1;
      }
    }
    if (done) {
      doc.rows = doc.rows.slice(-400);
      this.docs.write(LEVELS, doc);
      if (mine) this._save();
      else this.docs.write(dayName(date), rec);
    }
    return done;
  }

  /* ------------------------------------------------------------------------- what is shown */
  /** @returns {ViewResult} */
  _view(/** @type {Slot} */ slot, /** @type {{ light?: boolean }} */ { light = false } = {}) {
    const v = { key: slot.key, symbol: slot.symbol, exchange: slot.exchange, product: slot.product, side: slot.side, qty: slot.qty, avg: slot.avg, entryAt: slot.entryAt, entryClock: clock(slot.entryAt), advice: slot.advice, ai: slot.ai, at: slot.lookAt };
    if (light) return v;
    const from = slot.entryAt - 15 * 60000;
    const map = this._map(slot) || slot.map;
    return {
      ...v,
      path: slot.ctx.bars.filter((b) => b.t >= from).slice(-240).map((b) => [b.t, b.c]),
      frames: slot.flight.snaps.slice(-240).map((x) => [x[0], x[6], x[7]]), // time, exit pressure, signal
      events: slot.flight.events.slice(-14),
      levels: slot.levels,
      levelsBusy: slot.levelsBusy,
      map: map ? { at: map.at, last: map.last, anchors: [...map.anchors.filter((/** @type {LevelMapAnchor} */ x) => x.side === "above").slice(-5), ...map.anchors.filter((/** @type {LevelMapAnchor} */ x) => x.side === "below").slice(0, 5)] } : null,
      news: slot.ctx.news,
      pulse: slot.ctx.pulse,
      liveCall: slot.ctx.liveCall,
    };
  }

  /** The whole board. */
  board() {
    const now = this.now();
    const rec = this._record();
    let connected = false;
    try {
      connected = Boolean(this.trading.status().connected);
    } catch (_) {
      connected = false;
    }
    const sq = squareOffAt(now, { cas: true }); // the earliest square-off of the day: closing-auction stocks
    return {
      at: new Date(now).toISOString(),
      marketOpen: nseOpen(now),
      connected,
      streaming: Boolean(this.market.ticker && this.market.ticker.isLive()),
      minutesToSquareOff: Math.round((sq - now) / 60000),
      positions: [...this.slots.values()].map((s) => this._view(s)),
      other: this.other,
      landed: Object.values(rec.flights)
        .filter((f) => f.exitAt)
        .sort((a, b) => /** @type {number} */ (b.exitAt) - /** @type {number} */ (a.exitAt))
        .map((f) => ({ id: f.id, symbol: f.symbol, side: f.side, qty: f.qty, avg: f.avg, exitAvg: f.exitAvg, pnl: f.pnl, entryClock: f.entryClock, exitClock: f.exitClock, peak: f.final ? f.final.peak : null, givebackPct: f.final ? f.final.givebackPct : null, finalState: f.final ? f.final.state : null, coachExit: (f.events.find((/** @type {EventT} */ e) => e.kind === "signal" && e.state === "exit-now") || null) })),
      market: { tide: this.mkt.tide, forecast: this.mkt.forecast, mood: this.mkt.mood, goal: typeof this.goal === "function" ? this.goal() : null },
      settings: this.settings(),
      levelsRecord: this.levelsRecord(),
      watch: { ...this.last, running: this.timers.length > 0 },
    };
  }

  /* ------------------------------------------------------------------------------ the clock */
  /** One round of the slow work: positions, the market's inputs, each position's inputs, a look without the stream, the save. */
  async tick() {
    const now = this.now();
    if (!nseOpen(now)) {
      // after the close nothing is flown; anything still on the board is landed by the next read of the positions
      if (this.slots.size && now - (this._posAt || 0) >= POS_MS * 3) {
        this._posAt = now;
        await this.sync();
      }
      if (this.dirty) this._save();
      // once the day is over, the day's sets of AI levels are scored on its 1-minute bars
      if (now - (this._settleAt || 0) >= 10 * 60000 && this.rec && Object.values(this.rec.flights).some((f) => (f.levels || []).some((/** @type {Level} */ x) => !x.failed && !x.outcome))) {
        this._settleAt = now;
        await this.settleLevels(this.rec.date).catch(() => {});
      }
      return;
    }
    if (now - (this._posAt || 0) >= POS_MS) {
      this._posAt = now;
      await this.sync();
    }
    if (!this.slots.size) return;
    if (now - this.mkt.at >= MKT_MS) await this._market().catch(() => {});
    const live = Boolean(this.market.ticker && this.market.ticker.isLive());
    for (const slot of [...this.slots.values()]) {
      if (now - slot.ctx.at >= CTX_MS) await this._context(slot).catch(() => {});
      // the AI's levels, only when they are needed: at the start, when a level was reached, when they went stale
      const need = this._levelsNeed(slot, now);
      if (need) Promise.resolve(wantAi(this.ai, { key: `flight-levels:${slot.key}`, feature: `Live board — the AI's exit levels for ${slot.key}`, why: need, page: "account" }, () => this.researchLevels(slot.key, { auto: true, why: need }))).catch(() => {});
      // no streamed tick lately (the stream is down, or the stock is quiet): look with a quote
      if (!live || now - slot.lookAt > 4000) {
        try {
          const q = /** @type {Quote | undefined} */ (/** @type {unknown} */ ((await this.market.quotes([slot.symbol])).quotes[slot.symbol]));
          if (q && num(q.last)) this._look(slot, q, { force: true });
        } catch (_) {
          /* the next round tries again */
        }
      }
    }
    if (this.dirty && now - (this._savedAt || 0) >= SAVE_MS) {
      this._savedAt = now;
      this._save();
    }
  }

  start() {
    if (this.timers.length) return;
    if (this.market.ticker) this.market.ticker.on("tick", this._onTick);
    // every 2 s — but never two rounds at once (a slow Zerodha used to start duplicate reads of each position's inputs), and a
    // round stuck for 2 minutes is let go (server/heal.js)
    const heal = guardedTick("flight", () => withPriority("interactive", () => this.tick()), { ms: 2 * 60000, log: this.log });
    const t = setInterval(() => {
      heal.tick();
    }, 2000);
    if (t.unref) t.unref();
    this.timers.push(t);
  }

  stop() {
    this.timers.forEach((t) => clearInterval(t));
    this.timers = [];
    if (this.market.ticker) this.market.ticker.off("tick", this._onTick);
    for (const slot of this.slots.values()) if (slot.release) slot.release();
    if (this.dirty) this._save();
  }
}

module.exports = { FlightDeck, FlightError, COLS };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./notify").Notifier>} Notifier */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./ai/route").ReplyForecast} ReplyForecast */
/** @typedef {import("./ai/shared").ViewOut} ViewOut */
/** @typedef {import("./ai/verdict").DeskVerdictForecast} DeskVerdictForecast */
/** @typedef {import("./types/records").Stored} ReadRow2 */
/** @typedef {import("./market/situation").ForAiCheck} ForAiCheck */
/** @typedef {import("./trading/exitlevels").LevelMapAnchorHeld} LevelMapAnchorHeld */
/** @typedef {import("./trading/exitlevels").LevelMapAnchor} LevelMapAnchor */
/** @typedef {import("./trading/exitlevels").LevelMapOut} LevelMapOut */
/** @typedef {import("./trading/exitlevels").RecordOut} RecordOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").Bar} Bar */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {NonNullable<ReturnType<FlightDeck["_event"]>>} EventOut */
/** @typedef {{ id: string, symbol: string, exchange: string, product: string, side: string, qty: number, avg: number, entryAt: number, entryClock: string, exitAt: number | null, exitClock: string | null, exitAvg: number | null, pnl: number | null, snaps: ((number | null)[])[], events: EventT[], ai: Ai[], levels: Level[], final: Final | null }} Flight */
/** @typedef {{ at?: number, clock?: string, kind?: string, text: string, price?: number | null, state?: string, pressure?: number, level?: string, qty?: number, avg?: number }} EventT */
/** @typedef {{ at: number, clock: string, action: string, exitPrice: number | null, stop: number | null, confidence: string, reason: string, watch: string, by: string, agrees: boolean, deskSaid: string, auto: boolean }} Ai */
/** @typedef {{ id: string, at: number, clock: string, by: string, auto: boolean, why: string, last: number, confidence: string, outlook: string, summary: string, targets: Target[], stop: Stop | null, reversal: Reversal | null, rejected: { what: string, price: number, why: string }[], checks: { asked: number, passed: number, corrected: number }, failed: boolean, outcome: Outcome | null }} Level */
/** @typedef {{ anchor: string, label: string, level: number, price: number, strength: number, touches: number, held: LevelMapAnchorHeld | null, awayPct: number, gainPct: number, touchPct: number, reach: string, r: number, firstPct: number, why: string, status: string, reachedAt: number | null, n: number }} Target */
/** @typedef {{ anchor: string, label: string, level: number, price: number, clamped: boolean, note: string, why: string, awayPct: number, touchPct: number, tight: boolean, status: string, hitAt: null }} Stop */
/** @typedef {{ anchor?: string, label?: string, price?: number, sign?: string, p?: number, usual?: number }} Reversal */
/** @typedef {{ t1: string, t1At: number, t2: number | null, t2At: null, stop: string, stopAt: number, judged: boolean, t1Clock: string, t2Clock: null, stopClock: string, settledAt: number }} Outcome */
/** @typedef {{ state: string | null, pressure: number | null, peak: Peak | null, trough: Peak | null, givebackPct: number | null, minutesIn: number }} Final */
/** @typedef {{ price: number, at: number, clock: string, gainPct: number, pnl: number }} Peak */
/** @typedef {{ trading: TradingService, market: MarketService, ai?: AiService | null, docs: FileDocs, notifier?: Sender | null, goal?: (() => unknown) | null, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ key: string, id: string, token: number | null, exchange: string, symbol: string, side: string, qty: number, avg: number, entryAt: number, product: string, memory: Memory, ctx: Ctx, tick: Tick | null, advice: Advice | null, lookAt: number, snapAt: number, ai: Ai | null, aiAt: number, notifiedAt: number, flight: Flight, release: (() => void) | null, daily: DayBar[], dailyAt: number, map: LevelMapOut | null, levels: Level | null, levelsAt: number, levelsBusy: boolean, saidAt?: Record<string, number>, levelsTryAt?: number, evAt?: number, ev?: (EvRow & { got: number }) | null }} Slot */
/** @typedef {{ peak: number, peakAt: number, trough: number, troughAt: number, trail: number | null, state: string, stateAt: number, seeded: boolean, trailKind?: string, why?: string }} Memory */
/** @typedef {{ at: number, bars: Bar[], levels: { label: string, price: number }[], pulse: Pulse | null, news: News | null, liveCall: LiveCall | null, knowledge?: string[] | null }} Ctx */
/** @typedef {{ score?: number, lean?: string, call?: string, headline?: string, window?: { low: number, high: number } | null, low?: number, high?: number, available?: boolean }} Pulse */
/** @typedef {{ side: string | null, active: boolean, headline?: string, score?: number }} LiveCall */
/** @typedef {{ vote?: number | null, cautions?: number, notes?: { id: string, topic: string, title: string, stance: string, side: string, text: string }[], TOPICS?: { id: string, title: string, tags: string[], rules: string[] }[], SETUP_NOTES?: Record<string, { name: string, rules: string, avoid: string }>, ALL?: ALLRow[], AREAS?: string[], PACKS?: PACKS, relevant?: (ctx?: Ctx2, maxChars?: number) => string, all?: () => { topics: object[], setups: object[], areas: object[], count: number }, search?: (query: string, o1?: { limit: number }) => object[], searchText?: (query: string, o1?: { limit: number, maxChars: number }) => string, packFor?: (feature: string | null) => string, how?: string, checks?: ForAiCheck[], rules?: string[] }} Knowledge */
/** @typedef {{ id: string, title: string, tags?: string[], rules: string[], area: string, keys: string }} ALLRow */
/** @typedef {{ copilot: string[], "ensemble-live": string[], decision: string[], exit: string[], "exit-levels": string[], coach: string[], research: string[], "ensemble-research": string[], strategist: string[], picks: string[], review: string[], dayreview: string[], debrief: string[], learn: string[], indices: string[], social: string[], tradeai: string[], whatsapp: string[], robot: string[] }} PACKS */
/** @typedef {{ setups: string[], minute: number, market: MarketService }} Ctx2 */
/** @typedef {{ last: number, bid: number | null, ask: number | null, vwap: number | null, volume: number | null }} Tick */
/** @typedef {{ state: string, word: string, pressure: number, headline: string, hard: boolean, hardKind: string, exit: Exit, stop: number, stopKind: string, target: number, reasons: { exit: string[], hold: string[] }, metrics: Metrics, parts?: { id: string, pts: number, text: string }[], memory?: Memory }} Advice */
/** @typedef {{ price: number, qty: number, how: string, limit: number | null, note: string }} Exit */
/** @typedef {{ last: number, pnl: number, gainPct: number, peak: Peak, trough: Peak, givebackPct: number | null, minutesIn: number, minutesToSquareOff: number, vwap: number, vsVwapPct: number, rsi1: number, move3Pct: number, unit: number, bid: number | null, ask: number | null, book: Book | null, pulse: Pulse2 | null }} Metrics */
/** @typedef {{ pressure: number, label: string, buyersPct: number, delta60: undefined, lean: string, wall: null, spread: number }} Book */
/** @typedef {{ score: number, lean: string, low: number, high: number }} Pulse2 */
/** @typedef {{ exchange: string, symbol: string, product: string, token: number, quantity: number, average: number, last: number, pnl: number, sellPrice?: number, buyPrice?: number }} Shape */
/** @typedef {{ kind: string, n: number, price: number, after: boolean }} Ch */
/** @typedef {NonNullable<ReturnType<FlightDeck["_snapshot"]>>} SnapshotOut */
/** @typedef {{ at: number, tide: Tide | null, forecast: Stored | null, mood: Stored | null }} MktState */
/** @typedef {{ score: number, label?: string, summary?: string, factors?: { name: string, reading: string, pts: number, max: number }[], live?: boolean }} Tide */
/** @typedef {{ available: boolean, date: string, cols?: string[], flights?: Flight[], levelsRecord?: RecordOut, reason?: string }} DayResult */
/** @typedef {{ key: string, symbol: string, exchange: string, product: string, side: string, qty: number, avg: number, entryAt: number, entryClock: string, advice: Advice | null, ai: Ai | null, at: number, path?: number[][], frames?: (number | null)[][], events?: EventT[], levels?: Level | null, levelsBusy?: boolean, map?: { at: number, last: number, anchors: unknown[] } | null, news?: News | null, pulse?: Pulse | null, liveCall?: LiveCall | null }} ViewResult */
/** @typedef {import("./types/records").Stored} Stored */
/** @typedef {{ send: (text: string, kind: string) => Promise<unknown> }} Sender the phone (server/notify.js) */
/** @typedef {{ against: boolean, text: string, lean: string, proven: boolean, available: boolean, tier?: string, p?: number, up?: number, down?: number }} EvRow */
/** @typedef {{ forPositions: (list: { symbol: string, side: string }[]) => Promise<EvRow[]> }} EvidenceDesk server/evidence.js */
/** @typedef {{ holdOf: (symbol: string, sources: string[], o: { at: number }) => unknown }} Learner server/learn.js */
/** @typedef {{ symbol: string, exchange: string, product: string, quantity: number, average: number, last: number, pnl: number | null }} OtherRow */
/** @typedef {{ date: string, cols?: string[], flights: Record<string, Flight> }} DayRecord */
/** @typedef {{ token?: number, last: number, bid?: number | null, ask?: number | null, avgPrice?: number, volume?: number }} Quote a streamed tick or a quote */
/** @typedef {MarketService & { social?: { forSymbol: (symbol: string, o: { hours: number }) => Stored | null, signal: () => Stored | null } | null }} Feeds */
/** @typedef {{ sentiment: unknown, tone: unknown, high: unknown, mentions: unknown, title: unknown, at: unknown }} News */
/** @typedef {{ targets: Target[], stop: Stop | null, reversal: Reversal | null, rejected: { what: string, price: number, why: string }[], checks: { asked: number, passed: number, corrected: number } }} Verified what trading/exitlevels.js verify() keeps of the AI's choices */
