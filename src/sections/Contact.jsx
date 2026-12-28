// src/sections/Contact.jsx
import React from "react";
import { Head } from "../components/ui/Head";
import { PROFILE } from "../data/profile";
import { AUTHOR } from "../data/author";

const { connect } = AUTHOR;
const REACH = [
  ["Phone", PROFILE.phone, `tel:${String(PROFILE.phone).replace(/[^+\d]/g, "")}`],
  ["LinkedIn", "/in/vinay-tiwari-sap", PROFILE.linkedin, true],
  ["Author enquiries", connect.email, `mailto:${connect.email}`],
  ["Instagram", connect.instagramLabel, connect.instagram, true],
  ["Location", PROFILE.location],
];

export default function Contact() {
  return (
    <section className="band closing" id="contact">
      <div className="shell">
        <Head title="Contact">
          Open to architecture roles. For SAP work, or for the writing, an email is the quickest way to reach me.
        </Head>
        <a className="closing__mail" data-rise="" href={`mailto:${PROFILE.email}`}>
          {PROFILE.email}
        </a>
        <dl className="known" data-rise="">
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
