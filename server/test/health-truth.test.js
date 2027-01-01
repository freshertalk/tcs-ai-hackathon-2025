"use strict";
// Site health tells the truth (30 Dec 2026): a silent stream, a database that is gone, no login in the session, and the feeds from
// NSE's site, each with the age of its last good read.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildHealth } = require("../health");
const { MongoDocs } = require("../docs");
const { Filings } = require("../filings");
const { surely } = require("./helpers/surely");

const at = (/** @type {string} */ hms, day = "2026-12-30") => Date.parse(`${day}T${hms}+05:30`);
const quiet = { log() {}, warn() {}, error() {} };
const get = async (/** @type {{ now: (() => number) | (() => number) | (() => number) | (() => number) | (() => number) | undefined; docs: any; market?: { ticker: { state: string; refs: Map<number, number>; tickAt: number; status: () => { silent: number; }; }; mode: () => string; status: () => { mode: string; }; } | { ticker: null; mode: () => string; status: () => { mode: string; kite: { configured: boolean; }; }; } | (InstanceType<typeof import("../market/service").MarketService> & { looksClosed?: string; }); analysis?: import("../analysis/service").Full; dailyCheck?: InstanceType<typeof import("../dailycheck").DailyCheck>; dataDir?: string; memory?: InstanceType<typeof import("../memory").MemoryGovernor>; trainGuard?: { troubles?: () => import("../health").Trouble[]; } | null; supervisor?: InstanceType<typeof import("../supervisor").Supervisor>; recorder?: InstanceType<typeof import("../recorder").Recorder>; vault?: InstanceType<typeof import("../vault").Vault>; horizon?: InstanceType<typeof import("../horizon").Horizon>; openForecast?: InstanceType<typeof import("../open-forecast").OpenForecast>; autopilot?: InstanceType<typeof import("../autopilot").Autopilot>; robot?: InstanceType<typeof import("../robot/service").PaperRobot>; ai?: InstanceType<typeof import("../ai/service").AiService>; trading?: InstanceType<typeof import("../trading/service").TradingService>; paper?: InstanceType<typeof import("../paper/service").PaperService>; researchAuto?: InstanceType<typeof import("../research-auto").ResearchAuto>; notifier?: InstanceType<typeof import("../notify").Notifier>; alertWatch?: InstanceType<typeof import("../alert-watch").AlertWatch>; whatsapp?: InstanceType<typeof import("../whatsapp").WhatsAppService>; temple?: InstanceType<typeof import("../temple").Temple>; holidays?: InstanceType<typeof import("../holidays/service").HolidayService>; nseHolidays?: InstanceType<typeof import("../holidays/nse-service").NseHolidayService>; exchangeClock?: InstanceType<typeof import("../clock").ExchangeClock>; filings?: InstanceType<typeof Filings>; delivery?: InstanceType<typeof import("../market/delivery").DeliveryStore>; setup?: InstanceType<typeof import("../setup").TradeSetup>; googleConfigured?: () => boolean; }} */ ctx, /** @type {string} */ id) => (await buildHealth(/** @type {any} */ (ctx))).checks.find((c) => c.id === id);
const memDocs = () => ({
  kind: "files",
  v: /** @type {Record<string, any>} */ ({}),
  /**
   * @param {string | number} n
   * @param {any} v
   */
  write(n, v) {
    this.v[n] = v;
  },
  /**
   * @param {string | number} n
   */
  read(n) {
    return this.v[n];
  },
});

test("the live stream is judged by its newest price, not by its connection", async () => {
  let t = at("11:00:00");
  const ticker = /** @type {any} */ ({ state: "live", refs: new Map([[1, 1]]), tickAt: t - 5000, status: () => ({ silent: 1 }) });
  const market = /** @type {any} */ ({ ticker, mode: () => "kite", status: () => ({ mode: "kite" }) });
  const ctx = { now: () => t, docs: memDocs(), market };
  const look = async (/** @type {number} */ age, state = "live") => {
    ticker.tickAt = t - age * 1000;
    ticker.state = state;
    return get(ctx, "stream");
  };
  assert.deepEqual(await look(5), { id: "stream", group: "Market data", name: "Live price stream", status: "ok", detail: "Prices are streaming: the newest came 5 s ago. 1 instrument is silent and read from Zerodha instead." });
  assert.equal(surely((await look(30))).status, "warn");
  const dead = await look(90);
  assert.equal(surely(dead).status, "error");
  assert.match(surely(dead).detail, /^No price has come in for 90 s, though the connection is open\.$/);
  assert.match(surely((await look(300, "retrying"))).detail, /5 min; it is reconnecting by itself/);
  assert.equal(surely((await look(300, "denied"))).status, "error");
  ticker.tickAt = 0; // nothing since the start: counted from the first connection
  ticker.state = "live";
  ticker.firstAt = t - 70000;
  assert.equal(surely((await get(ctx, "stream"))).status, "error");
  market.looksClosed = "2026-12-30";
  assert.match(surely((await look(4000))).detail, /The exchange looks closed/);
  market.looksClosed = "";
  t = at("09:15:10");
  assert.equal(surely((await look(600))).status, "ok", "the session has only begun");
  t = at("16:00:00");
  assert.equal(surely((await look(1800))).status, "ok", "nothing trades after the close");
  t = at("11:00:00", "2026-12-25");
  assert.equal(surely((await look(86400))).status, "ok", "a holiday");
});

test("Trade Analysis: every day is saved by itself, and the check says which was the last", async () => {
  const { DayAnalysis } = require("../analysis/service");
  const docs = memDocs();
  const analysis = new DayAnalysis(/** @type {any} */ ({ docs, source: { closedTrips: async () => [] }, now: () => at("17:00:00"), log: quiet }));
  const ctx = { now: () => at("17:00:00"), docs, analysis };
  assert.deepEqual(await get(ctx, "analysis"), { id: "analysis", group: "Trading", name: "Trade Analysis (3:45 PM)", status: "ok", detail: "Every trading day is saved by itself at 3:45 PM, with the AI write-up · no day saved yet." });
  analysis._save({ days: { "2026-12-30": { date: "2026-12-30" }, "2026-12-29": { date: "2026-12-29" } }, settings: { withAi: false }, auto: {} });
  assert.equal(surely((await get(ctx, "analysis"))).detail, "Every trading day is saved by itself at 3:45 PM · last saved: 2026-12-30.");
});

test("not logged in: an error from 9:00 to 15:30 on a trading day, a reminder at any other time", async () => {
  let t = 0;
  const market = { ticker: null, mode: () => "none", status: () => ({ mode: "none", kite: { configured: true } }) };
  const status = async (/** @type {number} */ ms) => {
    t = ms;
    return surely((await get({ now: () => t, docs: memDocs(), market }, "zerodha"))).status;
  };
  assert.deepEqual([await status(at("08:59:00")), await status(at("09:00:00")), await status(at("15:29:00")), await status(at("15:30:00")), await status(at("11:00:00", "2026-12-25"))], ["warn", "error", "error", "warn", "warn"]);
});

test("the database check asks MongoDB itself, not the copy in memory", async () => {
  let up = true;
  const rows = new Map();
  const col = {
    /**
     * @param {{ _id: any; }} q
     * @param {{ $set: any; }} u
     */
    async updateOne(q, u) {
      if (!up) throw new Error("connect ECONNREFUSED");
      rows.set(q._id, { _id: q._id, ...u.$set });
    },
    find: (/** @type {{ _id?: any }} */ q = {}) => ({ limit: () => ({ toArray: async () => [rows.get(q._id)].filter(Boolean) }) }),
  };
  const docs = Object.assign(Object.create(MongoDocs.prototype), { docs: col, kind: "mongodb", _failing: new Map(), cache: new Map() });
  const ctx = { now: () => at("11:00:00"), docs };
  assert.equal(surely((await get(ctx, "database"))).status, "ok");
  docs._failing.set("market/watchlist.json", { since: at("10:58:00"), error: "timed out" });
  const held = await get(ctx, "database");
  assert.equal(surely(held).status, "warn");
  assert.match(surely(held).detail, /1 record waits to be saved since 2 min ago/);
  up = false;
  const gone = await get(ctx, "database");
  assert.equal(surely(gone).status, "error");
  assert.match(surely(gone).detail, /could not be written and read back \(connect ECONNREFUSED\)/);
});

test("the feeds from NSE's site: fine when fresh, named when old", async () => {
  const now = at("10:00:00");
  const iso = (/** @type {number} */ h) => new Date(now - h * 3600000).toISOString();
  const parts = (/** @type {any} */ old) => (/** @type {any} */ ({
    now: () => now,
    docs: memDocs(),
    nseHolidays: { snapshot: () => ({ years: { 2026: {} }, verify: [], lastSuccessAt: iso(old ? 24 * 9 : 18), lastError: "" }) },
    filings: { fetch() {}, status: () => ({ items: 12, feeds: [{ id: "a", label: "Announcements", good: iso(old ? 30 : 0.05), error: old ? "HTTP 403" : "" }] }) },
    delivery: { fetch() {}, status: () => ({ newest: old ? "2026-12-24" : "2026-12-29", checkedAt: iso(12), error: "" }) },
    setup: { timer: 1, errors: {}, state: { ban: { date: old ? "2026-12-29" : "2026-12-30", symbols: ["X"] }, flows: { date: old ? "22-Dec-2026" : "29-Dec-2026" }, times: { ban: iso(1), flows: iso(1) } } },
    market: { status: () => ({ mode: "none" }), mode: () => "none", indexList: { fetch() {}, catalog: () => [{ id: "nifty500" }], status: () => ({ id: "nifty500", index: "NIFTY 500", fetchedAt: iso(old ? 24 * 30 : 30) }) } },
  }));
  const feeds = async (/** @type {boolean} */ old) => Object.fromEntries((await buildHealth(parts(old))).checks.filter((c) => c.id.startsWith("feed-")).map((c) => [c.id, c]));
  const good = await feeds(false);
  assert.equal(Object.keys(good).length, 6);
  for (const c of Object.values(good)) assert.equal(c.status, "ok", `${c.id}: ${c.detail}`);
  const bad = await feeds(true);
  for (const c of Object.values(bad)) assert.equal(c.status, "warn", `${c.id}: ${c.detail}`);
  assert.match(bad["feed-filings"].detail, /not read for two hours: Announcements \(30 h ago, HTTP 403\)/);
  assert.match(bad["feed-ban"].detail, /No stock can be marked as banned today/);
});

test("a filings feed keeps the time it was last read well, apart from its last try", async () => {
  let now = at("10:00:00");
  let ok = true;
  const f = new Filings({ docs: /** @type {any} */ (null), now: () => now, log: quiet, hold: () => "later", fetchImpl: async () => (ok ? { ok: true, status: 200, headers: new Map(), text: async () => "<rss><channel></channel></rss>" } : { ok: false, status: 403 }) });
  await f.poll({ force: true });
  const first = f.status().feeds[0];
  assert.equal(first.good, new Date(now).toISOString());
  ok = false;
  now += 600000;
  await f.poll({ force: true });
  const later = f.status().feeds[0];
  assert.equal(later.good, first.good);
  assert.equal(later.at, new Date(now).toISOString());
  assert.match(later.error, /403/);
});
