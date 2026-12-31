// The Writing tab: who writes, how far the course has got, the job's controls, what failed and why, and the offline copy.
// Free NVIDIA models by default; a paid company only for one part at a time here, or one chapter from the chapter's own page.

import React from "react";
import Skeleton from "../ux/Skeleton";
import { adminPath } from "../paths";
import { isWriting, useWriter } from "./parts";
import { Meter } from "./Course";
import useRead from "../useRead";

const STATUS = { idle: "Not started", running: "Writing", waiting: "Waiting for the free models", paused: "Paused", done: "Finished", stopped: "Stopped" };
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kolkata" }) : "");

export default function Studio({ nav }) {
  const { data: d, error, reload } = useRead("/api/admin/academy/studio");
  const w = useWriter(reload);
  if (!d) return error ? <p className="adm-alert adm-alert--error" role="alert">{error}</p> : <Skeleton label="Reading the writer's state…" lines={4} />;
  const job = d.job;
  const busy = isWriting(job);
  const company = d.ai.paid[0];
  const resumable = !busy && job.scope && (job.status === "paused" || job.status === "stopped" || (job.status === "done" && job.failed.length > 0));
  const complete = d.parts.ready === d.parts.total;

  return (
    <>
      <section className="an-card acd-job" aria-labelledby="acd-job-h">
        <h3 id="acd-job-h">
          Writing the course: <span className={`acd-state is-${job.status}`}>{STATUS[job.status] || job.status}</span>
        </h3>
        <p>
          <b>
            {d.parts.ready} of {d.parts.total}
          </b>{" "}
          parts are written and saved in your database.
        </p>
        <Meter value={d.parts.ready} of={d.parts.total} label="Parts written" />
        <div role="status" aria-live="polite">
          {job.current && (
            <p>
              Now: <b>{job.current.label}</b> with {job.current.model} ({job.current.free ? "free" : "paid"}), try {job.current.attempt}.
            </p>
          )}
          {job.status === "waiting" && job.waitUntil && <p>Next try at {time(job.waitUntil)}.</p>}
          {job.why && <p className="acd-job__why">{job.why}</p>}
          {busy && <p className="acd-note">{job.remaining} part(s) left in this run. You can leave this page; writing carries on on the server.</p>}
        </div>

        {d.ai.free.ready ? (
          <p className="acd-note">Free models, tried in this order: {d.ai.free.models.join(", ")}. If they are all busy, the writer waits and tries again. It never moves to a paid company by itself.</p>
        ) : (
          <p className="acd-missing">
            The free NVIDIA models are not set up yet. <a href={adminPath("/ai")}>Add your free NVIDIA key on the AI page</a>.
          </p>
        )}

        {w.can ? (
          <div className="acd-write">
            {!busy && !complete && (
              <button type="button" className="adm-btn adm-btn--solid" disabled={!d.ai.free.ready} onClick={() => w.free({ type: "all" })}>
                {d.parts.ready ? "Write all that is missing (free)" : "Write the whole course (free)"}
              </button>
            )}
            {resumable && (
              <button type="button" className="adm-btn" onClick={() => w.send("/api/admin/academy/write/resume", {}, "Writing has resumed.")}>
                Resume the last run
              </button>
            )}
            {busy && (
              <button type="button" className="adm-btn" onClick={() => w.send("/api/admin/academy/write/pause", {}, "Pausing after the request in progress.")}>
                Pause
              </button>
            )}
          </div>
        ) : (
          <p className="acd-note">Only a superadmin can start or stop writing.</p>
        )}
        <p className="acd-note">The whole course is a few hundred requests. On a free tier expect it to take hours, with waits when the limit is reached; it can be paused and resumed at any time.</p>
      </section>

      {job.failed.length > 0 && (
        <section className="an-card" aria-labelledby="acd-failed-h">
          <h3 id="acd-failed-h">Not written ({job.failed.length})</h3>
          <ul className="acd-failed">
            {job.failed.map((f) => (
              <li key={f.id}>
                <div>
                  <b>{f.label}</b>
                  <p>{f.why}</p>
                  {f.kept && <small>The saved text from before is unchanged.</small>}
                </div>
                {w.can && (
                  <span className="acd-parts__act">
                    <button type="button" className="adm-btn adm-btn--sm" disabled={busy || !d.ai.free.ready} onClick={() => w.free({ type: "unit", id: f.id })}>
                      {f.kept ? "Keep the saved text" : "Try again (free)"}
                    </button>
                    {company && (
                      <button type="button" className="adm-btn adm-btn--ghost adm-btn--sm" disabled={busy} onClick={() => w.paid({ type: "unit", id: f.id }, company, { what: `“${f.label}”`, rewrite: f.kept })}>
                        Paid…
                      </button>
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="an-card" aria-labelledby="acd-mods-h">
        <h3 id="acd-mods-h">By module</h3>
        <ul className="acd-studio">
          {d.modules.map((m) => (
            <li key={m.id}>
              <button type="button" className="acd-link" onClick={() => nav.course(m.id)}>
                {m.id}. {m.title}
              </button>
              <Meter value={m.written.ready} of={m.written.total} label={`Module ${m.id} parts written`} />
              <span>
                {m.written.ready}/{m.written.total}
              </span>
              {w.can && m.written.ready < m.written.total ? (
                <button type="button" className="adm-btn adm-btn--sm" disabled={busy || !d.ai.free.ready} onClick={() => w.free({ type: "module", id: String(m.id) })}>
                  Write (free)
                </button>
              ) : (
                <span className="acd-state is-ready">{m.written.ready === m.written.total ? "Complete" : ""}</span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="an-card" aria-labelledby="acd-off-h">
        <h3 id="acd-off-h">Offline copy</h3>
        <p>One web page with every written part and your notes. It opens with no internet and no server. It is private: keep it to yourself.</p>
        <a className="adm-btn adm-btn--sm" href="/api/admin/academy/export" download="market-academy-offline.html">
          Download the offline copy
        </a>
        {d.writtenBy.length > 0 && <p className="acd-note">Written by: {d.writtenBy.map((x) => `${x.name} (${x.parts})`).join("; ")}.</p>}
      </section>

      {job.log.length > 0 && (
        <details className="an-card acd-log">
          <summary>Writer&rsquo;s log</summary>
          <ul>
            {job.log.map((l, i) => (
              <li key={i} className={l.tone ? `is-${l.tone}` : ""}>
                <time>{time(l.at)}</time> {l.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
