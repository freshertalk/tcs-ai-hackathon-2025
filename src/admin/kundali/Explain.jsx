// What one thing on the page means, in full, when it is pressed (29 Dec 2026, the owner: "pratyek line item ko select krne par
// jo uska matlab ho skta hai usko vistrit se likh ke bataye … sabhi cards pe click krne par uska matlab bataya jaaye").
//
// Anything on the page that carries `data-about` ("graha:ma", "bhava:7", "cell:D9:4", "yoga:0" …) opens the sheet: the server
// writes the meaning by rule from the calculated chart (server/jyotish/explain.js), so it is there at once and costs nothing.
// The same text is shown in place, without a sheet, where a row is chosen from a list (the dasha).
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { api } from "../api";

/** The props that make an element one that explains itself. */
export const about = (key, label) => ({ "data-about": key, role: "button", tabIndex: 0, ...(label ? { "aria-label": `${label}: अर्थ जानें` } : {}) });

/** Whose Kundali is open, and a stamp that changes when its reading does (what was read before is then asked again). */
export const MeaningCtx = createContext({ id: "", stamp: "" });
const kept = new Map(); // "id|stamp|about" → the answer; small, and forgotten on reload
const MAX_KEPT = 120;

function useMeaning(key) {
  const { id, stamp } = useContext(MeaningCtx);
  const name = key ? `${id}|${stamp}|${key}` : "";
  const [state, setState] = useState({ name: "", data: null, error: "" });
  useEffect(() => {
    if (!name) return undefined;
    if (kept.has(name)) {
      setState({ name, data: kept.get(name), error: "" });
      return undefined;
    }
    let alive = true;
    setState({ name, data: null, error: "" });
    api(`/api/admin/kundali/explain?id=${encodeURIComponent(id)}&about=${encodeURIComponent(key)}`)
      .then((data) => {
        if (!data || !Array.isArray(data.blocks)) throw new Error("अर्थ नहीं खुल सका।"); // not an answer of this route: nothing to show or keep
        if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value);
        kept.set(name, data);
        if (alive) setState({ name, data, error: "" });
      })
      .catch((e) => alive && setState({ name, data: null, error: e.message || "अर्थ नहीं खुल सका।" }));
    return () => {
      alive = false;
    };
  }, [name, id, key]);
  return state.name === name ? state : { name, data: null, error: "" };
}

export function Blocks({ blocks }) {
  return (blocks || []).map((b) => (
    <section className="kd-mean__b" key={b.h}>
      <h4>{b.h}</h4>
      {(b.p || []).map((t) => (
        <p key={t}>{t}</p>
      ))}
      {b.li && b.li.length > 0 && (
        <ul>
          {b.li.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      {b.rows && b.rows.length > 0 && (
        <dl className="kd-dl kd-mean__rows">
          {b.rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  ));
}

/** The meaning shown where it is asked for, as a card under a list. */
export function Meaning({ about: key, lead }) {
  const { data, error } = useMeaning(key);
  if (!key) return null;
  return (
    <div className="kd-card kd-mean" aria-live="polite">
      {lead && <p className="kd-mean__lead">{lead}</p>}
      {data ? (
        <>
          <header className="kd-mean__head">
            <h3>{data.title}</h3>
            {data.sub && <small>{data.sub}</small>}
          </header>
          <Blocks blocks={data.blocks} />
        </>
      ) : (
        <p className="kd-note">{error || "अर्थ खुल रहा है…"}</p>
      )}
    </div>
  );
}

/** The sheet: beside the page on a wide screen, up from the bottom on a phone. Escape, the cross or the dark part closes it. */
export function Sheet({ about: key, onClose }) {
  const { data, error } = useMeaning(key);
  const close = useRef(null);
  const from = useRef(null);
  useEffect(() => {
    if (!key) return undefined;
    from.current = document.activeElement;
    if (close.current) close.current.focus();
    const esc = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("keydown", esc, true);
      if (from.current && from.current.focus) from.current.focus({ preventScroll: true });
    };
  }, [key, onClose]);
  if (!key) return null;
  return (
    <div className="kd-sheet" role="dialog" aria-modal="true" aria-labelledby="kd-sheet-h">
      <div className="kd-sheet__veil" onClick={onClose} aria-hidden="true" />
      <div className="kd-sheet__box">
        <header className="kd-sheet__head">
          <div>
            <p className="kd-sheet__k">अर्थ और विवेचन</p>
            <h2 id="kd-sheet-h">{data ? data.title : error ? "अर्थ नहीं खुल सका" : "अर्थ खुल रहा है…"}</h2>
            {data && data.sub && <p className="kd-sheet__sub">{data.sub}</p>}
          </div>
          <button type="button" className="kd-sheet__x" ref={close} onClick={onClose} aria-label="बंद करें">
            <span aria-hidden="true">✕</span>
          </button>
        </header>
        <div className="kd-sheet__body">
          {data ? <Blocks blocks={data.blocks} /> : <p className="kd-note">{error || "शास्त्रीय नियमों से इस कुंडली के लिए अर्थ लिखा जा रहा है…"}</p>}
          {data && <p className="kd-note kd-sheet__foot">यह विवेचन इसी कुंडली की गणना पर शास्त्रीय नियमों से लिखा गया है। फल परंपरा का संकेत है, निश्चित भविष्यवाणी नहीं।</p>}
        </div>
      </div>
    </div>
  );
}

/**
 * What was pressed, for the page's one click and key handler: the `data-about` of the nearest element that has one, unless the
 * press was on something inside it that does a thing of its own (a link, a fold, a field, another button) or it ended a selection.
 */
export function aboutOf(e) {
  const t = e.target;
  if (!t || !t.closest) return "";
  const el = t.closest("[data-about]");
  if (!el) return "";
  if (e.type === "keydown") {
    if (t !== el || (e.key !== "Enter" && e.key !== " ") || el.tagName === "BUTTON") return "";
    e.preventDefault();
    return el.getAttribute("data-about");
  }
  const own = t.closest("a, summary, input, select, textarea, label, button");
  if (own && own !== el && el.contains(own)) return "";
  if (typeof window.getSelection === "function" && String(window.getSelection()).length > 0) return "";
  return el.getAttribute("data-about");
}
