"use strict";
// One lost request to Zerodha does not empty the Desk, and nothing old is passed off as now (29 Dec 2026).
const test = require("node:test");
const assert = require("node:assert/strict");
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
const { bootDay, DAY } = require("../perf/day");
const at = (/** @type {string} */ hms) => Date.parse(`${DAY}T${hms}+05:30`);

async function rig() {
  const d = await bootDay();
  const m = d.made.market;
  await m.instruments();
  const client = m._kite();
  const fetch = client.fetch;
  let fail = 0;
  let asked = 0;
  client.fetch = (url, init) => {
    asked += 1;
    if (fail > 0) {
      fail -= 1;
      return Promise.reject(new TypeError("fetch failed"));
    }
    return fetch(url, init);
  };
  return { d, m, lose: (/** @type {number} */ n) => (fail = n), asked: () => asked };
}

test("one dropped connection is tried again, and the live plan stays", async () => {
  const { d, m, lose } = await rig();
  try {
    d.setTime("10:31");
    lose(1);
    const rec = await m._recentBars("SBIN");
    assert.ok(rec.today.length >= 15);
  } finally {
    await d.close();
  }
});

test("Zerodha silent: bars in hand serve until the next bar ends, then the reading says so", async () => {
  const { d, m, lose } = await rig();
  try {
    d.setTime("10:31");
    const first = await m._recentBars("SBIN");
    d.clock.t = at("10:33:00");
    lose(1000);
    assert.equal(await m._recentBars("SBIN"), first, "no bar has ended since: nothing is missing");
    d.clock.t = at("10:35:03");
    await assert.rejects(() => m._recentBars("SBIN"), /fetch failed/, "the 10:30 bar has ended: its last minutes are not in hand");
    lose(0);
    assert.notEqual(await m._recentBars("SBIN"), first);
  } finally {
    await d.close();
  }
});

test("quotes: the live stream carries on alone; without it an old quote is never served as the price now", async () => {
  const { d, m, lose } = await rig();
  try {
    d.setTime("10:31");
    await m.quotes(["SBIN"]);
    d.clock.t = at("10:32:00");
    lose(1000);
    await assert.rejects(() => m.quotes(["SBIN"]), /fetch failed/);
    must(m.ticker).state = "live";
    must(m.ticker).ticks.set(must(m._token("SBIN")), { token: must(m._token("SBIN")), last: 811.5, prevClose: 800, at: d.clock.t });
    const r = await m.quotes(["SBIN"]);
    assert.equal(r.quotes.SBIN.last, 811.5);
    assert.equal(r.streaming, true);
    await assert.rejects(() => m.quotes(["SBIN", "INFY"]), /fetch failed/, "INFY has no live price");
  } finally {
    await d.close();
  }
});
