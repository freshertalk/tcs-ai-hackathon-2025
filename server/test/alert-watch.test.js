"use strict";
// Alerts that fire with no page open, and the Telegram messages that carry them. No network: a
// fake market and a fake Telegram.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AlertWatch, nseOpen } = require("../alert-watch");
const { Notifier } = require("../notify");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ s) => Date.parse(`${s}+05:30`);
const secrets = { encrypt: (/** @type {any} */ x) => `enc:${Buffer.from(x).toString("base64")}`, decrypt: (/** @type {string} */ x) => Buffer.from(x.slice(4), "base64").toString() };
const TOKEN = "123456789:AAtestonlyTESTONLYtestonlyTESTONLY12345";

/**
 * @param {{ id: string; symbol: string; dir: string; price: number; firedAt: null; }[]} alerts
 * @param {{ [x: string]: any; SBIN?: number; INFY?: number; TCS?: number; }} prices
 */
function fakeMarket(alerts, prices, mode = "kite") {
  return {
    list: alerts,
    mode: () => mode,
    alerts() {
      return { alerts: this.list };
    },
    /**
     * @param {string[]} symbols
     */
    async quotes(symbols) {
      return { quotes: Object.fromEntries(symbols.filter((/** @type {string} */ s) => prices[/** @type {keyof typeof prices} */ (s)]).map((/** @type {string} */ s) => [s, { last: prices[/** @type {keyof typeof prices} */ (s)] }])) };
    },
    /**
     * @param {string} id
     * @param {number} price
     */
    fireAlert(id, price) {
      const a = this.list.find((/** @type {{ id: any; }} */ x) => x.id === id);
      const first = !surely(a).firedAt;
      if (first) {
        surely(a).firedAt = /** @type {any} */ ("now");
        /** @type {any} */ (a).firedPrice = /** @type {any} */ (price);
      }
      return { alert: a, first };
    },
  };
}

function fakeTelegram() {
  /**
   * @type {{ url: string; body: any; }[]}
   */
  const sent = [];
  const fetchImpl = async (/** @type {any} */ url, /** @type {{ body: string; }} */ init) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { sent, fetchImpl };
}

const notifierWith = (/** @type {(...args: any[]) => any} */ fetchImpl) => new Notifier(/** @type {any} */ ({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-notify-"))), secrets, fetchImpl, log: { log() {} } }));

test("the NSE clock: weekdays 9:15 to 3:30 only", () => {
  assert.equal(nseOpen(at("2026-11-13T09:14:00")), false);
  assert.equal(nseOpen(at("2026-11-13T09:15:00")), true);
  assert.equal(nseOpen(at("2026-11-13T15:29:00")), true);
  assert.equal(nseOpen(at("2026-11-13T15:30:00")), false);
  assert.equal(nseOpen(at("2026-11-14T11:00:00")), false, "Saturday");
  assert.equal(nseOpen(at("2026-12-25T11:00:00")), false, "Christmas, a Friday");
  assert.equal(nseOpen(at("2026-02-01T11:00:00")), true, "the Budget Sunday");
});

test("a crossing fires once on the server, and the owner gets one Telegram message", async () => {
  const tg = fakeTelegram();
  const n = notifierWith(tg.fetchImpl);
  n.set({ token: TOKEN, chatId: "123456789" });
  const alerts = /** @type {any} */ ([
    { id: "a1", symbol: "SBIN", dir: "above", price: 800, note: "breakout", firedAt: null },
    { id: "a2", symbol: "INFY", dir: "below", price: 1400, firedAt: null },
    { id: "a3", symbol: "TCS", dir: "above", price: 4000, firedAt: null },
  ]);
  const market = fakeMarket(alerts, { SBIN: 801.5, INFY: 1450, TCS: 3990 });
  const w = new AlertWatch({ market: /** @type {any} */ (market), notifier: n, now: () => at("2026-11-13T10:30:00") });
  const fired = await w.tick();
  assert.deepEqual(
    fired.map((a) => a.id),
    ["a1"]
  );
  assert.equal(alerts[0].firedPrice, 801.5);
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].url, /api\.telegram\.org\/bot123456789:/);
  assert.equal(tg.sent[0].body.chat_id, "123456789");
  assert.match(tg.sent[0].body.text, /^🔔 PRICE ALERT · SBIN\nIs at ₹801\.5 — at or above ₹800\nNote: breakout/);
  // the next look does not fire it again
  assert.deepEqual(await w.tick(), []);
  assert.equal(tg.sent.length, 1);
  assert.equal(w.status().checked, 2);
});

test("1 Jan 2027: a crossing of the day's VWAP is read against the VWAP of each look; what followed is written a quarter of an hour later", async () => {
  const tg = fakeTelegram();
  const n = notifierWith(tg.fetchImpl);
  n.set({ token: TOKEN, chatId: "123456789" });
  const alerts = /** @type {any} */ ([
    { id: "v1", symbol: "SBIN", on: "vwap", dir: "above", price: 800, firedAt: null, createdAt: "2026-11-13T04:00:00.000Z" },
    { id: "p1", symbol: "INFY", dir: "above", price: 1500, firedAt: null, createdAt: "2026-11-13T04:00:00.000Z" },
  ]);
  /** @type {Record<string, any>} */ const q = { SBIN: { last: 803, avgPrice: 805, high: 810, low: 795, time: "2026-11-13T10:30:00+05:30" }, INFY: { last: 1490 } };
  /** @type {[string, number | null][]} */ const after = [];
  let now = at("2026-11-13T10:30:00");
  const market = {
    ...fakeMarket(alerts, {}),
    quotes: async (/** @type {string[]} */ symbols) => ({ quotes: Object.fromEntries(symbols.filter((s) => q[s]).map((s) => [s, q[s]])) }),
    fireAlert: (/** @type {string} */ id, /** @type {number} */ price) => {
      const a = alerts.find((/** @type {any} */ x) => x.id === id);
      const first = !a.firedAt;
      if (first) Object.assign(a, { firedAt: new Date(now).toISOString(), firedPrice: price });
      return { alert: a, first };
    },
    alertAfter: (/** @type {string} */ id, /** @type {number | null} */ pct) => {
      after.push([id, pct]);
      alerts.find((/** @type {any} */ a) => a.id === id).afterPct = pct;
    },
  };
  const w = new AlertWatch({ market: /** @type {any} */ (market), notifier: n, now: () => now });
  // above the price it was set at (800) and the day's high is far over it, but under the VWAP of now (805): nothing
  assert.deepEqual(await w.tick(), []);
  // a tick of the stream over the old level does not fire it either
  w._heard(/** @type {any} */ ({ token: 1, last: 812 }));
  assert.equal(alerts[0].firedAt, null);
  // the VWAP of now is under the price: crossed
  q.SBIN = { ...q.SBIN, last: 806.2, avgPrice: 805.4 };
  assert.deepEqual((await w.tick()).map((a) => a.id), ["v1"]);
  assert.equal(alerts[0].firedPrice, 806.2);
  assert.match(tg.sent[0].body.text, /SBIN\nCrossed above today's VWAP \(now ₹806\.2\)/);
  // ten minutes on: too early to say what followed
  now += 10 * 60000;
  await w.tick();
  assert.deepEqual(after, []);
  // sixteen minutes on: the move in the alert's own direction, once
  now += 6 * 60000;
  q.SBIN = { ...q.SBIN, last: 810.23 };
  await w.tick();
  await w.tick();
  assert.equal(after.length, 1);
  assert.equal(after[0][0], "v1");
  assert.ok(Math.abs(Number(after[0][1]) - 0.4999) < 0.001);
  // an alert whose look was missed (the server was away) is closed with nothing, not with a later price
  alerts.push({ id: "old", symbol: "INFY", dir: "below", price: 1480, firedAt: new Date(now - 3 * 3600000).toISOString(), firedPrice: 1479 });
  await w.tick();
  assert.deepEqual(after[1], ["old", null]);
});

test("outside market hours, without Zerodha, or with nothing waiting, nothing is read", async () => {
  let reads = 0;
  const m = fakeMarket([{ id: "a1", symbol: "SBIN", dir: "above", price: 1, firedAt: null }], { SBIN: 5 });
  const q = m.quotes.bind(m);
  m.quotes = async (s) => ((reads += 1), q(s));
  assert.deepEqual(await new AlertWatch(/** @type {any} */ ({ market: m, now: () => at("2026-11-13T16:00:00") })).tick(), []);
  assert.deepEqual(await new AlertWatch(/** @type {any} */ ({ market: { ...m, mode: () => "none" }, now: () => at("2026-11-13T10:00:00") })).tick(), []);
  assert.equal(reads, 0);
  const empty = fakeMarket([], {});
  assert.deepEqual(await new AlertWatch(/** @type {any} */ ({ market: empty, now: () => at("2026-11-13T10:00:00") })).tick(), []);
});

test("a touch between two looks is not missed: the day's high and low tell it, and yesterday's are not taken for today's", async () => {
  /**
   * @type {string[]}
   */
  const told = [];
  const quote = { SBIN: { last: 795, high: 803, low: 790, time: "2026-11-13 10:30:00" }, INFY: { last: 1450, high: 1460, low: 1440, time: "2026-11-12 15:29:59" } };
  const alerts = [
    { id: "day", symbol: "SBIN", dir: "above", price: 800, createdAt: "2026-11-13T04:50:00.000Z", firedAt: null }, // set at 10:20 today
    { id: "old", symbol: "SBIN", dir: "below", price: 791, createdAt: "2026-11-12T04:50:00.000Z", firedAt: null },
    { id: "yes", symbol: "INFY", dir: "above", price: 1455, createdAt: "2026-11-12T04:50:00.000Z", firedAt: null },
  ];
  const market = { ...fakeMarket(alerts, {}), quotes: async () => ({ quotes: quote }) };
  let t = at("2026-11-13T10:30:00");
  const w = new AlertWatch({ market: /** @type {any} */ (market), notifier: { send: async (x) => (told.push(x), { sent: true }) }, now: () => t });
  assert.deepEqual(
    (await w.tick()).map((a) => a.id),
    ["old"],
    "it waited since before the open: any trade of the day counts"
  );
  assert.match(told[0], /SBIN\*\nTouched ₹790 — at or below ₹791 \(now ₹795\)\n.* · 10:30 AM IST · alert only, no order sent$/);
  t += 15000;
  assert.deepEqual(await w.tick(), [], "the day's high of 803 was made before this alert was set");
  quote.SBIN = { ...quote.SBIN, high: 804.5 };
  t += 15000;
  assert.deepEqual(
    (await w.tick()).map((a) => [a.id, a.firedPrice]),
    [["day", 804.5]]
  );
  assert.equal(alerts[2].firedAt, null, "not traded yet today: that high is yesterday's");
});

test("the stream's own ticks fire an alert at once, and only its stocks are asked of the stream", async () => {
  const { EventEmitter } = require("node:events");
  const ticker = /** @type {any} */ (new EventEmitter());
  const asked = new Set();
  ticker.subscribe = (/** @type {any[]} */ l) => l.forEach((/** @type {any} */ x) => asked.add(x));
  ticker.unsubscribe = (/** @type {any[]} */ l) => l.forEach((/** @type {any} */ x) => asked.delete(x));
  const alerts = /** @type {any} */ ([{ id: "a1", symbol: "SBIN", dir: "above", price: 800, firedAt: null }]);
  const market = { ...fakeMarket(alerts, { SBIN: 799 }), ticker, events: new EventEmitter(), _token: (/** @type {string | number} */ s) => ({ SBIN: 1, INFY: 2 })[s] };
  const told = [];
  let t = at("2026-11-13T10:30:00");
  const w = new AlertWatch({ market: /** @type {any} */ (market), notifier: { send: async (x) => (told.push(x), { sent: true }) }, now: () => t, every: 1e6 });
  w.start();
  await w.tick();
  assert.deepEqual([...asked], [1]);
  ticker.emit("tick", { token: 1, last: 799.9 });
  ticker.emit("tick", { token: 2, last: 900 });
  assert.equal(alerts[0].firedAt, null);
  ticker.emit("tick", { token: 1, last: 800.2 });
  ticker.emit("tick", { token: 1, last: 800.4 });
  assert.equal(alerts[0].firedPrice, 800.2);
  await new Promise(setImmediate);
  assert.equal(told.length, 1);
  alerts.push({ id: "a2", symbol: "INFY", dir: "below", price: 1000, firedAt: null });
  market.events.emit("alerts", { what: "added" });
  await new Promise(setImmediate);
  assert.deepEqual([...asked], [2], "a new alert is watched at once, a fired one no longer");
  t = at("2026-11-13T15:30:01");
  ticker.emit("tick", { token: 2, last: 900 });
  assert.equal(alerts[1].firedAt, null, "the session is over");
  w.stop();
  assert.equal(asked.size, 0);
});

test("a message Telegram did not take is kept through a restart and tried again, five times at most; the alert says how it ended", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-alerts-")));
  const alerts = [{ id: "a1", symbol: "SBIN", dir: "above", price: 800, firedAt: null }];
  /**
   * @type {unknown}
   */
  /** @type {any[]} */ const ends = [];
  const market = { ...fakeMarket(alerts, { SBIN: 805 }), alertSent: (/** @type {any} */ id, /** @type {any} */ error) => ends.push([id, error]) };
  let t = at("2026-11-13T15:29:50");
  let up = false;
  /**
   * @type {any[][]}
   */
  const sends = [];
  const notifier = { send: async (/** @type {any} */ x, /** @type {any} */ kind, /** @type {{ again: any; }} */ o) => (sends.push([t, o.again]), up ? { sent: true } : { sent: false, reason: "no network" }) };
  const make = () => new AlertWatch(/** @type {any} */ ({ market, notifier, docs, now: () => t, log: { log() {}, error() {} } }));
  let w = make();
  await w.tick();
  assert.equal(w.status().unsent, 1);
  assert.ok(alerts[0].firedAt, "the app shows it whatever becomes of the message");
  t += 5000;
  await w.tick();
  assert.equal(sends.length, 1, "not before 15 seconds");
  w = make(); // the server was restarted
  t += 10000;
  up = true;
  await w.tick();
  assert.deepEqual(
    sends.map((x) => x[1]),
    [false, true],
    "after the close too; WhatsApp is not sent a second copy"
  );
  assert.equal(w.status().unsent, 0);
  assert.deepEqual(ends, [["a1", ""]]);
  // five tries, further and further apart, then it is given up
  up = false;
  alerts.push({ id: "a2", symbol: "SBIN", dir: "above", price: 801, firedAt: null });
  t = at("2026-11-16T10:00:00");
  sends.length = 0;
  for (let i = 0; i < 60; i += 1, t += 15000) await w.tick();
  assert.deepEqual(
    sends.map((x) => (x[0] - sends[0][0]) / 1000),
    [0, 15, 45, 105, 225]
  );
  assert.deepEqual(ends[1], ["a2", "no network"]);
  assert.equal(w.status().unsent, 0);
});

test("Telegram settings: the token is encrypted and never shown; bad input is refused; kinds can be switched off", async () => {
  const tg = fakeTelegram();
  const n = notifierWith(tg.fetchImpl);
  assert.equal(n.status().configured, false);
  assert.deepEqual(await n.send("x"), { sent: false, reason: "not_configured" });
  assert.throws(() => n.set({ token: "not-a-token" }), /bot token/);
  assert.throws(() => n.set({ chatId: "hello there" }), /chat id/);
  const st = n.set({ token: TOKEN, chatId: "-1001234567890", kinds: { alerts: true, risk: false, dayReport: true } });
  assert.equal(st.configured, true);
  assert.ok(!JSON.stringify(st).includes(TOKEN), "the token never comes back");
  assert.equal(st.tokenHint, "1234…2345");
  assert.deepEqual(await n.send("locked", "risk"), { sent: false, reason: "switched_off" });
  await n.test();
  assert.equal(tg.sent.length, 1);
  assert.match(tg.sent[0].body.text, /TEST MESSAGE · Telegram is connected/);
  assert.equal(n.set({ remove: true }).configured, false);
});

test("a failing Telegram is recorded without the token, and never throws into the caller", async () => {
  const n = notifierWith(async () => new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 }));
  n.set({ token: TOKEN, chatId: "123456" });
  const r = await n.send("hello");
  assert.equal(r.sent, false);
  assert.match(n.status().lastError, /Unauthorized/);
  assert.ok(!n.status().lastError.includes(TOKEN));
});

test("an alert that an open page marks first still reaches the phone, once", async () => {
  const { EventEmitter } = require("node:events");
  const events = new EventEmitter();
  const market = fakeMarket(/** @type {any} */ ([{ id: "p1", symbol: "SBIN", dir: "above", price: 805, note: "breakout", firedAt: null }]), { SBIN: 812 });
  /**
   * @type {string[]}
   */
  const told = [];
  const w = new AlertWatch({ market: /** @type {any} */ (market), notifier: { send: async (x) => (told.push(x), { sent: true }) }, now: () => at("2026-11-13T09:08:00") });
  events.on("alerts", w._onAlerts);
  const fire = market.fireAlert.bind(market);
  market.fireAlert = (id, price) => {
    const r = fire(id, price);
    if (r.first) events.emit("alerts", { id, what: "fired" });
    return r;
  };
  market.fireAlert("p1", 812); // the page, on the auction's price at 9:08
  await new Promise((r) => setImmediate(r));
  assert.equal(told.length, 1);
  assert.match(told[0], /SBIN\*\nIs at ₹812 — at or above ₹805/);
  w.now = () => at("2026-11-13T09:16:00");
  await w.tick();
  assert.equal(told.length, 1);
  // and the watch's own find is one message, not two
  market.list.push(/** @type {any} */ ({ id: "p2", symbol: "SBIN", dir: "above", price: 810, note: "", firedAt: null }));
  await w.tick();
  await w.tick();
  assert.equal(told.length, 2);
});

test("an order's message that Telegram dropped is tried again; a refused, timed-out or price-alert one is not", async () => {
  const run = async (/** @type {any} */ answer, kind = "trades") => {
    /** @type {string[]} */ const asked = [];
    /** @type {string[]} */ const copied = [];
    const n = new Notifier({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-notify-"))), secrets: /** @type {any} */ (secrets), log: /** @type {any} */ ({ log() {} }), fetchImpl: /** @type {any} */ (async (/** @type {string} */ _u, /** @type {any} */ o) => (asked.push(JSON.parse(o.body).text), answer(asked.length))) });
    n.set({ token: `12345678:${"A".repeat(35)}`, chatId: "1234" });
    Object.assign(n, { waits: [1, 1], also: async (/** @type {string} */ t) => copied.push(t) });
    await n.send("a message", kind);
    await new Promise((r) => setTimeout(r, 40));
    return [asked.length, copied.length];
  };
  const ok = { ok: true, status: 200, json: async () => ({ ok: true }) };
  const down = () => {
    throw new TypeError("fetch failed");
  };
  assert.deepEqual(await run((/** @type {number} */ n) => (n < 3 ? down() : ok)), [3, 1], "WhatsApp got its copy once");
  assert.deepEqual(await run(down), [3, 1], "three times, then no more");
  assert.deepEqual(await run(() => ({ ok: false, status: 400, json: async () => ({ ok: false, description: "chat not found" }) })), [1, 1]);
  assert.deepEqual(await run(() => Promise.reject(Object.assign(new Error("slow"), { name: "TimeoutError" }))), [1, 1]);
  assert.deepEqual(await run(down, "alerts"), [1, 1]);
});
