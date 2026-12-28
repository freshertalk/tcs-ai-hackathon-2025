// src/sections/Writer.jsx
// The other half of the person: the novel, then the bio in Hindi.
// Copy comes from src/data/author.js.

import React from "react";
import { whole } from "../components/ui/whole";
import { Head, Arrow } from "../components/ui/Head";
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
    <section className="band" id="writer">
      <div className="shell">
        <Head title={AUTHOR.heading} lang="hi">
          {AUTHOR.gloss}
        </Head>
        <a className="novel" data-rise="" href={novel.href} target="_blank" rel="noreferrer">
          <span>{novel.note.replace(" · ", ", ")}</span>
          <b lang="hi">{novel.title}</b>
          <span className="more">
            {novel.hrefLabel}
            <Arrow />
          </span>
        </a>
        <div className="author">
          <div className="author__text flow" lang="hi" data-rise="">
            {AUTHOR.lines.map((l) => (
              <p key={l}>{whole(l)}</p>
            ))}
          </div>
          <aside data-rise="">
            <blockquote>
              <p lang="hi">“{AUTHOR.motto}”</p>
              <cite>{AUTHOR.mottoGloss}</cite>
            </blockquote>
            <ul className="author__links">
              {links.map(({ Icon, label, href, ext }) => (
                <li key={label}>
                  <a href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
                    <Icon />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>
    </section>
  );
}
