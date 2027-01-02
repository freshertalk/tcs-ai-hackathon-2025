"use strict";
// The calendar that fills itself (daycal/): what each source says, when it is read, what a failed or moved entry does, and what a page is given.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const S = require("../daycal/sources");
const { scheduled, inIndia } = require("../daycal/schedule");
const { DayCalendar } = require("../daycal/service");
const { FileDocs } = require("../docs");

const quiet = { log() {}, error() {}, warn() {} };
const ms = (/** @type {string} */ day, /** @type {string} */ hm) => Date.parse(`${day}T${hm}:00+05:30`);
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "daycal-"));
const EVENTS = [
  { symbol: "TCS", company: "Tata Consultancy Services Limited", purpose: "Financial Results/Dividend", bm_desc: "To consider results for the quarter", date: "11-Jan-2027" },
  { symbol: "AAA", company: "Aaa Limited", purpose: "Fund Raising", bm_desc: "", date: "11-Jan-2027" },
  { symbol: "BBB", company: "Bbb Limited", purpose: "Financial Results", date: "14-Jan-2027" },
];
const ACTIONS = [
  { symbol: "CCC", series: "EQ", comp: "Ccc Limited", subject: "Interim Dividend - Rs 5 Per Share", exDate: "08-Jan-2027" },
  { symbol: "CCC", series: "EQ", comp: "Ccc Limited", subject: "Bonus 1:1", exDate: "08-Jan-2027" },
  { symbol: "GS2030", series: "GS", comp: "A bond", subject: "Interest Payment", exDate: "08-Jan-2027" },
  { symbol: "DDD", series: "EQ", comp: "Ddd Limited", subject: "Annual General Meeting", exDate: "08-Jan-2027" },
];
const IPOS = [{ symbol: "NEWCO", companyName: "New Co Limited", series: "EQ", issueStartDate: "06-Jan-2027", issueEndDate: "08-Jan-2027", issuePrice: "Rs.100 to Rs.105" }];
const WEEK = [
  { title: "CPI m/m", country: "USD", date: "2027-01-13T08:30:00-05:00", impact: "High", forecast: "0.3%", previous: "0.2%" },
  { title: "Core CPI m/m", country: "USD", date: "2027-01-13T08:30:00-05:00", impact: "High", forecast: "0.2%", previous: "0.2%" },
  { title: "Federal Funds Rate", country: "USD", date: "2027-01-27T14:00:00-05:00", impact: "High", forecast: "3.50%", previous: "3.50%" },
  { title: "French Flash CPI", country: "EUR", date: "2027-01-13T02:45:00-05:00", impact: "Low" },
  { title: "Bank Holiday", country: "USD", date: "2027-01-18T03:00:00-05:00", impact: "Holiday" },
];

test("times abroad are given in India's hour, in summer and in winter", () => {
  assert.deepEqual(inIndia("2027-01-13", "08:30", "America/New_York"), { date: "2027-01-13", at: "19:00" });
  assert.deepEqual(inIndia("2027-07-14", "08:30", "America/New_York"), { date: "2027-07-14", at: "18:00" });
  assert.deepEqual(inIndia("2027-06-10", "14:15", "Europe/Berlin"), { date: "2027-06-10", at: "17:45" });
});

test("the year's known releases: published dates as they are, the later months by the office's rule and marked so, one of a kind a month", () => {
  const l = scheduled({ year: 2027 });
  const on = (/** @type {string} */ d) => l.filter((x) => x.d === d).map((x) => x.c);
  assert.ok(on("2027-01-07").includes("in-gdp") && on("2027-01-13").includes("us-cpi"));
  assert.equal(l.find((x) => x.d === "2027-01-12" && x.c === "in-cpi")?.rule, undefined);
  assert.equal(l.find((x) => x.d === "2027-08-12" && x.c === "in-cpi")?.rule, true);
  assert.deepEqual(l.filter((x) => x.c === "in-wpi" && x.d.startsWith("2027-02")).map((x) => x.d), ["2027-02-15"], "the 14th is a Sunday: the next working day");
  for (const c of ["in-cpi", "in-wpi", "in-iip", "us-cpi", "us-jobs"]) for (let m = 1; m <= 12; m += 1) assert.equal(l.filter((x) => x.c === c && Number(x.d.slice(5, 7)) === m).length, 1, `${c} in month ${m}`);
  assert.deepEqual(scheduled({ year: 2026 }), []);
  assert.ok(scheduled({ year: 2028 }).every((x) => x.rule), "nothing published yet: rules only");
});

test("each source is understood, and an answer in another form is an error, never an empty day", () => {
  const e = S.meetings(EVENTS);
  assert.deepEqual(e.map((x) => [x.d, x.k, x.s, x.w]), [["2027-01-11", "results", "TCS", 2], ["2027-01-11", "board", "AAA", 1], ["2027-01-14", "results", "BBB", 2]]);
  assert.deepEqual(S.actions({ data: ACTIONS }).map((x) => [x.s, x.t, x.w]), [["CCC", "Interim Dividend - Rs 5 Per Share", 1], ["CCC", "Bonus 1:1", 2]], "no bond, no general meeting");
  assert.deepEqual(S.issues(IPOS).map((x) => [x.d, x.t]), [["2027-01-06", "IPO opens: New Co Limited"], ["2027-01-08", "IPO closes: New Co Limited"]]);
  const w = S.week(WEEK);
  assert.equal(w.length, 2, "one line for the two readings of inflation, one for the Fed; nothing of low weight");
  assert.deepEqual([w[0].d, w[0].at, w[0].c, w[0].t, w[0].w], ["2027-01-13", "19:00", "us-cpi", "US inflation (CPI)", 3]);
  assert.match(String(w[0].n), /CPI m\/m: expected 0\.3%, last 0\.2%; Core CPI m\/m/);
  assert.deepEqual([w[1].d, w[1].at, w[1].night], ["2027-01-27", "00:30", true], "after midnight: on the evening a trader counts it to");
  const f = S.economy([{ date: "2027-01-12 10:30:00", country: "IN", event: "Inflation Rate YoY (Dec)", impact: "High", estimate: 1.5, previous: 1.2, actual: 1.4, unit: "%" }]);
  assert.deepEqual([f[0].k, f[0].c, f[0].at, f[0].n], ["india", "in-cpi", "16:00", "Inflation Rate YoY (Dec): came 1.4%, expected 1.5%, last 1.2%"]);
  assert.deepEqual(S.usResults([{ symbol: "INFY", date: "2027-01-13" }, { symbol: "ZZZZ", date: "2027-01-13" }]).map((x) => x.t), ["Results in the US: Infosys (ADR)"]);
  for (const bad of [{}, "x", null]) assert.throws(() => S.meetings(bad), /another form/);
  assert.throws(() => S.meetings([{ a: 1 }, { a: 2 }, { a: 3 }]), /none of its rows/);
  assert.deepEqual(S.meetings([]), []);
});

/** A calendar on made-up sources; `net` answers by a word in the address, and may be changed between runs. */
function make(/** @type {any} */ over = {}) {
  const t = { now: ms("2027-01-05", "20:31") };
  const net = /** @type {Record<string, any>} */ ({ "event-calendar": EVENTS, corporateActions: ACTIONS, "upcoming-issues": IPOS, ff_calendar: WEEK, ...over.net });
  const seen = /** @type {string[]} */ ([]);
  const fetchImpl = async (/** @type {string} */ url) => {
    seen.push(url);
    const v = net[/** @type {string} */ (Object.keys(net).find((k) => url.includes(k)))];
    if (typeof v === "number") return { ok: false, status: v, text: async () => "" };
    return { ok: true, status: 200, text: async () => (typeof v === "string" ? v : JSON.stringify(v)) };
  };
  const where = over.dir || dir();
  const cal = new DayCalendar({ docs: new FileDocs(where), fetchImpl, list: (id) => (id === "nifty50" ? ["TCS"] : ["TCS", "BBB"]), now: () => t.now, log: quiet, ...over.deps });
  return { cal, t, net, seen, dir: where };
}

test("it is due at 8:30 AM and 8:30 PM every day, makes up a missed reading once, and asks again only the source that failed", async () => {
  const { cal, t, net, seen } = make({ net: { corporateActions: 503 } });
  assert.equal(cal.slot(ms("2027-01-05", "08:29")), "2027-01-04 20:30");
  assert.equal(cal.slot(ms("2027-01-05", "08:30")), "2027-01-05 08:30");
  assert.equal(cal.next(ms("2027-01-05", "08:30")), "2027-01-05 20:30");
  assert.equal(cal.next(ms("2027-01-05", "20:30")), "2027-01-06 08:30");
  t.now = ms("2027-01-09", "23:10"); // a Saturday, long after the hour
  assert.match(cal.due(), /2027-01-09 20:30/);
  await cal.fill();
  assert.equal(cal.due(), "", "ten minutes are left before the next try");
  const first = seen.length;
  net.corporateActions = ACTIONS;
  t.now += 11 * 60000;
  assert.match(cal.due(), /to ask again/);
  await cal.fill();
  assert.deepEqual(seen.slice(first).map((u) => /corporateActions/.test(u)), [true], "only the one that failed");
  t.now = ms("2027-01-10", "08:30");
  assert.match(cal.due(), /2027-01-10 08:30/);
  net["event-calendar"] = 403;
  for (let i = 0; i < 3; i += 1) {
    await cal.fill();
    t.now += 11 * 60000;
  }
  assert.equal(cal.due(), "", "three tries, then the next hour");
  assert.match(String(cal.status().sources.find((x) => x.id === "nse-events")?.error), /403/);
});

test("a meeting that moved leaves its old date; a failed, half or unreadable answer takes nothing out; a day that is over is only added to", async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ symbol: `M${i}`, company: "M", purpose: "Financial Results", date: "12-Jan-2027" }));
  const { cal, t, net, dir: where } = make({ net: { "event-calendar": [...EVENTS, ...many] } });
  const names = (/** @type {string} */ d) => cal.entries(d).filter((e) => e.k === "results").map((e) => e.s);
  await cal.fill();
  assert.deepEqual([names("2027-01-11"), names("2027-01-12").length, names("2027-01-14")], [["TCS"], 30, ["BBB"]]);
  const next = async (/** @type {any} */ v) => {
    net["event-calendar"] = v;
    t.now += 12 * 3600000;
    await cal.fill();
  };
  await next([...EVENTS.map((e) => (e.symbol === "TCS" ? { ...e, date: "13-Jan-2027" } : e)), ...many]);
  assert.deepEqual([names("2027-01-11"), names("2027-01-13")], [[], ["TCS"]], "moved");
  for (const v of [503, "<html>blocked</html>", { x: 1 }, many.slice(0, 5)]) {
    await next(v);
    assert.deepEqual([names("2027-01-12").length, names("2027-01-13")], [30, ["TCS"]], `kept after ${JSON.stringify(v).slice(0, 20)}`);
  }
  t.now = ms("2027-01-13", "08:31");
  net["event-calendar"] = many.map((e) => ({ ...e, date: "20-Jan-2027" }));
  await cal.fill();
  assert.equal(names("2027-01-12").length, 30, "yesterday stays as it was");
  const again = make({ dir: where }).cal;
  assert.equal(again.entries("2027-01-12").filter((e) => e.k === "results").length, 30, "kept on disk");
});

test("the page: each thing once, the reader's own stocks first, the live figures beside the published date, and nothing of theirs is stored", async () => {
  const { cal, dir: where } = make();
  await cal.fill();
  const y = cal.year(2027, new Set(["AAA", "BBB"]));
  assert.deepEqual(y["2027-01-11"].lines.map((l) => l.t), ["Results: TCS"]);
  assert.deepEqual(y["2027-01-08"].lines.map((l) => l.t), ["US jobs report", "Ex-date: CCC", "IPO closes: New Co Limited"]);
  assert.equal(y["2027-01-14"].lines.find((l) => l.k === "results")?.mine, true);
  const d = cal.day("2027-01-13", new Set());
  const us = d.groups.find((g) => g.id === "us");
  assert.equal(us?.total, 1, "the schedule's line and the live one are the same release");
  assert.match(String(us?.rows[0].n), /expected 0\.3%/);
  assert.match(String(cal.day("2027-01-08").groups.find((g) => g.id === "exdate")?.rows[0].t), /Dividend.* · Bonus 1:1/);
  assert.match(String(d.status.next), /^2027-01-06T08:30:00\+05:30$/);
  const kept = fs.readdirSync(path.join(where, "market", "daycal")).map((f) => fs.readFileSync(path.join(where, "market", "daycal", f), "utf8")).join("");
  assert.ok(kept.length && !/mine/.test(kept));
});

test("the day's own facts: large deals net of day trading, the headlines that mattered, indices, flows, the ban list", async () => {
  const deal = (/** @type {any} */ x) => ({ kind: "bulk", sym: "EEE", company: "Eee", title: "", text: "By Big Fund", link: "", day: "2027-01-05", ...x });
  const head = (/** @type {any} */ x) => ({ id: x.title, type: "rss", at: "2027-01-05T05:00:00.000Z", sourceLabel: "Paper", link: "https://example.com/a", cats: ["results"], also: [], ...x, reading: { impact: "low", relevant: true, symbols: [], ...x.reading } });
  const bar = (/** @type {string} */ t, /** @type {number} */ c) => ({ t, o: c, h: c + 1, l: c - 1, c });
  const { cal, t } = make({
    deps: {
      filings: () => ({ ahead: () => [{ kind: "action", sym: "FFF", company: "Fff", title: "Dividend", text: "", link: "https://nsearchives.nseindia.com/x", day: "2027-01-07" }], recent: () => [deal({ value: 60e7, side: "buy" }), deal({ value: 59e7, side: "sell", text: "By Fast Desk" }), deal({ value: 58e7, side: "buy", text: "By Fast Desk" }), deal({ value: 3e7, side: "buy", sym: "TINY" })] }),
      news: { feed: (/** @type {any} */ q) => ({ items: [head({ title: "India firm wins", also: [1, 2, 3], reading: { symbols: ["TCS"], impact: "high" } }), head({ title: "Wall Street falls", cats: ["global"], also: [1] }), head({ title: "Recipe of the day", cats: ["market"], reading: { relevant: false } })].filter((x) => x.at >= q.from && x.at <= q.to) }) },
      market: { daily: async (/** @type {string} */ s) => ({ candles: s === "NIFTY 50" ? [bar("2027-01-04", 100), bar("2027-01-05", 101)] : [] }), context: async () => ({ items: [{ id: "gift", last: 101, changePct: 0.4 }, { id: "nifty", last: 1, changePct: 1 }] }) },
      connected: () => true,
      setup: { view: () => ({ ban: { date: "2027-01-05", symbols: ["GGG"] }, flows: { date: "05-Jan-2027", fii: { net: -1200.5 }, dii: { net: 900 } } }) },
      holidays: { snapshot: () => ({ nasdaq: { years: { 2027: { entries: [{ date: "2027-01-18", name: "Martin Luther King Day", kind: "closed" }] } } } }) },
    },
  });
  await cal.fill();
  const d = cal.day("2027-01-05");
  const of = (/** @type {string} */ id) => d.groups.find((g) => g.id === id)?.rows.map((r) => [r.s, r.t]);
  assert.deepEqual(of("deal"), [["EEE", "Bought for ₹60 crore"]]);
  assert.deepEqual([of("news"), of("wnews")], [[["TCS", "India firm wins"]], [[undefined, "Wall Street falls"]]]);
  assert.deepEqual([d.figures?.nifty, d.figures?.flows, d.figures?.ban, d.figures?.after], [[101, 1, 2], [-1200.5, 900], ["GGG"], [["gift", 101, 0.4]]]);
  assert.equal(cal.year(2027)["2027-01-05"].nifty, 1);
  assert.match(String(cal.day("2027-01-18").groups[0].rows[0].t), /US market closed/);
  assert.equal(cal.day("2027-01-07").groups.find((g) => g.id === "exdate")?.rows[0].s, "FFF");
  t.now = ms("2027-01-06", "08:31");
  await cal.fill();
  assert.deepEqual(cal.day("2027-01-06").figures?.before, [["gift", 101, 0.4]], "the morning's readings stand apart from the evening's");
});

test("without Zerodha in the morning its figures wait for the sign-in, and are read then, however late", async () => {
  let on = false;
  const daily = async () => ({ candles: [{ t: "2027-01-04", o: 1, h: 1, l: 1, c: 100 }, { t: "2027-01-05", o: 1, h: 1, l: 1, c: 102 }] });
  const { cal, t } = make({ deps: { connected: () => on, market: { daily, context: async () => ({ items: [{ id: "gift", last: 101, changePct: 0.4 }] }) } } });
  t.now = ms("2027-01-06", "08:30");
  await cal.fill();
  assert.equal(cal.status().sources.find((x) => x.id === "figures")?.error, "Zerodha is not connected");
  t.now = ms("2027-01-06", "10:00");
  assert.equal(cal.due(), "");
  on = true;
  assert.equal(cal.due(), "Zerodha is connected now");
  await cal.fill();
  assert.equal(cal.due(), "");
  assert.equal(cal.year(2027)["2027-01-05"].nifty, 2);
  assert.equal(cal.day("2027-01-06").figures?.before, undefined, "at ten, a reading is no longer one from before the open");
});

test("a list the owner's FMP plan refuses is the plan's matter: asked again after a week, and not counted as a failure", async () => {
  let asked = 0;
  const { cal, t } = make({ deps: { global: { configured: () => true, history: async () => null, extra: async () => { asked += 1; throw new Error("FMP refused: Exclusive Endpoint: not available under your current subscription"); } } } });
  await cal.fill();
  assert.equal(asked, 2);
  assert.equal(cal.status().sources.find((x) => x.id === "fmp-economy")?.refused, true);
  t.now += 12 * 3600000;
  await cal.fill();
  assert.equal(asked, 2);
  t.now += 7 * 86400000;
  await cal.fill();
  assert.equal(asked, 4);
});

test("the routes: nothing without signing in; the year carries the days, one day carries its groups, and a press starts a reading", async () => {
  const { bootDay } = require("../perf/day");
  const day = await bootDay({ extra: { dayCalendarFetch: async (/** @type {string} */ url) => ({ ok: true, status: 200, text: async () => JSON.stringify(url.includes("event-calendar") ? [{ symbol: "TCS", company: "Tcs", purpose: "Financial Results", date: "10-Dec-2026" }] : []) }) } });
  try {
    const at = `http://127.0.0.1:${day.port}/api/admin/calendar/`;
    for (const u of ["year", "year?day=2026-12-10"]) assert.equal((await fetch(at + u)).status, 401);
    const head = { cookie: day.admin, "x-requested-with": "vpt" };
    assert.equal((await fetch(`${at}fill`, { method: "POST", headers: { "x-requested-with": "vpt" } })).status, 401);
    const started = await fetch(`${at}fill`, { method: "POST", headers: head });
    assert.equal(started.status, 200);
    let y = /** @type {any} */ (null);
    for (let i = 0; i < 60; i += 1) {
      y = await (await fetch(`${at}year?year=2026`, { headers: head })).json();
      if (y.filled.at && !y.filled.running) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(y.days["2026-12-10"].more.lines.some((/** @type {any} */ l) => /^Results: TCS/.test(l.t)));
    assert.ok(y.days["2026-12-10"].trading, "what the calendar said before is still there");
    const d = /** @type {any} */ (await (await fetch(`${at}year?day=2026-12-10`, { headers: head })).json());
    assert.equal(d.groups.find((/** @type {any} */ g) => g.id === "results").rows[0].s, "TCS");
  } finally {
    await day.close();
  }
});
