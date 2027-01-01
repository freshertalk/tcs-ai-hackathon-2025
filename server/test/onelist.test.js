"use strict";
const { surely } = require("./helpers/surely");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const O = require("../market/onelist");
const { FileDocs } = require("../docs");
const { DayPicks } = require("../daypicks");
const { MorningTen } = require("../morningten");
const { TopPicks } = require("../picks");
const { OneList, markWith } = require("../onelist");

const rec = (/** @type {string} */ proof, side = {}) => ({ all: { n: 320, days: 22, winPct: 43, avg: -0.049, unit: "R", proof }, long: { proof }, short: { proof }, ...side });
const list = (/** @type {string} */ id, /** @type {string} */ name, /** @type {[any, any][] | (string | null)[][]} */ rows, record = rec("not proven")) => ({ id, name, rows: rows.map(([symbol, side], /** @type {number} */ i) => ({ symbol, side, rank: i + 1 })), record });

test("a record in words: whole sessions, after costs, by the desk's one rule", () => {
  const days = Array.from({ length: 25 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
  const good = O.recordOf(
    /** @type {any} */ (days.flatMap((date, i) => [
      { date, net: 0.3 + (i % 2) * 0.1 },
      { date, net: 0.2 },
    ])),
    "%"
  );
  assert.deepEqual([good.n, good.days, good.winPct, good.avg, good.proof], [50, 25, 100, 0.274, "proven"]);
  assert.equal(
    O.recordOf(
      /** @type {any} */ (days.slice(0, 19).map((date, i) => ({ date, net: 0.3 + (i % 2) * 0.1 }))),
      "%"
    ).proof,
    "not proven",
    "nineteen sessions are too few"
  );
  assert.equal(
    O.recordOf(
      /** @type {any} */ ([...Array(100)].map((_, i) => ({ date: "2026-11-02", net: 1 + (i % 2) }))),
      "R"
    ).proof,
    "not proven",
    "a hundred picks of one day are one day"
  );
  const bad = O.recordOf(
    /** @type {any} */ (days.flatMap((date) => [
      { date, net: 1 },
      { date, net: -1.1 },
    ])),
    "R"
  );
  assert.equal(O.recordWords(/** @type {any} */ (bad)), "50% of 50 picks made money, −0.05R each after costs, 25 days: has lost money");
  assert.equal(O.recordWords(/** @type {any} */ (O.recordOf([], "R"))), "no record yet");
});

test("each stock has one status; where the lists disagree it says leave it and has no rank anywhere", () => {
  const day = list(
    "day",
    "Stocks of the Day",
    [
      ["AAA", "long"],
      ["BBB", "long"],
      ["CCC", "short"],
    ],
    rec("losing")
  );
  const ten = list("ten", "Ten at 8 AM", [
    ["BBB", "short"],
    ["AAA", "long"],
    ["DDD", null],
  ]);
  const top = list("top", "Top 10", [
    ["AAA", "long"],
    ["EEE", "short"],
  ]);
  const one = O.merge([/** @type {any} */ (day), ten, top]);
  assert.equal(one.stocks.AAA.status, "agree");
  assert.equal(one.stocks.AAA.text, "LONG on 3 of 3 lists; watch only: none of them is proven to make money.");
  assert.deepEqual([one.stocks.BBB.status, one.stocks.BBB.side, one.stocks.BBB.act], ["disagree", null, false]);
  assert.equal(one.stocks.BBB.text, "Lists disagree: leave it (Stocks of the Day long, Ten at 8 AM short).");
  assert.equal(one.stocks.CCC.text, "SHORT on Stocks of the Day only; watch only: its short picks have lost money after costs.");
  assert.equal(one.stocks.DDD.status, "flat");
  assert.deepEqual(
    one.shortlist.map((x) => [x.rank, x.symbol]),
    [
      [1, "AAA"],
      [2, "EEE"],
      [3, "CCC"],
    ],
    "a list that has lost money counts for less; a split stock is not there"
  );
  assert.deepEqual(one.split, ["BBB"]);
  assert.match(one.text, /^1 stock is on more than one list the same way; the lists disagree on BBB: leave it\. No list is proven to make money after costs/);
  assert.match(one.lists[0].text, /^43% of 320 picks made money, −0\.049R each after costs, 22 days: has lost money$/);
  const rows = O.mark(one, [
    { symbol: "BBB", rank: 1 },
    { symbol: "AAA", rank: 2 },
    { symbol: "ZZZ", rank: 3 },
  ]);
  assert.deepEqual(
    rows.map((x) => [x.symbol, x.rank]),
    [
      ["AAA", 1],
      ["ZZZ", 2],
      ["BBB", null],
    ]
  );
  assert.equal(rows[1].agree, null);
});

test("stronger words come only from a list with a proven record on that side", () => {
  const good = list(
    "top",
    "Top 10",
    [
      ["AAA", "long"],
      ["BBB", "short"],
    ],
    rec("not proven", { long: { proof: "proven" } })
  );
  const one = O.merge([
    /** @type {any} */ (list("day", "Stocks of the Day", [
      ["AAA", "long"],
      ["BBB", "short"],
    ])),
    good,
  ]);
  assert.deepEqual([one.stocks.AAA.act, one.stocks.BBB.act], [true, false]);
  assert.match(one.stocks.AAA.text, /Top 10 has a proven record on this side/);
  assert.equal(one.shortlist[0].symbol, "AAA");
  assert.equal(O.merge([/** @type {any} */ (good)]).text, "Only one list is made for this session yet. No list is proven to make money after costs: these are stocks to watch.");
});

test("the service asks each list once in five seconds, and one that fails does not silence the others", () => {
  let now = 1e12;
  let asked = 0;
  /**
   * @type {any}
   */
  const errors = [];
  const src = (/** @type {string} */ id, /** @type {string[][]} */ rows) => ({ asList: (/** @type {string} */ session) => (asked++, session === "2026-12-30" ? list(id, id, rows) : null) });
  const s = new OneList({
    sources: [
      /** @type {any} */ (src("a", [["AAA", "long"]])),
      src("b", [
        ["AAA", "short"],
        ["BBB", "long"],
      ]),
      {
        asList: () => {
          throw new Error("gone");
        },
      },
      {},
    ],
    session: () => "2026-12-30",
    now: () => now,
    log: /** @type {any} */ ({ error: (/** @type {any} */ m) => errors.push(m) }),
  });
  assert.deepEqual(
    s.mark([{ symbol: "AAA" }, { symbol: "BBB" }]).rows.map((x) => x.rank),
    [1, null]
  );
  s.read();
  assert.equal(asked, 2);
  assert.deepEqual(errors, ["[onelist] gone"]);
  assert.equal(s.mark([{ symbol: "AAA" }], "2026-12-29").one.of, 0, "another session has no list: the row stays");
  now += 6000;
  s.read();
  assert.equal(asked, 6);
  assert.deepEqual(markWith(null, [{ symbol: "AAA", rank: 1 }], ""), { rows: [{ symbol: "AAA", rank: 1 }], one: null });
});

test("the three services together: one status for a stock in every view, the records after costs, and the stored lists left as they were", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-one-")));
  const now = () => Date.parse("2026-12-30T10:00:00+05:30");
  const log = { log() {}, error: (/** @type {string | Error | undefined} */ m) => assert.fail(m) };
  const rest = { data: {}, plan: {}, reasons: [], against: [], tags: [] };
  docs.write("daypicks/latest.json", {
    at: "2026-12-30T04:20:00Z",
    date: "2026-12-30",
    market: null,
    watch: [],
    list: [
      { symbol: "AAA", side: "long", rank: 1, score: 80, ...rest },
      { symbol: "BBB", side: "long", rank: 2, score: 70, ...rest },
    ],
  });
  docs.write("picks/latest.json", {
    id: "x",
    at: "2026-12-30T04:20:00Z",
    clock: "09:50",
    phase: "live",
    session: "2026-12-30",
    stats: {},
    list: [
      { symbol: "AAA", side: "short", rank: 1, score: 90, ...rest },
      { symbol: "BBB", side: "long", rank: 2, score: 60, ...rest },
    ],
  });
  const row = (/** @type {string} */ symbol, /** @type {string} */ side, /** @type {number} */ movePct) => ({ symbol, side, rank: 1, movePct, hit: movePct > 0, tags: [] });
  docs.write("picks/record.json", { lists: [{ session: "2026-12-28", result: { n: 2, hits: 1, edgePct: 0, rows: [row("AAA", "long", 0.05), row("BBB", "short", 1)] } }] });
  docs.putItems("morning_ten", [
    {
      id: "2026-12-30",
      session: "2026-12-30",
      stage: "final",
      universe: {},
      proven: {},
      picks: [
        { rank: 1, symbol: "BBB", lean: "up" },
        { rank: 2, symbol: "CCC", lean: null },
      ],
    },
  ]);
  const day = new DayPicks({ market: /** @type {any} */ ({ mode: () => "kite" }), docs, universe: () => [], now, log: /** @type {any} */ (log) });
  const top = new TopPicks({ market: /** @type {any} */ ({ mode: () => "kite" }), docs, now, log: /** @type {any} */ (log) });
  const ten = new MorningTen(/** @type {any} */ ({ docs, market: { mode: () => "kite" }, universe: () => [], now, log: log }));
  assert.deepEqual(
    day.view().snap.list.map((/** @type {any} */ x) => [x.symbol, x.rank]),
    [
      ["AAA", 1],
      ["BBB", 2],
    ],
    "alone, as before"
  );
  const one = new OneList({ sources: [/** @type {any} */ (day), ten, top], session: () => ten.target(), now, log: /** @type {any} */ (log) });
  for (const s of [day, ten, top]) s.oneList = one;
  for (const v of [day.view(), top.view()]) {
    assert.deepEqual(
      v.snap.list.map((/** @type {any} */ x) => [x.symbol, x.rank, x.agree.status]),
      [
        ["BBB", 1, "agree"],
        ["AAA", null, "disagree"],
      ]
    );
    assert.deepEqual(surely(v.oneList).split, ["AAA"]);
    assert.equal(/** @type {{ stocks?: unknown }} */ (surely(v.oneList)).stocks, undefined, "the whole map does not travel with every answer");
  }
  assert.match(day.brief().picks[0].allLists, /^LONG on 3 of 3 lists; watch only/);
  assert.match(surely(/** @type {{ list: { allLists?: string }[] }} */ (/** @type {unknown} */ (top.brief())).list[1].allLists), /^Lists disagree: leave it \(Stocks of the Day long, Top 10 short\)/);
  const v = ten.view();
  assert.deepEqual(
    v.list.picks.map((/** @type {any} */ x) => [x.symbol, x.rank, x.agree.status]),
    [
      ["BBB", 1, "agree"],
      ["CCC", 2, "flat"],
    ]
  );
  const said = surely(v.oneList).lists.find((/** @type {any} */ l) => l.id === "top");
  assert.equal(surely(said).record.all.winPct, 50, "0.05% from open to close does not cover the round trip's costs");
  assert.equal(surely(said).proof, "not proven");
  assert.equal(docs.read("daypicks/latest.json").list[0].rank, 1, "what was stored is not touched");
  assert.equal(docs.read("picks/latest.json").list[0].agree, undefined);
});
