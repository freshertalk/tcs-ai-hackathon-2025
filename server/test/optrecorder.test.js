"use strict";
// The option recorder: what it reads and when, what it keeps, and that it only ever asks for quotes. Fake Zerodha only.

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
const OT = require("../market/optiontape");
const { black76, yearsTo } = require("../market/options");
const { OptionRecorder } = require("../optrecorder");

const EXP = "2026-12-08";
const at = (/** @type {string} */ hm, date = "2026-12-04") => Date.parse(`${date}T${hm}:00+05:30`);

function contracts() {
  /**
   * @type {any}
   */
  const list = [];
  const add = (/** @type {string} */ n, /** @type {number} */ step, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ lot) => {
    for (let k = lo; k <= hi; k += step) {
      list.push({ n, y: "CE", e: EXP, k, s: `${n}${k}CE`, l: lot });
      list.push({ n, y: "PE", e: EXP, k, s: `${n}${k}PE`, l: lot });
    }
    list.push({ n, y: "FUT", e: "2026-12-29", k: 0, s: `${n}FUT`, l: lot });
  };
  add("NIFTY", 50, 25000, 27000, 75);
  add("BANKNIFTY", 100, 56000, 62000, 35);
  add("INFY", 20, 1400, 1800, 400);
  return list;
}

/**
 * @param {any} clock
 * @param {any} spots
 */
function fakeMarket(clock, spots) {
  /**
   * @type {any[]}
   */
  const asked = [];
  const kite = {
    quotes: async (/** @type {string | any[]} */ keys) => {
      asked.push(keys.length);
      /** @type {Record<string, any>} */ const out = {};
      for (const key of keys) {
        const [, sym] = key.split(":");
        if (key.startsWith("NSE:")) {
          const name = /** @type {Record<string, string>} */ ({ "NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY" })[sym] || sym;
          if (spots[name]) out[key] = { last: spots[name], prevClose: spots[name] };
          continue;
        }
        const m = /^([A-Z]+?)(\d+)(CE|PE)$/.exec(sym);
        const name = m ? m[1] : sym.replace(/FUT$/, "");
        const F = spots[name];
        if (!F) continue;
        if (!m) {
          out[key] = { last: F * 1.002, prevClose: F, oi: 1e6, volume: 5000 };
          continue;
        }
        const k = Number(m[2]);
        const p = must(black76(m[3], F, k, yearsTo(EXP, clock.ms), 0.15 + Math.abs(k - F) / F));
        out[key] = { last: Math.max(0.05, Math.round(p.price * 20) / 20), prevClose: null, oi: 1000 + Math.round(Math.abs(k - F)), volume: 100 };
      }
      return out;
    },
  };
  return {
    asked,
    mode: () => "kite",
    watchlist: () => ["INFY"],
    derivatives: async () => contracts(),
    _call: async (/** @type {any} */ fn) => fn(kite),
  };
}

function memDocs() {
  const docs = new Map();
  const cold = new Map();
  return {
    cold,
    read: (/** @type {any} */ n, f = null) => (docs.has(n) ? JSON.parse(JSON.stringify(docs.get(n))) : f),
    write: (/** @type {any} */ n, /** @type {any} */ v) => docs.set(n, JSON.parse(JSON.stringify(v))),
    coldPut: async (/** @type {any} */ n, /** @type {any} */ id, /** @type {any} */ v) => cold.set(`${n}/${id}`, v),
    coldGet: async (/** @type {any} */ n, /** @type {any} */ id) => cold.get(`${n}/${id}`) || null,
    coldRemove: async (/** @type {any} */ n, /** @type {any[]} */ ids) => ids.forEach((id) => cold.delete(`${n}/${id}`)),
  };
}

test("plan: the nearest expiry, ATM ± n strikes, the future; re-centred after 3 strikes", () => {
  const p = must(OT.planOne(contracts(), "NIFTY", 26012, "2026-12-04", { strikes: 12 }));
  assert.equal(p.exp, EXP);
  assert.equal(p.centre, 26000);
  assert.equal(p.strikes.length, 25);
  assert.equal(p.fut, "NIFTYFUT");
  assert.equal(p.spot, "NIFTY 50");
  assert.equal(OT.offCentre(/** @type {any} */ (p), 26100), false);
  assert.equal(OT.offCentre(/** @type {any} */ (p), 26160), true);
  assert.equal(OT.planOne(contracts(), "NIFTY", 26000, "2026-12-09"), null); // expired
});

test("every minute the indices, every fifth minute the F&O stocks too; kept on the cold shelf with a summary", async () => {
  const clock = { ms: at("10:00") };
  const spots = { NIFTY: 26010, BANKNIFTY: 59020, INFY: 1602 };
  const market = fakeMarket(clock, spots);
  const docs = memDocs();
  const rec = new OptionRecorder({ market: /** @type {any} */ (market), docs: /** @type {any} */ (docs), universe: () => ["INFY", "TCS"], now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  await rec.tickOnce(); // 10:00 is a fifth minute: indices + INFY (TCS has no options here)
  assert.deepEqual(Object.keys(rec.day.chains).sort(), ["BANKNIFTY", "INFY", "NIFTY"]);
  clock.ms = at("10:01");
  await rec.tickOnce();
  assert.equal(rec.day.chains.INFY.rows.length, 1);
  assert.equal(rec.day.chains.NIFTY.rows.length, 2);
  const row = rec.day.chains.NIFTY.rows[1];
  assert.equal(row.ce.length, 25);
  assert.ok(row.sum && row.sum.atmIv > 10 && row.sum.atmIv < 20, `ATM IV ${row.sum && row.sum.atmIv}`);
  assert.ok(row.sum.pcr > 0 && row.sum.maxPain > 0);
  // requests stay small: never more than 480 instruments in one
  assert.ok(market.asked.every((n) => n <= 480));
  // saved by the close and readable back
  clock.ms = at("15:30");
  await rec.tickOnce();
  assert.ok(docs.cold.has("option_tape/2026-12-04"));
  const day = OT.unpack(await docs.coldGet("option_tape", "2026-12-04"));
  assert.equal(day.taken, rec.day.taken);
  const csv = must(await rec.csv("2026-12-04"));
  assert.ok(csv.startsWith(OT.CSV_HEAD));
  assert.match(csv, /2026-12-04,10:01,NIFTY,2026-12-08/);
  // the closing summary, and an IV percentile that waits for 20 sessions
  const h = rec.history("NIFTY 50");
  assert.equal(h.closes.length, 1);
  assert.equal(h.ivPercentile, null);
  assert.match(h.note, /needs 20 recorded sessions/);
  assert.equal(rec.status().stored.sessions, 1);
});

test("a restart in the session reads the morning back and carries on; nothing is read without Zerodha or on a holiday", async () => {
  const clock = { ms: at("11:00") };
  const spots = { NIFTY: 26010, BANKNIFTY: 59020, INFY: 1602 };
  const docs = memDocs();
  const a = new OptionRecorder({ market: /** @type {any} */ (fakeMarket(clock, spots)), docs: /** @type {any} */ (docs), now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  await a.tickOnce();
  await a.stop();
  const before = a.day.taken;
  clock.ms = at("11:01");
  const b = new OptionRecorder({ market: /** @type {any} */ (fakeMarket(clock, spots)), docs: /** @type {any} */ (docs), now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  await b.tickOnce();
  assert.equal(b.day.taken, before + 2); // the morning's readings plus this minute's two index chains

  const off = fakeMarket(clock, spots);
  off.mode = () => "off";
  const c = new OptionRecorder({ market: /** @type {any} */ (off), docs: /** @type {any} */ (memDocs()), now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  await c.tickOnce();
  assert.equal(c.day, null);
  assert.equal(c.status().state, "needs-zerodha");
  const hol = new OptionRecorder({ market: /** @type {any} */ (fakeMarket(clock, spots)), docs: /** @type {any} */ (memDocs()), isTradingDay: () => false, now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  await hol.tickOnce();
  assert.equal(hol.day, null);
});

test("IV percentile: where today's ATM IV ranks among earlier closes", () => {
  const closes = Array.from({ length: 30 }, (_, j) => ({ date: `2026-10-${String(j + 1).padStart(2, "0")}`, atmIv: 10 + j }));
  assert.equal(OT.ivPercentile(/** @type {any} */ (closes), 25), 50);
  assert.equal(OT.ivPercentile(/** @type {any} */ (closes), 50), 100);
  assert.equal(OT.ivPercentile(/** @type {any} */ (closes.slice(0, 10)), 25), null);
});

test("a round that fails is asked for again in its minute; a late answer belongs to the minute it came in; missing minutes are counted (30 Dec 2026)", async () => {
  const clock = { ms: at("09:15") + 1000 };
  const market = fakeMarket(clock, { NIFTY: 26010, BANKNIFTY: 59020, INFY: 1602 });
  const docs = memDocs();
  const rec = new OptionRecorder({ market: /** @type {any} */ (market), docs: /** @type {any} */ (docs), now: () => clock.ms, log: /** @type {any} */ ({ error() {} }) });
  const real = market._call;
  let fail = true;
  let wait = 0;
  market._call = async (fn) => {
    clock.ms += wait;
    if (fail) throw new Error("no answer");
    return real(fn);
  };
  await rec.tickOnce();
  assert.equal(rec.day.taken, 0);
  fail = false;
  clock.ms += 10000;
  await rec.tickOnce();
  assert.deepEqual(
    rec.day.chains.NIFTY.rows.map((/** @type {any} */ r) => r.slot),
    [0]
  );
  wait = 20000; // two requests: asked at 9:16:30, complete at 9:17:10
  clock.ms = at("09:16") + 30000;
  await rec.tickOnce();
  assert.deepEqual(
    rec.day.chains.NIFTY.rows.map((/** @type {any} */ r) => r.slot),
    [0, 2]
  );
  await rec.stop();
  const kept = OT.unpack(await docs.coldGet("option_tape", "2026-12-04"));
  assert.equal(kept.missed, 1);
  assert.equal(kept.failed, 1);
  assert.equal(rec.status().days[0].missed, 1);
});
