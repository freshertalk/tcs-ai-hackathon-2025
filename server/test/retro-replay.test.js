"use strict";
// Replay old days (6 Dec 2026): Exit timing's button replays every day of the chosen period that has no replay, one after
// another on Zerodha's 1-minute prices. Made-up trades and prices (no one's account); a fake Zerodha, nothing on the network.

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
const fs = require("fs");
const os = require("os");
const path = require("path");

const { DayAnalysis } = require("../analysis/service");
const { FileDocs } = require("../docs");

const IST = 5.5 * 3600 * 1000;
const istDay = (/** @type {number} */ ms) => new Date(ms + IST).toISOString().slice(0, 10);
/**
 * One day's 1-minute bars from 9:15: up 12 by 9:55, back down by 10:10, then flat.
 * @param {string} day
 */
function barsOf(day) {
  const t0 = Date.parse(`${day}T09:15:00+05:30`);
  const out = [];
  for (let i = 0; i <= 375; i += 1) {
    const px = i <= 30 ? 800 : i <= 40 ? 800 + (i - 30) * 1.2 : i <= 55 ? 812 - (i - 40) * 1.1 : 795.5;
    out.push({ t: t0 + i * 60000, o: px, h: px + 0.2, l: px - 0.2, c: px, v: 500 });
  }
  return out;
}
/**
 * @param {string} day
 * @param {string} key
 * @param {string} symbol
 */
function trip(day, key, symbol) {
  const b = barsOf(day);
  const e = b[30].c;
  const x = b[55].c;
  const pnl = Math.round((x - e) * 50 * 100) / 100;
  return { key: `${day}:${key}`, symbol, exchange: "NSE", side: "long", product: "MIS", intraday: true, entryAt: b[30].t, exitAt: b[55].t, entryAvg: e, exitAvg: x, maxQty: 50, qty: 50, pnl, charges: 20, net: pnl - 20, holdMin: 25, parts: { brokerage: 10, stt: 5, exchange: 3, sebi: 0, gst: 1, stamp: 1, dp: 0 } };
}
// FY 2017-18: two days of SBIN (Zerodha has their prices) and one of a stock it has none for (renamed since)
const TRIPS = [trip("2017-11-08", "a", "SBIN"), trip("2018-01-24", "b", "SBIN"), trip("2017-09-12", "c", "OLDNAME")];

function boot({ connected = true } = {}) {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-replay-")));
  const seen = { stored: /** @type {any[]} */ ([]), bars: /** @type {any[]} */ ([]) };
  const state = { connected };
  const source = {
    closedTrips: async (/** @type {string} */ date, /** @type {any} */ opts = {}) => {
      seen.stored.push(Boolean(opts.stored));
      return TRIPS.filter((t) => istDay(t.exitAt) === date);
    },
    minuteBars: async (/** @type {string} */ sym, /** @type {number} */ from, /** @type {number} */ to) => {
      seen.bars.push(sym);
      if (sym !== "SBIN") throw new Error("No instrument found");
      return barsOf(istDay(from)).filter((b) => b.t >= from && b.t <= to);
    },
    connected: () => state.connected,
    journalDays: async (/** @type {string} */ from, /** @type {string} */ to) => [...new Set(TRIPS.map((t) => istDay(t.exitAt)))].filter((d) => d >= from && d <= to).map((date) => ({ date, net: -100, gross: -80, charges: 20, trades: 1 })),
    events: async () => ({ expiries: [], custom: [] }),
    discipline: () => ({ targetPct: 3, stopPct: 1.5 }),
    daysWithTrips: async () => [],
    flightDay: async () => ({ available: false, flights: [] }),
  };
  const svc = new DayAnalysis({ docs, source: /** @type {any} */ (source), now: () => Date.parse("2026-12-06T12:00:00+05:30"), log: /** @type {any} */ ({ log() {} }) });
  svc.replayPauseMs = 0;
  return { svc, docs, seen, state };
}
const done = async (/** @type {import("../analysis/service").Full} */ svc) => {
  for (let i = 0; i < 200 && svc.replayStatus().job && must(svc.replayStatus().job).running; i += 1) await new Promise((r) => setTimeout(r, 5));
  return svc.replayStatus().job;
};
const FY = { from: "2017-04-01", to: "2018-03-31" };

test("the old days of a period are replayed one after another: measured where Zerodha has prices, counted where it has none", async () => {
  const { svc, seen } = boot();
  const before = await svc.retro(FY);
  assert.equal(before.days.length, 3);
  assert.ok(before.days.every((d) => d.peak === null), "nothing replayed yet");
  assert.deepEqual([before.replay.missing, before.replay.noPrices, before.replay.job], [3, 0, null]);

  const start = await svc.startReplay(FY);
  assert.equal(must(start.job).total, 3);
  const job = must(await done(svc));
  assert.deepEqual([job.running, job.done, job.measured, job.noPrices, job.failed, job.error], [false, 3, 2, 1, 0, ""]);
  assert.ok(seen.stored.every(Boolean), "an old day reads the journal only, never a fresh read of today's trades");

  const after = await svc.retro(FY);
  const by = Object.fromEntries(after.days.map((d) => [d.date, d]));
  assert.ok(must(by["2017-11-08"].peak) > 0 && must(by["2018-01-24"].peak) > 0, "best possible now known");
  assert.equal(by["2017-09-12"].peak, null, "no prices for that stock: still not replayed");
  assert.deepEqual([after.replay.missing, after.replay.noPrices], [0, 1]);

  // a second press has nothing new to do; "try again" retries the day without prices
  assert.equal(must((await svc.startReplay(FY)).job).total, 0);
  const again = await svc.startReplay({ ...FY, retry: true });
  assert.equal(must(again.job).total, 1);
  await done(svc);
});

test("without Zerodha it refuses; a stop ends it after the day in hand; the free AI review waits while the figures change", async () => {
  const off = boot({ connected: false });
  await assert.rejects(() => off.svc.startReplay(FY), (/** @type {any} */ err) => err.code === "not_connected" && /log in to Kite/.test(err.message));

  const { svc, state } = boot();
  svc.replayPauseMs = 20;
  await svc.startReplay(FY);
  svc.stopReplay();
  assert.equal(must(svc.replayStatus().job).stopping, true);
  const job = must(await done(svc));
  assert.equal(job.done, 1, "stopped after the first day");
  // the session ends half-way: it stops and says so
  const b = boot();
  b.svc.replayPauseMs = 15;
  await b.svc.startReplay(FY);
  await new Promise((r) => setTimeout(r, 5));
  b.state.connected = false;
  const j2 = must(await done(b.svc));
  assert.match(j2.error, /Zerodha session ended/);
  assert.ok(j2.done < 3);
  assert.ok(state.connected);
  // no automatic review is started while a replay runs
  svc._replay = /** @type {any} */ ({ running: true });
  let made = 0;
  svc._retroDesk = () => /** @type {any} */ (({ choices: () => (({ free: true, companies: [] })), review: async () => (((made += 1), { data: {}, company: "x", model: "y", free: true })) }));
  const r = await svc.retro(FY);
  assert.equal(r.ai.running, false);
  assert.equal(made, 0);
});

test("five days in a row without a single price: it stops, and those days are not marked tried (the next press tries them)", async () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-replay-")));
  const days = ["2017-04-03", "2017-04-04", "2017-04-05", "2017-04-06", "2017-04-07", "2017-04-10"];
  const trips = days.map((d) => trip(d, "x", "SBIN"));
  const source = {
    closedTrips: async (/** @type {string} */ date) => trips.filter((t) => istDay(t.exitAt) === date),
    minuteBars: async () => [], // the data add-on is missing: Zerodha answers with nothing
    connected: () => true,
    journalDays: async () => days.map((date) => ({ date, net: -100, gross: -80, charges: 20, trades: 1 })),
    events: async () => ({ expiries: [], custom: [] }),
    discipline: () => ({}),
    flightDay: async () => ({ available: false, flights: [] }),
  };
  const svc = new DayAnalysis({ docs, source: /** @type {any} */ (source), now: () => Date.parse("2026-12-06T12:00:00+05:30"), log: /** @type {any} */ ({ log() {} }) });
  svc.replayPauseMs = 0;
  await svc.startReplay(FY);
  const job = must(await done(svc));
  assert.match(job.error, /no 1-minute prices for 5 days in a row/);
  assert.equal(job.done, 0);
  const r = await svc.retro(FY);
  assert.deepEqual([r.replay.missing, r.replay.noPrices], [6, 0]);
});
