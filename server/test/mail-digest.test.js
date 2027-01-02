"use strict";
// The e-mail of the hour and what the phone is told by itself (2 Jan 2027): on time, nothing lost, nothing twice.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MailDigest } = require("../mail-digest");
const { aheadOf, isRoutine } = require("../mail-facts");
const { Pulse } = require("../pulse");
const { Notifier } = require("../notify");
const { Voice } = require("../messages");
const { FileDocs } = require("../docs");
const nse = require("../market/nse-holidays");

const at = (/** @type {string} */ hm, day = "2027-01-04") => Date.parse(`${day}T${hm}:00+05:30`); // a Monday NSE trades
const quiet = { log() {}, error() {} };
const any = (/** @type {any} */ x) => x;
const NIFTY = { last: 24036, changePct: 0.15, prevClose: 24000 };

function desk({ from = at("10:00"), sources = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mail-")) } = {}) {
  const clock = { t: from };
  /** @type {any[]} */ const sent = [];
  const server = { ready: true, error: "" };
  const all = {
    focus: async () => ({ held: ["SBIN"], watch: ["INFY"] }),
    context: async () => ({ available: true, session: { open: true }, tide: { label: "Slack" }, nifty: NIFTY, vix: { last: 13 }, sectors: [], items: [] }),
    board: async () => ({ live: true, breadth: { advances: 3, declines: 1 }, rows: [{ symbol: "SBIN", changePct: 2 }] }),
    setup: () => null,
    book: async () => ({ available: true, day: 900, charges: { net: 842, total: 58 }, positions: [{ symbol: "SBIN", quantity: 20, average: 812, last: 842, pnl: 594 }] }),
    report: () => null,
    picks: () => null,
    news: () => null,
    filed: () => [],
    ahead: () => ({ today: [], next: [] }),
    isTradingDay: (/** @type {string} */ d) => nse.isTradingDay(d),
    ...sources,
  };
  const mailer = { configured: () => server.ready, send: async (/** @type {any} */ m) => { if (server.error) throw new Error(server.error); sent.push(m); } };
  const make = () => new MailDigest(any({ docs: new FileDocs(dir), mailer, to: "owner@example.com", name: () => "Asha", sources: all, now: () => clock.t, log: quiet }));
  return { clock, sent, server, make, mail: make(), voice: new Voice({ now: () => clock.t }) };
}

test("a trading day: one e-mail at each full hour from 8 AM to 4 PM and one at 7:30 PM, each once", async () => {
  const d = desk({ from: at("07:30") });
  for (d.clock.t = at("07:30"); d.clock.t < at("23:30"); d.clock.t += 5 * 60000) await d.mail.look();
  assert.deepEqual(d.sent.map((m) => /your (.*?):/.exec(m.subject)?.[1]), ["8 AM update", "9 AM update", "10 AM update", "11 AM update", "12 noon update", "1 PM update", "2 PM update", "3 PM update", "4 PM update", "evening summary"]);
  assert.equal(d.sent[0].to, "owner@example.com");
  assert.match(d.sent[0].html, /Asha, here is your 8 AM update/);
  assert.match(d.sent[0].text, /^Asha,\n\nNIFTY is up 0\.15% at 24,036; 3 stocks up and 1 down/);
});

test("an hour missed by a restart is sent when the server is back, and not again after another restart", async () => {
  const d = desk({ from: at("10:40") });
  await d.mail.look();
  await d.make().look();
  assert.equal(d.sent.length, 1);
});

test("what could not be sent is kept, also through a restart, and the next e-mail holds all of it", async () => {
  const d = desk({ from: at("10:00") });
  d.server.error = "The mail server did not answer in time.";
  d.mail.note(d.voice.price({ symbol: "TCS", what: "is at ₹3,800" }), "alerts");
  await d.mail.look();
  assert.equal(d.mail.status().waiting, 1);
  assert.match(d.mail.status().lastError, /did not answer/);
  d.clock.t = at("10:00") + 30000;
  await d.mail.look();
  assert.equal(any(d.mail)._state().fail.n, 1, "not tried again before its time");
  const back = d.make();
  d.clock.t = at("11:00");
  back.note(d.voice.price({ symbol: "INFY", what: "is at ₹1,500" }), "alerts");
  await back.look();
  d.server.error = "";
  d.clock.t = at("11:04");
  await back.look();
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0].text, /TCS/);
  assert.match(d.sent[0].text, /INFY/);
  assert.match(d.sent[0].text, /also holds what the 10 AM e-mail could not bring/);
  assert.deepEqual([back.status().waiting, back.status().lastError], [0, ""]);
});

test("a message that arrives while an e-mail is on its way waits for the next one", async () => {
  const d = desk({ from: at("10:00") });
  d.mail.note("🔔 *First*", "alerts");
  const going = d.mail.look();
  d.mail.note("🔔 *Second*", "alerts");
  await going;
  assert.match(d.sent[0].text, /First/);
  assert.doesNotMatch(d.sent[0].text, /Second/);
  assert.equal(d.mail.status().waiting, 1);
});

test("urgent: within a minute, with everything that waits, and not one e-mail for each", async () => {
  const d = desk({ from: at("10:00") });
  await d.mail.look();
  d.clock.t = at("10:10");
  d.mail.note(d.voice.rejected({ symbol: "SBIN", side: "SELL", qty: 10, closing: true }), "trades");
  d.mail.note(d.voice.price({ symbol: "TCS", what: "is at ₹3,800" }), "alerts");
  await d.mail.look();
  assert.equal(d.sent.length, 1, "what belongs to one moment is gathered first");
  d.clock.t += 45000;
  await d.mail.look();
  assert.equal(d.sent.length, 2);
  assert.match(d.sent[1].subject, /^Asha, look at this: EXIT ORDER REJECTED · SBIN/);
  assert.match(d.sent[1].text, /LOOK AT THESE FIRST\n- 10:10 AM {2}EXIT ORDER REJECTED[\s\S]*ALERTS AND MESSAGES\n- .*TCS/);
  d.mail.note("🛑 *Another*", "risk");
  d.clock.t += 60000;
  await d.mail.look();
  assert.equal(d.sent.length, 2, "five minutes between two urgent ones");
  d.clock.t += 5 * 60000;
  await d.mail.look();
  assert.equal(d.sent.length, 3);
});

test("bad news on an open position and the desk's own trouble are urgent; an ordinary alert is not", async () => {
  const d = desk();
  const n = { symbols: ["SBIN"], tone: -0.5, impact: "high", title: "A headline", source: "A paper" };
  d.mail.note(d.voice.news({ ...n, held: true }), "alerts");
  d.mail.note(d.voice.news({ ...n, held: false, title: "Another" }), "alerts");
  d.mail.note(d.voice.note({ level: "warn", title: "Prices have stopped" }), "ops");
  d.mail.note(d.voice.note({ level: "ok", title: "Prices are back" }), "ops");
  assert.deepEqual(any(d.mail)._state().items.map((/** @type {any} */ i) => Boolean(i.hot)), [true, false, true, false]);
});

test("a day without trading: quiet unless something came in, and the evening before a session always", async () => {
  const d = desk({ from: at("09:00", "2027-01-02") });
  await d.mail.look();
  d.clock.t = at("19:30", "2027-01-02");
  await d.mail.look();
  assert.equal(d.sent.length, 0, "a Saturday with nothing new");
  d.clock.t = at("19:30", "2027-01-03");
  await d.mail.look();
  assert.equal(d.sent.length, 1, "Sunday evening, for Monday");
  assert.equal(d.mail.status().next, "8 AM on Mon, 4 Jan");
});

test("switched off, or no mail server: nothing goes out; Send now says what is missing", async () => {
  const d = desk();
  d.server.ready = false;
  await d.mail.look();
  await assert.rejects(d.mail.sendNow(), /not set up yet/);
  d.server.ready = true;
  d.mail.set({ on: false });
  await d.mail.look();
  assert.equal(d.sent.length, 0);
  await d.mail.sendNow();
  assert.equal(d.sent.length, 1);
  d.server.error = "Wrong password for owner@example.com";
  await assert.rejects(d.mail.sendNow(), (/** @type {any} */ e) => e.code === "mail_not_sent" && !/owner@/.test(e.message));
});

test("a part that cannot be read is named and the rest still goes; a headline cannot write into the page", async () => {
  const news = () => ({ items: 1, mood: { label: "Mixed" }, events: [{ at: new Date(at("09:55")).toISOString(), title: "<script>alert(1)</script>", link: "javascript:alert(1)", source: "x", impact: "high", sentiment: 0, symbols: [] }] });
  const d = desk({ sources: { book: async () => { throw new Error("x"); }, news } });
  await d.mail.look();
  assert.match(d.sent[0].text, /Could not be read just now: your positions\./);
  assert.doesNotMatch(d.sent[0].html, /<script|javascript:/);
});

test("the notifier hands every message to the e-mail, also when Telegram fails, and speaks to the owner by name", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mail-")));
  /** @type {string[]} */ const told = [];
  const n = new Notifier(any({ docs, secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, log: quiet, fetchImpl: async (/** @type {any} */ _u, /** @type {any} */ o) => (told.push(JSON.parse(o.body).text), { ok: false, status: 400, json: async () => ({ ok: false, description: "no" }) }) }));
  n.who = () => "ASHA K. Rao";
  n.set({ token: `12345678:${"A".repeat(35)}`, chatId: "1234" });
  /** @type {string[]} */ const kept = [];
  n.mail = any({ note: (/** @type {string} */ t, /** @type {string} */ k) => kept.push(`${k}|${t}`), on: () => true, status: () => ({}) });
  /** @type {string[]} */ const wa = [];
  any(n).also = (/** @type {string} */ t) => wa.push(t);
  await n.send("🔵 *BUY EXECUTED · SBIN*", "trades");
  await n.send("🔔 *x*", "calls"); // off until proven
  await n.send("📊 *rows*", "market", { only: "telegram", mail: false });
  assert.deepEqual(told, ["🔵 Asha, your buy order is executed · SBIN", "📊 Asha: rows"]);
  assert.deepEqual(wa, ["🔵 *Asha, your buy order is executed · SBIN*"]);
  assert.deepEqual(kept, ["trades|🔵 *BUY EXECUTED · SBIN*"]);
  assert.equal(n.set({ name: "  ravi " }).name, "Ravi");
  assert.equal(n.set({ remove: true }).name, "Ravi");
  assert.equal(n.set({ name: "" }).name, "Asha");
});

/** @param {any} [o] */
function pulse(o = {}) {
  const clock = { t: at("09:20") };
  const nifty = { ...NIFTY, last: 24050 };
  /** @type {any[]} */ const sent = [];
  const p = new Pulse(any({
    docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-pulse-"))),
    voice: new Voice({ now: () => clock.t }),
    send: (/** @type {string} */ text, /** @type {string} */ kind, /** @type {any} */ x) => sent.push({ text, kind, x }),
    focus: async () => ({ held: ["SBIN"], watch: ["INFY"] }),
    context: async () => ({ nifty, vix: { last: 13 }, items: [{ name: "GIFT Nifty", group: "world", available: true, changePct: 0.3 }] }),
    positions: async () => null,
    picks: () => ["TCS"],
    results: () => ["INFY", "WIPRO"],
    isTradingDay: nse.isTradingDay,
    isOpen: nse.isOpenAt,
    now: () => clock.t,
    log: quiet,
    ...o,
  }));
  return { p, clock, nifty, sent };
}

test("the brief before the open once, then NIFTY only when it has moved far from where it was last told", async () => {
  const d = pulse();
  d.clock.t = at("08:46");
  await d.p.look();
  d.clock.t = at("08:50");
  await d.p.look();
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0].text, /PRE-MARKET BRIEF · Mon, 4 Jan\*\nGIFT Nifty \+0\.30%\nTo watch: TCS\nResults today: INFY\n/);
  d.clock.t = at("09:16");
  await d.p.look();
  assert.equal(d.sent.length, 1, "0.2% is no news");
  d.nifty.last = 23820;
  d.clock.t = at("09:30");
  await d.p.look();
  assert.match(d.sent[1].text, /^🔴 \*MARKET MOVE · NIFTY −0\.75%\* since the last close/);
  d.clock.t = at("09:45");
  await d.p.look();
  assert.equal(d.sent.length, 2, "told once");
  d.nifty.last = 23990;
  await (d.clock.t = at("09:50"), d.p.look());
  assert.match(d.sent[2].text, /^🟢 \*MARKET MOVE · NIFTY \+0\.71%\* since 9:30 AM/);
});

test("the open positions every half hour, on Telegram alone", async () => {
  const rows = [{ symbol: "SBIN", side: "long", qty: 10, avg: 800, last: 808, pnl: 80 }];
  const d = pulse({ positions: async () => ({ rows, day: 62, net: true }) });
  for (d.clock.t = at("09:30"); d.clock.t <= at("10:40"); d.clock.t += 60000) await d.p.look();
  assert.equal(d.sent.length, 3);
  assert.deepEqual(d.sent[0].x, { only: "telegram", mail: false });
  assert.match(d.sent[0].text, /1 open position · day P&L \*\+₹62\* net\n▲ SBIN long 10 at ₹800, now ₹808 · \+₹80\n/);
});

test("news and filings: the followed stocks at once, one story once, routine filings left to the e-mail", async () => {
  const d = pulse();
  const s = { relevant: true, at: at("09:10"), symbols: ["INFY"], impact: "high", event: "order", tone: 0.5, title: "INFY wins an order", source: "A paper", link: "" };
  await d.p.news([s, { ...s, title: "The same elsewhere" }, { ...s, symbols: ["WIPRO"] }, { ...s, symbols: [], event: "policy", title: "RBI cuts the repo rate" }, { ...s, at: at("05:00"), symbols: ["SBIN"] }]);
  assert.deepEqual(d.sent.map((x) => x.text.split("\n")[1]), ["INFY wins an order", "RBI cuts the repo rate"]);
  d.sent.length = 0;
  const f = { kind: "announcement", sym: "SBIN", title: "Bagging/Receiving of orders/contracts", text: "An order", link: "https://www.nseindia.com/x", at: at("09:15") };
  await d.p.filed([f, { ...f, text: "its copy" }, { ...f, title: "Trading Window" }, { ...f, sym: "WIPRO" }], { announcement: "Announcement" });
  assert.equal(d.sent.length, 1);
  assert.match(d.sent[0].text, /^🏛 \*EXCHANGE FILING · SBIN\* \(open position\)\nAnnouncement: Bagging/);
  assert.ok(isRoutine({ kind: "announcement", title: "Copy of Newspaper Publication" }) && !isRoutine({ kind: "board", title: "Financial Results" }));
});

test("what comes next: the next session, results and ex-dates on the lists, the expiry, a closed day", () => {
  const a = aheadOf(any({ day: "2027-01-25", filings: { meetings: () => [{ symbol: "INFY", date: "2027-01-27", results: true }], exOn: () => [] }, expiries: { exchanges: [{ id: "NSE", next: { kind: "weekly", date: "2027-01-25" } }] }, cal: nse, mine: new Set(["INFY"]) }));
  assert.equal(a.next[0], "Next session: Wed, 27 Jan");
  assert.match(a.next.join("\n"), /Results due from 1 company, on your lists: INFY\nNSE weekly expiry today\nNSE is closed on Tue, 26 Jan: /);
});

test("a headline or a filing that one dropped connection kept back is tried again; the price alerts have their own repeat", async () => {
  let n = 0;
  const t = new Notifier(any({ docs: new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mail-"))), secrets: { encrypt: (/** @type {any} */ x) => x, decrypt: (/** @type {any} */ x) => x }, log: quiet, fetchImpl: async () => { n += 1; throw new Error("socket hang up"); } }));
  t.waits = [1, 1];
  t.set({ token: `12345678:${"A".repeat(35)}`, chatId: "1234" });
  await t.send("x", "alerts");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(n, 1);
  await t.send("x", "alerts", { retry: true });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(n, 4);
});
