"use strict";
// One "ask the company's models in turn" loop (phase 5, 4 Dec 2026), used by the page, retrospective, stock and loan desks.
const test = require("node:test");
const assert = require("node:assert/strict");
const { askInTurn } = require("../ai/engine");

const engineOf = (plan, seen) => ({
  client: (spec) => ({
    ask: async () => {
      seen.push(spec.model);
      const out = plan[spec.model];
      if (out instanceof Error) throw out;
      return out;
    },
  }),
});
const fail = (code) => Object.assign(new Error(code), { code });

test("the first answer wins; a failure moves on; duplicates are asked once", async () => {
  const seen = [];
  const { r, model } = await askInTurn(engineOf({ a: fail("upstream"), b: { data: 1 } }, seen), { providerId: "x" }, ["a", "a", "b", "c"], {});
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(model, "b");
  assert.deepEqual(r, { data: 1 });
});

test("a refused request (credit guard) or a bad key stops at once, and the last failure is thrown", async () => {
  for (const code of ["not_asked", "bad_key"]) {
    const seen = [];
    await assert.rejects(askInTurn(engineOf({ a: fail(code), b: { data: 1 } }, seen), {}, ["a", "b"], {}), (e) => e.code === code);
    assert.deepEqual(seen, ["a"]);
  }
  await assert.rejects(askInTurn(engineOf({}, []), {}, [], {}), (e) => e.code === "not_configured");
});
