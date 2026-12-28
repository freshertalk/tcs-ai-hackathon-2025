// src/sections/Projects.jsx
// The projects as case cards: six at first, the rest behind one button. All of them are in the page from the start, so a search
// engine reads the whole list.
import React, { useState } from "react";
import { whole } from "../components/ui/whole";
import { Head, Arrow } from "../components/ui/Head";
import { PROJECTS } from "../data/projects";

const FIRST = 6;

export default function Projects() {
  const [all, setAll] = useState(false);
  return (
    <section className="band" id="projects">
      <div className="shell">
        <Head title="Selected projects">Clients are named where they can be named, and described where they cannot.</Head>
        <ul className="cases" id="cases">
          {PROJECTS.map((p, i) => (
            <li key={p.name} hidden={!all && i >= FIRST}>
              <p className="cases__k">
                <span>{p.badge}</span>
                <span>{p.year}</span>
              </p>
              <h3>{whole(p.name)}</h3>
              <p className="cases__d">{whole(`${p.desc}.`)}</p>
              <p className="cases__t">{whole(p.tags.join(", "))}</p>
              {p.href && (
                <a className="more" href={p.href} target="_blank" rel="noreferrer">
                  {p.href.replace("https://", "")}
                  <Arrow />
                </a>
              )}
            </li>
          ))}
        </ul>
        {PROJECTS.length > FIRST && (
          <button className="go go--line cases__all" onClick={() => setAll((v) => !v)} aria-expanded={all} aria-controls="cases">
            {all ? "Show fewer projects" : `Show all ${PROJECTS.length} projects`}
          </button>
        )}
      </div>
    </section>
  );
}
