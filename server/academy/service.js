"use strict";
// Market Academy (29 Nov 2026, the owner: "an offline learning resource … cover everything related to the stock market, save
// everything to the database, powered by free NVIDIA models by default, paid only when needed").
//
//   THE COURSE   16 numbered modules, 105 chapters, fixed in curriculum.js
//   WRITING      once, unit by unit, saved in the database (store.js) by the job in generator.js — free NVIDIA models by
//                default, a paid company only on its own button, nothing saved that fails the quality gate (checks.js)
//   READING      everything on these pages is read from the database. NOTHING IN THIS FILE ASKS AN AI: only the generator does.
//   LEARNING     progress, bookmarks, notes, tests, scenario practice and spaced revision per person (progress.js)
//
// No order, account or price is touched here.

const { MODULES, CHAPTERS, ALL_TERMS, SCENARIOS, SCENARIO_COUNT, moduleOf, chapterOf, slugOf } = require("./curriculum");
const { UNITS, unitOf, unitsIn } = require("./units");
const { cardsFor, needsCheck, AS_OF } = require("./official");
const { ContentStore } = require("./store");
const { Progress, hash } = require("./progress");
const { Generator } = require("./generator");
const { freeModels, paidChoices } = require("./writer");
const { exportHtml } = require("./export");

const fail = (/** @type {string} */ message, /** @type {number} */ status = 400, /** @type {string} */ code = "invalid") => Object.assign(new Error(message), { status, code });
const TERM_BY_SLUG = new Map(ALL_TERMS.map((t) => [t.slug, t]));
const keyOf = (/** @type {string} */ text) => hash(String(text).toLowerCase());
const TERMS_UNITS = UNITS.filter((u) => u.kind === "terms");
const unitOfTerm = (/** @type {Shape} */ t) => TERMS_UNITS.find((u) => u.chapter === t.chapter && u.terms.includes(t.term));
const unitOfScenario = (/** @type {number} */ n) => UNITS.find((u) => u.kind === "scen" && u.items.some((/** @type {ChScenario} */ x) => x.n === n));
const SCENARIO_META = new Map(CHAPTERS.flatMap((c) => (c.scenarios || []).map((/** @type {ChScenario} */ s) => [s.n, { ...s, chapter: c.id, number: c.number, group: c.title.replace(/^Scenarios: /, "") }])));

class AcademyService {
  constructor(/** @type {ConstructorArgs} */ { docs, ai = null, now = () => Date.now(), log = console, gapMs, sleep, onChange = null }) {
    this.ai = ai;
    this.now = now;
    this.content = new ContentStore({ docs });
    this.progress = new Progress({ docs, now });
    this.generator = new Generator({ ai, docs, content: this.content, context: (/** @type {UnitsOfChapterRow} */ u) => this.contextFor(u), now, log, gapMs, sleep, onChange });
    this._cards = null;
    this._index = null;
  }

  _data(/** @type {string} */ unitId) {
    const c = this.content.current(unitId);
    return c ? c.data : null;
  }

  /** The saved term cards by slug, rebuilt when the course changes. */
  cards() {
    if (!this._cards || this._cards.stamp !== this.content.stamp) {
      /** @type {Map<string, MapT>} */ const map = new Map();
      for (const u of TERMS_UNITS) {
        const v = this.content.current(u.id);
        if (v) for (const t of v.data.terms) map.set(t.slug, { ...t, unit: u.id, by: { model: v.model, company: v.company, free: v.free, at: v.at } });
      }
      this._cards = { stamp: this.content.stamp, map };
    }
    return this._cards.map;
  }

  /** Continuity for the writer: what was taught before this unit. */
  contextFor(/** @type {UnitsOfChapterRow} */ unit) {
    const ctx = {};
    if (unit.kind === "lesson") {
      const at = CHAPTERS.findIndex((c) => c.id === unit.chapter);
      ctx.taughtTerms = CHAPTERS.slice(0, at).flatMap((c) => c.terms);
      const prev = at > 0 ? CHAPTERS[at - 1] : null;
      if (prev) ctx.previous = { number: prev.number, title: prev.title, summary: this._data(`lesson:${prev.id}`)?.summary || [] };
    }
    if (unit.kind === "mcq" || unit.kind === "cases") {
      ctx.lessons = {};
      for (const c of moduleOf(unit.module).chapters) {
        const d = this._data(`lesson:${c.id}`);
        if (d) ctx.lessons[c.id] = d.summary;
      }
    }
    return ctx;
  }

  _ready(/** @type {(UnitsOfChapterRow | UnitsInRow)[]} */ units) {
    return { ready: units.filter((u) => this.content.has(u.id)).length, total: units.length };
  }

  aiStatus() {
    const free = freeModels(this.ai);
    const paid = paidChoices(this.ai);
    return {
      free: { ready: free.length > 0, models: free.map((m) => m.name) },
      paid: paid.map((p) => ({ provider: p.provider, company: p.company, model: p.model, name: p.name })),
    };
  }

  /* ------------------------------------------------------------------------------------------ the course */
  overview(/** @type {User} */ user) {
    const me = this.progress.get(user.email);
    const modules = MODULES.map((m) => {
      const chapters = m.chapters.map((c) => ({
        id: c.id,
        number: c.number,
        title: c.title,
        kind: c.kind,
        subs: c.subs.map((s) => ({ number: s.number, title: s.title })),
        terms: c.terms.length,
        scenarios: c.scenarios ? c.scenarios.length : 0,
        written: this._ready(unitsIn({ type: "chapter", id: c.id })),
        hasLesson: this.content.has(`lesson:${c.id}`),
        read: Boolean(me.read[c.id]),
        bookmarked: Boolean(me.bookmarks[c.id]),
      }));
      const attempts = me.quiz[`m${m.id}`] || [];
      return {
        id: m.id,
        title: m.title,
        goal: m.goal,
        chapters,
        written: this._ready(unitsIn({ type: "module", id: m.id })),
        read: chapters.filter((c) => c.read).length,
        quiz: { ready: this.content.has(`mcq:m${m.id}`), cases: this.content.has(`cases:m${m.id}`), attempts: attempts.length, best: attempts.length ? Math.max(...attempts.map((/** @type {CopyQuizM1Row} */ a) => a.score)) : null, last: attempts[0] || null },
      };
    });
    const readCount = CHAPTERS.filter((c) => me.read[c.id]).length;
    const lastChapter = me.last && chapterOf(me.last.chapter);
    // where to carry on: the chapter open last if it is unfinished, otherwise the first unread one in course order
    const next = lastChapter && !me.read[lastChapter.id] ? lastChapter : CHAPTERS.find((c) => !me.read[c.id]) || CHAPTERS[0];
    return {
      at: new Date(this.now()).toISOString(),
      modules,
      totals: { modules: MODULES.length, chapters: CHAPTERS.length, read: readCount, terms: ALL_TERMS.length, termCards: this.cards().size, scenarios: SCENARIO_COUNT, parts: this._ready(UNITS), tests: Object.keys(me.quiz).length },
      next: { id: next.id, number: next.number, title: next.title, started: Boolean(me.last) },
      due: this.progress.due(me).length,
      weak: this._weak(me),
      ai: this.aiStatus(),
      job: this.generator.status(),
      asOf: AS_OF,
    };
  }

  _weak(/** @type {Me} */ me) {
    return this.progress
      .weak(me)
      .map((w) => {
        const c = chapterOf(w.chapter);
        return c ? { ...w, number: c.number, title: c.title } : null;
      })
      .filter(Boolean)
      .slice(0, 8);
  }

  /** Marks the rule-sensitive text blocks of a lesson, for the "confirm this" tag. */
  _checks(/** @type {Lesson} */ lesson) {
    if (!lesson) return [];
    const flagged = [];
    if (needsCheck(lesson.introduction)) flagged.push("introduction");
    if (lesson.basics.some(needsCheck)) flagged.push("basics");
    for (const s of lesson.sections) if ([s.explanation, s.why, s.comparison].some(needsCheck)) flagged.push(s.number);
    return flagged;
  }

  chapter(/** @type {string} */ id, /** @type {User} */ user) {
    const c = chapterOf(id);
    if (!c) throw fail("There is no such chapter.", 404, "not_found");
    const me = this.progress.get(user.email);
    const m = moduleOf(c.module);
    const at = CHAPTERS.findIndex((x) => x.id === c.id);
    const side = (/** @type {ModuleOfChapter | null} */ x) => (x ? { id: x.id, number: x.number, title: x.title } : null);
    const units = unitsIn({ type: "chapter", id: c.id });
    const lesson = this._data(`lesson:${c.id}`);
    const extras = this._data(`extras:${c.id}`);
    const cards = this.cards();
    const scenarios = (c.scenarios || []).map((s) => {
      const u = unitOfScenario(s.n);
      const d = this._data(u.id);
      return { n: s.n, setup: s.setup, reading: d ? d.items.find((x) => x.n === s.n) || null : null };
    });
    return {
      id: c.id,
      number: c.number,
      title: c.title,
      kind: c.kind,
      module: { id: m.id, title: m.title },
      subs: c.subs,
      figures: c.figures,
      fixed: c.fixed,
      official: cardsFor(c),
      check: this._checks(lesson),
      lesson,
      extras: extras && { ...extras, questions: extras.questions.map((/** @type {{ question: string, answer: string }} */ q) => ({ ...q, key: `q:${c.id}:${keyOf(q.question)}` })) },
      terms: c.terms.map((name) => {
        const slug = slugOf(name);
        return { name, slug, card: cards.get(slug) || null };
      }),
      scenarios,
      parts: units.map((u) => {
        const v = this.content.current(u.id);
        return { id: u.id, kind: u.kind, label: u.label.replace(/^[^:]+: /, ""), written: Boolean(v), model: v ? v.model : "", company: v ? v.company : "", free: v ? v.free : null, at: v ? v.at : null, versions: this.content.versions(u.id) };
      }),
      mine: { read: Boolean(me.read[c.id]), bookmarked: Boolean(me.bookmarks[c.id]), note: me.notes[c.id] ? me.notes[c.id].text : "" },
      prev: side(at > 0 ? CHAPTERS[at - 1] : null),
      next: side(CHAPTERS[at + 1]),
      ai: this.aiStatus(),
      job: this.generator.status(),
    };
  }

  quiz(/** @type {number} */ moduleId, /** @type {{ email: string, role: string }} */ user) {
    const m = moduleOf(moduleId);
    if (!m) throw fail("There is no such module.", 404, "not_found");
    const me = this.progress.get(user.email);
    const mcq = this.content.current(`mcq:m${m.id}`);
    const cases = this.content.current(`cases:m${m.id}`);
    return {
      module: { id: m.id, title: m.title, chapters: m.chapters.map((c) => ({ id: c.id, number: c.number, title: c.title })) },
      mcq: mcq && { at: mcq.at, model: mcq.model, company: mcq.company, free: mcq.free, note: mcq.note || "", questions: mcq.data.questions.map((/** @type {ShuffleOption} */ q) => ({ ...q, key: `mcq:m${m.id}:${keyOf(q.question)}` })) },
      cases: cases && { at: cases.at, model: cases.model, company: cases.company, free: cases.free, scenarios: cases.data.scenarios.map((/** @type {Shape2} */ s) => ({ ...s, key: `case:m${m.id}:${keyOf(s.question + s.situation)}` })), remember: cases.data.remember },
      attempts: me.quiz[`m${m.id}`] || [],
      parts: unitsIn({ type: "quiz", id: m.id }).map((u) => ({ id: u.id, kind: u.kind, label: u.label.replace(/^[^:]+: /, ""), written: this.content.has(u.id), versions: this.content.versions(u.id) })),
      ai: this.aiStatus(),
      job: this.generator.status(),
    };
  }

  /** Mark a module test here, so the record cannot disagree with the saved answer key. @param answers - { key: optionIndex } */
  submitQuiz(/** @type {number} */ moduleId, /** @type {Record<string, number>} */ answers, /** @type {{ email: string, role: string }} */ user) {
    const q = this.quiz(moduleId, user);
    if (!q.mcq) throw fail("This module's test has not been written yet.", 409, "not_written");
    const given = answers && typeof answers === "object" ? answers : {};
    const chapterId = (/** @type {string} */ number) => q.module.chapters.find((c) => c.number === number)?.id || "";
    const marked = q.mcq.questions.map((/** @type {QuizMcqQuestion} */ x) => ({ key: x.key, good: Number(given[x.key]) === x.answer && given[x.key] !== undefined && given[x.key] !== null && given[x.key] !== "", chapter: chapterId(x.chapter), kind: "mcq", ref: `m${q.module.id}` }));
    if (!Object.keys(given).some((k) => marked.some((/** @type {Shape3} */ m) => m.key === k))) throw fail("These answers belong to an older version of the test. Reload the page.", 409, "stale");
    this.progress.quiz(user.email, `m${q.module.id}`, marked);
    return { score: marked.filter((/** @type {Shape3} */ m) => m.good).length, total: marked.length, marked: marked.map((/** @type {Shape3} */ m) => ({ key: m.key, good: m.good })) };
  }

  /* ------------------------------------------------------------------------------------------- revision */
  /**
   * A revision key → what to show, from the current text or an earlier version of it. null when it no longer exists.
   * @returns {Item | null}
   */
  resolve(/** @type {string} */ key) {
    const [kind, ref] = String(key).split(":");
    const find = (/** @type {string} */ unitId, /** @type {(d: VerifyKeyData) => ShuffleOption | undefined} */ pick) => {
      const rec = this.content.record(unitId);
      for (const v of rec ? [rec.current, ...(rec.history || [])] : []) {
        const hit = pick(v.data);
        if (hit) return hit;
      }
      return null;
    };
    if (kind === "term") {
      const t = TERM_BY_SLUG.get(ref);
      const card = t && this.cards().get(ref);
      return card ? { key, kind, chapter: t.chapter, front: `What does “${card.term}” mean?`, answer: card.simple_meaning, more: `${card.how_to_interpret} Common mistake: ${card.common_mistakes}` } : null;
    }
    if (kind === "mcq") {
      const q = find(`mcq:${ref}`, (d) => d.questions.find((x) => `mcq:${ref}:${keyOf(x.question)}` === key));
      if (!q) return null;
      const c = moduleOf(ref.slice(1)).chapters.find((x) => x.number === q.chapter);
      return { key, kind, chapter: c ? c.id : "", front: q.question, options: q.options, correct: q.answer, answer: q.options[q.answer], more: q.explanation };
    }
    if (kind === "q") {
      const q = find(`extras:${ref}`, (d) => d.questions.find((x) => `q:${ref}:${keyOf(x.question)}` === key));
      return q ? { key, kind, chapter: ref, front: q.question, answer: q.answer, more: "" } : null;
    }
    if (kind === "case") {
      const s = find(`cases:${ref}`, (d) => d.scenarios.find((x) => `case:${ref}:${keyOf(x.question + x.situation)}` === key));
      if (!s) return null;
      const c = moduleOf(ref.slice(1)).chapters.find((x) => x.number === s.chapter);
      return { key, kind, chapter: c ? c.id : "", front: `${s.situation}\n\n${s.question}`, answer: s.answer, more: s.explanation };
    }
    if (kind === "scen") {
      const meta = SCENARIO_META.get(Number(ref));
      const u = meta && unitOfScenario(meta.n);
      const d = u && this._data(u.id);
      const i = d && d.items.find((x) => x.n === meta.n);
      return i ? { key, kind, chapter: meta.chapter, front: meta.setup, answer: i.balanced, more: `${i.lesson} Trap: ${i.trap}` } : null;
    }
    return null;
  }

  revision(/** @type {{ email: string, role: string }} */ user) {
    const me = this.progress.get(user.email);
    const named = (/** @type {Item} */ item) => {
      const c = chapterOf(item.chapter);
      return { ...item, chapterNumber: c ? c.number : "", chapterTitle: c ? c.title : "" };
    };
    const due = this.progress
      .due(me)
      .map((d) => {
        const r = this.resolve(d.key);
        return r ? named({ ...r, box: d.box, wrong: d.wrong, right: d.right }) : null;
      })
      .filter(Boolean);
    const later = Object.values(me.review).filter((v) => Date.parse(v.due) > this.now());
    const nextDue = later.map((v) => v.due).sort()[0] || null;
    return { due: due.slice(0, 40), dueCount: due.length, waiting: later.length, nextDue, weak: this._weak(me) };
  }

  /** A self-marked answer. The key must be one the saved course has: the chapter is read from it, never from the request. */
  mark(/** @type {string} */ key, /** @type {string} */ rating, /** @type {{ email: string, role: string }} */ user) {
    const item = this.resolve(key);
    if (!item) throw fail("That question is not in the saved course any more.", 404, "not_found");
    this.progress.mark(user.email, { key: item.key, rating, chapter: item.chapter, kind: item.kind, ref: String(key).split(":")[1] });
    return { ok: true };
  }

  /* ------------------------------------------------------------------------------------------- practice */
  practice(/** @type {{ email: string, role: string }} */ user) {
    const me = this.progress.get(user.email);
    const bank = [...SCENARIO_META.values()].map((s) => {
      const d = this._data(unitOfScenario(s.n).id);
      return { n: s.n, setup: s.setup, group: s.group, chapter: s.chapter, number: s.number, key: `scen:${s.n}`, reading: d ? d.items.find((x) => x.n === s.n) || null : null, inRevision: Boolean(me.review[`scen:${s.n}`]) };
    });
    // flashcards: written term cards, those of chapters already read first
    const cards = [...this.cards().values()].map((c) => {
      const t = TERM_BY_SLUG.get(c.slug);
      return { key: `term:${c.slug}`, term: c.term, meaning: c.simple_meaning, interpret: c.how_to_interpret, module: t.module, chapter: t.chapter, read: Boolean(me.read[t.chapter]) };
    });
    return { groups: SCENARIOS.map((g) => g.title), scenarios: bank, cards };
  }

  /* ------------------------------------------------------------------------------------------- glossary */
  glossary() {
    const cards = this.cards();
    return {
      terms: ALL_TERMS.map((t) => {
        const c = cards.get(t.slug);
        return { term: t.term, slug: t.slug, module: t.module, chapter: t.chapter, number: t.number, fullForm: c ? c.full_form : "", meaning: c ? c.simple_meaning : "" };
      }).sort((a, b) => a.term.localeCompare(b.term, "en", { sensitivity: "base" })),
      modules: MODULES.map((m) => ({ id: m.id, title: m.title })),
    };
  }

  term(/** @type {string} */ slug, /** @type {{ email: string, role: string }} */ user) {
    const t = TERM_BY_SLUG.get(String(slug));
    if (!t) throw fail("That term is not in the course.", 404, "not_found");
    const me = this.progress.get(user.email);
    const c = chapterOf(t.chapter);
    const u = unitOfTerm(t);
    const card = this.cards().get(t.slug) || null;
    return {
      term: t.term,
      slug: t.slug,
      chapter: { id: c.id, number: c.number, title: c.title },
      unit: u ? u.id : "",
      card: card && { ...card, related: card.related.map((name) => ({ name, slug: TERM_BY_SLUG.has(slugOf(name)) ? slugOf(name) : "" })) },
      check: card ? [card.how_it_works, card.simple_meaning, card.how_to_interpret].some(needsCheck) : false,
      official: cardsFor(c),
      mine: { bookmarked: Boolean(me.bookmarks[`term:${t.slug}`]), note: me.notes[`term:${t.slug}`] ? me.notes[`term:${t.slug}`].text : "" },
    };
  }

  /* --------------------------------------------------------------------------------------------- search */
  _searchIndex() {
    if (this._index && this._index.stamp === this.content.stamp) return this._index.rows;
    /** @type {Row[]} */ const rows = [];
    const add = (/** @type {string} */ type, /** @type {string} */ ref, /** @type {string} */ title, /** @type {string} */ where, /** @type {string} */ text, /** @type {number} */ weight) => rows.push({ type, ref, title, where, text: String(text || ""), hay: `${title}\n${text || ""}`.toLowerCase(), weight });
    for (const m of MODULES) {
      add("module", `m${m.id}`, `Module ${m.id}: ${m.title}`, "Module", m.goal, 6);
      for (const c of m.chapters) {
        add("chapter", c.id, `${c.number} ${c.title}`, `Module ${m.id}`, c.subs.map((s) => `${s.number} ${s.title}`).join(" · "), 8);
        const lesson = this._data(`lesson:${c.id}`);
        if (lesson) {
          add("chapter", c.id, `${c.number} ${c.title}`, "Lesson", [lesson.introduction, ...lesson.basics, ...lesson.summary].join(" "), 3);
          for (const s of lesson.sections) add("chapter", c.id, `${s.number} ${s.title}`, `Chapter ${c.number}`, `${s.explanation} ${s.why} ${s.comparison} ${s.example}`, 2);
        }
        const x = this._data(`extras:${c.id}`);
        if (x) add("chapter", c.id, `${c.number} ${c.title}`, "Tables and knowledge check", [...x.applications, ...x.limitations, ...x.questions.flatMap((/** @type {{ question: string, answer: string }} */ q) => [q.question, q.answer]), ...x.misconceptions.flatMap((/** @type {{ myth: string, truth: string }} */ y) => [y.myth, y.truth]), ...x.tables.flatMap((/** @type {{ title: string, columns: string[], rows: string[][] }} */ t) => [t.title, ...t.rows.flat()])].join(" "), 1);
        for (const s of c.scenarios || []) {
          const d = this._data(unitOfScenario(s.n).id);
          const i = d && d.items.find((/** @type {number} */ y) => y.n === s.n);
          add("scenario", c.id, `Scenario ${s.n}`, `Chapter ${c.number}`, `${s.setup} ${i ? `${i.headline} ${i.reading} ${i.lesson}` : ""}`, 3);
        }
      }
    }
    const cards = this.cards();
    for (const t of ALL_TERMS) {
      const c = cards.get(t.slug);
      add("term", t.slug, t.term, "Glossary", c ? `${c.full_form}. ${c.simple_meaning} ${c.how_it_works} ${c.how_to_interpret}` : `Taught in chapter ${t.number}.`, 7);
    }
    this._index = { stamp: this.content.stamp, rows };
    return rows;
  }

  search(/** @type {string} */ q, /** @type {{ email: string, role?: string }} */ user) {
    const query = String(q || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
    if (query.length < 2) return { q: query, results: [], more: 0 };
    const words = query.split(" ");
    const me = this.progress.get(user.email);
    const mine = Object.entries(me.notes).map(([ref, n]) => ({ type: "note", ref, title: n.title, where: "My note", text: n.text, hay: `${n.title}\n${n.text}`.toLowerCase(), weight: 5 }));
    const hits = [...this._searchIndex(), ...mine]
      .filter((r) => words.every((w) => r.hay.includes(w)))
      .map((r) => {
        const title = r.title.toLowerCase();
        const score = r.weight + (title === query ? 40 : 0) + (title.replace(/^[\d.]+ /, "").startsWith(query) ? 12 : 0) + (title.includes(query) ? 10 : 0);
        return { r, score };
      })
      .sort((a, b) => b.score - a.score);
    /** @type {Set<string>} */ const seen = new Set();
    /** @type {Row[]} */ const out = [];
    for (const { r } of hits) {
      const k = `${r.type}|${r.ref}|${r.title}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ type: r.type, ref: r.ref, title: r.title, where: r.where, snippet: snippet(r.text, words) });
    }
    return { q: query, results: out.slice(0, 40), more: Math.max(0, out.length - 40) };
  }

  /* ---------------------------------------------------------------------------------- bookmarks and notes */
  /** A bookmark's or note's address must be a real place in the course; its title comes from here, never from the request. */
  titleOf(/** @type {string} */ ref) {
    const r = String(ref || "");
    const c = chapterOf(r);
    if (c) return `${c.number} ${c.title}`;
    if (r.startsWith("term:") && TERM_BY_SLUG.has(r.slice(5))) return TERM_BY_SLUG.get(r.slice(5)).term;
    if (r.startsWith("scen:") && SCENARIO_META.has(Number(r.slice(5)))) return `Scenario ${Number(r.slice(5))}`;
    throw fail("That is not a place in the course.", 400, "bad_ref");
  }

  saved(/** @type {{ email: string, role?: string }} */ user) {
    const me = this.progress.get(user.email);
    const list = (/** @type {Obj} */ obj) => Object.entries(obj).map(([ref, v]) => ({ ref, ...v })).sort((a, b) => (a.at < b.at ? 1 : -1));
    return { bookmarks: list(me.bookmarks), notes: list(me.notes) };
  }

  setRead(/** @type {string} */ id, /** @type {boolean} */ on, /** @type {User} */ user) {
    if (!chapterOf(id)) throw fail("There is no such chapter.", 404, "not_found");
    this.progress.markRead(user.email, id, on);
    return { ok: true, read: Boolean(on) };
  }
  visit(/** @type {string} */ id, /** @type {string} */ user) {
    if (!chapterOf(id)) throw fail("There is no such chapter.", 404, "not_found");
    this.progress.visit(user.email, id);
    return { ok: true };
  }
  setBookmark(/** @type {string} */ ref, /** @type {boolean} */ on, /** @type {{ email: string, role: string }} */ user) {
    this.progress.bookmark(user.email, ref, this.titleOf(ref), on);
    return { ok: true, bookmarked: Boolean(on) };
  }
  setNote(/** @type {string} */ ref, /** @type {string} */ text, /** @type {{ email: string, role: string }} */ user) {
    this.progress.note(user.email, ref, this.titleOf(ref), text);
    return { ok: true };
  }

  /* ------------------------------------------------------------------------------------------- writing */
  studio() {
    const modules = MODULES.map((m) => ({ id: m.id, title: m.title, written: this._ready(unitsIn({ type: "module", id: m.id })) }));
    const written = this.content.records().map((r) => r.current);
    /** @type {Record<string, number>} */ const by = {};
    for (const v of written) {
      const k = `${v.company} · ${v.model}`;
      by[k] = (by[k] || 0) + 1;
    }
    return {
      modules,
      parts: this._ready(UNITS),
      writtenBy: Object.entries(by).map(([name, parts]) => ({ name, parts })).sort((a, b) => b.parts - a.parts),
      job: this.generator.status(),
      ai: this.aiStatus(),
    };
  }

  restore(/** @type {string} */ unitId, /** @type {string} */ at, /** @type {string} */ by) {
    if (!unitOf(unitId)) throw fail("There is no such part.", 404, "not_found");
    if (this.generator.busy()) throw fail("Pause the writer before putting an earlier version back.", 409, "busy");
    const rec = this.content.restore(unitId, String(at));
    if (!rec) throw fail("That earlier version is not kept any more.", 404, "not_found");
    return { versions: this.content.versions(unitId), by };
  }

  exportHtml(/** @type {User} */ user) {
    const me = this.progress.get(user.email);
    return exportHtml({ content: this.content, notes: me.notes, at: new Date(this.now() + 5.5 * 3600000).toISOString().slice(0, 10) });
  }

  /** For the live channel and the supervisor. */
  fingerprint() {
    const j = this.generator.status();
    return [this.content.stamp, j.status, j.written, j.current ? `${j.current.id}:${j.current.model}:${j.current.attempt}` : "", j.failed.length];
  }
}

/** A short piece of text around the first word found. */
function snippet(/** @type {string} */ text, /** @type {string[]} */ words) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  const low = t.toLowerCase();
  const at = words.map((w) => low.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] || 0;
  let from = Math.max(0, at - 60);
  if (from > 0) from = t.indexOf(" ", from) + 1 || from;
  let to = Math.min(t.length, from + 180);
  if (to < t.length) to = t.lastIndexOf(" ", to) > from ? t.lastIndexOf(" ", to) : to;
  return `${from > 0 ? "… " : ""}${t.slice(from, to)}${to < t.length ? " …" : ""}`;
}

module.exports = { AcademyService, snippet };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("../ai/service").AiService>} AiService */
/** @typedef {InstanceType<typeof import("../docs").FileDocs>} FileDocs */
/** @typedef {import("../types/http").Log} Log */
/** @typedef {import("./curriculum").ChScenario} ChScenario */
/** @typedef {import("./curriculum").ModuleOfChapter} ModuleOfChapter */
/** @typedef {import("./progress").CopyAnswers} CopyAnswers */
/** @typedef {import("./progress").CopyBookmarksM1c2} CopyBookmarksM1c2 */
/** @typedef {import("./progress").CopyBookmarks} CopyBookmarks */
/** @typedef {import("./progress").CopyNotes} CopyNotes */
/** @typedef {import("./progress").CopyQuizM1Row} CopyQuizM1Row */
/** @typedef {import("./progress").CopyQuiz} CopyQuiz */
/** @typedef {import("./progress").CopyRead} CopyRead */
/** @typedef {import("./progress").CopyReview} CopyReview */
/** @typedef {import("./progress").EmptyAnswers} EmptyAnswers */
/** @typedef {import("./progress").EmptyBookmarks} EmptyBookmarks */
/** @typedef {import("./progress").EmptyNotes} EmptyNotes */
/** @typedef {import("./progress").EmptyQuiz} EmptyQuiz */
/** @typedef {import("./progress").EmptyRead} EmptyRead */
/** @typedef {import("./progress").EmptyReview} EmptyReview */
/** @typedef {import("./units").UnitsInRow} UnitsInRow */
/** @typedef {import("./units").UnitsOfChapterRow} UnitsOfChapterRow */
/** @typedef {import("./writer").ShuffleOption} ShuffleOption */
/** @typedef {import("./writer").VerifyKeyData} VerifyKeyData */
/** @typedef {NonNullable<NonNullable<ReturnType<AcademyService["contextFor"]>>["lessons"]>} ContextForLessons */
/** @typedef {NonNullable<ReturnType<AcademyService["contextFor"]>> & { lessons?: ContextForLessons }} ContextForOut */
/** @typedef {{ term: string, slug: string, chapter: string, module: number, number: string }} Shape */
/** @typedef {{ docs: FileDocs, ai?: AiService | null, now?: () => number, log?: Log, gapMs?: number, sleep?: () => Promise<void>, onChange?: ((name: string) => unknown) | null }} ConstructorArgs */
/** @typedef {{ email: string, name: string, picture: string, role: string, owner: boolean }} User */
/** @typedef {{ id: string, read: CopyRead | EmptyRead, bookmarks: CopyBookmarks | EmptyBookmarks, notes: CopyNotes | EmptyNotes, quiz: CopyQuiz | EmptyQuiz, review: CopyReview | EmptyReview, answers: CopyAnswers | EmptyAnswers, last: number | null }} Me */
/** @typedef {{ introduction: string, basics: string[], sections: Section[], examples: { title: string, story: string, takeaway: string }[], summary: string[] }} Lesson */
/** @typedef {{ number: string, title: string, explanation: string, comparison: string, why: string, example: string }} Section */
/** @typedef {{ title: string, situation: string, question: string, answer: string, explanation: string, chapter: string }} Shape2 */
/** @typedef {NonNullable<NonNullable<NonNullable<ReturnType<AcademyService["quiz"]>>["mcq"]>["questions"]>[number]} QuizMcqQuestion */
/** @typedef {{ key: string, good: boolean, chapter: string, kind: string, ref: string }} Shape3 */
/** @typedef {{ key: string, kind: string, chapter: string, front: string, options?: string[], correct?: number, answer: string, more: string, box?: number, wrong?: number, right?: number }} Item */
/** @typedef {{ m1c2?: CopyBookmarksM1c2, "term:ipo"?: { title: string, text: string, at: string } }} Obj */
/** @typedef {{ term: string, slug: string, full_form: string, simple_meaning: string, how_it_works: string, example: string, how_to_interpret: string, bullish_bearish: string, common_mistakes: string, related: string[], unit: string, by: By }} MapT */
/** @typedef {{ model: string, company: string, free: boolean, at: string }} By */
/** @typedef {{ type: string, ref: string, title: string, where: string, text?: string, hay?: string, weight?: number, snippet?: string }} Row */
