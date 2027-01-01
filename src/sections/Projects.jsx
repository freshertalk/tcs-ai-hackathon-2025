// src/sections/Projects.jsx
// Every project on the page at once (2 Jan 2027, the owner: nothing to slide sideways for). Eleven cards, the current programme over
// two places: twelve places, which fill rows of four, three and two alike.
import React from "react";
import { Head, Arrow } from "../components/ui/Head";
import { whole } from "../components/ui/whole";
import { PROJECTS } from "../data/projects";

export default function Projects() {
  return (
    <section className="band" id="projects">
      <div className="shell">
        <Head title="Selected projects">Clients are named where they can be named, and described where they cannot.</Head>
        <ul className="works" data-rise="">
          {PROJECTS.map((p) => (
            <li className="card" key={p.name}>
              <p className="card__k">
                <span>{p.badge}</span>
                <span>{p.year}</span>
              </p>
              <h3>{whole(p.name)}</h3>
              <p>{whole(`${p.desc}.`)}</p>
              <p className="card__t">{whole(p.tags.join(", "))}</p>
              {p.href && (
                <a className="more" href={p.href} target="_blank" rel="noreferrer">
                  {p.href.replace("https://", "")}
                  <Arrow />
                </a>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
