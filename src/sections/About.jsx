// src/sections/About.jsx
// The figures, then the professional summary with the facts beside it.
import React from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { PROFILE, EDUCATION, LANGUAGES, YEARS } from "../data/profile";

const STATS = [
  [`${YEARS}+`, "Years of experience"],
  ["9", "Initiatives led"],
  ["12+", "Programmes delivered"],
  ["2", "SAP certifications"],
];

const FACTS = [
  ["Current role", PROFILE.designation],
  ["Company", PROFILE.company],
  ["Location", PROFILE.location],
  ["Education", EDUCATION.map((e) => e.degree.split("—")[0].trim()).join(", ")],
  ["Languages", LANGUAGES.map((l) => l.name).join(", ")],
];

export default function About() {
  return (
    <>
      <section className="figures" aria-label="In figures">
        <ul className="shell figures__row">
          {STATS.map(([n, label]) => (
            <li key={label}>
              <b>{n}</b>
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="band" id="about">
        <div className="shell">
          <Head title="About" />
          <div className="about">
            <div className="about__text flow">
              <p className="about__lead">{whole(`${PROFILE.summary}.`)}</p>
              <p>{whole(PROFILE.longSummary)}</p>
            </div>
            <dl className="table">
              {FACTS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{whole(v)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>
    </>
  );
}
