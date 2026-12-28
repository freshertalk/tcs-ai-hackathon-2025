// src/sections/About.jsx
// The figures, then the two halves of the person: the day's work and the night's.
import React from "react";
import { Reveal, MaskLine, Counter } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { PROFILE, EDUCATION, LANGUAGES, YEARS } from "../data/profile";
import { AUTHOR } from "../data/author";

const STATS = [
  { to: YEARS, suffix: "+", label: "Years of experience" },
  { to: 9, suffix: "", label: "Initiatives led" },
  { to: 12, suffix: "+", label: "Programmes delivered" },
  { to: 2, suffix: "", label: "SAP certifications" },
];

const FACTS = [
  ["Now", PROFILE.designation],
  ["Based in", PROFILE.location],
  ["Education", EDUCATION.map((e) => e.degree.split("—")[0].trim()).join(", ")],
  ["Languages", `${LANGUAGES.map((l) => l.name).join(", ")}, भोजपुरी`],
];

export default function About() {
  return (
    <>
      <section className="figures" aria-label="In figures">
        <Scene3d className="shell figures__row">
          {STATS.map((s) => (
            <div className="figures__one" key={s.label}>
              <div className="figures__block" data-solid="roll">
                <b>
                  <Counter to={s.to} suffix={s.suffix} />
                </b>
                <span>{s.label}</span>
              </div>
            </div>
          ))}
        </Scene3d>
      </section>

      <section className="band about" id="about">
        <div className="shell">
          <h2 className="big about__say">
            <MaskLine>I design systems where</MaskLine>
            <MaskLine delay={0.08}>nothing is allowed to slip —</MaskLine>
            <MaskLine delay={0.16}>
              <em>and write about people who did.</em>
            </MaskLine>
          </h2>

          <div className="about__text">
            <Reveal>
              <p className="about__lead">{PROFILE.summary}.</p>
            </Reveal>
            <Reveal delay={0.08}>
              <p>{PROFILE.longSummary}</p>
            </Reveal>
          </div>

          <Scene3d className="twain" tilt={4}>
            <div className="twain__half">
              <div className="twain__in" data-solid="door">
                <h3>By day</h3>
                <p>
                  Architect cloud-native SAP applications and run the delivery around them — design reviews, estimates, release plans,
                  mentoring.
                </p>
              </div>
            </div>
            <div className="twain__half">
              <div className="twain__in" data-solid="door">
                <h3>By night</h3>
                <p lang="hi">हिन्दी में लिखते हैं — उन लोगों के बारे में, जिनसे ज़िंदगी में कहीं कुछ छूट गया।</p>
              </div>
            </div>
            <p className="twain__last" lang="hi">
              <span className="twain__motto" data-solid="fold" data-dark>
                {AUTHOR.motto}
              </span>
            </p>
          </Scene3d>

          <Scene3d as="ul" className="facts">
            {FACTS.map(([k, v]) => (
              <li key={k}>
                <div className="facts__block" data-solid="roll">
                  <span>{k}</span>
                  <b>{v}</b>
                </div>
              </li>
            ))}
          </Scene3d>
        </div>
      </section>
    </>
  );
}
