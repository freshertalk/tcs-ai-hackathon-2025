"use strict";
// The NIFTY 500 history (server/widehistory.js): only the stocks the NIFTY 100 store does not keep are downloaded, into the
// database's cold shelf, one record per stock; a top-up is one request; a long absence leaves no hole; an interrupted
// download carries on; and nothing is counted as saved when Zerodha is not connected.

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
const { WideHistory, idOf, SHELF, INDEX } = require("../widehistory");
const H = require("../robot/history");

const IST = 5.5 * 3600 * 1000;
const DAY = 86400000;
const at = (/** @type {string} */ date, hm = "18:00") => Date.parse(`${date}T${hm}:00+05:30`);

/**
 * A fake Zerodha: 5-minute bars on weekdays from 9:15 to 15:25, up to `clock.ms`; every request is noted.
 * @param {any} clock
 * @param {any[]} calls
 */
function fakeMarket(clock, calls, /** @type {{ fail?: (() => Error) | null }} */ { fail = null } = {}) {
  const kite = {
    historical: async (/** @type {number} */ token, /** @type {any} */ interval, /** @type {Date} */ from, /** @type {Date} */ to) => {
      assert.equal(interval, "5minute");
      calls.push({ token, days: (Number(to) - Number(from)) / DAY });
      const out = [];
      const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
      for (; d.getTime() <= to.getTime(); d.setUTCDate(d.getUTCDate() + 1)) {
        if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
        const open = d.getTime() + (9 * 60 + 15) * 60000 - IST;
        for (let k = 0; k < 75; k += 1) {
          const t = open + k * 5 * 60000;
          if (t < from.getTime() || t > to.getTime() || t > clock.ms) continue;
          const p = 100 + token + (k % 7) * 0.1;
          out.push({ t, o: p, h: p + 0.3, l: p - 0.3, c: p + 0.1, v: 1000 + k });
        }
      }
      return out;
    },
  };
  return {
    instruments: async () => [],
    _instrument: async (/** @type {string} */ symbol) => ({ t: symbol.length + symbol.charCodeAt(0) }),
    _call: async (/** @type {any} */ fn) => {
      if (fail) throw fail();
      return fn(kite);
    },
  };
}

function memDocs() {
  const docs = new Map();
  const cold = new Map();
  return {
    docs,
    cold,
    read: (/** @type {any} */ n, f = null) => (docs.has(n) ? JSON.parse(JSON.stringify(docs.get(n))) : f),
    write: (/** @type {any} */ n, /** @type {any} */ v) => docs.set(n, JSON.parse(JSON.stringify(v))),
    coldPut: async (/** @type {any} */ n, /** @type {any} */ id, /** @type {any} */ v) => cold.set(`${n}/${id}`, JSON.parse(JSON.stringify(v))),
    coldGet: async (/** @type {any} */ n, /** @type {any} */ id) => cold.get(`${n}/${id}`) || null,
  };
}

function boot({ now = at("2026-11-13"), universe = ["AAA", "M&M", "BAJAJ-AUTO", "BIG"], fail = null } = {}) {
  const clock = { ms: now };
  /**
   * @type {any}
   */
  const calls = [];
  const docs = memDocs();
  const base = { bars: (/** @type {any} */ s) => [{ t: 1, o: 1, h: 1, l: 1, c: 1, v: 1, from: s }], status: () => ({ stocks: 1 }) };
  const market = fakeMarket(clock, calls, { fail });
  const make = () => new WideHistory({ docs: /** @type {any} */ (docs), market: /** @type {any} */ (market), universe: () => universe, base: () => base, baseSymbols: () => ["BIG"], now: () => clock.ms, log: /** @type {any} */ ({ log() {} }), gapMs: 0 });
  return { clock, calls, docs, market, store: make(), make };
}

test("a record id is safe for the shelf whatever the symbol", () => {
  assert.equal(idOf("RELIANCE"), "RELIANCE");
  assert.equal(idOf("BAJAJ-AUTO"), "BAJAJ-AUTO");
  assert.equal(idOf("M&M"), "M_26M");
  assert.match(idOf("&ODD"), /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
  assert.notEqual(idOf("M&M"), idOf("M_M"));
});

test("the first download: a year for each stock the NIFTY 100 store does not keep, saved in the database one stock at a time", async () => {
  const b = boot();
  assert.deepEqual(b.store.own(), ["AAA", "M&M", "BAJAJ-AUTO"], "BIG is kept by the NIFTY 100 store");
  assert.equal(b.store.needs().length, 3);
  assert.ok(b.store.needs().every((x) => x.mode === "year"));
  const r = await b.store.sync();
  assert.equal(/** @type {Extract<typeof r, { stocks: unknown }>} */ (r).stocks, 3);
  assert.ok(b.calls.every((/** @type {any} */ c) => c.days <= 90.01), "no window over 90 days (Zerodha allows 100)");
  assert.ok(b.calls.length >= 3 * 4, "a year takes four or five windows a stock");
  assert.deepEqual([...b.docs.cold.keys()].sort(), [`${SHELF}/AAA`, `${SHELF}/BAJAJ-AUTO`, `${SHELF}/M_26M`]);
  const st = b.store.status();
  assert.equal(st.stocks, 3);
  assert.equal(st.own, 3);
  assert.equal(st.universe, 4);
  assert.equal(st.complete, true);
  assert.equal(st.to, "2026-11-13");
  assert.ok(st.sessions >= 245 && st.sessions <= 265, `about a year of sessions: ${st.sessions}`);
  assert.ok(st.kb > 0 && st.kb < 3 * 400);
  assert.equal(b.store.needs().length, 0);
  assert.ok(/** @type {NonNullable<typeof b.store.filledAt>} */ (b.store.filledAt) > 0);
  // the index says what is stored without opening a record
  assert.equal(b.docs.read(INDEX).stocks["M&M"].to, "2026-11-13");
  // bars for all 500: the shelf for its own stocks, the NIFTY 100 store for the rest
  const bars = await b.store.bars("M&M");
  assert.ok(bars.length > 18000 && bars[0].t < bars[bars.length - 1].t);
  assert.equal((await b.store.bars("BIG"))[0].from, "BIG");
  assert.deepEqual(await b.store.bars("UNKNOWN"), []);
});

test("the evening top-up is one request a stock, and a long absence leaves no hole", async () => {
  const b = boot();
  await b.store.sync();
  const before = (await b.store.bars("AAA")).length;
  // the next trading day (Monday)
  b.clock.ms = at("2026-11-16");
  b.calls.length = 0;
  assert.ok(b.store.needs().every((x) => x.mode === "topup"));
  await b.store.sync();
  assert.equal(b.calls.length, 3, "one request a stock");
  assert.ok(b.calls.every((/** @type {any} */ c) => c.days <= 10.01));
  const after = await b.store.bars("AAA");
  assert.equal(after.length, before + 75, "one more session, no bar twice");
  assert.equal(new Set(after.map((/** @type {any} */ x) => x.t)).size, after.length);
  // seven weeks away: read again from two days before the last stored bar, not only the last ten days
  b.clock.ms = at("2027-01-04");
  b.calls.length = 0;
  await b.store.sync();
  assert.ok(b.calls.every((/** @type {any} */ c) => c.days > 40 && c.days <= 90.01), JSON.stringify(b.calls));
  const dates = [...H.sessions(await b.store.bars("AAA")).keys()];
  const want = [];
  for (let t = Date.parse("2026-11-16T00:00:00Z"); t <= Date.parse("2027-01-04T00:00:00Z"); t += DAY) if (new Date(t).getUTCDay() % 6 !== 0) want.push(new Date(t).toISOString().slice(0, 10));
  assert.ok(want.every((d) => dates.includes(d)), "every weekday in between is there");
});

test("an interrupted download carries on: a record the index lost is topped up, not downloaded again", async () => {
  const b = boot();
  await b.store.sync();
  b.docs.docs.delete(INDEX); // the server stopped before the index was saved
  const again = b.make();
  assert.equal(again.needs().length, 3);
  b.calls.length = 0;
  await again.sync();
  assert.equal(b.calls.length, 3, "one request a stock, not a year again");
  assert.equal(again.status().complete, true);
});

test("without Zerodha nothing is counted as saved, and what is stored stays", async () => {
  const b = boot();
  await b.store.sync();
  b.clock.ms = at("2026-11-16");
  const down = new WideHistory({ docs: /** @type {any} */ (b.docs), market: /** @type {any} */ (fakeMarket(b.clock, [], { fail: () => Object.assign(new Error("Zerodha is not connected."), { code: "not_connected" }) })), universe: () => ["AAA", "M&M", "BAJAJ-AUTO"], now: () => b.clock.ms, log: /** @type {any} */ ({ log() {} }), gapMs: 0 });
  await assert.rejects(() => down.sync(), /Zerodha is not connected/);
  assert.equal(down.status().current, 0);
  assert.equal(must(down.job).done, 0, "it stopped at the first stock instead of failing three hundred times");
  assert.ok((await down.bars("AAA")).length > 18000, "the stored bars are untouched");
  // one run at a time
  const p = b.store.sync();
  assert.deepEqual(await b.store.sync(), { busy: true });
  await p;
});
