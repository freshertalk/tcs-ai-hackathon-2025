// The 7:30 AM AI analysis on /vdesk (8 Dec 2026, the owner: "run once paid AI in morning 7:30 AM IST to do proper AI analysis and
// display the results"). The server runs it by itself on each trading day (server/morning-ai.js): NVIDIA's free models first,
// then one paid request when the owner's switch says so. This panel shows both answers; the owner can change the switch or run
// it again (a press: paid credit is used then). The desk's own lists never depend on it.

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { everyVisible } from "../visible";
import "../stock/review/review.css";

const URL = "/api/admin/morning-ai";
const MODE_WORDS = { paid: "Paid once each trading morning", fallback: "Paid only if the free answer failed", off: "Free only (no paid request)" };
const timeWords = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "");

function Review({ r, onOpen }) {
  if (!r) return null;
  const sym = (s) =>
    onOpen && /^[A-Z0-9&-]{1,20}$/.test(String(s || "")) ? (
      <button type="button" className="rv-sym" onClick={() => onOpen(s)}>
        {s}
      </button>
    ) : (
      <b>{s}</b>
    );
  return (
    <div className="rv-ai__body">
      <p className="rv-ai__sum">{r.summary}</p>
      <div className="rv-cols">
        {r.best && r.best.length > 0 && (
          <div>
            <h4>Worth attention</h4>
            <ul className="rv-cards is-good">
              {r.best.map((x, i) => (
                <li key={i}>
                  {sym(x.symbol)} <span>{x.why}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {r.avoid && r.avoid.length > 0 && (
          <div>
            <h4>Leave alone</h4>
            <ul className="rv-cards is-bad">
              {r.avoid.map((x, i) => (
                <li key={i}>
                  {sym(x.symbol)} <span>{x.why}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {r.rules && r.rules.length > 0 && (
        <>
          <h4>Rules for today</h4>
          <ol className="rv-rules">
            {r.rules.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

export default function MorningAiPanel({ onOpen }) {
  const { user } = useAuth() || {};
  const owner = Boolean(user && user.role === "superadmin"); // may run it again
  const mayset = Boolean(user && user.owner); // the switch is the site owner's alone (the server refuses other superadmins)
  const [d, setD] = useState(null);
  const [tab, setTab] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(
    () =>
      api(URL)
        .then(setD)
        .catch(() => {}),
    []
  );
  useEffect(() => {
    load();
    return everyVisible(load, 120000, { topics: ["review"] });
  }, [load]);
  useEffect(() => {
    if (!d || !d.running) return undefined;
    const id = setInterval(load, 8000);
    return () => clearInterval(id);
  }, [d, load]);
  if (!d) return null;
  const run = d.today || d.last;
  const paid = run && run.paid && run.paid.review ? run.paid : null;
  const free = run && run.free && run.free.review ? run.free : null;
  const show = tab === "free" ? free || paid : tab === "paid" ? paid || free : paid || free;
  const s = d.settings || {};

  const press = async () => {
    setBusy(true);
    setErr("");
    try {
      setD(await api(`${URL}/run`, { method: "POST" }));
    } catch (e) {
      setErr(e.message || "That did not work.");
    } finally {
      setBusy(false);
    }
  };
  const setMode = async (mode) => {
    setErr("");
    try {
      const st = await api(`${URL}/settings`, { method: "PUT", body: { mode } });
      setD((x) => ({ ...x, settings: st }));
    } catch (e) {
      setErr(e.message || "That did not work.");
    }
  };

  return (
    <section className="an-card rv-ai" aria-labelledby="mai-h">
      <header className="rv-ai__head">
        <h3 id="mai-h">7:30 AM AI analysis</h3>
        {show && show.by && (
          <span className={`rv-pill ${show.by.free ? "is-free" : "is-paid"}`}>
            {show.by.company} · {String(show.by.model || "").split("/").pop()} · {show.by.free ? "free" : "paid"} · {timeWords(run.at)}
          </span>
        )}
      </header>
      <div className="rv-ai__bar">
        {paid && free && (
          <label>
            <span>Answer</span>
            <select value={show === free ? "free" : "paid"} onChange={(e) => setTab(e.target.value)} aria-label="Which answer">
              <option value="paid">Paid model</option>
              <option value="free">Free model</option>
            </select>
          </label>
        )}
        {mayset && s.modes && (
          <label>
            <span>Each trading morning</span>
            <select value={s.mode} onChange={(e) => setMode(e.target.value)} aria-label="Paid request at 7:30 AM">
              {s.modes.map((m) => (
                <option key={m} value={m}>
                  {MODE_WORDS[m] || m}
                </option>
              ))}
            </select>
          </label>
        )}
        {owner && (
          <button type="button" className="rv-go" onClick={press} disabled={busy || d.running}>
            {busy || d.running ? "Analysing…" : "Run again now (paid)"}
          </button>
        )}
      </div>
      {err && <p className="rv-warn">{err}</p>}
      {run && run.zerodha === false && <p className="rv-dim">Zerodha was not connected yet at {timeWords(run.at)}: this reads the stored data of the last session.</p>}
      {run && run.paid && run.paid.error && <p className="rv-warn">Paid model: {run.paid.error}</p>}
      {run && run.free && run.free.error && !paid && <p className="rv-warn">Free model: {run.free.error}</p>}
      {show ? <Review r={show.review} onOpen={onOpen} /> : <p className="rv-dim">{run ? "No answer came back this morning." : "It runs by itself at 7:30 AM on each trading day."}</p>}
      <p className="rv-dim">{d.note}</p>
    </section>
  );
}
