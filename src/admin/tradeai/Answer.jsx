// One turn of the chat: your question, the answer, and the line while it is being written.

import React, { useEffect, useState } from "react";
import { snack } from "../ux/snack";
import Markdown, { inline } from "./markdown";
import BrainAnswer from "./Brain";
import { canSpeak, hush, speak } from "./speak";
import { IcArrow, IcCheck, IcCopy, IcEdit, IcFile, IcRetry, IcSpeak, IcStop } from "./icons";

// no typing-out when the device asks for less motion, or when Customize → "Pages and cards ease into place" is off (phase 4, F18)
export const reduced = () =>
  typeof window !== "undefined" &&
  ((window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) || Boolean(document.querySelector('.adm[data-motion="off"]')));
const KIND = { corrective: "Fix now", proactive: "Prepare", watch: "Watch" };
const signClass = (v) => (/^\s*[+▲]/.test(v) ? "is-up" : /^\s*[−▼]|^\s*-\s?[₹\d]/.test(v) ? "is-down" : "");
const ROUTE_ETA = { instant: "from the desk's data — no AI model", fast: "a brief answer · usually 3–12 s", advice: "the full data · usually 6–25 s", deep: "longer thinking · usually 20–60 s" };

function CopyBtn({ text, label = "Copy" }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      snack("Copied to the clipboard.", { tone: "ok", key: "copied", ms: 2500 });
    } catch (_) {
      const t = document.createElement("textarea");
      t.value = text;
      document.body.appendChild(t);
      t.select();
      try {
        document.execCommand("copy");
      } catch (__) {
        /* nothing more to try */
      }
      t.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button type="button" className="tai-icon" onClick={copy} aria-label={done ? "Copied" : label} data-tip={done ? "Copied" : label}>
      {done ? <IcCheck /> : <IcCopy />}
    </button>
  );
}

/** Reads one answer aloud, on your press. */
function SpeakBtn({ text }) {
  const [on, setOn] = useState(false);
  if (!canSpeak()) return null;
  return (
    <button
      type="button"
      className="tai-icon"
      onClick={() => {
        if (on) hush();
        else speak(text, () => setOn(false));
        setOn(!on);
      }}
      aria-label={on ? "Stop reading" : "Read aloud"}
      data-tip={on ? "Stop reading" : "Read aloud"}
    >
      {on ? <IcStop /> : <IcSpeak />}
    </button>
  );
}

function useReveal(text, on, atOnce = false) {
  const [n, setN] = useState(on && !atOnce ? 0 : String(text || "").length);
  useEffect(() => {
    const len = String(text || "").length;
    // an answer from the desk's own data is shown whole, at once (6 Dec 2026): typing it out made an instant answer wait
    if (!on || atOnce || reduced()) {
      setN(len);
      return undefined;
    }
    // by the clock, on a timer (animation frames stop in a hidden tab): a model's answer is written out in well under a
    // second, however busy the page is (it was up to 1.8 s)
    const t0 = Date.now();
    const ms = Math.min(700, 220 + len * 0.5);
    const id = setInterval(() => {
      const i = Math.min(len, Math.ceil((len * (Date.now() - t0)) / ms));
      setN(i);
      if (i >= len) clearInterval(id);
    }, 30);
    return () => clearInterval(id);
  }, [text, on, atOnce]);
  return n;
}

function Process({ meta }) {
  const used = meta.used || [];
  const n = (meta.by || []).length;
  const sec = Number.isFinite(meta.ms) ? Math.round(meta.ms / 100) / 10 : null;
  const u = meta.usage || {};
  const tokens = u.input || u.output ? ` · ${(u.input || 0).toLocaleString("en-IN")} in / ${(u.output || 0).toLocaleString("en-IN")} out tokens` : "";
  const agentSteps = (meta.agent && meta.agent.steps) || [];
  const agentRead = agentSteps.reduce((a, x) => a + x.calls.filter((c) => c.ok).length, 0);
  // where the time went (6 Dec 2026): reading the desk's data (all at once), and the model
  const tm = meta.timing;
  const s1 = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)}s`;
  const where = tm && Number.isFinite(tm.readMs) ? ` · read in ${s1(tm.readMs)}${tm.modelMs ? `, model ${s1(tm.modelMs)}` : ""}` : "";
  const label =
    meta.tier === "instant"
      ? `⚡ Instant — from the desk’s data (${used.length ? used.join(", ") : "the desk"}), no AI model${sec !== null ? ` · ${sec}s` : ""}`
      : meta.reused
        ? `♻ Reused — the same question on ${meta.sameData ? "the same data" : "nearly the same data (within 3 minutes)"}, answered ${meta.reusedAt ? new Date(meta.reusedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) : "earlier"} — no new AI call (Retry asks again)`
        : meta.engineOnly
        ? "Answered with the desk’s own arithmetic (no AI model answered)"
        : `Read ${used.length ? used.join(", ") : "the desk"} · ${n > 1 ? `${n} models${meta.mergedBy ? ` · merged by ${meta.mergedBy}` : ""}` : `answered by ${(meta.by || [])[0] || "a model"}${meta.tier === "deep" ? " · thinking longer" : ""}`}${meta.answeredBy ? ` · ${meta.answeredBy}` : meta.fallback ? " · after a fallback" : ""}${meta.effort ? ` · thinking: ${meta.effort}` : ""}${agentSteps.length ? ` · agent: ${agentSteps.length} step${agentSteps.length === 1 ? "" : "s"}${agentRead ? `, read ${agentRead} more` : ""}` : ""}${where}${tokens}`;
  // one short line; where it was read, the models and the tokens are inside it, one press away (1 Jan 2027)
  const took = sec !== null ? sec : Number.isFinite(meta.sec) ? meta.sec : null;
  const short =
    (meta.tier === "instant" ? "From the desk’s data" : meta.engineOnly ? "No AI model answered; the desk’s arithmetic" : meta.reused ? "Same question, answered a moment ago" : n > 1 ? `${n} AI models` : (meta.by || [])[0] || "AI model") +
    (took !== null && !meta.reused ? ` · ${took < 0.1 ? "at once" : `${took}s`}` : "") +
    (meta.unsaved ? " · not saved in your chats: the database did not answer" : "");
  return (
    <details className="tai-proc">
      <summary>
        <span className="tai-proc__t">{short}</span>
      </summary>
      <div className="tai-proc__body">
        <p>{label}</p>
        {meta.steps && meta.steps.length > 0 && (
          <ol>
            {meta.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        )}
        {agentSteps.length > 0 && (
          <ul className="tai-proc__agent">
            {agentSteps.map((x) => (
              <li key={x.n}>
                <b>Agent step {x.n}:</b> {x.thought || "checked what was still missing."}
                {x.calls.length > 0 && <small> Read: {x.calls.map((c) => `${c.tool}${c.symbol ? ` ${c.symbol}` : ""}${c.ok ? "" : " (nothing there)"}`).join(", ")}.</small>}
              </li>
            ))}
          </ul>
        )}
        {meta.models && meta.models.length > 0 && (
          <ul className="tai-proc__models">
            {meta.models.map((m, i) => (
              <li key={i} className={m.ok ? "is-ok" : "is-bad"}>
                {m.ok ? "✓" : "✕"} {m.name} <small>{(m.ms / 1000).toFixed(1)}s{m.error ? ` · ${m.error}` : ""}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

/* ------------------------------------------------------------------- the desk card (5 Dec 2026) */
export const inr2 = (x) => (typeof x === "number" && Number.isFinite(x) ? `₹${x.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—");
const dirIcon = (d) => (d === "up" ? "▲" : d === "down" ? "▼" : "◆");

/**
 * The engines' verdict on one stock, drawn: the calls by horizon with the bench's word, the next 5 and 15 minutes, the day's
 * range lines and the level ladder with each level's measured hold rate. The same engines the Desk shows; no model.
 */
function DeskCard({ desk, onAsk, busy }) {
  if (!desk || !desk.symbol) return null;
  const lean = desk.lean === "up" || desk.lean === "down" ? desk.lean : "flat";
  const r = desk.range;
  const span = r && [r.low90, r.low68, r.high68, r.high90].every((x) => typeof x === "number") ? r.high90 - r.low90 : 0;
  const at = (x) => (span > 0 ? Math.max(0, Math.min(100, ((x - r.low90) / span) * 100)) : 50);
  return (
    <section className={`tai-desk is-${lean}`} aria-label={`Desk card for ${desk.symbol}`}>
      <header className="tai-desk__head">
        <span className="tai-desk__sym">
          <b>{desk.symbol}</b> {inr2(desk.price)}
          {typeof desk.changePct === "number" && <em className={desk.changePct > 0 ? "is-up" : desk.changePct < 0 ? "is-down" : ""}>{`${desk.changePct > 0 ? "+" : ""}${desk.changePct.toFixed(2)}%`}</em>}
        </span>
        <span className={`tai-desk__lean is-${lean}`}>
          {lean === "up" ? "▲ Engines lean up" : lean === "down" ? "▼ Engines lean down" : desk.lean === "mixed" ? "◆ Engines mixed" : "◆ No clear lean"}
          {desk.agree && desk.agree.of ? <small> · {Math.max(desk.agree.up, desk.agree.down)} of {desk.agree.of}</small> : null}
        </span>
      </header>
      {desk.horizons && desk.horizons.length > 0 && (
        <ul className="tai-desk__hz" aria-label="Calls by horizon">
          {desk.horizons.map((h) => (
            <li key={h.id} className={`is-${h.direction || "flat"}`}>
              <small>{h.name}</small>
              <b>
                {dirIcon(h.direction)} {h.direction || "no lean"}
                {typeof h.probability === "number" ? ` ${Math.round(h.probability * 100)}%` : ""}
              </b>
              <span>{typeof h.low68 === "number" ? `${inr2(h.low68)} – ${inr2(h.high68)}` : "—"}</span>
              {typeof h.stop === "number" && <span className="tai-desk__plan">stop {inr2(h.stop)}{h.targets && h.targets[0] ? ` · target ${inr2(h.targets[0])}` : ""}</span>}
              <i className={h.proven ? "is-proven" : ""}>{h.proven ? "✓ proven" : "not proven"}</i>
            </li>
          ))}
        </ul>
      )}
      {desk.next && desk.next.length > 0 && (
        <div className="tai-desk__next" aria-label="The next minutes">
          {desk.next.map((n) => (
            <span key={n.minutes}>
              <small>{n.minutes} min</small>
              <b className={n.pUp > 0.5 ? "is-up" : n.pUp < 0.5 ? "is-down" : ""}>{inr2(n.price)}</b>
              <em>{typeof n.pUp === "number" ? `${Math.round(n.pUp * 100)}% rise` : ""}</em>
            </span>
          ))}
        </div>
      )}
      {span > 0 && typeof desk.price === "number" && (
        <div className="tai-desk__range" aria-label={`Day range lines: ${inr2(r.low90)} to ${inr2(r.high90)}`}>
          <div className="tai-desk__bar">
            <span className="tai-desk__band" style={{ left: `${at(r.low68)}%`, right: `${100 - at(r.high68)}%` }} />
            <span className="tai-desk__now" style={{ left: `${at(desk.price)}%` }} aria-hidden="true" />
          </div>
          <div className="tai-desk__ticks">
            <span>{inr2(r.low90)}</span>
            <span>{inr2(r.low68)}</span>
            <span>{inr2(r.high68)}</span>
            <span>{inr2(r.high90)}</span>
          </div>
        </div>
      )}
      {desk.ladder && desk.ladder.length > 0 && (
        <ol className="tai-desk__ladder" aria-label="Levels">
          {desk.ladder.map((l, i) => {
            const before = i > 0 && desk.ladder[i - 1].side === "resistance" && l.side === "support";
            return (
              <React.Fragment key={`${l.price}-${i}`}>
                {(before || (i === 0 && l.side === "support")) && (
                  <li className="tai-desk__price">
                    <span>Price now</span>
                    <b>{inr2(desk.price)}</b>
                  </li>
                )}
                <li className={`is-${l.side}`}>
                  <span className="tai-desk__lbl">{l.label}</span>
                  <b>{inr2(l.price)}</b>
                  <span className="tai-desk__hold" title={typeof l.holdPct === "number" ? `The price stopped here on ${Math.round(l.holdPct)}% of ${l.tests} tests${typeof l.mirrorPct === "number" ? `; at any price as far away, ${Math.round(l.mirrorPct)}%` : ""}. It says where a move may pause, not that a trade pays.` : "Not proven better than any other price"}>
                    {typeof l.holdPct === "number" ? (
                      <>
                        <i style={{ width: `${Math.max(2, Math.min(100, l.holdPct) / 2)}px` }} />
                        <small>
                          {Math.round(l.holdPct)}% held{typeof l.mirrorPct === "number" ? ` · ${Math.round(l.mirrorPct)}% by chance` : ""}
                        </small>
                      </>
                    ) : (
                      <small>not proven</small>
                    )}
                  </span>
                </li>
                {i === desk.ladder.length - 1 && l.side === "resistance" && (
                  <li className="tai-desk__price">
                    <span>Price now</span>
                    <b>{inr2(desk.price)}</b>
                  </li>
                )}
              </React.Fragment>
            );
          })}
        </ol>
      )}
      <footer className="tai-desk__foot">
        <span>Call card · consensus · level map — no AI model</span>
        {onAsk && (
          <button type="button" onClick={() => onAsk(`Why does the desk lean ${desk.lean === "up" || desk.lean === "down" ? desk.lean : "nowhere"} on ${desk.symbol}?`)} disabled={busy}>
            Ask the AI why
          </button>
        )}
      </footer>
    </section>
  );
}

export function Answer({ m, fresh, last, onAsk, onRetry, busy, onFill = null, onSettled = () => {} }) {
  const r = m.reply || { answer: m.text, datapoints: [], actions: [], forecast: null, followups: [], related: [], meta: {} };
  const meta = r.meta || {};
  const text = String(r.answer || "");
  const n = useReveal(text, fresh, Boolean(m.reply && m.reply.meta && m.reply.meta.tier === "instant"));
  const done = n >= text.length;
  const related = r.related && r.related.length ? r.related : r.followups || [];
  const groups = ["corrective", "proactive", "watch"].map((k) => [k, (r.actions || []).filter((a) => a.kind === k)]).filter(([, l]) => l.length);
  const conf = { low: 1, medium: 2, high: 3 }[r.confidence] || 1;
  const bar = (
    <div className="tai-bar">
      <CopyBtn text={text} />
      <SpeakBtn text={text} />
      {last && (
        <button type="button" className="tai-icon" onClick={onRetry} disabled={busy} aria-label="Retry" data-tip="Ask again">
          <IcRetry />
        </button>
      )}
      {!r.brain && (meta.track || (last && !meta.engineOnly)) && <span className="tai-bar__note">{meta.track || "A second opinion, not advice"}</span>}
    </div>
  );
  if (r.brain)
    return (
      <article className={`tai-msg tai-msg--ai ${fresh ? "is-fresh" : ""}`}>
        <p className={`tai-from ${r.brain.tier === "ai" ? "is-ai" : ""}`}>{r.brain.tier === "ai" ? "With AI" : "From DrishtiAI data"}</p>
        <BrainAnswer reply={r} last={last} busy={busy} onAsk={onAsk} onSettled={onSettled} />
        {bar}
      </article>
    );
  return (
    <article className={`tai-msg tai-msg--ai ${fresh ? "is-fresh" : ""}`}>
      <div className="tai-ans">
        <Process meta={meta} />
        <Markdown text={done ? text : text.slice(0, n)} className={done ? "" : "is-typing"} />
        {done && (
          <div className="tai-extra">
            {r.desk && <DeskCard desk={r.desk} onAsk={last ? onAsk : null} busy={busy} />}
            {r.datapoints && r.datapoints.length > 0 && (
              <section className="tai-dp" aria-label="Key numbers">
                {r.datapoints.map((d, i) => (
                  <div key={i} style={{ animationDelay: `${i * 40}ms` }}>
                    <span>{d.label}</span>
                    <b className={signClass(d.value)}>{d.value}</b>
                  </div>
                ))}
              </section>
            )}
            {r.forecast && r.forecast.lean && r.forecast.lean !== "n/a" && (
              <section className={`tai-fc is-${r.forecast.lean}`} aria-label="Forecast">
                <span className="tai-fc__arrow" aria-hidden="true">
                  {r.forecast.lean === "up" ? "▲" : r.forecast.lean === "down" ? "▼" : "◆"}
                </span>
                <div>
                  <b>
                    Leans {r.forecast.lean}
                    {r.forecast.horizon ? <small> · {r.forecast.horizon}</small> : null}
                  </b>
                  {r.forecast.scenarios && r.forecast.scenarios.length > 0 && (
                    <ul>
                      {r.forecast.scenarios.map((s, i) => (
                        <li key={i}>{inline(s, `fc${i}`)}</li>
                      ))}
                    </ul>
                  )}
                  <span className="tai-conf" aria-label={`Confidence ${r.confidence || "low"}`}>
                    Confidence
                    {[1, 2, 3].map((x) => (
                      <i key={x} className={x <= conf ? "is-on" : ""} />
                    ))}
                    <small>{r.confidence || "low"} — how well the evidence agrees, not a promise</small>
                  </span>
                </div>
              </section>
            )}
            {groups.length > 0 && (
              <section className="tai-acts" aria-label="Actions">
                {groups.map(([k, list]) => (
                  <div key={k} className={`tai-acts__g is-${k}`}>
                    <span className="tai-acts__k">{KIND[k]}</span>
                    <ul>
                      {list.map((a, i) => (
                        <li key={i}>{inline(a.text, `a${k}${i}`)}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )}
            {bar}
            {last && onFill && meta.actionable && (
              // 11 Dec 2026: nothing is prepared by these: each writes the first words of an instruction in the box, for you to finish
              <div className="tai-act" role="group" aria-label="Act on it">
                <span>Act on it:</span>
                {[
                  ["Buy", `Buy ${(meta.symbols && meta.symbols[0]) || ""} `, "buy"],
                  ["Sell / exit", `Exit ${(meta.symbols && meta.symbols[0]) || ""} `, "sell"],
                  ["Stop-loss", `Put a stop loss on ${(meta.symbols && meta.symbols[0]) || ""} at `, ""],
                  ["Alert", `Alert me when ${(meta.symbols && meta.symbols[0]) || ""} crosses `, ""],
                ].map(([label, words, tone]) => (
                  <button key={label} type="button" className={`tai-quick__b ${tone ? `is-${tone}` : ""}`} disabled={busy} onClick={() => onFill(words.replace(/\s+/g, " "))}>
                    {label}
                    {meta.symbols && meta.symbols[0] ? ` ${meta.symbols[0]}` : ""}…
                  </button>
                ))}
              </div>
            )}
            {last && related.length > 0 && (
              <section className="tai-rel" aria-label="Related questions">
                <h4>Related</h4>
                <ul>
                  {related.slice(0, 3).map((q, i) => (
                    <li key={q} style={{ animationDelay: `${i * 60}ms` }}>
                      <button type="button" onClick={() => onAsk(q)} disabled={busy}>
                        <span className="tai-rel__i" aria-hidden="true">↳</span>
                        <span>{q}</span>
                        <IcArrow />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export function Question({ m, onEdit, busy }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  if (editing)
    return (
      <article className="tai-msg tai-msg--me is-editing">
        <form
          className="tai-edit"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) {
              setEditing(false);
              onEdit(draft);
            }
          }}
        >
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={1500} aria-label="Edit your question" autoFocus />
          <span>
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={!draft.trim() || busy}>
              Send
            </button>
          </span>
        </form>
      </article>
    );
  return (
    <article className="tai-msg tai-msg--me">
      {m.files && m.files.length > 0 && (
        <ul className="tai-qfiles" aria-label="Attached files">
          {m.files.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              {f.thumb ? <img src={f.thumb} alt="" /> : <IcFile />}
              <span>{f.name}</span>
            </li>
          ))}
        </ul>
      )}
      {m.text ? <div className="tai-q">{m.text}</div> : null}
      <div className="tai-bar tai-bar--me">
        <CopyBtn text={m.text} />
        <button
          type="button"
          className="tai-icon"
          onClick={() => {
            setDraft(m.text);
            setEditing(true);
          }}
          disabled={busy}
          aria-label="Edit"
          data-tip="Edit and ask again"
        >
          <IcEdit />
        </button>
      </div>
    </article>
  );
}

export const ASKING = { id: "asking", steps: ["Reading your question"] }; // while the question is on its way: no answer has been started yet
export function Working({ job }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    // counted on this page (the server's clock may differ from this computer's)
    const t0 = Date.now();
    const id = setInterval(() => setSec(Math.round((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, [job.id]);
  const steps = job.steps || [];
  const now = steps[steps.length - 1] || "Working out what this needs";
  const route = job.route;
  return (
    <article className="tai-msg tai-msg--ai is-working" aria-live="polite">
      <div className="tai-ans">
        <p className="tai-shimmer">
          {now}
          <span className="tai-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </p>
        <small className="tai-dim">
          {sec}s
          {route ? ` · ${route.tier === "instant" ? "instant" : route.model ? route.model : route.tier} · ${ROUTE_ETA[route.tier] || ""}` : " · working out the fastest way to answer"}
        </small>
      </div>
    </article>
  );
}
