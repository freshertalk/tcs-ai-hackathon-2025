// src/sections/Hero.jsx
// The name and the offer on the left, Vinay's photograph on the right as a small name card: the plain picture, with no motion on it
// (his wish, 28 Dec 2026). On a phone the words come first and the card follows them.
import React from "react";
import { MaskLine, Arrow, Reveal } from "../components/ui/motion";
import Picture from "../components/ui/Picture";
import { scrollToId } from "../hooks/useSmoothScroll";
import { PROFILE } from "../data/profile";

const to = (id) => (e) => {
  e.preventDefault();
  scrollToId(id, 62);
};

export default function Hero() {
  return (
    <section className="intro" id="top">
      <div className="shell intro__row">
        <div className="intro__words">
          <p className="intro__open">Open to architecture roles</p>
          <h1 className="intro__name">
            <MaskLine>Vinay Kumar</MaskLine>
            <MaskLine delay={0.1}>Tiwari</MaskLine>
          </h1>
          <Reveal y={14} delay={0.15}>
            <p className="intro__role">SAP BTP Solution Architect and Hindi author</p>
          </Reveal>
          <Reveal y={14} delay={0.2}>
            <p className="intro__blurb">
              Raised in Ghazipur, trained in Pune, seasoned in Bengaluru, working from Noida. By day I architect cloud-native SAP systems where
              every mistake is caught; by night I write Hindi fiction about the ones where nothing can be put right.
            </p>
          </Reveal>
          <Reveal y={14} delay={0.25} className="intro__go">
            <a className="go go--main" href="#work" onClick={to("work")}>
              My work
              <Arrow />
            </a>
            <a className="go go--line" href="#writer" onClick={to("writer")}>
              The writer
            </a>
          </Reveal>
        </div>
        {/* the photograph as a name card: smaller, never the first thing on a phone (the owner, 28 Dec 2026) */}
        <figure className="intro__card">
          <div className="intro__frame">
            <Picture
              className="intro__him"
              name="vinay-portrait"
              smallName="vinay-portrait-sm"
              sizes="(max-width: 699px) 300px, 380px"
              alt="Vinay Kumar Tiwari — SAP BTP Solution Architect and Hindi author"
              width="1000"
              height="1250"
              loading="eager"
              fetchPriority="high"
            />
          </div>
          <figcaption className="intro__now">
            <b>{PROFILE.designation}</b>
            <span>{PROFILE.company}</span>
            <span className="intro__where">{PROFILE.location}</span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
