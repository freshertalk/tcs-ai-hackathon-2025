// src/sections/Projects.jsx
// Every project as a card on one shelf that moves sideways: by finger, by trackpad, by the arrow keys, or with the two buttons.
import React, { useEffect, useRef, useState } from "react";
import { Head, Arrow } from "../components/ui/Head";
import { whole } from "../components/ui/whole";
import { PROJECTS } from "../data/projects";

export default function Projects() {
  const shelf = useRef(null);
  const [end, setEnd] = useState({ first: true, last: false });

  useEffect(() => {
    const el = shelf.current;
    const look = () => {
      const now = { first: el.scrollLeft < 8, last: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 };
      setEnd((was) => (was.first === now.first && was.last === now.last ? was : now));
    };
    look();
    el.addEventListener("scroll", look, { passive: true });
    window.addEventListener("resize", look);
    return () => {
      el.removeEventListener("scroll", look);
      window.removeEventListener("resize", look);
    };
  }, []);

  // as many whole cards as are in view
  const move = (way) => () => {
    const el = shelf.current;
    const card = el.querySelector("li").getBoundingClientRect().width + 16;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: way * card * Math.max(1, Math.floor((el.clientWidth * 0.9) / card)), behavior: calm ? "auto" : "smooth" });
  };

  return (
    <section className="band" id="projects">
      <div className="shell">
        <Head title="Selected projects">Clients are named where they can be named, and described where they cannot.</Head>
      </div>
      <div className="shelf" ref={shelf} role="region" aria-label="Projects, scrolls sideways" tabIndex={0} data-rise="">
        <ul>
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
      <div className="shell shelf__go">
        <button onClick={move(-1)} disabled={end.first} aria-label="Earlier cards">
          <Arrow size={18} />
        </button>
        <button onClick={move(1)} disabled={end.last} aria-label="More projects">
          <Arrow size={18} />
        </button>
      </div>
    </section>
  );
}
