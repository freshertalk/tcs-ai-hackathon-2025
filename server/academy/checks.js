"use strict";
// The quality gate. Nothing the AI writes is saved until it passes: complete (every subchapter, term, question and scenario asked
// for, with every field), unbroken (no cut-off sentences, placeholders or ragged tables) and honest (no promise of profit, no
// invented dated history, no claim of live data, no web address of its own). What fails is described, so the next try can fix it.
//
// It checks shape and honesty, not truth: no program can prove an explanation correct. A module test's answer key is also put to
// a second free model (writer.js); where they disagree the question says so.
//
// Pure: data in, { ok, problems, data } out. `data` is the cleaned copy that gets saved.

const { moduleOf, chapterOf, slugOf } = require("./curriculum");

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s)\]}>"']+/gi;

const cleanText = (/** @type {string} */ x, /** @type {number} */ max = 6000) =>
  String(x === null || x === undefined ? "" : x)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/<\/?[a-z][^>]{0,200}>/gi, "")
    .replace(URL_RE, "(see the official links on this page)")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);

const arrayOf = (/** @type {(string | string[] | XRow)[]} */ x) => (Array.isArray(x) ? x : []);

const PLACEHOLDER = /(lorem ipsum|\bTODO\b|\bTBD\b|\bto be (?:added|written|completed)\b|\[(?:insert|your|add|example|placeholder)[^\]]{0,60}\]|\bas an ai(?: language model)?\b|\bI (?:cannot|can't|am unable to) (?:provide|help|write|generate)\b|\brest of (?:the )?(?:content|answer|sections?)\b|\band so on for the (?:other|remaining)\b|\bsame as above\b)/i;

const PROMISE = /(guaranteed|guarantees (?:a )?(?:profit|return|success)|sure[- ]shot|100\s?% (?:accurate|accuracy|sure|safe|success|profit)|risk[- ]free (?:profits?|returns?|money|trades?)|never fails|always (?:works|profitable|makes money)|can(?:not|'t) lose|assured (?:profit|returns?))/i;
const NEGATED = /\b(no|not|never|nothing|none|neither|nobody|isn't|aren't|don't|doesn't|can't|cannot|won't|without|myth|beware|avoid|false|wrong|claim\w*|promis\w*|scam\w*|fraud\w*|distrust|suspicious|red flag|unlike|rather than|instead of)\b/i;

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)";
const DATED = new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+20\\d\\d|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d\\d)\\b`, "i");
const MOVED = /\b(fell|rose|crashed|jumped|gained|lost|closed at|opened at|traded at|touched|plunged|surged|dropped|rallied)\b/i;
const LIVE = /\b(as of today|currently (?:trading|trades|stands|quotes) at|today'?s (?:price|level|close) (?:is|of)|right now (?:is|stands|trades) at|the latest (?:price|level) (?:is|of))\b/i;

const sentences = (/** @type {string} */ s) => String(s).split(/(?<=[.!?])\s+|\n+/);

/** The honesty rules for one piece of text. @returns a problem, or "" */
function dishonest(/** @type {string} */ value, /** @type {{ claims?: boolean }} */ { claims = true } = {}) {
  for (const s of sentences(value)) {
    if (claims) {
      const m = s.match(PROMISE);
      if (m && !NEGATED.test(s.replace(m[0], " "))) return `promises a certain result ("${s.slice(0, 110)}")`;
    }
    if (DATED.test(s) && MOVED.test(s)) return `states a dated price move as history ("${s.slice(0, 110)}")`;
    if (LIVE.test(s)) return `claims live or current data ("${s.slice(0, 110)}")`;
  }
  return "";
}

const ENDS = /[.!?:;)\]"'”’%…\d]$/;

/** A collector: every piece of prose goes through here and comes back cleaned. */
function gate() {
  /** @type {string[]} */ const problems = [];
  const fail = (/** @type {string} */ p) => {
    if (problems.length < 14) problems.push(p);
  };
  /**
   * @param min     the fewest characters that can be a real answer
   * @param whole   prose that must end like a finished sentence (catches cut-off text)
   * @param claims  false for text that is allowed to quote a wrong claim (a myth, a wrong option)
   */
  const prose = (/** @type {string} */ value, /** @type {string} */ where, /** @type {{ min?: number, max?: number, whole?: boolean, claims?: boolean }} */ { min = 1, max = 6000, whole = false, claims = true } = {}) => {
    const t = cleanText(value, max);
    if (t.length < min) fail(`${where} is ${t.length ? "too short" : "missing"} (${t.length} characters, at least ${min} needed)`);
    else {
      if (PLACEHOLDER.test(t)) fail(`${where} holds a placeholder or a remark instead of finished text`);
      if (whole && t.length >= 60 && !ENDS.test(t)) fail(`${where} seems cut off: it ends "…${t.slice(-40)}"`);
      const bad = dishonest(t, { claims });
      if (bad) fail(`${where} ${bad}`);
    }
    return t;
  };
  const list = (/** @type {string[]} */ value, /** @type {string} */ where, /** @type {{ min?: number, max?: number, each?: number, claims?: boolean }} */ { min = 1, max = 12, each = 15, claims = true } = {}) => {
    const items = arrayOf(value).slice(0, max).map((v, i) => prose(v, `${where}[${i + 1}]`, { min: each, max: 1200, claims }));
    if (items.length < min) fail(`${where} needs at least ${min} items, got ${items.length}`);
    return items;
  };
  return { problems, fail, prose, list };
}

const chapterNumbers = (/** @type {number} */ moduleId) => moduleOf(moduleId).chapters.map((c) => c.number);

const CHECKS = {
  lesson(/** @type {UnitsOfChapterRow} */ unit, /** @type {Shape} */ d, /** @type {GateOut} */ g) {
    const c = chapterOf(unit.chapter);
    const thin = c.kind === "scenarios";
    /** @type {Shape} */ const out = {
      introduction: g.prose(d.introduction, "introduction", { min: thin ? 150 : 220, whole: true }),
      basics: g.list(d.basics, "basics", { min: 3, max: 10, each: 20 }),
      sections: [],
      examples: [],
      summary: g.list(d.summary, "summary", { min: 3, max: 10, each: 20 }),
    };
    const given = arrayOf(d.sections);
    c.subs.forEach((sub, i) => {
      const bare = (/** @type {Section} */ x) => String((x && x.number) || "").replace(/[^\d.]/g, "").replace(/\.$/, "");
      const s = given.find((x) => bare(x) === sub.number) || (given.length === c.subs.length && !given.some((x) => c.subs.some((o) => bare(x) === o.number)) ? given[i] : null);
      if (!s) return g.fail(`the section for subchapter ${sub.number} "${sub.title}" is missing`);
      return out.sections.push({
        number: sub.number,
        title: sub.title,
        explanation: g.prose(s.explanation, `section ${sub.number} explanation`, { min: thin ? 250 : 420, max: 7000, whole: true }),
        comparison: g.prose(s.comparison, `section ${sub.number} comparison`, { min: 40, whole: true }),
        why: g.prose(s.why, `section ${sub.number} why`, { min: 60, whole: true }),
        example: g.prose(s.example, `section ${sub.number} example`, { min: 60, max: 3000, whole: true }),
      });
    });
    out.examples = arrayOf(d.examples)
      .slice(0, 4)
      .map((x, i) => ({
        title: g.prose(x && x.title, `example ${i + 1} title`, { min: 4, max: 160 }),
        story: g.prose(x && x.story, `example ${i + 1} story`, { min: 120, max: 3000, whole: true }),
        takeaway: g.prose(x && x.takeaway, `example ${i + 1} takeaway`, { min: 30, whole: true }),
      }));
    if (out.examples.length < 2) g.fail(`at least 2 practical examples are needed, got ${out.examples.length}`);
    if (!out.examples.some((x) => /\d/.test(x.story)) && !out.sections.some((s) => /\d/.test(s.example))) g.fail("no example uses any number");
    return out;
  },

  extras(/** @type {UnitsOfChapterRow} */ unit, /** @type {Shape2} */ d, /** @type {GateOut} */ g) {
    const tables = arrayOf(d.tables)
      .slice(0, 4)
      .map((t, i) => {
        const columns = arrayOf(t && t.columns).map((x) => g.prose(x, `table ${i + 1} heading`, { min: 1, max: 80 }));
        const rows = arrayOf(t && t.rows)
          .slice(0, 16)
          .map((r) => arrayOf(r).map((x) => g.prose(x, `table ${i + 1} cell`, { min: 1, max: 400, claims: false })));
        if (columns.length < 2 || columns.length > 6) g.fail(`table ${i + 1} needs 2 to 6 columns, got ${columns.length}`);
        if (rows.length < 2) g.fail(`table ${i + 1} needs at least 2 rows`);
        if (rows.some((r) => r.length !== columns.length)) g.fail(`table ${i + 1} has a row whose number of cells differs from its ${columns.length} columns`);
        return { title: g.prose(t && t.title, `table ${i + 1} title`, { min: 4, max: 160 }), columns, rows };
      });
    if (!tables.length) g.fail("at least one comparison table is needed");
    const out = {
      tables,
      bullish: g.list(d.bullish, "bullish", { min: 2 }),
      bearish: g.list(d.bearish, "bearish", { min: 2 }),
      limitations: g.list(d.limitations, "limitations", { min: 2 }),
      facts: g.list(d.facts, "facts", { min: 1 }),
      interpretations: g.list(d.interpretations, "interpretations", { min: 1 }),
      assumptions: g.list(d.assumptions, "assumptions", { min: 1 }),
      applications: g.list(d.applications, "applications", { min: 3 }),
      misconceptions: arrayOf(d.misconceptions)
        .slice(0, 8)
        .map((x, i) => ({ myth: g.prose(x && x.myth, `misconception ${i + 1}`, { min: 12, claims: false }), truth: g.prose(x && x.truth, `misconception ${i + 1} truth`, { min: 30, whole: true, claims: false }) })),
      questions: arrayOf(d.questions)
        .slice(0, 10)
        .map((x, i) => ({ question: g.prose(x && x.question, `knowledge question ${i + 1}`, { min: 12, max: 600 }), answer: g.prose(x && x.answer, `knowledge answer ${i + 1}`, { min: 40, whole: true }) })),
    };
    if (out.misconceptions.length < 3) g.fail(`at least 3 misconceptions are needed, got ${out.misconceptions.length}`);
    if (out.questions.length < 5) g.fail(`at least 5 knowledge-check questions are needed, got ${out.questions.length}`);
    if (new Set(out.questions.map((q) => q.question.toLowerCase())).size !== out.questions.length) g.fail("a knowledge-check question is repeated");
    return out;
  },

  terms(/** @type {UnitsOfChapterRow} */ unit, /** @type {ReadJsonOut} */ d, /** @type {GateOut} */ g) {
    const given = arrayOf(d.terms);
    const key = (/** @type {string} */ x) => slugOf(String(x || "").replace(/\([^)]*\)/g, ""));
    /** @type {Term[]} */ const terms = [];
    unit.terms.forEach((/** @type {string} */ name) => {
      const t = given.find((x) => x && slugOf(x.term || "") === slugOf(name)) || given.find((x) => x && key(x.term) === key(name));
      if (!t) return g.fail(`the card for "${name}" is missing`);
      const card = {
        term: name,
        slug: slugOf(name),
        full_form: g.prose(t.full_form, `${name}: full form`, { min: 2, max: 240 }),
        simple_meaning: g.prose(t.simple_meaning, `${name}: simple meaning`, { min: 25, whole: true }),
        how_it_works: g.prose(t.how_it_works, `${name}: how it works`, { min: 50, whole: true }),
        example: g.prose(t.example, `${name}: practical example`, { min: 50, whole: true }),
        how_to_interpret: g.prose(t.how_to_interpret, `${name}: how to interpret it`, { min: 35, whole: true }),
        bullish_bearish: g.prose(t.bullish_bearish, `${name}: bullish or bearish impact`, { min: 35, whole: true }),
        common_mistakes: g.prose(t.common_mistakes, `${name}: common mistakes`, { min: 25, whole: true }),
        related: g.list(t.related, `${name}: related terms`, { min: 2, max: 8, each: 2 }),
      };
      if (card.bullish_bearish && !/bull|bear|neutral|direction|neither|positive|negative|favourabl|unfavourabl/i.test(card.bullish_bearish)) g.fail(`${name}: the bullish or bearish impact says nothing about either`);
      return terms.push(card);
    });
    return { terms };
  },

  mcq(/** @type {UnitsInRow} */ unit, /** @type {{ questions: Question[] }} */ d, /** @type {GateOut} */ g) {
    const numbers = chapterNumbers(unit.module);
    const given = arrayOf(d.questions);
    if (given.length !== 10) g.fail(`exactly 10 multiple-choice questions are needed, got ${given.length}`);
    const questions = given.slice(0, 10).map((x, i) => {
      const options = arrayOf(x && x.options).map((o) => g.prose(o, `question ${i + 1} option`, { min: 1, max: 400, claims: false }).replace(/^\(?[A-Da-d1-4][).:]\s+/, ""));
      if (options.length !== 4) g.fail(`question ${i + 1} needs exactly 4 options, got ${options.length}`);
      else if (new Set(options.map((o) => o.toLowerCase())).size !== 4) g.fail(`question ${i + 1} repeats an option`);
      const answer = Number(x && x.answer);
      if (!Number.isInteger(answer) || answer < 0 || answer > 3) g.fail(`question ${i + 1} has no valid answer (0 to 3)`);
      const explanation = g.prose(x && x.explanation, `question ${i + 1} explanation`, { min: 60, whole: true, claims: false });
      if (/\b(?:[Oo]ption|[Cc]hoice|[Aa]nswer)\s+(?:[A-D]\b|[0-4]\b)/.test(explanation)) g.fail(`question ${i + 1}'s explanation refers to an option by letter or number`);
      const chapter = String((x && x.chapter) || "").replace(/[^\d.]/g, "");
      return { question: g.prose(x && x.question, `question ${i + 1}`, { min: 15, max: 700, claims: false }), options, answer, explanation, chapter: numbers.includes(chapter) ? chapter : numbers[Math.min(numbers.length - 1, Math.floor((i * numbers.length) / 10))] };
    });
    if (new Set(questions.map((q) => q.question.toLowerCase())).size !== questions.length) g.fail("a question is repeated");
    if (questions.some((q) => q.options.some((o) => /^(all|none|both) of (the )?(above|these)|^both [A-D] and [A-D]/i.test(o)))) g.fail("do not use \"all of the above\" or \"none of the above\": options are shuffled");
    return { questions };
  },

  cases(/** @type {UnitsInRow} */ unit, /** @type {{ scenarios: Question[], remember: { term: string, why: string }[] }} */ d, /** @type {GateOut} */ g) {
    const numbers = chapterNumbers(unit.module);
    const given = arrayOf(d.scenarios);
    if (given.length !== 5) g.fail(`exactly 5 practical scenario questions are needed, got ${given.length}`);
    const scenarios = given.slice(0, 5).map((x, i) => {
      const chapter = String((x && x.chapter) || "").replace(/[^\d.]/g, "");
      return {
        title: g.prose(x && x.title, `scenario ${i + 1} title`, { min: 4, max: 160 }),
        situation: g.prose(x && x.situation, `scenario ${i + 1} situation`, { min: 80, whole: true }),
        question: g.prose(x && x.question, `scenario ${i + 1} question`, { min: 15, max: 700 }),
        answer: g.prose(x && x.answer, `scenario ${i + 1} answer`, { min: 60, whole: true }),
        explanation: g.prose(x && x.explanation, `scenario ${i + 1} explanation`, { min: 80, whole: true }),
        chapter: numbers.includes(chapter) ? chapter : numbers[Math.min(numbers.length - 1, i)],
      };
    });
    const remember = arrayOf(d.remember)
      .slice(0, 18)
      .map((x, i) => ({ term: g.prose(x && x.term, `term to remember ${i + 1}`, { min: 2, max: 120 }), why: g.prose(x && x.why, `term to remember ${i + 1} line`, { min: 15, max: 400 }) }));
    if (remember.length < 6) g.fail(`at least 8 important terms to remember are needed, got ${remember.length}`);
    return { scenarios, remember };
  },

  scen(/** @type {UnitsOfChapterRow} */ unit, /** @type {{ items: Item[] }} */ d, /** @type {GateOut} */ g) {
    const given = arrayOf(d.items);
    /** @type {Item[]} */ const items = [];
    unit.items.forEach((/** @type {ChScenario} */ want) => {
      const x = given.find((s) => s && Number(s.n) === want.n);
      if (!x) return g.fail(`the interpretation of scenario ${want.n} is missing`);
      const at = `scenario ${want.n}`;
      return items.push({
        n: want.n,
        // the setup is the course's own words, never the model's
        setup: want.setup,
        headline: g.prose(x.headline, `${at} headline`, { min: 6, max: 160 }),
        reading: g.prose(x.reading, `${at} reading`, { min: 120, whole: true }),
        bullish: g.prose(x.bullish, `${at} bullish reading`, { min: 60, whole: true }),
        bearish: g.prose(x.bearish, `${at} bearish reading`, { min: 60, whole: true }),
        balanced: g.prose(x.balanced, `${at} balanced reading`, { min: 60, whole: true }),
        confirms: g.list(x.confirms, `${at} confirms`, { min: 2, max: 6, each: 10 }),
        invalidates: g.list(x.invalidates, `${at} invalidates`, { min: 2, max: 6, each: 10 }),
        trap: g.prose(x.trap, `${at} trap`, { min: 30, whole: true, claims: false }),
        response: g.prose(x.response, `${at} response`, { min: 50, whole: true }),
        lesson: g.prose(x.lesson, `${at} lesson`, { min: 20, whole: true }),
      });
    });
    return { items };
  },
};

/** Returns { ok, problems: string[], data: the cleaned content } */
function checkUnit(/** @type {UnitsOfChapterRow | UnitsInRow} */ unit, /** @type {ReadJsonOut} */ raw) {
  const g = gate();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, problems: ["the answer is not a JSON object"], data: null };
  const run = CHECKS[unit.kind];
  if (!run) return { ok: false, problems: [`unknown unit kind ${unit.kind}`], data: null };
  const data = run(unit, raw, g);
  return { ok: g.problems.length === 0, problems: g.problems, data };
}

module.exports = { checkUnit };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("../ai/providers").ReadJsonOut} ReadJsonOut */
/** @typedef {import("./curriculum").ChScenario} ChScenario */
/** @typedef {import("./units").UnitsInRow} UnitsInRow */
/** @typedef {import("./units").UnitsOfChapterRow} UnitsOfChapterRow */
/** @typedef {{ number?: string, explanation?: string, comparison?: string, why?: string, example?: string, title?: string, story?: string, takeaway?: string, columns?: string[], rows?: string[][], myth?: string, truth?: string, question?: string, answer?: string | number, term?: string, full_form?: string, simple_meaning?: string, how_it_works?: string, how_to_interpret?: string, bullish_bearish?: string, common_mistakes?: string, related?: string[], options?: string[], chapter?: string, situation?: string, n?: number, headline?: string, reading?: string, bullish?: string, bearish?: string, balanced?: string, confirms?: string[], invalidates?: string[], trap?: string, response?: string, lesson?: string }} XRow */
/** @typedef {{ introduction: string, basics: string[], sections: Section[], examples: { title: string, story: string, takeaway: string }[], summary: string[] }} Shape */
/** @typedef {{ number: string, explanation: string, comparison: string, why: string, example: string, title?: string }} Section */
/** @typedef {NonNullable<ReturnType<typeof gate>>} GateOut */
/** @typedef {{ tables: { title: string, columns: string[], rows: string[][] }[], bullish: string[], bearish: string[], limitations: string[], facts: string[], interpretations: string[], assumptions: string[], applications: string[], misconceptions: { myth: string, truth: string }[], questions: { question: string, answer: string }[] }} Shape2 */
/** @typedef {{ question: string, options?: string[], answer: string | number, explanation: string, chapter: string, title?: string, situation?: string }} Question */
/** @typedef {{ n: number, setup: string, headline: string, reading: string, bullish: string, bearish: string, balanced: string, confirms: string[], invalidates: string[], trap: string, response: string, lesson: string }} Item */
/** @typedef {{ term: string, slug: string, full_form: string, simple_meaning: string, how_it_works: string, example: string, how_to_interpret: string, bullish_bearish: string, common_mistakes: string, related: string[] }} Term */
