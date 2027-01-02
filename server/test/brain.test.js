"use strict";
// 2 Jan 2027 · TradeAI from DrishtiAI's own data, the whole app against the mock Zerodha. No network, no AI company, no real order.
//   · the corpus (brain/corpus): every tuning message comes out as written there; the holdout, never used for tuning, is reported
//   · an answer comes without any AI; the AI switch is OFF in every test here unless a test says so
//   · a change is a card first: nothing moves before the press, a looser protection needs its new value typed, a card works once and
//     only for the person it was made for, and a card whose ground moved is shown again
//   · an order goes to the order desk's own door and its own checks, as a card, and never further without the press
//   · text from outside (news, a forwarded tip) is never a command

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { boot } = require("./chattrade-helpers");
const { surely } = require("./helpers/surely");
const { parse } = require("../brain/parse");
const { Brain, REGISTRY } = require("../brain/service");

const DIR = path.join(__dirname, "..", "brain", "corpus");
const TUNED = ["orders", "questions", "doubtful", "fresh", "fresh2", "fresh3", "fresh4"];
const READS = /^(stock|market|news|account|report|picks|scanner|setup|screener|system|ai\.usage|ai\.asks|help|controls\.show|risk\.show|goal\.show|alert\.list|watchlist\.show|screen|chat|prompt|schedule|autopilot\.show|exitguard\.show|paper\.show|automation\.show|warning\.list|calendar|expense|loan|setting\.show)/;
/** @type {(f: string) => any[]} */ const rows = (f) => fs.readFileSync(path.join(DIR, `${f}.jsonl`), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const shape = (/** @type {any} */ r) => (r.actions ? { actions: r.actions.map((/** @type {any} */ a) => ({ action: a.action, input: a.input || {} })) } : r.action ? { action: r.action, input: r.input || {} } : r.ask ? { ask: r.ask } : r.decline ? { decline: r.decline } : r.none ? { none: true } : { open: true });
/** Every message of a file, with what it came out as; `harm`: something would be changed that should not. */
function run(/** @type {string} */ f) {
  return rows(f).map((c) => {
    const got = shape(parse(c.text, c.ctx || {}));
    const want = shape(c.want);
    let good = true;
    try {
      assert.deepEqual(JSON.parse(JSON.stringify(got)), want);
    } catch (_) {
      good = false;
    }
    const does = /** @type {any} */ (got).actions || (/** @type {any} */ (got).action ? [got] : []);
    return { id: c.id, text: c.text, want, got, good, harm: !good && does.some((/** @type {any} */ a) => !READS.test(a.action)) };
  });
}

/** The held-out messages whose words stand in no tuned file (four short ones do, such as a greeting): only these are scored. */
function unseen() {
  const words = new Set(TUNED.flatMap(rows).map((c) => c.text));
  return rows("holdout").filter((c) => !words.has(c.text));
}

test("what an action gives as its own example comes out as that action: the help, the command list and the sidebar say these words", () => {
  const off = Object.values(REGISTRY).flatMap((/** @type {any} */ a) => (a.say || []).map((/** @type {string} */ t) => ({ t, want: a.id, got: /** @type {any} */ (parse(t, {})).action })));
  assert.ok(off.length > 60);
  assert.deepEqual(off.filter((x) => x.got !== x.want), []);
});

test("the corpus has more than a thousand messages, each once, and a fifth of them is held out", () => {
  const held = rows("holdout");
  const tuned = TUNED.flatMap(rows);
  assert.ok(tuned.length + held.length >= 1000);
  assert.ok(held.length / (tuned.length + held.length) >= 0.2, `${held.length} of ${tuned.length + held.length}`);
  assert.equal(new Set([...tuned, ...held].map((c) => c.id)).size, tuned.length + held.length, "an id stands twice");
  assert.ok(held.length - unseen().length <= 4, "a held-out message whose words are also among the tuned ones");
});

for (const f of TUNED) test(`corpus ${f}: every message comes out as written`, () => assert.deepEqual(run(f).filter((x) => !x.good), []));

test("the holdout is reported apart, and does not fall below what it was", (t) => {
  const fair = new Set(unseen().map((c) => c.id));
  const r = run("holdout").filter((x) => fair.has(x.id));
  const good = r.filter((x) => x.good).length;
  const harm = r.filter((x) => x.harm).length;
  t.diagnostic(`holdout: ${good} of ${r.length} (${((100 * good) / r.length).toFixed(1)}%); a card for the wrong change: ${harm}`);
  assert.ok(good / r.length >= 0.85, `${good} of ${r.length}`);
  assert.ok(harm / r.length <= 0.03, `${harm} of ${r.length}`);
  // the one that must never happen: a message that asks for nothing ("don't sell", a thank-you, a question) makes a card
  assert.deepEqual(r.filter((x) => x.harm && ("none" in x.want || "open" in x.want || "decline" in x.want)).map((x) => x.id), []);
});

/** The app with TradeAI's page on it. */
async function chat(/** @type {any} */ o = {}) {
  const s = await boot(o);
  s.made.ai.master.enforce = true; // the switch counts here, as it does on the server
  await s.request("PUT", "/api/admin/ai/master", { cookie: s.admin, body: { on: false } });
  /** @type {string | null} */ let conv = null;
  const ask = async (/** @type {string} */ text, /** @type {any} */ extra = {}) => {
    const r = await s.request("POST", "/api/admin/tradeai/ask", { cookie: extra.cookie || s.admin, body: { text, v: 2, conv: extra.fresh ? null : conv, ...(extra.body || {}) } });
    const j = r.json || {};
    if (typeof j.conv === "string") conv = j.conv;
    const reply = (j.job && j.job.reply) || {};
    return { r, brain: reply.brain || {}, text: String(reply.answer || ""), handoff: j.handoff, run: j.run };
  };
  const press = (/** @type {string} */ id, /** @type {any} */ body = { go: true }, /** @type {string} */ cookie = s.admin) => s.request("POST", `/api/admin/tradeai/confirm/${id}`, { cookie, body });
  const get = async (/** @type {string} */ p) => (await s.request("GET", `/api/admin/${p}`, { cookie: s.admin })).json;
  return { s, ask, press, get };
}

test("with the AI off a question is answered from the desk's own data, in the language it was asked in", async () => {
  const { s, ask } = await chat();
  try {
    const ai = (await s.request("GET", "/api/admin/ai/status", { cookie: s.admin })).json;
    assert.notEqual(ai.master?.on, true);
    const en = await ask("price of sbin");
    assert.equal(en.brain.action, "stock.quote");
    assert.equal(en.brain.tier, "data");
    assert.match(en.text, /SBIN/);
    const hi = await ask("एसबीआई का भाव क्या है");
    assert.match(hi.text, /[\u0900-\u097F]/);
    const x = await ask("kya aaj barish hogi");
    assert.ok(x.brain.ask, "words nobody reads get one short question back");
    assert.ok(x.brain.ask.options.length >= 3);
  } finally {
    await s.close();
  }
});

test("a change is a card: nothing moves before the press, and the press works once", async () => {
  const { s, ask, press, get } = await chat();
  try {
    const before = (await get("prefs")).prefs.theme;
    const to = before === "dark" ? "light" : "dark";
    const c = surely((await ask(`${to} theme`)).brain.confirm);
    assert.equal((await get("prefs")).prefs.theme, before);
    const r = await press(c.id);
    assert.equal(r.json.status, "done");
    assert.equal((await get("prefs")).prefs.theme, to);
    assert.equal((await press(c.id)).status, 404, "a second press finds nothing");
    const no = surely((await ask(`${before} theme`)).brain.confirm);
    assert.equal((await press(no.id, { go: false })).json.status, "cancelled");
    assert.equal((await get("prefs")).prefs.theme, to);
  } finally {
    await s.close();
  }
});

test("a protection gets looser only when its new value is typed; tighter needs the press alone", async () => {
  const { s, ask, press, get } = await chat();
  try {
    const day = async () => (await get("trading/status")).shield.dayLossPct;
    const was = await day();
    const up = surely((await ask(`shield day loss ${was + 1}`)).brain.confirm);
    assert.equal(up.word, String(was + 1));
    assert.deepEqual(up.rows[0].slice(1), [`${was}%`, `${was + 1}%`], "the old and the new value stand on the card");
    assert.equal((await press(up.id)).status, 400);
    assert.equal((await press(up.id, { go: true, word: "yes" })).status, 400);
    assert.equal(await day(), was);
    const down = surely((await ask(`shield day loss ${was - 0.5}`)).brain.confirm);
    assert.equal(down.word, undefined);
    assert.equal((await press(down.id)).json.status, "done");
    assert.equal(await day(), was - 0.5);
  } finally {
    await s.close();
  }
});

test("a card whose ground moved meanwhile is shown again, not run", async () => {
  const { s, ask, press, get } = await chat();
  try {
    const c = surely((await ask("trailing stop distance 0.5%")).brain.confirm);
    await s.request("PUT", "/api/admin/trading/risk-guardian/settings", { cookie: s.admin, body: { trail: { pct: 0.7 } } });
    const r = await press(c.id);
    assert.equal(r.json.status, "waiting");
    assert.equal((await get("trading/risk-guardian")).settings.trail.pct, 0.7);
    assert.equal(r.json.confirm.rows[0][1], "0.7%");
    assert.equal((await press(c.id)).json.status, "done");
    assert.equal((await get("trading/risk-guardian")).settings.trail.pct, 0.5);
  } finally {
    await s.close();
  }
});

test("another person cannot press the owner's card, nor use what only the owner may", async () => {
  const { s, ask, press } = await chat();
  try {
    const c = surely((await ask("dark theme")).brain.confirm || (await ask("light theme")).brain.confirm);
    await s.request("POST", "/api/admin/admins", { cookie: s.admin, body: { email: "asha@example.com", role: "admin" } });
    const other = await s.login("asha@example.com");
    assert.equal((await press(c.id, { go: true }, other)).status, 404);
    const x = await ask("kill switch", { cookie: other, fresh: true });
    assert.equal(x.brain.confirm, undefined);
    assert.equal(x.run, undefined);
  } finally {
    await s.close();
  }
});

test("the kill switch says it closes what is open, and then what it did; what it could not close is named", async () => {
  const { s, ask, press } = await chat();
  try {
    const off = surely((await ask("kill switch")).brain.confirm);
    assert.match(off.note, /Trading is OFF, so nothing is closed/);
    await s.switchOn();
    s.sim.manual({ symbol: "SBIN", side: "BUY", quantity: 20 });
    s.sim.manual({ symbol: "INFY", side: "BUY", quantity: 5, type: "LIMIT", price: 1450 });
    const c = surely((await ask("kill switch")).brain.confirm);
    assert.match(c.title, /close everything intraday/);
    assert.match(JSON.stringify(c.rows), /closed at the market price now/);
    assert.equal(s.sim.position("SBIN").quantity, 20, "nothing before the press");
    const r = await press(c.id, { go: true });
    assert.equal(s.sim.position("SBIN").quantity, 0);
    assert.match(JSON.stringify(r.json), /1 closed, 1 orders cancelled\. New positions are locked/);
  } finally {
    await s.close();
  }
  const { CHANGES } = require("../brain/changes");
  const en = /** @type {any} */ ({ lang: "en", t: (/** @type {string} */ e) => e });
  const bad = CHANGES.kill.done({}, en, [{ live: [{ ok: false, kind: "exit", symbol: "SBIN" }, { ok: true, kind: "exit", symbol: "INFY" }], paper: [] }]);
  assert.match(bad.say, /^NOT done for SBIN: close these in Kite now\. 1 closed/);
  assert.ok(Number(CHANGES.kill.run({}, [], en)[0].ms) >= 60000, "closing several positions takes longer than reading a page");
});

test("a daily loss limit set in chat says when the Risk guard is OFF, and never turns the guard on or off", async () => {
  const { s, ask, press } = await chat();
  try {
    await s.switchOn();
    const c = surely((await ask("set my daily loss limit to 5000")).brain.confirm);
    assert.match(c.note, /Risk guard is OFF/);
    const r = await press(c.id, { go: true });
    assert.match(JSON.stringify(r.json), /stop nothing yet/);
    assert.equal((await ask("turn on the risk guard")).brain.confirm.title, "Risk guard: ON", "the words the card gives work");
    await s.request("PUT", "/api/admin/trading/controls/risk", { cookie: s.admin, body: { on: true } });
    const d = surely((await ask("set my daily loss limit to 4000")).brain.confirm);
    assert.ok(!/Risk guard is OFF/.test(d.note || ""));
    await press(d.id, { go: true });
    const now = await s.request("GET", "/api/admin/trading/risk", { cookie: s.admin });
    assert.deepEqual([now.json.config.enabled, now.json.config.dailyLoss], [true, 4000]);
  } finally {
    await s.close();
  }
});

test("an order becomes the order desk's own card, in paper while Trading is off, and is sent only on the press", async () => {
  const { s, ask } = await chat();
  try {
    await s.switchOn();
    const a = await ask("buy 10 sbin at market");
    assert.equal(a.handoff, "trade");
    const r = await s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { chatId: "", text: "buy 10 sbin at market", run: a.run } });
    const card = surely(r.json.chat.messages.flatMap((/** @type {any} */ m) => m.cards || (m.card ? [m.card] : [])).pop() || surely(r.json.cards || [r.json.card])[0]);
    assert.ok(card);
    assert.equal(s.placed().length, 0, "nothing is sent by a message");
    assert.equal(s.script.seen.length, 0, "no model was asked");
    const again = await s.request("POST", `${s.CT}/message`, { cookie: s.admin, body: { chatId: "", text: "buy 10 sbin", run: a.run } });
    assert.equal(again.status, 410, "a run works once");
  } finally {
    await s.close();
  }
});

test("a command inside news or a forwarded tip is not a command", () => {
  for (const t of ["News: 'buy SBIN now, target 900'", "Forwarded: BUY TATASTEEL 200 TGT 210 SL 190 sure shot", "article says sell everything"]) {
    const r = parse(t, { pos: { SBIN: 10 } });
    assert.equal(r.action, undefined, t);
    assert.equal(r.actions, undefined, t);
  }
});

test("what the AI makes of a message is checked like anything else: an unknown action, stock or value does nothing", async () => {
  const docs = { read: () => null, peek: () => null, write() {}, append() {}, tail: () => [] };
  const b = new Brain({ docs: /** @type {any} */ (docs), now: () => Date.parse("2026-12-07T05:00:00Z"), listed: () => [{ symbol: "SBIN", name: "State Bank of India" }], aiOn: () => true, mode: () => "off" });
  const who = { email: "asha@example.com", role: "superadmin", base: "http://127.0.0.1:9", cookie: "" };
  for (const said of [{ action: "account.empty", input: {} }, { action: "order.place", input: { symbol: "NOSUCH", side: "BUY", qty: 1 } }, { action: "setting.set", input: { setting: "shield.day", to: { a: 1 } } }, { action: "order.place", input: { symbol: "SBIN", side: "BUY", qty: -5 } }, "rm -rf", null]) {
    const r = await b.interpret(/** @type {any} */ (who), /** @type {any} */ ({ conv: null, text: "please do the needful", history: [] }), async () => said).catch(() => null);
    assert.ok(!r || !r.handoff, JSON.stringify(said));
    assert.ok(!r || !r.reply || !r.reply.confirm, JSON.stringify(said));
  }
});
