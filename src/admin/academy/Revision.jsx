// Revision: the questions, scenarios and cards you missed, brought back on a spaced schedule (at once, then after 1, 3, 7 and 21
// days), and the chapters you are weakest in.

import React, { useEffect, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import Skeleton from "../ux/Skeleton";
import { Prose, day } from "./parts";
import useRead from "../useRead";

const KIND = { mcq: "Test question", q: "Knowledge check", case: "Practical scenario", scen: "Scenario", term: "Term" };

export default function Revision({ nav }) {
  // read when opened and after each answer: a live refresh in the middle of a question would change it under the reader
  const { data: d, error, reload } = useRead("/api/admin/academy/revision");
  const [shown, setShown] = useState(false);
  const [choice, setChoice] = useState(null);
  const [sent, setSent] = useState(() => new Set());
  // the answered cards leave the list when a new list has arrived, not before: a re-read that failed used to bring them back
  useEffect(() => {
    setSent(new Set());
  }, [d]);
  const queue = d ? d.due.filter((x) => !sent.has(x.key)) : [];
  const item = queue[0] || null;
  const key = item ? item.key : "";
  useEffect(() => {
    setShown(false);
    setChoice(null);
  }, [key]);

  if (!d) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Gathering your revision…" lines={4} />;

  const mark = async (rating) => {
    try {
      await api("/api/admin/academy/me/mark", { method: "POST", body: { key, rating } });
      setSent((s) => new Set([...s, key]));
      if (queue.length <= 1) await reload();
    } catch (e) {
      snack(e.message, { tone: "error" });
    }
  };

  return (
    <>
      <section className="an-card acd-rev" aria-labelledby="acd-rev-h">
        <h3 id="acd-rev-h">Due now: {Math.max(0, d.dueCount - sent.size)}</h3>
        {!item ? (
          <p className="acd-missing" role="status">
            Nothing to revise right now. {d.waiting ? `${d.waiting} item${d.waiting === 1 ? "" : "s"} will come back later${d.nextDue ? `, the next on ${day(d.nextDue)}` : ""}.` : "Questions you miss in tests, knowledge checks and practice come here."}
          </p>
        ) : (
          <div className="acd-rev__card" key={item.key}>
            <p className="acd-note">
              {KIND[item.kind] || "Question"}
              {item.chapterNumber ? ` · chapter ${item.chapterNumber} ${item.chapterTitle}` : ""} · missed {item.wrong}×
            </p>
            <Prose text={item.front} />
            {item.options && (
              <fieldset className="acd-mcq" disabled={shown}>
                <legend className="adm-sr">Choose an answer</legend>
                {item.options.map((o, i) => (
                  <label key={i} className={`acd-opt ${shown && i === item.correct ? "is-right" : ""} ${shown && choice === i && i !== item.correct ? "is-wrong" : ""}`}>
                    <input type="radio" name="acd-rev" checked={choice === i} onChange={() => setChoice(i)} />
                    <span>{o}</span>
                    {shown && i === item.correct && <em>Correct answer</em>}
                    {shown && choice === i && i !== item.correct && <em>Your answer</em>}
                  </label>
                ))}
              </fieldset>
            )}
            {!shown ? (
              <button type="button" className="adm-btn adm-btn--solid" disabled={Boolean(item.options) && choice === null} onClick={() => setShown(true)}>
                {item.options ? "Check" : "Show the answer"}
              </button>
            ) : (
              <>
                <div className="acd-explain">
                  <Prose text={item.answer} />
                  <Prose text={item.more} />
                </div>
                {item.options ? (
                  <button type="button" className="adm-btn adm-btn--solid" onClick={() => mark(choice === item.correct ? "got" : "missed")}>
                    {choice === item.correct ? "✓ Correct — next" : "✗ Missed — next"}
                  </button>
                ) : (
                  <div className="acd-self" role="group" aria-label="How did you do?">
                    <span>How did you do?</span>
                    <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("got")}>
                      I knew it
                    </button>
                    <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("partly")}>
                      Partly
                    </button>
                    <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("missed")}>
                      I missed it
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>
      <section className="an-card" aria-labelledby="acd-weak-h">
        <h3 id="acd-weak-h">Weak topics</h3>
        {d.weak.length ? (
          <ul className="acd-weak">
            {d.weak.map((w) => (
              <li key={w.chapter}>
                <button type="button" className="acd-link" onClick={() => nav.chapter(w.chapter)}>
                  {w.number} {w.title}
                </button>
                <span>
                  {w.score}% of your last {w.recent} answers
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="acd-note">A chapter shows here when fewer than 7 in 10 of your recent answers on it are right.</p>
        )}
      </section>
    </>
  );
}
