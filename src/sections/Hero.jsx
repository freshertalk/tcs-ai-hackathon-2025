// src/sections/Hero.jsx
// What he does, his name, the offer and two ways on; the four figures in one ruled row; and his photograph beside them: the plain
// picture, never animated (his wish, 28 Dec 2026). On a phone the name and the words come first, the photograph last (1 Jan 2027).
import React from "react";
import Picture from "../components/ui/Picture";
import { scrollToId } from "../hooks/useSmoothScroll";
import { PROFILE, YEARS } from "../data/profile";

const STATS = [
  [`${YEARS}+`, "Years of experience"],
  ["9", "Initiatives led"],
  ["12+", "Programmes delivered"],
  ["2", "SAP certifications"],
];

const to = (id) => (e) => {
  e.preventDefault();
  scrollToId(id, 56);
};

export default function Hero() {
  return (
    <section className="hero" id="top">
      <div className="shell hero__grid">
        <div className="hero__main">
          <p className="hero__role">SAP BTP Solution Architect and Hindi author</p>
          <h1>Vinay Kumar Tiwari</h1>
          <p className="hero__text">
            Solution architecture and technical delivery on SAP Business Technology Platform for enterprise clients: design reviews, estimates,
            release plans and mentoring, from first workshop to production.
          </p>
          <div className="hero__go">
            <a className="go go--main" href="#projects" onClick={to("projects")}>
              View projects
            </a>
            <a className="go go--line" href="#contact" onClick={to("contact")}>
              Contact
            </a>
          </div>
        </div>
        <ul className="hero__figures" aria-label="In figures">
          {STATS.map(([n, label]) => (
            <li key={label}>
              <b data-count="">{n}</b>
              <span>{label}</span>
            </li>
          ))}
        </ul>
        <figure className="hero__card">
          <Picture
            className="hero__him"
            name="vinay-portrait"
            smallName="vinay-portrait-sm"
            sizes="(max-width: 899px) 90px, 300px"
            alt="Vinay Kumar Tiwari — SAP BTP Solution Architect and Hindi author"
            width="1000"
            height="1250"
            loading="eager"
            fetchPriority="high"
          />
          <figcaption>
            <b>{PROFILE.designation}</b>
            <span>{PROFILE.company}</span>
            <span>{PROFILE.location}</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
