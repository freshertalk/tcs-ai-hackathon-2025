// src/sections/Hero.jsx
// Who he is and what he does, with his photograph beside it: the plain picture, never animated (his wish, 28 Dec 2026).
// On a phone the words come first and the photograph follows as a small profile row.
import React from "react";
import Picture from "../components/ui/Picture";
import { Arrow } from "../components/ui/Head";
import { scrollToId } from "../hooks/useSmoothScroll";
import { PROFILE } from "../data/profile";

const to = (id) => (e) => {
  e.preventDefault();
  scrollToId(id, 72);
};

export default function Hero() {
  return (
    <section className="hero" id="top">
      <div className="shell hero__row">
        <div className="hero__words">
          <h1>Vinay Kumar Tiwari</h1>
          <p className="hero__role">SAP BTP Solution Architect and Hindi author</p>
          <p className="hero__text flow">
            Solution architecture and technical delivery on SAP Business Technology Platform for enterprise clients: design reviews, estimates,
            release plans and mentoring, from first workshop to production.
          </p>
          <div className="hero__go">
            <a className="go go--main" href="#projects" onClick={to("projects")}>
              View projects
              <Arrow />
            </a>
            <a className="go go--line" href="#contact" onClick={to("contact")}>
              Contact
            </a>
          </div>
        </div>
        <figure className="hero__card">
          <Picture
            className="hero__him"
            name="vinay-portrait"
            smallName="vinay-portrait-sm"
            sizes="(max-width: 899px) 130px, 360px"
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
