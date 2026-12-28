// src/sections/Faq.jsx
// Plain questions with plain answers. The same list feeds the FAQPage JSON-LD
// in data/seo.js, so what a search engine reads is exactly what a visitor can
// read here. Native <details>: keyboard accessible, no script, and the answers
// stay in the prerendered HTML.

import React from "react";
import { Reveal, MaskLine } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { FAQ } from "../data/seo";

export default function Faq() {
  return (
    <section className="band band--stone faq" id="faq">
      <div className="shell">
        <div className="head">
          <div>
            <h2 className="big">
              <MaskLine>Questions people ask</MaskLine>
              <MaskLine delay={0.08}>
                <em>about Vinay</em>
              </MaskLine>
            </h2>
          </div>
          <Reveal delay={0.16}>
            <p className="head__note">
              The short version of who he is, what he does and where to find
              his work.
            </p>
          </Reveal>
        </div>

        <Scene3d className="faq__list by-item" tilt={2.5}>
          {FAQ.map((f, i) => (
            <div key={f.q}>
              <details className="faq__item" data-solid="fold" open={i === 0}>
                <summary className="faq__q" lang={f.lang}>
                  <span>{f.q}</span>
                  <i aria-hidden="true" />
                </summary>
                <p className="faq__a" lang={f.lang}>
                  {f.a}
                </p>
              </details>
            </div>
          ))}
        </Scene3d>
      </div>
    </section>
  );
}
