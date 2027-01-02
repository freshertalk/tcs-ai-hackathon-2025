"use strict";
// What the phone is told of by itself, when there is a reason (2 Jan 2027, the owner: "keep sending alerts, news and all messages on
// Telegram, WhatsApp instantly … frequently as on need basis"). Beside the orders, stops, calls and price alerts, which have their own:
//
//   BEFORE THE OPEN  8:45 AM on a trading day: the world, NIFTY's levels, the stocks to watch, whose results are due.
//   A LARGE MOVE     NIFTY 0.6% away from where it was last told (first: from the last close), at most once in ten minutes.
//   OPEN POSITIONS   every half hour while any is open, on Telegram (WhatsApp Trading has its own, at the owner's own interval).
//   NEWS             on a held or followed stock, and policy or macro news that moves the whole market (`news`).
//   FILINGS          what a held or followed company tells NSE, within about five minutes of it; the routine ones are left to the e-mail.
//
// No timer of its own: asked every 15 seconds by the price alerts' watch. No AI, no order.

const { num, istDate, upTo2 } = require("./figures");
const { clockAt } = require("./market/session");
const { isRoutine } = require("./mail-facts");

const NAME = "notify/pulse.json"; // { day, brief, mark, markAt, movedAt, rowsAt, news: { n, market }, said: { SYMBOL: ms } }
const IST = 5.5 * 3600000;
const MIN = 60000;
const MOVE_PCT = 0.6;
const MOVE_GAP_MS = 10 * MIN;
const EVERY_MS = 30 * MIN;
const SAME_STOCK_MS = 15 * MIN; // ordinary stories about one stock; the same story from five papers is one message
const NEWS_A_DAY = 40;
const MARKET_A_DAY = 10;
const MARKET_GAP_MS = 20 * MIN;
const FRESH_MS = 2 * 3600000; // older than this when it is first read: it waits for the e-mail
const pctOf = (/** @type {number} */ a, /** @type {number} */ b) => ((a - b) / b) * 100;

class Pulse {
  constructor(/** @type {ConstructorArgs} */ { docs, voice, send, focus, context, positions, setup = () => null, picks = () => [], results = () => [], isTradingDay, isOpen, now = () => Date.now(), log = console }) {
    this.docs = docs;
    this.voice = voice;
    this.send = send;
    this.focus = focus;
    this.context = context;
    this.positions = positions;
    this.setup = setup;
    this.picks = picks;
    this.results = results;
    this.isTradingDay = isTradingDay;
    this.isOpen = isOpen;
    this.now = now;
    this.log = log;
    this.lookedAt = 0;
    this.busy = false;
    /** @type {State | null} */ this._s = null;
  }

  /** Today's page of the notebook. @returns {State} */
  _today() {
    const day = istDate(this.now());
    if (!this._s) this._s = this.docs.read(NAME, null);
    if (!this._s || this._s.day !== day) this._s = { day, brief: false, mark: null, markAt: 0, movedAt: 0, rowsAt: 0, n: 0, market: 0, marketAt: 0, said: {} };
    return this._s;
  }
  _save() {
    this.docs.write(NAME, this._s);
  }

  /** Asked every 15 seconds; it looks once a minute. */
  async look() {
    const now = this.now();
    if (this.busy || now - this.lookedAt < 55000) return;
    const day = istDate(now);
    if (!this.isTradingDay(day)) return;
    const t = new Date(now + IST);
    const mins = t.getUTCHours() * 60 + t.getUTCMinutes();
    const open = this.isOpen(now);
    const before = mins >= 525 && mins < 553 && !this._today().brief; // 8:45 to 9:13
    if (!open && !before) return;
    this.lookedAt = now;
    this.busy = true;
    try {
      if (before) await this._brief(day);
      if (open) {
        await this._move();
        await this._rows(mins);
      }
    } catch (err) {
      this.log.log(`[pulse] ${err && err.message ? err.message : err}`);
    } finally {
      this.busy = false;
    }
  }

  async _brief(/** @type {string} */ day) {
    const s = this._today();
    const ctx = await this.context();
    const sign = (/** @type {number} */ x) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;
    const world = ctx ? ctx.items.filter((x) => x.group === "world" && x.available && num(x.changePct)).slice(0, 4).map((x) => `${x.name} ${sign(x.changePct)}`) : [];
    const v = this.setup();
    const n = v && v.nifty && v.nifty.available ? v.nifty : null;
    const picks = this.picks().slice(0, 6);
    const { held, watch } = await this.focus();
    const mine = new Set([...held, ...watch]);
    const due = this.results(day).filter((x) => mine.has(x));
    const ban = v && v.ban ? v.ban.symbols.filter((x) => mine.has(x)) : [];
    const lines = [
      world.length ? world.join(" · ") : "",
      n ? `NIFTY support ${(n.supports || []).slice(0, 2).map((x) => upTo2(x.price)).join(", ") || "—"} · resistance ${(n.resistances || []).slice(0, 2).map((x) => upTo2(x.price)).join(", ") || "—"}` : "",
      picks.length ? `To watch: ${picks.join(", ")}` : "",
      due.length || ban.length ? [due.length && `Results today: ${due.join(", ")}`, ban.length && `F&O ban: ${ban.join(", ")}`].filter(Boolean).join(" · ") : "",
    ].filter(Boolean);
    if (!lines.length) return; // nothing could be read yet: asked again in a minute
    s.brief = true;
    this._save();
    await this.send(this.voice.brief({ date: day, lines }), "market");
  }

  /** NIFTY far from where it was last told. */
  async _move() {
    const ctx = await this.context();
    const n = ctx && ctx.nifty;
    if (!ctx || !n || !num(n.last) || !(n.last > 0)) return;
    const s = this._today();
    const now = this.now();
    if (s.mark === null) {
      s.mark = num(n.prevClose) && n.prevClose > 0 ? n.prevClose : n.last;
      this._save();
    }
    const pct = pctOf(n.last, /** @type {number} */ (s.mark));
    if (Math.abs(pct) < MOVE_PCT || now - s.movedAt < MOVE_GAP_MS) return;
    const from = s.markAt ? `since ${clockAt(s.markAt)}` : "since the last close";
    Object.assign(s, { mark: n.last, markAt: now, movedAt: now });
    this._save();
    await this.send(this.voice.moved({ last: n.last, pct, from, dayPct: num(n.changePct) ? n.changePct : null, vix: ctx.vix && num(ctx.vix.last) ? ctx.vix.last : null }), "market");
  }

  /** The open positions, every half hour. */
  async _rows(/** @type {number} */ mins) {
    const s = this._today();
    const now = this.now();
    if (mins < 575 || now - s.rowsAt < EVERY_MS) return; // from 9:35
    const p = await this.positions();
    if (!p || !p.rows.length) return;
    s.rowsAt = now;
    this._save();
    // on Telegram only, and not in the e-mail, which has its own table of them
    Promise.resolve(this.send(this.voice.positions(p), "market", { only: "telegram", mail: false })).catch(() => {});
  }

  /** New stories from the News page (social/service.js), read once each. */
  async news(/** @type {Story[]} */ items) {
    const now = this.now();
    const s = this._today();
    const { held, watch } = await this.focus();
    const pos = new Set(held);
    const mine = new Set([...held, ...watch]);
    for (const it of items) {
      if (!it.relevant || now - it.at > FRESH_MS) continue;
      const hits = it.symbols.filter((x) => mine.has(x) && now - (s.said[x] || 0) > SAME_STOCK_MS);
      const mineOpen = hits.some((x) => pos.has(x));
      if (hits.length && (it.impact === "high" || (it.impact === "medium" && mineOpen))) {
        if (s.n >= NEWS_A_DAY && !mineOpen) continue;
        for (const x of hits) s.said[x] = now;
        s.n += 1;
        this._save();
        Promise.resolve(this.send(this.voice.news({ symbols: hits, held: mineOpen, tone: it.tone, impact: it.impact, title: it.title.slice(0, 130), source: it.source, link: it.link }), "alerts")).catch(() => {});
      } else if (!it.symbols.length && it.impact === "high" && ["policy", "macro"].includes(it.event) && s.market < MARKET_A_DAY && now - s.marketAt > MARKET_GAP_MS) {
        s.market += 1;
        s.marketAt = now;
        this._save();
        Promise.resolve(this.send(this.voice.marketNews({ tone: it.tone, title: it.title.slice(0, 130), source: it.source, link: it.link }), "alerts")).catch(() => {});
      }
    }
  }

  /** What NSE's feeds have just added (filings.js `onNew`). */
  async filed(/** @type {Filed[]} */ items, /** @type {Record<string, string>} */ labels = {}) {
    const now = this.now();
    const s = this._today();
    const { held, watch } = await this.focus();
    const pos = new Set(held);
    const mine = new Set([...held, ...watch]);
    for (const i of items.filter((x) => mine.has(x.sym) && !isRoutine(x))) {
      // a deal file is dated by its session's close and comes in the evening; anything else must be fresh
      if (now - i.at > (i.kind === "bulk" || i.kind === "block" ? 12 * 3600000 : FRESH_MS)) continue;
      const k = `nse:${i.sym}:${i.title}`.slice(0, 120);
      if (now - (s.said[k] || 0) < 6 * 3600000) continue; // the same subject filed twice (a PDF and its XBRL copy)
      s.said[k] = now;
      this._save();
      Promise.resolve(this.send(this.voice.filing({ symbol: i.sym, held: pos.has(i.sym), label: i.label || labels[i.kind] || "Filing", title: i.title, text: i.text && i.text !== i.title ? i.text : "", link: i.link }), "alerts")).catch(() => {});
    }
  }
}

module.exports = { Pulse };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./messages").Voice>} Voice */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./mail-facts").Setup} Setup */
/** @typedef {{ day: string, brief: boolean, mark: number | null, markAt: number, movedAt: number, rowsAt: number, n: number, market: number, marketAt: number, said: Record<string, number> }} State */
/** @typedef {{ nifty: { last: number, prevClose?: number, changePct?: number | null } | null, vix: { last: number } | null, items: { name: string, group: string, available: boolean, changePct: number }[] }} Context */
/** @typedef {{ relevant: boolean, at: number, symbols: string[], impact: string, event: string, tone: number, title: string, source: string, link: string }} Story */
/** @typedef {{ kind: string, label?: string, sym: string, title: string, text: string, link: string, at: number }} Filed */
/** @typedef {{ docs: FileDocs, voice: Voice, send: (text: string, kind: string, o?: { only?: string, mail?: boolean }) => unknown, focus: () => Promise<{ held: string[], watch: string[] }>, context: () => Promise<Context | null>, positions: () => Promise<Parameters<Voice["positions"]>[0] | null>, setup?: () => Setup | null, picks?: () => string[], results?: (day: string) => string[], isTradingDay: (day: string) => boolean, isOpen: (ms: number) => boolean, now?: () => number, log?: Log }} ConstructorArgs */
