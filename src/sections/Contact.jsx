// src/sections/Contact.jsx
import React, { useEffect, useRef, useState } from "react";
import { tick } from "../hooks/useFeel";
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
  // copy, with its confirmation: the button draws a tick, and a short note says so (to a screen reader as well)
  const [copied, setCopied] = useState(false);
  const back = useRef(null);
  useEffect(() => () => clearTimeout(back.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(PROFILE.email);
    } catch {
      return; // a browser that refuses: the address is a link beside the button
    }
    tick();
    setCopied(true);
    clearTimeout(back.current);
    back.current = setTimeout(() => setCopied(false), 2200);
  };
  return (
    <section className="band closing" id="contact">
      <div className="shell">
        <Head title="Contact">
          Open to architecture roles. For SAP work, or for the writing, an email is the quickest way to reach me.
        </Head>
        <p className="closing__row" data-rise="">
          <a className="closing__mail" href={`mailto:${PROFILE.email}`}>
            {PROFILE.email}
          </a>
          <button type="button" className={`copy ${copied ? "is-done" : ""}`} onClick={copy} aria-label="Copy the e-mail address">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {copied ? (
                <path className="copy__tick" pathLength="1" d="m5 12.5 4.5 4.5L19 7.5" />
              ) : (
                <>
                  <rect x="9" y="9" width="11" height="11" rx="2" />
                  <path d="M5 15V6a2 2 0 0 1 2-2h9" />
                </>
              )}
            </svg>
            {copied ? "Copied" : "Copy"}
          </button>
          <span className={`toast ${copied ? "is-up" : ""}`} role="status">
            {copied ? "E-mail address copied" : ""}
          </span>
        </p>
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
