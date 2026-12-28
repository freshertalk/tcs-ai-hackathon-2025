// src/sections/Writer.jsx
// The other half of the person: the novel, then the bio in Hindi.
// Copy comes from src/data/author.js.

import React from "react";
import { Reveal, MaskLine, Arrow } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { AUTHOR } from "../data/author";

const ICON = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": "true",
};

const Globe = () => (
  <svg viewBox="0 0 24 24" {...ICON}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9S14.600 18.400 12 21c-2.600-2.600-3.900-5.600-3.900-9S9.400 5.600 12 3z" />
  </svg>
);
const Mail = () => (
  <svg viewBox="0 0 24 24" {...ICON}>
    <rect x="3" y="5" width="18" height="14" rx="2.500" />
    <path d="m4 7.500 8 5.500 8-5.500" />
  </svg>
);
const Insta = () => (
  <svg viewBox="0 0 24 24" {...ICON}>
    <rect x="3.500" y="3.500" width="17" height="17" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.200" cy="6.800" r="0.600" fill="currentColor" />
  </svg>
);

export default function Writer() {
  const { connect, novel } = AUTHOR;

  const links = [
    { Icon: Globe, label: connect.websiteLabel, href: connect.website, ext: true },
    { Icon: Mail, label: connect.email, href: `mailto:${connect.email}` },
    { Icon: Insta, label: connect.instagramLabel, href: connect.instagram, ext: true },
  ];

  return (
    <section className="band band--stone" id="writer">
      <div className="shell">
        <div className="head">
          <h2 className="big big--hi" lang="hi">
            <MaskLine>{AUTHOR.heading}</MaskLine>
          </h2>
          <Reveal delay={0.12}>
            <p>{AUTHOR.gloss}</p>
          </Reveal>
        </div>

        <Scene3d tilt={3}>
          <div>
            <a className="novel" data-solid="fold" data-dark href={novel.href} target="_blank" rel="noreferrer">
              <span className="novel__body">
                <span className="novel__k">{novel.note.replace(" · ", ", ")}</span>
                <span className="novel__t" lang="hi">
                  {novel.title}
                </span>
                <span className="novel__h">
                  {novel.hrefLabel}
                  <Arrow size={14} />
                </span>
              </span>
            </a>
          </div>
        </Scene3d>

        <div className="writer__grid">
          {/* -------------------------------------------- the bio, in Hindi */}
          <div className="writer__text" lang="hi">
            {AUTHOR.lines.map((l, i) => (
              <Reveal key={l} delay={i * 0.05} y={22}>
                <p className={i === 0 ? "writer__p writer__p--lead" : "writer__p"}>
                  {l}
                </p>
              </Reveal>
            ))}
          </div>

          {/* ----------------------------------------------------- the side */}
          <aside className="writer__side">
            <Reveal y={24}>
              <blockquote className="writer__motto">
                <p lang="hi">“{AUTHOR.motto}”</p>
                <cite>{AUTHOR.mottoGloss}</cite>
              </blockquote>
            </Reveal>

            <Scene3d as="ul" className="writer__links" tilt={6}>
              {links.map(({ Icon, label, href, ext }) => (
                <li key={label}>
                  <a data-solid="fold" href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
                    <span className="writer__ico">
                      <Icon />
                    </span>
                    {label}
                  </a>
                </li>
              ))}
            </Scene3d>
          </aside>
        </div>
      </div>
    </section>
  );
}
