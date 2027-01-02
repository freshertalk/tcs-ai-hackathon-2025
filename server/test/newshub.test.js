"use strict";
// The live news hub (2 Jan 2027): many sources read side by side, one story a row, tags by rules, each person's marks, and what the AI may add.
// Every source is the made-up morning of perf/newsday.js: no real feed is reached.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SocialService } = require("../social/service");
const { HUB, SPARES, DEAD } = require("../social/sources");
const { catsOf, langOf, hindiSymbols, canonical, Stories } = require("../social/tags");
const { rulesFor, allowed, Robots } = require("../social/robots");
const { isoOf, feedIn, readSource } = require("../social/feeds");
const { FileDocs } = require("../docs");
const { newsFetch } = require("../perf/newsday");

const MIN = 60000;
const NOW = Date.parse("2026-12-07T05:00:00Z"); // 10:30 AM IST, a Monday
const INSTRUMENTS = [["SBIN", "STATE BANK OF INDIA"], ["RELIANCE", "RELIANCE INDUSTRIES"], ["INFY", "INFOSYS"], ["TCS", "TATA CONSULTANCY SERVICES"], ["HDFCBANK", "HDFC BANK"], ["ITC", "ITC"]].map(([s, n]) => ({ s, n, k: "EQ" }));
const secrets = { encrypt: (/** @type {string} */ t) => t, decrypt: (/** @type {string} */ t) => t };
function boot(/** @type {any} */ { ai = null, hangMs = 40, docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-hub-"))) } = {}) {
  const clock = { t: NOW };
  const now = () => clock.t;
  const wire = newsFetch(now, { hangMs });
  const social = new SocialService(/** @type {any} */ ({ docs, secrets, fetchImpl: wire.fetch, now, market: { instruments: async () => INSTRUMENTS }, ai, log: { log() {}, error() {} } }));
  return { social, docs, clock, now, ...wire };
}
const titles = (/** @type {any} */ f) => f.items.map((/** @type {any} */ x) => x.title);
const find = (/** @type {any} */ f, /** @type {RegExp} */ re) => f.items.find((/** @type {any} */ x) => re.test(x.title));

/* ------------------------------------------------------------------------------- the rules */
test("categories, language and companies are read by rules, in English and in Hindi", () => {
  for (const [t, cat] of [
    ["SBI Q3 net profit rises 28% to Rs 18,000 crore", "results"],
    ["Ashok Leyland board to consider 1:1 bonus issue", "action"],
    ["Infosys bags $1.5 billion order from European client", "order"],
    ["L&T wins ₹2,500 crore contract for metro project", "order"],
    ["XYZ Ltd appoints Asha Rao as chief financial officer", "management"],
    ["CFO of XYZ resigns", "management"],
    ["SEBI bans three entities in insider trading case", "regulatory"],
    ["Promoter sells 3% stake through block deal", "block"],
    ["RBI holds repo rate at 5.5%", "macro"],
    ["Fed officials signal patience as US inflation cools", "global"],
    ["Brent crude falls below $70", "commodity"],
    ["Rupee ends at 90.1 against the dollar", "currency"],
    ["रिलायंस के नतीजे आज", "results"],
    ["सेबी ने जुर्माना लगाया", "regulatory"],
    ["सोना चमका, चांदी फिसली", "commodity"],
  ])
    assert.ok(catsOf(t).includes(cat), `${t}: ${catsOf(t)}`);
  assert.deepEqual(catsOf("Nifty ends flat"), ["market"]);
  assert.equal(langOf("रिलायंस का Q3 मुनाफा बढ़ा"), "hi");
  assert.equal(langOf("Reliance Q3 profit rises"), "en");
  assert.deepEqual(hindiSymbols("रिलायंस और एचडीएफसी बैंक में तेज़ी"), ["RELIANCE", "HDFCBANK"]);
  assert.deepEqual(hindiSymbols("बाज़ार सपाट बंद"), []);
});

test("one story from several papers is one row; a different figure, company or filing is another story", () => {
  const s = new Stories();
  const put = (/** @type {string} */ id, /** @type {string} */ title, /** @type {string[]} */ symbols = [], link = `https://x.example/${id}`, type = "rss") => s.place({ id, title, link, type, rules: { symbols } });
  assert.equal(put("1", "SBI Q3 net profit rises 28% to Rs 18,000 crore, beats estimates", ["SBIN"]), "");
  assert.equal(put("2", "SBI Q3 net profit rises 28% to Rs 18000 crore - Mint", ["SBIN"]), "1");
  assert.equal(put("3", "SBI Q3 net profit rises 18% to Rs 18,000 crore, beats estimates", ["SBIN"]), "", "another figure");
  assert.equal(put("4", "Canara Bank Q3 net profit rises 28% to Rs 18,000 crore, beats estimates", ["CANBK"]), "", "another company");
  assert.equal(put("5", "Another headline altogether", [], "https://www.x.example/1/?utm_source=feed"), "1", "the same address, whatever is hung on it");
  assert.equal(put("6", "ABC Limited: Board Meeting Intimation for quarterly results", ["ABC"], "https://nse.example/a.pdf", "filing"), "");
  assert.equal(put("7", "ABC Limited: Board Meeting Intimation for quarterly results", ["ABC"], "https://nse.example/b.pdf", "filing"), "", "two documents are two filings");
  assert.equal(canonical("https://m.site.example/amp/story/?utm_medium=x&id=7#top"), "site.example/story?id=7");
  assert.equal(canonical("javascript:alert(1)"), "");
});

test("dates as the exchanges and regulators write them", () => {
  assert.equal(isoOf("01 Jan, 2027 +0530"), "2026-12-31T18:30:00.000Z");
  assert.equal(isoOf("Fri, 01 Jan 2027 10:00:00 IST"), "2027-01-01T04:30:00.000Z");
  assert.equal(isoOf("02-Jan-2027 10:00:00"), "2027-01-02T04:30:00.000Z");
  assert.equal(isoOf("Sat, 02 Jan 2027 05:00:00 GMT"), "2027-01-02T05:00:00.000Z");
  assert.equal(isoOf("soon"), null);
});

test("robots.txt decides before a page is opened, and no answer from it means no", async () => {
  const r = rulesFor("User-agent: *\nDisallow: /private\nAllow: /private/open\n\nUser-agent: DrishtiAI-feeds\nDisallow: /a*b$\n");
  assert.equal(allowed(r, "/private/x"), true, "the group that names us is ours alone");
  assert.equal(allowed(r, "/a1b"), false);
  assert.equal(allowed(r, "/a1bc"), true);
  const all = rulesFor("User-agent: x\nUser-agent: *\nDisallow: /private\nAllow: /private/open");
  assert.deepEqual([allowed(all, "/private/x"), allowed(all, "/private/open"), allowed(all, "/")], [false, true, true]);
  const site = (/** @type {number} */ status) => new Robots({ read: async () => ({ ok: status < 400, status, text: "" }) }).may("https://a.example/");
  assert.deepEqual([await site(404), await site(500), await site(403)], [true, false, true]);
  assert.equal(feedIn('<link href="/c/feed" rel="alternate" type="application/rss+xml"><link rel="alternate" type="application/rss+xml" href="/rss?a=1&amp;b=2">', "https://a.example/x"), "https://a.example/c/feed");
  assert.equal(feedIn('<link rel="alternate" type="application/rss+xml" href="javascript:x">', "https://a.example/"), "");
});

/* ------------------------------------------------------------------------------- the collecting */
test("the hub's sources are added once; one the owner removes stays removed; the desk's signal does not count them", async () => {
  const { social } = boot();
  const before = social.settings().sources.length;
  assert.equal(social.startHub(), true);
  assert.equal(social.settings().sources.length, before + HUB.length);
  const out = social.settings().sources.find((/** @type {any} */ x) => /SEBI/.test(x.label));
  social.removeSource(out.id);
  assert.equal(social.startHub(), false);
  assert.ok(!social.settings().sources.some((/** @type {any} */ x) => x.label === out.label));
  await social.poll();
  const f = social.feed({ limit: 200 });
  assert.ok(find(f, /Infosys bags/), "shown");
  assert.equal(social.forSymbol("INFY"), null, "and not counted in the signal the forecasts read");
  assert.equal(social.newest("INFY")[0].title, "Infosys bags $1.5 billion order from European retailer");
});

test("an installation with the first list gets Google News for the sources that gave nothing, once, and keeps what worked and what was removed", () => {
  const { social } = boot();
  social.startHub();
  const raw = social._raw();
  const old = (/** @type {string} */ value, /** @type {any} */ state) => ({ id: value.slice(-9), type: "rss", value, label: value, enabled: true, hub: true, everyMin: 5, state });
  raw.sources = raw.sources.filter((/** @type {any} */ x) => !SPARES().some((p) => p.value === x.value) && !DEAD.includes(x.value));
  raw.sources.push(old(DEAD[0], { error: "no feed", fails: 3 }), old(DEAD[3], { newest: "2024-04-23T10:16:31.000Z" }), old(DEAD[4], { newest: new Date(social.now() - 3600000).toISOString() }));
  raw.hub = 1;
  social._save(raw);
  assert.equal(social.startHub(), true);
  const on = (/** @type {string} */ v) => social.settings().sources.find((/** @type {any} */ x) => x.value === v).enabled;
  assert.deepEqual([on(DEAD[0]), on(DEAD[3]), on(DEAD[4])], [false, false, true], "one that works is left on");
  for (const p of SPARES()) assert.equal(on(p.value), true);
  social.removeSource(social.settings().sources.find((/** @type {any} */ x) => x.value === "site:zeebiz.com").id);
  assert.equal(social.startHub(), false);
  assert.ok(!social.settings().sources.some((/** @type {any} */ x) => x.value === "site:zeebiz.com"));
});

test("how late news comes is not measured on a source's first reading; a feed nobody writes any more is said to be old", async () => {
  const { social, clock } = boot();
  social.startHub();
  await social.poll();
  assert.equal(social.health().lateMin, null);
  const raw = social._raw();
  raw.sources[0].state = { lastAt: new Date(clock.t).toISOString(), lastOk: new Date(clock.t).toISOString(), newest: "2024-04-23T10:16:31.000Z" };
  social._save(raw);
  assert.equal(social.health().sources[0].state, "old");
});

test("a source that is down, one that hangs and one that sends rubbish hold nobody up, and are tried again later and later", async () => {
  const { social, clock, calls } = boot({ hangMs: 400 });
  social.startHub();
  /** @type {number[]} */ const told = [];
  const t0 = performance.now();
  social.on("items", () => told.push(performance.now() - t0));
  await social.poll();
  assert.ok(told.length >= 1 && told[0] < 300, `the first headlines were out after ${Math.round(told[0])} ms, while one source hung for 400`);
  const h = (/** @type {RegExp} */ re) => /** @type {any} */ (social.health().sources.find((/** @type {any} */ x) => re.test(x.label)));
  assert.equal(h(/^SEBI/).state, "ok");
  assert.match(h(/Financial Express/).error, /503/);
  assert.equal(h(/CNBC-TV18 · Market/).state, "failing");
  assert.match(h(/BusinessLine/).error, /./, "a web page in place of a feed is a failure, not an empty feed");
  assert.match(h(/^ET Now/).error, /robots\.txt/, "a page robots.txt forbids is not read");
  assert.equal(h(/^Zee Business/).state, "ok", "a site's own feed, found on its page");
  assert.ok(!calls.some((x) => x.url === "https://www.etnownews.com/"), "not even once");
  const tries = () => calls.filter((x) => /^https:\/\/www\.financialexpress/.test(x.url)).length;
  const at = async (/** @type {number} */ min) => {
    clock.t = NOW + min * MIN;
    await social.poll();
    return tries();
  };
  assert.equal(await at(1), 1, "it asked for two minutes of rest");
  assert.equal(await at(2.1), 2);
  assert.equal(await at(3), 2);
  for (const m of [5, 9, 18]) await at(m);
  assert.equal(tries(), 5);
  assert.equal(h(/Financial Express/).state, "resting", "five failures in a row: an hour between tries");
  assert.equal(await at(70), 5);
  assert.equal(await at(79), 6);
  social.updateSource(h(/Financial Express/).id, { enabled: true });
  assert.equal(await at(79.1), 7, "switched on by hand: tried at once");
});

test("an unchanged feed is asked with its mark and costs nothing; nothing is told twice", async () => {
  const { social, clock, calls, more } = boot();
  social.startHub();
  await social.poll();
  /** @type {any[]} */ const told = [];
  social.on("items", (/** @type {any[]} */ l) => told.push(...l));
  clock.t += 4 * MIN;
  await social.poll();
  assert.equal(calls.filter((x) => /business-standard/.test(x.url))[1].headers["If-None-Match"], '"bs-1"');
  assert.equal(told.length, 0);
  more.push(["livemint.com/rss/companies", [0.2, "ITC board approves interim dividend of Rs 6.50 per share", "", "https://mint.example/itc"]]);
  clock.t += 6 * MIN;
  await social.poll();
  assert.deepEqual(told.map((x) => x.title), ["ITC board approves interim dividend of Rs 6.50 per share"]);
  assert.deepEqual(told[0].cats, ["action"]);
  assert.deepEqual(told[0].rules.symbols, ["ITC"]);
});

test("only the headline, its source, time, a short snippet and the link are kept", async () => {
  const { social, docs } = boot();
  social.startHub();
  const long = "word ".repeat(400);
  const src = /** @type {any} */ ({ id: "s1", type: "rss", value: "https://a.example/f", label: "A", hub: true, state: {} });
  const index = await /** @type {any} */ (social)._indexNow();
  /** @type {any} */ (social)._take(src, { items: [{ key: "k", title: "A headline", link: "https://a.example/1", text: long, author: "", at: new Date(NOW).toISOString() }] }, index, NOW);
  const kept = /** @type {any} */ (docs.items("news_items")).find((/** @type {any} */ x) => x.title === "A headline");
  assert.ok(kept.text.length <= 280);
});

test("a feed that gives the day alone is not shown as midnight, and an old one not as new", async () => {
  const { social } = boot();
  social.startHub();
  await social.poll();
  const s = find(social.feed({ q: "Additional Disclosure" }), /Removal/);
  assert.equal(s.at, new Date(NOW).toISOString());
  assert.deepEqual([s.cats[0], s.lang], ["regulatory", "en"]);
});

/* ------------------------------------------------------------------------------- what is shown */
test("one feed, newest first, one row a story; each filter, and the search", async () => {
  const { social } = boot();
  social.startHub();
  await social.poll();
  const f = social.feed({ limit: 200, held: ["SBIN"], watch: ["TCS"] });
  const times = f.items.map((/** @type {any} */ x) => x.at);
  assert.deepEqual(times, [...times].sort().reverse());
  const sbi = f.items.filter((/** @type {any} */ x) => /SBI Q3/.test(x.title));
  assert.equal(sbi.length, 1, "told by two papers, shown once");
  assert.equal(sbi[0].also.length, 1);
  assert.deepEqual([sbi[0].held, sbi[0].unread, sbi[0].cats.includes("results")], [true, true, true]);
  assert.equal(find(f, /TCS appoints/).watched, true);
  const by = (/** @type {any} */ o) => titles(social.feed({ limit: 200, held: ["SBIN"], watch: ["TCS"], ...o }));
  assert.deepEqual(by({ category: "management" }), ["TCS appoints Asha Rao as chief financial officer"]);
  assert.ok(by({ lang: "hi" }).length === 2 && by({ lang: "hi" }).every((/** @type {string} */ t) => /[\u0900-\u097f]/.test(t)));
  assert.equal(by({ symbol: "RELIANCE" }).length, 2, "the Hindi headline names it too");
  assert.equal(by({ mine: "held" }).length, 1);
  assert.deepEqual(by({ mine: "watch" }), ["TCS appoints Asha Rao as chief financial officer"]);
  assert.ok(by({ q: "gold" }).length === 1 && by({ q: "ECONOMIST" }).length === 1);
  const src = social.settings().sources.find((/** @type {any} */ x) => /Bloomberg/.test(x.label));
  assert.equal(by({ source: src.id }).length, 1);
  assert.ok(by({ from: new Date(NOW - 10 * MIN).toISOString() }).length < by({}).length);
  assert.ok(!by({ from: "today" }).some((/** @type {string} */ t) => /Asia's factories/.test(t)) === (400 * MIN > 10.5 * 60 * MIN));
  // a story whose first report is from another paper is still found by the second paper's own filter
  const mint = social.settings().sources.find((/** @type {any} */ x) => /Mint · Companies/.test(x.label));
  assert.equal(by({ source: mint.id }).length, 1);
});

test("each person's own marks: saved, muted, read; a saved headline outlives the feed", async () => {
  const { social, clock, more } = boot();
  social.startHub();
  await social.poll();
  const me = "a@example.com";
  const sbi = find(social.feed({ me }), /SBI Q3/);
  social.setMarks(me, { save: sbi.id, read: [sbi.id] });
  let f = social.feed({ me, limit: 200 });
  assert.deepEqual([find(f, /SBI Q3/).saved, find(f, /SBI Q3/).unread, find(f, /TCS/).unread], [true, false, true]);
  assert.equal(find(social.feed({ me: "b@example.com" }), /SBI Q3/).saved, false, "another person's page is their own");
  const gold = find(f, /Gold slips/);
  social.setMarks(me, { mute: gold.sourceId });
  assert.equal(find(social.feed({ me, limit: 200 }), /Gold/), undefined);
  assert.ok(find(social.feed({ limit: 200 }), /Gold/));
  social.setMarks(me, { unmute: gold.sourceId, readAll: true });
  f = social.feed({ me, limit: 200 });
  assert.ok(find(f, /Gold/));
  assert.equal(f.items.filter((/** @type {any} */ x) => x.unread).length, 0);
  assert.throws(() => social.setMarks(me, { save: "nothing" }), /no longer/);
  assert.throws(() => social.setMarks(me, { mute: "nothing" }), /not in the list/);
  clock.t += 5 * 86400000;
  more.push(["livemint.com/rss/companies", [1, "ITC board approves interim dividend of Rs 6.50 per share", "", "https://mint.example/itc"]]);
  await social.poll();
  f = social.feed({ me, limit: 200 });
  assert.ok(find(f, /ITC board/));
  assert.equal(find(f, /SBI Q3/), undefined, "four days are kept");
  assert.deepEqual(titles(social.feed({ me, show: "saved" })), [sbi.title]);
});

test("NSE's filings stand in the same feed, read once, routine paperwork marked low", async () => {
  const { social, docs } = boot();
  const filing = (/** @type {any} */ o) => ({ key: o.title, kind: "announcement", sym: "ITC", company: "ITC Limited", text: "", link: "https://nsearchives.nseindia.com/corporate/x.pdf", at: NOW - MIN, ...o });
  /** @type {any[]} */ const told = [];
  social.on("items", (/** @type {any[]} */ l) => told.push(...l));
  const list = [filing({ title: "Financial results for the quarter", kind: "result", link: "https://a/1" }), filing({ title: "Trading Window closure", link: "https://a/2" }), filing({ title: "Bought: 10,00,000 shares at ₹410", kind: "bulk", link: "https://a/3" })];
  assert.equal(social.filed(list, { result: "Financial results" }), 3);
  assert.equal(social.filed(list), 0, "never twice");
  assert.equal(told.length, 3);
  const f = social.feed({ type: "filing" });
  assert.deepEqual([find(f, /results/).cats[0], find(f, /Bought/).cats[0], find(f, /results/).sourceLabel], ["results", "block", "NSE · Financial results"]);
  assert.equal(social.forSymbol("ITC"), null, "the signal has the filings by its own way already");
  // and after a restart they are still there
  const again = new SocialService(/** @type {any} */ ({ docs, secrets, fetchImpl: null, now: () => NOW, market: null, ai: null }));
  assert.equal(again.feed({ type: "filing" }).items.length, 3);
});

test("the old one-record feed is carried over into one record a headline", () => {
  const docs = new FileDocs(fs.mkdtempSync(path.join(os.tmpdir(), "vpt-hub-")));
  const it = { id: "old1", type: "rss", sourceId: "s", sourceLabel: "ET", title: "An older headline", link: "https://a/1", text: "", at: new Date(NOW - MIN).toISOString(), seenAt: new Date(NOW).toISOString(), rules: { symbols: [], sectors: [], event: "market", sentiment: 0, relevance: 40 } };
  docs.write("social/feed.json", { items: [it], polledAt: "x", ai: { hour: "h", batches: 2 } });
  const { social } = boot({ docs });
  assert.deepEqual(titles(social.feed()), ["An older headline"]);
  assert.equal(docs.read("social/feed.json", null).items, undefined);
  assert.equal(docs.read("social/feed.json", null).ai.batches, 2);
  assert.equal(docs.items("news_items").length, 1);
});

/* ------------------------------------------------------------------------------- the AI, on a press */
test("the AI adds to one headline only when asked, once, and may join stories the rules kept apart", async () => {
  let asked = 0;
  const ai = { social: { ready: () => true, explain: async (/** @type {any} */ it, /** @type {any[]} */ others) => {
    asked += 1;
    return { summary: "s", translation: "अ", sentiment: "bullish", impact: "high", why: "w", same: others.filter((x) => /नतीजे/.test(x.title)).map((x) => x.id), model: "M" };
  } } };
  const { social } = boot({ ai });
  social.startHub();
  await social.poll();
  assert.equal(asked, 0, "reading the sources costs nothing");
  const ril = find(social.feed({ limit: 200 }), /Reliance Industries offloads/);
  const [a, b] = await Promise.all([social.explain(ril.id), social.explain(ril.id)]);
  assert.equal(a, b);
  assert.equal(asked, 1);
  await social.explain(ril.id);
  assert.equal(asked, 1, "kept with the headline");
  const now = find(social.feed({ limit: 200 }), /Reliance Industries offloads/);
  assert.equal(now.more.summary, "s");
  assert.equal(now.also.length, 1, "the two are one row now");
  await assert.rejects(boot().social.explain(ril.id), /no longer/);
});

test("a saved headline that has left the feed is explained, and paid for, once", async () => {
  let asked = 0;
  const ai = { social: { ready: () => true, explain: async () => ((asked += 1), { summary: "s", translation: "अ", sentiment: "neutral", impact: "low", why: "w", same: [], model: "M" }) } };
  const { social } = boot({ ai });
  social.startHub();
  await social.poll();
  const ril = find(social.feed({ limit: 200 }), /Reliance Industries offloads/);
  social.setMarks("asha@example.test", { save: ril.id });
  social._items = social._all().filter((/** @type {any} */ x) => x.id !== ril.id);
  await social.explain(ril.id);
  await social.explain(ril.id);
  assert.equal(asked, 1);
  assert.equal(social.marks("asha@example.test").saved[0].more.summary, "s");
});

test("with no AI at all everything but those two lines works", async () => {
  const { social } = boot();
  social.startHub();
  await social.poll();
  const x = social.feed({ limit: 200 }).items[0];
  assert.ok(x.cats.length && x.lang);
  await assert.rejects(social.explain(x.id), /needs the AI/);
});

test("an address inside the server's own network is never read", async () => {
  const r = await readSource(/** @type {any} */ ({ type: "site", value: "http://127.0.0.1/", state: {} }), { fetchImpl: /** @type {any} */ (async () => assert.fail("must not be fetched")) });
  assert.ok(r.error);
});
