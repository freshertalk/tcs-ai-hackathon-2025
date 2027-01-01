// src/sections/Experience.jsx
// One employer on screen at a time. Four stacked employers used to make this
// the longest block on the page (5,000+ px on a phone); tabs keep every job
// one tap away while the page stays short.

import React, { useRef, useState } from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { EXPERIENCE } from "../data/experience";
import { YEARS } from "../data/profile";
import { useGlide } from "../hooks/useFeel";

const short = (name) =>
  name
    .replace("Tata Consultancy Services", "TCS")
    .replace(" India Pvt. Ltd.", "")
    .replace(/ · /g, " + ");

const span = (period) => {
  const m = period.match(/(\d{4})\D+?(Present|\d{4})/);
  return m ? `${m[1]} — ${m[2] === "Present" ? "Now" : m[2]}` : period;
};

// the data keeps its middle dots (search engines read them); this typeface sets commas better
const commas = (s) => s.replace(/ · /g, ", ");

export default function Experience() {
  const [active, setActive] = useState(0);
  const tabs = useRef([]);
  const bar = useRef(null);
  useGlide(bar, active);
  const co = EXPERIENCE[active];

  // arrow keys move between tabs, as a tablist should
  const onKey = (e) => {
    const n = EXPERIENCE.length;
    let next = null;
    // left/right for the row of tabs on a phone; up/down as well, for the rail they become on a wide screen
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (active + 1) % n;
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (active - 1 + n) % n;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = n - 1;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <section className="band band--stone" id="work">
      <div className="shell">
        <Head title="Professional experience">
          {`${YEARS}+ years across five companies, from enterprise Java and microservices to SAP BTP solution architecture.`}
        </Head>

        {/* employers and the selected one's work: side by side on a wide screen */}
        <div className="xp__body" data-rise="">
          <div
            className="xp__tabs"
            ref={bar}
            role="tablist"
            aria-label="Employers"
            onKeyDown={onKey}
          >
            {EXPERIENCE.map((c, i) => (
              <button
                key={`${c.company}-${i}`}
                ref={(el) => (tabs.current[i] = el)}
                role="tab"
                id={`xp-tab-${i}`}
                aria-selected={active === i}
                aria-controls="xp-panel"
                tabIndex={active === i ? 0 : -1}
                className={`xp__tab ${active === i ? "is-on" : ""}`}
                onClick={() => setActive(i)}
              >
                <span className="xp__tab-n">{short(c.company)}</span>
                <span className="xp__tab-p">{span(c.period)}</span>
              </button>
            ))}
          </div>

          <div key={active} id="xp-panel" role="tabpanel" aria-labelledby={`xp-tab-${active}`} className="xp__panel">
            <div className="xp__top">
              <h3>{whole(co.role)}</h3>
              <p className="xp__co">
                {co.company}, {commas(co.period)}
              </p>
              <p className="flow">{whole(co.blurb)}</p>
            </div>
            {co.items.map((it) => (
              <article className="xp__item" key={it.title}>
                <div>
                  <h4>{whole(it.title)}</h4>
                  <p>{whole(it.client)}</p>
                  <p>{whole(commas(it.time))}</p>
                </div>
                <div>
                  <ul>
                    {it.points.map((p) => (
                      <li key={p}>{whole(p)}</li>
                    ))}
                  </ul>
                  <p className="xp__tags">
                    <b>Technologies:</b> {whole(it.tags.join(", "))}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
