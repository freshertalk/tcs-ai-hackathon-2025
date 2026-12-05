"use strict";
// The Exit Guard (5 Dec 2026) — docs/architecture/25-exit-guard.md.
//
// WHAT IT IS FOR: "Exit timing, day by day" shows the same loss again and again: a position reaches a good profit, the price
// turns, and the profit is booked late, small, or as a loss. The guard watches every open cash position on every live
// reading; when a position in profit has run far enough and the price turns back with evidence, it PROPOSES closing that one
// position at the best price available. The owner sees a live popup with every figure and presses Approve or Not now.
//
// WHAT IT MAY DO, AND ONLY THIS:
//   · nothing at all while the trading switch is OFF, Zerodha is not connected, or the market is closed
//   · raise a proposal (words on a screen: no order)
//   · on the owner's Approve — and only then — close THAT ONE position with ONE limit order, through TradingService
//     (the switch, the audit, the per-order rules and Zerodha's own checks all apply; this file has no way to the broker)
//   · follow that order for a few seconds inside the band the popup stated, never past the break-even-after-charges floor
//   · give up loudly: cancel what is left (or put a re-used stop-loss back as it was) and say so
// It never opens a position, never places a market order, never acts on two positions at once, never uses an AI model.
//
// The rules themselves (when it speaks, at what price) are pure arithmetic in exitguard-rules.js; this file is the plumbing:
// the readings in, the proposals, the approval, the order's life, the record.

const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const { LIVE } = require("./service");
const R = require("./exitguard-rules");
const { nseOpen } = require("../alert-watch");
const { squareOffAt } = require("../market/session");

const NAME = "exit_guard"; // the record: one item per proposal (docs.js COLLECTIONS)
const SETTINGS = "trading/exitguard.json";
const KEEP = 600; // proposals kept in the record
const STALE_MS = 3000; // a live price older than this is read again before an approval is priced
const DEAD_MS = 10000; // …and older than this cannot price an order at all
const FIRST_MS = 700; // the first look at a placed order
const STEP_MS = 1500; // between two looks at a waiting order
const MAX_STEPS = 4; // how many times a waiting order may be moved
const MAX_FOLLOW_MS = 12000; // a waiting order is given up after this, whatever else
const SHOW_MS = 45000; // a finished proposal stays on the popup this long (the result is read there)
const SCORE_AFTER_MS = 16 * 60000;
const TICK_MS = 500;
const REF_RE = /^[A-Za-z0-9_-]{8,64}$/;
const SQUARE_OFF_MIN = 2; // minutes before the broker's own square-off: too late for the guard
const num = (x) => typeof x === "number" && Number.isFinite(x);
const r2 = (x) => (num(x) ? Math.round(x * 100) / 100 : null);
const rs = R.rs;
const ENDED = new Set(["filled", "part", "unfilled", "rejected", "failed", "unknown", "dismissed", "expired", "withdrawn"]);
const WORD = { live: "waiting for your answer", placing: "being sent", working: "at Zerodha", filled: "filled", part: "partly filled", unfilled: "not filled", rejected: "rejected by Zerodha", failed: "not sent", unknown: "not confirmed", dismissed: "set aside", expired: "expired", withdrawn: "withdrawn" };

class ExitGuardError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class ExitGuard extends EventEmitter {
  /**
   * @param trading  the TradingService of the owner's account: status, positions and orders are read; an order is sent only
   *                 inside approve() and the follow-up of that same order
   * @param flight   the flight deck: its looks at each open position are this guard's readings (flight.on("pos"))
   * @param market   the market service: the order book's depth and order flow (reads only)
   * @param docs     the record store
   * @param publish  () => tell the open pages that something changed (the live channel's "exitguard" topic)
   */
  constructor({ trading, flight = null, market = null, docs, publish = null, now = () => Date.now(), log = console }) {
    super();
    Object.assign(this, { trading, flight, market, docs, publish, now, log });
    this.watch = new Map(); // position key → { pos, mem, quote, last }
    this.proposals = new Map(); // id → proposal (live, working, or finished a short while ago)
    this._busy = new Set(); // position keys with an approval in flight
    this._settings = null;
    this._timer = null;
    this._ticking = null;
    this._seq = 0;
    this._errAt = 0;
  }

  /* ------------------------------------------------------------------------------ settings */
  settings() {
    if (!this._settings) {
      let saved = null;
      try {
        saved = this.docs.read(SETTINGS, null);
      } catch (_) {
        saved = null;
      }
      this._settings = R.cleanSettings((saved && saved.settings) || {}, R.DEFAULTS);
    }
    return { ...this._settings };
  }

  setSettings(patch = {}, by = "") {
    const before = this.settings();
    this._settings = R.cleanSettings(patch || {}, before);
    this.docs.write(SETTINGS, { settings: this._settings, changedAt: new Date(this.now()).toISOString(), changedBy: by });
    this._note(by, "exit guard: settings", patch, { ok: true, ...this._settings });
    // switched off: what is waiting for an answer is withdrawn (an order already at Zerodha is still followed to its end)
    if (!this._settings.enabled) for (const p of this.proposals.values()) if (p.state === "live" && !this._busy.has(p.key)) this._end(p, "withdrawn", { why: "The Exit Guard was switched off." });
    this._changed();
    return this.settings();
  }

  /* ------------------------------------------------------------------------------ small helpers */
  _note(by, action, input, result) {
    try {
      if (typeof this.trading.note === "function") this.trading.note(by || "exit guard", action, input, result);
    } catch (_) {
      /* the audit log's own failure is logged there */
    }
  }

  _changed() {
    try {
      if (typeof this.publish === "function") this.publish();
    } catch (_) {
      /* a page that could not be told reads it on its next poll */
    }
  }

  _status() {
    try {
      return this.trading.status();
    } catch (_) {
      return { enabled: false, connected: false };
    }
  }

  /** May the guard speak at all just now? @returns "" or the reason it may not */
  _closed(now, product = "MIS") {
    const st = this._status();
    if (!this.settings().enabled) return "The Exit Guard is switched off.";
    if (!st.enabled) return "Trading is switched OFF: the Exit Guard only works while it is ON.";
    if (!st.connected) return "Zerodha is not connected.";
    if (!nseOpen(now)) return "The market is closed.";
    if (product === "MIS" && squareOffAt(now, { cas: true }) - now < SQUARE_OFF_MIN * 60000) return "The broker's own square-off is under two minutes away.";
    return "";
  }

  _slot(key) {
    return this.flight && this.flight.slots ? this.flight.slots.get(key) || null : null;
  }

  _flow(slot) {
    try {
      const f = slot && slot.token && this.market && this.market.flow ? this.market.flow.snapshot(slot.token) : null;
      return f && f.available ? { pressure: f.pressure, deltaRatio60Pct: f.deltaRatio60Pct } : null;
    } catch (_) {
      return null;
    }
  }

  _depth(slot) {
    try {
      const t = slot && slot.token && this.market && this.market.ticker ? this.market.ticker.get(slot.token) : null;
      return t && t.depth ? t.depth : null;
    } catch (_) {
      return null;
    }
  }

  _liveFor(key) {
    for (const p of this.proposals.values()) if (p.key === key && !ENDED.has(p.state)) return p;
    return null;
  }

  static eligible(v) {
    if (!v || !(v.exchange === "NSE" || v.exchange === "BSE")) return false;
    if (v.product === "MIS") return v.side === "long" || v.side === "short";
    return v.product === "CNC" && v.side === "long"; // a CNC "short" is a sale of holdings, not a position to buy back
  }

  /* ------------------------------------------------------------------------------ the readings in */
  /** One look of the flight deck at one position (at most four a second). Never throws: a reading is never worth a crash. */
  onLook(view) {
    try {
      this._onLook(view);
    } catch (err) {
      const now = this.now();
      if (now - this._errAt > 60000) {
        this._errAt = now;
        this.log.error("[exit guard] a reading could not be judged:", err && err.message ? err.message : err);
      }
    }
  }

  _onLook(view) {
    const a = view && view.advice;
    if (!a || !a.metrics || !ExitGuard.eligible(view)) return;
    const now = this.now();
    const m = a.metrics;
    const pos = { key: view.key, symbol: view.symbol, exchange: view.exchange, product: view.product, side: view.side, qty: Math.abs(view.qty), avg: view.avg, entryAt: view.entryAt };
    let w = this.watch.get(pos.key);
    if (!w || w.pos.side !== pos.side || w.pos.entryAt !== pos.entryAt) {
      w = { pos, mem: null, quote: null, last: null };
      this.watch.set(pos.key, w);
    } else if (w.pos.qty !== pos.qty || Math.abs(w.pos.avg - pos.avg) > 0.005) {
      // the position was added to or part-closed: what was proposed no longer describes it
      const p = this._liveFor(pos.key);
      if (p && p.state === "live") this._end(p, "withdrawn", { why: `The position changed (${p.qty} at ${rs(p.avg)} → ${pos.qty} at ${rs(pos.avg)}).` });
      if (w.mem) Object.assign(w.mem, { holdN: 0, holdSince: 0 });
    }
    w.pos = pos;
    w.quote = { last: m.last, bid: num(m.bid) ? m.bid : null, ask: num(m.ask) ? m.ask : null, at: now };
    const slot = this._slot(pos.key);
    const st = this.settings();
    const d = R.detect(pos, { now, last: m.last, bid: w.quote.bid, ask: w.quote.ask, bars: slot && slot.ctx ? slot.ctx.bars : [], unit: m.unit, rsi: m.rsi1, flow: this._flow(slot), coach: { state: a.state, word: a.word, pressure: a.pressure }, peak: m.peak }, w.mem, st);
    w.mem = d.memory;
    w.last = { at: now, armed: d.armed, best: d.best, bestAt: d.bestAt, run: d.run, pull: d.pull, need: d.need, R: d.R, spike: d.spike, score: d.score, wanted: d.wanted, givebackPct: d.givebackPct, blocked: d.blocked, net: d.exit ? d.exit.net : null, held: d.held };
    const p = this._liveFor(pos.key);
    if (p) {
      // (an approval in flight owns the proposal: no reading may withdraw or re-price it under the order being sent)
      if (p.state === "live" && !this._busy.has(pos.key)) this._refresh(p, w, d, now, slot);
      return;
    }
    if (!d.fire || this._busy.has(pos.key) || this._closed(now, pos.product)) return;
    this._propose(w, d, now, slot);
  }

  /** The positions on the board changed: a position that is gone has nothing left to propose. */
  onBoard() {
    if (!this.flight || !this.flight.slots) return;
    for (const key of [...this.watch.keys()]) {
      if (this.flight.slots.has(key)) continue;
      this.watch.delete(key);
      const p = this._liveFor(key);
      if (p && p.state === "live" && !this._busy.has(key)) this._end(p, "withdrawn", { why: "The position is closed." });
    }
  }

  /* ------------------------------------------------------------------------------ a proposal */
  _priced(pos, quote, o, slot) {
    const px = R.priceFor(pos, quote, { floor: o.floor, band: o.band, anchor: o.anchor, depth: o.depth === undefined ? this._depth(slot) : o.depth });
    if (!px.ok) return px;
    // the bid far under the last trade (or the offer far over it): a wide or broken book is no place for an automatic price
    const s = pos.side === "long" ? 1 : -1;
    if (num(quote.last) && s * (quote.last - px.touch) > Math.max(3 * o.band, quote.last * 0.002)) return { ok: false, reason: "wide", touch: px.touch };
    return { ...px, money: R.money(pos, px.limit) };
  }

  _propose(w, d, now, slot) {
    const pos = w.pos;
    const st = this.settings();
    const floor = R.floorOf(pos);
    const band = R.bandOf(d.R, w.quote.last);
    const drift = R.driftOf(band, w.quote.last);
    const px = this._priced(pos, w.quote, { floor, band }, slot);
    if (!px.ok || px.money.net <= 0 || px.money.net < st.minProfit) return null;
    const best = R.money(pos, d.best);
    this._seq += 1;
    const p = {
      id: `xg${now.toString(36)}${crypto.randomBytes(3).toString("hex")}`,
      key: pos.key,
      symbol: pos.symbol,
      exchange: pos.exchange,
      product: pos.product,
      side: pos.side,
      action: pos.side === "long" ? "SELL" : "BUY",
      qty: pos.qty,
      avg: pos.avg,
      entryAt: pos.entryAt,
      state: "live",
      createdAt: now,
      expiresAt: now + st.approveSecs * 1000,
      endAt: null,
      mode: d.mode,
      sensitivity: st.sensitivity,
      trigger: { best: d.best, bestAt: d.bestAt, bestClock: d.bestAt ? R.clock(d.bestAt) : "", run: d.run, pull: d.pull, need: d.need, R: d.R, spike: d.spike, givebackPct: d.givebackPct, score: d.score, wanted: d.wanted, checks: d.checks.map((c) => c.key), last: w.quote.last },
      reasons: d.reasons,
      price: { limit: px.limit, touch: px.touch, worst: px.worst, floor, band, drift, last: w.quote.last, bid: w.quote.bid, ask: w.quote.ask, swept: px.swept, at: now, first: px.limit },
      money: { ...px.money, bestNet: best.net, givenBack: r2(best.net - px.money.net) },
      plan: null,
      approval: null,
      order: null,
      result: null,
      outcome: null,
      why: "",
      alert: "",
      events: [{ at: now, kind: "proposed", text: `Proposed: ${pos.side === "long" ? "sell" : "buy back"} ${pos.qty} ${pos.symbol} at ${rs(px.limit)} (limit), net about ${rs(px.money.net)}.` }],
    };
    this.proposals.set(p.id, p);
    this._note("exit guard", "exit guard: proposed", { id: p.id, symbol: p.symbol, side: p.side, quantity: p.qty, limit: p.price.limit, floor, band }, { ok: true, net: p.money.net, mode: p.mode, reasons: p.reasons.slice(0, 3) });
    this.log.log(`[exit guard] ${p.symbol} ${p.side} ${p.qty}: proposed ${p.action} at ${p.price.limit} (best ${d.best}, pullback ${d.pull})`);
    this._save(p);
    this._changed();
    this._ensureTimer();
    this.emit("proposal", this._view(p));
    // what is already waiting at Zerodha for this position (a stop-loss, say): read once, shown on the popup
    this._plan(p).catch(() => {});
    return p;
  }

  async _plan(p) {
    try {
      p.plan = R.planFor(p, await this.trading.orders(), (s) => LIVE.has(s));
    } catch (_) {
      p.plan = { reuse: null, blocked: null, notes: [], unread: true };
    }
    this._changed();
    return p.plan;
  }

  /** A live proposal on a new reading: the price and the money follow the market; a turn that failed is withdrawn. */
  _refresh(p, w, d, now, slot) {
    const s = p.side === "long" ? 1 : -1;
    if (s * (d.best - p.trigger.best) >= R.TICK - 1e-9) {
      const mem = w.mem;
      if (mem) Object.assign(mem, { mutedUntil: 0, holdN: 0, holdSince: 0 });
      return this._end(p, "withdrawn", { why: `The price went on to a new ${p.side === "long" ? "high" : "low"} (${rs(d.best)}): the turn did not hold, so there is nothing to do yet.` });
    }
    const why = this._closed(now, p.product);
    if (why) return this._end(p, "withdrawn", { why });
    const px = this._priced(p, w.quote, { floor: p.price.floor, band: p.price.band }, slot);
    if (!px.ok) {
      if (px.reason === "below_floor") return this._end(p, "withdrawn", { why: "Closing now would no longer leave a profit after charges: the Exit Guard stands down." });
      p.price.stale = true; // no bid/offer on this reading: the last price stays, an approval reads a fresh one
      return null;
    }
    if (px.money.net <= 0) return this._end(p, "withdrawn", { why: "Closing now would no longer leave a profit after charges: the Exit Guard stands down." });
    Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, last: w.quote.last, bid: w.quote.bid, ask: w.quote.ask, swept: px.swept, at: now, stale: false });
    p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
    Object.assign(p.trigger, { pull: d.pull, givebackPct: d.givebackPct, last: w.quote.last });
    return p;
  }

  _end(p, state, extra = {}) {
    if (ENDED.has(p.state)) return p;
    const now = this.now();
    Object.assign(p, extra, { state, endAt: now });
    p.events.push({ at: now, kind: state, text: extra.why || extra.alert || `The proposal is ${WORD[state]}.` });
    const w = this.watch.get(p.key);
    if (w && w.mem) {
      const st = this.settings();
      // how long this position stays quiet afterwards (a new best ends the silence at once: rules.detect)
      const quiet = state === "dismissed" ? st.snoozeMins * 60000 : state === "expired" ? 60000 : state === "withdrawn" ? 0 : 15000;
      Object.assign(w.mem, { mutedUntil: quiet ? now + quiet : 0, mutedBest: w.mem.best, holdN: 0, holdSince: 0 });
    }
    this._note((p.approval && p.approval.by) || "exit guard", `exit guard: ${state}`, { id: p.id, symbol: p.symbol }, { ok: !["failed", "rejected", "unknown"].includes(state), why: p.why || "", filled: p.order ? p.order.filled : 0, average: p.order ? p.order.average : null });
    this.log.log(`[exit guard] ${p.symbol}: ${state}${p.why ? ` — ${p.why}` : ""}`);
    this._save(p);
    this._changed();
    this.emit("ended", this._view(p));
    return p;
  }

  /* ------------------------------------------------------------------------------ the owner's answer */
  /** "Not now": this position is left alone for the snooze time, or until it makes a new best and turns again. */
  dismiss(id, by = "") {
    const p = this.proposals.get(String(id || ""));
    if (!p) throw new ExitGuardError("That exit proposal is no longer there.", "gone", 404);
    if (p.state !== "live") return this._view(p);
    p.approval = { by, at: this.now(), answer: "not-now" };
    this._end(p, "dismissed", { why: `You chose Not now. ${p.symbol} is left alone for ${this.settings().snoozeMins} minutes, or until it makes a new ${p.side === "long" ? "high" : "low"} and turns again.` });
    return this._view(p);
  }

  /**
   * "Approve": the ONLY place an order is created. The position, the waiting orders and the price are all read again.
   * @param input { clientRef, seen? }  seen: the limit price the popup was showing when the button was pressed
   * @returns the proposal's view; `repriced: true` when the price had moved too far and the owner is asked again
   */
  async approve(id, input = {}, by = "") {
    const p = this.proposals.get(String(id || ""));
    if (!p) throw new ExitGuardError("That exit proposal is no longer there. Nothing was sent.", "gone", 404);
    const ref = String((input && input.clientRef) || "");
    if (!REF_RE.test(ref)) throw new ExitGuardError("Missing request reference. Reload the page and try again.", "invalid", 400);
    if (p.approval && p.approval.ref === ref) return this._view(p); // the same press, sent twice
    if (p.state !== "live") throw new ExitGuardError(`This proposal is ${WORD[p.state] || p.state}. Nothing more was sent.`, "not_live", 409);
    const now = this.now();
    if (now > p.expiresAt) {
      this._end(p, "expired", { why: "The proposal expired before it was answered." });
      throw new ExitGuardError("This proposal has expired. Nothing was sent.", "expired", 410);
    }
    if (this._busy.has(p.key)) throw new ExitGuardError("This exit is already being handled.", "busy", 409);
    this._busy.add(p.key);
    try {
      return await this._approve(p, input, ref, by);
    } finally {
      this._busy.delete(p.key);
    }
  }

  async _fresh(p) {
    const now = this.now();
    const w = this.watch.get(p.key);
    let q = w && w.quote ? w.quote : null;
    if (!q || now - q.at > STALE_MS || !num(p.side === "long" ? q.bid : q.ask)) {
      try {
        const got = this.market ? (await this.market.quotes([p.symbol])).quotes[p.symbol] : null;
        if (got && num(got.last) && num(p.side === "long" ? got.bid : got.ask)) q = { last: got.last, bid: got.bid, ask: got.ask, at: this.now() };
      } catch (_) {
        /* the streamed reading stands, if it is not too old */
      }
    }
    return q && this.now() - q.at <= DEAD_MS ? q : null;
  }

  async _approve(p, input, ref, by) {
    const s = p.side === "long" ? 1 : -1;
    const refuse = (message, code, status = 409, end = null) => {
      if (end) this._end(p, end, { why: message });
      else p.events.push({ at: this.now(), kind: "refused", text: message });
      this._note(by, "exit guard: approval refused", { id: p.id, symbol: p.symbol }, { ok: false, error: message });
      this._changed();
      return new ExitGuardError(message, code, status);
    };
    const st = this._status();
    if (!st.enabled) throw refuse("Trading is switched OFF. Turn the trading switch on first. Nothing was sent.", "trading_off", 423);
    const closed = this._closed(this.now(), p.product);
    if (closed) throw refuse(`${closed} Nothing was sent.`, "closed", 409);

    /* ---- the position as Zerodha has it now */
    const { net } = await this.trading.positions();
    const row = (net || []).find((x) => x.exchange === p.exchange && x.symbol === p.symbol && x.product === p.product && x.quantity !== 0);
    if (!row) throw refuse("There is no open position in this stock any more. Nothing was sent.", "no_position", 409, "withdrawn");
    if ((row.quantity > 0 ? "long" : "short") !== p.side || Math.abs(row.quantity) !== p.qty) throw refuse(`The position has changed (it is now ${row.quantity}). Nothing was sent: a fresh proposal follows if the turn still holds.`, "position_changed", 409, "withdrawn");
    const pos = { key: p.key, symbol: p.symbol, exchange: p.exchange, product: p.product, side: p.side, qty: Math.abs(row.quantity), avg: num(row.average) && row.average > 0 ? row.average : p.avg, entryAt: p.entryAt, overnight: row.overnight };

    /* ---- what is already waiting for it */
    const plan = R.planFor(pos, await this.trading.orders(), (x) => LIVE.has(x));
    p.plan = plan;
    if (plan.blocked) throw refuse(`${plan.blocked} Nothing was sent.`, "orders_waiting", 409);

    /* ---- the price, read now */
    const quote = await this._fresh(p);
    if (!quote) throw refuse("The live price is too old to price this exit safely. Nothing was sent: use Kite if you want to close now.", "stale", 409);
    const floor = R.floorOf(pos);
    const px = this._priced(pos, quote, { floor, band: p.price.band }, this._slot(p.key));
    if (!px.ok) {
      if (px.reason === "below_floor") throw refuse("Closing now would no longer leave a profit after charges. Nothing was sent.", "not_a_profit", 409, "withdrawn");
      if (px.reason === "wide") throw refuse(`The best ${p.side === "long" ? "bid" : "offer"} (${rs(px.touch)}) is far from the last traded price (${rs(quote.last)}): the spread is too wide for an automatic price. Nothing was sent: use Kite if you want to close now.`, "wide", 409);
      throw refuse("There is no live bid or offer to price this exit against. Nothing was sent.", "no_quote", 409);
    }
    if (px.money.net <= 0) throw refuse("Closing now would no longer leave a profit after charges. Nothing was sent.", "not_a_profit", 409, "withdrawn");
    const seen = num(Number(input.seen)) && Number(input.seen) > 0 ? Number(input.seen) : p.price.touch;
    const moved = r2(s * (seen - px.touch)); // + : against the owner since he looked
    if (moved > p.price.drift + 1e-9) {
      // more than "slightly": he is shown the new figures and asked again — an approval is for the price he saw
      const now = this.now();
      Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, last: quote.last, bid: quote.bid, ask: quote.ask, floor, at: now, stale: false, repricedFrom: seen });
      p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
      p.expiresAt = Math.max(p.expiresAt, now + 30000);
      p.events.push({ at: now, kind: "repriced", text: `The price moved ${rs(moved)} against you while you were deciding (${rs(seen)} → ${rs(px.touch)}): more than the ${rs(p.price.drift)} allowed, so nothing was sent. Approve the new price if you still want it.` });
      this._note(by, "exit guard: asked again", { id: p.id, symbol: p.symbol, seen, now: px.touch }, { ok: true, drift: p.price.drift });
      this._changed();
      return { ...this._view(p), repriced: true };
    }

    /* ---- the one order */
    if (p.state !== "live") throw refuse(`This proposal is ${WORD[p.state] || p.state}. Nothing was sent.`, "not_live", 409);
    const placedAt = this.now();
    p.state = "placing";
    p.approval = { by, at: placedAt, ref, answer: "approve", seen, touch: px.touch };
    Object.assign(p.price, { limit: px.limit, touch: px.touch, worst: px.worst, floor, last: quote.last, bid: quote.bid, ask: quote.ask, at: placedAt, stale: false });
    p.money = { ...px.money, bestNet: p.money.bestNet, givenBack: r2(p.money.bestNet - px.money.net) };
    let orderId = "";
    try {
      if (plan.reuse) {
        const r = await this.trading.modify(plan.reuse.variety, plan.reuse.id, { type: "LIMIT", price: px.limit, confirm: true, clientRef: ref }, by);
        orderId = r.orderId || plan.reuse.id;
      } else {
        const r = await this.trading.exit({ exchange: pos.exchange, symbol: pos.symbol, product: pos.product, type: "LIMIT", price: px.limit, quantity: pos.qty, confirm: true, clientRef: ref }, by);
        orderId = r.orderId;
      }
    } catch (err) {
      const message = `${err && err.message ? err.message : "The order could not be sent."} ${plan.reuse ? "Your waiting order is as it was." : "No order is in the market."}`;
      this._end(p, "failed", { why: message });
      throw new ExitGuardError(message, (err && err.code) || "send_failed", (err && err.status) || 502);
    }
    if (!orderId) {
      this._end(p, "unknown", { why: "Zerodha accepted the request but gave no order id.", alert: "Check the order book in Kite now: the exit may or may not be in the market." });
      throw new ExitGuardError("Zerodha gave no order id. Check the order book in Kite now.", "unknown", 502);
    }
    p.order = { id: orderId, variety: plan.reuse ? plan.reuse.variety : "regular", reused: plan.reuse, placedAt, price: px.limit, anchor: px.touch, worst: px.worst, floor, qty: pos.qty, filled: 0, average: null, status: "sent", message: "", moves: [], steps: 0, misses: 0, nextAt: placedAt + FIRST_MS, asked: "" };
    p.state = "working";
    p.events.push({ at: placedAt, kind: "approved", text: `Approved by you. ${plan.reuse ? `Your waiting ${plan.reuse.kind} was changed into` : "Sent"} ${p.action} ${pos.qty} ${p.symbol} LIMIT ${rs(px.limit)}${Math.abs(px.touch - seen) > 1e-9 ? ` (the best price had moved from ${rs(seen)} to ${rs(px.touch)})` : ""}. It may follow the price to ${rs(px.worst)} at most.` });
    this._note(by, "exit guard: approved", { id: p.id, symbol: p.symbol, side: p.action, quantity: pos.qty, limit: px.limit, seen, worst: px.worst, floor, reused: plan.reuse ? plan.reuse.id : null }, { ok: true, orderId });
    this._save(p);
    this._changed();
    this._ensureTimer();
    return this._view(p);
  }

  /* ------------------------------------------------------------------------------ the order's life */
  _followRef(p) {
    return `xg-${p.id.slice(2, 22)}-${p.order.steps}-${p.order.moves.length}-${Math.round(this.now() % 100000)}`;
  }

  async _follow(p) {
    const now = this.now();
    const o = p.order;
    const by = `${(p.approval && p.approval.by) || "owner"} (exit guard, approved ${R.clock(o.placedAt)})`;
    o.nextAt = now + STEP_MS;
    let row = null;
    try {
      row = (await this.trading.orders()).find((x) => x.id === o.id) || null;
    } catch (_) {
      row = null;
    }
    if (!row) {
      o.misses += 1;
      if (o.misses >= 4) this._end(p, "unknown", { why: "The order could not be read back from Zerodha.", alert: `Check order ${o.id} in Kite now: it may still be in the market.` });
      return;
    }
    Object.assign(o, { filled: row.filled || 0, average: row.average > 0 ? row.average : o.average, status: row.status, message: row.message || "" });
    const done = (state, extra = {}) => {
      if (o.filled > 0 && num(o.average)) p.result = { ...R.money({ ...p, qty: o.filled }, o.average), filled: o.filled, of: o.qty };
      this._end(p, state, extra);
    };
    if (row.status === "COMPLETE") return done("filled", { why: `Filled: ${p.action === "SELL" ? "sold" : "bought back"} ${o.filled} ${p.symbol} at ${rs(o.average)}.` });
    if (row.status === "REJECTED") return done("rejected", { why: `Zerodha rejected the order: ${row.message || "no reason given"}.`, alert: "The position is still open." });
    if (row.status === "CANCELLED") return done(o.filled > 0 ? "part" : "unfilled", { why: o.filled > 0 ? `Partly filled: ${o.filled} of ${o.qty} at ${rs(o.average)}. The rest was cancelled${o.asked ? ` (${o.asked})` : ""}.` : `Not filled: the order was cancelled${o.asked ? ` (${o.asked})` : ""}. The position is still open.`, alert: o.filled > 0 ? `${o.qty - o.filled} ${p.symbol} are still open.` : "" });
    if (!LIVE.has(row.status)) return; // between two states: read again
    if (o.asked) {
      // a cancel was asked for and the order is still waiting: read it a few more times, then say so plainly
      o.misses += 1;
      if (o.misses >= 4) done("unknown", { why: "The rest of the order was asked to be cancelled, but Zerodha still shows it waiting.", alert: `Check order ${o.id} in Kite now.` });
      return;
    }
    const giveUp = async (reason) => {
      o.asked = reason;
      try {
        if (o.reused) {
          const back = { type: o.reused.type, confirm: true, clientRef: this._followRef(p) };
          if (o.reused.type === "LIMIT" || o.reused.type === "SL") back.price = o.reused.price;
          if (o.reused.type === "SL" || o.reused.type === "SL-M") back.trigger = o.reused.trigger;
          await this.trading.modify(o.variety, o.id, back, by);
          return done(o.filled > 0 ? "part" : "unfilled", { why: `${o.filled > 0 ? `Partly filled: ${o.filled} of ${o.qty} at ${rs(o.average)}.` : "Not filled."} ${reason} Your ${o.reused.kind} was put back as it was.`, alert: o.filled > 0 ? `${o.qty - o.filled} ${p.symbol} are still open.` : "" });
        }
        await this.trading.cancel(o.variety, o.id, { clientRef: this._followRef(p) }, by);
        o.misses = 0;
        o.nextAt = this.now() + FIRST_MS; // the next read confirms the cancel (or a fill that came first)
      } catch (err) {
        if (o.reused) return done("unknown", { why: `${reason} Your ${o.reused.kind} could NOT be put back: ${err && err.message ? err.message : "Zerodha did not answer"}.`, alert: `Order ${o.id} is still a LIMIT order at ${rs(o.price)}. Check it in Kite now.` });
        o.misses += 1; // perhaps it filled in that instant: the next read says
        o.nextAt = this.now() + FIRST_MS;
      }
      return null;
    };
    if (o.steps >= MAX_STEPS || now - o.placedAt > MAX_FOLLOW_MS) return giveUp("It was not filled in time.");
    const quote = await this._fresh(p);
    o.steps += 1;
    if (!quote) return;
    const px = R.priceFor(p, quote, { floor: o.floor, band: p.price.band, anchor: o.anchor });
    if (!px.ok) {
      if (px.reason === "out_of_band") return giveUp(`The price left the band you approved (${rs(o.worst)} at most; it is ${rs(px.touch)}).`);
      if (px.reason === "below_floor") return giveUp("The price fell past the break-even floor.");
      return;
    }
    const s = p.side === "long" ? 1 : -1;
    if (s * (px.limit - o.price) < -1e-9) {
      // the best price has stepped away from the order: move the order to it (inside the band, above the floor)
      try {
        await this.trading.modify(o.variety, o.id, { price: px.limit, confirm: true, clientRef: this._followRef(p) }, by);
        o.moves.push({ at: now, from: o.price, to: px.limit });
        p.events.push({ at: now, kind: "moved", text: `Not filled at ${rs(o.price)}: moved to the new best price ${rs(px.limit)}.` });
        o.price = px.limit;
        this._changed();
      } catch (_) {
        /* perhaps it filled in that instant: the next read says */
      }
    }
  }

  /* ------------------------------------------------------------------------------ the clock */
  _ensureTimer() {
    if (this._timer || this._manual) return;
    this._timer = setInterval(() => {
      this.tick().catch(() => {});
    }, TICK_MS);
    if (this._timer.unref) this._timer.unref();
  }

  /** For tests: no timer of its own; tick() is called by hand. */
  manual() {
    this._manual = true;
    return this;
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** One round: expire what was not answered, follow what is at Zerodha, score what ended, forget what is old. */
  tick() {
    if (this._ticking) return this._ticking;
    this._ticking = this._tick().finally(() => {
      this._ticking = null;
    });
    return this._ticking;
  }

  async _tick() {
    const now = this.now();
    let busy = false;
    for (const p of [...this.proposals.values()]) {
      if (p.state === "live") {
        busy = true;
        if (now > p.expiresAt && !this._busy.has(p.key)) this._end(p, "expired", { why: "Not answered in time: the proposal expired. Nothing was sent." });
      } else if (p.state === "working") {
        busy = true;
        if (now >= p.order.nextAt) await this._follow(p).catch((err) => this.log.error("[exit guard] following an order failed:", err && err.message ? err.message : err));
      } else if (ENDED.has(p.state)) {
        if (!p.outcome && !p.scoreTries && now - p.endAt >= SCORE_AFTER_MS) await this._score(p).catch(() => {});
        else if (!p.outcome && now - p.endAt < SCORE_AFTER_MS) busy = true;
        if (now - p.endAt > SCORE_AFTER_MS + 5 * 60000) this.proposals.delete(p.id);
      }
    }
    if (!busy && !this.proposals.size) this.stop();
  }

  /** Fifteen minutes on: what did the price do after the proposal ended? Written beside it, for approved and refused alike. */
  async _score(p) {
    p.scoreTries = (p.scoreTries || 0) + 1;
    if (!this.market || typeof this.market.minuteBarsBetween !== "function") return;
    const ref = p.result && num(p.result.price) ? p.result.price : p.price.limit;
    const bars = await this.market.minuteBarsBetween(p.symbol, p.endAt - 60000, p.endAt + SCORE_AFTER_MS);
    const o = R.outcomeOf(p, ref, p.endAt, bars);
    if (!o) return;
    p.outcome = { ...o, at: this.now(), took: ["filled", "part"].includes(p.state) ? "exit" : "wait" };
    this._save(p);
    this._changed();
  }

  /* ------------------------------------------------------------------------------ the record and the views */
  _save(p) {
    try {
      this.docs.putItems(NAME, [{ ...this._view(p), id: p.id }]);
      const all = this.docs.items(NAME);
      if (all.length > KEEP + 50) this.docs.removeItems(NAME, all.sort((a, b) => a.createdAt - b.createdAt).slice(0, all.length - KEEP).map((x) => x.id));
    } catch (err) {
      this.log.error("[exit guard] the record could not be saved:", err && err.message ? err.message : err);
    }
  }

  _view(p) {
    const now = this.now();
    const { approval, order, ...rest } = p;
    return {
      ...rest,
      word: WORD[p.state] || p.state,
      secondsLeft: p.state === "live" ? Math.max(0, Math.round((p.expiresAt - now) / 1000)) : 0,
      approval: approval ? { by: approval.by, at: approval.at, answer: approval.answer, seen: approval.seen, touch: approval.touch } : null,
      order: order ? { id: order.id, placedAt: order.placedAt, price: order.price, worst: order.worst, qty: order.qty, filled: order.filled, average: order.average, status: order.status, message: order.message, moves: order.moves, reused: order.reused ? { kind: order.reused.kind, type: order.reused.type, trigger: order.reused.trigger, price: order.reused.price } : null } : null,
      events: p.events.slice(-12),
    };
  }

  /**
   * After a restart: a proposal the last run left unanswered has expired, and an order it was still following is said to be
   * unconfirmed (the order itself is at Zerodha as a LIMIT order; only the following stopped). Done once, on the first read.
   */
  _recover() {
    if (this._recovered) return;
    this._recovered = true;
    try {
      const now = this.now();
      const left = this.docs.items(NAME).filter((p) => ["live", "placing", "working"].includes(p.state) && !this.proposals.has(p.id));
      if (!left.length) return;
      this.docs.putItems(
        NAME,
        left.map((p) =>
          p.state === "live"
            ? { ...p, state: "expired", word: WORD.expired, endAt: now, secondsLeft: 0, why: "The server restarted before this was answered. Nothing was sent." }
            : { ...p, state: "unknown", word: WORD.unknown, endAt: now, why: "The server restarted while this order was being followed.", alert: `Check order ${p.order ? p.order.id : ""} in Kite: it may still be in the market.` }
        )
      );
    } catch (err) {
      this.log.error("[exit guard] the record could not be tidied after a restart:", err && err.message ? err.message : err);
    }
  }

  /** What the popup reads about once a second while anything is live. */
  state() {
    this._recover();
    const now = this.now();
    const st = this._status();
    const why = this._closed(now, "CNC");
    return {
      at: new Date(now).toISOString(),
      now,
      settings: this.settings(),
      profiles: Object.fromEntries(Object.entries(R.PROFILES).map(([k, v]) => [k, v.label])),
      active: !why,
      why,
      tradingOn: Boolean(st.enabled),
      connected: Boolean(st.connected),
      marketOpen: nseOpen(now),
      proposals: [...this.proposals.values()].filter((p) => !ENDED.has(p.state) || now - p.endAt <= SHOW_MS).sort((a, b) => a.createdAt - b.createdAt).map((p) => this._view(p)),
      watching: [...this.watch.values()].filter((w) => w.last).map((w) => ({ key: w.pos.key, symbol: w.pos.symbol, side: w.pos.side, qty: w.pos.qty, avg: w.pos.avg, ...w.last, muted: Boolean(w.mem && w.mem.mutedUntil > now), floor: R.floorOf(w.pos) })),
    };
  }

  /** The record: every proposal with its end and its score, newest first, and the counts. */
  record({ limit = 100 } = {}) {
    this._recover();
    const all = this.docs.items(NAME).sort((a, b) => b.createdAt - a.createdAt);
    const took = all.filter((p) => ["filled", "part"].includes(p.state));
    const passed = all.filter((p) => ["dismissed", "expired"].includes(p.state));
    const scored = (list) => list.filter((p) => p.outcome && p.outcome.verdict && p.outcome.verdict !== "unknown");
    const sum = (list, f) => r2(list.reduce((a, p) => a + (f(p) || 0), 0));
    return {
      total: all.length,
      stats: {
        proposed: all.length,
        approved: took.length,
        booked: sum(took, (p) => (p.result ? p.result.net : 0)),
        notNow: passed.filter((p) => p.state === "dismissed").length,
        expired: passed.filter((p) => p.state === "expired").length,
        withdrawn: all.filter((p) => p.state === "withdrawn").length,
        notFilled: all.filter((p) => ["unfilled", "rejected", "failed", "unknown"].includes(p.state)).length,
        exits: { scored: scored(took).length, right: scored(took).filter((p) => p.outcome.verdict === "exit-better").length, saved: sum(scored(took), (p) => p.outcome.saved) },
        waits: { scored: scored(passed).length, right: scored(passed).filter((p) => p.outcome.verdict === "wait-better").length, cost: sum(scored(passed), (p) => p.outcome.saved) },
      },
      proposals: all.slice(0, Math.max(1, Math.min(300, Number(limit) || 100))),
    };
  }

  /** For the live channel: changes exactly when a page should read again. */
  fingerprint() {
    const st = this._status();
    return [this.settings(), Boolean(st.enabled), Boolean(st.connected), [...this.proposals.values()].map((p) => [p.id, p.state, p.order ? [p.order.status, p.order.filled, p.order.price] : 0, p.outcome ? 1 : 0, p.plan ? 1 : 0, p.price.repricedFrom || 0])];
  }
}

module.exports = { ExitGuard, ExitGuardError, NAME, SETTINGS, ENDED, WORD };
