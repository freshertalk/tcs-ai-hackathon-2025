"use strict";
// Market Academy over HTTP. Reading and a person's own progress: any signed-in admin. Writing the course (free or paid) and
// putting an earlier version back: superadmins.
//
// PAID writing has its own route, which is the only place mode "paid" can come from, and it needs { confirm: true }. The free
// route cannot name a company at all.

const fail = (/** @type {string} */ message, /** @type {number} */ status = 400, /** @type {string} */ code = "invalid") => Object.assign(new Error(message), { status, code });

function mountAcademy(/** @type {Application} */ app, /** @type {MountAcademyArgs} */ { academy, requireAdmin, requireSuper, limiter, log = console }) {
  const wrap = (/** @type {(req: AuthedReq, res: Response2) => unknown} */ fn) => async (/** @type {Req} */ req, /** @type {Response2} */ res) => {
    try {
      res.set("Cache-Control", "no-store");
      const out = await fn(/** @type {AuthedReq} */ (req), res); // the guards before every route have signed the person in
      if (out !== undefined) res.json(out);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) log.error("[academy]", err && err.message ? err.message : err);
      res.status(status).json({ error: err.code || "academy_failed", message: err.status ? err.message : "The Academy could not do that just now." });
    }
  };
  const str = /** @param {string | undefined} v @param {number} n */ (v, n) => String(v === undefined || v === null ? "" : v).slice(0, n);
  const body = (/** @type {Req} */ req) => req.body || {};
  const scopeOf = (/** @type {{ scope?: { type?: string, id?: string } }} */ b) => {
    const type = str(b.scope && b.scope.type, 10) || "all";
    if (!["all", "module", "chapter", "quiz", "unit"].includes(type)) throw fail("Unknown thing to write.");
    return { type, id: str(b.scope && b.scope.id, 40) };
  };

  const read = [requireAdmin, limiter(600, 60 * 1000)];
  const own = [requireAdmin, limiter(900, 10 * 60 * 1000)];
  const run = [requireSuper, limiter(60, 10 * 60 * 1000)];

  app.get("/api/admin/academy", ...read, wrap((req) => academy.overview(req.user)));
  app.get("/api/admin/academy/chapter/:id", ...read, wrap((req) => academy.chapter(str(req.params.id, 20), req.user)));
  app.get("/api/admin/academy/quiz/:module", ...read, wrap((req) => academy.quiz(str(req.params.module, 4), req.user)));
  app.get("/api/admin/academy/glossary", ...read, wrap(() => academy.glossary()));
  app.get("/api/admin/academy/term/:slug", ...read, wrap((req) => academy.term(str(req.params.slug, 120), req.user)));
  app.get("/api/admin/academy/search", ...read, wrap((req) => academy.search(str(/** @type {string} */ (req.query.q), 80), req.user)));
  app.get("/api/admin/academy/practice", ...read, wrap((req) => academy.practice(req.user)));
  app.get("/api/admin/academy/revision", ...read, wrap((req) => academy.revision(req.user)));
  app.get("/api/admin/academy/saved", ...read, wrap((req) => academy.saved(req.user)));
  app.get("/api/admin/academy/studio", ...read, wrap(() => academy.studio()));
  app.get("/api/admin/academy/export", requireAdmin, limiter(12, 10 * 60 * 1000), wrap((/** @type {Req} */ req, /** @type {Response2} */ res) => {
    res.set("Content-Disposition", 'attachment; filename="market-academy-offline.html"');
    res.type("html").send(academy.exportHtml(/** @type {AuthedReq} */ (req).user));
    return undefined;
  }));

  // a person's own learning
  app.post("/api/admin/academy/me/visit", ...own, wrap((req) => academy.visit(str(body(req).chapter, 20), req.user)));
  app.post("/api/admin/academy/me/read", ...own, wrap((req) => academy.setRead(str(body(req).chapter, 20), Boolean(body(req).read), req.user)));
  app.post("/api/admin/academy/me/bookmark", ...own, wrap((req) => academy.setBookmark(str(body(req).ref, 130), Boolean(body(req).on), req.user)));
  app.post("/api/admin/academy/me/note", ...own, wrap((req) => academy.setNote(str(body(req).ref, 130), str(body(req).text, 4001), req.user)));
  app.post("/api/admin/academy/me/mark", ...own, wrap((req) => academy.mark(str(body(req).key, 130), str(body(req).rating, 10), req.user)));
  app.post("/api/admin/academy/me/quiz/:module", ...own, wrap((req) => academy.submitQuiz(str(req.params.module, 4), body(req).answers, req.user)));

  // writing the course
  app.post("/api/admin/academy/write/start", ...run, wrap((req) => ({ job: academy.generator.start({ scope: scopeOf(body(req)), mode: "free", rewrite: body(req).rewrite === true, by: req.user.email }) })));
  app.post("/api/admin/academy/write/paid", requireSuper, limiter(20, 60 * 60 * 1000), wrap((req) => {
    if (body(req).confirm !== true) throw fail("Confirm that a paid company may be asked.", 400, "confirm");
    return { job: academy.generator.start({ scope: scopeOf(body(req)), mode: "paid", provider: str(body(req).provider, 30), rewrite: body(req).rewrite === true, by: req.user.email }) };
  }));
  app.post("/api/admin/academy/write/pause", ...run, wrap(() => ({ job: academy.generator.pause() })));
  app.post("/api/admin/academy/write/resume", ...run, wrap((req) => ({ job: academy.generator.resume({ by: req.user.email }) })));
  app.post("/api/admin/academy/write/restore", ...run, wrap((req) => academy.restore(str(body(req).unit, 40), str(body(req).at, 40), req.user.email)));
}

module.exports = { mountAcademy };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AcademyService>} AcademyService */
/** @typedef {import("../types/http").Guard} Guard */
/** @typedef {import("../types/http").Limiter} Limiter */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("../types/http").Req} Req */
/** @typedef {Req & { user: import("../types/http").User }} AuthedReq */
/** @typedef {import("express").Application} Application */
/** @typedef {import("express").Response} Response2 */
/** @typedef {{ academy: AcademyService, requireAdmin: Guard, requireSuper: Guard, limiter: Limiter, log?: Log }} MountAcademyArgs */
