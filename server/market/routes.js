"use strict";
// HTTP routes for the Analyzer. Every route needs a signed-in admin.
// There is no route that places, modifies or cancels an order — by design.

const { MarketError, SYMBOL_RE } = require("./service");
const { KiteError } = require("./kite");
const { isOwnFault, whereOf } = require("../ownfault");
const { tickPipe } = require("./tickpipe");
const { getCurrent: currentFlags } = require("../flags"); // 6 Dec 2026: the merged-stream cap follows the "sharedWorker" switch

function mountMarket(/** @type {Application} */ app, /** @type {Deps} */ deps) {
  const { market, requireAdmin, limiter, currentUser, adminBase, helpers } = deps;
  // The site's own Zerodha connection is the OWNER's account: its key and its disconnect are the owner's alone. (Before
  // other people could have accounts of their own here, any admin could change them; one could then have pointed the
  // owner's trading pages at a different Zerodha account.) Another person's key belongs in server/accounts.js.
  const requireOwner = deps.requireSuper || requireAdmin;
  const { cookie, parseCookies, sign, verify, safeEqual, randomToken, sessionKey, isSecure } = helpers;

  const STATE_COOKIE = "vpt_kite";
  const STATE_PATH = "/api/admin/market/kite";
  const page = `${adminBase}/stock-report`;
  // 13 Dec 2026 (the owner: "connecting with Zerodha account should be from /vdesk itself"): a login started on the home
  // page comes back to the home page. Only this one word is accepted ("home"); it travels in the signed state cookie, so
  // nobody can be sent anywhere else by a link.
  const backTo = /** @param {string | null} [from] */ (from) => (from === "home" ? adminBase : page);

  // one place that turns any failure into a calm JSON answer
  const wrap = (/** @type {Handler} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req, res));
    } catch (err) {
      if (err instanceof MarketError) return res.status(err.status).json({ error: err.code, message: err.message });
      if (err instanceof KiteError) {
        return res.status(502).json({ error: "kite_error", message: `Zerodha said: ${err.message}` });
      }
      if (isOwnFault(err)) {
        console.error("[market] an error of this server's own:", whereOf(err));
        return res.status(500).json({ error: "server_error", message: "This server hit an error of its own; the market data source is not the cause." });
      }
      const timeout = err && (err.name === "TimeoutError" || err.name === "AbortError");
      console.error("[market]", err);
      res.status(502).json({
        error: "upstream",
        message: timeout ? "Zerodha did not answer in time. Try again in a moment." : "Could not reach the market data source.",
      });
    }
  };

  const symbolOf = (/** @type {Req} */ req) => {
    const s = String(req.params.symbol || "").trim().toUpperCase();
    if (!SYMBOL_RE.test(s)) throw new MarketError("That is not a valid symbol.", "invalid");
    return s;
  };

  /* -------------------------------------------------------------- status */
  app.get("/api/admin/market/status", requireAdmin, wrap(async (req) => ({
    ...market.status(),
    redirectUrl: `${deps.origin(req)}${STATE_PATH}/callback`,
    watchlist: market.watchlist(),
  })));

  /* ------------------------------------------------- Zerodha connection */
  app.put("/api/admin/market/kite", requireOwner, wrap(async (req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    market.setKiteCredentials(b.apiKey, b.apiSecret);
    console.log(`[market] Kite API credentials updated by ${/** @type {NonNullable<typeof req.user>} */ (req.user).email}`);
    return market.status();
  }));

  // Step 1 of the daily login: send the browser to Zerodha's own login page.
  // (The password and 2FA are typed on kite.zerodha.com — never on this site.)
  // the site's own Zerodha account: only a superadmin may log it in (a plain admin used to be able to replace its session)
  const mayLogin = (/** @type {CurrentUser | null} */ u) => Boolean(u && (u.role === "superadmin" || u.owner));
  app.get(`${STATE_PATH}/login`, limiter(20, 15 * 60 * 1000), (req, res) => {
    if (!currentUser(req)) return res.redirect(adminBase);
    const from = req.query.from === "home" ? "home" : "";
    if (!mayLogin(currentUser(req))) return res.redirect(`${backTo(from)}?kite=error&reason=${encodeURIComponent("Only a superadmin can log the site's Zerodha account in.")}`);
    try {
      const state = randomToken(18);
      res.append("Set-Cookie", cookie(STATE_COOKIE, sign(from ? { state, from } : { state }, sessionKey, 600), { maxAge: 600, path: STATE_PATH, secure: isSecure(req) }));
      res.redirect(market.loginUrl(state));
    } catch (err) {
      res.redirect(`${backTo(from)}?kite=error&reason=${encodeURIComponent(err.message)}`);
    }
  });

  // Step 2: Zerodha sends the browser back here with a one-time request_token.
  app.get(`${STATE_PATH}/callback`, async (req, res) => {
    const clear = cookie(STATE_COOKIE, "", { maxAge: 0, path: STATE_PATH, secure: isSecure(req) });
    // where this login began: read from the signed cookie this site set (never from the address Zerodha sends back)
    const pending = verify(/** @type {string} */ (parseCookies(req.headers.cookie)[STATE_COOKIE]), sessionKey);
    const back = backTo(pending && pending.from);
    const fail = (/** @type {string} */ reason) => {
      res.append("Set-Cookie", clear);
      res.redirect(`${back}?kite=error&reason=${encodeURIComponent(reason)}`);
    };
    if (!currentUser(req)) return res.redirect(adminBase);
    if (!mayLogin(currentUser(req))) return fail("Only a superadmin can log the site's Zerodha account in.");

    if (!pending || typeof req.query.state !== "string" || !safeEqual(req.query.state, pending.state)) {
      return fail("That login attempt expired or did not start here. Please try again.");
    }
    if (req.query.status && req.query.status !== "success") return fail("The Kite login was cancelled.");
    try {
      // a login for ANOTHER Zerodha account than the site's is refused unless the owner made it (switching accounts is theirs)
      await market.completeLogin(/** @type {string} */ (req.query.request_token), { allowOtherUser: Boolean(/** @type {CurrentUser} */ (currentUser(req)).owner) });
      res.append("Set-Cookie", clear);
      res.redirect(`${back}?kite=connected`);
    } catch (err) {
      console.error("[market] Kite login failed:", err.message);
      fail(err instanceof KiteError ? `Zerodha said: ${err.message}` : err.message || "The Kite login could not be completed.");
    }
  });

  app.post(`${STATE_PATH}/disconnect`, requireOwner, wrap(async () => {
    market.disconnect();
    return market.status();
  }));

  app.put("/api/admin/market/demo", requireAdmin, wrap(async (req) => {
    market.setDemo(Boolean(req.body?.on));
    return { ...market.status(), watchlist: market.watchlist() };
  }));

  /* ---------------------------------------------------- symbols and lists */
  app.get("/api/admin/market/search", requireAdmin, wrap(async (req) => ({ results: await market.search(String(req.query.q || "").slice(0, 30)) })));

  app.get("/api/admin/market/watchlist", requireAdmin, wrap(async () => ({ watchlist: market.watchlist() })));

  // several named watchlists: one is open at a time and is "the watchlist" for every engine
  app.get("/api/admin/market/lists", requireAdmin, wrap(async () => market.lists()));
  app.post("/api/admin/market/lists", requireAdmin, wrap(async (req) => market.listAction(req.body || {})));
  app.put("/api/admin/market/watchlist", requireAdmin, wrap(async (req) => ({ watchlist: market.setWatchlist(req.body?.symbols) })));

  app.get("/api/admin/market/quotes", requireAdmin, wrap(async (req) => {
    const extra = String(req.query.symbols || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
    return market.quotes([...market.watchlist(), ...extra]);
  }));

  app.get("/api/admin/market/scan", requireAdmin, wrap(async () => market.scan()));

  /* --------------------------------------------------------------- screener */
  // Every NSE stock by RSI. The first use downloads a year of daily closes for each stock
  // (in the background, a few minutes); after that a search takes a few seconds.
  app.get("/api/admin/market/screener/status", requireAdmin, wrap(async () => market.screenerStatus()));

  app.post("/api/admin/market/screener/sync", requireAdmin, limiter(20, 60 * 60 * 1000), wrap(async (req) => market.screenerStart({ force: Boolean(req.body?.force) })));

  app.post("/api/admin/market/screener/stop", requireAdmin, wrap(async () => market.screenerStop()));

  // top gainers / losers, RSI, VWAP and the day's range for any NSE index in the catalogue (?index=nifty50) — live, or the last session
  app.get("/api/admin/market/screener/board", requireAdmin, limiter(240, 60 * 1000), wrap(async (req) => market.screenerBoard(req.query)));

  // the custom scanner: conditions on daily closes over the Nifty 500, and the saved scans
  app.post("/api/admin/market/screener/custom", requireAdmin, limiter(60, 60 * 1000), wrap(async (req) => market.screenerCustom(req.body || {})));
  app.get("/api/admin/market/scans", requireAdmin, wrap(async () => market.scans()));
  app.post("/api/admin/market/scans", requireAdmin, limiter(60, 15 * 60 * 1000), wrap(async (req) => market.saveScan(req.body || {})));
  app.delete("/api/admin/market/scans/:id", requireAdmin, wrap(async (req) => market.removeScan(req.params.id)));
  app.get("/api/admin/market/screener/rsi", requireAdmin, limiter(120, 60 * 1000), wrap(async (req) => market.screenerRsi(req.query)));

  app.get("/api/admin/market/context", requireAdmin, wrap(async () => market.context()));

  // Live ticks, pushed to the page as Server-Sent Events: one long-lived response per open page.
  // Ticks are forwarded the moment they arrive, at most ten messages a second per symbol (tickpipe.js).
  app.get("/api/admin/market/stream", requireAdmin, async (req, res) => {
    // 6 Dec 2026 (switch "sharedWorker"): one stream may carry the symbols of every open tab (the shared worker merges them), so a
    // merged stream (shared=1) may carry up to 240; a single page still 80
    const cap = req.query.shared === "1" && currentFlags().on("sharedWorker") ? 240 : 80;
    const symbols = String(req.query.symbols || "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => SYMBOL_RE.test(s)).slice(0, cap);
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform keeps proxies and compression middleware from buffering the stream
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    let open = true;
    let handle = { close() {} };
    // a page that stopped reading (a stalled tab, a sleeping laptop) must not make the server hold megabytes for it: past 1 MB
    // waiting to go out, ticks are dropped (the next one carries the newest price anyway); past 4 MB the stream is closed and
    // the page reconnects by itself when it wakes (robustness review, 23 Nov 2026)
    const write = (/** @type {string} */ event, /** @type {ListRow[]} */ list) => {
      if (!open) return;
      const backlog = res.writableLength || 0;
      if (backlog > 4 * 1048576) {
        open = false;
        try {
          res.end();
        } catch (_) {
          /* already gone */
        }
        return;
      }
      if (backlog > 1048576 && event === "tick") return;
      res.write(list.map((data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join(""));
    };
    const pipe = tickPipe((list) => write("tick", list));
    const send = (/** @type {Ev} */ ev) => {
      if (ev.type === "tick") pipe.push(/** @type {string} */ (ev.symbol), /** @type {TickQuoteOut} */ (ev.tick));
      else write("status", [{ state: ev.state, reason: ev.reason || "" }]);
    };
    const beat = setInterval(() => open && res.write(": keep-alive\n\n"), 15000);
    // the same connection carries what changes for everyone: a price alert set, fired or removed …
    const onAlerts = (/** @type {ListRow} */ ev) => write("alert", [ev]);
    if (market.events) market.events.on("alerts", onAlerts);
    // … and, for a page that asks (?scan=1), the live NIFTY 100 scanner on every change
    const offScan = req.query.scan === "1" && market.scanner ? market.scanner.watch((/** @type {any} */ v) => write("scan", [v])) : () => {};
    req.on("close", () => {
      open = false;
      clearInterval(beat);
      pipe.close();
      if (market.events) market.events.off("alerts", onAlerts);
      offScan();
      handle.close();
    });
    try {
      handle = await market.stream(symbols, send, { focus: String(req.query.focus || "").trim().toUpperCase(), max: cap });
      if (!open) handle.close();
    } catch (err) {
      write("status", [{ state: "off", reason: err && err.message ? err.message : "The live stream could not start." }]);
    }
  });

  /* -------------------------------------------------------- one symbol */
  // behaviour memory: a stock's measured habits over the past year, stored in the database
  app.post("/api/admin/market/behaviour/learn", requireAdmin, limiter(10, 10 * 60 * 1000), wrap(async () => market.learnWatchlist({ refresh: true })));
  app.get("/api/admin/market/behaviour/:symbol", requireAdmin, wrap(async (req) => market.behaviour(symbolOf(req), { refresh: req.query.refresh === "1" })));

  // measured odds: what followed the past days most like today, the walk-forward record of the
  // method on each stock, and the forward record of every favourable call made since
  app.get("/api/admin/market/edge", requireAdmin, wrap(async () => market.edgeBoard()));
  app.get("/api/admin/market/edge/:symbol", requireAdmin, limiter(120, 60 * 1000), wrap(async (req) => market.edge(symbolOf(req), { refresh: req.query.refresh === "1" })));
  // the option chain, read: OI, OI change, IV, delta, PCR, max pain, walls, build-up and a bias (options.js)
  app.get("/api/admin/market/options/:symbol", requireAdmin, limiter(120, 60 * 1000), wrap(async (req) => market.optionChain(symbolOf(req), { expiry: /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.expiry || "")) ? String(req.query.expiry) : "" })));
  // price alerts: notes kept in the database; the open page watches the price and reports a crossing
  app.get("/api/admin/market/alerts", requireAdmin, wrap(async () => market.alerts()));
  app.post("/api/admin/market/alerts", requireAdmin, limiter(60, 60 * 1000), wrap(async (req) => market.addAlert(req.body || {}, req.user ? req.user.email : "")));
  app.post("/api/admin/market/alerts/:id/fired", requireAdmin, wrap(async (req) => market.fireAlert(String(req.params.id).slice(0, 40), req.body?.price)));
  app.delete("/api/admin/market/alerts/:id", requireAdmin, wrap(async (req) => market.removeAlert(String(req.params.id).slice(0, 40))));

  app.get("/api/admin/market/signals", requireAdmin, wrap(async (req) => market.signals({ symbol: String(req.query.symbol || "").toUpperCase().slice(0, 25) })));

  // how the stock has done in each month and on each weekday (server/market/seasonality.js)
  app.get("/api/admin/market/seasonality/:symbol", requireAdmin, wrap(async (req) => {
    const d = await market.daily(symbolOf(req));
    return { ...require("./seasonality").seasonality(d.candles), stale: Boolean(d.stale), source: d.source };
  }));
  app.get("/api/admin/market/analysis/:symbol", requireAdmin, wrap(async (req) => market.analysis(symbolOf(req), { chartBars: /** @type {string | undefined} */ (req.query.bars) })));

  app.get("/api/admin/market/verdict/:symbol", requireAdmin, wrap(async (req) => market.deskVerdict(symbolOf(req))));

  // the day replayed through the live call, for the whole watchlist as a scorecard
  app.get("/api/admin/market/scorecard", requireAdmin, wrap(async (req) => market.scorecard({ costPct: /** @type {any} */ (req.query.cost) })));

  // the intraday tape for the chart: ?interval=1 (1-minute, with a quick read of it) or 5
  // the chart: candles at any Kite interval (day, minute … 60minute)
  app.get("/api/admin/market/candles/:symbol", requireAdmin, limiter(240, 60 * 1000), wrap(async (req) => market.candles(symbolOf(req), String(req.query.interval || "day"), { days: /** @type {any} */ (req.query.days) })));

  app.get("/api/admin/market/tape/:symbol", requireAdmin, wrap(async (req) => market.tape(symbolOf(req), /** @type {string | undefined} */ (req.query.interval))));

  app.get("/api/admin/market/intraday/:symbol", requireAdmin, wrap(async (req) => market.intraday(symbolOf(req))));

  app.get("/api/admin/market/backtest/:symbol", requireAdmin, limiter(120, 60 * 1000), wrap(async (req) => {
    const symbol = symbolOf(req);
    const cost = /** @type {any} */ (req.query.cost);
    // "livecall": the live call on this stock's own 5-minute sessions, both sides, against its mirror (1 Jan 2027)
    if (req.query.strategy === "livecall") return market.intradayTest(symbol);
    return req.query.strategy ? market.backtest(symbol, String(req.query.strategy), { costPct: cost }) : market.backtestAll(symbol, { costPct: cost });
  }));
}

module.exports = { mountMarket };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").MarketService>} MarketService */
/** @typedef {import("../types/http").Guard} Guard */
/** @typedef {import("../types/http").Handler} Handler */
/** @typedef {import("../types/http").Limiter} Limiter */
/** @typedef {import("../types/http").Req} Req */
/** @typedef {import("./service").TickQuoteOut} TickQuoteOut */
/** @typedef {import("./ticker").BookOfDepth} BookOfDepth */
/** @typedef {import("express").Application} Application */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ market: MarketService, requireAdmin: Guard, requireSuper: Guard, limiter: Limiter, currentUser: (req: Req) => CurrentUser | null, origin: (req: Req) => string, adminBase: string, helpers: Helpers }} Deps */
/** @typedef {{ state?: string, reason?: string, s?: string, last?: number, streamed?: boolean, asOf?: string, prevClose?: number, change?: number, changePct?: number, open?: number, high?: number, low?: number, avgPrice?: number, bid?: number, ask?: number, volume?: number, buyQty?: number, sellQty?: number, bidQty?: number, askQty?: number, lastQty?: number, time?: string, depth?: BookOfDepth, flow?: FlowSnapshot }} ListRow */
/** @typedef {{ available: boolean, at: number, bid: number, ask: number, spread: number, spreadTicks: number, spreadPct: number, mid: number, micro: number, bidQty: number, askQty: number, buyTotal: number, sellTotal: number, imbalancePct: number, imbalanceTotalPct: number, avgBid: number, avgAsk: number, wall: null, oneSided: null, pressure: number, label: string, delta30: number, delta60: number, delta300: number, volume60: number, deltaRatio60Pct: number, lean: Lean, ofi60?: null, ofi300?: null }} FlowSnapshot */
/** @typedef {{ dir: string, upPct: number, horizonSec: number, trained: boolean, samples: number, needed: number, calls: number, hits: number, hitRatePct: null, recentRatePct: null, reliable: boolean }} Lean */
/** @typedef {{ email: string, name: string, picture: string, role: string, owner: boolean }} CurrentUser */
/** @typedef {{ cookie: (name: string, value: string, o2: { maxAge: number, path: string, secure: boolean }) => string, parseCookies: (header?: string) => { vpt_oauth?: string, vpt_session?: string, vpt_kite?: string }, sign: (payload: Payload, key: Buffer, ttlSeconds: number) => string, verify: (token: string, key: Buffer) => Payload | null, safeEqual: (a: string, b: string) => boolean, randomToken: (bytes?: number) => string, sessionKey: Buffer, isSecure: (req: Req) => boolean }} Helpers */
/** @typedef {{ state: string, nonce?: string, email?: string, name?: string, picture?: string, v?: number, typ?: string, j?: string, a?: string, s?: string, b?: number, p?: string, exp?: number, from?: string }} Payload */
/** @typedef {{ type: string, state?: string, reason?: string, symbol?: string, tick?: TickQuoteOut }} Ev */
