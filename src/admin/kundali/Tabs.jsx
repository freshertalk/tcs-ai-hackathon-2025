// What each tab of a Kundali shows, from the chart alone: the owner's imported one (its reading written by hand) and the ones
// made on this page (calculated, with a reading when one was asked for). A part with nothing in it is left out.
import React, { useMemo, useState } from "react";
import { BinduTowers, SkyWheel } from "./SkyWheel";
import { AreaTowers, SkyChart } from "./Sky3D";
import { HOUSE_NAMES, ORDINALS, PLANETS, SIGNS, hindiDate, planetName, sayTime, signName, todayYmd, weekday } from "./jyotish";
import { Dasha, Fold, Rows, Section, isoOf, paras } from "./parts";
import { about } from "./Explain";

const MONEY = ["dhan", "rin", "karma", "vyapar", "sampatti", "samaj"]; // the readings that go with money and standing
const own = (c) => Boolean(c.made); // made on this page
const known = (c) => !(c.birth && c.birth.timeKnown === false);
const FLAT = "kd.flat"; // the person's choice of the flat drawings over the sky, kept on this device
const level = (n) => (n >= 60 ? ["strong", "बली"] : n >= 42 ? ["mid", "सामान्य"] : ["low", "ध्यान चाहिए"]);
// debt has a tab of its own where the chart carries its study of debt; its reading is shown there and not twice
export const moneyOf = (c) => (own(c) ? (c.analysis || []).filter((a) => MONEY.includes(a.id) && !(a.id === "rin" && c.rin)) : []);
export const lifeOf = (c) => (own(c) ? (c.analysis || []).filter((a) => !MONEY.includes(a.id)) : c.analysis || []);
/** Which tab holds a topic's reading. */
export const tabOf = (c, id) => (id === "rin" && c.rin ? "rin" : moneyOf(c).some((a) => a.id === id) ? "dhan" : "phal");

/** How strong each part of life stands in this chart, by rule: the houses' points and their lords' strength. */
function Areas({ areas, onOpen, analysis }) {
  const written = new Set((analysis || []).map((a) => a.id));
  return (
    <div className="kd-card kd-areas">
      <h3>जीवन के क्षेत्र — कुंडली में बल</h3>
      <AreaTowers areas={areas} tone={(v) => level(v)[0]} />
      <ul>
        {areas.map((a) => {
          const [tone, word] = level(a.value);
          const inside = (
            <>
              <span className="kd-areas__k">
                {a.title} <small>भाव {a.houses.join(", ")}</small>
              </span>
              <span className={`kd-meter kd-meter--${tone}`} role="img" aria-label={`${a.value} में से 100`}>
                <i style={{ width: `${a.value}%` }} />
              </span>
            </>
          );
          return (
            <li key={a.id}>
              {written.has(a.id) && onOpen ? (
                <button type="button" className="kd-areas__go" onClick={() => onOpen(a.id)} title="इसका फलादेश पढ़ें">
                  {inside}
                </button>
              ) : (
                <span className="kd-areas__go">{inside}</span>
              )}
              <button type="button" className={`kd-areas__n kd-areas__n--${tone}`} data-about={`area:${a.id}`} aria-label={`${a.title}: ${a.value}, ${word}। यह अंक कैसे बना, अर्थ जानें`}>
                <b className="kd-num">{a.value}</b>
                <small>{word}</small>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="kd-note">ये अंक इसी कुंडली के क्षेत्रों की आपस में तुलना हैं (भाव के बिंदु और भावेश का बल)। ये सफलता की संभावना या प्रतिशत नहीं हैं।</p>
    </div>
  );
}

/** One topic's reading. */
export function Reading({ a }) {
  return (
    <article className={`kd-card kd-prose${a.id === "trading" ? " kd-prose--key" : ""}`} id={`kd-a-${a.id}`}>
      <h3>
        {a.title}
        {a.src && <span className={`kd-chip${a.src === "एआई" ? " kd-chip--ok" : ""}`}>{a.src}</span>}
      </h3>
      {(a.paras || []).map((t) => (
        <p key={t}>{t}</p>
      ))}
      {Array.isArray(a.points) && a.points.length > 0 && (
        <ul>
          {a.points.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      {(a.after || []).map((t) => (
        <p key={t}>{t}</p>
      ))}
      {a.when && (
        <p className="kd-fold__k">
          <b>अनुकूल समय:</b> {a.when}
        </p>
      )}
      {a.basis && (
        <p className="kd-yoga__basis">
          <b>आधार:</b> {a.basis}
        </p>
      )}
    </article>
  );
}

function Topics({ list }) {
  if (list.length < 4) return null;
  return (
    <nav className="kd-topics" aria-label="विषय">
      {list.map((a) => (
        <a key={a.id} href={`#kd-a-${a.id}`}>
          {a.title}
        </a>
      ))}
    </nav>
  );
}

/* ------------------------------------------------------------------ सार */
/** The running year in a line, with the way to its full reading. */
function YearLine({ c, onVarsh }) {
  const n = c.varsh && c.varsh.now;
  if (!n || !onVarsh) return null;
  return (
    <p className="kd-rin__go">
      <b>इस वर्ष ({n.when}):</b> {n.title}, {n.word} (100 में <span className="kd-num">{n.score}</span>)। {n.muntha.text}{" "}
      <button type="button" className="kd-link" onClick={onVarsh}>
        पूरा वर्षफल, बारह मास और आने वाले दस वर्ष देखें
      </button>
    </p>
  );
}

export function Saar({ c, sky, acts, onOpen, onVarsh, children }) {
  const b = c.birth || {};
  const born = own(c) ? [hindiDate(b.ymd), weekday(b.ymd), known(c) && sayTime(b.time), b.place && b.place.name].filter(Boolean).join(" · ") : "";
  const good = (c.favourable || []).filter(([, v]) => String(v).length < 44).slice(0, 6);
  return (
    <>
      {acts}
      <section className="kd-hero" id="kd-saar">
        <div className="kd-hero__id">
          <p className="kd-eyebrow">॥ श्री गणेशाय नमः ॥</p>
          <h1>{(c.person && c.person.name) || "जन्म कुंडली"}</h1>
          <p className="kd-hero__sub">
            {known(c) ? "लग्न" : "चंद्र लग्न"} {signName(c.lagna.sign)} {known(c) ? c.lagna.deg : ""} · {c.lagna.nak} चरण {c.lagna.pada}
          </p>
          {born && <p className="kd-hero__born">{born}</p>}
          <div className="kd-tiles">
            {(c.summary || []).map((s, i) => (
              <div className="kd-tile" key={s.k} {...(own(c) ? about(`tile:${i}`, s.k) : {})}>
                <span>{s.k}</span>
                <b>{s.v}</b>
                <small>{s.d}</small>
              </div>
            ))}
          </div>
          {c.dasha && <Dasha dasha={c.dasha} brief />}
          {own(c) && good.length > 0 && (
            <ul className="kd-facts">
              {good.map(([k, v]) => (
                <li key={k} {...about(`row:fav:${c.favourable.findIndex((r) => r[0] === k)}`, k)}>
                  <span>{k}</span> <b>{v}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
        <SkyWheel chart={c} sky={sky} />
      </section>
      {children}
      <YearLine c={c} onVarsh={onVarsh} />
      {(Array.isArray(c.areas) || (c.keyPoints || []).length > 0) && (
        <div className="kd-grid2">
          {(c.keyPoints || []).length > 0 && (
            <div className="kd-card">
              <h3>मुख्य बातें</h3>
              <ul className="kd-points">
                {c.keyPoints.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
              {c.message && <p className="kd-message">{c.message}</p>}
            </div>
          )}
          {Array.isArray(c.areas) && <Areas areas={c.areas} analysis={c.analysis} onOpen={onOpen} />}
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ कुंडली */
export function Janm({ c }) {
  const marks = useMemo(() => {
    const m = {};
    // Rahu and Ketu always move backwards: marking them would say nothing
    for (const p of c.planets || []) {
      const retro = p.retro && p.id !== "ra" && p.id !== "ke";
      if (retro || p.combust) m[p.id] = `${retro ? "व" : ""}${p.combust ? "अ" : ""}`;
    }
    return m;
  }, [c]);
  // each graha's nakshatra (said in its line under the birth chart) and its true degree (its light on the ring)
  const [naks, lons] = useMemo(() => {
    const [n, l] = [{}, {}];
    for (const p of c.planets || []) {
      if (p.nak) n[p.id] = p.nak;
      if (Number.isFinite(p.lon)) l[p.id] = p.lon;
    }
    return [n, Object.keys(l).length ? l : null];
  }, [c]);
  const [flat, setFlat] = useState(() => {
    try {
      return window.localStorage.getItem(FLAT) === "1";
    } catch (e) {
      return false;
    }
  });
  const mode = (on) => {
    setFlat(on);
    try {
      window.localStorage.setItem(FLAT, on ? "1" : "0");
    } catch (e) {
      /* a browser that keeps nothing still shows the choice */
    }
  };
  return (
    <>
      <Section id="kundali" title="कुंडलियाँ" lead="उत्तर भारतीय शैली: ऊपर बीच का खाना लग्न है और भाव घड़ी की उलटी दिशा में चलते हैं; खाने का अंक राशि है (1 मेष … 12 मीन)। छोटा “व” वक्री और “अ” अस्त ग्रह बताता है। हर कुंडली नक्षत्रों के चक्र के बीच तैरती दिखती है: चक्र पर ग्रह अपने जन्म के अंश पर हैं। खींचकर घुमाएँ; किसी खाने या ग्रह को दबाएँ तो उसका अर्थ खुलेगा।">
      <div className="kd-fig__mode" role="group" aria-label="कुंडली कैसे दिखे">
        <button type="button" aria-pressed={!flat} onClick={() => mode(false)}>
          आकाश में (3D)
        </button>
        <button type="button" aria-pressed={flat} onClick={() => mode(true)}>
          सपाट चित्र
        </button>
      </div>
      <div className={`kd-grid3${flat ? "" : " kd-grid3--sky"}`}>
        {(c.charts || []).map((ch) => (
          <figure className="kd-card kd-fig" key={ch.id}>
            <figcaption>
              <h3>{ch.title}</h3>
              <small>{ch.sub}</small>
              {own(c) && (
                <button type="button" className="kd-link kd-fig__what" data-about={`chart:${ch.id}`}>
                  यह कुंडली क्या है, कब देखें?
                </button>
              )}
            </figcaption>
            <SkyChart ch={ch} marks={ch.id === "D1" ? marks : {}} cell={own(c) ? (h) => `cell:${ch.id}:${h}` : null} naks={ch.id === "D1" ? naks : null} lons={lons} flat={flat} />
            {ch.note && <p className="kd-note">{ch.note}</p>}
          </figure>
        ))}
      </div>
      {c.vargas && (
        <details className="kd-card kd-more">
          <summary>सभी वर्ग कुंडलियों की तालिका (षोडशवर्ग)</summary>
          <div className="kd-scroll">
            <table className="kd-table kd-table--num">
              <thead>
                <tr>
                  <th scope="col">वर्ग</th>
                  {c.vargas.cols.map((x) => (
                    <th scope="col" key={x}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c.vargas.rows.map((r, i) => (
                  <tr key={r[0]} {...about(`varga:${i}`, r[0])}>
                    <th scope="row">{r[0]}</th>
                    {r.slice(1).map((n, i) => (
                      <td key={i} title={signName(n)}>
                        {n}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {c.vargas.note && <p className="kd-note">{c.vargas.note}</p>}
        </details>
      )}
      </Section>
      <Section id="janm" title="जन्म विवरण और पंचांग">
        <div className="kd-grid3">
          <div className="kd-card">
            <h3>जन्म</h3>
            <Rows rows={c.birth && c.birth.rows} about={own(c) ? "row:birth" : ""} />
          </div>
          <div className="kd-card">
            <h3>पंचांग</h3>
            <Rows rows={c.panchang} about={own(c) ? "row:panchang" : ""} />
          </div>
          <div className="kd-card">
            <h3>अवकहड़ा</h3>
            <Rows rows={c.avakhada} about={own(c) ? "row:avakhada" : ""} />
          </div>
        </div>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ ग्रह और भाव */
export function Grah({ c }) {
  const av = c.ashtakavarga;
  return (
    <>
      <Section id="grah" title="ग्रह स्थिति" lead={own(c) ? "हर ग्रह जन्म के समय किस राशि, किस अंश, किस नक्षत्र और किस भाव में था, और वहाँ उसकी स्थिति कैसी है। तालिका के नीचे हर ग्रह का अर्थ लिखा है; किसी ग्रह को दबाएँ तो उसका पूरा विवेचन, दशा का समय और उपाय खुलेंगे।" : undefined}>
      <div className="kd-card kd-scroll">
        <table className="kd-table">
          <thead>
            <tr>
              <th scope="col">ग्रह</th>
              <th scope="col">राशि</th>
              <th scope="col">अंश</th>
              <th scope="col">नक्षत्र · चरण</th>
              <th scope="col">भाव</th>
              <th scope="col">स्थिति</th>
              <th scope="col">राशि / नक्षत्र स्वामी</th>
              <th scope="col">टिप्पणी</th>
            </tr>
          </thead>
          <tbody>
            {c.planets.map((p) => (
              <tr key={p.id} {...(own(c) ? about(`graha:${p.id}`, planetName(p.id)) : {})}>
                <th scope="row">
                  {planetName(p.id)}
                  {p.retro && <span className="kd-chip">वक्री</span>}
                  {p.combust && <span className="kd-chip kd-chip--warn">अस्त</span>}
                </th>
                <td>{signName(p.sign)}</td>
                <td className="kd-num">{p.deg}</td>
                <td>
                  {p.nak} · {p.pada}
                </td>
                <td>{ORDINALS[(p.house || 1) - 1]}</td>
                <td>{p.state}</td>
                <td>{p.lords}</td>
                <td>{p.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.grahas && (
        <div className="kd-houses">
          {c.planets.filter((p) => (c.grahas[p.id] || []).length > 0).map((p) => (
            <article className="kd-card kd-gsay" key={p.id} {...about(`graha:${p.id}`, `${planetName(p.id)}: पूरा विवेचन और उपाय`)}>
              <header>
                <span className="kd-house__n">{(PLANETS[p.id] || {}).short || ""}</span>
                <div>
                  <h3>{planetName(p.id)}</h3>
                  <small>
                    {signName(p.sign)} · {ORDINALS[(p.house || 1) - 1]} भाव · {p.nak}
                  </small>
                </div>
              </header>
              {c.grahas[p.id].map((t) => (
                <p key={t}>{t}</p>
              ))}
            </article>
          ))}
        </div>
      )}
      {c.shadbala && (
        <div className="kd-card">
          <h3>षड्बल</h3>
          <ul className="kd-bala">
            {c.shadbala.rows.map((r) => (
              <li key={r.id} {...about(`bala:${r.id}`, `${planetName(r.id)} का षड्बल`)}>
                <b>{planetName(r.id)}</b>
                <span className="kd-bar" role="img" aria-label={`आवश्यकता का ${r.ratio} गुना`}>
                  <i style={{ width: `${Math.min(100, (r.ratio / 1.8) * 100)}%` }} />
                  <em style={{ left: `${(1 / 1.8) * 100}%` }} />
                </span>
                <small>
                  {r.rupa} रूप · आवश्यक {r.need} · अनुपात {r.ratio}
                </small>
              </li>
            ))}
          </ul>
          <p className="kd-note">खड़ी रेखा न्यूनतम आवश्यक बल है। {c.shadbala.note}</p>
        </div>
      )}
        {(Array.isArray(c.karakas) || c.arudha) && (
          <div className="kd-card">
            <h3>जैमिनी कारक और आरूढ़</h3>
            <ul className="kd-facts">
              {(c.karakas || []).map((k, i) => (
                <li key={k.role} {...about(`karak:${i}`, k.role)}>
                  <span>{k.role}</span> <b>{planetName(k.id)}</b>
                </li>
              ))}
              {c.arudha && (
                <>
                  <li {...about("arudha:lagna", "आरूढ़ लग्न")}>
                    <span>आरूढ़ लग्न</span> <b>{signName(c.arudha.lagna)}</b>
                  </li>
                  <li {...about("arudha:upapada", "उपपद")}>
                    <span>उपपद</span> <b>{signName(c.arudha.upapada)}</b>
                  </li>
                </>
              )}
            </ul>
          </div>
        )}
      </Section>

      {av && (
        <Section id="bindu" title="अष्टकवर्ग — बारह भावों का बल">
          <div className="kd-grid2">
            <div className="kd-card">
              <BinduTowers total={av.total} lagna={c.lagna.sign} />
            </div>
            <div className="kd-card kd-scroll">
              <table className="kd-table kd-table--num">
                <thead>
                  <tr>
                    <th scope="col">राशि</th>
                    {av.rows.map((r) => (
                      <th scope="col" key={r.id}>
                        {planetName(r.id)}
                      </th>
                    ))}
                    <th scope="col">कुल</th>
                  </tr>
                </thead>
                <tbody>
                  {SIGNS.map((name, i) => (
                    <tr key={name} className={i + 1 === c.lagna.sign ? "is-now" : ""} {...about(`bindu:${((i + 1 - c.lagna.sign + 12) % 12) + 1}`, `${name} के बिंदु`)}>
                      <th scope="row">{name}</th>
                      {av.rows.map((r) => (
                        <td key={r.id}>{r.by[i]}</td>
                      ))}
                      <td>
                        <b>{av.total[i]}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Section>
      )}

      <Section id="bhav" title="बारह भाव" lead={c.housesNote}>
        <div className="kd-houses">
      {(c.houses || []).map((h) => (
        <article className="kd-card kd-house" key={h.n} {...(own(c) ? about(`bhava:${h.n}`, HOUSE_NAMES[h.n - 1]) : {})}>
          <header>
            <span className="kd-house__n">{h.n}</span>
            <div>
              <h3>{HOUSE_NAMES[h.n - 1]}</h3>
              <small>
                {signName(h.sign)} · स्वामी {h.lord} — {h.lordIn}
              </small>
            </div>
          </header>
          <p className="kd-house__has">
            <span>बैठे ग्रह</span> {h.has}
          </p>
          {h.text && <p>{h.text}</p>}
          <footer>
            <span>बिंदु {h.sav}</span>
            <span>भावबल {h.bala}</span>
            <span>क्रम {h.rank}</span>
          </footer>
        </article>
      ))}
        </div>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ योग और दोष */
export function Yog({ c }) {
  return (
    <>
      <Section id="yog" title="योग" lead="हर योग के साथ उसका आधार लिखा है — किन ग्रहों से बना — ताकि उसे कुंडली में स्वयं देखा जा सके।">
        <div className="kd-yogas">
      {(c.yogas || []).map((y, i) => (
        <article className="kd-card kd-yoga" key={y.name} {...(own(c) ? about(`yoga:${i}`, y.name) : {})}>
          <header>
            <h3>{y.name}</h3>
            <span className="kd-chip">{y.from}</span>
          </header>
          <p className="kd-yoga__basis">{y.basis}</p>
          {y.effect && <p>{y.effect}</p>}
          {y.strength && (
            <p className="kd-fold__k">
              <b>बल:</b> {y.strength}
            </p>
          )}
          {(paras(y.detail).length > 0 || y.when || y.do) && (
            <Fold>
              {paras(y.detail).map((t) => (
                <p key={t}>{t}</p>
              ))}
              {y.when && (
                <p className="kd-fold__k">
                  <b>कब फलित:</b> {y.when}
                </p>
              )}
              {y.do && (
                <p className="kd-fold__k">
                  <b>क्या करें:</b> {y.do}
                </p>
              )}
            </Fold>
          )}
        </article>
      ))}
        </div>
      </Section>
      {Array.isArray(c.doshas) && (
        <Section id="dosh" title="दोष विचार" lead={c.doshasNote}>
          <div className="kd-yogas">
      {c.doshas.map((d, i) => (
        <article className={`kd-card kd-yoga kd-dosh kd-dosh--${d.tone === "ok" ? "ok" : d.tone === "warn" ? "warn" : "info"}`} key={d.name} {...(own(c) ? about(`dosha:${i}`, d.name) : {})}>
          <header>
            <h3>{d.name}</h3>
            <span className={`kd-chip${d.tone === "ok" ? " kd-chip--ok" : d.tone === "warn" ? " kd-chip--warn" : ""}`}>{d.status}</span>
          </header>
          {d.basis && <p className="kd-yoga__basis">{d.basis}</p>}
          {paras(d.detail).map((t) => (
            <p key={t}>{t}</p>
          ))}
          {d.remedy && (
            <p className="kd-fold__k">
              <b>उपाय:</b> {d.remedy}
            </p>
          )}
        </article>
      ))}
          </div>
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ दशा और समय */
export function Samay({ c, onVarsh }) {
  const today = useMemo(() => isoOf(todayYmd()), []);
  return (
    <>
      <YearLine c={c} onVarsh={onVarsh} />
      {Array.isArray(c.year) && c.year.length > 0 && (
        <Section id="varsh" title="अगले बारह महीने">
          <div className="kd-yogas">
            {c.year.map((q) => (
              <article className="kd-card kd-yoga" key={q.title}>
                <header>
                  <h3>{q.title}</h3>
                </header>
                {Array.isArray(q.when) && q.when.length > 0 && <p className="kd-yoga__basis">{q.when.join("; ")}</p>}
                <p>{q.text}</p>
              </article>
            ))}
          </div>
        </Section>
      )}
      <Section id="dasha" title="विंशोत्तरी दशा" lead="किसी महादशा को चुनें तो उसकी अंतर्दशाएँ, और अंतर्दशा चुनें तो उसके प्रत्यंतर दिखते हैं। जो अभी चल रहा है वह चिह्नित है।">
        {c.dasha && <Dasha dasha={c.dasha} />}
        {c.dasha && Array.isArray(c.dasha.reading) && c.dasha.reading.length > 0 && (
          <div className="kd-card kd-prose">
            {own(c) && <h3>आगे की महादशा</h3>}
            {c.dasha.reading.map((t) => (
              <p key={t}>{t}</p>
            ))}
          </div>
        )}
      </Section>
      {c.sadesati && (
        <Section id="sadesati" title="साढ़े साती और ढैया">
          <div className="kd-card">
            {c.sadesati.text && <p>{c.sadesati.text}</p>}
            <div className="kd-scroll">
              <table className="kd-table">
                <tbody>
                  {c.sadesati.rows.map((r, i) => (
                    <tr key={r[0] + r[1]} className={r[2] === "चल रही है" ? "is-now" : ""} {...(own(c) ? about(`sade:${i}`, r[0]) : {})}>
                      <th scope="row">{r[0]}</th>
                      <td>{r[1]}</td>
                      <td>{r[2]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="kd-note">{c.sadesati.note}</p>
          </div>
        </Section>
      )}
      {c.gochar && (
        <Section id="gochar" title="गोचर — आने वाले वर्ष" lead={c.gochar.intro}>
          <div className="kd-yogas">
      {(c.gochar.rows || []).map((r, i) => {
        const now = (r.spans || []).some(([a, b]) => a <= today && today < b);
        // the chip holds the house alone ("द्वादश"); what follows a dash goes on the line below
        const [house, more] = String(r.house || "").split(" — ");
        return (
          <article className={`kd-card kd-yoga kd-gochar${now ? " is-now" : ""}`} key={`${r.graha}${r.sign}`} {...(own(c) ? about(`gochar:${i}`, `${r.graha} का गोचर`) : {})}>
            <header>
              <h3>
                {r.graha} · {r.sign}
              </h3>
              <span className={`kd-chip${now ? " kd-chip--ok" : ""}`}>{now ? "अभी" : house}</span>
            </header>
            <p className="kd-yoga__basis">
              {r.when}
              {now && r.house ? ` · ${r.house}` : more ? ` · ${more}` : ""}
            </p>
            {paras(r.effect).map((t) => (
              <p key={t}>{t}</p>
            ))}
          </article>
        );
      })}
          </div>
          {paras(c.gochar.notes).length > 0 && (
            <div className="kd-card kd-prose">
              {paras(c.gochar.notes).map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
          )}
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ धन और उन्नति · फलादेश */
function Steps({ title, list }) {
  return (
    <div className="kd-card kd-prose">
      <h3>{title}</h3>
      <ol className="kd-steps">
        {list.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
    </div>
  );
}
export function Dhan({ c, children, onRin }) {
  const list = moneyOf(c);
  const s = c.steps || {};
  return (
    <Section id="dhan" title="धन, ऋण मुक्ति और उन्नति">
      {children}
      {c.rin && (
        <p className="kd-rin__go">
          <b>ऋण:</b> {c.rin.head}। {c.rin.first ? `राहत का पहला अनुकूल समय ${c.rin.first.text}।` : ""}{" "}
          <button type="button" className="kd-link" onClick={onRin}>
            ऋण और कर्ज़ का पूरा विवेचन देखें
          </button>
        </p>
      )}
      {((s.rin || []).length > 0 || (s.unnati || []).length > 0) && (
        <div className="kd-grid2">
          {(s.rin || []).length > 0 && <Steps title="ऋण मुक्ति की योजना" list={s.rin} />}
          {(s.unnati || []).length > 0 && <Steps title="आर्थिक और सामाजिक उन्नति के कदम" list={s.unnati} />}
        </div>
      )}
      <Topics list={list} />
      <div className="kd-reads">
        {list.map((a) => (
          <Reading a={a} key={a.id} />
        ))}
      </div>
    </Section>
  );
}
/* ------------------------------------------------------------------ ऋण और कर्ज़ */
const RIN_TONE = { दबाव: "warn", मिश्रित: "mid", राहत: "ok" };
const RIN_NOW = { दबाव: "अभी दबाव का समय है", मिश्रित: "अभी मिला-जुला समय है", राहत: "अभी राहत का समय है" };
function RinSigns({ title, list, tone }) {
  if (!list.length) return null;
  return (
    <div className={`kd-card kd-rin__signs kd-rin__signs--${tone}`}>
      <h3>{title}</h3>
      <ul>
        {list.map((x) => (
          <li key={x.t} {...about(`rin:sanket:${x.i}`, `${x.t}: अर्थ और बचाव जानें`)}>
            <b>{x.t}</b>
            <span>{x.d}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
/**
 * Debt, in one place (29 Dec 2026, the owner: "ek alag se tab banao … batao ki abhi jaatak ki karz ko lekar kya samasya hai
 * aur kab tak nirakaran hone wala hai"): how it stands now, when the tradition's rules show ease, why debt gathers or goes in
 * this chart, the months ahead as a line, the plan and the remedies. A window of time is an indication and never a date.
 */
export function Rin({ c }) {
  const r = c.rin;
  if (!r) return null;
  const rows = r.rows || [];
  const total = rows.reduce((n, x) => n + x.months, 0) || 1;
  const now = rows[0];
  const near = rows.filter((x) => !x.far);
  const months = (kind) => near.filter((x) => x.kind === kind).reduce((n, x) => n + x.months, 0);
  const signs = (r.signs || []).map((x, i) => ({ ...x, i }));
  // the rule's own reading of debt is this tab, set out; only what the AI wrote adds to it
  const reading = (c.analysis || []).find((a) => a.id === "rin" && a.src === "एआई");
  const plan = ((c.steps || {}).rin || []).length ? c.steps.rin : r.plan || [];
  const [y0, m0] = now ? [Number(now.from.slice(0, 4)), Number(now.from.slice(5, 7))] : [0, 1];
  const years = [];
  for (let y = y0 + 1; now && (y - y0) * 12 - (m0 - 1) < total; y += 1) {
    const at = ((y - y0) * 12 - (m0 - 1)) / total;
    if (at > 0.06) years.push([y, at]); // a year that begins within days of today would sit on the word "अभी"
  }
  const row = (x, i) => (
    <li key={x.from} className={`kd-rin__row kd-rin__row--${RIN_TONE[x.kind]}`} {...about(`rin:samay:${i}`, `${x.kind}: ${x.text}। कारण और उपाय जानें`)}>
      <span className="kd-rin__kind">{x.kind}</span>
      <b>{x.text}</b>
      <small>
        {x.months} माह · {x.dasha}
      </small>
      <span className="kd-rin__why">{x.why.slice(1).join("; ") || "दशा के स्वामियों के आधार पर"}</span>
    </li>
  );
  const far = rows.map((x, i) => [x, i]).filter(([x]) => x.far);
  return (
    <Section id="rin" title="ऋण और कर्ज़" lead="अभी क्या स्थिति है, यह कब तक रहने के संकेत हैं, राहत कब दिखती है, और ऋण घटाने के लिए क्या करें। किसी भी पंक्ति को दबाएँ: उसका कारण और उस समय के उपाय खुलेंगे।">
      <div className="kd-rin__top">
        {now && (
          <article className={`kd-card kd-rin__now kd-rin__now--${RIN_TONE[now.kind]}`} {...about("rin:samay:0", "अभी की स्थिति: कारण और उपाय जानें")}>
            <span className="kd-rin__k">अभी की स्थिति</span>
            <h3>{RIN_NOW[now.kind]}</h3>
            <p className="kd-rin__when">{now.text} तक</p>
            <p>{r.now}</p>
          </article>
        )}
        <article className="kd-card kd-rin__now kd-rin__now--ok">
          <span className="kd-rin__k">निराकरण के संकेत कब</span>
          <h3>{r.first ? "राहत का पहला अनुकूल समय" : "लंबा राहत का समय अभी नहीं दिखता"}</h3>
          {r.first && (
            <p className="kd-rin__when">
              {r.first.text}
              {r.best ? ` · सबसे बली: ${r.best.text}` : ""}
            </p>
          )}
          <p>{r.relief}</p>
        </article>
        <article className="kd-card kd-rin__now">
          <span className="kd-rin__k">जन्म कुंडली में ऋण</span>
          <h3>
            {r.head}
            <span className="kd-rin__lv" role="img" aria-label={`स्तर ${r.level + 1}, 4 में से`}>
              {[0, 1, 2, 3].map((k) => (
                <i key={k} className={k <= r.level ? "is-on" : ""} />
              ))}
            </span>
          </h3>
          <p>{r.say}</p>
          <p className="kd-small">{r.basis}</p>
        </article>
      </div>

      {rows.length > 0 && (
        <div className="kd-card kd-rin__time">
          <h3>आने वाला समय: दबाव, मिला-जुला और राहत</h3>
          <ul className="kd-rin__sum" aria-label={`${r.covered} तक के महीने`}>
            {["राहत", "मिश्रित", "दबाव"].map((k) => (
              <li key={k} className={`kd-rin__sum--${RIN_TONE[k]}`}>
                <b className="kd-num">{months(k)}</b> माह {k === "मिश्रित" ? "मिले-जुले" : k}
              </li>
            ))}
            {r.covered && <li className="kd-rin__till">{r.covered} तक</li>}
          </ul>
          <div className="kd-rin__bar">
            {rows.map((x, i) => (
              <button type="button" key={x.from} className={`kd-rin__seg kd-rin__seg--${RIN_TONE[x.kind]}${x.far ? " is-far" : ""}`} style={{ flexGrow: x.months }} data-about={`rin:samay:${i}`} aria-label={`${x.kind}: ${x.text}, ${x.months} माह। कारण और उपाय जानें`} title={`${x.kind}: ${x.text}`} />
            ))}
          </div>
          <div className="kd-rin__years" aria-hidden="true">
            <span style={{ left: 0 }}>अभी</span>
            {years.map(([y, at]) => (
              <span key={y} style={{ left: `${(at * 100).toFixed(2)}%` }}>
                {y}
              </span>
            ))}
          </div>
          <ol className="kd-rin__rows">{rows.map((x, i) => (x.far ? null : row(x, i)))}</ol>
          {far.length > 0 && (
            <Fold label={`${r.covered} के आगे के वर्ष (केवल दशा से, कम पक्के)`}>
              <ol className="kd-rin__rows">{far.map(([x, i]) => row(x, i))}</ol>
            </Fold>
          )}
          <p className="kd-small">
            हर माह को चल रही दशा-अंतर्दशा और शनि, गुरु तथा राहु के गोचर से पढ़ा गया है।{r.covered ? ` गोचर की गणना ${r.covered} तक है; उसके आगे का समय केवल दशा से पढ़ा गया है और कम पक्का है।` : ""} ये समय संकेत हैं, निश्चित तिथियाँ नहीं।
          </p>
        </div>
      )}

      <div className="kd-grid2">
        <RinSigns title="ऋण क्यों बनता या टिकता है" tone="warn" list={signs.filter((x) => x.tone === "warn")} />
        <RinSigns title="कुंडली में क्या सहारा देता है" tone="ok" list={signs.filter((x) => x.tone !== "warn")} />
      </div>

      <div className="kd-grid2">
        {plan.length > 0 && <Steps title="ऋण मुक्ति की योजना" list={plan} />}
        {(r.upay || []).length > 0 && (
          <div className="kd-card kd-rin__signs">
            <h3>ऋण मुक्ति के उपाय</h3>
            <ul>
              {r.upay.map(([k, v], i) => (
                <li key={k} {...about(`rin:upay:${i}`, `${k}: विधि जानें`)}>
                  <b>{k}</b>
                  <span>{v}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {reading && (
        <div className="kd-reads">
          <Reading a={reading} />
        </div>
      )}
      <p className="kd-small">{r.note}</p>
    </Section>
  );
}
export function Phal({ c, children }) {
  const list = lifeOf(c);
  return (
    <Section id="vishleshan" title={own(c) ? "जीवन का फलादेश" : "विश्लेषण"}>
      {children}
      {(c.answers || []).length > 0 && (
        <div className="kd-card kd-prose kd-prose--key">
          <h3>आपके प्रश्नों के उत्तर</h3>
          {c.answers.map((x) => (
            <div className="kd-answer" key={x.q}>
              <h4>{x.q}</h4>
              <p>{x.a}</p>
            </div>
          ))}
        </div>
      )}
      <Topics list={list} />
      <div className="kd-reads">
        {list.map((a) => (
          <Reading a={a} key={a.id} />
        ))}
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------ उपाय */
export function Upay({ c }) {
  return (
    <>
      <Section id="upay" title="उपाय, मंत्र और रत्न" lead={c.remediesNote}>
      <div className="kd-yogas">
        {(c.remedies || []).map((r) => (
          <article className="kd-card kd-upay" key={r.planet} {...(own(c) && r.id ? about(`upay:${r.id}`, `${r.planet} के उपाय`) : {})}>
            <header>
              <h3>{r.planet}</h3>
              <small>{r.why}</small>
            </header>
            <ul>
              {r.items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            <p className="kd-mantra">{r.mantra}</p>
            {r.ratna && <p className="kd-note">रत्न: {r.ratna}</p>}
            {(r.japa || r.vedic || r.daan || r.kashi || Array.isArray(r.aacharan)) && (
              <Fold label="पूरी विधि">
                <Rows
                  rows={[
                    ["जप", r.japa],
                    ["वैदिक मंत्र", r.vedic],
                    ["गायत्री", r.gayatri],
                    ["स्तोत्र", r.stotra],
                    ["दिन और समय", r.day],
                    ["दान", r.daan],
                    ["व्रत", r.vrat],
                    ["उपरत्न", r.uparatna],
                    ["रुद्राक्ष", r.rudraksha],
                    ["काशी में", r.kashi],
                  ].filter(([, v]) => v)}
                />
                {Array.isArray(r.aacharan) && (
                  <>
                    <h4>आचरण</h4>
                    <ul>
                      {r.aacharan.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </>
                )}
              </Fold>
            )}
          </article>
        ))}
      </div>
      {c.sadhana && (
        <div className="kd-grid3 kd-sadhana">
          {Array.isArray(c.sadhana.week) && (
            <div className="kd-card">
              <h3>साप्ताहिक साधना</h3>
              <dl className="kd-dl kd-week">
                {c.sadhana.week.map(([day, graha, what]) => (
                  <div key={day}>
                    <dt>
                      {day}
                      <small>{graha}</small>
                    </dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {Array.isArray(c.sadhana.daily) && (
            <div className="kd-card kd-prose">
              <h3>दैनिक क्रम</h3>
              <ol className="kd-steps">
                {c.sadhana.daily.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ol>
            </div>
          )}
          {Array.isArray(c.sadhana.rules) && (
            <div className="kd-card kd-prose">
              <h3>उपाय के नियम</h3>
              <ul>
                {c.sadhana.rules.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <div className="kd-grid3">
        <div className="kd-card">
          <h3>शुभ</h3>
          <Rows rows={c.favourable} about={own(c) ? "row:fav" : ""} />
        </div>
        {(c.ghat || []).length > 0 && (
          <div className="kd-card">
            <h3>घात (पत्रिका के अनुसार)</h3>
            <Rows rows={c.ghat} />
          </div>
        )}
        {c.numerology && (
          <div className="kd-card">
            <h3>अंक ज्योतिष</h3>
            <Rows rows={c.numerology.rows} about={own(c) ? "row:ank" : ""} />
            <p className="kd-note">{c.numerology.note}</p>
          </div>
        )}
      </div>
      </Section>
      {c.colours && (
        <Section id="rang" title="शुभ रंग — और इस वेबसाइट के रंग" lead={c.colours.intro}>
      <div className="kd-card kd-scroll">
        <table className="kd-table">
          <thead>
            <tr>
              <th scope="col">ग्रह</th>
              <th scope="col">कुंडली में भूमिका</th>
              <th scope="col">रंग</th>
              <th scope="col">निर्णय</th>
            </tr>
          </thead>
          <tbody>
            {c.colours.rows.map((r) => (
              <tr key={r.planet}>
                <th scope="row">{r.planet}</th>
                <td>{r.role}</td>
                <td>
                  <span className="kd-sw">
                    {r.swatches.map((x) => (
                      <i key={x} style={{ background: x }} />
                    ))}
                  </span>
                  {r.colours}
                </td>
                <td>
                  <span className={`kd-chip${/न रखें/.test(r.verdict) ? " kd-chip--off" : " kd-chip--ok"}`}>{r.verdict}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="kd-palette">
        {c.colours.site.map((s) => (
          <div className="kd-card kd-pal" key={s.name}>
            <i style={{ background: s.hex }} />
            <div>
              <b>
                {s.name} <code>{s.hex}</code>
              </b>
              <span>{s.use}</span>
              <small>{s.why}</small>
            </div>
          </div>
        ))}
      </div>
      <div className="kd-card kd-prose">
        {c.colours.notes.map((t) => (
          <p key={t}>{t}</p>
        ))}
      </div>
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ जाँच */
export function Jaanch({ c }) {
  return (
    <Section id="jaanch" title="जाँचने योग्य बातें" lead={c.source && c.source.note}>
      <div className="kd-cautions">
        {(c.cautions || []).map((x) => (
          <article className="kd-card kd-caution" key={x.title}>
            <h3>{x.title}</h3>
            <p>{x.text}</p>
          </article>
        ))}
      </div>
      {c.source && <p className="kd-small">स्रोत: {[c.source.name, c.source.pages && `${c.source.pages} पृष्ठ`, c.source.printed, `अयनांश ${c.source.ayanamsa}`].filter(Boolean).join(" · ")}</p>}
      {own(c) && <p className="kd-small">ग्रहों की स्थिति, दशा और गोचर गणना हैं और जाँचे जा सकते हैं। योग, दोष, फलादेश और उपाय ज्योतिष की परंपरागत मान्यताएँ हैं, वैज्ञानिक प्रमाण नहीं; बड़े निर्णय, इलाज, निवेश और कानूनी काम में उस विषय के जानकार की सलाह लें।</p>}
    </Section>
  );
}
