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
import { useCount, useMagnet } from "../hooks/useFeel";
import { scrollToId } from "../hooks/useSmoothScroll";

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

// the bar at the bottom of a phone: five places, as in an app (1 Jan 2027). Each is one of the links above.
const TABS = [
  { id: "top", label: "Home", icon: <path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z" /> },
  { id: "projects", label: "Projects", icon: <path d="M4 5h7v7H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 14h7v5H4z" /> },
  { id: "work", label: "Experience", icon: <path d="M4 8h16v11H4zM9 8V5.5h6V8M4 13h16" /> },
  { id: "writer", label: "Writing", icon: <path d="M5 19l1-4L16.5 4.5l3 3L9 18zM14.5 6.5l3 3" /> },
  { id: "contact", label: "Contact", icon: <path d="M4 6h16v12H4zM4 7l8 6 8-6" /> },
];

export default function Home() {
  const page = useRef(null);
  useRise(page);
  useMagnet(page);
  useCount(page);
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
        contacts={NAV_CONTACTS}
        // 28 Dec 2026, the owner: no Login here, for privacy; the private area is opened by its own address.
        // loginHref="/vdesk"
        wideAt={1100}
        tabs={TABS}
        // what is typed in the bar is answered by the page's own assistant (components/site/Assistant.jsx listens)
        onSearch={(q) => {
          scrollToId("assistant", 64);
          window.dispatchEvent(new CustomEvent("vt:ask", { detail: q }));
        }}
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
