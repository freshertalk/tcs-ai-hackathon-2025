// An answer of TradeAI's rules (server/brain), drawn: where it came from, the sentence, then only what it holds: figures, a table, a
// list, a question with answers to tap, or the card of a change. Nothing is changed here: a card is sent back to the server, which reads
// everything again before it does what the card says.

import React, { useEffect, useState } from "react";
import { api } from "../api";
import Markdown from "./markdown";

const WORDS = {
  en: { go: "Confirm", no: "Cancel", type: (w) => `Type ${w} to confirm`, old: "This card has expired. Ask again.", open: "Open the screen", wait: "Working…" },
  hinglish: { go: "Confirm karein", no: "Cancel", type: (w) => `Confirm karne ke liye ${w} likhein`, old: "Ye card purana ho gaya. Phir se kahein.", open: "Screen kholein", wait: "Ho raha hai…" },
  hi: { go: "पुष्टि करें", no: "रद्द करें", type: (w) => `पुष्टि के लिए ${w} लिखें`, old: "यह कार्ड पुराना हो गया। फिर से कहें।", open: "स्क्रीन खोलें", wait: "हो रहा है…" },
};
const words = (lang) => WORDS[lang] || WORDS.en;
const tone = (t) => (t === "up" || t === "down" ? `is-${t}` : undefined);

/** The card of a change: what it is now, what it becomes, and the two presses. */
export function ChangeCard({ card, lang, onSettled }) {
  const [now, setNow] = useState(card);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // how long it stands is the server's to say: the clock of a phone may be wrong
  const [old, setOld] = useState(() => !(card.left > 0));
  const w = words(lang);
  const open = now.status === "waiting" && !old;
  useEffect(() => {
    if (now.status !== "waiting" || old) return undefined;
    const t = setTimeout(() => setOld(true), now.left);
    return () => clearTimeout(t);
  }, [now, old]);
  const press = async (go) => {
    setBusy(true);
    setErr("");
    try {
      const r = await api(`/api/admin/tradeai/confirm/${card.id}`, { method: "POST", body: { go, word } });
      if (r.confirm) {
        setNow(r.confirm); // what it starts from has moved meanwhile: shown again, pressed again
        setErr(r.say);
      } else setNow({ ...now, status: r.status, result: r.say });
      onSettled(r);
    } catch (e) {
      setErr(e.message);
      if (e.status === 404) setOld(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`tai-card ${open ? "is-open" : ""}`} aria-label={now.title}>
      <h4>{now.title}</h4>
      <dl>
        {(now.rows || []).map(([k, was, will]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              {was && was !== "—" ? (
                <>
                  <span>{was}</span> <span aria-label="becomes">→</span>{" "}
                </>
              ) : null}
              <b>{will}</b>
            </dd>
          </div>
        ))}
      </dl>
      {now.note ? <p className="tai-dim">{now.note}</p> : null}
      {open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            press(true);
          }}
        >
          {now.word ? (
            <label>
              <span>{w.type(now.word)}</span>
              <input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck="false" />
            </label>
          ) : null}
          <button type="submit" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy || Boolean(now.word && word.trim().toLowerCase() !== String(now.word).toLowerCase())}>
            {busy ? w.wait : w.go}
          </button>
          <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => press(false)}>
            {w.no}
          </button>
        </form>
      ) : (
        <p className={`tai-card__end is-${now.status}`} role="status">
          {now.result || w.old}
        </p>
      )}
      {err ? (
        <p className="tai-card__err" role="alert">
          {err}
        </p>
      ) : null}
    </section>
  );
}

export default function BrainAnswer({ reply, last, busy, onAsk, onSettled }) {
  const b = reply.brain;
  const w = words(b.lang);
  const say = (o) => (
    <button key={o.label} type="button" className="tai-chip" disabled={busy} onClick={() => onAsk(o.say)}>
      {o.label}
    </button>
  );
  return (
    <div className="tai-brain" lang={b.lang === "hi" ? "hi" : undefined}>
      <Markdown text={reply.answer} />
      {b.facts && b.facts.length > 0 && (
        <dl className="tai-facts">
          {b.facts.map((f, i) => (
            <div key={`${f.k}-${i}`}>
              <dt>{f.k}</dt>
              <dd className={tone(f.tone)}>{f.v}</dd>
            </div>
          ))}
        </dl>
      )}
      {b.table && b.table.rows.length > 0 && (
        <div className="tai-table">
          <table>
            <thead>
              <tr>
                {b.table.head.map((h, i) => (
                  <th key={i}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={c && tone(c.tone)}>
                      {c && c.sym ? (
                        <button type="button" disabled={busy} onClick={() => onAsk(`${c.v} price`)}>
                          {c.v}
                        </button>
                      ) : c && c.v !== undefined ? (
                        c.v
                      ) : (
                        c
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {b.list && b.list.length > 0 && (
        <ul className="tai-news">
          {b.list.map((x, i) => (
            <li key={i}>
              {x.href ? (
                <a href={x.href} {...(/^https?:/.test(x.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                  {x.t}
                </a>
              ) : (
                <span>{x.t}</span>
              )}
              {x.s ? <small>{x.s}</small> : null}
            </li>
          ))}
        </ul>
      )}
      {b.groups && (
        <dl className="tai-can">
          {b.groups.map((g) => (
            <div key={g.name}>
              <dt>{g.name}</dt>
              <dd>{g.say.map((t) => say({ label: t, say: t }))}</dd>
            </div>
          ))}
        </dl>
      )}
      {b.note ? <p className="tai-dim">{b.note}</p> : null}
      {b.confirm ? <ChangeCard card={b.confirm} lang={b.lang} onSettled={onSettled} /> : null}
      {last && b.ask && b.ask.options && b.ask.options.length > 0 && (
        <div className="tai-chips" role="group" aria-label={reply.answer}>
          {b.ask.options.map(say)}
        </div>
      )}
      {last && ((b.more && b.more.length > 0) || (b.href && !b.do)) ? (
        <div className="tai-chips">
          {(b.more || []).map(say)}
          {b.href && !b.do ? (
            <a className="tai-chip" href={b.href}>
              {w.open}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
