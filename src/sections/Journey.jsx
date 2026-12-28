// src/sections/Journey.jsx
// The path from Ghazipur to Noida as one dated line. Content lives in JOURNEY (src/data/profile.js).
import React from "react";
import { whole } from "../components/ui/whole";
import { Head } from "../components/ui/Head";
import { JOURNEY } from "../data/profile";

const city = (place) => place.split(", ")[0];
const state = (place) => place.split(", ").slice(1).join(", ");

export default function Journey() {
  return (
    <section className="band" id="journey">
      <div className="shell">
        <Head title="Education and career path">From Ghazipur to Noida, by way of Indore, Pune and Bengaluru.</Head>
        <ol className="route" data-rise="">
          {JOURNEY.map((j) => (
            <li key={j.when}>
              <span className="route__when">{j.when}</span>
              <h3>
                {city(j.place)}
                <span className="sr-only">, </span>
                <small>{state(j.place)}</small>
              </h3>
              <p>{whole(j.what)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
