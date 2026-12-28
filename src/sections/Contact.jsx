// src/sections/Contact.jsx
import React from "react";
import { Head, Arrow } from "../components/ui/Head";
import { PROFILE } from "../data/profile";
import { AUTHOR } from "../data/author";

const { connect } = AUTHOR;
const REACH = [
  ["Email", PROFILE.email, `mailto:${PROFILE.email}`],
  ["Phone", PROFILE.phone, `tel:${String(PROFILE.phone).replace(/[^+\d]/g, "")}`],
  ["LinkedIn", "/in/vinay-tiwari-sap", PROFILE.linkedin, true],
  ["Author enquiries", connect.email, `mailto:${connect.email}`],
  ["Instagram", connect.instagramLabel, connect.instagram, true],
  ["Location", PROFILE.location],
];

export default function Contact() {
  return (
    <section className="band closing" id="contact">
      <div className="shell closing__row">
        <div>
          <Head title="Contact">
            Open to architecture roles. For SAP work, or for the writing, an email is the quickest way to reach me.
          </Head>
          <a className="go go--light" href={`mailto:${PROFILE.email}`}>
            Send an email
            <Arrow />
          </a>
        </div>
        <dl className="table">
          {REACH.map(([k, v, href, ext]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                {href ? (
                  <a href={href} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
                    {v}
                  </a>
                ) : (
                  v
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
