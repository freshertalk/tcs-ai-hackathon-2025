"use strict";
// The made-up day (server/perf/day.js) with things going wrong at Zerodha (1 Jan 2027). At 10:30 AM SBIN is a graded long with a ready
// ticket; each fault is switched on then. With no price, no candles, or old ones, no ticket is offered and the reason is said; a bad
// print changes nothing; and when the fault is over the desk goes on by itself.
const test = require("node:test");
const assert = require("node:assert/strict");
const { bootDay, DAY } = require("../perf/day");

const J = (/** @type {number} */ status, /** @type {{ status: string; message?: any; error_type?: any; data?: {}; }} */ body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
const err = (/** @type {number} */ status, /** @type {string} */ message) => J(status, { status: "error", message, error_type: message });
const at = (/** @type {string} */ hm) => Date.parse(`${DAY}T${hm}:00+05:30`);
const start = (/** @type {string[]} */ c) => Date.parse(c[0].replace(/(\d\d)(\d\d)$/, "$1:$2"));
const past = (/** @type {{ pathname: string; }} */ u) => /historical/.test(u.pathname);
const copy = (/** @type {any[]} */ rows) => rows.map((/** @type {string | any[]} */ c) => c.slice());

// [what goes wrong, the time asked, the fault, what the card says]
const SILENT = [
  ["the quotes fail", "10:30", { call: (/** @type {{ pathname: string; }} */ u) => (/^\/quote/.test(u.pathname) ? err(503, "NetworkException") : null) }, /No live quote/],
  ["the candles fail", "10:30", { call: (/** @type {any} */ u) => (past(u) ? err(503, "NetworkException") : null) }, /bars unavailable/],
  ["everything is refused as too many requests", "10:30", { call: () => err(429, "Too many requests") }, /bars unavailable/],
  ["a page of HTML in place of data", "10:30", { call: () => ({ ok: true, status: 200, json: async () => JSON.parse("<html>"), text: async () => "<html>" }) }, /unavailable|No live/],
  ["empty answers", "10:30", { call: () => J(200, { status: "success", data: {} }) }, /No trades today yet/],
  ["the price is nothing", "10:30", { quote: (/** @type {{ last_price: number; }} */ q) => (q.last_price = 0) }, /not available/],
  ["the last trade is 40 minutes old", "10:30", { quote: (/** @type {{ last_trade_time: string; }} */ q) => (q.last_trade_time = `${DAY} 09:50:00`) }, /last trade was 40 minutes ago/],
  ["the candles stop at 10:20 and the price goes on", "10:38", { bars: (/** @type {any[]} */ rows) => rows.filter((/** @type {any} */ c) => start(c) < at("10:20")) }, /last candle ended 18 minutes ago/],
];
for (const [name, hm, fault, says] of SILENT) {
  test(`${name}: no ticket, the reason, and the desk goes on afterwards`, async () => {
    const faults = /** @type {Record<string, any>} */ ({});
    const d = await bootDay({ faults });
    const card = async (/** @type {string} */ s) => (await d.req("GET", `/api/admin/market/core/${s}`, { cookie: d.admin })).json;
    try {
      d.setTime("10:20"); // the desk has been running
      await card("SBIN");
      d.setTime(/** @type {any} */ (hm));
      Object.assign(faults, fault);
      const c = await card("SBIN");
      assert.equal(c.grade, "none", c.headline);
      assert.ok(!c.ticket && !c.plan, "nothing to press");
      assert.match(c.headline, /** @type {any} */ (says));
      for (const k of Object.keys(faults)) delete faults[k];
      d.setTime("10:50");
      assert.match((await card("SBIN")).headline, /Buyers are in control|Long/);
      assert.deepEqual(d.orders, []);
    } finally {
      await d.close();
    }
  });
}

test("a bad print (a wick 20% away, a candle of zeros, a candle twice) leaves the plan as it is", async () => {
  const plans = [];
  const bend = (/** @type {(...args: any[]) => any} */ f) => (/** @type {any} */ rows) => {
    const out = copy(rows);
    if (out.length > 4) f(out, out.length - 4);
    return out;
  };
  for (const bars of [null, bend((/** @type {{ [x: string]: number[]; }} */ r, /** @type {string | number} */ i) => (r[i][2] *= 1.2)), bend((/** @type {{ [x: string]: number[]; }} */ r, /** @type {string | number} */ i) => (r[i][3] = 0.05)), bend((/** @type {{ [x: string]: any[]; }} */ r, /** @type {string | number} */ i) => (r[i] = [r[i][0], 0, 0, 0, 0, 0])), (/** @type {string | any[]} */ rows) => [...rows, rows[rows.length - 1]].filter(Boolean)]) {
    const d = await bootDay({ faults: bars ? { bars } : {} });
    try {
      d.setTime("10:30");
      const c = (await d.req("GET", "/api/admin/market/core/SBIN", { cookie: d.admin })).json;
      plans.push([c.grade, c.plan.entry, c.plan.stop, c.plan.target]);
    } finally {
      await d.close();
    }
  }
  for (const p of plans) assert.deepEqual(p, plans[0]);
});
