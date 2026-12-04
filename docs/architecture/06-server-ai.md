# 06 — Server AI layer (`server/ai/`)

Reader 06. Scope: all 37 files of `server/ai/` (9,521 lines, about 606 KB), each read in full.
Line references are `file:line` relative to `server/ai/` unless a longer path is given.

## 1. Purpose

`server/ai/` is the only part of the server that talks to a large language model (LLM). It holds one
service object, `AiService` (`service.js:301`), which owns the provider settings and API keys, builds a
model client for every request, and hangs about twenty separate "AI features" off itself as properties
(`service.js:324-346`): the strategist, the live co-pilot, the debrief, the position coach, research notes,
the journal review, the AI decision, the day review, the "ensemble" (AI Live / AI Research), TradeAI (an
agentic chat), the social digest, the exit advisor, index projections, the Top 10 review, the paper robot's
coach, the scanner review, the Vinaypedia writer and the WhatsApp advice. Every request passes through
one "AI Engine" (`engine.js`) that appends the owner's standing instructions ("brains"), queues calls
per provider, caches identical requests for 15 minutes and keeps a live board, and through one "spend
guard" (`spend.js`) that refuses a paid request that did not start from a button press. The folder
contains no timers and no broker (order) calls; anything automatic is started by callers outside the folder.

## 2. File inventory

All 37 files, read in full. "Importer" columns come from `Grep` of `require(".../ai/<name>")` over
`server/` (tests excluded unless noted); `service.js` builds almost every class, so only other callers are listed.

| File | Lines | Role | Key exports | Imported or called by |
|---|---|---|---|---|
| `service.js` | 1280 | `AiService`: keys, settings, model chain, fallback client, strategist, Score & learn, world brief, news check, `checkPlan` | `AiService`, `checkPlan`, `SYSTEM`, `STRATEGY_SCHEMA` | `app.js:47`; `academy` and tests |
| `routes.js` | 183 | HTTP routes under `/api/admin/ai/*` | `mountAi` | `app.js:48`, called at `app.js:1134` |
| `providers.js` | 494 | six company definitions, `CompatClient`, `GeminiClient`, key checks, `makeClient` | `PROVIDERS`, `FREE_PREFERENCE`, `FREE_HOSTS`, `isFree`, `canSee`, `checkKey`, `makeClient`, `readJson` | `service.js:25`, `engine.js:23`, `mixture.js:13`, `brains.js:21`, desks, `academy/writer.js:12` |
| `client.js` | 177 | Anthropic SDK client, `AiError`, Anthropic model catalogue | `AiClient`, `AiError`, `MODELS`, `DEFAULT_MODEL` | `providers.js:19`, every feature file, `trading/routes.js:14` |
| `contract.js` | 72 | JSON-Schema checker and one-repair wrapper | `problems`, `enforce` | `providers.js:20` |
| `engine.js` | 244 | the "AI Engine": brains, lanes, 15-minute cache, live board, shared-research capture | `Engine`, `tag`, `LANES` | `service.js:28`; desks use `tag` |
| `spend.js` | 239 | credit guard: click context, asks, guarded fetch | `SpendGuard`, `wantAi` | `service.js:32`; `wantAi` in `analysis/service.js:24`, `flight.js:41`, `index-history.js:25`, `learning/service.js:24`, `picks.js:32`, `scanner.js:34` |
| `brains.js` | 336 | owner's standing instructions, feature list, prompt registry, refine | `Brains`, `FEATURES`, `register`, `featureOf` | `service.js:27`, `engine.js:24`, every feature file, `academy/prompts.js:176` |
| `playbook.js` | 152 | the trading-skills Markdown file and lessons | `Playbook`, `SEED` | `service.js:26` |
| `shared.js` | 211 | "shared research": newest findings of each AI feature per stock | `SharedResearch`, `digest` | `service.js:33`; read by `agent.js:161`; `app.js:1439` |
| `journal.js` | 150 | strategist journal, plan scoring, summaries | `Journal`, `scorePlan`, `summarize` | `service.js:39` |
| `mixture.js` | 74 | ask a list of models in order | `askOne`, `askDefault`, `team`, `clientFor` | `tradeai.js:30`, `agent.js:24`, `social.js:16`, `exitadvisor.js`, `indexai.js`, `robotai.js`, `picksai.js`, `scanai.js`, `whatsapp-ai.js`, `app.js:92` |
| `copilot.js` | 457 | live co-pilot: one stock, one reading, scored after 10 minutes | `Copilot`, `LIVE_SYSTEM` | `service.js:40`; routes `routes.js:74-79` |
| `debrief.js` | 268 | end-of-day debrief of the replayed scorecard | `Debrief` | `service.js:41`; `routes.js:90-99` |
| `coach.js` | 223 | position coach (account figures to the model) | `Coach` | `service.js:43`; `trading/routes.js:76-79` |
| `research.js` | 300 | pre/post-market research job, data sheet | `Research`, `sheet` | `service.js:44`; `ensemble.js:35`; `routes.js:102-107` |
| `review.js` | 139 | journal performance review | `Review` | `service.js:45`; `trading/routes.js:372-378` |
| `decision.js` | 183 | AI decision (live brief + habits + measured odds) | `Decision`, `slimProfile`, `slimEdge` | `service.js:46`; `routes.js:110-111` |
| `dayreview.js` | 85 | Trade Analysis one-day review | `DayReview` | `service.js:48`; `analysis/service.js:207` |
| `ensemble.js` | 825 | AI Live / AI Research jobs, weighing, scoring | `Ensemble`, `combine`, `weigh`, `judge` | `service.js:47`; `routes.js:119-149`; `brains.js` (`roster`, `_state`) |
| `tradeai.js` | 1093 | TradeAI agentic chat: plan, gather, route, answer, log | `TradeAI`, `SYSTEM`, `SCHEMA` | `service.js:29`; `app.js:2204-2235`; `whatsapp.js:479` |
| `agent.js` | 314 | TradeAI planning agent and its 25 "readers" | `DeskAgent`, `READERS` | `tradeai.js:35` |
| `route.js` | 385 | question router and the "instant" no-model answers | `classify`, `instantAnswer`, `knowledgeAnswer` | `tradeai.js:32` |
| `chats.js` | 141 | TradeAI conversations in Mongo or record files | `ChatStore` | `tradeai.js:31` |
| `attach.js` | 241 | read attached files (docx, xlsx, pptx, pdf, csv, images) | `AttachStore`, `readAttachment`, `promptBlock`, `sniff` | `tradeai.js:36`, `loan-files.js:8`, `loan-intake.js:26` |
| `social.js` | 178 | organise posts and headlines, write the brief | `SocialAI` | `service.js:30`; `social/service.js` |
| `exitadvisor.js` | 140 | second opinion and exit-level research on an open position | `ExitAdvisor` | `service.js:31`; `flight.js:563, 705` |
| `indexai.js` | 85 | NIFTY/SENSEX month/year projection | `IndexForecaster` | `service.js:34`; `index-history.js:441` |
| `robotai.js` | 73 | paper robot's after-close review and vetoes | `RobotCoach` | `service.js:37`; `robot/service.js:508` |
| `picksai.js` | 81 | Top 10 review | `PicksReviewer` | `service.js:35`; `picks.js:484` |
| `scanai.js` | 84 | live scanner review | `ScanReviewer` | `service.js:36`; `scanner.js` |
| `learnai.js` | 152 | Vinaypedia lesson and digest writer | `LearnWriter` | `service.js:49`; `learning/service.js:368` |
| `whatsapp-ai.js` | 39 | per-position advice for WhatsApp updates | `adviseAll` | `service.js:38`; `whatsapp.js:401` |
| `stockdesk.js` | 95 | Research one-stock AI analyst | `StockDesk` | `stock-research.js:8` |
| `pagedesk.js` | 101 | AI reviewer for 8 pages (advisor, screener, setup, positions, calendar, daypicks, home, expenses) | `PageDesk`, `PROMPTS` | `page-review.js:7`, `expense-review.js:11` |
| `retrodesk.js` | 107 | Journal Retrospective coach | `RetroDesk` | `analysis/service.js:27` |
| `loandesk.js` | 120 | loan-document reader and loan insights (free NVIDIA only) | `LoanDesk`, `VISION` | `app.js:66` |

## 3. How each feature works today

### 3.1 The provider layer (`providers.js`, `client.js`, `contract.js`)

**Providers.** Six companies are declared in `PROVIDERS` (`providers.js:41-159`):

| id | kind of API | base URL | JSON mode | max output tokens | web search | free | catalogue models (ids) |
|---|---|---|---|---|---|---|---|
| `nvidia` | OpenAI-style chat ("compat") | `https://integrate.api.nvidia.com/v1` | `json_object` | 16384 | no | **yes** | `nvidia/nemotron-3-ultra-550b-a55b`, `deepseek-ai/deepseek-v4-pro`, `moonshotai/kimi-k3`, `nvidia/nemotron-3-super-120b-a12b`, `qwen/qwen3-next-80b-a3b-instruct`, `openai/gpt-oss-120b`, `mistralai/mistral-large-4-1t-a52b`, `meta/llama-3.3-70b-instruct` (`providers.js:42-68`) |
| `anthropic` | official SDK | SDK default | schema held by the API | caller's `maxTokens` | yes | no | `claude-sonnet-5-5` (default), `claude-opus-5-5`, `claude-fable-5-2`, `claude-haiku-5-5` (`client.js:16-22`) |
| `openai` | compat | `https://api.openai.com/v1` | `json_schema` strict | 32000 (`max_completion_tokens`) | yes (Responses API) | no | `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna` (`providers.js:82-102`) |
| `gemini` | Gemini `generateContent` | `https://generativelanguage.googleapis.com/v1beta` | `responseMimeType: application/json` | 65536 | yes (Google Search grounding) | no | `gemini-pro-latest`, `gemini-flash-latest`, `gemini-flash-lite-latest` (`providers.js:103-121`) |
| `deepseek` | compat | `https://api.deepseek.com` | `json_object` | 8000 | no | no | `deepseek-v4-pro`, `deepseek-v4-flash` (`providers.js:122-141`) |
| `moonshot` | compat | `https://api.moonshot.ai/v1` | `json_object` | 16000 | no | no | `kimi-k3` (`providers.js:142-158`) |

- `FREE_PREFERENCE` is the order in which NVIDIA's free models are tried by the one-time setup: 11 ids,
  strongest first (`providers.js:27-39`).
- `DEFAULT_PROVIDER = "anthropic"`; `SEARCH_ORDER = ["anthropic","openai","gemini"]` (`providers.js:171-172`).
- `FREE_HOSTS` is the set of hosts of providers flagged `free` — today only `integrate.api.nvidia.com`
  (`providers.js:170`). The spend guard uses it.
- `canSee(provider, model)` says whether a model may be sent images: always for Anthropic, OpenAI and
  Gemini; for NVIDIA only when the model name matches a vision pattern (`providers.js:164-165`). Note that
  `pickChatModels` drops NVIDIA models whose name contains `vision`, `-vl`, `vlm` and so on from the live
  list (`providers.js:373-374`), so on NVIDIA an image can in practice never be sent (see 7d).

**Three client classes, one interface.** Each client offers `ask` (one JSON answer held to a schema),
`search` (prose plus source URLs, where the company has web search), `ping` (cheapest request, to test a
key) and `listModels`:

- `AiClient` for Anthropic (`client.js:56-175`). `ask` calls `client.beta.messages.create` with
  `output_config: { effort, format: { type: "json_schema", schema } }`, default `maxTokens = 16000`,
  default `effort = "high"` (`client.js:69-84`). For `claude-opus-5-5`, `claude-fable-5-2` and
  `claude-sonnet-5-5` it adds the beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`
  (`client.js:24-25, 83`). It reads `stop_reason` before parsing: `refusal` → `AiError("refused", 422)`,
  `max_tokens` → `AiError("truncated", 502)` (`client.js:89-93`); the text blocks are joined and
  `JSON.parse`d; a non-object → `AiError("bad_output", 502)` (`client.js:95-102`).
  `search` uses Anthropic's server web-search tool (`web_search_20260209`, or `web_search_20250305` for
  Haiku / Claude 3 / 4.0–4.5 names), `max_uses` default 6, `user_location` India, up to 4 turns to resume
  a `pause_turn`, default `maxTokens = 8000`, `effort = "medium"` (`client.js:110-134`); it returns up to
  12 sources, cited ones first (`client.js:157`).
- `CompatClient` for OpenAI, NVIDIA, DeepSeek and Moonshot (`providers.js:262-366`). `ask` posts to
  `/chat/completions`. With `json: "schema"` (OpenAI) it sends a strict `json_schema` response format and
  falls back to `json_object` plus the schema in the prompt on a 400 (`providers.js:297-304`); otherwise
  it appends the schema to the system prompt (`schemaNote`, `providers.js:195-196`) with `json_object`,
  and on a 400 retries without a response format (`providers.js:306-312`). `reasoning_effort` is sent only
  to OpenAI models whose id starts `o<digit>`, `gpt-5` or `gpt-6` (`providers.js:275-278, 291`).
  `finish_reason: "length"` → `truncated`; `content_filter` or a `refusal` → `refused`
  (`providers.js:316-318`). The answer text goes through `readJson`, which strips `<think>…</think>` and
  code fences and parses the outermost `{…}` (`providers.js:199-214`). `search` exists only for OpenAI:
  the Responses API with the `web_search` tool (`providers.js:331-354`).
- `GeminiClient` (`providers.js:384-460`). `ask` sends `responseMimeType: "application/json"` and
  `maxOutputTokens = min(65536, maxTokens + 8192)` (`providers.js:417-424`); `search` uses the
  `google_search` tool and reads `groundingMetadata` (`providers.js:432-445`).

**No temperature and no streaming.** No client sets `temperature`, `top_p` or a seed, and no client
streams: every call is one request and one complete response (verified by reading all three clients;
`Grep "temperature|stream|top_p" server/ai/*.js` matches only prose in comments and prompts, never a request field).

**Timeouts and retries.** The default timeout is 240,000 ms for every client (`providers.js:228`,
`client.js:62`). The Anthropic SDK is built with `maxRetries: 1` (`client.js:62`). The plain-HTTPS
clients never retry a transport failure (`providers.js:228-256`). A free (NVIDIA) lead model gets a
90,000 ms timeout (`FREE_TIMEOUT_MS`, `service.js:299, 682, 697`). `listModels` uses 30,000 ms
(`providers.js:362, 453`); the setup's test ping uses 45,000 ms (`service.js:802`).

**Schema contract.** Anthropic's answers are held to the schema by the API. Every other client is
wrapped by `enforce` (`providers.js:487-491`, `contract.js:50-70`): the answer is checked by
`problems()` — a small JSON-Schema checker covering `type`, `enum`, `required`, `properties`,
`additionalProperties: false`, `items` (first 50 elements) and `anyOf`, stopping at 12 problems
(`contract.js:20-44`). On a mismatch the model is asked once more with the list of problems appended to
the user message (`contract.js:58-59`); a second mismatch throws `AiError("bad_output", 502)`
(`contract.js:66`). With `repair: false` (used by `mixture.js:23` and `brains.js:305`) the first
mismatch throws at once (`contract.js:57`).

**Errors.** Every failure becomes an `AiError(message, code, status)` (`client.js:27-33`). The codes are
`bad_key` 401, `no_credit` 402, `forbidden` 403, `bad_model` 400, `rate_limited` 429, `bad_request` 400,
`upstream` 502, `timeout` 504, `unreachable` 502, `bad_output` 502, `refused` 422, `truncated` 502/504,
`search_failed` 502, `no_search` 409, `not_configured` 409, `invalid` 400, `not_asked` 409
(`providers.js:217-226, 237-241`; `client.js:36-49`; `spend.js:188`). The HTTP wrapper in `routes.js`
sends them to the page as `{ error: code, message }` with the same status (`routes.js:16-25`), so the
user sees the plain-English sentence.

**Key checks.** `checkKey` rejects keys that are not 20–400 characters of `[A-Za-z0-9_\-.]`, a key whose
prefix belongs to another company, an Anthropic Admin key, and a key without the provider's prefix
(`providers.js:175-188`).

### 3.2 Keys, settings, the model chain and fallback (`service.js:375-852`)

- **Where keys live.** In the app's settings store (`this.store.data.settings`, not in `docs`): one
  encrypted blob per company in `settings.aiKeys[providerId]`, written with `secrets.encrypt`
  (`service.js:640`) and read with `secrets.decrypt` (`service.js:401-409`). A legacy single key in
  `settings.anthropicApiKeyEnc` is still read (`service.js:398`) and migrated on the next save
  (`service.js:629-634`). No route returns a key; `status()` returns only a hint made of the first 4–10
  and the last 4 characters (`service.js:555`).
- **Other settings keys** in the same store: `aiProvider` (company in use), `aiModels[pid]`, `aiTests[pid]`,
  `aiModelLists[pid] = { at, models }`, `aiFallback` (default on, `service.js:473-475`), `aiFreeAuto`
  (default on, `service.js:478-480`), `aiFreeBackup`, `aiFallbackProvider`, `aiSetup`, `aiVersion`
  (bumped on every change so pages can notice, `service.js:649`), `aiDefaultModelV2`, `aiEnsemble`.
- **One-time migration.** `_moveToDefaultModel()` runs in the constructor once (flag
  `aiDefaultModelV2`): it sets the provider to Anthropic with `claude-sonnet-5-5` and **deletes any saved
  `nvidia`, `nv-mistral`, `nv-deepseek`, `nv-gemma` key, test and model list** (`service.js:356-373`).
  Its comment says the free NVIDIA models "were removed"; they were later re-introduced
  (`providers.js:7-9`, `service.js:762-834`). See 7d.
- **The default model.** `defaultModel()` is the company in use and its chosen model
  (`service.js:467-470`). `_modelOf(pid)` falls back to the first model of the live list or the
  catalogue when the stored choice is unknown (`service.js:433-439`).
- **The model chain** (`modelChain()`, `service.js:517-541`), in order: (1) the default model if its key
  is saved; if the fallback switch is off, stop here; (2) the second free model (`aiFreeBackup`) when the
  default is a free company (`service.js:483-489`); (3) the paid fallback company (`paidFallbackId()`:
  the owner's choice, else the first of anthropic, openai, gemini, then the other providers, that has a
  key — `service.js:492-496`); (4) every other company with a saved key, in the order anthropic, openai,
  gemini, nvidia, deepseek, moonshot. A model that failed with `rate_limited`, `timeout`, `upstream` or
  `unreachable` "cools off" for 3 minutes (`service.js:499-509`) and is moved to the back of the chain
  (`service.js:535-539`).
- **`_client(model)`** (`service.js:677-687`) is the client most features use. It throws
  `not_configured` 409 when the default company has no key; it builds the lead client through the engine;
  when fallback is on it wraps it with `_withFallback` (`service.js:690-715`): each `ask` is tried on the
  lead, then on each remaining model of the chain in turn; a `not_asked` refusal from the spend guard
  stops the loop at once (`service.js:705`); an answer from a later model carries `fallbackFrom`
  (`service.js:701`). `search` on this wrapper always goes to `_searchEngineClient()` (`service.js:713`).
- **Web search routing.** `_searchProvider()` is the company in use if it has search and a key, else the
  first of anthropic, openai, gemini with a key (`service.js:544-548`). No searching company →
  `AiError("no_search", 409)` (`service.js:722, 729`).
- **One-time free setup** (`setupFree`, `service.js:770-834`): saves the NVIDIA key, reads the live model
  list, pings models from `FREE_PREFERENCE` (45 s each) until two from different publishers answer,
  then sets `aiProvider = "nvidia"`, the primary and backup model, `aiFallbackProvider`, `aiFallback =
  true` and `aiSetup`. A key NVIDIA rejects (`bad_key`) is removed again (`service.js:783-786, 805-808`).
- **Test and model refresh.** `test(provider)` pings the chosen model and stores `{ ok, at, model,
  message }` in `aiTests[pid]` (`service.js:836-852`). `refreshModels` stores up to 300 model ids
  (`service.js:656-669`). Both use `makeClient` directly, not the engine, so they are not counted on the
  board; both go through the guarded fetch (`this.fetch`), and `ping` is a POST, so a ping needs a click.

### 3.3 The spend guard (`spend.js`) — "AI spend only on a click"

`SpendGuard` is built in the `AiService` constructor with `enforce` **false** (`service.js:318`,
`spend.js:49-53`); the app turns enforcement on from outside this folder (see section 4 for the grep).

**The exact rule** (`allowed()`, `spend.js:164-171`). A paid request is allowed when any one of these is true:
1. the guard is not enforced (tests, tools);
2. the current async context is a click: `guard.run({ click: true, … }, fn)` was entered by the caller
   and `AsyncLocalStorage` carries it through everything that request starts (`spend.js:117-127`);
3. the context is `opened` (a person opened a stock on the Desk) **and** `openAllowed()` — a function
   the app installs from the evidence desk — returns true (`spend.js:168`);
4. the owner switched on "let the AI run on its own" (`ai/spend.json` → `auto: true`, `spend.js:169`).

**Where it is checked.** Twice: (a) in the engine before every `ask` / `search`
(`engine.js:131`: `guard.check(featureName, { free: isFree(provider) })`), and (b) in the `fetch`
function every client is built with (`wrapFetch`, `spend.js:207-222`), which checks every request whose
method is not GET or HEAD and marks it free when the host is in `FREE_HOSTS`. A refusal throws
`AiError("not_asked", 409)` with the sentence "The AI was not asked for this: it runs only when you press
an AI button, so no credit was used…" (`spend.js:188`) and is counted per label and per IST day in
`ai/spend.json` (`blocked.count`, at most 60 labels kept — `spend.js:46, 191-204`).

**Free models.** `check(label, { free: true })` returns at once when `freeOk()` is true
(`spend.js:174-183`); `freeOk` is wired to `AiService.freeAutoOn()`, i.e. `settings.aiFreeAuto !== false`
— on by default (`service.js:321, 478-480`). So a request to NVIDIA is never held unless the owner
switches "free models may run on their own" off. `freeLead()` (`spend.js:142-148`) is true when that
switch is on and the default company is free with a key saved (`service.js:322`); it makes
`autoAllowed()` true (`spend.js:138-140`) and makes `wants()` run automatic work at once (`spend.js:70`).
A paid fallback step inside such automatic work still fails the check (`spend.js:184-188`) and
`_withFallback` stops there (`service.js:705`).

**Asks (the "Allow once" popup).** `wants({ key, feature, why, page }, run, later)` runs `run` when
`allowed().ok || freeLead()`; otherwise it stores an ask (`spend.js:69-73`). Asks are deduplicated by
key, at most 12 are kept, each expires 3 hours after it was last raised, "Not now" snoozes that key for
2 hours, at most 100 snoozes are remembered (`spend.js:74-113`). Asks are held in memory only (a
`Map`, `spend.js:57-58`), so a restart loses them. `allowAsk(key)` runs the stored function inside the
caller's context (`spend.js:99-105`). `wantAi(ai, desc, run, later)` is the helper for features
(`spend.js:233-237`).

**Call paths that can spend paid credit without a click** (all verified in this folder; whether the
callers pass a click context is outside this scope):
- the owner's `auto` switch on (`spend.js:169`) — then every automatic feature runs paid;
- the `opened` context with `openAllowed()` true (`spend.js:168`) — one evidence-desk AI read on opening
  a stock; inside that context **any** AI call is allowed, not just the evidence desk's (the rule checks
  the context, not the feature);
- any code path that calls `makeClient` without `fetchImpl: ai.fetch` and outside the engine — none found
  in this folder (`Grep "makeClient\(" server/ai`: every call passes `fetchImpl: this.fetch` /
  `ai.fetch` or goes through `engine.client`, see `service.js:662, 781, 802, 842`, `mixture.js:25`,
  `brains.js:306`, `engine.js:114`);
- `enforce` left false (e.g. a script or a test constructing `AiService` directly, `spend.js:38-39`);
- a 15-minute engine cache hit is served before the check (`engine.js:158-162`) — this spends nothing.
- GET requests to a provider (model lists) are never checked (`spend.js:211`).

### 3.4 The AI Engine (`engine.js`) — lanes, cache, live board

`Engine.client(spec, opts)` builds a provider client with the guarded fetch and wraps it
(`engine.js:113-116`). `wrap` (`engine.js:119-187`) replaces `ask` and `search`:

1. **Feature attribution.** The feature id of a request is found by exact text match of its system
   prompt against a registry (`brains.js:60-69`, `featureOf`), else against the `EXTRA` tags set by
   `tag()` (`engine.js:34-42`), else the `feature` option, else `"other"` (`engine.js:129`).
2. **Brains and knowledge.** For `ask`, the system prompt becomes `brains.compose(system) +
   brains.knowledgeFor(system)` (`engine.js:154`): the owner's enabled brains whose scope is `all` or
   this feature, at most 9,000 characters (`brains.js:139-152`), then a "knowledge pack" from
   `server/market/knowledge.js` `packFor(feature)` (`brains.js:167-173`; outside this scope).
3. **Cache.** The key is SHA-256 of `[provider, model, composed system, user, schema, image hashes]`
   (`engine.js:155`); `maxTokens` and `effort` are not part of it. A hit younger than 15 minutes
   (`CACHE_MS`, `engine.js:30`) is returned with `cached: true` unless the caller passed `fresh: true`
   (`engine.js:158-162`); at most 300 answers are held, oldest evicted (`engine.js:31, 174-175`). Two
   identical requests in flight share one promise (`engine.js:163, 178`). Searches are not cached.
4. **Guard.** `guard.check` (`engine.js:131`), then
5. **Lane.** One promise queue per provider id: 6 calls in flight for Anthropic, 3 for NVIDIA, 6 for any
   other (`engine.js:27-28, 85-104`). There is no time-based rate limit and no token budget here.
6. **Board.** `_done` adds to today's (IST) per-feature counters — calls, ok, failed, input tokens,
   output tokens, milliseconds, wait milliseconds, per-model counts — and to a list of the last 40 calls,
   and writes `ai/engine.json` after every call (`engine.js:190-216`). Cache hits are counted as "saved"
   (`engine.js:65-82`). **Tokens are counted; money is not**: nothing converts tokens to a cost.
7. **Shared research.** After a successful `ask` the answer is offered to `SharedResearch.capture`
   (`engine.js:166-173`, see 3.6).

`status()` returns the board: running and waiting calls, lanes, today's per-feature rows, the last 40
calls, the saved counters and counts of brains (`engine.js:219-241`).

### 3.5 Brains and the trading-skills file (`brains.js`, `playbook.js`)

- **Feature list.** `FEATURES` names 22 features with an id, a name and a plain-English trigger
  (`brains.js:31-54`): strategist, learn, copilot, decision, research, ensemble-live, ensemble-research,
  coach, review, dayreview, debrief, tradeai, whatsapp, social, exit, exit-levels, indices, picks, robot,
  scanner, vinaypedia, academy.
- **Registry.** Each AI file calls `register(featureId, systemPromptText, label)` at module load
  (`brains.js:62-68`); the engine later recognises a request by its exact system text.
- **A brain** is `{ id (12 hex), title ≤100, text ≤4000, scopes, enabled, original, refined, history (10) }`,
  at most 60 brains, kept in `ai/brains.json` (`brains.js:24-28, 186-225`).
- **What is appended.** `forFeature` builds a numbered list under the header "THE OWNER'S AI BRAINS for
  this feature — standing instructions written by the desk's owner. Follow them closely. They never
  change the answer format, never permit promising a profit, a win rate or a probability, and never
  remove a stop-loss or the desk's checks…" (`brains.js:139-152`).
- **Refine** (`brains.refine`, `brains.js:273-328`). System prompt `REFINE_SYSTEM` (`brains.js:73-83`);
  user message = the draft, the other brains (text cut to 600 characters each) and the first 5,000
  characters of the skills file (`brains.js:285-298`); schema `VERSION_SCHEMA` (`brains.js:85-96`);
  `maxTokens: 6000`, `effort: "low"`, timeout `max(deadlineSec, 90)` seconds, `repair: false`, brains not
  applied to itself (`brains.js:305-307`). The lead model, then the ensemble roster's fallbacks, are tried
  in turn. It consumes one of the ensemble's daily runs (`st.day.paid`, cap `paidDailyCap`,
  `brains.js:283, 319-324`).
- **The trading-skills file** (`playbook.js`). A Markdown record `ai/trading-skills.md`, seeded with
  `SEED` (`playbook.js:15-73`) when empty, at most 24,000 characters (`playbook.js:11, 91`), with a
  "## Lessons from scored plans" section of at most 60 dated lessons, each cut to 400 characters
  (`playbook.js:12, 135-149`). `setSection(head, body)` replaces one named section above the lessons
  (`playbook.js:117-132`). The whole file is pasted into the **user** message of several features (see the
  census), which means anything written into it — by an editor, by an accepted debrief lesson, or by the
  AI's own "lessons" — becomes a standing instruction.

### 3.6 Shared research (`shared.js`)

One record `ai/shared-research.json` holding the newest 400 "findings" (`shared.js:20-21`). A finding is
`{ id, at, until, feature, source, symbol, by, summary ≤320, tags, facts, last, detail }`
(`shared.js:114-127`); the newest finding of one feature on one symbol replaces the previous one
(`shared.js:130`). Freshness per feature, in minutes: picks 30, scanner 15, exit 12, exit-levels 45,
tradeai 30, ensemble-live 20, ensemble-research 720, decision 30, coach 15, copilot 10, research 720,
strategist 240 (`shared.js:23`). `capture()` is called by the engine for every answer of a labelled
feature except `exit-levels`, `picks`, `scanner` (which publish themselves, `shared.js:41`): the symbol
is taken from the caller's `subject`, else by regular expression from the request's JSON
(`"symbol":"…"` or `"symbols":["…"`, `shared.js:146-150`), the price likewise (`"last": n`,
`shared.js:152-156`), and `digest()` walks the answer (depth ≤ 2) for a summary (first of the keys
`headline, summary, answer, reason, verdict, thesis, rationale, note, brief, view, text`), tags
(`action, bias, stance, lean, direction, decision, call, side, confidence, conviction, outlook`) and up
to 8 price facts (`entry, stop, stopLoss, stop_loss, target, target1, target2, exit_price, exitPrice,
support, resistance, invalidation`) (`shared.js:42-77`). A finding is marked `moved` when the price now is
0.6 % or more away from the price it was made at (`shared.js:163`). Findings of `exit`, `exit-levels`,
`coach`, `tradeai` are hidden from non-owners (`shared.js:39, 176, 193`). Read counts are in memory only
(`shared.js:84, 198-201`).

### 3.7 Asking with fallback, without a prepared client (`mixture.js`)

`askOne(ai, candidates, opts)` asks the candidates in order and returns the first answer; defaults
`maxTokens 2500`, `effort "low"`, 60 s timeout per model, `repair: false`; images are passed only to
models that `canSee` (`mixture.js:37-60`). On total failure it returns `{ data: null }` instead of
throwing. `askDefault(ai, opts)` uses `ai.modelChain()`, default `maxTokens 3000`, timeout
`opts.timeoutSec || ensemble.settings().deadlineSec || 90` seconds (`mixture.js:67-72`). This is a
**second, parallel implementation of the fallback loop** that `_withFallback` in `service.js:690-715`
also implements (see 7b).

### 3.8 AI strategist, Score & learn, World brief, News check (`service.js`)

**AI strategist** — `AiService.strategy(symbol, horizon)` (`service.js:1113-1168`).
- Route: `POST /api/admin/ai/strategy/:symbol`, admin, 30 per hour (`routes.js:58`).
- Prompt: system `SYSTEM` (`service.js:66-83`, registered as `strategist`, `service.js:1272`); user =
  "Trading-skills file:" + whole skills file + "Brief for SYMBOL:" + `JSON.stringify(brief)` + "Build the
  strategy… Give an intraday plan / a swing plan / both" (`service.js:1121-1122`).
- Context: `brief(symbol)` (`service.js:996-1099`) — the market service's verdict and analysis (60 chart
  bars), the backtest rows of every rule-based setup, the last 30 daily bars, today's 5-minute tape with
  VWAP and opening range, circuit limits, session, ATR, the Indian market context (Nifty tide, India
  VIX, sectors), the stored world brief (only while it is today's and under 10 hours old), the stored
  company-news check (today's and under 6 hours old), the rule engine's reading on three horizons, the
  stock's own earlier AI plans with their scored outcomes, the evidence desk's board
  (`this.deskEvidence`, installed by the app) and the knowledge base's checks. Size is not bounded in
  code (inferred: several tens of kilobytes of JSON).
- Model: `_client()` (default model with fallback); `maxTokens` 16000 and `effort` "high" by default
  (`service.js:1124`, `client.js:69`).
- Parsing and validation: schema `STRATEGY_SCHEMA` (`service.js:85-117`); every plan goes through
  `checkPlan` (`service.js:241-295`, formula in section 5); a note is added when the rule engine reads
  the horizon differently (`service.js:1135-1136`). A plan that fails a check is **kept and shown** with
  `checkStatus: "rejected"`; it is only excluded from scoring (`service.js:1184`).
- Caching: the same `symbol|horizon` within 60 s returns the stored result with `repeated: true`
  (`service.js:1115-1117`); the engine's 15-minute cache also applies, but the brief changes with every
  tick, so it rarely hits (inferred).
- Stored: one entry appended to the strategist journal (`journal.add`, `service.js:1163`), holding
  stance, confidence, summary, evidence, risks, plans with checks, context, usage.

**Score & learn** — `AiService.review()` (`service.js:1219-1264`).
- Route: `POST /api/admin/ai/review`, admin, 12 per hour (`routes.js:65`).
- `score()` first scores every unresolved, passed, non-demo plan by arithmetic (`service.js:1173-1216`;
  formula in section 5). If fewer than 3 newly finished plans exist (`MIN_TO_LEARN`, `service.js:57`) or
  no key is saved, no model is asked (`service.js:1250-1251`).
- Prompt: system `LEARN_SYSTEM` (`service.js:119-128`); user = the lessons already in the file, the
  overall record and the last 40 new outcomes as JSON (`service.js:1253`); schema `LEARN_SCHEMA`;
  `maxTokens 8000`, `effort "medium"` (`service.js:1254`).
- Output: up to 5 lessons are **appended to the trading-skills file without human review**
  (`service.js:1255-1257`), and the entries are stamped `learnedAt`.

**World brief** — `AiService.worldBrief({ refresh, via })` (`service.js:875-908`).
- Routes: `GET /api/admin/ai/world` (free read) and `POST /api/admin/ai/world`, admin, 12 per hour
  (`routes.js:68-70`).
- Two requests: a web search with system `WORLD_SYSTEM` (`service.js:140-152`) and user "It is
  <weekday> <date time> India time. Prepare the brief."; then a shaping `ask` with system
  `WORLD_SHAPE_SYSTEM` (`service.js:154`), user "Brief:\n\n" + the searched prose, schema `WORLD_SCHEMA`,
  `maxTokens 6000`, `effort "low"` (`service.js:883-884`).
- Reuse: a stored brief under 30 minutes old is returned unless `refresh` (`service.js:877`).
- Stored: `ai/world.json` (one record: mood, headline, indiaRead, ≤16 cues, ≤8 sectors, ≤8 events, ≤6
  caveats, the prose cut to 6,000 characters, sources, usage — `service.js:887-905`).
- It counts as "today's" for other features only while under 10 hours old and made on the same IST date
  (`service.js:192, 863-869`).

**News check ("Why is it moving?")** — `AiService.news(symbol, { refresh, via })` (`service.js:937-991`).
- Routes: `GET /api/admin/ai/news/:symbol` (free read), `POST …` admin, 20 per hour (`routes.js:82-87`).
- Two requests: a web search with system `NEWS_SYSTEM` (`service.js:194-201`), user = company name and
  symbol, IST time, today's move; `maxUses 5`, `maxTokens 6000` (`service.js:960`); then a shaping `ask`
  with `NEWS_SHAPE_SYSTEM` (`service.js:203`), schema `NEWS_SCHEMA`, `maxTokens 4000`, `effort "low"`.
- Reuse: 30 minutes (`NEWS_REUSE_MS`, `service.js:230, 939`). Shown to other models as current for 6
  hours and the same IST date (`service.js:231, 924-930`).
- Stored: `ai/news.json`, a map by symbol, newest 40 symbols kept (`service.js:232, 984-988`).

### 3.9 The strategist's journal (`journal.js`)

`Journal` keeps the newest 400 strategist entries in `ai/journal.json` (`journal.js:11, 100-131`); the
whole array is loaded once in the constructor and rewritten on every `add`/`save`. `scorePlan`,
`summarize` and `summarizeByModel` are arithmetic only (formulas in section 5).

### 3.10 Live co-pilot (`copilot.js`)

- Routes: `GET /api/admin/ai/live/:symbol` (free; scores readings that are due) and
  `POST /api/admin/ai/live/:symbol` with `{ reason, event }`, admin, 240 per hour (`routes.js:74-79`).
- Limits enforced by the service: 20 s between manual readings (`MANUAL_GAP_SEC`), `minGapSec` (default
  120, allowed 30–900) between automatic ones for the same stock, `dailyCap` (default 80, allowed 1–500)
  readings per IST day across all stocks, `refreshMin` (default 10, allowed 0–60) is only stored for the
  page (`copilot.js:27-31, 297-303`). Settings live in `settings.aiLive` (`copilot.js:92-118`), including
  an optional different model of the same company (`copilot.js:100, 281`).
- Preconditions: the verdict's source must be `kite` and the intraday day reading available, else
  `AiError("live_only", 409)` (`copilot.js:305-309`). So it never runs with the market closed.
- Prompt: system `LIVE_SYSTEM` (`copilot.js:52-64`); user = "Live snapshot for SYMBOL:" +
  `JSON.stringify(snapshot)` + "Give your reading." (`copilot.js:411`). The snapshot
  (`copilot.js:343-409`) holds the session clock, price block, the rule engine's call with factors, plan
  and triggers, tape speed, a 1-minute tape read, the last 12 one-minute bars, the order book (best
  bid/ask, imbalance, signed volume over 30 s / 60 s / 5 min, a 30-second lean with its measured hit
  rate), the Indian market, a one-line world summary and news summary, the trigger (reason plus a
  **free-text `event` sent by the page**, cleaned to printable characters and 240 characters,
  `copilot.js:285`), the previous reading with its outcome, today's record and knowledge-base checks.
- Call: `maxTokens 4000`, `effort "low"`, schema `LIVE_SCHEMA` (`copilot.js:66-80, 411`).
- Parsing: enums are whitelisted, strings cut (headline 160, reading 900, what_changed 400, three watch
  items of 200, caution 400) (`copilot.js:413-435`).
- De-duplication: one request in flight per symbol (`_busy`, `copilot.js:87, 282-288`).
- Stored: `ai/live.json` — `{ day, count, inputTokens, outputTokens, reads: { SYMBOL: [last 20] },
  tally, prev }`, at most 30 symbols (`copilot.js:28-29, 122-137, 438-448`).
- Scoring: see section 5 (10-minute rule).

### 3.11 Day debrief (`debrief.js`)

- Routes: `GET /api/admin/ai/debrief` (free), `POST /api/admin/ai/debrief` `{ refresh, cost }`, admin, 12
  per hour; `POST /api/admin/ai/debrief/:id/lesson` `{ index }`, admin, **no rate limit**
  (`routes.js:90-99`).
- Context: `market.scorecard({ costPct })` — the rule engine replayed over the watchlist's 5-minute bars
  (first 15 stocks, `MAX_STOCKS`), each simulated call with R, cost R and net R; the co-pilot's readings
  of the session (`copilot.dayRecord`, last 40), the strategist's plans of the session (last 20), and the
  market context (`debrief.js:89-185`).
- Prompt: system `DEBRIEF_SYSTEM` (`debrief.js:29-40`); user = "Facts for the session of DATE:" + JSON +
  "Write the debrief." (`debrief.js:206`); schema `DEBRIEF_SCHEMA`; `maxTokens 8000`, `effort "medium"`,
  `fresh: refresh`.
- Reuse: same session, same cost assumption, under 10 minutes → stored one (`debrief.js:22, 202`). One
  request in flight (`_busy`).
- Validation: a `by_stock` note for a symbol not in the facts is dropped (`debrief.js:224-228`).
- Stored: `ai/debriefs.json`, one per session, newest 30 (`debrief.js:21, 76-78, 242-244`).
- `addLesson(id, index)` appends the suggested lesson to the skills file once (`debrief.js:250-262`).
  This one is human-approved.

### 3.12 Position coach (`coach.js`)

- No route in `routes.js`: the trading routes outside this folder call `ai.coach.read(account, opts)`
  (see section 4 for the caller).
- Context: up to 10 net positions and the 10 largest holdings (`coach.js:27-28, 138-139`), each NSE/BSE
  one with the desk's verdict cut down by `_engine` (`coach.js:106-128`: last, ATR, swing and long-term
  stance, the intraday call and plan, up to 24 ladder levels, circuit, knowledge lines); funds (available
  cash, net, exposure, span), up to 20 open orders, the market tide and the world summary
  (`coach.js:168-177`). **The owner's account figures (cash, quantities, P&L) are sent to the model
  provider.**
- Prompt: system `COACH_SYSTEM` (`coach.js:35-44`); user = whole skills file + "The book now:" + JSON +
  "Read every open position, then the holdings." (`coach.js:178`); schema `COACH_SCHEMA`
  (`coach.js:46-87`); `maxTokens 12000`, `effort "medium"`.
- Validation: a suggested stop on the wrong side of the last price is removed and a note added
  (`coach.js:186-192`). `action`, `urgency`, `confidence` are cut to length but **not** checked against
  the enum (`coach.js:193`); the target is not checked at all.
- Stored: `ai/coach.json`, newest 20 readings (`coach.js:26, 207-208`). One request in flight for the
  whole server (`_busy`, `coach.js:93, 135`). Its route is superadmin-only and reads the site's own account
(`trading/routes.js:76-79`), so one shared busy flag is harmless today (see 7d).

### 3.13 Research notes and summary (`research.js`)

- Routes: `GET /api/admin/ai/research` (status + list), `GET /api/admin/ai/research/:id`,
  `POST /api/admin/ai/research` `{ symbols, phase, news, world, useAi }`, admin, 12 per hour
  (`routes.js:102-107`).
- A job, not a request: `start` returns at once and `_run` continues in the background
  (`research.js:171-186`); only one job at a time (`busy` 409). The job object lives in memory, so a
  restart loses a running job. Up to 12 symbols (`MAX_STOCKS`, `research.js:20, 174`); the phase is `pre`
  before 12:00 IST, `post` after (`research.js:149-152`).
- Per stock (sequentially): optional news check (`ai.news`), `ai.brief(symbol)`, a no-AI data sheet
  (`sheet`, `research.js:104-134`), the desk's arithmetic direction (`buildDirection` from
  `server/market/direction.js`, with `market.edge` and `market.behaviour`), then, when an AI key is
  saved, one note: system `RESEARCH_SYSTEM` (`research.js:27-38`), user = whole skills file + the full
  brief JSON + the desk's direction JSON (`research.js:233`), schema `RESEARCH_SCHEMA`
  (`research.js:40-83`), `maxTokens 12000`, `effort "medium"`.
- Summary: when two or more notes exist, one more `ask` with `SUMMARY_SYSTEM` (`research.js:85-87`),
  user = JSON of the notes, market and world summary, schema `SUMMARY_SCHEMA`, `maxTokens 8000`
  (`research.js:265-284`).
- So one job with 12 stocks, news and world costs up to 2 + 12×2 + 12 + 1 = 39 model requests
  (inferred from the loop).
- Stored: `ai/research.json`, newest 20 reports, each holding every stock's sheet, direction and note
  (`research.js:19, 285-287`).
- Failure: every per-stock failure is collected in `job.failures` and the job carries on
  (`research.js:256-259`).

### 3.14 Journal review (`review.js`)

- No route in `routes.js`; the trading routes call `ai.journalReview.build({ stats, trips, range })` and
  `addRule(id, index)`.
- Context: the trader's own journal statistics, every breakdown (`stats.by`), and the last 150 round
  trips with tags and excursions (`review.js:66-90`).
- Prompt: system `REVIEW_SYSTEM` (`review.js:19-29`); user = whole skills file + "Journal:" + JSON
  (`review.js:91`); schema `REVIEW_SCHEMA`; `maxTokens 10000`, `effort "medium"`.
- Stored: `ai/reviews.json`, newest 20 (`review.js:13-14, 109`). `addRule` appends a suggested rule to
  the skills file on a press (`review.js:121-133`).

### 3.15 AI decision (`decision.js`)

- Routes: `GET /api/admin/ai/decision/:symbol` (free), `POST /api/admin/ai/decision/:symbol`, admin, 40
  per hour (`routes.js:110-111`).
- Context: the same `ai.brief(symbol)` as the strategist, plus `market.behaviour(symbol)` cut by
  `slimProfile` (last 6 trend phases, last 15 notable days, last 10 snapshots, `decision.js:64-87`) and
  `market.edge(symbol)` cut by `slimEdge` ("measured odds": similar past days and a forward test,
  `decision.js:90-101`).
- Prompt: system `DECISION_SYSTEM` (`decision.js:25-38`); user = whole skills file + "TODAY" brief + "ITS
  HABITS" + "MEASURED ODDS" (`decision.js:127`); schema `DECISION_SCHEMA` (`decision.js:40-61`);
  `maxTokens 12000`, `effort "medium"`.
- Validation: for `buy`/`sell` the entry, stop and targets go through the strategist's `checkPlan` as an
  `at_market` plan (`decision.js:134-139`); a `sell` is always checked as intraday. A failed check is
  stored and shown with `checkStatus: "rejected"`.
- Stored: `ai/decisions.json`, newest 200 (`decision.js:20-21, 167`). **No outcome is ever scored for a
  decision** — the header promises "its record can be looked at later" (`decision.js:14-15`) but nothing
  in this folder scores it.

### 3.16 Trade Analysis day review (`dayreview.js`)

- No route here; Trade Analysis (outside this folder) calls `ai.dayReview.write(day)`.
- Context: one day report — summary, margin, the Nifty's move, up to 60 trades, by hour, up to 12
  stocks, practices found, process score (`dayreview.js:49-62`).
- Prompt: system `SYSTEM` (`dayreview.js:15-24`); user = first 6,000 characters of the skills file +
  "The day:" + JSON (`dayreview.js:63`); schema `SCHEMA`; `maxTokens 6000`, `effort "medium"`.
- Nothing is stored here; the caller keeps the returned review (`dayreview.js:66-78`).

### 3.17 AI Live and AI Research — the "ensemble" (`ensemble.js`)

**What it is today.** The file header describes "several independent analysts" (`ensemble.js:2`), but the
code asks **one** model: the default model, and — only if it fails — the fallbacks one at a time, stopping
at the first answer (`ensemble.js:673-691`). So `votes` holds at most one vote.

- Routes (`routes.js:119-149`): `GET /api/admin/ai/pulse/:symbol` (no AI, 300/min),
  `GET /api/admin/ai/outlook/:symbol` (no AI, 90/min), `GET /api/admin/ai/forecast` (no AI, 120/min),
  `GET /api/admin/ai/intraday/:symbol` (no AI, 120/min), `GET /api/admin/ai/ensemble/status` (scores due
  predictions first), `PUT /api/admin/ai/ensemble/settings` (superadmin, 40 per 15 min),
  `POST /api/admin/ai/ensemble/:kind/:symbol` with `{ engineOnly }` (admin, 30 per 10 min; `kind` is
  `live` or `research`), `GET /api/admin/ai/ensemble/job/:id` (600/min, the page polls it),
  `GET /api/admin/ai/ensemble/:kind/:symbol` (the last stored run).
- Settings in `settings.aiEnsemble`: `usePaid` (default true), `paidDailyCap` (default 40, 0–500),
  `deadlineSec` (default 90, 20–180) (`ensemble.js:39, 304-311`).
- A run is a background job (`start`, `ensemble.js:580-596`): one per stock and kind, at most 4
  unfinished jobs on the server (else `busy` 429), at most 40 jobs remembered in memory.
- Steps of `_run` (`ensemble.js:605-737`):
  1. **The deterministic floor.** Live: `market.pulse(symbol, { account })`; research: `outlook(symbol)`
     = `ai.brief` + `sheet` + `buildDirection` + `buildOutlook` (cached 5 minutes per symbol,
     `ensemble.js:395-414`). If unavailable the job fails with `unavailable` 409.
  2. **Web research by the lead** — only when the lead's company has web search and the daily cap is not
     reached: `ai.news(symbol, { via })` and `ai.worldBrief({ via })` in parallel on a client with a
     150 s timeout (`ensemble.js:643-657`); both reuse a stored result under 30 minutes old. With a free
     NVIDIA lead this step is skipped ("has no web search", `ensemble.js:658-660`).
  3. **The analyst.** System `LIVE_SYSTEM` or `RESEARCH_SYSTEM` (both = `COMMON` + a task paragraph,
     `ensemble.js:69-87`); user = "Live / Next-session snapshot for SYMBOL:" + JSON + "Give your
     reading." (`ensemble.js:666`); schema `LIVE_SCHEMA` / `RESEARCH_SCHEMA` (`ensemble.js:100-119`);
     `maxTokens 3500`, `effort "low"`, timeout `max(deadlineSec, 90)` s, `repair: false`
     (`ensemble.js:680-683`).
     - Live brief (`_liveBrief`, `ensemble.js:473-517`): session clock, price block, circuit, the desk's
       live call and its factors, the pulse's arithmetic read with its plans and 30-minute window, the
       last 12 five-minute bars and last 15 one-minute bars, the Indian market, stored web context
       (`_web`), **the Social Media feed's items about this stock** (`_social`, `ensemble.js:520-535`:
       titles and summaries of news, X posts, Reddit posts), **the trader's own position, P&L and
       available cash** (`theTrader`), knowledge checks and the evidence desk's board.
     - Research brief (`_researchBrief`, `ensemble.js:537-557`): the whole strategist brief
       (`dataSheet`), the research direction, the desk's next-session outlook with plans and scenarios,
       the measured odds, web context, social feed, the trader's position and cash.
  4. **Combination** (`combine`, `ensemble.js:218-278`; formula in section 5). The result carries a fixed
     disclaimer sentence (`ensemble.js:718`).
  5. **Stored.** A prediction row in `ai/ensemble.json` (`preds`, newest 400; `tally`; `day.paid`) and the
     whole result in `ai/ensemble-last.json` under `kind|symbol` (newest 60 keys)
     (`ensemble.js:724-735`).
- `engineOnly: true` (the screener's list runs) skips the model entirely (`ensemble.js:622-626`).
- Daily cap: a run counts against `paidDailyCap` only when the answer was not a cache hit
  (`ensemble.js:696`). Brain refining shares the same counter (`brains.js:319-324`).
- Account data: `this.account` is installed by the app (`ensemble.js:297`); a run that read the owner's
  account is stored with `withAccount: true` and hidden from non-superadmins by the route
  (`routes.js:117-118, 147-149`).
- Scoring: `score()` (`ensemble.js:753-813`), at most 8 predictions per call, only when the market
  service is in `kite` mode; formula in section 5. It runs when the status route is read.

### 3.18 TradeAI, the agentic chat (`tradeai.js`, `route.js`, `agent.js`, `chats.js`, `attach.js`)

One question goes through five stages. The whole thing runs as a background job the page polls
(`TradeAI.start`, `tradeai.js:1028-1073`): at most 3 unfinished jobs on the server (`:1030`), 40 jobs
remembered, one running job per chat. Route (outside the folder): `POST /api/admin/tradeai/ask`, admin,
30 per 10 minutes (`app.js:2204`); the model picker and thinking level are honoured only for a
superadmin (`app.js:2210`).

1. **Plan** (`plan`, `tradeai.js:217-254`). Pure keyword rules, no model. Stock symbols are found by upper-casing
   the question, dropping a stop-word list (`STOP`, `:113`) and keeping up to 3 words that are on the watchlist,
   held positions or the instrument list (`_symbols`, `:193-215`). Tool flags are set from word lists, for example
   `research` when any of the `DEEP_WORDS` (`:116`) appears or the question asks for an outlook (`:247`).
2. **Route** (`route.js:51-72`). `classify` returns a tier: `instant` (the desk's own data answers, no model),
   `fast`, `advice` or `deep`. An "instant" intent is any of 16 regular expressions (`INTENTS`, `route.js:24-42`:
   exit, goal, positions, funds, orders, alerts, social, global, options, plan, levels, outlook, call, pnl, market,
   quote). A judgement word (`JUDGE`, `:20`) pushes to the model unless the intent is one of the "analytic" ones
   (`:66`). A knowledge question ("what is open interest") with no stock and a knowledge-base hit of score 8 or
   more is answered from `market/knowledge.js` with no model (`tradeai.js:794-801`).
3. **Gather** (`gather`, `tradeai.js:331-551`). Every independent read starts at once and each has its own
   deadline through `_within` (`:257`): market context 9 s, snapshot per stock (verdict, quote 4 s, 120-bar
   analysis, habits, measured odds 6 s, outlook, knowledge checks, the evidence desk's board 7 s), consensus
   forecast 9 s, dossier 22 s for up to 2 stocks, option chain 12 s, world forecast 12 s, intraday plan 15 s,
   news 90 s. Owner-only reads (positions, funds, P&L history, orders, goal) need `owner` and `this.account`, a
   read-only object the app installs (`app.js:2127`; it calls `trading.positions/funds/orders` and the journal,
   never `place`).
4. **Agent** (below, 3.19), then **answer**: `askOne(models, { system: SYSTEM, user, schema: SCHEMA })`
   (`tradeai.js:870`). The user message is: the first 1,500 or 3,500 characters of the skills file, the last 6
   turns of the chat (800 characters each), the files block, the DATA JSON, and the question. DATA is ordered so
   position, forecast, tape, levels, shared and research blocks come first and is cut at `min(tier.data,
   max(32000, level.data))` characters with a "…(cut)" marker (`:859-866`).
5. **Fallback**: if no model answers (or the daily limit is reached, or AI is off) `fallbackAnswer`
   (`:564-592`) writes a plain list from the gathered data. The chat never errors for a model failure.

Tiers and thinking levels: `TIER` (`:50-54`) fast 4,000 tokens / 45 s, advice 8,000 / 90 s, deep 16,000 / 150 s,
effort low/low/medium. `_level` (`:690-697`) overrides by the trader's choice: low = no agent step; medium = 1
step, web allowed, 8,000 tokens, 120 s; high = 3 steps, the planner sees data, web allowed, 16,000 tokens, 180 s,
data cap 48,000. "Auto" gives deep = 2 steps, advice = 1 step, fast = 0.

Controls that cost money: `settings.usePaid` (default true) and `paidDailyCap` (default 150, max 2,000)
(`:48, 609-617`). `_models` returns an empty list when the switch is off or the cap is reached (`:648-654`). The
counter `_countPaid` runs whenever any non-cached model call succeeded (`:873`), so free NVIDIA answers also use
up the "paid" cap (see 7d).

Reuse: `_reuse` keeps the last 200 replies; the same question (lower-cased), tier, level, symbols, last two turns,
owner and model list is answered again from memory when the DATA hash (without `asOf`) is unchanged and the reply
is under 6 hours old, or whatever the data, when it is under 3 minutes old (`:839-846`). Retries, edits and
questions with files skip it.

Log: every answer writes one row to `ai/tradeai-activity.json` (newest 500: question cut to 160 characters,
how it was answered, model, symbols, what was read, agent steps, tokens in and out, milliseconds) (`:738-764`),
and measured answer times per model to `ai/tradeai-speed.json` (`_learn`, `:701-714`).

Suggestions (`suggest`, `:938-1022`) are deterministic: open positions (losers first), pending orders, today's
closed trades, watchlist movers, alerts within 1 %, and the time of day, scored and cut to 8. Related questions
(`related`, `:891-930`) are the model's own follow-ups plus rule-built ones. No model is asked for either.

**Conversations** (`chats.js`): one Mongo document per chat in `tradeai_chats` (index `owner:1, updatedAt:-1`)
when the store is MongoDB, else one record file per chat plus an index file; 300 chats per person, oldest
unpinned deleted first; a chat keeps up to 200 messages (`tradeai.js:57`). **Attachments** (`attach.js`): up to 7
MB a file, 6 MB for an image, 40,000 characters of text, 400 rows per sheet, 8 sheets, 16 files per person held for 6
hours in memory; file type is decided from the first bytes (`sniff`, `:39-48`); the text goes to the model fenced as
data with an instruction not to follow anything inside it (`promptBlock`, `:227-239`). A picture goes only to a
model for which `canSee` is true; otherwise the model is told so (`tradeai.js:847-854`).

### 3.19 The TradeAI planning agent (`agent.js`)

`DeskAgent.run` (`agent.js:257-308`) takes up to `level.steps` steps. Free "seed" reads come first with no model:
for every held stock the question touches, the exit coach's live reading, the tape and the level map, and for any
stock the shared research (`seed`, `:235-250`). In each step the model is shown the question, the list of readers
(25 defined in `READERS`, `:51-77`, minus those not wired or not allowed: owner-only readers need `owner`, paid
readers need `level.web`), what has been read, the last 4 turns and, at the high level, up to 14,000 characters of
the data so far (`:266-270`). It answers `{ thought, calls[], enough }` (`STEP_SCHEMA`, `:37-46`); at most 4 calls
a step, only readers that were offered, none that duplicate data already held, and **at most one "paid" reader
(web search or news) for the whole question** (`:289-292`). The planning call uses `askOne` with 1,500 tokens,
effort low, 40 s timeout (`:272`). Readers that reach the broker, the flight deck or the learners are functions the
app hands in (`tradeai.desk`, `app.js:2153-2195`); the web reader calls `ai._searchClient().search` with
`maxUses 3`, 3,000 tokens and a 90 s deadline (`:223`). The agent can read; no reader places an order.

### 3.20 Social digest (`social.js`)

`SocialAI.organise` (`social.js:112-147`) cuts items into batches of 8 and reads 2 batches at once. For each batch
it walks the model chain (`team(ai).models`) and takes the first model that answers (`:121-143`); a batch no model
can read is simply left unorganised. Per item the model returns `relevant`, a 25-word summary, NSE symbols, sectors
from a fixed list of 16, event kind, sentiment, impact and horizon (`ITEM_SCHEMA`, `:32-57`); symbols are upper-cased
and stripped to `[A-Z0-9&-]`, sectors are filtered against the list (`:126-136`). `brief` writes one brief over up
to 60 organised items (`:150-172`). Each request goes through `clientFor(ai, model, 90000)` (the engine), with
6,000 or 8,000 tokens and effort low. The caller is the social watcher (`social/service.js`, outside this scope)
which is automatic, so this feature runs by itself only while the lead model is free.

### 3.21 Exit advisor, index projections, robot coach, Top 10 and scanner reviewers

These five are thin wrappers: the caller outside the folder builds the snapshot and checks the result; the wrapper
asks `askDefault` (the default model, then fallbacks), cleans the fields and returns `null` when no model answered.

| Class | Calls | Limits | What the caller must still do |
|---|---|---|---|
| `ExitAdvisor.advise` (`exitadvisor.js:96`) | system `SYSTEM`; hold / tighten / book-part / exit-now with price and stop | 3,000 tokens, effort low, 45 s | show only; `flight.js:563` |
| `ExitAdvisor.research` (`:119`) | system `LEVELS_SYSTEM`; chooses up to 2 targets, a stop and a reversal **by level id** from the desk's level map | 4,000 tokens, effort medium, 60 s | `flight.js` checks each id against the map and scores later; the model supplies prices too, but the caller is documented to verify (`:111-114`) |
| `IndexForecaster.project` (`indexai.js:63`) | lean, close, 70 % range, `prob_up` for NIFTY/SENSEX month or year | 4,000 tokens, effort medium, 90 s | `index-history.js` refuses implausible ranges, stores frozen, scores at period end |
| `RobotCoach.review` (`robotai.js:56`) | review text, **vetoes** of the robot's own proposed rule corrections by id, lessons, watch | 2,500 tokens, effort low, 75 s, always `fresh: true` | ids not proposed by the robot are dropped (`:60-63`); the AI can only say no |
| `PicksReviewer.review` / `ScanReviewer.review` (`picksai.js:65`, `scanai.js:68`) | order and keep/drop each candidate with thesis and risk | 5,000 / 4,000 tokens, effort low, 90 / 75 s | ignore unknown names; the desk's order fills what the model leaves out |

`ExitAdvisor.research` and `RobotCoach` are the two places where model output changes something other than text:
the exit levels (shown on the Live board once verified) and the robot's rulebook (a veto stops a correction). Neither
touches the broker.

### 3.22 WhatsApp advice, Vinaypedia writer, and the four "desks"

- `whatsapp-ai.js` `adviseAll` (`:25-35`): one `askDefault` call (2,000 tokens, 60 s) returns hold / tighten / trim /
  exit-watch / add-watch per position with a note cut to 240 characters. The caller (`whatsapp.js:401`) sends it as
  text. Orders on WhatsApp are separate: a typed command, a 6-digit code and the owner's PIN (see 3.24).
- `learnai.js`: `lesson` (`:90-119`) uses `ai._client()` (the default model with fallback), 5,000 tokens, effort
  medium, and keeps only reading ids it was given (`:115`); `digest` (`:122-145`) 3,000 tokens, keeps only updates
  it was handed.
- `stockdesk.js`, `pagedesk.js`, `retrodesk.js`: three copies of one pattern. The page picks a company (default
  NVIDIA); the models are the chosen model, else the company's saved model plus, for NVIDIA, `aiFreeBackup`; each
  is asked in turn through `ai.engine.client({ timeoutMs: 150000 }, { feature, brains: false })`; the loop stops on
  `not_asked` or `bad_key` (`stockdesk.js:81-90`, `pagedesk.js:87-96`, `retrodesk.js:93-102`). Figures are cut to
  60,000 characters; effort is `high`; tokens 4,000 / 3,500 / 4,500. They bypass the owner's brains and the
  knowledge pack on purpose (`brains: false`). `PageDesk.PROMPTS` holds eight prompts (`pagedesk.js:23-40`) including
  one that reads a private household expense ledger (`expenses`); `expense-review.js:~118-130` starts that free
  review on a GET of the page.
- `loandesk.js`: five prompts for loan documents, always NVIDIA, never a paid company (`loandesk.js:55-93`). The text
  sent is the caller's blanked text; a picture goes to NVIDIA vision models named in `VISION` (`:23`), which are not
  in the live model list (the list filter drops vision names, `providers.js:373-374`).

### 3.23 The census of every AI feature

"By itself" means it can start without a person pressing a button *in this folder's code*; whether a paid request
may leave is decided by the guard (3.3). `free-lead` = runs by itself only while the default company is free and the
free switch is on. "click" = needs a state-changing request from a signed-in user (3.3).

| Feature (brains id) | File | Trigger | Context sent | Returns | Can run by itself? |
|---|---|---|---|---|---|
| AI strategist (`strategist`) | `service.js:1113` | button, `POST ai/strategy/:symbol` | skills file + brief JSON (quote, 60 chart bars, 30 daily bars, tape, backtests, rules, market, world, news, evidence, own past plans) | stance, plans with checks, risks | no (click) |
| Score & learn (`learn`) | `service.js:1219` | button `POST ai/review` | existing lessons, record, last 40 outcomes | up to 5 lessons appended to the skills file | no (click) |
| World brief (tag `world`) | `service.js:875` | button, ensemble run, research job | web search then shaping call | mood, cues, sectors, events | no (web search needs paid company) |
| News check (tag `news`) | `service.js:937` | button, ensemble, research | company name, symbol, today's move | tone, items, upcoming | no |
| Live co-pilot (`copilot`) | `copilot.js:278` | page "Ask now" or Go-live reasons | 1-minute snapshot, order book, engine call | bias, watch list | free-lead only for non-manual reasons (`app.js:659`) |
| Day debrief (`debrief`) | `debrief.js:188` | button | replayed scorecard, co-pilot record, plans | review, 3 lessons | no (click) |
| Position coach (`coach`) | `coach.js:134` | `POST trading/coach` (superadmin) | positions, holdings, funds, orders | per-position action, stop, target | no (click) |
| Research notes (`research`) | `research.js:171` | button job | skills file, brief, direction | note per stock, summary | no (click); the job continues after the click |
| Journal review (`review`) | `review.js:62` | `POST trading/journal/review` | stats, 150 round trips | edge, leaks, rules | no (click) |
| AI decision (`decision`) | `decision.js:120` | button | brief, habits, measured odds | buy/sell/hold/wait/avoid with plan | no (click) |
| Day review (`dayreview`) | `dayreview.js:47` | 3:45 PM report (`analysis/service.js:185`, `wantAi`), or button | day report | review | asks (popup) unless free-lead |
| AI Live / AI Research (`ensemble-live`, `ensemble-research`) | `ensemble.js:580` | button | snapshot + desk arithmetic + social + own position and cash | vote, folded into the call | no (click) |
| TradeAI (`tradeai`) | `tradeai.js:731` | chat question, WhatsApp ASK | gathered DATA, skills file, chat, files | Markdown answer | no (click; WhatsApp is treated as a click, `whatsapp.js:272`) |
| TradeAI agent step | `agent.js:272` | inside a chat question | question, reader list | which readers to run | as above |
| Social digest (`social`) | `social.js:112, 150` | social watcher, "Digest now" | posts and headlines | organised items, brief | free-lead only |
| Exit advisor (`exit`) | `exitadvisor.js:96` | `flight.js:535` (`wantAi`), button | position, coach, tape, book | action, price, stop | asks, or free-lead |
| Exit levels (`exit-levels`) | `exitadvisor.js:119` | `flight.js:864` (`wantAi`), button | level map, tape, forecasts | chosen level ids | asks, or free-lead |
| Index projections (`indices`) | `indexai.js:63` | `index-history.js:505` (`wantAi`), button | index history snapshot | lean, close, range | asks, or free-lead |
| Top 10 review (`picks`) | `picksai.js:65` | `picks.js:379` (`wantAi`), button | 15 candidates | order, keep/drop | asks, or free-lead |
| Paper robot's coach (`robot`) | `robotai.js:56` | after close, `robot/service.js:506` (needs `autoAllowed()` or a click) | robot's day | review, vetoes | free-lead or owner's auto switch |
| Scanner review (`scanner`) | `scanai.js:68` | `scanner.js:401` (`wantAi`), button | candidates and near misses | order, keep/drop | asks, or free-lead |
| WhatsApp updates (`whatsapp`) | `whatsapp-ai.js:25` | timed updates (`whatsapp.js:401`) | positions' numbers | per-position advice | free-lead, else desk's own figures |
| Vinaypedia lesson/digest (`vinaypedia`) | `learnai.js:90, 122` | button, popup (`learning/service.js:332`) | knowledge pages, circulars | lesson, digest | asks, or free-lead |
| Market Academy (`academy`) | outside (`academy/generator.js:207`) | button, resumes after restart | course prompts | course text | runs as "nobody" with free models only |
| Brain refine (tag `brains-team`) | `brains.js:273` | save with "refine" | draft, other brains, skills file | rewritten brain | no (click) |
| Stock research (tag `stock-research`) | `stockdesk.js:69` | Research tab, may start by itself | dossier, events, own record | analysis | free by itself; paid on a press |
| Page reviews (tags `review-<page>`) | `pagedesk.js:73` | pages, may start by itself | page board, own record | best/avoid/rules | free by itself; paid on a press |
| Retrospective (tag `retro`) | `retrodesk.js:81` | Journal | retrospective figures | coaching | free by itself; paid on a press |
| Loan book (tag `loans`) | `loandesk.js:55` | upload, button | blanked document text, figures | fields, insights, answers | NVIDIA free only |

So **29 features** (the 22 `FEATURES` ids in `brains.js:31-54` plus the world brief, the news check, the brain refine
and the four desks under their tags); 7 use no owner brains by design (world, news, `brains-team`, `stock-research`,
`review-*`, `retro`, `loans`; `tag()` only names them on the board).

### 3.24 Can any AI output reach an order without a person acting?

No path was found. Evidence:

- The folder has no broker code: `Grep "place(|exitAll|sellHolding|orders/regular" server/ai` finds nothing; the
  header of `service.js:17-18` says so. The only account objects are read-only functions the app installs
  (`ai.tradeai.account`, `app.js:2127-2152`; `ai.ensemble.account`, `app.js:318-329`).
- Orders are placed only by `TradingService.place/exit/exitAll/sellHolding` (`trading/service.js:823, 892, 918, 945`),
  reached from the routes `POST /api/admin/trading/orders`, `exit-all`, `sell-holding` (`trading/routes.js:65, 69,
  70`) and from WhatsApp (`whatsapp.js:568-580`). The WhatsApp path needs a typed command, a stored 6-digit code and the
  owner's PIN within 2 minutes (`whatsapp.js:35, 538-558`); the AI's WhatsApp text (`whatsapp.js:401`, 478-479) is
  advice only.
- AI text that does take effect without review: (a) up to 5 lessons from Score & learn are appended to the skills
  file (`service.js:1255-1257`), which then rides in the user message of the strategist, research, decision, coach,
  review, TradeAI (first 1,500 or 3,500 characters) and brain refine requests; (b) the robot coach's vetoes stop the
  paper robot's own rule corrections (`robotai.js:60-63`); (c) the exit advisor's level ids become the Live board's
  AI targets after the caller's check. Those can shape later AI text and what the board displays; none sends an order.
- AI-written plans always pass `checkPlan` before display and are labelled "rejected" otherwise
  (`service.js:1133-1137`, `decision.js:137`, `ensemble.js:231`).

### 3.25 What the lead may not assume: three corrections to the folder's own comments

- `ensemble.js:1-2` and `routes.js:144` talk about "several independent analysts" and "up to eight models at once". The
  code asks one model and stops at the first answer (`ensemble.js:673-691`).
- `spend.js:15` says the engine cache is 10 minutes; it is 15 (`engine.js:30`).
- `service.js:350-355` says the free NVIDIA models "were removed"; they are the current lead path (`providers.js:7-9`).

## 4. Interfaces

### 4.1 HTTP routes in this folder (`routes.js`, mounted at `app.js:1134`)

All need a signed-in admin (`requireAdmin`); "super" = superadmin (`requireSuper`). Errors are `{ error: code, message }`
(`routes.js:16-25`). Limits are per user, in the form count / window.

| Method and path | Guard / limit | Handler | Response |
|---|---|---|---|
| `GET /api/admin/ai/status` | admin | `:32` | `AiService.status()`: providers, models, chain, setup, stats, version |
| `PUT /api/admin/ai/settings` | super, 30 / 15 min | `:34` | status; key is write-only, log line has company and model only |
| `POST /api/admin/ai/setup-free` | super, 10 / 10 min | `:44` | status after choosing NVIDIA primary and backup |
| `POST /api/admin/ai/test` | admin, 10 / 10 min | `:52` | status + `test` result |
| `POST /api/admin/ai/models` | admin, 30 / 10 min | `:55` | status after model list refresh |
| `POST /api/admin/ai/strategy/:symbol` | admin, 30 / h | `:58` | journal entry |
| `GET /api/admin/ai/journal` | admin | `:60` | entries (30) + stats |
| `POST /api/admin/ai/review` | admin, 12 / h | `:65` | scoring and lessons result |
| `GET` and `POST /api/admin/ai/world` | admin; POST 12 / h | `:68, 70` | `{ brief, fresh, configured }` |
| `GET` and `POST /api/admin/ai/live/:symbol` | admin; POST 240 / h | `:74, 76` | co-pilot view, with `read` or `skipped` |
| `GET` and `POST /api/admin/ai/news/:symbol` | admin; POST 20 / h | `:82, 87` | `{ news, fresh, configured }` |
| `GET` and `POST /api/admin/ai/debrief`; `POST .../debrief/:id/lesson` | admin; POST 12 / h; lesson **no limit** | `:90, 92, 99` | debriefs; lesson added |
| `GET /api/admin/ai/research`, `GET .../research/:id`, `POST .../research` | admin; POST 12 / h | `:102-107` | status, report, job |
| `GET` and `POST /api/admin/ai/decision/:symbol` | admin; POST 40 / h | `:110-111` | decisions |
| `GET .../pulse/:symbol` (300 / min), `.../outlook/:symbol` (90), `.../forecast` (120), `.../intraday/:symbol` (120) | admin | `:119-135` | desk arithmetic only, no model |
| `GET .../ensemble/status` | admin | `:137` | scores due predictions, then status |
| `PUT .../ensemble/settings` | super, 40 / 15 min | `:142` | status |
| `POST .../ensemble/:kind/:symbol` | admin, 30 / 10 min | `:145` | job view |
| `GET .../ensemble/job/:id` (600 / min), `GET .../ensemble/:kind/:symbol` | admin | `:147, 149` | job or last result; hidden if it read the owner's account and the viewer is not a superadmin |
| `GET`, `PUT` `.../skills`; `POST .../skills/reset` | super | `:151-161` | skills text |
| `GET`, `POST`, `DELETE` `.../brains...` (list, save, revert, enabled, move, remove) | super; 30-120 per 15-60 min | `:170-176` | brains |
| `GET .../engine`, `GET .../engine/live` | super; live is admin | `:178, 180` | prompts and the board |

Every route above runs in a click context only if the request is not a GET (`app.js:655-663`, section 3.3). Routes
for TradeAI (`app.js:2204-2235`), the spend guard (`app.js:1362-1376`: `PUT ai/spend` super 20 / 15 min, asks list,
allow, dismiss) and the page reviews are in other files.

### 4.2 Schedulers and timers

None. No file in the folder calls `setInterval`, `setTimeout` or a cron library (`Grep` of `server/ai/*.js` found only
`AbortSignal.timeout` in `providers.js:192` and `tradeai.js:260`); two tests assert this (`analysis.test.js:367`,
`robot.test.js:581`). All automatic work is started by callers: social watcher, flight deck, picks, scanner,
index history, analysis 3:45 PM report, robot, WhatsApp, learning service.

### 4.3 Records and files read or written (through `docs`, so MongoDB or `server/data/`)

`ai/journal.json` (400 entries), `ai/world.json`, `ai/news.json` (40 symbols), `ai/trading-skills.md` (24,000
characters), `ai/brains.json`, `ai/spend.json`, `ai/engine.json`, `ai/shared-research.json` (400), `ai/live.json`,
`ai/debriefs.json` (30), `ai/coach.json` (20), `ai/research.json` (20), `ai/reviews.json` (20), `ai/decisions.json`
(200), `ai/ensemble.json` (400 predictions), `ai/ensemble-last.json` (60 keys), `ai/tradeai-settings.json`,
`ai/tradeai-speed.json`, `ai/tradeai-activity.json` (500), and `tradeai/chats/<id>.json` + `tradeai/index.json`
or the Mongo collection `tradeai_chats`; the legacy `ai/tradeai.json` is moved once and removed (`chats.js:39-43`).
Settings in the app store: `aiKeys`, `aiProvider`, `aiModels`, `aiTests`, `aiModelLists`, `aiFallback`, `aiFreeAuto`,
`aiFreeBackup`, `aiFallbackProvider`, `aiSetup`, `aiVersion`, `aiDefaultModelV2`, `aiLive`, `aiEnsemble`. Nothing under
`server/data/` was opened for this report.

### 4.4 Live (SSE) topics and environment variables

The folder publishes no topic itself; `Grep "publish("` finds none outside `shared.js`'s own method. Record writes are
turned into topics by the watchers in `app.js` (for example `live.watch("ai", ...)`, `app.js:2612`), and the guard's
`onAsk` hook publishes `ai-ask` (`app.js:1365`). The folder reads **no environment variable** (`Grep process.env`
in `server/ai` is empty): keys come from the encrypted settings store.

## 5. Calculations, indicators, signals, scores and predictions

All arithmetic below is in this folder; the market indicators themselves are in `server/market/` (other readers).

**5.1 Plan check, `checkPlan` (`service.js:241-295`).** Prices are rounded to the 0.05 tick. A plan fails unless all hold:
entry, stop and 1-3 targets are positive; stop on the losing side; targets beyond the entry and in order; swing is
long-only; every level inside the circuit limits; stop distance as a multiple of the daily ATR is 0.1-1.2 (intraday)
or 0.3-3 (swing); entry within 1.5 ATR (intraday) or 3 ATR (swing) of the last price; first target at least as far as
the stop; for `at_market` the entry is within 0.15 ATR of the last price, a breakout entry is not behind the price
(minus 0.15 ATR) and a pullback entry is not beyond it; intraday plans fail inside the closed entry window
(`session.entries` false). The ensemble's next-session plans use `sanePlan` with different bounds: stop 0.2-1.5 ATR,
entry within 1.5 ATR (`ensemble.js:193-209`). The prompts ask for 0.2-1 ATR (`service.js:76`) while the check allows
0.1-1.2, so the prompt is stricter than the gate.

**5.2 Plan scoring, `scorePlan` (`journal.js:29-64`).** Walks bars after the plan: entry on a trigger bar (`high >=
entry` for a breakout long or pullback short, otherwise `low <= entry`); a gap through the stop at the open is filled
at the open (loss can exceed 1R); if one bar touches both stop and target the stop wins; the bar that triggers entry
can also stop it out. Results: `target` (+R of target), `stop` (-1R), `expired` (closed at last close), `not-triggered`,
`open`. R = (exit minus entry, signed) divided by `|entry - stop|`. `summarize` counts only plans that passed the
check; win rate = (targets + expired with R > 0) / resolved (`journal.js:67-98`). `service.js:1173-1216` scores only
`source === "kite"` plans, intraday on 5-minute bars that start at or after the plan time and before the square-off
minute `exitHmFor(day)`, expiring after 15:30 IST or on a later day; swing on the next 20 daily bars (`SWING_MAX_BARS`).
At-market plans are assumed filled at the plan's own entry price, not at the next bar's open (optimistic fill).

**5.3 Co-pilot score (`copilot.js:230-256`).** A reading with bias up or down is scored on the open of the first
1-minute bar at or after reading time plus 10 minutes: `movePct = (open - price) / price`; flat if under 0.05 %; right
if the sign matches the bias. "unclear" is never scored. Unscored after 15:30 or 1 hour with no bar.

**5.4 Ensemble weighing (`ensemble.js:155-175, 218-278`).** The desk's engine is a row with weight 3 and factor
`clamp(confidence/100, 0.3, 1)`; each model vote has factor low 0.5, medium 0.75, high 1 and weight `weight(record) x
1.5` (lead). `weightFromRecord` is 1 until 20 decided calls, then `clamp(1 + (right/decided - 0.5) x 1.5, 0.4, 1.6)`.
`score = round(sum(dir x factor x weight) / sum(weight) x 100)`; `agreement` = weight share of the **most weighted
side**, which may not be the side of the lean; lean = up if score >= 25 (live) or 22 (research), down if <= minus that;
a call needs |score| >= 30 / 25, agreement >= 60, no gates, the desk's engine not opposed, and the side's plan to pass
its checks; otherwise "wait" or "neutral". `confidence = clamp(agreement x min(|score|,60)/60 x 0.5 + agreement x 0.5)`.
Consensus plans (median entry, stop and first target; second target at 2R) need at least two voters (`:183`); with one
analyst the plan is always the engine's own. Expected range is the median of the engine's window and the votes' ranges.
Scoring (`ensemble.js:753-813`): a live call 30 minutes later on the close of the 5-minute bar whose end is at or after
that time; a research call on the next daily candle's close against the previous close; `judge` uses flat bands of 0.08 %
(live) and 0.25 % (research); each voter's tally and "the final call when not wait" are kept.

**5.5 Shared research (`shared.js`).** Freshness minutes by feature (3.6); `moved` when |price now - price then| / price
then >= 0.6 %; at most 8 price facts per finding; newest finding per feature and symbol replaces the old one.

**5.6 Engine cache, lanes, board.** SHA-256 key of provider, model, composed system prompt, user text, schema and image
hashes; 15 minutes; 300 entries (`engine.js:155-175`). Lanes 6 / 3 / 6 in flight (`:27-28`).

**5.7 Contract check.** `problems()` (`contract.js:20-44`): type, enum, required, properties, `additionalProperties: false`,
first 50 array items, `anyOf`; stops at 12 problems. It does not check `minimum`, `maxLength` or string patterns.

**5.8 Determinism and time.** Time comes from `ai.now()` (injectable) in most places, but `Date.now()` is used directly in
`engine.js:157, 174`, `agent` timing, `tradeai.js:783`, `brains.js:303` and ensemble `t0`. IDs use `crypto.randomBytes`;
`shared.js:115` uses `Math.random` for an id. IST is applied as a fixed +5.5 hours (`istDate`) in every file; there is
no use of an exchange calendar in the folder (no holiday or expiry logic, no circuit handling beyond `checkPlan`'s
level test). Session phases come from `day.session` supplied by the market service; the folder hard-codes only 15:30 as
"session ended" (`copilot.js:242`, `service.js:1200`) and 12:00 as the pre/post split for research (`research.js:151`).
Look-ahead: scoring uses only bars after the plan; but live ensemble scoring uses the close of a bar that may end up
to 5 minutes after the 30-minute mark, and research predictions made mid-session are scored from the day's close, not
the price at the call. Survivorship: plans rejected by `checkPlan` and demo-source plans are excluded from the record
(`service.js:1182-1184`), so the published record is of plans that already passed arithmetic.

## 6. External dependencies

- npm packages imported by the folder: `@anthropic-ai/sdk` (`client.js:10`). Everything else is Node built-ins
  (`crypto`, `node:crypto`, `node:async_hooks`, `path`) and local modules (`../xlsx-reader`, `../pdf-text`,
  `../docs`, `../market/*`). The other four AI companies are called with plain `fetch`.
- Third-party endpoints (all HTTPS): Anthropic through the SDK (`beta.messages.create`, `messages.create`,
  `models.list`); NVIDIA `https://integrate.api.nvidia.com/v1` (`/chat/completions`, `/models`); OpenAI
  `https://api.openai.com/v1` (`/chat/completions`, `/responses`, `/models`); Google
  `https://generativelanguage.googleapis.com/v1beta` (`models/<m>:generateContent`, `models?pageSize=1000`); DeepSeek
  `https://api.deepseek.com` and Moonshot `https://api.moonshot.ai/v1` (`/chat/completions`, `/models`).
- Environment variables: none read here (section 4.4). Keys live encrypted in the settings store.
- Data that leaves the server to those companies: market data and the owner's own figures. The coach sends cash,
  quantities and P&L (`coach.js:168-177`); TradeAI sends positions, funds, P&L history and attached file text
  (`tradeai.js:351-390, 866`); AI Live/Research send the position and available cash for a superadmin
  (`ensemble.js:511, 555`); the page reviews send the board and the owner's record, and the expenses review sends
  ledger totals to NVIDIA. The loan desk sends blanked document text only.

## 7. Observations for later phases

### (a) Dead or unused code
- **verified** `Ensemble.record()` (`ensemble.js:815`) has no caller (`Grep "ensemble.record("` in `server/` finds none).
- **verified** `short()` in `tradeai.js:145` is exported and never called in the file (no `short(` call found).
- **verified** the fallback branches `makeClient({ ...spec, fetchImpl: ai.fetch })` and `ai.brains.wrap(...)` when `ai.engine` is
  absent (`mixture.js:25-26`, `ensemble.js:647, 682`, `brains.js:306`) cannot run in production: `AiService` always builds the
  engine (`service.js:337`). `Brains.wrap` (`brains.js:176`) is used only by those branches.
- **verified** `askDefault(...).all` (`mixture.js:71`) has no reader (`Grep "\.all\b"` over the AI callers finds none).
- **suspected** the `exit-levels`, `picks` and `scanner` features are in `OWN` (`shared.js:41`): the engine never captures them, so
  their shared findings exist only if the caller publishes (outside this scope; not checked).

### (b) Duplicated logic (counts and both locations)

| Plumbing | Copies in this folder (+ outside) | Locations |
|---|---|---|
| Provider and model **choice lists** (`choices()`, hard-coded `["nvidia","anthropic","openai","gemini","deepseek","moonshot"]`) | 4 here: `stockdesk.js:57-67`, `pagedesk.js:61-71`, `retrodesk.js:59-75`, `tradeai.js:668-688`; plus the master list `service.js:556-575` and a single-company variant `loandesk.js:61-70`; **+1 outside** `academy/writer.js:37-49` | 6 here, 7 in all |
| **Free-then-backup / try-each-model loops** | 9 here: `service.js:690-715` (`_withFallback`), `mixture.js:37-60` (`askOne`), `brains.js:302-318` (`refine`), `ensemble.js:673-691`, `stockdesk.js:81-90`, `pagedesk.js:87-96`, `retrodesk.js:93-102`, `loandesk.js:82-91`, `social.js:121-143` and `:154-169` (two loops); **+1 outside** `academy/writer.js` | 9 here, 10 in all. They differ: `_withFallback` stops on `not_asked`; `askOne` does not; the desks stop on `not_asked` and `bad_key`; `social` never stops |
| **Cache or reuse by key** | 6 here: engine 15 min (`engine.js:155-175`), TradeAI 6 h / 3 min (`tradeai.js:839-846`), strategist 60 s (`service.js:1115-1117`), world and news 30 min (`service.js:877, 939`), debrief 10 min (`debrief.js:202`), outlook 5 min (`ensemble.js:395-397`) | each with its own key and expiry |
| **Review, store newest N, rerun when stale** | 3 outside: `page-review.js:36-47`, `stock-research.js:60-69`, `expense-review.js:95-130` (identical `_doc`/`_put` in the first two); in the folder the same shape repeats in `coach.js`, `research.js`, `review.js`, `decision.js`, `debrief.js` (each reads a list, prepends, slices to KEEP, writes) | 8 |
| Feature-prompt registration (`register` vs `tag`) | two mechanisms, `brains.js:62` and `engine.js:37`, plus a third in `agent.js:311-312` that registers two prompts to one id | 2 mechanisms |
| JSON clean-up helpers (`str`, `list`, `r2`, `num`, `istDate`) | at least 12 files each define their own (`debrief.js:25-27`, `review.js:16-17`, `dayreview.js:12-13`, `coach.js:30-33`, `research.js:23-25`, `decision.js:22-23`, `learnai.js:14-15`, `ensemble.js:52-58`, `copilot.js:42-46`, `social.js:86`, `scanai.js:53`, `picksai.js:50`) | 12+ |
| Timeouts | 240 s (`providers.js:228`), 90 s (`service.js:299`), 150 s (desks), 120 s (loan), 45-90 s (mixture callers) | no single table |

### (c) Redundant or overlapping calls
- **verified** `worldBrief` and `news` run two requests each (search, then shaping). Both are reused for 30 minutes, but an
  ensemble run (`ensemble.js:649`) and a research job (`research.js:193`, `refresh: true`) can both start them; the research job
  forces a new world brief on every run.
- **verified** at thinking level `high` one TradeAI question makes up to 3 planning calls, 1 web search and the answer, about 5 model
  calls, and each of them can walk the whole fallback chain (`agent.js:262, 289`; `tradeai.js:870`).
- **suspected** the agent's `outlook` reader calls `gather({ only: ["snapshot","outlook"] })` (`agent.js:58, 148`), which rebuilds the
  whole snapshot even when `stock_<SYMBOL>` is already held; the duplicate is then discarded at `agent.js:151`. The "already read"
  test at `agent.js:286-287` covers the `snapshot` reader only.
- **verified** `mixture.askOne` does not stop on `not_asked` (`mixture.js:54-58`), so each refused paid candidate is counted again
  in the guard's "blocked today" tally, unlike `_withFallback` (`service.js:705`).

### (d) Correctness bugs and risks
- **verified** `ensemble.js:162-164, 242`: `agreement` is the weight share of the heaviest side, not of the lean. With the
  desk's engine neutral (weight 3) and one high-confidence model "up" (1.5), the score is 33, agreement 67 % (for *sideways*) and
  the live call becomes LONG with the headline "LONG - 67% of the weight agrees" (`:252`). A medium-confidence model vote is enough
  for research ("long-bias", threshold 25). The model's own entry, stop and target are ignored when it is the only voter (`:183`),
  so the plan shown is the engine's.
- **verified** `ensemble.js:727-730` rewrites `day.paid` from the copy read at the start of the run. A brain refine or a second run
  that finished meanwhile (`brains.js:319-324`) is overwritten, so the shared daily cap under-counts (race).
- **verified** `decision.js` stores the price at decision time but nothing scores a decision (`decision.js:14-15` promises a
  record); the AI decision has no measured accuracy anywhere in this folder.
- **verified** TradeAI's "paid" counter and cap count every successful non-cached call, including free NVIDIA ones
  (`tradeai.js:873`), and `paidToday >= paidDailyCap` (default 150) switches the model off for the day even when the lead is free.
- **verified** `spend.js` "click" is any non-GET `/api` request from a signed-in user with the CSRF header, except co-pilot
  reasons other than `manual` (`app.js:655-663`). It is not a measure of a human gesture; a page script that POSTs counts, and so
  does a WhatsApp message (`whatsapp.js:272`). Any admin (not only the owner) can spend the owner's paid credit through
  `requireAdmin` routes (`routes.js:58, 65, 70, 76, 87, 92, 104, 111, 145`), each with a per-user rate limit only.
- **verified** inside the `opened` context any AI call is allowed, not just the evidence desk's (`spend.js:168`); the rule checks the
  context, not the feature.
- **verified** `routes.js:99` (`POST debrief/:id/lesson`) has no rate limit and writes to the skills file.
- **verified** `service.js:1255-1257` appends AI lessons to the skills file with no human step, and that file is pasted into the user
  message of seven features. A wrong lesson becomes a standing instruction (it keeps the newest 60 only).
- **verified** `loandesk.js:23` sends pictures to vision models not in the validated model list; `canSee`/`pickChatModels` mean
  the generic NVIDIA path can never send an image (`providers.js:164-165, 373-374`).
- **suspected** `_moveToDefaultModel` (`service.js:356-373`) deletes saved NVIDIA keys when it runs; if an older settings backup
  without `aiDefaultModelV2` is restored, the free NVIDIA key is silently removed.
- **suspected** `coach.js:93, 135` and `review.js:49` keep one global `_busy`; both routes are superadmin and use the site's own
  account (`trading/routes.js:76-79`), so there is no cross-account leak today, but a second owner-level account would receive
  the first one's reading.
- **verified** a cached answer made on a click is served to a later automatic caller before the guard runs (`engine.js:158-162`).
  No credit is spent, but an "automatic" feature can show text that was generated for a different purpose within 15 minutes.

### (e) Performance risks
- **verified** the strategist brief is unbounded JSON, several tens of KB (inferred) and is sent in full every time; the cache seldom
  hits because the brief changes with each tick (`service.js:1122`).
- **verified** `engine.js:211-215` rewrites `ai/engine.json` after every call, and `Journal`, `SharedResearch`, `copilot` rewrite
  whole arrays or objects on every save; with MongoDB this is one document replace each.
- **verified** `chats.js:118-121`: every `put` lists all of the person's chats (a query of up to 300 metadata rows) to enforce the cap.
- **verified** `ChatStore.list` with a search term on the file store reads every chat record (`chats.js:82-90`).
- **verified** `tradeai.js:859-866` serialises up to 48,000 characters of JSON per question and `JSON.stringify`s the whole `data` twice
  (hash and prompt).
- **suspected** the engine cache holds 300 full answers in memory (`engine.js:31`), each up to the schema size.

### (f) Security concerns
- **verified** the API key never leaves `AiService` (`routes.js:34-41`, `service.js:555`), and keys are encrypted at rest
  (`service.js:640`). The logged settings line strips unsafe characters (`routes.js:38`).
- **verified** owner figures (cash, quantities, P&L, expenses ledger totals) are sent to third-party companies (6, "External
  dependencies"); the expenses review starts on a GET (`expense-review.js:118-130`) and goes to NVIDIA without a click.
- **verified** the co-pilot sends a page-supplied free-text `event` into the prompt after stripping non-printable characters and
  cutting to 240 characters (`copilot.js:285`); a prompt-injection path exists but the model has no tool to act on it.
- **verified** attached files are fenced and marked as data (`attach.js:238`), but a hostile file can still sway the answer's text.
- **verified** the model's output is shown as Markdown on the chat page (outside scope); the schema allows any string.

### (g) Every AI control, AI button, model picker and settings screen served from here
- Settings: `PUT ai/settings` (company, key, model, fallback switch, free-auto switch, free backup, fallback company, co-pilot
  limits `minGapSec` 30-900, `dailyCap` 1-500, `refreshMin` 0-60, co-pilot model); `POST ai/setup-free`; `POST ai/test`; `POST ai/models`.
- Guard: `PUT ai/spend` (let the AI run by itself), asks popup (allow once / not now), free switch `aiFreeAuto`.
- Ensemble: `PUT ai/ensemble/settings` (`usePaid`, `paidDailyCap` 0-500 default 40, `deadlineSec` 20-180 default 90).
- TradeAI: `PUT tradeai/settings` (`usePaid`, `paidDailyCap` 0-2000 default 150, mode auto/fast/deep, effort auto/low/medium/high);
  per-question model and thinking level (superadmin only).
- Brains: list, add, refine, revert, enable, reorder, delete (60 brains, 4,000 characters each, 9,000 in one request); skills file edit
  and reset; the AI Engine page (prompts and live board).
- Pickers in the desks: company and model per request (`stockdesk`, `pagedesk`, `retrodesk`); the loan book has none.
- Buttons that start an AI call (see the census 3.23): Build strategy, Score & learn, World brief, News, Ask now, Write debrief, Ask the
  coach, Research N stocks, Review this range, Get AI decision, AI Live, AI Research, TradeAI ask, Digest now, Ask the AI (Live board),
  Research levels, Ask the AI (Indices), Refresh now (Top 10), Ask the AI (scanner), Write with AI (Vinaypedia), Write the course.

### (h) Features of doubtful value to a trader
- **suspected** the ensemble's name and the "agreement %" in its headline imply independent analysts; it is one model next to the
  engine (3.17), and the agreement figure can describe the wrong side (7d).
- **suspected** AI decision (`decision.js`) and the 22 "readers" of TradeAI are rich but unmeasured: only the co-pilot (10-minute
  direction), the strategist (plan outcomes) and the ensemble (30-minute / next-session direction) have any score in this folder.
  Nothing scores TradeAI, the coach, debrief or review text.
- **suspected** the "paid daily cap" counters (three separate ones: ensemble, TradeAI, co-pilot) overlap and confuse; one cost log
  does not exist: **tokens are counted, money never is** (`engine.js:200-203`), so the owner cannot see rupees or dollars spent.
