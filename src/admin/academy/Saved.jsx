// Your bookmarks and notes, newest first.

import React from "react";
import Skeleton from "../ux/Skeleton";
import { day } from "./parts";
import useRead from "../useRead";

export function openRef(nav, ref) {
  if (ref.startsWith("term:")) return nav.term(ref.slice(5));
  if (ref.startsWith("scen:")) return nav.tab("practice");
  return nav.chapter(ref);
}

export default function Saved({ nav }) {
  const { data: d, error } = useRead("/api/admin/academy/saved", { topics: ["academy-me"] });
  if (!d) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Reading your notes…" lines={4} />;
  const list = (title, items, empty, text) => (
    <section className="an-card" aria-label={title}>
      <h3>
        {title} ({items.length})
      </h3>
      {items.length ? (
        <ul className="acd-saved">
          {items.map((x) => (
            <li key={x.ref}>
              <button type="button" className="acd-link" onClick={() => openRef(nav, x.ref)}>
                {x.title}
              </button>
              {text && <p>{x.text}</p>}
              <small>{day(x.at)}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="acd-note">{empty}</p>
      )}
    </section>
  );
  return (
    <div className="acd-two acd-two--top">
      {list("Bookmarks", d.bookmarks, "Press ☆ Bookmark on a chapter or a term to keep it here.", false)}
      {list("Notes", d.notes, "Write a note at the end of any chapter or term.", true)}
    </div>
  );
}
