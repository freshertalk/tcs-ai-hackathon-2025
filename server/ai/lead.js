"use strict";
// Who answers the review pages (1 Jan 2027, the owner: "whatever is selected as default model that will be the default model to
// answer across all the pages"). One place for the three desks that read a page's figures (pagedesk.js, stockdesk.js, retrodesk.js):
//
//   THE DEFAULT MODEL   the company and model chosen on the AI page is asked first, whatever it costs or does not cost. Only when it
//                       fails, and the page's Fallback switch is on, the other companies with a saved key are asked, in turn.
//   ANOTHER BY NAME     a company chosen on the page itself is asked alone.
//   BY ITSELF           a review starts without a press only where the credit guard lets the default model run on its own: it is a
//                       free one, or the owner has switched "let the AI run on its own" on. Otherwise it waits for a press.

const { providerOf, isFree, COMPANY_ORDER } = require("./providers");
const { AiError } = require("./client");
const { askInTurn } = require("./engine");

const MOST = 3; // models asked for one review: somebody may be waiting
const SETUP = "Choose the default model and save its key on the AI page. It then answers here on a press.";

const has = (/** @type {Ai} */ ai, /** @type {string} */ pid) => Boolean(ai && typeof ai._key === "function" && providerOf(pid) && ai._key(pid));
const nameOf = (/** @type {string} */ pid) => (providerOf(pid) || { name: pid }).name;

/** The models to ask when none is named: the default one, then the fallbacks. @returns {{ provider: string, model: string }[]} */
function chainOf(/** @type {Ai} */ ai) {
  const list = typeof ai.modelChain === "function" ? ai.modelChain() : has(ai, ai._provider()) ? [{ provider: ai._provider(), model: ai._modelOf(ai._provider()) }] : [];
  return list.slice(0, MOST);
}

/** What a page may offer: the default model first, then every other company with a saved key. @returns {Choices} */
function choicesOf(/** @type {Ai} */ ai) {
  if (!ai || typeof ai.modelsFor !== "function") return { ready: false, lead: null, auto: false, companies: [] };
  const first = chainOf(ai)[0] || null;
  /** @type {Company[]} */ const companies = [...new Set([...(first ? [first.provider] : []), ...COMPANY_ORDER])]
    .filter((pid) => has(ai, pid))
    .map((pid) => ({ id: pid, name: nameOf(pid), free: isFree(pid), model: first && pid === first.provider ? first.model : ai._modelOf(pid), models: ai.modelsFor(pid).map((m) => ({ id: m.id, name: m.name || m.id })) }));
  const lead = (first && companies.find((c) => c.id === first.provider)) || null;
  const guard = ai.guard;
  const auto = Boolean(lead && !(ai.master && !ai.master.allows()) && (lead.free ? !guard || guard.freeOk() : guard && guard.autoAllowed()));
  return { ready: companies.length > 0, lead: lead && { id: lead.id, name: lead.name, model: lead.model, free: lead.free }, auto, companies, setup: SETUP };
}

/**
 * One request to the company and model named, or to the default model and then its fallbacks.
 * @param freeOnly  a member's review: a free default model never goes on to a paid fallback
 * @param tail  what still stands when nobody answers, for the message
 * @returns {Promise<Asked>}
 */
async function askLead(/** @type {Ai} */ ai, /** @type {{ provider?: string, model?: string, freeOnly?: boolean, timeoutMs: number, feature: string, tail: string }} */ { provider = "", model = "", freeOnly = false, timeoutMs, feature, tail }, /** @type {import("./client").AskRequest} */ request) {
  if (provider && !has(ai, provider)) throw new AiError(`${nameOf(provider)} has no key saved on the AI page.`, "not_configured", 409);
  const specs = provider ? [{ provider, model: model && ai.validModel(provider, model) ? model : ai._modelOf(provider) }] : chainOf(ai).filter((s) => !freeOnly || isFree(s.provider));
  if (!specs.length) throw new AiError(SETUP, "not_configured", 409);
  /** @type {{ provider: string, err: { code?: string, status?: number, message?: string } } | null} */ let failed = null;
  for (const spec of specs) {
    try {
      const { r, model: m } = await askInTurn(ai.engine, { providerId: spec.provider, apiKey: ai._key(spec.provider), timeoutMs }, [spec.model], request, { feature, brains: false });
      if (typeof ai.noteOk === "function") ai.noteOk(spec);
      return { r, model: m, provider: spec.provider, company: nameOf(spec.provider), free: isFree(spec.provider) };
    } catch (err) {
      if (typeof ai.noteFailure === "function") ai.noteFailure(spec, err);
      if (!failed) failed = { provider: spec.provider, err }; // the default model's own reason is the one shown
      if (err && err.code === "ai_off") throw err; // the owner's AI switch (ai/master.js)
      if (err && err.code === "not_asked") break; // the credit guard: no other model may be asked either
    }
  }
  const { provider: pid, err } = /** @type {NonNullable<typeof failed>} */ (failed);
  throw new AiError(`${nameOf(pid)} could not answer just now${err && err.message ? ` (${String(err.message).slice(0, 160)})` : ""}. ${tail}`, (err && err.code) || "upstream", (err && err.status) || 502);
}

/** The choices a reader who is not a superadmin may see: the companies that cost nothing. */
const forMember = (/** @type {Choices} */ choices) => {
  const free = Boolean(choices.lead && choices.lead.free);
  return { ...choices, lead: free ? choices.lead : null, auto: free && choices.auto, companies: choices.companies.filter((c) => c.free), ...(choices.lead && !free ? { setup: "The AI of this site uses the owner's credit. A review shows here once a superadmin has asked for it." } : {}) };
};

/** 3 Dec 2026 (safety review): only a superadmin may spend the owner's credit. With no company named, the default model is meant. */
function mayChoose(/** @type {Choices} */ choices, /** @type {string} */ provider, /** @type {boolean} */ isOwner) {
  if (isOwner) return;
  const c = provider ? choices.companies.find((x) => x.id === provider) : choices.lead;
  if ((!provider && !c) || (c && c.free)) return; // nothing set up yet: the request itself says so
  throw Object.assign(new Error("This AI model uses paid credit, so only a superadmin can ask it. A finished review is open to you."), { status: 403, code: "forbidden" });
}

/** May a review start by itself now? On a paid default model only for a superadmin's own page (or the server's own round). */
const mayStart = (/** @type {Choices} */ choices, /** @type {boolean} */ isOwner) => Boolean(choices.lead && choices.auto && (isOwner || choices.lead.free));

module.exports = { choicesOf, askLead, forMember, mayChoose, mayStart };

// ---------------------------------------------------------------- shapes, for the type check only
/** @typedef {InstanceType<typeof import("./service").AiService>} Ai */
/** @typedef {{ id: string, name: string, free: boolean, model: string, models: { id: string, name: string }[] }} Company */
/** `lead`: who answers when nobody is named; `auto`: may a review start by itself. @typedef {{ ready: boolean, lead: { id: string, name: string, model: string, free: boolean } | null, auto: boolean, companies: Company[], setup?: string }} Choices */
/** @typedef {{ r: import("./client").Answer, model: string, provider: string, company: string, free: boolean }} Asked */
