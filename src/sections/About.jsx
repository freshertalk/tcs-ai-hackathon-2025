// src/sections/About.jsx
// The professional summary, and the facts under it.
import React from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { PROFILE, EDUCATION, LANGUAGES } from "../data/profile";

const FACTS = [
  ["Current role", PROFILE.designation],
  ["Company", PROFILE.company],
  ["Location", PROFILE.location],
  ["Education", EDUCATION.map((e) => e.degree.split("—")[0].trim()).join(", ")],
  ["Languages", LANGUAGES.map((l) => l.name).join(", ")],
];

export default function About() {
  return (
    <section className="band" id="about">
      <div className="shell">
        <Head title="About" />
        <div className="about">
          <div className="about__text flow" data-rise="">
            <p className="about__lead">{whole(`${PROFILE.summary}.`)}</p>
            <p>{whole(PROFILE.longSummary)}</p>
          </div>
          <dl className="known" data-rise="">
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
  );
}
