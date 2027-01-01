"use strict";
// The screener's index lists: NSE's published constituent files, read weekly, kept when NSE is
// unreachable, with copies bundled for the first run. The RSI search covers the Nifty 500.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { IndexList, parseIndexCsv, CATALOG, RSI_INDEX, BASE, SNAP } = require("../market/indexlist");
const { surely } = require("./helpers/surely");

const csv = (/** @type {number} */ n, extra = "") => ["Company Name,Industry,Symbol,Series,ISIN Code", ...Array.from({ length: n }, (_, i) => `Co ${i},X,SYM${i},EQ,INE${i}`), extra].filter(Boolean).join("\r\n");

test("the catalogue: NSE's derivative indices first, then broad and sectoral ones, each with a bundled list", () => {
  const derivs = CATALOG.filter((c) => c.group === "Indices eligible in derivatives").map((c) => c.name);
  assert.deepEqual(derivs, ["NIFTY 50", "NIFTY BANK", "NIFTY FINANCIAL SERVICES", "NIFTY MIDCAP SELECT", "NIFTY NEXT 50"]);
  for (const name of ["NIFTY 100", "NIFTY 500", "NIFTY MIDCAP 150", "NIFTY SMALLCAP 250", "NIFTY IT", "NIFTY PSU BANK"]) assert.ok(CATALOG.some((c) => c.name === name), name);
  for (const c of CATALOG) {
    assert.ok(SNAP.indices[/** @type {keyof typeof SNAP.indices} */ (c.id)] && SNAP.indices[/** @type {keyof typeof SNAP.indices} */ (c.id)].length >= 10, `${c.id} has a bundled copy`);
    assert.match(c.file, /^ind_.+list\.csv$/);
    assert.ok(c.kite.length >= 1);
  }
  assert.equal(RSI_INDEX, "nifty500");
  assert.equal(SNAP.indices.nifty50.length, 50);
  assert.ok(SNAP.indices.nifty500.length >= 480);
  assert.ok(SNAP.indices.nifty50.includes("RELIANCE") && SNAP.indices.niftybank.includes("HDFCBANK"));
});

test("NSE's CSV is read by its Symbol column, EQ series only, and must look like the list it replaces", () => {
  const s = parseIndexCsv(csv(100, "M and M Ltd,Auto,M&M,EQ,INE101") + "\r\nBond,X,GSEC1,GS,INE999", 100);
  assert.equal(s.length, 101);
  assert.ok(s.includes("M&M"));
  assert.ok(!s.includes("GSEC1"));
  assert.throws(() => parseIndexCsv(csv(20), 100), /about 100 were expected/);
  assert.throws(() => parseIndexCsv(csv(3)), /not an index list/);
  assert.throws(() => parseIndexCsv("<html>blocked</html>"), /Symbol|empty/);
});

test("a weekly re-read per index from NSE, an honest User-Agent, and the last copy kept when it fails", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-idx-"));
  let now = Date.parse("2026-11-14T05:00:00Z");
  /**
   * @type {{ ua: string; }[] | { url: string | URL | Request; ua: any; }[]}
   */
  const asked = /** @type {any} */ ([]);
  let answer = { ok: true, status: 200, text: async () => csv(50) };
  const list = new IndexList(/** @type {any} */ ({ dir, now: () => now, log: { log() {} }, fetchImpl: async (/** @type {any} */ url, /** @type {any} */ init) => (asked.push({ url, ua: surely(surely(init).headers)["User-Agent"] }), answer) }));
  assert.equal(list.status("nifty50").source, "snapshot");
  assert.ok(list.list("nifty50").includes("RELIANCE"), "the bundled copy until NSE has been read");
  await list._busy.get("nifty50");
  assert.equal(asked.length, 1, "only the list that was used is read");
  assert.equal(/** @type {import("./helpers/surely").With<typeof asked[number], "url">} */ (asked[0]).url, `${BASE}ind_nifty50list.csv`);
  assert.doesNotMatch(asked[0].ua, /Mozilla|Chrome|Safari/, "never pretends to be a browser");
  assert.equal(list.status("nifty50").source, "NSE");
  assert.ok(list.list("nifty50").includes("SYM5"));
  // within the week: not asked again
  list.list("nifty50");
  assert.equal(asked.length, 1);
  // a week later NSE refuses: the last good copy stays, and a refusal is not retried at once
  now += 8 * 86400000;
  answer = { ok: false, status: 403, text: async () => "" };
  list.list("nifty50");
  await list._busy.get("nifty50");
  assert.equal(asked.length, 2);
  assert.ok(list.list("nifty50").includes("SYM5"));
  await list.refresh("nifty50");
  assert.equal(asked.length, 2);
  // an unknown index is nothing, and asks nothing
  assert.deepEqual(list.list("nope"), []);
  assert.equal(list.has("nope"), false);
});

test("with no fetch (tests, simulators) it never reaches out, uses the bundled lists, and the download covers every index", async () => {
  const list = new IndexList(/** @type {any} */ ({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "vpt-idx-")), fetchImpl: null, log: { log() {} } }));
  assert.equal(list.symbols().size, SNAP.indices.nifty500.length, "the RSI search: the Nifty 500");
  const all = list.allSymbols();
  for (const c of CATALOG) for (const s of SNAP.indices[/** @type {keyof typeof SNAP.indices} */ (c.id)]) assert.ok(all.has(s), `${s} (${c.id}) is downloaded`);
  assert.equal(/** @type {any} */ (await list.refresh("nifty50")).source, "snapshot");
  assert.equal(surely(list.catalog().find((c) => c.id === "niftybank")).count, SNAP.indices.niftybank.length);
});

test("who was in the index when: a dated list each time the membership differs, and before the first one it is not known (30 Dec 2026)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-idx-"));
  let now = Date.parse("2026-11-14T05:00:00Z");
  let text = csv(100);
  const make = () => new IndexList(/** @type {any} */ ({ dir, now: () => now, log: { log() {} }, fetchImpl: async () => ({ ok: true, status: 200, text: async () => text }) }));
  let list = make();
  assert.equal(list.membersOn("2026-11-14").known, false, "nothing read yet");
  assert.equal(list.membership("2026-11-14"), "today's list");
  await list.refresh("nifty100");
  now += 8 * 86400000; // the same members: no second list
  await list.refresh("nifty100");
  assert.equal(list.dated("nifty100").length, 1);
  now += 8 * 86400000; // SYM0 leaves, NEWCO joins (30 Nov)
  text = csv(100, "New Co,X,NEWCO,EQ,INE9").replace(/Co 0,X,SYM0,EQ,INE0\r\n/, "");
  await list.refresh("nifty100");
  list = make(); // and it survives a restart
  assert.deepEqual(list.dated("nifty100").map((/** @type {{ from: any; }} */ x) => x.from), ["2026-11-14", "2026-11-30"]);
  const before = list.membersOn("2026-11-29");
  assert.deepEqual([before.known, before.from, before.symbols.includes("SYM0"), before.symbols.includes("NEWCO")], [true, "2026-11-14", true, false]);
  const after = list.membersOn("2026-11-30");
  assert.deepEqual([after.known, after.from, after.symbols.includes("SYM0"), after.symbols.includes("NEWCO")], [true, "2026-11-30", false, true]);
  const old = list.membersOn("2026-11-13");
  assert.deepEqual([old.known, old.from, old.symbols.includes("NEWCO")], [false, null, true], "before the first dated list: today's, and said so");
  assert.equal(list.membersSince("2026-11-20").length, 101, "the one that left is read too");
  assert.equal(list.membersSince("2026-11-30").length, 100);
  assert.deepEqual([list.membership("2026-11-13"), list.membership("2026-11-14")], ["today's list", "as of each day"]);
});

test("a list read before lists were dated is the first dated one (30 Dec 2026)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpt-idx-"));
  fs.mkdirSync(path.join(dir, "indices"));
  const syms = Array.from({ length: 100 }, (_, i) => `SYM${i}`);
  fs.writeFileSync(path.join(dir, "indices", "nifty100.json"), JSON.stringify({ fetchedAt: "2026-12-20T05:00:00.000Z", symbols: [...syms.slice(1), "OLDCO"] }));
  const list = new IndexList(/** @type {any} */ ({ dir, now: () => Date.parse("2026-12-30T05:00:00Z"), log: { log() {} }, fetchImpl: async () => ({ ok: true, status: 200, text: async () => csv(100) }) }));
  await list.refresh("nifty100");
  assert.deepEqual(list.dated("nifty100").map((/** @type {{ from: any; symbols: string | string[]; }} */ x) => [x.from, x.symbols.includes("OLDCO")]), [
    ["2026-12-20", true],
    ["2026-12-30", false],
  ]);
});

test("who came and who left, and a copy in the database that outlives the disk (30 Dec 2026)", async () => {
  const kept = /** @type {Record<string, any>} */ ({});
  const docs = { read: (/** @type {string | number} */ k, /** @type {any} */ d) => (kept[k] ? JSON.parse(kept[k]) : d), write: (/** @type {string | number} */ k, /** @type {any} */ v) => (kept[k] = JSON.stringify(v)) };
  let now = Date.parse("2026-11-14T05:00:00Z");
  let text = csv(100);
  const on = (/** @type {string} */ dir) => new IndexList(/** @type {any} */ ({ dir, docs: () => docs, now: () => now, log: { log() {} }, fetchImpl: async () => ({ ok: true, status: 200, text: async () => text }) }));
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vpt-idx-"));
  let list = on(tmp());
  await list.refresh("nifty100");
  assert.deepEqual(list.changes("nifty100"), [], "one list: nothing to compare it with");
  now += 8 * 86400000;
  text = csv(100, "New Co,X,NEWCO,EQ,INE9").replace(/Co 0,X,SYM0,EQ,INE0\r\n/, "");
  await list.refresh("nifty100");
  assert.deepEqual(list.changes("nifty100"), [{ date: "2026-11-22", added: ["NEWCO"], removed: ["SYM0"] }]);
  // a new disk: the lists come back from the database, and the next one is added to them
  now += 8 * 86400000;
  text = csv(100);
  list = on(tmp());
  assert.equal(list.membersOn("2026-11-15").known, true);
  await list.refresh("nifty100");
  assert.deepEqual(JSON.parse(kept["market/members-nifty100.json"]).map((/** @type {{ from: any; }} */ x) => x.from), ["2026-11-14", "2026-11-22", "2026-11-30"]);
});
