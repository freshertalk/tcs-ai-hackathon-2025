// src/sections/Stack.jsx
import React from "react";
import { Reveal, MaskLine } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { SKILLS, SKILL_GROUPS } from "../data/profile";

const ICON = {
  sap: <path d="M7 18a4.500 4.500 0 0 1-.6-8.960A6 6 0 0 1 18 10.200 3.900 3.900 0 0 1 17.500 18Z" />,
  ai: <path d="M12 3.500 13.900 9l5.600 2-5.600 2L12 18.500 10.100 13l-5.600-2 5.600-2ZM19 16.500v4M17 18.500h4" />,
  engineering: <path d="m8.500 7-5 5 5 5M15.500 7l5 5-5 5M13.500 4.500l-3 15" />,
  architecture: <path d="m12 3.500 8.500 4.500L12 12.500 3.500 8ZM3.500 12l8.500 4.500 8.500-4.500M3.500 16l8.500 4.500 8.500-4.500" />,
};

export default function Stack() {
  return (
    <section className="band" id="stack">
      <div className="shell">
        <div className="head">
          <h2 className="big">
            <MaskLine>The stack behind</MaskLine>
            <MaskLine delay={0.08}>
              <em>the delivery</em>
            </MaskLine>
          </h2>
          <Reveal delay={0.12}>
            <p>
              Four columns, one job: get enterprise software into production without breaking the core. Everything here is something I have
              shipped, not something I have read about.
            </p>
          </Reveal>
        </div>

        <Scene3d className="tiles" tilt={7}>
          {SKILL_GROUPS.map((g) => (
            <div key={g.key}>
              <div className={`tile tile--${g.key}`} data-solid="door">
                <span className="tile__ico">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    {ICON[g.key]}
                  </svg>
                </span>
                <h3>{g.title}</h3>
                <span className="tile__note">{g.note}</span>
                <ul>
                  {SKILLS[g.key].map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </Scene3d>
      </div>
    </section>
  );
}
