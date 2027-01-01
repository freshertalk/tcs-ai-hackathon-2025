// What नामकरण, अंक ज्योतिष and नाम सुधार share: the page's frame with the way from one to the other, the date and time
// pickers in Hindi, the call to the server, and the small pieces (a tone's chip, a name letter by letter) all three draw.
//
// The three are pages of their own beside the Kundali, not tabs of it (30 Dec 2026, the owner: "alag section kundali se
// alag"). They look like it, so they use its stylesheet; what is theirs alone is in naam.css. Nothing typed here is kept:
// the server answers by rule and stores nothing (server/naam.js).
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { adminPath } from "../paths";
import { useDeskTheme } from "../stock/analyzer/theme";
import { MONTH_NAMES, todayYmd } from "../kundali/jyotish";
import "../kundali/kundali.css";
import "./naam.css";

const PAGES = [
  ["kundali", "कुंडली", "/kundali"],
  ["naamkaran", "नामकरण", "/naamkaran"],
  ["ank", "अंक ज्योतिष", "/ank-jyotish"],
  ["sudhar", "नाम सुधार", "/naam-sudhar"],
];

/** The frame: the bar on top with the four pages, the page itself, and the line at the foot. */
export function NaamShell({ at, title, children }) {
  const [theme, toggleTheme] = useDeskTheme();
  const nav = useRef(null);
  // on a phone the row of pages can run past the edge: this page's own name is brought into view
  useEffect(() => {
    const row = nav.current;
    const here = row && row.querySelector('[aria-current="page"]');
    if (here) row.scrollLeft = Math.max(0, here.offsetLeft - (row.clientWidth - here.offsetWidth) / 2);
  }, [at]);
  useEffect(() => {
    const was = document.title;
    document.title = `${title} · VDesk`;
    return () => {
      document.title = was;
    };
  }, [title]);
  return (
    <div className="kd nj" lang="hi">
      <header className="kd-top">
        <div className="kd-wrap kd-top__row">
          <Link to={adminPath()} className="kd-back" aria-label="मेरा क्षेत्र">
            <span aria-hidden="true">←</span> <span className="kd-back__t">मेरा क्षेत्र</span>
          </Link>
          <span className="kd-top__title">
            <span className="kd-om" aria-hidden="true">
              ॐ
            </span>
            <span className="kd-top__name">{title}</span>
          </span>
          <span className="kd-top__acts">
            <button type="button" className="kd-icon" onClick={toggleTheme} aria-label={theme === "dark" ? "दिन का रूप" : "रात का रूप"}>
              {theme === "dark" ? "☀" : "☾"}
            </button>
          </span>
        </div>
        <nav className="kd-wrap kd-jump nj-nav" aria-label="ज्योतिष के पृष्ठ" ref={nav}>
          {PAGES.map(([id, name, path]) => (
            <Link key={id} to={adminPath(path)} aria-current={at === id ? "page" : undefined} title={id === "kundali" ? "जन्म कुंडली" : undefined}>
              {name}
            </Link>
          ))}
        </nav>
      </header>
      <main className="kd-wrap kd-main">{children}</main>
      <footer className="kd-wrap kd-foot">निजी पृष्ठ · केवल सुपरएडमिन · यहाँ भरा हुआ कुछ भी सहेजा नहीं जाता</footer>
    </div>
  );
}

const two = (n) => String(n).padStart(2, "0");
const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + (b >= a ? i : -i));
/** [y, m, d] of what the three lists hold, or null while one is unpicked. */
export const ymdOf = (v) => (v.y && v.m && v.d ? [Number(v.y), Number(v.m), Number(v.d)] : null);
export const isoOf = (ymd) => `${ymd[0]}-${two(ymd[1])}-${two(ymd[2])}`;
/** "HH:MM" of the three time lists, or "" while one is unpicked. */
export const timeOf = (v) => (v.hh === "" || v.mm === "" || !v.half ? "" : `${two((Number(v.hh) % 12) + (v.half === "pm" ? 12 : 0))}:${two(v.mm)}`);
export const dateFrom = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? { y: String(Number(m[1])), m: String(Number(m[2])), d: String(Number(m[3])) } : { y: "", m: "", d: "" };
};

/** The birth date, picked from three lists in Hindi (no day and month mixed up). */
export function DatePick({ value, onChange, label = "जन्म तिथि (अंग्रेज़ी कैलेंडर)" }) {
  const id = useId();
  const year = todayYmd()[0];
  return (
    <div className="kd-field kd-field--wide">
      <span id={id}>{label}</span>
      <div className="kd-three" role="group" aria-labelledby={id}>
        <select aria-label="दिन" value={value.d} onChange={(e) => onChange({ ...value, d: e.target.value })}>
          <option value="">दिन</option>
          {range(1, 31).map((n) => <option key={n}>{n}</option>)}
        </select>
        <select aria-label="महीना" value={value.m} onChange={(e) => onChange({ ...value, m: e.target.value })}>
          <option value="">महीना</option>
          {MONTH_NAMES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
        </select>
        <select aria-label="वर्ष" value={value.y} onChange={(e) => onChange({ ...value, y: e.target.value })}>
          <option value="">वर्ष</option>
          {range(year, 1900).map((n) => <option key={n}>{n}</option>)}
        </select>
      </div>
    </div>
  );
}

/** The birth time on the birth place's clock, picked from three lists (no AM and PM mixed up). */
export function TimePick({ value, onChange }) {
  const id = useId();
  return (
    <div className="kd-field kd-field--wide">
      <span id={id}>जन्म समय (घड़ी का, जन्म स्थान का)</span>
      <div className="kd-three kd-three--time" role="group" aria-labelledby={id}>
        <select aria-label="घंटा" value={value.hh} onChange={(e) => onChange({ ...value, hh: e.target.value })}>
          <option value="">घंटा</option>
          {[12, ...range(1, 11)].map((n) => <option key={n}>{n}</option>)}
        </select>
        <select aria-label="मिनट" value={value.mm} onChange={(e) => onChange({ ...value, mm: e.target.value })}>
          <option value="">मिनट</option>
          {range(0, 59).map((n) => <option key={n} value={n}>{two(n)}</option>)}
        </select>
        <select aria-label="दिन का भाग" value={value.half} onChange={(e) => onChange({ ...value, half: e.target.value })}>
          <option value="">दिन या रात</option>
          <option value="am">AM · सुबह</option>
          <option value="pm">PM · शाम</option>
        </select>
      </div>
    </div>
  );
}

/** One of the three questions put to the server: its answer, whether it is on its way, and what went wrong. */
export function useAsk(kind) {
  const [state, setState] = useState({ busy: false, error: "", result: null });
  const turn = useRef(0);
  const ask = useCallback(
    async (body) => {
      const mine = ++turn.current;
      setState((s) => ({ ...s, busy: true, error: "" }));
      try {
        const r = await api(`/api/admin/naam/${kind}`, { method: "POST", body });
        if (turn.current === mine) setState({ busy: false, error: "", result: r[kind] });
      } catch (err) {
        if (turn.current === mine) setState((s) => ({ ...s, busy: false, error: err.message || "उत्तर नहीं मिल सका। फिर से प्रयास करें।" }));
      }
    },
    [kind]
  );
  const fail = useCallback((error) => setState((s) => ({ ...s, error })), []);
  return { ...state, ask, fail };
}

/** The answer comes into view when it arrives, and a screen reader is told where it is. */
export function Answer({ of, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!of || !el) return;
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el.scrollIntoView) el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }, [of]);
  return (
    <div className="kd-panel nj-answer" ref={ref} aria-live="polite">
      {children}
    </div>
  );
}

export const CHIP = { strong: "kd-chip kd-chip--ok", mid: "kd-chip kd-chip--off", low: "kd-chip kd-chip--warn" };
export const FIT_WORD = { strong: "अनुकूल", mid: "सामान्य", low: "प्रतिकूल" };
export const RIN = { strong: "ok", mid: "mid", low: "warn" };

/** One number as the Kundali page's globe: the number itself, not a score out of anything. */
export function NumOrb({ n, tone = "mid", label }) {
  return (
    <div className={`kd-orb kd-orb--${tone}`} style={{ "--p": 1 }} role="img" aria-label={`${label} ${n}`}>
      <i className="kd-sky__stars" aria-hidden="true" />
      <span className="kd-orb__half" aria-hidden="true">
        <i className="kd-orb__ring" />
      </span>
      <i className="kd-orb__ball" aria-hidden="true" />
      <span className="kd-orb__half kd-orb__half--front" aria-hidden="true">
        <i className="kd-orb__ring" />
      </span>
      <span className="kd-orb__n" aria-hidden="true">
        <b>{n}</b>
      </span>
    </div>
  );
}

/** A name as raised tiles, each letter over its number, each word with its sum. */
export function Letters({ words }) {
  const says = words.map((w) => `${w.word}: ${w.letters.map((l) => `${l.c} ${l.v}`).join(", ")}; जोड़ ${w.total}`).join("। ");
  return (
    <div className="nj-letters" role="img" aria-label={says}>
      {words.map((w, k) => (
        <span className="nj-word" key={`${w.word}${k}`} aria-hidden="true">
          {w.letters.map((l, i) => (
            <span className="nj-tile" key={i} style={{ "--i": i }}>
              <b>{l.c}</b>
              <i>{l.v}</i>
            </span>
          ))}
          <span className="nj-word__sum kd-num">= {w.total}</span>
        </span>
      ))}
    </div>
  );
}

/** How a name's number sits with the two birth numbers and as a compound number: the three lines the server wrote. */
export function FitLines({ lines }) {
  return (
    <ul className="nj-lines">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

/** The notes at the foot of a page: what the method is and what it is not. */
export function Notes({ notes }) {
  return (
    <section className="kd-card nj-notes" aria-label="ध्यान रखें">
      <h3>ध्यान रखें</h3>
      <ul>
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </section>
  );
}
