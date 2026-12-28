// src/components/site/Footer.jsx
import React from "react";
import { scrollToId } from "../../hooks/useSmoothScroll";
import { PROFILE } from "../../data/profile";
import { AUTHOR } from "../../data/author";

const OUT = [
  ["LinkedIn", PROFILE.linkedin],
  ["Instagram", PROFILE.instagram],
  ["Hindi Readers Club", AUTHOR.novel.href],
];

export default function Footer({ links = [] }) {
  const go = (id) => (e) => {
    e.preventDefault();
    scrollToId(id, id === "top" ? 0 : 72);
  };
  return (
    <footer className="base">
      <div className="shell">
        <div className="foot__cols">
          <div>
            <b>Vinay Kumar Tiwari</b>
            <p>SAP BTP Solution Architect and Hindi author</p>
          </div>
          <nav aria-label="Sections">
            <b>On this page</b>
            <ul className="foot__two">
              {links.map((l) => (
                <li key={l.id}>
                  <a href={`#${l.id}`} onClick={go(l.id)}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <b>Elsewhere</b>
            <ul>
              {OUT.map(([label, href]) => (
                <li key={label}>
                  <a href={href} target="_blank" rel="noreferrer">
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="foot__end">
          <span>© {new Date().getFullYear()} Vinay Kumar Tiwari</span>
          {/* plain <a>, not <Link>: a static file must not be routed by React */}
          <a href="/sitemap.xml">Sitemap</a>
        </div>
      </div>
    </footer>
  );
}
