// src/sections/Hero.jsx
// The name and the offer on the left, Vinay on the right. The photograph is there from the first paint; where 3D can run,
// src/three/figure.js takes its place in the same pose and adds depth.
import React from "react";
import { MaskLine, Arrow, Reveal } from "../components/ui/motion";
import Live3D from "../components/site/Live3D";
import { scrollToId } from "../hooks/useSmoothScroll";
import { PROFILE } from "../data/profile";

const base = process.env.PUBLIC_URL || "";
const begin = (engine, canvas, onReady) => engine.mountFigure(canvas, { cutout: `${base}/vinay-cutout.webp`, depth: `${base}/vinay-depth.webp`, onReady });

const to = (id) => (e) => {
  e.preventDefault();
  scrollToId(id, 62);
};

export default function Hero() {
  return (
    <section className="intro" id="top">
      <div className="shell intro__row">
        <div className="intro__words">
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
          <Reveal y={14} delay={0.3}>
            <p className="intro__now">
              {PROFILE.designation}, {PROFILE.company}
              <br />
              Open to architecture roles
            </p>
          </Reveal>
        </div>
        <div className="intro__frame">
          <img
            className="intro__him"
            src={`${base}/vinay-cutout.webp`}
            srcSet={`${base}/vinay-cutout-sm.webp 560w, ${base}/vinay-cutout.webp 1000w`}
            sizes="(max-width: 699px) 100vw, 46vw"
            alt="Vinay Kumar Tiwari — SAP BTP Solution Architect and Hindi author"
            width="1000"
            height="1250"
            fetchPriority="high"
          />
          <Live3D className="intro__live" box=".intro__frame" start={begin} early />
        </div>
      </div>
    </section>
  );
}
