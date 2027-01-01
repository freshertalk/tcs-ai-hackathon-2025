"use strict";
// The 7:30 AM analysis (8 Dec 2026): free NVIDIA models first, then ONE paid request a trading morning by the owner's
// instruction (switchable: paid / fallback / off), run in the spend guard's narrow "morning" context; free rounds of the page
// reviews with no page open. Nothing reaches an AI company here: the desk is a fake.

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

function boot(/** @type {{ mode?: any, keys?: any, freeFails?: any, paidFails?: any }} */ { mode, keys = ["anthropic"], freeFails = false, paidFails = false } = {}) {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-mai-")));
  if (mode) docs.write(DOC, { mode, runs: [] });
  const state = { now: at(TUE, "07:30"), asked: /** @type {any[]} */ ([]), viewed: /** @type {any[]} */ ([]) };
  const guard = new SpendGuard({ docs, log: /** @type {any} */ (quiet), enforce: true });
  const ai = { guard, _key: (/** @type {string} */ pid) => (keys.includes(pid) ? "k" : ""), _provider: () => "openai" };
  const desk = {
    /**
     * @param {any} page
     * @param {any} figures
     */
    async review(page, figures, /** @type {any} */ opts = {}) {
      if (opts.provider) {
        guard.check(`the 7:30 AM analysis by ${opts.provider}`); // what the real paid fetch does
        state.asked.push({ page, provider: opts.provider, figures });
        if (paidFails) throw new Error("the paid company was busy");
        return { data: { summary: "paid read" }, company: opts.provider, model: "m-paid" };
      }
      state.asked.push({ page, provider: "nvidia", figures });
      if (freeFails) throw new Error("the free models were busy");
      return { data: { summary: "free read" }, company: "NVIDIA", model: "m-free" };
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
      state.viewed.push([page, opts.index]);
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

test("mode paid (the default): free first, then one paid request, allowed only inside the morning run", async () => {
  const b = boot();
  const rec = await b.m.run();
  assert.equal(must(must(rec.free).review).summary, "free read");
  assert.equal(must(must(rec.free).by).free, true);
  assert.equal(must(must(rec.paid).review).summary, "paid read");
  assert.equal(must(must(rec.paid).by).company, "anthropic", "the only paid company with a key");
  assert.deepEqual(b.state.asked.map((x) => x.provider), ["nvidia", "anthropic"]);
  assert.ok(b.state.asked[0].figures.tenAt8 && b.state.asked[0].figures.zerodha === "connected");
  // outside the run the morning context gives nothing: the exception is the run itself
  assert.throws(() => b.guard.check("anything else"), { code: "not_asked" });
  await assert.rejects(b.guard.run({ morning: true, route: "a sneaky timer" }, async () => b.guard.check("x")), { code: "not_asked" }, "morningAllowed() is false outside the run");
  const v = b.m.view();
  assert.equal(v.today.paid.review.summary, "paid read");
  assert.equal(v.settings.mode, "paid");
  assert.deepEqual(v.settings.paidCompanies.map((c) => c.id), ["anthropic"]);
});

test("mode fallback: paid only when the free answer failed; mode off: never; no key: said so", async () => {
  let b = boot({ mode: "fallback" });
  let rec = await b.m.run();
  assert.equal(rec.paid, null);
  b = boot({ mode: "fallback", freeFails: true });
  rec = await b.m.run();
  assert.match(must(must(rec.free).error), /busy/);
  assert.equal(must(must(rec.paid).review).summary, "paid read");
  b = boot({ mode: "off", freeFails: true });
  rec = await b.m.run();
  assert.equal(rec.paid, null);
  assert.deepEqual(b.state.asked.map((x) => x.provider), ["nvidia"]);
  b = boot({ keys: [] });
  rec = await b.m.run();
  assert.match(must(must(rec.paid).error), /No paid company has a key/);
  b = boot({ paidFails: true });
  rec = await b.m.run();
  assert.match(must(must(rec.paid).error), /busy/);
  assert.equal(b.m._paidLeft, false, "the one-request window closes even on a failure");
});

test("the owner's settings: modes checked, a company only when it has a key; a press runs again", async () => {
  const b = boot({ keys: ["anthropic", "openai"] });
  assert.throws(() => b.m.setSettings({ mode: "always" }), { code: "invalid" });
  assert.throws(() => b.m.setSettings({ provider: "nvidia" }), { code: "invalid" }, "a free company is not a paid choice");
  assert.throws(() => b.m.setSettings({ provider: "gemini" }), { code: "invalid" }, "no key");
  assert.equal(b.m.setSettings({ mode: "off" }).mode, "off");
  assert.equal(b.m.setSettings({ provider: "anthropic" }).provider, "anthropic");
  assert.equal(b.m._paidPick(), "anthropic", "the owner's choice");
  b.m.setSettings({ provider: "" });
  assert.equal(b.m._paidPick(), "openai", "else the AI page's company when it is a paid one");
  // a press (in a click context) asks the paid company even with the switch off
  const rec = /** @type {any} */ (await b.guard.run({ click: true, by: "owner", route: "POST /api/admin/morning-ai/run" }, () => b.m.run({ trigger: "you asked", press: true })));
  assert.equal(must(rec.paid).review.summary, "paid read");
  assert.equal(b.m.view().last.trigger, "you asked");
});

test("free rounds: the three page reviews every ten minutes from 7:30 AM to 4:30 PM on trading days, no page open", async () => {
  const b = boot();
  assert.equal(b.m.freeRound(at(TUE, "07:00")), 0);
  assert.equal(b.m.freeRound(at(TUE, "10:00")), 3);
  assert.equal(b.m.freeRound(at(TUE, "10:05")), 0, "ten minutes apart");
  assert.equal(b.m.freeRound(at(TUE, "10:10")), 3);
  assert.equal(b.m.freeRound(at(TUE, "16:45")), 0);
  assert.equal(b.m.freeRound(at("2026-12-12", "10:00")), 0);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(b.state.viewed.slice(0, 3), [["home", "nifty50"], ["daypicks", "nifty500"], ["ten", "nifty100"]]);
  assert.equal(b.state.asked.length, 0, "the round only asks the reviewer, which uses free models by itself");
});
