// src/sections/Credentials.jsx
import React from "react";
import { Reveal, MaskLine } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { CERTS } from "../data/certs";
import { AWARDS } from "../data/awards";
import { EDUCATION } from "../data/profile";

export default function Credentials() {
  return (
    <section className="band" id="credentials">
      <div className="shell">
        <div className="head">
          <div>
            <h2 className="big">
              <MaskLine>Paper trail</MaskLine>
            </h2>
          </div>
          <Reveal delay={0.14}>
            <p className="head__note">
              Certifications, recognition and education — the verifiable half
              of the story.
            </p>
          </Reveal>
        </div>

        <Scene3d className="cred" tilt={5}>
          <div>
            <div className="cred__col" data-solid="door">
            <h3 className="cred__h">Certifications</h3>
            <div>
              {CERTS.map((c) => (
                <div className="cred__li" key={c}>
                  <span>{c}</span>
                </div>
              ))}
            </div>
          </div>
          </div>

          <div>
            <div className="cred__col" data-solid="door">
            <h3 className="cred__h">Recognition</h3>
            <div>
              {AWARDS.map((a) => (
                <div className="cred__li" key={a}>
                  <span>{a}</span>
                </div>
              ))}
            </div>
          </div>
          </div>

          <div>
            <div className="cred__col" data-solid="door">
            <h3 className="cred__h">Education</h3>
            <div>
              {EDUCATION.map((e) => (
                <div className="cred__li" key={e.degree}>
                  <span>
                    {e.degree}
                    <br />
                    <span className="cred__more">
                      {e.institute}
                      {e.city ? `, ${e.city}` : ""}, {e.year}, {e.score}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
          </div>
        </Scene3d>
      </div>
    </section>
  );
}
