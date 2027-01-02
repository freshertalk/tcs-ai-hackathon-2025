"use strict";
// The trade setup, as a service (23 Nov 2026): the fifteen readings of the morning "trade setup" every Indian desk reads — kept
// up to date BY ITSELF from Zerodha and NSE's public files, with no AI, no button and no refresh. The arithmetic is in
// market/setup.js.
//
//   FROM ZERODHA   NIFTY 50 and NIFTY BANK daily candles (the pivots), the NIFTY and BANKNIFTY option chains (walls, OI added
//                  and shed, PCR, max pain), India VIX, and every F&O stock's near-month future: its price and open interest
//                  now, and its daily open interest from Kite's history (once a day) — so build-ups are measured against the
//                  last session's close, as the exchanges' own reports do.
//   FROM NSE       the F&O ban list (nsearchives, every morning) and the FII/DII cash-market report (www.nseindia.com's public
//                  report, after the close); delivery comes from the desk's delivery files (market/delivery.js).
//                  The ASM and GSM surveillance lists (market/surveillance.js) are read on this clock too, morning and evening.
//   WHEN           every 30 seconds it looks at what is due: during the session the futures board and the option chains every
//                  two minutes and VIX every minute; the ban list from 8 AM until today's is out; the funds flow every half
//                  hour outside the session; the futures' daily OI once a day. A failed read keeps the last good one and says so.
//   THE LEAN       worked out from all of it (market/setup.js setupLean) and RECORDED: the morning's lean at 9:14 is scored after
//                  the close against NIFTY's day, so the screen and the AI can say how often it has been right.
//   WHO READS IT   the Trade setup workspace, the consensus forecast's refiner (each stock's build-up and the market's lean, as
//                  inputs that must prove themselves), TradeAI and the deep research (free data keys), and the trading-skills
//                  file every AI feature reads.
//
// It reads only. It cannot place, change or cancel an order, and it never asks an AI model.

const S = require("./market/setup");
const COSTS = require("./market/costs");
const { rolling } = require("./market/expiryday");
const { deadline } = require("./heal");

const IST = 5.5 * 3600 * 1000;
const DOC = "market/trade-setup.json";
const PROVE_DAYS = 40; // called sessions before the lean can be called proven
const FUTPREV = "market/setup-futprev.json";
const LEDGER = "market/setup-ledger.json";
const SECTION = "## Today's trade setup (automatic: levels, options, flows, PCR, VIX, build-ups, delivery, F&O ban)";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const BAN_URL = "https://nsearchives.nseindia.com/content/fo/fo_secban.csv";
const FLOW_URL = "https://www.nseindia.com/api/fiidiiTradeReact";
const MIN = 60000;

const { num, r2, istDate } = require("./figures");
const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const minuteOf = (/** @type {number} */ ms) => {
  const d = new Date(ms + IST);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const weekday = (/** @type {string} */ date) => {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};
const tick = () => new Promise((r) => setImmediate(r));

class TradeSetup {
  /**
   * @param market    the MarketService (daily, optionChain, context, futuresBoard, futureDaily, mode) — reads only
   * @param delivery  the DeliveryStore (high delivery) — optional
   * @param fetchImpl fetch for NSE's public files (tests give a fake)
   * @param surveillance the ASM and GSM lists (market/surveillance.js) — optional
   */
  constructor(/** @type {ConstructorArgs} */ { market, delivery = null, surveillance = null, docs, playbook = null, fetchImpl = null, now = () => Date.now(), log = console, isTradingDay = weekday }) {
    this.market = market;
    this.delivery = delivery;
    this.surveillance = surveillance;
    this.docs = docs;
    this.playbook = playbook;
    this.fetch = fetchImpl || ((...a) => globalThis.fetch(.../** @type {Parameters<typeof globalThis.fetch>} */ (a)));
    this.now = now;
    this.log = log;
    this.isTradingDay = isTradingDay;
    this.state = (docs && docs.read(DOC, null)) || {};
    /** @type {Record<string, number>} */ this.due = {};
    this._busy = null;
    this.timer = null;
    /** @type {Record<string, string>} */ this.errors = {};
  }

  _connected() {
    return typeof this.market.mode === "function" && this.market.mode() === "kite";
  }
  _save() {
    this.state.at = iso(this.now());
    if (this.docs) this.docs.write(DOC, this.state);
  }
  _ok(/** @type {string} */ part, /** @type {unknown} */ value) {
    this.state[part] = value;
    this.state.times = { ...(this.state.times || {}), [part]: iso(this.now()) };
    delete this.errors[part];
  }
  _fail(/** @type {string} */ part, /** @type {Error | MarketError | KiteError} */ err) {
    this.errors[part] = (err && err.message) || String(err);
  }
  /** Is `part` due again? `every` in ms. */
  _isDue(/** @type {string} */ part, /** @type {number} */ every) {
    const last = this.due[part] || 0;
    if (this.now() - last < every) return false;
    this.due[part] = this.now();
    return true;
  }

  /* --------------------------------------------------------------------------- the readings */
  async _indexLevels() {
    const now = this.now();
    const today = istDate(now);
    const done = minuteOf(now) >= 15 * 60 + 30 || !this.isTradingDay(today);
    const one = async (/** @type {string} */ sym, /** @type {string} */ name) => {
      const d = await this.market.daily(sym);
      const c = (d && d.candles) || [];
      const base = [...c].reverse().find((x) => (done ? x.t <= today : x.t < today));
      return base ? { name, basedOn: base.t, prev: { h: base.h, l: base.l, c: base.c } } : null;
    };
    const [n, b] = await Promise.all([one("NIFTY 50", "NIFTY 50"), one("NIFTY BANK", "NIFTY BANK")]);
    this._ok("indexPrev", { nifty: n, bank: b, forNext: done });
  }

  async _chains() {
    const [n, b] = await Promise.all([this.market.optionChain("NIFTY", { strikes: 20 }).catch((/** @type {KiteError} */ e) => ({ available: false, reason: e.message })), this.market.optionChain("BANKNIFTY", { strikes: 20 }).catch((/** @type {KiteError} */ e) => ({ available: false, reason: e.message }))]);
    // only what the setup shows is kept (the full chain is the option chain page's)
    const slim = (/** @type {Nifty} */ c) => (c && c.available ? { available: true, expiry: c.expiry, daysToExpiry: c.daysToExpiry, spot: c.spot, lot: c.lot, pcr: c.pcr, pcrVol: c.pcrVol, maxPain: c.maxPain, support: c.support, resistance: c.resistance, callWalls: c.callWalls, putWalls: c.putWalls, freshWriting: c.freshWriting, future: c.future, bias: c.bias, oiChangeSince: c.oiChangeSince, rows: (c.rows || []).map((r) => ({ strike: r.strike, ce: r.ce ? { oi: r.ce.oi, oiChange: r.ce.oiChange, last: r.ce.last } : null, pe: r.pe ? { oi: r.pe.oi, oiChange: r.pe.oiChange, last: r.pe.last } : null })) } : { available: false, reason: (c && c.reason) || "No option chain." });
    this._ok("chains", { nifty: slim(n), bank: slim(b) });
  }

  async _vix() {
    const ctx = await this.market.context();
    const items = (ctx && ctx.items) || [];
    const v = items.find((/** @type {Shape} */ x) => x.id === "vix");
    const n = items.find((/** @type {{ id: string, available: boolean, last: number }} */ x) => x.id === "nifty");
    const bk = items.find((/** @type {{ id: string, available: boolean, last: number }} */ x) => x.id === "bank");
    this._ok("vix", v && v.available ? { last: v.last, changePct: v.changePct } : null);
    this._ok("spot", { nifty: n && n.available ? n.last : null, bank: bk && bk.available ? bk.last : null });
  }

  async _board() {
    const b = await this.market.futuresBoard();
    if (!b || !b.available) throw new Error((b && b.reason) || "No futures board.");
    this._ok("board", { at: b.at, expiry: b.expiry, rows: b.rows.map((r) => ({ symbol: r.symbol, future: r.future, token: r.token, last: r.last, prevClose: r.prevClose, oi: r.oi })) });
  }

  /** Once a day: every future's daily open interest (Kite history), for "against the last session" and the last session's own build-ups. */
  async _futPrev() {
    const today = istDate(this.now());
    const have = (this.docs && this.docs.read(FUTPREV, null)) || null;
    const board = this.state.board;
    if (!board || !Array.isArray(board.rows) || !board.rows.length) throw new Error("The futures board is not read yet.");
    if (istDate(Date.parse(board.at)) !== today) throw new Error("The futures board is not today's yet.");
    // only rows of the contract the board trades today count; the rest are asked for (again)
    /** @type {Record<string, Row4>} */ const rows = {};
    if (have && have.date === today) for (const r of board.rows) if ((have.rows || {})[r.symbol]?.future === r.future) rows[r.symbol] = have.rows[r.symbol];
    for (const r of board.rows) {
      if (rows[r.symbol]) continue;
      try {
        const c = (await this.market.futureDaily(r.token, { days: 12 })).filter((/** @type {Shape2} */ x) => x.t < today && num(x.oi));
        const a = c[c.length - 1];
        const b = c[c.length - 2];
        if (a) rows[r.symbol] = { future: r.future, date: a.t, close: a.c, oi: a.oi, prevDate: b ? b.t : null, prevClose: b ? b.c : null, prevOi: b ? b.oi : null };
      } catch (err) {
        if (/session has expired|not connected/i.test(err.message || "")) throw err;
      }
      await tick();
    }
    const missing = board.rows.filter((/** @type {Row3} */ r) => !rows[r.symbol]).length;
    const rec = { date: today, rows, missing, at: iso(this.now()) };
    if (this.docs) this.docs.write(FUTPREV, rec);
    this._ok("futPrev", rec);
    if (missing > board.rows.length * 0.05) throw new Error(`Yesterday's open interest is missing for ${missing} of ${board.rows.length} futures; it is asked for again.`);
  }

  /**
   * The ban list, only while it is today's (30 Dec 2026). It is read after 8 AM; until then, and on a morning NSE's file cannot
   * be read, the list held is the last session's: a stock that left the ban overnight was still tagged "banned" and one that
   * entered it was not. An older list is no list.
   */
  _banToday() {
    const b = this.state.ban;
    return b && b.date === istDate(this.now()) ? b : null;
  }

  async _ban() {
    const today = istDate(this.now());
    if (this.state.ban && this.state.ban.date === today) return;
    const res = await this.fetch(BAN_URL, { headers: { "User-Agent": UA, Accept: "text/csv,*/*" }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`NSE answered HTTP ${res.status} for the ban list`);
    const b = S.banOf(await res.text());
    if (!b) throw new Error("The ban list had an unexpected format");
    this._ok("ban", b);
  }

  async _flows() {
    const res = await this.fetch(FLOW_URL, { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", "Accept-Language": "en-US,en;q=0.9", Referer: "https://www.nseindia.com/" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`NSE answered HTTP ${res.status} for the FII/DII report`);
    const f = S.flowsOf(await res.json());
    if (!f) throw new Error("The FII/DII report had an unexpected format");
    this._ok("flows", f);
  }

  _deliveryTop() {
    if (!this.delivery || typeof this.delivery.highDelivery !== "function") return;
    const fno = this.state.board && Array.isArray(this.state.board.rows) ? this.state.board.rows.map((/** @type {Row3} */ r) => r.symbol) : null;
    const d = this.delivery.highDelivery({ symbols: fno, limit: 15 });
    if (d) this._ok("delivery", d);
  }

  /* --------------------------------------------------------------------------- the view */
  /** The build-ups now (against the last session's close OI) and the last session's own. Worked out once per reading of the board
   * (30 Dec 2026): every stock's forecast asks for its own tag, and each question sorted all two hundred futures twice. */
  _builds() {
    const board = this.state.board;
    const fp = this.state.futPrev;
    if (this._built && this._built.board === board && this._built.fp === fp) return this._built.out;
    const out = this._buildsOf(board, fp);
    this._built = { board, fp, out };
    return out;
  }
  /**
   * 1 Jan 2027: not from a reading of the last three sessions of a contract: the positions rolling
   * over are read as sold out (a market of fresh longs was told as 40 of 40 stocks covering shorts).
   * @param {{ at: string, expiry: string, rows: Row3[] }} [board] @param {Fp} [fp]
   */
  _buildsOf(board, fp) {
    let live = null;
    let prev = null;
    if (board && fp && fp.rows && !rolling(istDate(Date.parse(board.at)))) {
      const rows = board.rows.map((r) => {
        const p = fp.rows[r.symbol];
        return p && p.future === r.future ? { symbol: r.symbol, last: r.last, prevClose: num(r.prevClose) ? r.prevClose : p.close, oi: r.oi, prevOi: p.oi } : null;
      }).filter(Boolean);
      live = S.buildups(/** @type {Parameters<typeof S.buildups>[0]} */ (rows));
    }
    const last = fp && fp.rows && Object.values(fp.rows)[0];
    if (fp && last && !rolling(last.date)) prev = S.buildups(Object.entries(fp.rows).map(([symbol, p]) => ({ symbol, last: p.close, prevClose: p.prevClose, oi: p.oi, prevOi: p.prevOi })));
    return { live: live && live.known ? live : null, prev: prev && prev.known ? prev : null };
  }

  /** The two indices' levels and the lean from every reading that is in. */
  _leanNow() {
    const st = this.state;
    /** @type {Partial<NonNullable<typeof st.indexPrev>>} */ const ip = st.indexPrev || {};
    /** @type {Partial<NonNullable<typeof st.chains>>} */ const ch = st.chains || {};
    /** @type {Partial<NonNullable<typeof st.spot>>} */ const spot = st.spot || {};
    const nifty = ip.nifty ? S.keyLevels({ name: "NIFTY 50", prev: ip.nifty.prev, spot: spot.nifty || (ch.nifty && ch.nifty.spot), chain: ch.nifty }) : null;
    const bank = ip.bank ? S.keyLevels({ name: "NIFTY BANK", prev: ip.bank.prev, spot: spot.bank || (ch.bank && ch.bank.spot), chain: ch.bank }) : null;
    if (nifty && ip.nifty) nifty.basedOn = ip.nifty.basedOn;
    if (bank && ip.bank) bank.basedOn = ip.bank.basedOn;
    const { live, prev: before } = this._builds();
    const sessionOn = this._inSession(this.now());
    // 2 Jan 2027: after the close the session just finished is the last one. `before` is made of candles dated earlier than today, so on a
    // Friday evening the page gave Thursday against Wednesday as "the last finished session", and the lean counted it
    const at = Date.parse(this.state.board?.at || "");
    const own = Object.values(this.state.futPrev?.rows || {})[0];
    const prev = !sessionOn && live && at > 0 && minuteOf(at) >= 15 * 60 + 30 && own && own.date < istDate(at) ? live : before;
    const build = sessionOn ? live : null;
    return { nifty, bank, build, prev, live, sessionOn, lean: S.setupLean({ nifty, bank, chain: ch.nifty, vix: st.vix, flows: st.flows, build: build || prev || live }) };
  }

  /** Everything the setup shows now. */
  view() {
    const st = this.state;
    /** @type {Partial<NonNullable<typeof st.chains>>} */ const ch = st.chains || {};
    const { nifty, bank, build, prev, live, sessionOn, lean } = this._leanNow();
    const options = {
      niftyCalls: S.optionSide(ch.nifty, "ce"),
      niftyPuts: S.optionSide(ch.nifty, "pe"),
      bankCalls: S.optionSide(ch.bank, "ce"),
      bankPuts: S.optionSide(ch.bank, "pe"),
    };
    const out = {
      available: Boolean(nifty || this._banToday() || st.flows || live || prev),
      asOf: st.at || null,
      connected: this._connected(),
      sessionOn,
      nifty,
      bank,
      options,
      pcr: { nifty: ch.nifty && ch.nifty.available ? ch.nifty.pcr : null, bank: ch.bank && ch.bank.available ? ch.bank.pcr : null, niftyVol: ch.nifty && ch.nifty.available ? ch.nifty.pcrVol : null, expiry: ch.nifty && ch.nifty.available ? ch.nifty.expiry : null },
      maxPain: { nifty: ch.nifty && ch.nifty.available ? ch.nifty.maxPain : null, bank: ch.bank && ch.bank.available ? ch.bank.maxPain : null },
      vix: st.vix || null,
      flows: st.flows || null,
      build,
      prevBuild: prev,
      buildNote: !build && !prev && rolling(istDate(this.now())) ? "Not shown in the last three sessions to the monthly expiry: positions moving to the next contract look like positions closed." : null,
      buildBasis: build ? `now, against each future's open interest at the last close (${(st.futPrev && Object.values(st.futPrev.rows || {})[0])?.date || "the last session"})` : prev ? "the last finished session against the one before" : null,
      delivery: (st.delivery && st.delivery.list) || [],
      deliveryAsOf: st.delivery ? st.delivery.asOf : null,
      ban: this._banToday(),
      surveillance: this.surveillance ? this.surveillance.status() : null,
      lean,
      record: this.record(),
      times: st.times || {},
      errors: { ...this.errors },
      rule: "Pivots: P = (H+L+C)/3, R1 = 2P−L, S1 = 2P−H, R2 = P+(H−L), S2 = P−(H−L), R3 = H+2(P−L), S3 = L−2(H−P) from the last finished session. Build-ups: a future's price change against its open-interest change since the last close — long build-up (up, OI up), short build-up (down, OI up), short covering (up, OI down), long unwinding (down, OI down). PCR = puts' OI ÷ calls' OI over the 41 strikes around the money, nearest expiry. High delivery: delivered share of the last session's volume at least 1.3× the stock's 20-session average. The lean weighs NIFTY against its pivot 1.2, the option chain 1.5, the build-up breadth 1.3, the funds flow 0.9, VIX 0.8 and BANKNIFTY against its pivot 0.6 — a lean with its reasons and its measured record, never a promise.",
    };
    return out;
  }

  /** A compact copy for the AI (free data). */
  brief() {
    const v = this.view();
    const lists = (/** @type {BuildupsOut} */ b) => (b ? Object.fromEntries(Object.entries(b.lists).map(([k, l]) => [k, l.slice(0, 8).map((x) => `${x.symbol} ${x.changePct >= 0 ? "+" : ""}${x.changePct}% OI ${x.oiChangePct >= 0 ? "+" : ""}${x.oiChangePct}%`)])) : null);
    return {
      asOf: v.asOf,
      lean: { label: v.lean.label, score: v.lean.score, agreement: v.lean.agreement, reasons: v.lean.votes.map((/** @type {Shape3} */ x) => x.why) },
      record: v.record,
      nifty: v.nifty && v.nifty.available ? { pivot: v.nifty.pivot, supports: v.nifty.supports, resistances: v.nifty.resistances, walls: v.nifty.walls } : null,
      bank: v.bank && v.bank.available ? { pivot: v.bank.pivot, supports: v.bank.supports, resistances: v.bank.resistances, walls: v.bank.walls } : null,
      options: Object.fromEntries(Object.entries(v.options).map(([k, x]) => [k, x ? x.read : null])),
      pcr: v.pcr,
      maxPain: v.maxPain,
      vix: v.vix,
      flows: v.flows,
      buildNow: v.build ? { counts: v.build.counts, breadth: v.build.breadth, top: lists(v.build) } : null,
      buildLastSession: v.prevBuild ? { counts: v.prevBuild.counts, breadth: v.prevBuild.breadth, top: lists(v.prevBuild) } : null,
      highDelivery: v.delivery.slice(0, 10).map((/** @type {ViewDeliveryRow | ReadDeliveryListRow} */ x) => `${x.symbol} ${x.delivPct}% (${x.vsAvg}× avg, ${x.changePct >= 0 ? "+" : ""}${x.changePct}%)`),
      fnoBan: v.ban ? v.ban.symbols : null,
    };
  }

  /** One stock's tags (its build-up now and last session, the ban, high delivery, the exchange's surveillance: null or { list, stage, text, since }). */
  forStock(/** @type {string} */ symbol) {
    const { live, prev } = this._builds();
    const tags = S.stockTags(symbol, { build: this._inSession(this.now()) ? live : null, prevBuild: prev, ban: this._banToday(), delivery: (this.state.delivery && this.state.delivery.list) || [] });
    return { ...tags, surveillance: this.surveillance ? this.surveillance.flagOf(symbol) : null, barred: typeof /** @type {Added} */ (/** @type {unknown} */ (this)).barOf === "function" ? /** @type {{ barOf: (symbol: string) => unknown }} */ (/** @type {unknown} */ (this)).barOf(symbol) : null };
  }

  /** The market's lean now, −1…+1 (the refiner's input). */
  leanNow() {
    return this._leanNow().lean.lean || 0;
  }

  fingerprint() {
    const st = this.state;
    return [st.at, Object.keys(this.errors).join(",")].join("|");
  }

  /* --------------------------------------------------------------------------- the record */
  _ledger() {
    return (this.docs && this.docs.read(LEDGER, null)) || { days: [] };
  }
  /** Between 9:10 and the open the morning's lean is written down; after the close it is scored: from NIFTY's open (what a trade of the
   * day can take) and, beside it, from the previous close. Until 30 Dec 2026 only the second was kept: the gap is over before the first
   * order can be sent, and a lean that reads the pre-open price is "right" about it by looking. A lean first written after the open is
   * not scored: it has seen part of what it is asked about. */
  async _recordLean() {
    const now = this.now();
    const today = istDate(now);
    const min = minuteOf(now);
    const L = this._ledger();
    // a weekend or a holiday has no open to be right about: such days were written until 30 Dec 2026 and looked for ever after
    const kept = L.days.filter((/** @type {LedgerDay | ReadDay} */ d) => d.fromOpenPct !== undefined || this.isTradingDay(d.date));
    let changed = kept.length < L.days.length;
    L.days = kept;
    let day = L.days.find((/** @type {LedgerDay | ReadDay} */ d) => d.date === today);
    if (!day && this.isTradingDay(today) && min >= 9 * 60 + 10 && min < 9 * 60 + 15) {
      const { lean } = this._leanNow();
      day = { date: today, score: lean.score, label: lean.label, agreement: lean.agreement, at: iso(now) };
      L.days = [...L.days, day].slice(-250);
      if (this.docs) this.docs.write(LEDGER, L);
    }
    // every finished day without its move from the open (the days before 30 Dec 2026 are filled in the same way)
    const open = L.days.filter((/** @type {LedgerDay | ReadDay} */ d) => d.fromOpenPct === undefined && (d.date < today || (d.date === today && min >= 15 * 60 + 35)));
    if (!open.length || this.now() < (this._scoreAgain || 0)) {
      if (changed && this.docs) this.docs.write(LEDGER, L);
      return;
    }
    const d = await this.market.daily("NIFTY 50");
    const c = (d && d.candles) || [];
    let scored = false;
    for (const x of open) {
      const i = c.findIndex((/** @type {DayBar} */ k) => k.t === x.date);
      if (i <= 0 || !(c[i].o > 0)) continue;
      const [was, k] = [c[i - 1], c[i]];
      const called = Math.abs(x.score) >= 12;
      x.niftyPrevClose = was.c;
      x.niftyOpen = k.o;
      x.niftyClose = k.c;
      x.changePct = r2(((k.c - was.c) / was.c) * 100);
      x.right = called ? Math.sign(x.score) === Math.sign(x.changePct) : null;
      x.fromOpenPct = r2(((k.c - k.o) / k.o) * 100);
      x.rightFromOpen = called ? Math.sign(x.score) === Math.sign(x.fromOpenPct) : null;
      scored = true;
    }
    if ((changed || scored) && this.docs) this.docs.write(LEDGER, L);
    if (!scored) this._scoreAgain = this.now() + 30 * MIN; // a day the history does not hold: not asked for again every minute
  }
  record() {
    const all = this._ledger().days;
    const before = (/** @type {ReadDay} */ d) => minuteOf(Date.parse(d.at)) < 9 * 60 + 15; // written before the open
    const days = all.filter((/** @type {ReadDay | LedgerDay} */ d) => typeof d.rightFromOpen === "boolean" && before(d));
    const right = days.filter((/** @type {ReadDay} */ d) => d.rightFromOpen).length;
    const close = all.filter((/** @type {ReadDay | LedgerDay} */ d) => typeof d.right === "boolean");
    const got = days.map((/** @type {ReadDay} */ d) => Math.sign(d.score) * d.fromOpenPct);
    const n = got.length;
    const mean = n ? got.reduce((/** @type {number} */ a, /** @type {number} */ x) => a + x, 0) / n : null;
    const sd = n > 1 ? Math.sqrt(got.reduce((/** @type {number} */ a, /** @type {number} */ x) => a + (x - Number(mean)) ** 2, 0) / (n - 1)) : null;
    const t = sd ? r2(Number(mean) / (sd / Math.sqrt(n))) : null;
    return {
      called: n,
      right,
      hitRate: n ? r2(right / n) : null,
      avgPct: n ? r2(mean) : null,
      t,
      // 1 Jan 2027: the standing rule's bar, as on every page; 2 Jan 2027: after a round trip's cost, as that rule says
      proven: n >= PROVE_DAYS && sd !== null && sd > 0 && (Number(mean) - COSTS.roundTripPct()) / (sd / Math.sqrt(n)) >= 3,
      need: PROVE_DAYS,
      fromClose: { called: close.length, right: close.filter((/** @type {ReadDay} */ d) => d.right).length },
      last: all.slice(-10).reverse(),
      rule: `The lean written down before the open (Neutral when between −12 and +12) is right when NIFTY closed on its side of the day's open. It is proven after ${PROVE_DAYS} called sessions whose average move is clear of luck.`,
    };
  }

  /* --------------------------------------------------------------------------- the schedule */
  _inSession(/** @type {number} */ ms) {
    const m = minuteOf(ms);
    return this.isTradingDay(istDate(ms)) && m >= 9 * 60 + 15 && m < 15 * 60 + 30;
  }

  async tickOnce() {
    if (this._busy) return this._busy;
    // a round that hangs (a network call that never answers) is let go after five minutes, so the next round runs (server/heal.js)
    this._busy = deadline((async () => {
      const now = this.now();
      const min = minuteOf(now);
      const on = this._inSession(now);
      const kite = this._connected();
      /** @type {Promise<unknown>[]} */ const tasks = [];
      const run = async (/** @type {string} */ part, /** @type {() => Promise<unknown>} */ fn) => {
        try {
          await fn();
        } catch (err) {
          this._fail(part, err);
        }
      };
      if (kite && this._isDue("index", on ? 5 * MIN : 60 * MIN)) tasks.push(run("indexPrev", () => this._indexLevels()));
      if (kite && this._isDue("vix", on ? MIN : 30 * MIN)) tasks.push(run("vix", () => this._vix()));
      if (kite && this._isDue("chains", on ? 2 * MIN : 60 * MIN)) tasks.push(run("chains", () => this._chains()));
      if (kite && this._isDue("board", on ? 2 * MIN : 60 * MIN)) tasks.push(run("board", () => this._board()));
      if (min >= 8 * 60 && this._isDue("ban", (this.state.ban && this.state.ban.date === istDate(now)) ? 120 * MIN : 15 * MIN)) tasks.push(run("ban", () => this._ban()));
      if (this.surveillance && this.surveillance.due(now) && this._isDue("surveillance", 15 * MIN)) tasks.push(run("surveillance", () => /** @type {Surveillance} */ (this.surveillance).refresh().then(() => delete this.errors.surveillance)));
      // Zerodha's own list of the stocks it takes intraday orders for: out by 8:30 AM, kept for the day once read (chattrade/master.js)
      if (typeof /** @type {Added} */ (/** @type {unknown} */ (this)).intraday === "function" && min >= 8 * 60 + 30 && this._isDue("intraday", 15 * MIN)) tasks.push(run("intraday", () => /** @type {{ intraday: () => Promise<unknown> }} */ (/** @type {unknown} */ (this)).intraday()));
      if (this._isDue("flows", on ? 120 * MIN : 30 * MIN)) tasks.push(run("flows", () => this._flows()));
      await Promise.all(tasks);
      // the futures' daily OI needs the board first (once a day; it takes a minute or two at Kite's history pace)
      if (kite && this.state.board && (!this.state.futPrev || this.state.futPrev.date !== istDate(now) || this.state.futPrev.missing > this.state.board.rows.length * 0.05) && this._isDue("futPrev", 20 * MIN)) await run("futPrev", () => this._futPrev());
      let more = false;
      if (this._isDue("delivery", 30 * MIN)) {
        await run("delivery", async () => this._deliveryTop());
        more = true;
      }
      if (tasks.length || more) this._save();
      await run("ledger", () => this._recordLean());
      if (this._isDue("teach", 30 * MIN)) this.teach();
    })(), 5 * 60000, "the trade setup's round")
      .catch((err) => this.log.error(`[setup] ${err.message}`))
      .finally(() => {
        this._busy = null;
      });
    return this._busy;
  }

  teach() {
    if (!this.playbook || typeof this.playbook.setSection !== "function") return false;
    const lines = S.linesOf(this.view()).map((l) => `- ${l}`);
    const r = this.record();
    lines.push(`- The setup lean's record: ${r.called ? `from the open, right on ${r.right} of ${r.called} called sessions (${Math.round(Number(r.hitRate) * 100)}%), average move ${Number(r.avgPct) >= 0 ? "+" : ""}${r.avgPct}%${r.proven ? "" : " — not proven, so no reason for a trade by itself"}` : "not scored yet"}. Weigh it as one input; a stock's own build-up (long build-up/short covering supportive, short build-up/long unwinding weak) matters more for that stock; never trade a stock in the F&O ban in derivatives.`);
    try {
      this.playbook.setSection(SECTION, lines.join("\n"));
      return true;
    } catch (_) {
      return false;
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tickOnce(), 30000);
    if (this.timer.unref) this.timer.unref();
    setTimeout(() => this.tickOnce(), 5000).unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { TradeSetup, DOC, LEDGER, SECTION, BAN_URL, FLOW_URL };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/playbook").Playbook>} Playbook */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./market/delivery").DeliveryStore>} DeliveryStore */
/** @typedef {InstanceType<typeof import("./market/kite").KiteError>} KiteError */
/** @typedef {InstanceType<typeof import("./market/service").MarketError>} MarketError */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./market/surveillance").Surveillance>} Surveillance */
/** @typedef {import("./types/records").Stored} ReadDay */
/** @typedef {import("./types/records").Stored} ReadDeliveryListRow */
/** @typedef {import("./market/setup").BuildupsOut} BuildupsOut */
/** @typedef {import("./market/setup").FlowsOfDii} FlowsOfDii */
/** @typedef {import("./market/setup").FlowsOfFii} FlowsOfFii */
/** @typedef {import("./types/http").Log} Log */
/** @typedef {import("./types/market").DayBar} DayBar */
/** @typedef {NonNullable<ReturnType<TradeSetup["brief"]>>} BriefOut */
/** @typedef {NonNullable<ReturnType<TradeSetup["record"]>> & { trades?: number, winPct?: number }} RecordOut */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["brief"]>>["options"]>} BriefOptions */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["view"]>>["pcr"]>} ViewPcr */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["view"]>>["maxPain"]>} ViewMaxPain */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["record"]>>["fromClose"]>} RecordFromClose */
/** @typedef {NonNullable<ReturnType<TradeSetup["view"]>>} ViewOut */
/** @typedef {{ market: MarketService, delivery?: DeliveryStore | null, surveillance?: Surveillance | null, docs: FileDocs, playbook?: Playbook | null, fetchImpl?: ((url: string, init?: RequestInit) => Promise<Answer>) | null, now?: () => number, log?: Log, isTradingDay?: (d: string) => boolean }} ConstructorArgs */
/** @typedef {{ nifty?: number | Nifty | null, bank?: number | Nifty | null, at?: string, expiry?: string, rows?: Row3[] | Record<string, Row4>, forNext?: boolean, date?: string, missing?: number, last?: number, changePct?: number, symbols?: string[], fii?: FlowsOfFii, dii?: FlowsOfDii, asOf?: string, list?: ListRow[] }} Value */
/** @typedef {{ available?: boolean, reason?: string, name?: string, basedOn?: string, prev?: { h: number, l: number, c: number }, expiry?: string, daysToExpiry?: number, spot?: number, lot?: number, pcr?: number, pcrVol?: number, maxPain?: number, support?: { strike: number }, resistance?: { strike: number }, callWalls?: undefined, putWalls?: undefined, freshWriting?: undefined, future?: undefined, bias?: { score: number, label: string, votes: unknown[] }, oiChangeSince?: undefined, rows?: Row2[], symbol?: string }} Nifty */
/** @typedef {{ strike: number, ce: { oi: number, oiChange: number, last: number }, pe: { oi: number, oiChange: number, last: number } }} Row2 */
/** @typedef {{ symbol: string, future: string, token: number, last: number, prevClose: number, oi: number, expiry?: string, lot?: number, volume?: number }} Row3 */
/** @typedef {{ future: string, date: string, close: number, oi: number, prevDate: string, prevClose: number, prevOi: number }} Row4 */
/** @typedef {{ symbol: string, delivPct: number, avgDelivPct: number, vsAvg: number, changePct: number }} ListRow */
/** @typedef {{ id: string, available: boolean, last: number, changePct?: number }} Shape */
/** @typedef {{ t: string, o?: number, h?: number, l?: number, c: number, v?: number, oi: number }} Shape2 */
/** @typedef {{ date: string, rows: Record<string, Row4>, missing: number, at: string }} Fp */
/** @typedef {{ id: string, label: string, weight: number, vote: number, why: string }} Shape3 */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["view"]>>["delivery"]>[number]} ViewDeliveryRow */
/** @typedef {NonNullable<NonNullable<ReturnType<TradeSetup["_ledger"]>>["days"]>[number]} LedgerDay */
/** @typedef {{ ok: boolean, status: number, text: () => Promise<string>, json: () => Promise<any> }} Answer what is read of a fetched page */
/** @typedef {{ barOf?: (symbol: string) => unknown, intraday?: () => Promise<unknown> }} Added what app.js adds */
