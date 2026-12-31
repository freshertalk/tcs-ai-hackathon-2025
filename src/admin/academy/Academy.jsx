// Market Academy (/vdesk/academy, 29 Nov 2026): the owner's own offline course on the Indian stock market, from zero to
// professional level. The course is written once and saved in the database; reading, testing and revising ask no AI.
//
// Where you are is in the address (?tab=, ?chapter=, ?module-test=, ?term=), so Back works and a link can point at a chapter.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Shell from "../Shell";
import { api } from "../api";
import Skeleton from "../ux/Skeleton";
import { PageBar, PageHead } from "../ux/PageKit";
import Course from "./Course";
import Reader from "./Reader";
import Quiz from "./Quiz";
import Glossary, { TermPage } from "./Glossary";
import Practice from "./Practice";
import Revision from "./Revision";
import Saved, { openRef } from "./Saved";
import Studio from "./Studio";
import useRead from "../useRead";
import "../stock/analyzer/analyzer.css";
import "../stock/terminal/pages.css";
import "./academy.css";

export const TABS = ["course", "glossary", "practice", "revision", "saved", "writing"];

/** Search over the course's titles, the saved lessons, terms, scenarios and your notes. */
export function SearchBox({ nav }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState(null);
  const latest = useRef("");
  useEffect(() => {
    const query = q.trim();
    latest.current = query;
    if (query.length < 2) {
      setFound(null);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/admin/academy/search?q=${encodeURIComponent(query)}`)
        .then((r) => latest.current === query && setFound(r))
        .catch((e) => latest.current === query && setFound({ results: [], more: 0, error: e.message }));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const open = (r) => {
    setQ("");
    if (r.type === "term") nav.term(r.ref);
    else if (r.type === "note") openRef(nav, r.ref);
    else if (r.type === "module") nav.course(Number(r.ref.slice(1)));
    else nav.chapter(r.ref);
  };
  return (
    <div className="acd-search" role="search">
      <label>
        <span className="adm-sr">Search the course</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} placeholder="Search lessons, terms, scenarios and notes" />
      </label>
      {found && (
        <div className="acd-search__results" role="region" aria-label="Search results">
          <p className="acd-note" role="status">
            {found.error || (found.results.length ? `${found.results.length + found.more} found${found.more ? `; showing the best ${found.results.length}` : ""}` : "Nothing found. Lessons are searched once they are written.")}
          </p>
          <ul>
            {found.results.map((r, i) => (
              <li key={`${r.type}-${r.ref}-${i}`}>
                <button type="button" onClick={() => open(r)}>
                  <small>{r.where}</small>
                  <b>{r.title}</b>
                  {r.snippet && <span>{r.snippet}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function AcademyView() {
  const [params, setParams] = useSearchParams();
  const chapter = params.get("chapter") || "";
  const test = params.get("test") || "";
  const term = params.get("term") || "";
  const openModule = Number(params.get("module")) || 0;
  const tab = TABS.includes(params.get("tab")) ? params.get("tab") : term ? "glossary" : "course";
  const { data: d, error, reload } = useRead("/api/admin/academy", { topics: ["academy", "academy-me"] });

  const go = useCallback(
    (next) => {
      setParams(next);
      if (typeof window !== "undefined" && window.scrollTo) window.scrollTo({ top: 0, behavior: "instant" });
    },
    [setParams]
  );
  const nav = {
    chapter: (id) => go({ chapter: id }),
    quiz: (m) => go({ test: String(m) }),
    term: (slug) => go({ term: slug }),
    tab: (t) => go(t === "course" ? {} : { tab: t }),
    course: (m) => go(m ? { module: String(m) } : {}),
  };
  const inside = Boolean(chapter || test || term);

  const kpis = d
    ? [
        { label: "Chapters read", value: `${d.totals.read} of ${d.totals.chapters}` },
        { label: "Parts written", value: `${d.totals.parts.ready} of ${d.totals.parts.total}`, tip: "Saved in your database and readable without any AI." },
        { label: "Revision due", value: String(d.due), tone: d.due ? "warn" : "" },
        { label: "Term cards", value: `${d.totals.termCards} of ${d.totals.terms}`, more: true },
      ]
    : [];

  return (
    <div className="tm-page acd" data-view="academy">
      {!inside && (
        <PageHead as="h1" title="Market Academy" text="The Indian stock market from zero to professional level: 16 modules, in order. Written once, saved, and read without any AI.">
          <SearchBox nav={nav} />
          <p className="acd-warn">For learning only. AI-written text can be wrong, all examples are hypothetical, and nothing here is advice or a signal to buy or sell.</p>
        </PageHead>
      )}
      <PageBar
        label={chapter && d ? ((d.modules.flatMap((m) => m.chapters).find((c) => c.id === chapter) || {}).number || "") : test ? `Module ${test}` : "Academy"}
        labelTitle={chapter ? "Chapter" : test ? "Test" : "View"}
        kpis={kpis}
        tab={tab}
        onTab={nav.tab}
        clock={false}
        tabs={[
          { id: "course", label: "Course" },
          { id: "glossary", label: "Glossary" },
          { id: "practice", label: "Practice" },
          { id: "revision", label: "Revision", count: d && d.due ? d.due : 0 },
          { id: "saved", label: "My notes" },
          { id: "writing", label: "Writing" },
        ]}
        ariaLabel="Your course at a glance"
        tabsLabel="Parts of the Academy"
      />
      {inside && <SearchBox nav={nav} />}
      {error && !d && (
        <p className="adm-alert adm-alert--error" role="alert">
          {error}
        </p>
      )}
      {chapter ? (
        <Reader id={chapter} nav={nav} />
      ) : test ? (
        <Quiz moduleId={test} nav={nav} />
      ) : term ? (
        <TermPage slug={term} nav={nav} ai={d ? d.ai : null} job={d ? d.job : null} />
      ) : tab === "glossary" ? (
        <Glossary nav={nav} />
      ) : tab === "practice" ? (
        <Practice nav={nav} />
      ) : tab === "revision" ? (
        <Revision nav={nav} />
      ) : tab === "saved" ? (
        <Saved nav={nav} />
      ) : tab === "writing" ? (
        <Studio nav={nav} />
      ) : d ? (
        <Course d={d} nav={nav} openModule={openModule} reload={reload} />
      ) : (
        !error && <Skeleton label="Opening the Academy…" lines={6} tiles={3} />
      )}
    </div>
  );
}

export default function Academy() {
  useEffect(() => {
    const before = document.title;
    document.title = "Market Academy";
    return () => {
      document.title = before;
    };
  }, []);
  return (
    <Shell crumb="Market Academy" wide>
      <AcademyView />
    </Shell>
  );
}
