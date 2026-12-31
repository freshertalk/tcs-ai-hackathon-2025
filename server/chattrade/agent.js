"use strict";
// Chat Trade · one owner message, answered by the model with tools (docs/architecture/28-chat-trade.md, sections 2 and 9).
//
// The loop: send the transcript → the model answers with text, or with tool calls → every call is checked against its schema
// (a call that does not fit is answered as an error and never acted on) → read tools are answered with facts → write tools
// are answered by the deterministic checks (a card, a server question, or a refusal) → the next round. The turn ends as
// soon as a card, a question or a decline exists, or the model answers in words. At most MAX_ROUNDS rounds.
//
// A failure of the model (an outage, a timeout, a refusal, no key, no credit) ends the turn with NOTHING prepared: the
// transcript is put back as it was before the message, and the caller says so. Nothing here ever guesses on its own.

const { TOOLS, checkCall } = require("./tools");
const { userBlock } = require("./prompt");

const MAX_ROUNDS = 6;
const MAX_WRITES = 4; // write calls acted on in one message (several stocks at once); more are refused
const NEUTRAL_TOOLS = TOOLS.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));

class TurnError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "model_failed", /** @type {Error | null} */ cause = null) {
    super(message);
    this.code = code;
    this.cause = cause;
  }
}

/** A promise that gives up after `ms` (the model is slow: nothing is guessed meanwhile). */
function within(/** @type {Promise<unknown>} */ promise, /** @type {number} */ ms, /** @type {string} */ what) {
  /** @type {NodeJS.Timeout | null} */ let timer = null;
  const gate = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new TurnError(`${what} did not answer within ${Math.round(ms / 1000)} seconds.`, "timeout")), ms);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise, gate]).finally(() => clearTimeout(timer));
}

const text = (/** @type {string | Shape} */ x) => (typeof x === "string" ? x : JSON.stringify(x));

/**
 * @param client     an engine client with turn() (ai.toolClient())
 * @param chat - { system, transcript } — the transcript is extended in place on success
 * @param message    the owner's own typed words
 * @param facts      for the server block: { clock, mode, aliases, sizes, defaults, locked }
 * @param handlers - { read(name, input) → object, write(name, input) → { type, card | text | … } }
 * @param opts - { effort, roundMs, totalMs, log(entry) }
 * Returns { text, cards: [card], question, decline, offer, rounds, calls, usage, model, ms }
 */
async function runTurn(/** @type {RunTurnArgs} */ { client, chat, message, facts, handlers, opts = {} }) {
  const started = Date.now();
  const roundMs = opts.roundMs || 30000;
  const totalMs = opts.totalMs || 90000;
  const mark = chat.transcript.length;
  /** @type {Out} */ const out = { text: "", cards: [], question: null, decline: null, offer: null, links: [], handoff: null, rounds: 0, calls: [], usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 }, model: client.spec ? client.spec.model : "", ms: 0, refusals: [] };
  chat.transcript.push({ role: "user", text: userBlock(message, facts) });
  let writes = 0;
  try {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const left = totalMs - (Date.now() - started);
      if (left <= 0) throw new TurnError(`The model took longer than ${Math.round(totalMs / 1000)} seconds in all.`, "timeout");
      out.rounds += 1;
      let r;
      try {
        r = await within(client.turn({ system: chat.system, transcript: chat.transcript, tools: NEUTRAL_TOOLS, effort: opts.effort || "medium", maxTokens: 4000 }), Math.min(roundMs, left), "The model");
      } catch (err) {
        if (err instanceof TurnError) throw err;
        throw new TurnError(err && err.message ? err.message : "The model could not be reached.", (err && err.code) || "model_failed", err);
      }
      for (const k of Object.keys(out.usage)) out.usage[k] += (r.usage && r.usage[k]) || 0;
      if (r.servedBy) out.model = r.servedBy;
      chat.transcript.push({ role: "assistant", provider: r.provider, text: r.text || "", calls: r.calls || [], raw: r.raw || null });
      if (opts.log) opts.log({ kind: "model", round: out.rounds, text: r.text || "", calls: (r.calls || []).map((/** @type {{ id: string, name: string, input: Input }} */ c) => ({ name: c.name, input: c.input })) });
      if (r.stop !== "tools" || !(r.calls || []).length) {
        out.text = r.text || "";
        break;
      }
      /** @type {{ id: string, content: string, isError: boolean }[]} */ const results = [];
      let ends = false;
      for (const call of r.calls) {
        out.calls.push({ name: call.name, input: call.input });
        const answer = (/** @type {string | Shape} */ content, /** @type {boolean} */ isError = false) => results.push({ id: call.id, content: text(content), isError });
        const shape = checkCall(call.name, call.input);
        if (!shape.ok) {
          answer(`This call does not fit the tool's schema, so nothing was done: ${shape.errors.slice(0, 4).join("; ")}.`, true);
          if (opts.log) opts.log({ kind: "bad_call", name: call.name, errors: shape.errors.slice(0, 6) });
          continue;
        }
        const name = call.name;
        // a question or a "no" without words would be an empty bubble: the model is told, and says it again (1 Jan 2027)
        const unsaid = { ask_user: "question", decline: "message" }[name];
        if (unsaid && !String(call.input[unsaid] || "").trim()) {
          answer(`"${unsaid}" is empty, so nothing was shown to the trader. Call ${name} again with the words.`, true);
          continue;
        }
        try {
          if (name === "ask_user") {
            out.question = { about: call.input.about, text: call.input.question, options: [...new Set((call.input.options || []).map((/** @type {string} */ o) => String(o).trim()).filter(Boolean))].slice(0, 4), from: "model" };
            answer("The question is shown to the trader with the answers as buttons. Wait for their reply.");
            ends = true;
          } else if (name === "decline") {
            out.decline = { reason: call.input.reason, text: call.input.message };
            answer("Shown to the trader. Nothing was prepared.");
            ends = true;
          } else if (name === "remember") {
            out.offer = { kind: call.input.kind, phrase: call.input.phrase, symbol: call.input.symbol, shares: call.input.shares };
            answer("A 'Remember this?' button is shown. Nothing is saved unless the trader presses it.");
          } else if (name === "open_screen") {
            // 11 Dec 2026: a button to one of the desk's screens (it opens nothing by itself)
            const link = handlers.link ? handlers.link(call.input) : null;
            if (link) {
              if (out.links.length < 4 && !out.links.some((l) => l.href === link.href)) out.links.push(link);
              answer(`A button that opens ${link.label} is shown under your answer. It opens nothing by itself.`);
            } else answer("That screen is not available here.", true);
          } else if (name === "ask_analyst") {
            // 11 Dec 2026: a question of analysis goes to TradeAI's analyst, whose answer follows in the same chat
            out.handoff = { to: "analyst", question: (String(call.input.question || "").trim() || message).slice(0, 1500) };
            answer("Handed to the analyst: their answer follows in the same chat. Say nothing more.");
            ends = true;
          } else if (shape.tool.write) {
            writes += 1;
            if (writes > MAX_WRITES) {
              answer(`At most ${MAX_WRITES} orders can be prepared from one message. Ask the trader to send the rest separately.`, true);
              continue;
            }
            const res = await handlers.write(name, call.input);
            if (opts.log) opts.log({ kind: "check", name, input: call.input, result: res.type, code: res.code || "", text: res.text || (res.card ? res.card.title : ""), cardId: res.card ? res.card.id : "" });
            if (res.type === "card") {
              out.cards.push(res.card);
              answer(res.card.kind === "control" ? `Card ${res.card.id} is shown to the trader: ${res.card.title}. Nothing changes until they press Confirm on it.` : `Card ${res.card.id} is shown to the trader: ${res.card.title}.${res.card.simulated ? " SIMULATED (paper mode)." : ""} Nothing is sent until they press Confirm on it.`);
              ends = true;
            } else if (res.type === "question") {
              out.question = { about: res.about, text: res.text, options: res.options, from: "server" };
              answer(`The server did not prepare this order and asked the trader instead: "${res.text}" (answers: ${res.options.join(" / ")}). Wait for their reply.`);
              ends = true;
            } else {
              out.refusals.push({ code: res.code, text: res.text });
              answer(`Refused by the server, nothing prepared (${res.code}): ${res.text}`, true);
            }
          } else {
            const data = await handlers.read(name, call.input);
            answer(data);
          }
        } catch (err) {
          answer(`The server could not answer this call: ${err && err.message ? err.message : err}. Nothing was done.`, true);
          if (opts.log) opts.log({ kind: "tool_error", name, error: err && err.message ? err.message : String(err) });
        }
      }
      chat.transcript.push({ role: "tool", results });
      if (ends) {
        out.text = r.text || "";
        break;
      }
      if (round === MAX_ROUNDS - 1) out.text = r.text || "";
    }
  } catch (err) {
    chat.transcript.length = mark; // the message never happened, as far as the model will know
    throw err;
  }
  if (!String(out.text || "").trim() && !out.cards.length && !out.question && !(out.decline && out.decline.text) && !out.handoff && !out.links.length) {
    out.text = out.refusals.length ? `I could not prepare that: ${out.refusals[out.refusals.length - 1].text}` : out.rounds >= MAX_ROUNDS ? "I could not finish that in time. Nothing was prepared; please say it again, more simply." : out.offer ? "" : "The model gave no answer. Nothing was prepared; please say it again.";
  }
  out.text = truth(out);
  out.ms = Date.now() - started;
  return out;
}

// 1 Jan 2027: the model is told never to say that an order is placed. If it does, the trader could look away from a card that still waits
// for the press, or believe in an order that was refused. These read the MODEL's words, never the trader's.
const DONE = /\b(?:order|trade|position|stop(?:[- ]?loss)?|exit|shares?|it|i(?:'ve| have)?|has been|have been|been|successfully)\b[^.!?\n]{0,50}\b(?:placed|sent|executed|filled|cancell?ed|closed|exited|bought|sold|squared off|modified)\b|\b(?:ho ga(?:ya|yi|ye)|kar di(?:ya|ye)|laga di(?:ya|ye)|lag ga(?:ya|ye)|bech di(?:ya|ye)|kharid li(?:ya|ye)|bhej di(?:ya|ye))\b|(?:हो गया|हो गए|कर दिया|लगा दिया|लग गया|बेच दिया|खरीद लिया|भेज दिया)/i;
const NOT_DONE = /\b(?:no|not|nothing|never|cannot|can't|couldn't|won't|wasn't|isn't|until|once|when|after|before|if|will|would|nahi|nahin|mat|jab|agar)\b|नहीं|जब|अगर/i;
const saysDone = (/** @type {string} */ t) => String(t || "").split(/(?<=[.!?।\n])\s*/).some((x) => DONE.test(x) && !NOT_DONE.test(x));
const READS = new Set(["get_orders", "get_positions", "get_protection"]); // what can tell of an order that was really placed

/** The model's words, with the server's own line under them when they say that something was done and nothing was. */
function truth(/** @type {Out} */ out) {
  if (!saysDone(out.text)) return out.text;
  if (out.cards.length) return `${out.text}\n\nNot done yet: nothing happens before you press Confirm on the card.`;
  // an account that was read may well hold orders that were placed: only a turn that did not read it, or was refused, is corrected
  if (out.refusals.length) return `${out.text}\n\nNothing was prepared or sent by this message: ${out.refusals[out.refusals.length - 1].text}`;
  if (!out.calls.some((c) => READS.has(c.name))) return `${out.text}\n\nNothing was prepared or sent by this message.`;
  return out.text;
}

module.exports = { runTurn, TurnError, MAX_WRITES };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./clock").ClockForOut} ClockForOut */
/** @typedef {import("./controls").CardCard} CardCard */
/** @typedef {import("./controls").ScreenLinkOut} ScreenLinkOut */
/** @typedef {import("./engine").CloneOut} CloneOut */
/** @typedef {import("./engine").NewChatOut} NewChatOut */
/** @typedef {import("./engine").ReadOpenRow} ReadOpenRow */
/** @typedef {import("./tools").NullableOut} NullableOut */
/** @typedef {import("./validate").FinishCard} FinishCard */
/** @typedef {{ open?: ReadOpenRow[], closedToday?: unknown[], dayPnl?: number, note?: string, ok?: boolean }} Shape */
/** @typedef {{ clock: ClockForOut, mode: string, locked: boolean, defaults: { entryType: string, exitType: string }, aliases: unknown[], sizes: unknown[], context: unknown[] }} Facts */
/** @typedef {{ on?: boolean, symbol?: string | null, price?: number | null, direction?: string | null, action?: string, target_percent?: number, stop_percent?: null, tightness?: string, side?: string, purpose?: string, quantity_mode?: string, quantity_value?: number, order_type?: string | null, trigger_price?: number | null, iceberg_legs?: number | null, stop_loss_trigger?: number | null, inferred_fields?: string[], order_id?: string | null, new_price?: number | null, new_trigger_price?: number | null, new_quantity?: number | null, new_order_type?: NullableOut | null, scope?: string, percent?: number | null, screen?: string, question?: string, about?: string, options: string[], product?: string, exchange?: string, validity?: string, reason?: string, message?: string }} Input */
/** @typedef {{ type: string, card: FinishCard | CardCard, code?: string, text?: string, about?: string, options: string[], candidates?: { symbol: string, name: string, leverage: number, marginPct: number, how: string }[] }} Write */
/** @typedef {{ read: (name: string, input: { symbol?: string, which?: string }) => Promise<unknown>, link: (input: { screen: string, symbol: string }) => ScreenLinkOut, write: (name: string, input: Input) => Promise<Write> }} Handlers */
/** @typedef {{ effort: string, roundMs: number, totalMs: number, log: (e: Shape2) => unknown }} Opts */
/** @typedef {{ kind: string, round?: number, text?: string, calls?: { name: string, input: Input }[], name?: string, input?: Input, result?: string, code?: string, cardId?: string, errors?: string[] }} Shape2 */
/** @typedef {{ client: { spec: { providerId: string, model: string, name: string }, turn: Function }, chat: NewChatOut | CloneOut, message: string, facts: Facts, handlers: Handlers, opts?: Opts }} RunTurnArgs */
/** @typedef {{ text: string, cards: (FinishCard | CardCard)[], question: Question | null, decline: { reason: string, text: string } | null, offer: null, links: ScreenLinkOut[], handoff: { to: string, question: string } | null, rounds: number, calls: { name: string, input: Input }[], usage: { inputTokens: number, outputTokens: number, cacheReadTokens: number }, model: string, ms: number, refusals: { code: string, text: string }[] }} Out */
/** @typedef {{ about: string, text: string, options: string[], from: string }} Question */
