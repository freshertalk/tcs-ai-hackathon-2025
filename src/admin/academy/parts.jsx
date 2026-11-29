// Market Academy's shared pieces: reading text, tables, the "confirm at the official source" card, bookmarks, notes, answers
// that open when asked, and the writing buttons (free by default; a paid company only after a confirmation).

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "../auth";
import { useDialog } from "../dialog/DialogProvider";
import { snack } from "../ux/snack";
import { adminPath } from "../paths";

export const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");
export const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

/** Paragraphs split on blank lines; lines starting "- " or "• " become a list. */
export function Prose({ text, className = "" }) {
  if (!text) return null;
  return (
    <div className={`acd-prose ${className}`.trim()}>
      {String(text)
        .split(/\n{2,}/)
        .map((block, i) => {
          const lines = block.split("\n").filter(Boolean);
          if (lines.length > 1 && lines.every((l) => /^\s*(?:[-•]|\d+[.)])\s+/.test(l)))
            return (
              <ul key={i}>
                {lines.map((l, k) => (
                  <li key={k}>{l.replace(/^\s*(?:[-•]|\d+[.)])\s+/, "")}</li>
                ))}
              </ul>
            );
          return <p key={i}>{block}</p>;
        })}
    </div>
  );
}

export function Bullets({ items }) {
  if (!items || !items.length) return null;
  return (
    <ul className="acd-list">
      {items.map((x, i) => (
        <li key={i}>{x}</li>
      ))}
    </ul>
  );
}

/** A table that becomes labelled blocks on a narrow screen, so nothing scrolls sideways or is cut off. */
export function DataTable({ title, columns, rows, note }) {
  return (
    <figure className="acd-table">
      {title && <figcaption>{title}</figcaption>}
      <table className={`acd-tbl acd-tbl--${Math.min(columns.length, 6)}`}>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((cell, k) => (
                <td key={k} data-label={columns[k]}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {note && <p className="acd-note">{note}</p>}
    </figure>
  );
}

export function Outside({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="adm-sr"> (opens in a new tab)</span>
    </a>
  );
}

/** The hand-written card for facts that change: what to confirm, where, and as of when the link was looked at. */
export function OfficialCard({ cards }) {
  if (!cards || !cards.length) return null;
  const unchecked = cards.some((c) => c.links.some((l) => l.checked !== "loaded"));
  return (
    <aside className="acd-official" aria-label="Confirm at the official source">
      <h4>Rules and figures here change: confirm them at the source</h4>
      {cards.map((c) => (
        <div key={c.id} className="acd-official__item">
          <b>{c.title}</b>
          <p>{c.verify}</p>
          <ul>
            {c.links.map((l) => (
              <li key={l.id}>
                <Outside href={l.url}>{l.name}</Outside>
                {l.checked !== "loaded" && <abbr title="The site blocked or timed out the automatic check; this is its usual address."> *</abbr>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="acd-note">
        Links as of {day(cards[0].asOf)}.{unchecked ? " * could not be checked automatically: the site refuses or times out such checks." : ""}
      </p>
    </aside>
  );
}

/** The tag on a block of AI text that states a changing figure. */
export const CheckTag = () => (
  <p className="acd-check" role="note">
    This part mentions a figure or rule that can change. Do not rely on it here: confirm it with the official links on this page.
  </p>
);

export function BookmarkButton({ refId, on, onChange, label = "this" }) {
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      await api("/api/admin/academy/me/bookmark", { method: "POST", body: { ref: refId, on: !on } });
      onChange(!on);
      snack(!on ? "Bookmarked." : "Bookmark removed.", { tone: "ok", key: "acd-bm", ms: 3000 });
    } catch (e) {
      snack(e.message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="adm-btn adm-btn--sm" aria-pressed={on} aria-label={`${on ? "Remove the bookmark from" : "Bookmark"} ${label}`} onClick={toggle} disabled={busy}>
      {on ? "★ Bookmarked" : "☆ Bookmark"}
    </button>
  );
}

/** A person's own note on one place in the course. What is typed is never overwritten by a refresh. */
export function NoteBox({ refId, saved, onSaved }) {
  const [text, setText] = useState(saved || "");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setText(saved || "");
    setDirty(false);
    // only when the place changes: a live refresh must not wipe what is being typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refId]);
  const type = (e) => {
    setText(e.target.value);
    setDirty(true);
  };
  const save = async () => {
    setBusy(true);
    try {
      await api("/api/admin/academy/me/note", { method: "POST", body: { ref: refId, text } });
      setDirty(false);
      if (onSaved) onSaved(text.trim());
      snack(text.trim() ? "Note saved." : "Note removed.", { tone: "ok", key: "acd-note", ms: 3000 });
    } catch (e) {
      snack(e.message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="acd-notebox">
      <label htmlFor={`acd-note-${refId}`}>My notes</label>
      <textarea id={`acd-note-${refId}`} rows={4} maxLength={4000} value={text} placeholder="Write it in your own words: that is how it stays." onChange={type} />
      <button type="button" className="adm-btn adm-btn--solid adm-btn--sm" onClick={save} disabled={busy || !dirty}>
        Save note
      </button>
    </div>
  );
}

/** "How did you do?" — what is missed or half known comes back in Revision. */
export function SelfMark({ itemKey, onMarked }) {
  const [done, setDone] = useState("");
  useEffect(() => setDone(""), [itemKey]);
  const mark = async (rating) => {
    setDone(rating);
    try {
      await api("/api/admin/academy/me/mark", { method: "POST", body: { key: itemKey, rating } });
      if (onMarked) onMarked(rating);
    } catch (e) {
      setDone("");
      snack(e.message, { tone: "error" });
    }
  };
  if (done) return <p className="acd-marked" role="status">{done === "got" ? "Marked: you knew it." : "Marked: it will come back in Revision."}</p>;
  return (
    <div className="acd-self" role="group" aria-label="How did you do?">
      <span>How did you do?</span>
      <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("got")}>
        I knew it
      </button>
      <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("partly")}>
        Partly
      </button>
      <button type="button" className="adm-btn adm-btn--sm" onClick={() => mark("missed")}>
        I missed it
      </button>
    </div>
  );
}

/** Think first, then open the answer. `write`: a box to type your own answer into before looking (kept only on this screen). */
export function Reveal({ label = "Show the answer", children, write = false, id }) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState("");
  return (
    <div className="acd-reveal">
      {write && (
        <label className="acd-reveal__mine">
          <span className="adm-sr">Your answer</span>
          <textarea rows={3} value={mine} placeholder="Write your answer first (it is not saved), then compare." onChange={(e) => setMine(e.target.value)} />
        </label>
      )}
      <button type="button" className="adm-btn adm-btn--sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? "Hide the answer" : label}
      </button>
      {open && (
        <div id={id} className="acd-reveal__body">
          {children}
        </div>
      )}
    </div>
  );
}

export const WrittenBy = ({ v }) =>
  v && v.model ? (
    <p className="acd-by">
      Written by {v.model} ({v.company}, {v.free ? "free" : "paid"}) on {day(v.at)}. Checked automatically for completeness, not proven correct.
    </p>
  ) : null;

export const isWriting = (job) => Boolean(job && (job.status === "running" || job.status === "waiting"));

/**
 * The writing buttons for a scope. Free is the main one. Paid appears only where it is allowed (one chapter, test or part), asks
 * first, and says how many requests it will send. Superadmins only.
 */
export function useWriter(onDone) {
  const ask = useDialog();
  const { user } = useAuth() || {};
  const can = Boolean(user && user.role === "superadmin");
  const send = useCallback(
    async (url, body, said) => {
      try {
        const r = await api(url, { method: "POST", body });
        const j = r.job || {};
        snack(j.status === "done" ? j.why || "Nothing to write." : said, { tone: "ok", key: "acd-job" });
        if (onDone) onDone();
      } catch (e) {
        snack(e.message, { tone: "error" });
      }
    },
    [onDone]
  );
  const free = useCallback(
    async (scope, { rewrite = false, what = "this" } = {}) => {
      if (rewrite) {
        const yes = await ask({ title: `Write ${what} again?`, body: "The free models will write it again. The saved text stays until a new version passes the quality check, and the old one is kept so you can put it back.", confirmText: "Write again", cancelText: "Cancel" });
        if (!yes) return;
      }
      await send("/api/admin/academy/write/start", { scope, rewrite }, "Writing has started with the free NVIDIA models.");
    },
    [ask, send]
  );
  const paid = useCallback(
    async (scope, company, { rewrite = false, what = "this", requests = 1 } = {}) => {
      const yes = await ask({
        title: `Use ${company.company} (paid) for ${what}?`,
        body: `${requests === 1 ? "One request" : `About ${requests} requests`} will go to ${company.company}, model ${company.name}. This spends your paid credit. A rejected answer is asked once more.${rewrite ? " The saved text is kept and can be put back." : ""}`,
        confirmText: `Spend credit with ${company.company}`,
        cancelText: "Cancel",
        tone: "danger",
      });
      if (!yes) return;
      await send("/api/admin/academy/write/paid", { scope, rewrite, provider: company.provider, confirm: true }, `Writing has started with ${company.company}.`);
    },
    [ask, send]
  );
  return { can, free, paid, send };
}

export function WriteButtons({ scope, what, missing, total, ai, job, onDone }) {
  const w = useWriter(onDone);
  if (!w.can) return null;
  const busy = isWriting(job);
  const rewrite = missing === 0;
  const requests = rewrite ? total : missing;
  const company = ai && ai.paid && ai.paid[0];
  return (
    <div className="acd-write">
      {ai && ai.free.ready ? (
        <button type="button" className={`adm-btn adm-btn--sm ${rewrite ? "" : "adm-btn--solid"}`} disabled={busy} onClick={() => w.free(scope, { rewrite, what })}>
          {rewrite ? "Write again (free)" : `Write ${what} (free)`}
        </button>
      ) : (
        <a className="adm-btn adm-btn--sm" href={adminPath("/ai")}>
          Set up the free NVIDIA models
        </a>
      )}
      {company && (
        <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => w.paid(scope, company, { rewrite, what, requests })}>
          {rewrite ? "Rewrite" : "Write"} with {company.company} (paid)…
        </button>
      )}
      {busy && <small>The writer is busy: see the Writing tab.</small>}
    </div>
  );
}
