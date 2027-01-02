"use strict";
// The sniper (28 Dec 2026) — docs/architecture/39-sniper-desk.md.
//
//   WATCH    the stocks the owner pinned, or one group of the Watchlist (15 at most). The morning list may suggest; it never adds
//   STATE    one state per stock and side: idle, forming, armed, ready (the rules are in market/sniper.js, all of them arithmetic)
//   SHOT     when every check holds on two readings in a row, ONE popup with the whole order: entry, size, stop, target, what
//            cancels it, a countdown. One press sends the entry; its stop follows the fill (chattrade/shots.js)
//   AFTER    the entry not filled in time is withdrawn; "book half", "move the stop", "leave" and "target reached" are proposals,
//            each sent only by its own press. A losing real position is offered for closing by the Exit Guard's popup
//   RECORD   every ready shot is kept and graded on 1-minute bars, taken or not, so the owner can see whether waiting pays
//
// It never sends an order by itself. It asks no AI model by itself: a stock that gets armed may ask for the second opinion the
// trade plan already has, under its own need test and spend guard, and nothing waits for the answer.
// It has no timer: it looks when the scanner has read new prices (`scanner` "read"), and once a minute with the trade core.

const { barsSince } = require("./market/since");
const S = require("./market/sniper");
const O = require("./market/shotodds");
const X = require("./market/shotrules");
const { istMs } = require("./trading/service");
const T = require("./market/tradecore");
const COSTS = require("./market/costs");
const SU = require("./market/setups");
const { sectorOf } = require("./market/sectors");
const { sessionFor, squareOffAt, exitMinFor } = require("./market/session");
const { withPriority } = require("./kite-governor");
const { costOf } = require("./tradecore");

const DOC = "market/sniper.json";
const SHOTS = "sniper_shots";
const TABLE = "market/shots.json";
const SLIP = "trading/slippage.json";
const KEEP_DAYS = 200;
const IST = 5.5 * 3600000;
const { num, r2, istDate } = require("./figures");
const minuteOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const dayStart = (/** @type {string} */ date) => Date.parse(`${date}T00:00:00Z`) - IST;
const fail = (/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 409) => Object.assign(new Error(message), { code, status });
const clone = (/** @type {OddsOut} */ v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const roundTo = (/** @type {number} */ x, /** @type {number} */ step) => r2(Math.round(x / step) * step);

/** What the board shows of the measurement: what was said against what happened, and which ways out paid. */
const saidOf = (/** @type {ReadOut} */ rec) => {
  /** @type {Partial<NonNullable<typeof rec.walk>>} */ const w = rec.walk || {};
  return { rows: (w.calibration || []).map((/** @type {ReadOut} */ b) => ({ from: b.from, to: b.to, n: b.n, said: b.said, happened: b.happened, lo: b.lo, hi: b.hi, ok: b.ok })), picked: w.picked && w.picked.n ? { n: w.picked.n, hitPct: w.picked.hitPct, avgR: w.picked.avgR, perWeek: w.picked.perWeek } : null };
};
const exitsOf = (/** @type {ReadOut} */ rec) => {
  const all = rec.exits && rec.exits.rows && rec.exits.rows["*"];
  return all ? [...all.early, ...all.hold].map((x) => ({ id: x.id, kind: x.kind, name: x.name, text: x.text, keep: x.keep, why: x.why })) : [];
};

class Sniper {
  /**
   * @param core     the TradeCore (graded plans)          @param scanner  the live scanner (NIFTY 100 readings)
   * @param chat     the ChatTrade engine (the press)      @param trading  the owner's TradingService
   * @param group    (id) → { symbols } of a Watchlist group   @param suggest () → [symbols] of the morning list
   * @param tell     ({ id, kind, level, title, text, symbol, paper, phone }) → a critical alert, and the phone
   */
  constructor(/** @type {ConstructorArgs} */ { core, scanner, chat, trading, market, docs, group = null, suggest = null, tell = () => {}, publish = () => {}, now = () => Date.now(), log = console, isTradingDay = () => true }) {
    this.core = core;
    this.scanner = scanner;
    this.chat = chat;
    this.trading = trading;
    this.market = market;
    this.docs = docs;
    this.groupOf = group;
    this.suggestOf = suggest;
    this.tell = tell;
    this.publish = publish;
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    /** @type {Map<string, Memory>} */ this.mem = new Map(); // "SBIN|long" → the state machine's memory
    /** @type {Map<string, RowOut>} */ this.rowsNow = new Map(); // symbol → what the board shows
    /** @type {Map<string, { at: number, card: Card2 }>} */ this._cards = new Map(); // symbol → { at, card }
    /** @type {Map<string, { key: string, at: number, res: Res }>} */ this._shield = new Map();
    this._day = "";
    this._busy = false;
    this._print = "";
    this._tableAt = "";
    this._table = null;
    /** @type {Map<string, number | { at: number, readAt: number }>} */ this._lookAt = new Map();
    /** @type {Map<string, number>} */ this._nowR = new Map(); // open shots: how far ahead or behind, in units of risk
    this._lastError = "";
    this._reading = null;
  }

  /* ------------------------------------------------------------------------------------------- settings and records */
  _doc() {
    return this.docs.read(DOC, null) || {};
  }
  settings() {
    return S.clean(this._doc().settings || {}, S.DEFAULTS);
  }
  setSettings(/** @type {{ stocks: string[] }} */ input) {
    const next = S.clean(input, this.settings());
    this.docs.write(DOC, { ...this._doc(), settings: next });
    for (const sym of [...this.rowsNow.keys()]) if (!this.watched(next).includes(sym)) this.rowsNow.delete(sym);
    this._changed(true);
    return next;
  }
  watched(/** @type {CleanOut} */ cfg = this.settings()) {
    /** @type {string[]} */ let more = [];
    if (cfg.group && this.groupOf) {
      try {
        more = this.groupOf(cfg.group)?.symbols || [];
      } catch (_) {
        more = [];
      }
    }
    return [...new Set([.../** @type {string[]} */ (cfg.stocks), ...more])].filter((s) => S.SYMBOL_RE.test(s)).slice(0, S.MAX_STOCKS);
  }
  shots(/** @type {{ days?: number }} */ { days = 90 } = {}) {
    const from = istDate(this.now() - days * 86400000);
    return (this.docs.items(SHOTS) || []).filter((/** @type {Shape} */ r) => r.date >= from).sort((/** @type {Shape} */ a, /** @type {Shape} */ b) => a.at - b.at);
  }
  _save(/** @type {Shape} */ rec) {
    this.docs.putItems(SHOTS, [rec]);
  }
  _get(/** @type {string} */ id) {
    const rec = (this.docs.items(SHOTS) || []).find((/** @type {Shape} */ r) => r.id === id);
    if (!rec) throw fail("There is no such shot.", "not_found", 404);
    return rec;
  }

  /** The measured odds and the replayed exits, read again only when the bench has written new ones. */
  table() {
    const rec = this.docs.read(TABLE, null);
    const demoted = this._doc().demoted || {};
    const at = rec ? `${rec.at}|${Object.keys(demoted).join(",")}` : "";
    if (at !== this._tableAt) {
      this._tableAt = at;
      this._table = rec ? O.load({ ...rec, demoted }) : null;
      this._exits = rec && rec.exits ? rec.exits : null;
      this._measured = rec ? { at: rec.at || null, where: rec.where || "", days: rec.sessions || null, shots: rec.shots || null, stocks: rec.stocks || null, slipPct: rec.slipPct || null, enough: rec.enough !== false, reason: rec.reason || "", said: saidOf(rec), exits: exitsOf(rec) } : null;
    }
    return this._table;
  }

  /* ------------------------------------------------------------------------------------------- the reading */
  start() {
    if (this._reading) return;
    this._reading = () => this.read().catch((err) => this._oops(err));
    this.scanner.on("read", this._reading);
  }
  stop() {
    if (this._reading) this.scanner.off("read", this._reading);
    this._reading = null;
  }
  _oops(/** @type {unknown} */ err) {
    const text = err && /** @type {Error} */ (err).message ? /** @type {Error} */ (err).message : String(err);
    if (text !== this._lastError) this.log.error(`[sniper] ${text}`);
    this._lastError = text;
  }

  /** The market's and each sector's mean move from the open: the same figure the odds were measured with. */
  _ground() {
    /** @type {number[]} */ const all = [];
    /** @type {Map<string, number[]>} */ const by = new Map();
    for (const [sym, r] of this.scanner.rows) {
      if (!r.ready || !num(r.f.last) || !num(r.f.dayOpen) || !(r.f.dayOpen > 0)) continue;
      const mv = (r.f.last / r.f.dayOpen - 1) * 100;
      all.push(mv);
      const sec = sectorOf(sym);
      if (sec === "Other") continue;
      if (!by.has(sec)) by.set(sec, []);
      /** @type {number[]} */ (by.get(sec)).push(mv);
    }
    const mean = (/** @type {number[]} */ xs) => (xs.length ? r2(xs.reduce((a, x) => a + x, 0) / xs.length) : null);
    return { market: all.length >= 20 ? mean(all) : null, sectors: new Map([...by].map(([k, xs]) => [k, mean(xs)])) };
  }

  async read() {
    const cfg = this.settings();
    const now = this.now();
    const today = istDate(now);
    if (today !== this._day) {
      this._day = today;
      this.mem.clear();
      this.rowsNow.clear();
      this._cards.clear();
      this._shield.clear();
    }
    if (this._busy) return;
    this._busy = true;
    try {
      await this._after(cfg, now);
      const min = minuteOf(now);
      if (!cfg.enabled || !this.isTradingDay(today) || min < 555 || min >= sessionFor(today).closeMin) return;
      const ground = this._ground();
      const list = this.watched(cfg);
      const core = new Set(this.core.core().map((c) => /** @type {NonNullable<typeof c>} */ (c).id));
      let reads = 0;
      for (const symbol of list) {
        const row = this.scanner.rows.get(symbol);
        if (!row || !row.ready) {
          this.rowsNow.set(symbol, /** @type {RowOut} */ (/** @type {unknown} */ ({ symbol, state: "idle", side: null, missing: row ? row.reason || "The scanner is still reading this stock." : "Set-ups are read for NIFTY 100 stocks only, so this one cannot become ready.", checks: [], followed: Boolean(row) })));
          continue;
        }
        const fired = (row.f.setups || []).filter((/** @type {Shape2} */ s) => core.has(s.id));
        const near = ["long", "short"].some((side) => S.RANK[this.mem.get(`${symbol}|${side}`)?.state || "idle"] >= 2);
        const kept = this._cards.get(symbol);
        // a stock where something has fired is read every two seconds, the others every quarter of a minute
        if ((!kept || now - kept.at >= (fired.length || near ? 1900 : 15000)) && reads < 6) {
          reads += 1;
          try {
            const card = await this.core.card(symbol, { trading: this.trading, record: true, source: "sniper" });
            this._cards.set(symbol, { at: now, card: /** @type {Card2} */ (/** @type {unknown} */ (card)) });
          } catch (err) {
            this._oops(err);
          }
        }
        await this._judge(symbol, /** @type {Parameters<Sniper["_judge"]>[1]} */ (/** @type {unknown} */ (row)), fired, ground, cfg, now);
      }
      for (const sym of [...this.rowsNow.keys()]) if (!list.includes(sym)) this.rowsNow.delete(sym);
      this._lastError = "";
    } finally {
      this._busy = false;
      this._changed();
    }
  }

  async _judge(/** @type {string} */ symbol, /** @type {{ ready: boolean, f: Shape3 }} */ row, /** @type {Shape2[]} */ fired, /** @type {GroundOut} */ ground, /** @type {CleanOut} */ cfg, /** @type {number} */ now) {
    const kept = this._cards.get(symbol);
    const card = kept && now - kept.at < 30000 ? kept.card : null;
    let quote = null;
    try {
      quote = (await this.market.quotes([symbol])).quotes[symbol] || null;
    } catch (_) {
      quote = null;
    }
    const taken = this.shots({ days: 1 }).filter((/** @type {Shape} */ r) => r.date === this._day && r.status === "taken");
    let best = null;
    for (const side of ["long", "short"]) {
      const x = this._facts({ symbol, side, row, fired, card, quote, ground, cfg, now, taken });
      if (x.plan && x.triggered && x.qty > 0) await this._fit(/** @type {Fit} */ (x), now);
      x.checks = S.check(/** @type {Parameters<typeof S.check>[0]} */ (/** @type {unknown} */ (x)), cfg);
      const key = `${symbol}|${side}`;
      const was = this.mem.get(key) || this._remembered(symbol, side, now);
      const st = S.step(was, /** @type {Parameters<typeof S.step>[1]} */ (/** @type {unknown} */ (x)), now, cfg);
      this.mem.set(key, st.memory);
      if (st.became === "ready") this._ready(/** @type {Ready} */ (x), st, now, cfg);
      else if (st.became === "expired" || st.became === "lost") this._gone(symbol, side, st.became, st.missing);
      if (st.state === "armed" && was.state !== "armed" && x.plan) this._second(symbol);
      const view = this._row(x, st);
      if (!best || S.RANK[view.state] > S.RANK[best.state] || (view.state === best.state && x.lean && !best.lean)) best = view;
    }
    this.rowsNow.set(symbol, /** @type {RowOut} */ (/** @type {unknown} */ (best)));
  }

  /**
   * After a restart: the side's last shot of the past fifteen minutes, still open or already answered, so it is not offered as new.
   * @returns {Memory}
   */
  _remembered(/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ now) {
    const r = this.shots({ days: 1 })
      .filter((/** @type {Shape} */ x) => x.symbol === symbol && x.side === side && now - x.at < 15 * 60000)
      .pop();
    if (!r) return S.newMemory();
    const mem = { ...S.newMemory(), key: r.setup };
    return r.status === "open" && now < r.until ? { ...mem, state: "ready", until: r.until } : S.answered(mem, now);
  }

  /** The trade plan's own second opinion (a paid AI, under its need test and the spend guard). Never waited for. */
  _second(/** @type {string} */ symbol) {
    Promise.resolve(this.core.card(symbol, { trading: this.trading, record: false, source: "sniper", ai: true })).catch(() => {});
  }

  /** @returns {Shape4} */
  _facts(/** @type {FactsArgs} */ { symbol, side, row, fired, card, quote, ground, cfg, now, taken }) {
    const f = row.f;
    const long = side === "long";
    // 30 Dec 2026: only the first fire of a set-up in a day is a shot (the odds table holds no other)
    const again = fired.filter((s) => s.side === side && s.again);
    const mine = fired.filter((s) => s.side === side && !s.again);
    const plan = card && card.plan && card.plan.side === side ? card.plan : null;
    const setup = plan && /** @type {Card2} */ (card).setup && plan.source === "set-up" ? /** @type {Card2} */ (card).setup : mine[0] ? { id: mine[0].id, name: mine[0].name } : null;
    const triggered = Boolean(plan && plan.source === "set-up" && mine.some((s) => s.id === /** @type {NonNullable<typeof setup>} */ (setup).id));
    const src = triggered ? mine.find((s) => s.id === /** @type {NonNullable<typeof setup>} */ (setup).id) : null;
    const d = quote && quote.depth ? quote.depth : null;
    const bid = d && d.b && d.b[0] && d.b[0][0] > 0 ? d.b[0][0] : null;
    const ask = d && d.a && d.a[0] && d.a[0][0] > 0 ? d.a[0][0] : null;
    const last = quote && quote.last > 0 ? quote.last : f.last;
    const at = S.priceOf({ plan, bid: /** @type {number} */ (bid), ask: /** @type {number} */ (ask), last, chaseR: cfg.chaseR });
    const atPlan = plan && at ? S.planAt(plan, at.price) : null;
    const risk = card && card.size ? card.size.riskRs : 0;
    let qty = atPlan && /** @type {Card2} */ (card).size ? Math.min(/** @type {Card2} */ (card).size.qty, Math.floor(risk / atPlan.riskPerShare)) : 0;
    let sizeWhy = "";
    if (plan && !/** @type {Card2} */ (card).size) sizeWhy = /** @type {Card2} */ (card).gate && /** @type {Card2} */ (card).gate.reasons && /** @type {Card2} */ (card).gate.reasons.length ? /** @type {Card2} */ (card).gate.reasons[/** @type {Card2} */ (card).gate.reasons.length - 1].text : "No size can be worked out yet.";
    const within = atPlan ? (long ? (d && d.a) || [] : (d && d.b) || []).filter((/** @type {number[]} */ l) => l[0] > 0 && (long ? l[0] <= /** @type {PriceOfOut} */ (at).price : l[0] >= /** @type {PriceOfOut} */ (at).price)) : [];
    const sector = sectorOf(symbol);
    const sectorPct = ground.sectors.has(sector) ? ground.sectors.get(sector) : null;
    const min = minuteOf(now);
    let odds = null;
    let shot = null;
    if (triggered && atPlan) {
      const bars = this.scanner.states.get(symbol)?.bars || [];
      const barMin = bars.length ? minuteOf(bars[bars.length - 1].t) + 5 : min;
      const m = T.money(atPlan, Math.max(1, qty || Math.floor(100000 / atPlan.entry)), costOf);
      const slipR = ((this._slipPct() / 100) * atPlan.entry * 2) / atPlan.riskPerShare;
      const costR = m && m.riskRs > 0 && num(m.charges) ? r2(m.charges / m.riskRs + slipR) : null;
      shot = { setup: /** @type {NonNullable<typeof setup>} */ (setup).id, side, backdrop: S.backdropOf(side, ground.market, sectorPct), bucket: S.bucketOf(barMin), band: S.bandOf(/** @type {number} */ (src ? src.quality : null)), rr: atPlan.rr, costR };
      odds = O.odds(/** @type {Parameters<typeof O.odds>[0]} */ (/** @type {unknown} */ (this.table())), /** @type {Parameters<typeof O.odds>[1]} */ (/** @type {unknown} */ (shot)));
    }
    const sq = squareOffAt(now);
    return {
      symbol,
      side,
      lean: Boolean(plan || mine.length),
      key: setup ? setup.id : "",
      setup,
      triggered,
      again: !triggered && again.length ? again[0].name || again[0].id : null,
      grade: plan ? /** @type {Card2} */ (card).grade : null,
      plan,
      atPlan,
      at,
      last,
      chgPct: quote && num(quote.changePct) ? r2(quote.changePct) : f.chgPct,
      qty,
      sizeWhy,
      riskRs: risk,
      spreadR: plan && bid && ask ? r2((ask - bid) / plan.riskPerShare) : null,
      depth: d ? within.reduce((/** @type {number} */ a, /** @type {number[]} */ l) => a + (Number(l[1]) || 0), 0) : null,
      marketPct: ground.market,
      sectorPct,
      sector,
      levels: S.levelsOf(f, S.settledRange(/** @type {Parameters<typeof S.settledRange>[0]} */ (/** @type {unknown} */ (this.scanner.states.get(symbol)?.bars)), now, dayStart(istDate(now)))),
      event: card ? card.event : null,
      min,
      minsLeft: Math.round((sq - now) / 60000),
      shield: null,
      odds,
      shot,
      // 30 Dec 2026: the age of the last tick NOW, not as it was when the row was last read (a row is read on a tick, so the
      // figure kept there stays young for as long as the stock is silent)
      quoteAgeSec: (() => {
        const st = this.scanner.states.get(symbol);
        return st && st.tick && num(st.tick.at) ? Math.max(0, Math.round((now - st.tick.at) / 1000)) : f.tickAge;
      })(),
      taken: taken.length,
      stoppedOut: taken.some((r) => r.symbol === symbol && r.stopped),
      open: this._holds(symbol) || taken.some((r) => r.symbol === symbol && r.live),
      trigger: this._trigger(side, f),
      card,
    };
  }

  /** The nearest price that would break something on this side: where the eye should be while nothing has triggered. */
  _trigger(/** @type {string} */ side, /** @type {Shape3} */ f) {
    const long = side === "long";
    const c = (long ? [["the opening range's high", f.orh], ["yesterday's high", f.pdh], ["today's high", f.dayHigh]] : [["the opening range's low", f.orl], ["yesterday's low", f.pdl], ["today's low", f.dayLow]]).filter(([, p]) => num(p) && (long ? p > f.last : p < f.last));
    if (!c.length) return null;
    const [name, price] = /** @type {[string, number][]} */ (c).sort((a, b) => Math.abs(a[1] - f.last) - Math.abs(b[1] - f.last))[0];
    return { name, price: r2(price), awayPct: r2((Math.abs(price - f.last) / f.last) * 100) };
  }

  _holds(/** @type {string} */ symbol, /** @type {boolean} */ simulated = this.chat.mode() !== "live") {
    try {
      if (simulated) {
        const p = this.chat.paper.s && this.chat.paper.s.day === this._day ? this.chat.paper.s.pos[symbol] : null;
        return Boolean(p && p.qty);
      }
      const acct = this.core._accounts && this.core._accounts.get(this.trading);
      return Boolean(acct && acct.facts.positions.some((/** @type {{ symbol: string }} */ p) => p.symbol === symbol));
    } catch (_) {
      return false;
    }
  }

  /** Would the Loss Shield take it, and at what size? Asked at most every four seconds a stock. */
  async _fit(/** @type {Fit} */ x, /** @type {number} */ now) {
    const key = `${x.symbol}|${x.side}|${x.at.price}|${x.qty}`;
    let hit = this._shield.get(x.symbol);
    if (!hit || hit.key !== key || now - hit.at >= 4000) {
      let res = null;
      try {
        res = await this.trading.shieldFit({ symbol: x.symbol, side: x.side === "long" ? "BUY" : "SELL", quantity: x.qty, price: x.at.price, stop: x.plan.stop });
      } catch (err) {
        res = { ok: false, qty: x.qty, text: `The Loss Shield could not be asked (${err && err.message ? err.message : err}).`, standing: false };
      }
      hit = { key, at: now, res };
      this._shield.set(x.symbol, hit);
    }
    x.shield = hit.res;
    if (hit.res.ok && hit.res.qty < x.qty) x.qty = hit.res.qty;
  }

  _row(/** @type {Shape4} */ x, /** @type {St} */ st) {
    return {
      symbol: x.symbol,
      side: x.lean ? x.side : null,
      lean: x.lean,
      state: st.state,
      since: st.memory.since || null,
      missing: st.missing,
      last: r2(x.last),
      chgPct: x.chgPct,
      setup: x.setup ? x.setup.name || x.setup.id : "",
      grade: x.grade && x.grade !== "none" ? x.grade : "",
      sector: x.sector === "Other" ? "" : x.sector,
      entry: x.plan ? x.plan.entry : null,
      stop: x.plan ? x.plan.stop : null,
      target: x.plan ? x.plan.target : null,
      chaseR: x.at ? x.at.chase : null,
      trigger: x.triggered ? null : x.trigger,
      odds: x.odds ? { p: x.odds.p, enough: x.odds.enough, clears: x.odds.clears, words: x.odds.words } : null,
      ok: /** @type {Check[]} */ (x.checks).filter((/** @type {Check} */ c) => c.ok).length,
      checks: /** @type {Required<Check>[]} */ (x.checks).map((/** @type {{ id: string, name: string, ok: boolean, text: string }} */ { id, name, ok, text }) => ({ id, name, ok, text })),
      followed: true,
    };
  }

  /* ------------------------------------------------------------------------------------------- a ready shot */
  _ready(/** @type {Ready} */ x, /** @type {St} */ st, /** @type {number} */ now, /** @type {CleanOut} */ cfg) {
    const p = x.atPlan;
    const m = /** @type {{ charges?: number | null }} */ (T.money(/** @type {Parameters<typeof T.money>[0]} */ (p), x.qty, costOf) || {});
    const practice = !x.odds.enough;
    const long = x.side === "long";
    const bars = this.scanner.states.get(x.symbol)?.bars || [];
    const lastBar = bars[bars.length - 1] || null;
    const vwap = /** @type {NonNullable<ReturnType<Scanner["rows"]["get"]>>} */ (this.scanner.rows.get(x.symbol)).f.vwap;
    const hm = new Date(now + IST).toISOString().slice(11, 16).replace(":", "");
    const rec = /** @type {Shape} */ ({
      id: `${this._day}-${x.symbol.replace(/[^A-Z0-9]/g, "_")}-${x.side}-${x.setup.id}-${hm}`,
      date: this._day,
      at: now,
      until: st.memory.until,
      symbol: x.symbol,
      side: x.side,
      setup: x.setup.id,
      setupName: x.setup.name || x.setup.id,
      proof: x.setup.proof || "",
      why: x.setup.why || x.setup.what || "",
      grade: x.grade,
      backdrop: x.shot.backdrop,
      bucket: x.shot.bucket,
      band: x.shot.band,
      practice,
      status: "open",
      // the plan at the most this shot may pay; `touch` is the price on offer when it was called
      entry: p.entry,
      planEntry: x.plan.entry,
      stop: p.stop,
      target: p.target,
      riskPerShare: p.riskPerShare,
      rr: p.rr,
      tick: x.plan.tickSize,
      holdMin: x.plan.holdMin || null,
      touch: x.at.touch,
      qty: x.qty,
      riskRs: r2(p.riskPerShare * x.qty),
      gainRs: r2(p.rr * p.riskPerShare * x.qty),
      charges: num(m.charges) ? r2(m.charges) : null,
      margin: x.card.margin && num(x.card.margin.required) ? r2((x.card.margin.required * x.qty) / Math.max(1, x.card.size.qty)) : null,
      odds: clone(x.odds),
      checks: /** @type {Required<Check>[]} */ (x.checks).map((/** @type {{ id: string, name: string, text: string }} */ { id, name, text }) => ({ id, name, text })),
      market: x.marketPct,
      level: lastBar ? (long ? lastBar.l : lastBar.h) : null,
      right: num(vwap) && lastBar ? (lastBar.c - vwap) * (long ? 1 : -1) >= 0 : false,
      cancels: `The price passing ${T.px(p.entry)} or falling back half way to the stop, the market or the sector turning, news, or ${Math.round(cfg.countdownSec)} seconds without a press.`,
    });
    if (x.card.ai && x.card.ai.text) rec.second = String(x.card.ai.text).slice(0, 300);
    this._save(rec);
    const mode = this.chat.mode();
    // practice while Trading is ON has no order to offer: it is graded in the record, and nobody is called
    if (practice && mode === "live") return;
    this._tell({ id: `sniper:${rec.id}`, kind: "sniper", level: "warn", symbol: rec.symbol, paper: mode !== "live", phone: cfg.phone, title: `${rec.symbol}: a ${rec.side} shot is ready${mode === "live" ? "" : " (simulated)"}`, text: `${rec.setupName}, grade ${rec.grade}. ${long ? "Buy" : "Sell"} ${rec.qty} at ${T.px(rec.entry)} or better, stop ${T.px(rec.stop)}, target ${T.px(rec.target)}, risk ${T.rs(rec.riskRs)}. ${rec.odds.words}${rec.odds.enough ? "" : "."} Open the desk to take it within ${cfg.countdownSec} seconds, or let it pass.` });
  }

  _tell(/** @type {Shape5} */ a) {
    try {
      this.tell(a);
    } catch (err) {
      this._oops(err);
    }
  }

  _open(/** @type {string} */ symbol, /** @type {string} */ side) {
    return this.shots({ days: 1 }).filter((/** @type {Shape} */ r) => r.symbol === symbol && r.side === side && r.status === "open");
  }
  _gone(/** @type {string} */ symbol, /** @type {string} */ side, /** @type {string} */ how, /** @type {string} */ why) {
    for (const r of this._open(symbol, side)) this._save({ ...r, status: how, endedAt: this.now(), endWhy: how === "lost" ? why : "It was not taken in time." });
  }

  /** The owner's press on a ready shot. `shown` is what the popup showed: nothing else is sent under it. */
  async take(/** @type {string} */ id, /** @type {Shown} */ shown = /** @type {Shown} */ ({}), /** @type {string} */ by = "") {
    const rec = this._get(id);
    const now = this.now();
    if (rec.status === "taken") throw fail("This shot was already sent.", "repeated");
    if (rec.status !== "open" || now >= rec.until) throw fail("This shot is over. Nothing was sent; wait for the next one.", "expired", 410);
    const key = `${rec.symbol}|${rec.side}`;
    const m = this.mem.get(key);
    if (!m || m.state !== "ready") throw fail("The checks do not all hold any more. Nothing was sent.", "not_ready");
    const mode = this.chat.mode();
    if (rec.practice && mode === "live") throw fail("This kind of shot has no measured odds yet, so it is practice only: no real order is sent for it. Its result is still recorded.", "practice_only");
    if (Number(shown.quantity) !== rec.qty || Number(shown.price) !== rec.entry || Number(shown.stop) !== rec.stop) throw fail("The order on your screen is not the one ready now. Nothing was sent.", "changed");
    if (this._taking === id) throw fail("This shot is being sent.", "repeated");
    /** @type {string} */ this._taking = id;
    try {
      const card = /** @type {NonNullable<Awaited<ReturnType<ChatTrade["shot"]>>>} */ (await this.chat.shot({ shotId: rec.id, symbol: rec.symbol, side: rec.side === "long" ? "BUY" : "SELL", quantity: rec.qty, price: rec.entry, stop: rec.stop, touch: rec.touch, mode: shown.mode === "live" ? "live" : "paper" }, by));
      const leg = card.legs[0];
      const sent = leg.ok || leg.uncertain;
      this._save({ ...rec, status: sent ? "taken" : "failed", takenAt: this.now(), endedAt: this.now(), endWhy: sent ? "" : leg.error || "It was refused.", cardId: card.id, simulated: Boolean(card.simulated), live: Boolean(sent) });
      this.mem.set(key, S.answered(m, this.now()));
      if (!sent) throw fail(leg.error || "The order was refused. Nothing is open.", "refused", 422);
      await this._look(this._get(id), this.settings(), this.now(), true).catch(() => {});
      return { shot: this._shotView(this._get(id)) };
    } finally {
      this._taking = "";
      this._changed(true);
    }
  }

  /** "Not this one", or "Not now" on a proposal about an open shot. */
  pass(/** @type {string} */ id, /** @type {string} */ kind = "ready") {
    const rec = this._get(id);
    if (kind === "ready") {
      if (rec.status === "open") this._save({ ...rec, status: "passed", endedAt: this.now(), endWhy: "You passed on it." });
      const key = `${rec.symbol}|${rec.side}`;
      if (this.mem.has(key)) this.mem.set(key, S.answered(/** @type {Memory} */ (this.mem.get(key)), this.now()));
    } else this._save({ ...rec, declined: { ...(rec.declined || {}), [kind]: this.now() } });
    this._changed(true);
    return { ok: true };
  }

  /* ------------------------------------------------------------------------------------------- an open shot */
  /** The proposals about a shot under way. Each names its own press. */
  async act(/** @type {string} */ id, /** @type {string} */ kind, /** @type {string} */ by = "") {
    const rec = this._get(id);
    if (!rec.cardId || !rec.live) throw fail("This shot is over.", "closed");
    const a = this._ask(rec);
    if (kind === "close") {
      const price = await this._out(rec);
      await this.chat.shotClose(rec.cardId, { price, why: a && a.kind !== "half" ? a.kind : "you closed it" }, by);
      this._save({ ...this._get(id), closeTouch: price });
    } else if (kind === "half") {
      if (!a || a.kind !== "half") throw fail("Booking half is not proposed just now.", "stale");
      await this.chat.shotHalf(rec.cardId, { price: await this._out(rec), stopTo: roundTo(rec.fill || rec.entry, rec.tick || 0.05) }, by);
    } else if (kind === "trail") {
      if (!a || a.kind !== "trail") throw fail("Moving the stop is not proposed just now.", "stale");
      await this.chat.shotTrail(rec.cardId, { trigger: /** @type {number} */ (a.trigger) }, by);
      this._save({ ...this._get(id), trailTo: null });
    } else throw fail("Unknown action.");
    await this._look(this._get(id), this.settings(), this.now(), true).catch(() => {});
    this._changed(true);
    return { shot: this._shotView(this._get(id)) };
  }

  /** A limit that leaves at the price on offer now, with 0.05% to spare. */
  async _out(/** @type {Shape} */ rec) {
    const q = (await this.market.quotes([rec.symbol])).quotes[rec.symbol];
    if (!q || !(q.last > 0)) throw fail(`No live price for ${rec.symbol} just now. Nothing was sent.`, "no_price", 503);
    /** @type {Partial<NonNullable<typeof q.depth>>} */ const d = q.depth || {};
    const long = rec.side === "long";
    const touch = long ? (d.b && d.b[0] && d.b[0][0] > 0 ? d.b[0][0] : q.last) : d.a && d.a[0] && d.a[0][0] > 0 ? d.a[0][0] : q.last;
    const step = rec.tick || 0.05;
    const x = touch * (long ? 0.9995 : 1.0005);
    return r2((long ? Math.floor(x / step + 1e-6) : Math.ceil(x / step - 1e-6)) * step);
  }

  async _after(/** @type {CleanOut} */ cfg, /** @type {number} */ now) {
    for (const rec of this.shots({ days: 1 }).filter((/** @type {Shape} */ r) => r.live)) await this._look(rec, cfg, now).catch((err) => this._oops(err));
  }

  /** One look at a shot under way: its orders, its price, what to propose. */
  async _look(/** @type {Shape} */ rec, /** @type {CleanOut} */ cfg, /** @type {number} */ now, /** @type {boolean} */ read = false) {
    const last = /** @type {{ at: number, readAt: number }} */ (this._lookAt.get(rec.id) || { at: 0, readAt: 0 });
    if (!read && now - last.at < 2500) return;
    /** @type {Partial<NonNullable<typeof rec.view>>} */ const old = rec.view || {};
    // the live stream says most things; the book is read when something should have happened by now, and every 20 s
    const wants = read || now - last.readAt >= 20000 || (old.stop && old.stop.state === "sending" && now - last.readAt >= 4000);
    this._lookAt.set(rec.id, { at: now, readAt: wants ? now : last.readAt });
    let v;
    try {
      v = await this.chat.shotLook(/** @type {string} */ (rec.cardId), { fillMs: /** @type {number} */ (cfg.fillSec) * 1000, read: /** @type {boolean} */ (wants) });
    } catch (err) {
      if (err.code === "not_found") return void this._save({ ...rec, live: false, endWhy: "Its order card is no longer kept." });
      throw err;
    }
    const next = /** @type {Shape} */ (/** @type {unknown} */ ({ ...rec, view: v }));
    const long = rec.side === "long";
    if (v.entry.filled > 0 && !next.fill && v.entry.average > 0) {
      next.fill = v.entry.average;
      next.fillAt = now;
      this.slip({ symbol: rec.symbol, side: long ? "BUY" : "SELL", kind: "entry", expected: rec.touch, filled: v.entry.average, qty: v.entry.filled, paper: v.simulated });
    }
    // over: never filled, or nothing of it is left
    const dead = ["CANCELLED", "REJECTED", "FAILED"].includes(v.entry.status) && !(v.entry.filled > 0);
    const flat = v.entry.filled > 0 && (v.left === 0 || (now - (next.fillAt || now) > 20000 && !this._holds(rec.symbol, Boolean(v.simulated)) && wants && !["OPEN", "PLACED"].includes(v.entry.status)));
    if (dead || flat) {
      next.live = false;
      next.stopped = v.stop.state === "hit";
      next.overAt = now;
      next.endWhy = dead ? (v.entry.withdrawn ? "The entry did not fill in time and was withdrawn." : v.entry.error || "The entry was not filled.") : next.stopped ? "The stop-loss closed it." : v.close && v.close.done === "closed" ? "You closed it." : "The position was closed elsewhere.";
      if (flat && next.fill) {
        const outs = /** @type {number[][]} */ ([[v.stop.filled, v.stop.average], v.half ? [v.half.filled, v.half.average] : null, v.close ? [v.close.filled, v.close.average] : null].filter((o) => o && /** @type {number} */ (o[0]) > 0 && /** @type {number} */ (o[1]) > 0));
        const known = outs.reduce((a, o) => a + o[0], 0);
        if (known < v.entry.filled) outs.push(...(await this._elsewhere(next, v, v.entry.filled - known)));
        const q = outs.reduce((a, o) => a + o[0], 0);
        if (q >= v.entry.filled) {
          const px = outs.reduce((a, o) => a + o[0] * o[1], 0) / q;
          const net = (px - next.fill) * (long ? 1 : -1) * q - costOf(next.fill, px, q, long);
          next.real = { exit: r2(px), net: r2(net), r: r2(net / (rec.riskPerShare * v.entry.filled)) };
        }
        if (next.stopped && v.simulated) this.slip({ symbol: rec.symbol, side: long ? "SELL" : "BUY", kind: "stop", expected: /** @type {number} */ (v.stop.trigger), filled: /** @type {number} */ (v.stop.average), qty: v.stop.filled, paper: true });
      }
    } else if (next.fill) this._manage(next, cfg, now);
    if (JSON.stringify(rec) !== JSON.stringify(next)) this._save(next);
  }

  /**
   * Closed by something other than the shot's own orders (the end-of-day square-off, Kite, the Risk Guardian, the Exit Guard): the fills
   * that did it, from the order book, so the shot still gets its result (28 Dec 2026: it was left out of the record).
   */
  async _elsewhere(/** @type {Shape} */ rec, /** @type {ViewOut} */ v, /** @type {number} */ need) {
    let book;
    try {
      book = await (v.simulated ? this.chat.paper.orders() : this.trading.orders());
    } catch (_) {
      return [];
    }
    const own = new Set([v.stop, v.half, v.close].filter(Boolean).map((o) => String(/** @type {NonNullable<typeof o>} */ (o).orderId || "")).filter(Boolean));
    const side = rec.side === "long" ? "SELL" : "BUY";
    const rows = (Array.isArray(book) ? book : [])
      .filter((o) => o.symbol === rec.symbol && o.side === side && o.product === "MIS" && o.filled > 0 && o.average > 0 && !own.has(String(o.id)) && istMs(/** @type {string} */ (o.placedAt)) >= /** @type {number} */ (rec.takenAt) - 1000)
      .sort((a, b) => istMs(/** @type {string} */ (a.placedAt)) - istMs(/** @type {string} */ (b.placedAt)));
    /** @type {number[][]} */ const out = [];
    for (const o of rows) {
      const q = Math.min(o.filled, need);
      if (q > 0) out.push([q, o.average]);
      need -= q;
    }
    return out;
  }

  /** What to propose on an open shot, worked out from the closed 5-minute bars and the price now. Sends nothing. */
  _manage(/** @type {Shape} */ rec, /** @type {CleanOut} */ cfg, /** @type {number} */ now) {
    const sg = rec.side === "long" ? 1 : -1;
    const row = this.scanner.rows.get(rec.symbol);
    const st = this.scanner.states.get(rec.symbol);
    if (!row || !row.ready || !st) return;
    const last = row.f.last;
    const risk = Math.abs(rec.fill - rec.stop);
    this._nowR.set(rec.id, r2(((last - rec.fill) * sg) / risk)); // kept aside: a moving price is not a change worth saving
    this.table();
    const rules = X.rulesFor(this._exits, rec.setup);
    rec.rules = { measured: rules.measured, early: rules.early.map((/** @type {Check} */ v) => v.name), hold: rules.hold ? rules.hold.name : "" };
    // paper may use what has not been measured yet, and says so; a real position gets only what proved itself
    const paper = Boolean(rec.simulated);
    const half = rules.hold ? rules.hold.id === "half" : paper && cfg.half;
    const qty = rec.view ? rec.view.left : 0;
    rec.half = half && S.halfDue({ side: rec.side, entry: rec.fill, risk, last, qty, done: Boolean(rec.view && rec.view.half && rec.view.half.done === "booked") });
    rec.reached = (last - rec.target) * sg >= 0;
    const bar = st.bars[st.bars.length - 1];
    if (!bar || rec.barAt === bar.t) return;
    rec.barAt = bar.t;
    // the bar of the fill also holds what came before it: only its close is the shot's own (28 Dec 2026)
    const since = barsSince(st.bars, /** @type {number} */ (rec.fillAt), { len: 300000 }).filter((b) => istDate(b.t) === this._day);
    const age = since.length;
    if (!age) return;
    const mfe = Math.max(0, ...since.map((b) => ((sg > 0 ? b.h : b.l) - rec.fill) * sg)) / risk;
    const P = SU.prep(st.bars);
    const i = st.bars.length - 1;
    const c = { sg, now: ((bar.c - rec.fill) * sg) / risk, age, mfe, armed: mfe >= 1, close: bar.c, level: rec.level, right: rec.right, vwap: P.vwap[i], atr: P.atr[i], m0: rec.market, m: this._ground().market };
    const hit = [...rules.early, ...(rules.hold ? [rules.hold] : [])].find((v) => X.says(v, /** @type {Parameters<typeof X.says>[1]} */ (c)));
    rec.leave = hit ? { rule: hit.id, text: `${hit.name}: ${hit.text}. In replay, leaving here lost less than waiting for the stop.` } : null;
    if (hit && hit.kind === "hold") /** @type {NonNullable<Shape["leave"]>} */ (rec.leave).text = `${hit.name}: ${hit.text}. In replay this kept more of the winners.`;
    if (rules.hold && rules.hold.id === "early-out" && minuteOf(now) >= exitMinFor(this._day) - 30) rec.leave = { rule: "early-out", text: `${rules.hold.name}: in replay this kept more than waiting for the square-off.` };
    // a trailing stop that has moved up (for a short, down) is proposed at its new price
    if (c.armed && rules.hold && (rules.hold.id === "trail-atr" || rules.hold.id === "trail-bars")) {
      const three = st.bars.slice(-3);
      const to = rules.hold.id === "trail-atr" ? rec.fill + sg * mfe * risk - sg * 2 * P.atr[i] : sg > 0 ? Math.min(...three.map((/** @type {BarsSinceRow} */ b) => b.l)) : Math.max(...three.map((b) => b.h));
      const cur = rec.view && rec.view.stop.trigger;
      if (num(to) && num(cur) && (to - cur) * sg > 0.2 * risk && (last - to) * sg > 0) rec.trailTo = roundTo(to, rec.tick || 0.05);
      // a price proposed earlier that no longer tightens (the stop was moved past it by hand), or that the market has passed, goes
      else if (num(rec.trailTo) && num(cur) && ((rec.trailTo - cur) * sg <= 0 || (last - rec.trailTo) * sg <= 0)) rec.trailTo = null;
    }
  }

  /**
   * The one proposal a shot under way has now, the most urgent first, or null.
   * @returns {AskResult | null}
   */
  _ask(/** @type {Shape} */ rec) {
    if (!rec.live || !rec.view) return null;
    const v = rec.view;
    /** @type {Partial<NonNullable<typeof rec.declined>>} */ const said = rec.declined || {};
    const quiet = (/** @type {string} */ k, /** @type {number} */ mins = 10) => said[k] && this.now() - said[k] < mins * 60000;
    const busy = [v.half, v.close].some((x) => x && !x.done);
    const base = { shotId: rec.id, symbol: rec.symbol, side: rec.side, simulated: v.simulated, nowR: this._nowR.has(rec.id) ? this._nowR.get(rec.id) : null, quantity: v.left, fill: rec.fill || null };
    if (busy || !(v.left > 0)) return null;
    if (v.stop.state === "missing") return { ...base, kind: "unprotected", urgent: true, title: `${rec.symbol} has no stop-loss`, text: `The stop-loss at ${T.px(rec.stop)} is not resting (${v.stop.error}). Close the position now, or place a stop yourself.`, yes: "Close it now", act: "close" };
    if (rec.reached && !quiet("target", 5)) return { ...base, kind: "target", title: `${rec.symbol} reached its target`, text: `The price is at or past ${T.px(rec.target)}. Close the ${v.left} left at the price on offer?`, yes: "Close at target", act: "close" };
    // a losing real position is asked about by the Exit Guard's popup (leaveFor), so one position never has two popups
    if (rec.leave && !quiet("leave") && (v.simulated || (this._nowR.get(rec.id) || 0) >= 0)) return { ...base, kind: "leave", title: `${rec.symbol}: leave this one?`, text: rec.leave.text, yes: "Close it now", act: "close" };
    if (rec.half && !quiet("half", 60)) return { ...base, kind: "half", title: `${rec.symbol} is 1R ahead`, text: `Book half (${Math.floor(v.left / 2)} of ${v.left}) and move the stop to your entry at ${T.px(roundTo(rec.fill, rec.tick || 0.05))}?${rec.rules && rec.rules.measured ? " In replay this kept the most for this set-up." : " Not measured for this set-up yet: offered on paper only."}`, yes: "Book half", act: "half" };
    if (rec.trailTo && !quiet("trail", 5)) return { ...base, kind: "trail", trigger: rec.trailTo, title: `${rec.symbol}: tighten the stop?`, text: `Move the stop from ${T.px(v.stop.trigger)} to ${T.px(rec.trailTo)}. In replay this way of trailing kept the most for this set-up.`, yes: "Move the stop", act: "trail" };
    return null;
  }

  /** For the Exit Guard (trading/exitguard-rules.js protect): a real, losing shot that a proved rule says to leave. */
  leaveFor(/** @type {string} */ key) {
    const symbol = String(key || "").split(":")[1];
    const rec = this.shots({ days: 1 }).find((/** @type {ReadR1} */ r) => r.live && !r.simulated && r.symbol === symbol && r.leave);
    return rec ? { rule: rec.leave.rule, text: rec.leave.text } : null;
  }

  /* ------------------------------------------------------------------------------------------- slippage */
  _slipPct() {
    return COSTS.slipPct();
  }
  /**
   * One fill against the price expected, kept for the board. 30 Dec 2026: the figure the costs use is no longer worked out here from the
   * shots alone; it is measured on every real order of the owner (server/realfeedback.js), which writes it into this record.
   */
  slip(/** @type {{ symbol: string, side: string, kind: string, expected: number, filled: number, qty?: number, paper?: boolean }} */ { symbol, side, kind, expected, filled, qty = 0, paper = false }) {
    const pct = S.slipOf({ side, expected, filled });
    if (pct === null || Math.abs(pct) > 5) return null;
    const cur = this.docs.read(SLIP, null) || { rows: [] };
    const now = this.now();
    const rows = [...(cur.rows || []), { at: now, min: minuteOf(now), symbol, side, kind, expected: r2(expected), filled: r2(filled), qty, pct, paper: Boolean(paper) }].slice(-600);
    const real = rows.filter((r) => !r.paper);
    this.docs.write(SLIP, { ...cur, rows, n: real.length, at: new Date(now).toISOString() });
    return pct;
  }
  /** A real stop order that filled (Zerodha's stream): expected at its trigger. */
  noteOrder(/** @type {Shape6} */ o) {
    if (!o || String(o.status).toUpperCase() !== "COMPLETE" || !/^SL/.test(String(o.order_type || "")) || !(Number(o.trigger_price) > 0)) return;
    if (this._noted === o.order_id) return; // Zerodha repeats the last message now and then
    /** @type {string} */ this._noted = o.order_id;
    this.slip({ symbol: String(o.tradingsymbol || ""), side: o.transaction_type === "BUY" ? "BUY" : "SELL", kind: "stop", expected: Number(o.trigger_price), filled: Number(o.average_price), qty: Number(o.filled_quantity) || 0 });
  }
  slippage() {
    const s = this.docs.read(SLIP, null);
    const rows = s && s.rows ? s.rows : [];
    const cut = (/** @type {ListRow[]} */ list) => ({ n: list.length, avgPct: list.length ? Math.round((list.reduce((a, r) => a + r.pct, 0) / list.length) * 1000) / 1000 : null });
    const by = (/** @type {ListRow[]} */ list, /** @type {(r: ListRow) => string} */ f) => {
      /** @type {Map<string, ListRow[]>} */ const m = new Map();
      for (const r of list) m.set(f(r), [...(m.get(f(r)) || []), r]);
      return [...m].map(([k, l]) => ({ key: k, ...cut(l) })).sort((a, b) => b.n - a.n);
    };
    const real = rows.filter((/** @type {ReadRow2} */ r) => !r.paper);
    const src = COSTS.slipSource();
    return { used: src.pct, measured: src.measured, from: src.measured ? src.text : (s && s.from) || src.text, real: { ...cut(real), entry: cut(real.filter((/** @type {ListRow} */ r) => r.kind === "entry")), stop: cut(real.filter((/** @type {ListRow} */ r) => r.kind === "stop")) }, paper: cut(rows.filter((/** @type {ReadRow2} */ r) => r.paper)), byStock: by(real, (r) => r.symbol).slice(0, 12), byTime: by(real, (r) => S.bucketOf(r.min)) };
  }

  /* ------------------------------------------------------------------------------------------- once a minute */
  /** Called by the trade core's own minute (tradecore.js onTick): ready shots are graded, a kind that fell short is demoted. */
  async minute() {
    const now = this.now();
    if (!this._busy) await this._after(this.settings(), now);
    const n = await this.settle();
    if (n) this._demote();
    if (minuteOf(now) === 16 * 60 + 5) {
      const from = istDate(now - KEEP_DAYS * 86400000);
      const old = (this.docs.items(SHOTS) || []).filter((r) => r.date < from).map((r) => r.id);
      if (old.length) this.docs.removeItems(SHOTS, old);
    }
    for (const r of this.shots({ days: 2 })) if (r.status === "open" && now > r.until + 60000) this._save({ ...r, status: "expired", endedAt: r.until, endWhy: "It was not taken in time." });
    this._changed();
  }

  async settle() {
    const now = this.now();
    const today = istDate(now);
    let n = 0;
    for (const r of this.shots({ days: 6 }).filter((/** @type {Shape} */ x) => !x.outcome)) {
      const end = squareOffAt(dayStart(r.date) + 6 * 3600000);
      const done = now >= end;
      const seen = /** @type {number} */ (this._lookAt.get(`s:${r.id}`) || 0);
      if (now - seen < (done && r.date === today ? 60000 : 180000)) continue;
      this._lookAt.set(`s:${r.id}`, now);
      let bars;
      try {
        bars = await withPriority("background", () => this.market.minuteBarsBetween(r.symbol, r.at - 60000, Math.min(now, end)));
      } catch (_) {
        if (r.date < istDate(now - 5 * 86400000)) this._save({ ...r, outcome: { how: "unknown", r: null, at: now } });
        continue;
      }
      const o = T.settle({ ...r, entry: r.touch || r.entry, riskPerShare: Math.abs((r.touch || r.entry) - r.stop) }, /** @type {Parameters<typeof T.settle>[1]} */ (bars), { done, cost: costOf });
      if (!o) continue;
      this._save({ ...this._get(r.id), outcome: o });
      n += 1;
    }
    return n;
  }

  /** A kind of shot whose live record fell below its measured range is no longer called ready, and the owner is told. */
  _demote() {
    const t = this.table();
    if (!t) return;
    // 2 Jan 2027: every live shot kept. They were counted from the table's own date, and the nightly bench dates it anew: fifteen shots of a
    // kind could never come together, so nothing was ever stood down, and what was came back the next day
    const live = this.shots({ days: KEEP_DAYS }).filter((/** @type {Shape} */ r) => r.outcome && num(r.outcome.r)).map((/** @type {Shape} */ r) => ({ setup: r.setup, side: r.side, backdrop: r.backdrop, R: r.outcome.r, how: r.outcome.how }));
    const found = O.demote({ cells: t.cells }, live);
    const doc = this._doc();
    /** @type {Partial<NonNullable<typeof doc.demoted>>} */ const was = doc.demoted || {};
    if (Object.keys(found).join() === Object.keys(was).join()) return;
    this.docs.write(DOC, { ...doc, demoted: found });
    for (const [k, d] of Object.entries(found)) {
      if (was[k]) continue;
      const [side, setup] = k.split("|");
      this._tell({ id: `sniper-demoted:${k}:${this._day}`, kind: "notice", level: "warn", title: `The ${side} ${SU.NAMES[setup] || setup} shot was stood down`, text: d.why, phone: false });
    }
  }

  /* ------------------------------------------------------------------------------------------- what the pages read */
  _shotView(/** @type {Shape} */ r) {
    const { checks, odds, view, declined, ...rest } = r;
    return { ...rest, nowR: this._nowR.has(r.id) && r.live ? this._nowR.get(r.id) : null, odds: odds ? { p: odds.p, enough: odds.enough, words: odds.words } : null, orders: view || null };
  }

  asks() {
    const now = this.now();
    const mode = this.chat.mode();
    /** @type {OutRow[]} */ const out = [];
    for (const r of this.shots({ days: 1 })) {
      if (r.date !== istDate(now)) continue;
      const a = this._ask(r);
      if (a) out.push({ id: `${r.id}:${a.kind}`, ...a });
      if (r.status !== "open" || now >= r.until || (r.practice && mode === "live")) continue;
      out.push({ id: `${r.id}:ready`, kind: "ready", shotId: r.id, symbol: r.symbol, side: r.side, mode, simulated: mode !== "live", practice: r.practice, until: r.until, at: r.at, setup: r.setupName, proof: r.proof, why: r.why, grade: r.grade, order: { quantity: r.qty, price: r.entry, stop: r.stop, target: r.target, touch: r.touch, riskRs: r.riskRs, gainRs: r.gainRs, charges: r.charges, margin: r.margin, rr: r.rr }, odds: r.odds, checks: r.checks, cancels: r.cancels, second: r.second || "" });
    }
    return out.sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)));
  }

  record() {
    const all = this.shots({ days: 90 });
    const sum = (/** @type {Shape[]} */ list) => {
      const s = list.filter((r) => r.outcome && num(r.outcome.r));
      return { ready: list.length, graded: s.length, hits: s.filter((r) => r.outcome.how === "target").length, avgR: s.length ? r2(s.reduce((a, r) => a + r.outcome.r, 0) / s.length) : null, totalR: s.length ? r2(s.reduce((a, r) => a + r.outcome.r, 0)) : null };
    };
    const real = all.filter((/** @type {Shape} */ r) => !r.practice);
    return { all: sum(real), taken: sum(real.filter((/** @type {Shape} */ r) => r.status === "taken")), left: sum(real.filter((/** @type {Shape} */ r) => r.status !== "taken")), practice: sum(all.filter((/** @type {Shape} */ r) => r.practice)) };
  }

  view() {
    const cfg = this.settings();
    const now = this.now();
    const today = istDate(now);
    const list = this.watched(cfg);
    const table = this.table();
    const fams = table && table.families ? [...table.families.values()] : [];
    const shots = this.shots({ days: 1 }).filter((/** @type {Shape} */ r) => r.date === today);
    const min = minuteOf(now);
    const open = this.isTradingDay(today) && min >= 555 && min < sessionFor(today).closeMin;
    /** @type {string[]} */ let suggested = [];
    try {
      suggested = (this.suggestOf ? this.suggestOf() : []).filter((s) => !list.includes(s)).slice(0, 10);
    } catch (_) {
      suggested = [];
    }
    return {
      at: new Date(now).toISOString(),
      settings: cfg,
      range: S.RANGE,
      max: S.MAX_STOCKS,
      mode: this.chat.mode(),
      open,
      note: !cfg.enabled ? "The sniper is switched off." : !list.length ? "Pin the stocks you want watched, or choose a group." : !open ? "The market is closed. The watch starts at 9:15 AM on a trading day." : this.scanner.state && this.scanner.state !== "live" ? "The live scanner is still filling; states follow as prices arrive." : "",
      rows: list.map((s) => this.rowsNow.get(s) || { symbol: s, state: "idle", side: null, missing: open ? "Waiting for the first reading." : "", checks: [], followed: true }),
      asks: this.asks(),
      suggested,
      today: { taken: shots.filter((/** @type {Shape} */ r) => r.status === "taken").length, max: cfg.maxShots, ready: shots.filter((/** @type {Shape} */ r) => !r.practice).length, practice: shots.filter((/** @type {Shape} */ r) => r.practice).length, shots: shots.map((/** @type {Shape} */ r) => this._shotView(r)).reverse() },
      measured: this._measured ? { ...this._measured, kinds: fams.length, proven: fams.filter((f) => f.pass).length } : null,
      demoted: this._doc().demoted || {},
      record: this.record(),
      slippage: this.slippage(),
    };
  }

  /** Tells the pages only when something they show has changed. A price on its own is not such a thing: they have it live. */
  _changed(/** @type {boolean} */ force = false) {
    const print = JSON.stringify([[...this.rowsNow.values()].map((r) => [r.symbol, r.side, r.state, r.setup, r.grade, r.checks.map((/** @type {RowCheck} */ c) => (c.ok ? 1 : 0)).join("")]), this.shots({ days: 1 }).map((/** @type {Shape} */ r) => [r.id, r.status, r.live, r.half, r.reached, r.leave && r.leave.rule, r.trailTo, r.view && [r.view.entry.status, r.view.stop.state, r.view.left]])]);
    if (!force && print === this._print) return;
    this._print = print;
    this.publish();
  }

  status() {
    const cfg = this.settings();
    return { on: cfg.enabled, watching: this.watched(cfg).length, reading: Boolean(this._reading), shots: this.shots({ days: 1 }).length, measured: this._measured, lastError: this._lastError };
  }
}

module.exports = { Sniper, SHOTS, DOC };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./chattrade/engine").ChatTrade>} ChatTrade */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./scanner").Scanner>} Scanner */
/** @typedef {InstanceType<typeof import("./tradecore").TradeCore>} TradeCore */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {import("./chattrade/shots").ViewOut} ViewOut */
/** @typedef {import("./types/records").Stored} ReadOut */
/** @typedef {import("./types/records").Stored} ReadR1 */
/** @typedef {import("./types/records").Stored} ReadRow2 */
/** @typedef {import("./live").PublishOut} PublishOut */
/** @typedef {import("./market/service").QuotesQuotesSBIN} QuotesQuotesSBIN */
/** @typedef {import("./market/shotodds").OddsOut} OddsOut */
/** @typedef {import("./market/since").BarsSinceRow} BarsSinceRow */
/** @typedef {import("./market/sniper").CleanOut} CleanOut */
/** @typedef {import("./market/sniper").PlanAtOut} PlanAtOut */
/** @typedef {import("./market/sniper").PriceOfOut} PriceOfOut */
/** @typedef {import("./market/tradecore").ChooseCoreRow} ChooseCoreRow */
/** @typedef {import("./trading/service").ShieldFitOut} ShieldFitOut */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {NonNullable<ReturnType<Sniper["_trigger"]>>} TriggerOut */
/** @typedef {{ core: TradeCore, scanner: Scanner, chat: ChatTrade, trading: TradingService, market: MarketService, docs: FileDocs, group?: ((id: string) => { symbols?: string[] } | null | undefined) | null, suggest?: (() => string[]) | null, tell?: (a: Shape5) => unknown, publish?: () => unknown, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean }} ConstructorArgs */
/** @typedef {{ declined?: Record<string, number>, trailTo?: number | null, leave?: { rule: string, text: string } | null, second?: string, id: string, date: string, at: number, until: number, symbol: string, side: string, setup: string, setupName: string, proof: string, why: string, grade: string | null, backdrop: string, bucket: string, band: string, practice: boolean, status: string, entry: number, planEntry: number, stop: number, target: number, riskPerShare: number, rr: number, tick: number, holdMin: number | null, touch: number, qty: number, riskRs: number, gainRs: number, charges: number | null, margin: number | null, odds: Odds, checks: { id: string, name: string, text: string }[], market: number | null, level: number | null, right: boolean, cancels: string, takenAt?: number, endedAt?: number, endWhy?: string, cardId?: string, simulated?: boolean, live?: boolean, view?: View, fill: number, fillAt?: number, rules?: { measured: boolean, early: unknown[], hold: string }, half?: boolean, reached?: boolean, barAt?: number, closeTouch?: number, stopped?: boolean, overAt?: number, real?: { exit: number, net: number, r: number }, outcome: Outcome }} Shape */
/** @typedef {{ known: boolean, enough: boolean, clears: boolean, p: number | null, lo: number | null, hi: number | null, n: number, hits?: number, days: number, independent?: number, avgR: number | null, breakEven: number | null, family?: Family, words: string, range?: string, why: string }} Odds */
/** @typedef {{ key: string, n: number, days: number, avgR: number, t: number, tried: number, pass: boolean }} Family */
/** @typedef {{ cardId: string, simulated: boolean, symbol: string, side: string, sentAt: string, entry: Entry, stop: Stop, half: Entry | null, close: Entry | null, left: number }} View */
/** @typedef {{ quantity: number, price: number, status: string, filled: number, average: number, error: string, withdrawn?: boolean, orderId?: string, done?: string, stopTo?: number }} Entry */
/** @typedef {{ orderId: string, trigger: number, state: string, status: string, error: string, average: number, filled: number }} Stop */
/** @typedef {{ how: string, price: number, r: number, grossR: number, costR: number, mfeR: number, maeR: number, at: number }} Outcome */
/** @typedef {{ id: string, name: string, side: string, entry: number, stop: number, target: number, quality: number, again?: boolean }} Shape2 */
/** @typedef {{ last: number, dayOpen: number, vwap: number, tickAge: number, chgPct: number, orh: number, orl: number, pdh: number, pdl: number, dayHigh: number, dayLow: number, pivots: Record<string, never>, setups: Shape2[] }} Shape3 */
/** @typedef {NonNullable<ReturnType<Sniper["_ground"]>>} GroundOut */
/** @typedef {{ symbol: string, grade: string, side: string, plan: Plan, setup: { id: string, name: string, why: string, what?: string, proof?: string }, size: { qty: number, riskRs: number, charges: number }, gate: { allowed: boolean, reasons: { level: string, text: string }[] }, event: { level: string, text: string } | null, margin: { required?: number } | null, ai?: { text?: string } | null }} Card2 */
/** @typedef {{ side: string, entry: number, stop: number, target: number, riskPerShare: number, rr: number, tickSize: number, source: string, holdMin: number | null }} Plan */
/** @typedef {{ symbol: string, side: string, row: { ready: boolean, f: Shape3 }, fired: Shape2[], card: Card2 | null, quote: QuotesQuotesSBIN | null, ground: GroundOut, cfg: CleanOut, now: number, taken: Shape[] }} FactsArgs */
/** @typedef {{ symbol: string, side: string, lean: boolean, key: string, setup: { id: string, name: string, why?: string, what?: string, proof?: string } | null, triggered: boolean, again: string | null, grade: string | null, plan: Plan | null, atPlan: PlanAtOut | null, at: PriceOfOut | null, last: number, chgPct: number, qty: number, sizeWhy: string, riskRs: number, spreadR: number | null, depth: number | null, marketPct: number | null, sectorPct: number | null | undefined, sector: string, levels: { name: string, price: number }[], event: { level: string, text: string } | null, min: number, minsLeft: number, shield: ShieldFitOut | null, odds: OddsOut | null, shot: Shot | null, quoteAgeSec: number, taken: number, stoppedOut: boolean, open: boolean, trigger: TriggerOut | null, card: Card2 | null, checks?: Check[] }} Shape4 */
/** @typedef {{ setup: string, side: string, backdrop: string, bucket: string, band: string, rr: number, costR: number | null }} Shot */
/** @typedef {{ id: string, name: string, ok?: boolean, text: string, kind: string, hard?: boolean }} Check */
/** @typedef {{ memory: Memory, state: string, missing: string, became: string | null }} St */
/** @typedef {{ state: string, since: number, okN: number, badN: number, until: number, key: string, quietKey: string, quietUntil: number }} Memory */
/** @typedef {{ id: string, kind: string, level: string, symbol?: string, paper?: boolean, phone?: boolean, title: string, text: string }} Shape5 */
/** @typedef {{ quantity: number, price: number, stop: number, mode: string }} Shown */
/** @typedef {{ order_id: string, parent_order_id?: null, status: string, status_message?: string, variety?: string, exchange?: string, tradingsymbol: string, instrument_token?: number, transaction_type: string, order_type?: string, product?: string, validity?: string, quantity: number, pending_quantity?: number, filled_quantity?: number, cancelled_quantity?: number, price?: number, trigger_price?: number, average_price?: number, tag?: string, order_timestamp?: string, placed_by?: string, market_protection?: string }} Shape6 */
/** @typedef {{ at: number, min: number, symbol: string, side: string, kind: string, expected: number, filled: number, qty: number, pct: number, paper: boolean }} ListRow */
/** @typedef {NonNullable<NonNullable<ReturnType<Sniper["_row"]>>["checks"]>[number]} RowCheck */
/** @typedef {NonNullable<ReturnType<Sniper["_row"]>>} RowOut */
/** @typedef {{ ok: boolean, qty: number, text: string, standing: boolean }} Res */
/** @typedef {{ id: string, kind: string, shotId: string, symbol: string, side: string, mode?: string, simulated: boolean, practice?: boolean, until?: number, at?: number, setup?: string, proof?: string, why?: string, grade?: string, order?: Order, odds?: Odds, checks?: { id: string, name: string, text: string }[], cancels?: string, second?: string, nowR?: number | null, quantity?: number, fill?: number | null, title?: string, text?: string, yes?: string, act?: string, urgent?: boolean }} OutRow */
/** @typedef {{ quantity: number, price: number, stop: number, target: number, touch: number, riskRs: number, gainRs: number, charges: number, margin: null, rr: number }} Order */
/** @typedef {{ shotId: string, symbol: string, side: string, simulated: boolean, nowR: number | null | undefined, quantity: number, fill: number | null, kind: string, title: string, text: string, yes: string, act: string, urgent?: boolean, trigger?: number }} AskResult */
/** @typedef {Shape4 & { plan: Plan, at: PriceOfOut }} Fit a side with a plan and a price */
/** @typedef {Shape4 & { plan: Plan, atPlan: PlanAtOut, at: PriceOfOut, setup: NonNullable<Shape4["setup"]>, odds: NonNullable<Shape4["odds"]>, shot: Shot, card: Card2 }} Ready a side whose checks all hold */
