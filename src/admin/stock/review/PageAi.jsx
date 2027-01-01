// The AI review of the Advisor and the Screener (28 Nov 2026, the owner: "implement the NVIDIA free AI to do the analysis by default
// automatically and suggest the best; also keep the option to choose paid models"; 1 Jan 2027: the AI page's default model answers on
// every page). The server (server/page-review.js) starts a review by itself, once per page, index and session phase, only where the
// default model may run on its own; else it waits for a press. Any company with a saved key can be chosen here. Below it, your record on the page's
// stocks: where a costly habit keeps repeating, with its count (owner only).
import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { everyVisible } from "../../visible";
import { askWho, companyLabel, companyOf, SETUP } from "./aiChoice";
import "./review.css";

const fin = (x) => typeof x === "number" && Number.isFinite(x);
const rs = (x) => (fin(x) ? `${x > 0 ? "+" : x < 0 ? "−" : ""}₹${Math.abs(x).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const timeWords = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase() : "");

/** Its children as they are, or folded away under one line (compact). */
function Fold({ on, label, children }) {
  if (!on) return <>{children}</>;
  return (
    <details className="rv-fold">
      <summary>{label}</summary>
      <div>{children}</div>
    </details>
  );
}

/** The words of the panel, for a page that is not about stocks (the Expenses page passes its own). */
const LABELS = {
  best: "Worth attention",
  avoid: "Leave alone today",
  repeating: "Your mistakes that repeat on these stocks",
  rules: "Rules for today",
  checklist: "Before any entry",
  foot: "A reading of the board's evidence — not financial advice and not a promise.",
  running: "The AI is reading this board… the review appears here by itself.",
  waiting: "The review appears here once the AI has read this board.",
  waitingPress: "Press the button to have the AI read this board.",
  earlier: "Written in an earlier session; a fresh review comes with the next phase.",
  earlierPress: "Written in an earlier session. Press the button for a fresh review.",
  setup: SETUP,
  fold: "Rules for today, checks before entry",
};

/** Reads the page's review (and your record on `symbols`), and keeps it current. `endpoint`: a page with its own address. */
export function usePageReview(page, { index = "", symbols = [], endpoint = "" } = {}) {
  const [d, setD] = useState(null);
  const key = `${page}|${index}|${symbols.slice(0, 600).join(",")}`;
  // 28 Dec 2026: another page or index is another review. The last one is put away at once, and a late answer for it is dropped
  const seq = useRef(0);
  const about = `${page}|${index}`;
  const [shownFor, setShownFor] = useState(about);
  if (shownFor !== about) {
    setShownFor(about);
    setD(null);
  }
  const load = useCallback(() => {
    seq.current += 1;
    const mine = seq.current;
    if (!page) return Promise.resolve(); // nothing to read (e.g. Positions while Zerodha is not connected)
    const q = new URLSearchParams();
    if (index) q.set("index", index);
    if (symbols.length) q.set("symbols", symbols.slice(0, 600).join(","));
    return api(`${endpoint || `/api/admin/review/${page}`}${q.toString() ? `?${q}` : ""}`)
      .then((x) => mine === seq.current && setD(x))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    load();
    // 6 Dec 2026: "review" too — a review finished by the server or in another tab shows at once (server/live.js review/)
    return everyVisible(load, 120000, { topics: ["research", "market", "review"] });
  }, [load]);
  const running = Boolean(d && d.ai && d.ai.running);
  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [running, load]);
  return [d, load];
}

/** compact: the summary and the picks in view; the rules, checks and your record behind one fold (/vdesk, 29 Nov 2026). */
export default function PageAi({ page, title, index = "", data, onDone, onOpen, compact = false, endpoint = "", labels = {} }) {
  const words = { ...LABELS, ...labels };
  const ai = data && data.ai;
  const choices = (ai && ai.choices) || { companies: [] };
  const [pid, setPid] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const company = companyOf(choices, pid);
  useEffect(() => {
    if (company && !company.models.some((m) => m.id === model)) setModel(company.model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company && company.id]);
  const run = async () => {
    if (!company) return;
    setBusy(true);
    setErr("");
    try {
      await api(`${endpoint || `/api/admin/review/${page}`}/ai`, { method: "POST", body: { index, ...askWho(choices, company, model) } });
      onDone && onDone();
    } catch (e) {
      setErr(e.message || "The AI could not answer.");
    } finally {
      setBusy(false);
    }
  };
  const r = ai && ai.review;
  const sym = (s) =>
    onOpen ? (
      <button type="button" className="rv-sym" onClick={() => onOpen(s)}>
        {s}
      </button>
    ) : (
      <b>{s}</b>
    );
  const records = data && data.records ? Object.entries(data.records).filter(([, g]) => g.trades > 0).sort((a, b) => b[1].repeats - a[1].repeats || b[1].trades - a[1].trades) : [];
  return (
    <section className="an-card rv-ai" aria-labelledby={`rv-ai-${page}`}>
      <header className="rv-ai__head">
        <h3 id={`rv-ai-${page}`}>{title || "AI review"}</h3>
        {ai && ai.by && (
          <span className={`rv-pill ${ai.by.free ? "is-free" : "is-paid"}`}>
            {ai.by.company} · {String(ai.by.model).split("/").pop()} · {ai.by.free ? "free" : "paid"}
            {ai.by.auto ? " · by itself" : ""} · {timeWords(ai.at)}
          </span>
        )}
      </header>
      <div className="rv-ai__bar">
        {choices.companies.length ? (
          <>
            <label>
              <span>Company</span>
              <select value={company ? company.id : ""} onChange={(e) => setPid(e.target.value)} aria-label="Company">
                {choices.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {companyLabel(choices, c)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Model</span>
              <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model">
                {(company ? company.models : []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="rv-go" onClick={run} disabled={busy || !company}>
              {busy ? "Reviewing…" : company && company.free ? "Review again (free)" : "Review with this model (paid)"}
            </button>
          </>
        ) : (
          <p className="rv-dim">{choices.setup || words.setup}</p>
        )}
      </div>
      {(err || (ai && ai.error)) && <p className="rv-warn">{err || ai.error}</p>}
      {ai && ai.running && <p className="rv-dim">{words.running}</p>}
      {r ? (
        <div className="rv-ai__body">
          {ai && !ai.current && <p className="rv-dim">{choices.auto ? words.earlier : words.earlierPress}</p>}
          <p className="rv-ai__sum">{r.summary}</p>
          <div className="rv-cols">
            {r.best && r.best.length > 0 && (
              <div>
                <h4>{words.best}</h4>
                <ul className="rv-cards is-good">
                  {r.best.map((x, i) => (
                    <li key={i}>
                      {sym(x.symbol)} <span>{x.why}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {r.avoid && r.avoid.length > 0 && (
              <div>
                <h4>{words.avoid}</h4>
                <ul className="rv-cards is-bad">
                  {r.avoid.map((x, i) => (
                    <li key={i}>
                      {sym(x.symbol)} <span>{x.why}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <Fold on={compact} label={words.fold}>
            {r.repeating && r.repeating.length > 0 && (
              <>
                <h4>{words.repeating}</h4>
                <ul className="rv-cards is-warn">
                  {r.repeating.map((x, i) => (
                    <li key={i}>
                      {sym(x.symbol)} <b>{x.habit}</b> <small>{x.times}</small> <span>{x.fix}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="rv-cols">
              {r.rules && r.rules.length > 0 && (
                <div>
                  <h4>{words.rules}</h4>
                  <ol className="rv-rules">
                    {r.rules.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ol>
                </div>
              )}
              {r.checklist && r.checklist.length > 0 && (
                <div>
                  <h4>{words.checklist}</h4>
                  <ul className="rv-check">
                    {r.checklist.map((x, i) => (
                      <li key={i}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </Fold>
          <p className="rv-dim">{words.foot}</p>
        </div>
      ) : (
        // with no key yet the line above says what to do; "appears here once…" under it only said the same again
        !(ai && ai.running) && choices.companies.length > 0 && <p className="rv-dim">{ai && ai.pressOnly ? "Your own account goes to an AI company only when you press: nothing is sent until then." : choices.auto ? words.waiting : words.waitingPress}</p>
      )}
      {records.length > 0 && (
        <div className="rv-rec">
          <h4>Your record on these stocks</h4>
          <ul>
            {records.slice(0, 12).map(([s, g]) => (
              <li key={s} className={g.repeats > 0 ? "is-repeat" : ""}>
                {sym(s)}
                <span>
                  {g.trades} trades · {g.wins} won · <b className={g.net > 0 ? "is-up" : g.net < 0 ? "is-down" : ""}>{rs(g.net)}</b>
                </span>
                {g.habits[0] && (
                  <em>
                    {g.habits[0].title} {g.habits[0].onThisStock}× here, {g.habits[0].ever}× in all{g.habits[0].ever > 1 ? " · repeating" : ""}
                  </em>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
