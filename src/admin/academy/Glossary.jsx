// Every term of the course, A to Z, with its full card: full form, meaning, how it works, example, reading it, bullish or bearish
// impact, common mistakes and related terms. A term whose card is not written yet still says which chapter teaches it.

import React, { useMemo, useState } from "react";
import Skeleton from "../ux/Skeleton";
import { BookmarkButton, CheckTag, NoteBox, OfficialCard, WriteButtons, WrittenBy } from "./parts";
import { TermCard } from "./Reader";
import useRead from "../useRead";

export const letterOf = (term) => (/^[a-z]/i.test(term) ? term[0].toUpperCase() : "#");

/** @param ai, job  the writer's standing, from the course's own read (a term's answer does not carry it) */
export function TermPage({ slug, nav, ai = null, job = null }) {
  const { data: d, error, reload } = useRead(`/api/admin/academy/term/${encodeURIComponent(slug)}`);
  const [mine, setMine] = useState({ slug: "", value: null });
  if (!d || d.slug !== slug) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Opening the term…" lines={4} />;
  const me = mine.slug === slug && mine.value ? mine.value : d.mine;
  const set = (patch) => setMine({ slug, value: { ...me, ...patch } });
  return (
    <article className="acd-termpage">
      <nav className="acd-crumbs" aria-label="Where you are">
        <button type="button" className="acd-link" onClick={() => nav.tab("glossary")}>
          ← Glossary
        </button>
      </nav>
      <div className="an-card">
        <h2>{d.term}</h2>
        <p>
          Taught in{" "}
          <button type="button" className="acd-link" onClick={() => nav.chapter(d.chapter.id)}>
            chapter {d.chapter.number} {d.chapter.title}
          </button>
        </p>
        <div className="acd-reader__act">
          <BookmarkButton refId={`term:${d.slug}`} on={me.bookmarked} onChange={(on) => set({ bookmarked: on })} label={d.term} />
          {!d.card && <WriteButtons scope={{ type: "unit", id: d.unit }} what="this term's cards" missing={1} total={1} ai={ai} job={job} onDone={reload} />}
        </div>
        {d.card ? (
          <>
            {d.check && <CheckTag />}
            <TermCard card={d.card} onTerm={nav.term} />
            <WrittenBy v={d.card.by} />
          </>
        ) : (
          <p className="acd-missing" role="status">
            This card is not written yet. It is written with its chapter.
          </p>
        )}
        <OfficialCard cards={d.official} />
        <NoteBox refId={`term:${d.slug}`} saved={me.note} onSaved={(note) => set({ note })} />
      </div>
    </article>
  );
}

export default function Glossary({ nav }) {
  const { data: d, error } = useRead("/api/admin/academy/glossary");
  const [q, setQ] = useState("");
  const [module, setModule] = useState("");
  const [letter, setLetter] = useState("");
  const filtered = useMemo(() => {
    if (!d) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return d.terms.filter((t) => (!module || t.module === Number(module)) && words.every((w) => `${t.term} ${t.fullForm} ${t.meaning}`.toLowerCase().includes(w)));
  }, [d, q, module]);
  if (!d) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Opening the glossary…" lines={6} />;
  const letters = [...new Set(filtered.map((t) => letterOf(t.term)))].sort();
  // with nothing typed, one letter at a time keeps nearly 600 terms quick to scan
  const active = q || module ? "" : letters.includes(letter) ? letter : letters[0];
  const shown = active ? filtered.filter((t) => letterOf(t.term) === active) : filtered;

  return (
    <section className="an-card acd-gloss" aria-label="Glossary">
      <div className="acd-filters">
        <label>
          <span>Find a term</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example: open interest" />
        </label>
        <label>
          <span>Module</span>
          <select value={module} onChange={(e) => setModule(e.target.value)}>
            <option value="">All modules</option>
            {d.modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}. {m.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!q && !module && (
        <div className="acd-letters" role="group" aria-label="Letters">
          {letters.map((l) => (
            <button key={l} type="button" aria-pressed={l === active} onClick={() => setLetter(l)}>
              {l}
            </button>
          ))}
        </div>
      )}
      <p className="acd-note" role="status">
        {filtered.length} term{filtered.length === 1 ? "" : "s"}
        {active ? `; showing ${shown.length} under ${active}` : ""}
      </p>
      <ul className="acd-gloss__list">
        {shown.map((t) => (
          <li key={t.slug}>
            <button type="button" onClick={() => nav.term(t.slug)}>
              <b>{t.term}</b>
              <span>{t.meaning || `Card not written yet · taught in chapter ${t.number}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
