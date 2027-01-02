"use strict";
// Site health: one look at every part of the site — is it working, switched off, or in trouble —
// with a plain sentence and what to do. Each check is independent and can never break the page:
// a check that throws is reported as an error, not as a crash.
//
// status: "ok" (working), "warn" (works, but look at it), "error" (not working), "off" (switched
// off or not set up — by choice).

const fs = require("node:fs");
const path = require("node:path");
const lifecycle = require("./lifecycle");
const NH = require("./market/nse-holidays");
const { deadline } = require("./heal");

const IST = 5.5 * 3600 * 1000;
const { istDate } = require("./figures");
const ago = /** @param {string | null | undefined} iso @param {number} now */ (iso, now) => {
  if (!iso) return "never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "unknown";
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

async function buildHealth(/** @type {Ctx} */ ctx, /** @type {{ secure?: boolean, host?: string, owner?: boolean }} */ { secure = false, host = "", owner = true } = {}) {
  const now = ctx.now ? ctx.now() : Date.now();
  /** @type {HealthCheck[]} */ const out = [];
  const check = async (/** @type {string} */ id, /** @type {string} */ group, /** @type {string} */ name, /** @type {() => Verdict | null | Promise<Verdict | null>} */ fn) => {
    try {
      const r = await fn();
      if (r) out.push({ id, group, name, ...r });
    } catch (err) {
      out.push({ id, group, name, status: "error", detail: `The check itself failed: ${err && err.message ? err.message : err}` });
    }
  };

  /* ---------------------------------------------------------------- the platform */
  await check("server", "Platform", "Server", () => {
    const m = process.memoryUsage();
    const up = process.uptime();
    const rss = Math.round(m.rss / 1048576);
    // pm2's own limit when it passes one (deploy/ecosystem.config.cjs: 1 GB since 21 Nov 2026; 600 MB before)
    const limit = lifecycle.memoryLimitMB() || 1024;
    const near = rss > limit * 0.9;
    const parts = [`Up ${up > 86400 ? `${Math.floor(up / 86400)} d ` : ""}${Math.floor((up % 86400) / 3600)} h ${Math.floor((up % 3600) / 60)} min`, `memory ${rss} MB${near ? ` (pm2 restarts it at ${limit} MB)` : ""}`, `Node ${process.versions.node}`];
    let status = near ? "warn" : "ok";
    let hint;
    // how the process before this one left: a stop asked for by pm2 while it was near the memory limit is a restart for memory
    const stop = ctx.dataDir ? lifecycle.lastStop(path.join(ctx.dataDir, "last-stop.json")) : null;
    if (stop && stop.at && now - Date.parse(stop.at) < 86400000 && /SIGINT|SIGTERM|shutdown/.test(String(stop.signal)) && stop.rssMB >= limit * 0.85) {
      status = "warn";
      parts.push(`the last restart (${ago(stop.at, now)}) came when it used ${stop.rssMB} MB after ${stop.upS} s — pm2's memory limit`);
      hint = "See how often:  pm2 describe vinaytiwari   ·   grep -c max-memory-restart ~/.pm2/pm2.log";
    }
    // the memory governor (server/memory.js): shedding caches or holding heavy work back when memory is tight
    if (ctx.memory && typeof ctx.memory.status === "function") {
      const g = ctx.memory.status();
      if (g.level !== "normal") {
        status = "warn";
        parts.push(`memory is ${g.level} (${Math.round(g.share * 100)}% of the limit): caches dropped, heavy jobs waiting${g.level === "critical" ? "; outside market hours the server restarts itself cleanly" : ""}`);
      }
      const planned = (g.events || []).find((e) => e.kind === "restart");
      if (planned) parts.push(`the server restarted itself for memory ${ago(planned.at, now)} (planned, outside market hours)`);
    }
    // automatic training the server did not live through (server/train-guard.js): now paused rather than looping
    const stuck = ctx.trainGuard && typeof ctx.trainGuard.troubles === "function" ? ctx.trainGuard.troubles() : [];
    for (const t of stuck) {
      status = "warn";
      parts.push(`automatic ${t.id.replace("-", " ")} did not finish ${t.died === 1 ? "once" : `${t.died} times in a row`} (the server stopped during it)${t.waiting && t.until ? `; tried again in about ${Math.max(1, Math.round((Date.parse(t.until) - now) / 60000))} min` : "; it may run again now"}`);
    }
    // pm2 passes its own facts in the environment: how often it has restarted this app
    const pm2 = lifecycle.pm2Facts();
    parts.push(pm2 ? `pm2 restarts so far: ${pm2.restarts ?? "?"}` : "not run by pm2");
    // the last crash this process's predecessor wrote down before it left (server/lifecycle.js)
    const crash = ctx.dataDir ? lifecycle.lastCrash(path.join(ctx.dataDir, "last-crash.json")) : null;
    if (crash && crash.at && now - Date.parse(crash.at) < 86400000) {
      status = "warn";
      parts.push(`last crash ${ago(crash.at, now)}: ${String(crash.message).slice(0, 140)} (restarted automatically)`);
      hint = "See what happened:  pm2 logs --err --lines 100";
    }
    const st = lifecycle.stats;
    if (st.stalls.count && st.stalls.date === istDate(now)) {
      parts.push(`event loop blocked ${st.stalls.count}× today, longest ${(st.stalls.maxMs / 1000).toFixed(1)} s${st.stalls.maxIn ? ` while ${st.stalls.maxIn} ran` : ""}${st.stalls.maxMade ? ` (${st.stalls.maxMade})` : ""}`);
      if (st.stalls.maxMs >= 10000) status = "warn";
    }
    if (st.rejections.count) parts.push(`${st.rejections.count} unhandled promise rejection${st.rejections.count === 1 ? "" : "s"} logged since the start`);
    return { status, detail: `${parts.join(" · ")}.`, ...(hint ? { hint } : {}) };
  });
  await check("database", "Platform", "Database", async () => {
    const docs = ctx.docs;
    const kind = docs && docs.kind === "mongodb" ? `MongoDB${/^[\d.]{3,12}$/.test(docs.version || "") ? ` ${docs.version}` : ""}` : "files";
    const probe = { at: new Date(now).toISOString() };
    // 30 Dec 2026: MongoDB itself is written to and read from. read() answers from memory, so the check passed with the database gone.
    if (typeof docs.probe === "function") {
      const wait = typeof docs.unsaved === "function" ? docs.unsaved() : null;
      const held = wait ? ` ${wait.names.length} record${wait.names.length === 1 ? " waits" : "s wait"} to be saved since ${ago(new Date(wait.since).toISOString(), now)} (${wait.error}).` : "";
      const good = await deadline(docs.probe(probe.at), 5000, "the database").catch((err) => err);
      if (good !== true) return { status: "error", detail: `${kind}: a record could not be written and read back${good && good.message ? ` (${good.message})` : ""}. What is shown comes from memory.${held}` };
      return { status: wait ? "warn" : "ok", detail: `${kind}: a record was written to the database and read back just now.${held}` };
    }
    docs.write("health/probe.json", probe);
    const back = docs.read("health/probe.json", null);
    if (!back || back.at !== probe.at) return { status: "error", detail: `Writing and reading back a record (${kind}) failed.` };
    if (docs.lastError) return { status: "warn", detail: `${kind}: works now, but a write failed earlier — ${docs.lastError}` };
    return { status: "ok", detail: `${kind}: a record was written and read back just now.` };
  });
  await check("disk", "Platform", "Disk space", () => {
    if (!fs.statfsSync || !ctx.dataDir) return null;
    const s = fs.statfsSync(ctx.dataDir);
    const free = (s.bavail * s.bsize) / 1073741824;
    return { status: free < 0.2 ? "error" : free < 1 ? "warn" : "ok", detail: `${free.toFixed(1)} GB free where the data is kept.` };
  });
  await check("https", "Platform", "HTTPS and proxy", () => {
    const local = /^(localhost|127\.|\[?::1\]?)(:|$)/.test(host);
    if (local) return { status: "ok", detail: "Running locally (HTTPS is not needed here)." };
    return secure ? { status: "ok", detail: "The app sees HTTPS: secure cookies and HSTS are on." } : { status: "warn", detail: "The app does not see HTTPS, so cookies lack the Secure flag and HSTS is not sent.", hint: "Check TRUST_PROXY in deploy/ecosystem.config.cjs and that nginx sends X-Forwarded-Proto." };
  });
  await check("signin", "Platform", "Google sign-in", () => (ctx.googleConfigured() ? { status: "ok", detail: "Set up." } : { status: "error", detail: "Not set up: nobody can sign in.", hint: "Open Google sign-in under Settings." }));

  /* ---------------------------------------------------------------- market data */
  const market = ctx.market;
  const today = istDate(now);
  const minute = Math.floor(((now + IST) % 86400000) / 60000);
  const tradingDay = NH.isTradingDay(today);
  const deskHours = tradingDay && minute >= 9 * 60 && minute < 15 * 60 + 30;
  await check("zerodha", "Market data", "Zerodha connection", () => {
    const st = market.status();
    if (st.mode === "kite") return { status: "ok", detail: `Connected${st.kite && st.kite.user ? ` as ${st.kite.user}` : ""} until ${st.kite && st.kite.expiresAt ? new Date(st.kite.expiresAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "6 AM"}.` };
    if (st.mode === "demo") return { status: "warn", detail: "Demo data is on: no real prices.", hint: "Log in to Kite on the Desk." };
    if (st.kite && st.kite.configured) return { status: deskHours ? "error" : "warn", detail: `Set up but not logged in today (the session ends at 6 AM every day).${deskHours ? " The market is open: no live price, call or alert works until you log in." : ""}`, hint: "Press Log in to Kite on the Desk." };
    return { status: "off", detail: "Not set up.", hint: "Zerodha setup on the Desk." };
  });
  await check("stream", "Market data", "Live price stream", () => {
    const t = market.ticker;
    if (!t) return { status: "off", detail: "Not used on this server." };
    const s = t.state;
    // in the session the age of the newest tick decides, not the connection's word (30 Dec 2026: a silent stream said "streaming")
    if (deskHours && minute >= 9 * 60 + 15 && s !== "denied" && s !== "idle" && s !== "off" && t.refs && t.refs.size) {
      const from = Math.max(t.tickAt || t.firstAt || 0, Date.parse(`${today}T09:15:00+05:30`));
      const age = Math.max(0, Math.round((now - from) / 1000));
      const quiet = t.status ? t.status().silent || 0 : 0;
      if (market.looksClosed === today) return { status: "warn", detail: "The exchange looks closed: nothing has traded since 9:15 and NIFTY 50 still stands at its last session." };
      if (age > 20) return { status: age > 60 ? "error" : "warn", detail: `No price has come in for ${age < 120 ? `${age} s` : `${Math.round(age / 60)} min`}${s === "live" ? ", though the connection is open" : "; it is reconnecting by itself"}.`, hint: age > 60 ? "Check that Kite works; if it does, log in to Kite again on the Desk." : undefined };
      if (s === "live") return { status: "ok", detail: `Prices are streaming: the newest came ${age} s ago.${quiet ? ` ${quiet} instrument${quiet === 1 ? " is" : "s are"} silent and read from Zerodha instead.` : ""}` };
    }
    if (s === "live") return { status: "ok", detail: "Connected." };
    if (s === "idle" || s === "off") return { status: market.mode() === "kite" ? "ok" : "off", detail: s === "idle" ? "Ready; it connects when a page asks for prices." : "Waiting for a Zerodha session." };
    if (s === "connecting") return { status: "ok", detail: "Connecting…" };
    if (s === "denied") return { status: "error", detail: "Zerodha refused the stream: the session has expired or was closed.", hint: "Log in to Kite again." };
    return { status: "warn", detail: "The stream dropped and is reconnecting by itself." };
  });
  await check("universe", "Market data", "Screener history (Nifty 500)", () => {
    const st = market.screenerStatus ? market.screenerStatus() : null;
    const u = st && (/** @type {{ universe?: typeof st }} */ (/** @type {object} */ (st)).universe || st);
    if (!u || !u.ready) return { status: "warn", detail: "Not downloaded yet: the RSI search and the custom scanner need it.", hint: "Screener → Download the Nifty 500." };
    if (u.job && u.job.running) return { status: "ok", detail: `Downloading: ${u.job.done} of ${u.job.total}.` };
    // the RSI search can use closes one session old (the live quote brings the last one); older ones it refuses
    const old = !u.through || (u.wanted && u.through < NH.prevTradingDay(u.wanted));
    const how = u.last && u.last.at ? ` Last download ${u.last.at.slice(0, 16).replace("T", " ")} UTC: ${u.last.read} read, ${u.last.unread} not${u.last.error ? ` (${u.last.error})` : ""}.` : "";
    return { status: old ? "warn" : "ok", detail: `${u.symbols} stocks, daily closes to ${u.through || "?"}.${old ? ` The last session was ${u.wanted}: the RSI search leaves them out until they are read again (by itself while Zerodha is connected).` : ""}${how}` };
  });
  await check("alerts", "Market data", "Price alerts (server watch)", () => {
    const w = ctx.alertWatch ? ctx.alertWatch.status() : null;
    if (!w) return { status: "off", detail: "Not running on this server." };
    const waiting = market.alerts().alerts.filter((/** @type {{ firedAt?: string | null }} */ a) => !a.firedAt).length;
    if (!w.running) return { status: "warn", detail: `The watcher is stopped; ${waiting} alert(s) waiting are checked only while a terminal is open.` };
    if (w.error) return { status: "warn", detail: `Last look ${ago(w.at, now)} failed: ${w.error}` };
    if (w.unsent) return { status: "warn", detail: `${w.unsent} alert message${w.unsent === 1 ? " has" : "s have"} not reached the phone yet and ${w.unsent === 1 ? "is" : "are"} tried again; the bell in the app shows them.` };
    return { status: "ok", detail: `${waiting} waiting · watched on the live prices, and every 15 s by the day's high and low, in market hours${w.at ? ` · last look ${ago(w.at, now)}` : ""}.` };
  });
  await check("holidays", "Market data", "Holiday calendars", () => {
    const n = ctx.holidays ? ctx.holidays.snapshot().nasdaq : null;
    let india = "NSE/BSE list is checked by hand";
    // NSE's own list (23 Nov 2026): read every six hours; the trading-day rules use it once a copy is in.
    const nse = ctx.nseHolidays ? ctx.nseHolidays.snapshot() : null;
    if (nse) {
      const years = Object.keys(nse.years || {});
      const differs = (nse.verify || []).filter((v) => v.status === "differs").map((v) => v.year);
      if (!years.length) india = `NSE's own list not read yet${nse.lastError ? ` (${nse.lastError})` : ""}; the built-in table is in use`;
      else india = `NSE ${years.join(", ")} read from NSE ${ago(nse.lastSuccessAt, now)}${nse.lastError ? ` (the last check failed: ${nse.lastError}; the last good copy is kept)` : ""}${differs.length ? ` · NSE's list differs from the built-in table for ${differs.join(", ")} (NSE's is used)` : " · matches the built-in table"}`;
      if (nse.lastError && !years.length && !n) return { status: "warn", detail: india };
    }
    // the exchanges publish next year's list in the second half of December: from the 24th a missing one is said
    const ist = new Date(now + 5.5 * 3600 * 1000);
    const next = ist.getUTCFullYear() + 1;
    if (ist.getUTCMonth() === 11 && ist.getUTCDate() >= 24 && !NH.known(`${next}-06-15`)) return { status: "warn", detail: `The ${next} trading-holiday list is not in yet: until it is, only the closures that never change are known for ${next}. ${india}.` };
    const muhurat = NH.muhuratWithoutHours(today);
    if (muhurat) return { status: "warn", detail: `The hours of the Muhurat session on ${muhurat} are not entered yet: until they are, the desk takes that day for shut. ${india}.`, hint: "Enter them from the exchange's circular in server/market/nse-holidays.js (HOURS)." };
    if (!n) return { status: "ok", detail: india };
    // the American list is a courtesy (its calendar page): it never makes an NSE desk's check yellow
    if (n.lastError) return { status: "ok", detail: `${india}. The American list could not be checked (${n.lastError}): the copy already here is used.` };
    return { status: "ok", detail: `NASDAQ checked ${ago(n.lastSuccessAt, now)}. ${india}.` };
  });

  // What comes from NSE's own site (30 Dec 2026): each with its last good read. A feed that stopped weeks ago was seen only by its absence.
  const FEEDS = "Data from NSE's site";
  const daysOld = (/** @type {string} */ iso) => (now - Date.parse(iso)) / 86400000;
  const lastSession = tradingDay && minute >= 21 * 60 ? today : NH.prevTradingDay(today); // the day files are out by the evening
  if (ctx.nseHolidays) {
    await check("feed-holidays", FEEDS, "Trading holidays", () => {
      const n = ctx.nseHolidays.snapshot();
      if (!n.lastSuccessAt) return { status: "warn", detail: `Never read${n.lastError ? ` (${n.lastError})` : ""}: the built-in list is used.` };
      // asked on weekdays after the close: a week without an answer is more than a long weekend
      return { status: daysOld(n.lastSuccessAt) > 7 ? "warn" : "ok", detail: `Last good read ${ago(n.lastSuccessAt, now)}${n.lastError ? ` · the last try failed: ${n.lastError}` : ""}.` };
    });
  }
  if (ctx.filings && ctx.filings.fetch) {
    await check("feed-filings", FEEDS, "Company filings and deals", () => {
      const st = ctx.filings.status();
      // read every five minutes from 6 AM to 11 PM
      const awake = minute >= 6 * 60 + 30 && minute < 23 * 60;
      const feeds = st.feeds.map((f) => ({ ...f, old: !f.good || now - Date.parse(f.good) > 2 * 3600000 }));
      const old = awake ? feeds.filter((f) => f.old) : [];
      const newest = feeds.map((f) => f.good).filter(Boolean).sort().pop();
      return { status: old.length ? "warn" : "ok", detail: `${st.items} kept · last good read ${ago(newest, now)}${old.length ? ` · not read for two hours: ${old.map((f) => `${f.label} (${f.good ? ago(f.good, now) : "never"}${f.error ? `, ${f.error}` : ""})`).join("; ")}` : ""}.` };
    });
  }
  if (ctx.delivery && ctx.delivery.fetch) {
    await check("feed-delivery", FEEDS, "Delivery figures", () => {
      const st = ctx.delivery.status();
      if (!st.newest) return { status: "warn", detail: `None read yet${st.error ? ` (${st.error})` : ""}.` };
      const old = st.newest < NH.prevTradingDay(lastSession); // one day late is NSE's own pace
      return { status: old ? "warn" : "ok", detail: `Newest day ${st.newest}${st.checkedAt ? ` · checked ${ago(st.checkedAt, now)}` : ""}${st.error ? ` · last error ${st.error}` : ""}.` };
    });
  }
  if (ctx.setup && ctx.setup.state && ctx.setup.timer) {
    const st = ctx.setup.state;
    /** @type {Record<string, string>} */ const at = st.times || {};
    /** @type {Record<string, string>} */ const err = ctx.setup.errors || {};
    await check("feed-ban", FEEDS, "F&O ban list", () => {
      const has = Boolean(st.ban && st.ban.date === today);
      const late = tradingDay && minute >= 9 * 60 && !has;
      return { status: late ? "warn" : "ok", detail: `${has ? `Today's list is in (${(st.ban.symbols || []).length} banned)` : st.ban ? `The newest list is for ${st.ban.date}` : "None read yet"} · last good read ${ago(at.ban, now)}${err.ban ? ` · last error: ${err.ban}` : ""}.${late ? " No stock can be marked as banned today." : ""}` };
    });
    await check("feed-flows", FEEDS, "FII and DII figures", () => {
      const day = st.flows && st.flows.date ? new Date(Date.parse(`${st.flows.date} UTC`)).toISOString().slice(0, 10) : "";
      const old = !day || day < NH.prevTradingDay(lastSession);
      return { status: old ? "warn" : "ok", detail: `${day ? `Newest day ${day}` : "None read yet"} · last good read ${ago(at.flows, now)}${err.flows ? ` · last error: ${err.flows}` : ""}.` };
    });
  }
  if (market && market.indexList && market.indexList.fetch) {
    await check("feed-indexes", FEEDS, "Index lists", () => {
      const list = /** @type {NonNullable<typeof market.indexList>} */ (market.indexList);
      const all = list.catalog().map((/** @type {CatalogRow} */ c) => list.status(c.id));
      // each is read again when it is a week old and used; a list nobody opens keeps its age
      const old = all.filter((/** @type {StatusOut} */ x) => ["nifty50", "nifty100", "nifty500"].includes(x.id) && (!x.fetchedAt || daysOld(x.fetchedAt) > 14));
      const dates = all.map((/** @type {StatusOut} */ x) => x.fetchedAt).filter(Boolean).sort();
      return { status: old.length ? "warn" : "ok", detail: `${dates.length} of ${all.length} read from NSE${dates.length ? `, the newest ${ago(dates[dates.length - 1], now)}` : ""}${old.length ? ` · ${old.map((/** @type {StatusOut} */ x) => `${x.index}: ${x.fetchedAt ? ago(x.fetchedAt, now) : `the list of ${x.asOf} that came with the site`}`).join("; ")}` : ""}.` };
    });
  }

  // 1 Jan 2027: the 5-minute candles built from live prices, set against Zerodha's own when those are read (server/scanner.js _checkFeed)
  await check("live-candles", "Market data", "Live candles against Zerodha's own", () => {
    const f = ctx.scanner && ctx.scanner.feed;
    if (!f || !f.n) return { status: "ok", detail: "Nothing to compare yet: it starts about twenty minutes into the session." };
    const pct = (/** @type {number} */ x) => `${Math.round((1 - x / f.n) * 1000) / 10}%`;
    const worst = Math.max(f.close, f.high, f.low) / f.n;
    return { status: f.n >= 100 && worst > 0.1 ? "warn" : "ok", detail: `${f.day}: ${f.n} candles compared · right within 0.05%: close ${pct(f.close)}, high ${pct(f.high)}, low ${pct(f.low)} · volume within a tenth ${pct(f.volume)}${f.missing ? ` · ${f.missing} that Zerodha does not have` : ""}. Zerodha's own take their place at each read.` };
  });

  // exchange time (23 Nov 2026): how far this server's clock is from true time, as the time servers say
  await check("clock", "Market data", "Exchange time (IST)", () => {
    const c = ctx.exchangeClock ? ctx.exchangeClock.status() : null;
    if (!c) return { status: "off", detail: "Not running on this server." };
    if (c.source !== "ntp") return { status: "warn", detail: `Pages use this server's own clock: no time server has answered yet${c.lastError ? ` (${c.lastError})` : ""}.` };
    return { status: Math.abs(c.offsetMs) > 2000 ? "warn" : "ok", detail: `This server's clock is ${Math.round(Math.abs(c.offsetMs))} ms ${c.offsetMs >= 0 ? "behind" : "ahead of"} true time (±${c.accuracyMs} ms); every page is corrected by it · checked ${ago(c.syncedAt, now)}.` };
  });

  /* ---------------------------------------------------------------- AI */
  const ai = ctx.ai;
  await check("ai", "AI", "AI company in use", () => {
    const st = ai.status();
    if (!st.configured) return { status: "off", detail: "No key for the company in use: AI features are idle (everything else works).", hint: "AI settings." };
    const t = st.lastTest;
    if (t && t.ok === false) return { status: "error", detail: `${st.providerName} · ${st.modelName || st.model}: the last key test failed — ${t.message}`, hint: "AI settings → Test." };
    return { status: "ok", detail: `${st.providerName} · ${st.modelName || st.model}${t && t.at ? ` · key tested ${ago(t.at, now)}` : ""}.` };
  });
  await check("chain", "AI", "Default model & fallbacks", () => {
    const d = ai.defaultModel();
    const chain = ai.modelChain();
    if (!d.ready && !chain.length) return { status: "off", detail: `No key for the default model (${d.company} · ${d.name}): AI Live / AI Research, TradeAI, Social Media, WhatsApp summaries and the brains use the desk's arithmetic only.`, hint: "AI settings → Default model → API key." };
    if (!d.ready) return { status: "warn", detail: `No key for the default model (${d.company} · ${d.name}): ${chain[0].name} (${chain[0].company}) stands in as a fallback.`, hint: "AI settings." };
    return { status: "ok", detail: `${d.company} · ${d.name}${chain.length > 1 ? ` · fallbacks: ${chain.slice(1).map((m) => m.name).join(", ")}` : ai.fallbackOn() ? " · no fallback key saved" : " · fallback off"}.` };
  });
  await check("brains", "AI", "AI brains", () => {
    const l = ai.brains.list();
    const on = l.brains.filter((/** @type {{ enabled?: boolean }} */ b) => b.enabled !== false).length;
    return { status: "ok", detail: `${on} on, ${l.brains.length - on} off · added automatically to the features in their scope.` };
  });
  await check("research", "AI", "Automatic research (8:45 & 4:00)", () => {
    const s = ctx.researchAuto.status();
    if (!s.enabled) return { status: "off", detail: "Switched off." };
    const last = (s.history || [])[0];
    return { status: "ok", detail: `On${s.withAi ? ", with AI notes" : ", data only"}${last ? ` · last run ${ago(last.at || last.finishedAt || last.startedAt, now)}` : ""}.` };
  });

  /* ---------------------------------------------------------------- the automation brains */
  const daysSince = (/** @type {string | undefined} */ date) => (date ? Math.round((Date.parse(istDate(now)) - Date.parse(date)) / 86400000) : null);
  if (ctx.supervisor) {
    await check("supervisor", "Automation brains", "Automation supervisor", () => {
      const st = ctx.supervisor.status();
      const behind = st.duties.filter((d) => d.state !== "ok");
      if (st.running) return { status: "ok", detail: `Catching up now: ${st.duties.find((d) => d.id === /** @type {Running} */ (st.running).id)?.name || st.running.id} (${st.running.reason}).` };
      if (!behind.length) return { status: "ok", detail: `Nothing is behind: ${st.duties.length} duties checked every minute.` };
      const failed = behind.filter((d) => d.state === "failed");
      return { status: failed.length ? "warn" : "ok", detail: `${behind.length} behind — ${behind.map((d) => `${d.name}: ${d.reason}${d.state === "waiting" ? " (waits for the market to close)" : d.lastError ? ` (last try failed: ${d.lastError})` : ""}`).join("; ")}.`, hint: failed.length ? "/vdesk → Automation shows each try." : undefined };
    });
  }
  if (ctx.dailyCheck) {
    const d = ctx.dailyCheck.view();
    await check("daily-morning", "Daily check", "Ready to trade? (8:50 AM)", () => {
      const m = d.morning;
      if (!m) return { status: "ok", detail: "The first check comes on the next trading day at 8:50 AM." };
      const bad = m.checks.filter((/** @type {Stored} */ c) => !c.ok);
      return { status: m.date === istDate(now) && bad.length ? "warn" : "ok", detail: `${m.date}: ${bad.length ? bad.map((/** @type {Stored} */ c) => `${c.name}: ${c.text}`).join("; ") : "everything was ready"}.${m.notes.length ? ` ${m.notes.join(". ")}.` : ""}`, hint: bad.length ? bad.map((/** @type {Stored} */ c) => c.fix).filter(Boolean).join(". ") || undefined : undefined };
    });
    await check("daily-evening", "Daily check", "Did the forecasts keep their promises? (7 PM)", () => {
      const e = d.evening;
      if (!e) return { status: "ok", detail: "The first check comes at 7 PM after the next session." };
      const bad = e.rows.filter((/** @type {ReadEveningRow} */ r) => r.verdict === "broken");
      return { status: bad.length ? "warn" : "ok", detail: `To ${e.date}. ${e.rows.map((/** @type {ReadEveningRow} */ r) => `${r.name}: ${r.text}`).join(" ")}`, hint: bad.length ? `Do not lean on ${bad.map((/** @type {ReadEveningRow} */ r) => r.name).join(", ")} until it recovers.` : undefined };
    });
  }
  if (ctx.recorder) {
    await check("recorder", "Automation brains", "Market recorder", () => {
      const st = ctx.recorder.status();
      const kept = `${st.stored.sessions} session${st.stored.sessions === 1 ? "" : "s"} stored${st.stored.to ? ` (to ${st.stored.to})` : ""}`;
      if (st.state === "needs-zerodha") return { status: "warn", detail: `The market is open and nothing is being recorded: ${st.detail}. ${kept}.`, hint: "Log in to Kite; the minutes missed cannot be read afterwards." };
      if (st.state === "recording") {
        const t = st.today;
        if (!t || !t.taken) return { status: st.error ? "warn" : "ok", detail: st.error ? `No reading has come back yet: ${st.error}` : "Starting: the first reading is on its way." };
        const share = t.expected ? t.taken / t.expected : 1;
        return { status: st.error || share < 0.8 ? "warn" : "ok", detail: `Recording: ${t.taken} of ${t.expected} minutes read today for ${t.stocks} stocks and ${t.futures} futures${st.error ? ` · last problem: ${st.error}` : ""}. ${kept}.` };
      }
      const l = st.learner;
      return { status: "ok", detail: `Standing by (${st.detail}). ${kept}; order book and open interest: ${l.days} session${l.days === 1 ? "" : "s"} learned, ${l.on ? "in use" : "not in use yet"}.` };
    });
  }
  if (ctx.vault) {
    await check("backup", "Automation brains", "Backups", () => {
      const v = ctx.vault.status();
      if (!v.settings.auto) return { status: "off", detail: v.last ? `Automatic backups are off; the newest is from ${v.last.at.slice(0, 10)}.` : "Automatic backups are off and none has been made.", hint: "/vdesk → Data & backups." };
      if (v.error) return { status: "warn", detail: `The last backup failed: ${v.error}`, hint: "/vdesk → Data & backups → Back up now." };
      if (!v.last) return { status: "ok", detail: "On: the first backup is made after the market closes." };
      const age = Math.round((now - Date.parse(v.last.at)) / 3600000);
      const t = v.rehearsal;
      const bad = t && !t.ok;
      const tried = !t ? "It has not been opened and read yet (done about once a week)." : `${bad ? "Opening it FAILED" : "Last opened and read"} ${ago(t.at, now)}: ${t.text}.`;
      return {
        status: bad ? "error" : age > 72 || (t && now - Date.parse(t.at) > 15 * 86400000) ? "warn" : "ok",
        detail: `Newest backup ${age < 1 ? "under an hour" : `${age} h`} ago (${Math.round(v.last.bytes / 1024)} KB); ${v.backups.length} kept. ${tried} They are on this server's own disk: a lost disk takes them along, so download one now and then.`,
        hint: age > 72 ? "It is made in quiet hours once the other duties have caught up: see /vdesk → Automation." : "/vdesk → Data & backups → Download.",
      };
    });
  }
  if (ctx.clone) {
    await check("full-backup", "Automation brains", "Whole backup, 11:00 PM", () => {
      const v = ctx.clone.ops();
      if (v.standby) return { status: "warn", detail: "This server is in standby: it sends no automatic order, stop, message or copy.", hint: "/vdesk → Data & backups." };
      if (!v.ready) return { status: "off", detail: "Not set up: it needs a backup passphrase.", hint: "/vdesk → Data & backups → Backup Database." };
      if (!v.night) return { status: "ok", detail: "On: the first one is made at 11:00 PM." };
      const late = now - Date.parse(`${v.night.date}T17:30:00Z`) > 34 * 3600000;
      if (!v.night.ok || late) return { status: "warn", detail: late ? `The last whole backup belongs to ${v.night.date}.` : `The backup of ${v.night.date} is not complete.`, hint: "/vdesk → Data & backups says why." };
      return { status: "ok", detail: `Made on ${v.night.date}${v.night.drive ? ", and its copy in Google Drive checked" : "; kept on this server only: connect Google Drive for a copy"}.` };
    });
  }
  if (ctx.horizon) {
    await check("horizon", "Automation brains", "15-minute forecaster", () => {
      const b = ctx.horizon.board();
      if (b.job && b.job.error && b.job.finishedAt) return { status: "warn", detail: `The last learning run failed: ${b.job.error}`, hint: "Record → Forecasts → Learn from all history." };
      if (b.job && !b.job.finishedAt) return { status: "ok", detail: `Learning now: ${b.job.phase} — ${b.job.done} of ${b.job.total} stocks.` };
      if (!b.trained) {
        const h = b.history;
        return { status: h && h.stocks >= 30 ? "warn" : "off", detail: h ? `Not trained yet; ${h.stocks} of ${h.expected} stocks' history is stored. It trains by itself once 30 are stored.` : "Not trained yet: it needs the paper robot's stored history (Zerodha connected).", hint: "Paper trading downloads the history; then Record → Forecasts." };
      }
      const h15 = (b.validation?.horizons || []).find((/** @type {Stored} */ x) => x.h === 3) || {};
      const stale = daysSince(b.learning.lastDate);
      const live = b.live && b.live.n ? ` · ${b.live.n} live forecasts scored` : "";
      return { status: stale !== null && stale > 5 ? "warn" : "ok", detail: `${/** @type {number} */ (b.learning.examples).toLocaleString("en-IN")} examples · tested 15 min ahead: direction ${h15.dirAcc != null ? Math.round(h15.dirAcc * 1000) / 10 + "%" : "—"}, band held ${h15.coverage != null ? Math.round(h15.coverage * 100) + "%" : "—"} · learned to ${b.learning.lastDate}${Number(stale) > 5 ? " — it has not learned for " + stale + " days" : ""}${live}.`, hint: Number(stale) > 5 ? "Record → Forecasts → Learn new sessions." : undefined };
    });
  }
  if (ctx.openForecast) {
    await check("openfc", "Automation brains", "Opening-price forecast", () => {
      const L = ctx.openForecast.learned();
      const waiting = ctx.openForecast.board().waiting;
      if (!L || !L.n) return { status: "ok", detail: `Learning starts with the first scored open${waiting ? ` (${waiting} forecast${waiting === 1 ? "" : "s"} waiting for their open)` : ""}.` };
      const miss = L.stats && L.stats.avgMissPct != null ? ` · average miss ${L.stats.avgMissPct}%` : "";
      return { status: "ok", detail: `${L.n} opens scored and learned from${miss}${L.updatedAt ? ` · last learned ${ago(L.updatedAt, now)}` : ""}.` };
    });
  }
  if (ctx.autopilot) {
    await check("autopilot", "Automation brains", "Autopilot (playbooks, events, proposals)", () => {
      const s = ctx.autopilot.settings();
      if (!s.on) return { status: "off", detail: "Switched off (Now → Automatic systems)." };
      return { status: s.capital || s.practice ? "ok" : "warn", detail: s.capital ? "On: playbooks, events and graded proposals (never orders)." : s.practice ? "On, practising on play money: no trading capital is set, so its proposals open no order ticket." : "On, but no trading capital is set: every proposal is refused until it is.", hint: s.capital || s.practice ? undefined : "Now → Automatic systems." };
    });
  }
  if (ctx.robot) {
    await check("robot", "Automation brains", "Paper robot and the NIFTY 100 history", () => {
      const v = ctx.robot.historyView();
      if (!v || v.available === false) return { status: "off", detail: v && v.reason ? v.reason : "Needs the Zerodha connection." };
      if (v.running || v.busy) return { status: "ok", detail: `Reading the history: ${v.stocks} of ${v.expected} stocks stored.` };
      return { status: v.upToDate ? "ok" : v.stocks ? "warn" : "off", detail: `${v.stocks} of ${v.expected} stocks · ${v.sessions} sessions stored (${v.from || "?"} to ${v.to || "?"})${v.upToDate ? " · up to date" : " · not yet up to date with the last session"}.`, hint: v.upToDate ? undefined : "It tops up by itself each evening while Zerodha is connected." };
    });
  }

  /* ---------------------------------------------------------------- trading and records */
  await check("trading", "Trading", "Trading switch and risk guard", () => {
    const st = ctx.trading.status();
    const lock = st.riskLock && st.riskLock.day === istDate(now) ? st.riskLock : null;
    if (lock) return { status: "warn", detail: `Trading ${st.enabled ? "ON" : "OFF"} · the risk guard locked today${owner ? `: ${lock.reason}` : "."}` };
    return { status: "ok", detail: `Trading ${st.enabled ? "ON" : "OFF"} · risk guard ${st.risk && st.risk.enabled ? "on" : "off"}.` };
  });
  await check("analysis", "Trading", "Trade Analysis (3:45 PM)", () => {
    // 1 Jan 2027: every day is saved by itself and there is no switch (3 Dec 2026); the check still asked for the old one, and
    // said "switched off" while every day was being saved
    const s = ctx.analysis.settings();
    const last = ctx.analysis.lastDay();
    return { status: "ok", detail: `Every trading day is saved by itself at 3:45 PM${s.withAi ? ", with the AI write-up" : ""} · ${last ? `last saved: ${last}` : "no day saved yet"}.` };
  });
  await check("guardian", "Trading", "Trailing stops", () => {
    const g = ctx.riskGuardian ? ctx.riskGuardian.pulse() : null;
    if (!g) return { status: "off", detail: "Not set up." };
    const on = Boolean(ctx.trading.status().enabled);
    if (!g.sends) return { status: on ? "warn" : "off", detail: g.mode === "paper" ? "Paper: stops are worked out and not placed." : "Switched OFF: a new position gets no stop.", hint: "Controls, on the home page: Trailing stop on every position." };
    const name = g.mode === "live" ? "Live" : "On";
    if (g.standby) return { status: "warn", detail: `${name}, but another server holds the trading lease: this one places nothing.` };
    if (g.market && !(Number(g.lookedAt) > now - 30000)) return { status: "error", detail: `${name}, but it has not looked at the positions for more than 30 seconds.` };
    if (owner && g.refused && g.bare) return { status: "error", detail: `A stop could not be placed (${g.refused.code}). The position is watched from here; look at Positions, and protect it in Kite.` };
    return { status: "ok", detail: on ? `${name}: a stop follows every open intraday position.` : `${name}, waiting for the Trading switch.` };
  });
  await check("paper", "Trading", "Paper trading", () => {
    const s = ctx.paper.status();
    return { status: s.auto ? "ok" : "off", detail: s.auto ? `Auto mode on since ${ago(s.autoSince, now)}.` : "Auto mode is off (start it in Paper when you want)." };
  });

  /* ---------------------------------------------------------------- messages */
  await check("telegram", "Messages", "Telegram", () => {
    const s = ctx.notifier.status();
    if (!s.configured) return { status: "off", detail: "Not set up." };
    if (s.lastError) return { status: "warn", detail: `Set up, but the last message failed: ${s.lastError}` };
    return { status: "ok", detail: `Set up${s.lastSent ? ` · last message ${ago(s.lastSent, now)}` : " · nothing sent yet"}.` };
  });
  await check("mail-digest", "Messages", "E-mail updates", () => {
    const mail = ctx.notifier.status().mail; // read inside the check: a fault here must not take the whole list with it
    if (!mail || !mail.ready) return { status: "off", detail: "No mail server is set up.", hint: "Fill it in under Email & sign-in; the hourly e-mails then begin by themselves." };
    if (!mail.on) return { status: "off", detail: "Set up, switched off." };
    if (mail.lastError) return { status: "warn", detail: `The last e-mail was not taken; it is tried again and ${mail.waiting} message${mail.waiting === 1 ? "" : "s"} wait. The reason stands under Alerts on your phone and by e-mail.` };
    return { status: "ok", detail: `On${mail.lastSent ? ` · last sent ${ago(mail.lastSent, now)}` : " · nothing sent yet"} · next ${mail.next}.` };
  });
  if (ctx.whatsapp) {
    await check("whatsapp", "Messages", "WhatsApp Trading", () => {
      const s = ctx.whatsapp.status();
      if (!s.configured) return { status: "off", detail: "Not set up." };
      if (!s.enabled) return { status: "off", detail: "Set up, switched off." };
      if (s.lastError) return { status: "warn", detail: `On, but the last message failed: ${s.lastError}` };
      return { status: "ok", detail: `On · updates every ${s.every} min in market hours${s.lastSent ? ` · last sent ${ago(s.lastSent, now)}` : ""}${s.lastReceived ? ` · last command ${ago(s.lastReceived, now)}` : ""}.` };
    });
  }

  /** @type {Record<string, number>} */ const rank = { error: 3, warn: 2, ok: 1, off: 0 };
  const worst = out.reduce((/** @type {string} */ w, /** @type {HealthCheck} */ c) => (rank[c.status] > rank[w] ? c.status : w), "ok");
  return {
    at: new Date(now).toISOString(),
    overall: worst === "off" ? "ok" : worst,
    counts: { ok: out.filter((/** @type {HealthCheck} */ c) => c.status === "ok").length, warn: out.filter((/** @type {HealthCheck} */ c) => c.status === "warn").length, error: out.filter((/** @type {HealthCheck} */ c) => c.status === "error").length, off: out.filter((/** @type {HealthCheck} */ c) => c.status === "off").length },
    checks: out,
  };
}

module.exports = { buildHealth, ago };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("./alert-watch").AlertWatch>} AlertWatch */
/** @typedef {InstanceType<typeof import("./analysis/service").DayAnalysis>} DayAnalysis */
/** @typedef {InstanceType<typeof import("./autopilot").Autopilot>} Autopilot */
/** @typedef {InstanceType<typeof import("./clock").ExchangeClock>} ExchangeClock */
/** @typedef {InstanceType<typeof import("./dailycheck").DailyCheck>} DailyCheck */
/** @typedef {InstanceType<typeof import("./docs").FileDocs>} FileDocs */
/** @typedef {InstanceType<typeof import("./filings").Filings>} Filings */
/** @typedef {InstanceType<typeof import("./holidays/nse-service").NseHolidayService>} NseHolidayService */
/** @typedef {InstanceType<typeof import("./holidays/service").HolidayService>} HolidayService */
/** @typedef {InstanceType<typeof import("./horizon").Horizon>} Horizon2 */
/** @typedef {InstanceType<typeof import("./market/delivery").DeliveryStore>} DeliveryStore */
/** @typedef {InstanceType<typeof import("./market/service").MarketService>} MarketService */
/** @typedef {InstanceType<typeof import("./memory").MemoryGovernor>} MemoryGovernor */
/** @typedef {InstanceType<typeof import("./notify").Notifier>} Notifier */
/** @typedef {InstanceType<typeof import("./open-forecast").OpenForecast>} OpenForecast */
/** @typedef {InstanceType<typeof import("./paper/service").PaperService>} PaperService */
/** @typedef {InstanceType<typeof import("./recorder").Recorder>} Recorder */
/** @typedef {InstanceType<typeof import("./research-auto").ResearchAuto>} ResearchAuto */
/** @typedef {InstanceType<typeof import("./robot/service").PaperRobot>} PaperRobot */
/** @typedef {InstanceType<typeof import("./setup").TradeSetup>} TradeSetup */
/** @typedef {InstanceType<typeof import("./supervisor").Supervisor>} Supervisor */
/** @typedef {InstanceType<typeof import("./trading/service").TradingService>} TradingService */
/** @typedef {InstanceType<typeof import("./vault").Vault>} Vault */
/** @typedef {InstanceType<typeof import("./whatsapp").WhatsAppService>} WhatsAppService */
/** @typedef {import("./types/records").Stored} ReadEveningRow */
/** @typedef {import("./market/indexlist").CatalogRow} CatalogRow */
/** @typedef {import("./market/indexlist").StatusOut} StatusOut */
/** @typedef {{ riskGuardian?: { pulse: () => { mode: string, sends: boolean, market: boolean, lookedAt: number | null, standby: boolean, bare: number, refused: { at: number, code: string } | null } } | null, scanner?: { feed: { day: string, n: number, close: number, high: number, low: number, volume: number, missing: number } | null }, now?: () => number, dailyCheck: DailyCheck, docs: Docs, dataDir: string, memory: MemoryGovernor, trainGuard: { troubles?: () => Trouble[] } | null, supervisor: Supervisor, recorder: Recorder, vault: Vault, clone: InstanceType<typeof import("./clone/service").CloneService>, horizon: Horizon2, openForecast: OpenForecast, autopilot: Autopilot, robot: PaperRobot, market: MarketService & { looksClosed?: string }, ai: AiService, trading: TradingService, analysis: DayAnalysis, paper: PaperService, researchAuto: ResearchAuto, notifier: Notifier, alertWatch: AlertWatch, whatsapp: WhatsAppService, holidays: HolidayService, nseHolidays: NseHolidayService, exchangeClock: ExchangeClock, filings: Filings, delivery: DeliveryStore, setup: TradeSetup, googleConfigured: () => boolean }} Ctx */
/** @typedef {{ id: string, name: string, direction: string | null, probability: number | null, range68: { low: number, high: number }, entry: { low: number, high: number } | null, stop: number | null, targets: object[], tradeable: boolean, proven: boolean, verdict: string, h?: number, tradeNote?: string, setup?: string }} Horizon */
/** @typedef {{ id: string, group: string, name: string, status: string, detail: string, hint?: string }} HealthCheck */
/** @typedef {{ status: string, detail: string, hint?: string }} Verdict */
/** @typedef {{ id: string, died: number, waiting?: boolean, until?: string | null }} Trouble */
/** @typedef {FileDocs & { probe?: (at: string) => Promise<boolean>, unsaved?: () => { names: string[], since: number, error: string } | null, lastError?: string, version?: string }} Docs the record store: files, or MongoDB */
/** @typedef {{ id: string }} Running */
/** @typedef {import("./types/records").Stored} Stored */
