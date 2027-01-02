// The Loans tab (2 January 2027, the owner: "make loan list display in list view as well … classify with different loan
// categories … let user … edit later"): every loan as cards or as one table, under who lent it; the
// fully paid ones wait below, folded, with their count. The server sorts them
// (server/loan-category.js) and says why; a category or a type chosen here is the one that stays.
import React, { useState } from "react";
import { dayName, rateText, rupees, shortMonth } from "./loanData";
import { Bar, when } from "./shared";

const KEY = "vpt.loans.view";
const kept = () => {
  try {
    return window.localStorage.getItem(KEY) === "list" ? "list" : "cards";
  } catch {
    return "cards";
  }
};

/** One choice, standing on what the server found until somebody chooses: "" is "automatic". */
export function Pick({ label, value, auto, options, onChange }) {
  const now = options.find((o) => o.id === auto);
  return (
    <select className="lo-sort" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{now && !value ? `${now.label} (auto)` : "Automatic"}</option>
      {options.filter((o) => o.id !== "other" || !/^Cat/.test(label)).map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

const factsOf = (l) => {
  const s = l.summary;
  if (l.type === "cash") return [["Outstanding", rupees(s.outstanding)], ["Amount", rupees(l.totalAmount)], ["Paid back", rupees(s.paidAmount)]];
  return [
    ["Principal remaining", rupees(s.outstanding)],
    ["Interest remaining", s.interestRemaining === null ? "not split" : rupees(s.interestRemaining)],
    ["Total amount", rupees(l.totalAmount)],
    ["Interest rate", rateText(l.rate)],
    ["EMI amount", rupees(l.emiAmount), `on day ${l.emiDay}`],
    ["Next EMI", s.next ? dayName(s.next.date) : "—"],
    ["Ends about", s.closed ? "closed" : shortMonth(s.endMonth), "", !s.closed],
  ];
};

export default function LoanList({ data, onSort, onOpen, onDocs, onUpload, onEdit, onRemove }) {
  const [view, setView] = useState(kept);
  const [only, setOnly] = useState("");
  const show = (v) => {
    setView(v);
    try {
      window.localStorage.setItem(KEY, v);
    } catch {
      /* not remembered */
    }
  };
  const idOf = (l) => (l.sort ? l.sort.category : "");
  const open = data.loans.filter((l) => !l.summary.closed);
  const closed = data.loans.filter((l) => l.summary.closed);
  const groups = (data.categories || [{ id: "", label: "Loans" }])
    .map((c) => ({ ...c, loans: open.filter((l) => idOf(l) === c.id) }))
    .filter((c) => c.loans.length)
    .map((c) => ({ ...c, left: rupees(c.loans.reduce((a, l) => a + l.summary.outstanding, 0)) }));
  const shown = groups.some((g) => g.id === only) ? groups.filter((g) => g.id === only) : groups;

  const act = (l, text, fn, label) => (
    <button type="button" className={view === "list" ? "lo-link" : "adm-btn adm-btn--ghost adm-btn--sm"} onClick={fn} aria-label={label && `${label} ${l.name}`}>
      {text}
    </button>
  );
  const acts = (l) => (
    <span className={view === "list" ? "lo-rowacts" : "lo-acts"}>
      {act(l, l.type === "cash" ? "Repayments" : "Schedule", () => onOpen(l.id))}
      {(l.documents || []).length > 0 && act(l, `Documents (${l.documents.length})`, () => onDocs(l), "View or download the documents of")}
      {l.type !== "cash" && act(l, "Upload", () => onUpload(l.id), "Upload a document for")}
      {act(l, "Edit", () => onEdit(l), "Edit")}
      {act(l, "Remove", () => onRemove(l), "Remove")}
    </span>
  );
  const sorts = (l) =>
    l.sort && (
      <span className="lo-sorts" title={l.sort.why}>
        <Pick label={`Category of ${l.name}`} value={l.sort.auto ? "" : l.sort.category} auto={l.sort.category} options={data.categories} onChange={(category) => onSort(l, { category })} />
        {l.type !== "cash" && <Pick label={`Type of ${l.name}`} value={l.sort.kindAuto ? "" : l.sort.kind} auto={l.sort.kind} options={data.kinds.filter((k) => k.id !== "family" || l.sort.kind === "family")} onChange={(kind) => onSort(l, { kind })} />}
        {l.sort.category === "other" && <small>{l.sort.why}</small>}
      </span>
    );
  const since = (l) => `${l.type === "cash" ? "Cash from a person · taken" : "Opened"} ${dayName(l.openingDate)}${l.summary.closed ? (l.type === "cash" ? " · paid in full" : " · closed") : ""}`;
  const chip = (on, text, fn) => (
    <button key={text} type="button" className={`xp-chip ${on ? "is-on" : ""}`} aria-pressed={on} onClick={fn}>
      {text}
    </button>
  );

  const card = (l) => (
    <article key={l.id} className={`lo-card lo-loan ${l.summary.closed ? "is-closed" : ""}`} aria-label={l.name}>
      <header>
        <div>
          <h3>{l.name}</h3>
          <small>{since(l)}</small>
        </div>
        {acts(l)}
      </header>
      {sorts(l)}
      <dl>
        {factsOf(l).map(([k, v, small, end]) => (
          <div key={k} className={end ? "lo-end" : undefined}>
            <dt>{k}</dt>
            <dd>
              {v} {small && <small>{small}</small>}
            </dd>
          </div>
        ))}
      </dl>
      <Bar pct={l.summary.repaidPct} label={`${l.name}: share repaid`} tone="is-good" />
      <p className="lo-note">
        {l.type === "cash" ? "" : `${rateText(Math.round(l.summary.repaidPct * 10) / 10)} repaid · ${l.method === "schedule" ? "on the lender’s schedule" : l.method === "emi" ? "the whole EMI comes off" : "split worked out from the rate"} · `}
        {l.remarks ? `${l.remarks} · ` : ""}saved {when(l.updatedAt)}
      </p>
    </article>
  );
  const line = (l) => {
    const s = l.summary;
    const emi = l.type !== "cash";
    return (
      <tr key={l.id}>
        <th scope="row" data-label="Loan">
          {l.name}
          <small>{since(l)}</small>
        </th>
        <td data-label="Category">{sorts(l)}</td>
        <td className="is-num" data-label="Outstanding">
          {rupees(s.outstanding)}
          <small>of {rupees(l.totalAmount)}</small>
        </td>
        <td className="is-num" data-label="Interest left">{!emi ? "—" : s.interestRemaining === null ? "not split" : rupees(s.interestRemaining)}</td>
        <td className="is-num" data-label="EMI">
          {emi ? rupees(l.emiAmount) : "—"}
          {emi && <small>at {rateText(l.rate)}</small>}
        </td>
        <td data-label="Next EMI">{s.next ? dayName(s.next.date) : "—"}</td>
        <td className={emi && !s.closed ? "lo-end" : undefined} data-label="Ends about">
          {s.closed ? "closed" : emi ? shortMonth(s.endMonth) : "—"}
        </td>
        <td className="is-num" data-label="Repaid">
          {rateText(Math.round(s.repaidPct * 10) / 10)}
        </td>
        <td data-label="Actions">{acts(l)}</td>
      </tr>
    );
  };

  const table = (name, list) => (
    <table className="lo-table lo-table--all" aria-label={name}>
      <thead>
        <tr>
          {["Loan", "Category", "Outstanding", "Interest left", "EMI", "Next EMI", "Ends about", "Repaid", "Actions"].map((c, i) => (
            <th key={c} scope="col" className={i === 6 ? "lo-end" : [2, 3, 4, 7].includes(i) ? "is-num" : undefined}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      {list.map((g) => (
        <tbody key={g.id}>
          {g.label && (
            <tr className="lo-payrow lo-cat">
              <td colSpan={9}>
                <b>{g.label}</b> {g.loans.length} · {g.left} left
              </td>
            </tr>
          )}
          {g.loans.map(line)}
        </tbody>
      ))}
    </table>
  );

  return (
    <>
      <div className="lo-views">
        <span className="lo-chips" role="group" aria-label="Which category">
          {groups.length > 1 && chip(shown === groups, `All ${open.length}`, () => setOnly(""))}
          {groups.length > 1 && groups.map((g) => chip(shown !== groups && g.id === only, `${g.label} ${g.loans.length}`, () => setOnly(g.id)))}
        </span>
        <span className="lo-chips" role="group" aria-label="How the loans are shown">
          {chip(view === "cards", "Cards", () => show("cards"))}
          {chip(view === "list", "List", () => show("list"))}
        </span>
      </div>
      {view === "cards"
        ? shown.map((g) => (
            <section key={g.id} className="lo-cat" aria-label={g.label}>
              <h2>
                {g.label} <small>{g.loans.length} · {g.left} left</small>
              </h2>
              <div className="lo-list">{g.loans.map(card)}</div>
            </section>
          ))
        : open.length > 0 && <section className="lo-card">{table("Active loans", shown)}</section>}
      {closed.length > 0 && (
        <details className="lo-card lo-closed">
          <summary>
            Closed loans <b>{closed.length}</b>
          </summary>
          {view === "cards" ? <div className="lo-list">{closed.map(card)}</div> : table("Closed loans", [{ id: "closed", loans: closed }])}
        </details>
      )}
    </>
  );
}
