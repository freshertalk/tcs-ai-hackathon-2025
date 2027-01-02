"use strict";
// Information the price bars do not hold (market/newinfo.js, newinfo-job.js, newinfo.js), on made-up files and markets.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const B = require("../market/bench");
const DR = require("../market/dayrank");
const N = require("../market/newinfo");
const J = require("../newinfo-job");
const { NewInfo, SHELF, DOC, INDEX, sayForm } = require("../newinfo");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {}, warn() {} };
const mkdocs = () => new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-info-")));
const at = (/** @type {string} */ date, /** @type {number} */ m) => Date.parse(`${date}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00+05:30`);
const dates = (/** @type {number} */ n, from = "2025-01-01") => {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86400000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};
/** A zip of one file, as the exchange sends it. */
function zipOf(/** @type {string} */ name, /** @type {string} */ text) {
  const raw = Buffer.from(text);
  const z = zlib.deflateRawSync(raw);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(z.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(n.length, 26);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt16LE(8, 10);
  dir.writeUInt32LE(z.length, 20);
  dir.writeUInt32LE(raw.length, 24);
  dir.writeUInt16LE(n.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12);
  end.writeUInt32LE(30 + n.length + z.length, 16);
  return Buffer.concat([local, n, z, dir, n, end]);
}
const OLD = `INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYP,OPEN,HIGH,LOW,CLOSE,SETTLE_PR,CONTRACTS,VAL_INLAKH,OPEN_INT,CHG_IN_OI,TIMESTAMP,
FUTIDX,NIFTY,25-Jan-2023,0,XX,1,1,1,18000,1,1,1,1,1,02-JAN-2023,
FUTSTK,AAA,25-Jan-2023,0,XX,1,1,1,101,1,10,500,1000,5,02-JAN-2023,
FUTSTK,AAA,23-Feb-2023,0,XX,1,1,1,102,1,10,100,200,5,02-JAN-2023,
OPTSTK,AAA,25-Jan-2023,100,CE,1,1,1,4,1,10,50,300,5,02-JAN-2023,
OPTSTK,AAA,25-Jan-2023,100,PE,1,1,1,2.5,1,10,20,150,5,02-JAN-2023,
OPTSTK,AAA,25-Jan-2023,120,CE,1,1,1,0.5,1,0,0,40,5,02-JAN-2023,`;
const NEW = `TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal
2025-01-02,2025-01-02,FO,NSE,STF,1,,AAA,,2025-01-30,2025-01-30,,,X,1,1,1,101,1,1,100,1,1000,5,10,50000000
2025-01-02,2025-01-02,FO,NSE,STF,1,,AAA,,2025-02-27,2025-02-27,,,X,1,1,1,102,1,1,100,1,200,5,10,10000000
2025-01-02,2025-01-02,FO,NSE,STO,1,,AAA,,2025-01-30,2025-01-30,100.00,CE,X,1,1,1,4,1,1,100,1,300,5,10,5000000
2025-01-02,2025-01-02,FO,NSE,STO,1,,AAA,,2025-01-30,2025-01-30,100.00,PE,X,1,1,1,2.5,1,1,100,1,150,5,10,2000000
2025-01-02,2025-01-02,FO,NSE,STO,1,,AAA,,2025-01-30,2025-01-30,120.00,CE,X,1,1,1,0.5,1,1,100,1,40,5,0,0
2025-01-02,2025-01-02,FO,NSE,IDF,1,,NIFTY,,2025-01-30,2025-01-30,,,X,1,1,1,24000,1,1,1,1,1,1,1,1`;
const CASH = (/** @type {string} */ d) => `SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER
AAA, EQ, ${d}, 99, 99, 101, 98, 100, 100, 100, 5000, 5, 50, 2500, 50.0
ZZZ, EQ, ${d}, 99, 99, 101, 98, 100, 100, 100, 5000, 5, 50, 2500, 50.0`;

test("the exchange's futures and options file reads the same under its old layout and its new one", () => {
  const a = N.parseFo(OLD);
  const b = N.parseFo(NEW);
  assert.equal(a.date, "2023-01-02");
  assert.equal(b.date, "2025-01-02");
  assert.deepEqual(a.rows, b.rows);
  // all months' open interest; the near close; ₹ lakh; calls and puts held and traded; the call 0.495% dearer than the put at 100; both together
  assert.deepEqual(a.rows, { AAA: [1200, 101, 600, 340, 150, 50, 20, 0.495, 6.4356] });
  assert.throws(() => N.parseFo("<html>Access Denied</html>"), /not NSE's/);
});

test("a session's two files are fetched from the exchange only, under either name, and a file that is not there is no fault", async () => {
  /** @type {string[]} */ const asked = [];
  const fetchImpl = /** @type {any} */ (async (/** @type {string} */ url) => {
    asked.push(url);
    if (url.includes("sec_bhavdata_full_02012023")) return new Response(CASH("02-Jan-2023"));
    if (url.includes("fo02JAN2023bhav")) return new Response(/** @type {any} */ (zipOf("fo02JAN2023bhav.csv", OLD)));
    if (url.includes("04012023") || url.includes("04JAN2023") || url.includes("20230104")) return new Response("", { status: 503 });
    return new Response("", { status: 404 });
  });
  /** @type {any[]} */ const said = [];
  const out = await J.files({ dates: ["2023-01-02", "2023-01-03", "2023-01-04"], symbols: ["AAA"], gapMs: 0 }, { say: async (m) => said.push(m), fetchImpl });
  assert.equal(out.done, 2);
  assert.match(out.error, /2023-01-04: NSE answered 503/);
  assert.equal(said[0].day.got, "cf");
  const day = J.unpack(said[0].day.z);
  assert.deepEqual(day.cash, { AAA: [50, 5000, 5, 50, 100] }, "only the stocks asked for, and those with futures");
  assert.equal(said[1].day.got, "");
  assert.ok(asked.every((u) => u.startsWith("https://nsearchives.nseindia.com/")));
  assert.match(J.addressesOf("2026-12-31").fo[0], /BhavCopy_NSE_FO_0_0_0_20261231_F_0000\.csv\.zip$/);
  // a file of another day is refused, never filed under the day asked for
  await assert.rejects(J.dayFiles("2023-01-05", { symbols: [], gapMs: 0, fetchImpl: /** @type {any} */ (async (/** @type {string} */ u) => (u.includes("sec_") ? new Response(CASH("02-Jan-2023")) : new Response("", { status: 404 }))) }), /holds 2023-01-02/);
});

test("one spoiled file of a day is as good as not there, and the day's other file is kept; two spoiled files are a fault", async () => {
  const page = "<html>an error page</html>";
  const of = (/** @type {string} */ cash, /** @type {any} */ fo) => /** @type {any} */ (async (/** @type {string} */ u) => (u.includes("sec_") ? new Response(cash) : u.includes("bhav.csv") ? new Response(fo) : new Response("", { status: 404 })));
  const ask = (/** @type {any} */ fetchImpl) => J.dayFiles("2023-01-02", { symbols: ["AAA"], gapMs: 0, fetchImpl });
  const zip = zipOf("fo02JAN2023bhav.csv", OLD);
  const one = await ask(of(page, zip));
  assert.equal(one.got, "f");
  assert.deepEqual([J.unpack(one.z).cash, Object.keys(J.unpack(one.z).fo)], [null, ["AAA"]]);
  assert.equal((await ask(of(CASH("02-Jan-2023"), page))).got, "c");
  await assert.rejects(ask(of(page, page)), /./);
});

/** Stocks whose day, from 9:20 on, leans on how much was delivered the evening before, by `edge`. */
function world({ stocks = 20, days = 170, seed = 1, edge = 0 }) {
  const ds = dates(days);
  /** @type {Record<string, any[]>} */ const bars = {};
  /** @type {import("../market/newinfo").Day[]} */ const info = ds.map((date) => ({ date, cash: {}, fo: {} }));
  for (let s = 0; s < stocks; s += 1) {
    const next = B.rng(seed * 977 + s * 13 + 1);
    const z = () => next() + next() + next() + next() - 2;
    const sym = `S${String(s).padStart(2, "0")}`;
    let p = 400 + s * 25;
    let lean = 0;
    bars[sym] = [];
    ds.forEach((d, i) => {
      for (let k = 0; k < 75; k += 1) {
        const c = p * (1 + z() * 0.0018 + (k >= 1 ? (edge * lean) / 74 : 0));
        bars[sym].push({ t: at(d, 555 + k * 5), o: p, h: Math.max(p, c) * 1.0005, l: Math.min(p, c) * 0.9995, c, v: 5000 + Math.round(next() * 5000) });
        p = c;
      }
      lean = z();
      const cash = /** @type {any} */ (info[i].cash);
      const fo = /** @type {any} */ (info[i].fo);
      cash[sym] = [40 * Math.exp(lean * 0.3), 1e6, 5000, 1000 * Math.exp(z() * 0.1), p];
      fo[sym] = [1e6 * Math.exp(z() * 0.1), p * (1.003 + z() * 0.001), 9000 * Math.exp(z() * 0.1), 5e5 * Math.exp(z() * 0.1), 4e5 * Math.exp(z() * 0.1), 3000 * Math.exp(z() * 0.1), 2000 * Math.exp(z() * 0.1), z() * 0.1, 5 + z() * 0.3];
    });
  }
  return { ds, bars, info };
}
const nextOf = (/** @type {string[]} */ ds) => (/** @type {string} */ d) => ds[ds.indexOf(d) + 1] || null;

test("every figure is of the sessions before: what comes later changes none of them, and a missing day is no change", () => {
  const w = world({ days: 40 });
  const all = N.knownBefore(w.info, nextOf(w.ds));
  const target = w.ds[30];
  const row = /** @type {any} */ (all.get(target)).S03;
  assert.deepEqual(Object.keys(row), N.NAMES);
  assert.ok(Object.values(row).every((x) => Number.isFinite(x)), JSON.stringify(row));
  // spoil the day itself and everything after it
  const spoiled = w.info.map((d) => (d.date >= target ? { ...d, cash: Object.fromEntries(Object.entries(d.cash || {}).map(([s, r]) => [s, r.map((x) => Number(x) * 3)])), fo: {} } : d));
  assert.deepEqual(N.knownBefore(spoiled, nextOf(w.ds)).get(target), all.get(target));
  // the files of the day before the last one are missing: no one-day change is made up over two days
  const hole = N.knownBefore(w.info.filter((d) => d.date !== w.ds[28]), nextOf(w.ds));
  const h = /** @type {any} */ (hole.get(target)).S03;
  assert.equal(h["futures build-up"], null);
  assert.equal(h["build-up×move"], null);
  assert.ok(Number.isFinite(h.delivery));
  // a split or a broken row is not a build-up
  const broken = w.info.map((d) => (d.date === w.ds[29] ? { ...d, fo: { ...d.fo, S03: [5e6, ...(d.fo || {}).S03.slice(1)] } } : d));
  assert.equal(/** @type {any} */ (N.knownBefore(broken, nextOf(w.ds)).get(target)).S03["futures build-up"], null);
});

const rule = async (/** @type {() => Promise<void>} */ fn) => {
  const was = [N.RULE.minStocks, N.RULE.minDays, N.RULE.flips, DR.RULE.minStocks];
  [N.RULE.minStocks, N.RULE.minDays, N.RULE.flips, DR.RULE.minStocks] = [10, 60, 100, 10];
  try {
    await fn();
  } finally {
    [N.RULE.minStocks, N.RULE.minDays, N.RULE.flips, DR.RULE.minStocks] = was;
  }
};
const WALK = { first: 40, block: 30, seeds: 1, trees: 25, tree: { minLeaf: 60, l2: 20, lr: 0.1 } };
const opener = (/** @type {ReturnType<typeof world>} */ w) => async () => ({ rows: new Map(Object.keys(w.bars).map((s) => [s, s])), unpack: (/** @type {string} */ s) => w.bars[s], slip: null, kind: "files", also: new Map(w.info.map((d) => [d.date, { z: J.pack(d) }])) });

test("a figure that leads the next day is found, by itself and in the ranking; where none does, none passes", { timeout: 300000 }, async () => {
  await rule(async () => {
    const real = /** @type {any} */ (await J.study({ walk: WALK }, { open: opener(world({ edge: 0.02 })) }));
    const d = real.single.rows.find((/** @type {any} */ x) => x.name === "delivery" && x.at === 560);
    assert.ok(d.pass && d.way === "hi" && d.net > 0 && d.ic > 0.2, JSON.stringify(d));
    assert.equal(real.single.tried, N.NAMES.length * 2);
    assert.ok(real.ranks[0].gain.ic > 0.1 && real.ranks[0].gain.icT > 3, JSON.stringify(real.ranks[0].gain));
    assert.equal(real.ranks[0].leans[0].name, "delivery");
    const none = /** @type {any} */ (await J.study({ walk: WALK }, { open: opener(world({ edge: 0, seed: 4 })) }));
    assert.equal(none.single.rows.filter((/** @type {any} */ x) => x.pass).length, 0);
    assert.equal(none.ranks.some((/** @type {any} */ r) => r.pays || r.surePays), false);
  });
});

test("the files are read once and kept, the study runs when they are there, and what paid is only on paper", { timeout: 300000 }, async () => {
  await rule(async () => {
    const firstWas = DR.RULE.first;
    DR.RULE.first = 40;
    try {
      const w = world({ edge: 0.02, days: 180 });
      const docs = mkdocs();
      let to = 169; // the newest finished session
      let held = "";
      const now = () => at(w.ds[to], 21 * 60);
      /** @type {any[]} */ const jobs = [];
      const job = async (/** @type {any} */ input, /** @type {any} */ o) => {
        jobs.push(input);
        if (input.work === "study") {
          const upTo = { ...w, info: w.info.slice(0, to + 1) };
          return J.study({ ...input, who: null, walk: WALK }, { open: opener(upTo) });
        }
        let done = 0;
        for (const date of input.dates) {
          if (date === w.ds[5]) {
            if (o.hear({ day: { date, got: "c", z: J.pack({ date, cash: {} }) } }) === false) throw new Error("stopped");
          } else if (o.hear({ day: { date, got: "cf", z: J.pack(w.info[w.ds.indexOf(date)]) } }) === false) throw new Error("stopped");
          done += 1;
        }
        return { done, error: "" };
      };
      const s = new NewInfo({ docs, sessions: () => w.ds.slice(0, to + 1), symbols: () => ["S00"], newest: () => w.ds[to], hold: () => held, job, now, log: quiet });
      assert.match(s.filesDue(), /^170 sessions/);
      assert.equal(s.studyDue(), "", "nothing to measure yet");
      held = "the owner's hours";
      assert.equal(s.filesDue(), "");
      held = "";
      await s.files();
      assert.equal(jobs[0].dates[0], w.ds[169], "the newest first");
      assert.equal(docs.read(INDEX, null).got[w.ds[5]], "c");
      assert.ok((await docs.coldGet(SHELF, w.ds[100])).z);
      assert.match(s.filesDue(), /^1 session /, "a file that was not there is asked for once more");
      await s.files();
      assert.equal(s.filesDue(), "", "and then left alone");
      assert.match(s.studyDue(), /not been measured/);
      await s.study();
      assert.equal(s.studyDue(), "");
      let v = s.view();
      const f = /** @type {any} */ (v.forms.find((/** @type {any} */ x) => x.id === `one-${N.NAMES.indexOf("delivery")}-560`));
      assert.equal(f.stage, "trial");
      assert.equal(f.now.days, 0, "its past does not count as its proof");
      assert.match(f.text, /^Buy the three stocks with the highest "delivery", sell short the three with the lowest, 9:20 AM$/);
      assert.equal(JSON.stringify(docs.read(DOC, null)).includes('"fresh"'), false);
      // ten sessions later: read, measured again, and only the new days join the paper record
      to = 179;
      await s.files();
      assert.match(s.studyDue(), /^10 new sessions/);
      await s.study();
      v = s.view();
      assert.equal(/** @type {any} */ (v.forms.find((/** @type {any} */ x) => x.id === f.id)).now.days, 10);
      assert.equal(/** @type {any} */ (v.forms.find((/** @type {any} */ x) => x.id === f.id)).since, w.ds[169]);
    } finally {
      DR.RULE.first = firstWas;
    }
  });
});

test("the words of a form on trial, and the job stops the moment the owner's hours begin", async () => {
  assert.match(sayForm({ name: "", at: 615, way: "sure" }), /new information, 10:15 AM, only on days it expects more than the costs/);
  const docs = mkdocs();
  const ds = dates(120);
  let held = "";
  const s = new NewInfo({
    docs,
    sessions: () => ds,
    symbols: () => [],
    newest: () => ds[119],
    hold: () => held,
    now: () => at("2025-12-31", 600),
    log: quiet,
    job: async (input, o) => {
      const { dates: list } = /** @type {any} */ (input);
      const say = /** @type {any} */ (o).hear;
      assert.notEqual(say({ day: { date: list[0], got: "cf", z: "x" } }), false);
      held = "8:30 AM";
      assert.equal(say({ day: { date: list[1], got: "cf", z: "x" } }), false);
      throw new Error("the job ended early (stopped)");
    },
  });
  assert.deepEqual(await s.files(), { done: 2 });
});
