"use strict";
// The course cut into WRITING UNITS: pieces small enough for a free model to write whole in one request, each saved on its own,
// so writing can stop anywhere and carry on later. The order is the course's order (Module 1 first).
//
//   lesson:m1c1     a chapter's introduction, basics, detailed explanation (one section per subchapter), examples, summary
//   extras:m1c1     its comparison tables, bullish and bearish readings, limitations, misconceptions, uses, knowledge check
//   terms:m1c1:1    term cards, TERMS_PER_UNIT at a time
//   scen:m16c3:1    worked interpretations of hand-written scenarios, SCENARIOS_PER_UNIT at a time
//   mcq:m1          the module's 10 multiple-choice questions
//   cases:m1        the module's 5 practical scenario questions and the terms to remember
//
// Pure: no clock, no AI.

const { MODULES, SCENARIOS_PER_UNIT } = require("./curriculum");

const TERMS_PER_UNIT = 5;

/** @template T @param {T[]} list @param {number} n @returns {T[][]} */
const chunk = (list, n) => {
  /** @type {T[][]} */ const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

function unitsOfChapter(/** @type {Chapter} */ c) {
  const label = `${c.number} ${c.title}`;
  /** @type {Unit[]} */ const out = [{ id: `lesson:${c.id}`, kind: "lesson", module: c.module, chapter: c.id, label: `${label}: lesson` }];
  chunk(c.scenarios || [], SCENARIOS_PER_UNIT).forEach((items, i) => out.push({ id: `scen:${c.id}:${i + 1}`, kind: "scen", module: c.module, chapter: c.id, items, label: `${label}: scenarios ${items[0].n}–${items[items.length - 1].n}` }));
  chunk(c.terms, TERMS_PER_UNIT).forEach((terms, i) => out.push({ id: `terms:${c.id}:${i + 1}`, kind: "terms", module: c.module, chapter: c.id, terms, label: `${label}: terms ${i + 1}` }));
  out.push({ id: `extras:${c.id}`, kind: "extras", module: c.module, chapter: c.id, label: `${label}: tables and knowledge check` });
  return out;
}

const UNITS = MODULES.flatMap((m) => /** @type {Unit[]} */ ([
  ...m.chapters.flatMap(unitsOfChapter),
  { id: `mcq:m${m.id}`, kind: "mcq", module: m.id, chapter: null, label: `Module ${m.id}: 10 multiple-choice questions` },
  { id: `cases:m${m.id}`, kind: "cases", module: m.id, chapter: null, label: `Module ${m.id}: 5 practical scenarios and terms to remember` },
]));

const BY_ID = new Map(UNITS.map((u) => [u.id, u]));
const unitOf = (/** @type {string | number | undefined} */ id) => BY_ID.get(String(id)) || null;

/**
 * The units of a scope, in course order.
 * @param scope - { type: "all" | "module" | "chapter" | "quiz" | "unit", id }
 * @returns {Unit[]}
 */
function unitsIn(/** @type {{ type: string, id?: string | number }} */ scope = { type: "all" }) {
  const { type, id } = scope;
  if (type === "all") return UNITS;
  if (type === "module") return UNITS.filter((u) => u.module === Number(id));
  if (type === "chapter") return UNITS.filter((u) => u.chapter === String(id));
  if (type === "quiz") return UNITS.filter((u) => u.module === Number(id) && (u.kind === "mcq" || u.kind === "cases"));
  if (type === "unit") return unitOf(id) ? [/** @type {Unit} */ (unitOf(id))] : [];
  return [];
}

module.exports = { UNITS, unitOf, unitsIn };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {import("./curriculum").Chapter} Chapter */
/** @typedef {import("./curriculum").ChScenario} ChScenario */
/** One part to be written. `items` on a scenario part, `terms` on a term part. @typedef {{ id: string, kind: string, module: number, chapter: string | null, label: string, items?: ChScenario[], terms?: string[] }} Unit */
/** @typedef {Unit} UnitsOfChapterRow */
/** @typedef {Unit} UnitsInRow */
