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


const IST = 5.5 * 3600 * 1000;
const istDate = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const ago = (iso, now) => {
  if (!iso) return "never";
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "unknown";
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};

async function buildHealth(ctx, { secure = false, host = "", owner = true } = {}) {
  const now = ctx.now ? ctx.now() : Date.now();
  const out = [];
  const check = async (id, group, name, fn) => {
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
      parts.push(`event loop blocked ${st.stalls.count}× today, longest ${(st.stalls.maxMs / 1000).toFixed(1)} s${st.stalls.maxIn ? ` while ${st.stalls.maxIn} ran` : ""}`);
      if (st.stalls.maxMs >= 10000) status = "warn";
    }
    if (st.rejections.count) parts.push(`${st.rejections.count} unhandled promise rejection${st.rejections.count === 1 ? "" : "s"} logged since the start`);
    return { status, detail: `${parts.join(" · ")}.`, ...(hint ? { hint } : {}) };
  });
  await check("database", "Platform", "Database", () => {
    const docs = ctx.docs;
    const kind = docs && docs.kind === "mongodb" ? "MongoDB" : "files";
    const probe = { at: new Date(now).toISOString() };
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
  await check("zerodha", "Market data", "Zerodha connection", () => {
    const st = market.status();
    if (st.mode === "kite") return { status: "ok", detail: `Connected${st.kite && st.kite.user ? ` as ${st.kite.user}` : ""} until ${st.kite && st.kite.expiresAt ? new Date(st.kite.expiresAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "6 AM"}.` };
    if (st.mode === "demo") return { status: "warn", detail: "Demo data is on: no real prices.", hint: "Log in to Kite on the Desk." };
    if (st.kite && st.kite.configured) return { status: "warn", detail: "Set up but not logged in today (the session ends at 6 AM every day).", hint: "Press Log in to Kite on the Desk." };
    return { status: "off", detail: "Not set up.", hint: "Zerodha setup on the Desk." };
  });
  await check("stream", "Market data", "Live price stream", () => {
    const t = market.ticker;
    if (!t) return { status: "off", detail: "Not used on this server." };
    const s = t.state;
    if (s === "live") return { status: "ok", detail: "Ticks are streaming." };
    if (s === "idle" || s === "off") return { status: market.mode() === "kite" ? "ok" : "off", detail: s === "idle" ? "Ready; it connects when a page asks for prices." : "Waiting for a Zerodha session." };
    if (s === "connecting") return { status: "ok", detail: "Connecting…" };
    if (s === "denied") return { status: "error", detail: "Zerodha refused the stream: the session has expired or was closed.", hint: "Log in to Kite again." };
    return { status: "warn", detail: "The stream dropped and is reconnecting by itself." };
  });
  await check("universe", "Market data", "Screener history (Nifty 500)", () => {
    const st = market.screenerStatus ? market.screenerStatus() : null;
    const u = st && (st.universe || st);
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
    const waiting = market.alerts().alerts.filter((a) => !a.firedAt).length;
    if (!w.running) return { status: "warn", detail: `The watcher is stopped; ${waiting} alert(s) waiting are checked only while a terminal is open.` };
    if (w.error) return { status: "warn", detail: `Last look ${ago(w.at, now)} failed: ${w.error}` };
    return { status: "ok", detail: `${waiting} waiting · checked every 15 s in market hours${w.at ? ` · last look ${ago(w.at, now)}` : ""}.` };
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
    if (!n) return { status: "ok", detail: india };
    // the American list is a courtesy (its calendar page): it never makes an NSE desk's check yellow
    if (n.lastError) return { status: "ok", detail: `${india}. The American list could not be checked (${n.lastError}): the copy already here is used.` };
    return { status: "ok", detail: `NASDAQ checked ${ago(n.lastSuccessAt, now)}. ${india}.` };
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
    const on = l.brains.filter((b) => b.enabled !== false).length;
    return { status: "ok", detail: `${on} on, ${l.brains.length - on} off · added automatically to the features in their scope.` };
  });
  await check("research", "AI", "Automatic research (8:45 & 4:00)", () => {
    const s = ctx.researchAuto.status();
    if (!s.enabled) return { status: "off", detail: "Switched off." };
    const last = (s.history || [])[0];
    return { status: "ok", detail: `On${s.withAi ? ", with AI notes" : ", data only"}${last ? ` · last run ${ago(last.at || last.finishedAt || last.startedAt, now)}` : ""}.` };
  });

  /* ---------------------------------------------------------------- the automation brains */
  const daysSince = (date) => (date ? Math.round((Date.parse(istDate(now)) - Date.parse(date)) / 86400000) : null);
  if (ctx.supervisor) {
    await check("supervisor", "Automation brains", "Automation supervisor", () => {
      const st = ctx.supervisor.status();
      const behind = st.duties.filter((d) => d.state !== "ok");
      if (st.running) return { status: "ok", detail: `Catching up now: ${(st.duties.find((d) => d.id === st.running.id) || {}).name || st.running.id} (${st.running.reason}).` };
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
      const bad = m.checks.filter((c) => !c.ok);
      return { status: m.date === istDate(now) && bad.length ? "warn" : "ok", detail: `${m.date}: ${bad.length ? bad.map((c) => `${c.name}: ${c.text}`).join("; ") : "everything was ready"}.${m.notes.length ? ` ${m.notes.join(". ")}.` : ""}`, hint: bad.length ? bad.map((c) => c.fix).filter(Boolean).join(". ") || undefined : undefined };
    });
    await check("daily-evening", "Daily check", "Did the forecasts keep their promises? (7 PM)", () => {
      const e = d.evening;
      if (!e) return { status: "ok", detail: "The first check comes at 7 PM after the next session." };
      const bad = e.rows.filter((r) => r.verdict === "broken");
      return { status: bad.length ? "warn" : "ok", detail: `To ${e.date}. ${e.rows.map((r) => `${r.name}: ${r.text}`).join(" ")}`, hint: bad.length ? `Do not lean on ${bad.map((r) => r.name).join(", ")} until it recovers.` : undefined };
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
      return { status: age > 72 ? "warn" : "ok", detail: `Newest backup ${age < 1 ? "under an hour" : `${age} h`} ago (${Math.round(v.last.bytes / 1024)} KB); ${v.backups.length} kept on the server's disk.`, hint: age > 72 ? "It is made in quiet hours once the other duties have caught up: see /vdesk → Automation." : undefined };
    });
  }
  if (ctx.horizon) {
    await check("horizon", "Automation brains", "15-minute forecaster", () => {
      const b = ctx.horizon.board();
      if (b.job && b.job.error && b.job.finishedAt) return { status: "warn", detail: `The last learning run failed: ${b.job.error}`, hint: "Research → 15-minute forecaster → Learn from all history." };
      if (b.job && !b.job.finishedAt) return { status: "ok", detail: `Learning now: ${b.job.phase} — ${b.job.done} of ${b.job.total} stocks.` };
      if (!b.trained) {
        const h = b.history;
        return { status: h && h.stocks >= 30 ? "warn" : "off", detail: h ? `Not trained yet; ${h.stocks} of ${h.expected} stocks' history is stored. It trains by itself once 30 are stored.` : "Not trained yet: it needs the paper robot's stored history (Zerodha connected).", hint: "Paper trading downloads the history; then Research → 15-minute forecaster." };
      }
      const h15 = ((b.validation || {}).horizons || []).find((x) => x.h === 3) || {};
      const stale = daysSince(b.learning.lastDate);
      const live = b.live && b.live.n ? ` · ${b.live.n} live forecasts scored` : "";
      return { status: stale !== null && stale > 5 ? "warn" : "ok", detail: `${b.learning.examples.toLocaleString("en-IN")} examples · tested 15 min ahead: direction ${h15.dirAcc != null ? Math.round(h15.dirAcc * 1000) / 10 + "%" : "—"}, band held ${h15.coverage != null ? Math.round(h15.coverage * 100) + "%" : "—"} · learned to ${b.learning.lastDate}${stale > 5 ? " — it has not learned for " + stale + " days" : ""}${live}.`, hint: stale > 5 ? "Research → 15-minute forecaster → Learn new sessions." : undefined };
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
      if (!s.on) return { status: "off", detail: "Switched off (Research → Autopilot → Limits)." };
      return { status: s.capital ? "ok" : "warn", detail: s.capital ? "On: playbooks, events and graded proposals (never orders)." : "On, but no trading capital is set: every proposal is refused until it is.", hint: s.capital ? undefined : "Research → Autopilot → Limits." };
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
    const s = ctx.analysis.settings();
    if (!s.auto) return { status: "off", detail: "Auto-save is switched off." };
    return { status: "ok", detail: `Auto-save on${s.withAi ? ", with the AI write-up" : ""}${s.lastAuto ? ` · last ${s.lastAuto}` : ""}.` };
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
  if (ctx.whatsapp) {
    await check("whatsapp", "Messages", "WhatsApp Trading", () => {
      const s = ctx.whatsapp.status();
      if (!s.configured) return { status: "off", detail: "Not set up." };
      if (!s.enabled) return { status: "off", detail: "Set up, switched off." };
      if (s.lastError) return { status: "warn", detail: `On, but the last message failed: ${s.lastError}` };
      return { status: "ok", detail: `On · updates every ${s.every} min in market hours${s.lastSent ? ` · last sent ${ago(s.lastSent, now)}` : ""}${s.lastReceived ? ` · last command ${ago(s.lastReceived, now)}` : ""}.` };
    });
  }

  /* ---------------------------------------------------------------- the Mandir */
  await check("mandir", "Mandir", "Shri Hanuman Chalisa audio", () => {
    const s = ctx.temple.settings();
    if (s.missing) return { status: "warn", detail: "An uploaded file is missing from this server and was left out of the list.", hint: "Upload it again in the Mandir card." };
    if (s.source.kind === "youtube") return { status: "warn", detail: "Only a YouTube link is set: it cannot play as background audio.", hint: "Add audio or video files in the Mandir card." };
    const n = (s.library || []).length;
    const what = s.source.kind === "library" ? `${n} uploaded file${n === 1 ? "" : "s"}${n > 1 ? (s.auto ? " · Auto: one after another" : " · Auto off: one repeats") : ""}` : `${s.source.label} · audio link`;
    return { status: "ok", detail: `${what} · volume ${Math.round(s.volume * 100)}%${s.autoplay ? " · starts by itself" : ""}.` };
  });

  const rank = { error: 3, warn: 2, ok: 1, off: 0 };
  const worst = out.reduce((w, c) => (rank[c.status] > rank[w] ? c.status : w), "ok");
  return {
    at: new Date(now).toISOString(),
    overall: worst === "off" ? "ok" : worst,
    counts: { ok: out.filter((c) => c.status === "ok").length, warn: out.filter((c) => c.status === "warn").length, error: out.filter((c) => c.status === "error").length, off: out.filter((c) => c.status === "off").length },
    checks: out,
  };
}

module.exports = { buildHealth, ago };

