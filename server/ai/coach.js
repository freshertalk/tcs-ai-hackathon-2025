"use strict";
// The position coach: the model reads your open positions and holdings — quantity, average
// price, live price, P&L, product, available funds — next to the desk's own reading of
// each stock (the live call, its levels, the 1-minute tape, early warnings), and says what
// it would do with each one: hold, trim, exit, tighten the stop, or wait.
//
// It advises. It cannot act: this folder has no way to reach the broker, and the account
// figures are handed to it by the trading routes as plain data. Every suggestion is shown
// to the trader, who decides — and places any order by hand, with the trading switch on.
// It runs only when asked; nothing here works by the clock.

const crypto = require("crypto");
const { AiError } = require("./client");
const { markOutside } = require("./contract");
const { positionView, capitalOf, PRIVATE_NOTE } = require("./private");
const KC = require("../market/situation");

/** The knowledge base's checks on a stock from its verdict, as short lines (null when none speaks). */
function knowledgeLines(/** @type {unknown} */ v) {
  try {
    const r = KC.check(KC.fromVerdict(/** @type {Parameters<typeof KC.fromVerdict>[0]} */ (v)));
    return r.notes.length ? r.notes.slice(0, 6).map((n) => `[${n.stance}${n.side === "both" ? "" : ` ${n.side}`}] ${n.text} (${n.title})`) : null;
  } catch (_) {
    return null;
  }
}

const KEEP = 20;
const MAX_POS = 10;
const MAX_HOLD = 10;
const CASH = new Set(["NSE", "BSE"]);
const str = (/** @type {unknown} */ x, /** @type {number} */ n) => String(x == null ? "" : x).trim().slice(0, n);
const numOr = (/** @type {unknown} */ x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : null);
const r2 = (/** @type {unknown} */ x) => (Number.isFinite(x) ? Math.round(Number(x) * 100) / 100 : null);

const COACH_SYSTEM = `You are the position coach on a private trading desk for Indian markets (NSE/BSE cash, and sometimes F&O). One trader reads your notes about the positions and holdings they already have, and decides for themselves. You never place, change or cancel orders, and you never claim that anything has been done.

You are given, for each open position: exchange, symbol, product (MIS = intraday, {{square-off rule}}; CNC = delivery; NRML = F&O carry-forward), side, average price, last price, the gain in percent and the size as a share of capital, and — for NSE stocks — the desk's rule engine: its live intraday call, the plan's levels, ATR, the 1-minute tape and early warnings. You may also be given holdings with the engine's daily and long-term reading, the free cash as a share of capital, the open orders, the time and the market's direction.

How to work:
- Judge each position on what the data says now, not on its P&L alone. A loss is not a reason to hold, and a profit is not a reason to sell; where the engine's reading has turned against the position, say so plainly.
- Use the engine's levels for any stop or target you mention, and say which level it is. Never invent a price. A stop for a long must be below the last price, for a short above it.
- Mind the clock: an MIS position late in the session, or a position against a falling market, deserves a direct word. Mind concentration: one position that is a large share of the funds deserves a mention.
- For F&O or symbols without engine data, say that the read is limited to the numbers given.
- Prefer "wait" or "hold with a stop at …" over action for its own sake. Never promise or imply a profit or a probability. Short, concrete sentences.
- ${PRIVATE_NOTE}`;

/** Does a waiting order close a position that is held, or add to it? */
const closes = (/** @type {Order} */ o, /** @type {Position[]} */ net) => {
  const p = net.find((x) => x.symbol === o.symbol && x.product === o.product);
  if (!p) return "opens a new position";
  if (p.quantity > 0 === (o.side === "BUY")) return "adds to the position";
  return o.pending >= Math.abs(p.quantity) ? "closes the position" : "closes part of the position";
};

const COACH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["overview", "positions", "holdings", "risk_note", "caveat"],
  properties: {
    overview: { type: "string", description: "Two to four sentences: the book as a whole, what matters most right now." },
    positions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["symbol", "product", "action", "urgency", "confidence", "reasoning", "stop", "target", "invalidation"],
        properties: {
          symbol: { type: "string" },
          product: { type: "string" },
          action: { type: "string", enum: ["hold", "tighten_stop", "trim", "exit", "add", "wait"] },
          urgency: { type: "string", enum: ["now", "today", "watch"] },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          reasoning: { type: "string", description: "Two or three sentences naming the facts used." },
          stop: { type: "number", description: "A stop price taken from the engine's levels, or 0 when none applies." },
          target: { type: "number", description: "A target taken from the engine's levels, or 0 when none applies." },
          invalidation: { type: "string", description: "What would change this advice." },
        },
      },
    },
    holdings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["symbol", "action", "reasoning"],
        properties: {
          symbol: { type: "string" },
          action: { type: "string", enum: ["hold", "review", "trim", "exit"] },
          reasoning: { type: "string" },
        },
      },
    },
    risk_note: { type: "string", description: "Concentration, funds, the clock — one to three sentences." },
    caveat: { type: "string", description: "What this reading cannot know, in one sentence." },
  },
};

class Coach {
  constructor(/** @type {AiService} */ ai) {
    this.ai = ai;
    this.name = "ai/coach.json";
    this._busy = null;
  }

  _all() {
    const a = this.ai.docs.read(this.name, []);
    return Array.isArray(a) ? a : [];
  }

  list() {
    return { configured: this.ai.configured(), readings: this._all().slice(0, 10) };
  }

  /** The desk's reading of one NSE stock, cut to what the coach needs. */
  async _engine(/** @type {string} */ symbol) {
    try {
      const v = await this.ai.market.verdict(symbol);
      if (!v || !v.available) return { available: false };
      /** @type {Partial<NonNullable<typeof v.day>>} */ const d = v.day || {};
      return {
        available: true,
        last: v.last,
        atr: v.movement ? v.movement.atr : null,
        swing: { stance: v.stance, score: v.composite },
        longTerm: v.longTerm && v.longTerm.available ? { stance: v.longTerm.stance, checks: `${v.longTerm.met}/${v.longTerm.total}` } : null,
        intraday: d.available ? { call: d.headline, state: d.state, score: d.score, plan: d.plan, triggers: d.triggers && d.triggers.shut ? null : d.triggers, earlyWarnings: (d.early || []).map((/** @type {{ text: string }} */ e) => e.text), oneMinute: d.fast ? d.fast.summary : null, session: d.session ? d.session.label : null } : { available: false, reason: d.reason || "" },
        // every level, top to bottom (pivots, supports, resistances, day high/low, circuits)
        levels: Array.isArray(v.ladder) ? v.ladder.slice(0, 24).map((x) => ({ label: x.label, price: x.price, awayPct: x.awayPct })) : null,
        circuit: v.circuit || null,
        // the knowledge base's checks on the stock now (market/situation.js): what the rules of the trade say
        // about holding it here — a stretch from VWAP, a fading gap, a price band close, the time of day
        knowledge: knowledgeLines(v),
      };
    } catch (err) {
      return { available: false, reason: /** @type {Error} */ (err).message };
    }
  }

  /**
   * @param account - { positions: {net:[…]}, holdings:[…], funds:{equity}, orders:[…] } — plain data
   *                 from the trading routes
   */
  async read(/** @type {Account} */ account, /** @type {{ holdings?: boolean }} */ { holdings = true } = {}) {
    if (this._busy) return this._busy;
    const client = this.ai._client(); // no key → a clear error before any work
    this._busy = (async () => {
      const net = ((account.positions && account.positions.net) || []).filter((p) => p.quantity !== 0).slice(0, MAX_POS);
      const held = holdings ? (account.holdings || []).filter((h) => h.quantity + h.t1 > 0).sort((a, b) => Number(b.last) * (b.quantity + b.t1) - Number(a.last) * (a.quantity + a.t1)).slice(0, MAX_HOLD) : [];
      if (!net.length && !held.length) throw new AiError("There are no open positions or holdings to read.", "no_data", 409);
      // 30 Dec 2026: quantities, cash and rupees stay here; the company is told shares of capital and percentages (private.js)
      const eq = account.funds && account.funds.equity;
      const capital = capitalOf(eq);
      /** @type {(Position & { engine: unknown })[]} */ /** @type {(Position & { engine: unknown })[]} */ const positions = [];
      for (const p of net) {
        positions.push({
          exchange: p.exchange,
          symbol: p.symbol,
          product: p.product,
          quantity: p.quantity,
          average: p.average,
          last: p.last,
          multiplier: p.multiplier,
          engine: CASH.has(p.exchange) ? await this._engine(p.symbol) : { available: false, reason: "no engine data for F&O or commodities" },
        });
      }
      const holdingRows = [];
      for (const h of held) {
        const e = CASH.has(h.exchange) ? await this._engine(h.symbol) : { available: false };
        holdingRows.push({ symbol: h.symbol, ...positionView({ ...h, quantity: h.quantity + h.t1 }, { capital }), dayChangePct: r2(h.dayChangePct), engine: e.available ? { swing: e.swing, longTerm: e.longTerm, last: e.last } : { available: false } });
      }
      let market = /** @type {Record<string, unknown> | null} */ (null);
      try {
        const c = /** @type {{ available?: boolean, tide?: unknown, nifty?: unknown, vix?: unknown } | null} */ (await this.ai.market.context());
        if (c && c.available) market = { tide: c.tide, nifty: c.nifty, vix: c.vix };
      } catch (_) {
        market = null;
      }
      const facts = {
        now: new Date(this.ai.now()).toISOString(),
        market,
        funds: eq && capital ? { free: `${Math.round((Math.max(0, Number(eq.net)) / capital) * 100)}% of capital` } : null,
        openOrders: (account.orders || []).filter((o) => ["OPEN", "TRIGGER PENDING"].includes(o.status)).map((o) => ({ symbol: o.symbol, side: o.side, type: o.type, closesOrAdds: closes(o, net), price: o.price, trigger: o.trigger, product: o.product })).slice(0, 20),
        positions: positions.map(({ quantity, multiplier, average, last, ...p }) => ({ ...p, ...positionView({ quantity, multiplier, average, last }, { capital }) })),
        holdings: holdingRows,
        worldToday: this.ai.worldSummary() || null,
      };
      const answer = await client.ask({ system: COACH_SYSTEM, user: `Trading-skills file:\n\n${this.ai.playbook.forPrompt()}\n\n---\n\nThe book now:\n\n${JSON.stringify(markOutside(facts))}\n\n---\n\nRead every open position, then the holdings.`, schema: COACH_SCHEMA, effort: "medium", maxTokens: 12000 });
      const d = answer.data;
      const bySym = new Map(positions.map((p) => [`${p.symbol}|${p.product}`, p]));
      const rows = (Array.isArray(d.positions) ? d.positions : []).slice(0, MAX_POS).map((/** @type {any} */ x) => {
        const p = bySym.get(`${str(x.symbol, 40)}|${str(x.product, 8)}`) || positions.find((q) => q.symbol === str(x.symbol, 40));
        const notes = [];
        let stop = numOr(x.stop);
        const target = numOr(x.target);
        // a stop on the wrong side of the price is not a stop: show it, flagged, rather than hide it
        if (p && stop) {
          if ((p.quantity > 0 && stop >= p.last) || (p.quantity < 0 && stop <= p.last)) {
            notes.push(`The suggested stop ${stop} is on the wrong side of the last price ${p.last}; ignore it.`);
            stop = null;
          }
        }
        return { symbol: str(x.symbol, 40), product: str(x.product, 8), action: str(x.action, 16), urgency: str(x.urgency, 8), confidence: str(x.confidence, 8), reasoning: str(x.reasoning, 900), stop, target, invalidation: str(x.invalidation, 400), last: p ? p.last : null, quantity: p ? p.quantity : null, pnl: p ? p.pnl : null, notes };
      });
      const out = {
        id: crypto.randomBytes(6).toString("hex"),
        at: new Date(this.ai.now()).toISOString(),
        model: answer.model,
        overview: str(d.overview, 1500),
        positions: rows,
        holdings: (Array.isArray(d.holdings) ? d.holdings : []).slice(0, MAX_HOLD).map((/** @type {any} */ h) => ({ symbol: str(h.symbol, 40), action: str(h.action, 10), reasoning: str(h.reasoning, 700) })),
        risk: str(d.risk_note, 800),
        caveat: str(d.caveat, 400),
        counts: { positions: positions.length, holdings: holdingRows.length },
        ...(answer.note ? { answeredBy: answer.note } : {}),
        usage: answer.usage,
      };
      const all = [out, ...this._all()].slice(0, KEEP);
      this.ai.docs.write(this.name, all);
      this.ai.log.log(`[ai] position coach by ${answer.model}: ${positions.length} positions, ${holdingRows.length} holdings — ${answer.usage.inputTokens} in / ${answer.usage.outputTokens} out tokens`);
      return out;
    })();
    try {
      return await this._busy;
    } finally {
      this._busy = null;
    }
  }
}

// the owner's AI brains reach these instructions automatically (server/ai/brains.js)
require("./brains").register("coach", COACH_SYSTEM, "Position coach");

module.exports = { Coach, COACH_SYSTEM };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** Plain data of the trading routes. @typedef {{ exchange: string, symbol: string, product: string, quantity: number, average: number, last: number, multiplier?: number, pnl?: number }} Position */
/** @typedef {{ exchange: string, symbol: string, quantity: number, t1: number, last?: number, average?: number, dayChangePct?: number }} Holding */
/** @typedef {{ symbol: string, side: string, type?: string, status: string, product: string, pending: number, price?: number, trigger?: number }} Order */
/** @typedef {{ positions?: { net?: Position[] } | null, holdings?: Holding[] | null, funds?: { equity?: { net?: number | null, used?: any } | null } | null, orders?: Order[] | null }} Account */
