// नामकरण: a child's name from the birth details. A page of its own beside the Kundali (30 Dec 2026, the owner: "chhote
// bachcho ka naamkaran unke birth details ke aadhaar par (alag section kundali se alag)").
//
// The form asks what the syllable needs: boy or girl, the date, the time and the place. The server finds the Moon's
// nakshatra and quarter and answers with the syllable, the names under it, the name in mind tested, and the days for the
// ceremony (server/jyotish/naam.js). A child's details are not kept anywhere, and no AI sees them.
import React, { useId, useState } from "react";
import { MoonRing } from "../kundali/Sky3D";
import { PlacePick } from "../kundali/BirthForm";
import { Rows, Section } from "../kundali/parts";
import { hindiDate, sayTime, weekday } from "../kundali/jyotish";
import { Answer, CHIP, DatePick, FIT_WORD, FitLines, NaamShell, Notes, TimePick, isoOf, timeOf, useAsk, ymdOf } from "./shell";

const WHO = [["पुरुष", "बालक"], ["स्त्री", "बालिका"], ["अन्य", "दोनों"]];
const FOR = { पुरुष: "बालक", स्त्री: "बालिका" };
const ORD = { 11: "ग्यारहवाँ दिन", 12: "बारहवाँ दिन" };

function Form({ q }) {
  const id = useId();
  const [v, setV] = useState({ gender: "", date: { d: "", m: "", y: "" }, time: { hh: "", mm: "", half: "" }, kind: "exact", place: null, surname: "", idea: "", ideaEn: "" });
  const set = (x) => {
    q.fail("");
    setV((o) => ({ ...o, ...x }));
  };
  const ymd = ymdOf(v.date);
  const time = v.kind === "unknown" ? "" : timeOf(v.time);
  const day = ymd ? weekday(ymd) : "";
  const submit = (e) => {
    e.preventDefault();
    if (q.busy) return undefined;
    const missing = [[v.gender, "बालक या बालिका"], [ymd, "जन्म तिथि"], [v.kind === "unknown" || time, "जन्म समय"], [v.place, "जन्म स्थान"]].filter(([x]) => !x).map(([, n]) => n);
    if (missing.length) return q.fail(`यह भरना बाकी है: ${missing.join(", ")}।`);
    if (!day) return q.fail("यह तारीख़ उस महीने में होती ही नहीं। दिन और महीना देख लें।");
    return q.ask({ gender: v.gender, date: isoOf(ymd), time, timeKind: v.kind, place: v.place, surname: v.surname, idea: v.idea, ideaEn: v.ideaEn });
  };
  return (
    <form className="kd-form" onSubmit={submit} noValidate>
      <header className="kd-form__head">
        <h1>शिशु का नामकरण</h1>
        <p className="kd-small">जन्म के समय चंद्रमा जिस नक्षत्र के जिस चरण में होता है, उसी का अक्षर नाम का पहला अक्षर होता है। जन्म का विवरण भरें: अक्षर, उससे बनने वाले नाम और नामकरण के शुभ दिन यहीं मिलेंगे।</p>
      </header>
      <fieldset className="kd-form__set" disabled={q.busy}>
        <legend>1 · शिशु के जन्म का विवरण</legend>
        <div className="kd-form__grid">
          <div className="kd-field kd-field--wide">
            <span id={`${id}g`}>नाम किसके लिए</span>
            <div className="kd-seg" role="group" aria-labelledby={`${id}g`}>
              {WHO.map(([g, n]) => (
                <button key={g} type="button" aria-pressed={v.gender === g} onClick={() => set({ gender: g })}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div className="kd-field">
            <span id={`${id}k`}>समय कितना पक्का है</span>
            <div className="kd-seg" role="group" aria-labelledby={`${id}k`}>
              {[["exact", "पक्का"], ["about", "लगभग"], ["unknown", "पता नहीं"]].map(([k, n]) => (
                <button key={k} type="button" aria-pressed={v.kind === k} onClick={() => set({ kind: k })}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <DatePick value={v.date} onChange={(date) => set({ date })} />
          {v.kind !== "unknown" && <TimePick value={v.time} onChange={(t) => set({ time: t })} />}
          <PlacePick value={v.place} credit="स्थान सूची: GeoNames (CC BY 4.0)" onChange={(place) => set({ place })} />
        </div>
        {(day || time) && (
          <p className="kd-form__echo" role="status">
            {day ? `${hindiDate(ymd)}, ${day}` : ""}
            {day && time ? " · " : ""}
            {time ? sayTime(time) : ""}
          </p>
        )}
        {v.kind === "unknown" && <p className="kd-form__echo">समय के बिना उस दिन के सभी चरणों के अक्षर दिए जाएँगे, हर एक के घंटों के साथ।</p>}
      </fieldset>
      <fieldset className="kd-form__set" disabled={q.busy}>
        <legend>2 · इच्छा हो तो</legend>
        <div className="kd-form__grid nj-three">
          <div className="kd-field">
            <label htmlFor={`${id}s`}>उपनाम (अंग्रेज़ी में)</label>
            <input id={`${id}s`} value={v.surname} maxLength={40} autoComplete="off" placeholder="जैसे: Sharma" onChange={(e) => set({ surname: e.target.value })} />
            <small className="kd-field__help">भरने पर हर नाम का नामांक उपनाम सहित गिना जाएगा।</small>
          </div>
          <div className="kd-field">
            <label htmlFor={`${id}i`}>सोचा हुआ नाम (हिंदी में)</label>
            <input id={`${id}i`} value={v.idea} maxLength={40} autoComplete="off" lang="hi" placeholder="जैसे: माधव" onChange={(e) => set({ idea: e.target.value })} />
            <small className="kd-field__help">यह नाम जन्म के अक्षर से मिलता है या नहीं, बताया जाएगा।</small>
          </div>
          <div className="kd-field">
            <label htmlFor={`${id}e`}>उसकी अंग्रेज़ी वर्तनी</label>
            <input id={`${id}e`} value={v.ideaEn} maxLength={40} autoComplete="off" placeholder="जैसे: Madhav" onChange={(e) => set({ ideaEn: e.target.value })} />
            <small className="kd-field__help">इससे उस नाम का नामांक निकलेगा।</small>
          </div>
        </div>
      </fieldset>
      {q.error && (
        <p className="kd-status kd-status--error" role="alert">
          {q.error}
        </p>
      )}
      <div className="kd-form__go">
        <button className="adm-btn adm-btn--solid" disabled={q.busy}>
          {q.busy ? "गणना हो रही है…" : "अक्षर और नाम देखें"}
        </button>
      </div>
    </form>
  );
}

function Hero({ r }) {
  const row = Object.fromEntries(r.rows);
  const letters = r.moon.akshar.split(", ");
  const tiles = [
    ["चंद्र राशि", row["चंद्र राशि"]],
    ["नक्षत्र", row["नक्षत्र"]],
    r.birth.known ? ["चरण", `${r.moon.pada} (${r.moon.deg})`] : ["उस दिन के चरण", `${letters.length}`],
    ...(row["गण"] ? [["गण · नाड़ी", `${row["गण"]} · ${row["नाड़ी"]}`]] : []),
    ["मूलांक · भाग्यांक", `${r.numbers.mool} · ${r.numbers.bhagya}`],
    ["जन्म वार", row["जन्म वार"]],
  ];
  return (
    <section className="kd-hero nj-hero" aria-labelledby="nj-h">
      <div className="kd-hero__id">
        <p className="kd-eyebrow">नामकरण</p>
        <div className="nj-akshar">
          <div className={`nj-coins${letters.length > 1 ? " nj-coins--many" : ""}`} aria-hidden="true">
            {letters.map((a, i) => (
              <span className="nj-coin" key={a} style={{ "--i": i }}>
                <b>{a}</b>
              </span>
            ))}
          </div>
          <div className="nj-akshar__say">
            <h1 id="nj-h">{r.birth.known ? `नाम का अक्षर “${r.moon.akshar}”` : `संभावित अक्षर: ${r.moon.akshar}`}</h1>
            <p className="kd-hero__sub">{r.birth.known ? `${r.moon.nakName} नक्षत्र, चरण ${r.moon.pada} · ${r.moon.signName} राशि` : `${row["नक्षत्र"]} नक्षत्र · ${row["चंद्र राशि"]} राशि`}</p>
            <p className="kd-hero__born">{r.birth.text}</p>
            {r.birth.known && (
              <p className="kd-small">
                चंद्रमा इस चरण में {r.moon.from} से {r.moon.to} तक रहा।
              </p>
            )}
          </div>
        </div>
        <div className="kd-tiles">
          {tiles.map(([k, val]) => (
            <div className="kd-tile" key={k}>
              <span>{k}</span>
              <b>{val}</b>
            </div>
          ))}
        </div>
      </div>
      <figure className="kd-vhero__fig">
        <MoonRing a={r.moon.lon} />
        <figcaption className="kd-small">राशि चक्र और 27 नक्षत्रों पर जन्म का चंद्रमा (सुनहरा बिंदु){r.birth.known ? "" : ": दोपहर 12 बजे की स्थिति"}</figcaption>
      </figure>
    </section>
  );
}

function Idea({ idea }) {
  return (
    <section className="kd-card nj-idea" aria-label="सोचा हुआ नाम">
      <h3>
        सोचा हुआ नाम: {idea.hi || idea.en}
        {idea.hi && idea.en ? ` (${idea.en})` : ""}
      </h3>
      {idea.akshar && (
        <p>
          <span className={CHIP[idea.akshar.tone]}>अक्षर</span> {idea.akshar.text}
        </p>
      )}
      {idea.number && (
        <>
          <p>
            <span className={CHIP[idea.number.tone]}>
              नामांक {idea.number.n} · {FIT_WORD[idea.number.tone]}
            </span>{" "}
            नाम का जोड़ {idea.number.total}, नामांक {idea.number.n} ({idea.number.lord})।
          </p>
          <FitLines lines={idea.number.lines} />
        </>
      )}
    </section>
  );
}

function Names({ r }) {
  const [only, setOnly] = useState(false);
  const both = r.birth.gender === "अन्य";
  const shown = (names) => (only ? names.filter((n) => n.tone === "strong") : names);
  const good = r.rings.reduce((a, g) => a + g.syllables.reduce((s, y) => s + y.names.filter((n) => n.tone === "strong").length, 0), 0);
  return (
    <Section id="naam" title="नाम के सुझाव" lead={r.numbers.text}>
      <div className="kd-seg nj-only" role="group" aria-label="कौन-से नाम दिखें">
        <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>
          सभी नाम ({r.total})
        </button>
        <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>
          केवल अनुकूल नामांक वाले ({good})
        </button>
      </div>
      {r.rings.map((g) => (
        <article className={`kd-card nj-ring nj-ring--${g.key}`} key={g.key}>
          <h3>{g.title}</h3>
          <p className="kd-small">{g.note}</p>
          {g.syllables.map((s) => {
            const names = shown(s.names);
            return (
              <div className="nj-syl" key={s.akshar}>
                <p className="nj-syl__head">
                  <span className="nj-syl__a" aria-hidden="true">
                    {s.akshar}
                  </span>
                  <b>
                    “{s.akshar}” · {s.where}
                  </b>
                  {s.span && <small>{s.span}</small>}
                </p>
                {names.length ? (
                  <ul className="nj-names">
                    {names.map((n) => (
                      <li className="nj-name" key={`${n.for}${n.hi}`}>
                        <b>{n.hi}</b>
                        <span className="nj-name__en">
                          {n.en}
                          {both ? ` · ${FOR[n.for]}` : ""}
                        </span>
                        <small>{n.meaning}</small>
                        <span className={CHIP[n.tone]} title={`नाम का जोड़ ${n.total}${n.compound ? `, संयुक्त अंक ${n.compound.n} (${n.compound.kind})` : ""}`}>
                          नामांक {n.n} · {FIT_WORD[n.tone]}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="kd-small nj-syl__none">{s.names.length ? "इस अक्षर के नामों में अनुकूल नामांक वाला कोई नहीं है; “सभी नाम” चुनकर देखें।" : "इस अक्षर से प्रचलित नाम इस सूची में नहीं हैं। ऐसे अक्षर पर नक्षत्र या राशि के दूसरे अक्षर से नाम रखा जाता है।"}</p>
                )}
              </div>
            );
          })}
        </article>
      ))}
    </Section>
  );
}

function Sanskar({ s }) {
  return (
    <Section id="sanskar" title="नामकरण संस्कार के दिन" lead={s.text}>
      <div className="kd-card">
        <div className="kd-tiles nj-two">
          {s.days.map((d) => (
            <div className="kd-tile" key={d.n}>
              <span>{ORD[d.n]}</span>
              <b className="kd-num">{d.date}</b>
              <small>{d.vara}</small>
            </div>
          ))}
        </div>
        {s.good.length > 0 && (
          <>
            <h3 className="nj-h3">आगे के शुभ दिन</h3>
            <ol className="kd-rin__rows">
              {s.good.map((d) => (
                <li key={d.d} className="kd-rin__row kd-rin__row--ok">
                  <span className="kd-rin__kind">{d.vara}</span>
                  <b className="kd-num">{d.date}</b>
                  <small>सूर्योदय {d.rise}</small>
                  <span className="kd-rin__why">
                    {d.nak} नक्षत्र · {d.tithi}
                    {d.tara ? ` · शिशु के नक्षत्र से ${d.tara} तारा` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        <p className="kd-small">{s.rule}</p>
      </div>
    </Section>
  );
}

export default function Naamkaran() {
  const q = useAsk("naamkaran");
  const r = q.result;
  return (
    <NaamShell at="naamkaran" title="नामकरण">
      <Form q={q} />
      {r && (
        <Answer of={r}>
          <Hero r={r} />
          {r.cautions.length > 0 && (
            <div className="kd-cautions">
              {r.cautions.map((c) => (
                <article className="kd-card kd-caution" key={c.title}>
                  <h3>{c.title}</h3>
                  <p>{c.text}</p>
                </article>
              ))}
            </div>
          )}
          {r.idea && <Idea idea={r.idea} />}
          <Names r={r} />
          <Sanskar s={r.sanskar} />
          <Section id="janm" title="जन्म का पंचांग विवरण" lead="नाम के अक्षर के साथ ये बातें भी जन्म के चंद्रमा से निकलती हैं। पूरी कुंडली “जन्म कुंडली” पृष्ठ पर बनती है।">
            <div className="kd-card">
              <Rows rows={r.rows} />
            </div>
          </Section>
          <Notes notes={r.notes} />
        </Answer>
      )}
    </NaamShell>
  );
}
