// src/pages/Home.jsx
// The whole site is this one page: the person first, then the engineering,
// then the writing, then how to reach him.
import React, { useEffect, useRef } from "react";

import Nav from "../components/site/Nav";
import Footer from "../components/site/Footer";
import ScrollTop from "../components/site/ScrollTop";
import Seo from "../components/seo/Seo";
import Assistant from "../components/site/Assistant";
import { NAV_CONTACTS } from "../components/site/ContactIcons";

import Hero from "../sections/Hero";
import About from "../sections/About";
import Journey from "../sections/Journey";
import Stack from "../sections/Stack";
import Experience from "../sections/Experience";
import Projects from "../sections/Projects";
import Writer from "../sections/Writer";
import Credentials from "../sections/Credentials";
import Faq from "../sections/Faq";
import Contact from "../sections/Contact";

import useRise from "../hooks/useRise";
import { PROFILE } from "../data/profile";

const LINKS = [
  // "Home" returns to the very top of the page (21 Nov 2026) — the intro pills and
  // headline are part of the introduction; "About" is the #about block under it.
  { id: "top", label: "Home" },
  { id: "about", label: "About" },
  { id: "stack", label: "Expertise" },
  { id: "projects", label: "Projects" },
  { id: "work", label: "Experience" },
  { id: "credentials", label: "Credentials" },
  { id: "writer", label: "Writing" },
  // 5 Dec 2026, the owner: "Ask AI" left the navbar (the Ask AI section itself stays on the page, working as before), and
  // "Contact" is an ordinary link like the others instead of a filled pill
  { id: "contact", label: "Contact" },
];

export default function Home() {
  const page = useRef(null);
  useRise(page);
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", "#ffffff");
  }, []);

  return (
    <div data-theme="tech" className="rv" ref={page}>
      <Seo page="home" />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Nav
        links={LINKS}
        kicker="SAP BTP Solution Architect"
        contact={{ email: PROFILE.email, phone: PROFILE.phone }}
        contacts={NAV_CONTACTS}
        // 28 Dec 2026, the owner: no Login here, for privacy; the private area is opened by its own address.
        // loginHref="/vdesk"
        wideAt={1200}
      />

      <main id="main">
        <Hero />
        <About />
        <Stack />
        <Projects />
        <Experience />
        <Journey />
        <Credentials />
        <Writer />
        <div className="band band--stone">
          <div className="shell help">
            <Faq />
            <Assistant />
          </div>
        </div>
        <Contact />
      </main>

      <Footer />
      <ScrollTop />
    </div>
  );
}
