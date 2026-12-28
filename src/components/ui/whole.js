// src/components/ui/whole.js
// A browser may end a line inside "AI-assisted", "Fiori/UI5" or "पले-बढ़े", after the hyphen or the slash. The owner wants every
// word kept in one piece (28 Dec 2026), on every device: whole(text) gives such words a span that never wraps (.w in page.css).
import React from "react";

// a web address is too long for a phone's line: it may go on after a slash, and nowhere else
const ADDRESS = /^[\w.-]+\.(com|org|in)\/\S/;
const pieces = (t) => (ADDRESS.test(t) ? t.match(/[^/]+\/?/g) : [t]);

export function whole(text) {
  if (typeof text !== "string") return text;
  return text.split(/(\s+)/).map((t, i) =>
    /\S[-/\u2010-\u2013]\S/.test(t) ? (
      pieces(t).map((p, k) => (
        <React.Fragment key={`${i}-${k}`}>
          {k > 0 && <wbr />}
          <span className="w">{p}</span>
        </React.Fragment>
      ))
    ) : (
      t
    )
  );
}
