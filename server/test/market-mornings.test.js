"use strict";
// 31 Dec 2026: seven faults in the data under every screen, each on the real modules over a made-up exchange.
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
/**
 * A test's own harness: what it was built with, and the helpers hung on it below.
 * @template T
 * @param {T} x
 * @returns {T & Record<string, any>}
 */
const harness = (x) => /** @type {T & Record<string, any>} */ (x);
const { made, ist, sessions, quiet } = require("./made-exchange");
const { TradeSetup } = require("../setup");
const { Scanner } = require("../scanner");
const I = require("../market/indicators");

const setupOf = (/** @type {ReturnType<typeof made>} */ X) =>
  new TradeSetup({
    market: X.market,
    docs: X.docs,
    fetchImpl: async () => {
      throw new Error("NSE is not asked");
    },
    now: () => X.clock.t,
    log: quiet,
    isTradingDay: () => true,
  });

test("the NIFTY nearly flat: today's forming candle is never taken for yesterday's, so the live price is in the RSI", async (t) => {
  const days = sessions("2026-06-01", "2026-12-30");
  const n = days.length;
  const [today, yday] = [days[n - 1], days[n - 2]];
  const nifty = days.map((d, i) => 26000 + 300 * Math.sin(i / 5));
  const abc = days.map((d, i) => 1000 + 40 * Math.sin(i / 4) + (i % 3) * 6);
  const px = { nifty: nifty[n - 2] + 3, abc: Math.round(abc[n - 2] * 1.04 * 20) / 20 };
  const day = (/** @type {any[]} */ c, /** @type {number} */ live) => days.map((d, i) => [d, i === n - 1 ? live : c[i]]).map(([d, x]) => [`${d}T00:00:00+0530`, x, x * 1.004, x * 0.996, x, 1e6]);
  const X = made(t, {
    at: `${today} 11:00:00`,
    instruments: [["NIFTY 50", 256265, 1], ["ABC", 111]],
    quote: (/** @type {string} */ k) =>
      k === "NSE:NIFTY 50"
        ? { instrument_token: 256265, last_price: px.nifty, ohlc: { open: nifty[n - 2], high: px.nifty + 30, low: px.nifty - 40, close: nifty[n - 2] }, timestamp: `${today} 11:00:00` }
        : k === "NSE:ABC"
          ? { instrument_token: 111, last_price: px.abc, volume: 5e5, average_price: px.abc, last_trade_time: `${today} 11:00:00`, ohlc: { open: abc[n - 2], high: px.abc, low: abc[n - 2], close: abc[n - 2] } }
          : null,
    bars: (/** @type {number} */ token, /** @type {string} */ iv) => (iv === "day" ? day(token === 256265 ? nifty : abc, token === 256265 ? px.nifty : px.abc) : []),
  });
  const u = X.market.universe;
  u.data = { version: 1, syncedAt: null, symbols: { ABC: { n: "ABC", d: yday, c: abc.slice(0, n - 1).map((x) => Math.round(x * 100) / 100), to: 500 } } };
  const right = Math.round(I.rsi([...abc.slice(0, n - 1), px.abc], 14)[n - 1] * 10) / 10;
  const a = await u.scan({ min: 0, max: 100, period: 14 });
  assert.deepEqual([a.live, a.session, a.rows[0].rsi], [true, yday, right], "today's 4% rise was left out");
  assert.equal(u.data.symbols.ABC.d, yday, "yesterday's close was stored again as today's");
});

/**
 * The futures of a few stocks: the December contract ends on the 29th, the January one goes on.
 * @param {string | any[]} names
 */
function futuresOf(names) {
  const token = (/** @type {any} */ s, /** @type {number} */ m) => 70000 + names.indexOf(s) * 10 + m;
  return (/** @type {number} */ now) => {
    const today = new Date(now + 19800000).toISOString().slice(0, 10);
    const rows = [];
    for (const s of names)
      for (const [m, code, expiry] of [[0, "26DEC", "2026-12-29"], [1, "27JAN", "2027-01-28"], [2, "27FEB", "2027-02-23"], [3, "27MAR", "2027-03-30"]])
        if (today <= expiry) rows.push(`${token(s, /** @type {any} */ (m))},1,${s}${code}FUT,${s},0,${expiry},0,0.05,100,FUT,NFO-FUT,NFO`);
    return rows;
  };
}

for (const answer of ["its last candles", "nothing"])
  test(`the day after the monthly expiry: open interest is compared with the same contract's, though Zerodha gives ${answer} for the old one`, async (t) => {
    const names = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF"];
    const opened = ist("2026-12-30 09:15:00");
    const X = made(t, {
      at: "2026-12-29 15:00:00",
      instruments: [["NIFTY 50", 256265, true], ["NIFTY BANK", 260105, true], ...names.map((s, i) => [s, 1000 + i])],
      futures: futuresOf(names),
      quote: (/** @type {string} */ k, /** @type {number} */ now) => {
        if (/^NFO:\w{3}26DECFUT$/.test(k)) return { last_price: 100.5, ohlc: { open: 100, high: 101, low: 99, close: 100 }, oi: 500000, volume: 1 };
        if (/^NFO:\w{3}27JANFUT$/.test(k)) return { last_price: now > opened ? 101 : 100.4, ohlc: { open: 100, high: 101, low: 99, close: 100.4 }, oi: now > opened ? 19600000 : 20000000, volume: 1 };
        return null;
      },
      bars: (/** @type {number} */ token, /** @type {string} */ iv, /** @type {any} */ from, /** @type {any} */ to, /** @type {number} */ now) => {
        if (token < 70000 || iv !== "day") return [];
        const old = (token - 70000) % 10 === 0;
        if (old && now > ist("2026-12-30 00:00:00") && answer === "nothing") return [];
        const oi = old ? [["2026-12-24", 9000000], ["2026-12-28", 4000000], ["2026-12-29", 500000]] : [["2026-12-24", 12000000], ["2026-12-28", 17000000], ["2026-12-29", 20000000]];
        return oi.map(([d, x]) => [`${d}T00:00:00+0530`, 100, 101, 99, 100.4, 1000, x]);
      },
    });
    const s = setupOf(X);
    const run = async (/** @type {string} */ to) => {
      while (X.clock.t < ist(to)) {
        X.clock.t += 5 * 60000;
        await s.tickOnce();
      }
    };
    await run("2026-12-30 00:30:00"); // the server stays up over midnight, on the login of the 29th
    await run("2026-12-30 08:50:00");
    X.login();
    await run("2026-12-30 10:00:00");
    const tag = must(s.forStock("AAA").live);
    assert.deepEqual([tag.kind, tag.oiChangePct], ["short covering", -2], "the new contract's OI against the dead one's read +3820%");
    assert.equal(must(s.view().build).counts["short covering"], 6);
  });

test("a bad quarter of an hour at Zerodha: the missing futures' open interest is asked for again, and the page says so meanwhile", async (t) => {
  const names = Array.from({ length: 40 }, (_, i) => `S${String(i).padStart(2, "0")}`);
  const X = harness(made(t, {
    at: "2026-12-17 08:55:00",
    instruments: [["NIFTY 50", 256265, true], ["NIFTY BANK", 260105, true], ...names.map((s, i) => [s, 1000 + i])],
    futures: futuresOf(names),
    quote: (/** @type {string} */ k) => (/^NFO:S\d+26DECFUT$/.test(k) ? { last_price: 101, ohlc: { open: 100, high: 101, low: 99, close: 100 }, oi: 1050000, volume: 1 } : null),
    bars: (/** @type {number} */ token, /** @type {string} */ iv) => (token >= 70000 && iv === "day" ? [["2026-12-15", 950000], ["2026-12-16", 1000000]].map(([d, x]) => [`${d}T00:00:00+0530`, 100, 101, 99, 100, 1000, x]) : []),
  }));
  const s = setupOf(X);
  X.fail = (u) => (/historical\/7\d{4}\/day/.test(u.pathname) && Number(u.pathname.split("/")[3]) >= 70030 && X.clock.t < ist("2026-12-17 09:05:00") ? 502 : null);
  await s.tickOnce();
  assert.equal(Object.keys(s.state.futPrev.rows).length, 3);
  assert.match(s.errors.futPrev, /missing for 37 of 40 futures; it is asked for again/);
  for (; X.clock.t < ist("2026-12-17 10:00:00"); X.clock.t += 5 * 60000) await s.tickOnce();
  assert.equal(Object.keys(s.state.futPrev.rows).length, 40, "most stocks had no build-up all day, without a word");
  assert.deepEqual([must(s.forStock("S30").live).kind, must(s.forStock("S30").live).oiChangePct], ["long build-up", 5]);
  const asked = X.asked.filter((/** @type {string} */ p) => /historical\/7\d{4}\/day/.test(p)).length;
  for (; X.clock.t < ist("2026-12-17 11:00:00"); X.clock.t += 5 * 60000) await s.tickOnce();
  assert.equal(X.asked.filter((/** @type {string} */ p) => /historical\/7\d{4}\/day/.test(p)).length, asked, "once complete, nothing is asked again that day");
});

test("between 9:08 and 9:16 the expected open is measured from yesterday's close, not from the auction's price", async (t) => {
  const today = "2026-12-17";
  const days = sessions("2026-07-01", "2026-12-16");
  const X = made(t, {
    at: `${today} 09:05:00`,
    instruments: [["NIFTY 50", 256265, true]],
    futures: () => ["800,1,NIFTY26DECFUT,NIFTY,0,2026-12-29,0,0.05,65,FUT,NFO-FUT,NFO", ...Array.from({ length: 12 }, (_, i) => `${801 + i},1,NIFTY27M${i}FUT,NIFTY,0,2027-${String(i + 1).padStart(2, "0")}-26,0,0.05,65,FUT,NFO-FUT,NFO`)],
    quote: (/** @type {string} */ k, /** @type {number} */ now) => {
      const x = now >= ist(`${today} 09:08:00`) ? 25200 : 25000; // the auction ends 0.8% up
      if (k === "NSE:NIFTY 50") return { instrument_token: 256265, last_price: x, ohlc: { open: x, high: x, low: x, close: 25000 } };
      if (k === "NSEIX:GIFT NIFTY") return { instrument_token: 9, last_price: 25280, ohlc: { open: 25100, high: 25300, low: 25080, close: 25080 } };
      return null;
    },
    bars: (/** @type {any} */ token, /** @type {string} */ iv, /** @type {any} */ from) => (iv === "day" ? days.filter((d) => d >= from.slice(0, 10)).map((d, i, a) => [`${d}T00:00:00+0530`, 25000, 25120, 24900, i === a.length - 1 ? 25000 : 25000 + (i % 7) * 10, 0]) : []),
  });
  X.docs.write("market/gift-anchor.json", { date: "2026-12-16", at: "2026-12-16T09:59:00.000Z", gift: 25080, nifty: 25000 });
  for (const clock of ["09:05:00", "09:10:00"]) {
    X.clock.t = ist(`${today} ${clock}`);
    const f = await X.market.marketForecast();
    assert.equal(f.open.expected, 25200, `${clock}: ${f.open.label}`);
    assert.match(f.open.label, /gap-up open \(\+0\.80%\)/);
  }
});

test("one failed request in the morning: the scanner's \"yesterday\" from an old saved copy is read again, not kept all day", async (t) => {
  const [yday, today] = ["2026-12-16", "2026-12-17"];
  const days = sessions("2026-07-01", today);
  const X = harness(made(t, {
    at: `${yday} 14:00:00`,
    instruments: [["NIFTY 50", 256265, true], ["ABC", 111]],
    bars: (/** @type {any} */ token, /** @type {string} */ iv, /** @type {any} */ from, /** @type {any} */ to, /** @type {number} */ now) =>
      iv !== "day" ? [] : days.filter((d) => ist(`${d} 09:15:00`) <= now).map((d) => (d === yday && now < ist(`${yday} 15:30:00`) ? [`${d}T00:00:00+0530`, 1000, 1011, 999, 1010, 7e5] : [`${d}T00:00:00+0530`, 1000, d === yday ? 1040 : 1010, 990, d === yday ? 1038 : 1000, 1e6])),
  }));
  await X.market.instruments();
  await X.market.daily("ABC"); // 2 PM: a page read the daily bars; the evening's fill did not run
  X.clock.t = ist(`${today} 09:01:00`);
  X.login();
  const sc = new Scanner({ market: X.market, docs: X.docs, now: () => X.clock.t, log: quiet, universe: /** @type {any} */ (["ABC"]) });
  await sc._ensure();
  X.fail = (u) => (/historical\/111\/day/.test(u.pathname) && X.clock.t < ist(`${today} 09:03:00`) ? 502 : null);
  for (; X.clock.t < ist(`${today} 09:45:00`); X.clock.t += 20000) {
    sc.lastSeedAt = 0;
    await sc._seedNext();
  }
  const d = must(must(sc.states.get("ABC")).daily);
  assert.deepEqual([d.pdh, d.pdc], [1040, 1038], "yesterday's high and close as they stood at 2 PM");
});

test("a stock first opened at 9:16: the unfinished day is left out of its habits, and the profile is made again after the close", async (t) => {
  const today = "2026-12-17";
  const days = sessions("2025-06-02", today);
  const n = days.length;
  const c = days.map((d, i) => 800 + i * 0.4 + 12 * Math.sin(i / 6));
  const X = made(t, {
    at: `${today} 09:16:00`,
    instruments: [["NIFTY 50", 256265, true], ["ABC", 111]],
    watchlist: ["ABC"],
    bars: (/** @type {any} */ token, /** @type {string} */ iv, /** @type {any} */ from, /** @type {any} */ to, /** @type {number} */ now) => {
      if (iv !== "day") return [];
      const pc = c[n - 2];
      const early = now < ist(`${today} 09:20:00`);
      const last = early ? [pc * 0.95, pc * 0.952, pc * 0.948, pc * 0.949, 30000] : [pc * 0.95, pc * 1.022, pc * 0.948, pc * 1.02, 1.6e6];
      return days.map((d, i) => [`${d}T00:00:00+0530`, ...(i < n - 1 ? [c[i] - 1, c[i] + 8, c[i] - 8, c[i], 1e6] : last)]);
    },
  });
  const first = await X.market.behaviour("ABC");
  assert.ok(Math.abs(first.price.changePct.d1) < 1, `one minute of trading read as a finished day of ${first.price.changePct.d1}%`);
  X.clock.t = ist(`${today} 14:00:00`);
  assert.deepEqual(X.market.behaviourStale(), []);
  X.clock.t = ist(`${today} 18:00:00`);
  assert.deepEqual(X.market.behaviourStale(), ["ABC"], "the evening's duty took the morning's profile for a current one");
  await X.market.refreshBehaviour();
  assert.equal((await X.market.behaviour("ABC")).price.changePct.d1, 2);
  assert.deepEqual(X.market.behaviourStale(), []);
});
