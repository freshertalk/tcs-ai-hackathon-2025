// src/sections/Stack.jsx
import React from "react";
import { motion, Reveal, MaskLine, Stagger, riseItem } from "../components/ui/motion";
import { SKILLS, SKILL_GROUPS } from "../data/profile";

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

        <Stagger className="tiles" stagger={0.08} amount={0.1}>
          {SKILL_GROUPS.map((g) => (
            <motion.div className={`tile tile--${g.key}`} key={g.key} variants={riseItem}>
              <h3>{g.title}</h3>
              <span className="tile__note">{g.note}</span>
              <ul>
                {SKILLS[g.key].map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </motion.div>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
