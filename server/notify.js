"use strict";
const { BRAND } = require("./brand");
const { sleep } = require("./heal");
const { Voice, plain, address, firstName } = require("./messages"); // the words of every message (1 Jan 2027)
// Notifications that reach the owner when no page is open: a Telegram bot.
//
// The owner creates a bot with Telegram's @BotFather, starts a chat with it, and enters the bot
// token and the chat id on the AI page's "Telegram" card. The token is encrypted on the server
// and never sent back to a browser. Messages are plain text: a price alert that fired, the risk
// guard locking the day, the 3:45 PM day report — each switchable.
//
// Nothing here can trade. Telegram receives only the text of the message.
//
// 2 Jan 2027: every message speaks to the signed-in owner by name (`who`, from app.js, or the name typed on the card), and every one is
// also handed to the e-mail of the hour (`mail`, server/mail-digest.js), whether Telegram took it or not.

const NAME = "notify/settings.json";
const KINDS = ["alerts", "risk", "dayReport", "ops", "stops", "calls", "trades", "market"];
// 30 Dec 2026: these switches hold for WhatsApp too (the first three only ever ruled Telegram; WhatsApp has its own switch)
const BOTH = new Set(["ops", "stops", "calls", "trades", "market"]);

class NotifyError extends Error {
  constructor(/** @type {string} */ message, /** @type {string} */ code = "invalid", /** @type {number} */ status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

class Notifier {
  constructor(/** @type {ConstructorArgs} */ { docs, secrets, fetchImpl = globalThis.fetch, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.secrets = secrets;
    this.fetch = fetchImpl;
    this.now = now;
    this.log = log;
    this.voice = new Voice({ now });
    /** @type {number[]} */ this.waits = [3000, 20000]; // a message Telegram did not take is tried again after these
    this.callsProven = () => false; // set by the app: are the live calls proven after costs?
    /** @type {() => string} */ this.parked = () => ""; // set by the app: why this server is not the live one (server/clone/standby.js)
    /** @type {() => string} */ this.who = () => ""; // set by the app: the name on the owner's sign-in record
    /** @type {Mail | null} */ this.mail = null; // set by the app: the e-mail of the hour (server/mail-digest.js)
  }

  _load() {
    return this.docs.read(NAME, null) || {};
  }

  _token() {
    const d = this._load();
    if (!d.tokenEnc) return "";
    try {
      return /** @type {string} */ (this.secrets.decrypt(d.tokenEnc) || "");
    } catch (_) {
      return "";
    }
  }

  /** The name every message speaks to: what was typed on the card, else the sign-in record's; "" when neither is known. */
  name() {
    return firstName(this._load().name || this.who());
  }

  /** Is this kind of message wanted? On until it is switched off; the live calls only once proven, or when switched on. */
  on(/** @type {string} */ kind) {
    const k = (this._load().kinds || {})[kind];
    if (typeof k === "boolean") return k;
    return kind !== "calls" || Boolean(this.callsProven());
  }

  /** Is there anybody to write to: Telegram set up, WhatsApp switched on (`alsoOn`, from app.js), or the e-mail of the hour? */
  reaches() {
    const more = /** @type {Also} */ (this).alsoOn;
    return Boolean((this._token() && this._load().chatId) || (typeof more === "function" && more()) || (this.mail && this.mail.on()));
  }

  /** What the page may see: never the token, only a hint. */
  status() {
    const d = this._load();
    const t = this._token();
    return {
      configured: Boolean(t && d.chatId),
      tokenHint: t ? `${t.slice(0, 4)}…${t.slice(-4)}` : "",
      chatId: d.chatId || "",
      kinds: Object.fromEntries(KINDS.map((k) => [k, this.on(k)])),
      callsProven: Boolean(this.callsProven()),
      lastSent: d.lastSent || null,
      lastError: d.lastError || "",
      name: this.name(),
      ...(this.mail ? { mail: this.mail.status() } : {}),
    };
  }

  /** Save the bot token (blank keeps the saved one), the chat id and which messages to send. */
  set(/** @type {{ token?: string, chatId?: string, kinds?: Kinds, remove?: boolean, name?: string, mail?: { on?: boolean } }} */ { token, chatId, kinds, remove, name, mail } = {}) {
    const d = this._load();
    if (mail && typeof mail.on === "boolean" && this.mail) this.mail.set({ on: mail.on });
    if (remove) {
      this.docs.write(NAME, d.name ? { name: d.name } : {}); // the name is the owner's, not Telegram's
      return this.status();
    }
    if (token !== undefined && String(token).trim()) {
      const t = String(token).trim();
      // Telegram bot tokens look like 123456789:AA… (digits, a colon, then 30+ safe characters)
      if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(t)) throw new NotifyError("That does not look like a Telegram bot token (it is digits, a colon, then a long code — from @BotFather).");
      d.tokenEnc = this.secrets.encrypt(t);
    }
    if (chatId !== undefined) {
      const c = String(chatId).trim();
      if (c && !/^-?\d{3,20}$|^@[A-Za-z0-9_]{4,40}$/.test(c)) throw new NotifyError("The chat id is a number (for a group it starts with a minus) or a @channelname.");
      d.chatId = c;
    }
    if (name !== undefined) d.name = firstName(name);
    // only what the page sent: a page from before a kind existed says nothing about it
    if (kinds && typeof kinds === "object") d.kinds = { ...(d.kinds || {}), ...Object.fromEntries(KINDS.filter((k) => typeof kinds[/** @type {keyof Kinds} */ (k)] === "boolean").map((k) => [k, kinds[/** @type {keyof Kinds} */ (k)]])) };
    this.docs.write(NAME, d);
    return this.status();
  }

  /** Send one message. Quietly does nothing when it is not set up, or that kind is switched off. */
  /**
   * @param again a repeat of a message Telegram did not take: WhatsApp had its copy the first time
   * @param tries how often it was tried before
   * @param only  "telegram": WhatsApp has its own of this kind · @param mail false: not worth a line in the e-mail (it has its own table)
   * @param retry an "alerts" message nobody else repeats (news, filings): tried again here like the others
   * @returns {Promise<{ sent: boolean, reason?: string }>}
   */
  async send(/** @type {string} */ said, /** @type {string} */ kind = "alerts", /** @type {{ again?: boolean, tries?: number, only?: string, mail?: boolean, retry?: boolean }} */ { again = false, tries = 0, only = "", mail = true, retry = false } = {}) {
    if (this.parked()) return { sent: false, reason: "standby" };
    if (BOTH.has(kind) && !this.on(kind)) return { sent: false, reason: "switched_off" };
    const text = address(said, this.name());
    // kept for the e-mail of the hour first: it is there also when neither phone message gets through
    if (this.mail && mail && kind !== "test" && !again && (!KINDS.includes(kind) || this.on(kind))) this.mail.note(said, kind);
    // the same message to WhatsApp too, when WhatsApp Trading is on (server/whatsapp.js)
    if (typeof (/** @type {Also} */ (this).also) === "function" && kind !== "test" && !again && only !== "telegram") Promise.resolve().then(() => /** @type {Required<Also>} */ (/** @type {unknown} */ (this)).also(text, kind)).catch(() => {});
    const d = this._load();
    const token = this._token();
    if (!token || !d.chatId) return { sent: false, reason: "not_configured" };
    if (KINDS.includes(kind) && !this.on(kind)) return { sent: false, reason: "switched_off" };
    try {
      const res = await this.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: d.chatId, text: plain(text).slice(0, 3900), disable_web_page_preview: true }),
        signal: AbortSignal.timeout(10000), // a phone note never holds the price alerts up for minutes
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j || !j.ok) throw Object.assign(new Error((j && j.description) || `Telegram answered ${res.status}`), { final: res.status < 500 && res.status !== 429 });
      const d2 = this._load();
      d2.lastSent = new Date(this.now()).toISOString();
      d2.lastError = "";
      this.docs.write(NAME, d2);
      return { sent: true };
    } catch (err) {
      const d2 = this._load();
      d2.lastError = String(err && err.message ? err.message : err).replace(token, "…").slice(0, 200);
      this.docs.write(NAME, d2);
      this.log.log(`[notify] Telegram failed: ${d2.lastError}`);
      // an order, a stop or a guard is not lost to one dropped connection (1 Jan 2027). Not after a timeout: that one may have arrived.
      // The price alerts are kept and repeated by their own watch (alert-watch.js).
      if (!err.final && err.name !== "TimeoutError" && (kind !== "alerts" || retry) && kind !== "test" && tries < this.waits.length) {
        const next = sleep(this.waits[tries]).then(() => this.send(said, kind, { again: true, tries: tries + 1, retry }));
        // the order messages come one after another: the first second try is waited for, so "opened" does not arrive after "closed"
        if (kind === "trades" && !tries) return next;
        next.catch(() => {});
      }
      return { sent: false, reason: d2.lastError };
    }
  }

  async test() {
    const r = await this.send(this.voice.say(["✅ *TEST MESSAGE · Telegram is connected*", "Order executions, stop-loss updates, results, price alerts, risk notices and the 3:45 PM day report are sent to this chat."]), "test");
    if (!r.sent) throw new NotifyError(r.reason === "not_configured" ? "Save the bot token and the chat id first." : `Telegram did not accept it: ${r.reason}`, "failed", 502);
    return this.status();
  }
}

function mountNotify(/** @type {Application} */ app, /** @type {{ notifier: Notifier, requireSuper: Guard, limiter: Limiter }} */ { notifier, requireSuper, limiter }) {
  const wrap = (/** @type {(req: Req) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      if (err instanceof NotifyError || (err && err.code === "mail_not_sent")) return res.status(err.status).json({ error: err.code, message: err.message });
      res.status(500).json({ error: "notify_failed", message: "The notification settings could not be saved." });
    }
  };
  app.get("/api/admin/notify", requireSuper, wrap(async () => notifier.status()));
  app.put("/api/admin/notify", requireSuper, limiter(30, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => notifier.set(req.body || {})));
  app.post("/api/admin/notify/test", requireSuper, limiter(10, 10 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    if (!req.body || req.body.channel !== "email") return notifier.test();
    // the e-mail of the hour, now: the same mail the clock sends, with everything that waits
    if (!notifier.mail) throw new NotifyError("E-mail updates are not running on this server.", "off", 409);
    await notifier.mail.sendNow();
    return notifier.status();
  }));
}

module.exports = { Notifier, mountNotify };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {import("./types/http").Guard} Guard */
/** @typedef {import("./types/http").Limiter} Limiter */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/http").Req} Req */
/** @typedef {Notifier & { also?: (text: string, kind: string) => unknown, alsoOn?: () => boolean }} Also  app.js adds the WhatsApp copy */
/** @typedef {import("express").Application} Application */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ docs: FileDocs, secrets: { encrypt: (t: unknown) => unknown, decrypt: (b: unknown) => unknown }, fetchImpl?: Function, now?: () => number, log?: Log }} ConstructorArgs */
/** @typedef {{ alerts?: boolean, risk?: boolean, dayReport?: boolean, calls?: boolean, ops?: boolean, trades?: boolean, stops?: boolean, market?: boolean }} Kinds */
/** @typedef {Pick<InstanceType<typeof import("./mail-digest").MailDigest>, "note" | "on" | "status" | "set" | "sendNow">} Mail */
