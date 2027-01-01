// src/components/site/Nav.jsx
// One nav for the one-page site. Links and active-section tracking are driven by props from the page.
// (1 Jan 2027: the call-to-action pill no page has used since 5 Dec 2026 is gone.)

import React, { useEffect, useState } from "react";
import { scrollToId } from "../../hooks/useSmoothScroll";
import Picture from "../ui/Picture";
import { ContactIcons, IconLogin } from "./ContactIcons";

export default function Nav({
  links = [],
  kicker = "",
  // the icons beside the menu (5 Dec 2026): LinkedIn, call, WhatsApp, e-mail — see ContactIcons.jsx
  contacts = null,
  // the way into the private area (28 Dec 2026): a plain address, because /vdesk is a separate application
  loginHref = "",
  // the width from which the links show in the bar and the full-screen menu closes (site.css: 981px)
  wideAt = 981,
  // the bar at the bottom of a phone (1 Jan 2027): [{ id, label, icon }], each the id of one of the links; page.css shows it under 760px
  tabs = null,
}) {
  const [stuck, setStuck] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState("");

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Track which section is in view for the nav underline.
  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) setActive(en.target.id);
        });
      },
      { rootMargin: "-45% 0px -50% 0px" }
    );
    links.map((l) => l.id).forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, [links]);

  useEffect(() => {
    document.body.classList.toggle("is-locked", open);
    return () => document.body.classList.remove("is-locked");
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    const mql = window.matchMedia(`(min-width: ${wideAt}px)`);
    const onWide = (e) => e.matches && setOpen(false);
    window.addEventListener("keydown", onKey);
    mql.addEventListener("change", onWide);
    return () => {
      window.removeEventListener("keydown", onKey);
      mql.removeEventListener("change", onWide);
    };
  }, [open, wideAt]);

  const go = (id) => (e) => {
    e.preventDefault();
    const wasOpen = open;
    setOpen(false);
    // the open menu holds the page still: let it close first
    setTimeout(() => scrollToId(id, id === "top" ? 0 : 56), wasOpen ? 60 : 0);
  };
  // the tab that is lit: the last one at or before the section being read
  const place = (id) => links.findIndex((l) => l.id === id);
  const lit = tabs && tabs.length ? ([...tabs].reverse().find((t) => place(t.id) <= Math.max(0, place(active))) || tabs[0]).id : "";

  return (
    <>
      <header className={`topbar ${stuck ? "is-stuck" : ""}`}>
        <div className="nav__row">
          <a href="#top" className="nav__brand" onClick={go("top")}>
            <span className="nav__mark">
              <Picture
                name="vinay-avatar-sm"
                alt=""
                width="200"
                height="200"
                loading="eager"
                aria-hidden="true"
              />
            </span>
            <span>
              Vinay Kumar Tiwari
              {kicker && <small>{kicker}</small>}
            </span>
          </a>

          <nav className="nav__links" aria-label="Primary">
            {links.map((l) => (
              <a
                key={l.id}
                href={`#${l.id}`}
                onClick={go(l.id)}
                className={`nav__link ${active === l.id ? "is-active" : ""}`}
              >
                {l.label}
              </a>
            ))}
          </nav>

          <div className="nav__end">
            {contacts && contacts.length > 0 && <ContactIcons items={contacts} className="nav__contacts" />}
            {loginHref && (
              <a className="nav__login" href={loginHref} rel="nofollow" aria-label="Login to the private area" title="Login to the private area">
                <IconLogin />
                <span>Login</span>
              </a>
            )}
            <button
              className={`nav__burger ${open ? "is-open" : ""}`}
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="site-menu"
            >
              <span />
              <span />
            </button>
          </div>
        </div>
      </header>

        {tabs && tabs.length > 0 && (
          <nav className="tabbar" aria-label="Sections">
            {tabs.map((t) => (
              <a key={t.id} href={`#${t.id}`} onClick={go(t.id)} className={lit === t.id ? "is-active" : undefined} aria-current={lit === t.id ? "true" : undefined}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {t.icon}
                </svg>
                {t.label}
              </a>
            ))}
          </nav>
        )}

        {open && (
          <div id="site-menu" className="sheet">
            {links.map((l) => (
              <a key={l.id} href={`#${l.id}`} onClick={go(l.id)} className="menu__item">
                {l.label}
              </a>
            ))}

            <div className="menu__foot">
              {loginHref && (
                <a className="go go--main menu__login" href={loginHref} rel="nofollow">
                  <IconLogin />
                  Login
                </a>
              )}
              {contacts && contacts.length > 0 && <ContactIcons items={contacts} className="menu__contacts" withLabels />}
            </div>
          </div>
        )}
    </>
  );
}
