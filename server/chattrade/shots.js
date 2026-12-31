"use strict";
// The sniper's press, carried out (28 Dec 2026).
//
// WHAT   A ready shot is a popup with the order already set. One press here sends the ENTRY (a LIMIT order), and when it fills the
//        STOP-LOSS goes out by itself, for the quantity that filled. This is Chat Trade's own road for "buy 10 X at 100, stop 98":
//        the same checks, the same account queue, the same recovery after a lost answer or a restart. Only the words are missing.
//
//          take    the press on a ready shot
//          look    withdraws an entry that did not fill in time, reads what is still on its way, moves a stop once a half is booked
//          half    the press on "Book half and move the stop to the entry"
//          trail   the press on "Move the stop to …"
//          close   the press on "Close it now"
//
// Nothing here runs without a press, except the withdrawal of an unfilled entry and the protective stop the press covered.
// LIVE goes through the trading service (the switch, the Loss Shield, the risk guard, the closing rule); with Trading OFF the
// whole thing runs on the paper book and says SIMULATED.

const V = require("./validate");

const { num } = require("../figures");
const rs = (/** @type {unknown} */ x) => `₹${(Math.round(Number(x) * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fail = (/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 409) => Object.assign(new Error(message), { code, status });
const DONE = new Set(["COMPLETE", "REJECTED", "CANCELLED"]);
const WAITING = new Set(["OPEN", "TRIGGER PENDING", "PLACED", "MODIFIED", "OPEN PENDING", "MODIFY PENDING", "VALIDATION PENDING", "PUT ORDER REQ RECEIVED"]);
const PARTIAL_MS = 10000; // a part-filled entry gets this long for the rest: until then the filled part has no stop

const legOf = (/** @type {FinishCard} */ card) => (card && Array.isArray(card.legs) ? card.legs[0] : null);
const isLong = (/** @type {FinishCardLeg} */ leg) => leg.role === "long" || leg.role === "add_long";

/** The signed quantity really held now, or null when it cannot be read. */
async function heldOf(/** @type {Book} */ book, /** @type {string} */ symbol) {
  try {
    const p = V.misPositions(await book.positions()).find((x) => x.symbol === symbol);
    return p ? Number(p.quantity) || 0 : 0;
  } catch (_) {
    return null;
  }
}

/** @param order - { shotId, symbol, side: "BUY"|"SELL", quantity, price, stop, mode: "live"|"paper" } exactly as the popup showed it */
async function take(/** @type {ChatTrade} */ e, /** @type {Order} */ order, /** @type {string} */ by = "") {
  const mode = e.mode();
  if (order.mode !== mode) throw fail(`The Trading switch changed since this was shown (it was ${order.mode === "live" ? "LIVE" : "SIMULATED"}). Nothing was sent.`, "mode_changed");
  return e._withAccount(async () => {
    if (e.mode() !== mode) throw fail("The Trading switch changed. Nothing was sent.", "mode_changed");
    if (e._locked()) throw fail("The kill switch holds new positions back until the next session. Nothing was sent.", "locked", 423);
    if ([...e._cards.values()].some((c) => c.shot && c.shot.id === order.shotId)) throw fail("This shot was already sent.", "repeated");
    const res = await e._prepare("place_order", { symbol: order.symbol, side: order.side, purpose: "open_or_add", quantity_mode: "shares", quantity_value: order.quantity, order_type: "LIMIT", price: order.price, trigger_price: null, iceberg_legs: null, stop_loss_trigger: order.stop, inferred_fields: [] }, mode);
    if (res.type !== "card") throw fail(res.text || "The order could not be prepared. Nothing was sent.", res.code || "refused");
    const card = res.card;
    const leg = legOf(card);
    if (!leg || (leg.role !== "long" && leg.role !== "short")) throw fail(`You already hold ${order.symbol} or have an order in it, so this would not be a new shot. Nothing was sent.`, "held");
    if (!leg.stop || !(leg.stop.trigger > 0)) throw fail("The stop-loss could not be prepared, so the entry was not sent either.", "no_stop");
    // what goes is what was shown: a figure that comes out differently now is not sent under the old press
    if (leg.quantity !== order.quantity || Math.abs(leg.price - order.price) > 1e-6 || Math.abs(leg.stop.trigger - order.stop) > 1e-6) throw fail("The order comes out differently now than the popup showed. Nothing was sent.", "changed");
    const danger = (card.flags || []).find((f) => f.level === "danger" && !/SHORT/.test(f.text));
    if (danger) throw fail(`${danger.text} Nothing was sent.`, "danger");
    Object.assign(card, { chatId: "", by, message: `Sniper shot: ${card.title || order.symbol}`, shot: { id: order.shotId, touch: order.touch || null }, status: "sending", confirmedAt: new Date(e.now()).toISOString(), confirmedBy: by });
    e._saveCard(card);
    e._audit("shot", { cardId: card.id, shotId: order.shotId, simulated: card.simulated, symbol: leg.symbol, side: leg.side, quantity: leg.quantity, price: leg.price, stop: leg.stop.trigger }, by);
    await e._execute(card, mode, by);
    return e.cardView(card);
  });
}

function cardOf(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {string | null} */ by = null) {
  const card = e._cards.get(String(cardId || ""));
  if (!card || !card.shot || (by !== null && card.by && card.by !== by)) throw fail("There is no such shot.", "not_found", 404);
  return card;
}

/** Reads the book once and carries what it says through the same door as the live stream. */
async function readBook(/** @type {ChatTrade} */ e, /** @type {FinishCard} */ card) {
  const leg = legOf(card);
  await e.refresh(card.id).catch(() => {});
  const extra = [leg.half, leg.close].filter((x) => x && x.orderId && !DONE.has(x.status));
  if (!extra.length) return;
  const orders = await e._book(card.simulated ? "paper" : "live").orders();
  for (const x of extra) {
    const o = orders.find((/** @type {ShapeOut | CopyRow} */ y) => y.id === x.orderId);
    if (o) Object.assign(x, { status: o.status, filled: Number(o.filled) || 0, average: Number(o.average) || 0, message: o.message || "" });
  }
}

const asModify = (/** @type {FinishCardLeg} */ leg, /** @type {Stop} */ stop, /** @type {{ quantity?: number, trigger?: number }} */ after) => ({ variety: "regular", orderId: stop.orderId, symbol: leg.symbol, last: null, before: { type: "SL-M", quantity: stop.quantity, price: null, trigger: stop.trigger }, after: { type: "SL-M", price: null, quantity: stop.quantity, trigger: stop.trigger, ...after } });
const stopRests = (/** @type {FinishCardLeg} */ leg) => Boolean(leg.stop && leg.stop.orderId && WAITING.has(leg.stop.status));

/** Changes the resting stop. A failure is told, never swallowed: the old stop still rests. */
async function moveStop(/** @type {ChatTrade} */ e, /** @type {FinishCard} */ card, /** @type {{ quantity?: number, trigger?: number }} */ after, /** @type {string} */ why) {
  const leg = legOf(card);
  const book = e._book(card.simulated ? "paper" : "live");
  leg.stop.moves = (leg.stop.moves || 0) + 1;
  await book.modify(asModify(leg, leg.stop, after), card, `${card.id}-m${leg.stop.moves}`, card.confirmedBy || "");
  if (after.quantity) leg.stop.quantity = after.quantity;
  if (after.trigger) leg.stop.trigger = after.trigger;
  e._saveCard(card);
  e._audit("shot_stop", { cardId: card.id, symbol: leg.symbol, ...after, why }, card.confirmedBy || "");
}

/**
 * One look at a shot under way. @returns its plain state (view)
 * @param read  also read the order book (the live stream says most things by itself)
 */
async function look(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {{ fillMs?: number, read?: boolean }} */ { fillMs = 45000, read = false } = {}) {
  const card = cardOf(e, cardId);
  const leg = legOf(card);
  const pending = [leg.half, leg.close].some((x) => x && x.orderId && !DONE.has(x.status));
  const age = e.now() - Date.parse(card.sentAt || card.confirmedAt || 0);
  const entryWaits = leg.ok && leg.orderId && !DONE.has(leg.status);
  if (!read && !pending && !entryWaits) return view(e, card);
  return e._withAccount(async () => {
    await readBook(e, card);
    const book = e._book(card.simulated ? "paper" : "live");
    const by = card.confirmedBy || "";
    // 1 · the entry: not filled in time (or part-filled for ten seconds) → the rest is withdrawn. The stop follows a fill.
    if (leg.ok && leg.orderId && !DONE.has(leg.status) && !leg.withdrawn) {
      if (num(leg.filled) && leg.filled > 0 && !leg.partAt) leg.partAt = e.now();
      if (age >= fillMs || (leg.partAt && e.now() - leg.partAt >= PARTIAL_MS)) {
        try {
          await book.cancel({ variety: "regular", orderId: leg.orderId, symbol: leg.symbol }, card, `${card.id}-w`, by);
          leg.withdrawn = new Date(e.now()).toISOString();
          e._audit("shot_withdrawn", { cardId: card.id, symbol: leg.symbol, filled: leg.filled || 0 }, by);
        } catch (_) {
          /* it filled this moment, or could not be reached: the next look decides */
        }
        await readBook(e, card);
      }
    }
    // 2 · a half on its way
    const h = leg.half;
    if (h && h.orderId && !h.done) {
      if (h.status === "COMPLETE") {
        h.done = "booked";
        if (stopRests(leg)) {
          try {
            await moveStop(e, card, { quantity: h.rest, trigger: h.stopTo }, "half booked");
            h.moved = true;
          } catch (err) {
            h.error = `Half is booked, but the stop could not be moved to ${rs(h.stopTo)} (${err.message}). The old stop at ${rs(leg.stop.trigger)} still rests.`;
          }
        }
      } else if (DONE.has(h.status) || e.now() - h.at >= fillMs) {
        if (!DONE.has(h.status)) await book.cancel({ variety: "regular", orderId: h.orderId, symbol: leg.symbol }, card, `${card.id}-hw`, by).catch(() => {});
        await readBook(e, card);
        if (h.status === "COMPLETE") return view(e, card); // it filled this moment: the next look moves the stop
        h.done = h.filled > 0 ? "part" : "unfilled";
        // on paper the stop was made smaller for it; at Zerodha the trading service puts it back itself
        if (card.simulated && stopRests(leg)) await moveStop(e, card, { quantity: h.held - (h.filled || 0) }, "half not filled").catch(() => {});
      }
      e._saveCard(card);
    }
    // 3 · a close on its way
    const c = leg.close;
    if (c && c.orderId && !c.done) {
      if (c.status === "COMPLETE") c.done = "closed";
      else if (DONE.has(c.status) || e.now() - c.at >= fillMs) {
        if (!DONE.has(c.status)) await book.cancel({ variety: "regular", orderId: c.orderId, symbol: leg.symbol }, card, `${card.id}-cw${c.n}`, by).catch(() => {});
        await readBook(e, card);
        if (c.status === "COMPLETE") c.done = "closed";
        else {
          c.done = c.filled > 0 ? "part" : "unfilled";
          if (card.simulated && leg.stop) await stopBack(e, card);
        }
      }
      e._saveCard(card);
    }
    return view(e, card);
  });
}

/** On paper a stop is withdrawn before a close; when the close does not fill it goes back. */
async function stopBack(/** @type {ChatTrade} */ e, /** @type {FinishCard} */ card) {
  const leg = legOf(card);
  const held = await heldOf(e._book("paper"), leg.symbol);
  if (!held) return;
  leg.stop = { trigger: leg.stop.trigger, by: leg.stop.by, text: leg.stop.text, moves: leg.stop.moves };
  await e._placeStopNow(card, leg, Math.abs(held));
}

/** Guards every follow-up press: one at a time, and only while the position it is about is open. */
async function followUp(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {string} */ by, /** @type {(o: Shape) => Promise<void>} */ fn) {
  const card = cardOf(e, cardId, by);
  return e._withAccount(async () => {
    if ((e.mode() !== "live") !== Boolean(card.simulated)) throw fail(card.simulated ? "This shot is on the paper book, and Trading is ON now. Switch it OFF to manage the simulated position, or leave it to its stop." : "Trading is OFF, so nothing can be sent for this real position. Switch Trading ON, or act in Kite.", "mode_changed");
    const leg = legOf(card);
    if ([leg.half, leg.close].some((x) => x && x.orderId && !x.done)) throw fail("An order for this position is already on its way.", "busy");
    const book = e._book(card.simulated ? "paper" : "live");
    const held = await heldOf(book, leg.symbol);
    if (held === null) throw fail("The position could not be read just now. Nothing was sent.", "unreadable", 503);
    if (isLong(leg) ? held <= 0 : held >= 0) throw fail(`${leg.symbol} is closed already. Nothing was sent.`, "closed");
    await fn({ card, leg, book, held: Math.abs(held) });
    e._saveCard(card);
    e.publish();
    return view(e, card);
  });
}

function half(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {{ price: number, stopTo: number }} */ { price, stopTo }, /** @type {string} */ by = "") {
  return followUp(e, cardId, by, async ({ card, leg, book, held }) => {
    if (leg.half && leg.half.done === "booked") throw fail("Half of this shot is booked already.", "repeated");
    const quantity = Math.floor(held / 2);
    if (quantity < 1) throw fail("One share cannot be halved.", "too_small");
    if (!(price > 0) || !(stopTo > 0)) throw fail("There is no price to book at just now.", "no_price", 503);
    const rest = held - quantity;
    if (card.simulated && stopRests(leg)) await moveStop(e, card, { quantity: rest }, "half on its way");
    let r;
    try {
      r = await book.exit({ symbol: leg.symbol, quantity, type: "LIMIT", price }, card, `${card.id}-h${e.now().toString(36)}`, by);
    } catch (err) {
      if (card.simulated && stopRests(leg)) await moveStop(e, card, { quantity: held }, "half refused").catch(() => {});
      throw err;
    }
    leg.half = { orderId: String((r && r.orderId) || ""), quantity, rest, held, price, stopTo, at: e.now(), status: "PLACED", filled: 0 };
    e._audit("shot_half", { cardId: card.id, symbol: leg.symbol, quantity, price, stopTo, orderId: leg.half.orderId }, by);
  });
}

function trail(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {{ trigger: number }} */ { trigger }, /** @type {string} */ by = "") {
  return followUp(e, cardId, by, async ({ card, leg }) => {
    if (!stopRests(leg)) throw fail("No stop of this shot is resting, so there is none to move.", "no_stop");
    if (!(trigger > 0) || (isLong(leg) ? trigger <= leg.stop.trigger : trigger >= leg.stop.trigger)) throw fail("The stop only ever moves closer to the price, never away from it.", "looser");
    await moveStop(e, card, { trigger }, "trail");
  });
}

function close(/** @type {ChatTrade} */ e, /** @type {string} */ cardId, /** @type {{ price?: number | null, why?: string }} */ { price = null, why = "" } = {}, /** @type {string} */ by = "") {
  return followUp(e, cardId, by, async ({ card, leg, book, held }) => {
    const n = ((leg.close && leg.close.n) || 0) + 1;
    if (card.simulated && stopRests(leg)) {
      await book.cancel({ orderId: leg.stop.orderId });
      await e.refresh(card.id).catch(() => {});
    }
    const limit = num(price) && price > 0;
    let r;
    try {
      r = await book.exit({ symbol: leg.symbol, quantity: held, type: limit ? "LIMIT" : "MARKET", price: limit ? price : null }, card, `${card.id}-c${n}`, by);
    } catch (err) {
      if (card.simulated && leg.stop) await stopBack(e, card).catch(() => {});
      throw err;
    }
    leg.close = { n, orderId: String((r && r.orderId) || ""), quantity: held, price: limit ? price : null, at: e.now(), status: "PLACED", filled: 0, why };
    e._audit("shot_close", { cardId: card.id, symbol: leg.symbol, quantity: held, price, why, orderId: leg.close.orderId }, by);
  });
}

/** What a page and the sniper's record need to know about a shot, in plain fields. */
function view(/** @type {ChatTrade} */ e, /** @type {FinishCard} */ card) {
  const leg = legOf(card);
  /** @type {Partial<NonNullable<typeof leg.stop>>} */ const s = leg.stop || {};
  const filled = Number(leg.filled) || (leg.status === "COMPLETE" ? leg.quantity : 0);
  const stopState = s.by === "guardian" ? "guardian" : s.status === "COMPLETE" ? "hit" : s.error || s.status === "REJECTED" || s.uncertain || (s.skipped && !["closed", "guardian"].includes(s.skipped)) ? "missing" : s.skipped === "guardian" ? "guardian" : stopRests(leg) ? "resting" : filled ? "sending" : "waiting";
  const out = /** @param {Shape2} [x] */ (x) => (x ? { orderId: x.orderId || "", quantity: x.quantity, price: x.price, status: x.status, filled: x.filled || 0, average: x.average || 0, done: x.done || "", error: x.error || x.message || "", ...(x.stopTo ? { stopTo: x.stopTo } : {}) } : null);
  const gone = (Number(s.filled) || 0) + ((leg.half && leg.half.filled) || 0) + ((leg.close && leg.close.filled) || 0);
  return {
    cardId: card.id,
    simulated: Boolean(card.simulated),
    symbol: leg.symbol,
    side: isLong(leg) ? "long" : "short",
    sentAt: card.sentAt || card.confirmedAt,
    entry: { quantity: leg.quantity, price: leg.price, status: leg.uncertain ? "UNCERTAIN" : leg.ok === false ? "FAILED" : leg.status || "SENDING", filled, average: Number(leg.average) || 0, error: leg.error || leg.message || "", withdrawn: Boolean(leg.withdrawn) },
    stop: { orderId: s.orderId || "", trigger: s.trigger || null, state: stopState, status: s.status || "", error: s.error || (s.status === "REJECTED" ? s.message || "rejected" : "") || (s.uncertain ? "Zerodha did not confirm it" : "") || (stopState === "missing" ? "not placed" : ""), average: Number(s.average) || 0, filled: Number(s.filled) || 0 },
    half: out(leg.half),
    close: out(leg.close),
    left: Math.max(0, filled - gone),
  };
}

module.exports = { take, look, half, trail, close, view, legOf };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./engine").ChatTrade>} ChatTrade */
/** @typedef {import("../trading/readcache").CopyNetRow} CopyNetRow */
/** @typedef {import("../trading/readcache").CopyRow} CopyRow */
/** @typedef {import("./engine").BookOut} BookOut */
/** @typedef {import("./engine").PaperBookOut} PaperBookOut */
/** @typedef {import("./paper").ShapeOut} ShapeOut */
/** @typedef {import("./validate").FinishCardLeg} FinishCardLeg */
/** @typedef {import("./validate").FinishCard} FinishCard */
/** @typedef {NonNullable<ReturnType<typeof asModify>>} AsModifyOut */
/** @typedef {{ kind: string, positions: () => Promise<CopyNetRow[]>, orders: () => Promise<unknown>, funds: () => Promise<unknown>, place: (leg: Leg, card: FinishCard, ref: string, by: string, o4?: { reduceOnly: boolean }) => Promise<unknown>, exit: (leg: FinishCardLeg, card: FinishCard, ref: string, by: string) => Promise<unknown>, modify: (leg: FinishCardLeg | AsModifyOut, card: FinishCard, ref: string, by: string) => Promise<unknown>, cancel: (leg: FinishCardLeg, card: FinishCard, ref: string, by: string) => Promise<unknown> }} Book */
/** @typedef {{ n: number, action: string, exchange?: string, product?: string, symbol: string, name?: string, side: string, role: string, roleText?: string, quantity: number, how?: string, type: string, price: number | null, trigger: number | null, variety: string, iceberg?: { legs: number, legQty: number } | null, last: number, value?: number, position?: number, stop: { trigger: number, by: string, text: string } | null, trying?: boolean }} Leg */
/** @typedef {{ shotId: string, symbol: string, side: string, quantity: number, price: number, stop: number, touch: number, mode: string }} Order */
/** @typedef {{ trigger: number, by: string, text: string, quantity: number, for: number, orderId: string, status: string, filled: number, average: number, moves: number }} Stop */
/** @typedef {{ card: FinishCard, leg: FinishCardLeg, book: PaperBookOut | BookOut, held: number }} Shape */
/** @typedef {{ n?: number, orderId: string, quantity: number, price: number, at: number, status: string, filled: number, why?: string, average?: number, message?: string, done?: string, rest?: number, held?: number, stopTo?: number, moved?: boolean }} Shape2 */
/** @typedef {NonNullable<ReturnType<typeof view>>} ViewOut */
