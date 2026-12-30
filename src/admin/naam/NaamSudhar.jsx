// नाम सुधार (name correction): a page of its own beside the Kundali (30 Dec 2026, the owner: "Name Correction (existing
// name change or adding extra characters etc) eska bhi ek alag section banao").
//
// The name as it is written today and the birth date go in. The server weighs the spelling against the two birth numbers
// and tries the changes people really make (a letter doubled, i for ee, an h at the end), keeping only the ones that are
// said the same and weigh better (server/jyotish/ank.js). Nothing is kept and no AI is asked.
import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { adminPath } from "../paths";
import { Fold, Section } from "../kundali/parts";
import { NameDateForm } from "./AnkJyotish";
import { Answer, CHIP, FIT_WORD, FitLines, Letters, NaamShell, Notes, NumOrb, isoOf, useAsk } from "./shell";

/** The words of what is typed, as the server will read them: which one may change is picked from these. */
const wordsOf = (name) => String(name || "").replace(/[.'’-]/g, " ").split(/\s+/).filter((w) => /^[A-Za-z]{1,}$/.test(w)).slice(0, 6);

function Hero({ r }) {
  const top = r.options[0];
  return (
    <section className="kd-hero nj-hero nj-hero--ank" aria-labelledby="nj-h">
      <div className="kd-hero__id">
        <p className="kd-eyebrow">नाम सुधार</p>
        <h1 id="nj-h">{r.name}</h1>
        <p className="kd-hero__born">
          जन्म {r.birth.text} · मूलांक {r.birth.mool} ({r.birth.moolLord}) · भाग्यांक {r.birth.bhagya} ({r.birth.bhagyaLord})
        </p>
        <p>
          <span className={CHIP[r.now.tone]}>अभी का नाम {FIT_WORD[r.now.tone]}</span> जोड़ {r.now.total}, नामांक {r.now.n} ({r.now.lord})।
        </p>
        <p>{r.verdict}</p>
      </div>
      <div className="nj-orbs">
        <figure>
          <NumOrb n={r.now.n} tone={r.now.tone} label="अभी का नामांक" />
          <figcaption>
            <b>अभी</b>
            <small>
              {r.now.lord} · {FIT_WORD[r.now.tone]}
            </small>
          </figcaption>
        </figure>
        {top && (
          <>
            <span className="nj-orbs__to" aria-hidden="true">
              →
            </span>
            <figure>
              <NumOrb n={top.n} tone={top.tone} label="सुझाई वर्तनी का नामांक" />
              <figcaption>
                <b>{top.word}</b>
                <small>
                  {top.lord} · {FIT_WORD[top.tone]}
                </small>
              </figcaption>
            </figure>
          </>
        )}
      </div>
    </section>
  );
}

function Options({ r }) {
  if (!r.options.length) return null;
  return (
    <Section id="vartani" title="बेहतर वर्तनियाँ" lead={`“${r.words[r.part]}” की वे वर्तनियाँ जिनका उच्चारण वही रहता है और जिनका अंक जन्म के अंकों से अधिक मेल खाता है। सबसे अनुकूल सबसे ऊपर है; बराबरी में वह पहले है जिसमें बदलाव सबसे छोटा है।`}>
      <ol className="nj-options">
        {r.options.map((o, i) => (
          <li className="kd-card nj-option" key={o.name}>
            <header>
              <span className="nj-option__rank kd-num" aria-hidden="true">
                {i + 1}
              </span>
              <h3>{o.name}</h3>
              <span className={CHIP[o.tone]}>
                नामांक {o.n} · {FIT_WORD[o.tone]}
              </span>
            </header>
            <Letters words={o.letters} />
            <ul className="nj-changes">
              {o.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="kd-small">
              जोड़ <b className="kd-num">{r.now.total}</b> से <b className="kd-num">{o.total}</b> · नामांक <b className="kd-num">{r.now.n}</b> से <b className="kd-num">{o.n}</b> ({o.lord})
            </p>
            <Fold label="इस अंक का पूरा तोल">
              <FitLines lines={o.lines} />
            </Fold>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Initials({ r }) {
  if (!r.initials.length) return null;
  return (
    <Section id="akshar" title="एक अक्षर जोड़कर" lead="वर्तनी बदले बिना नाम के साथ एक अक्षर जोड़ने से भी जोड़ बदल जाता है, जैसे पिता या माता के नाम का पहला अक्षर। नीचे वे अक्षर हैं जिन्हें जोड़ने पर नामांक अनुकूल हो जाता है।">
      <div className="kd-tiles nj-auto">
        {r.initials.map((x) => (
          <div className="kd-tile" key={x.letter}>
            <span>
              {x.letter}. {r.name}
            </span>
            <b className="kd-num">
              {x.total} → {x.n}
            </b>
            <small>{x.compound ? `संयुक्त अंक ${x.compound.n} (${x.compound.kind})` : "अनुकूल नामांक"}</small>
          </div>
        ))}
      </div>
      <p className="kd-small">अक्षर वही जोड़ें जिसका आपके नाम से सचमुच संबंध हो। केवल अंक के लिए जोड़ा गया अक्षर काग़ज़ों में उलझन पैदा करता है।</p>
    </Section>
  );
}

export default function NaamSudhar() {
  const start = useLocation().state;
  const q = useAsk("sudhar");
  const [typed, setTyped] = useState(start || { name: "", date: "" });
  const [part, setPart] = useState(0);
  const words = wordsOf(typed.name);
  const at = Math.min(part, Math.max(0, words.length - 1));
  const r = q.result;
  return (
    <NaamShell at="sudhar" title="नाम सुधार">
      <NameDateForm q={q} start={start} title="नाम सुधार" go="वर्तनी जाँचें" more={{ part: at }} onChange={setTyped} lead="अभी जो नाम चल रहा है, उसकी अंग्रेज़ी वर्तनी जन्म के अंकों से कितना मेल खाती है; और उच्चारण वही रखते हुए कौन-सी वर्तनी, या कौन-सा जोड़ा हुआ अक्षर, उसे अधिक अनुकूल बनाता है।">
        {words.length > 1 && (
          <div className="kd-field kd-field--all">
            <span id="nj-part">किस शब्द की वर्तनी बदली जा सकती है</span>
            <div className="kd-seg" role="group" aria-labelledby="nj-part">
              {words.map((w, i) => (
                <button key={`${w}${i}`} type="button" aria-pressed={at === i} onClick={() => setPart(i)}>
                  {w}
                </button>
              ))}
            </div>
            <small className="kd-field__help">प्रायः अपना नाम बदला जाता है; उपनाम परिवार का होता है, उसे वैसा ही रहने दिया जाता है।</small>
          </div>
        )}
      </NameDateForm>
      {r && (
        <Answer of={r}>
          <Hero r={r} />
          <Section id="abhi" title="अभी की वर्तनी" lead="हर अक्षर का अंक (कैल्डियन पद्धति), शब्दों का जोड़, और वह जोड़ जन्म के अंकों के साथ कैसा बैठता है।">
            <div className="kd-card">
              <Letters words={r.now.letters} />
              <p className="nj-total">
                कुल जोड़ <b className="kd-num">{r.now.total}</b> → नामांक <b className="kd-num">{r.now.n}</b> ({r.now.lord}) <span className={CHIP[r.now.tone]}>{FIT_WORD[r.now.tone]}</span>
              </p>
              <FitLines lines={r.now.lines} />
            </div>
            {r.best.length > 0 && (
              <div className="kd-tiles nj-auto">
                {r.best.map((b) => (
                  <div className="kd-tile" key={b.n}>
                    <span>आपके लिए अनुकूल नामांक</span>
                    <b className="kd-num">{b.n}</b>
                    <small>{b.lord}: मूलांक और भाग्यांक दोनों से मेल</small>
                  </div>
                ))}
              </div>
            )}
          </Section>
          <Options r={r} />
          <Initials r={r} />
          <p className="nj-go">
            <Link className="kd-link" to={adminPath("/ank-jyotish")} state={{ name: r.name, date: isoOf(r.birth.ymd) }}>
              इसी नाम और तिथि का पूरा अंक ज्योतिष देखें →
            </Link>
          </p>
          <Notes notes={r.notes} />
        </Answer>
      )}
    </NaamShell>
  );
}
