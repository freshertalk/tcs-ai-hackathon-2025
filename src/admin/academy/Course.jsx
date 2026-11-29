// The course map: where to carry on, what needs revision, and the 16 numbered modules with their chapters and subchapters.

import React, { useEffect, useState } from "react";
import { isWriting, pct } from "./parts";

export function Meter({ value, of, label }) {
  const p = pct(value, of);
  return (
    <span className="acd-meter" role="img" aria-label={`${label}: ${value} of ${of}`}>
      <i style={{ width: `${p}%` }} />
    </span>
  );
}

export default function Course({ d, nav, openModule }) {
  const [open, setOpen] = useState(() => new Set([openModule || 1]));
  useEffect(() => {
    if (!openModule) return;
    setOpen((s) => new Set([...s, openModule]));
    const t = setTimeout(() => {
      const el = document.getElementById(`acd-m${openModule}`);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "start" });
    }, 30);
    return () => clearTimeout(t);
  }, [openModule]);
  const toggle = (id) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const nothing = d.totals.parts.ready === 0;

  return (
    <>
      <div className="acd-cards">
        <section className="an-card acd-card">
          <small>{d.next.started ? "Carry on" : "Start here"}</small>
          <b>
            {d.next.number} {d.next.title}
          </b>
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={() => nav.chapter(d.next.id)}>
            {d.next.started ? "Continue" : "Start the course"}
          </button>
        </section>
        <section className="an-card acd-card">
          <small>Revision</small>
          <b>{d.due ? `${d.due} due now` : "Nothing due"}</b>
          <button type="button" className="adm-btn adm-btn--sm" onClick={() => nav.tab("revision")}>
            Open revision
          </button>
        </section>
        <section className="an-card acd-card">
          <small>Weak topics</small>
          {d.weak.length ? (
            <ul>
              {d.weak.slice(0, 3).map((w) => (
                <li key={w.chapter}>
                  <button type="button" className="acd-link" onClick={() => nav.chapter(w.chapter)}>
                    {w.number} {w.title}
                  </button>{" "}
                  <span>{w.score}% lately</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>They appear here after you answer questions.</p>
          )}
        </section>
      </div>

      {(nothing || isWriting(d.job)) && (
        <section className="an-card acd-banner" role="status">
          {isWriting(d.job) ? (
            <p>
              <b>The course is being written.</b> {d.totals.parts.ready} of {d.totals.parts.total} parts are saved{d.job.current ? `; now: ${d.job.current.label}` : ""}. You can read each part as soon as it is saved.
            </p>
          ) : (
            <p>
              <b>The course plan is ready; the lessons are not written yet.</b> Each part is written once, saved to your database and then read without any AI. The free NVIDIA models do the writing by default.
            </p>
          )}
          <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={() => nav.tab("writing")}>
            Open the Writing tab
          </button>
        </section>
      )}

      <ol className="acd-modules">
        {d.modules.map((m) => {
          const isOpen = open.has(m.id);
          return (
            <li key={m.id} className="an-card acd-module" id={`acd-m${m.id}`}>
              <button type="button" className="acd-module__head" aria-expanded={isOpen} onClick={() => toggle(m.id)}>
                <span className="acd-module__n" aria-hidden="true">
                  {m.id}
                </span>
                <span className="acd-module__txt">
                  <b>
                    <span className="adm-sr">Module {m.id}: </span>
                    {m.title}
                  </b>
                  <small>{m.goal}</small>
                  <span className="acd-module__meta">
                    <Meter value={m.read} of={m.chapters.length} label="Chapters read" />
                    <em>
                      {m.read}/{m.chapters.length} read
                    </em>
                    <em>{m.written.ready === m.written.total ? "fully written" : `${m.written.ready}/${m.written.total} parts written`}</em>
                    {m.quiz.best !== null && <em>test best {m.quiz.best}/10</em>}
                  </span>
                </span>
                <span className="acd-module__chev" aria-hidden="true">
                  {isOpen ? "−" : "+"}
                </span>
              </button>
              {isOpen && (
                <ol className="acd-chapters">
                  {m.chapters.map((c) => (
                    <li key={c.id}>
                      <button type="button" onClick={() => nav.chapter(c.id)}>
                        <span className="acd-num">{c.number}</span>
                        <span className="acd-chapters__txt">
                          <b>{c.title}</b>
                          <small>
                            {c.kind === "scenarios" ? `${c.scenarios} hypothetical scenarios` : c.subs.map((s) => `${s.number} ${s.title}`).join(" · ")}
                          </small>
                        </span>
                        <span className={`acd-state ${c.read ? "is-read" : c.written.ready === c.written.total ? "is-ready" : c.written.ready ? "is-part" : ""}`}>
                          {c.bookmarked ? "★ " : ""}
                          {c.read ? "✓ Read" : c.written.ready === c.written.total ? "Ready" : c.written.ready ? "Partly written" : "Not written"}
                        </span>
                      </button>
                    </li>
                  ))}
                  <li>
                    <button type="button" className="acd-chapters__test" onClick={() => nav.quiz(m.id)}>
                      <span className="acd-num">✎</span>
                      <span className="acd-chapters__txt">
                        <b>Module {m.id} test</b>
                        <small>10 multiple-choice questions, 5 practical scenarios, terms to remember</small>
                      </span>
                      <span className={`acd-state ${m.quiz.ready && m.quiz.cases ? "is-ready" : ""}`}>{m.quiz.best !== null ? `Best ${m.quiz.best}/10` : m.quiz.ready ? "Ready" : "Not written"}</span>
                    </button>
                  </li>
                </ol>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
