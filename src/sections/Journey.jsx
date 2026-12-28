// src/sections/Journey.jsx
// The path from Ghazipur to Noida, by way of Indore, Pune and Bengaluru, as one line of dated stops.
// Content lives in JOURNEY (src/data/profile.js).
import React from "react";
import { Reveal, MaskLine } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { JOURNEY } from "../data/profile";

const city = (place) => place.split(", ")[0];
const state = (place) => place.split(", ").slice(1).join(", ");

export default function Journey() {
  return (
    <section className="band band--stone" id="journey">
      <div className="shell">
        <div className="head">
          <h2 className="big">
            <MaskLine>From Ghazipur to Noida</MaskLine>
          </h2>
          <Reveal delay={0.12}>
            <p>
              School in Ghazipur, an electronics degree in Indore, a year of computing in Pune, the working years in Bengaluru — each stop added
              a layer to how I build.
            </p>
          </Reveal>
        </div>
        <Scene3d as="ol" className="stops">
          {JOURNEY.map((j) => (
            <li key={j.when}>
              <div className="stops__card" data-solid="door">
                <span className="stops__when">{j.when}</span>
                <h3>
                  {city(j.place)}
                  <span className="sr-only">, </span>
                  <small>{state(j.place)}</small>
                </h3>
                <p>{j.what}</p>
              </div>
            </li>
          ))}
        </Scene3d>
      </div>
    </section>
  );
}
