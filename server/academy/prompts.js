"use strict";
// What the Academy's writer is asked: the owner's teaching specification as the system instructions, one JSON shape per unit kind,
// and a request that names exactly what must be covered (curriculum.js) and what was already taught (continuity).

const { MODULES, moduleOf, chapterOf } = require("./curriculum");

const TEACHER = `You are an expert Indian stock-market educator, trader and analyst writing a course that takes a first-time learner to professional level. You are writing one part of it; the course already has a fixed curriculum.

STYLE
- Extremely simple everyday English, short sentences. Teach as to someone hearing it for the first time.
- Explain every technical term in plain words the moment it first appears.
- Use Indian examples (NSE, BSE, NIFTY 50, NIFTY BANK, SENSEX, well-known Indian listed companies) and rupees (₹).
- Say why it matters, how it works, and what it means for an investor and for a trader.
- Use real-life comparisons and numerical examples. Connect indicators and data to price movement.
- Never skip a concept because it is advanced.
- Write index names in full and keep the word NIFTY.

HONESTY (these rules override everything else)
- Every example with prices, volumes, results or dates is HYPOTHETICAL: say "suppose" or "imagine". Never present an invented event as real history, never give a dated past price move, and never give live or "current" data.
- Never state a current lot size, expiry day, margin, charge, tax rate, session time, policy rate, index constituent or regulation as today's fact. These change. Explain how the thing works, use a clearly hypothetical number if you need one, and say it must be checked on the official NSE, BSE, SEBI or RBI source.
- Separate facts (how something is defined or calculated), interpretations (how people usually read it) and trading assumptions (what a trader chooses to believe).
- Give both the bullish and the bearish reading where one exists. State limitations and misleading signals.
- Never present any indicator, pattern or data point as a guaranteed buy or sell signal, and never promise profit or a win rate.
- Do not write any web address; the page adds checked official links itself.
- Write finished text only: no placeholders, no "to be added", no remarks about yourself.`;

const obj = (/** @type {Record<string, TextOut | ArrOut>} */ properties, /** @type {string[]} */ required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });
const text = (/** @type {string} */ description) => ({ type: "string", description });
const arr = (/** @type {Items} */ items, /** @type {string} */ description) => ({ type: "array", items, description });
const strings = (/** @type {string} */ description) => arr({ type: "string" }, description);

const SCHEMAS = {
  lesson: obj({
    introduction: text("The Introduction: 4 to 7 simple sentences on what the chapter is about and why the learner should care."),
    basics: strings("Basic concepts: 3 to 7 short statements, each one idea explained simply."),
    sections: arr(
      obj({
        number: text("The subchapter number exactly as given."),
        explanation: text("The detailed explanation of this subchapter: 2 to 5 short paragraphs separated by blank lines: what it is and how it works."),
        comparison: text("A real-life comparison that makes it easy to picture."),
        why: text("Why it matters, and what it means for an investor and for a trader."),
        example: text("A worked numerical example in rupees or index points, clearly hypothetical."),
      }),
      "Detailed explanation: exactly one section per subchapter, in the order given."
    ),
    examples: arr(obj({ title: text("Short title."), story: text("A hypothetical Indian-market situation with numbers, step by step."), takeaway: text("What it teaches.") }), "Practical examples: 2 or 3."),
    summary: strings("Summary: 4 to 8 short points."),
  }),
  extras: obj({
    tables: arr(obj({ title: text("What is compared."), columns: strings("2 to 5 column headings."), rows: arr({ type: "array", items: { type: "string" } }, "3 to 10 rows; each row has exactly one cell per column.") }), "Comparison tables: 1 to 3."),
    bullish: strings("Bullish readings related to this chapter: 2 to 5, each with the condition under which it holds. Where the chapter has no price signal, say what is favourable for a company or investor."),
    bearish: strings("Bearish (unfavourable) readings: 2 to 5, each with its condition."),
    limitations: strings("Limitations and misleading signals: 2 to 5."),
    facts: strings("Facts: definitions, calculations or how a process works. 2 to 5."),
    interpretations: strings("Interpretations: how people usually read it. 2 to 5."),
    assumptions: strings("Trading assumptions: what a trader assumes when acting on it. 1 to 4."),
    misconceptions: arr(obj({ myth: text("A common wrong belief."), truth: text("What is actually right, and why.") }), "Common misconceptions: 3 to 6."),
    applications: strings("Real-world applications: 3 to 6 concrete ways to use this when reading news, a chart or a company."),
    questions: arr(obj({ question: text("A knowledge-check question."), answer: text("The answer, explained in 2 to 4 sentences.") }), "Knowledge-check questions: 5 to 8."),
  }),
  terms: obj({
    terms: arr(
      obj({
        term: text("The term exactly as given."),
        full_form: text("The full form of an abbreviation, or \"Not an abbreviation\"."),
        simple_meaning: text("One or two very simple sentences."),
        how_it_works: text("How it works."),
        example: text("A practical, hypothetical Indian-market example, with numbers where they help."),
        how_to_interpret: text("How to read it."),
        bullish_bearish: text("Its bullish and its bearish impact; if it has no direct price direction, say so and when it can matter either way."),
        common_mistakes: text("Common mistakes."),
        related: strings("2 to 5 related terms."),
      }),
      "One card for every term given, in the same order."
    ),
  }),
  mcq: obj({
    questions: arr(
      obj({
        question: text("A clear question that tests understanding."),
        options: strings("Exactly 4 different options."),
        answer: { type: "integer", description: "The position of the correct option: 0, 1, 2 or 3." },
        explanation: text("Why that option is right and why the tempting wrong ones are not. Never refer to options by letter or number."),
        chapter: text("The chapter number the question comes from, for example \"1.2\"."),
      }),
      "Exactly 10 questions, spread across the module's chapters."
    ),
  }),
  cases: obj({
    scenarios: arr(
      obj({
        title: text("Short title."),
        situation: text("A hypothetical practical situation with numbers."),
        question: text("What the learner must decide or explain."),
        answer: text("A model answer."),
        explanation: text("The reasoning, including the other reading and what would change the answer."),
        chapter: text("The chapter number it mainly tests."),
      }),
      "Exactly 5 practical scenario questions."
    ),
    remember: arr(obj({ term: text("An important term of this module."), why: text("One line to remember it by.") }), "Important terms to remember: 8 to 15."),
  }),
  scen: obj({
    items: arr(
      obj({
        n: { type: "integer", description: "The scenario number exactly as given." },
        headline: text("A short title."),
        reading: text("What the facts in the setup show, in simple words, separating what is known from what is guessed."),
        bullish: text("The bullish reading and when it would be right."),
        bearish: text("The bearish reading and when it would be right."),
        balanced: text("The most reasonable reading on this information alone, and how sure one can be."),
        confirms: strings("2 to 4 things to check next that would confirm it."),
        invalidates: strings("2 to 4 things that would prove it wrong."),
        trap: text("The mistake or false signal to watch for."),
        response: text("How a disciplined learner might respond, including doing nothing; with risk control, never an order to buy or sell."),
        lesson: text("The one thing to remember."),
      }),
      "One for every scenario given, in the same order."
    ),
  }),
  solve: obj({ answers: arr(obj({ index: { type: "integer" }, choice: { type: "integer", description: "0, 1, 2 or 3." } }), "Your answer to every question.") }),
};

/** @type {Record<string, string>} */ const TASK = {
  lesson: "Your part: a chapter's LESSON. Cover every subchapter given, one section each, thoroughly but without padding. Each explanation is at least 120 words.",
  extras: "Your part: a chapter's COMPARISON TABLES, BULLISH AND BEARISH READINGS, LIMITATIONS, FACTS / INTERPRETATIONS / ASSUMPTIONS, MISCONCEPTIONS, REAL-WORLD APPLICATIONS and KNOWLEDGE CHECK.",
  terms: "Your part: TERM CARDS. Every card has every field, written for a first-time learner.",
  mcq: "Your part: the end-of-module TEST of exactly 10 multiple-choice questions. Exactly one option is clearly correct; the others are believable but wrong. Check every calculation and make sure the marked answer is truly the correct one.",
  cases: "Your part: exactly 5 end-of-module PRACTICAL SCENARIO QUESTIONS with answers and explanations, and the important terms to remember.",
  scen: "Your part: WORKED INTERPRETATIONS of practical scenarios. The setups are hypothetical and already written; do not change their facts or add real events. Give both sides.",
};

const SYSTEMS = Object.fromEntries(Object.keys(TASK).map((k) => [k, `${TEACHER}\n\n${TASK[k]}`]));
const SOLVE_SYSTEM = `You answer multiple-choice questions about Indian stock markets as carefully as you can. For each question choose the single best option. Work out any calculation before choosing. You are not told the expected answers.`;

/**
 * The request for one unit.
 * @param ctx - { taughtTerms: [names taught earlier], previous: { number, title, summary: [..] } | null, lessons: { chapterId: summary[] } }
 */
function userFor(/** @type {UnitsOfChapterRow} */ unit, /** @type {ContextForOut} */ ctx = {}) {
  const m = moduleOf(unit.module);
  const c = unit.chapter ? chapterOf(unit.chapter) : null;
  const head = [`Course: "From zero to professional: the Indian stock market" (${MODULES.length} modules).`, `Module ${m.id}: ${m.title}. Goal: ${m.goal}`];
  if (m.note) head.push(`Rules for this module: ${m.note}`);
  const lines = [...head];
  if (c) {
    lines.push(`Chapter ${c.number}: ${c.title}.`);
    if (c.note) lines.push(`Rules for this chapter: ${c.note}`);
  }
  if (unit.kind === "lesson") {
    lines.push(`Chapters of this module, in order: ${m.chapters.map((x) => `${x.number} ${x.title}`).join("; ")}.`);
    if (ctx.previous) lines.push(`The chapter before this one was ${ctx.previous.number} "${ctx.previous.title}"${ctx.previous.summary && ctx.previous.summary.length ? `, which concluded: ${ctx.previous.summary.slice(0, 4).join(" ")}` : ""} Continue from there; do not teach it again.`);
    lines.push(`Subchapters to cover, one section each, in this order:\n${c.subs.map((s) => `${s.number} ${s.title}`).join("\n")}`);
    if (c.terms.length) lines.push(`Terms this chapter teaches (use them and explain them simply): ${c.terms.join(", ")}.`);
    if (c.kind === "scenarios") lines.push(`The chapter's worked scenarios are written separately. Teach the method of working through them and what they test. The setups:\n${c.scenarios.map((/** @type {ChScenario} */ s) => `${s.n}. ${s.setup}`).join("\n")}`);
  }
  if (unit.kind === "extras") {
    lines.push(`Subchapters: ${c.subs.map((s) => s.title).join("; ")}.`);
    if (c.terms.length) lines.push(`Terms: ${c.terms.join(", ")}.`);
    if (c.scenarios) lines.push(`The chapter's scenarios:\n${c.scenarios.map((s) => `${s.n}. ${s.setup}`).join("\n")}`);
  }
  if (unit.kind === "terms") lines.push(`Write one card for each of these terms, in this order:\n${unit.terms.map((/** @type {string} */ t, /** @type {number} */ i) => `${i + 1}. ${t}`).join("\n")}`);
  if (unit.kind === "scen") lines.push(`Interpret each of these HYPOTHETICAL scenarios, keeping its number:\n${unit.items.map((/** @type {ChScenario} */ s) => `Scenario ${s.n}: ${s.setup}`).join("\n")}`);
  if (unit.kind === "mcq" || unit.kind === "cases") {
    lines.push(`The module's chapters and what each taught:\n${m.chapters.map((x) => `${x.number} ${x.title}: ${(x.subs || []).map((s) => s.title).join("; ")}${ctx.lessons && ctx.lessons[x.id] ? ` | Summary: ${ctx.lessons[x.id].slice(0, 3).join(" ")}` : ""}`).join("\n")}`);
    const terms = m.chapters.flatMap((x) => x.terms);
    if (terms.length) lines.push(`The module's terms: ${terms.join(", ")}.`);
  }
  if (unit.kind === "lesson" && ctx.taughtTerms && ctx.taughtTerms.length) lines.push(`Already taught earlier in the course (you may use these without a long explanation): ${ctx.taughtTerms.slice(-60).join(", ")}.`);
  return lines.join("\n\n");
}

const MAX_TOKENS = { lesson: 12000, extras: 7000, terms: 7000, mcq: 6000, cases: 6000, scen: 8000, solve: 1500 };

// the owner's AI brains and the AI Engine's board know these instructions as the Academy's (server/ai/brains.js)
for (const [k, s] of Object.entries(SYSTEMS)) require("../ai/brains").register("academy", s, `Market Academy: ${k}`);
require("../ai/brains").register("academy", SOLVE_SYSTEM, "Market Academy: answer-key check");

module.exports = { SYSTEMS, SOLVE_SYSTEM, SCHEMAS, MAX_TOKENS, userFor };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./curriculum").ChScenario} ChScenario */
/** @typedef {import("./service").ContextForOut} ContextForOut */
/** @typedef {import("./units").UnitsOfChapterRow} UnitsOfChapterRow */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof arr>>["items"]>} ArrItems */
/** @typedef {NonNullable<ReturnType<typeof obj>>} ObjOut */
/** @typedef {NonNullable<ReturnType<typeof text>> & { items: ArrItems | ObjOut }} TextOut */
/** @typedef {NonNullable<ReturnType<typeof arr>>} ArrOut */
/** @typedef {{ type: string, additionalProperties?: boolean, required?: string[], properties?: ObjProperties, items?: { type: string } }} Items */
/** @typedef {NonNullable<NonNullable<ReturnType<typeof obj>>["properties"]>} ObjProperties */
