// The AI asks (23 Nov 2026): when an automatic feature would like the AI (the exit coach's read, the Top 10's review, the index
// projection, the after-close write-up, the scanner's review…), the server does not spend credit on its own — it keeps an ASK.
//
// QUIET BY DEFAULT (4 Dec 2026, the owner: "this popup is coming too frequently … on need basis I can run AI wherever needed"):
// the requests no longer open a panel over the page. A small button in the bottom-left corner says how many are waiting
// ("AI · 3"); the list opens only when you press it, and closes again by itself after an answer or with Esc. Each request
// can be allowed once, put off for two hours ("Not now"), or silenced until midnight ("Quiet today"); "Quiet all today" does
// every one at once. Every page's own AI button works as before, so the AI can be run wherever it is needed.
// The list is read when an ask arrives (the live channel's "ai-ask" topic) and every minute as a safety net.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { everyVisible } from "./visible";
import { snack } from "./ux/snack";
import "./ai-asks.css";

const URL = "/api/admin/ai/asks";
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export default function AiAsks() {
  const [asks, setAsks] = useState([]);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState(false);
  const button = useRef(null);

  const read = useCallback(() => {
    api(URL)
      .then((d) => setAsks(Array.isArray(d.asks) ? d.asks : []))
      .catch(() => {});
  }, []);
  useEffect(() => {
    read();
    const stop = everyVisible(read, 60000, { topics: ["ai-ask", "ai"] });
    return () => stop && stop();
  }, [read]);
  // nothing left: the list closes
  useEffect(() => {
    if (!asks.length) setOpen(false);
  }, [asks.length]);
  // Esc closes the list and gives the focus back to the button
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        if (button.current) button.current.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const act = async (key, what, today = false) => {
    setBusy(key);
    try {
      const d = await api(`${URL}/${encodeURIComponent(key)}/${what}${today ? "?for=today" : ""}`, { method: "POST" });
      setAsks(Array.isArray(d.asks) ? d.asks : []);
      if (what === "allow") snack("Started — the AI is working on it now; the result appears on its page.", { tone: "ok" });
      else if (today) snack(key === "all" ? "Quiet until midnight: no AI requests will be shown today." : "Quiet until midnight.", { tone: "info" });
    } catch (e) {
      snack(e.message || "That did not go through.", { tone: "error" });
      read();
    }
    setBusy("");
  };

  if (!asks.length) return null;
  const n = asks.length;
  return (
    <div className="aiask-wrap">
      <button
        ref={button}
        type="button"
        className={`aiask-chip${open ? " is-open" : ""}`}
        aria-expanded={open}
        aria-controls="aiask-list"
        onClick={() => setOpen(!open)}
        data-tip="Automatic features that would like the AI. Nothing runs and no credit is used unless you allow it."
      >
        <span className="aiask__mark" aria-hidden="true">
          AI
        </span>
        <span>
          {n} waiting<span className="aiask-chip__more"> · {open ? "hide" : "show"}</span>
        </span>
      </button>
      {open && (
        <section id="aiask-list" className="aiask" role="dialog" aria-modal="false" aria-labelledby="aiask-h">
          <header className="aiask__head">
            <span className="aiask__mark" aria-hidden="true">
              AI
            </span>
            <h2 id="aiask-h">
              DrishtiAI would like to use the AI{n > 1 ? ` (${n})` : ""}
            </h2>
            <button type="button" className="aiask__fold" onClick={() => setOpen(false)} aria-label="Close the requests">
              ✕
            </button>
          </header>
          <p className="aiask__lead">AI credit is used only if you allow it. Everything else on the desk keeps working without it, and every page's own AI button still works.</p>
          <ul className="aiask__list">
            {asks.map((a) => (
              <li key={a.key}>
                <b>{a.feature}</b>
                {a.why && <span>{a.why}</span>}
                <small>asked {a.n > 1 ? `${a.n} times since ${clock(a.first)}` : `at ${clock(a.first)}`}</small>
                <div className="aiask__acts">
                  <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" disabled={busy === a.key} onClick={() => act(a.key, "allow")}>
                    {busy === a.key ? "Starting…" : "Allow once"}
                  </button>
                  <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy === a.key} onClick={() => act(a.key, "dismiss")} data-tip="Not now: this request stays quiet for two hours.">
                    Not now
                  </button>
                  <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy === a.key} onClick={() => act(a.key, "dismiss", true)} data-tip="This request stays quiet until midnight.">
                    Quiet today
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {n > 1 && (
            <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm aiask__all" disabled={Boolean(busy)} onClick={() => act("all", "dismiss", true)}>
              Quiet all today
            </button>
          )}
        </section>
      )}
    </div>
  );
}
