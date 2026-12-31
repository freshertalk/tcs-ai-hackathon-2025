"use strict";
// What Zerodha (Kite Connect v3) sends, as far as this project reads it. Types only: nothing here runs.
// Every field may be missing: server/checks.js looks at the ones the code depends on when an answer arrives.

/** @typedef {"NSE" | "BSE" | "NFO" | "BFO" | "MCX" | "CDS"} Exchange */
/** @typedef {"BUY" | "SELL"} Side */
/** Intraday, delivery, or carried forward (F&O). @typedef {"MIS" | "CNC" | "NRML" | "MTF"} Product */
/** @typedef {"MARKET" | "LIMIT" | "SL" | "SL-M"} OrderType */

/**
 * @typedef {object} KitePosition
 * @property {string} [exchange]
 * @property {string} [tradingsymbol]
 * @property {number} [instrument_token]
 * @property {string} [product]
 * @property {number} [quantity]
 * @property {number} [overnight_quantity]
 * @property {number} [multiplier]
 * @property {number} [average_price]
 * @property {number} [last_price]
 * @property {number} [close_price]
 * @property {number} [pnl]
 * @property {number} [m2m]
 * @property {number} [realised]
 * @property {number} [unrealised]
 * @property {number} [buy_quantity]
 * @property {number} [buy_price]
 * @property {number} [buy_value]
 * @property {number} [sell_quantity]
 * @property {number} [sell_price]
 * @property {number} [sell_value]
 * @property {number} [day_buy_quantity]
 * @property {number} [day_sell_quantity]
 */

/**
 * @typedef {object} KiteHolding
 * @property {string} [exchange]
 * @property {string} [tradingsymbol]
 * @property {number} [instrument_token]
 * @property {string} [isin]
 * @property {string} [product]
 * @property {number} [quantity]
 * @property {number} [t1_quantity]
 * @property {number} [used_quantity]
 * @property {number} [collateral_quantity]
 * @property {number} [average_price]
 * @property {number} [last_price]
 * @property {number} [close_price]
 * @property {number} [pnl]
 * @property {number} [day_change]
 * @property {number} [day_change_percentage]
 */

/**
 * @typedef {object} KiteOrder
 * @property {string} [order_id]
 * @property {string | null} [parent_order_id]
 * @property {string | null} [exchange_order_id]
 * @property {string} [status]
 * @property {string | null} [status_message]
 * @property {string | null} [status_message_raw]
 * @property {string} [variety]
 * @property {string} [exchange]
 * @property {string} [tradingsymbol]
 * @property {number} [instrument_token]
 * @property {string} [transaction_type]
 * @property {string} [order_type]
 * @property {string} [product]
 * @property {string} [validity]
 * @property {number} [quantity]
 * @property {number} [pending_quantity]
 * @property {number} [filled_quantity]
 * @property {number} [cancelled_quantity]
 * @property {number} [price]
 * @property {number} [trigger_price]
 * @property {number} [average_price]
 * @property {string | null} [tag]
 * @property {string | null} [order_timestamp]
 * @property {string | null} [exchange_update_timestamp]
 * @property {string | null} [exchange_timestamp]
 * @property {string} [placed_by]
 */

/**
 * @typedef {object} KiteTrade
 * @property {string} [trade_id]
 * @property {string} [order_id]
 * @property {string} [exchange]
 * @property {string} [tradingsymbol]
 * @property {string} [transaction_type]
 * @property {string} [product]
 * @property {number} [quantity]
 * @property {number} [average_price]
 * @property {string | null} [fill_timestamp]
 * @property {string | null} [exchange_timestamp]
 * @property {string | null} [order_timestamp]
 */

/**
 * One segment of the account's money (equity or commodity).
 * @typedef {object} KiteSegment
 * @property {boolean} [enabled]
 * @property {number} [net]
 * @property {{ cash?: number, opening_balance?: number, live_balance?: number, intraday_payin?: number, collateral?: number, adhoc_margin?: number }} [available]
 * @property {{ debits?: number, exposure?: number, span?: number, option_premium?: number, holding_sales?: number, delivery?: number, m2m_realised?: number, m2m_unrealised?: number, payout?: number }} [utilised]
 */

/** @typedef {{ total?: number, brokerage?: number, transaction_tax?: number, transaction_tax_type?: string, exchange_turnover_charge?: number, sebi_turnover_charge?: number, stamp_duty?: number, gst?: { total?: number } }} KiteCharges */

/**
 * @typedef {object} KiteMargin
 * @property {string} [exchange]
 * @property {string} [tradingsymbol]
 * @property {number} [total]
 * @property {number} [var]
 * @property {number} [span]
 * @property {number} [exposure]
 * @property {number} [option_premium]
 * @property {number} [leverage]
 * @property {KiteCharges} [charges]
 */

/**
 * @typedef {object} KiteGtt
 * @property {number} [id]
 * @property {string} [status]
 * @property {string} [type]
 * @property {{ exchange?: string, tradingsymbol?: string, trigger_values?: number[], last_price?: number }} [condition]
 * @property {KiteOrder[]} [orders]
 * @property {string | null} [created_at]
 * @property {string | null} [updated_at]
 * @property {string | null} [expires_at]
 */

module.exports = {};
