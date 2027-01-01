"use strict";
// A FAKE NVIDIA for the Market Academy's tests and previews: it reads the request, works out which part of the course is asked
// for and answers with well-shaped SAMPLE text (not a lesson — placeholder teaching prose that passes the quality gate's shape
// rules). No network, no real key, no cost. A fake paid company (OpenAI's address) answers the same way.

const { MODULES } = require("../../academy/curriculum");
const { surely } = require("./surely");

const json = (/** @type {number} */ status, /** @type {{ model?: any; choices?: { message: { role: string; content: any; }; finish_reason: string; }[]; usage?: { prompt_tokens: number; completion_tokens: number; }; data?: { id: string; }[]; error?: { message: string; }; }} */ obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
const chat = (/** @type {string} */ content, /** @type {any} */ model, finish = "stop") => json(200, { model, choices: [{ message: { role: "assistant", content }, finish_reason: finish }], usage: { prompt_tokens: 900, completion_tokens: 600 } });

const P = (/** @type {string} */ about) => `This is sample teaching text about ${about}. Suppose a share of a hypothetical company trades at ₹500 and moves to ₹510; that is a rise of 2%. A learner reads what happened, asks why it happened, and checks what would prove the idea wrong. It is evidence to weigh and never a certain signal.`;
const LONG = (/** @type {string} */ about) => `${P(about)}\n\n${P(`how ${about} works in simple steps`)}`;
const some = (/** @type {number} */ n, /** @type {(...args: any[]) => any} */ f) => Array.from({ length: n }, (_, i) => f(i));

const linesAfter = (/** @type {string} */ user, /** @type {any} */ marker) => {
  const at = user.indexOf(marker);
  if (at < 0) return [];
  return user
    .slice(at + marker.length)
    .split("\n\n")[0]
    .split("\n")
    .map((/** @type {string} */ s) => s.trim())
    .filter(Boolean);
};

/**
 * The sample answer for one request.
 * @param {string} system
 * @param {string} user
 */
function sample(system, user) {
  if (/You answer multiple-choice questions/.test(system)) {
    // the checker "solves" by finding the option the sample writer marked as right
    const questions = user.split(/\n\n(?=Question \d+:)/);
    return { answers: questions.map((/** @type {string} */ q, /** @type {any} */ index) => ({ index, choice: Math.max(0, [0, 1, 2, 3].find((k) => new RegExp(`\\n {2}${k}\\) The correct sample statement`).test(q)) ?? 0) })) };
  }
  const moduleId = Number((user.match(/\nModule (\d+):/) || [])[1] || 1);
  const chapters = MODULES[moduleId - 1].chapters;
  const chapter = (user.match(/Chapter (\d+\.\d+): (.*?)\./) || [])[2] || "this chapter";
  if (/chapter's LESSON/.test(system)) {
    const subs = linesAfter(user, "one section each, in this order:\n").map((/** @type {string} */ l) => l.match(/^(\d+\.\d+\.\d+) (.*)$/)).filter(Boolean);
    return {
      introduction: LONG(chapter),
      basics: some(4, (/** @type {number} */ i) => `Basic idea ${i + 1} of ${chapter}, explained in simple words.`),
      sections: subs.map((/** @type {any} */ [, number, title]) => ({ number, explanation: LONG(title), comparison: `Think of ${title} like checking the price of vegetables in two shops before buying.`, why: `It matters because an investor and a trader both read ${title} before they decide how much risk to take.`, example: `Suppose you buy 10 shares at ₹200 each, so you pay ₹2,000. If the price becomes ₹210, the value is ₹2,100, a gain of ₹100 before charges.` })),
      examples: some(2, (/** @type {number} */ i) => ({ title: `Sample situation ${i + 1}`, story: LONG(`a hypothetical situation ${i + 1} in ${chapter}`), takeaway: "Read the facts first, then the story people tell about them." })),
      summary: some(4, (/** @type {number} */ i) => `Summary point ${i + 1} about ${chapter}.`),
    };
  }
  if (/COMPARISON TABLES/.test(system)) {
    return {
      tables: [{ title: `Two ideas in ${chapter} side by side`, columns: ["Point", "First idea", "Second idea"], rows: [["What it is", "A definition", "Another definition"], ["Main use", "Reading price", "Reading risk"], ["Main limit", "It can lag", "It can mislead"]] }],
      bullish: some(2, (/** @type {number} */ i) => `Favourable reading ${i + 1}: it holds only while price and volume agree.`),
      bearish: some(2, (/** @type {number} */ i) => `Unfavourable reading ${i + 1}: it holds only while price keeps failing at a level.`),
      limitations: some(2, (/** @type {number} */ i) => `Limitation ${i + 1}: one reading alone can mislead a learner.`),
      facts: some(2, (/** @type {number} */ i) => `Fact ${i + 1}: this is how the figure is defined.`),
      interpretations: some(2, (/** @type {number} */ i) => `Interpretation ${i + 1}: this is how many people read it.`),
      assumptions: ["Assumption: a trader expects the pattern to continue, which may not happen."],
      applications: some(3, (/** @type {number} */ i) => `Use ${i + 1}: apply it when you read a company or a chart.`),
      misconceptions: some(3, (/** @type {number} */ i) => ({ myth: `Myth ${i + 1}: this one number tells everything.`, truth: "No single number tells everything; read it with the business, the price and the risk." })),
      questions: some(5, (/** @type {number} */ i) => ({ question: `Knowledge question ${i + 1} on ${chapter}?`, answer: `A sample answer ${i + 1}: explain the idea in your own words and give one hypothetical rupee example.` })),
    };
  }
  if (/TERM CARDS/.test(system)) {
    const names = linesAfter(user, "in this order:\n").map((/** @type {string} */ l) => l.replace(/^\d+\.\s+/, ""));
    return {
      terms: names.map((/** @type {any} */ term) => ({
        term,
        full_form: "Not an abbreviation",
        simple_meaning: `${term} in very simple words, for a first-time learner.`,
        how_it_works: `Here is how ${term} works, step by step, in sample text that explains one idea at a time.`,
        example: `Suppose a hypothetical share is at ₹100. This sample shows ${term} with that figure and a second figure of ₹104.`,
        how_to_interpret: `Read ${term} together with price and volume, never alone.`,
        bullish_bearish: "It can be read as bullish or bearish only with other evidence; on its own it has no certain direction.",
        common_mistakes: "Treating one reading as a certain signal.",
        related: ["Share", "Share Price", "Volume"],
      })),
    };
  }
  if (/10 multiple-choice questions/.test(system)) {
    return {
      questions: some(10, (/** @type {number} */ i) => ({
        question: `Sample question ${i + 1} of Module ${moduleId}: which statement is right?`,
        options: [`The correct sample statement ${i + 1}`, `A believable but wrong statement ${i + 1}a`, `A believable but wrong statement ${i + 1}b`, `A believable but wrong statement ${i + 1}c`],
        answer: 0,
        explanation: "The first statement matches the definition taught in the chapter; the others mix up two different ideas.",
        chapter: chapters[i % chapters.length].number,
      })),
    };
  }
  if (/PRACTICAL SCENARIO QUESTIONS/.test(system)) {
    return {
      scenarios: some(5, (/** @type {number} */ i) => ({ title: `Sample case ${i + 1}`, situation: P(`case ${i + 1} of Module ${moduleId}`), question: `What would you check first in case ${i + 1}?`, answer: "First separate the facts from the guesses, then decide what would prove the idea wrong.", explanation: "A disciplined reader looks for the other reading too, and sizes any risk so that being wrong is affordable.", chapter: chapters[i % chapters.length].number })),
      remember: some(8, (/** @type {number} */ i) => ({ term: `Term ${i + 1}`, why: `One line to remember term ${i + 1} by.` })),
    };
  }
  if (/WORKED INTERPRETATIONS/.test(system)) {
    const ns = [...user.matchAll(/^Scenario (\d+):/gm)].map((m) => Number(m[1]));
    return {
      items: ns.map((n) => ({
        n,
        headline: `Sample reading of scenario ${n}`,
        reading: LONG(`scenario ${n}`),
        bullish: "The bullish reading needs buyers to keep stepping in while price holds above the level that was broken.",
        bearish: "The bearish reading needs price to fall back and sellers to show they are the more eager side.",
        balanced: "On these facts alone the lean is mild and the confidence low until something else confirms it.",
        confirms: ["Volume on the next move", "Price holding above VWAP"],
        invalidates: ["A close back below the level", "Open interest falling"],
        trap: "Treating one figure as proof of what other traders are doing.",
        response: "Write the level that proves the idea wrong first; if the risk is too large, doing nothing is a fine choice.",
        lesson: "Evidence adds up slowly; one reading is never enough.",
      })),
    };
  }
  return {};
}

/**
 * A fake fetch for both companies.
 * Returns { fetch, calls: [{ host, model, kind }], behave } — set behave to (call) => "ok" | status number | "bad" | "cut"
 */
function fakeCompanies({ behave = () => "ok", delayMs = 0 } = {}) {
  const w = /** @type {any} */ ({ calls: [], behave });
  w.fetch = async (/** @type {any} */ url, /** @type {{ body?: any }} */ init = {}) => {
    const u = new URL(String(url));
    const host = u.host;
    if (u.pathname.endsWith("/models")) return json(200, { data: [{ id: "nvidia/nemotron-3-ultra-550b-a55b" }, { id: "deepseek-ai/deepseek-v4-pro" }] });
    const body = JSON.parse(init.body || "{}");
    const system = (body.messages && body.messages[0] && body.messages[0].content) || "";
    const user = (body.messages && body.messages[1] && body.messages[1].content) || "";
    const kind = /You answer multiple-choice/.test(system) ? "solve" : /chapter's LESSON/.test(system) ? "lesson" : /COMPARISON TABLES/.test(system) ? "extras" : /TERM CARDS/.test(system) ? "terms" : /10 multiple-choice/.test(system) ? "mcq" : /PRACTICAL SCENARIO QUESTIONS/.test(system) ? "cases" : /WORKED INTERPRETATIONS/.test(system) ? "scen" : "other";
    const call = /** @type {any} */ ({ host, model: body.model, kind, user, system, n: w.calls.length });
    w.calls.push(call);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const how = w.behave(call);
    if (typeof how === "number") return json(how, { error: { message: `fake ${how}` } });
    if (how === "bad") return chat(JSON.stringify(spoil(kind, sample(system, user))), body.model);
    if (how === "cut") return chat('{"introduction": "half an ans', body.model, "length");
    return chat(JSON.stringify(sample(system, user)), body.model);
  };
  w.paidCalls = () => w.calls.filter((/** @type {{ host: string | string[]; }} */ c) => !c.host.includes("nvidia"));
  return w;
}

/**
 * A well-formed but incomplete answer: the quality gate must refuse it.
 * @param {string} kind
 * @param {{ answers: any; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; } | { introduction: string; basics: any[]; sections: any; examples: any[]; summary: any[]; answers?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; } | { tables: { title: string; columns: string[]; rows: string[][]; }[]; bullish: any[]; bearish: any[]; limitations: any[]; facts: any[]; interpretations: any[]; assumptions: string[]; applications: any[]; misconceptions: any[]; questions: any[]; answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; } | { terms: any; answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; } | { questions: any[]; answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; } | { scenarios: any[]; remember: any[]; answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; terms?: undefined; items?: undefined; } | { items: { n: number; headline: string; reading: string; bullish: string; bearish: string; balanced: string; confirms: string[]; invalidates: string[]; trap: string; response: string; lesson: string; }[]; answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; } | { answers?: undefined; introduction?: undefined; basics?: undefined; sections?: undefined; examples?: undefined; summary?: undefined; tables?: undefined; bullish?: undefined; bearish?: undefined; limitations?: undefined; facts?: undefined; interpretations?: undefined; assumptions?: undefined; applications?: undefined; misconceptions?: undefined; questions?: undefined; terms?: undefined; scenarios?: undefined; remember?: undefined; items?: undefined; }} d
 */
function spoil(kind, d) {
  if (kind === "lesson") return { ...d, sections: d.sections.slice(0, -1) };
  if (kind === "terms") return { ...d, terms: d.terms.slice(0, -1) };
  if (kind === "mcq") return { ...d, questions: surely(d.questions).slice(0, 7) };
  if (kind === "extras") return { ...d, questions: surely(d.questions).slice(0, 2) };
  if (kind === "cases") return { ...d, scenarios: surely(d.scenarios).slice(0, 3) };
  if (kind === "scen") return { ...d, items: surely(d.items).slice(0, -1) };
  return d;
}

const NV_KEY = "nvapi-TESTONLYtestonlyTESTONLY1234567890";
const OA_KEY = "sk-proj-TESTONLYtestonlyTESTONLY1234567890";

module.exports = { fakeCompanies, sample, spoil, NV_KEY, OA_KEY };
