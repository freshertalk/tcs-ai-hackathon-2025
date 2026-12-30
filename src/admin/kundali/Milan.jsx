// विवाह मिलान: the open Kundali held to another one made on this page, the way a family's pandit does it (30 Dec 2026, the
// owner: "vivah ke liye ladka aur ladki ke match ke liye bhi banao jisme pta chl ske ki kitne gun ban rhe hain aur unki
// details bhi … 3D use kro").
//
// The server counts the eight kootas from the two calculated Moons (server/jyotish/milan.js): 36 gunas in all, with what
// each one looks at, how the figure came out for these two, what it means, and what the tradition lets soften a fault. Nothing
// is kept and nothing is written by an AI. The choice of the other Kundali is remembered for this visit only.
import React, { useEffect, useState } from "react";
import { api } from "../api";
import { AreaTowers, MoonRing, Orb } from "./Sky3D";
import { Fold, Section } from "./parts";

const CHIP = { strong: "kd-chip kd-chip--ok", mid: "kd-chip kd-chip--off", low: "kd-chip kd-chip--warn" };
const RIN = { strong: "ok", mid: "mid", low: "warn" };
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const picked = new Map(); // whose Kundali → the one last held to it (this visit only)
// one side's place in the eight tests, beside the other's
const ROWS = [["राशि", "rashi"], ["राशि स्वामी", "lord"], ["नक्षत्र", (s) => `${s.nakshatra} · चरण ${s.pada}`], ["वर्ण", "varna"], ["वश्य", "vashya"], ["योनि", "yoni"], ["गण", "gana"], ["नाड़ी", "nadi"], ["मंगल दोष", "mangal"]];
const val = (s, k) => (typeof k === "function" ? k(s) : s[k]) || "—";

/**
 * @param person  the open Kundali (made on this page)
 * @param people  everyone whose Kundali is kept here, and the last drafts (only adults are offered)
 * @param onNew   opens the form for a new Kundali
 */
export default function Milan({ person, people, onNew }) {
  const others = (people || []).filter((p) => p.id !== person.id && p.adult);
  const first = () => (others.some((p) => p.id === picked.get(person.id)) ? picked.get(person.id) : "");
  const [other, setOther] = useState(first);
  const [state, setState] = useState({ key: "", m: null, error: "" });
  const key = other ? `${person.id}|${other}` : "";
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    api(`/api/admin/kundali/match?id=${encodeURIComponent(person.id)}&with=${encodeURIComponent(other)}`)
      .then((r) => {
        if (!r || !r.match || !Array.isArray(r.match.koots)) throw new Error("मिलान नहीं हो सका।");
        if (alive) setState({ key, m: r.match, error: "" });
      })
      .catch((e) => alive && setState({ key, m: null, error: e.message || "मिलान नहीं हो सका।" }));
    return () => {
      alive = false;
    };
  }, [key, person.id, other]);
  const choose = (id) => {
    picked.set(person.id, id);
    setOther(id);
  };
  const { m, error } = state.key === key ? state : { m: null, error: "" };
  const go = (id) => {
    const el = document.getElementById(`kd-koot-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.focus({ preventScroll: true });
  };

  return (
    <Section id="milan" title="विवाह मिलान — अष्टकूट गुण मिलान" lead="दो कुंडलियों की जन्म राशि और जन्म नक्षत्र से आठ कूटों के 36 गुण गिने जाते हैं। यहाँ हर कूट का अंक, उसका कारण, उसका अर्थ और दोष का परिहार साथ दिया गया है।">
      <div className="kd-card kd-milan__pick">
        <div className="kd-field">
          <label htmlFor="kd-milan-with">{person.input.name} की कुंडली का मिलान किससे करें?</label>
          {others.length > 0 ? (
            <select id="kd-milan-with" value={other} onChange={(e) => choose(e.target.value)}>
              <option value="">कुंडली चुनें…</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.gender ? ` (${p.gender})` : ""} · {p.born} · राशि {p.rashi}
                </option>
              ))}
            </select>
          ) : (
            <p className="kd-small">मिलान के लिए दूसरे व्यक्ति की कुंडली भी इसी पृष्ठ पर बनी होनी चाहिए। अभी यहाँ कोई दूसरी कुंडली नहीं है।</p>
          )}
        </div>
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" onClick={onNew}>
          दूसरे व्यक्ति की नई कुंडली बनाएँ
        </button>
      </div>

      {error && (
        <p className="kd-status kd-status--error" role="alert">
          {error}
        </p>
      )}
      {key && !m && !error && <p className="kd-small">गुण गिने जा रहे हैं…</p>}

      {m && (
        <>
          <div className="kd-grid2">
            <div className={`kd-card kd-milan__top kd-rin__now kd-rin__now--${RIN[m.tone]}`} aria-live="polite">
              <Orb value={m.total} max={m.max} tone={m.tone} label="मिले हुए गुण" />
              <div className="kd-milan__say">
                <p className="kd-rin__k">
                  {m.labels[0]}: {m.sides[0].name} · {m.labels[1]}: {m.sides[1].name}
                </p>
                <h3>
                  36 में से <span className="kd-num">{fmt(m.total)}</span> गुण
                </h3>
                <span className={CHIP[m.tone]}>{m.verdict.title}</span>
              </div>
              <div className="kd-milan__text">
                {m.verdict.text.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
            </div>
            <div className="kd-card">
              <h3>आठ कूट — किसमें कितने गुण मिले</h3>
              <AreaTowers areas={m.koots.map((k) => ({ id: k.id, title: `${k.name} कूट`, value: Math.round((k.got / k.max) * 100), show: `${fmt(k.got)}/${k.max}`, short: k.name, tone: k.tone }))} tone={() => "mid"} onPick={go} />
              <p className="kd-small">हर स्तंभ एक कूट है; ऊँचाई बताती है कि उस कूट के कितने गुण मिले। किसी स्तंभ का अंक दबाएँ: उस कूट का पूरा विवरण नीचे खुलेगा।</p>
            </div>
          </div>

          <div className="kd-yogas">
            {m.koots.map((k) => (
              <article className={`kd-card kd-yoga kd-rin__now kd-rin__now--${RIN[k.tone]}`} key={k.id} id={`kd-koot-${k.id}`} tabIndex={-1}>
                <header>
                  <h3>
                    {k.name} कूट
                    {k.fault && <span className="kd-chip kd-chip--warn">{k.fault}</span>}
                  </h3>
                  <span className={CHIP[k.tone]}>
                    <span className="kd-num">
                      {fmt(k.got)} / {k.max}
                    </span>
                  </span>
                </header>
                <span className={`kd-meter kd-meter--${k.tone}`} role="img" aria-label={`${k.max} में से ${fmt(k.got)} गुण`}>
                  <i style={{ width: `${(k.got / k.max) * 100}%` }} />
                </span>
                <p className="kd-yoga__basis">
                  {m.labels[0]}: {k.a} · {m.labels[1]}: {k.b}
                </p>
                <p>{k.why}</p>
                <p>{k.means}</p>
                {k.fault && <p className={k.parihar ? "kd-milan__soft" : "kd-milan__hard"}>{k.parihar ? `परिहार: ${k.parihar}` : `${k.fault} का कोई परिहार इन दोनों कुंडलियों में नहीं मिलता।`}</p>}
                <Fold label={`${k.name} कूट क्या देखता है`}>
                  <p>{k.what}</p>
                </Fold>
              </article>
            ))}
          </div>

          <div className="kd-grid2">
            <div className="kd-card">
              <h3>राशि चक्र पर दोनों के चंद्र</h3>
              <MoonRing a={m.sides[0].lon} b={m.sides[1].lon} />
              <p className="kd-small kd-milan__key">
                <b className="kd-milan__a">●</b> {m.labels[0]}: {m.sides[0].nakshatra} नक्षत्र, {m.sides[0].rashi} राशि · <b className="kd-milan__b">●</b> {m.labels[1]}: {m.sides[1].nakshatra} नक्षत्र, {m.sides[1].rashi} राशि
              </p>
              {m.mangal && <p className={m.mangal.tone === "warn" ? "kd-milan__hard" : "kd-milan__soft"}>{m.mangal.text}</p>}
            </div>
            <div className="kd-card">
              <h3>दोनों की जन्म राशि और नक्षत्र</h3>
              <div className="kd-scroll">
                <table className="kd-table">
                  <thead>
                    <tr>
                      <th scope="col">आधार</th>
                      <th scope="col">
                        {m.labels[0]}: {m.sides[0].name}
                      </th>
                      <th scope="col">
                        {m.labels[1]}: {m.sides[1].name}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map(([name, k]) => (
                      <tr key={name}>
                        <th scope="row">{name}</th>
                        <td>{val(m.sides[0], k)}</td>
                        <td>{val(m.sides[1], k)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="kd-card">
            <h3>ध्यान रखने की बातें</h3>
            <ul className="kd-points">
              {m.notes.map((t) => (
                <li key={t}>{t}</li>
              ))}
              <li>वश्य और गण की तालिकाएँ अलग-अलग पंचांगों में एक-दो खानों में 1 अंक तक अलग मिलती हैं; यहाँ उत्तर भारत में प्रचलित तालिकाएँ ली गई हैं। परिहार के नियम बताए गए हैं, पर गुणों में जोड़े नहीं गए।</li>
              <li>गुण मिलान मेल की एक कसौटी है। विवाह का निर्णय दोनों की सहमति, परिवार, स्वास्थ्य और दोनों कुंडलियों के पूरे विचार (सप्तम भाव, शुक्र, गुरु और दशा) से होता है।</li>
            </ul>
          </div>
        </>
      )}
    </Section>
  );
}
