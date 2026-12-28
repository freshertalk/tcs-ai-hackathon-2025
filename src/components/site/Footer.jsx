// src/components/site/Footer.jsx
// One line: only what the navbar does not already offer (the owner, 28 Dec 2026).
import React from "react";
import { PROFILE } from "../../data/profile";
import { AUTHOR } from "../../data/author";

export default function Footer() {
  return (
    <footer className="base">
      <div className="shell base__row">
        <span>© {new Date().getFullYear()} Vinay Kumar Tiwari</span>
        <ul>
          <li>
            <a href={PROFILE.instagram} target="_blank" rel="noreferrer">
              Instagram
            </a>
          </li>
          <li>
            <a href={AUTHOR.novel.href} target="_blank" rel="noreferrer">
              Hindi Readers Club
            </a>
          </li>
          <li>
            {/* plain <a>, not <Link>: a static file must not be routed by React */}
            <a href="/sitemap.xml">Sitemap</a>
          </li>
        </ul>
      </div>
    </footer>
  );
}
