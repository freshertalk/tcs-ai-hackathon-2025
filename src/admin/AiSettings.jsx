import React, { useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { adminPath } from "./paths";
import Shell from "./Shell";
import { Alert, Loading } from "./ui";
import { publishAiStatus, useAiStatus, loadAiStatus } from "./aiStatus";
import AiSpend from "./AiSpend";
import AiNeed from "./AiNeed";
import { PageBar, PagePart, usePageTab } from "./ux/PageKit";
import "./ai.css";

// 30 Dec 2026: one long column of five cards became four parts
const PARTS = [
  { id: "model", label: "Model" },
  { id: "spend", label: "Credit" },
  { id: "copilot", label: "Desk AI" },
  { id: "about", label: "About" },
];
const PART_IDS = PARTS.map((p) => p.id);
const SETUP_ACTIONS = ["setup", "fbco", "fbmodel", "freeauto"];

/**
 * The default model: the one AI company and model every AI feature uses (Claude Sonnet 5.5 unless
 * another is picked here), its API key, and the fallback switch (the other saved companies, tried in
 * turn when the default model fails).
 *
 * Each company keeps its own key and its own model on the server, so switching back to a company
 * never asks for its key again — only when a test of that key fails. A choice made here is saved
 * at once and pushed to every open page (and other tabs); the server builds every AI request from
 * these settings at the moment it is made. Keys are write-only: never shown again or sent back.
 */
export default function AiSettings() {
  const shared = useAiStatus();
  const [part, setPart] = usePageTab("ai", PART_IDS);
  const [s, setS] = useState(null);
  const [pick, setPick] = useState(""); // the company shown in the form
  const [key, setKey] = useState("");
  const [askKey, setAskKey] = useState(false); // "Replace key" pressed, or the last test failed
  const [msg, setMsg] = useState({ kind: "", text: "" });
  const [busy, setBusy] = useState("");
  const [msgFor, setMsgFor] = useState(""); // which action the message belongs to: the setup card or the default-model card
  const [live, setLive] = useState(null); // the co-pilot's limits, as typed
  const [nvKey, setNvKey] = useState(""); // the NVIDIA key, as typed (the one-time setup)
  const [nvOpen, setNvOpen] = useState(false); // "Replace key" / "Set up again" pressed
  const [liveMsg, setLiveMsg] = useState({ kind: "", text: "" });

  // follow the shared copy: a change made in another tab shows here too
  useEffect(() => {
    if (!shared) return;
    setS(shared);
    setPick((p) => p || shared.provider);
    setLive((l) => l || (shared.live ? { ...shared.live.settings } : null));
  }, [shared]);
  useEffect(() => {
    loadAiStatus(true).catch((e) => setMsg({ kind: "error", text: e.message }));
  }, []);

  const apply = (d) => {
    publishAiStatus(d);
    setS(d);
    if (d.live) setLive({ ...d.live.settings });
  };

  const co = useMemo(() => (s ? s.providers.find((p) => p.id === pick) || s.providers[0] : null), [s, pick]);
  const inUse = Boolean(s && co && s.provider === co.id && s.configured);
  const showKey = co && (!co.configured || askKey || (co.lastTest && co.lastTest.ok === false));

  const run = async (what, fn, okText) => {
    setBusy(what);
    setMsgFor(what);
    setMsg({ kind: "", text: "" });
    try {
      const d = await fn();
      apply(d);
      const text = typeof okText === "function" ? okText(d) : okText;
      setMsg({ kind: d.test && !d.test.ok ? "error" : "ok", text });
      return d;
    } catch (err) {
      setMsg({ kind: "error", text: err.message });
      return null;
    } finally {
      setBusy("");
    }
  };
  const put = (body) => api("/api/admin/ai/settings", { method: "PUT", body });

  // picking a company: if its key is saved, it is used at once; if not, its key is asked for first
  const chooseCompany = (id) => {
    setPick(id);
    setKey("");
    setAskKey(false);
    setMsg({ kind: "", text: "" });
    const c = s.providers.find((p) => p.id === id);
    if (c && c.configured && s.provider !== id)
      run(
        "switch",
        () => put({ provider: id }),
        (d) => `Now using ${d.providerName} · ${d.modelName}. Every page uses it from the next request.`
      );
  };

  // picking a model: saved at once when the company's key is saved
  const chooseModel = (id) => {
    if (!co.configured) {
      run("model", () => put({ provider: co.id, model: id, use: false }), "Model kept. Add the key to start using it.");
      return;
    }
    run(
      "model",
      () => put({ provider: co.id, model: id }),
      (d) => `Now using ${d.providerName} · ${d.modelName}. Every page uses it from the next request.`
    );
  };

  // a new key: saved, then tested; if it works its live model list is read and the company is used
  const saveKey = async (e) => {
    e.preventDefault();
    const k = key.trim();
    if (!k) return;
    const saved = await run("save", () => put({ provider: co.id, apiKey: k, model: co.model }), "Saved. Testing it…");
    if (!saved) return;
    setKey("");
    const t = await run(
      "test",
      () => api("/api/admin/ai/test", { method: "POST", body: { provider: co.id } }),
      (d) => (d.test.ok ? `The key works with ${d.test.model}. Now using ${d.providerName}.` : d.test.message)
    );
    if (t && t.test && t.test.ok) {
      setAskKey(false);
      refreshModels(`The key works with ${t.test.model}. Now using ${t.providerName}.`);
    }
  };

  // the model list as the company gives it to this key; a failure here keeps the suggested list
  const refreshModels = (before = "") =>
    run(
      "models",
      () => api("/api/admin/ai/models", { method: "POST", body: { provider: co.id } }),
      (d) => {
        const c = d.providers.find((p) => p.id === co.id);
        return `${before ? `${before} ` : ""}${c.models.length} model${c.models.length === 1 ? "" : "s"} available to this key.`;
      }
    );

  const test = () =>
    run(
      "test",
      () => api("/api/admin/ai/test", { method: "POST", body: { provider: co.id } }),
      (d) => {
        if (!d.test.ok) setAskKey(true);
        return d.test.ok ? `The key works with ${d.test.model}.` : `${d.test.message} Paste a new key below if it has changed.`;
      }
    );

  const saveLive = async (e) => {
    e.preventDefault();
    setBusy("live");
    setLiveMsg({ kind: "", text: "" });
    try {
      apply(await put({ live: { model: live.model, minGapSec: Number(live.minGapSec), dailyCap: Number(live.dailyCap), refreshMin: Number(live.refreshMin) } }));
      setLiveMsg({ kind: "ok", text: "Saved. Used from the next reading." });
    } catch (err) {
      setLiveMsg({ kind: "error", text: err.message });
    }
    setBusy("");
  };
  const liveSame = s && s.live && live && ["model", "minGapSec", "dailyCap", "refreshMin"].every((k) => String(live[k]) === String(s.live.settings[k]));
  // the one-time setup: one NVIDIA key → the best free models chosen and tested → a paid company named for what they cannot do
  const setup = s && s.setup;
  const paid = s ? s.providers.filter((p) => !p.free) : [];
  const nv = s ? s.providers.find((p) => p.id === "nvidia") : null;
  const fbId = setup ? setup.fallbackProvider : "anthropic";
  const runSetup = async (e) => {
    if (e) e.preventDefault();
    const k = nvKey.trim();
    const d = await run(
      "setup",
      () => api("/api/admin/ai/setup-free", { method: "POST", body: { ...(k ? { apiKey: k } : {}), fallbackProvider: fbId } }),
      (x) => `Done. ${x.setup.primary.name} is the default${x.setup.backup ? `, ${x.setup.backup.name} stands in for it` : ""}, and ${x.setup.fallbackName} is the fallback for what they cannot do.`
    );
    if (d) {
      setNvKey("");
      setNvOpen(false);
      setPick("nvidia");
    }
  };
  const activeModels = s ? s.models : [];
  const note = co ? (co.models.find((m) => m.id === co.model) || {}).note : "";
  const dm = s && s.defaultModel;
  const rec = s && s.recommended;
  const isRec = Boolean(dm && rec && dm.provider === rec.provider && dm.model === rec.model);
  const chain = (s && s.chain) || [];
  // back to the recommended default (Claude Sonnet 5.5); without its key the AI waits for one
  const useRecommended = () => {
    setPick(rec.provider);
    setAskKey(false);
    run(
      "recommended",
      () => put({ provider: rec.provider, model: rec.model }),
      (d) => (d.configured ? `The default model is ${d.modelName} again. Every page uses it from the next request.` : `${rec.name} is the default again. Save the ${d.providerName} key below to switch the AI on.`)
    );
  };

  return (
    <Shell crumb="AI model" wide>
      <div className="ais">
        <header className="ais-head">
          <div>
            <h1 className="adm-h1">AI model</h1>
            <p className="ais-lead">One default model answers every AI feature. Free NVIDIA models go first; a paid one only where they cannot. It can never place an order.</p>
          </div>
          {s && (
            <p className={`ais-pill ${s.configured ? "is-on" : ""}`} role="status" aria-live="polite">
              <i aria-hidden="true" />
              {s.configured ? (
                <>
                  <b>{s.providerName}</b> · {s.modelName}
                </>
              ) : (
                "Off — no key for the default model"
              )}
            </p>
          )}
        </header>

        {!s && !msg.text && <Loading />}
        {!s && msg.text && <Alert>{msg.text}</Alert>}
        {s && co && (
          <>
            <PageBar tabs={PARTS} tab={part} onTab={setPart} tabsLabel="The parts of this page" clock={false} />
            <PagePart id="model" tab={part}>
              <div className="ais-grid">
                <section className="ais-card ais-setup" aria-labelledby="ais-setup">
                  <h2 id="ais-setup">Free models first · paid only for the rest</h2>
                  {setup && setup.done && !nvOpen ? (
                    <>
                      <ol className="ais-route" aria-label="The order every AI request follows">
                        <li className="is-free">
                          <b>{setup.primary.name}</b>
                          <small>NVIDIA · free · answers first</small>
                        </li>
                        {setup.backup && (
                          <li className="is-free">
                            <b>{setup.backup.name}</b>
                            <small>NVIDIA · free · if the first cannot</small>
                          </li>
                        )}
                        <li className={`is-paid ${setup.fallbackReady ? "" : "is-missing"}`}>
                          <b>{setup.fallbackModelName}</b>
                          <small>
                            {setup.fallbackName} · paid · web search, and when both free models fail{setup.fallbackReady ? "" : " — key not saved yet"}
                          </small>
                        </li>
                      </ol>
                      <p className="ais-note">
                        Every request goes down this list by itself — a rate limit, a timeout, an outage or an answer that breaks the rules moves it to the next model, and a model that has just been rate-limited steps back for a few minutes. Paid tokens are used only at the last step.
                      </p>
                      <div className="ais-row2">
                        <label className="ais-field">
                          <span>Paid company for the fallback</span>
                          <select
                            id="ai-fallback-co"
                            value={fbId}
                            onChange={(e) =>
                              run(
                                "fbco",
                                () => put({ fallbackProvider: e.target.value }),
                                (d) => `${d.setup.fallbackName} is the paid fallback now.`
                              )
                            }
                            disabled={Boolean(busy)}
                          >
                            {paid.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {p.configured ? " — key saved" : " — no key yet"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="ais-field">
                          <span>Second free model</span>
                          <select id="ai-free-backup" value={setup.backup ? setup.backup.model : ""} onChange={(e) => run("fbmodel", () => put({ freeBackup: e.target.value }), "Saved. It answers when the first free model cannot.")} disabled={Boolean(busy) || !nv}>
                            <option value="">None</option>
                            {(nv ? nv.models : [])
                              .filter((m) => m.id !== setup.primary.model)
                              .map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                          </select>
                        </label>
                      </div>
                      {!setup.fallbackReady && (
                        <p className="ais-note is-warn">
                          The paid fallback has no key yet, so a failed free request has nowhere to go and web searches cannot run.{" "}
                          <button type="button" className="ais-link" onClick={() => chooseCompany(fbId)}>
                            Add the {setup.fallbackName} key
                          </button>
                        </p>
                      )}
                      <label className="ais-check">
                        <input
                          type="checkbox"
                          checked={setup.freeAuto}
                          disabled={Boolean(busy)}
                          onChange={(e) => run("freeauto", () => put({ freeAuto: e.target.checked }), e.target.checked ? "The free models may now work on their own (morning research, digests, reviews). No credit is used; paid models still need a click." : "The free models now need a click too.")}
                        />
                        <span>
                          <b>Let the free models work on their own</b> — automatic reviews and digests run without asking, because they cost no credit. A paid model is still used only when you press a button.
                        </span>
                      </label>
                      <span className="ais-btns">
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => runSetup()}>
                          {busy === "setup" ? "Choosing…" : "Choose the best again"}
                        </button>
                        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => setNvOpen(true)}>
                          Replace the NVIDIA key
                        </button>
                      </span>
                    </>
                  ) : (
                    <form className="ais-keyform" onSubmit={runSetup}>
                      <p className="ais-note ais-span">
                        One time only. Paste one NVIDIA key (free: build.nvidia.com → Get API Key). DrishtiAI reads the models your key can use, tests the strongest, and makes the best one the default with a second as its stand-in. A paid company you pick below answers only what the free models
                        cannot do.
                      </p>
                      <label className="ais-field">
                        <span>{nv && nv.configured ? "New NVIDIA API key (optional)" : "NVIDIA API key"}</span>
                        <input id="nv-key" type="password" value={nvKey} onChange={(e) => setNvKey(e.target.value)} placeholder="nvapi-…" spellCheck="false" autoComplete="off" />
                      </label>
                      <label className="ais-field">
                        <span>Paid fallback company</span>
                        <select
                          id="nv-fallback"
                          value={fbId}
                          onChange={(e) =>
                            run(
                              "fbco",
                              () => put({ fallbackProvider: e.target.value }),
                              (d) => `${d.setup.fallbackName} is the paid fallback.`
                            )
                          }
                          disabled={Boolean(busy)}
                        >
                          {paid.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                              {p.configured ? " — key saved" : " — no key yet"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button className="adm-btn adm-btn--solid" disabled={Boolean(busy) || (!nvKey.trim() && !(nv && nv.configured))}>
                        {busy === "setup" ? "Testing the free models…" : "Set up the free models"}
                      </button>
                      {setup && setup.done && (
                        <button type="button" className="adm-btn adm-btn--ghost" onClick={() => setNvOpen(false)} disabled={Boolean(busy)}>
                          Cancel
                        </button>
                      )}
                      <p className="ais-note ais-span">
                        Encrypted on the server, never shown again. Only the paid fallback needs its own key (add it under Default model below).{" "}
                        <a href="https://build.nvidia.com/settings/api-keys" target="_blank" rel="noopener noreferrer">
                          Get a free key at build.nvidia.com ↗
                        </a>
                      </p>
                    </form>
                  )}
                  {SETUP_ACTIONS.includes(msgFor) && <Alert kind={msg.kind === "ok" ? "ok" : "error"}>{msg.text}</Alert>}
                </section>

                <section className="ais-card ais-main" aria-labelledby="ais-conn">
                  <h2 id="ais-conn">Default model</h2>
                  {dm && (
                    <div className={`ais-default ${dm.ready ? "is-on" : ""}`}>
                      <span className="ais-default-name">
                        <i aria-hidden="true" />
                        <span>
                          <b>{dm.name}</b> · {dm.company}
                          {dm.free ? <em className="ais-free">free</em> : null}
                          <small>{dm.ready ? "used by every AI feature" : `no ${dm.company} key saved yet — the AI is off${chain.length ? `; ${chain[0].name} stands in` : ""}`}</small>
                        </span>
                      </span>
                      {isRec ? (
                        <em className="ais-rec">Recommended default</em>
                      ) : (
                        rec && (
                          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={useRecommended}>
                            {busy === "recommended" ? "Switching…" : `Back to ${rec.name}`}
                          </button>
                        )
                      )}
                    </div>
                  )}
                  <div className="ais-row2">
                    <label className="ais-field">
                      <span>AI company</span>
                      <select id="ai-company" value={co.id} onChange={(e) => chooseCompany(e.target.value)} disabled={Boolean(busy)}>
                        {s.providers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                            {p.name.includes(p.family) ? "" : ` (${p.family})`}
                            {p.configured ? " — key saved" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ais-field">
                      <span>
                        Model
                        <button type="button" className="ais-link" onClick={() => refreshModels()} disabled={Boolean(busy) || !co.configured} data-tip="Read the models this key can use from the company now (no tokens are spent).">
                          {busy === "models" ? "Reading…" : "↻ Refresh models"}
                        </button>
                      </span>
                      <select id="ai-model" value={co.model} onChange={(e) => chooseModel(e.target.value)} disabled={Boolean(busy)}>
                        {co.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                            {rec && co.id === rec.provider && m.id === rec.model ? " (recommended)" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="ais-note">
                    {note || (co.listedAt ? `From ${co.name}'s own list, read ${new Date(co.listedAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}.` : `${co.models.length} suggested — save the key to read ${co.name}'s current list.`)}
                  </p>

                  <div className="ais-chips" role="list" aria-label="Companies with a saved key">
                    {s.providers.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        role="listitem"
                        className={`ais-chip ${p.id === co.id ? "is-picked" : ""} ${p.configured ? "has-key" : ""} ${s.provider === p.id && s.configured ? "is-used" : ""}`}
                        onClick={() => chooseCompany(p.id)}
                        disabled={Boolean(busy)}
                        data-tip={p.configured ? `${p.name}: key saved${p.lastTest ? (p.lastTest.ok ? ", last test worked" : ", last test failed") : ""}.` : `${p.name}: no key saved yet.`}
                      >
                        <i aria-hidden="true" />
                        {p.name}
                        {p.free && <small>free</small>}
                        {s.provider === p.id && s.configured && <small>default</small>}
                      </button>
                    ))}
                  </div>

                  <div className="ais-key">
                    {/* 28 Dec 2026: also while the key's form is open. A failed test (often only a busy company) used to hide Use, Test and Remove */}
                    {co.configured && (
                      <div className="ais-keyline">
                        <span>
                          Key saved <code>{co.keyHint}</code>
                          {co.lastTest && (
                            <small className={co.lastTest.ok ? "is-ok" : "is-bad"}>
                              {co.lastTest.ok ? " · worked" : " · failed"} {new Date(co.lastTest.at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" })}
                            </small>
                          )}
                        </span>
                        <span className="ais-btns">
                          {!inUse && (
                            <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy)} onClick={() => chooseCompany(co.id)}>
                              Use {co.name}
                            </button>
                          )}
                          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={test}>
                            {busy === "test" ? "Testing…" : "Test"}
                          </button>
                          {!showKey && (
                            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={Boolean(busy)} onClick={() => setAskKey(true)}>
                              Replace
                            </button>
                          )}
                          <button
                            type="button"
                            className="adm-btn adm-btn--danger adm-btn--sm"
                            disabled={Boolean(busy)}
                            onClick={() => run("clear", () => put({ provider: co.id, clear: true, use: false }), `${co.name}'s key was removed.${s.provider === co.id ? " The AI is off until a key is added or another default model is picked." : ""}`)}
                          >
                            Remove
                          </button>
                        </span>
                      </div>
                    )}
                    {showKey && (
                      <form className="ais-keyform" onSubmit={saveKey}>
                        <label className="ais-field">
                          <span>{co.configured ? `New ${co.name} API key` : `${co.name} API key`}</span>
                          <input id="ai-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={co.keyExample} spellCheck="false" autoComplete="off" />
                        </label>
                        <button className="adm-btn adm-btn--solid" disabled={Boolean(busy) || !key.trim()}>
                          {busy === "save" ? "Saving…" : busy === "test" ? "Testing…" : "Save & use"}
                        </button>
                        {co.configured && askKey && !(co.lastTest && co.lastTest.ok === false) && (
                          <button type="button" className="adm-btn adm-btn--ghost" onClick={() => setAskKey(false)} disabled={Boolean(busy)}>
                            Cancel
                          </button>
                        )}
                        <p className="ais-note ais-span">
                          Encrypted on the server and never shown again or sent to a browser. Type it only here — never into a chat or an email.{" "}
                          <a href={co.consoleUrl} target="_blank" rel="noopener noreferrer">
                            Get a key at {co.console} ↗
                          </a>
                        </p>
                      </form>
                    )}
                  </div>
                  <label className="ais-check">
                    <input
                      type="checkbox"
                      checked={s.fallback !== false}
                      disabled={Boolean(busy)}
                      onChange={(e) => run("fallback", () => put({ fallback: e.target.checked }), e.target.checked ? "Fallback on: when the default model fails, the other saved companies are tried in turn." : "Fallback off: only the default model is asked.")}
                    />
                    <span>
                      <b>Fallback</b> — when the default model fails, try the other companies whose keys are saved, one at a time
                    </span>
                  </label>
                  <p className="ais-note">{chain.length ? `Order now: ${chain.map((c) => `${c.name} (${c.company})`).join(" → ")}.` : "No key is saved yet, so there is no model to ask: the desk's own arithmetic answers."}</p>
                  {!SETUP_ACTIONS.includes(msgFor) && <Alert kind={msg.kind === "ok" ? "ok" : "error"}>{msg.text}</Alert>}
                </section>

                <details className="ais-card ais-more">
                  <summary>Getting {co.name === "Moonshot AI" ? "a Moonshot (Kimi)" : /^[AEIO]/.test(co.name) ? `an ${co.name}` : `a ${co.name}`} key</summary>
                  <ol className="adm-steps">
                    {co.steps.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ol>
                  <p className="ais-note">
                    <a href={co.consoleUrl} target="_blank" rel="noopener noreferrer">
                      Open {co.console} ↗
                    </a>{" "}
                    Every company bills per token; set a monthly spend limit in its console.
                  </p>
                </details>
              </div>
            </PagePart>
            <PagePart id="spend" tab={part}>
              <div className="ais-pair">
                <AiSpend />
                <AiNeed />
              </div>
            </PagePart>
            <PagePart id="copilot" tab={part}>
              <div className="ais-pair">
                <section className="ais-card" aria-labelledby="ais-search">
                  <h2 id="ais-search">Web search</h2>
                  <p className="ais-note">
                    {s.searchBy ? (
                      <>
                        The world brief and the news check search the web with <b>{s.searchByName}</b>
                        {s.searchBy !== s.provider && s.configured ? `, because ${s.providerName} has none in its API — this is the paid fallback at work` : ""}.
                      </>
                    ) : s.configured ? (
                      <>
                        {s.providerName} has no web search in its API. Save an Anthropic, OpenAI or Gemini key too and the world brief and news check will use it; the strategist stays on {s.providerName}.
                      </>
                    ) : (
                      "Anthropic, OpenAI and Gemini can search the web; DeepSeek and Kimi cannot."
                    )}
                  </p>
                </section>

                {s.live && live && (
                  <form className="ais-card ais-live" onSubmit={saveLive} aria-labelledby="ais-live">
                    <h2 id="ais-live">Desk AI</h2>
                    <p className="ais-note">The AI button on the Desk, ON or OFF for each stock there. It asks your default model. These limits hold for it.</p>
                    <label className="ais-field">
                      <span>Model for single readings by other pages</span>
                      <select id="cp-model" value={activeModels.some((m) => m.id === live.model) ? live.model : ""} onChange={(e) => setLive({ ...live, model: e.target.value })}>
                        <option value="">Same as the default model</option>
                        {activeModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="ais-row3">
                      <label className="ais-field" data-tip="30 to 900 seconds. One stock is never read more often than this.">
                        <span>Gap (s)</span>
                        <input id="cp-gap" type="number" min="30" max="900" step="1" value={live.minGapSec} onChange={(e) => setLive({ ...live, minGapSec: e.target.value })} />
                      </label>
                      <label className="ais-field" data-tip="1 to 500 readings a day across all stocks; then it stops until tomorrow.">
                        <span>Per day</span>
                        <input id="cp-cap" type="number" min="1" max="500" step="1" value={live.dailyCap} onChange={(e) => setLive({ ...live, dailyCap: e.target.value })} />
                      </label>
                      <label className="ais-field" data-tip="0 to 60 quiet minutes before it looks again; 0 reads only when something happens.">
                        <span>Quiet (min)</span>
                        <input id="cp-refresh" type="number" min="0" max="60" step="1" value={live.refreshMin} onChange={(e) => setLive({ ...live, refreshMin: e.target.value })} />
                      </label>
                    </div>
                    <p className="ais-note">
                      Today {s.live.usage.used}/{s.live.usage.cap} readings · {(s.live.usage.inputTokens + s.live.usage.outputTokens).toLocaleString("en-IN")} tokens
                      {s.live.record.allTime.scored > 0 ? ` · record ${s.live.record.allTime.right} right, ${s.live.record.allTime.wrong} wrong, ${s.live.record.allTime.flat} flat` : ""}
                    </p>
                    <Alert kind={liveMsg.kind === "ok" ? "ok" : "error"}>{liveMsg.text}</Alert>
                    <button className="adm-btn adm-btn--solid adm-btn--sm" disabled={Boolean(busy) || liveSame}>
                      {busy === "live" ? "Saving…" : "Save limits"}
                    </button>
                  </form>
                )}
              </div>
            </PagePart>
            <PagePart id="about" tab={part}>
              <section className="ais-card ais-more">
                <h2>What it does, and what it does not</h2>
                <ul className="adm-list">
                  <li>
                    <b>Mostly on request.</b> A call is made when you press a button on the <a href={adminPath("/stock-report")}>trading desk</a> (Build strategy, Score &amp; learn, Check the news, Ask now, Write the debrief) or ask TradeAI. Two things ask by themselves, each inside its own limits:
                    Desk AI (only for the stock you have open, while its button is ON) and the <a href={adminPath("/social")}>Social Media</a> digest (new market-related posts and headlines, within its batches an hour).
                  </li>
                  <li>
                    <b>What is sent to the AI company.</b> Market data for the one stock, the rule engine’s reading and your trading-skills file. The news check sends the symbol, the company’s name and today’s change. Never your name or email. The strategist, news check, co-pilot and research send
                    no account data; the AI Live / AI Research analysts add your position in that stock (its side, gain in % and share of capital), and the position coach, journal review and day review read your positions or trades in percentages and R, never quantities or rupees — each only when you press its button (the day review also runs at the 3:45 PM report
                    if switched on).
                  </li>
                  <li>
                    <b>Every plan is checked</b> by arithmetic — stop side, circuit limits, risk size, reward at least equal to risk — whichever company wrote it. Plans are later scored against real prices; only those results become lessons.
                  </li>
                  <li>
                    <b>It cannot trade, and it cannot promise.</b> There is no order code in it. No model wins every trade; treat its output as a second opinion.
                  </li>
                </ul>
              </section>
            </PagePart>
          </>
        )}
      </div>
    </Shell>
  );
}
