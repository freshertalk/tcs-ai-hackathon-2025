"use strict";
// One "ask the company's models in turn" loop (phase 5, 4 Dec 2026), used by the page, retrospective, stock and loan desks.
const test = require("node:test");
const assert = require("node:assert/strict");
const { askInTurn } = require("../ai/engine");

const engineOf = (/** @type {{ [x: string]: any; a?: Error & { code: any; }; b?: { data: number; } | { data: number; }; }} */ plan, /** @type {any[]} */ seen) => ({
  client: (/** @type {{ model: string | number; }} */ spec) => ({
    ask: async () => {
      seen.push(spec.model);
      const out = plan[spec.model];
      if (out instanceof Error) throw out;
      return out;
    },
  }),
});
const fail = (/** @type {string | undefined} */ code) => Object.assign(new Error(code), { code });

test("the first answer wins; a failure moves on; duplicates are asked once", async () => {
  /**
   * @type {unknown}
   */
  const seen = /** @type {any} */ ([]);
  const { r, model } = await askInTurn(engineOf({ a: fail("upstream"), b: { data: 1 } }, /** @type {any} */ (seen)), /** @type {any} */ ({ providerId: "x" }), ["a", "a", "b", "c"], /** @type {any} */ ({}));
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(model, "b");
  assert.deepEqual(r, { data: 1 });
});

test("a refused request (credit guard) or a bad key stops at once, and the last failure is thrown", async () => {
  for (const code of ["not_asked", "bad_key"]) {
    /**
     * @type {unknown}
     */
    const seen = /** @type {any} */ ([]);
    await assert.rejects(askInTurn(engineOf({ a: fail(code), b: { data: 1 } }, /** @type {any} */ (seen)), /** @type {any} */ ({}), ["a", "b"], /** @type {any} */ ({})), (/** @type {Error & { code?: string }} */ e) => e.code === code);
    assert.deepEqual(seen, ["a"]);
  }
  await assert.rejects(askInTurn(engineOf({}, []), /** @type {any} */ ({}), [], /** @type {any} */ ({})), (/** @type {Error & { code?: string }} */ e) => e.code === "not_configured");
});
