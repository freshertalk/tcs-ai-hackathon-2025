// src/components/ui/Head.jsx
// The heading every section of the public page shares, and the arrow its links carry.
import React from "react";
import { whole } from "./whole";

export function Head({ title, lang, children }) {
  return (
    <div className="head" data-rise="">
      <h2 lang={lang}>{title}</h2>
      {children && <p>{whole(children)}</p>}
    </div>
  );
}

export const Arrow = ({ size = 14 }) => (
  <svg className="arrow" width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M2 8h11M9 3.500 13.500 8 9 12.500" stroke="currentColor" strokeWidth="1.8" />
  </svg>
);
