"use strict";
// The shapes the order path shares: what server/trading/broker.js makes of Zerodha's answers, and what an order is made of.
// Types only: nothing here runs.

/** @typedef {import("./kite").Side} Side */
/** @typedef {import("./kite").Product} Product */
/** @typedef {import("./kite").OrderType} OrderType */

/**
 * An open or closed position of the day. `quantity` is negative for a short, 0 when closed.
 * @typedef {object} Position
 * @property {string} exchange
 * @property {string} symbol
 * @property {number} [token] the instrument's number in the live stream
 * @property {string} product
 * @property {number} quantity
 * @property {number} overnight
 * @property {number} multiplier
 * @property {number} average
 * @property {number} last
 * @property {number} close
 * @property {number} pnl
 * @property {number} m2m
 * @property {number} realised
 * @property {number} unrealised
 * @property {number} buyQty
 * @property {number} buyPrice
 * @property {number} buyValue
 * @property {number} sellQty
 * @property {number} sellPrice
 * @property {number} sellValue
 * @property {number} dayBuyQty
 * @property {number} daySellQty
 * @property {number} [soldHolding] shares sold out of the holdings: such a row is handed on closed
 * @property {boolean} [live] its price is a streamed one
 * @property {boolean} [simulated] of the practice account
 */

/** The day's positions. `unsure`: a figure of some line could not be read. @typedef {{ net: Position[], day: Position[], unsure?: boolean }} Positions */

/** One segment of the account's money. @typedef {{ enabled: boolean, net: number, available: { cash: number, opening: number, live: number, payin: number, collateral: number, adhoc: number }, used: { debits: number, exposure: number, span: number, optionPremium: number, holdingSales: number, delivery: number, m2mRealised: number, m2mUnrealised: number, payout: number } }} Segment */
/** @typedef {{ equity: Segment | null, commodity: Segment | null }} Funds */
/** What Zerodha says an order needs; `required` null: not known. @typedef {{ exchange: string, symbol: string, required: number | null, var: number, span: number, exposure: number, premium: number, leverage: number, charges: { total: number, brokerage: number, tax: number, taxType: string, exchange: number, sebi: number, stampDuty: number, gst: number } }} Margin */

/**
 * @typedef {object} Holding
 * @property {string} exchange
 * @property {string} symbol
 * @property {number} [token]
 * @property {string} isin
 * @property {string} product
 * @property {number} quantity
 * @property {number} t1
 * @property {number} used
 * @property {number} collateral
 * @property {number} average
 * @property {number} last
 * @property {number} close
 * @property {number} pnl
 * @property {number} dayChange
 * @property {number} dayChangePct
 */

/**
 * One order of the day's book. `status` is Zerodha's own word: OPEN, COMPLETE, REJECTED, CANCELLED, TRIGGER PENDING…
 * @typedef {object} Order
 * @property {string} id
 * @property {string | null} parentId
 * @property {string | null} exchangeId
 * @property {string} status
 * @property {string} message
 * @property {string} variety
 * @property {string} exchange
 * @property {string} symbol
 * @property {number} [token]
 * @property {Side} side
 * @property {OrderType} type
 * @property {string} product
 * @property {string} [validity]
 * @property {number} quantity
 * @property {number} pending
 * @property {number} filled
 * @property {number} cancelled
 * @property {number} price
 * @property {number} trigger
 * @property {number} average
 * @property {string} tag
 * @property {string | null} placedAt
 * @property {string | null} exchangeAt
 * @property {string} placedBy
 */

/**
 * One fill.
 * @typedef {object} Trade
 * @property {string} id
 * @property {string} orderId
 * @property {string} exchange
 * @property {string} symbol
 * @property {Side} side
 * @property {string} product
 * @property {number} quantity
 * @property {number} price
 * @property {string | null} at
 */

/** A stop that survives the night, one line per trigger. @typedef {{ id: number, status: string, type: string, legs: number, exchange: string, symbol: string, trigger: number, triggers: number[], last: number, side: string, quantity: number, price: number, product: string, createdAt: string | null, updatedAt: string | null, expiresAt: string | null }} Gtt */

/** What a new or changed GTT is made of. @typedef {{ exchange: string, symbol: string, side: string, quantity: number, product: string, trigger: number, price: number, last: number }} GttAsk */

/** Kite's own order form, as the trading service writes it. @typedef {Record<string, string | number>} KiteForm */

module.exports = {};
