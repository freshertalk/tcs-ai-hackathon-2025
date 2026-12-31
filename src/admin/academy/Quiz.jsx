// The end of a module: 10 multiple-choice questions (marked by the server from the saved answer key), 5 practical scenario
// questions with explained answers, and the terms to remember. What is answered wrongly comes back in Revision.

import React, { useEffect, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import Skeleton from "../ux/Skeleton";
import { Prose, Reveal, SelfMark, WriteButtons, WrittenBy, day } from "./parts";
import useRead from "../useRead";

export default function Quiz({ moduleId, nav }) {
  const { data: d, error, reload } = useRead(`/api/admin/academy/quiz/${moduleId}`);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const version = d && d.mcq ? d.mcq.at : "";
  useEffect(() => {
    setAnswers({});
    setResult(null);
  }, [moduleId, version]);

  if (!d || d.module.id !== Number(moduleId)) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Opening the test…" lines={5} />;

  const questions = d.mcq ? d.mcq.questions : [];
  const answered = questions.filter((q) => answers[q.key] !== undefined).length;
  const good = result ? new Map(result.marked.map((m) => [m.key, m.good])) : null;
  const missing = d.parts.filter((p) => !p.written).length;

  const retake = () => {
    setResult(null);
    setAnswers({});
  };
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/admin/academy/me/quiz/${d.module.id}`, { method: "POST", body: { answers } });
      setResult(r);
      reload();
    } catch (e) {
      snack(e.message, { tone: "error" });
      if (e.code === "stale") reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="acd-quiz">
      <nav className="acd-crumbs" aria-label="Where you are">
        <button type="button" className="acd-link" onClick={() => nav.course(d.module.id)}>
          Module {d.module.id}: {d.module.title}
        </button>
      </nav>
      <header className="an-card acd-reader__head">
        <h2>Module {d.module.id} test</h2>
        <p>
          10 multiple-choice questions and 5 practical scenarios.
          {d.attempts.length > 0 && ` Your best: ${Math.max(...d.attempts.map((a) => a.score))} of ${d.attempts[0].total}; last: ${d.attempts[0].score} on ${day(d.attempts[0].at)}.`}
        </p>
        <div className="acd-reader__act">
          <WriteButtons scope={{ type: "quiz", id: String(d.module.id) }} what="this test" missing={missing} total={2} ai={d.ai} job={d.job} onDone={reload} />
        </div>
      </header>

      {!d.mcq && !d.cases && (
        <p className="acd-missing" role="status">
          This module&rsquo;s test is not written yet. It is written best after the module&rsquo;s chapters.
        </p>
      )}

      {d.mcq && (
        <section className="an-card acd-quiz__block" aria-labelledby="acd-mcq-h">
          <h3 id="acd-mcq-h">Multiple-choice questions</h3>
          {d.mcq.note && <p className="acd-note">{d.mcq.note}</p>}
          <ol className="acd-mcq">
            {questions.map((q, i) => {
              const chosen = answers[q.key];
              return (
                <li key={q.key}>
                  <fieldset disabled={Boolean(result)}>
                    <legend>
                      <span className="acd-num">{i + 1}.</span> {q.question}
                    </legend>
                    {q.options.map((o, k) => {
                      const right = result && k === q.answer;
                      const wrong = result && chosen === k && k !== q.answer;
                      return (
                        <label key={k} className={`acd-opt ${right ? "is-right" : ""} ${wrong ? "is-wrong" : ""}`}>
                          <input type="radio" name={q.key} checked={chosen === k} onChange={() => setAnswers((a) => ({ ...a, [q.key]: k }))} />
                          <span>{o}</span>
                          {right && <em>Correct answer</em>}
                          {wrong && <em>Your answer</em>}
                        </label>
                      );
                    })}
                  </fieldset>
                  {result && (
                    <div className="acd-explain">
                      <b>{good.get(q.key) ? "✓ You got it." : chosen === undefined ? "Not answered." : "✗ Not this time."}</b>
                      <Prose text={q.explanation} />
                      {q.disputed && <p className="acd-check">A second model chose a different answer here{typeof q.disputed === "string" ? ` (“${q.disputed}”)` : ""}. Check it against chapter {q.chapter}.</p>}
                      <button type="button" className="acd-link" onClick={() => nav.chapter((d.module.chapters.find((c) => c.number === q.chapter) || d.module.chapters[0]).id)}>
                        Read chapter {q.chapter}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="acd-quiz__act" role="status">
            {result ? (
              <>
                <b className="acd-score">
                  You scored {result.score} of {result.total}.
                </b>
                <span>{result.score === result.total ? "All correct." : "The ones you missed are in Revision."}</span>
                <button type="button" className="adm-btn" onClick={retake}>
                  Try again
                </button>
              </>
            ) : (
              <>
                <span>
                  {answered} of {questions.length} answered
                </span>
                <button type="button" className="adm-btn adm-btn--solid" disabled={busy || answered === 0} onClick={submit}>
                  Check my answers
                </button>
              </>
            )}
          </div>
          <WrittenBy v={d.mcq} />
        </section>
      )}

      {d.cases && (
        <>
          <section className="an-card acd-quiz__block" aria-labelledby="acd-cases-h">
            <h3 id="acd-cases-h">Practical scenario questions</h3>
            <ol className="acd-qa">
              {d.cases.scenarios.map((s, i) => (
                <li key={s.key}>
                  <h4>
                    {s.title} <span className="acd-tag">Hypothetical</span>
                  </h4>
                  <Prose text={s.situation} />
                  <p>
                    <b>{s.question}</b>
                  </p>
                  <Reveal id={`acd-case-${i}`} write>
                    <Prose text={s.answer} />
                    <p>
                      <b>Why:</b>
                    </p>
                    <Prose text={s.explanation} />
                    <SelfMark itemKey={s.key} />
                  </Reveal>
                </li>
              ))}
            </ol>
            <WrittenBy v={d.cases} />
          </section>
          <section className="an-card acd-quiz__block" aria-labelledby="acd-rem-h">
            <h3 id="acd-rem-h">Important terms to remember</h3>
            <dl className="acd-remember">
              {d.cases.remember.map((r, i) => (
                <div key={i}>
                  <dt>{r.term}</dt>
                  <dd>{r.why}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </article>
  );
}
