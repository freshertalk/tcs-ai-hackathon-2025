// वर्षफल: the year that holds today read in full, the ten years after it, and the next thirty days (30 Dec 2026, the owner:
// "vistrit varshfal, aane wale samay etc bhi add kro … 3D use kro").
//
// Everything shown is worked out on the server by calculation and rule (server/jyotish/varsh.js): the moment the Sun comes
// back to its birth degree, the chart of that moment, the Muntha, the five that hold office, the year's own dasha, the twelve
// months, each year's weight and each day's two strengths. Nothing here is written by an AI. Whatever is pressed explains
// itself in the page's sheet ("varsh:…"), as on the rest of the page.
import React from "react";
import { AreaTowers, Orb, SkyChart } from "./Sky3D";
import { Section, isoOf } from "./parts";
import { about } from "./Explain";
import { ORDINALS, PLANETS, signName, todayYmd } from "./jyotish";

const CHIP = { strong: "kd-chip kd-chip--ok", mid: "kd-chip kd-chip--off", low: "kd-chip kd-chip--warn" };
const WORD = { strong: "अनुकूल", mid: "मिश्रित", low: "सावधानी" };
const DAY_WORD = { strong: "शुभ", mid: "सामान्य", low: "सावधानी" };
const RIN = { strong: "ok", mid: "mid", low: "warn" }; // the page's three edge colours
const dayOf = (iso) => Number(iso.slice(8));
const days = (m) => Math.max(1, (Date.parse(m.to) - Date.parse(m.from)) / 864e5); // a span's share of the year's line
const MONTHS = ["जन", "फ़र", "मार्च", "अप्रै", "मई", "जून", "जुला", "अग", "सितं", "अक्टू", "नवं", "दिसं"];

/** The next thirty days as a month's sheet: a day's colour is its two strengths together. */
function Days({ days }) {
  const lead = (new Date(`${days[0].d}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday first
  const count = (t) => days.filter((d) => d.tone === t).length;
  return (
    <Section id="din" title="अगले तीस दिन — शुभ दिन" lead="हर दिन को दो बलों से देखा गया है: तारा बल (जन्म नक्षत्र से उस दिन का नक्षत्र) और चंद्र बल (जन्म राशि से चंद्र का स्थान)।">
      <div className="kd-card" {...about("varsh:tara", "शुभ दिन कैसे निकले")}>
        <ul className="kd-rin__sum">
          <li className="kd-rin__sum--ok">
            <b className="kd-num">{count("strong")}</b> शुभ दिन
          </li>
          <li>
            <b className="kd-num">{count("mid")}</b> सामान्य
          </li>
          <li className="kd-rin__sum--warn">
            <b className="kd-num">{count("low")}</b> सावधानी के
          </li>
        </ul>
        <ol className="kd-cal" style={{ "--lead": lead }}>
          {["सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि", "रवि"].map((d) => (
            <li key={d} className="kd-cal__h" aria-hidden="true">
              {d}
            </li>
          ))}
          {days.map((d, i) => (
            <li key={d.d} className={`kd-cal__d kd-cal__d--${d.tone}${i ? "" : " is-now"}`} title={`${d.v} · ${d.nak} नक्षत्र · ${d.tara} तारा · चंद्र जन्म राशि से ${ORDINALS[d.ch - 1]}`}>
              <b className="kd-num">
                {dayOf(d.d)}
                {(i === 0 || dayOf(d.d) === 1) && <small> {MONTHS[Number(d.d.slice(5, 7)) - 1]}</small>}
                <i> {d.v.replace("वार", "")}</i>
              </b>
              <span>{d.nak}</span>
              <small>
                {d.ch === 8 ? "चंद्राष्टम" : d.tara} · {DAY_WORD[d.tone]}
              </small>
            </li>
          ))}
        </ol>
        <p className="kd-small">शुभ दिन नए काम, यात्रा, बातचीत और ख़रीद के लिए हैं; सावधानी के दिन बड़े आरंभ टालें। यह सामान्य दिनों की छँटाई है; विवाह या गृहप्रवेश का मुहूर्त पंचांग के पूरे विचार से निकलता है।</p>
      </div>
    </Section>
  );
}

/** The ten years ahead: pillars as tall as each year's weight, and a line for each. */
function Years({ years, known }) {
  const by = (sign) => years.reduce((at, y, i) => ((y.score - years[at].score) * sign > 0 ? i : at), 0);
  const [best, hard] = [by(1), by(-1)];
  const count = (t) => years.filter((y) => y.tone === t).length;
  return (
    <Section id="dashak" title="आने वाले दस वर्ष" lead={known ? "हर वर्ष का अंक उस वर्ष की दशा, मुंथा, वर्ष लग्नेश और शनि-गुरु के गोचर से बना है। किसी वर्ष को दबाएँ: उसका पूरा वर्षफल खुलेगा।" : "हर वर्ष का अंक उस वर्ष की दशा और शनि-गुरु के गोचर से बना है। किसी वर्ष को दबाएँ: उसका विवरण खुलेगा।"}>
      <div className="kd-card">
        <div className="kd-grid2 kd-vyears">
          <AreaTowers areas={years.map((y, i) => ({ id: String(i), title: `${y.y} (आयु का ${y.age}वाँ वर्ष)`, value: y.score, short: y.y.slice(2), tone: y.tone, about: `varsh:${i}` }))} tone={() => "mid"} />
          <div className="kd-tiles">
            {[["सबसे अनुकूल वर्ष", best], ["सबसे अधिक ध्यान का वर्ष", hard]].map(([k, i]) => (
              <div className="kd-tile" key={k} {...about(`varsh:${i}`, k)}>
                <span>{k}</span>
                <b className="kd-num">{years[i].y}</b>
                <small>
                  आयु का {years[i].age}वाँ वर्ष · अंक {years[i].score}
                </small>
              </div>
            ))}
            <div className="kd-tile">
              <span>दस वर्षों में</span>
              <b className="kd-num">
                {count("strong")} · {count("mid")} · {count("low")}
              </b>
              <small>अनुकूल · मिश्रित · सावधानी के</small>
            </div>
          </div>
        </div>
        <ol className="kd-rin__rows kd-vrows">
          {years.map((y, i) => (
            <li key={y.n} className={`kd-rin__row kd-rin__row--${RIN[y.tone]}`} {...about(`varsh:${i}`, `${y.y} का वर्षफल`)}>
              <span className="kd-rin__kind">
                <span className="kd-num">{y.score}</span> · {WORD[y.tone]}
              </span>
              <b className="kd-num">
                {y.y} · {y.age}वाँ वर्ष
              </b>
              <small>{y.when}</small>
              <span className="kd-rin__why">{y.line}</span>
            </li>
          ))}
        </ol>
        <p className="kd-small" {...about("varsh:ank", "अंक कैसे बना")}>
          70 या अधिक अनुकूल, 50 से 69 मिश्रित, उससे कम परिश्रम और सावधानी का वर्ष। अंक परंपरा की कसौटी है, भविष्य का निर्णय नहीं; कर्म और निर्णय फल को बदलते हैं। <span className="kd-link">अंक कैसे बना</span>
        </p>
      </div>
    </Section>
  );
}

export default function Varsh({ c }) {
  const v = c.varsh;
  const today = isoOf(todayYmd());
  const n = v.now;
  const running = (rows) => rows.findIndex((r, i) => r.from <= today && (i === rows.length - 1 || today < rows[i + 1].from));
  const [md, mn] = n ? [running(n.mudda), running(n.maas)] : [-1, -1];
  return (
    <>
      {n ? (
        <>
          <section className="kd-hero kd-vhero" id="kd-varshphal">
            <div className="kd-hero__id">
              <p className="kd-eyebrow">ताजिक वर्षफल · {n.when}</p>
              <h2 className="kd-vhero__h">{n.title}</h2>
              <div className="kd-vhero__sum">
                <Orb value={n.score} tone={n.tone} label="इस वर्ष का अंक" about="varsh:ank" />
                <div>
                  <span className={CHIP[n.tone]}>{n.word}</span>
                  <p>{n.muntha.text}</p>
                </div>
              </div>
              <div className="kd-tiles">
                <div className="kd-tile" {...about("varsh:pravesh", "वर्ष प्रवेश")}>
                  <span>वर्ष प्रवेश</span>
                  <b>{n.pravesh.at.split(", ").slice(0, 1)}</b>
                  <small>{n.pravesh.at.split(", ").slice(1).join(", ")}</small>
                </div>
                <div className="kd-tile" {...about("varsh:pravesh", "वर्ष लग्न")}>
                  <span>वर्ष लग्न</span>
                  <b>{signName(n.chart.lagna)}</b>
                  <small>{n.pravesh.din ? "दिन का प्रवेश" : "रात का प्रवेश"}</small>
                </div>
                <div className="kd-tile" {...about("varsh:muntha", "मुंथा")}>
                  <span>मुंथा</span>
                  <b>{signName(n.muntha.sign)}</b>
                  <small>
                    {ORDINALS[n.muntha.house - 1]} भाव · स्वामी {n.muntha.lord}
                  </small>
                </div>
                {md >= 0 && (
                  <div className="kd-tile" {...about("varsh:mudda", "मुद्दा दशा")}>
                    <span>अभी की मुद्दा दशा</span>
                    <b>{n.mudda[md].name}</b>
                    <small>{n.mudda[md].when.split(" – ")[1]} तक</small>
                  </div>
                )}
              </div>
              <div className="kd-vbar">
                <p className="kd-rin__k">वर्ष की समय-रेखा: नौ मुद्दा दशाएँ{md >= 0 ? ` · आज ${n.mudda[md].name} की` : ""}</p>
                <div className="kd-rin__bar">
                  {n.mudda.map((m, i) => (
                    <button type="button" key={m.lord} className={`kd-rin__seg kd-rin__seg--${RIN[m.tone]}${i === md ? " is-now" : ""}`} style={{ flexGrow: days(m) }} data-about="varsh:mudda" aria-label={`${m.name}: ${m.when}, ${WORD[m.tone]}। अर्थ जानें`} title={`${m.name} · ${m.when} · ${WORD[m.tone]}`} />
                  ))}
                </div>
                <div className="kd-vbar__k" aria-hidden="true">
                  {n.mudda.map((m, i) => (
                    <span key={m.lord} className={i === md ? "is-now" : ""} style={{ flexGrow: days(m) }}>
                      {PLANETS[m.lord].short}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <figure className="kd-vhero__fig">
              <SkyChart ch={n.chart} marks={n.chart.marks} lons={n.chart.lons} />
              <figcaption className="kd-small">वर्ष कुंडली: वर्ष प्रवेश के क्षण का आकाश, {n.pravesh.place} से। घुमाने के लिए खींचें।</figcaption>
            </figure>
          </section>

          <Section id="varsh-saar" title="इस वर्ष का फल">
            <div className="kd-card kd-prose kd-prose--key">
              {n.saar.map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          </Section>

          <Section id="adhikari" title="वर्ष के पाँच अधिकारी" lead="ताजिक में वर्ष का भार ये पाँच ग्रह उठाते हैं; वर्ष कुंडली में जो बली है और लग्न को देखता है, उसके विषय इस वर्ष फलते हैं।">
            <div className="kd-yogas kd-yogas--5">
              {n.adhikari.map((a) => (
                <article className={`kd-card kd-yoga kd-rin__now kd-rin__now--${RIN[a.tone]}`} key={a.role} {...about("varsh:adhikari", a.role)}>
                  <p className="kd-rin__k">{a.role}</p>
                  <h3>{a.name}</h3>
                  <p className="kd-rin__when">
                    {ORDINALS[a.house - 1]} भाव · {a.state}
                  </p>
                  <p className="kd-small">
                    {a.why} {a.name} है। {a.sees ? "यह वर्ष लग्न को देखता है।" : "यह वर्ष लग्न को नहीं देखता।"}
                  </p>
                </article>
              ))}
            </div>
            <p className="kd-small">{n.claim}</p>
          </Section>

          <Section id="mudda" title="मुद्दा दशा — वर्ष के भीतर का समय" lead="विंशोत्तरी का एक वर्ष में समेटा हुआ रूप: वर्ष नौ भागों में बँटता है और हर भाग एक ग्रह के अधीन रहता है।">
            <div className="kd-card">
              <ol className="kd-rin__rows">
                {n.mudda.map((m, i) => (
                  <li key={m.lord} className={`kd-rin__row kd-rin__row--${RIN[m.tone]}${i === md ? " is-now" : ""}`} {...about("varsh:mudda", `${m.name} की मुद्दा दशा`)}>
                    <span className="kd-rin__kind">{i === md ? "अभी" : WORD[m.tone]}</span>
                    <b>{m.name}</b>
                    <small>{m.when}</small>
                    <span className="kd-rin__why">{m.text}</span>
                  </li>
                ))}
              </ol>
            </div>
          </Section>

          <Section id="maas" title="बारह मास — मास दर मास फल" lead="हर मास सूर्य के अगली राशि-अंश में आने से गिना गया है; फल सूर्य के गोचर, उस मास की मुद्दा दशा और विंशोत्तरी की अंतर्दशा से लिखा गया है।">
            <div className="kd-yogas">
              {n.maas.map((m, i) => (
                <article className={`kd-card kd-yoga kd-gochar${i === mn ? " is-now" : ""}`} key={m.n}>
                  <header>
                    <h3>
                      मास {m.n} · सूर्य {m.sun} में
                    </h3>
                    <span className={i === mn ? "kd-chip kd-chip--ok" : CHIP[m.tone]}>{i === mn ? "अभी" : WORD[m.tone]}</span>
                  </header>
                  <span className={`kd-meter kd-meter--${m.tone}`} role="img" aria-label={`इस मास का बल 100 में ${m.score}`}>
                    <i style={{ width: `${m.score}%` }} />
                  </span>
                  <p className="kd-yoga__basis">
                    {m.when} · मुद्दा दशा {m.mudda}
                    {i === mn ? ` · ${WORD[m.tone]}` : ""}
                  </p>
                  <p>{m.text}</p>
                </article>
              ))}
            </div>
          </Section>
        </>
      ) : (
        <Section id="varshphal" title="वर्षफल">
          <p className="kd-status">{v.note}</p>
        </Section>
      )}

      <Years years={v.years} known={v.known} />
      {Array.isArray(v.days) && v.days.length > 0 && <Days days={v.days} />}
      {n && <p className="kd-small">{v.note}</p>}
    </>
  );
}
