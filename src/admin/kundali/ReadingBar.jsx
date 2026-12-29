// The state of an AI's reading of one Kundali: who wrote it and what it cost, the six parts while they are being written, and the
// press that asks for it (all of it, or only the parts that failed). Nothing is sent without that press.
import React, { useState } from "react";
import { hindiDate, todayYmd } from "./jyotish";
import { AiPick, costWords, firstPick } from "./BirthForm";

const WORD = { none: "बाकी", running: "लिखा जा रहा है", done: "तैयार", failed: "नहीं लिखा जा सका", stopped: "रुक गया" };
const dayOf = (iso) => hindiDate(todayYmd(Date.parse(iso)));

export default function ReadingBar({ reading, ai, onAsk, busy }) {
  const parts = reading.parts || [];
  const some = parts.some((p) => p.state !== "none");
  const left = parts.filter((p) => p.state === "failed" || p.state === "stopped");
  // the model that wrote this Kundali last, while it is still on offer; else the Kundali's own usual choice
  const [pick, setPick] = useState(() => {
    const c = ((ai && ai.companies) || []).find((x) => x.id === reading.provider && x.ready);
    return c && c.models.some((m) => m.id === reading.model) ? { provider: reading.provider, model: reading.model } : firstPick(ai);
  });
  const [open, setOpen] = useState(false);
  const done = some && !reading.running && !left.length;
  const cost = !reading.usd ? "" : `खर्च ${costWords(reading.usd).replace("लगभग ", "")}`;
  const by = [reading.company, reading.modelName, reading.at && dayOf(reading.at), cost].filter(Boolean).join(" · ");
  const why = [...new Set(left.map((p) => p.message).filter(Boolean))];
  const form = (only) => (
    <div className="kd-read__ask">
      <AiPick ai={ai} value={pick} onChange={setPick} disabled={busy} />
      <button type="button" className="adm-btn adm-btn--solid" disabled={busy || !pick.provider} onClick={() => {
          setOpen(false);
          onAsk({ ...pick, ...(only ? { only } : {}) });
        }}>
        {only ? "बचे हुए भाग लिखवाएँ" : some ? "पूरा फलादेश फिर से" : "एआई से फलादेश लिखवाएँ"}
      </button>
    </div>
  );
  return (
    <section className={`kd-read${reading.running ? " is-running" : ""}`} aria-label="फलादेश की स्थिति">
      <div className="kd-read__row">
        <p>
          <b>{reading.running ? "एआई फलादेश लिख रहा है" : done ? "एआई का फलादेश" : left.length ? "एआई का फलादेश अधूरा है" : "शास्त्रीय फलादेश तैयार है"}</b>
          {by && <small>{by}</small>}
          {!some && <small>पूरी कुंडली और हर क्षेत्र का फलादेश नियमों की गणना से नीचे तैयार है। चाहें तो एआई उसे आपके प्रश्नों के साथ और विस्तार से हिंदी में लिखेगा।</small>}
          {left.length > 0 && !reading.running && <small>जो भाग एआई नहीं लिख सका, वहाँ शास्त्रीय फलादेश बना हुआ है।</small>}
          {reading.note && <small>{reading.note}</small>}
          {reading.running && <small>हर भाग तैयार होते ही यहीं दिखेगा। पृष्ठ बंद करने पर भी काम चलता रहता है।</small>}
        </p>
        {done && (
          <button type="button" className="kd-link" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "रहने दें" : "दूसरे एआई से लिखवाएँ"}
          </button>
        )}
      </div>
      {some && !done && (
        <ol className="kd-read__parts" aria-live="polite">
          {parts.map((p) => (
            <li key={p.id} className={`is-${p.state}`}>
              <i aria-hidden="true" />
              <span>{p.title}</span>
              <small>{p.state === "failed" && p.has ? "नहीं लिखा जा सका; पिछला बना है" : WORD[p.state]}</small>
            </li>
          ))}
        </ol>
      )}
      {!reading.running && why.map((t) => (
        <p key={t} className="kd-status kd-status--error" role="alert">
          {t}
        </p>
      ))}
      {!reading.running && (left.length > 0 ? form(left.map((p) => p.id)) : (!some || open) && form(null))}
    </section>
  );
}
