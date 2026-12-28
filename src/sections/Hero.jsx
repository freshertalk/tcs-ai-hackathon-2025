// src/sections/Hero.jsx
// His name at full size, then one tile with the offer, the figures and his photograph: the plain picture, never animated (his wish,
// 28 Dec 2026). On a phone the name and the words come first.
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
  scrollToId(id, 52);
};

export default function Hero() {
  return (
    <section className="hero" id="top">
      <div className="shell">
        <h1>Vinay Kumar Tiwari</h1>
        <div className="hero__line">
          <p className="hero__role">SAP BTP Solution Architect and Hindi author</p>
          <div className="hero__go">
            <a className="go go--main" href="#projects" onClick={to("projects")}>
              View projects
            </a>
            <a className="go go--line" href="#contact" onClick={to("contact")}>
              Contact
            </a>
          </div>
        </div>
        <div className="hero__tile">
          <div className="hero__words">
            <p className="hero__text">
              Solution architecture and technical delivery on SAP Business Technology Platform for enterprise clients: design reviews, estimates,
              release plans and mentoring, from first workshop to production.
            </p>
            <ul className="hero__figures" aria-label="In figures">
              {STATS.map(([n, label]) => (
                <li key={label}>
                  <b>{n}</b>
                  <span>{label}</span>
                </li>
              ))}
            </ul>
          </div>
          <figure className="hero__card">
            <Picture
              className="hero__him"
              name="vinay-portrait"
              smallName="vinay-portrait-sm"
              sizes="(max-width: 899px) 120px, 340px"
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
      </div>
    </section>
  );
}
