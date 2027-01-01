"use strict";
// HTTP routes for the AI strategist. Every route needs a signed-in admin, and the
// ones that spend tokens are rate-limited. The API key is write-only: it can be
// set, replaced or removed, but no route ever sends it back.

const { AiError } = require("./client");
const { MarketError, SYMBOL_RE } = require("../market/service");
const { KiteError } = require("../market/kite");

function mountAi(/** @type {Application} */ app, /** @type {MountAiArgs} */ { ai, requireAdmin, requireSuper = requireAdmin, limiter }) {
  const kindOf = (/** @type {Req} */ req) => {
    const k = String(req.params.kind || "");
    if (k !== "live" && k !== "research") throw new AiError("Unknown kind: use live or research.", "invalid", 400);
    return k;
  };
  const wrap = (/** @type {Handler} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.json(await fn(req, res));
    } catch (err) {
      if (err instanceof AiError || err instanceof MarketError) return res.status(err.status || 400).json({ error: err.code, message: err.message });
      if (err instanceof KiteError) return res.status(502).json({ error: "kite_error", message: `Zerodha said: ${err.message}` });
      console.error("[ai]", err && err.message ? err.message : err);
      res.status(500).json({ error: "ai_failed", message: err && err.message ? err.message : "The AI request failed." });
    }
  };
  const symbolOf = (/** @type {Req} */ req) => {
    const s = String(req.params.symbol || "").trim().toUpperCase();
    if (!SYMBOL_RE.test(s)) throw new AiError("That is not a valid symbol.", "invalid", 400);
    return s;
  };

  app.get("/api/admin/ai/status", requireAdmin, wrap(async () => ai.status()));

  app.put("/api/admin/ai/settings", requireSuper, limiter(30, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const out = ai.setSettings({ provider: b.provider ? String(b.provider) : undefined, apiKey: b.apiKey, model: b.model, clear: Boolean(b.clear), live: b.live, use: b.use, fallback: typeof b.fallback === "boolean" ? b.fallback : undefined, freeBackup: b.freeBackup, fallbackProvider: b.fallbackProvider, freeAuto: typeof b.freeAuto === "boolean" ? b.freeAuto : undefined });
    // never the key itself; the company and model names only (safe characters, so no forged log lines)
    const safe = (/** @type {string} */ x) => String(x || "").replace(/[^A-Za-z0-9._/-]/g, "").slice(0, 80);
    console.log(`[ai] settings changed: ${safe(out.provider)} / ${safe(out.model)}${b.apiKey ? " (new key)" : ""}${b.clear ? " (key removed)" : ""}`);
    return out;
  }));

  // the one-time setup: one NVIDIA key → the best free models chosen and tested → a paid fallback named (spends no credit)
  app.post("/api/admin/ai/setup-free", requireSuper, limiter(10, 10 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const out = await ai.setupFree({ apiKey: b.apiKey, fallbackProvider: b.fallbackProvider ? String(b.fallbackProvider) : undefined });
    const safe = (/** @type {unknown} */ x) => String(x || "").replace(/[^A-Za-z0-9._/-]/g, "").slice(0, 80);
    console.log(`[ai] free setup: ${safe(out.setup.primary.model)} then ${safe(out.setup.backup && out.setup.backup.model)} then ${safe(out.setup.fallbackProvider)}${b.apiKey ? " (new key)" : ""}`);
    return out;
  }));

  // 3 Dec 2026 (safety review): testing a key and refreshing a company's model list act on the owner's keys (a test spends a
  // request), so they are the superadmin's, as saving the settings already was
  app.post("/api/admin/ai/test", requireSuper, limiter(10, 10 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.test(req.body?.provider)));

  // reads the models a company offers the saved key (no tokens are spent)
  app.post("/api/admin/ai/models", requireSuper, limiter(30, 10 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.refreshModels(req.body?.provider)));

  // builds one strategy: the only route that reads the market AND calls the model
  app.post("/api/admin/ai/strategy/:symbol", requireAdmin, limiter(30, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.strategy(symbolOf(req), String(req.body?.horizon || "intraday"))));

  app.get("/api/admin/ai/journal", requireAdmin, wrap(async (/** @type {Req} */ req) => {
    const s = String(req.query.symbol || "").trim().toUpperCase();
    return ai.entries({ symbol: s && SYMBOL_RE.test(s) ? s : null, limit: 30 });
  }));

  app.post("/api/admin/ai/review", requireAdmin, limiter(12, 60 * 60 * 1000), wrap(async () => ai.review()));

  // the world brief: read the stored one for free, or build a new one (web search + tokens)
  app.get("/api/admin/ai/world", requireAdmin, wrap(async () => ({ brief: ai.world(), fresh: Boolean(ai.worldSummary()), configured: ai.configured() })));

  app.post("/api/admin/ai/world", requireAdmin, limiter(12, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ({ brief: await ai.worldBrief({ refresh: Boolean(req.body?.refresh) }), fresh: true, configured: true })));

  // the live co-pilot: reading what it has said is free; a new reading spends tokens, and the
  // service itself enforces the minimum gap and the daily limit
  app.get("/api/admin/ai/live/:symbol", requireAdmin, wrap(async (/** @type {Req} */ req) => ai.copilot.view(symbolOf(req), { mine: isSuper(req) })));

  app.post("/api/admin/ai/live/:symbol", requireAdmin, limiter(240, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    return ai.copilot.read(symbolOf(req), { reason: String(b.reason || "manual"), event: String(b.event || ""), desk: b.desk === true, mine: isSuper(req) });
  }));

  // "why is it moving?": the stored news check for free, or a new one (web search + tokens)
  app.get("/api/admin/ai/news/:symbol", requireAdmin, wrap(async (/** @type {Req} */ req) => {
    const s = symbolOf(req);
    return { news: ai.newsFor(s), fresh: Boolean(ai.newsSummary(s)), configured: ai.configured() };
  }));

  app.post("/api/admin/ai/news/:symbol", requireAdmin, limiter(20, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ({ news: await ai.news(symbolOf(req), { refresh: Boolean(req.body?.refresh) }), fresh: true, configured: true })));

  // the day debrief: stored ones are free to read; writing one replays the watchlist and spends tokens
  app.get("/api/admin/ai/debrief", requireAdmin, wrap(async () => ai.debrief.list()));

  app.post("/api/admin/ai/debrief", requireAdmin, limiter(12, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    const debrief = await ai.debrief.build({ refresh: Boolean(b.refresh), costPct: b.cost });
    return { debrief, ...ai.debrief.list() };
  }));

  // a suggested lesson goes into the trading-skills file only when it is accepted here
  app.post("/api/admin/ai/debrief/:id/lesson", requireAdmin, wrap(async (/** @type {Req} */ req) => ai.debrief.addLesson(String(req.params.id || ""), Number(req.body?.index))));

  // pre- and post-market research: a job the page follows; stored reports are free to read
  app.get("/api/admin/ai/research", requireAdmin, wrap(async () => ai.research.status()));
  app.get("/api/admin/ai/research/:id", requireAdmin, wrap(async (/** @type {Req} */ req) => ai.research.report(String(req.params.id || ""))));
  app.post("/api/admin/ai/research", requireAdmin, limiter(12, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    /** @type {Partial<NonNullable<typeof req.body>>} */ const b = req.body || {};
    return ai.research.start({ symbols: b.symbols, phase: b.phase, news: Boolean(b.news), world: Boolean(b.world), useAi: b.useAi !== false });
  }));

  // the AI decision: today's live brief weighed against the stock's stored behaviour profile
  app.get("/api/admin/ai/decision/:symbol", requireAdmin, wrap(async (/** @type {Req} */ req) => ai.decision.list(symbolOf(req))));
  app.post("/api/admin/ai/decision/:symbol", requireAdmin, limiter(40, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ({ decision: await ai.decision.decide(symbolOf(req)), ...ai.decision.list(symbolOf(req)) })));

  /* ---- AI Live and AI Research: the desk's own arithmetic answers first and needs no AI; the
     analyst (the default model, which also does the web search when its company has one) is
     started only by these buttons, for the stock that is open. */
  // the site's own account (cash, this stock's position) only for a superadmin: a plain admin gets the reading without it
  const isSuper = (/** @type {Req} */ req) => Boolean(req.user && req.user.role === "superadmin");
  const hideAccount = (/** @type {Req} */ req, /** @type {{ withAccount?: boolean } | null | undefined} */ v) => (v && v.withAccount && !isSuper(req) ? { hidden: true, reason: "This run read the owner's account, so it is shown only to a superadmin. Start your own run." } : v);
  app.get("/api/admin/ai/pulse/:symbol", requireAdmin, limiter(300, 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.ensemble.pulse(symbolOf(req), { withAccount: isSuper(req) })));

  app.get("/api/admin/ai/outlook/:symbol", requireAdmin, limiter(90, 60 * 1000), wrap(async (/** @type {Req} */ req) => {
    const { brief, verdict, sheet, ...rest } = await ai.ensemble.outlook(symbolOf(req));
    void brief;
    void verdict;
    void sheet;
    return rest;
  }));

  // the NSE forecast from the world: GIFT Nifty, the US, Europe, Asia, the rupee, crude, VIX, FII flows,
  // the Nifty option chain and today's world brief — arithmetic only, no AI is called
  app.get("/api/admin/ai/forecast", requireAdmin, limiter(120, 60 * 1000), wrap(async () => ai.ensemble.forecast()));

  // the intraday plan for the next session: arithmetic only (the outlook, the stock's intraday habits,
  // the plan's replayed record, the expected open) — no AI is called
  app.get("/api/admin/ai/intraday/:symbol", requireAdmin, limiter(120, 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.ensemble.intraday(symbolOf(req))));

  app.get("/api/admin/ai/ensemble/status", requireAdmin, wrap(async () => {
    await ai.ensemble.score();
    return ai.ensemble.status();
  }));

  app.put("/api/admin/ai/ensemble/settings", requireSuper, limiter(40, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.ensemble.setSettings(req.body || {})));

  // one run reads the page's stock with up to eight models at once: a limit keeps a stuck button from spending
  app.post("/api/admin/ai/ensemble/:kind/:symbol", requireAdmin, limiter(30, 10 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.ensemble.start(kindOf(req), symbolOf(req), { withAccount: isSuper(req), engineOnly: Boolean(req.body?.engineOnly) })));

  app.get("/api/admin/ai/ensemble/job/:id", requireAdmin, limiter(600, 60 * 1000), wrap(async (/** @type {Req} */ req) => hideAccount(req, ai.ensemble.job(req.params.id))));

  app.get("/api/admin/ai/ensemble/:kind/:symbol", requireAdmin, wrap(async (/** @type {Req} */ req) => ({ last: hideAccount(req, ai.ensemble.last(kindOf(req), symbolOf(req))) })));

  app.get("/api/admin/ai/skills", requireSuper, wrap(async () => ({ text: ai.playbook.read(), lessons: ai.playbook.lessons().length, trials: ai.lessons.status() })));

  app.put("/api/admin/ai/skills", requireSuper, wrap(async (/** @type {Req} */ req) => {
    try {
      return { text: ai.playbook.write(req.body?.text), lessons: ai.playbook.lessons().length, trials: ai.lessons.status() };
    } catch (err) {
      throw new AiError(err.message, "invalid", 400);
    }
  }));

  app.post("/api/admin/ai/skills/reset", requireSuper, wrap(async () => ({ text: ai.playbook.reset(), lessons: 0, trials: ai.lessons.status() })));

  /* ---- AI brains and the AI Engine (superadmin only: the owner's own instructions for the AI) */
  const by = (/** @type {Req} */ req) => (req.user && req.user.email) || "";
  const idOf = (/** @type {Req} */ req) => {
    const id = String(req.params.id || "");
    if (!/^[a-f0-9]{12}$/.test(id)) throw new AiError("That is not a brain.", "invalid", 400);
    return id;
  };
  app.get("/api/admin/ai/brains", requireSuper, wrap(async () => ai.brains.list()));
  // save (new or edited); with refine, the AI team writes it first (this can take a minute or two)
  app.post("/api/admin/ai/brains", requireSuper, limiter(30, 60 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.brains.save(req.body || {}, by(req))));
  app.post("/api/admin/ai/brains/:id/revert", requireSuper, limiter(60, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.brains.revert(idOf(req), req.body || {}, by(req))));
  app.put("/api/admin/ai/brains/:id/enabled", requireSuper, limiter(120, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.brains.setEnabled(idOf(req), req.body?.enabled)));
  app.post("/api/admin/ai/brains/:id/move", requireSuper, limiter(120, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.brains.move(idOf(req), req.body?.dir === "up" ? "up" : "down")));
  app.delete("/api/admin/ai/brains/:id", requireSuper, limiter(60, 15 * 60 * 1000), wrap(async (/** @type {Req} */ req) => ai.brains.remove(idOf(req))));
  // every feature's real instructions as they are sent now, with the brains that are added to them
  app.get("/api/admin/ai/engine", requireSuper, wrap(async () => ({ features: ai.brains.prompts(), skills: { text: ai.playbook.read(), lessons: ai.playbook.lessons().length, trials: ai.lessons.status() }, team: ai.brains.teamStatus(), live: ai.engine.status() })));
  // the engine's live board: what every feature is asking the models now, and today's counts
  app.get("/api/admin/ai/engine/live", requireAdmin, wrap(async () => ai.engine.status()));
}

module.exports = { mountAi };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} AiService */
/** @typedef {import("../types/http").Guard} Guard */
/** @typedef {import("../types/http").Handler} Handler */
/** @typedef {import("../types/http").Limiter} Limiter */
/** @typedef {import("../types/http").Req} Req */
/** @typedef {import("express").Application} Application */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ ai: AiService, requireAdmin: Guard, requireSuper?: Guard, limiter: Limiter }} MountAiArgs */
