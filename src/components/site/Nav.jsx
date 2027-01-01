// src/components/site/Nav.jsx
// One nav for the one-page site. Links and active-section tracking are driven by props from the page.
// (1 Jan 2027: the call-to-action pill no page has used since 5 Dec 2026 is gone.)

import React, { useEffect, useRef, useState } from "react";
import { tick, useGlide } from "../../hooks/useFeel";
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
  // search expand (2 Jan 2027): (words) => the page answers them; a glass in the bar that opens into a field, and a field in the phone menu
  onSearch = null,
}) {
  const [stuck, setStuck] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState("");
  const [finding, setFinding] = useState(false);
  const findRef = useRef(null);
  const linksRef = useRef(null);
  const tabsRef = useRef(null);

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

  // the search by key, as a command palette opens: Ctrl+K or Cmd+K anywhere, or "/" outside a field
  useEffect(() => {
    if (!onSearch) return undefined;
    const key = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || "") || e.target.isContentEditable;
      if (!((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing))) return;
      e.preventDefault();
      setFinding(true);
      if (findRef.current) findRef.current.focus();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onSearch]);
  useGlide(linksRef, active);
  useGlide(tabsRef, lit);
  const find = (e) => {
    e.preventDefault();
    const q = String(e.target.elements.q.value || "").trim();
    if (!q) return;
    e.target.reset();
    setFinding(false);
    const wasOpen = open;
    setOpen(false);
    setTimeout(() => onSearch(q), wasOpen ? 60 : 0);
  };

  return (
    <>
      <header className={`topbar ${stuck ? "is-stuck" : ""} ${finding ? "is-finding" : ""}`}>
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

          <nav className="nav__links" aria-label="Primary" ref={linksRef}>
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
            {onSearch && (
              <form className={`nav__find ${finding ? "is-open" : ""}`} role="search" onSubmit={find}>
                <input
                  name="q"
                  type="search"
                  ref={findRef}
                  maxLength={300}
                  placeholder="Ask or search"
                  aria-label="Ask or search this page"
                  aria-keyshortcuts="Control+K Meta+K /"
                  tabIndex={finding ? 0 : -1}
                  onKeyDown={(e) => e.key === "Escape" && setFinding(false)}
                  onBlur={(e) => !e.target.value && setFinding(false)}
                />
                <button
                  type="button"
                  aria-label={finding ? "Close search" : "Search"}
                  aria-expanded={finding}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setFinding((v) => !v);
                    if (!finding && findRef.current) findRef.current.focus();
                  }}
                >
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="6.5" />
                    <path d="m16 16 4 4" />
                  </svg>
                </button>
              </form>
            )}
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
          <nav className="tabbar" aria-label="Sections" ref={tabsRef}>
            {tabs.map((t) => (
              <a key={t.id} href={`#${t.id}`} onClick={go(t.id)} onPointerDown={() => tick()} className={lit === t.id ? "is-active" : undefined} aria-current={lit === t.id ? "true" : undefined}>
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
            {onSearch && (
              <form className="ai__form menu__find" role="search" onSubmit={find}>
                <input className="ai__input" name="q" type="search" maxLength={300} placeholder="Ask or search" aria-label="Ask or search this page" />
                <button className="go go--main" type="submit">
                  Ask
                </button>
              </form>
            )}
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
