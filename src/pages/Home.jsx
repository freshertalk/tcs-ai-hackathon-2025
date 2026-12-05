// src/pages/Home.jsx
// The whole site is this one page: the person first, then the engineering,
// then the writing, then how to reach him.
import React, { useEffect } from "react";

import Nav from "../components/site/Nav";
import Footer from "../components/site/Footer";
import ScrollTop from "../components/site/ScrollTop";
import Seo from "../components/seo/Seo";
import Marquee from "../components/site/Marquee";
import Assistant from "../components/site/Assistant";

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

import { PROFILE } from "../data/profile";

const LINKS = [
  // "Home" returns to the very top of the page (21 Nov 2026) — the intro pills and
  // headline are part of the introduction; "About" is the #about block under it.
  { id: "top", label: "Home" },
  { id: "about", label: "About" },
  { id: "stack", label: "Stack" },
  { id: "work", label: "Experience" },
  { id: "projects", label: "Projects" },
  { id: "writer", label: "Writing" },
  { id: "credentials", label: "Credentials" },
  { id: "assistant", label: "Ask AI" },
];

const TICKER = [
  { text: "SAP BTP", hl: true },
  { text: "CAPM" },
  { text: "Fiori / UI5" },
  { text: "HANA Cloud" },
  { text: "Clean Core" },
  { text: "Agentic AI", hl: true },
  { text: "ग़ाज़ीपुर → पुणे → बेंगलुरु → नोएडा" },
  { text: "हिन्दी लेखक", hl: true },
];

export default function Home() {
  useEffect(() => {
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", "#f8f4ec");
  }, []);

  // `v2` switches on src/styles/redesign.css (4 Dec 2026); without the class the page is the earlier one
  return (
    <div data-theme="tech" className="v2">
      <Seo page="home" />
      <a className="skip" href="#main">
        Skip to content
      </a>
      <Nav
        links={LINKS}
        kicker="Engineer & Author"
        cta={{ id: "contact", label: "Contact" }}
        contact={{ email: PROFILE.email, phone: PROFILE.phone }}
      />

      <main id="main">
        <Hero />
        <Marquee items={TICKER} baseVelocity={22} />
        <About />
        <Journey />
        <Stack />
        <Experience />
        <Projects />
        <Writer />
        <Credentials />
        <Faq />
        <Assistant />
        <Contact />
      </main>

      <Footer />
      <ScrollTop />
    </div>
  );
}
