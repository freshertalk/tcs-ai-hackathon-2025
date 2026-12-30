// Which parts are used (phase 4, 4 December 2026): page and tab opens over the last 14 or 90 days, most used first, and the
// pages nobody opened. A count only, kept on this server. Superadmins see it inside Data & backups; nothing is decided here —
// it is the evidence for the owner's call on what to keep, merge or put behind a "more" door.
import React, { useEffect, useState } from "react";
import { api } from "./api";
import { ADMIN_BASE } from "./paths";

// the private pages that exist today (AdminApp's routes, without the sign-in and reset doors)
export const KNOWN_PAGES = ["", "/stock-report", "/tradeai", "/social", "/ai", "/account", "/admins", "/email", "/google", "/analytics", "/kundali", "/naamkaran", "/ank-jyotish", "/naam-sudhar", "/expenses", "/loans", "/academy"].map((p) => `${ADMIN_BASE}${p}`);

const nice = (key) => {
  const [page, tab] = key.split("#");
  const name = page === ADMIN_BASE ? "Home" : page.slice(ADMIN_BASE.length + 1);
  return tab ? `${name} → ${tab.replace(/-/g, " ")}` : name;
};

export default function UsageCard() {
  const [days, setDays] = useState(14);
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    setErr("");
    api(`/api/admin/usage?days=${days}`)
      .then((r) => live && setD(r && Array.isArray(r.rows) ? r : { rows: [], countedSince: null, daysCounted: 0, note: "" }))
      .catch((e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [days]);
  if (err) return <p className="adm-alert adm-alert--info">{err}</p>;
  if (!d) return <p className="auto__dim">Reading which pages are opened…</p>;
  const used = new Set(d.rows.map((r) => r.key.split("#")[0]));
  const never = KNOWN_PAGES.filter((p) => !used.has(p));
  const top = d.rows.slice(0, 25);
  return (
    <section className="usage" aria-labelledby="usage-h">
      <header className="auto__head">
        <div>
          <h4 id="usage-h">Which parts are used</h4>
          <p>
            {d.countedSince ? `Counted since ${d.countedSince} · ${d.daysCounted} day${d.daysCounted === 1 ? "" : "s"} with opens in this window` : "Nothing counted yet: opens are counted from today."}
          </p>
        </div>
        <div className="usage__win" role="group" aria-label="Window">
          {[14, 90].map((n) => (
            <button key={n} type="button" className={`adm-btn adm-btn--sm${days === n ? "" : " adm-btn--ghost"}`} aria-pressed={days === n} onClick={() => setDays(n)}>
              {n} days
            </button>
          ))}
        </div>
      </header>
      {top.length > 0 && (
        <table className="usage__table">
          <thead>
            <tr>
              <th scope="col">Page or tab</th>
              <th scope="col">Opens</th>
              <th scope="col">Days used</th>
            </tr>
          </thead>
          <tbody>
            {top.map((r) => (
              <tr key={r.key}>
                <td>{nice(r.key)}</td>
                <td>{r.opens}</td>
                <td>{r.daysUsed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d.countedSince && never.length > 0 && <p className="auto__dim">Not opened in {days} days: {never.map(nice).join(", ")}.</p>}
      <p className="auto__dim">{d.note}</p>
    </section>
  );
}
