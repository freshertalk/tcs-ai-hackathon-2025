// One chapter, in the order the course teaches it: introduction, basic concepts, detailed explanation (numbered subchapters),
// practical examples, important terminology, comparison tables, bullish and bearish readings and limits, common misconceptions,
// real-world applications, summary and knowledge check. Everything here is read from the database: no AI is asked.

import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { snack } from "../ux/snack";
import Skeleton from "../ux/Skeleton";
import Figures from "./figures";
import { BookmarkButton, Bullets, CheckTag, DataTable, NoteBox, OfficialCard, Prose, Reveal, SelfMark, WriteButtons, WrittenBy, day, useWriter, isWriting } from "./parts";
import useRead from "./useRead";
import { glide } from "../motion/flow";

export function TermCard({ card, onTerm }) {
  const rows = [
    ["Full form", card.full_form],
    ["Simple meaning", card.simple_meaning],
    ["How it works", card.how_it_works],
    ["Practical example (hypothetical)", card.example],
    ["How to interpret it", card.how_to_interpret],
    ["Bullish or bearish impact", card.bullish_bearish],
    ["Common mistakes", card.common_mistakes],
  ];
  return (
    <dl className="acd-term">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
      <div>
        <dt>Related terms</dt>
        <dd>
          {(card.related || []).map((r, i) => {
            const item = typeof r === "string" ? { name: r, slug: "" } : r;
            return (
              <React.Fragment key={item.name}>
                {i > 0 ? ", " : ""}
                {item.slug && onTerm ? (
                  <button type="button" className="acd-link" onClick={() => onTerm(item.slug)}>
                    {item.name}
                  </button>
                ) : (
                  item.name
                )}
              </React.Fragment>
            );
          })}
        </dd>
      </div>
    </dl>
  );
}

export function ScenarioReading({ r }) {
  return (
    <div className="acd-scen__reading">
      <h5>{r.headline}</h5>
      <Prose text={r.reading} />
      <div className="acd-two">
        <div className="acd-side is-bull">
          <h6>▲ Bullish reading</h6>
          <p>{r.bullish}</p>
        </div>
        <div className="acd-side is-bear">
          <h6>▼ Bearish reading</h6>
          <p>{r.bearish}</p>
        </div>
      </div>
      <p>
        <b>Most reasonable reading:</b> {r.balanced}
      </p>
      <div className="acd-two">
        <div>
          <h6>What would confirm it</h6>
          <Bullets items={r.confirms} />
        </div>
        <div>
          <h6>What would prove it wrong</h6>
          <Bullets items={r.invalidates} />
        </div>
      </div>
      <p>
        <b>Trap to avoid:</b> {r.trap}
      </p>
      <p>
        <b>A disciplined response:</b> {r.response}
      </p>
      <p className="acd-takeaway">
        <b>Remember:</b> {r.lesson}
      </p>
    </div>
  );
}

function Versions({ part, onRestored }) {
  const old = part.versions.filter((v) => !v.current);
  if (!old.length) return null;
  const restore = async (at) => {
    try {
      await api("/api/admin/academy/write/restore", { method: "POST", body: { unit: part.id, at } });
      snack("The earlier version is back. The one it replaced is kept too.", { tone: "ok" });
      onRestored();
    } catch (e) {
      snack(e.message, { tone: "error" });
    }
  };
  return (
    <ul className="acd-versions">
      {old.map((v) => (
        <li key={v.at}>
          <span>
            Earlier: {v.model}, {day(v.at)}
          </span>
          <button type="button" className="acd-link" onClick={() => restore(v.at)}>
            Put this back
          </button>
        </li>
      ))}
    </ul>
  );
}

function Parts({ d, reload }) {
  const w = useWriter(reload);
  const company = d.ai.paid[0];
  if (!w.can) return null;
  return (
    <details className="acd-parts">
      <summary>
        Parts of this chapter ({d.parts.filter((p) => p.written).length} of {d.parts.length} written)
      </summary>
      <ul>
        {d.parts.map((p) => (
          <li key={p.id}>
            <div>
              <b>{p.label}</b>
              <small>{p.written ? `${p.company} · ${p.model} · ${day(p.at)}` : "Not written yet"}</small>
              <Versions part={p} onRestored={reload} />
            </div>
            <span className="acd-parts__act">
              {d.ai.free.ready && (
                <button type="button" className="adm-btn adm-btn--sm" disabled={isWriting(d.job)} onClick={() => w.free({ type: "unit", id: p.id }, { rewrite: p.written, what: `“${p.label}”` })}>
                  {p.written ? "Rewrite (free)" : "Write (free)"}
                </button>
              )}
              {company && (
                <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={isWriting(d.job)} onClick={() => w.paid({ type: "unit", id: p.id }, company, { rewrite: p.written, what: `“${p.label}”` })}>
                  Paid…
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const Section = ({ id, title, children }) => (
  <section className="acd-sec" id={`acd-${id}`} aria-labelledby={`acd-${id}-h`}>
    <h3 id={`acd-${id}-h`}>{title}</h3>
    {children}
  </section>
);

export default function Reader({ id, nav }) {
  const { data: d, error, reload } = useRead(`/api/admin/academy/chapter/${id}`);
  const [mine, setMine] = useState(null);
  const seen = useRef("");

  useEffect(() => setMine(null), [id]);
  // "continue where you left off": the visit is recorded once per chapter opened
  useEffect(() => {
    if (!d || d.id !== id || seen.current === id) return;
    seen.current = id;
    api("/api/admin/academy/me/visit", { method: "POST", body: { chapter: id } }).catch(() => {});
  }, [d, id]);

  if (!d || d.id !== id) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Opening the chapter…" lines={5} />;

  const me = mine || d.mine;
  const set = (patch) => setMine({ ...me, ...patch });
  const L = d.lesson;
  const X = d.extras;
  const cards = d.terms.filter((t) => t.card);
  const missing = d.parts.filter((p) => !p.written).length;
  const toc = [
    L && ["intro", "Introduction"],
    L && ["basics", "Basic concepts"],
    L && ["detail", "Detailed explanation"],
    d.scenarios.length > 0 && ["scenarios", "Worked scenarios"],
    L && ["examples", "Practical examples"],
    d.terms.length > 0 && ["terms", "Important terminology"],
    X && ["tables", "Comparison tables"],
    X && ["sides", "Bullish, bearish and limits"],
    X && ["myths", "Common misconceptions"],
    X && ["uses", "Real-world applications"],
    L && ["summary", "Summary"],
    X && ["check", "Knowledge check"],
  ].filter(Boolean);
  const jump = (k) => {
    const el = document.getElementById(`acd-${k}`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "start", behavior: glide() });
  };

  const markRead = async () => {
    try {
      await api("/api/admin/academy/me/read", { method: "POST", body: { chapter: d.id, read: !me.read } });
      set({ read: !me.read });
      snack(!me.read ? "Chapter marked as read." : "Marked as not read.", { tone: "ok", key: "acd-read", ms: 3000 });
    } catch (e) {
      snack(e.message, { tone: "error" });
    }
  };

  return (
    <article className="acd-reader">
      <nav className="acd-crumbs" aria-label="Where you are">
        <button type="button" className="acd-link" onClick={() => nav.course(d.module.id)}>
          Module {d.module.id}: {d.module.title}
        </button>
      </nav>
      <header className="an-card acd-reader__head">
        <h2>
          <span className="acd-num">{d.number}</span> {d.title}
        </h2>
        <ol className="acd-subs">
          {d.subs.map((s) => (
            <li key={s.number}>
              <span className="acd-num">{s.number}</span> {s.title}
            </li>
          ))}
        </ol>
        <div className="acd-reader__act">
          <button type="button" className={`adm-btn adm-btn--sm ${me.read ? "" : "adm-btn--solid"}`} aria-pressed={me.read} onClick={markRead}>
            {me.read ? "✓ Read" : "Mark as read"}
          </button>
          <BookmarkButton refId={d.id} on={me.bookmarked} onChange={(on) => set({ bookmarked: on })} label={`chapter ${d.number}`} />
          <WriteButtons scope={{ type: "chapter", id: d.id }} what="this chapter" missing={missing} total={d.parts.length} ai={d.ai} job={d.job} onDone={reload} />
        </div>
      </header>

      {missing > 0 && (
        <p className="acd-missing" role="status">
          {L || X || cards.length ? `${missing} of ${d.parts.length} parts of this chapter are not written yet.` : "This chapter is not written yet."} Written parts are saved and read without any AI.
        </p>
      )}

      <div className="acd-reader__cols">
        {toc.length > 1 && (
          <nav className="acd-toc" aria-label="In this chapter">
            <ul>
              {toc.map(([k, t]) => (
                <li key={k}>
                  <button type="button" onClick={() => jump(k)}>
                    {t}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="acd-reader__body an-card">
          <OfficialCard cards={d.official} />
          <Figures ids={d.figures} />
          {d.fixed.map((t) => (
            <DataTable key={t.title} {...t} />
          ))}

          {L && (
            <>
              <Section id="intro" title="Introduction">
                {d.check.includes("introduction") && <CheckTag />}
                <Prose text={L.introduction} />
              </Section>
              <Section id="basics" title="Basic concepts">
                {d.check.includes("basics") && <CheckTag />}
                <Bullets items={L.basics} />
              </Section>
              <Section id="detail" title="Detailed explanation">
                {L.sections.map((s) => (
                  <div key={s.number} className="acd-sub">
                    <h4>
                      <span className="acd-num">{s.number}</span> {s.title}
                    </h4>
                    {d.check.includes(s.number) && <CheckTag />}
                    <Prose text={s.explanation} />
                    <p>
                      <b>Think of it like this:</b> {s.comparison}
                    </p>
                    <p>
                      <b>Why it matters:</b> {s.why}
                    </p>
                    <div className="acd-example">
                      <b>Worked example (hypothetical)</b>
                      <Prose text={s.example} />
                    </div>
                  </div>
                ))}
              </Section>
            </>
          )}

          {d.scenarios.length > 0 && (
            <Section id="scenarios" title="Worked scenarios">
              {d.scenarios.map((s) => (
                <div key={s.n} className="acd-scen">
                  <h4>
                    Scenario {s.n} <span className="acd-tag">Hypothetical</span>
                  </h4>
                  <p className="acd-scen__setup">{s.setup}</p>
                  {s.reading ? (
                    <Reveal id={`acd-scen-${s.n}`} label="Think first, then show the interpretation" write>
                      <ScenarioReading r={s.reading} />
                      <SelfMark itemKey={`scen:${s.n}`} />
                    </Reveal>
                  ) : (
                    <p className="acd-note">The interpretation is not written yet.</p>
                  )}
                </div>
              ))}
            </Section>
          )}

          {L && (
            <Section id="examples" title="Practical examples">
              {L.examples.map((e, i) => (
                <div key={i} className="acd-example">
                  <b>
                    {e.title} <span className="acd-tag">Hypothetical</span>
                  </b>
                  <Prose text={e.story} />
                  <p>
                    <b>Takeaway:</b> {e.takeaway}
                  </p>
                </div>
              ))}
            </Section>
          )}

          {d.terms.length > 0 && (
            <Section id="terms" title="Important terminology">
              {d.terms.map((t) =>
                t.card ? (
                  <details key={t.slug} className="acd-termfold">
                    <summary>
                      <b>{t.name}</b>
                      <span>{t.card.simple_meaning}</span>
                    </summary>
                    <TermCard card={t.card} />
                    <button type="button" className="acd-link" onClick={() => nav.term(t.slug)}>
                      Open in the glossary
                    </button>
                  </details>
                ) : (
                  <p key={t.slug} className="acd-term__pending">
                    <b>{t.name}</b> <small>Card not written yet.</small>
                  </p>
                )
              )}
            </Section>
          )}

          {X && (
            <>
              <Section id="tables" title="Comparison tables">
                {X.tables.map((t, i) => (
                  <DataTable key={i} {...t} />
                ))}
              </Section>
              <Section id="sides" title="Bullish readings, bearish readings and limits">
                <div className="acd-two">
                  <div className="acd-side is-bull">
                    <h4>▲ Bullish (favourable)</h4>
                    <Bullets items={X.bullish} />
                  </div>
                  <div className="acd-side is-bear">
                    <h4>▼ Bearish (unfavourable)</h4>
                    <Bullets items={X.bearish} />
                  </div>
                </div>
                <h4>Limitations and misleading signals</h4>
                <Bullets items={X.limitations} />
                <div className="acd-three">
                  <div>
                    <h4>Facts</h4>
                    <Bullets items={X.facts} />
                  </div>
                  <div>
                    <h4>Interpretations</h4>
                    <Bullets items={X.interpretations} />
                  </div>
                  <div>
                    <h4>Trading assumptions</h4>
                    <Bullets items={X.assumptions} />
                  </div>
                </div>
              </Section>
              <Section id="myths" title="Common misconceptions">
                <ul className="acd-myths">
                  {X.misconceptions.map((m, i) => (
                    <li key={i}>
                      <p>
                        <b>Myth:</b> {m.myth}
                      </p>
                      <p>
                        <b>Truth:</b> {m.truth}
                      </p>
                    </li>
                  ))}
                </ul>
              </Section>
              <Section id="uses" title="Real-world applications">
                <Bullets items={X.applications} />
              </Section>
            </>
          )}

          {L && (
            <Section id="summary" title="Summary">
              <Bullets items={L.summary} />
            </Section>
          )}

          {X && (
            <Section id="check" title="Knowledge check">
              <ol className="acd-qa">
                {X.questions.map((q, i) => (
                  <li key={q.key}>
                    <p>{q.question}</p>
                    <Reveal id={`acd-q-${i}`}>
                      <Prose text={q.answer} />
                      <SelfMark itemKey={q.key} />
                    </Reveal>
                  </li>
                ))}
              </ol>
            </Section>
          )}

          <NoteBox refId={d.id} saved={me.note} onSaved={(note) => set({ note })} />
          <WrittenBy v={d.parts.find((p) => p.kind === "lesson" && p.written)} />
          <Parts d={d} reload={reload} />
        </div>
      </div>

      <nav className="acd-pager" aria-label="Chapters">
        {d.prev ? (
          <button type="button" className="adm-btn" onClick={() => nav.chapter(d.prev.id)}>
            ← {d.prev.number} {d.prev.title}
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="adm-btn adm-btn--ghost" onClick={() => nav.quiz(d.module.id)}>
          Module {d.module.id} test
        </button>
        {d.next && (
          <button type="button" className="adm-btn adm-btn--solid" onClick={() => nav.chapter(d.next.id)}>
            {d.next.number} {d.next.title} →
          </button>
        )}
      </nav>
    </article>
  );
}
