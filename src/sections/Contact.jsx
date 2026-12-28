// src/sections/Contact.jsx
import React from "react";
import { Reveal, MaskLine, Arrow } from "../components/ui/motion";
import Scene3d from "../components/ui/Scene3d";
import { PROFILE } from "../data/profile";
import { AUTHOR } from "../data/author";

export default function Contact() {
  return (
    <section className="band closing" id="contact">
      <div className="shell">
        <h2 className="big">
          <MaskLine>Got an architecture</MaskLine>
          <MaskLine delay={0.08}>
            problem <em>worth solving?</em>
          </MaskLine>
        </h2>
        <Reveal delay={0.12}>
          <a className="closing__mail" href={`mailto:${PROFILE.email}`}>
            {PROFILE.email}
          </a>
        </Reveal>
        <Reveal delay={0.18} className="closing__go">
          <a className="go go--light" href={`mailto:${PROFILE.email}`}>
            Write to me
            <Arrow />
          </a>
          <a className="go go--line" href={`mailto:${AUTHOR.connect.email}`}>
            Write to the author
            <Arrow />
          </a>
        </Reveal>

        <Scene3d className="reach">
          <div>
            <div className="reach__one" data-solid="door" data-dark>
            <div className="reach__k">Phone</div>
            <div className="reach__v">
              <a href={`tel:${String(PROFILE.phone).replace(/[^+\d]/g, "")}`}>{PROFILE.phone}</a>
            </div>
          </div>
          </div>
          <div>
            <div className="reach__one" data-solid="door" data-dark>
            <div className="reach__k">LinkedIn</div>
            <div className="reach__v">
              <a href={PROFILE.linkedin} target="_blank" rel="noreferrer">
                /in/vinay-tiwari-sap
              </a>
            </div>
          </div>
          </div>
          <div>
            <div className="reach__one" data-solid="door" data-dark>
            <div className="reach__k">Author enquiries</div>
            <div className="reach__v">
              <a href={`mailto:${AUTHOR.connect.email}`}>{AUTHOR.connect.email}</a>
            </div>
          </div>
          </div>
          <div>
            <div className="reach__one" data-solid="door" data-dark>
            <div className="reach__k">Instagram</div>
            <div className="reach__v">
              <a href={AUTHOR.connect.instagram} target="_blank" rel="noreferrer">
                {AUTHOR.connect.instagramLabel}
              </a>
            </div>
          </div>
          </div>
          <div>
            <div className="reach__one" data-solid="door" data-dark>
            <div className="reach__k">Based in</div>
            <div className="reach__v">{PROFILE.location}</div>
          </div>
          </div>
        </Scene3d>
      </div>
    </section>
  );
}
