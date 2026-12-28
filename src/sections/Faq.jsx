// src/sections/Faq.jsx
// Plain questions with plain answers. The same list feeds the FAQPage JSON-LD
// in data/seo.js, so what a search engine reads is exactly what a visitor can
// read here. Native <details>: keyboard accessible, no script, and the answers
// stay in the prerendered HTML.

import React from "react";
import { Head } from "../components/ui/Head";
import { FAQ } from "../data/seo";

export default function Faq() {
  return (
    <section id="faq">
      <Head title="Frequently asked questions" />
      <div className="faq">
        {FAQ.map((f, i) => (
          <details key={f.q} open={i === 0}>
            <summary lang={f.lang}>
              <span>{f.q}</span>
              <i aria-hidden="true" />
            </summary>
            <p lang={f.lang}>{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
