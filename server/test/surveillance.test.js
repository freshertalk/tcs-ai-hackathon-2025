"use strict";
// NSE's surveillance lists (server/market/surveillance.js, 30 Dec 2026): the reports are read defensively, twice a trading day on the
// trade setup's clock, the last good copy is kept for a week, and the three selectors leave those stocks out. The answers below are
// written by hand in the shape NSE's pages use; the real ones may differ in their field names, which is what "defensively" is for.

const test = require("node:test");
const assert = require("node:assert/strict");
/**
 * The value, which must be there.
 * @template T
 * @param {T} x
 * @returns {NonNullable<T>}
 */
const present = (x) => {
  assert.ok(x !== null && x !== undefined);
  return /** @type {NonNullable<T>} */ (x);
};
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { Surveillance, parse, stageOf, URLS, DOC } = require("../market/surveillance");
const { TradeSetup } = require("../setup");

const at = (/** @type {string} */ date, /** @type {string} */ hm) => Date.parse(`${date}T${hm}:00+05:30`);
const quiet = { log() {}, error() {} };
const ASM = {
  longterm: {
    data: [
      { srno: 1, symbol: "ALPHA", companyName: "Alpha Limited", series: "EQ", asmSurvIndicator: "Stage I", survCode: "LTASM-1" },
      { symbol: "BETA", series: "BE", asmSurvIndicator: "Stage - IV" },
    ],
  },
  shortterm: {
    data: [
      { symbol: "ALPHA", series: "EQ", asmSurvIndicator: "Stage II" },
      { symbol: "M&M", series: "EQ", asmSurvIndicator: "Stage - I" },
    ],
  },
};
const GSM = [{ symbol: "GAMMA", companyName: "Gamma Stage Productions", series: "EQ", gsmStage: "2" }, { symbol: "DELTA", gsmStage: "GSM 0" }, { note: "no symbol here" }];

function memDocs() {
  const m = new Map();
  return { m, read: (/** @type {any} */ n, f = null) => (m.has(n) ? JSON.parse(m.get(n)) : f), write: (/** @type {any} */ n, /** @type {any} */ v) => m.set(n, JSON.stringify(v)) };
}
function world(now = at("2026-12-29", "20:00")) {
  const w = harness({ now, asm: ASM, gsm: GSM, asked: /** @type {any[]} */ ([]), docs: memDocs() });
  w.fetch = async (/** @type {string} */ url) => {
    w.asked.push(url);
    const body = url === URLS.asm ? w.asm : url === URLS.gsm ? w.gsm : null;
    return body instanceof Error ? { ok: false, status: 403 } : { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) };
  };
  w.make = () => new Surveillance({ docs: /** @type {any} */ (w.docs), fetchImpl: w.fetch, now: () => w.now, log: /** @type {any} */ (quiet) });
  return w;
}

test("every row that names a symbol is read, wherever it stands, with its stage in one form", () => {
  assert.deepEqual(["Stage - II", "LTASM-2", "GSM 0", "3", "", "under watch"].map(stageOf), ["II", "II", "0", "III", "", ""]);
  const a = parse(ASM);
  assert.deepEqual(Object.keys(a).sort(), ["ALPHA", "BETA", "M&M"]);
  assert.deepEqual([a.ALPHA.stage, a.ALPHA.term], ["II", "short"], "on both lists: the higher stage");
  assert.deepEqual([a.BETA.stage, a.BETA.term, a.BETA.series], ["IV", "long", "BE"]);
  const g = parse(GSM);
  assert.deepEqual([g.GAMMA.stage, g.DELTA.stage], ["II", "0"]);
  for (const x of [null, "", "<html>", [], {}, { data: [{ name: "x" }] }, { a: { b: { c: { d: { e: { f: [{ symbol: "DEEP" }] } } } } } }]) assert.deepEqual(parse(x), {});
});

test("a flag says the list, the stage and since when; a stock off the list has none; a list a week old says nothing", async () => {
  const w = world();
  const s = w.make();
  assert.deepEqual([s.flagOf("ALPHA"), s.status().read, s.status().text], [null, false, "ASM and GSM: list not read"]);
  await s.refresh();
  assert.deepEqual(s.status(), { read: true, text: "", asm: { at: new Date(w.now).toISOString(), stocks: 3 }, gsm: { at: new Date(w.now).toISOString(), stocks: 2 }, error: "" });
  assert.deepEqual(s.flagOf("gamma"), { list: "GSM", stage: "II", text: "On NSE's surveillance list GSM (stage II): higher margin, and mostly no intraday (MIS) at the broker.", since: null });
  assert.match(s.flagOf("BETA").text, /ASM \(long term, stage IV\): every buy must be taken for delivery, no intraday\./);
  assert.equal(s.flagOf("RELIANCE"), null);
  assert.equal(s.flagOf("constructor"), null);
  // the next evening a new one joins and one has left; since when is known for the new one only
  w.now = at("2026-12-30", "20:00");
  w.gsm = [...GSM.slice(1), { symbol: "NEWCO", gsmStage: "1" }];
  await s.refresh();
  assert.deepEqual([s.flagOf("GAMMA"), s.flagOf("NEWCO").since, s.flagOf("DELTA").since], [null, "2026-12-30", null]);
  // GSM cannot be read any more, ASM can: each stands on its own, and after a week the old one says nothing
  w.now = at("2027-01-07", "20:00");
  w.gsm = /** @type {any} */ (new Error("refused"));
  await assert.rejects(s.refresh(), /GSM list could not be read: NSE answered HTTP 403/);
  assert.equal(s.flagOf("NEWCO"), null);
  assert.equal(s.flagOf("ALPHA").list, "ASM");
  assert.deepEqual([s.status().read, s.status().text], [false, "GSM: list not read"]);
  // a restart reads what was kept; an answer without a stock never replaces it
  const again = w.make();
  w.asm = /** @type {any} */ ({ data: [] });
  await assert.rejects(again.refresh(), /names no stock/);
  assert.equal(again.flagOf("ALPHA").stage, "II");
  assert.equal(Object.keys(w.docs.read(DOC).asm.stocks).length, 3);
});

test("read on the trade setup's clock: once in the morning, once in the evening, not on a holiday, and at most six times when NSE refuses", async () => {
  const w = world(at("2026-12-29", "07:00"));
  const s = w.make();
  const none = async () => ({ available: false });
  const setup = new TradeSetup({ market: /** @type {any} */ ({ mode: () => "none", daily: none }), surveillance: s, docs: /** @type {any} */ (null), fetchImpl: /** @type {any} */ (async () => ({ ok: false, status: 0 })), now: () => w.now, log: /** @type {any} */ (quiet), isTradingDay: (d) => d !== "2026-12-31" });
  s.isTradingDay = setup.isTradingDay;
  const until = async (/** @type {number} */ to) => {
    for (; w.now < to; w.now += 5 * 60000) await setup.tickOnce();
  };
  await until(at("2026-12-29", "07:25"));
  assert.equal(w.asked.length, 2, "never read: at once");
  await until(at("2026-12-29", "19:25"));
  assert.equal(w.asked.length, 4, "from 7:30 AM");
  await until(at("2026-12-30", "00:00"));
  assert.equal(w.asked.length, 6, "from 7:30 PM");
  assert.equal(present(setup.forStock("ALPHA").surveillance).list, "ASM");
  assert.equal(setup.forStock("SBIN").surveillance, null);
  assert.equal(present(setup.view().surveillance).read, true);
  w.asm = /** @type {any} */ (new Error("refused"));
  await until(at("2026-12-30", "19:00"));
  assert.equal(w.asked.length, 6 + 6 * 2);
  assert.match(setup.view().errors.surveillance, /ASM list could not be read/);
  w.asm = ASM;
  await until(at("2026-12-30", "20:00"));
  assert.equal(setup.view().errors.surveillance, undefined);
  const n = w.asked.length;
  await until(at("2027-01-01", "07:00"));
  assert.equal(w.asked.length, n, "the 31st is a holiday here");
});
