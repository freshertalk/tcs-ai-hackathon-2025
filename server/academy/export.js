"use strict";
// The whole written course as ONE self-contained web page: no script, no outside file, readable with no internet and no server.
// A private download for the signed-in learner; it is never written to disk on the server or into build/.

const { MODULES, ALL_TERMS, chapterOf } = require("./curriculum");
const { UNITS } = require("./units");
const { cardsFor } = require("./official");

const esc = (/** @type {string} */ s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const paras = (/** @type {string} */ s) => String(s || "").split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
const ul = (/** @type {string[]} */ items) => (items && items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
const table = (/** @type {Shape} */ t) => `<div class="tw"><table><caption>${esc(t.title)}</caption><thead><tr>${t.columns.map((/** @type {string} */ c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((/** @type {string[]} */ r) => `<tr>${r.map((/** @type {string} */ c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const answer = (/** @type {string} */ label, /** @type {string} */ html) => `<details><summary>${esc(label)}</summary>${html}</details>`;

const CSS = `:root{color-scheme:light dark;--bg:#fff;--ink:#222;--ink2:#454545;--line:#ddd;--soft:#f5f6f8;--link:#0059c1}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--ink:#e0e0e0;--ink2:#b8b8b8;--line:#363636;--soft:#1f1f1f;--link:#7fb0ff}}
*{box-sizing:border-box}body{margin:0 auto;max-width:820px;padding:16px;background:var(--bg);color:var(--ink);font:16px/1.65 system-ui,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere}
a{color:var(--link)}h1,h2,h3,h4{line-height:1.3}h2{margin-top:2.4em;border-bottom:2px solid var(--line);padding-bottom:4px}h3{margin-top:1.8em}
.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:12px 0;font-size:.95em}caption{text-align:left;font-weight:600;padding:4px 0}th,td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top;overflow-wrap:normal}th{background:var(--soft)}
.box{background:var(--soft);border:1px solid var(--line);border-radius:6px;padding:8px 12px;margin:12px 0}.small{color:var(--ink2);font-size:.9em}details{margin:8px 0}summary{cursor:pointer;font-weight:600}`;

/** @param content ContentStore  @param notes the learner's { ref: { title, text } } */
function exportHtml(/** @type {{ content: ContentStore, notes?: EmptyNotes | CopyNotes, at: string }} */ { content, notes = {}, at }) {
  const data = (/** @type {string} */ id) => {
    const c = content.current(id);
    return c ? c.data : null;
  };
  /** @type {Map<string, Shape2>} */ const cards = new Map();
  for (const u of UNITS) {
    if (u.kind !== "terms") continue;
    const d = data(u.id);
    if (d) for (const t of d.terms) cards.set(t.slug, t);
  }
  const termHtml = (/** @type {Shape2} */ t) =>
    `<h4 id="term-${esc(t.slug)}">${esc(t.term)}</h4><dl>${[
      ["Full form", t.full_form],
      ["Simple meaning", t.simple_meaning],
      ["How it works", t.how_it_works],
      ["Practical example (hypothetical)", t.example],
      ["How to interpret it", t.how_to_interpret],
      ["Bullish or bearish impact", t.bullish_bearish],
      ["Common mistakes", t.common_mistakes],
      ["Related terms", t.related.join(", ")],
    ]
      .map(([k, v]) => `<dt><b>${k}</b></dt><dd>${esc(v)}</dd>`)
      .join("")}</dl>`;

  const note = (/** @type {string} */ ref) => (notes[ref] ? `<div class="box"><b>My note</b>${paras(notes[ref].text)}</div>` : "");

  const chapterHtml = (/** @type {Shape3} */ c) => {
    const out = [`<h3 id="${c.id}">${esc(c.number)} ${esc(c.title)}</h3>`];
    const lesson = data(`lesson:${c.id}`);
    for (const t of c.fixed) out.push(table(t), `<p class="small">${esc(t.note)}</p>`);
    for (const card of cardsFor(c)) out.push(`<div class="box"><b>Confirm at the official source: ${esc(card.title)}</b><p>${esc(card.verify)}</p><p>${card.links.map((/** @type {LinkOut} */ l) => `<a href="${esc(l.url)}">${esc(l.name)}</a>`).join(" · ")}</p><p class="small">Links as of ${esc(card.asOf)}.</p></div>`);
    if (lesson) {
      out.push(`<h4>Introduction</h4>${paras(lesson.introduction)}<h4>Basic concepts</h4>${ul(lesson.basics)}<h4>Detailed explanation</h4>`);
      for (const s of lesson.sections) out.push(`<h4>${esc(s.number)} ${esc(s.title)}</h4>${paras(s.explanation)}<p><b>Think of it like this:</b> ${esc(s.comparison)}</p><p><b>Why it matters:</b> ${esc(s.why)}</p><div class="box"><b>Worked example (hypothetical)</b>${paras(s.example)}</div>`);
      out.push("<h4>Practical examples (hypothetical)</h4>");
      for (const e of lesson.examples) out.push(`<p><b>${esc(e.title)}</b></p>${paras(e.story)}<p><b>Takeaway:</b> ${esc(e.takeaway)}</p>`);
    } else if (c.kind !== "scenarios") out.push(`<p class="small">The lesson of this chapter has not been written yet.</p>`);
    if (c.scenarios) {
      for (const s of c.scenarios) {
        const unit = UNITS.find((u) => u.kind === "scen" && u.chapter === c.id && u.items.some((/** @type {ChScenario} */ x) => x.n === s.n));
        const d = unit && data(unit.id);
        const i = d && d.items.find((x) => x.n === s.n);
        out.push(`<h4>Scenario ${s.n} (hypothetical)</h4><p>${esc(s.setup)}</p>`);
        if (i) out.push(answer("Show the interpretation", `<p><b>${esc(i.headline)}</b></p>${paras(i.reading)}<p><b>Bullish reading:</b> ${esc(i.bullish)}</p><p><b>Bearish reading:</b> ${esc(i.bearish)}</p><p><b>Most reasonable:</b> ${esc(i.balanced)}</p><p><b>Would confirm it:</b></p>${ul(i.confirms)}<p><b>Would prove it wrong:</b></p>${ul(i.invalidates)}<p><b>Trap:</b> ${esc(i.trap)}</p><p><b>A disciplined response:</b> ${esc(i.response)}</p><p><b>Remember:</b> ${esc(i.lesson)}</p>`));
      }
    }
    const terms = c.terms.map((t) => ALL_TERMS.find((x) => x.term === t)).map((t) => t && cards.get(t.slug)).filter(Boolean);
    if (terms.length) out.push("<h4>Important terminology</h4>", ...terms.map(termHtml));
    const x = data(`extras:${c.id}`);
    if (x) {
      out.push("<h4>Comparison tables</h4>", ...x.tables.map(table), `<h4>Bullish readings</h4>${ul(x.bullish)}<h4>Bearish readings</h4>${ul(x.bearish)}<h4>Limitations and misleading signals</h4>${ul(x.limitations)}<h4>Facts</h4>${ul(x.facts)}<h4>Interpretations</h4>${ul(x.interpretations)}<h4>Trading assumptions</h4>${ul(x.assumptions)}<h4>Common misconceptions</h4>`);
      out.push(`<ul>${x.misconceptions.map((/** @type {{ myth: string, truth: string }} */ m) => `<li><b>Myth:</b> ${esc(m.myth)}<br><b>Truth:</b> ${esc(m.truth)}</li>`).join("")}</ul><h4>Real-world applications</h4>${ul(x.applications)}`);
    }
    if (lesson) out.push(`<h4>Summary</h4>${ul(lesson.summary)}`);
    if (x) out.push("<h4>Knowledge check</h4>", ...x.questions.map((/** @type {{ question: string, answer: string }} */ q, /** @type {number} */ i) => answer(`${i + 1}. ${q.question}`, paras(q.answer))));
    out.push(note(c.id));
    return out.join("");
  };

  const moduleHtml = (/** @type {Shape4} */ m) => {
    const out = [`<section><h2 id="m${m.id}">Module ${m.id}: ${esc(m.title)}</h2><p>${esc(m.goal)}</p>`, ...m.chapters.map(chapterHtml)];
    const mcq = data(`mcq:m${m.id}`);
    const cases = data(`cases:m${m.id}`);
    if (mcq) out.push(`<h3>Module ${m.id} test: multiple choice</h3>`, ...mcq.questions.map((/** @type {ShuffleOption} */ q, /** @type {number} */ i) => `<p><b>${i + 1}. ${esc(q.question)}</b></p><ol type="A">${q.options.map((/** @type {string} */ o) => `<li>${esc(o)}</li>`).join("")}</ol>${answer("Show the answer", `<p><b>${esc(q.options[q.answer])}</b></p>${paras(q.explanation)}${q.disputed ? '<p class="small">A second model disagreed with this answer: check it against the chapter.</p>' : ""}`)}`));
    if (cases) {
      out.push(`<h3>Module ${m.id}: practical scenario questions</h3>`, ...cases.scenarios.map((/** @type {Shape5} */ s, /** @type {number} */ i) => `<p><b>${i + 1}. ${esc(s.title)}</b></p>${paras(s.situation)}<p>${esc(s.question)}</p>${answer("Show the answer", `${paras(s.answer)}${paras(s.explanation)}`)}`));
      out.push(`<h3>Important terms to remember</h3><ul>${cases.remember.map((/** @type {{ term: string, why: string }} */ r) => `<li><b>${esc(r.term)}:</b> ${esc(r.why)}</li>`).join("")}</ul>`);
    }
    out.push("</section>");
    return out.join("");
  };

  const toc = MODULES.map((m) => `<li><a href="#m${m.id}">Module ${m.id}: ${esc(m.title)}</a><ul>${m.chapters.map((c) => `<li><a href="#${c.id}">${esc(c.number)} ${esc(c.title)}</a></li>`).join("")}</ul></li>`).join("");
  const bookmarkNotes = Object.entries(notes).filter(([ref]) => !chapterOf(ref));
  const written = UNITS.filter((u) => content.has(u.id)).length;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Market Academy (offline copy)</title><style>${CSS}</style></head>
<body><h1>Market Academy</h1><p>From zero to professional: the Indian stock market. Offline copy made on ${esc(at)}; ${written} of ${UNITS.length} parts written.</p>
<div class="box"><p>Written by AI models and checked automatically for completeness, not proven correct. All examples are hypothetical. Nothing here is advice or a signal to buy or sell. Lot sizes, expiries, timings, charges and regulations change: confirm them on the official NSE, BSE, SEBI and RBI sites.</p></div>
<nav><h2>Contents</h2><ul>${toc}</ul></nav>
${MODULES.map(moduleHtml).join("\n")}
${bookmarkNotes.length ? `<section><h2>My other notes</h2>${bookmarkNotes.map(([, n]) => `<h4>${esc(n.title)}</h4>${paras(n.text)}`).join("")}</section>` : ""}
</body></html>`;
}

module.exports = { exportHtml };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./store").ContentStore>} ContentStore */
/** @typedef {import("./curriculum").ChFixedRow} ChFixedRow */
/** @typedef {import("./curriculum").ChScenario} ChScenario */
/** @typedef {import("./official").LinkOut} LinkOut */
/** @typedef {import("./progress").CopyNotes} CopyNotes */
/** @typedef {import("./progress").EmptyNotes} EmptyNotes */
/** @typedef {import("./writer").ShuffleOption} ShuffleOption */
/** @typedef {{ title: string, columns: string[], rows: string[][], note?: string }} Shape */
/** @typedef {{ term: string, slug: string, full_form: string, simple_meaning: string, how_it_works: string, example: string, how_to_interpret: string, bullish_bearish: string, common_mistakes: string, related: string[] }} Shape2 */
/** @typedef {{ title: string, subs: { number: string, title: string }[], terms: string[], rules: string[], figures: string[], note: string, kind: string, fixed: ChFixedRow[], module: number, id: string, number: string, scenarios?: ChScenario[] }} Shape3 */
/** @typedef {{ id: number, title: string, goal: string, chapters: Shape3[], note?: string }} Shape4 */
/** @typedef {{ title: string, situation: string, question: string, answer: string, explanation: string, chapter: string }} Shape5 */
