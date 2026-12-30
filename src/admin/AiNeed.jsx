// Paid AI on a need basis, on the AI page (27 Dec 2026): what it is, its ONE switch, the breaker with its Resume button,
// the owner's optional limit (none unless they set one) and the meter — every request of today with what it was for and an
// estimated cost. The rules themselves live on the server (server/ai/need.js); this shows them and changes the settings.

import React, { useEffect, useState } from "react";
import { api } from "./api";
import { useAuth } from "./auth";
import { Alert } from "./ui";
import { everyVisible } from "./visible";

const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase() : "");
const tok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n || 0));
const usd = (x) => (typeof x === "number" ? `$${x < 0.01 && x > 0 ? x.toFixed(4) : x.toFixed(2)}` : "");
const KIND = { decision: "Trade decision", triage: "Trade decision (free model)", news: "News & events" };
const FIRST = 8;

/** One line of the meter: "10:42 AM · SBIN · Trade decision · why · model, 1.8k in, 220 out · $0.01" */
function costOf(i) {
  if (i.free) return "free";
  if (i.usd === null || i.usd === undefined) return "price not on file";
  return usd(i.usd);
}

export default function AiNeed() {
  const { user } = useAuth();
  const owner = Boolean(user && user.role === "superadmin");
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);
  const load = () =>
    api("/api/admin/ai/need")
      .then(setD)
      .catch((e) => setErr(e.message));
  useEffect(() => {
    load();
    return everyVisible(load, 30000, { topics: ["ai"] });
  }, []);
  const send = async (path, method, body) => {
    setBusy(true);
    setErr("");
    try {
      setD(await api(path, { method, body }));
    } catch (e) {
      setErr(e.message);
    }
    setBusy(false);
  };
  const set = (patch) => send("/api/admin/ai/need", "PUT", patch);

  if (!d) return <section className="ais-card" aria-labelledby="ais-need"><h2 id="ais-need">Paid AI when it is needed</h2>{err ? <Alert>{err}</Alert> : <p className="ais-note">Loading…</p>}</section>;
  // an answer without the meter (an older server, a proxy's page) must not take the whole AI page down with it
  if (!d.settings || !d.today || !Array.isArray(d.today.items)) {
    return (
      <section className="ais-card" aria-labelledby="ais-need">
        <h2 id="ais-need">Paid AI when it is needed</h2>
        <p className="ais-note">The meter could not be read from the server just now. Nothing is spent while it cannot be read; reload the page to try again.</p>
      </section>
    );
  }
  const s = d.settings;
  const t = d.today;
  const items = all ? t.items : t.items.slice(0, FIRST);
  const stopped = d.breaker && d.breaker.tripped;
  const paused = d.verdict && d.verdict.helps === "no";
  return (
    <section className="ais-card ais-spend ais-need" aria-labelledby="ais-need">
      <h2 id="ais-need">Paid AI when it is needed</h2>
      {!s.on ? (
        <p className="ais-note">
          <b>Off.</b> The AI is asked only when you press a button. The trade plan and the news panel still show everything the desk works out by itself.
        </p>
      ) : stopped ? (
        <p className="ais-note">
          <b>Stopped by its breaker</b> at {clock(d.breaker.at)}: {d.breaker.why} Nothing automatic is asked until you press Resume. Buttons still work.
        </p>
      ) : (
        <p className="ais-note">
          <b>On.</b> For a stock you have open or hold, the AI is asked <b>only when a second opinion is needed</b>: the engines disagree on a call, an event raises the risk, or the stock moves unusually. One request per stock every {s.gapMin} minutes, never twice for the same facts.
          {!d.configured ? " No paid model is set up, so nothing paid is asked." : ""}
        </p>
      )}
      {paused && !stopped && s.on && (
        <p className="ais-note">
          <b>Trade decisions are paused.</b> {d.verdict.note} Press Resume to try them again; news is not affected.
        </p>
      )}
      {d.verdict && d.verdict.helps !== "no" && <p className="ais-note">{d.verdict.helps === "yes" ? <b>The AI has helped. </b> : null}{d.verdict.note}</p>}

      <p className="ais-note">
        Today:{" "}
        {t.calls ? (
          <>
            <b>{usd(t.usd)}</b> estimated for {t.calls} request{t.calls === 1 ? "" : "s"} ({t.automatic} by itself, {t.calls - t.automatic} on a press{t.free ? `, ${t.free} answered by a free model` : ""}
            {t.searches ? `, ${t.searches} web search${t.searches === 1 ? "" : "es"}` : ""}).{t.unpriced ? ` ${t.unpriced} used a model whose price is not on file: its tokens are shown, not a cost.` : ""}
          </>
        ) : (
          "nothing has been asked."
        )}
      </p>
      {d.limit && (
        <p className="ais-note">
          All paid AI for trading today, buttons included: <b>{usd(d.limit.used) || "$0.00"}</b>
          {d.limit.usd ? ` of the $${d.limit.usd} limit` : ", with no limit set"}.
          {d.limit.reached ? " The limit is reached: until tomorrow a paid button says so, and the desk's own reading or a free model answers." : ""}
          {d.limit.assumed ? ` ${usd(d.limit.assumed)} of it is for models whose price is not on file, counted at the highest price on file.` : ""}
        </p>
      )}
      {items.length > 0 && (
        <ul className="ais-list ais-need__list">
          {items.map((i) => (
            <li key={`${i.at}${i.kind}${i.symbol}`}>
              <b>
                {clock(i.at)} · {i.symbol} · {KIND[i.kind] || i.kind}
              </b>{" "}
              ({i.auto ? "by itself" : "on a press"}): {i.why} {i.ok ? "" : `Failed${i.error ? `: ${i.error}` : ""}. `}
              <span className="ais-need__cost">
                {i.model ? `${i.model}, ` : ""}
                {tok(i.input)} in, {tok(i.output)} out{i.searches ? `, ${i.searches} search${i.searches === 1 ? "" : "es"}` : ""}
                {i.sec ? `, ${i.sec} s` : ""} · {costOf(i)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {t.items.length > FIRST && (
        <button type="button" className="ais-link" aria-expanded={all} onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all ${t.items.length}`}
        </button>
      )}
      {d.history && d.history.length > 0 && (
        <p className="ais-note">
          Earlier days: {d.history.slice(0, 5).map((h) => `${h.date.slice(8)}/${h.date.slice(5, 7)} ${usd(h.usd)} (${h.calls})`).join(" · ")}
        </p>
      )}

      {owner && (
        <div className="ais-open__set">
          <label className="ais-check" data-tip="The one switch. Off: nothing is asked by itself for a trade decision or its news; every AI button still works.">
            <input type="checkbox" checked={Boolean(s.on)} disabled={busy} onChange={(e) => set({ on: e.target.checked })} /> Ask the AI by itself when it is needed
          </label>
          <label>
            Minutes between requests for one stock
            <input type="number" min="5" max="240" defaultValue={s.gapMin} disabled={busy} onBlur={(e) => Number(e.target.value) !== s.gapMin && set({ gapMin: Number(e.target.value) })} />
          </label>
          <label data-tip="For every paid AI request for trading, buttons included. Leave empty for no limit.">
            Limit in $ a day (empty: none)
            <input type="number" min="0" step="0.5" placeholder="none" defaultValue={s.limitUsd === null ? "" : s.limitUsd} disabled={busy} onBlur={(e) => (e.target.value === "" ? null : Number(e.target.value)) !== s.limitUsd && set({ limitUsd: e.target.value === "" ? null : Number(e.target.value) })} />
          </label>
          {(stopped || paused) && (
            <button type="button" className="adm-btn adm-btn--primary" disabled={busy} onClick={() => send("/api/admin/ai/need/resume", "POST")}>
              Resume
            </button>
          )}
        </div>
      )}
      <p className="ais-note ais-need__rule">Costs are estimates in US dollars at list prices. The AI answers take, wait or avoid: it never places, changes or cancels an order.</p>
      {err && <Alert>{err}</Alert>}
    </section>
  );
}
