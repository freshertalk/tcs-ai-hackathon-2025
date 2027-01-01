// src/sections/Credentials.jsx
// Certifications, recognition and education, side by side.
import React, { useRef } from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { useSlide } from "../hooks/useFeel";
import { CERTS } from "../data/certs";
import { AWARDS } from "../data/awards";
import { EDUCATION } from "../data/profile";

const LISTS = [
  ["Certifications", CERTS.map((c) => [c])],
  ["Recognition", AWARDS.map((a) => [a])],
  ["Education", EDUCATION.map((e) => [e.degree, `${e.institute}${e.city ? `, ${e.city}` : ""}, ${e.year}, ${e.score}`])],
];

export default function Credentials() {
  const row = useRef(null);
  useSlide(row);
  return (
    <section className="band band--stone" id="credentials">
      <div className="shell">
        <Head title="Credentials" />
        <div className="cred" ref={row} role="group" aria-label="Credentials, by kind">
          {LISTS.map(([title, rows]) => (
            <div className="tile" key={title} data-rise="">
              <h3>{title}</h3>
              <ul>
                {rows.map(([name, more]) => (
                  <li key={name}>
                    {whole(name)}
                    {more && <small>{whole(more)}</small>}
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
