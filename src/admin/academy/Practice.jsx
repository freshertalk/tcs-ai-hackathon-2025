// Practice: one scenario at a time (think, write, compare), and term flashcards. What is missed goes to Revision.

import React, { useMemo, useState } from "react";
import Skeleton from "../ux/Skeleton";
import { Reveal, SelfMark } from "./parts";
import { ScenarioReading } from "./Reader";
import useRead from "../useRead";

/** The same shuffle for the same seed, so a live refresh does not jump to another question. */
export function order(n, seed) {
  const list = Array.from({ length: n }, (_, i) => i);
  let s = seed >>> 0 || 1;
  for (let i = n - 1; i > 0; i -= 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = (s >>> 16) % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export default function Practice({ nav }) {
  // progress changes of one's own must not reshuffle the drill, so it follows the course only
  const { data: d, error } = useRead("/api/admin/academy/practice");
  const [mode, setMode] = useState("scenarios");
  const [group, setGroup] = useState("");
  const [onlyWritten, setOnlyWritten] = useState(true);
  const [seed, setSeed] = useState(() => 7);
  const [at, setAt] = useState(0);

  const pool = useMemo(() => {
    if (!d) return [];
    if (mode === "cards") {
      const read = d.cards.filter((c) => c.read);
      return read.length >= 10 ? read : d.cards;
    }
    const list = d.scenarios.filter((s) => !group || s.group === group);
    const written = list.filter((s) => s.reading);
    return onlyWritten && written.length ? written : list;
  }, [d, mode, group, onlyWritten]);
  const sequence = useMemo(() => order(pool.length, seed), [pool.length, seed]);

  if (!d) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Preparing practice…" lines={5} />;
  const item = pool.length ? pool[sequence[at % pool.length]] : null;
  const move = (k) => setAt((v) => (v + k + pool.length) % Math.max(1, pool.length));
  const restart = (fn) => (v) => {
    fn(v);
    setAt(0);
  };
  const reshuffle = () => {
    setSeed((s) => s + 11);
    setAt(0);
  };

  return (
    <section className="an-card acd-practice" aria-label="Practice">
      <div className="acd-letters" role="group" aria-label="What to practise">
        <button type="button" aria-pressed={mode === "scenarios"} onClick={() => restart(setMode)("scenarios")}>
          Scenarios
        </button>
        <button type="button" aria-pressed={mode === "cards"} onClick={() => restart(setMode)("cards")}>
          Term flashcards
        </button>
      </div>
      {mode === "scenarios" && (
        <div className="acd-filters">
          <label>
            <span>Topic</span>
            <select value={group} onChange={(e) => restart(setGroup)(e.target.value)}>
              <option value="">All topics</option>
              {d.groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
          <label className="acd-checkbox">
            <input type="checkbox" checked={onlyWritten} onChange={(e) => restart(setOnlyWritten)(e.target.checked)} />
            <span>Only those with a written interpretation</span>
          </label>
        </div>
      )}
      {!item ? (
        <p className="acd-missing" role="status">
          {mode === "cards" ? "Flashcards appear once term cards are written." : "No scenario matches."}
        </p>
      ) : (
        <>
          <p className="acd-note" role="status">
            {(at % pool.length) + 1} of {pool.length}
          </p>
          {mode === "scenarios" ? (
            <div className="acd-scen" key={item.n}>
              <h3>
                Scenario {item.n} <span className="acd-tag">Hypothetical</span>
              </h3>
              <p className="acd-scen__setup">{item.setup}</p>
              <p className="acd-note">Ask yourself: what are the facts? What is the bullish reading, and the bearish one? What would you check next? What would prove you wrong?</p>
              {item.reading ? (
                <Reveal id="acd-drill" label="Show the interpretation" write>
                  <ScenarioReading r={item.reading} />
                  <SelfMark itemKey={item.key} />
                </Reveal>
              ) : (
                <p className="acd-note">Its interpretation is not written yet. You can still work it out yourself.</p>
              )}
              <button type="button" className="acd-link" onClick={() => nav.chapter(item.chapter)}>
                Open chapter {item.number}
              </button>
            </div>
          ) : (
            <div className="acd-flash" key={item.key}>
              <h3>{item.term}</h3>
              <Reveal id="acd-flash" label="Show the meaning">
                <p>{item.meaning}</p>
                <p>
                  <b>How to read it:</b> {item.interpret}
                </p>
                <SelfMark itemKey={item.key} />
              </Reveal>
              <button type="button" className="acd-link" onClick={() => nav.term(item.key.slice(5))}>
                Full card
              </button>
            </div>
          )}
          <div className="acd-pager">
            <button type="button" className="adm-btn" onClick={() => move(-1)}>
              ← Previous
            </button>
            <button type="button" className="adm-btn adm-btn--ghost" onClick={reshuffle}>
              Shuffle
            </button>
            <button type="button" className="adm-btn adm-btn--solid" onClick={() => move(1)}>
              Next →
            </button>
          </div>
        </>
      )}
    </section>
  );
}
