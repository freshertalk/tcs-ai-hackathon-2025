"use strict";
// The shapes Chat Trade's files share (server/chattrade/): what the model asks for, the card made of it, its orders and their stops.
// Only words for the type check (docs/architecture/65-type-check.md): nothing here runs.

/** What the model asks a tool for; each tool uses its own few, and every one is checked before it is used (validate.js, controls.js).
 * @typedef {object} Input
 * @property {string | null} [symbol]
 * @property {string} [side]
 * @property {string} [purpose]
 * @property {string} [quantity_mode]
 * @property {number} [quantity_value]
 * @property {string | null} [order_type]
 * @property {number | null} [price]
 * @property {number | null} [trigger_price]
 * @property {number | null} [iceberg_legs]
 * @property {number | null} [stop_loss_trigger]
 * @property {string[]} [inferred_fields]
 * @property {string | null} [order_id]
 * @property {number | null} [new_price]
 * @property {number | null} [new_trigger_price]
 * @property {number | null} [new_quantity]
 * @property {string | null} [new_order_type]
 * @property {string} [scope]
 * @property {number | null} [percent]
 * @property {boolean} [on]
 * @property {string | null} [direction]
 * @property {string} [action]
 * @property {number | null} [target_percent]
 * @property {number | null} [stop_percent]
 * @property {string} [tightness]
 * @property {string} [screen]
 * @property {string} [question]
 * @property {string} [about]
 * @property {string[]} [options]
 * @property {string} [reason]
 * @property {string} [message]
 * @property {string} [text]
 * @property {string} [to]
 * @property {string} [which]
 * @property {string} [query]
 * @property {string} [product]
 * @property {string} [exchange]
 * @property {string} [validity]
 */

/** @typedef {{ level: string, text: string }} Flag */
/** @typedef {{ name: string, ok: boolean, text: string }} Check */
/** @typedef {{ name: string, input: Input }} Call */
/** @typedef {{ type: string, quantity: number, price: number | null, trigger: number | null }} Terms */

/** The stop that follows an entry. `for`: how many of the filled shares it has dealt with. `more`: one more for each part that filled later.
 * @typedef {object} Stop
 * @property {number} trigger
 * @property {string} by "chat" (placed here after the fill) or "guardian"
 * @property {string} [text]
 * @property {number} [quantity]
 * @property {number} [for]
 * @property {string} [orderId]
 * @property {string} [status]
 * @property {number} [filled]
 * @property {number} [average]
 * @property {string} [message]
 * @property {string} [error]
 * @property {string} [note]
 * @property {boolean} [uncertain]
 * @property {string} [uncertainSince]
 * @property {string} [skipped]
 * @property {number} [moves]
 * @property {Stop[]} [more]
 */

/** An order that closes (part of) a ready shot. @typedef {{ orderId: string, quantity: number, price: number | null, at: number, status: string, filled: number, average?: number, message?: string, n?: number, why?: string, done?: string, error?: string, stopTo?: number }} Close */
/** Half of a ready shot booked. @typedef {Close & { rest: number, held: number, stopTo: number, moved?: boolean }} Half */

/** One order of a card. Before Confirm: what it will be; after it: what became of it.
 * @typedef {object} Leg
 * @property {number} n
 * @property {string} action "place", "exit", "modify" or "cancel"
 * @property {string} [exchange]
 * @property {string} [product]
 * @property {string} symbol
 * @property {string} [name]
 * @property {string} side
 * @property {string} role
 * @property {string} [roleText]
 * @property {number} quantity
 * @property {string} [how]
 * @property {string} type
 * @property {number | null} price
 * @property {number | null} trigger
 * @property {string} variety
 * @property {{ legs: number, legQty: number } | null} [iceberg]
 * @property {number | null} [last]
 * @property {number} [value]
 * @property {number} [position]
 * @property {Stop | null} [stop]
 * @property {number} [pnl]
 * @property {string} [orderId]
 * @property {Terms} [before]
 * @property {Terms} [after]
 * @property {string} [tag]
 * @property {boolean} [guard]
 * @property {boolean} [ok]
 * @property {string} [status]
 * @property {number} [filled]
 * @property {number} [average]
 * @property {string} [message]
 * @property {string} [note]
 * @property {string} [error]
 * @property {boolean} [uncertain]
 * @property {string} [uncertainSince]
 * @property {string} [lostAnswer]
 * @property {boolean} [trying]
 * @property {number} [partAt]
 * @property {Half} [half]
 * @property {Close} [close]
 * @property {string} [withdrawn]
 */
/** A leg that changes a waiting order. @typedef {Leg & { orderId: string, before: Terms, after: Terms }} ModifyLeg */

/** A ready shot's leg: it always has its stop. @typedef {Leg & { stop: Stop }} ShotLeg */
/** The part of a leg a change needs. @typedef {Pick<ModifyLeg, "symbol" | "orderId" | "before" | "after"> & Partial<Leg>} Change */

/** What a control card switches. @typedef {{ type: string, on?: boolean, symbol?: string, tightness?: string, set?: Record<string, number | null>, price?: number, dir?: string, action?: string, targetPct?: number, stopPct?: number }} Control */

/** A card: what is shown to be confirmed, and what became of it.
 * @typedef {object} Card
 * @property {string} id
 * @property {string} [tag]
 * @property {string} kind
 * @property {string} title
 * @property {Leg[]} legs
 * @property {boolean} [short]
 * @property {Flag[]} flags
 * @property {string[]} notes
 * @property {string[]} [defaults]
 * @property {string[]} [inferred]
 * @property {number | null} [leverage]
 * @property {string} [scope]
 * @property {boolean} [opens]
 * @property {string} [exchange]
 * @property {string} [product]
 * @property {boolean} simulated
 * @property {number} value
 * @property {string} confirm
 * @property {string[]} confirmWhy
 * @property {string} confirmText
 * @property {Check[]} checks
 * @property {string} createdAt
 * @property {string} expiresAt
 * @property {string} status
 * @property {Call[]} [calls]
 * @property {string} [chatId]
 * @property {string} [message]
 * @property {string} [by]
 * @property {string} [confirmedAt]
 * @property {string} [confirmedBy]
 * @property {string} [sentAt]
 * @property {string} [result]
 * @property {string} [failure]
 * @property {boolean} [uncertain]
 * @property {string} [replacedBy]
 * @property {string} [replaces]
 * @property {{ needed: number, available: number | null, source: string, charges?: number | null }} [margin]
 * @property {{ price: number, from: string, risk: number }} [stopHint]
 * @property {Flag[]} [advice]
 * @property {{ id: string, touch: number | null }} [shot]
 * @property {Control} [control]
 * @property {string[]} [lines]
 * @property {{ label: string, href: string } | null} [link]
 */

/** @typedef {{ symbol: string, name: string, leverage?: number | null, marginPct?: number | null, how?: string }} Candidate */
/** @typedef {{ type: "card", card: Card, about?: undefined, text?: undefined, options?: undefined, code?: undefined, candidates?: undefined }} CardAnswer */
/** @typedef {{ type: "question", about: string, text: string, options: string[], candidates?: Candidate[], card?: undefined, code?: undefined }} AskAnswer */
/** @typedef {{ type: "refusal", code: string, text: string, candidates?: Candidate[], card?: undefined, about?: undefined, options?: undefined }} NoAnswer */
/** What a prepared request comes to: a card, a question back, or a refusal. @typedef {CardAnswer | AskAnswer | NoAnswer} Prepared */
/** @typedef {{ about: string, text: string, options: string[], from?: string }} Question */
/** @typedef {{ kind: string, label?: string, href?: string, [more: string]: unknown }} Link */

/** An open position, Zerodha's or the paper book's.
 * @typedef {Partial<import("./trading").Position> & { exchange: string, symbol: string, product: string, quantity: number, average: number, last: number, simulated?: boolean }} Held */
/** A day's order, Zerodha's or the paper book's.
 * @typedef {Omit<Partial<import("./trading").Order>, "side" | "type" | "price" | "trigger"> & { id: string, status: string, exchange: string, symbol: string, side: string, type: string, product: string, quantity: number, filled: number, price: number | null, trigger: number | null, tag: string, uncertain?: boolean, simulated?: boolean }} Waiting */
/** An order's news. @typedef {{ at?: string, id: string, status: string, symbol?: string, side?: string, filled?: number, quantity?: number, average?: number, message?: string, simulated?: boolean }} Update */

/** Zerodha's or the paper book, behind the same six calls.
 * @typedef {object} Book
 * @property {string} kind
 * @property {() => Promise<Held[]>} positions
 * @property {() => Promise<Waiting[]>} orders
 * @property {() => Promise<{ equity?: { net: number | null, available?: object, used?: Record<string, number | undefined> } | null, simulated?: boolean }>} funds
 * @property {(leg: Leg, card: Card, ref: string, by: string, how?: { reduceOnly?: boolean, ownStop?: boolean }) => Promise<Answer>} place
 * @property {(leg: Pick<Leg, "symbol" | "quantity" | "type" | "price"> & Partial<Leg>, card: Card, ref: string, by: string) => Promise<Answer>} exit
 * @property {(leg: Change, card: Card, ref: string, by: string) => Promise<Answer>} modify
 * @property {(leg: { orderId: string, variety?: string, symbol?: string }, card: Card, ref: string, by: string, asked?: boolean) => Promise<Answer>} cancel
 */
/** @typedef {{ orderId?: string, stopsWithdrawn?: string[], targetsWithdrawn?: string[], repeated?: boolean, stepped?: { step: number, moved: { field: string, from: number, to: number }[] } }} Answer */

/** The JSON schema of a tool. @typedef {{ type?: string, description?: string, enum?: string[], anyOf?: Schema[], items?: Schema, properties?: Record<string, Schema>, required?: string[], additionalProperties?: boolean }} Schema */
/** The words the model wants remembered. @typedef {{ kind: string, phrase: string, symbol: string, shares?: number | null }} Offer */

module.exports = {};
