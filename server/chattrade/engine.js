"use strict";
// Chat Trade · the engine (docs/architecture/28-chat-trade.md, sections 6 to 10).
//
//   owner's typed message ─► agent.js (the model, with tools) ─► validate.js (pure checks) ─► money checks (Zerodha's margin
//   calculator, the desk's limits, the Risk Guardian) ─► a CARD ─► the owner's press ─► everything checked again ─► the
//   trading service (Trading ON) or the paper book (Trading OFF, SIMULATED) ─► order updates streamed back into the chat
//   ─► a filled entry handed to the Risk Guardian.
//
// Rules that hold whatever the model says:
//   · Exchange NSE and product MIS are written by this code. Nothing else can be sent.
//   · Orders come only from POST /api/admin/chattrade/message (the owner's typed words) and are sent only by
//     POST …/cards/:id/confirm (the owner's press). No other part of the server can start a turn or confirm a card.
//   · A card lives for a minute. On Confirm everything is read and checked again; a material change gives a new card.
//   · Every leg is sent with the card's own tag and a request reference made from the card and the leg: a double press or a
//     retried request finds the first answer, and an answer lost on the way is found again in the order book by its tag.
//   · The Risk Guardian's own orders (tag RG…) are never changed or cancelled from chat, except by the kill switch.
//   · The model failing (down, slow, no key, no credit) prepares nothing. The chat says so and points to the manual panel.
//   · Every step is written to an append-only audit log, each line chained to the one before by its hash.

const crypto = require("node:crypto");
const { InstrumentMaster } = require("./master");
const { clockFor } = require("./clock");
const V = require("./validate");
const { runTurn, TurnError } = require("./agent");
const { systemPrompt } = require("./prompt");
const { PaperBook } = require("./paper");
const { VERSION } = require("./tools");
const { INTERNAL } = require("../trading/service");

const STATE = "chattrade/settings.json";
const CHATS = "ct_chats";
const CARDS = "ct_cards";
const LEARN = "ct_learning";
const AUDIT = "chattrade/audit";
const MAX_TEXT = 1500;
const MAX_TRANSCRIPT = 220; // entries; a longer conversation is closed and a new one begun
const KEEP_CHATS = 200;
const TERMINAL = new Set(["COMPLETE", "REJECTED", "CANCELLED"]);
const OPENING = new Set(["long", "add_long", "short", "add_short"]);
const PANEL = "/vdesk/trading"; // the manual order panel

class ChatTradeError extends Error {
  constructor(message, code = "invalid", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const rs = (x) => `₹${(Math.round(Number(x) * 100) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const id8 = () => crypto.randomBytes(6).toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const median = (xs) => {
  const a = xs.filter((x) => x > 0).sort((p, q) => p - q);
  return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0;
};

/** Is this failure a definite refusal (nothing was sent), or might the order have reached Zerodha? */
const definite = (err) => Boolean(err && (err.code === "kite_refused" || err.code === "trading_off" || err.code === "not_connected" || err.code === "over_limit" || err.code === "risk_locked" || err.code === "unconfirmed" || err.code === "no_position" || err.code === "rg_rejected" || err.code === "no_price" || err.code === "invalid" || err.code === "paper_refused" || err.code === "not_pending" || err.code === "unknown_order" || err.code === "bad_quantity" || (Number.isInteger(err.status) && err.status >= 400 && err.status < 500)));

class ChatTrade {
  /**
   * @param trading       the TradingService (the site's own Zerodha connection)
   * @param ai            the AiService (toolClient())
   * @param riskGuardian  the Risk Guardian engine, or null
   * @param fetchImpl     for Zerodha's public intraday list
   * @param publish       () → tells open pages to read again
   */
  constructor({ docs, market, trading, ai, riskGuardian = null, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console, publish = () => {}, toolClient = null }) {
    this.docs = docs;
    this.market = market;
    this.trading = trading;
    this.ai = ai;
    // the model client: the AI service's (Anthropic or OpenAI, through the AI Engine); a test hands in a scripted one
    this._toolClient = toolClient || ((spec) => this.ai.toolClient(spec));
    this.riskGuardian = riskGuardian;
    this.now = now;
    this.log = log;
    this.publish = publish;
    this._manual = false;
    this._timers = [];
    this._busy = new Set();
    this._health = { fails: [], lastOk: null, lastError: "" };
    const saved = docs.read(STATE, null) || {};
    this._st = { settings: { ...V.DEFAULT_SETTINGS, ...(saved.settings || {}) }, aliases: Array.isArray(saved.aliases) ? saved.aliases : [], lock: saved.lock || null, eod: saved.eod || null, changedAt: saved.changedAt || null, changedBy: saved.changedBy || "" };
    this._chats = new Map(
      docs
        .items(CHATS)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, KEEP_CHATS)
        .map((c) => [c.id, clone(c)])
    );
    const today = this._day();
    this._cards = new Map(
      docs
        .items(CARDS)
        .filter((c) => String(c.createdAt || "").slice(0, 10) >= this._dayBefore(today, 7))
        .map((c) => [c.id, clone(c)])
    );
    this._legsByOrder = new Map();
    for (const c of this._cards.values()) for (const l of c.legs || []) this._track(l, c);
    const last = docs.tail(AUDIT, 1)[0];
    this._lastHash = last && last.hash ? last.hash : "";
    this._seq = last && Number.isInteger(last.seq) ? last.seq : 0;
    this.master = new InstrumentMaster({ market, docs, fetchImpl, now, log, settings: () => this.settings() });
    this.paper = new PaperBook({
      docs,
      now,
      capital: () => this.settings().paperCapital,
      quotes: async (symbols) => ((await market.quotes(symbols)) || {}).quotes || {},
      leverage: async (symbol) => {
        try {
          const r = await this.master.resolve(symbol);
          return r.entry ? r.entry.lev : null;
        } catch (_) {
          return null;
        }
      },
      onUpdate: (u) => this._onUpdate(u, "paper"),
    });
    this._unsub = null;
  }

  /* ================================================================================================ running */

  /** Order updates from the trading service. Never breaks the server's start: a failed subscription is tried again on the next press. */
  _subscribe() {
    if (this._unsub || !this.trading || typeof this.trading.stream !== "function") return;
    try {
      this.trading.status(); // stream() reads it after adding the listener: a failure there would leave a listener with no handle
      this._unsub = this.trading.stream((ev) => ev && ev.type === "order" && ev.update && this._onUpdate(ev.update, "live"));
    } catch (err) {
      this._unsub = null;
      this.log.error("[chattrade] order updates could not be followed yet:", err && err.message ? err.message : err);
    }
  }

  /** In the server: order updates, the paper book's market look every 3 s, and the end-of-day duties every 15 s. */
  start() {
    this._subscribe();
    const every = (ms, fn) => {
      const t = setInterval(() => fn().catch((err) => this.log.error("[chattrade]", err && err.message ? err.message : err)), ms);
      if (t.unref) t.unref();
      this._timers.push(t);
    };
    every(3000, async () => {
      if (this.paper.hasWaiting()) await this.paper.tick();
    });
    every(15000, () => this.eodTick());
  }

  /** In tests: no timers; the test calls eodTick(), paperTick() and refresh() itself. */
  manual() {
    this._manual = true;
    this._subscribe();
  }

  stop() {
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    if (this._unsub) this._unsub();
    this._unsub = null;
  }

  paperTick() {
    return this.paper.tick();
  }

  /* ================================================================================================ state */

  _day() {
    return clockFor(this.now()).date;
  }

  _dayBefore(day, n) {
    return new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  }

  _save() {
    this.docs.write(STATE, this._st);
  }

  settings() {
    return { ...this._st.settings };
  }

  /** The owner's settings, each held to its range. */
  setSettings(input = {}, by = "") {
    const s = { ...this._st.settings };
    const num = (k, lo, hi, int = false) => {
      if (input[k] === undefined) return;
      const v = Number(input[k]);
      if (!Number.isFinite(v) || v < lo || v > hi || (int && !Number.isInteger(v))) throw new ChatTradeError(`${k} must be a number from ${lo} to ${hi}.`);
      s[k] = v;
    };
    const bool = (k) => {
      if (input[k] !== undefined) s[k] = Boolean(input[k]);
    };
    const pick = (k, list) => {
      if (input[k] === undefined) return;
      if (!list.includes(input[k])) throw new ChatTradeError(`${k} must be one of ${list.join(", ")}.`);
      s[k] = input[k];
    };
    pick("provider", ["auto", "anthropic", "openai"]);
    if (input.model !== undefined) {
      const m = String(input.model || "").trim();
      if (m && !/^[A-Za-z0-9._:/-]{2,80}$/.test(m)) throw new ChatTradeError("That is not a model id.");
      s.model = m;
    }
    pick("effort", ["low", "medium", "high"]);
    pick("entryType", ["MARKET", "LIMIT"]);
    pick("exitType", ["MARKET", "LIMIT"]);
    bool("etfs");
    bool("fastConfirm");
    bool("autoSquareOff");
    num("fastMax", 0, 500000);
    num("largeValue", 10000, 50000000);
    num("largeTimesUsual", 2, 50);
    num("limitFarPct", 0.5, 20);
    num("entryCutoffMin", 5, 120, true);
    num("warnMin", 2, 60, true);
    num("squareOffMin", 1, 30, true);
    num("paperCapital", 10000, 100000000);
    num("cardSeconds", 20, 300, true);
    num("modelTimeoutSec", 10, 120, true);
    if (s.squareOffMin >= s.warnMin) throw new ChatTradeError("The warning must come before the square-off: warnMin must be larger than squareOffMin.");
    if (s.entryCutoffMin < s.squareOffMin) throw new ChatTradeError("New entries must stop before the square-off: entryCutoffMin must be at least squareOffMin.");
    this._st.settings = s;
    this._st.changedAt = new Date(this.now()).toISOString();
    this._st.changedBy = by;
    this._save();
    this._audit("settings", { settings: s }, by);
    this.publish();
    return this.settings();
  }

  clock() {
    const s = this.settings();
    return clockFor(this.now(), { entryCutoffMin: s.entryCutoffMin, warnMin: s.warnMin, squareOffMin: s.squareOffMin });
  }

  mode() {
    try {
      return this.trading.status().enabled ? "live" : "paper";
    } catch (_) {
      return "paper";
    }
  }

  _rgMode() {
    try {
      return this.riskGuardian ? this.riskGuardian.settings().mode : "off";
    } catch (_) {
      return "off";
    }
  }

  _rgLive() {
    return this._rgMode() === "live";
  }

  _locked() {
    const l = this._st.lock;
    return Boolean(l && l.day === this._day());
  }

  _book(mode) {
    return mode === "live" ? this._liveBook() : this._paperBook();
  }

  _liveBook() {
    const t = this.trading;
    const und = (x) => (x === null || x === undefined ? undefined : x);
    return {
      kind: "live",
      positions: async () => (await t.positions()).net,
      orders: () => t.orders(),
      funds: () => t.funds(),
      place: (leg, card, ref, by) =>
        t.place(
          {
            [INTERNAL]: true,
            exchange: V.EXCHANGE,
            product: V.PRODUCT,
            symbol: leg.symbol,
            side: leg.side,
            type: leg.type,
            quantity: leg.quantity,
            price: und(leg.price),
            trigger: und(leg.trigger),
            variety: leg.variety || "regular",
            icebergLegs: leg.iceberg ? leg.iceberg.legs : undefined,
            validity: "DAY",
            tag: card.tag,
            confirm: true,
            clientRef: ref,
            refPrice: und(leg.last),
          },
          by
        ),
      exit: (leg, card, ref, by) => t.exit({ confirm: true, clientRef: ref, exchange: V.EXCHANGE, symbol: leg.symbol, product: V.PRODUCT, quantity: leg.quantity, type: leg.type === "LIMIT" ? "LIMIT" : "MARKET", price: und(leg.price), tag: card.tag }, by),
      modify: (leg, card, ref, by) =>
        t.modify(
          leg.variety || "regular",
          leg.orderId,
          {
            confirm: true,
            clientRef: ref,
            ...(leg.after.type !== leg.before.type ? { type: leg.after.type } : {}),
            ...(leg.after.quantity !== leg.before.quantity ? { quantity: leg.after.quantity } : {}),
            ...(leg.after.price !== null && leg.after.price !== leg.before.price ? { price: leg.after.price } : {}),
            ...(leg.after.trigger !== null && leg.after.trigger !== leg.before.trigger ? { trigger: leg.after.trigger } : {}),
            refPrice: und(leg.last),
          },
          by
        ),
      cancel: (leg, card, ref, by) => t.cancel(leg.variety || "regular", leg.orderId, { clientRef: ref }, by),
    };
  }

  _paperBook() {
    const p = this.paper;
    return {
      kind: "paper",
      positions: () => p.positions(),
      orders: () => p.orders(),
      funds: () => p.funds(),
      place: (leg, card) => p.place({ symbol: leg.symbol, side: leg.side, type: leg.type, quantity: leg.quantity, price: leg.price, trigger: leg.trigger, variety: leg.variety, icebergLegs: leg.iceberg ? leg.iceberg.legs : null, tag: card.tag, opening: OPENING.has(leg.role) }),
      exit: (leg, card) => p.exit({ symbol: leg.symbol, quantity: leg.quantity, type: leg.type, price: leg.price, tag: card.tag }),
      modify: (leg) => p.modify(leg.orderId, { type: leg.after.type, quantity: leg.after.quantity, price: leg.after.price, trigger: leg.after.trigger }),
      cancel: (leg) => p.cancel(leg.orderId),
    };
  }

  async _quote(symbol) {
    try {
      const r = await this.market.quotes([symbol]);
      return (r && r.quotes && r.quotes[symbol]) || null;
    } catch (_) {
      return null;
    }
  }

  _usual() {
    const vals = [...this._cards.values()].filter((c) => c.kind === "entry" && ["sent", "done", "partly"].includes(c.status)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 20).map((c) => c.value);
    return median(vals);
  }

  /* ================================================================================================ audit */

  _audit(kind, data = {}, by = "") {
    try {
      this._seq += 1;
      const entry = { at: new Date(this.now()).toISOString(), seq: this._seq, v: VERSION, kind, by: by || "", ...clone(data) };
      const prev = this._lastHash;
      const hash = sha(prev + JSON.stringify(entry));
      this.docs.append(AUDIT, { ...entry, prev, hash });
      this._lastHash = hash;
    } catch (err) {
      this.log.error("[chattrade] the audit log could not be written:", err && err.message ? err.message : err);
    }
  }

  /** The audit log, newest first, with a check that each line still follows the one before. */
  audit(limit = 200) {
    const rows = this.docs.tail(AUDIT, Math.min(2000, Math.max(1, limit)));
    let ok = true;
    for (let i = 1; i < rows.length; i += 1) {
      const { prev, hash, ...entry } = rows[i];
      if (prev !== rows[i - 1].hash || sha(prev + JSON.stringify(entry)) !== hash) ok = false;
    }
    return { intact: ok, rows: rows.reverse() };
  }

  /* ================================================================================================ chats */

  _newChat(by) {
    const examples = this.docs
      .items(LEARN)
      .filter((x) => x.promoted)
      .map((x) => ({ message: x.message, meant: x.meant }));
    const now = new Date(this.now()).toISOString();
    const chat = { id: `t${id8()}`, by, startedAt: now, updatedAt: now, title: "", system: systemPrompt(examples), transcript: [], messages: [], v: VERSION };
    this._chats.set(chat.id, chat);
    return chat;
  }

  _saveChat(chat) {
    chat.updatedAt = new Date(this.now()).toISOString();
    this.docs.putItems(CHATS, [chat]);
  }

  _saveCard(card) {
    this._cards.set(card.id, card);
    this.docs.putItems(CARDS, [card]);
  }

  _track(leg, card) {
    for (const id of [leg.orderId, leg.stop && leg.stop.orderId].filter(Boolean)) {
      const list = this._legsByOrder.get(id) || [];
      if (!list.some((x) => x.cardId === card.id && x.n === leg.n)) list.push({ cardId: card.id, n: leg.n });
      this._legsByOrder.set(id, list);
    }
  }

  chats(by) {
    return [...this._chats.values()]
      .filter((c) => !by || c.by === by)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, 50)
      .map((c) => ({ id: c.id, title: c.title || "New chat", startedAt: c.startedAt, updatedAt: c.updatedAt, messages: c.messages.length }));
  }

  /** A card as a page sees it (the model's raw call is kept out). */
  cardView(card) {
    if (!card) return null;
    const { calls, ...rest } = card;
    return clone(rest);
  }

  chatView(chat) {
    if (!chat) return null;
    return {
      id: chat.id,
      title: chat.title || "New chat",
      startedAt: chat.startedAt,
      updatedAt: chat.updatedAt,
      messages: chat.messages.map((m) => ({ ...clone(m), cards: (m.cards || []).map((id) => this.cardView(this._cards.get(id))).filter(Boolean) })),
    };
  }

  chat(id, by) {
    const c = this._chats.get(String(id || ""));
    if (!c || (by && c.by !== by)) throw new ChatTradeError("There is no such chat.", "not_found", 404);
    return this.chatView(c);
  }

  newChat(by) {
    const c = this._newChat(by);
    this._saveChat(c);
    this.publish();
    return this.chatView(c);
  }

  _say(chat, role, text, extra = {}) {
    const m = { id: `m${id8()}`, at: new Date(this.now()).toISOString(), role, text: String(text || ""), ...extra };
    chat.messages.push(m);
    return m;
  }

  _latestChat(by) {
    return [...this._chats.values()].filter((c) => !by || c.by === by).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
  }

  /* ================================================================================================ status */

  _modelState() {
    const s = this.settings();
    try {
      const c = this._toolClient({ provider: s.provider, model: s.model });
      const recent = this._health.fails.filter((t) => this.now() - t < 5 * 60000);
      return { ready: true, provider: c.spec.providerId, providerName: c.spec.name, model: c.spec.model, down: recent.length >= 2, lastError: recent.length ? this._health.lastError : "" };
    } catch (err) {
      return { ready: false, reason: err && err.message ? err.message : "The model is not set up." };
    }
  }

  status() {
    const s = this.settings();
    const clock = this.clock();
    const mode = this.mode();
    let trading = { enabled: false, connected: false };
    try {
      const t = this.trading.status();
      trading = { enabled: t.enabled, connected: t.connected, streaming: t.streaming };
    } catch (_) {
      /* shown as off */
    }
    const eod = this._st.eod && this._st.eod.day === clock.date ? this._st.eod : null;
    const mis = this.master._mis ? { day: this.master._mis.day, count: this.master._mis.count } : null;
    return {
      version: VERSION,
      now: this.now(), // the engine's own clock: a card's countdown on the page runs on it, not on the device's clock
      mode,
      simulated: mode !== "live",
      trading,
      guardian: this._rgMode(),
      clock,
      locked: this._locked() ? this._st.lock : null,
      settings: s,
      model: this._modelState(),
      eod: { warned: Boolean(eod && eod.warned), done: Boolean(eod && eod.done), skipped: Boolean(eod && eod.skipped), auto: s.autoSquareOff, warnAt: clock.warn.clock, squareOffAt: clock.ourSquareOff.clock },
      mis,
      aliases: this._st.aliases,
      panel: PANEL,
      waiting: [...this._cards.values()].filter((c) => c.status === "waiting" && Date.parse(c.expiresAt) > this.now()).length,
    };
  }

  /* ================================================================================================ one message */

  /**
   * The owner's typed message. The ONLY way a turn starts.
   * @returns { chat, reply }
   */
  async message({ chatId = "", text = "" } = {}, by = "") {
    const words = String(text || "").trim();
    if (!words) throw new ChatTradeError("Type an instruction or a question.");
    if (words.length > MAX_TEXT) throw new ChatTradeError(`Keep a message under ${MAX_TEXT} characters.`);
    let chat = chatId ? this._chats.get(String(chatId)) : null;
    if (chatId && (!chat || chat.by !== by)) throw new ChatTradeError("There is no such chat.", "not_found", 404);
    if (chat && chat.transcript.length > MAX_TRANSCRIPT) {
      this._say(chat, "server", "This conversation is long, so it is closed here; the next message starts a new one.");
      this._saveChat(chat);
      chat = null;
    }
    if (!chat) chat = this._newChat(by);
    if (this._busy.has(chat.id)) throw new ChatTradeError("Still answering the previous message.", "busy", 409);
    this._busy.add(chat.id);
    const mode = this.mode();
    const simulated = mode !== "live";
    try {
      const prevAsk = [...chat.messages].reverse().find((m) => m.role !== "owner");
      const ownerMsg = this._say(chat, "owner", words);
      if (!chat.title) chat.title = words.slice(0, 60);
      this._audit("message", { chatId: chat.id, messageId: ownerMsg.id, text: words, mode }, by);

      let client;
      try {
        const s = this.settings();
        client = this._toolClient({ provider: s.provider, model: s.model, timeoutMs: s.modelTimeoutSec * 1000 });
      } catch (err) {
        const reply = this._say(chat, "server", `Chat ordering is unavailable: ${err.message} Nothing was prepared. Use the manual order panel meanwhile.`, { error: "model_unavailable", link: PANEL });
        this._audit("model_unavailable", { chatId: chat.id, error: err.message }, by);
        this._saveChat(chat);
        this.publish();
        return { chat: this.chatView(chat), reply };
      }

      const s = this.settings();
      const facts = { clock: this.clock(), mode, locked: this._locked(), defaults: { entryType: s.entryType, exitType: s.exitType }, aliases: this._st.aliases.filter((a) => a.kind === "stock"), sizes: this._st.aliases.filter((a) => a.kind === "size") };
      const cards = [];
      const handlers = {
        read: (name, input) => this._read(name, input, mode),
        write: async (name, input) => {
          const res = await this._prepare(name, input, mode);
          if (res.type === "card") {
            res.card.chatId = chat.id;
            res.card.message = words;
            res.card.by = by;
            cards.push(res.card);
            this._saveCard(res.card);
          }
          return res;
        },
      };
      let out;
      try {
        out = await runTurn({ client, chat, message: words, facts, handlers, opts: { effort: s.effort, roundMs: s.modelTimeoutSec * 1000, totalMs: Math.max(60000, s.modelTimeoutSec * 3000), log: (e) => this._audit(`turn:${e.kind}`, { chatId: chat.id, ...e }, by) } });
        this._health.lastOk = this.now();
        this._health.fails = [];
      } catch (err) {
        // nothing was prepared; cards made in a round that then failed are withdrawn with it
        for (const c of cards) {
          c.status = "withdrawn";
          this._saveCard(c);
        }
        this._health.fails.push(this.now());
        this._health.lastError = err && err.message ? err.message : String(err);
        const why = err instanceof TurnError ? err.message : err && err.message ? err.message : "The model failed.";
        const reply = this._say(chat, "server", `The model did not answer (${why}). Chat ordering is paused for this message and nothing was prepared; it never guesses on its own. Try again in a moment, or use the manual order panel.`, { error: (err && err.code) || "model_failed", link: PANEL });
        this._audit("model_failed", { chatId: chat.id, error: why, code: (err && err.code) || "" }, by);
        this._saveChat(chat);
        this.publish();
        return { chat: this.chatView(chat), reply };
      }

      // several orders from one message: each is fully confirmed
      if (out.cards.length > 1) {
        for (const c of out.cards) {
          if (c.confirm !== "full") {
            c.confirm = "full";
            c.confirmWhy = [...(c.confirmWhy || []), "one message asked for several orders"];
          }
          this._saveCard(c);
        }
      }
      const reply = this._say(chat, "assistant", out.text, {
        cards: out.cards.map((c) => c.id),
        question: out.question,
        decline: out.decline,
        offer: out.offer,
        simulated,
        model: out.model,
        ms: out.ms,
      });
      // learning: an answered question that ended in a card is kept as a candidate example
      if (prevAsk && prevAsk.question && out.cards.length === 1) {
        const before = [...chat.messages].reverse().find((m) => m.role === "owner" && m.id !== ownerMsg.id);
        if (before) this._candidate({ message: `${before.text} → asked "${prevAsk.question.text}" → "${words}"`, meant: out.cards[0].title, source: "answered" }, by);
      }
      this._audit("reply", { chatId: chat.id, text: out.text, cards: out.cards.map((c) => ({ id: c.id, title: c.title, confirm: c.confirm })), question: out.question, decline: out.decline, rounds: out.rounds, ms: out.ms, model: out.model, usage: out.usage }, by);
      this._saveChat(chat);
      this.publish();
      return { chat: this.chatView(chat), reply: { ...clone(reply), cards: out.cards.map((c) => this.cardView(c)) } };
    } finally {
      this._busy.delete(chat.id);
    }
  }

  /* ================================================================================================ the read tools */

  async _read(name, input, mode) {
    const book = this._book(mode);
    const sim = mode !== "live" ? { simulated: true } : {};
    if (name === "search_instrument") {
      const r = await this.master.search(input.query, { aliases: this._st.aliases.filter((a) => a.kind === "stock") });
      return { ...sim, matches: r.matches, notTradableHere: r.notTradable, intradayList: r.mis ? `Zerodha's list of ${r.mis.day}${r.mis.stale ? " (today's could not be read)" : ""}` : "not available: no new intraday position can be opened" };
    }
    if (name === "get_quote") {
      const r = await this.master.resolve(input.symbol);
      const sym = r.entry ? r.entry.s : String(input.symbol || "").toUpperCase();
      if (!r.entry) return { error: r.message, nearest: (r.candidates || []).map((c) => c.symbol) };
      const q = await this._quote(sym);
      if (!q) return { symbol: sym, error: "No live price just now." };
      const bid = q.depth && q.depth.b && q.depth.b[0] ? q.depth.b[0][0] : null;
      const ask = q.depth && q.depth.a && q.depth.a[0] ? q.depth.a[0][0] : null;
      return { symbol: sym, name: r.entry.n, last: q.last, bid, ask, changePct: Number.isFinite(q.changePct) ? Math.round(q.changePct * 100) / 100 : null, lowerCircuit: q.lowerCircuit || null, upperCircuit: q.upperCircuit || null, tick: r.entry.z || null, intradayLeverage: r.entry.lev, tradableIntraday: r.ok, ...(r.ok ? {} : { why: r.entry.why }) };
    }
    if (name === "get_positions") {
      const pos = (await book.positions()).filter((p) => p.exchange === V.EXCHANGE && p.product === V.PRODUCT);
      const open = pos.filter((p) => p.quantity !== 0);
      return { ...sim, open: open.map((p) => ({ symbol: p.symbol, side: p.quantity > 0 ? "long" : "short", quantity: Math.abs(p.quantity), average: p.average, last: p.last, unrealisedPnl: Math.round(V.unrealised(p) * 100) / 100, pnl: p.pnl })), closedToday: pos.filter((p) => p.quantity === 0).map((p) => ({ symbol: p.symbol, pnl: p.pnl })), dayPnl: Math.round(pos.reduce((a, p) => a + (Number(p.pnl) || 0), 0) * 100) / 100, note: "NSE intraday (MIS) positions only." };
    }
    if (name === "get_orders") {
      const all = (await book.orders()).filter((o) => o.exchange === V.EXCHANGE && o.product === V.PRODUCT);
      const list = input.which === "pending" ? all.filter((o) => V.PENDING.has(String(o.status))) : all;
      return { ...sim, orders: list.slice(-40).map((o) => ({ id: o.id, status: o.status, side: o.side, symbol: o.symbol, type: o.type, quantity: o.quantity, filled: o.filled, price: o.price || null, trigger: o.trigger || null, average: o.average || null, zerodhaMessage: o.message || "", owner: V.RG_TAG.test(String(o.tag || "")) ? "Risk Guardian (not changeable from chat)" : /^CT/.test(String(o.tag || "")) ? "chat" : "desk or Kite", time: o.placedAt })) };
    }
    if (name === "get_margins") {
      const f = await book.funds();
      const e = f.equity || {};
      return { ...sim, availableForIntraday: e.net, used: e.used || null, note: "Equity segment, as Zerodha reports it." };
    }
    if (name === "get_session") {
      const c = this.clock();
      return { now: c.nowClock, date: c.date, phase: c.phase, summary: c.message, newEntriesUntil: c.entryCutoff.clock, warningAt: c.warn.clock, squareOffHereAt: c.ourSquareOff.clock, zerodhaSquareOffAt: c.zerodhaSquareOff.clock, minutesToZerodhaSquareOff: c.tradingDay ? Math.max(0, Math.round((c.zerodhaSquareOff.at - this.now()) / 60000)) : null, autoSquareOffHere: this.settings().autoSquareOff };
    }
    return { error: "unknown tool" };
  }

  /* ================================================================================================ preparing a card */

  async _prepare(name, input, mode) {
    const book = this._book(mode);
    const s = this.settings();
    const clock = this.clock();
    let positions;
    let orders;
    try {
      [positions, orders] = await Promise.all([book.positions(), book.orders()]);
    } catch (err) {
      return { type: "refusal", code: (err && err.code) || "no_account", text: `The ${mode === "live" ? "Zerodha" : "paper"} account could not be read (${err && err.message ? err.message : err}). Nothing was prepared.` };
    }
    let symbol = null;
    if (name === "place_order") symbol = input.symbol;
    else if (name === "modify_order") {
      const o = orders.find((x) => x.id === String(input.order_id));
      symbol = o ? o.symbol : null;
    }
    const f = { positions, orders, clock, settings: s, mode, rgLive: this._rgLive(), usualValue: this._usual(), now: this.now() };
    if (symbol) {
      f.resolved = await this.master.resolve(symbol);
      f.quote = await this._quote(f.resolved.entry ? f.resolved.entry.s : String(symbol).toUpperCase());
    }
    if (name === "square_off" && input.order_type === "LIMIT") f.entries = (await this.master.entries()).map;
    let res;
    if (name === "place_order") res = V.preparePlace(input, f);
    else if (name === "modify_order") res = V.prepareModify(input, f);
    else if (name === "cancel_orders") res = V.prepareCancel(input, f);
    else if (name === "square_off") res = V.prepareSquareOff(input, f);
    else return { type: "refusal", code: "unknown", text: "Not a write tool." };
    if (res.type !== "card") return res;
    if (this._locked() && res.card.kind === "entry") return { type: "refusal", code: "locked", text: "Chat ordering is locked by the kill switch until the next session: no new positions. Exits, changes and cancels still work." };
    res = await this._money(res, mode, book);
    if (res.type === "card") res.card.calls = [{ name, input: clone(input) }];
    return res;
  }

  /** Margin, the desk's limits and the Risk Guardian, for every leg that opens a position. Adds checks; may refuse. */
  async _money(res, mode, book) {
    const card = res.card;
    const s = this.settings();
    const refuse = (code, text) => ({ type: "refusal", code, text });
    for (const leg of card.legs) {
      if (leg.action !== "place" || !OPENING.has(leg.role)) {
        if (leg.action === "exit" || leg.action === "place") card.checks.push({ name: "Exit", ok: true, text: "Closes or reduces an open position: no new margin needed." });
        if (this._rgLive() && (leg.action === "exit" || leg.action === "place") && (leg.type === "SL" || leg.type === "SL-M")) card.flags.push({ level: "danger", text: `The Risk Guardian is Live and keeps its own stop on ${leg.symbol}; a second stop could fire after the first and open a reverse position.` });
        continue;
      }
      const lev = card.leverage || 5;
      if (mode === "live") {
        let pv;
        try {
          pv = await this.trading.preview({ [INTERNAL]: true, exchange: V.EXCHANGE, product: V.PRODUCT, symbol: leg.symbol, side: leg.side, type: leg.type, quantity: leg.quantity, price: leg.price === null ? undefined : leg.price, trigger: leg.trigger === null ? undefined : leg.trigger, variety: leg.variety, icebergLegs: leg.iceberg ? leg.iceberg.legs : undefined, refPrice: leg.last || undefined });
        } catch (err) {
          return refuse((err && err.code) || "preview_failed", `The order could not be checked with Zerodha: ${err && err.message ? err.message : err}`);
        }
        const failing = (pv.checks || []).filter((c) => !c.ok && c.id !== "switch");
        if (failing.length) return refuse("checks", failing.map((c) => c.text).join(" "));
        if (pv.margin !== null && pv.margin !== undefined) {
          card.margin = { needed: pv.margin, available: pv.available, source: "Zerodha's margin calculator", charges: pv.charges ? pv.charges.total : null };
        } else {
          const est = Math.round((leg.value / lev) * 100) / 100;
          if (pv.available !== null && pv.available !== undefined && est > pv.available) return refuse("margin", `Not enough margin: about ${rs(est)} needed (value ÷ ${lev}x leverage), ${rs(pv.available)} available.`);
          card.margin = { needed: est, available: pv.available, source: `estimate: value ÷ ${lev}x intraday leverage (Zerodha's calculator did not answer)` };
          if (pv.marginNote) card.notes.push(pv.marginNote);
        }
        card.checks.push({ name: "Margin", ok: true, text: card.margin.available !== null && card.margin.available !== undefined ? `${rs(card.margin.needed)} needed of ${rs(card.margin.available)} available.` : `${rs(card.margin.needed)} needed.` });
        card.checks.push({ name: "Desk limits", ok: true, text: "Inside your per-order limits and the risk guard." });
        card.advice = (pv.nudges || []).slice(0, 4);
      } else {
        let avail = null;
        try {
          avail = ((await book.funds()).equity || {}).net;
        } catch (_) {
          avail = null;
        }
        const need = Math.round((leg.value / lev) * 100) / 100;
        if (avail !== null && need > avail) return refuse("margin", `Not enough simulated margin: about ${rs(need)} needed, ${rs(avail)} available in the paper account.`);
        card.margin = { needed: need, available: avail, source: `simulated: value ÷ ${lev}x intraday leverage` };
        card.checks.push({ name: "Margin (simulated)", ok: true, text: `${rs(need)} needed of ${rs(avail)} available.` });
      }
      if (this.riskGuardian && typeof this.riskGuardian.check === "function") {
        let rg = null;
        try {
          rg = await this.riskGuardian.check({ exchange: V.EXCHANGE, symbol: leg.symbol, side: leg.side, product: V.PRODUCT, quantity: leg.quantity, type: leg.type, price: leg.price, trigger: leg.trigger, refPrice: leg.last });
        } catch (err) {
          rg = { mode: this._rgMode(), ok: false, message: `The Risk Guardian could not check it (${err && err.message ? err.message : err}).` };
        }
        if (rg && rg.mode !== "off") {
          if (!rg.ok && !rg.reduces) {
            if (rg.mode === "live" && mode === "live") return refuse("guardian", `The Risk Guardian (Live) would refuse this order: ${rg.message}`);
            card.flags.push({ level: "warn", text: `The Risk Guardian (${rg.mode}) says this breaks a limit: ${rg.message}` });
          }
          card.checks.push({ name: "Risk Guardian", ok: Boolean(rg.ok || rg.reduces), text: rg.ok ? `Within the Guardian's limits (${rg.mode}).` : rg.message || "" });
        }
      }
    }
    // a warning added here makes the confirmation a full one
    if (card.confirm === "fast" && card.flags.some((x) => x.level === "warn" || x.level === "danger")) {
      card.confirm = "full";
      card.confirmWhy = [...(card.confirmWhy || []), "it carries a warning"];
    }
    if (card.confirm === "fast" && card.value > s.fastMax && card.kind === "entry") card.confirm = "full";
    return res;
  }

  /* ================================================================================================ the owner's press */

  async confirm(cardId, { ack = false } = {}, by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    if (["sending", "sent", "partly", "done", "failed"].includes(card.status) && card.confirmedAt) return { card: this.cardView(card), repeated: true };
    if (card.status !== "waiting") throw new ChatTradeError(`This card is ${card.status}; nothing was sent.`, "not_waiting", 409);
    if (Date.parse(card.expiresAt) < this.now()) {
      card.status = "expired";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`This card has expired (a card lasts ${this.settings().cardSeconds} seconds, because prices move). Nothing was sent: ask again.`, "expired", 410);
    }
    if (card.confirm === "full" && ack !== true) throw new ChatTradeError("Tick the box on the card to confirm what it will do.", "unacknowledged", 400);
    const mode = this.mode();
    if ((mode !== "live") !== Boolean(card.simulated)) {
      card.status = "stale";
      this._saveCard(card);
      this.publish();
      throw new ChatTradeError(`The Trading switch changed since this card was made (it was ${card.simulated ? "SIMULATED" : "LIVE"}). Nothing was sent: ask again.`, "mode_changed", 409);
    }
    if (this._locked() && card.kind === "entry") throw new ChatTradeError("Chat ordering is locked by the kill switch until the next session.", "locked", 423);
    card.status = "checking"; // a second press now finds it busy
    let fresh;
    try {
      const call = (card.calls || [])[0];
      fresh = call ? await this._prepare(call.name, call.input, mode) : { type: "refusal", code: "no_call", text: "The card has nothing to check again." };
    } catch (err) {
      card.status = "waiting";
      throw err;
    }
    const chat = this._chats.get(card.chatId);
    if (fresh.type !== "card") {
      card.status = "failed";
      card.failure = fresh.text;
      this._saveCard(card);
      if (chat) {
        this._say(chat, "server", `Not sent: ${fresh.text}`, { cardId: card.id });
        this._saveChat(chat);
      }
      this._audit("confirm_refused", { cardId: card.id, code: fresh.code, text: fresh.text }, by);
      this.publish();
      return { card: this.cardView(card), refused: fresh.text };
    }
    const moved = card.legs.some((l, i) => {
      const n = fresh.card.legs[i];
      return n && l.type === "MARKET" && l.last > 0 && n.last > 0 && Math.abs(n.last - l.last) / l.last > 0.01;
    });
    if (V.essence(fresh.card) !== V.essence(card) || moved) {
      card.status = "replaced";
      card.replacedBy = fresh.card.id;
      Object.assign(fresh.card, { chatId: card.chatId, message: card.message, by: card.by, replaces: card.id, confirm: "full", confirmWhy: [...(fresh.card.confirmWhy || []), "things changed since the first card"] });
      this._saveCard(card);
      this._saveCard(fresh.card);
      if (chat) {
        this._say(chat, "server", `Things changed since the card was made${moved ? " (the price moved more than 1%)" : ""}, so nothing was sent. Here is the card again, as it would go now.`, { cards: [fresh.card.id] });
        this._saveChat(chat);
      }
      this._audit("confirm_replaced", { cardId: card.id, newCardId: fresh.card.id }, by);
      this.publish();
      return { card: this.cardView(card), replaced: this.cardView(fresh.card) };
    }
    card.checks = fresh.card.checks;
    card.margin = fresh.card.margin || card.margin;
    card.status = "sending";
    card.confirmedAt = new Date(this.now()).toISOString();
    card.confirmedBy = by;
    this._saveCard(card);
    this._audit("confirm", { cardId: card.id, title: card.title, simulated: card.simulated, legs: card.legs.map((l) => ({ n: l.n, action: l.action, symbol: l.symbol, side: l.side, quantity: l.quantity, type: l.type, price: l.price, trigger: l.trigger, orderId: l.orderId || "" })) }, by);
    await this._execute(card, mode, by);
    return { card: this.cardView(card) };
  }

  /** Sends a confirmed card's legs in order. Never throws: each leg's outcome is written on it. */
  async _execute(card, mode, by) {
    if (mode === "live") this._subscribe(); // a no-op once following; picks the stream up if the start could not
    const book = this._book(mode);
    const skip = new Set(); // a stock whose waiting order could not be withdrawn is not exited (it could be sold twice)
    for (const leg of card.legs) {
      const ref = `${card.id}-${leg.n}`;
      if (leg.action === "exit" && skip.has(leg.symbol)) {
        leg.ok = false;
        leg.error = "Not sent: a waiting order in this stock could not be cancelled first, and exiting anyway could close it twice. Check the order book.";
        continue;
      }
      try {
        let r;
        if (leg.action === "cancel") r = await book.cancel(leg, card, ref, by);
        else if (leg.action === "modify") r = await book.modify(leg, card, ref, by);
        else if (leg.action === "exit" && leg.type !== "SL" && leg.type !== "SL-M") r = await book.exit(leg, card, ref, by);
        else r = await book.place(leg, card, ref, by);
        leg.ok = true;
        if (!leg.orderId) leg.orderId = String((r && r.orderId) || "");
        if (!leg.status || leg.action === "cancel" || leg.action === "modify") leg.status = leg.action === "cancel" ? "CANCEL SENT" : leg.action === "modify" ? "CHANGE SENT" : "PLACED";
        this._track(leg, card);
      } catch (err) {
        let found = null;
        if (!definite(err) && (leg.action === "place" || leg.action === "exit")) found = await this._findByTag(book, card, leg);
        if (found) {
          leg.ok = true;
          leg.orderId = found.id;
          leg.status = found.status;
          leg.note = "The answer was lost on the way; the order was found in the order book by its tag.";
          this._track(leg, card);
        } else {
          leg.ok = false;
          leg.error = err && err.message ? err.message : String(err);
          if (!definite(err)) leg.error += " The outcome is not certain: check the order book before trying again.";
          if (leg.action === "cancel" && card.kind === "square_off") skip.add(leg.symbol);
        }
      }
    }
    const sent = card.legs.filter((l) => l.ok);
    card.status = sent.length === card.legs.length ? "sent" : sent.length ? "partly" : "failed";
    card.sentAt = new Date(this.now()).toISOString();
    this._saveCard(card);
    this._audit("sent", { cardId: card.id, status: card.status, legs: card.legs.map((l) => ({ n: l.n, action: l.action, symbol: l.symbol, ok: l.ok, orderId: l.orderId || "", error: l.error || "" })) }, by);
    const chat = this._chats.get(card.chatId);
    if (chat) {
      const failed = card.legs.filter((l) => !l.ok);
      const tag = card.simulated ? "SIMULATED: " : "";
      const text = card.status === "failed" ? `${tag}Not sent. ${failed.map((l) => `${l.symbol}: ${l.error}`).join(" ")}` : `${tag}Sent to ${card.simulated ? "the paper book" : "Zerodha"}: ${card.title}.${failed.length ? ` Not sent: ${failed.map((l) => `${l.symbol} (${l.error})`).join("; ")}.` : ""} Status updates follow here.`;
      this._say(chat, "server", text, { cardId: card.id, simulated: card.simulated });
      this._saveChat(chat);
    }
    // an order can fill before its id is known here (its update arrives inside the very request that placed it): read the book
    // once now, then rely on the stream, with three more reads as a safety net
    await this.refresh(card.id).catch(() => {});
    this.publish();
    if (!this._manual) for (const ms of [1000, 3000, 8000]) {
      const t = setTimeout(() => this.refresh(card.id).catch(() => {}), ms);
      if (t.unref) t.unref();
    }
  }

  async _findByTag(book, card, leg) {
    try {
      const orders = await book.orders();
      const known = new Set(card.legs.map((l) => l.orderId).filter(Boolean));
      return orders.find((o) => o.tag === card.tag && o.symbol === leg.symbol && o.side === (leg.action === "exit" && !leg.side ? o.side : leg.side) && Number(o.quantity) === Number(leg.quantity) && !known.has(o.id)) || null;
    } catch (_) {
      return null;
    }
  }

  /** Read the order book again for a card's orders (the stream's safety net). */
  async refresh(cardId) {
    const card = this._cards.get(String(cardId || ""));
    if (!card) return null;
    const book = this._book(card.simulated ? "paper" : "live");
    const orders = await book.orders();
    const byId = new Map(orders.map((o) => [o.id, o]));
    for (const leg of card.legs) {
      for (const id of [leg.orderId, leg.stop && leg.stop.orderId].filter(Boolean)) {
        const o = byId.get(id);
        if (o) this._onUpdate({ id: o.id, status: o.status, filled: o.filled, quantity: o.quantity, average: o.average, message: o.message, symbol: o.symbol, side: o.side }, card.simulated ? "paper" : "live");
      }
    }
    return this.cardView(card);
  }

  /** An order changed (Zerodha's stream, the paper book, or a read of the book). */
  _onUpdate(u, source) {
    if (!u || !u.id) return;
    const hits = this._legsByOrder.get(String(u.id));
    if (!hits) return;
    for (const { cardId, n } of hits) {
      const card = this._cards.get(cardId);
      if (!card || Boolean(card.simulated) !== (source === "paper")) continue;
      const leg = card.legs.find((l) => l.n === n);
      if (!leg) continue;
      const isStop = leg.stop && leg.stop.orderId === String(u.id);
      const target = isStop ? leg.stop : leg;
      const before = target.status;
      if (leg.action === "cancel" && !isStop) {
        if (u.status === "CANCELLED") target.status = "CANCELLED";
        else if (TERMINAL.has(String(u.status))) target.status = `NOT CANCELLED: ${u.status}`;
      } else if (leg.action === "modify" && !isStop) {
        target.status = u.status === "OPEN" || u.status === "TRIGGER PENDING" ? "CHANGED" : u.status;
      } else {
        target.status = u.status;
        target.filled = Number(u.filled) || 0;
        target.average = Number(u.average) || 0;
        if (u.message) target.message = String(u.message).slice(0, 300);
      }
      if (before === target.status) continue;
      this._saveCard(card);
      this._audit("update", { cardId, n, stop: Boolean(isStop), orderId: u.id, status: target.status, filled: target.filled || 0, average: target.average || 0, message: target.message || "" }, "");
      const chat = this._chats.get(card.chatId);
      const sim = card.simulated ? "SIMULATED: " : "";
      if (chat && (leg.action === "place" || leg.action === "exit" || isStop) && TERMINAL.has(String(u.status))) {
        const what = isStop ? `stop-loss for ${leg.symbol}` : `${leg.side} ${leg.quantity} ${leg.symbol}`;
        const text = u.status === "COMPLETE" ? `${sim}${what}: filled at ${rs(target.average)}.` : u.status === "REJECTED" ? `${sim}${what}: rejected by ${card.simulated ? "the paper book" : "Zerodha"}${target.message ? `: ${target.message}` : ""}.` : `${sim}${what}: cancelled${target.filled ? ` after ${target.filled} filled` : ""}.`;
        this._say(chat, "server", text, { cardId, simulated: card.simulated });
        this._saveChat(chat);
      }
      // a filled entry: the Risk Guardian looks at once; a stop given in the same sentence follows the fill
      if (!isStop && leg.action === "place" && OPENING.has(leg.role) && (u.status === "COMPLETE" || (u.status === "CANCELLED" && Number(u.filled) > 0))) {
        if (this.riskGuardian && typeof this.riskGuardian.cue === "function" && !card.simulated) this.riskGuardian.cue();
        if (leg.stop && leg.stop.by === "chat" && !leg.stop.orderId && !leg.stop.error) this._placeStop(card, leg, Number(u.filled) || leg.quantity).catch(() => {});
      }
    }
    this.publish();
  }

  async _placeStop(card, leg, qty) {
    const mode = card.simulated ? "paper" : "live";
    const short = leg.role === "short" || leg.role === "add_short";
    const q = await this._quote(leg.symbol);
    const chat = this._chats.get(card.chatId);
    const say = (text) => {
      if (chat) {
        this._say(chat, "server", `${card.simulated ? "SIMULATED: " : ""}${text}`, { cardId: card.id, simulated: card.simulated });
        this._saveChat(chat);
      }
    };
    if (q && q.last > 0 && ((short && q.last >= leg.stop.trigger) || (!short && q.last <= leg.stop.trigger))) {
      leg.stop.error = `the price (${rs(q.last)}) is already beyond the stop (${rs(leg.stop.trigger)})`;
      this._saveCard(card);
      say(`${leg.symbol}: the stop-loss was NOT placed, because ${leg.stop.error}. Decide whether to exit now.`);
      return;
    }
    const stopLeg = { n: leg.n, action: "place", symbol: leg.symbol, side: short ? "BUY" : "SELL", type: "SL-M", quantity: qty, price: null, trigger: leg.stop.trigger, variety: "regular", role: "stop", last: q ? q.last : null };
    try {
      const r = await this._book(mode).place(stopLeg, card, `${card.id}-s${leg.n}`, card.confirmedBy || "");
      leg.stop.orderId = String(r.orderId || "");
      leg.stop.status = "PLACED";
      this._track(leg, card);
      this._audit("stop_placed", { cardId: card.id, symbol: leg.symbol, trigger: leg.stop.trigger, quantity: qty, orderId: leg.stop.orderId }, card.confirmedBy || "");
      say(`${leg.symbol}: stop-loss placed (SL-M ${stopLeg.side} ${qty}, trigger ${rs(leg.stop.trigger)}).`);
    } catch (err) {
      leg.stop.error = err && err.message ? err.message : String(err);
      this._audit("stop_failed", { cardId: card.id, symbol: leg.symbol, error: leg.stop.error }, card.confirmedBy || "");
      say(`${leg.symbol}: the stop-loss could NOT be placed (${leg.stop.error}). The position is unprotected: place a stop or exit.`);
    }
    this._saveCard(card);
    this.publish();
  }

  /** The owner pressed Cancel on a card. */
  cancelCard(cardId, by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    if (card.status !== "waiting") return { card: this.cardView(card) };
    card.status = "cancelled";
    this._saveCard(card);
    this._audit("card_cancelled", { cardId: card.id }, by);
    this.publish();
    return { card: this.cardView(card) };
  }

  /**
   * The owner changed the card's figures (Edit): the same checks run on the changed order and a new card replaces the old.
   * No model is involved. The change is kept as a candidate example of what the words meant.
   */
  async edit(cardId, changes = {}, by = "") {
    const card = this._cards.get(String(cardId || ""));
    if (!card || (card.by && by && card.by !== by)) throw new ChatTradeError("There is no such card.", "not_found", 404);
    if (card.status !== "waiting") throw new ChatTradeError(`This card is ${card.status}; it cannot be edited.`, "not_waiting", 409);
    const call = (card.calls || [])[0];
    if (!call || !["place_order", "modify_order"].includes(call.name)) throw new ChatTradeError("Only a single order or a change can be edited here. Cancel this card and type the instruction again.", "not_editable", 400);
    const input = clone(call.input);
    const num = (x) => (x === "" || x === null || x === undefined ? null : Number(x));
    const type = changes.type ? String(changes.type).toUpperCase() : null;
    if (type && !["MARKET", "LIMIT", "SL", "SL-M"].includes(type)) throw new ChatTradeError("The order type must be MARKET, LIMIT, SL or SL-M.");
    if (call.name === "place_order") {
      if (changes.quantity !== undefined) {
        const q = num(changes.quantity);
        if (!(Number.isInteger(q) && q >= 1)) throw new ChatTradeError("The quantity must be a whole number of shares.");
        input.quantity_mode = "shares";
        input.quantity_value = q;
      }
      if (type) input.order_type = type;
      const t = input.order_type;
      input.price = t === "LIMIT" || t === "SL" ? num(changes.price !== undefined ? changes.price : input.price) : null;
      input.trigger_price = t === "SL" || t === "SL-M" ? num(changes.trigger !== undefined ? changes.trigger : input.trigger_price) : null;
      input.inferred_fields = [];
    } else {
      if (changes.quantity !== undefined) input.new_quantity = num(changes.quantity);
      if (type) input.new_order_type = type;
      if (changes.price !== undefined) input.new_price = num(changes.price);
      if (changes.trigger !== undefined) input.new_trigger_price = num(changes.trigger);
    }
    const mode = this.mode();
    const res = await this._prepare(call.name, input, mode);
    if (res.type !== "card") return { card: this.cardView(card), refused: res.text, question: res.type === "question" ? { text: res.text, options: res.options } : null };
    card.status = "edited";
    card.replacedBy = res.card.id;
    Object.assign(res.card, { chatId: card.chatId, message: card.message, by: card.by, replaces: card.id });
    this._saveCard(card);
    this._saveCard(res.card);
    const chat = this._chats.get(card.chatId);
    if (chat) {
      this._say(chat, "server", "Edited card:", { cards: [res.card.id] });
      this._saveChat(chat);
    }
    this._candidate({ message: card.message, meant: res.card.title, source: "edited", was: card.title }, by);
    this._audit("card_edited", { cardId: card.id, newCardId: res.card.id, changes }, by);
    this.publish();
    return { card: this.cardView(card), replaced: this.cardView(res.card) };
  }

  /* ================================================================================================ kill switch, end of day */

  /** Cancels waiting NSE intraday orders and closes NSE intraday positions on Zerodha. */
  async _flattenLive(by, { guardianToo, why }) {
    const t = this.trading;
    const out = [];
    const ref = (k) => `ctx${id8()}${k}`.slice(0, 40);
    let orders = [];
    try {
      orders = await t.orders();
    } catch (err) {
      return [{ kind: "read", ok: false, error: err.message }];
    }
    const failedCancel = new Set();
    for (const o of V.pendingMis(orders).filter((x) => guardianToo || !V.RG_TAG.test(String(x.tag || "")))) {
      try {
        await t.cancel(o.variety || "regular", o.id, { clientRef: ref("c") }, by);
        out.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: true });
      } catch (err) {
        failedCancel.add(o.symbol);
        out.push({ kind: "cancel", symbol: o.symbol, orderId: o.id, ok: false, error: err.message });
      }
    }
    let net = [];
    try {
      net = (await t.positions()).net;
    } catch (err) {
      out.push({ kind: "read", ok: false, error: err.message });
    }
    for (const p of V.misPositions(net)) {
      if (failedCancel.has(p.symbol)) {
        out.push({ kind: "exit", symbol: p.symbol, ok: false, error: "a waiting order in it could not be cancelled, so it was not exited (it could be closed twice)" });
        continue;
      }
      try {
        const r = await t.exit({ confirm: true, clientRef: ref("x"), exchange: V.EXCHANGE, symbol: p.symbol, product: V.PRODUCT, type: "MARKET", tag: "CTEOD" }, by);
        out.push({ kind: "exit", symbol: p.symbol, quantity: Math.abs(p.quantity), orderId: r.orderId, ok: true });
      } catch (err) {
        out.push({ kind: "exit", symbol: p.symbol, ok: false, error: err.message });
      }
    }
    this._audit("flatten", { why, results: out }, by);
    return out;
  }

  /** The kill switch: everything intraday on NSE cancelled and closed, and chat ordering locked until the next session. */
  async kill(by = "", { confirm } = {}) {
    if (confirm !== "KILL") throw new ChatTradeError("The kill switch was not confirmed.", "unconfirmed");
    this._st.lock = { day: this._day(), by, at: new Date(this.now()).toISOString() };
    this._save();
    for (const c of this._cards.values()) {
      if (c.status !== "waiting") continue;
      c.status = "cancelled";
      this._saveCard(c);
    }
    const res = { live: [], paper: [] };
    let tradingOn = false;
    try {
      tradingOn = this.trading.status().enabled;
    } catch (_) {
      tradingOn = false;
    }
    if (tradingOn) res.live = await this._flattenLive(by, { guardianToo: true, why: "the chat kill switch" });
    res.paper = await this.paper.flatten("CTKILL").catch((err) => [{ kind: "paper", ok: false, error: err.message }]);
    const failed = [...res.live, ...res.paper].filter((r) => !r.ok);
    const text = `Kill switch: ${res.live.filter((r) => r.ok && r.kind === "cancel").length} orders cancelled and ${res.live.filter((r) => r.ok && r.kind === "exit").length} positions closed on Zerodha${tradingOn ? "" : " (the Trading switch is OFF: nothing could be sent to Zerodha)"}; ${res.paper.filter((r) => r.ok).length} simulated actions. Chat ordering is locked until the next session.${failed.length ? ` NOT done: ${failed.map((r) => `${r.symbol || r.kind} (${r.error})`).join("; ")}. Check Kite now.` : ""}`;
    const chat = this._latestChat(by);
    if (chat) {
      this._say(chat, "server", text, { error: failed.length ? "kill_incomplete" : "" });
      this._saveChat(chat);
    }
    this._audit("kill", { results: res, text }, by);
    this.publish();
    return { ...res, text, locked: this._st.lock };
  }

  unlock(by = "") {
    this._st.lock = null;
    this._save();
    this._audit("unlock", {}, by);
    this.publish();
    return this.status();
  }

  skipSquareOff(by = "") {
    const day = this._day();
    const eod = this._st.eod && this._st.eod.day === day ? this._st.eod : { day, warned: false, done: false, skipped: false };
    eod.skipped = true;
    eod.skippedBy = by;
    this._st.eod = eod;
    this._save();
    this._audit("eod_skipped", { day }, by);
    const chat = this._latestChat("");
    if (chat) {
      this._say(chat, "server", `Today's square-off here is skipped. Zerodha squares off open intraday positions itself at ${this.clock().zerodhaSquareOff.clock} (and charges for each order).`);
      this._saveChat(chat);
    }
    this.publish();
    return this.status();
  }

  /** The end-of-day duties: a warning, then the square-off (both once a day). Called every 15 s by start(). */
  async eodTick() {
    const c = this.clock();
    if (!c.tradingDay) return null;
    const now = this.now();
    const s = this.settings();
    const day = c.date;
    const eod = this._st.eod && this._st.eod.day === day ? this._st.eod : { day, warned: false, done: false, skipped: false };
    this._st.eod = eod;
    const mode = this.mode();
    const rgLive = this._rgLive();
    const open = async () => {
      const out = { live: [], paper: [], pending: 0 };
      if (mode === "live") {
        try {
          out.live = V.misPositions((await this.trading.positions()).net);
          out.pending = V.pendingMis(await this.trading.orders()).length;
        } catch (_) {
          /* unknown: said as nothing open */
        }
      }
      out.paper = V.misPositions(await this.paper.positions());
      return out;
    };
    const chat = this._latestChat("");
    const say = (text) => {
      if (chat) {
        this._say(chat, "server", text, { eod: true });
        this._saveChat(chat);
      }
    };
    let acted = null;
    if (now >= c.warn.at && now < c.zerodhaSquareOff.at && !eod.warned) {
      eod.warned = true;
      this._save();
      const o = await open();
      const list = [...o.live.map((p) => `${p.symbol} ${p.quantity > 0 ? "long" : "short"} ${Math.abs(p.quantity)}`), ...o.paper.map((p) => `${p.symbol} ${p.quantity > 0 ? "long" : "short"} ${Math.abs(p.quantity)} (simulated)`)];
      if (list.length || o.pending) {
        const how = !s.autoSquareOff ? `Square-off here is switched off: Zerodha squares off at ${c.zerodhaSquareOff.clock}.` : rgLive ? "The Risk Guardian (Live) squares these off itself." : eod.skipped ? `Skipped today: Zerodha squares off at ${c.zerodhaSquareOff.clock}.` : `At ${c.ourSquareOff.clock} they are squared off here and waiting orders cancelled (press "Skip today" to leave it to Zerodha at ${c.zerodhaSquareOff.clock}).`;
        say(`End of day: open intraday positions ${list.join(", ") || "none"}${o.pending ? `; ${o.pending} waiting orders` : ""}. ${how}`);
        acted = "warned";
      }
      this._audit("eod_warn", { open: list, pending: o.pending }, "");
    }
    if (now >= c.ourSquareOff.at && now < c.zerodhaSquareOff.at && !eod.done) {
      eod.done = true;
      this._save();
      if (!s.autoSquareOff || eod.skipped) {
        this._audit("eod_left", { why: !s.autoSquareOff ? "switched off" : "skipped today" }, "");
      } else {
        const results = { live: [], paper: [] };
        if (mode === "live" && !rgLive) results.live = await this._flattenLive("chattrade-eod", { guardianToo: false, why: "the end-of-day square-off" });
        results.paper = await this.paper.flatten("CTEOD").catch((err) => [{ kind: "paper", ok: false, error: err.message }]);
        const failed = [...results.live, ...results.paper].filter((r) => !r.ok);
        const closed = results.live.filter((r) => r.ok && r.kind === "exit").length;
        const simClosed = results.paper.filter((r) => r.ok && r.kind === "exit").length;
        if (closed || simClosed || failed.length || (mode === "live" && rgLive)) {
          say(`Square-off at ${c.ourSquareOff.clock}: ${mode === "live" ? (rgLive ? "left to the Risk Guardian (Live)" : `${closed} positions closed, ${results.live.filter((r) => r.ok && r.kind === "cancel").length} orders cancelled on Zerodha`) : "nothing on Zerodha (the Trading switch is OFF)"}; ${simClosed} simulated positions closed.${failed.length ? ` NOT done: ${failed.map((r) => `${r.symbol || r.kind} (${r.error})`).join("; ")}. Check Kite now.` : ""}`);
        }
        this._audit("eod_square_off", { results, rgLive }, "");
        acted = "squared";
      }
    }
    this._save();
    if (acted) this.publish();
    return acted;
  }

  /* ================================================================================================ learning */

  _candidate({ message, meant, source, was = "" }, by) {
    if (!message || !meant) return;
    const item = { id: `l${id8()}`, at: new Date(this.now()).toISOString(), by, message: String(message).slice(0, 400), meant: String(meant).slice(0, 300), was: String(was).slice(0, 300), source, promoted: false };
    this.docs.putItems(LEARN, [item]);
  }

  learning() {
    return this.docs
      .items(LEARN)
      .map(clone)
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 200);
  }

  promote(id, on = true, by = "") {
    const item = this.docs.items(LEARN).find((x) => x.id === String(id));
    if (!item) throw new ChatTradeError("There is no such example.", "not_found", 404);
    const next = { ...clone(item), promoted: Boolean(on), promotedBy: by };
    this.docs.putItems(LEARN, [next]);
    this._audit("learning", { id, promoted: next.promoted }, by);
    return next;
  }

  forget(id, by = "") {
    const item = this.docs.items(LEARN).find((x) => x.id === String(id));
    if (!item) throw new ChatTradeError("There is no such example.", "not_found", 404);
    if (typeof this.docs.removeItems === "function") this.docs.removeItems(LEARN, [item.id]);
    this._audit("learning_removed", { id }, by);
    return { removed: item.id };
  }

  /** "Remember this?" pressed: a saved name for a stock or a size. */
  async remember({ kind, phrase, symbol, shares } = {}, by = "") {
    const p = String(phrase || "").trim();
    if (p.length < 2 || p.length > 60) throw new ChatTradeError("The phrase must be 2 to 60 characters.");
    let item;
    if (kind === "stock") {
      const r = await this.master.resolve(symbol);
      if (!r.entry) throw new ChatTradeError(r.message || "That is not an NSE symbol.");
      item = { id: `a${id8()}`, kind, phrase: p, symbol: r.entry.s, at: new Date(this.now()).toISOString(), by };
    } else if (kind === "size") {
      const n = Number(shares);
      if (!(Number.isInteger(n) && n >= 1 && n <= 100000)) throw new ChatTradeError("The size must be a whole number of shares.");
      item = { id: `a${id8()}`, kind, phrase: p, shares: n, at: new Date(this.now()).toISOString(), by };
    } else throw new ChatTradeError("Remember a stock name or a size.");
    this._st.aliases = [...this._st.aliases.filter((a) => a.phrase.toLowerCase() !== p.toLowerCase()), item].slice(-100);
    this._save();
    this._audit("remember", { item }, by);
    this.publish();
    return { aliases: this._st.aliases };
  }

  forgetAlias(id, by = "") {
    this._st.aliases = this._st.aliases.filter((a) => a.id !== String(id));
    this._save();
    this._audit("alias_removed", { id }, by);
    this.publish();
    return { aliases: this._st.aliases };
  }
}

module.exports = { ChatTrade, ChatTradeError, PANEL };
