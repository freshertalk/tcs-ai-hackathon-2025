// src/sections/Stack.jsx
// What he works with, in four columns. Content lives in SKILLS and SKILL_GROUPS (src/data/profile.js).
import React, { useRef } from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { useSlide } from "../hooks/useFeel";
import { SKILLS, SKILL_GROUPS } from "../data/profile";

const ICON = {
  sap: <path d="M7 18a4.500 4.500 0 0 1-.6-8.960A6 6 0 0 1 18 10.200 3.900 3.900 0 0 1 17.500 18Z" />,
  ai: <path d="M12 3.500 13.900 9l5.600 2-5.600 2L12 18.500 10.100 13l-5.600-2 5.600-2ZM19 16.500v4M17 18.500h4" />,
  engineering: <path d="m8.500 7-5 5 5 5M15.500 7l5 5-5 5M13.500 4.500l-3 15" />,
  architecture: <path d="m12 3.500 8.500 4.500L12 12.500 3.500 8ZM3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500" />,
};

export default function Stack() {
  const row = useRef(null);
  useSlide(row);
  return (
    <section className="band band--stone" id="stack">
      <div className="shell">
        <Head title="Expertise">
          Taking enterprise software into production without breaking the core. Everything listed here has been used on delivered work.
        </Head>
        <div className="skills" ref={row} role="group" aria-label="Expertise, by field">
          {SKILL_GROUPS.map((g) => (
            <div className="tile" key={g.key} data-rise="">
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {ICON[g.key]}
              </svg>
              <h3>{whole(g.title)}</h3>
              <ul>
                {SKILLS[g.key].map((s) => (
                  <li key={s}>
                    <span className="w">{s}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
