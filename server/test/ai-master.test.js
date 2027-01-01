"use strict";
// The owner's AI switch (ai/master.js, 1 Jan 2027): OFF until it is pressed, OFF by itself at 3:35 PM, on a new day, without Zerodha and
// when nobody is there; and while it is OFF no trading feature reaches an AI company.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { AiMaster } = require("../ai/master");
const { FileDocs } = require("../docs");
const { bootDay } = require("../perf/day");

const quiet = /** @type {any} */ ({ log() {}, error() {}, warn() {} });
const t = (/** @type {string} */ s) => Date.parse(`${s}:00+05:30`);
/** Friday 1 Jan 2027 is a session; the 2nd and 3rd are a weekend. */
function make(/** @type {string} */ at) {
  const s = { now: t(at), kite: true };
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-master-")));
  const isTradingDay = (/** @type {string} */ d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
  const again = () => new AiMaster({ docs, now: () => s.now, log: quiet, isTradingDay, zerodha: () => s.kite, enforce: true });
  return { s, again, m: again() };
}
/** Somebody uses the site every ten minutes until `to`. */
const busyUntil = (/** @type {ReturnType<typeof make>} */ x, /** @type {string} */ to) => {
  while (x.s.now + 600000 < t(to)) {
    x.s.now += 600000;
    x.m.touch();
  }
  x.s.now = t(to);
};

test("it is off until the owner presses it, and it survives a restart", () => {
  const x = make("2027-01-01T09:20");
  assert.equal(x.m.on(), false);
  assert.match(x.m.status().why, /not been switched on/);
  assert.throws(() => x.m.check(), (/** @type {any} */ e) => e.code === "ai_off" && e.status === 409);
  assert.equal(x.m.set(true).on, true);
  x.m.check();
  assert.equal(x.again().on(), true);
  assert.equal(x.m.set(false).on, false);
  assert.match(x.again().status().why, /You switched it off/);
});

test("3:35 PM of a trading day ends it without fail: in use, and also when nothing ran at that minute", () => {
  const x = make("2027-01-01T09:20");
  x.m.set(true);
  busyUntil(x, "2027-01-01T15:34");
  x.m.touch();
  assert.equal(x.m.on(), true);
  assert.equal(x.m.status().closes, true);
  x.s.now = t("2027-01-01T15:35");
  const late = x.again(); // the server was started again at that very minute
  assert.equal(late.on(), false);
  assert.match(late.status().why, /3:35 PM/);
  assert.equal(late.status().offAt, "2027-01-01T10:05:00.000Z");
  // the owner may turn it on again for the evening's review; it then ends by itself when they leave
  const eve = x.again();
  x.s.now = t("2027-01-01T18:00");
  assert.equal(eve.set(true).closes, false);
  x.s.now = t("2027-01-01T18:29");
  assert.equal(eve.on(), true);
  x.s.now = t("2027-01-01T18:30");
  assert.equal(eve.on(), false);
  assert.match(eve.status().why, /30 minutes/);
});

test("a new day begins off, a weekend too, and a press on a weekend holds while somebody is there", () => {
  const x = make("2027-01-01T23:50");
  x.m.set(true);
  x.s.now = t("2027-01-02T00:01");
  assert.equal(x.m.on(), false);
  assert.match(x.m.status().why, /new day/);
  x.s.now = t("2027-01-02T15:00");
  x.m.set(true);
  busyUntil(x, "2027-01-02T16:00");
  assert.equal(x.m.on(), true); // 3:35 PM means nothing on a Saturday
});

test("Zerodha lost for five minutes ends it; a short drop does not; without Zerodha from the start a press holds", () => {
  const x = make("2027-01-01T11:00");
  x.m.set(true);
  x.s.kite = false;
  assert.equal(x.m.on(), true);
  x.s.now += 4 * 60000;
  assert.equal(x.m.on(), true);
  x.s.kite = true;
  assert.equal(x.m.on(), true);
  x.s.kite = false;
  x.s.now += 60000;
  assert.equal(x.m.on(), true);
  x.s.now += 5 * 60000;
  assert.equal(x.m.on(), false);
  assert.match(x.m.status().why, /Zerodha/);
  x.m.set(true);
  x.s.now += 20 * 60000;
  assert.equal(x.m.on(), true);
});

test("activity does not turn it on", () => {
  const x = make("2027-01-01T11:00");
  x.m.touch();
  x.s.now += 120000;
  x.m.touch();
  assert.equal(x.m.on(), false);
});

test("the whole server: nothing reaches a company while it is off; the owner's press, and only the owner's, lets Desk AI and TradeAI ask", async () => {
  /** @type {string[]} */ const sent = [];
  const aiFetch = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    sent.push(String(url));
    const body = JSON.parse(init.body || "{}");
    const msg = { id: "m", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: JSON.stringify({ calls: [], enough: true, answer: "ok", datapoints: [], actions: [] }) }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
    return new Response(JSON.stringify(msg), { status: 200, headers: { "content-type": "application/json" } });
  };
  const d = await bootDay({ extra: { aiFetch, aiMaster: true } });
  try {
    d.setTime("11:00");
    await d.req("PUT", "/api/admin/ai/settings", { cookie: d.admin, body: { apiKey: "sk-ant-api03-TESTONLYtestonlyTESTONLY1234567890abcd" } });
    const ai = d.made.ai;
    sent.length = 0;
    const look = () => d.req("POST", "/api/admin/ai/live/SBIN", { cookie: d.admin, body: /** @type {any} */ ({ reason: "switched-on", desk: true }) });
    const off = await look();
    assert.equal(off.status, 409);
    assert.equal(off.json.error, "ai_off");
    const review = await d.req("POST", "/api/admin/review/screener/ai", { cookie: d.admin, body: /** @type {any} */ ({ index: "nifty50" }) });
    assert.ok(review.status >= 400, String(review.status));
    assert.equal(ai.guard.autoAllowed(), false);
    assert.deepEqual(d.made.needGate.may("entry", "SBIN"), { ok: false, why: "The AI switch is off." }); // the automatic questions of a trade
    assert.equal(sent.length, 0);

    const on = await d.req("PUT", "/api/admin/ai/master", { cookie: d.admin, body: /** @type {any} */ ({ on: true }) });
    assert.equal(on.json.master.on, true);
    await look();
    assert.ok(sent.length > 0);
    assert.equal(d.made.needGate.may("entry", "SBIN").ok, true);
    assert.equal((await d.req("PUT", "/api/admin/ai/master", { cookie: d.admin, body: /** @type {any} */ ({ on: "yes" }) })).status, 400);
    assert.equal((await d.req("PUT", "/api/admin/ai/master", { body: /** @type {any} */ ({ on: true }) })).status, 401);

    await d.req("PUT", "/api/admin/ai/master", { cookie: d.admin, body: /** @type {any} */ ({ on: false }) });
    sent.length = 0;
    const started = (await d.req("POST", "/api/admin/tradeai/ask", { cookie: d.admin, body: /** @type {any} */ ({ text: "why is SBIN moving and what would you do", mode: "fast", temp: true }) })).json;
    let job = started.job || started;
    const id = started.jobId || job.id;
    for (let i = 0; i < 200 && !job.finishedAt; i += 1) {
      const r = (await d.req("GET", `/api/admin/tradeai/job/${id}?wait=1`, { cookie: d.admin })).json;
      job = r.job || r;
    }
    assert.match((job.reply || job.message.reply).answer, /^The AI is switched off, so this is the desk's own arithmetic/);
    assert.equal(sent.length, 0);
  } finally {
    await d.close();
  }
});

test("1 Jan 2027: a restart does not begin the five minutes without Zerodha again; a record that says ON without its times is not obeyed", () => {
  const x = make("2027-01-01T11:00");
  x.m.set(true);
  assert.equal(x.m.on(), true);
  x.s.kite = false;
  assert.equal(x.m.on(), true);
  x.s.now += 3 * 60000;
  const after = x.again(); // the server restarts three minutes into the loss
  assert.equal(after.on(), true);
  x.s.now += 2 * 60000 + 1000;
  assert.equal(after.on(), false, "five minutes since Zerodha was lost, not since the restart");
  assert.match(after.status().why, /Zerodha/);
  // back in time: the five minutes begin again at the next loss
  after.set(true);
  x.s.kite = true;
  assert.equal(after.on(), true);
  x.s.kite = false;
  x.s.now += 60000;
  assert.equal(after.on(), true);
  x.s.now += 4 * 60000;
  assert.equal(after.on(), true);
  x.s.now += 61000;
  assert.equal(after.on(), false);

  const y = make("2027-01-01T11:00");
  y.m.docs.write("ai_master", { on: true }); // a damaged record: every read threw, and the switch could not be pressed
  const m = y.again();
  assert.equal(m.on(), false);
  assert.doesNotThrow(() => m.status());
  m.set(true);
  assert.equal(m.on(), true);
});
