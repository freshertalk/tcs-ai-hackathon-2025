// अंक ज्योतिष (numerology): a page of its own beside the Kundali (30 Dec 2026, the owner: "ek alag section kundali se
// alag banao Numerology ke liye").
//
// A name as it is written in English and a birth date go in; the server answers by arithmetic and table
// (server/jyotish/ank.js): the two birth numbers, the name's number letter by letter, the Lo Shu grid, what suits, and the
// personal years. Nothing is kept and no AI writes a word of it.
import React, { useId, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { adminPath } from "../paths";
import { AreaTowers } from "../kundali/Sky3D";
import { Section } from "../kundali/parts";
import { weekday } from "../kundali/jyotish";
import { Answer, CHIP, DatePick, FIT_WORD, FitLines, Letters, NaamShell, Notes, NumOrb, RIN, dateFrom, isoOf, useAsk, ymdOf } from "./shell";

const YEAR_WORD = { strong: "अनुकूल", mid: "सामान्य", low: "धैर्य का" };
const LINE_WORD = { full: "पूरी", part: "अधूरी", none: "खाली" };
const LINE_TONE = { full: "strong", part: "mid", none: "low" };
const list = (a) => (a.length ? a.join(", ") : "कोई नहीं");

/** The name and the date both pages of numbers ask for. `go` is what the button says; `more` goes to the server with them. */
export function NameDateForm({ q, title, lead, go, start, children = null, onChange = null, more = null }) {
  const id = useId();
  const [name, setName] = useState((start && start.name) || "");
  const [date, setDate] = useState(() => dateFrom(start && start.date));
  const ymd = ymdOf(date);
  const tell = (n, d) => onChange && onChange({ name: n, date: ymdOf(d) ? isoOf(ymdOf(d)) : "" });
  const submit = (e) => {
    e.preventDefault();
    if (q.busy) return undefined;
    const missing = [[name.trim(), "नाम"], [ymd, "जन्म तिथि"]].filter(([x]) => !x).map(([, n]) => n);
    if (missing.length) return q.fail(`यह भरना बाकी है: ${missing.join(", ")}।`);
    if (!weekday(ymd)) return q.fail("यह तारीख़ उस महीने में होती ही नहीं। दिन और महीना देख लें।");
    return q.ask({ name, date: isoOf(ymd), ...(more || {}) });
  };
  return (
    <form className="kd-form" onSubmit={submit} noValidate>
      <header className="kd-form__head">
        <h1>{title}</h1>
        <p className="kd-small">{lead}</p>
      </header>
      <fieldset className="kd-form__set" disabled={q.busy}>
        <legend>नाम और जन्म तिथि</legend>
        <div className="kd-form__grid">
          <div className="kd-field kd-field--wide">
            <label htmlFor={`${id}n`}>पूरा नाम (अंग्रेज़ी अक्षरों में, जैसा काग़ज़ों में लिखा है)</label>
            <input
              id={`${id}n`}
              value={name}
              maxLength={60}
              autoComplete="off"
              autoCapitalize="words"
              spellCheck={false}
              placeholder="जैसे: Aarav Sharma"
              onChange={(e) => {
                q.fail("");
                setName(e.target.value);
                tell(e.target.value, date);
              }}
            />
            <small className="kd-field__help">अंक अंग्रेज़ी वर्णमाला के अक्षरों से गिने जाते हैं, इसलिए वर्तनी वही लिखें जो चलन में है।</small>
          </div>
          <DatePick
            value={date}
            onChange={(d) => {
              q.fail("");
              setDate(d);
              tell(name, d);
            }}
          />
          {children}
        </div>
      </fieldset>
      {q.error && (
        <p className="kd-status kd-status--error" role="alert">
          {q.error}
        </p>
      )}
      <div className="kd-form__go">
        <button className="adm-btn adm-btn--solid" disabled={q.busy}>
          {q.busy ? "गणना हो रही है…" : go}
        </button>
      </div>
    </form>
  );
}

function Hero({ r }) {
  const fit = r.naam.fit;
  return (
    <section className="kd-hero nj-hero nj-hero--ank" aria-labelledby="nj-h">
      <div className="kd-hero__id">
        <p className="kd-eyebrow">अंक ज्योतिष</p>
        <h1 id="nj-h">{r.name}</h1>
        <p className="kd-hero__born">जन्म {r.birth.text}</p>
        <p>{r.both.text}</p>
        <p>
          <span className={CHIP[fit.tone]}>नाम {FIT_WORD[fit.tone]}</span> नाम का जोड़ {fit.total} और नामांक {fit.n} ({fit.lord}) है।
        </p>
      </div>
      <div className="nj-orbs">
        {[["मूलांक", r.mool.n, r.mool.lord, "mid"], ["भाग्यांक", r.bhagya.n, r.bhagya.lord, "mid"], ["नामांक", fit.n, fit.lord, fit.tone]].map(([k, n, lord, tone]) => (
          <figure key={k}>
            <NumOrb n={n} tone={tone} label={k} />
            <figcaption>
              <b>{k}</b>
              <small>{lord}</small>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function NumberCard({ k, how, x }) {
  return (
    <article className="kd-card nj-num">
      <header>
        <span className="nj-num__n kd-num" aria-hidden="true">
          {x.n}
        </span>
        <div>
          <h3>
            {k} {x.n} · {x.lord}
          </h3>
          <p className="kd-small">{how}</p>
        </div>
      </header>
      <p>
        <b>{x.word}।</b> {x.nature}
      </p>
      <dl className="kd-dl">
        {[["गुण", x.strengths], ["ध्यान रखें", x.care], ["अनुकूल कार्यक्षेत्र", x.work], ["मित्र अंक", list(x.friends)], ["सम अंक", list(x.even)], ["विरोधी अंक", list(x.against)], ["शुभ दिन · रंग", `${x.day} · ${x.colour}`], ["देवता · मंत्र", `${x.deity} · ${x.mantra}`]].map(([a, b]) => (
          <div key={a}>
            <dt>{a}</dt>
            <dd>{b}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function Naam({ r, state }) {
  const n = r.naam;
  return (
    <Section id="naamank" title="नाम का अंक" lead="हर अक्षर का एक अंक है (कैल्डियन पद्धति, जिसमें 9 किसी अक्षर को नहीं दिया जाता)। अक्षरों का जोड़ नाम का संयुक्त अंक है और उसे एक अंक तक जोड़ने पर नामांक बनता है।">
      <div className="kd-card">
        <Letters words={n.words} />
        <p className="nj-total">
          कुल जोड़ <b className="kd-num">{n.fit.total}</b> → नामांक <b className="kd-num">{n.fit.n}</b> ({n.fit.lord}) <span className={CHIP[n.fit.tone]}>{FIT_WORD[n.fit.tone]}</span>
        </p>
        <FitLines lines={n.fit.lines} />
        <p>
          <b>नामांक {n.number.n} का स्वभाव:</b> {n.number.nature}
        </p>
        {n.fit.tone !== "strong" && (
          <p className="nj-go">
            <Link className="kd-link" to={adminPath("/naam-sudhar")} state={state}>
              इस नाम की ऐसी वर्तनी देखें जिसका अंक अधिक अनुकूल हो →
            </Link>
          </p>
        )}
      </div>
      <div className="kd-tiles nj-three">
        <div className="kd-tile">
          <span>पाइथागोरस अंक</span>
          <b className="kd-num">
            {n.pytha.n}
            {n.pytha.master ? ` (${n.pytha.master})` : ""}
          </b>
          <small>{n.pytha.text}</small>
        </div>
        <div className="kd-tile">
          <span>हृदय की इच्छा</span>
          <b className="kd-num">{n.soul.n}</b>
          <small>{n.soul.text}</small>
        </div>
        <div className="kd-tile">
          <span>बाहरी छवि</span>
          <b className="kd-num">{n.outer.n}</b>
          <small>{n.outer.text}</small>
        </div>
      </div>
    </Section>
  );
}

function LoShu({ g }) {
  return (
    <Section id="loshu" title="लो शू ग्रिड" lead="जन्म तिथि के अंक नौ खानों के इस वर्ग में अपनी-अपनी जगह रखे जाते हैं। जो अंक है, उसका गुण सहज मिलता है; जो नहीं है, उस पर अभ्यास से काम करना होता है।">
      <div className="kd-grid2">
        <div className="kd-card">
          <div className="nj-board" role="img" aria-label={`लो शू ग्रिड: ${g.grid.flat().map((c) => `${c.n} ${c.count ? `${c.count} बार` : "नहीं है"}`).join(", ")}`}>
            <div className="nj-board__grid" aria-hidden="true">
              {g.grid.flat().map((c) => (
                <span key={c.n} className={`nj-cell${c.count ? " is-on" : " is-off"}`} style={{ "--c": Math.min(3, c.count) }}>
                  <b>{c.count ? String(c.n).repeat(Math.min(4, c.count)) : c.n}</b>
                </span>
              ))}
            </div>
          </div>
          <p className="kd-small">उठे हुए खाने वे अंक हैं जो जन्म तिथि में हैं; जितनी बार अंक आया, खाना उतना ऊँचा। धुँधले खाने अनुपस्थित अंक हैं। तिथि के अंकों के साथ {g.added.length === 2 ? "मूलांक और भाग्यांक" : "भाग्यांक"} भी रखा गया है; कुछ पद्धतियाँ मूलांक को हर स्थिति में जोड़ती हैं।</p>
        </div>
        <div className="kd-card">
          <h3>रेखाएँ</h3>
          <ul className="nj-rows">
            {g.lines.map((l) => (
              <li key={l.name}>
                <span className={CHIP[LINE_TONE[l.state]]}>{LINE_WORD[l.state]}</span>
                <span>
                  <b>
                    {l.name} ({l.nums.join("-")})
                  </b>{" "}
                  {l.text.split(": ").slice(1).join(": ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {(g.missing.length > 0 || g.repeats.length > 0) && (
        <div className="kd-grid2">
          {g.missing.length > 0 && (
            <div className="kd-card">
              <h3>जो अंक नहीं हैं</h3>
              <ul className="nj-rows">
                {g.missing.map((m) => (
                  <li key={m.n}>
                    <span className="nj-rows__n kd-num">{m.n}</span>
                    <span>
                      <b>{m.lord}:</b> {m.text}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {g.repeats.length > 0 && (
            <div className="kd-card">
              <h3>जो अंक एक से अधिक बार हैं</h3>
              <ul className="nj-rows">
                {g.repeats.map((m) => (
                  <li key={m.n}>
                    <span className="nj-rows__n kd-num">{m.n}</span>
                    <span>{m.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function Lucky({ l }) {
  return (
    <Section id="shubh" title="क्या अनुकूल है" lead="मूलांक और भाग्यांक के स्वामी ग्रहों से जो अंक, दिन, रंग और रत्न जुड़े हैं।">
      <div className="kd-tiles nj-auto">
        <div className="kd-tile">
          <span>शुभ अंक</span>
          <b className="kd-num">{list(l.numbers)}</b>
          <small>तारीख़, गाड़ी या मकान के अंक चुनते समय</small>
        </div>
        <div className="kd-tile">
          <span>जिन अंकों से बचें</span>
          <b className="kd-num">{list(l.care)}</b>
          <small>जो दोनों जन्म अंकों के विरोधी हैं</small>
        </div>
        <div className="kd-tile">
          <span>शुभ दिन</span>
          <b>{l.days.join(", ")}</b>
          <small>नए काम के आरंभ के लिए</small>
        </div>
        <div className="kd-tile">
          <span>शुभ रंग</span>
          <b>{l.colours.join("; ")}</b>
          <small className="nj-swatches" aria-hidden="true">
            {l.hex.map((h) => (
              <i key={h} style={{ background: h }} />
            ))}
          </small>
        </div>
        <div className="kd-tile">
          <span>रत्न</span>
          <b>{l.gems.join(", ")}</b>
          <small>रत्न कुंडली दिखाकर, योग्य ज्योतिषी की सलाह से ही पहनें</small>
        </div>
        <div className="kd-tile">
          <span>मंत्र</span>
          <b>{l.mantra}</b>
          <small>मूलांक के स्वामी का</small>
        </div>
      </div>
    </Section>
  );
}

function Years({ t }) {
  const now = t.now;
  return (
    <Section id="varsh" title="व्यक्तिगत वर्ष" lead="जन्म के दिन और महीने को चालू वर्ष से जोड़ने पर उस वर्ष का अंक बनता है। नौ वर्षों का एक चक्र चलता है: 1 आरंभ का वर्ष है और 9 समापन का।">
      <div className="kd-card">
        <h3>
          {now.year}: व्यक्तिगत वर्ष {now.n} · {now.word} <span className={CHIP[now.tone]}>{YEAR_WORD[now.tone]}</span>
        </h3>
        <p>{now.text}</p>
        <ol className="nj-months" aria-label={`${now.year} के बारह महीने`}>
          {now.months.map((m) => (
            <li key={m.m} className={`nj-month nj-month--${m.tone}${m.now ? " is-now" : ""}`} title={m.word} aria-current={m.now ? "true" : undefined}>
              <small>{m.name}</small>
              <b className="kd-num">{m.n}</b>
              <span>{m.word}</span>
            </li>
          ))}
        </ol>
        <p className="kd-small">हर महीने का अंक वर्ष के अंक में महीने की संख्या जोड़कर बनता है। आज का व्यक्तिगत दिन अंक {t.day} है।</p>
      </div>
      <div className="kd-card">
        <h3>आने वाले नौ वर्ष</h3>
        <div className="kd-grid2 kd-vyears">
          <AreaTowers areas={t.ahead.map((y) => ({ id: String(y.year), title: `${y.year}: व्यक्तिगत वर्ष ${y.n}, ${y.word}`, value: y.value, show: y.n, short: String(y.year).slice(2), tone: y.tone }))} tone={() => "mid"} press={false} />
          <p className="kd-small">स्तंभ की ऊँचाई बताती है कि उस वर्ष का अंक मूलांक और भाग्यांक के कितना अनुकूल है; ऊपर लिखा अंक उस वर्ष का व्यक्तिगत वर्ष अंक है। ऊँचा स्तंभ सहज वर्ष है, नीचा स्तंभ अधिक धैर्य और योजना का।</p>
        </div>
        <ol className="kd-rin__rows">
          {t.ahead.map((y) => (
            <li key={y.year} className={`kd-rin__row kd-rin__row--${RIN[y.tone]}`}>
              <span className="kd-rin__kind">
                <span className="kd-num">{y.n}</span> · {YEAR_WORD[y.tone]}
              </span>
              <b className="kd-num">{y.year}</b>
              <small>
                {y.word} · {y.lord}
              </small>
              <span className="kd-rin__why">{y.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  );
}

export default function AnkJyotish() {
  const start = useLocation().state;
  const q = useAsk("ank");
  const [typed, setTyped] = useState(start || null);
  const r = q.result;
  return (
    <NaamShell at="ank" title="अंक ज्योतिष">
      <NameDateForm q={q} start={start} title="अंक ज्योतिष" go="अंक देखें" onChange={setTyped} lead="नाम और जन्म तिथि से मूलांक, भाग्यांक, नामांक, लो शू ग्रिड, अनुकूल दिन-रंग-रत्न और आने वाले वर्षों का अंक। यह कुंडली से अलग पद्धति है और केवल गणित और तालिका से निकलती है।" />
      {r && (
        <Answer of={r}>
          <Hero r={r} />
          <Section id="janmank" title="मूलांक और भाग्यांक" lead="मूलांक जन्म की तारीख़ का अंक है: स्वभाव और रोज़ का व्यवहार। भाग्यांक पूरी जन्म तिथि का अंक है: जीवन की दिशा और अवसर।">
            <div className="kd-grid2">
              <NumberCard k="मूलांक" how={`जन्म की तारीख़ ${r.birth.ymd[2]} का अंक`} x={r.mool} />
              <NumberCard k="भाग्यांक" how={`पूरी तिथि ${r.birth.text} के अंकों का जोड़`} x={r.bhagya} />
            </div>
          </Section>
          <Naam r={r} state={typed || { name: r.name, date: isoOf(r.birth.ymd) }} />
          <LoShu g={r.loshu} />
          <Lucky l={r.lucky} />
          <Years t={r.time} />
          <Notes notes={[r.note, "रत्न, दान या कोई बड़ा निर्णय केवल अंक देखकर न करें। यह पृष्ठ सोचने में सहायता के लिए है, किसी फल का निश्चित कथन नहीं।", "यहाँ भरा हुआ नाम और जन्म तिथि सहेजे नहीं जाते और किसी एआई को नहीं भेजे जाते।"]} />
        </Answer>
      )}
    </NaamShell>
  );
}
