"use strict";
// The 7:30 AM analysis (8 Dec 2026): ONE request a trading morning to the default model by the owner's instruction
// (switchable: paid / off), run in the spend guard's narrow "morning" context; rounds of the page reviews with no page open. Nothing reaches an AI company here: the desk is a fake.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const must = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
const { MorningAI, DOC } = require("../morning-ai");
const { SpendGuard } = require("../ai/spend");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {} };
const IST = 5.5 * 3600 * 1000;
const at = (/** @type {string} */ date, /** @type {string} */ hhmm) => Date.parse(`${date}T${hhmm}:00Z`) - IST;
const TUE = "2026-12-08";

function boot(/** @type {{ mode?: any, runs?: any[], fails?: boolean }} */ { mode, runs = [], fails = false } = {}) {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mai-")));
  if (mode) docs.write(DOC, { mode, runs });
  const state = { now: at(TUE, "07:30"), asked: /** @type {any[]} */ ([]), viewed: /** @type {any[]} */ ([]) };
  const guard = new SpendGuard({ docs, log: /** @type {any} */ (quiet), enforce: true });
  const ai = { guard };
  const desk = {
    /**
     * @param {any} page
     * @param {any} figures
     */
    async review(page, figures, /** @type {any} */ opts = {}) {
      guard.check("the 7:30 AM analysis"); // what the real fetch of a paid default model does
      state.asked.push({ page, figures, opts });
      if (fails) throw new Error("the company was busy");
      return { data: { summary: "the read" }, company: "OpenAI", model: "m-default", free: false };
    },
  };
  const review = {
    desk,
    /**
     * @param {any} page
     * @param {any} index
     */
    async _figures(page, index) {
      return { page, index, tide: "up" };
    },
    /**
     * @param {any} page
     * @param {any} opts
     */
    async view(page, opts) {
      state.viewed.push([page, opts.index, opts.isOwner]);
      return {};
    },
  };
  const m = new MorningAI({ docs, review: /** @type {any} */ (review), ai: /** @type {any} */ (ai), ten: () => ({ picks: [{ symbol: "SBIN" }] }), kiteOn: () => true, isTradingDay: (d) => d !== "2026-12-09" && ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), now: () => state.now, log: /** @type {any} */ (quiet) });
  return { m, docs, state, guard, ai };
}

test("due once each trading morning from 7:30 to 9:15; not on holidays or once done", async () => {
  const b = boot();
  b.state.now = at(TUE, "07:29");
  assert.equal(b.m.due(), false);
  b.state.now = at(TUE, "07:30");
  assert.equal(b.m.due(), true);
  assert.equal(b.m.due(at(TUE, "09:15")), false);
  assert.equal(b.m.due(at("2026-12-09", "07:45")), false, "an NSE holiday");
  assert.equal(b.m.due(at("2026-12-12", "07:45")), false, "a Saturday");
  await b.m.tick();
  assert.ok(b.m.today());
  assert.equal(b.m.due(), false, "once a day");
});

test("mode paid (the default): one request to the default model, allowed only inside the morning run", async () => {
  const b = boot();
  const rec = await b.m.run();
  assert.equal(must(rec.review).summary, "the read");
  assert.deepEqual(rec.by, { company: "OpenAI", model: "m-default", free: false });
  assert.equal(b.state.asked.length, 1, "one request");
  assert.deepEqual(b.state.asked[0].opts, {}, "no company is named: the default model of the AI page answers");
  assert.ok(b.state.asked[0].figures.tenAt8 && b.state.asked[0].figures.zerodha === "connected");
  // outside the run the morning context gives nothing: the exception is the run itself
  assert.throws(() => b.guard.check("anything else"), { code: "not_asked" });
  await assert.rejects(b.guard.run({ morning: true, route: "a sneaky timer" }, async () => b.guard.check("x")), { code: "not_asked" }, "morningAllowed() is false outside the run");
  const v = b.m.view();
  assert.equal(must(v.today).review.summary, "the read");
  assert.equal(v.settings.mode, "paid");
});

test("mode off: never by the clock; a failure is kept and the window closes; the old fallback mode and the old two-answer runs still read", async () => {
  let b = boot({ mode: "off" });
  assert.equal(b.m.due(), false);
  await b.m.tick();
  assert.equal(b.state.asked.length, 0);
  b = boot({ fails: true });
  const rec = await b.m.run();
  assert.match(must(rec.error), /busy/);
  assert.equal(b.m._paidLeft, false, "the one-request window closes even on a failure");
  const by = { company: "x", model: "y", free: false };
  b = boot({ mode: "fallback", runs: [{ date: "2026-12-07", at: "", trigger: "t", zerodha: true, free: { review: { summary: "free" }, by: { ...by, free: true } }, paid: { review: { summary: "paid" }, by } }] });
  assert.equal(b.m.settings().mode, "paid");
  const last = must(b.m.view().last);
  assert.equal(last.review.summary, "paid");
  assert.equal(last.by.free, false);
  assert.equal(last.date, "2026-12-07");
});

test("the owner's settings: modes checked; a press runs again, even with the switch off", async () => {
  const b = boot();
  assert.throws(() => b.m.setSettings({ mode: "always" }), { code: "invalid" });
  assert.throws(() => b.m.setSettings({ mode: "fallback" }), { code: "invalid" });
  assert.equal(b.m.setSettings({ mode: "off" }).mode, "off");
  const rec = /** @type {any} */ (await b.guard.run({ click: true, by: "owner", route: "POST /api/admin/morning-ai/run" }, () => b.m.run({ trigger: "you asked", press: true })));
  assert.equal(must(rec.review).summary, "the read");
  assert.equal(must(b.m.view().last).trigger, "you asked");
});

test("rounds: the three page reviews every ten minutes from 7:30 AM to 4:30 PM on trading days, no page open", async () => {
  const b = boot();
  assert.equal(b.m.round(at(TUE, "07:00")), 0);
  assert.equal(b.m.round(at(TUE, "10:00")), 3);
  assert.equal(b.m.round(at(TUE, "10:05")), 0, "ten minutes apart");
  assert.equal(b.m.round(at(TUE, "10:10")), 3);
  assert.equal(b.m.round(at(TUE, "16:45")), 0);
  assert.equal(b.m.round(at("2026-12-12", "10:00")), 0);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(b.state.viewed.slice(0, 3), [["home", "nifty50", true], ["daypicks", "nifty500", true], ["ten", "nifty100", true]]);
  assert.equal(b.state.asked.length, 0, "the round only asks the reviewer, which decides whether the AI may run by itself");
});
