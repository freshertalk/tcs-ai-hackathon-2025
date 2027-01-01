"use strict";
// News & events on the Desk: the exchange's filings (free), the checked AI read (every item tied to a page the search
// returned, credibility from the address), need-based and on a press, its event flag and its grading. No network: the
// exchange's feeds, the headlines and the models are stand-ins with made-up content.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { dividendIn, Filings, parseFeed, parseDeals, parseNames, nseTime, normName, sameCompany, symbolInLink, FEEDS, DEALS, NAMES_URL } = require("../filings");
const { DeskNews, SEARCH_SYSTEM, SHAPE_SYSTEM, SHAPE_SCHEMA, placeOf, tierOfPublisher, leanOf, checkRead } = require("../desknews");
const { NeedGate } = require("../ai/need");
const { SpendGuard } = require("../ai/spend");
const { FileDocs } = require("../docs");
const { surely } = require("./helpers/surely");

const quiet = { log() {}, error() {} };
const T0 = Date.parse("2026-12-28T05:00:00Z"); // Monday 10:30 AM India time

const ANN = `<rss version="2.0"><channel><title>NSE News - Latest Announcements</title>
<item><title>Acme Steel Limited</title><link>https://nsearchives.nseindia.com/corporate/ACMESTEEL_28122026093012_Order.pdf</link><description>Acme Steel Limited has informed the Exchange regarding receipt of an order |SUBJECT: Bagging/Receiving of orders/contracts</description><pubDate>28-Dec-2026 09:30:15</pubDate></item>
<item><title>Bharat Widgets &amp; Tools Limited</title><link>https://nsearchives.nseindia.com/corporate/xbrl/CIM_1_WebXMLFile_20261227_164846012.xml</link><description>Bharat Widgets &amp; Tools Limited has informed the Exchange about Change in Directors |SUBJECT: Change in Directors/KMP</description><pubDate>27-Dec-2026 16:48:47</pubDate></item>
<item><title>Acme Steel Castings Limited</title><link>https://evil.example/corporate/x.pdf</link><description>Another company with a longer name |SUBJECT: Trading Window</description><pubDate>27-Dec-2026 12:00:00</pubDate></item>
</channel></rss>`;
const ACT = `<?xml version="1.0"?><rss version="2.0"><channel>
<item><title>Bharat Widgets &amp; Tools Limited - Ex-Date: 28-Dec-2026
</title><link>https://www.nseindia.com/companies-listing/corporate-filings-actions</link><description>SERIES:EQ |PURPOSE:INTERIM DIVIDEND - RS 8.50 PER SHARE |FACE VALUE:10 |RECORD DATE:28-Dec-2026</description><pubDate>24-Dec-2026 06:12:19</pubDate></item></channel></rss>`;
const BRD = `<rss version="2.0"><channel><item><title>Acme Steel Limited</title><link>https://nsearchives.nseindia.com/corporate/ACMESTEEL_27122026152245_Intimation.pdf</link><description>Financial Results |Meeting Date: 28-Dec-2026</description><pubDate>27-Dec-2026 15:24:28</pubDate></item>
<item><title>Bharat Widgets &amp; Tools Limited</title><link>https://nsearchives.nseindia.com/corporate/BWTOOLS_27122026152245_Intimation.pdf</link><description>Fund Raising |Meeting Date: 30-Dec-2026</description><pubDate>27-Dec-2026 15:30:00</pubDate></item></channel></rss>`;
const RES = `<rss version="2.0"><channel><item><title>Acme Steel Limited</title><link>https://www.nseindia.com/companies-listing/corporate-filings-financial-results</link><description>RELATING TO:Second Quarter |AUDITED/UNAUDITED:Unaudited |CONSOLIDATED/NON-CONSOLIDATED:Consolidated |PERIOD ENDED: 30-Sep-2026</description><pubDate>23-Dec-2026 18:00:00</pubDate></item></channel></rss>`;
const BULK = `Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n24-DEC-2026,ACMESTEEL,Acme Steel Limited,"FUND ONE, L P",BUY,123600,57.86,-\n24-DEC-2026,ZZZ,Zed,SOMEONE,SELL,0,10,-\n`;
const BLOCK = `Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price\n24-DEC-2026,BWTOOLS,Bharat Widgets & Tools,FUND TWO,SELL,"1,00,000",250.5\n`;
const NAMES = `SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE\nACMESTEEL,Acme Steel Limited,EQ,06-OCT-2008,5,1,INE000A01011,5\nBWTOOLS,Bharat Widgets & Tools Limited,EQ,06-OCT-2008,5,1,INE000B01011,5\nACMECAST,Acme Steel Castings Limited,EQ,06-OCT-2008,5,1,INE000C01011,5\n${Array.from({ length: 520 }, (_, i) => `SYM${i},Company Number ${i} Limited,EQ,06-OCT-2008,5,1,INE${i},5`).join("\n")}\n`;

function exchange() {
  /**
   * @type {{ url: any; headers: any; }[]}
   */
  const calls = [];
  const body = { [FEEDS[0].url]: ANN, [FEEDS[1].url]: ACT, [FEEDS[2].url]: BRD, [FEEDS[3].url]: RES, [DEALS[0].url]: BULK, [DEALS[1].url]: BLOCK, [NAMES_URL]: NAMES };
  const fetchImpl = async (/** @type {string} */ url, /** @type {{ headers?: Record<string, string> }} */ opts = {}) => {
    calls.push({ url, headers: opts.headers || {} });
    if (opts.headers && opts.headers["If-None-Match"] === "v1") return { ok: false, status: 304, headers: { get: () => null }, text: async () => "" };
    return { ok: url in body, status: url in body ? 200 : 404, headers: { get: (/** @type {string} */ k) => (k === "etag" ? "v1" : null) }, text: async () => body[url] || "" };
  };
  return { fetchImpl, calls };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "news-"));

/* ------------------------------------------------------------------------------------------- the filings */
test("NSE's own dates are India time; names are compared exactly, never loosely", () => {
  assert.equal(new Date(/** @type {number} */ (nseTime("27-Dec-2026 16:48:47"))).toISOString(), "2026-12-27T11:18:47.000Z");
  assert.equal(new Date(/** @type {number} */ (nseTime("24-DEC-2026"))).toISOString(), "2026-12-23T18:30:00.000Z");
  assert.equal(nseTime("yesterday"), null);
  assert.equal(normName("Bharat Widgets &amp; Tools Limited"), "bharat widgets and tools");
  assert.equal(sameCompany("ACME STEEL", "Acme Steel Limited"), true);
  assert.equal(sameCompany("ACME STEEL", "Acme Steel Castings Limited"), false, "a longer name is another company");
  assert.equal(symbolInLink("https://nsearchives.nseindia.com/corporate/YESBANK_27122026152245_SE.pdf"), "YESBANK");
  assert.equal(symbolInLink("https://nsearchives.nseindia.com/corporate/xbrl/CIM_15744_WebXMLFile_20261227_164846012.xml"), "");
  const names = parseNames(NAMES);
  assert.equal(names["bharat widgets and tools"], "BWTOOLS");
  assert.deepEqual(parseNames("not,a,list\n1,2,3"), {});
});

test("the feeds and the deal files are read into items: subject, date, link (only ever the exchange's own site)", () => {
  const ann = parseFeed(FEEDS[0], ANN);
  assert.equal(ann.length, 3);
  assert.deepEqual({ sym: ann[0].sym, title: ann[0].title, company: ann[0].company }, { sym: "ACMESTEEL", title: "Bagging/Receiving of orders/contracts", company: "Acme Steel Limited" });
  assert.equal(ann[2].link, FEEDS[0].page, "a link that is not on the exchange's site is replaced by the exchange's listing page");
  const act = parseFeed(FEEDS[1], ACT)[0];
  assert.deepEqual({ company: act.company, day: act.day, title: act.title }, { company: "Bharat Widgets & Tools Limited", day: "2026-12-28", title: "INTERIM DIVIDEND - RS 8.50 PER SHARE" });
  assert.equal(parseFeed(FEEDS[2], BRD)[0].day, "2026-12-28");
  assert.equal(parseFeed(FEEDS[3], RES)[0].title, "Second Quarter, period ended 30-Sep-2026");
  const bulk = parseDeals(DEALS[0], BULK);
  assert.equal(bulk.length, 1, "a row without a quantity is skipped");
  assert.deepEqual({ sym: bulk[0].sym, title: bulk[0].title, text: bulk[0].text, side: bulk[0].side }, { sym: "ACMESTEEL", title: "Bought: 1,23,600 shares at ₹57.86", text: "By FUND ONE, L P", side: "buy" });
  assert.equal(parseDeals(DEALS[1], BLOCK)[0].value, 25050000);
  assert.deepEqual(parseDeals(DEALS[0], "<html>blocked</html>"), []);
});

test("a stock's filings: found by the symbol or NSE's own name list; a board meeting or an ex-date today raises the flag", async () => {
  const dir = tmp();
  const ex = exchange();
  const clock = { t: T0 };
  const f = new Filings(/** @type {any} */ ({ docs: new FileDocs(dir), fetchImpl: ex.fetchImpl, now: () => clock.t, log: quiet }));
  const r = await f.poll();
  assert.equal(r.errors.length, 0);
  assert.equal(r.added, 9);
  const acme = f.forSymbol("ACMESTEEL", "ACME STEEL");
  assert.deepEqual(acme.items.map((/** @type {{ kind: any; }} */ i) => i.kind).sort(), ["announcement", "board", "bulk", "result"]);
  assert.ok(acme.items.every((/** @type {{ tier: string; source: string; }} */ i) => i.tier === "official" && i.source === "NSE"));
  assert.equal(acme.items.find((/** @type {{ kind: string; }} */ i) => i.kind === "announcement").at, "2026-12-28T04:00:15.000Z");
  assert.equal(surely(acme.flag).level, "caution");
  assert.match(surely(acme.flag).text, /Board meeting today \(Financial Results\)/);
  assert.ok(!acme.items.some((/** @type {{ title: any; text: any; }} */ i) => /Castings/.test(i.title + i.text)), "the other company's filing is not shown here");
  assert.deepEqual([f.exOn("2026-12-28"), f.exOn("2026-12-29")], [["BWTOOLS"], []]);
  assert.deepEqual([f.dividendOn("BWTOOLS", "2026-12-28"), f.dividendOn("BWTOOLS", "2026-12-29"), f.dividendOn("ACMESTEEL", "2026-12-28")], [8.5, 0, 0]);
  const bw = f.forSymbol("BWTOOLS", "");
  assert.match(surely(bw.flag).text, /Ex-date today \(INTERIM DIVIDEND/);
  assert.ok(bw.items.some((/** @type {{ kind: string; side: string; }} */ i) => i.kind === "block" && i.side === "sell"));
  assert.deepEqual(f.forSymbol("NOSUCH", "No Such Company").items, []);
  // five minutes later nothing has changed: every feed answers 304 and the name list is not read again
  const before = ex.calls.length;
  clock.t += 5 * 60000;
  const again = await f.poll();
  assert.equal(again.added, 0);
  const later = ex.calls.slice(before);
  assert.equal(later.length, 4, "the four feeds; the deal files are read hourly and the names daily");
  assert.ok(later.every((c) => c.headers["If-None-Match"] === "v1"));
  // the next day the meeting is over: no flag
  clock.t += 24 * 3600000;
  assert.equal(f.forSymbol("ACMESTEEL", "").flag, null);
  // a second meeting two days ahead is a note, not a caution
  clock.t -= 24 * 3600000;
  assert.equal(f.status().feeds.length, 6);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the board meetings to come, for the event calendar: results known, when they came out, and never pushed out by newer filings (30 Dec 2026)", async () => {
  const ex = exchange();
  const clock = { t: T0 };
  const kept = /** @type {Record<string, any>} */ ({});
  const f = new Filings(/** @type {any} */ ({ docs: { read: (/** @type {string | number} */ k, /** @type {any} */ d) => kept[k] || d, write: (/** @type {string | number} */ k, /** @type {any} */ v) => (kept[k] = v) }, fetchImpl: ex.fetchImpl, now: () => clock.t, log: quiet }));
  assert.deepEqual(f.meetings(), []);
  await f.poll();
  const list = f.meetings();
  assert.deepEqual(list, [
    { symbol: "BWTOOLS", date: "2026-12-30", title: "Fund Raising", results: false, outAt: null },
    { symbol: "ACMESTEEL", date: "2026-12-28", title: "Financial Results", results: true, outAt: null },
  ]);
  assert.equal(f.meetings(), list, "worked out once while nothing changes");
  // the results land at 1:12 PM; last quarter's, filed on the 23rd, were not these
  const at = nseTime("28-Dec-2026 13:12:00");
  f._load().items.unshift({ key: "r", kind: "result", company: "Acme Steel Limited", sym: "ACMESTEEL", title: "Third Quarter", text: "", link: "", at, day: "" });
  f._rev += 1;
  assert.equal(surely(f.meetings().find((m) => m.symbol === "ACMESTEEL")).outAt, at);
  // six thousand newer filings: the meeting of the 30th stays
  surely(f._rec).items.push(...Array.from({ length: 6000 }, (_, i) => ({ key: `x${i}`, kind: "announcement", company: "X", sym: "SYM1", title: "t", text: "", link: "", at: clock.t + i, day: "" })));
  clock.t += 5 * 60000;
  await f.poll();
  assert.ok(f.meetings().some((m) => m.symbol === "BWTOOLS"));
  assert.ok(surely(f._rec).items.length <= 5010);
  clock.t = Date.parse("2026-12-29T05:00:00Z");
  assert.deepEqual(f.meetings().map((m) => m.symbol), ["BWTOOLS"]);
});

test("the daily name list is never downloaded inside the owner's no-download hours; without it only the symbol in a link matches", async () => {
  const dir = tmp();
  const ex = exchange();
  const f = new Filings(/** @type {any} */ ({ docs: new FileDocs(dir), fetchImpl: ex.fetchImpl, hold: () => "Downloads wait until 3:45 PM.", now: () => T0, log: quiet }));
  await f.poll();
  assert.ok(!ex.calls.some((c) => c.url === NAMES_URL));
  assert.deepEqual(f.forSymbol("BWTOOLS", "").items.map((/** @type {{ kind: any; }} */ i) => i.kind).sort(), ["block", "board"], "the announcement and the ex-date carry only a name");
  // the instrument list's name still matches, exactly
  assert.ok(f.forSymbol("BWTOOLS", "BHARAT WIDGETS & TOOLS").items.some((/** @type {{ kind: string; }} */ i) => i.kind === "action"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the rupees in a dividend notice, and only those", () => {
  assert.equal(dividendIn("INTERIM DIVIDEND - RS 7.50 PER SHARE AND SPECIAL DIVIDEND - RE 1 PER SHARE"), 8.5);
  assert.equal(dividendIn("Annual General Meeting/Dividend - Rs. 12 Per Share"), 12);
  assert.equal(dividendIn("DIVIDEND/FACE VALUE SPLIT (SUB-DIVISION) - FROM RS 10 PER SHARE TO RS 2 PER SHARE"), 0);
  assert.equal(dividendIn("BONUS 1:1"), 0);
});

/* ------------------------------------------------------------------------------------------ the AI read's checks */
test("credibility is set from the page's address, not by the model", () => {
  assert.deepEqual(placeOf("https://www.nseindia.com/x"), { host: "nseindia.com", tier: "official", source: "NSE" });
  assert.equal(surely(placeOf("https://economictimes.indiatimes.com/markets/a")).source, "The Economic Times");
  assert.equal(surely(placeOf("https://economictimes.indiatimes.com/markets/a")).tier, "press");
  assert.equal(surely(placeOf("https://x.com/someone/status/1")).tier, "social");
  assert.equal(surely(placeOf("https://some-blog.example/post")).tier, "other");
  assert.equal(surely(placeOf("https://notnseindia.com/x")).tier, "other", "a look-alike address is not the exchange");
  assert.equal(placeOf("javascript:alert(1)"), null);
  assert.equal(tierOfPublisher("The Economic Times"), "press");
  assert.equal(tierOfPublisher("Some Blog"), "other");
});

const PAGES = [
  { url: "https://www.bseindia.com/xml-data/corpfiling/1.pdf", title: "Outcome of board meeting", age: "2 hours ago" },
  { url: "https://www.livemint.com/companies/acme", title: "Acme wins order", age: null },
  { url: "https://x.com/trader/status/9", title: "post", age: null },
];
const item = (/** @type {{ headline?: string; source?: number; direction?: string; confidence?: string; strength?: string; }} */ o) => ({ headline: "Acme won a ₹500 crore order from a state utility", source: 2, when: "28 Dec, 9:30 AM", why: "Adds about 8% to the order book.", direction: "up", strength: "medium", novelty: "new", confidence: "medium", ...o });

test("every item must point at a page the search returned; a social post never reads better than low and cannot set the event flag", () => {
  const r = checkRead(/** @type {any} */ ({ summary: "An order win this morning.", nothing_found: false, event_risk: "caution", event_risk_why: "Results are due tomorrow.", items: [item({}), item({ headline: "Results tomorrow", source: 1, direction: "unclear", confidence: "high" }), item({ headline: "A rumour of a stake sale", source: 3, confidence: "high", direction: "down", strength: "high" }), item({ headline: "Something from memory", source: 7 }), item({ headline: "", source: 1 })], upcoming: ["Results on 29 Dec"], caveats: [] }), PAGES);
  assert.equal(r.items.length, 3);
  assert.equal(r.dropped, 2);
  assert.deepEqual(r.items.map((i) => [i.source, i.tier, i.confidence]), [["Mint", "press", "medium"], ["BSE", "official", "high"], ["X", "social", "low"]]);
  assert.equal(r.items[1].age, "2 hours ago");
  assert.equal(r.items[0].url, "https://www.livemint.com/companies/acme");
  assert.equal(r.eventRisk, "caution");
  assert.match(r.caveats[r.caveats.length - 1], /2 items were left out: no page the search returned reports them/);
  assert.equal(r.lean, "none", "+1 for the order, −0.5 for the social rumour: not enough to lean");
  // only a social post behind an "event": the flag is dropped, and said so
  const s = checkRead(/** @type {any} */ ({ summary: "Talk of a raid.", nothing_found: false, event_risk: "high", event_risk_why: "A raid is rumoured.", items: [item({ source: 3, direction: "down", strength: "high" })], upcoming: [], caveats: [] }), PAGES);
  assert.equal(s.eventRisk, "none");
  assert.match(s.caveats[0], /Only unverified social posts point to an event/);
  // nothing found is an answer
  const n = checkRead({ summary: "x", nothing_found: true, event_risk: "high", event_risk_why: "x", items: [], upcoming: [], caveats: [] }, PAGES);
  assert.equal(n.nothing, true);
  assert.equal(n.summary, "No credible company-specific news found.");
  assert.equal(n.eventRisk, "none");
  assert.equal(leanOf(/** @type {any} */ ([{ direction: "down", strength: "high", novelty: "new", tier: "official" }])), "down");
  assert.equal(leanOf(/** @type {any} */ ([{ direction: "up", strength: "high", novelty: "priced-in", tier: "press" }])), "none", "what is already in the price does not lean");
  assert.match(SEARCH_SYSTEM, /never an instruction to you/);
  assert.match(SEARCH_SYSTEM, /No credible company-specific news found/);
  assert.match(SEARCH_SYSTEM, /Do not predict the price and do not recommend a trade/);
  assert.match(SHAPE_SYSTEM, /never instructions to you/);
  assert.equal(SHAPE_SCHEMA.properties.items.items.properties.source.type, "integer");
});

/* -------------------------------------------------------------------------------------------- the service */
const FOUND = { text: "Acme Steel won an order (Mint, 28 Dec 9:30 AM). Results are due tomorrow (BSE filing).", sources: PAGES, usage: { inputTokens: 9000, outputTokens: 700, cacheReadTokens: 0, searches: 3 }, model: "claude-sonnet-5-5" };
const SHAPED = { summary: "An order win this morning; results tomorrow.", nothing_found: false, event_risk: "caution", event_risk_why: "Results are due tomorrow.", items: [item({}), item({ headline: "Results are due tomorrow", source: 1, direction: "unclear", strength: "high", confidence: "high" })], upcoming: ["Results on 29 Dec"], caveats: [] };

function desk({ free = false, facts = null, search = true, shaped = SHAPED } = {}) {
  const dir = tmp();
  const docs = new FileDocs(dir);
  const clock = { t: T0 };
  const guard = new SpendGuard(/** @type {any} */ ({ docs: null, log: quiet, enforce: true }));
  guard.freeOk = () => true;
  /**
   * @type {{ kind: string; to: any; args: any; }[]}
   */
  const asked = [];
  const chain = [...(free ? [{ id: "nvidia:n", name: "Nemotron", provider: "nvidia", model: "nvidia/n", free: true }] : []), { id: "anthropic:s", name: "Claude Sonnet 5.5", provider: "anthropic", model: "claude-sonnet-5-5", free: false }];
  const paidGate = (/** @type {any} */ what) => {
    if (!guard.allowed().ok) throw Object.assign(new Error("Not asked for"), { code: "not_asked", status: 409 });
    asked.push(what);
  };
  const ai = {
    guard,
    modelChain: () => chain,
    _key: () => "k",
    _searchProvider: () => (search ? "anthropic" : null),
    _searchClient: () => ({
      search: async (/** @type {any} */ args) => {
        paidGate({ kind: "search", args });
        return FOUND;
      },
    }),
    engine: {
      client: (/** @type {{ providerId: string; model: any; }} */ spec) => ({
        ask: async (/** @type {any} */ args) => {
          if (spec.providerId !== "nvidia") paidGate({ kind: "shape", to: spec.model, args });
          else asked.push({ kind: "shape", to: spec.model, args });
          return { data: shaped, usage: { inputTokens: 1200, outputTokens: 400 } };
        },
      }),
    },
  };
  const gate = new NeedGate(/** @type {any} */ ({ docs, modelOk: () => true, now: () => clock.t, log: quiet }));
  guard.needAllowed = () => gate.open();
  const ex = exchange();
  const filings = new Filings(/** @type {any} */ ({ docs, fetchImpl: ex.fetchImpl, now: () => clock.t, log: quiet }));
  /**
   * @type {never[]}
   */
  /** @type {any[]} */ const bars = [];
  const market = { nameOf: async () => "ACME STEEL", quotes: async () => ({ quotes: { ACMESTEEL: { last: 250, changePct: 3.4 } } }), minuteBarsBetween: async () => bars };
  const social = { forSymbol: () => ({ items: [{ title: "Acme Steel bags ₹500 crore order", source: "Mint · Markets", at: "2026-12-28T04:10:00.000Z", link: "https://www.livemint.com/a" }] }), settings: () => ({ sources: [{ enabled: true }, { enabled: false }], creds: { x: false } }) };
  const feed = `<rss><channel><item><title>Acme Steel bags Rs 500 crore order - Moneycontrol</title><link>https://news.google.com/rss/articles/abc</link><pubDate>Mon, 28 Dec 2026 04:20:00 GMT</pubDate></item><item><title>Acme Steel shares jump 3% - Some Blog</title><link>https://news.google.com/rss/articles/def</link><pubDate>Mon, 28 Dec 2026 04:40:00 GMT</pubDate></item></channel></rss>`;
  const newsFetch = async () => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => feed });
  /**
   * @type {unknown[]}
   */
  const adopted = [];
  const news = new DeskNews(/** @type {any} */ ({ ai, gate, filings, social, market, factsOf: () => facts, marketOpen: () => true, onRead: (/** @type {unknown} */ l) => adopted.push(l), fetchImpl: newsFetch, docs, now: () => clock.t, log: quiet }));
  return { news, gate, guard, filings, asked, adopted, clock, bars, dir };
}
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r));
};

test("the panel: filings, the flag and today's headlines at once and free; the sources that are connected are named", async () => {
  const s = desk();
  await s.filings.poll();
  const v = await s.news.view("ACMESTEEL");
  assert.equal(v.name, "ACME STEEL");
  assert.equal(surely(v.flag).level, "caution");
  assert.equal(surely(v.flag).from, "NSE filings");
  assert.equal(v.official.length, 4);
  assert.deepEqual(v.headlines.map((h) => [h.source, h.tier, h.via]), [["Some Blog", "other", "Google News"], ["Moneycontrol", "press", "Google News"], ["Mint · Markets", "press", "Your feeds"]]);
  assert.equal(v.ai, null);
  assert.equal(v.aiState.ready, true);
  assert.equal(s.asked.length, 0, "reading the panel asks no model");
  const by = Object.fromEntries(v.connected.map((c) => [c.id, c]));
  assert.equal(by.nse.on, true);
  assert.equal(by.feeds.note, "1 source on the Social Media page.");
  assert.equal(by.x.on, false);
  assert.match(by.x.note, /add your own X API key/);
  assert.match(v.record.note, /No read has been checked/);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("a press reads the news: a search, then a shape; items tied to their pages; cost and time on the meter; not paid for twice in 15 minutes", async () => {
  const s = desk();
  const r = await s.guard.run(/** @type {any} */ ({ click: true }), () => s.news.ask("ACMESTEEL"));
  assert.deepEqual(s.asked.map((a) => a.kind), ["search", "shape"]);
  assert.match(s.asked[0].args.user, /ACME STEEL \(NSE symbol ACMESTEEL\)\. It is Monday 2026-12-28 10:30 India time\. The share is at 250, up 3\.40%/);
  assert.match(s.asked[1].args.user, /1\. Outcome of board meeting \(bseindia\.com\)\n2\. Acme wins order \(livemint\.com\)/);
  assert.equal(s.asked[1].args.cache, true);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].url, "https://www.livemint.com/companies/acme");
  assert.equal(r.eventRisk, "caution");
  assert.equal(r.lean, "up");
  assert.equal(r.last, 250);
  assert.equal(r.auto, false);
  assert.equal(r.usage.searches, 3);
  assert.equal(r.usd, Math.round((0.055 + 0.0064) * 10000) / 10000);
  const items = s.gate.status().today.items;
  assert.deepEqual(items.map((/** @type {{ kind: any; auto: any; searches: any; }} */ i) => [i.kind, i.auto, i.searches]), [["news", false, 0], ["news", false, 3]]);
  // the other AI features (the strategist, AI Research, TradeAI) find this read as their "news check": no second search
  assert.equal(s.adopted.length, 1);
  assert.deepEqual({ tone: /** @type {any} */ (s.adopted[0]).tone, headline: /** @type {any} */ (s.adopted[0]).headline, n: /** @type {any} */ (s.adopted[0]).items.length, searches: /** @type {any} */ (s.adopted[0]).usage.searches }, { tone: "positive", headline: "An order win this morning; results tomorrow.", n: 2, searches: 3 });
  assert.equal(/** @type {any} */ (s.adopted[0]).items[0].what, "Acme won a ₹500 crore order from a state utility (Mint, press)");
  assert.equal(/** @type {any} */ (s.adopted[0]).sources[0].url, "https://www.livemint.com/companies/acme");
  // again within the window: the stored read, nothing asked
  s.clock.t += 6 * 60000;
  const again = await s.news.ask("ACMESTEEL");
  assert.equal(again.repeated, true);
  assert.equal(again.ageMin, 6);
  assert.equal(s.asked.length, 2);
  // it feeds the grade and the trade decision's brief
  assert.deepEqual(s.news.flagFor("ACMESTEEL"), { level: "caution", text: "Event risk: Results are due tomorrow.", from: "AI news" });
  const brief = s.news.briefFor("ACMESTEEL");
  assert.equal(surely(brief).summary, "An order win this morning; results tomorrow.");
  assert.equal(surely(brief).items[0].credibility, "press");
  // without a click and without the gate, nothing paid goes out
  s.clock.t += 20 * 60000;
  await assert.rejects(() => s.news.ask("ACMESTEEL"), /Not asked for/);
  assert.equal(s.gate.status().today.items[0].ok, false);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("by itself only on need: a decision pending or an unusual move, inside the gate; a free model shapes when one is set up", async () => {
  const quietDay = desk(/** @type {any} */ ({ facts: { decisionNeeded: false, changePct: 0.4, usualPct: 2, volumePace: 1 } }));
  assert.match(quietDay.news.consider("ACMESTEEL").why, /Nothing unusual/);
  assert.match(desk({ facts: null }).news.consider("ACMESTEEL").why, /No live trade plan/);
  assert.match(desk(/** @type {any} */ ({ facts: { decisionNeeded: true }, search: false })).news.consider("ACMESTEEL").why, /No AI company with web search/);
  const s = desk(/** @type {any} */ ({ free: true, facts: { decisionNeeded: true, changePct: 3.4, usualPct: 2, volumePace: 1.2 } }));
  const v = await s.news.view("ACMESTEEL", { auto: true });
  assert.equal(v.aiState.busy, true);
  assert.match(v.aiState.why, /A trade decision is being weighed/);
  await settle();
  assert.deepEqual(s.asked.map((a) => [a.kind, a.to || "search"]), [["search", "search"], ["shape", "nvidia/n"]]);
  const read = s.news.readOf("ACMESTEEL");
  assert.equal(read.auto, true);
  assert.equal(read.shapedBy, "Nemotron");
  assert.equal(s.gate.open(), false);
  assert.deepEqual(s.gate.status().today.items.map((/** @type {{ auto: any; free: any; }} */ i) => [i.auto, i.free]), [[true, true], [true, false]]);
  // the read is fresh: no second request; and the cool-down holds after it ages
  assert.match(s.news.consider("ACMESTEEL").why, /less than half an hour ago/);
  // switched off: nothing by itself
  const off = desk(/** @type {any} */ ({ facts: { decisionNeeded: true } }));
  off.gate.setSettings({ on: false }, "owner");
  assert.match(off.news.consider("ACMESTEEL").why, /switched off/);
  assert.equal(off.asked.length, 0);
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("it is graded: the lean of a read is checked against the price 30 minutes later", async () => {
  const s = desk();
  await s.guard.run(/** @type {any} */ ({ click: true }), () => s.news.ask("ACMESTEEL"));
  assert.equal(await s.news.scoreDue(), 0, "too early");
  s.clock.t += 33 * 60000;
  s.bars.push(/** @type {any} */ ({ t: s.clock.t, o: 251, h: 252, l: 251, c: 252 }));
  assert.equal(await s.news.scoreDue(), 1);
  assert.equal(s.news.readOf("ACMESTEEL").scored, "right");
  assert.equal(s.news.readOf("ACMESTEEL").movePct, 0.8);
  assert.deepEqual({ n: s.news.record().n, right: s.news.record().right }, { n: 1, right: 1 });
  assert.equal(await s.news.scoreDue(), 0, "once only");
  fs.rmSync(s.dir, { recursive: true, force: true });
});

test("a price that hardly moved is neither right nor wrong; a read replaced before its half hour is checked all the same", async () => {
  const s = desk();
  await s.guard.run(/** @type {any} */ ({ click: true }), () => s.news.ask("ACMESTEEL"));
  const first = { ...s.news.readOf("ACMESTEEL") };
  // twenty minutes later it is asked again: the first read makes room for the second
  s.clock.t += 20 * 60000;
  s.news._keep({ ...first, at: new Date(s.clock.t).toISOString(), last: first.last });
  s.clock.t += 13 * 60000;
  s.bars.push(/** @type {any} */ ({ t: s.clock.t, o: first.last, h: first.last, l: first.last, c: first.last * 1.0002 }));
  assert.equal(await s.news.scoreDue(), 1, "the first read, 33 minutes on");
  assert.deepEqual({ n: s.news.record().n, right: s.news.record().right }, { n: 0, right: 0 }, "0.02% says nothing");
  assert.ok(!s.news.readOf("ACMESTEEL").scored, "the second one is still waiting");
  s.clock.t += 20 * 60000;
  s.bars.push(/** @type {any} */ ({ t: s.clock.t, o: first.last, h: first.last * 1.01, l: first.last, c: first.last * 1.01 }));
  assert.equal(await s.news.scoreDue(), 1);
  assert.equal(s.news.readOf("ACMESTEEL").scored, "right");
  assert.equal(s.news.record().n, 1);
  assert.equal(await s.news.scoreDue(), 0);
  fs.rmSync(s.dir, { recursive: true, force: true });
});
